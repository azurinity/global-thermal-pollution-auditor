# HEADER

- **Source Directory:** `C:\Mnr\global-thermal-pollution-auditor\apps`
- **Total Files:** 30

**Contents:**
- backend/app/config.py
- backend/app/main.py
- backend/pipeline/build_reference_index.py
- backend/pipeline/cluster_hotspots.py
- frontend/index.html
- frontend/src/App.css
- frontend/src/App.tsx
- frontend/src/components/ExternalLinkBadge.tsx
- frontend/src/components/MetricCard.tsx
- frontend/src/components/ThemeToggle.tsx
- frontend/src/config/audit.ts
- frontend/src/context/theme/index.ts
- frontend/src/context/theme/ThemeContext.ts
- frontend/src/context/theme/ThemeProvider.tsx
- frontend/src/context/theme/useTheme.ts
- frontend/src/features/filters/FilterSidebar.tsx
- frontend/src/features/inspector/ClusterDrawer.tsx
- frontend/src/features/inspector/OverpassTimeline.tsx
- frontend/src/features/map/AuditMap.tsx
- frontend/src/features/map/MapHud.tsx
- frontend/src/hooks/useAuditData.ts
- frontend/src/index.css
- frontend/src/main.tsx
- frontend/src/services/auditApi.ts
- frontend/src/theme/applyTheme.ts
- frontend/src/theme/index.ts
- frontend/src/theme/themes.ts
- frontend/src/theme/types.ts
- frontend/src/types/audit.ts
- frontend/src/utils/clusterFilter.ts

---

# FILES
## backend/app/config.py

```python
from pathlib import Path

# Resolve repository root (three levels up from apps/backend/app/config.py)
REPO_ROOT = Path(__file__).resolve().parents[3]
DATA_DIR = REPO_ROOT / "data"
RAW_DIR = DATA_DIR / "raw"
PROCESSED_DIR = DATA_DIR / "processed"

# Exact local raw dataset paths
CLIMATE_TRACE_CSV = RAW_DIR / "climatetrace" / "DATA" / "emissions_co2e_100yr_v5_13_0.csv"
GVP_VOLCANO_XLS = RAW_DIR / "volcanoes" / "GVP_Volcano_List_Holocene_202612120332.xls"

FIRMS_7D_FILES = [
    RAW_DIR / "firms" / "J1_VIIRS_C2_Global_7d.csv",
    RAW_DIR / "firms" / "J2_VIIRS_C2_Global_7d.csv",
]
FIRMS_48H_FILES = [
    RAW_DIR / "firms" / "J1_VIIRS_C2_Global_48h.csv",
    RAW_DIR / "firms" / "J2_VIIRS_C2_Global_48h.csv",
]

# Processed artifacts
SOURCES_PARQUET = PROCESSED_DIR / "global_sources.parquet"
VOLCANOES_PARQUET = PROCESSED_DIR / "global_volcanoes.parquet"
AUDIT_JSON = PROCESSED_DIR / "audit_clusters.json"
AUDIT_GEOJSON = PROCESSED_DIR / "audit_clusters.geojson"

# Spatial & clustering parameters
EARTH_RADIUS_KM = 6371.0
DBSCAN_EPS_KM = 0.50          # 500 m radius
DBSCAN_MIN_SAMPLES = 3
MIN_DISTINCT_DAYS = 2
VOLCANO_RADIUS_KM = 5.0
CATALOGED_RADIUS_KM = 1.5
PERIPHERAL_RADIUS_KM = 5.0
```

## backend/app/main.py

```python
import csv
import io
import json
from datetime import date, datetime
from functools import lru_cache
from typing import Literal

import pandas as pd
from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from app.config import (
    AUDIT_GEOJSON,
    AUDIT_JSON,
    SOURCES_PARQUET,
    VOLCANOES_PARQUET,
)

app = FastAPI(
    title="Global Uninventoried Thermal Pollution Auditor API",
    version="2.0.0",
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)

SortField = Literal[
    "priority_score",
    "ath_score",
    "mean_frp_mw",
    "max_frp_mw",
    "distinct_days",
    "detection_count",
    "spatial_spread_m",
    "nearest_facility_km",
    "last_seen_utc",
]


def _parse_iso_day(value: str | None) -> date | None:
    if not value:
        return None
    try:
        return datetime.strptime(value[:10], "%Y-%m-%d").date()
    except ValueError:
        return None


def parse_bbox(bbox: str | None) -> tuple[float, float, float, float] | None:
    if not bbox or not bbox.strip():
        return None
    parts = [p.strip() for p in bbox.split(",")]
    if len(parts) != 4:
        raise HTTPException(
            status_code=422,
            detail="bbox must be 'min_lon,min_lat,max_lon,max_lat'",
        )
    try:
        min_lon, min_lat, max_lon, max_lat = (float(x) for x in parts)
    except ValueError as exc:
        raise HTTPException(
            status_code=422,
            detail="bbox coordinates must be valid floats",
        ) from exc
    return (min_lon, min_lat, max_lon, max_lat)


def point_in_bbox(
    lon: float,
    lat: float,
    bounds: tuple[float, float, float, float],
) -> bool:
    min_lon, min_lat, max_lon, max_lat = bounds
    if lat < min_lat or lat > max_lat:
        return False
    if min_lon <= max_lon:
        return min_lon <= lon <= max_lon
    # Antimeridian wrap support
    return lon >= min_lon or lon <= max_lon


@lru_cache(maxsize=1)
def load_audit_data() -> tuple[dict, dict, frozenset[str], date | None]:
    if not AUDIT_GEOJSON.exists() or not AUDIT_JSON.exists():
        raise RuntimeError(
            "Processed audit files missing. Run pipeline/cluster_hotspots.py first."
        )
    geojson = json.loads(AUDIT_GEOJSON.read_text(encoding="utf-8"))
    bundle = json.loads(AUDIT_JSON.read_text(encoding="utf-8"))

    dual_sat_ids: set[str] = set()
    for cid, detail in bundle.get("details_by_id", {}).items():
        sats = {d.get("satellite") for d in detail.get("detections", [])}
        if {"N20", "N21"}.issubset(sats):
            dual_sat_ids.add(cid)

    ref_end_day = _parse_iso_day(bundle.get("date_range_utc", {}).get("end"))
    return geojson, bundle, frozenset(dual_sat_ids), ref_end_day


@lru_cache(maxsize=1)
def load_facilities_df() -> pd.DataFrame:
    if not SOURCES_PARQUET.exists():
        return pd.DataFrame()
    df = pd.read_parquet(SOURCES_PARQUET).dropna(subset=["lat", "lon"])
    if "annual_co2e_tonnes" in df.columns:
        df = df.sort_values("annual_co2e_tonnes", ascending=False)
    return df


@lru_cache(maxsize=1)
def load_volcanoes_df() -> pd.DataFrame:
    if not VOLCANOES_PARQUET.exists():
        return pd.DataFrame()
    return pd.read_parquet(VOLCANOES_PARQUET).dropna(subset=["lat", "lon"])


def sort_cluster_features(features: list[dict], sort_by: SortField) -> list[dict]:
    if sort_by == "spatial_spread_m":
        features.sort(key=lambda f: f["properties"]["spatial_spread_m"])
    elif sort_by == "nearest_facility_km":
        features.sort(
            key=lambda f: f["properties"]["nearest_facility"]["distance_km"],
            reverse=True,
        )
    elif sort_by == "distinct_days":
        features.sort(
            key=lambda f: (
                f["properties"]["distinct_days"],
                f["properties"]["ath_score"],
            ),
            reverse=True,
        )
    elif sort_by == "last_seen_utc":
        features.sort(
            key=lambda f: (
                f["properties"]["last_seen_utc"],
                f["properties"]["ath_score"],
            ),
            reverse=True,
        )
    else:
        features.sort(key=lambda f: f["properties"][sort_by], reverse=True)
    return features


def filter_features(
    classification: str | None = None,
    iso3: str | None = None,
    bbox: str | None = None,
    min_lat: float = -90.0,
    max_lat: float = 90.0,
    min_days: int = 2,
    max_days: int = 8,
    min_night_ratio: float = 0.0,
    max_night_ratio: float = 1.0,
    min_frp: float = 0.0,
    max_frp: float = 200.0,
    min_steadiness: float = 0.1,
    max_spread_m: float = 500.0,
    min_detections: int = 3,
    min_facility_km: float = 0.0,
    max_facility_km: float = 250.0,
    min_volcano_km: float = 0.0,
    sectors: str | None = None,
    recency_hours: int | None = None,
    dual_satellite_only: bool = False,
    min_score: float = 0.0,
    after_headlines_only: bool = False,
    search: str | None = None,
    sort_by: SortField = "priority_score",
) -> list[dict]:
    geojson, _, dual_sat_ids, ref_end_day = load_audit_data()
    bounds = parse_bbox(bbox)

    allowed_classes = (
        {c.strip() for c in classification.split(",") if c.strip()}
        if classification is not None
        else None
    )
    allowed_countries = (
        {c.strip().upper() for c in iso3.split(",") if c.strip()} if iso3 else None
    )
    allowed_sectors = (
        {s.strip() for s in sectors.split(",") if s.strip()} if sectors else None
    )

    eff_min_lat = min(min_lat, max_lat)
    eff_max_lat = max(min_lat, max_lat)
    max_age_days = (
        max(1, round(recency_hours / 24))
        if recency_hours is not None and recency_hours > 0
        else None
    )
    q = search.strip().lower() if search else None

    out: list[dict] = []
    for feat in geojson["features"]:
        p = feat["properties"]
        lon, lat = feat["geometry"]["coordinates"]

        if allowed_classes is not None and p["classification"] not in allowed_classes:
            continue
        if after_headlines_only and not p.get("after_the_headlines_chronic", False):
            continue
        if allowed_countries and p["iso3_country"].upper() not in allowed_countries:
            continue
        if bounds and not point_in_bbox(lon, lat, bounds):
            continue
        if lat < eff_min_lat or lat > eff_max_lat:
            continue

        days = p["distinct_days"]
        if days < min_days or (max_days < 8 and days > max_days):
            continue

        if min_detections > 3 and p["detection_count"] < min_detections:
            continue

        night = p["night_ratio"]
        if night < min_night_ratio - 1e-6 or night > max_night_ratio + 1e-6:
            continue

        if max_spread_m < 500.0 and p["spatial_spread_m"] > max_spread_m:
            continue

        mean_frp = p["mean_frp_mw"]
        if mean_frp < min_frp or (max_frp < 200.0 and mean_frp > max_frp):
            continue

        if min_steadiness > 0.101:
            max_frp_val = p["max_frp_mw"]
            steadiness = (
                min(1.0, max(0.0, mean_frp / max_frp_val)) if max_frp_val > 0 else 1.0
            )
            if steadiness + 1e-6 < min_steadiness:
                continue

        fac = p["nearest_facility"]
        fac_dist = fac["distance_km"]
        if fac_dist < min_facility_km or (
            max_facility_km < 250.0 and fac_dist > max_facility_km
        ):
            continue

        if allowed_sectors and fac["sector"] not in allowed_sectors:
            continue

        if (
            min_volcano_km > 0.0
            and p["nearest_volcano"]["distance_km"] < min_volcano_km
        ):
            continue

        if dual_satellite_only and p["cluster_id"] not in dual_sat_ids:
            continue

        if max_age_days is not None and ref_end_day is not None:
            last_day = _parse_iso_day(p.get("last_seen_utc"))
            if last_day is not None:
                age_days = max(0, (ref_end_day - last_day).days)
                if age_days > max_age_days:
                    continue

        if min_score > 0.0 and p.get("priority_score", 0.0) < min_score:
            continue

        if q:
            haystack = (
                f"{p['cluster_id']} {p['iso3_country']} "
                f"{fac['source_name']} {fac['subsector']} "
                f"{p['nearest_volcano']['name']}"
            ).lower()
            if q not in haystack:
                continue

        out.append(feat)

    return sort_cluster_features(out, sort_by)


@app.get("/api/summary")
def get_summary():
    _, bundle, dual_sat_ids, _ = load_audit_data()
    summary = {k: v for k, v in bundle.items() if k != "details_by_id"}
    summary["dual_satellite_confirmed_count"] = len(dual_sat_ids)
    return summary


@app.get("/api/clusters")
def get_clusters(
    classification: str | None = None,
    iso3: str | None = None,
    bbox: str | None = None,
    min_lat: float = Query(-90.0, ge=-90.0, le=90.0),
    max_lat: float = Query(90.0, ge=-90.0, le=90.0),
    min_days: int = Query(2, ge=1),
    max_days: int = Query(8, ge=1),
    min_night_ratio: float = Query(0.0, ge=0.0, le=1.0),
    max_night_ratio: float = Query(1.0, ge=0.0, le=1.0),
    min_frp: float = Query(0.0, ge=0.0),
    max_frp: float = Query(200.0, ge=0.0),
    min_steadiness: float = Query(0.1, ge=0.0, le=1.0),
    max_spread_m: float = Query(500.0, ge=1.0),
    min_detections: int = Query(3, ge=1),
    min_facility_km: float = Query(0.0, ge=0.0),
    max_facility_km: float = Query(250.0, ge=0.0),
    min_volcano_km: float = Query(0.0, ge=0.0),
    sectors: str | None = None,
    recency_hours: int | None = Query(None, ge=1),
    dual_satellite_only: bool = False,
    min_score: float = Query(0.0, ge=0.0),
    after_headlines_only: bool = False,
    search: str | None = None,
    sort_by: SortField = "priority_score",
    limit: int = Query(1000, ge=0, le=5000),
):
    filtered = filter_features(
        classification=classification,
        iso3=iso3,
        bbox=bbox,
        min_lat=min_lat,
        max_lat=max_lat,
        min_days=min_days,
        max_days=max_days,
        min_night_ratio=min_night_ratio,
        max_night_ratio=max_night_ratio,
        min_frp=min_frp,
        max_frp=max_frp,
        min_steadiness=min_steadiness,
        max_spread_m=max_spread_m,
        min_detections=min_detections,
        min_facility_km=min_facility_km,
        max_facility_km=max_facility_km,
        min_volcano_km=min_volcano_km,
        sectors=sectors,
        recency_hours=recency_hours,
        dual_satellite_only=dual_satellite_only,
        min_score=min_score,
        after_headlines_only=after_headlines_only,
        search=search,
        sort_by=sort_by,
    )
    sliced = filtered if limit == 0 else filtered[:limit]
    return {
        "type": "FeatureCollection",
        "total_matched": len(filtered),
        "returned_count": len(sliced),
        "features": sliced,
    }


@app.get("/api/clusters/{cluster_id}")
def get_cluster_detail(cluster_id: str):
    _, bundle, _, _ = load_audit_data()
    detail = bundle["details_by_id"].get(cluster_id)
    if not detail:
        raise HTTPException(status_code=404, detail=f"Cluster {cluster_id} not found")
    return detail


@app.get("/api/facilities")
def get_facilities(
    bbox: str | None = None,
    sectors: str | None = None,
    iso3: str | None = None,
    search: str | None = None,
    limit: int = Query(1500, ge=1, le=5000),
):
    df = load_facilities_df()
    if df.empty:
        return {"type": "FeatureCollection", "total_matched": 0, "features": []}

    bounds = parse_bbox(bbox)
    sub = df

    if bounds:
        min_lon, min_lat, max_lon, max_lat = bounds
        lat_mask = (sub["lat"] >= min_lat) & (sub["lat"] <= max_lat)
        if min_lon <= max_lon:
            lon_mask = (sub["lon"] >= min_lon) & (sub["lon"] <= max_lon)
        else:
            lon_mask = (sub["lon"] >= min_lon) | (sub["lon"] <= max_lon)
        sub = sub[lat_mask & lon_mask]

    if sectors:
        allowed_sectors = [s.strip() for s in sectors.split(",") if s.strip()]
        if allowed_sectors:
            sub = sub[sub["sector"].isin(allowed_sectors)]

    if iso3:
        allowed_iso = [c.strip().upper() for c in iso3.split(",") if c.strip()]
        if allowed_iso:
            sub = sub[sub["iso3_country"].str.upper().isin(allowed_iso)]

    if search and search.strip():
        q = search.strip()
        sub = sub[
            sub["source_name"].str.contains(q, case=False, na=False)
            | sub["subsector"].str.contains(q, case=False, na=False)
        ]

    total_matched = int(len(sub))
    head = sub.head(limit)

    source_ids: list[str] = head["source_id"].astype(str).tolist()
    source_names: list[str] = head["source_name"].astype(str).tolist()
    iso3_codes: list[str] = head["iso3_country"].astype(str).tolist()
    sector_vals: list[str] = head["sector"].astype(str).tolist()
    subsector_vals: list[str] = head["subsector"].astype(str).tolist()
    source_types: list[str] = (
        head["source_type"].fillna("unspecified").astype(str).tolist()
        if "source_type" in head.columns
        else ["unspecified"] * len(head)
    )
    lats: list[float] = head["lat"].to_numpy(dtype=float).tolist()
    lons: list[float] = head["lon"].to_numpy(dtype=float).tolist()
    co2e_vals: list[float] = (
        head["annual_co2e_tonnes"].fillna(0.0).to_numpy(dtype=float).tolist()
        if "annual_co2e_tonnes" in head.columns
        else [0.0] * len(head)
    )

    features = [
        {
            "type": "Feature",
            "geometry": {
                "type": "Point",
                "coordinates": [lon, lat],
            },
            "properties": {
                "source_id": sid,
                "source_name": sname,
                "iso3_country": iso,
                "sector": sec,
                "subsector": subsec,
                "source_type": stype,
                "annual_co2e_tonnes": round(co2e, 1),
            },
        }
        for sid, sname, iso, sec, subsec, stype, lat, lon, co2e in zip(
            source_ids,
            source_names,
            iso3_codes,
            sector_vals,
            subsector_vals,
            source_types,
            lats,
            lons,
            co2e_vals,
        )
    ]

    return {
        "type": "FeatureCollection",
        "total_matched": total_matched,
        "features": features,
    }


@app.get("/api/volcanoes")
def get_volcanoes(
    bbox: str | None = None,
    search: str | None = None,
    limit: int = Query(1500, ge=1, le=2000),
):
    df = load_volcanoes_df()
    if df.empty:
        return {"type": "FeatureCollection", "total_matched": 0, "features": []}

    bounds = parse_bbox(bbox)
    sub = df

    if bounds:
        min_lon, min_lat, max_lon, max_lat = bounds
        lat_mask = (sub["lat"] >= min_lat) & (sub["lat"] <= max_lat)
        if min_lon <= max_lon:
            lon_mask = (sub["lon"] >= min_lon) & (sub["lon"] <= max_lon)
        else:
            lon_mask = (sub["lon"] >= min_lon) | (sub["lon"] <= max_lon)
        sub = sub[lat_mask & lon_mask]

    if search and search.strip():
        q = search.strip()
        sub = sub[
            sub["volcano_name"].str.contains(q, case=False, na=False)
            | sub["country"].str.contains(q, case=False, na=False)
        ]

    total_matched = int(len(sub))
    head = sub.head(limit)

    volcano_numbers: list[str] = head["volcano_number"].astype(str).tolist()
    volcano_names: list[str] = head["volcano_name"].astype(str).tolist()
    countries: list[str] = head["country"].astype(str).tolist()
    volcano_types: list[str] = (
        head["volcano_type"].fillna("Volcano").astype(str).tolist()
        if "volcano_type" in head.columns
        else ["Volcano"] * len(head)
    )
    lats: list[float] = head["lat"].to_numpy(dtype=float).tolist()
    lons: list[float] = head["lon"].to_numpy(dtype=float).tolist()

    features = [
        {
            "type": "Feature",
            "geometry": {
                "type": "Point",
                "coordinates": [lon, lat],
            },
            "properties": {
                "volcano_number": vnum,
                "volcano_name": vname,
                "country": ctry,
                "volcano_type": vtype,
            },
        }
        for vnum, vname, ctry, vtype, lat, lon in zip(
            volcano_numbers,
            volcano_names,
            countries,
            volcano_types,
            lats,
            lons,
        )
    ]

    return {
        "type": "FeatureCollection",
        "total_matched": total_matched,
        "features": features,
    }


@app.get("/api/export.geojson")
def export_geojson(
    classification: str | None = None,
    iso3: str | None = None,
    bbox: str | None = None,
    min_lat: float = -90.0,
    max_lat: float = 90.0,
    min_days: int = 2,
    max_days: int = 8,
    min_night_ratio: float = 0.0,
    max_night_ratio: float = 1.0,
    min_frp: float = 0.0,
    max_frp: float = 200.0,
    min_steadiness: float = 0.1,
    max_spread_m: float = 500.0,
    min_detections: int = 3,
    min_facility_km: float = 0.0,
    max_facility_km: float = 250.0,
    min_volcano_km: float = 0.0,
    sectors: str | None = None,
    recency_hours: int | None = None,
    dual_satellite_only: bool = False,
    after_headlines_only: bool = False,
    search: str | None = None,
    sort_by: SortField = "priority_score",
):
    filtered = filter_features(
        classification=classification,
        iso3=iso3,
        bbox=bbox,
        min_lat=min_lat,
        max_lat=max_lat,
        min_days=min_days,
        max_days=max_days,
        min_night_ratio=min_night_ratio,
        max_night_ratio=max_night_ratio,
        min_frp=min_frp,
        max_frp=max_frp,
        min_steadiness=min_steadiness,
        max_spread_m=max_spread_m,
        min_detections=min_detections,
        min_facility_km=min_facility_km,
        max_facility_km=max_facility_km,
        min_volcano_km=min_volcano_km,
        sectors=sectors,
        recency_hours=recency_hours,
        dual_satellite_only=dual_satellite_only,
        after_headlines_only=after_headlines_only,
        search=search,
        sort_by=sort_by,
    )
    payload = json.dumps({"type": "FeatureCollection", "features": filtered}, indent=2)
    return StreamingResponse(
        io.BytesIO(payload.encode("utf-8")),
        media_type="application/geo+json",
        headers={
            "Content-Disposition": "attachment; filename=thermal_audit_export.geojson"
        },
    )


@app.get("/api/export.csv")
def export_csv(
    classification: str | None = None,
    iso3: str | None = None,
    bbox: str | None = None,
    min_lat: float = -90.0,
    max_lat: float = 90.0,
    min_days: int = 2,
    max_days: int = 8,
    min_night_ratio: float = 0.0,
    max_night_ratio: float = 1.0,
    min_frp: float = 0.0,
    max_frp: float = 200.0,
    min_steadiness: float = 0.1,
    max_spread_m: float = 500.0,
    min_detections: int = 3,
    min_facility_km: float = 0.0,
    max_facility_km: float = 250.0,
    min_volcano_km: float = 0.0,
    sectors: str | None = None,
    recency_hours: int | None = None,
    dual_satellite_only: bool = False,
    after_headlines_only: bool = False,
    search: str | None = None,
    sort_by: SortField = "priority_score",
):
    filtered = filter_features(
        classification=classification,
        iso3=iso3,
        bbox=bbox,
        min_lat=min_lat,
        max_lat=max_lat,
        min_days=min_days,
        max_days=max_days,
        min_night_ratio=min_night_ratio,
        max_night_ratio=max_night_ratio,
        min_frp=min_frp,
        max_frp=max_frp,
        min_steadiness=min_steadiness,
        max_spread_m=max_spread_m,
        min_detections=min_detections,
        min_facility_km=min_facility_km,
        max_facility_km=max_facility_km,
        min_volcano_km=min_volcano_km,
        sectors=sectors,
        recency_hours=recency_hours,
        dual_satellite_only=dual_satellite_only,
        after_headlines_only=after_headlines_only,
        search=search,
        sort_by=sort_by,
    )
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        [
            "cluster_id",
            "iso3_country",
            "classification",
            "priority_score",
            "ath_score",
            "after_the_headlines_chronic",
            "lat",
            "lon",
            "distinct_days",
            "detection_count",
            "night_ratio",
            "mean_frp_mw",
            "max_frp_mw",
            "spatial_spread_m",
            "first_seen_utc",
            "last_seen_utc",
            "nearest_facility_name",
            "nearest_facility_sector",
            "nearest_facility_km",
            "nearest_volcano_name",
            "nearest_volcano_km",
        ]
    )
    for feat in filtered:
        p = feat["properties"]
        lon, lat = feat["geometry"]["coordinates"]
        writer.writerow(
            [
                p["cluster_id"],
                p["iso3_country"],
                p["classification"],
                p["priority_score"],
                p["ath_score"],
                p["after_the_headlines_chronic"],
                lat,
                lon,
                p["distinct_days"],
                p["detection_count"],
                p["night_ratio"],
                p["mean_frp_mw"],
                p["max_frp_mw"],
                p["spatial_spread_m"],
                p["first_seen_utc"],
                p["last_seen_utc"],
                p["nearest_facility"]["source_name"],
                p["nearest_facility"]["sector"],
                p["nearest_facility"]["distance_km"],
                p["nearest_volcano"]["name"],
                p["nearest_volcano"]["distance_km"],
            ]
        )
    return StreamingResponse(
        io.BytesIO(buf.getvalue().encode("utf-8")),
        media_type="text/csv",
        headers={
            "Content-Disposition": "attachment; filename=thermal_audit_export.csv"
        },
    )
```

## backend/pipeline/build_reference_index.py

```python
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

    header_idx = next(i for i, r in enumerate(rows) if r and "Volcano Name" in r)
    df = pd.DataFrame(rows[header_idx + 1 :], columns=rows[header_idx])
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
```

## backend/pipeline/cluster_hotspots.py

```python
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

ISO2_TO_ISO3 = {
    "AF": "AFG",
    "AL": "ALB",
    "DZ": "DZA",
    "AO": "AGO",
    "AR": "ARG",
    "AM": "ARM",
    "AU": "AUS",
    "AT": "AUT",
    "AZ": "AZE",
    "BH": "BHR",
    "BD": "BGD",
    "BY": "BLR",
    "BE": "BEL",
    "BZ": "BLZ",
    "BJ": "BEN",
    "BT": "BTN",
    "BO": "BOL",
    "BA": "BIH",
    "BW": "BWA",
    "BR": "BRA",
    "BN": "BRN",
    "BG": "BGR",
    "BF": "BFA",
    "BI": "BDI",
    "KH": "KHM",
    "CM": "CMR",
    "CA": "CAN",
    "CF": "CAF",
    "TD": "TCD",
    "CL": "CHL",
    "CN": "CHN",
    "CO": "COL",
    "CG": "COG",
    "CD": "COD",
    "CR": "CRI",
    "CI": "CIV",
    "HR": "HRV",
    "CU": "CUB",
    "CY": "CYP",
    "CZ": "CZE",
    "DK": "DNK",
    "DJ": "DJI",
    "DO": "DOM",
    "EC": "ECU",
    "EG": "EGY",
    "SV": "SLV",
    "GQ": "GNQ",
    "ER": "ERI",
    "EE": "EST",
    "SZ": "SWZ",
    "ET": "ETH",
    "FI": "FIN",
    "FR": "FRA",
    "GA": "GAB",
    "GM": "GMB",
    "GE": "GEO",
    "DE": "DEU",
    "GH": "GHA",
    "GR": "GRC",
    "GT": "GTM",
    "GN": "GIN",
    "GW": "GNB",
    "GY": "GUY",
    "HT": "HTI",
    "HN": "HND",
    "HU": "HUN",
    "IS": "ISL",
    "IN": "IND",
    "ID": "IDN",
    "IR": "IRN",
    "IQ": "IRQ",
    "IE": "IRL",
    "IL": "ISR",
    "IT": "ITA",
    "JM": "JAM",
    "JP": "JPN",
    "JO": "JOR",
    "KZ": "KAZ",
    "KE": "KEN",
    "KP": "PRK",
    "KR": "KOR",
    "KW": "KWT",
    "KG": "KGZ",
    "LA": "LAO",
    "LV": "LVA",
    "LB": "LBN",
    "LS": "LSO",
    "LR": "LBR",
    "LY": "LBY",
    "LT": "LTU",
    "LU": "LUX",
    "MG": "MDG",
    "MW": "MWI",
    "MY": "MYS",
    "ML": "MLI",
    "MR": "MRT",
    "MX": "MEX",
    "MD": "MDA",
    "MN": "MNG",
    "ME": "MNE",
    "MA": "MAR",
    "MZ": "MOZ",
    "MM": "MMR",
    "NA": "NAM",
    "NP": "NPL",
    "NL": "NLD",
    "NZ": "NZL",
    "NI": "NIC",
    "NE": "NER",
    "NG": "NGA",
    "MK": "MKD",
    "NO": "NOR",
    "OM": "OMN",
    "PK": "PAK",
    "PA": "PAN",
    "PG": "PNG",
    "PY": "PRY",
    "PE": "PER",
    "PH": "PHL",
    "PL": "POL",
    "PT": "PRT",
    "QA": "QAT",
    "RO": "ROU",
    "RU": "RUS",
    "RW": "RWA",
    "SA": "SAU",
    "SN": "SEN",
    "RS": "SRB",
    "SL": "SLE",
    "SG": "SGP",
    "SK": "SVK",
    "SI": "SVN",
    "SO": "SOM",
    "ZA": "ZAF",
    "SS": "SSD",
    "ES": "ESP",
    "LK": "LKA",
    "SD": "SDN",
    "SR": "SUR",
    "SE": "SWE",
    "CH": "CHE",
    "SY": "SYR",
    "TW": "TWN",
    "TJ": "TJK",
    "TZ": "TZA",
    "TH": "THA",
    "TL": "TLS",
    "TG": "TGO",
    "TT": "TTO",
    "TN": "TUN",
    "TR": "TUR",
    "TM": "TKM",
    "UG": "UGA",
    "UA": "UKR",
    "AE": "ARE",
    "GB": "GBR",
    "US": "USA",
    "UY": "URY",
    "UZ": "UZB",
    "VE": "VEN",
    "VN": "VNM",
    "YE": "YEM",
    "ZM": "ZMB",
    "ZW": "ZWE",
    "XK": "XKX",
}


def latlon_to_unit_xyz(lat_deg: np.ndarray, lon_deg: np.ndarray) -> np.ndarray:
    lat_rad = np.radians(lat_deg)
    lon_rad = np.radians(lon_deg)
    x = np.cos(lat_rad) * np.cos(lon_rad)
    y = np.cos(lat_rad) * np.sin(lon_rad)
    z = np.sin(lat_rad)
    return np.column_stack((x, y, z))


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
    firms["frp"] = (
        pd.to_numeric(firms["frp"], errors="coerce").fillna(0.0).clip(lower=0.0)
    )
    firms = firms.dropna(subset=["latitude", "longitude", "acq_date"]).reset_index(
        drop=True
    )
    print(f"Retained {len(firms):,} nominal/high-confidence VIIRS detections.")
    return firms


def run_audit(use_48h: bool = False) -> dict:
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

        c_lat = float(np.sum(weights * lats) / np.sum(weights))
        c_lon = float(np.sum(weights * lons) / np.sum(weights))

        # Spatial spread (meters) around FRP-weighted centroid
        dlat = np.radians(lats - c_lat)
        dlon = np.radians(lons - c_lon)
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
                "first_seen_utc": str(grp["acq_date"].min()),
                "last_seen_utc": str(grp["acq_date"].max()),
            }
        )

        det_rows = grp.sort_values(["acq_date", "acq_time"])[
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

        iso2 = geo_hits[i].get("cc", "").upper()
        iso3 = ISO2_TO_ISO3.get(iso2) or str(nearest_src["iso3_country"]) or iso2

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
```

## frontend/index.html

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <link rel="icon" type="image/svg+xml" href="/favicon.svg" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>frontend</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

## frontend/src/App.css

```css
/* Layout Shell */
.app-shell {
  display: flex;
  height: 100vh;
  width: 100vw;
  background: var(--bg-canvas);
  color: var(--text-primary);
}

.app-shell > aside,
.filter-sidebar,
.sidebar {
  width: 368px;
  min-width: 320px;
  height: 100%;
  max-height: 100vh;
  min-height: 0;
  padding: 14px 16px;
  border-right: 1px solid var(--border-default);
  background: var(--bg-surface);
  display: flex;
  flex-direction: column;
  gap: 12px;
  overflow-y: auto;
  overflow-x: hidden;
  overscroll-behavior: contain;
  scrollbar-gutter: stable;
  scrollbar-width: thin;
  scrollbar-color: var(--border-default) transparent;
}

/* Prevent flex-column compression so expanded accordions keep their natural height */
.app-shell > aside > *,
.filter-sidebar > *,
.sidebar > * {
  flex-shrink: 0;
}

/* Keep export buttons pinned at bottom when content fits, and scroll naturally when expanded */
.app-shell > aside > :last-child,
.filter-sidebar > :last-child,
.sidebar > :last-child {
  margin-top: auto;
}

/* Ensure bottom breathing room is preserved when scrolled to the end in Chromium */
.app-shell > aside::after,
.filter-sidebar::after,
.sidebar::after {
  content: "";
  flex: 0 0 4px;
}

/* Subtle theme-aware scrollbar for Chromium / Edge / WebKit */
.app-shell > aside::-webkit-scrollbar,
.filter-sidebar::-webkit-scrollbar,
.sidebar::-webkit-scrollbar {
  width: 6px;
}

.app-shell > aside::-webkit-scrollbar-track,
.filter-sidebar::-webkit-scrollbar-track,
.sidebar::-webkit-scrollbar-track {
  background: transparent;
}

.app-shell > aside::-webkit-scrollbar-thumb,
.filter-sidebar::-webkit-scrollbar-thumb,
.sidebar::-webkit-scrollbar-thumb {
  background: var(--border-default);
  border-radius: 999px;
}

.app-shell > aside::-webkit-scrollbar-thumb:hover,
.filter-sidebar::-webkit-scrollbar-thumb:hover,
.sidebar::-webkit-scrollbar-thumb:hover {
  background: var(--text-muted);
}

.app-main {
  flex: 1;
  position: relative;
  min-width: 0;
}

.map-canvas {
  width: 100%;
  height: 100%;
}

/* Sidebar Header & Footer */
.sidebar__header {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.sidebar__brand {
  display: flex;
  align-items: center;
  gap: 8px;
}

.sidebar__title {
  margin: 0;
  font-size: 15px;
  font-weight: 700;
  line-height: 1.25;
}

.sidebar__subtitle {
  display: block;
  font-size: 11px;
  color: var(--text-secondary);
}

.sidebar__footer {
  margin-top: auto;
  padding-top: 6px;
  display: flex;
  gap: 6px;
}

/* Theme Toggle */
.theme-toggle {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 4px;
  padding: 3px;
  border-radius: 8px;
  background: var(--bg-surface-variant);
  border: 1px solid var(--border-default);
}

.theme-toggle__btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  padding: 4px 6px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  font-size: 11px;
  font-weight: 500;
  cursor: pointer;
  transition: background 0.15s ease, color 0.15s ease;
}

.theme-toggle__btn:hover {
  color: var(--text-primary);
}

.theme-toggle__btn.is-active {
  background: var(--bg-surface-raised);
  color: var(--brand-primary);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.15);
}

/* Kickoff Phrase Lens Card */
.lens-card {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 10px;
  border-radius: 8px;
  background: var(--bg-surface-variant);
  border: 1px solid var(--border-default);
  cursor: pointer;
  transition: border-color 0.15s ease, background 0.15s ease;
}

.lens-card.is-active {
  background: var(--brand-primary-muted);
  border-color: var(--brand-primary);
}

.lens-card__title {
  font-size: 13px;
  font-weight: 600;
  color: var(--brand-primary);
}

.lens-card__desc {
  font-size: 11px;
  color: var(--text-secondary);
  margin-top: 2px;
}

.preset-hint {
  margin: 0;
  font-size: 10px;
  color: var(--brand-primary);
  line-height: 1.35;
}

/* Collapsible Filter Accordions */
.accordion-section {
  border: 1px solid var(--border-default);
  border-radius: 8px;
  background: var(--bg-surface-variant);
  overflow: hidden;
}

.accordion-trigger {
  width: 100%;
  padding: 8px 10px;
  border: none;
  background: transparent;
  color: var(--text-primary);
  font-size: 12px;
  font-weight: 600;
  display: flex;
  align-items: center;
  justify-content: space-between;
  cursor: pointer;
}

.accordion-trigger:hover {
  background: var(--bg-surface-raised);
}

.accordion-trigger__title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.accordion-body {
  padding: 8px 10px 10px;
  border-top: 1px solid var(--border-default);
  background: var(--bg-surface);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

/* Filter Groups & Controls */
.filter-group {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.filter-group__header {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.filter-group__label {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  font-size: 11.5px;
  color: var(--text-secondary);
}

.dual-input-row {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  align-items: end;
}

.compact-field {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 10.5px;
  color: var(--text-secondary);
}

.heatmap-toggle {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid var(--border-default);
  background: var(--bg-canvas);
  font-size: 11px;
  color: var(--text-primary);
  cursor: pointer;
}

.toggle-banner {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 7px 9px;
  border-radius: 6px;
  border: 1px solid var(--border-default);
  background: var(--bg-canvas);
  cursor: pointer;
  transition: border-color 0.15s ease, background 0.15s ease;
}

.toggle-banner.is-active {
  border-color: var(--brand-primary);
  background: var(--brand-primary-muted);
}

.toggle-banner__text {
  display: flex;
  flex-direction: column;
  gap: 1px;
  font-size: 11px;
  line-height: 1.3;
}

.toggle-banner__text strong {
  color: var(--text-primary);
  font-weight: 600;
}

.toggle-banner__text span {
  font-size: 10px;
  color: var(--text-secondary);
}

.text-action-btn {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 2px 6px;
  border: 1px solid var(--border-default);
  border-radius: 5px;
  background: var(--bg-surface-variant);
  color: var(--text-secondary);
  font-size: 10.5px;
  cursor: pointer;
}

.text-action-btn:hover {
  color: var(--text-primary);
  border-color: var(--brand-primary);
}

.classification-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.classification-item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  cursor: pointer;
}

.classification-item__left {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.classification-item__dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  flex-shrink: 0;
}

.classification-item__count {
  font-size: 11px;
  color: var(--text-secondary);
}

.text-input {
  width: 100%;
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid var(--border-default);
  background: var(--bg-canvas);
  color: var(--text-primary);
  font-size: 11.5px;
}

.text-input:focus {
  outline: none;
  border-color: var(--brand-primary);
}

.range-input {
  width: 100%;
  accent-color: var(--brand-primary);
  cursor: pointer;
}

.chip-grid {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.hotspot-chip {
  font-size: 10px;
  padding: 3px 7px;
  border-radius: 4px;
  border: 1px solid var(--border-default);
  background: var(--bg-surface-variant);
  color: var(--text-secondary);
  cursor: pointer;
}

.hotspot-chip:hover {
  color: var(--text-primary);
}

.hotspot-chip.is-active {
  border-color: var(--brand-primary);
  background: var(--brand-primary-muted);
  color: var(--brand-primary);
  font-weight: 600;
}

.export-btn {
  flex: 1;
  padding: 7px 6px;
  border-radius: 6px;
  border: 1px solid var(--border-default);
  background: var(--bg-surface-raised);
  color: var(--text-primary);
  text-decoration: none;
  font-size: 11.5px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 4px;
  cursor: pointer;
  transition: border-color 0.15s ease;
}

.export-btn:hover {
  border-color: var(--brand-primary);
}

/* Global Summary Map HUD & Stacked Legend */
.map-hud-stack {
  position: absolute;
  top: 16px;
  left: 16px;
  display: flex;
  flex-direction: column;
  gap: 6px;
  z-index: 2;
  max-width: calc(100% - 410px);
}

.map-hud {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  background: var(--bg-overlay);
  border: 1px solid var(--border-default);
  border-radius: 8px;
  padding: 8px 14px;
  font-size: 11px;
  backdrop-filter: blur(8px);
}

.map-hud--error {
  position: absolute;
  top: 16px;
  left: 16px;
  z-index: 2;
  color: var(--status-error);
  border-color: var(--status-error);
}

.map-hud__item {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.map-hud__item--divider {
  border-left: 1px solid var(--border-default);
  padding-left: 12px;
}

.map-hud__label {
  color: var(--text-secondary);
}

.map-hud__value {
  font-size: 13px;
}

.hud-pill-btn {
  padding: 2px 8px;
  border-radius: 5px;
  border: 1px solid var(--border-default);
  background: var(--bg-surface-variant);
  color: var(--text-secondary);
  font-size: 11px;
  font-weight: 600;
  cursor: pointer;
  transition: border-color 0.15s ease, color 0.15s ease, background 0.15s ease;
}

.hud-pill-btn:hover {
  color: var(--text-primary);
  border-color: var(--brand-primary);
}

.hud-pill-btn.is-active {
  border-color: var(--brand-primary);
  background: var(--brand-primary-muted);
  color: var(--brand-primary);
}

.map-legend {
  display: inline-flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  align-self: flex-start;
  background: var(--bg-overlay);
  border: 1px solid var(--border-default);
  border-radius: 7px;
  padding: 5px 10px;
  font-size: 10.5px;
  color: var(--text-secondary);
  backdrop-filter: blur(8px);
}

.map-legend__item {
  display: inline-flex;
  align-items: center;
  gap: 5px;
}

.map-legend__item--divider {
  border-left: 1px solid var(--border-default);
  padding-left: 10px;
}

.map-legend__gradient-row {
  display: inline-flex;
  align-items: center;
  gap: 7px;
}

.map-legend__gradient-bar {
  display: inline-block;
  width: 96px;
  height: 7px;
  border-radius: 99px;
}

/* MapLibre Hover Popups */
.cluster-hover-popup .maplibregl-popup-content,
.audit-map-popup .maplibregl-popup-content {
  padding: 8px 10px;
  border-radius: 8px;
  border: 1px solid var(--border-default);
  background: var(--bg-overlay);
  color: var(--text-primary);
  font-size: 11px;
  line-height: 1.4;
  box-shadow: 0 10px 25px rgba(0, 0, 0, 0.35);
}

.cluster-hover-popup .maplibregl-popup-tip,
.audit-map-popup .maplibregl-popup-tip {
  border-top-color: var(--bg-overlay);
}

/* Cluster Inspection Drawer */
.cluster-drawer {
  position: absolute;
  top: 16px;
  right: 16px;
  width: 365px;
  max-height: calc(100vh - 32px);
  overflow-y: auto;
  background: var(--bg-overlay);
  border: 1px solid var(--border-default);
  border-radius: 10px;
  padding: 16px;
  backdrop-filter: blur(10px);
  z-index: 3;
  display: flex;
  flex-direction: column;
  gap: 12px;
  box-shadow: 0 12px 32px rgba(0, 0, 0, 0.32);
}

.cluster-drawer__header {
  display: flex;
  justify-content: space-between;
  align-items: flex-start;
  gap: 8px;
}

.cluster-drawer__id-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.cluster-drawer__title {
  margin: 0;
  font-size: 16px;
  font-weight: 700;
}

.cluster-drawer__iso {
  font-size: 11px;
  font-weight: 600;
  padding: 2px 6px;
  border-radius: 4px;
  background: var(--bg-surface-variant);
  border: 1px solid var(--border-default);
  color: var(--text-secondary);
}

.cluster-drawer__coords {
  margin: 2px 0 0;
  font-size: 12px;
  color: var(--text-secondary);
}

.icon-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 4px;
  border: none;
  border-radius: 6px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.icon-btn:hover {
  background: var(--bg-surface-raised);
  color: var(--text-primary);
}

.cluster-drawer__badges {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

.status-pill {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 11px;
  font-weight: 600;
  padding: 3px 8px;
  border-radius: 999px;
  border: 1px solid var(--border-default);
}

.status-pill--ath {
  background: var(--brand-primary-muted);
  color: var(--brand-primary);
  border-color: var(--brand-primary);
}

.status-pill--dual {
  background: rgba(6, 182, 212, 0.14);
  color: #22d3ee;
  border-color: rgba(6, 182, 212, 0.35);
}

.status-pill--single {
  background: var(--bg-surface-variant);
  color: var(--text-secondary);
  border-color: var(--border-default);
}

.signature-callout {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 10px 12px;
  border-radius: 8px;
  border: 1px solid var(--border-default);
  background: var(--bg-surface-variant);
  font-size: 12px;
  line-height: 1.45;
  color: var(--text-secondary);
}

.signature-callout svg {
  flex-shrink: 0;
  margin-top: 2px;
  color: var(--brand-primary);
}

.signature-callout p {
  margin: 0;
}

.metric-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
}

.metric-card {
  background: var(--bg-surface-raised);
  border: 1px solid var(--border-default);
  padding: 8px;
  border-radius: 6px;
  font-size: 12px;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.metric-card__label {
  color: var(--text-secondary);
  font-size: 11px;
}

.metric-card__value {
  font-size: 13px;
}

.drawer-section {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.drawer-section__title {
  margin: 0;
  font-size: 12px;
  font-weight: 600;
  color: var(--text-secondary);
  display: flex;
  align-items: center;
  gap: 6px;
}

.clearance-card {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--bg-surface-variant);
  border: 1px solid var(--border-default);
  font-size: 12px;
}

.clearance-card strong {
  display: block;
  color: var(--text-primary);
}

.clearance-card span {
  font-size: 11px;
  color: var(--text-secondary);
}

.clearance-distance {
  font-weight: 600;
  color: #a78bfa;
  white-space: nowrap;
}

.facility-card {
  background: var(--bg-surface-variant);
  border: 1px solid var(--border-default);
  padding: 6px 8px;
  border-radius: 6px;
}

.facility-card--primary {
  background: var(--bg-surface-raised);
  border-left: 3px solid #38bdf8;
}

.facility-card__top {
  display: flex;
  justify-content: space-between;
  align-items: baseline;
  gap: 6px;
  font-size: 12px;
}

.facility-card__meta {
  font-size: 11px;
  color: var(--text-secondary);
  margin-top: 2px;
}

.verification-links {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
}

.external-link-badge {
  font-size: 11px;
  color: var(--brand-primary);
  text-decoration: none;
  display: inline-flex;
  align-items: center;
  gap: 3px;
}

.external-link-badge:hover {
  text-decoration: underline;
}

/* Overpass Timeline Bar Chart */
.drawer-empty-note {
  margin: 0;
  font-size: 11.5px;
  color: var(--text-secondary);
}

.overpass-timeline {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border-radius: 6px;
  background: var(--bg-surface-variant);
  border: 1px solid var(--border-default);
}

.overpass-timeline__legend {
  display: flex;
  align-items: center;
  gap: 10px;
  font-size: 10.5px;
  color: var(--text-secondary);
}

.overpass-timeline__legend span {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.legend-swatch {
  display: inline-block;
  width: 8px;
  height: 8px;
  border-radius: 2px;
}

.legend-swatch--night {
  background: #38bdf8;
}

.legend-swatch--day {
  background: #fbbf24;
}

.overpass-timeline__sats {
  margin-left: auto;
  font-weight: 600;
  color: var(--text-primary);
}

.overpass-bars {
  display: flex;
  align-items: flex-end;
  gap: 3px;
  height: 76px;
  padding-top: 4px;
  border-bottom: 1px solid var(--border-default);
}

.overpass-bar-col {
  flex: 1;
  min-width: 3px;
  height: 100%;
  display: flex;
  align-items: flex-end;
}

.overpass-bar {
  width: 100%;
  border-radius: 2px 2px 0 0;
  transition: opacity 0.15s ease;
}

.overpass-bar:hover {
  opacity: 0.8;
}

.overpass-bar--night {
  background: #38bdf8;
}

.overpass-bar--day {
  background: #fbbf24;
}

.overpass-timeline__axis {
  display: flex;
  justify-content: space-between;
  font-size: 10px;
  color: var(--text-secondary);
}
```

## frontend/src/App.tsx

```tsx
import "./App.css";
import { FilterSidebar } from "./features/filters/FilterSidebar";
import { ClusterDrawer } from "./features/inspector/ClusterDrawer";
import { AuditMap } from "./features/map/AuditMap";
import { MapHud } from "./features/map/MapHud";
import { useAuditData } from "./hooks/useAuditData";

export default function App() {
  const {
    summary,
    filters,
    activePresetId,
    viewportBounds,
    featureCollection,
    totalMatchedCount,
    facilitiesCollection,
    volcanoesCollection,
    activeCluster,
    isLoadingClusters,
    error,
    handleViewportChange,
    updateFilter,
    patchFilters,
    toggleClassification,
    toggleCountry,
    applyRegionPreset,
    toggleSector,
    applyInvestigativePreset,
    resetFilters,
    selectClusterById,
    clearActiveCluster,
  } = useAuditData();

  return (
    <div className="app-shell">
      <FilterSidebar
        summary={summary}
        filters={filters}
        activePresetId={activePresetId}
        viewportBounds={viewportBounds}
        shownCount={featureCollection.features.length}
        matchedCount={totalMatchedCount}
        visibleFeatures={featureCollection.features}
        facilitiesInViewCount={facilitiesCollection.features.length}
        facilitiesTotalInView={facilitiesCollection.total_matched}
        volcanoesCount={volcanoesCollection.features.length}
        isLoading={isLoadingClusters}
        onUpdateFilter={updateFilter}
        onPatchFilters={patchFilters}
        onToggleClassification={toggleClassification}
        onToggleCountry={toggleCountry}
        onApplyRegionPreset={applyRegionPreset}
        onToggleSector={toggleSector}
        onApplyInvestigativePreset={applyInvestigativePreset}
        onResetFilters={resetFilters}
      />

      <main className="app-main">
        <AuditMap
          featureCollection={featureCollection}
          facilitiesCollection={facilitiesCollection}
          volcanoesCollection={volcanoesCollection}
          activeCluster={activeCluster}
          mapSizeBy={filters.mapSizeBy}
          mapColorBy={filters.mapColorBy}
          showHeatmap={filters.showHeatmap}
          onSelectCluster={selectClusterById}
          onViewportChange={handleViewportChange}
        />

        <MapHud
          summary={summary}
          error={error}
          shownCount={featureCollection.features.length}
          matchedCount={totalMatchedCount}
          viewportOnly={filters.viewportOnly}
          mapColorBy={filters.mapColorBy}
          showFacilitiesLayer={filters.showFacilitiesLayer}
          showVolcanoesLayer={filters.showVolcanoesLayer}
          onToggleViewportOnly={() =>
            updateFilter("viewportOnly", !filters.viewportOnly)
          }
        />

        {activeCluster && (
          <ClusterDrawer cluster={activeCluster} onClose={clearActiveCluster} />
        )}
      </main>
    </div>
  );
}
```

## frontend/src/components/ExternalLinkBadge.tsx

```tsx
import { ExternalLink } from "lucide-react";

interface ExternalLinkBadgeProps {
  href: string;
  label: string;
}

export function ExternalLinkBadge({ href, label }: ExternalLinkBadgeProps) {
  return (
    <a
      href={href}
      target="_blank"
      rel="noreferrer"
      className="external-link-badge"
    >
      <span>{label}</span>
      <ExternalLink size={11} />
    </a>
  );
}
```

## frontend/src/components/MetricCard.tsx

```tsx
interface MetricCardProps {
  label: string;
  value: string | number;
  accentColor?: string;
}

export function MetricCard({ label, value, accentColor }: MetricCardProps) {
  return (
    <div className="metric-card">
      <span className="metric-card__label">{label}</span>
      <strong
        className="metric-card__value"
        style={accentColor ? { color: accentColor } : undefined}
      >
        {value}
      </strong>
    </div>
  );
}
```

## frontend/src/components/ThemeToggle.tsx

```tsx
import { Monitor, Moon, Sun } from "lucide-react";
import { useTheme } from "../context/theme";
import type { ThemeMode } from "../theme";

const MODES: Array<{ value: ThemeMode; label: string; Icon: typeof Sun }> = [
  { value: "light", label: "Light", Icon: Sun },
  { value: "dark", label: "Dark", Icon: Moon },
  { value: "system", label: "System", Icon: Monitor },
];

export function ThemeToggle() {
  const { mode, setMode } = useTheme();

  return (
    <div className="theme-toggle" role="group" aria-label="Theme mode">
      {MODES.map(({ value, label, Icon }) => {
        const active = mode === value;
        return (
          <button
            key={value}
            type="button"
            onClick={() => setMode(value)}
            className={`theme-toggle__btn ${active ? "is-active" : ""}`}
            title={`Switch to ${label} theme`}
            aria-pressed={active}
          >
            <Icon size={12} />
            <span>{label}</span>
          </button>
        );
      })}
    </div>
  );
}
```

## frontend/src/config/audit.ts

```ts
import type {
  AuditFilterState,
  Classification,
  FacilitySector,
  InvestigativePreset,
  MapColorMetric,
  MapSizeMetric,
  RecencyWindow,
  RegionPreset,
  SortField,
} from "../types/audit";

export const API_BASE =
  import.meta.env.VITE_API_BASE || "http://127.0.0.1:8000";

export interface ClassificationMeta {
  label: string;
  shortLabel: string;
  color: string;
}

export const CLASSIFICATION_META: Record<Classification, ClassificationMeta> = {
  UNINVENTORIED_CANDIDATE: {
    label: "Uninventoried Candidate",
    shortLabel: "Uninventoried",
    color: "#ef4444",
  },
  PERIPHERAL_ANOMALY: {
    label: "Peripheral Anomaly",
    shortLabel: "Peripheral",
    color: "#f59e0b",
  },
  CATALOGED_MATCH: {
    label: "Cataloged Match",
    shortLabel: "Cataloged",
    color: "#10b981",
  },
  VOLCANIC_ACTIVITY: {
    label: "Volcanic Activity",
    shortLabel: "Volcanic",
    color: "#8b5cf6",
  },
};

export const ALL_CLASSIFICATIONS = Object.keys(
  CLASSIFICATION_META,
) as Classification[];

export interface SectorMeta {
  label: string;
  color: string;
}

export const SECTOR_META: Record<FacilitySector, SectorMeta> = {
  power: { label: "Power", color: "#3b82f6" },
  manufacturing: { label: "Manufacturing", color: "#f59e0b" },
  "fossil-fuel-operations": { label: "Fossil Fuels", color: "#ef4444" },
  waste: { label: "Waste", color: "#10b981" },
  "mineral-extraction": { label: "Minerals", color: "#a855f7" },
};

export const ALL_SECTORS = Object.keys(SECTOR_META) as FacilitySector[];

export const DEFAULT_FILTERS: AuditFilterState = {
  selectedClasses: [
    "UNINVENTORIED_CANDIDATE",
    "PERIPHERAL_ANOMALY",
    "CATALOGED_MATCH",
  ],
  afterHeadlinesOnly: false,
  searchQuery: "",

  viewportOnly: false,
  selectedCountries: [],
  latitudeBand: "all",
  minLat: -90,
  maxLat: 90,
  minFacilityKm: 0,
  maxFacilityKm: 250,
  selectedSectors: [],
  minVolcanoKm: 0,

  minDays: 2,
  maxDays: 8,
  maxSpreadM: 500,
  minMeanFrp: 0,
  maxMeanFrp: 200,
  minSteadiness: 0.1,
  minDetections: 3,
  dualSatelliteOnly: false,
  minNightRatio: 0,
  maxNightRatio: 1,

  recencyWindow: "all",
  sortBy: "priority_score",
  displayLimit: 1000,
  mapSizeBy: "distinct_days",
  mapColorBy: "classification",
  showHeatmap: false,
  showFacilitiesLayer: false,
  showVolcanoesLayer: false,
};

export const INVESTIGATIVE_PRESETS: InvestigativePreset[] = [
  {
    id: "ath_industrial",
    label: "ATH Industrial",
    description:
      "Non-polar (|lat| < 55°), >=4d, >=40% night, tight <=150m point sources",
    patch: {
      selectedClasses: ["UNINVENTORIED_CANDIDATE"],
      afterHeadlinesOnly: true,
      latitudeBand: "non_polar",
      minLat: -55,
      maxLat: 55,
      minDays: 4,
      maxDays: 8,
      minNightRatio: 0.4,
      maxNightRatio: 1,
      maxSpreadM: 150,
      sortBy: "ath_score",
    },
  },
  {
    id: "brick_kilns",
    label: "Brick / Lime Kilns",
    description:
      "Low-to-mid FRP (1–15 MW), <=150m spread, >=4d, subtropical/tropical",
    patch: {
      selectedClasses: ["UNINVENTORIED_CANDIDATE", "PERIPHERAL_ANOMALY"],
      afterHeadlinesOnly: false,
      latitudeBand: "custom",
      minLat: -45,
      maxLat: 45,
      minMeanFrp: 1,
      maxMeanFrp: 15,
      maxSpreadM: 150,
      minDays: 4,
      maxDays: 8,
      minNightRatio: 0.35,
      maxNightRatio: 1,
      sortBy: "ath_score",
    },
  },
  {
    id: "gas_flares",
    label: "Undocumented Flares",
    description:
      "High FRP (>=15 MW), >=60% night, <=200m spread near fossil-fuel basins",
    patch: {
      selectedClasses: ["UNINVENTORIED_CANDIDATE", "PERIPHERAL_ANOMALY"],
      afterHeadlinesOnly: false,
      minMeanFrp: 15,
      maxMeanFrp: 200,
      minNightRatio: 0.6,
      maxNightRatio: 1,
      maxSpreadM: 200,
      selectedSectors: ["fossil-fuel-operations"],
      sortBy: "mean_frp_mw",
    },
  },
  {
    id: "peripheral_expansions",
    label: "Plant Expansions",
    description:
      "Peripheral anomalies 1.5–5.0 km outside cataloged facilities (>=3d)",
    patch: {
      selectedClasses: ["PERIPHERAL_ANOMALY"],
      afterHeadlinesOnly: false,
      minFacilityKm: 1.5,
      maxFacilityKm: 5.0,
      minDays: 3,
      maxDays: 8,
      sortBy: "priority_score",
    },
  },
  {
    id: "newly_emerged",
    label: "Active Last 48h",
    description:
      "Uninventoried & peripheral hotspots active in the last 48 hours",
    patch: {
      selectedClasses: ["UNINVENTORIED_CANDIDATE", "PERIPHERAL_ANOMALY"],
      afterHeadlinesOnly: false,
      recencyWindow: "48h",
      minDays: 2,
      maxDays: 8,
      sortBy: "last_seen_utc",
    },
  },
];

export const REGION_PRESETS: RegionPreset[] = [
  {
    id: "south_se_asia",
    label: "South & SE Asia",
    countries: [
      "IND",
      "IDN",
      "VNM",
      "THA",
      "MMR",
      "BGD",
      "PAK",
      "PHL",
      "MYS",
      "KHM",
      "LAO",
    ],
  },
  {
    id: "mena",
    label: "MENA",
    countries: [
      "IRQ",
      "SAU",
      "DZA",
      "IRN",
      "EGY",
      "ARE",
      "KWT",
      "OMN",
      "QAT",
      "LBY",
      "SYR",
      "TUR",
    ],
  },
  {
    id: "africa_sub",
    label: "Sub-Saharan Africa",
    countries: [
      "NGA",
      "ZAF",
      "COD",
      "ZMB",
      "AGO",
      "TZA",
      "MOZ",
      "GHA",
      "CMR",
      "SSD",
      "CAF",
    ],
  },
  {
    id: "americas",
    label: "Americas",
    countries: [
      "USA",
      "BRA",
      "MEX",
      "COL",
      "VEN",
      "ARG",
      "PER",
      "CHL",
      "CAN",
      "ECU",
    ],
  },
  {
    id: "arctic_basins",
    label: "Arctic (>60°N)",
    countries: [],
    latitudeBand: "custom",
    minLat: 60,
    maxLat: 90,
  },
];

export const SORT_OPTIONS: Array<{ value: SortField; label: string }> = [
  { value: "priority_score", label: "Blind-Spot Priority Score" },
  { value: "ath_score", label: "ATH Chronic Score" },
  { value: "mean_frp_mw", label: "Mean Radiant Power (MW)" },
  { value: "max_frp_mw", label: "Peak Radiant Power (MW)" },
  { value: "distinct_days", label: "Active Days (Longest)" },
  { value: "detection_count", label: "Detection Count (Highest)" },
  { value: "spatial_spread_m", label: "Tightest Point Source (Spread ↑)" },
  { value: "nearest_facility_km", label: "Deepest Blind Spot (Dist ↓)" },
  { value: "last_seen_utc", label: "Most Recent Detection" },
];

export const MAP_SIZE_OPTIONS: Array<{ value: MapSizeMetric; label: string }> =
  [
    { value: "distinct_days", label: "Active Days (2d–8d)" },
    { value: "mean_frp_mw", label: "Mean FRP (MW)" },
    { value: "ath_score", label: "ATH Chronic Score" },
    { value: "detection_count", label: "Detection Count" },
    { value: "fixed", label: "Fixed Compact Pin" },
  ];

export const MAP_COLOR_OPTIONS: Array<{
  value: MapColorMetric;
  label: string;
}> = [
  { value: "classification", label: "Audit Classification" },
  { value: "ath_score", label: "ATH Score Gradient" },
  { value: "night_ratio", label: "Nighttime Burn Ratio" },
  { value: "mean_frp_mw", label: "Mean FRP Intensity" },
  { value: "sector", label: "Nearest Facility Sector" },
];

export const RECENCY_OPTIONS: Array<{ value: RecencyWindow; label: string }> = [
  { value: "all", label: "All 7d" },
  { value: "72h", label: "72h" },
  { value: "48h", label: "48h" },
  { value: "24h", label: "24h" },
];

export const DISPLAY_LIMIT_OPTIONS = [250, 500, 1000, 2000, 5000, 0];

export const MAP_BASEMAPS: Record<"light" | "dark", string> = {
  dark: "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
  light: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
};

export const INITIAL_MAP_VIEW = {
  center: [25, 15] as [number, number],
  zoom: 1.8,
  focusZoom: 11,
};
```

## frontend/src/context/theme/index.ts

```ts
export { ThemeContext } from "./ThemeContext";
export type { ThemeContextValue } from "./ThemeContext";
export { ThemeProvider } from "./ThemeProvider";
export type { ThemeProviderProps } from "./ThemeProvider";
export { useTheme } from "./useTheme";
```

## frontend/src/context/theme/ThemeContext.ts

```ts
import { createContext } from "react";
import type { Theme, ThemeMode } from "../../theme";

export interface ThemeContextValue {
  /** User-selected mode: 'system' (default), 'light', or 'dark' */
  mode: ThemeMode;
  /** Active resolved palette mode ('light' or 'dark') */
  resolvedMode: "light" | "dark";
  /** Active typed Theme object (useful for WebGL/Canvas layers & JS logic) */
  theme: Theme;
  /** Updates the theme mode and persists it */
  setMode: (mode: ThemeMode) => void;
}

export const ThemeContext = createContext<ThemeContextValue | null>(null);
```

## frontend/src/context/theme/ThemeProvider.tsx

```tsx
import { useCallback, useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import { applyThemeToDocument, darkTheme, lightTheme } from "../../theme";
import type { ThemeMode } from "../../theme";
import { ThemeContext } from "./ThemeContext";

const THEME_STORAGE_KEY = "thermal-auditor:theme-mode";
const DARK_MEDIA_QUERY = "(prefers-color-scheme: dark)";

const isThemeMode = (value: unknown): value is ThemeMode =>
  value === "system" || value === "light" || value === "dark";

const getInitialMode = (): ThemeMode => {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (isThemeMode(saved)) return saved;
  } catch {
    // Ignore storage errors in restricted environments
  }
  return "dark";
};

const getSystemDarkPreference = (): boolean =>
  window.matchMedia(DARK_MEDIA_QUERY).matches;

export interface ThemeProviderProps {
  children: ReactNode;
}

export function ThemeProvider({ children }: ThemeProviderProps) {
  const [mode, setModeState] = useState<ThemeMode>(getInitialMode);
  const [systemPrefersDark, setSystemPrefersDark] = useState<boolean>(
    getSystemDarkPreference,
  );

  useEffect(() => {
    const mediaQuery = window.matchMedia(DARK_MEDIA_QUERY);
    const handleChange = (event: MediaQueryListEvent) => {
      setSystemPrefersDark(event.matches);
    };

    mediaQuery.addEventListener("change", handleChange);
    return () => {
      mediaQuery.removeEventListener("change", handleChange);
    };
  }, []);

  const resolvedMode: "light" | "dark" =
    mode === "system" ? (systemPrefersDark ? "dark" : "light") : mode;

  const theme = resolvedMode === "dark" ? darkTheme : lightTheme;

  useEffect(() => {
    applyThemeToDocument(resolvedMode);
  }, [resolvedMode]);

  const setMode = useCallback((nextMode: ThemeMode) => {
    setModeState(nextMode);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, nextMode);
    } catch {
      // Ignore storage errors
    }
  }, []);

  const value = useMemo(
    () => ({
      mode,
      resolvedMode,
      theme,
      setMode,
    }),
    [mode, resolvedMode, theme, setMode],
  );

  return (
    <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>
  );
}
```

## frontend/src/context/theme/useTheme.ts

```ts
import { useContext } from "react";
import { ThemeContext } from "./ThemeContext";
import type { ThemeContextValue } from "./ThemeContext";

export const useTheme = (): ThemeContextValue => {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme must be used within a <ThemeProvider>");
  }
  return ctx;
};
```

## frontend/src/features/filters/FilterSidebar.tsx

```tsx
import { useState, type KeyboardEvent } from "react";
import {
  ChevronDown,
  ChevronRight,
  Compass,
  Download,
  Eye,
  Flame,
  Gauge,
  Layers,
  MapPin,
  Mountain,
  RotateCcw,
  Satellite,
  ScanSearch,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { ThemeToggle } from "../../components/ThemeToggle";
import {
  ALL_CLASSIFICATIONS,
  ALL_SECTORS,
  CLASSIFICATION_META,
  DISPLAY_LIMIT_OPTIONS,
  INVESTIGATIVE_PRESETS,
  MAP_COLOR_OPTIONS,
  MAP_SIZE_OPTIONS,
  RECENCY_OPTIONS,
  REGION_PRESETS,
  SECTOR_META,
  SORT_OPTIONS,
} from "../../config/audit";
import { buildExportUrl } from "../../services/auditApi";
import type {
  AuditFilterState,
  AuditSummary,
  Classification,
  ClusterFeature,
  DiurnalProfile,
  FacilitySector,
  LatitudeBandMode,
  MapBoundsTuple,
  MapColorMetric,
  MapSizeMetric,
  RegionPreset,
  SortField,
} from "../../types/audit";
import {
  detectDiurnalProfile,
  triggerClientGeoJsonDownload,
} from "../../utils/clusterFilter";

interface FilterSidebarProps {
  summary: AuditSummary | null;
  filters: AuditFilterState;
  activePresetId: string | null;
  viewportBounds: MapBoundsTuple | null;
  shownCount: number;
  matchedCount: number;
  visibleFeatures: ClusterFeature[];
  facilitiesInViewCount: number;
  facilitiesTotalInView: number;
  volcanoesCount: number;
  isLoading: boolean;
  onUpdateFilter: <K extends keyof AuditFilterState>(
    key: K,
    value: AuditFilterState[K],
  ) => void;
  onPatchFilters: (patch: Partial<AuditFilterState>) => void;
  onToggleClassification: (cls: Classification) => void;
  onToggleCountry: (isoCode: string) => void;
  onApplyRegionPreset: (region: RegionPreset) => void;
  onToggleSector: (sector: FacilitySector) => void;
  onApplyInvestigativePreset: (presetId: string) => void;
  onResetFilters: () => void;
}

export function FilterSidebar({
  summary,
  filters,
  activePresetId,
  viewportBounds,
  shownCount,
  matchedCount,
  visibleFeatures,
  facilitiesInViewCount,
  facilitiesTotalInView,
  volcanoesCount,
  isLoading,
  onUpdateFilter,
  onPatchFilters,
  onToggleClassification,
  onToggleCountry,
  onApplyRegionPreset,
  onToggleSector,
  onApplyInvestigativePreset,
  onResetFilters,
}: FilterSidebarProps) {
  const [countryDraft, setCountryDraft] = useState("");
  const [openSections, setOpenSections] = useState({
    geo: true,
    thermal: true,
    visuals: true,
  });

  const toggleSection = (key: keyof typeof openSections) => {
    setOpenSections((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const topCountries = summary
    ? Object.entries(summary.top_countries_uninventoried).slice(0, 6)
    : [];

  const handleCountryKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      const tokens = countryDraft
        .split(/[\s,]+/)
        .map((t) => t.trim().toUpperCase())
        .filter((t) => t.length === 3);
      tokens.forEach((code) => {
        if (!filters.selectedCountries.includes(code)) {
          onToggleCountry(code);
        }
      });
      setCountryDraft("");
    }
  };

  const handleLatitudeBandChange = (mode: LatitudeBandMode) => {
    if (mode === "all") {
      onPatchFilters({ latitudeBand: "all", minLat: -90, maxLat: 90 });
    } else if (mode === "non_polar") {
      onPatchFilters({ latitudeBand: "non_polar", minLat: -55, maxLat: 55 });
    } else if (mode === "exclude_arctic") {
      onPatchFilters({
        latitudeBand: "exclude_arctic",
        minLat: -90,
        maxLat: 60,
      });
    } else {
      onUpdateFilter("latitudeBand", "custom");
    }
  };

  const activeDiurnal = detectDiurnalProfile(
    filters.minNightRatio,
    filters.maxNightRatio,
  );

  const handleDiurnalSelect = (profile: DiurnalProfile) => {
    if (profile === "all") {
      onPatchFilters({ minNightRatio: 0, maxNightRatio: 1 });
    } else if (profile === "continuous_24_7") {
      onPatchFilters({ minNightRatio: 0.35, maxNightRatio: 0.85 });
    } else if (profile === "nocturnal") {
      onPatchFilters({ minNightRatio: 0.85, maxNightRatio: 1 });
    } else if (profile === "daytime") {
      onPatchFilters({ minNightRatio: 0, maxNightRatio: 0.15 });
    }
  };

  const activePresetMeta = INVESTIGATIVE_PRESETS.find(
    (p) => p.id === activePresetId,
  );

  return (
    <aside className="sidebar">
      <header className="sidebar__header">
        <div className="sidebar__brand">
          <Flame size={20} color="#ef4444" />
          <div>
            <h1 className="sidebar__title">Thermal Pollution Auditor</h1>
            {summary && (
              <span className="sidebar__subtitle">
                VIIRS Window: {summary.date_range_utc.start} &rarr;{" "}
                {summary.date_range_utc.end}
              </span>
            )}
          </div>
        </div>
        <ThemeToggle />
      </header>

      {/* 1A. One-Click Investigative Presets */}
      <section className="filter-group">
        <div className="filter-group__header">
          <span className="filter-group__label">
            <Sparkles size={13} />
            <span>Investigative Presets</span>
          </span>
          <button
            type="button"
            className="text-action-btn"
            onClick={onResetFilters}
            title="Reset all filters & settings"
          >
            <RotateCcw size={11} />
            <span>Reset All</span>
          </button>
        </div>

        <div className="chip-grid">
          {INVESTIGATIVE_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => onApplyInvestigativePreset(preset.id)}
              title={preset.description}
              className={`hotspot-chip ${
                activePresetId === preset.id ? "is-active" : ""
              }`}
            >
              {preset.label}
            </button>
          ))}
        </div>
        {activePresetMeta && (
          <p className="preset-hint">{activePresetMeta.description}</p>
        )}
      </section>

      {/* Kickoff Phrase Analytical Lens */}
      <label
        className={`lens-card ${filters.afterHeadlinesOnly ? "is-active" : ""}`}
      >
        <input
          type="checkbox"
          checked={filters.afterHeadlinesOnly}
          onChange={(e) =>
            onUpdateFilter("afterHeadlinesOnly", e.target.checked)
          }
        />
        <div>
          <div className="lens-card__title">
            &ldquo;After the Headlines&rdquo; Lens
          </div>
          <div className="lens-card__desc">
            Isolate chronic nocturnal emitters (&ge;3d, &ge;35% night, &sigma;
            &le;250m)
          </div>
        </div>
      </label>

      {/* Classification Toggles */}
      <section className="filter-group">
        <div className="filter-group__header">
          <span className="filter-group__label">
            <Layers size={14} />
            <span>
              Classifications (
              {isLoading
                ? "..."
                : `${shownCount.toLocaleString()}${
                    matchedCount > shownCount
                      ? ` / ${matchedCount.toLocaleString()} matched`
                      : " shown"
                  }`}
              )
            </span>
          </span>
        </div>

        <div className="classification-list">
          {ALL_CLASSIFICATIONS.map((cls) => {
            const meta = CLASSIFICATION_META[cls];
            const totalForClass = summary?.classification_counts?.[cls];
            return (
              <label key={cls} className="classification-item">
                <span className="classification-item__left">
                  <input
                    type="checkbox"
                    checked={filters.selectedClasses.includes(cls)}
                    onChange={() => onToggleClassification(cls)}
                  />
                  <span
                    className="classification-item__dot"
                    style={{ background: meta.color }}
                  />
                  <span>{meta.label}</span>
                </span>
                {totalForClass !== undefined && (
                  <span className="classification-item__count">
                    {totalForClass.toLocaleString()}
                  </span>
                )}
              </label>
            );
          })}
        </div>
      </section>

      {/* Keyword Search */}
      <section className="filter-group">
        <label htmlFor="search-input" className="filter-group__label">
          <Search size={12} />
          <span>Search Cluster / Facility / Volcano</span>
        </label>
        <input
          id="search-input"
          className="text-input"
          value={filters.searchQuery}
          onChange={(e) => onUpdateFilter("searchQuery", e.target.value)}
          placeholder="e.g. CLU-000123, cement, refinery"
        />
      </section>

      {/* Geography, Viewport & Inventory Clearance */}
      <section className="accordion-section">
        <button
          type="button"
          className="accordion-trigger"
          onClick={() => toggleSection("geo")}
        >
          <span className="accordion-trigger__title">
            <Compass size={13} />
            <span>Geography, Viewport &amp; Clearance</span>
          </span>
          {openSections.geo ? (
            <ChevronDown size={14} />
          ) : (
            <ChevronRight size={14} />
          )}
        </button>

        {openSections.geo && (
          <div className="accordion-body">
            {/* Phase 2B: Viewport bbox loading mode */}
            <label
              className={`toggle-banner ${filters.viewportOnly ? "is-active" : ""}`}
            >
              <input
                type="checkbox"
                checked={filters.viewportOnly}
                onChange={(e) =>
                  onUpdateFilter("viewportOnly", e.target.checked)
                }
              />
              <ScanSearch size={14} />
              <div className="toggle-banner__text">
                <strong>Load Clusters in Current Viewport (bbox)</strong>
                <span>
                  Query all 16,103 clusters inside active map bounds on pan/zoom
                </span>
              </div>
            </label>

            {/* Multi-Country ISO3 Tag Input */}
            <div className="filter-group">
              <label htmlFor="iso3-input" className="filter-group__label">
                Countries (ISO3 — press Enter to add)
              </label>
              <input
                id="iso3-input"
                className="text-input"
                value={countryDraft}
                onChange={(e) => setCountryDraft(e.target.value)}
                onKeyDown={handleCountryKeyDown}
                placeholder="Add ISO3 code (e.g. IND, IDN, IRQ)"
              />

              {filters.selectedCountries.length > 0 && (
                <div className="chip-grid">
                  {filters.selectedCountries.map((code) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => onToggleCountry(code)}
                      className="hotspot-chip is-active"
                      title="Remove country"
                    >
                      {code} <X size={10} style={{ verticalAlign: "middle" }} />
                    </button>
                  ))}
                </div>
              )}

              {/* Regional Presets */}
              <div className="chip-grid">
                {REGION_PRESETS.map((reg) => {
                  const isActive =
                    reg.countries.length > 0 &&
                    reg.countries.length === filters.selectedCountries.length &&
                    reg.countries.every((c) =>
                      filters.selectedCountries.includes(c),
                    );
                  return (
                    <button
                      key={reg.id}
                      type="button"
                      onClick={() => onApplyRegionPreset(reg)}
                      className={`hotspot-chip ${isActive ? "is-active" : ""}`}
                    >
                      {reg.label}
                    </button>
                  );
                })}
              </div>

              {/* Top Uninventoried Countries */}
              {topCountries.length > 0 && (
                <div className="chip-grid">
                  {topCountries.map(([code, count]) => {
                    const active = filters.selectedCountries.includes(code);
                    return (
                      <button
                        key={code}
                        type="button"
                        onClick={() => onToggleCountry(code)}
                        className={`hotspot-chip ${active ? "is-active" : ""}`}
                      >
                        {code} ({count})
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Latitude Band / Polar Zenith Filter */}
            <div className="filter-group">
              <span className="filter-group__label">
                Latitude Band (Solar Zenith Control)
              </span>
              <div className="chip-grid">
                {(
                  [
                    ["all", "All Latitudes"],
                    ["non_polar", "|lat| < 55°"],
                    ["exclude_arctic", "No Arctic >60°N"],
                    ["custom", "Custom"],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => handleLatitudeBandChange(mode)}
                    className={`hotspot-chip ${
                      filters.latitudeBand === mode ? "is-active" : ""
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              {filters.latitudeBand === "custom" && (
                <div className="dual-input-row">
                  <label className="compact-field">
                    <span>Min Lat</span>
                    <input
                      type="number"
                      className="text-input"
                      min={-90}
                      max={90}
                      value={filters.minLat}
                      onChange={(e) =>
                        onUpdateFilter("minLat", Number(e.target.value))
                      }
                    />
                  </label>
                  <label className="compact-field">
                    <span>Max Lat</span>
                    <input
                      type="number"
                      className="text-input"
                      min={-90}
                      max={90}
                      value={filters.maxLat}
                      onChange={(e) =>
                        onUpdateFilter("maxLat", Number(e.target.value))
                      }
                    />
                  </label>
                </div>
              )}
            </div>

            {/* Nearest Cataloged Facility Distance */}
            <div className="filter-group">
              <span className="filter-group__label">
                Facility Distance:{" "}
                <strong>
                  {filters.minFacilityKm} km &ndash;{" "}
                  {filters.maxFacilityKm >= 250
                    ? "250+ km"
                    : `${filters.maxFacilityKm} km`}
                </strong>
              </span>
              <div className="dual-input-row">
                <input
                  type="range"
                  className="range-input"
                  aria-label="Minimum facility distance km"
                  min={0}
                  max={50}
                  step={0.5}
                  value={filters.minFacilityKm}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    onPatchFilters({
                      minFacilityKm: next,
                      maxFacilityKm: Math.max(next, filters.maxFacilityKm),
                    });
                  }}
                />
                <input
                  type="range"
                  className="range-input"
                  aria-label="Maximum facility distance km"
                  min={5}
                  max={250}
                  step={5}
                  value={filters.maxFacilityKm}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    onPatchFilters({
                      maxFacilityKm: next,
                      minFacilityKm: Math.min(next, filters.minFacilityKm),
                    });
                  }}
                />
              </div>
            </div>

            {/* Nearest Facility Sector Multi-Select */}
            <div className="filter-group">
              <span className="filter-group__label">
                Nearest Facility Sector{" "}
                {filters.selectedSectors.length === 0
                  ? "(All)"
                  : `(${filters.selectedSectors.length})`}
              </span>
              <div className="chip-grid">
                {ALL_SECTORS.map((sec) => {
                  const active = filters.selectedSectors.includes(sec);
                  return (
                    <button
                      key={sec}
                      type="button"
                      onClick={() => onToggleSector(sec)}
                      className={`hotspot-chip ${active ? "is-active" : ""}`}
                    >
                      {SECTOR_META[sec].label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Volcano Clearance */}
            <div className="filter-group">
              <label htmlFor="volcano-slider" className="filter-group__label">
                Min Volcano Clearance:{" "}
                <strong>
                  {filters.minVolcanoKm === 0
                    ? "Pipeline Default (5 km)"
                    : `${filters.minVolcanoKm} km`}
                </strong>
              </label>
              <input
                id="volcano-slider"
                type="range"
                className="range-input"
                min={0}
                max={25}
                step={0.5}
                value={filters.minVolcanoKm}
                onChange={(e) =>
                  onUpdateFilter("minVolcanoKm", Number(e.target.value))
                }
              />
            </div>
          </div>
        )}
      </section>

      {/* Thermal, Persistence & Satellite Provenance Controls */}
      <section className="accordion-section">
        <button
          type="button"
          className="accordion-trigger"
          onClick={() => toggleSection("thermal")}
        >
          <span className="accordion-trigger__title">
            <Gauge size={13} />
            <span>Thermal &amp; Satellite Signatures</span>
          </span>
          {openSections.thermal ? (
            <ChevronDown size={14} />
          ) : (
            <ChevronRight size={14} />
          )}
        </button>

        {openSections.thermal && (
          <div className="accordion-body">
            {/* Phase 2A: Dual-Satellite Confirmation */}
            <label
              className={`toggle-banner ${filters.dualSatelliteOnly ? "is-active" : ""}`}
            >
              <input
                type="checkbox"
                checked={filters.dualSatelliteOnly}
                onChange={(e) =>
                  onUpdateFilter("dualSatelliteOnly", e.target.checked)
                }
              />
              <Satellite size={14} />
              <div className="toggle-banner__text">
                <strong>
                  Dual-Satellite Confirmed (N20 + N21)
                  {summary?.dual_satellite_confirmed_count !== undefined
                    ? ` (${summary.dual_satellite_confirmed_count.toLocaleString()})`
                    : ""}
                </strong>
                <span>
                  Observed independently by both NOAA-20 &amp; NOAA-21
                </span>
              </div>
            </label>

            {/* Active Days Dual-Range */}
            <div className="filter-group">
              <span className="filter-group__label">
                Active Days Range:{" "}
                <strong>
                  {filters.minDays}d &ndash;{" "}
                  {filters.maxDays >= 8 ? "8d+" : `${filters.maxDays}d`}
                </strong>
              </span>
              <div className="dual-input-row">
                <input
                  type="range"
                  className="range-input"
                  aria-label="Minimum active days"
                  min={2}
                  max={8}
                  value={filters.minDays}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    onPatchFilters({
                      minDays: next,
                      maxDays: Math.max(next, filters.maxDays),
                    });
                  }}
                />
                <input
                  type="range"
                  className="range-input"
                  aria-label="Maximum active days"
                  min={2}
                  max={8}
                  value={filters.maxDays}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    onPatchFilters({
                      maxDays: next,
                      minDays: Math.min(next, filters.minDays),
                    });
                  }}
                />
              </div>
            </div>

            {/* Spatial Compactness (Spread Sigma) */}
            <div className="filter-group">
              <label htmlFor="spread-slider" className="filter-group__label">
                Max Spatial Spread (&sigma;):{" "}
                <strong>
                  {filters.maxSpreadM >= 500
                    ? "Any (<= 500 m)"
                    : `<= ${filters.maxSpreadM} m`}
                </strong>
              </label>
              <input
                id="spread-slider"
                type="range"
                className="range-input"
                min={25}
                max={500}
                step={25}
                value={filters.maxSpreadM}
                onChange={(e) =>
                  onUpdateFilter("maxSpreadM", Number(e.target.value))
                }
              />
            </div>

            {/* Mean FRP Range */}
            <div className="filter-group">
              <span className="filter-group__label">
                Mean FRP:{" "}
                <strong>
                  {filters.minMeanFrp} MW &ndash;{" "}
                  {filters.maxMeanFrp >= 200
                    ? "200+ MW"
                    : `${filters.maxMeanFrp} MW`}
                </strong>
              </span>
              <div className="dual-input-row">
                <input
                  type="range"
                  className="range-input"
                  aria-label="Minimum mean FRP MW"
                  min={0}
                  max={50}
                  step={0.5}
                  value={filters.minMeanFrp}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    onPatchFilters({
                      minMeanFrp: next,
                      maxMeanFrp: Math.max(next, filters.maxMeanFrp),
                    });
                  }}
                />
                <input
                  type="range"
                  className="range-input"
                  aria-label="Maximum mean FRP MW"
                  min={5}
                  max={200}
                  step={5}
                  value={filters.maxMeanFrp}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    onPatchFilters({
                      maxMeanFrp: next,
                      minMeanFrp: Math.min(next, filters.minMeanFrp),
                    });
                  }}
                />
              </div>
            </div>

            {/* Thermal Steadiness Ratio */}
            <div className="filter-group">
              <label
                htmlFor="steadiness-slider"
                className="filter-group__label"
              >
                Min Thermal Steadiness (Mean/Max FRP):{" "}
                <strong>
                  {filters.minSteadiness <= 0.1
                    ? "Any"
                    : `${Math.round(filters.minSteadiness * 100)}%`}
                </strong>
              </label>
              <input
                id="steadiness-slider"
                type="range"
                className="range-input"
                min={0.1}
                max={1}
                step={0.05}
                value={filters.minSteadiness}
                onChange={(e) =>
                  onUpdateFilter("minSteadiness", Number(e.target.value))
                }
              />
            </div>

            {/* Minimum Detection Count */}
            <div className="filter-group">
              <label
                htmlFor="detections-slider"
                className="filter-group__label"
              >
                Min Overpass Detections:{" "}
                <strong>
                  {filters.minDetections <= 3
                    ? "3+ hits"
                    : `${filters.minDetections}+ hits`}
                </strong>
              </label>
              <input
                id="detections-slider"
                type="range"
                className="range-input"
                min={3}
                max={50}
                step={1}
                value={filters.minDetections}
                onChange={(e) =>
                  onUpdateFilter("minDetections", Number(e.target.value))
                }
              />
            </div>

            {/* Diurnal Burn Profile Presets + Nighttime Ratio Range */}
            <div className="filter-group">
              <span className="filter-group__label">
                Diurnal Profile &amp; Night Ratio:{" "}
                <strong>
                  {Math.round(filters.minNightRatio * 100)}% &ndash;{" "}
                  {Math.round(filters.maxNightRatio * 100)}%
                </strong>
              </span>
              <div className="chip-grid">
                {(
                  [
                    ["all", "All"],
                    ["continuous_24_7", "24/7 (35–85%)"],
                    ["nocturnal", "Night (>85%)"],
                    ["daytime", "Day (<15%)"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleDiurnalSelect(id)}
                    className={`hotspot-chip ${
                      activeDiurnal === id ? "is-active" : ""
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <div className="dual-input-row">
                <input
                  type="range"
                  className="range-input"
                  aria-label="Minimum nighttime ratio"
                  min={0}
                  max={1}
                  step={0.05}
                  value={filters.minNightRatio}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    onPatchFilters({
                      minNightRatio: next,
                      maxNightRatio: Math.max(next, filters.maxNightRatio),
                    });
                  }}
                />
                <input
                  type="range"
                  className="range-input"
                  aria-label="Maximum nighttime ratio"
                  min={0}
                  max={1}
                  step={0.05}
                  value={filters.maxNightRatio}
                  onChange={(e) => {
                    const next = Number(e.target.value);
                    onPatchFilters({
                      maxNightRatio: next,
                      minNightRatio: Math.min(next, filters.minNightRatio),
                    });
                  }}
                />
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Temporal, Ranking, Reference Overlays & Map Encodings */}
      <section className="accordion-section">
        <button
          type="button"
          className="accordion-trigger"
          onClick={() => toggleSection("visuals")}
        >
          <span className="accordion-trigger__title">
            <Eye size={13} />
            <span>Ranking, Overlays &amp; Map Encodings</span>
          </span>
          {openSections.visuals ? (
            <ChevronDown size={14} />
          ) : (
            <ChevronRight size={14} />
          )}
        </button>

        {openSections.visuals && (
          <div className="accordion-body">
            {/* Phase 2C: Reference Overlays */}
            <div className="filter-group">
              <span className="filter-group__label">
                Reference Catalog Overlays
              </span>
              <div className="dual-input-row">
                <label className="heatmap-toggle">
                  <input
                    type="checkbox"
                    checked={filters.showFacilitiesLayer}
                    onChange={(e) =>
                      onUpdateFilter("showFacilitiesLayer", e.target.checked)
                    }
                  />
                  <MapPin size={12} color="#38bdf8" />
                  <span>
                    Facilities
                    {filters.showFacilitiesLayer
                      ? ` (${facilitiesInViewCount}${
                          facilitiesTotalInView > facilitiesInViewCount
                            ? `/${facilitiesTotalInView}`
                            : ""
                        })`
                      : ""}
                  </span>
                </label>

                <label className="heatmap-toggle">
                  <input
                    type="checkbox"
                    checked={filters.showVolcanoesLayer}
                    onChange={(e) =>
                      onUpdateFilter("showVolcanoesLayer", e.target.checked)
                    }
                  />
                  <Mountain size={12} color="#a78bfa" />
                  <span>
                    Volcanoes
                    {filters.showVolcanoesLayer && volcanoesCount > 0
                      ? ` (${volcanoesCount.toLocaleString()})`
                      : ""}
                  </span>
                </label>
              </div>
            </div>

            {/* Recency Window */}
            <div className="filter-group">
              <span className="filter-group__label">Recency (Last Seen)</span>
              <div className="chip-grid">
                {RECENCY_OPTIONS.map((opt) => (
                  <button
                    key={opt.value}
                    type="button"
                    onClick={() => onUpdateFilter("recencyWindow", opt.value)}
                    className={`hotspot-chip ${
                      filters.recencyWindow === opt.value ? "is-active" : ""
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            {/* Sort By */}
            <div className="filter-group">
              <label htmlFor="sort-select" className="filter-group__label">
                Rank / Sort Clusters By
              </label>
              <select
                id="sort-select"
                className="text-input"
                value={filters.sortBy}
                onChange={(e) =>
                  onUpdateFilter("sortBy", e.target.value as SortField)
                }
              >
                {SORT_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>

            {/* Map Circle Size & Color Encodings */}
            <div className="dual-input-row">
              <label className="compact-field">
                <span>Circle Size</span>
                <select
                  className="text-input"
                  value={filters.mapSizeBy}
                  onChange={(e) =>
                    onUpdateFilter("mapSizeBy", e.target.value as MapSizeMetric)
                  }
                >
                  {MAP_SIZE_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>

              <label className="compact-field">
                <span>Circle Color</span>
                <select
                  className="text-input"
                  value={filters.mapColorBy}
                  onChange={(e) =>
                    onUpdateFilter(
                      "mapColorBy",
                      e.target.value as MapColorMetric,
                    )
                  }
                >
                  {MAP_COLOR_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {/* Display Limit & Heatmap Toggle */}
            <div className="dual-input-row">
              <label className="compact-field">
                <span>Server Fetch Cap</span>
                <select
                  className="text-input"
                  value={filters.displayLimit}
                  onChange={(e) =>
                    onUpdateFilter("displayLimit", Number(e.target.value))
                  }
                >
                  {DISPLAY_LIMIT_OPTIONS.map((cap) => (
                    <option key={cap} value={cap}>
                      {cap === 0
                        ? "All Matching"
                        : `Top ${cap.toLocaleString()}`}
                    </option>
                  ))}
                </select>
              </label>

              <label className="heatmap-toggle">
                <input
                  type="checkbox"
                  checked={filters.showHeatmap}
                  onChange={(e) =>
                    onUpdateFilter("showHeatmap", e.target.checked)
                  }
                />
                <span>Density Heatmap</span>
              </label>
            </div>
          </div>
        )}
      </section>

      {/* Evidence Package Exports */}
      <footer className="sidebar__footer">
        <a
          href={buildExportUrl("csv", filters, viewportBounds)}
          className="export-btn"
          download
          title="Download full server-matched CSV"
        >
          <Download size={13} />
          <span>CSV ({matchedCount.toLocaleString()})</span>
        </a>
        <a
          href={buildExportUrl("geojson", filters, viewportBounds)}
          className="export-btn"
          download
          title="Download full server-matched GeoJSON"
        >
          <Download size={13} />
          <span>GeoJSON</span>
        </a>
        <button
          type="button"
          className="export-btn"
          onClick={() => triggerClientGeoJsonDownload(visibleFeatures)}
          title="Download currently rendered map pins as GeoJSON"
        >
          <Download size={13} />
          <span>Rendered ({visibleFeatures.length})</span>
        </button>
      </footer>
    </aside>
  );
}
```

## frontend/src/features/inspector/ClusterDrawer.tsx

```tsx
import {
  Activity,
  ExternalLink,
  Factory,
  Flame,
  Mountain,
  Satellite,
  X,
} from "lucide-react";
import { CLASSIFICATION_META } from "../../config/audit";
import { ExternalLinkBadge } from "../../components/ExternalLinkBadge";
import { MetricCard } from "../../components/MetricCard";
import type { ClusterDetail } from "../../types/audit";
import { OverpassTimeline } from "./OverpassTimeline";

interface ClusterDrawerProps {
  cluster: ClusterDetail | null;
  onClose: () => void;
}

function deriveSignatureSummary(cluster: ClusterDetail): string {
  const {
    distinct_days,
    night_ratio,
    spatial_spread_m,
    mean_frp_mw,
    classification,
  } = cluster;

  if (classification === "VOLCANIC_ACTIVITY") {
    return "Collocated within 5 km of a Smithsonian GVP Holocene volcanic center; excluded from anthropogenic blind-spot ranking.";
  }
  if (
    distinct_days >= 3 &&
    night_ratio >= 0.35 &&
    spatial_spread_m <= 250 &&
    mean_frp_mw >= 15
  ) {
    return "High-intensity stationary nocturnal emitter (σ ≤ 250 m) — consistent with continuous industrial flaring, smelting, or cement/lime kiln operations.";
  }
  if (distinct_days >= 3 && night_ratio >= 0.35 && spatial_spread_m <= 250) {
    return "Compact multi-night point source (σ ≤ 250 m) — consistent with brick/charcoal kilns, off-grid waste incineration, or small-scale metal processing.";
  }
  if (night_ratio < 0.25) {
    return "Predominantly daytime thermal detections — inspect optical imagery to distinguish daytime-shift industrial activity from recurring agricultural residue burning.";
  }
  return "Multi-day persistent thermal anomaly — cross-check optical satellite imagery against cataloged facility boundaries.";
}

export function ClusterDrawer({ cluster, onClose }: ClusterDrawerProps) {
  if (!cluster) return null;

  const classMeta = CLASSIFICATION_META[cluster.classification];
  const badgeColor = classMeta.color;
  const satellites = Array.from(
    new Set(cluster.detections.map((d) => d.satellite).filter(Boolean)),
  );
  const isDualSat = satellites.includes("N20") && satellites.includes("N21");

  const googleSatUrl = `https://www.google.com/maps/@${cluster.lat},${cluster.lon},16z/data=!3m1!1e3`;
  const osmUrl = `https://www.openstreetmap.org/?mlat=${cluster.lat}&mlon=${cluster.lon}#map=16/${cluster.lat}/${cluster.lon}`;
  const sentinelUrl = `https://browser.dataspace.copernicus.eu/?zoom=15&lat=${cluster.lat}&lng=${cluster.lon}`;

  return (
    <aside className="cluster-drawer" aria-label="Cluster Inspection Drawer">
      <div className="cluster-drawer__header">
        <div>
          <div className="cluster-drawer__id-row">
            <h2 className="cluster-drawer__title">{cluster.cluster_id}</h2>
            <span className="cluster-drawer__iso">{cluster.iso3_country}</span>
          </div>
          <p className="cluster-drawer__coords">
            {cluster.lat.toFixed(5)}°, {cluster.lon.toFixed(5)}°
          </p>
        </div>

        <button
          type="button"
          className="icon-btn"
          onClick={onClose}
          aria-label="Close inspection drawer"
        >
          <X size={18} />
        </button>
      </div>

      <div className="cluster-drawer__badges">
        <span
          className="status-pill"
          style={{
            backgroundColor: `${badgeColor}22`,
            color: badgeColor,
            borderColor: `${badgeColor}55`,
          }}
        >
          {classMeta.label}
        </span>

        {cluster.after_the_headlines_chronic && (
          <span className="status-pill status-pill--ath">
            After the Headlines
          </span>
        )}

        <span
          className={`status-pill ${
            isDualSat ? "status-pill--dual" : "status-pill--single"
          }`}
        >
          <Satellite size={12} />
          {isDualSat
            ? "N20 + N21 Confirmed"
            : `Sensor: ${satellites.join(", ") || "VIIRS"}`}
        </span>
      </div>

      <div className="signature-callout">
        <Activity size={15} />
        <p>{deriveSignatureSummary(cluster)}</p>
      </div>

      <div className="metric-grid">
        <MetricCard
          label="Blind-Spot Score"
          value={cluster.priority_score.toFixed(2)}
        />
        <MetricCard
          label="ATH Chronic Score"
          value={cluster.ath_score.toFixed(2)}
        />
        <MetricCard
          label="Active Days"
          value={`${cluster.distinct_days}d (${cluster.detection_count} hits)`}
        />
        <MetricCard
          label="Nighttime Ratio"
          value={`${Math.round(cluster.night_ratio * 100)}%`}
        />
        <MetricCard
          label="Mean / Max FRP"
          value={`${cluster.mean_frp_mw.toFixed(1)} / ${cluster.max_frp_mw.toFixed(1)} MW`}
        />
        <MetricCard
          label="Spatial Spread (σ)"
          value={`${Math.round(cluster.spatial_spread_m)} m`}
        />
      </div>

      <section className="drawer-section">
        <h3 className="drawer-section__title">
          <ExternalLink size={14} /> Optical &amp; Registry Verification
        </h3>
        <div className="verification-links">
          <ExternalLinkBadge href={googleSatUrl} label="Google Satellite" />
          <ExternalLinkBadge href={osmUrl} label="OpenStreetMap" />
          <ExternalLinkBadge href={sentinelUrl} label="Sentinel-2" />
        </div>
      </section>

      <section className="drawer-section">
        <h3 className="drawer-section__title">
          <Mountain size={14} /> Nearest Holocene Volcano (GVP)
        </h3>
        <div className="clearance-card">
          <div>
            <strong>
              {cluster.nearest_volcano?.name || "None within range"}
            </strong>
            <span>Exclusion threshold: 5.0 km</span>
          </div>
          <span className="clearance-distance">
            {cluster.nearest_volcano
              ? `${cluster.nearest_volcano.distance_km.toFixed(2)} km`
              : "—"}
          </span>
        </div>
      </section>

      <section className="drawer-section">
        <h3 className="drawer-section__title">
          <Factory size={14} /> Nearest Climate TRACE Facilities
        </h3>
        <div className="facility-list">
          {(cluster.nearest_facilities ?? [cluster.nearest_facility])
            .filter(Boolean)
            .map((fac, index) => (
              <div
                key={`${fac.source_id}-${index}`}
                className={`facility-card ${
                  index === 0 ? "facility-card--primary" : ""
                }`}
              >
                <div className="facility-card__top">
                  <strong>{fac.source_name || "Unnamed Facility"}</strong>
                  <span className="facility-card__dist">
                    {fac.distance_km.toFixed(2)} km
                  </span>
                </div>
                <div className="facility-card__meta">
                  {fac.sector} · {fac.subsector} ({fac.iso3_country})
                </div>
              </div>
            ))}
        </div>
      </section>

      <section className="drawer-section">
        <h3 className="drawer-section__title">
          <Flame size={14} /> VIIRS Overpass Radiative Power
        </h3>
        <OverpassTimeline detections={cluster.detections} />
      </section>
    </aside>
  );
}
```

## frontend/src/features/inspector/OverpassTimeline.tsx

```tsx
interface DetectionPoint {
  acq_date: string;
  acq_time: string;
  satellite: string;
  frp: number;
  daynight: "D" | "N";
  bright_ti4: number;
}

interface OverpassTimelineProps {
  detections: DetectionPoint[];
}

export function OverpassTimeline({ detections }: OverpassTimelineProps) {
  if (!detections || detections.length === 0) {
    return (
      <p className="drawer-empty-note">
        No individual overpass records available for this cluster.
      </p>
    );
  }

  const maxFrp = Math.max(...detections.map((d) => d.frp), 1);
  const satellitesPresent = Array.from(
    new Set(detections.map((d) => d.satellite).filter(Boolean)),
  );

  return (
    <div className="overpass-timeline">
      <div className="overpass-timeline__legend">
        <span>
          <i className="legend-swatch legend-swatch--night" /> Night ("N")
        </span>
        <span>
          <i className="legend-swatch legend-swatch--day" /> Day ("D")
        </span>
        <span className="overpass-timeline__sats">
          Sensors: {satellitesPresent.join(" + ") || "VIIRS"}
        </span>
      </div>

      <div
        className="overpass-bars"
        role="img"
        aria-label="VIIRS FRP Overpass Timeline"
      >
        {detections.map((det, idx) => {
          const heightPct = Math.max(10, Math.round((det.frp / maxFrp) * 100));
          const isNight = det.daynight === "N";
          const hhmm = `${det.acq_time.slice(0, 2)}:${det.acq_time.slice(2, 4)}`;
          return (
            <div
              key={`${det.acq_date}-${det.acq_time}-${det.satellite}-${idx}`}
              className="overpass-bar-col"
              title={`${det.acq_date} ${hhmm} UTC · ${det.satellite} · ${isNight ? "Night" : "Day"} · ${det.frp.toFixed(1)} MW · TI4 ${det.bright_ti4.toFixed(1)} K`}
            >
              <div
                className={`overpass-bar ${
                  isNight ? "overpass-bar--night" : "overpass-bar--day"
                }`}
                style={{ height: `${heightPct}%` }}
              />
            </div>
          );
        })}
      </div>

      <div className="overpass-timeline__axis">
        <span>{detections[0]?.acq_date}</span>
        <span>{detections.length} VIIRS overpasses</span>
        <span>{detections[detections.length - 1]?.acq_date}</span>
      </div>
    </div>
  );
}
```

## frontend/src/features/map/AuditMap.tsx

```tsx
import { useCallback, useEffect, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  CLASSIFICATION_META,
  INITIAL_MAP_VIEW,
  MAP_BASEMAPS,
  SECTOR_META,
} from "../../config/audit";
import { useTheme } from "../../context/theme";
import type {
  Classification,
  ClusterDetail,
  ClusterFeatureCollection,
  MapBoundsTuple,
  MapColorMetric,
  MapSizeMetric,
  ReferenceFacilityCollection,
  ReferenceVolcanoCollection,
} from "../../types/audit";

interface AuditMapProps {
  featureCollection: ClusterFeatureCollection;
  facilitiesCollection: ReferenceFacilityCollection;
  volcanoesCollection: ReferenceVolcanoCollection;
  activeCluster: ClusterDetail | null;
  mapSizeBy: MapSizeMetric;
  mapColorBy: MapColorMetric;
  showHeatmap: boolean;
  onSelectCluster: (clusterId: string) => void;
  onViewportChange: (bounds: MapBoundsTuple, zoom: number) => void;
}

const EMPTY_FC = {
  type: "FeatureCollection" as const,
  features: [],
};

function escapeHtml(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function buildCircleRadiusExpression(
  metric: MapSizeMetric,
): maplibregl.DataDrivenPropertyValueSpecification<number> {
  switch (metric) {
    case "mean_frp_mw":
      return [
        "interpolate",
        ["linear"],
        ["coalesce", ["get", "mean_frp_mw"], 1],
        1,
        4.5,
        15,
        8,
        60,
        14,
      ];
    case "ath_score":
      return [
        "interpolate",
        ["linear"],
        ["coalesce", ["get", "ath_score"], 0],
        5,
        4.5,
        25,
        8,
        60,
        14,
      ];
    case "detection_count":
      return [
        "interpolate",
        ["linear"],
        ["coalesce", ["get", "detection_count"], 3],
        3,
        4.5,
        15,
        8,
        50,
        14,
      ];
    case "fixed":
      return 6;
    case "distinct_days":
    default:
      return [
        "interpolate",
        ["linear"],
        ["coalesce", ["get", "distinct_days"], 2],
        2,
        5,
        8,
        12,
      ];
  }
}

function buildCircleColorExpression(
  metric: MapColorMetric,
): maplibregl.DataDrivenPropertyValueSpecification<string> {
  switch (metric) {
    case "ath_score":
      return [
        "interpolate",
        ["linear"],
        ["coalesce", ["get", "ath_score"], 0],
        5,
        "#38bdf8",
        20,
        "#f59e0b",
        45,
        "#ef4444",
      ];
    case "night_ratio":
      return [
        "interpolate",
        ["linear"],
        ["coalesce", ["get", "night_ratio"], 0],
        0,
        "#fbbf24",
        0.5,
        "#a855f7",
        1,
        "#38bdf8",
      ];
    case "mean_frp_mw":
      return [
        "interpolate",
        ["linear"],
        ["coalesce", ["get", "mean_frp_mw"], 1],
        1,
        "#fde047",
        15,
        "#f97316",
        50,
        "#dc2626",
      ];
    case "sector":
      return [
        "match",
        ["coalesce", ["get", "sector", ["get", "nearest_facility"]], "unknown"],
        "power",
        SECTOR_META.power.color,
        "manufacturing",
        SECTOR_META.manufacturing.color,
        "fossil-fuel-operations",
        SECTOR_META["fossil-fuel-operations"].color,
        "waste",
        SECTOR_META.waste.color,
        "mineral-extraction",
        SECTOR_META["mineral-extraction"].color,
        "#94a3b8",
      ];
    case "classification":
    default:
      return [
        "match",
        ["get", "classification"],
        "UNINVENTORIED_CANDIDATE",
        CLASSIFICATION_META.UNINVENTORIED_CANDIDATE.color,
        "PERIPHERAL_ANOMALY",
        CLASSIFICATION_META.PERIPHERAL_ANOMALY.color,
        "CATALOGED_MATCH",
        CLASSIFICATION_META.CATALOGED_MATCH.color,
        "VOLCANIC_ACTIVITY",
        CLASSIFICATION_META.VOLCANIC_ACTIVITY.color,
        "#94a3b8",
      ];
  }
}

export function AuditMap({
  featureCollection,
  facilitiesCollection,
  volcanoesCollection,
  activeCluster,
  mapSizeBy,
  mapColorBy,
  showHeatmap,
  onSelectCluster,
  onViewportChange,
}: AuditMapProps) {
  const { resolvedMode, theme } = useTheme();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const initialStyleRef = useRef<string>(MAP_BASEMAPS[resolvedMode]);
  const loadedStyleModeRef = useRef<"light" | "dark">(resolvedMode);

  const latestGeoJsonRef = useRef<ClusterFeatureCollection>(featureCollection);
  const latestFacilitiesRef =
    useRef<ReferenceFacilityCollection>(facilitiesCollection);
  const latestVolcanoesRef =
    useRef<ReferenceVolcanoCollection>(volcanoesCollection);
  const latestActiveClusterRef = useRef<ClusterDetail | null>(activeCluster);
  const latestStrokeColorRef = useRef<string>(theme.background.canvas);
  const latestVisualsRef = useRef({
    mapSizeBy,
    mapColorBy,
    showHeatmap,
  });

  // Synchronize latest props to refs outside render for MapLibre event/style callbacks
  useEffect(() => {
    latestGeoJsonRef.current = featureCollection;
    latestFacilitiesRef.current = facilitiesCollection;
    latestVolcanoesRef.current = volcanoesCollection;
    latestActiveClusterRef.current = activeCluster;
    latestStrokeColorRef.current = theme.background.canvas;
    latestVisualsRef.current = { mapSizeBy, mapColorBy, showHeatmap };
  }, [
    featureCollection,
    facilitiesCollection,
    volcanoesCollection,
    activeCluster,
    theme.background.canvas,
    mapSizeBy,
    mapColorBy,
    showHeatmap,
  ]);

  const syncOverlaySources = useCallback((map: maplibregl.Map) => {
    const clusterSrc = map.getSource("clusters") as
      | maplibregl.GeoJSONSource
      | undefined;
    clusterSrc?.setData(latestGeoJsonRef.current);

    const facCatalogSrc = map.getSource("reference-facilities") as
      | maplibregl.GeoJSONSource
      | undefined;
    facCatalogSrc?.setData(latestFacilitiesRef.current);

    const volcanoSrc = map.getSource("reference-volcanoes") as
      | maplibregl.GeoJSONSource
      | undefined;
    volcanoSrc?.setData(latestVolcanoesRef.current);

    const detail = latestActiveClusterRef.current;
    const connSrc = map.getSource("connector") as
      | maplibregl.GeoJSONSource
      | undefined;
    const facSrc = map.getSource("nearest-facility-point") as
      | maplibregl.GeoJSONSource
      | undefined;

    if (!detail) {
      connSrc?.setData(EMPTY_FC);
      facSrc?.setData(EMPTY_FC);
      return;
    }

    connSrc?.setData({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: {
            type: "LineString",
            coordinates: [
              [detail.lon, detail.lat],
              [detail.nearest_facility.lon, detail.nearest_facility.lat],
            ],
          },
          properties: {},
        },
      ],
    });

    facSrc?.setData({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: {
            type: "Point",
            coordinates: [
              detail.nearest_facility.lon,
              detail.nearest_facility.lat,
            ],
          },
          properties: {},
        },
      ],
    });
  }, []);

  const installCustomLayers = useCallback(
    (map: maplibregl.Map) => {
      const visuals = latestVisualsRef.current;

      if (!map.getSource("clusters")) {
        map.addSource("clusters", {
          type: "geojson",
          data: latestGeoJsonRef.current,
        });
      }

      if (!map.getSource("reference-facilities")) {
        map.addSource("reference-facilities", {
          type: "geojson",
          data: latestFacilitiesRef.current,
        });
      }

      if (!map.getSource("reference-volcanoes")) {
        map.addSource("reference-volcanoes", {
          type: "geojson",
          data: latestVolcanoesRef.current,
        });
      }

      if (!map.getSource("connector")) {
        map.addSource("connector", {
          type: "geojson",
          data: EMPTY_FC,
        });
      }

      if (!map.getSource("nearest-facility-point")) {
        map.addSource("nearest-facility-point", {
          type: "geojson",
          data: EMPTY_FC,
        });
      }

      if (!map.getLayer("cluster-heatmap")) {
        map.addLayer({
          id: "cluster-heatmap",
          type: "heatmap",
          source: "clusters",
          maxzoom: 8,
          layout: {
            visibility: visuals.showHeatmap ? "visible" : "none",
          },
          paint: {
            "heatmap-weight": [
              "interpolate",
              ["linear"],
              ["coalesce", ["get", "ath_score"], 0],
              0,
              0.2,
              50,
              1,
            ],
            "heatmap-intensity": [
              "interpolate",
              ["linear"],
              ["zoom"],
              0,
              0.8,
              7,
              2,
            ],
            "heatmap-radius": [
              "interpolate",
              ["linear"],
              ["zoom"],
              0,
              14,
              7,
              28,
            ],
            "heatmap-opacity": [
              "interpolate",
              ["linear"],
              ["zoom"],
              4,
              0.75,
              7.5,
              0,
            ],
          },
        });
      }

      if (!map.getLayer("reference-volcanoes-circle")) {
        map.addLayer({
          id: "reference-volcanoes-circle",
          type: "circle",
          source: "reference-volcanoes",
          paint: {
            "circle-radius": [
              "interpolate",
              ["linear"],
              ["zoom"],
              1,
              3,
              8,
              6.5,
            ],
            "circle-color": "#a78bfa",
            "circle-opacity": 0.7,
            "circle-stroke-width": 1.2,
            "circle-stroke-color": "#4c1d95",
          },
        });
      }

      if (!map.getLayer("reference-facilities-circle")) {
        map.addLayer({
          id: "reference-facilities-circle",
          type: "circle",
          source: "reference-facilities",
          paint: {
            "circle-radius": [
              "interpolate",
              ["linear"],
              ["zoom"],
              2,
              2.5,
              9,
              5.5,
            ],
            "circle-color": "#06b6d4",
            "circle-opacity": 0.7,
            "circle-stroke-width": 1,
            "circle-stroke-color": "#0e7490",
          },
        });
      }

      if (!map.getLayer("connector-line")) {
        map.addLayer({
          id: "connector-line",
          type: "line",
          source: "connector",
          paint: {
            "line-color": "#38bdf8",
            "line-width": 2,
            "line-dasharray": [2, 2],
          },
        });
      }

      if (!map.getLayer("nearest-facility-circle")) {
        map.addLayer({
          id: "nearest-facility-circle",
          type: "circle",
          source: "nearest-facility-point",
          paint: {
            "circle-radius": 6,
            "circle-color": "#38bdf8",
            "circle-stroke-width": 2,
            "circle-stroke-color": latestStrokeColorRef.current,
          },
        });
      }

      if (!map.getLayer("cluster-circles")) {
        map.addLayer({
          id: "cluster-circles",
          type: "circle",
          source: "clusters",
          paint: {
            "circle-radius": buildCircleRadiusExpression(visuals.mapSizeBy),
            "circle-color": buildCircleColorExpression(visuals.mapColorBy),
            "circle-stroke-width": 1.2,
            "circle-stroke-color": latestStrokeColorRef.current,
            "circle-opacity": 0.9,
          },
        });
      }

      syncOverlaySources(map);
    },
    [syncOverlaySources],
  );

  // Initialize MapLibre instance once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: initialStyleRef.current,
      center: INITIAL_MAP_VIEW.center,
      zoom: INITIAL_MAP_VIEW.zoom,
    });

    const hoverPopup = new maplibregl.Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 10,
      className: "cluster-hover-popup",
    });
    popupRef.current = hoverPopup;

    map.addControl(new maplibregl.NavigationControl(), "bottom-right");

    const reportBounds = () => {
      const b = map.getBounds();
      onViewportChange(
        [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()],
        map.getZoom(),
      );
    };

    map.on("load", reportBounds);
    map.on("moveend", reportBounds);

    map.on("style.load", () => {
      installCustomLayers(map);
    });

    // Cluster hover tooltip
    map.on("mousemove", "cluster-circles", (e) => {
      map.getCanvas().style.cursor = "pointer";
      const props = e.features?.[0]?.properties;
      if (!props || !e.lngLat) return;

      const cls = String(
        props.classification ?? "UNINVENTORIED_CANDIDATE",
      ) as Classification;
      const clsLabel = CLASSIFICATION_META[cls]?.shortLabel ?? cls;
      const nightPct = Math.round(Number(props.night_ratio ?? 0) * 100);

      hoverPopup
        .setLngLat(e.lngLat)
        .setHTML(
          `<div class="map-tooltip">
            <strong>${escapeHtml(props.cluster_id)}</strong> (${escapeHtml(props.iso3_country)}) &middot; ${escapeHtml(clsLabel)}<br/>
            <span>ATH: <b>${escapeHtml(props.ath_score)}</b> &bull; ${escapeHtml(props.distinct_days)}d &bull; ${nightPct}% night</span><br/>
            <span>FRP: <b>${escapeHtml(props.mean_frp_mw)} MW</b> &bull; &sigma; ${escapeHtml(props.spatial_spread_m)}m</span>
          </div>`,
        )
        .addTo(map);
    });

    map.on("mouseleave", "cluster-circles", () => {
      map.getCanvas().style.cursor = "";
      hoverPopup.remove();
    });

    // Climate TRACE reference facility hover tooltip
    map.on("mousemove", "reference-facilities-circle", (e) => {
      const clusterHits = map.queryRenderedFeatures(e.point, {
        layers: ["cluster-circles"],
      });
      if (clusterHits.length > 0) return;

      const props = e.features?.[0]?.properties;
      if (!props || !e.lngLat) return;

      const tonnes = Number(props.annual_co2e_tonnes ?? 0).toLocaleString();
      hoverPopup
        .setLngLat(e.lngLat)
        .setHTML(
          `<div class="map-tooltip">
            <strong style="color:#38bdf8">${escapeHtml(props.source_name)}</strong> (${escapeHtml(props.iso3_country)})<br/>
            <span>${escapeHtml(props.sector)} / ${escapeHtml(props.subsector)}</span><br/>
            <span>Annual CO2e: <b>${escapeHtml(tonnes)} t</b></span>
          </div>`,
        )
        .addTo(map);
    });

    map.on("mouseleave", "reference-facilities-circle", () => {
      hoverPopup.remove();
    });

    // Smithsonian GVP volcano hover tooltip
    map.on("mousemove", "reference-volcanoes-circle", (e) => {
      const clusterHits = map.queryRenderedFeatures(e.point, {
        layers: ["cluster-circles"],
      });
      if (clusterHits.length > 0) return;

      const props = e.features?.[0]?.properties;
      if (!props || !e.lngLat) return;

      hoverPopup
        .setLngLat(e.lngLat)
        .setHTML(
          `<div class="map-tooltip">
            <strong style="color:#a78bfa">${escapeHtml(props.volcano_name)}</strong> (${escapeHtml(props.country)})<br/>
            <span>GVP Holocene &bull; ${escapeHtml(props.volcano_type)}</span>
          </div>`,
        )
        .addTo(map);
    });

    map.on("mouseleave", "reference-volcanoes-circle", () => {
      hoverPopup.remove();
    });

    map.on("click", "cluster-circles", (e) => {
      const clusterId = e.features?.[0]?.properties?.cluster_id;
      if (typeof clusterId === "string" && clusterId.length > 0) {
        onSelectCluster(clusterId);
      }
    });

    mapRef.current = map;
    return () => {
      hoverPopup.remove();
      popupRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, [installCustomLayers, onSelectCluster, onViewportChange]);

  // Swap basemap style cleanly when theme mode changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || loadedStyleModeRef.current === resolvedMode) return;
    loadedStyleModeRef.current = resolvedMode;
    map.setStyle(MAP_BASEMAPS[resolvedMode]);
  }, [resolvedMode]);

  // Update visual encodings dynamically without reloading basemap
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (map.getLayer("cluster-circles")) {
      map.setPaintProperty(
        "cluster-circles",
        "circle-radius",
        buildCircleRadiusExpression(mapSizeBy),
      );
      map.setPaintProperty(
        "cluster-circles",
        "circle-color",
        buildCircleColorExpression(mapColorBy),
      );
      map.setPaintProperty(
        "cluster-circles",
        "circle-stroke-color",
        theme.background.canvas,
      );
    }

    if (map.getLayer("nearest-facility-circle")) {
      map.setPaintProperty(
        "nearest-facility-circle",
        "circle-stroke-color",
        theme.background.canvas,
      );
    }

    if (map.getLayer("cluster-heatmap")) {
      map.setLayoutProperty(
        "cluster-heatmap",
        "visibility",
        showHeatmap ? "visible" : "none",
      );
    }
  }, [mapSizeBy, mapColorBy, showHeatmap, theme.background.canvas]);

  // Push updated GeoJSON features to MapLibre sources
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const src = map.getSource("clusters") as
      | maplibregl.GeoJSONSource
      | undefined;
    src?.setData(featureCollection);
  }, [featureCollection]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const src = map.getSource("reference-facilities") as
      | maplibregl.GeoJSONSource
      | undefined;
    src?.setData(facilitiesCollection);
  }, [facilitiesCollection]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const src = map.getSource("reference-volcanoes") as
      | maplibregl.GeoJSONSource
      | undefined;
    src?.setData(volcanoesCollection);
  }, [volcanoesCollection]);

  // Fly to selected cluster and draw nearest-facility connector vector
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    syncOverlaySources(map);

    if (activeCluster) {
      map.flyTo({
        center: [activeCluster.lon, activeCluster.lat],
        zoom: INITIAL_MAP_VIEW.focusZoom,
      });
    }
  }, [activeCluster, syncOverlaySources]);

  return <div ref={containerRef} className="map-canvas" />;
}
```

## frontend/src/features/map/MapHud.tsx

```tsx
import {
  ALL_CLASSIFICATIONS,
  ALL_SECTORS,
  CLASSIFICATION_META,
  SECTOR_META,
} from "../../config/audit";
import { useTheme } from "../../context/theme";
import type { AuditSummary, MapColorMetric } from "../../types/audit";

interface MapHudProps {
  summary: AuditSummary | null;
  error: string | null;
  shownCount: number;
  matchedCount: number;
  viewportOnly: boolean;
  mapColorBy: MapColorMetric;
  showFacilitiesLayer: boolean;
  showVolcanoesLayer: boolean;
  onToggleViewportOnly: () => void;
}

export function MapHud({
  summary,
  error,
  shownCount,
  matchedCount,
  viewportOnly,
  mapColorBy,
  showFacilitiesLayer,
  showVolcanoesLayer,
  onToggleViewportOnly,
}: MapHudProps) {
  const { theme } = useTheme();

  if (error) {
    return (
      <div className="map-hud map-hud--error" role="status">
        {error}
      </div>
    );
  }

  if (!summary) return null;

  return (
    <div className="map-hud-stack">
      <div className="map-hud" aria-label="Global audit telemetry">
        <div className="map-hud__item">
          <span className="map-hud__label">VIIRS Detections</span>
          <strong className="map-hud__value">
            {summary.total_detections_processed.toLocaleString()}
          </strong>
        </div>
        <div className="map-hud__item map-hud__item--divider">
          <span className="map-hud__label">Persistent Clusters</span>
          <strong className="map-hud__value">
            {summary.total_persistent_clusters.toLocaleString()}
          </strong>
        </div>
        <div className="map-hud__item map-hud__item--divider">
          <span className="map-hud__label">Uninventoried</span>
          <strong className="map-hud__value" style={{ color: "#ef4444" }}>
            {(
              summary.classification_counts.UNINVENTORIED_CANDIDATE ?? 0
            ).toLocaleString()}
          </strong>
        </div>
        <div className="map-hud__item map-hud__item--divider">
          <span className="map-hud__label">&ldquo;After Headlines&rdquo;</span>
          <strong
            className="map-hud__value"
            style={{ color: theme.brand.primary }}
          >
            {summary.after_the_headlines_chronic_count.toLocaleString()}
          </strong>
        </div>
        <div className="map-hud__item map-hud__item--divider">
          <span className="map-hud__label">
            {viewportOnly ? "Viewport Match" : "Active Query"}
          </span>
          <strong className="map-hud__value">
            {shownCount.toLocaleString()}
            {matchedCount > shownCount
              ? ` / ${matchedCount.toLocaleString()}`
              : ""}
          </strong>
        </div>
        <div className="map-hud__item map-hud__item--divider">
          <span className="map-hud__label">Query Scope</span>
          <button
            type="button"
            onClick={onToggleViewportOnly}
            className={`hud-pill-btn ${viewportOnly ? "is-active" : ""}`}
            title="Toggle between global top-N and current map viewport bounding box"
          >
            {viewportOnly ? "Viewport (bbox)" : "Global Top-N"}
          </button>
        </div>
      </div>

      {/* Dynamic Color & Reference Overlay Legend */}
      <div className="map-legend" aria-label="Active color legend">
        {mapColorBy === "classification" &&
          ALL_CLASSIFICATIONS.map((cls) => (
            <span key={cls} className="map-legend__item">
              <span
                className="classification-item__dot"
                style={{ background: CLASSIFICATION_META[cls].color }}
              />
              <span>{CLASSIFICATION_META[cls].shortLabel}</span>
            </span>
          ))}

        {mapColorBy === "sector" &&
          ALL_SECTORS.map((sec) => (
            <span key={sec} className="map-legend__item">
              <span
                className="classification-item__dot"
                style={{ background: SECTOR_META[sec].color }}
              />
              <span>{SECTOR_META[sec].label}</span>
            </span>
          ))}

        {mapColorBy === "ath_score" && (
          <div className="map-legend__gradient-row">
            <span>ATH 5</span>
            <span
              className="map-legend__gradient-bar"
              style={{
                background:
                  "linear-gradient(90deg, #38bdf8 0%, #f59e0b 50%, #ef4444 100%)",
              }}
            />
            <span>45+</span>
          </div>
        )}

        {mapColorBy === "night_ratio" && (
          <div className="map-legend__gradient-row">
            <span>0% Day</span>
            <span
              className="map-legend__gradient-bar"
              style={{
                background:
                  "linear-gradient(90deg, #fbbf24 0%, #a855f7 50%, #38bdf8 100%)",
              }}
            />
            <span>100% Night</span>
          </div>
        )}

        {mapColorBy === "mean_frp_mw" && (
          <div className="map-legend__gradient-row">
            <span>1 MW</span>
            <span
              className="map-legend__gradient-bar"
              style={{
                background:
                  "linear-gradient(90deg, #fde047 0%, #f97316 50%, #dc2626 100%)",
              }}
            />
            <span>50+ MW</span>
          </div>
        )}

        {showFacilitiesLayer && (
          <span className="map-legend__item map-legend__item--divider">
            <span
              className="classification-item__dot"
              style={{ background: "#06b6d4" }}
            />
            <span>Climate TRACE</span>
          </span>
        )}

        {showVolcanoesLayer && (
          <span className="map-legend__item map-legend__item--divider">
            <span
              className="classification-item__dot"
              style={{ background: "#a78bfa" }}
            />
            <span>GVP Volcano</span>
          </span>
        )}
      </div>
    </div>
  );
}
```

## frontend/src/hooks/useAuditData.ts

```ts
import { useCallback, useEffect, useMemo, useState } from "react";
import { DEFAULT_FILTERS, INVESTIGATIVE_PRESETS } from "../config/audit";
import {
  fetchAllVolcanoes,
  fetchAuditSummary,
  fetchClusterCollection,
  fetchClusterDetail,
  fetchViewportFacilities,
} from "../services/auditApi";
import type {
  AuditFilterState,
  AuditSummary,
  Classification,
  ClusterDetail,
  ClusterFeatureCollection,
  FacilitySector,
  MapBoundsTuple,
  ReferenceFacilityCollection,
  ReferenceVolcanoCollection,
  RegionPreset,
} from "../types/audit";

const EMPTY_CLUSTER_COLLECTION: ClusterFeatureCollection = {
  type: "FeatureCollection",
  total_matched: 0,
  returned_count: 0,
  features: [],
};

const EMPTY_FACILITY_COLLECTION: ReferenceFacilityCollection = {
  type: "FeatureCollection",
  total_matched: 0,
  features: [],
};

const EMPTY_VOLCANO_COLLECTION: ReferenceVolcanoCollection = {
  type: "FeatureCollection",
  total_matched: 0,
  features: [],
};

interface ClusterQueryState {
  filterKey: string;
  featureCollection: ClusterFeatureCollection;
  error: string | null;
}

export function useAuditData() {
  const [summary, setSummary] = useState<AuditSummary | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [filters, setFilters] = useState<AuditFilterState>(DEFAULT_FILTERS);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [liveBounds, setLiveBounds] = useState<MapBoundsTuple | null>(null);
  const [debouncedBounds, setDebouncedBounds] = useState<MapBoundsTuple | null>(
    null,
  );
  const [mapZoom, setMapZoom] = useState<number>(1.8);

  const [queryState, setQueryState] = useState<ClusterQueryState>({
    filterKey: "",
    featureCollection: EMPTY_CLUSTER_COLLECTION,
    error: null,
  });

  const [facilitiesCollection, setFacilitiesCollection] =
    useState<ReferenceFacilityCollection>(EMPTY_FACILITY_COLLECTION);
  const [volcanoesCollection, setVolcanoesCollection] =
    useState<ReferenceVolcanoCollection>(EMPTY_VOLCANO_COLLECTION);

  const [activeCluster, setActiveCluster] = useState<ClusterDetail | null>(
    null,
  );

  // Debounce free-text search
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(filters.searchQuery);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [filters.searchQuery]);

  // Debounce map pan/zoom bounds for bbox queries
  useEffect(() => {
    if (!liveBounds) return;
    const timer = window.setTimeout(() => {
      setDebouncedBounds(liveBounds);
    }, 280);
    return () => window.clearTimeout(timer);
  }, [liveBounds]);

  // Fetch global summary once on mount
  useEffect(() => {
    const controller = new AbortController();
    fetchAuditSummary(controller.signal)
      .then((data) => {
        setSummary(data);
        setSummaryError(null);
      })
      .catch((err: unknown) => {
        if ((err as Error).name !== "AbortError") {
          setSummaryError(
            "Backend summary unavailable. Ensure FastAPI is running on :8000.",
          );
        }
      });
    return () => controller.abort();
  }, []);

  const activeQueryFilters = useMemo<AuditFilterState>(
    () => ({
      ...filters,
      searchQuery: debouncedSearch,
    }),
    [filters, debouncedSearch],
  );

  const activeBbox = filters.viewportOnly ? debouncedBounds : null;

  const queryKey = useMemo(
    () =>
      JSON.stringify({
        selectedClasses: activeQueryFilters.selectedClasses,
        afterHeadlinesOnly: activeQueryFilters.afterHeadlinesOnly,
        searchQuery: activeQueryFilters.searchQuery,
        viewportOnly: activeQueryFilters.viewportOnly,
        activeBbox,
        selectedCountries: activeQueryFilters.selectedCountries,
        latitudeBand: activeQueryFilters.latitudeBand,
        minLat: activeQueryFilters.minLat,
        maxLat: activeQueryFilters.maxLat,
        minFacilityKm: activeQueryFilters.minFacilityKm,
        maxFacilityKm: activeQueryFilters.maxFacilityKm,
        selectedSectors: activeQueryFilters.selectedSectors,
        minVolcanoKm: activeQueryFilters.minVolcanoKm,
        minDays: activeQueryFilters.minDays,
        maxDays: activeQueryFilters.maxDays,
        maxSpreadM: activeQueryFilters.maxSpreadM,
        minMeanFrp: activeQueryFilters.minMeanFrp,
        maxMeanFrp: activeQueryFilters.maxMeanFrp,
        minSteadiness: activeQueryFilters.minSteadiness,
        minDetections: activeQueryFilters.minDetections,
        dualSatelliteOnly: activeQueryFilters.dualSatelliteOnly,
        minNightRatio: activeQueryFilters.minNightRatio,
        maxNightRatio: activeQueryFilters.maxNightRatio,
        recencyWindow: activeQueryFilters.recencyWindow,
        sortBy: activeQueryFilters.sortBy,
        displayLimit: activeQueryFilters.displayLimit,
      }),
    [activeQueryFilters, activeBbox],
  );

  // Fetch server-filtered & sorted clusters across all 16,103 records
  useEffect(() => {
    const controller = new AbortController();

    fetchClusterCollection(activeQueryFilters, activeBbox, controller.signal)
      .then((fc) => {
        setQueryState({
          filterKey: queryKey,
          featureCollection: fc,
          error: null,
        });
      })
      .catch((err: unknown) => {
        if ((err as Error).name !== "AbortError") {
          setQueryState((prev) => ({
            ...prev,
            filterKey: queryKey,
            error: "Unable to load thermal clusters.",
          }));
        }
      });

    return () => controller.abort();
  }, [activeQueryFilters, activeBbox, queryKey]);

  // Fetch Climate TRACE reference facilities in active viewport when overlay is enabled
  useEffect(() => {
    if (!filters.showFacilitiesLayer || !debouncedBounds) {
      return;
    }
    const controller = new AbortController();
    fetchViewportFacilities(
      debouncedBounds,
      filters.selectedSectors,
      filters.selectedCountries,
      controller.signal,
    )
      .then((fc) => {
        setFacilitiesCollection(fc);
      })
      .catch((err: unknown) => {
        if ((err as Error).name !== "AbortError") {
          console.error(err);
        }
      });
    return () => controller.abort();
  }, [
    filters.showFacilitiesLayer,
    debouncedBounds,
    filters.selectedSectors,
    filters.selectedCountries,
  ]);

  // Fetch all 1,209 Smithsonian GVP Holocene volcanoes once when overlay is toggled ON
  useEffect(() => {
    if (
      !filters.showVolcanoesLayer ||
      volcanoesCollection.features.length > 0
    ) {
      return;
    }
    const controller = new AbortController();
    fetchAllVolcanoes(controller.signal)
      .then((fc) => {
        setVolcanoesCollection(fc);
      })
      .catch((err: unknown) => {
        if ((err as Error).name !== "AbortError") {
          console.error(err);
        }
      });
    return () => controller.abort();
  }, [filters.showVolcanoesLayer, volcanoesCollection.features.length]);

  const handleViewportChange = useCallback(
    (bounds: MapBoundsTuple, zoom: number) => {
      setLiveBounds(bounds);
      setMapZoom(zoom);
    },
    [],
  );

  const updateFilter = useCallback(
    <K extends keyof AuditFilterState>(key: K, value: AuditFilterState[K]) => {
      setActivePresetId(null);
      setFilters((prev) => ({ ...prev, [key]: value }));
    },
    [],
  );

  const patchFilters = useCallback((patch: Partial<AuditFilterState>) => {
    setActivePresetId(null);
    setFilters((prev) => ({ ...prev, ...patch }));
  }, []);

  const toggleClassification = useCallback((cls: Classification) => {
    setActivePresetId(null);
    setFilters((prev) => ({
      ...prev,
      selectedClasses: prev.selectedClasses.includes(cls)
        ? prev.selectedClasses.filter((item) => item !== cls)
        : [...prev.selectedClasses, cls],
    }));
  }, []);

  const toggleCountry = useCallback((isoCode: string) => {
    const normalized = isoCode.trim().toUpperCase();
    if (!normalized) return;
    setActivePresetId(null);
    setFilters((prev) => ({
      ...prev,
      selectedCountries: prev.selectedCountries.includes(normalized)
        ? prev.selectedCountries.filter((c) => c !== normalized)
        : [...prev.selectedCountries, normalized],
    }));
  }, []);

  const applyRegionPreset = useCallback((region: RegionPreset) => {
    setActivePresetId(null);
    setFilters((prev) => {
      const isSameCountries =
        region.countries.length > 0 &&
        region.countries.length === prev.selectedCountries.length &&
        region.countries.every((c) => prev.selectedCountries.includes(c));

      if (isSameCountries) {
        return { ...prev, selectedCountries: [] };
      }

      return {
        ...prev,
        selectedCountries: region.countries,
        ...(region.latitudeBand ? { latitudeBand: region.latitudeBand } : {}),
        ...(region.minLat !== undefined ? { minLat: region.minLat } : {}),
        ...(region.maxLat !== undefined ? { maxLat: region.maxLat } : {}),
      };
    });
  }, []);

  const toggleSector = useCallback((sector: FacilitySector) => {
    setActivePresetId(null);
    setFilters((prev) => ({
      ...prev,
      selectedSectors: prev.selectedSectors.includes(sector)
        ? prev.selectedSectors.filter((s) => s !== sector)
        : [...prev.selectedSectors, sector],
    }));
  }, []);

  const applyInvestigativePreset = useCallback((presetId: string) => {
    const found = INVESTIGATIVE_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setActivePresetId(presetId);
    setFilters((prev) => ({
      ...DEFAULT_FILTERS,
      showFacilitiesLayer: prev.showFacilitiesLayer,
      showVolcanoesLayer: prev.showVolcanoesLayer,
      ...found.patch,
    }));
  }, []);

  const resetFilters = useCallback(() => {
    setActivePresetId(null);
    setFilters(DEFAULT_FILTERS);
  }, []);

  const selectClusterById = useCallback(async (clusterId: string) => {
    try {
      const detail = await fetchClusterDetail(clusterId);
      setActiveCluster(detail);
    } catch (err) {
      console.error(err);
    }
  }, []);

  const clearActiveCluster = useCallback(() => {
    setActiveCluster(null);
  }, []);

  const totalMatchedCount =
    queryState.featureCollection.total_matched ??
    queryState.featureCollection.features.length;

  return {
    summary,
    filters,
    activePresetId,
    viewportBounds: activeBbox,
    mapZoom,
    featureCollection: queryState.featureCollection,
    totalMatchedCount,
    facilitiesCollection: filters.showFacilitiesLayer
      ? facilitiesCollection
      : EMPTY_FACILITY_COLLECTION,
    volcanoesCollection: filters.showVolcanoesLayer
      ? volcanoesCollection
      : EMPTY_VOLCANO_COLLECTION,
    activeCluster,
    isLoadingClusters: queryState.filterKey !== queryKey,
    error: queryState.error ?? summaryError,
    handleViewportChange,
    updateFilter,
    patchFilters,
    toggleClassification,
    toggleCountry,
    applyRegionPreset,
    toggleSector,
    applyInvestigativePreset,
    resetFilters,
    selectClusterById,
    clearActiveCluster,
  };
}
```

## frontend/src/index.css

```css
:root {
  --bg-canvas: #050505;
  --bg-surface: #111827;
  --bg-surface-variant: #1a1d22;
  --bg-surface-raised: #22262e;
  --bg-overlay: rgba(17, 24, 39, 0.92);
  --text-primary: #f9fafb;
  --text-secondary: #9ca3af;
  --text-disabled: #5e6269;
  --text-muted: #4e5258;
  --border-default: #1f2937;
  --border-loading: #3b82f6;
  --brand-primary: #3b82f6;
  --brand-primary-muted: #3b82f64d;
  --brand-on-primary: #ffffff;
  --status-success: #4ade80;
  --status-error: #f87171;
}

* {
  box-sizing: border-box;
}

html,
body,
#root {
  margin: 0;
  padding: 0;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: var(--bg-canvas, "#090d16");
  color: var(--text-primary, "#f8fafc");
  font-family: system-ui, -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto,
    sans-serif;
}
```

## frontend/src/main.tsx

```tsx
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { ThemeProvider } from "./context/theme";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
      <App />
    </ThemeProvider>
  </StrictMode>,
);
```

## frontend/src/services/auditApi.ts

```ts
import { API_BASE } from "../config/audit";
import type {
  AuditFilterState,
  AuditSummary,
  ClusterDetail,
  ClusterFeatureCollection,
  MapBoundsTuple,
  ReferenceFacilityCollection,
  ReferenceVolcanoCollection,
} from "../types/audit";

function getEffectiveLatBounds(filters: AuditFilterState): [number, number] {
  if (filters.latitudeBand === "non_polar") return [-55, 55];
  if (filters.latitudeBand === "exclude_arctic") return [-90, 60];
  if (filters.latitudeBand === "custom") {
    return [
      Math.min(filters.minLat, filters.maxLat),
      Math.max(filters.minLat, filters.maxLat),
    ];
  }
  return [-90, 90];
}

function getRecencyHours(
  window: AuditFilterState["recencyWindow"],
): number | null {
  if (window === "24h") return 24;
  if (window === "48h") return 48;
  if (window === "72h") return 72;
  return null;
}

export function formatBboxParam(bounds: MapBoundsTuple): string {
  return bounds.map((v) => v.toFixed(5)).join(",");
}

export function buildClusterSearchParams(
  filters: AuditFilterState,
  viewportBounds: MapBoundsTuple | null,
  includeLimit: boolean,
): URLSearchParams {
  const [effMinLat, effMaxLat] = getEffectiveLatBounds(filters);
  const recencyHours = getRecencyHours(filters.recencyWindow);

  const params = new URLSearchParams({
    classification: filters.selectedClasses.join(","),
    after_headlines_only: String(filters.afterHeadlinesOnly),
    min_lat: String(effMinLat),
    max_lat: String(effMaxLat),
    min_days: String(filters.minDays),
    max_days: String(filters.maxDays),
    min_night_ratio: String(filters.minNightRatio),
    max_night_ratio: String(filters.maxNightRatio),
    min_frp: String(filters.minMeanFrp),
    max_frp: String(filters.maxMeanFrp),
    min_steadiness: String(filters.minSteadiness),
    max_spread_m: String(filters.maxSpreadM),
    min_detections: String(filters.minDetections),
    min_facility_km: String(filters.minFacilityKm),
    max_facility_km: String(filters.maxFacilityKm),
    min_volcano_km: String(filters.minVolcanoKm),
    dual_satellite_only: String(filters.dualSatelliteOnly),
    sort_by: filters.sortBy,
  });

  if (filters.selectedCountries.length > 0) {
    params.set(
      "iso3",
      filters.selectedCountries.map((c) => c.trim().toUpperCase()).join(","),
    );
  }

  if (filters.selectedSectors.length > 0) {
    params.set("sectors", filters.selectedSectors.join(","));
  }

  if (recencyHours !== null) {
    params.set("recency_hours", String(recencyHours));
  }

  if (filters.viewportOnly && viewportBounds) {
    params.set("bbox", formatBboxParam(viewportBounds));
  }

  if (filters.searchQuery.trim()) {
    params.set("search", filters.searchQuery.trim());
  }

  if (includeLimit) {
    params.set("limit", String(filters.displayLimit));
  }

  return params;
}

export async function fetchAuditSummary(
  signal?: AbortSignal,
): Promise<AuditSummary> {
  const res = await fetch(`${API_BASE}/api/summary`, { signal });
  if (!res.ok) {
    throw new Error(`Failed to fetch audit summary (${res.status})`);
  }
  return res.json();
}

export async function fetchClusterCollection(
  filters: AuditFilterState,
  viewportBounds: MapBoundsTuple | null,
  signal?: AbortSignal,
): Promise<ClusterFeatureCollection> {
  const params = buildClusterSearchParams(filters, viewportBounds, true);
  const res = await fetch(`${API_BASE}/api/clusters?${params.toString()}`, {
    signal,
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch clusters (${res.status})`);
  }
  return res.json();
}

export async function fetchClusterDetail(
  clusterId: string,
  signal?: AbortSignal,
): Promise<ClusterDetail> {
  const res = await fetch(`${API_BASE}/api/clusters/${clusterId}`, { signal });
  if (!res.ok) {
    throw new Error(`Cluster ${clusterId} not found (${res.status})`);
  }
  return res.json();
}

export async function fetchViewportFacilities(
  bounds: MapBoundsTuple,
  sectors: string[],
  countries: string[],
  signal?: AbortSignal,
): Promise<ReferenceFacilityCollection> {
  const params = new URLSearchParams({
    bbox: formatBboxParam(bounds),
    limit: "1500",
  });
  if (sectors.length > 0) {
    params.set("sectors", sectors.join(","));
  }
  if (countries.length > 0) {
    params.set("iso3", countries.join(","));
  }
  const res = await fetch(`${API_BASE}/api/facilities?${params.toString()}`, {
    signal,
  });
  if (!res.ok) {
    throw new Error(`Failed to fetch reference facilities (${res.status})`);
  }
  return res.json();
}

export async function fetchAllVolcanoes(
  signal?: AbortSignal,
): Promise<ReferenceVolcanoCollection> {
  const res = await fetch(`${API_BASE}/api/volcanoes?limit=2000`, { signal });
  if (!res.ok) {
    throw new Error(`Failed to fetch volcanoes (${res.status})`);
  }
  return res.json();
}

export function buildExportUrl(
  format: "csv" | "geojson",
  filters: AuditFilterState,
  viewportBounds: MapBoundsTuple | null,
): string {
  const params = buildClusterSearchParams(filters, viewportBounds, false);
  return `${API_BASE}/api/export.${format}?${params.toString()}`;
}
```

## frontend/src/theme/applyTheme.ts

```ts
import { darkTheme, lightTheme } from "./themes";

/** Syncs resolved theme attributes and semantic CSS custom properties to <html> */
export const applyThemeToDocument = (resolvedMode: "light" | "dark"): void => {
  const root = document.documentElement;
  const activeTheme = resolvedMode === "dark" ? darkTheme : lightTheme;

  root.dataset.theme = resolvedMode;
  root.style.colorScheme = resolvedMode;

  root.style.setProperty("--bg-canvas", activeTheme.background.canvas);
  root.style.setProperty("--bg-surface", activeTheme.background.surface);
  root.style.setProperty(
    "--bg-surface-variant",
    activeTheme.background.surfaceVariant,
  );
  root.style.setProperty(
    "--bg-surface-raised",
    activeTheme.background.surfaceRaised,
  );
  root.style.setProperty(
    "--bg-overlay",
    resolvedMode === "dark"
      ? "rgba(17, 24, 39, 0.92)"
      : "rgba(255, 255, 255, 0.92)",
  );

  root.style.setProperty("--text-primary", activeTheme.text.primary);
  root.style.setProperty("--text-secondary", activeTheme.text.secondary);
  root.style.setProperty("--text-disabled", activeTheme.text.disabled);
  root.style.setProperty("--text-muted", activeTheme.text.muted);

  root.style.setProperty("--border-default", activeTheme.border.default);
  root.style.setProperty("--border-loading", activeTheme.border.loading);

  root.style.setProperty("--brand-primary", activeTheme.brand.primary);
  root.style.setProperty(
    "--brand-primary-muted",
    activeTheme.brand.primaryMuted,
  );
  root.style.setProperty("--brand-on-primary", activeTheme.brand.onPrimary);

  root.style.setProperty("--status-success", activeTheme.status.success.solid);
  root.style.setProperty("--status-error", activeTheme.status.error.solid);
  root.style.setProperty("--ripple-color", activeTheme.interaction.rippleColor);
};
```

## frontend/src/theme/index.ts

```ts
export { applyThemeToDocument } from "./applyTheme";
export { darkTheme, lightTheme } from "./themes";
export type { StatusColors, Theme, ThemeMode } from "./types";
```

## frontend/src/theme/themes.ts

```ts
import type { Theme } from "./types";

export const lightTheme: Theme = {
  mode: "light",

  brand: {
    primary: "#2563EB",
    primaryMuted: "#2563EB29",
    onPrimary: "#FFFFFF",
  },

  status: {
    success: {
      solid: "#16A34A",
      surface: "#F0FDF4",
      border: "#10B981",
      text: "#16A34A",
    },
    error: {
      solid: "#DC2626",
      surface: "#FEE2E2",
      border: "#EF4444",
      text: "#FF5573",
    },
  },

  background: {
    canvas: "#F8F9FA",
    surface: "#F2F2F2",
    surfaceVariant: "#EEF0F4",
    surfaceRaised: "#FFFFFF",
  },

  text: {
    primary: "#0F172A",
    secondary: "#64748B",
    disabled: "#A2ACB9",
    muted: "#B2BAC5",
  },

  border: {
    default: "#E2E8F0",
    loading: "#60A5FA",
  },

  components: {
    button: {
      primary: {
        gradientStart: "#0085FF",
        gradientEnd: "#0047AB",
        text: "#FFFFFF",
      },
      destructive: {
        gradientStart: "#DC2626",
        gradientEnd: "#991B1B",
      },
      disabled: {
        background: "#E2E8F0",
        text: "#94A3B8",
      },
    },

    loader: {
      active: "#FFFFFF",
      disabled: "#94A3B8",
    },

    toast: {
      success: {
        background: "#ECFDF5",
        border: "#10B981",
      },
      error: {
        background: "#FEF2F2",
        border: "#EF4444",
      },
    },

    skeleton: {
      base: "#E2E8F0",
      shimmer: "#F1F5F9",
    },
  },

  interaction: {
    rippleColor: "rgba(0, 0, 0, 0.05)",
  },
};

export const darkTheme: Theme = {
  mode: "dark",

  brand: {
    primary: "#3B82F6",
    primaryMuted: "#3B82F64D",
    onPrimary: "#FFFFFF",
  },

  status: {
    success: {
      solid: "#4ADE80",
      surface: "#064E3B",
      border: "#34D399",
      text: "#4ADE80",
    },
    error: {
      solid: "#F87171",
      surface: "#7F1D1D",
      border: "#F87171",
      text: "#FDA4AF",
    },
  },

  background: {
    canvas: "#050505",
    surface: "#111827",
    surfaceVariant: "#1A1D22",
    surfaceRaised: "#22262E",
  },

  text: {
    primary: "#F9FAFB",
    secondary: "#9CA3AF",
    disabled: "#5E6269",
    muted: "#4E5258",
  },

  border: {
    default: "#1F2937",
    loading: "#3B82F6",
  },

  components: {
    button: {
      primary: {
        gradientStart: "#3B82F6",
        gradientEnd: "#1D4ED8",
        text: "#FFFFFF",
      },
      destructive: {
        gradientStart: "#DC2626",
        gradientEnd: "#991B1B",
      },
      disabled: {
        background: "#1E293B",
        text: "#475569",
      },
    },

    loader: {
      active: "#FFFFFF",
      disabled: "#475569",
    },

    toast: {
      success: {
        background: "#064E3B",
        border: "#34D399",
      },
      error: {
        background: "#450A0A",
        border: "#F87171",
      },
    },

    skeleton: {
      base: "#171E27",
      shimmer: "#374151",
    },
  },

  interaction: {
    rippleColor: "rgba(255, 255, 255, 0.3)",
  },
};
```

## frontend/src/theme/types.ts

```ts
export type ThemeMode = "light" | "dark" | "system";

export interface StatusColors {
  solid: string;
  surface: string;
  border: string;
  text: string;
}

export interface Theme {
  mode: "light" | "dark";

  brand: {
    primary: string;
    primaryMuted: string;
    onPrimary: string;
  };

  status: {
    success: StatusColors;
    error: StatusColors;
  };

  background: {
    canvas: string;
    surface: string;
    surfaceVariant: string;
    surfaceRaised: string;
  };

  text: {
    primary: string;
    secondary: string;
    disabled: string;
    muted: string;
  };

  border: {
    default: string;
    loading: string;
  };

  components: {
    button: {
      primary: {
        gradientStart: string;
        gradientEnd: string;
        text: string;
      };
      destructive: {
        gradientStart: string;
        gradientEnd: string;
      };
      disabled: {
        background: string;
        text: string;
      };
    };

    loader: {
      active: string;
      disabled: string;
    };

    toast: {
      success: {
        background: string;
        border: string;
      };
      error: {
        background: string;
        border: string;
      };
    };

    skeleton: {
      base: string;
      shimmer: string;
    };
  };

  interaction: {
    rippleColor: string;
  };
}
```

## frontend/src/types/audit.ts

```ts
export type Classification =
  | "UNINVENTORIED_CANDIDATE"
  | "PERIPHERAL_ANOMALY"
  | "CATALOGED_MATCH"
  | "VOLCANIC_ACTIVITY";

export type FacilitySector =
  | "power"
  | "manufacturing"
  | "fossil-fuel-operations"
  | "waste"
  | "mineral-extraction";

export type SortField =
  | "ath_score"
  | "priority_score"
  | "mean_frp_mw"
  | "max_frp_mw"
  | "distinct_days"
  | "detection_count"
  | "spatial_spread_m"
  | "nearest_facility_km"
  | "last_seen_utc";

export type RecencyWindow = "all" | "72h" | "48h" | "24h";

export type LatitudeBandMode =
  | "all"
  | "non_polar"
  | "exclude_arctic"
  | "custom";

export type DiurnalProfile =
  | "all"
  | "continuous_24_7"
  | "nocturnal"
  | "daytime";

export type MapSizeMetric =
  | "distinct_days"
  | "mean_frp_mw"
  | "ath_score"
  | "detection_count"
  | "fixed";

export type MapColorMetric =
  | "classification"
  | "ath_score"
  | "night_ratio"
  | "mean_frp_mw"
  | "sector";

export type MapBoundsTuple = [number, number, number, number];

export interface NearestFacility {
  source_id: string;
  source_name: string;
  sector: string;
  subsector: string;
  iso3_country: string;
  distance_km: number;
  lat: number;
  lon: number;
}

export interface ClusterProperties {
  cluster_id: string;
  iso3_country: string;
  classification: Classification;
  priority_score: number;
  ath_score: number;
  after_the_headlines_chronic: boolean;
  distinct_days: number;
  detection_count: number;
  night_ratio: number;
  mean_frp_mw: number;
  max_frp_mw: number;
  spatial_spread_m: number;
  first_seen_utc: string;
  last_seen_utc: string;
  nearest_facility: NearestFacility;
  nearest_volcano: {
    name: string;
    distance_km: number;
  };
}

export interface ClusterFeature {
  type: "Feature";
  geometry: {
    type: "Point";
    coordinates: [number, number];
  };
  properties: ClusterProperties;
}

export interface ClusterFeatureCollection {
  type: "FeatureCollection";
  total_matched?: number;
  returned_count?: number;
  features: ClusterFeature[];
}

export interface ReferenceFacilityProperties {
  source_id: string;
  source_name: string;
  iso3_country: string;
  sector: string;
  subsector: string;
  source_type: string;
  annual_co2e_tonnes: number;
}

export interface ReferenceFacilityCollection {
  type: "FeatureCollection";
  total_matched: number;
  features: Array<{
    type: "Feature";
    geometry: { type: "Point"; coordinates: [number, number] };
    properties: ReferenceFacilityProperties;
  }>;
}

export interface ReferenceVolcanoProperties {
  volcano_number: string;
  volcano_name: string;
  country: string;
  volcano_type: string;
}

export interface ReferenceVolcanoCollection {
  type: "FeatureCollection";
  total_matched: number;
  features: Array<{
    type: "Feature";
    geometry: { type: "Point"; coordinates: [number, number] };
    properties: ReferenceVolcanoProperties;
  }>;
}

export interface ClusterDetail extends ClusterProperties {
  lat: number;
  lon: number;
  nearest_facilities: NearestFacility[];
  detections: Array<{
    acq_date: string;
    acq_time: string;
    satellite: string;
    frp: number;
    daynight: "D" | "N";
    bright_ti4: number;
  }>;
}

export interface AuditSummary {
  generated_at_utc: string;
  total_detections_processed: number;
  total_persistent_clusters: number;
  classification_counts: Partial<Record<Classification, number>>;
  after_the_headlines_chronic_count: number;
  dual_satellite_confirmed_count?: number;
  top_countries_uninventoried: Record<string, number>;
  date_range_utc: {
    start: string;
    end: string;
  };
}

export interface AuditFilterState {
  // Core lens & classifications
  selectedClasses: Classification[];
  afterHeadlinesOnly: boolean;
  searchQuery: string;

  // Geography, viewport & inventory clearance
  viewportOnly: boolean;
  selectedCountries: string[];
  latitudeBand: LatitudeBandMode;
  minLat: number;
  maxLat: number;
  minFacilityKm: number;
  maxFacilityKm: number;
  selectedSectors: FacilitySector[];
  minVolcanoKm: number;

  // Physical, thermal & satellite provenance signatures
  minDays: number;
  maxDays: number;
  maxSpreadM: number;
  minMeanFrp: number;
  maxMeanFrp: number;
  minSteadiness: number;
  minDetections: number;
  dualSatelliteOnly: boolean;
  minNightRatio: number;
  maxNightRatio: number;

  // Temporal, ranking, reference overlays & visual encodings
  recencyWindow: RecencyWindow;
  sortBy: SortField;
  displayLimit: number;
  mapSizeBy: MapSizeMetric;
  mapColorBy: MapColorMetric;
  showHeatmap: boolean;
  showFacilitiesLayer: boolean;
  showVolcanoesLayer: boolean;
}

export interface InvestigativePreset {
  id: string;
  label: string;
  description: string;
  patch: Partial<AuditFilterState>;
}

export interface RegionPreset {
  id: string;
  label: string;
  countries: string[];
  latitudeBand?: LatitudeBandMode;
  minLat?: number;
  maxLat?: number;
}
```

## frontend/src/utils/clusterFilter.ts

```ts
import type {
  AuditFilterState,
  ClusterFeature,
  ClusterFeatureCollection,
  DiurnalProfile,
  FacilitySector,
} from "../types/audit";

const MS_PER_DAY = 86_400_000;

export function computeSteadinessRatio(
  meanFrpMw: number,
  maxFrpMw: number,
): number {
  if (maxFrpMw <= 0) return 1;
  return Math.min(1, Math.max(0, meanFrpMw / maxFrpMw));
}

export function detectDiurnalProfile(
  minNight: number,
  maxNight: number,
): DiurnalProfile {
  if (minNight <= 0.01 && maxNight >= 0.99) return "all";
  if (Math.abs(minNight - 0.35) < 0.02 && Math.abs(maxNight - 0.85) < 0.02) {
    return "continuous_24_7";
  }
  if (minNight >= 0.84 && maxNight >= 0.99) return "nocturnal";
  if (minNight <= 0.01 && maxNight <= 0.16) return "daytime";
  return "all";
}

function parseDateFloorMs(dateStr: string): number {
  const isoDay = dateStr.slice(0, 10);
  const parsed = Date.parse(`${isoDay}T00:00:00Z`);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function getEffectiveLatBounds(filters: AuditFilterState): [number, number] {
  if (filters.latitudeBand === "non_polar") return [-55, 55];
  if (filters.latitudeBand === "exclude_arctic") return [-90, 60];
  if (filters.latitudeBand === "custom") {
    return [
      Math.min(filters.minLat, filters.maxLat),
      Math.max(filters.minLat, filters.maxLat),
    ];
  }
  return [-90, 90];
}

export interface ClientFilterResult {
  matchedFeatures: ClusterFeature[];
  visibleCollection: ClusterFeatureCollection;
}

export function applyClientFiltersAndSort(
  source: ClusterFeatureCollection,
  filters: AuditFilterState,
  referenceEndDate?: string,
): ClientFilterResult {
  const allowedClasses = new Set(filters.selectedClasses);
  const countrySet = new Set(
    filters.selectedCountries
      .map((c) => c.trim().toUpperCase())
      .filter(Boolean),
  );
  const sectorSet = new Set<string>(filters.selectedSectors);
  const [effMinLat, effMaxLat] = getEffectiveLatBounds(filters);

  const maxAllowedDays =
    filters.maxDays >= 8 ? Number.POSITIVE_INFINITY : filters.maxDays;
  const maxAllowedSpread =
    filters.maxSpreadM >= 500 ? Number.POSITIVE_INFINITY : filters.maxSpreadM;
  const maxAllowedFrp =
    filters.maxMeanFrp >= 200 ? Number.POSITIVE_INFINITY : filters.maxMeanFrp;
  const maxAllowedFacilityKm =
    filters.maxFacilityKm >= 250
      ? Number.POSITIVE_INFINITY
      : filters.maxFacilityKm;
  const minAllowedDetections =
    filters.minDetections <= 3 ? 0 : filters.minDetections;

  // Resolve reference end timestamp for recency filtering
  let refEndMs = referenceEndDate ? parseDateFloorMs(referenceEndDate) : 0;
  if (refEndMs === 0 && source.features.length > 0) {
    for (const feat of source.features) {
      const ms = parseDateFloorMs(feat.properties.last_seen_utc);
      if (ms > refEndMs) refEndMs = ms;
    }
  }

  const maxAgeDays =
    filters.recencyWindow === "24h"
      ? 1
      : filters.recencyWindow === "48h"
        ? 2
        : filters.recencyWindow === "72h"
          ? 3
          : Number.POSITIVE_INFINITY;

  const q = filters.searchQuery.trim().toLowerCase();

  const matched = source.features.filter((feat) => {
    const p = feat.properties;
    const lat = feat.geometry.coordinates[1];

    if (!allowedClasses.has(p.classification)) return false;
    if (filters.afterHeadlinesOnly && !p.after_the_headlines_chronic) {
      return false;
    }

    if (countrySet.size > 0 && !countrySet.has(p.iso3_country.toUpperCase())) {
      return false;
    }

    if (lat < effMinLat || lat > effMaxLat) return false;

    if (p.distinct_days < filters.minDays || p.distinct_days > maxAllowedDays) {
      return false;
    }

    if (p.detection_count < minAllowedDetections) return false;

    if (
      p.night_ratio < filters.minNightRatio - 1e-6 ||
      p.night_ratio > filters.maxNightRatio + 1e-6
    ) {
      return false;
    }

    if (p.spatial_spread_m > maxAllowedSpread) return false;

    if (p.mean_frp_mw < filters.minMeanFrp || p.mean_frp_mw > maxAllowedFrp) {
      return false;
    }

    if (filters.minSteadiness > 0.101) {
      const steadiness = computeSteadinessRatio(p.mean_frp_mw, p.max_frp_mw);
      if (steadiness + 1e-6 < filters.minSteadiness) return false;
    }

    const facDist = p.nearest_facility.distance_km;
    if (facDist < filters.minFacilityKm || facDist > maxAllowedFacilityKm) {
      return false;
    }

    if (
      sectorSet.size > 0 &&
      !sectorSet.has(p.nearest_facility.sector as FacilitySector)
    ) {
      return false;
    }

    if (p.nearest_volcano.distance_km < filters.minVolcanoKm) {
      return false;
    }

    if (Number.isFinite(maxAgeDays) && refEndMs > 0) {
      const lastMs = parseDateFloorMs(p.last_seen_utc);
      const ageDays = Math.max(0, Math.round((refEndMs - lastMs) / MS_PER_DAY));
      if (ageDays > maxAgeDays) return false;
    }

    if (q) {
      const haystack =
        `${p.cluster_id} ${p.iso3_country} ${p.nearest_facility.source_name} ${p.nearest_facility.subsector} ${p.nearest_volcano.name}`.toLowerCase();
      if (!haystack.includes(q)) return false;
    }

    return true;
  });

  const sorted = [...matched].sort((a, b) => {
    const pa = a.properties;
    const pb = b.properties;

    switch (filters.sortBy) {
      case "ath_score":
        return pb.ath_score - pa.ath_score;
      case "priority_score":
        return pb.priority_score - pa.priority_score;
      case "mean_frp_mw":
        return pb.mean_frp_mw - pa.mean_frp_mw;
      case "max_frp_mw":
        return pb.max_frp_mw - pa.max_frp_mw;
      case "distinct_days":
        return (
          pb.distinct_days - pa.distinct_days || pb.ath_score - pa.ath_score
        );
      case "detection_count":
        return pb.detection_count - pa.detection_count;
      case "spatial_spread_m":
        return pa.spatial_spread_m - pb.spatial_spread_m;
      case "nearest_facility_km":
        return (
          pb.nearest_facility.distance_km - pa.nearest_facility.distance_km
        );
      case "last_seen_utc":
        return (
          pb.last_seen_utc.localeCompare(pa.last_seen_utc) ||
          pb.ath_score - pa.ath_score
        );
      default:
        return pb.priority_score - pa.priority_score;
    }
  });

  return {
    matchedFeatures: sorted,
    visibleCollection: {
      type: "FeatureCollection",
      features: sorted.slice(0, filters.displayLimit),
    },
  };
}

export function triggerClientGeoJsonDownload(
  features: ClusterFeature[],
  filename = "thermal_audit_filtered.geojson",
): void {
  const payload = JSON.stringify(
    {
      type: "FeatureCollection",
      features,
    },
    null,
    2,
  );
  const blob = new Blob([payload], { type: "application/geo+json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
```
