import argparse
import json
from datetime import datetime, timezone
import numpy as np
import pandas as pd
import reverse_geocoder as rg
from scipy.spatial import cKDTree
from sklearn.cluster import DBSCAN

from app.config import (
    AUDIT_GEOJSON,
    AUDIT_JSON,
    CATALOGED_RADIUS_KM,
    DBSCAN_EPS_KM,
    DBSCAN_MIN_SAMPLES,
    EARTH_RADIUS_KM,
    FIRMS_48H_FILES,
    FIRMS_7D_FILES,
    MIN_DISTINCT_DAYS,
    PERIPHERAL_RADIUS_KM,
    PROCESSED_DIR,
    SOURCES_PARQUET,
    VOLCANOES_PARQUET,
    VOLCANO_RADIUS_KM,
)

# Complete ISO 3166-1 alpha-2 -> alpha-3 mapping (all 249 sovereign & territorial codes + XKX)
ISO2_TO_ISO3 = {
    "AD": "AND",
    "AE": "ARE",
    "AF": "AFG",
    "AG": "ATG",
    "AI": "AIA",
    "AL": "ALB",
    "AM": "ARM",
    "AO": "AGO",
    "AQ": "ATA",
    "AR": "ARG",
    "AS": "ASM",
    "AT": "AUT",
    "AU": "AUS",
    "AW": "ABW",
    "AX": "ALA",
    "AZ": "AZE",
    "BA": "BIH",
    "BB": "BRB",
    "BD": "BGD",
    "BE": "BEL",
    "BF": "BFA",
    "BG": "BGR",
    "BH": "BHR",
    "BI": "BDI",
    "BJ": "BEN",
    "BL": "BLM",
    "BM": "BMU",
    "BN": "BRN",
    "BO": "BOL",
    "BQ": "BES",
    "BR": "BRA",
    "BS": "BHS",
    "BT": "BTN",
    "BV": "BVT",
    "BW": "BWA",
    "BY": "BLR",
    "BZ": "BLZ",
    "CA": "CAN",
    "CC": "CCK",
    "CD": "COD",
    "CF": "CAF",
    "CG": "COG",
    "CH": "CHE",
    "CI": "CIV",
    "CK": "COK",
    "CL": "CHL",
    "CM": "CMR",
    "CN": "CHN",
    "CO": "COL",
    "CR": "CRI",
    "CU": "CUB",
    "CV": "CPV",
    "CW": "CUW",
    "CX": "CXR",
    "CY": "CYP",
    "CZ": "CZE",
    "DE": "DEU",
    "DJ": "DJI",
    "DK": "DNK",
    "DM": "DMA",
    "DO": "DOM",
    "DZ": "DZA",
    "EC": "ECU",
    "EE": "EST",
    "EG": "EGY",
    "EH": "ESH",
    "ER": "ERI",
    "ES": "ESP",
    "ET": "ETH",
    "FI": "FIN",
    "FJ": "FJI",
    "FK": "FLK",
    "FM": "FSM",
    "FO": "FRO",
    "FR": "FRA",
    "GA": "GAB",
    "GB": "GBR",
    "GD": "GRD",
    "GE": "GEO",
    "GF": "GUF",
    "GG": "GGY",
    "GH": "GHA",
    "GI": "GIB",
    "GL": "GRL",
    "GM": "GMB",
    "GN": "GIN",
    "GP": "GLP",
    "GQ": "GNQ",
    "GR": "GRC",
    "GS": "SGS",
    "GT": "GTM",
    "GU": "GUM",
    "GW": "GNB",
    "GY": "GUY",
    "HK": "HKG",
    "HM": "HMD",
    "HN": "HND",
    "HR": "HRV",
    "HT": "HTI",
    "HU": "HUN",
    "ID": "IDN",
    "IE": "IRL",
    "IL": "ISR",
    "IM": "IMN",
    "IN": "IND",
    "IO": "IOT",
    "IQ": "IRQ",
    "IR": "IRN",
    "IS": "ISL",
    "IT": "ITA",
    "JE": "JEY",
    "JM": "JAM",
    "JO": "JOR",
    "JP": "JPN",
    "KE": "KEN",
    "KG": "KGZ",
    "KH": "KHM",
    "KI": "KIR",
    "KM": "COM",
    "KN": "KNA",
    "KP": "PRK",
    "KR": "KOR",
    "KW": "KWT",
    "KY": "CYM",
    "KZ": "KAZ",
    "LA": "LAO",
    "LB": "LBN",
    "LC": "LCA",
    "LI": "LIE",
    "LK": "LKA",
    "LR": "LBR",
    "LS": "LSO",
    "LT": "LTU",
    "LU": "LUX",
    "LV": "LVA",
    "LY": "LBY",
    "MA": "MAR",
    "MC": "MCO",
    "MD": "MDA",
    "ME": "MNE",
    "MF": "MAF",
    "MG": "MDG",
    "MH": "MHL",
    "MK": "MKD",
    "ML": "MLI",
    "MM": "MMR",
    "MN": "MNG",
    "MO": "MAC",
    "MP": "MNP",
    "MQ": "MTQ",
    "MR": "MRT",
    "MS": "MSR",
    "MT": "MLT",
    "MU": "MUS",
    "MV": "MDV",
    "MW": "MWI",
    "MX": "MEX",
    "MY": "MYS",
    "MZ": "MOZ",
    "NA": "NAM",
    "NC": "NCL",
    "NE": "NER",
    "NF": "NFK",
    "NG": "NGA",
    "NI": "NIC",
    "NL": "NLD",
    "NO": "NOR",
    "NP": "NPL",
    "NR": "NRU",
    "NU": "NIU",
    "NZ": "NZL",
    "OM": "OMN",
    "PA": "PAN",
    "PE": "PER",
    "PF": "PYF",
    "PG": "PNG",
    "PH": "PHL",
    "PK": "PAK",
    "PL": "POL",
    "PM": "SPM",
    "PN": "PCN",
    "PR": "PRI",
    "PS": "PSE",
    "PT": "PRT",
    "PW": "PLW",
    "PY": "PRY",
    "QA": "QAT",
    "RE": "REU",
    "RO": "ROU",
    "RS": "SRB",
    "RU": "RUS",
    "RW": "RWA",
    "SA": "SAU",
    "SB": "SLB",
    "SC": "SYC",
    "SD": "SDN",
    "SE": "SWE",
    "SG": "SGP",
    "SH": "SHN",
    "SI": "SVN",
    "SJ": "SJM",
    "SK": "SVK",
    "SL": "SLE",
    "SM": "SMR",
    "SN": "SEN",
    "SO": "SOM",
    "SR": "SUR",
    "SS": "SSD",
    "ST": "STP",
    "SV": "SLV",
    "SX": "SXM",
    "SY": "SYR",
    "SZ": "SWZ",
    "TC": "TCA",
    "TD": "TCD",
    "TF": "ATF",
    "TG": "TGO",
    "TH": "THA",
    "TJ": "TJK",
    "TK": "TKL",
    "TL": "TLS",
    "TM": "TKM",
    "TN": "TUN",
    "TO": "TON",
    "TR": "TUR",
    "TT": "TTO",
    "TV": "TUV",
    "TW": "TWN",
    "TZ": "TZA",
    "UA": "UKR",
    "UG": "UGA",
    "UM": "UMI",
    "US": "USA",
    "UY": "URY",
    "UZ": "UZB",
    "VA": "VAT",
    "VC": "VCT",
    "VE": "VEN",
    "VG": "VGB",
    "VI": "VIR",
    "VN": "VNM",
    "VU": "VUT",
    "WF": "WLF",
    "WS": "WSM",
    "XK": "XKX",
    "YE": "YEM",
    "YT": "MYT",
    "ZA": "ZAF",
    "ZM": "ZMB",
    "ZW": "ZWE",
}


def latlon_to_unit_xyz(lat_deg: np.ndarray, lon_deg: np.ndarray) -> np.ndarray:
    lat_rad = np.radians(lat_deg)
    lon_rad = np.radians(lon_deg)
    x = np.cos(lat_rad) * np.cos(lon_rad)
    y = np.cos(lat_rad) * np.sin(lon_rad)
    z = np.sin(lat_rad)
    return np.column_stack((x, y, z))


def weighted_spherical_centroid(
    lats: np.ndarray,
    lons: np.ndarray,
    weights: np.ndarray,
) -> tuple[float, float]:
    """Antimeridian-safe FRP-weighted centroid via 3D unit-sphere vector mean."""
    xyz = latlon_to_unit_xyz(lats, lons)
    mean_vec = np.sum(xyz * weights[:, None], axis=0)
    norm = float(np.linalg.norm(mean_vec))
    if norm <= 1e-12:
        return float(lats[0]), float(lons[0])
    ux, uy, uz = mean_vec / norm
    c_lat = float(np.degrees(np.arcsin(np.clip(uz, -1.0, 1.0))))
    c_lon = float(np.degrees(np.arctan2(uy, ux)))
    return c_lat, c_lon


def chord_to_km(chord: np.ndarray) -> np.ndarray:
    return 2.0 * EARTH_RADIUS_KM * np.arcsin(np.clip(chord / 2.0, 0.0, 1.0))


def _is_valid_confidence(series: pd.Series) -> pd.Series:
    norm = series.fillna("").astype(str).str.strip().str.lower()
    text_match = norm.isin({"n", "h", "nominal", "high"})
    numeric_val = pd.to_numeric(norm, errors="coerce")
    num_match = numeric_val >= 50.0
    return text_match | num_match


def load_firms(use_48h: bool = False) -> pd.DataFrame:
    files = FIRMS_48H_FILES if use_48h else FIRMS_7D_FILES
    usecols = [
        "latitude",
        "longitude",
        "bright_ti4",
        "bright_ti5",
        "acq_date",
        "acq_time",
        "satellite",
        "confidence",
        "frp",
        "daynight",
    ]
    frames = []
    for fp in files:
        if not fp.exists():
            raise FileNotFoundError(f"Missing FIRMS file: {fp}")
        df = pd.read_csv(
            fp,
            usecols=usecols,
            dtype={
                "acq_date": "string",
                "acq_time": "string",
                "satellite": "string",
                "confidence": "string",
                "daynight": "string",
            },
        )
        df["acq_time"] = df["acq_time"].fillna("0000").str.strip().str.zfill(4)
        frames.append(df)

    raw_firms = pd.concat(frames, ignore_index=True)
    print(f"Read {len(raw_firms):,} total VIIRS rows across {len(files)} file(s).")

    firms = raw_firms.loc[_is_valid_confidence(raw_firms["confidence"])].copy()
    if firms.empty:
        sample_vals = raw_firms["confidence"].dropna().unique().tolist()[:10]
        raise ValueError(
            f"0 detections matched nominal/high confidence. Sample raw confidence values: {sample_vals}"
        )

    firms["daynight"] = firms["daynight"].fillna("D").str.strip().str.upper()
    firms["satellite"] = firms["satellite"].fillna("VIIRS").str.strip()
    firms["frp"] = (
        pd.to_numeric(firms["frp"], errors="coerce").fillna(0.0).clip(lower=0.0)
    )
    firms["bright_ti4"] = pd.to_numeric(firms["bright_ti4"], errors="coerce").fillna(
        0.0
    )
    firms = firms.dropna(subset=["latitude", "longitude", "acq_date"]).reset_index(
        drop=True
    )
    print(f"Retained {len(firms):,} nominal/high-confidence VIIRS detections.")
    return firms


def run_audit(use_48h: bool = False) -> dict:
    if not SOURCES_PARQUET.exists() or not VOLCANOES_PARQUET.exists():
        raise FileNotFoundError(
            "Reference Parquet indices missing. Run 'python -m pipeline.build_reference_index' first."
        )
    firms = load_firms(use_48h=use_48h)
    sources = pd.read_parquet(SOURCES_PARQUET)
    volcanoes = pd.read_parquet(VOLCANOES_PARQUET)

    # Stage 2: Haversine DBSCAN
    coords_rad = np.radians(firms[["latitude", "longitude"]].to_numpy())
    db = DBSCAN(
        eps=DBSCAN_EPS_KM / EARTH_RADIUS_KM,
        min_samples=DBSCAN_MIN_SAMPLES,
        metric="haversine",
        algorithm="ball_tree",
    )
    firms["raw_cluster"] = db.fit_predict(coords_rad)
    clustered = firms[firms["raw_cluster"] != -1].copy()

    # Temporal persistence filter: distinct_days >= 2
    day_counts = clustered.groupby("raw_cluster")["acq_date"].nunique()
    persistent_ids = day_counts[day_counts >= MIN_DISTINCT_DAYS].index
    clustered = clustered[clustered["raw_cluster"].isin(persistent_ids)].copy()
    print(f"Retained {len(persistent_ids):,} multi-day persistent thermal clusters.")

    # Stage 3: Cluster feature extraction
    records = []
    detections_by_cluster: dict[str, list[dict]] = {}

    for idx, (_, grp) in enumerate(clustered.groupby("raw_cluster"), start=1):
        cluster_id = f"CLU-{idx:06d}"
        weights = np.maximum(grp["frp"].to_numpy(), 0.1)
        lats = grp["latitude"].to_numpy()
        lons = grp["longitude"].to_numpy()

        c_lat, c_lon = weighted_spherical_centroid(lats, lons, weights)

        # Antimeridian-safe spatial spread (meters) around FRP-weighted centroid
        dlat = np.radians(lats - c_lat)
        dlon = (np.radians(lons - c_lon) + np.pi) % (2.0 * np.pi) - np.pi
        a = (
            np.sin(dlat / 2.0) ** 2
            + np.cos(np.radians(c_lat))
            * np.cos(np.radians(lats))
            * np.sin(dlon / 2.0) ** 2
        )
        dist_m = (
            2.0 * EARTH_RADIUS_KM * 1000.0 * np.arcsin(np.sqrt(np.clip(a, 0.0, 1.0)))
        )
        spread_m = float(np.std(dist_m))

        n_det = int(len(grp))
        d_days = int(grp["acq_date"].nunique())
        night_ratio = float((grp["daynight"] == "N").sum() / n_det)
        mean_frp = float(grp["frp"].mean())
        max_frp = float(grp["frp"].max())

        sorted_grp = grp.sort_values(["acq_date", "acq_time"])
        last_row = sorted_grp.iloc[-1]
        last_hhmm = str(last_row["acq_time"]).zfill(4)
        last_seen_ts_utc = (
            f"{str(last_row['acq_date'])[:10]}T{last_hhmm[:2]}:{last_hhmm[2:4]}:00Z"
        )

        records.append(
            {
                "cluster_id": cluster_id,
                "lat": round(c_lat, 6),
                "lon": round(c_lon, 6),
                "distinct_days": d_days,
                "detection_count": n_det,
                "night_ratio": round(night_ratio, 3),
                "mean_frp_mw": round(mean_frp, 2),
                "max_frp_mw": round(max_frp, 2),
                "spatial_spread_m": round(spread_m, 1),
                "first_seen_utc": str(sorted_grp["acq_date"].iloc[0]),
                "last_seen_utc": str(last_row["acq_date"]),
                "last_seen_ts_utc": last_seen_ts_utc,
            }
        )

        det_rows = sorted_grp[
            ["acq_date", "acq_time", "satellite", "frp", "daynight", "bright_ti4"]
        ].to_dict(orient="records")
        detections_by_cluster[cluster_id] = det_rows

    df_clu = pd.DataFrame(records)
    if df_clu.empty:
        raise RuntimeError("No persistent clusters found; check input FIRMS files.")

    # Stage 4: 3D Unit-Sphere cKDTree Spatial Joins & Offline ISO3 Country Attribution
    clu_xyz = latlon_to_unit_xyz(df_clu["lat"].to_numpy(), df_clu["lon"].to_numpy())
    volc_xyz = latlon_to_unit_xyz(
        volcanoes["lat"].to_numpy(), volcanoes["lon"].to_numpy()
    )
    src_xyz = latlon_to_unit_xyz(sources["lat"].to_numpy(), sources["lon"].to_numpy())

    volc_tree = cKDTree(volc_xyz)
    volc_chord, volc_idx = volc_tree.query(clu_xyz, k=1)
    volc_dist_km = chord_to_km(volc_chord)

    src_tree = cKDTree(src_xyz)
    src_chords, src_idxs = src_tree.query(clu_xyz, k=3)
    src_dists_km = chord_to_km(src_chords)

    # mode=1 runs single-threaded KDTree lookup (avoids Windows multiprocessing spawn overhead)
    geo_hits = rg.search(list(zip(df_clu["lat"], df_clu["lon"])), mode=1)

    features = []
    detail_map = {}

    for i, row in df_clu.iterrows():
        d_volc = float(volc_dist_km[i])
        d_fac = float(src_dists_km[i, 0])
        nearest_src = sources.iloc[int(src_idxs[i, 0])]
        nearest_volc = volcanoes.iloc[int(volc_idx[i])]

        iso2 = geo_hits[i].get("cc", "").strip().upper()
        iso3 = (
            ISO2_TO_ISO3.get(iso2)
            or (iso2 if iso2 else None)
            or str(nearest_src["iso3_country"])
        )

        if d_volc <= VOLCANO_RADIUS_KM:
            classification = "VOLCANIC_ACTIVITY"
            priority_score = 0.0
            ath_score = 0.0
        else:
            if d_fac <= CATALOGED_RADIUS_KM:
                classification = "CATALOGED_MATCH"
            elif d_fac <= PERIPHERAL_RADIUS_KM:
                classification = "PERIPHERAL_ANOMALY"
            else:
                classification = "UNINVENTORIED_CANDIDATE"

            priority_score = float(
                row["distinct_days"]
                * np.log1p(row["mean_frp_mw"])
                * (1.0 + row["night_ratio"])
            )
            compactness_bonus = 1.0 + (1.0 / (1.0 + row["spatial_spread_m"] / 100.0))
            steadiness_factor = min(
                1.5, (row["mean_frp_mw"] / max(row["max_frp_mw"], 1.0)) + 0.5
            )
            ath_score = float(priority_score * compactness_bonus * steadiness_factor)

        is_ath_chronic = bool(
            classification in {"UNINVENTORIED_CANDIDATE", "PERIPHERAL_ANOMALY"}
            and row["distinct_days"] >= 3
            and row["night_ratio"] >= 0.35
            and row["spatial_spread_m"] <= 250.0
        )

        nearest_3 = []
        for rank in range(3):
            s_row = sources.iloc[int(src_idxs[i, rank])]
            nearest_3.append(
                {
                    "source_id": str(s_row["source_id"]),
                    "source_name": str(s_row["source_name"]),
                    "sector": str(s_row["sector"]),
                    "subsector": str(s_row["subsector"]),
                    "iso3_country": str(s_row["iso3_country"]),
                    "distance_km": round(float(src_dists_km[i, rank]), 2),
                    "lat": float(s_row["lat"]),
                    "lon": float(s_row["lon"]),
                }
            )

        props = {
            "cluster_id": row["cluster_id"],
            "iso3_country": iso3,
            "classification": classification,
            "priority_score": round(priority_score, 2),
            "ath_score": round(ath_score, 2),
            "after_the_headlines_chronic": is_ath_chronic,
            "distinct_days": int(row["distinct_days"]),
            "detection_count": int(row["detection_count"]),
            "night_ratio": float(row["night_ratio"]),
            "mean_frp_mw": float(row["mean_frp_mw"]),
            "max_frp_mw": float(row["max_frp_mw"]),
            "spatial_spread_m": float(row["spatial_spread_m"]),
            "first_seen_utc": row["first_seen_utc"],
            "last_seen_utc": row["last_seen_utc"],
            "last_seen_ts_utc": row["last_seen_ts_utc"],
            "nearest_facility": nearest_3[0],
            "nearest_volcano": {
                "name": str(nearest_volc["volcano_name"]),
                "distance_km": round(d_volc, 2),
            },
        }

        features.append(
            {
                "type": "Feature",
                "geometry": {"type": "Point", "coordinates": [row["lon"], row["lat"]]},
                "properties": props,
            }
        )
        detail_map[row["cluster_id"]] = {
            **props,
            "lat": row["lat"],
            "lon": row["lon"],
            "nearest_facilities": nearest_3,
            "detections": detections_by_cluster[row["cluster_id"]],
        }

    features.sort(key=lambda f: f["properties"]["priority_score"], reverse=True)

    geojson_payload = {"type": "FeatureCollection", "features": features}
    summary_counts = (
        pd.Series([f["properties"]["classification"] for f in features])
        .value_counts()
        .to_dict()
    )
    uninv_countries = (
        pd.Series(
            [
                f["properties"]["iso3_country"]
                for f in features
                if f["properties"]["classification"] == "UNINVENTORIED_CANDIDATE"
            ]
        )
        .value_counts()
        .head(15)
        .to_dict()
    )

    audit_bundle = {
        "generated_at_utc": datetime.now(timezone.utc).isoformat(),
        "total_detections_processed": int(len(firms)),
        "total_persistent_clusters": int(len(features)),
        "classification_counts": summary_counts,
        "after_the_headlines_chronic_count": int(
            sum(1 for f in features if f["properties"]["after_the_headlines_chronic"])
        ),
        "top_countries_uninventoried": uninv_countries,
        "date_range_utc": {
            "start": str(firms["acq_date"].min()),
            "end": str(firms["acq_date"].max()),
        },
        "details_by_id": detail_map,
    }

    PROCESSED_DIR.mkdir(parents=True, exist_ok=True)
    AUDIT_GEOJSON.write_text(json.dumps(geojson_payload), encoding="utf-8")
    AUDIT_JSON.write_text(json.dumps(audit_bundle), encoding="utf-8")
    print(f"Audit complete: {len(features):,} clusters written to {AUDIT_GEOJSON}")
    return audit_bundle


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--48h",
        dest="use_48h",
        action="store_true",
        help="Use lightweight 48h global FIRMS fixture",
    )
    args = parser.parse_args()
    run_audit(use_48h=args.use_48h)
