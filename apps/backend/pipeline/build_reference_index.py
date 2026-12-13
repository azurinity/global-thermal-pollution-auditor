import re
import xml.etree.ElementTree as ET
import pandas as pd

from app.config import (
    CLIMATE_TRACE_CSV,
    GVP_VOLCANO_XLS,
    PROCESSED_DIR,
    SOURCES_PARQUET,
    VOLCANOES_PARQUET,
)

VALID_SECTORS = {
    "power",
    "manufacturing",
    "fossil-fuel-operations",
    "waste",
    "mineral-extraction",
}

# Pure GADM-0-1-2 county-centroid subsectors in Climate TRACE v5.13.0 schema
GADM_ONLY_SUBSECTORS = {
    "pulp-and-paper",
    "other-chemicals",
    "wood-and-wood-products",
    "other-metals",
    "other-mining-quarrying",
    "rock-quarrying",
    "sand-quarrying",
    "other-energy-use",
    "heat-plants",
    "biological-treatment-of-solid-waste-and-biogenic",
    "incineration-and-open-burning-of-waste",
}


def build_climatetrace_index(max_chunks: int | None = None) -> pd.DataFrame:
    print(f"Streaming Climate TRACE inventory from {CLIMATE_TRACE_CSV} ...")
    usecols = [
        "source_id",
        "source_name",
        "iso3_country",
        "sector",
        "subsector",
        "source_type",
        "lat",
        "lon",
        "geometry_ref",
        "start_time",
        "emissions_quantity",
    ]

    monthly_chunks: list[pd.DataFrame] = []
    reader = pd.read_csv(
        CLIMATE_TRACE_CSV,
        usecols=usecols,
        dtype={
            "source_id": "string",
            "source_name": "string",
            "iso3_country": "string",
            "sector": "string",
            "subsector": "string",
            "source_type": "string",
            "geometry_ref": "string",
            "start_time": "string",
        },
        chunksize=250_000,
    )

    for idx, chunk in enumerate(reader):
        if max_chunks is not None and idx >= max_chunks:
            break

        mask = (
            chunk["sector"].isin(VALID_SECTORS)
            & (~chunk["subsector"].isin(GADM_ONLY_SUBSECTORS))
            & chunk["lat"].notna()
            & chunk["lon"].notna()
        )
        filtered = chunk.loc[mask].copy()
        if filtered.empty:
            continue

        # Exclude GADM boundary aggregates within mixed point/admin subsectors
        name_gadm = filtered["source_name"].fillna("").str.contains("gadm", case=False)
        geom_gadm = (
            filtered["geometry_ref"].fillna("").str.lower().str.startswith("gadm")
        )
        filtered = filtered.loc[~(name_gadm | geom_gadm)].copy()

        filtered["emissions_quantity"] = pd.to_numeric(
            filtered["emissions_quantity"], errors="coerce"
        ).fillna(0.0)
        monthly_chunks.append(filtered)

    if not monthly_chunks:
        raise RuntimeError(
            f"No valid point-source facility rows matched in {CLIMATE_TRACE_CSV}."
        )

    df = pd.concat(monthly_chunks, ignore_index=True)
    # Keep latest 12 populated months per source_id before summing annual CO2e
    df = df.sort_values(["source_id", "start_time"], ascending=[True, False])
    df["month_rank"] = df.groupby("source_id").cumcount()
    df_12m = df[df["month_rank"] < 12]

    agg = df_12m.groupby("source_id", as_index=False).agg(
        source_name=("source_name", "first"),
        iso3_country=("iso3_country", "first"),
        sector=("sector", "first"),
        subsector=("subsector", "first"),
        source_type=("source_type", "first"),
        lat=("lat", "first"),
        lon=("lon", "first"),
        annual_co2e_tonnes=("emissions_quantity", "sum"),
    )
    agg["source_name"] = agg["source_name"].fillna("Unnamed Facility")
    agg["source_type"] = agg["source_type"].fillna("unspecified")

    PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    agg.to_parquet(SOURCES_PARQUET, index=False)
    print(
        f"Saved {len(agg):,} deduplicated point-source facilities -> {SOURCES_PARQUET}"
    )
    return agg


def build_volcano_index() -> pd.DataFrame:
    print(f"Parsing Smithsonian GVP Holocene catalog from {GVP_VOLCANO_XLS} ...")
    raw_text = GVP_VOLCANO_XLS.read_bytes().decode("utf-8", errors="replace")

    def _escape_data_content(match: re.Match[str]) -> str:
        open_tag, body, close_tag = match.group(1), match.group(2), match.group(3)
        body = re.sub(
            r"&(?!(?:amp|lt|gt|apos|quot|#\d+|#x[0-9a-fA-F]+);)", "&amp;", body
        )
        body = body.replace("<", "&lt;").replace(">", "&gt;")
        return f"{open_tag}{body}{close_tag}"

    clean_xml = re.sub(
        r"(<Data\b[^>]*>)(.*?)(</Data>)",
        _escape_data_content,
        raw_text,
        flags=re.DOTALL,
    )
    root = ET.fromstring(clean_xml)
    ns = {"ss": "urn:schemas-microsoft-com:office:spreadsheet"}

    rows: list[list[str | None]] = []
    for row_el in root.findall(".//ss:Worksheet[1]//ss:Table/ss:Row", ns):
        vals: list[str | None] = []
        col_idx = 0
        for cell_el in row_el.findall("ss:Cell", ns):
            idx_attr = cell_el.attrib.get(f"{{{ns['ss']}}}Index")
            if idx_attr is not None:
                target = int(idx_attr) - 1
                while col_idx < target:
                    vals.append(None)
                    col_idx += 1
            data_el = cell_el.find("ss:Data", ns)
            vals.append(data_el.text if data_el is not None else None)
            col_idx += 1
        rows.append(vals)

    header_idx = next(
        (i for i, r in enumerate(rows) if r and "Volcano Name" in r), None
    )
    if header_idx is None:
        raise ValueError(
            f"Could not locate 'Volcano Name' header row in {GVP_VOLCANO_XLS}."
        )
    header = rows[header_idx]
    n_cols = len(header)
    normalized_rows = [
        (r[:n_cols] + [None] * max(0, n_cols - len(r))) for r in rows[header_idx + 1 :]
    ]
    df = pd.DataFrame(normalized_rows, columns=header)
    df["Latitude"] = pd.to_numeric(df["Latitude"], errors="coerce")
    df["Longitude"] = pd.to_numeric(df["Longitude"], errors="coerce")
    df = df.dropna(subset=["Volcano Name", "Latitude", "Longitude"]).copy()

    out = pd.DataFrame(
        {
            "volcano_number": df["Volcano Number"].astype(str),
            "volcano_name": df["Volcano Name"].astype(str),
            "country": df["Country"].fillna("Unknown").astype(str),
            "volcano_type": df["Primary Volcano Type"].fillna("Unknown").astype(str),
            "lat": df["Latitude"].astype("float64"),
            "lon": df["Longitude"].astype("float64"),
        }
    )
    PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    out.to_parquet(VOLCANOES_PARQUET, index=False)
    print(f"Saved {len(out):,} Holocene volcanoes -> {VOLCANOES_PARQUET}")
    return out


if __name__ == "__main__":
    build_volcano_index()
    build_climatetrace_index()
