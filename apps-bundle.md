# HEADER

- **Source Directory:** `C:\Mnr\global-thermal-pollution-auditor\apps`
- **Total Files:** 50

**Contents:**
- backend/app/config.py
- backend/app/main.py
- backend/pipeline/build_reference_index.py
- backend/pipeline/cluster_hotspots.py
- frontend/eslint.config.js
- frontend/index.html
- frontend/src/App.css
- frontend/src/App.tsx
- frontend/src/components/AccordionSection.tsx
- frontend/src/components/AlertBanner.tsx
- frontend/src/components/Button.tsx
- frontend/src/components/CalloutBanner.tsx
- frontend/src/components/EmptyState.tsx
- frontend/src/components/ExternalLinkBadge.tsx
- frontend/src/components/FilterChip.tsx
- frontend/src/components/FormField.tsx
- frontend/src/components/index.ts
- frontend/src/components/MetricCard.tsx
- frontend/src/components/RangeSlider.tsx
- frontend/src/components/Skeleton.tsx
- frontend/src/components/Spinner.tsx
- frontend/src/components/StatusBadge.tsx
- frontend/src/components/ThemeToggle.tsx
- frontend/src/components/Toast.tsx
- frontend/src/components/ToggleControl.tsx
- frontend/src/config/audit.ts
- frontend/src/context/theme/index.ts
- frontend/src/context/theme/ThemeContext.ts
- frontend/src/context/theme/ThemeProvider.tsx
- frontend/src/context/theme/useTheme.ts
- frontend/src/context/toast/index.ts
- frontend/src/context/toast/ToastContext.ts
- frontend/src/context/toast/ToastProvider.tsx
- frontend/src/context/toast/useToast.ts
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
- frontend/vite.config.ts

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
from dataclasses import dataclass
from datetime import datetime, timezone
from functools import lru_cache
from typing import Annotated, Literal

import pandas as pd
from fastapi import Depends, FastAPI, HTTPException, Query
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
    version="2.1.0",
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


@dataclass
class ClusterFilterParams:
    classification: str | None = None
    iso3: str | None = None
    bbox: str | None = None
    min_lat: float = Query(-90.0, ge=-90.0, le=90.0)
    max_lat: float = Query(90.0, ge=-90.0, le=90.0)
    min_days: int = Query(2, ge=1)
    max_days: int = Query(8, ge=1)
    min_night_ratio: float = Query(0.0, ge=0.0, le=1.0)
    max_night_ratio: float = Query(1.0, ge=0.0, le=1.0)
    min_frp: float = Query(0.0, ge=0.0)
    max_frp: float = Query(200.0, ge=0.0)
    min_steadiness: float = Query(0.1, ge=0.0, le=1.0)
    max_spread_m: float = Query(500.0, ge=1.0)
    min_detections: int = Query(3, ge=1)
    min_facility_km: float = Query(0.0, ge=0.0)
    max_facility_km: float = Query(250.0, ge=0.0)
    min_volcano_km: float = Query(0.0, ge=0.0)
    sectors: str | None = None
    recency_hours: int | None = Query(None, ge=1)
    dual_satellite_only: bool = False
    min_score: float = Query(0.0, ge=0.0)
    after_headlines_only: bool = False
    search: str | None = None
    sort_by: SortField = "priority_score"


def _parse_utc_timestamp(value: str | None) -> datetime | None:
    if not value:
        return None
    raw = value.strip()
    try:
        if len(raw) == 10:
            return datetime.strptime(raw, "%Y-%m-%d").replace(tzinfo=timezone.utc)
        norm = raw.replace("Z", "+00:00")
        dt = datetime.fromisoformat(norm)
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _detection_to_utc(acq_date: str | None, acq_time: str | None) -> datetime | None:
    if not acq_date:
        return None
    hhmm = (acq_time or "0000").strip().zfill(4)
    try:
        return datetime.strptime(
            f"{acq_date[:10]} {hhmm[:4]}", "%Y-%m-%d %H%M"
        ).replace(tzinfo=timezone.utc)
    except ValueError:
        return _parse_utc_timestamp(acq_date[:10])


def _wrap_lon(lon: float) -> float:
    return ((lon + 180.0) % 360.0) - 180.0


def parse_bbox(bbox: str | None) -> tuple[float, float, float, float, bool] | None:
    """Returns (min_lon, min_lat, max_lon, max_lat, full_world_lon)."""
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

    full_world_lon = (max_lon - min_lon) >= 360.0
    if full_world_lon:
        norm_min_lon, norm_max_lon = -180.0, 180.0
    else:
        norm_min_lon = _wrap_lon(min_lon)
        norm_max_lon = _wrap_lon(max_lon)

    return (
        norm_min_lon,
        min(min_lat, max_lat),
        norm_max_lon,
        max(min_lat, max_lat),
        full_world_lon,
    )


def point_in_bbox(
    lon: float,
    lat: float,
    bounds: tuple[float, float, float, float, bool],
) -> bool:
    min_lon, min_lat, max_lon, max_lat, full_world_lon = bounds
    if lat < min_lat or lat > max_lat:
        return False
    if full_world_lon:
        return True
    if min_lon <= max_lon:
        return min_lon <= lon <= max_lon
    # Antimeridian wrap support
    return lon >= min_lon or lon <= max_lon


@lru_cache(maxsize=1)
def load_audit_data() -> tuple[
    dict,
    dict,
    frozenset[str],
    dict[str, datetime],
    datetime | None,
    dict[str, str],
]:
    if not AUDIT_GEOJSON.exists() or not AUDIT_JSON.exists():
        raise RuntimeError(
            "Processed audit files missing. Run pipeline/cluster_hotspots.py first."
        )
    geojson = json.loads(AUDIT_GEOJSON.read_text(encoding="utf-8"))
    bundle = json.loads(AUDIT_JSON.read_text(encoding="utf-8"))

    dual_sat_ids: set[str] = set()
    last_seen_ts_by_id: dict[str, datetime] = {}
    ref_end_ts: datetime | None = None

    for cid, detail in bundle.get("details_by_id", {}).items():
        dets = detail.get("detections", [])
        sats = {d.get("satellite") for d in dets}
        if {"N20", "N21"}.issubset(sats):
            dual_sat_ids.add(cid)

        latest_ts = _parse_utc_timestamp(detail.get("last_seen_ts_utc"))
        if latest_ts is None:
            for d in dets:
                ts = _detection_to_utc(d.get("acq_date"), d.get("acq_time"))
                if ts is not None and (latest_ts is None or ts > latest_ts):
                    latest_ts = ts
        if latest_ts is None:
            latest_ts = _parse_utc_timestamp(detail.get("last_seen_utc"))

        if latest_ts is not None:
            last_seen_ts_by_id[cid] = latest_ts
            if ref_end_ts is None or latest_ts > ref_end_ts:
                ref_end_ts = latest_ts

    if ref_end_ts is None:
        ref_end_ts = _parse_utc_timestamp(bundle.get("date_range_utc", {}).get("end"))

    search_haystack_by_id: dict[str, str] = {}
    for feat in geojson.get("features", []):
        p = feat["properties"]
        fac = p["nearest_facility"]
        search_haystack_by_id[p["cluster_id"]] = (
            f"{p['cluster_id']} {p['iso3_country']} "
            f"{fac['source_name']} {fac['subsector']} "
            f"{p['nearest_volcano']['name']}"
        ).lower()

    return (
        geojson,
        bundle,
        frozenset(dual_sat_ids),
        last_seen_ts_by_id,
        ref_end_ts,
        search_haystack_by_id,
    )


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
                f["properties"].get(
                    "last_seen_ts_utc", f["properties"]["last_seen_utc"]
                ),
                f["properties"]["ath_score"],
            ),
            reverse=True,
        )
    else:
        features.sort(key=lambda f: f["properties"][sort_by], reverse=True)
    return features


def filter_features(params: ClusterFilterParams) -> list[dict]:
    (
        geojson,
        _,
        dual_sat_ids,
        last_seen_ts_by_id,
        ref_end_ts,
        search_haystack_by_id,
    ) = load_audit_data()
    bounds = parse_bbox(params.bbox)

    allowed_classes = (
        {c.strip() for c in params.classification.split(",") if c.strip()}
        if params.classification is not None
        else None
    )
    allowed_countries = (
        {c.strip().upper() for c in params.iso3.split(",") if c.strip()}
        if params.iso3
        else None
    )
    allowed_sectors = (
        {s.strip() for s in params.sectors.split(",") if s.strip()}
        if params.sectors
        else None
    )

    eff_min_lat = min(params.min_lat, params.max_lat)
    eff_max_lat = max(params.min_lat, params.max_lat)
    q = params.search.strip().lower() if params.search else None

    out: list[dict] = []
    for feat in geojson["features"]:
        p = feat["properties"]
        lon, lat = feat["geometry"]["coordinates"]

        if allowed_classes is not None and p["classification"] not in allowed_classes:
            continue
        if params.after_headlines_only and not p.get(
            "after_the_headlines_chronic", False
        ):
            continue
        if allowed_countries and p["iso3_country"].upper() not in allowed_countries:
            continue
        if bounds and not point_in_bbox(lon, lat, bounds):
            continue
        if lat < eff_min_lat or lat > eff_max_lat:
            continue

        days = p["distinct_days"]
        if days < params.min_days or (params.max_days < 8 and days > params.max_days):
            continue

        if params.min_detections > 3 and p["detection_count"] < params.min_detections:
            continue

        night = p["night_ratio"]
        if (
            night < params.min_night_ratio - 1e-6
            or night > params.max_night_ratio + 1e-6
        ):
            continue

        if params.max_spread_m < 500.0 and p["spatial_spread_m"] > params.max_spread_m:
            continue

        mean_frp = p["mean_frp_mw"]
        if mean_frp < params.min_frp or (
            params.max_frp < 200.0 and mean_frp > params.max_frp
        ):
            continue

        if params.min_steadiness > 0.101:
            max_frp_val = p["max_frp_mw"]
            steadiness = (
                min(1.0, max(0.0, mean_frp / max_frp_val)) if max_frp_val > 0 else 1.0
            )
            if steadiness + 1e-6 < params.min_steadiness:
                continue

        fac = p["nearest_facility"]
        fac_dist = fac["distance_km"]
        if fac_dist < params.min_facility_km or (
            params.max_facility_km < 250.0 and fac_dist > params.max_facility_km
        ):
            continue

        if allowed_sectors and fac["sector"] not in allowed_sectors:
            continue

        if (
            params.min_volcano_km > 0.0
            and p["nearest_volcano"]["distance_km"] < params.min_volcano_km
        ):
            continue

        if params.dual_satellite_only and p["cluster_id"] not in dual_sat_ids:
            continue

        if (
            params.recency_hours is not None
            and params.recency_hours > 0
            and ref_end_ts is not None
        ):
            last_ts = last_seen_ts_by_id.get(p["cluster_id"]) or _parse_utc_timestamp(
                p.get("last_seen_utc")
            )
            if last_ts is not None:
                age_hours = max(0.0, (ref_end_ts - last_ts).total_seconds() / 3600.0)
                if age_hours > params.recency_hours:
                    continue

        if params.min_score > 0.0 and p.get("priority_score", 0.0) < params.min_score:
            continue

        if q:
            haystack = search_haystack_by_id.get(p["cluster_id"], "")
            if q not in haystack:
                continue

        out.append(feat)

    return sort_cluster_features(out, params.sort_by)


@app.get("/api/summary")
def get_summary():
    _, bundle, dual_sat_ids, _, _, _ = load_audit_data()
    summary = {k: v for k, v in bundle.items() if k != "details_by_id"}
    summary["dual_satellite_confirmed_count"] = len(dual_sat_ids)
    return summary


@app.get("/api/clusters")
def get_clusters(
    filters: Annotated[ClusterFilterParams, Depends()],
    limit: int = Query(1000, ge=0, le=5000),
):
    filtered = filter_features(filters)
    sliced = filtered if limit == 0 else filtered[:limit]
    return {
        "type": "FeatureCollection",
        "total_matched": len(filtered),
        "returned_count": len(sliced),
        "features": sliced,
    }


@app.get("/api/clusters/{cluster_id}")
def get_cluster_detail(cluster_id: str):
    _, bundle, _, _, _, _ = load_audit_data()
    detail = bundle.get("details_by_id", {}).get(cluster_id)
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
        min_lon, min_lat, max_lon, max_lat, full_world_lon = bounds
        lat_mask = (sub["lat"] >= min_lat) & (sub["lat"] <= max_lat)
        if full_world_lon:
            sub = sub[lat_mask]
        else:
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
            sub["source_name"].str.contains(q, case=False, na=False, regex=False)
            | sub["subsector"].str.contains(q, case=False, na=False, regex=False)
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
        min_lon, min_lat, max_lon, max_lat, full_world_lon = bounds
        lat_mask = (sub["lat"] >= min_lat) & (sub["lat"] <= max_lat)
        if full_world_lon:
            sub = sub[lat_mask]
        else:
            if min_lon <= max_lon:
                lon_mask = (sub["lon"] >= min_lon) & (sub["lon"] <= max_lon)
            else:
                lon_mask = (sub["lon"] >= min_lon) | (sub["lon"] <= max_lon)
            sub = sub[lat_mask & lon_mask]

    if search and search.strip():
        q = search.strip()
        sub = sub[
            sub["volcano_name"].str.contains(q, case=False, na=False, regex=False)
            | sub["country"].str.contains(q, case=False, na=False, regex=False)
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
def export_geojson(filters: Annotated[ClusterFilterParams, Depends()]):
    filtered = filter_features(filters)
    payload = json.dumps({"type": "FeatureCollection", "features": filtered}, indent=2)
    return StreamingResponse(
        io.BytesIO(payload.encode("utf-8")),
        media_type="application/geo+json",
        headers={
            "Content-Disposition": "attachment; filename=thermal_audit_export.geojson"
        },
    )


@app.get("/api/export.csv")
def export_csv(filters: Annotated[ClusterFilterParams, Depends()]):
    filtered = filter_features(filters)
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
```

## frontend/eslint.config.js

```js
import js from '@eslint/js'
import globals from 'globals'
import reactHooks from 'eslint-plugin-react-hooks'
import reactRefresh from 'eslint-plugin-react-refresh'
import tseslint from 'typescript-eslint'
import { defineConfig, globalIgnores } from 'eslint/config'

export default defineConfig([
  globalIgnores(['dist']),
  {
    files: ['**/*.{ts,tsx}'],
    extends: [
      js.configs.recommended,
      tseslint.configs.recommended,
      reactHooks.configs.flat.recommended,
      reactRefresh.configs.vite,
    ],
    languageOptions: {
      globals: globals.browser,
    },
  },
])
```

## frontend/index.html

```html
<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <link rel="icon" type="image/png" href="/favicon.png" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <link
      rel="preload"
      href="/fonts/Inter-variable.ttf"
      as="font"
      type="font/ttf"
      crossorigin
    />
    <title>Global Thermal Pollution Auditor</title>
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

.sidebar__brand-icon {
  width: 24px;
  height: 24px;
  object-fit: contain;
  flex-shrink: 0;
  display: block;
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
  transition:
    background 0.15s var(--ease-snappy),
    color 0.15s var(--ease-snappy);
}

.theme-toggle__btn:hover {
  color: var(--text-primary);
}

.theme-toggle__btn.is-active {
  background: var(--bg-surface-raised);
  color: var(--brand-primary);
  box-shadow: 0 1px 2px rgba(0, 0, 0, 0.15);
}

/* ==========================================================================
   Custom UI Primitives
   ========================================================================== */

/* Button Primitive */
@keyframes ui-spin {
  to {
    transform: rotate(360deg);
  }
}

.ui-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  border-radius: 6px;
  border: 1px solid var(--border-default);
  background: var(--bg-surface-raised);
  color: var(--text-primary);
  text-decoration: none;
  font-weight: 500;
  line-height: 1.2;
  cursor: pointer;
  user-select: none;
  transition:
    border-color 0.15s var(--ease-snappy),
    background 0.15s var(--ease-snappy),
    color 0.15s var(--ease-snappy),
    transform 0.1s var(--ease-snappy);
}

.ui-btn:hover:not(:disabled) {
  border-color: var(--brand-primary);
}

.ui-btn:active:not(:disabled) {
  transform: scale(0.985);
}

.ui-btn:focus-visible {
  outline: 2px solid var(--brand-primary);
  outline-offset: 1px;
}

.ui-btn:disabled {
  background: var(--btn-disabled-bg);
  color: var(--btn-disabled-text);
  border-color: var(--border-default);
  cursor: not-allowed;
}

.ui-btn--flex {
  flex: 1;
}

.ui-btn--xs {
  padding: 2px 7px;
  font-size: 10.5px;
  border-radius: 5px;
}

.ui-btn--sm {
  padding: 7px 8px;
  font-size: 11.5px;
}

.ui-btn--md {
  padding: 8px 12px;
  font-size: 12.5px;
}

.ui-btn--icon-only {
  padding: 4px;
  border-radius: 6px;
}

.ui-btn--primary {
  border-color: transparent;
  background: linear-gradient(
    180deg,
    var(--btn-primary-start),
    var(--btn-primary-end)
  );
  color: var(--btn-primary-text);
  font-weight: 600;
}

.ui-btn--destructive {
  border-color: transparent;
  background: linear-gradient(
    180deg,
    var(--btn-destructive-start),
    var(--btn-destructive-end)
  );
  color: #ffffff;
  font-weight: 600;
}

.ui-btn--ghost {
  background: var(--bg-surface-variant);
  color: var(--text-secondary);
}

.ui-btn--ghost:hover:not(:disabled) {
  color: var(--text-primary);
  background: var(--bg-surface-raised);
}

.ui-btn--pill {
  background: var(--bg-surface-variant);
  color: var(--text-secondary);
  font-weight: 600;
}

.ui-btn--pill:hover:not(:disabled) {
  color: var(--text-primary);
}

.ui-btn--pill.is-active {
  border-color: var(--brand-primary);
  background: var(--brand-primary-muted);
  color: var(--brand-primary);
}

.ui-btn__spinner {
  animation: ui-spin 0.8s linear infinite;
}

/* FilterChip & ChipGroup Primitives */
.ui-chip-group {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.ui-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  font-size: 10px;
  padding: 3px 7px;
  border-radius: 4px;
  border: 1px solid var(--border-default);
  background: var(--bg-surface-variant);
  color: var(--text-secondary);
  cursor: pointer;
  transition:
    border-color 0.15s var(--ease-snappy),
    background 0.15s var(--ease-snappy),
    color 0.15s var(--ease-snappy);
}

.ui-chip:hover {
  color: var(--text-primary);
  border-color: var(--text-muted);
}

.ui-chip:focus-visible {
  outline: 2px solid var(--brand-primary);
  outline-offset: 1px;
}

.ui-chip.is-active {
  border-color: var(--brand-primary);
  background: var(--brand-primary-muted);
  color: var(--brand-primary);
  font-weight: 600;
}

.ui-chip__remove {
  flex-shrink: 0;
  opacity: 0.85;
}

.preset-hint {
  margin: 0;
  font-size: 10px;
  color: var(--brand-primary);
  line-height: 1.35;
}

/* ToggleSwitch, ToggleCard & CheckboxRow Primitives */
.ui-switch {
  position: relative;
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  margin-top: 1px;
}

.ui-switch__input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}

.ui-switch__track {
  width: 28px;
  height: 16px;
  border-radius: 999px;
  border: 1px solid var(--border-default);
  background: var(--bg-surface-raised);
  display: inline-flex;
  align-items: center;
  padding: 1px;
  transition:
    background 0.16s var(--ease-snappy),
    border-color 0.16s var(--ease-snappy);
}

.ui-switch__thumb {
  width: 12px;
  height: 12px;
  border-radius: 50%;
  background: var(--text-secondary);
  transition:
    transform 0.16s var(--ease-snappy),
    background 0.16s var(--ease-snappy);
}

.ui-switch__input:checked + .ui-switch__track {
  background: var(--brand-primary);
  border-color: var(--brand-primary);
}

.ui-switch__input:checked + .ui-switch__track .ui-switch__thumb {
  transform: translateX(12px);
  background: var(--brand-on-primary);
}

.ui-switch__input:focus-visible + .ui-switch__track {
  outline: 2px solid var(--brand-primary);
  outline-offset: 2px;
}

.ui-toggle-card {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  border: 1px solid var(--border-default);
  cursor: pointer;
  transition:
    border-color 0.15s var(--ease-snappy),
    background 0.15s var(--ease-snappy);
}

.ui-toggle-card--lens {
  padding: 9px 10px;
  border-radius: 8px;
  background: var(--bg-surface-variant);
}

.ui-toggle-card--banner {
  padding: 7px 9px;
  border-radius: 6px;
  background: var(--bg-canvas);
}

.ui-toggle-card--compact {
  align-items: center;
  gap: 6px;
  padding: 6px 8px;
  border-radius: 6px;
  background: var(--bg-canvas);
}

.ui-toggle-card.is-active {
  border-color: var(--brand-primary);
  background: var(--brand-primary-muted);
}

.ui-toggle-card__icon {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  margin-top: 1px;
  color: var(--text-secondary);
}

.ui-toggle-card--compact .ui-toggle-card__icon {
  margin-top: 0;
}

.ui-toggle-card__body {
  display: flex;
  flex-direction: column;
  gap: 1px;
  min-width: 0;
}

.ui-toggle-card--lens .ui-toggle-card__title {
  font-size: 13px;
  font-weight: 600;
  color: var(--brand-primary);
}

.ui-toggle-card--lens .ui-toggle-card__desc {
  font-size: 11px;
  color: var(--text-secondary);
  margin-top: 1px;
}

.ui-toggle-card--banner .ui-toggle-card__title {
  font-size: 11px;
  font-weight: 600;
  line-height: 1.3;
  color: var(--text-primary);
}

.ui-toggle-card--banner .ui-toggle-card__desc {
  font-size: 10px;
  line-height: 1.3;
  color: var(--text-secondary);
}

.ui-toggle-card--compact .ui-toggle-card__title {
  font-size: 11px;
  font-weight: 500;
  color: var(--text-primary);
}

/* Custom Checkbox Row */
.classification-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.ui-checkbox-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 12px;
  cursor: pointer;
}

.ui-checkbox-row__left {
  display: inline-flex;
  align-items: center;
  gap: 8px;
}

.ui-checkbox {
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

.ui-checkbox__input {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
}

.ui-checkbox__box {
  width: 14px;
  height: 14px;
  border-radius: 4px;
  border: 1px solid var(--border-default);
  background: var(--bg-canvas);
  color: var(--brand-on-primary);
  display: inline-flex;
  align-items: center;
  justify-content: center;
  transition:
    background 0.14s var(--ease-snappy),
    border-color 0.14s var(--ease-snappy);
}

.ui-checkbox__input:checked + .ui-checkbox__box {
  background: var(--brand-primary);
  border-color: var(--brand-primary);
}

.ui-checkbox__input:focus-visible + .ui-checkbox__box {
  outline: 2px solid var(--brand-primary);
  outline-offset: 2px;
}

.classification-item__dot {
  width: 9px;
  height: 9px;
  border-radius: 50%;
  flex-shrink: 0;
}

.ui-checkbox-row__count {
  font-size: 11px;
  color: var(--text-secondary);
}

/* Collapsible Accordion Primitive */
.ui-accordion {
  border: 1px solid var(--border-default);
  border-radius: 8px;
  background: var(--bg-surface-variant);
  overflow: hidden;
}

.ui-accordion__trigger {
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
  transition: background 0.15s var(--ease-snappy);
}

.ui-accordion__trigger:hover {
  background: var(--bg-surface-raised);
}

.ui-accordion__trigger:focus-visible {
  outline: 2px solid var(--brand-primary);
  outline-offset: -2px;
}

.ui-accordion__title {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.ui-accordion__meta {
  display: inline-flex;
  align-items: center;
  gap: 6px;
}

.ui-accordion__badge {
  font-size: 10px;
  font-weight: 600;
  padding: 1px 6px;
  border-radius: 999px;
  background: var(--brand-primary-muted);
  color: var(--brand-primary);
}

.ui-accordion__chevron {
  color: var(--text-secondary);
  transition: transform 0.18s var(--ease-snappy);
}

.ui-accordion__chevron.is-open {
  transform: rotate(180deg);
}

.ui-accordion__body {
  padding: 8px 10px 10px;
  border-top: 1px solid var(--border-default);
  background: var(--bg-surface);
  display: flex;
  flex-direction: column;
  gap: 10px;
}

/* Filter Groups & FormField Primitives */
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

.ui-input-wrap,
.ui-select-wrap {
  position: relative;
  display: flex;
  align-items: center;
  width: 100%;
}

.ui-input,
.ui-select {
  width: 100%;
  padding: 6px 8px;
  border-radius: 6px;
  border: 1px solid var(--border-default);
  background: var(--bg-canvas);
  color: var(--text-primary);
  font-size: 11.5px;
  transition: border-color 0.15s var(--ease-snappy);
}

.ui-input.has-leading-icon {
  padding-left: 26px;
}

.ui-input.has-clear-btn {
  padding-right: 24px;
}

.ui-select {
  appearance: none;
  padding-right: 26px;
  cursor: pointer;
}

.ui-input:focus,
.ui-select:focus {
  outline: none;
  border-color: var(--brand-primary);
}

.ui-input__icon {
  position: absolute;
  left: 8px;
  display: inline-flex;
  color: var(--text-secondary);
  pointer-events: none;
}

.ui-input__clear {
  position: absolute;
  right: 5px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 2px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.ui-input__clear:hover {
  color: var(--text-primary);
  background: var(--bg-surface-raised);
}

.ui-select__chevron {
  position: absolute;
  right: 8px;
  color: var(--text-secondary);
  pointer-events: none;
}

/* RangeSlider & DualRangeSlider Primitives */
.ui-slider-field {
  display: flex;
  flex-direction: column;
  gap: 5px;
}

.ui-slider-field__header {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 6px;
  font-size: 11.5px;
}

.ui-slider-field__label {
  color: var(--text-secondary);
}

.ui-slider-field__value {
  color: var(--text-primary);
  font-weight: 600;
  white-space: nowrap;
}

.ui-range {
  -webkit-appearance: none;
  appearance: none;
  width: 100%;
  height: 5px;
  border-radius: 999px;
  background: linear-gradient(
    90deg,
    var(--brand-primary) 0%,
    var(--brand-primary) var(--range-pct, 0%),
    var(--border-default) var(--range-pct, 0%),
    var(--border-default) 100%
  );
  cursor: pointer;
}

.ui-range:focus-visible {
  outline: 2px solid var(--brand-primary);
  outline-offset: 3px;
}

.ui-range::-webkit-slider-thumb {
  -webkit-appearance: none;
  appearance: none;
  width: 13px;
  height: 13px;
  border-radius: 50%;
  background: var(--brand-primary);
  border: 2px solid var(--bg-surface);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.35);
  transition: transform 0.12s var(--ease-snappy);
}

.ui-range::-webkit-slider-thumb:hover {
  transform: scale(1.14);
}

.ui-range::-moz-range-thumb {
  width: 13px;
  height: 13px;
  border-radius: 50%;
  background: var(--brand-primary);
  border: 2px solid var(--bg-surface);
  box-shadow: 0 1px 3px rgba(0, 0, 0, 0.35);
  transition: transform 0.12s var(--ease-snappy);
}

.ui-range::-moz-range-thumb:hover {
  transform: scale(1.14);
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

.cluster-drawer__badges {
  display: flex;
  flex-wrap: wrap;
  gap: 6px;
}

/* StatusBadge & CalloutBanner Primitives */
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

.status-pill--brand {
  background: var(--brand-primary-muted);
  color: var(--brand-primary);
  border-color: var(--brand-primary);
}

.status-pill--info {
  background: rgba(6, 182, 212, 0.14);
  color: #22d3ee;
  border-color: rgba(6, 182, 212, 0.35);
}

[data-theme="light"] .status-pill--info {
  background: rgba(8, 145, 178, 0.12);
  color: #0e7490;
  border-color: rgba(8, 145, 178, 0.35);
}

.status-pill--neutral {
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

[data-theme="light"] .clearance-distance {
  color: #7c3aed;
}

.facility-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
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

.overpass-bars--dense {
  gap: 1px;
}

.overpass-bar-col {
  flex: 1;
  min-width: 2px;
  height: 100%;
  display: flex;
  align-items: flex-end;
  cursor: pointer;
  outline: none;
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

/* ==========================================================================
   Phase 3: Feedback & Loading Primitives (Spinner, Skeleton, Alert, Empty, Toast)
   ========================================================================== */

/* Spinner & LoadingPill */
.ui-spinner {
  display: inline-flex;
  align-items: center;
  gap: 5px;
  vertical-align: middle;
}

.ui-spinner--brand {
  color: var(--brand-primary);
}

.ui-spinner--current {
  color: currentColor;
}

.ui-spinner--muted {
  color: var(--text-secondary);
}

.ui-spinner__icon {
  flex-shrink: 0;
  animation: ui-spin 0.8s linear infinite;
}

.ui-spinner__label {
  font-size: 11px;
  color: var(--text-secondary);
}

.ui-loading-pill {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  align-self: flex-start;
  padding: 4px 10px;
  border-radius: 999px;
  border: 1px solid var(--border-loading);
  background: var(--bg-overlay);
  color: var(--text-primary);
  font-size: 11px;
  font-weight: 500;
  backdrop-filter: blur(8px);
  box-shadow: 0 4px 14px rgba(0, 0, 0, 0.22);
}

/* Skeleton Shimmer */
@keyframes ui-shimmer {
  0% {
    background-position: 200% 0;
  }
  100% {
    background-position: -200% 0;
  }
}

.ui-skeleton {
  display: inline-block;
  border-radius: 5px;
  background: linear-gradient(
    90deg,
    var(--skeleton-base) 25%,
    var(--skeleton-shimmer) 50%,
    var(--skeleton-base) 75%
  );
  background-size: 200% 100%;
  animation: ui-shimmer 1.45s ease-in-out infinite;
}

.ui-skeleton--text {
  display: block;
  height: 11px;
  border-radius: 4px;
}

.ui-skeleton--circle {
  border-radius: 50%;
}

.ui-skeleton--pill {
  border-radius: 999px;
}

.ui-skeleton-text {
  display: flex;
  flex-direction: column;
  gap: 6px;
  width: 100%;
}

/* AlertBanner */
.ui-alert {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 12px;
  border-radius: 8px;
  border: 1px solid var(--border-default);
  background: var(--bg-overlay);
  color: var(--text-primary);
  font-size: 11.5px;
  line-height: 1.4;
  backdrop-filter: blur(8px);
  box-shadow: 0 6px 18px rgba(0, 0, 0, 0.24);
}

.ui-alert--compact {
  align-self: flex-start;
  padding: 6px 10px;
  font-size: 11px;
}

.ui-alert--error {
  border-color: var(--status-error-border);
  background: var(--toast-error-bg);
}

.ui-alert--error .ui-alert__icon {
  color: var(--status-error);
}

.ui-alert--warning {
  border-color: rgba(245, 158, 11, 0.55);
  background: rgba(120, 53, 15, 0.35);
}

[data-theme="light"] .ui-alert--warning {
  background: #fffbeb;
}

.ui-alert--warning .ui-alert__icon {
  color: #f59e0b;
}

.ui-alert--info {
  border-color: var(--brand-primary);
}

.ui-alert--info .ui-alert__icon {
  color: var(--brand-primary);
}

.ui-alert--success {
  border-color: var(--status-success-border);
  background: var(--toast-success-bg);
}

.ui-alert--success .ui-alert__icon {
  color: var(--status-success);
}

.ui-alert__icon {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  margin-top: 1px;
}

.ui-alert__body {
  display: flex;
  flex-direction: column;
  gap: 2px;
  flex: 1;
  min-width: 0;
}

.ui-alert__title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-primary);
}

.ui-alert__desc {
  color: var(--text-secondary);
}

.ui-alert--error .ui-alert__desc,
.ui-alert--success .ui-alert__desc {
  color: var(--text-primary);
}

.ui-alert__actions {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  flex-shrink: 0;
}

/* EmptyState */
.ui-empty-state {
  display: flex;
  flex-direction: column;
  align-items: center;
  text-align: center;
  gap: 5px;
  padding: 14px 12px;
  border-radius: 8px;
  border: 1px dashed var(--border-default);
  background: var(--bg-surface-variant);
}

.ui-empty-state--compact {
  padding: 10px;
  gap: 4px;
}

.ui-empty-state__icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: var(--text-secondary);
}

.ui-empty-state__title {
  font-size: 12px;
  font-weight: 600;
  color: var(--text-primary);
}

.ui-empty-state__desc {
  margin: 0;
  font-size: 11px;
  line-height: 1.4;
  color: var(--text-secondary);
}

.ui-empty-state__action {
  margin-top: 4px;
}

/* Toast Viewport & Toast Cards */
@keyframes ui-toast-in {
  from {
    opacity: 0;
    transform: translateY(8px) scale(0.98);
  }
  to {
    opacity: 1;
    transform: translateY(0) scale(1);
  }
}

.ui-toast-viewport {
  position: fixed;
  bottom: 18px;
  left: 384px;
  z-index: 20;
  display: flex;
  flex-direction: column;
  gap: 8px;
  max-width: 360px;
  pointer-events: none;
}

.ui-toast {
  pointer-events: auto;
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 9px 11px;
  border-radius: 8px;
  border: 1px solid var(--border-default);
  background: var(--bg-overlay);
  color: var(--text-primary);
  font-size: 11.5px;
  line-height: 1.4;
  backdrop-filter: blur(10px);
  box-shadow: 0 10px 26px rgba(0, 0, 0, 0.34);
  animation: ui-toast-in 0.18s var(--ease-snappy);
}

.ui-toast--success {
  background: var(--toast-success-bg);
  border-color: var(--toast-success-border);
}

.ui-toast--success .ui-toast__icon {
  color: var(--status-success);
}

.ui-toast--error {
  background: var(--toast-error-bg);
  border-color: var(--toast-error-border);
}

.ui-toast--error .ui-toast__icon {
  color: var(--status-error);
}

.ui-toast--warning {
  border-color: rgba(245, 158, 11, 0.6);
}

.ui-toast--warning .ui-toast__icon {
  color: #f59e0b;
}

.ui-toast--info {
  border-color: var(--brand-primary);
}

.ui-toast--info .ui-toast__icon {
  color: var(--brand-primary);
}

.ui-toast__icon {
  display: inline-flex;
  align-items: center;
  flex-shrink: 0;
  margin-top: 1px;
}

.ui-toast__body {
  display: flex;
  flex-direction: column;
  gap: 1px;
  flex: 1;
  min-width: 0;
}

.ui-toast__title {
  font-size: 12px;
  font-weight: 600;
}

.ui-toast__message {
  color: var(--text-primary);
}

.ui-toast__close {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 2px;
  border: none;
  border-radius: 4px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.ui-toast__close:hover {
  color: var(--text-primary);
  background: rgba(255, 255, 255, 0.08);
}

/* ==========================================================================
   Phase 4: UX Polish, Collapsible Workspace & Interactive Inspector Readouts
   ========================================================================== */

.sidebar__top-row {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 8px;
}

.sidebar-restore-wrap {
  position: absolute;
  top: 16px;
  left: 16px;
  z-index: 3;
}

.app-shell.is-sidebar-collapsed .map-hud-stack {
  left: 108px;
  max-width: calc(100% - 124px);
}

.app-shell.has-drawer-open .map-hud-stack {
  max-width: calc(100% - 405px);
}

.app-shell.is-sidebar-collapsed.has-drawer-open .map-hud-stack {
  max-width: calc(100% - 495px);
}

.app-shell.is-sidebar-collapsed .ui-toast-viewport {
  left: 16px;
}

.classification-row-wrap {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.classification-row-wrap > .ui-checkbox-row {
  flex: 1;
}

.kbd-hint {
  margin-left: auto;
  padding: 0 5px;
  border-radius: 4px;
  border: 1px solid var(--border-default);
  background: var(--bg-surface-variant);
  color: var(--text-secondary);
  font-family: inherit;
  font-size: 10px;
  line-height: 1.45;
}

.cluster-drawer {
  scrollbar-gutter: stable;
  scrollbar-width: thin;
  scrollbar-color: var(--border-default) transparent;
  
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

.cluster-drawer::-webkit-scrollbar {
  width: 6px;
}

.cluster-drawer::-webkit-scrollbar-track {
  background: transparent;
}

.cluster-drawer::-webkit-scrollbar-thumb {
  background: var(--border-default);
  border-radius: 999px;
}

.cluster-drawer::-webkit-scrollbar-thumb:hover {
  background: var(--text-muted);
}

.cluster-drawer__actions {
  display: flex;
  gap: 6px;
}

.overpass-bar-col.is-active .overpass-bar,
.overpass-bar-col:focus-visible .overpass-bar {
  box-shadow: 0 0 0 1.5px var(--text-primary);
  opacity: 1;
}

.overpass-timeline__readout {
  min-height: 16px;
  padding: 3px 6px;
  border-radius: 4px;
  background: var(--bg-surface);
  border: 1px solid var(--border-default);
  font-size: 10px;
  color: var(--text-secondary);
}

.overpass-timeline__readout strong {
  color: var(--text-primary);
}

.map-reset-view-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
}

@media (max-width: 960px) {
  .app-shell > aside,
  .filter-sidebar,
  .sidebar {
    width: 316px;
    min-width: 280px;
  }

  .map-hud-stack {
    max-width: calc(100% - 32px);
  }

  .cluster-drawer {
    top: auto;
    bottom: 16px;
    right: 16px;
    width: min(365px, calc(100% - 32px));
    max-height: 56vh;
  }

  .ui-toast-viewport {
    left: 16px;
  }
}
```

## frontend/src/App.tsx

```tsx
import { useEffect, useRef, useState } from "react";
import { PanelLeftOpen } from "lucide-react";
import "./App.css";
import { Button } from "./components";
import { FilterSidebar } from "./features/filters/FilterSidebar";
import { ClusterDrawer } from "./features/inspector/ClusterDrawer";
import { AuditMap } from "./features/map/AuditMap";
import { MapHud } from "./features/map/MapHud";
import { useAuditData } from "./hooks/useAuditData";

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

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
    selectedClusterId,
    detailError,
    isLoadingSummary,
    isLoadingClusters,
    isLoadingDetail,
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
    retryAuditData,
    selectClusterById,
    retryClusterDetail,
    clearActiveCluster,
  } = useAuditData();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const pendingSearchFocusRef = useRef(false);

  const hasDrawerOpen = Boolean(
    activeCluster || isLoadingDetail || detailError,
  );

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && hasDrawerOpen) {
        if (isEditableElement(e.target)) {
          (e.target as HTMLElement).blur();
          return;
        }
        e.preventDefault();
        clearActiveCluster();
        return;
      }

      const isSlashShortcut =
        e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey;
      const isCmdKShortcut =
        (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k";

      if (isSlashShortcut || isCmdKShortcut) {
        if (isSlashShortcut && isEditableElement(e.target)) return;
        e.preventDefault();
        if (sidebarCollapsed) {
          pendingSearchFocusRef.current = true;
          setSidebarCollapsed(false);
        } else {
          const searchEl = document.getElementById(
            "search-input",
          ) as HTMLInputElement | null;
          searchEl?.focus();
          searchEl?.select();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [hasDrawerOpen, clearActiveCluster, sidebarCollapsed]);

  useEffect(() => {
    if (!sidebarCollapsed && pendingSearchFocusRef.current) {
      pendingSearchFocusRef.current = false;
      const searchEl = document.getElementById(
        "search-input",
      ) as HTMLInputElement | null;
      searchEl?.focus();
      searchEl?.select();
    }
  }, [sidebarCollapsed]);

  return (
    <div
      className={`app-shell ${sidebarCollapsed ? "is-sidebar-collapsed" : ""} ${
        hasDrawerOpen ? "has-drawer-open" : ""
      }`.trim()}
    >
      {!sidebarCollapsed && (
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
          isLoadingSummary={isLoadingSummary}
          isLoading={isLoadingClusters}
          onCollapseSidebar={() => setSidebarCollapsed(true)}
          onUpdateFilter={updateFilter}
          onPatchFilters={patchFilters}
          onToggleClassification={toggleClassification}
          onToggleCountry={toggleCountry}
          onApplyRegionPreset={applyRegionPreset}
          onToggleSector={toggleSector}
          onApplyInvestigativePreset={applyInvestigativePreset}
          onResetFilters={resetFilters}
        />
      )}

      <main className="app-main">
        {sidebarCollapsed && (
          <div className="sidebar-restore-wrap">
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<PanelLeftOpen size={14} />}
              onClick={() => setSidebarCollapsed(false)}
              title="Expand filter sidebar (or press /)"
            >
              Filters
            </Button>
          </div>
        )}

        <AuditMap
          featureCollection={featureCollection}
          facilitiesCollection={facilitiesCollection}
          volcanoesCollection={volcanoesCollection}
          activeCluster={activeCluster}
          mapSizeBy={filters.mapSizeBy}
          mapColorBy={filters.mapColorBy}
          showHeatmap={filters.showHeatmap}
          sidebarCollapsed={sidebarCollapsed}
          onSelectCluster={selectClusterById}
          onViewportChange={handleViewportChange}
        />

        <MapHud
          summary={summary}
          error={error}
          isLoadingSummary={isLoadingSummary}
          isLoadingClusters={isLoadingClusters}
          shownCount={featureCollection.features.length}
          matchedCount={totalMatchedCount}
          viewportOnly={filters.viewportOnly}
          mapColorBy={filters.mapColorBy}
          showFacilitiesLayer={filters.showFacilitiesLayer}
          showVolcanoesLayer={filters.showVolcanoesLayer}
          onToggleViewportOnly={() =>
            updateFilter("viewportOnly", !filters.viewportOnly)
          }
          onRetry={retryAuditData}
        />

        {hasDrawerOpen && (
          <ClusterDrawer
            cluster={activeCluster}
            selectedClusterId={selectedClusterId}
            isLoading={isLoadingDetail}
            error={detailError}
            onRetry={retryClusterDetail}
            onClose={clearActiveCluster}
          />
        )}
      </main>
    </div>
  );
}
```

## frontend/src/components/AccordionSection.tsx

```tsx
import type { ReactNode } from "react";
import { ChevronDown } from "lucide-react";

export interface AccordionSectionProps {
  title: string;
  icon?: ReactNode;
  open: boolean;
  onToggle: () => void;
  badge?: ReactNode;
  children: ReactNode;
}

export function AccordionSection({
  title,
  icon,
  open,
  onToggle,
  badge,
  children,
}: AccordionSectionProps) {
  return (
    <section className={`ui-accordion ${open ? "is-open" : ""}`}>
      <button
        type="button"
        className="ui-accordion__trigger"
        onClick={onToggle}
        aria-expanded={open}
      >
        <span className="ui-accordion__title">
          {icon}
          <span>{title}</span>
        </span>
        <span className="ui-accordion__meta">
          {badge !== undefined && badge !== null && (
            <span className="ui-accordion__badge tabular-nums">{badge}</span>
          )}
          <ChevronDown
            size={14}
            className={`ui-accordion__chevron ${open ? "is-open" : ""}`}
            aria-hidden="true"
          />
        </span>
      </button>

      {open && <div className="ui-accordion__body">{children}</div>}
    </section>
  );
}
```

## frontend/src/components/AlertBanner.tsx

```tsx
import type { ReactNode } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
  RefreshCw,
  X,
} from "lucide-react";
import { Button } from "./Button";

export type AlertTone = "error" | "warning" | "info" | "success";

const ALERT_ICONS: Record<AlertTone, typeof AlertCircle> = {
  error: AlertCircle,
  warning: AlertTriangle,
  info: Info,
  success: CheckCircle2,
};

export interface AlertBannerProps {
  tone?: AlertTone;
  title?: ReactNode;
  children: ReactNode;
  compact?: boolean;
  onRetry?: () => void;
  retryLabel?: string;
  onDismiss?: () => void;
  className?: string;
}

export function AlertBanner({
  tone = "info",
  title,
  children,
  compact = false,
  onRetry,
  retryLabel = "Retry",
  onDismiss,
  className = "",
}: AlertBannerProps) {
  const Icon = ALERT_ICONS[tone];
  const isUrgent = tone === "error" || tone === "warning";

  return (
    <div
      className={`ui-alert ui-alert--${tone} ${
        compact ? "ui-alert--compact" : ""
      } ${className}`.trim()}
      role={isUrgent ? "alert" : "status"}
      aria-live={isUrgent ? "assertive" : "polite"}
    >
      <span className="ui-alert__icon" aria-hidden="true">
        <Icon size={compact ? 13 : 15} />
      </span>

      <div className="ui-alert__body">
        {title && <strong className="ui-alert__title">{title}</strong>}
        <div className="ui-alert__desc">{children}</div>
      </div>

      {(onRetry || onDismiss) && (
        <div className="ui-alert__actions">
          {onRetry && (
            <Button
              variant="ghost"
              size="xs"
              leftIcon={<RefreshCw size={11} />}
              onClick={onRetry}
            >
              {retryLabel}
            </Button>
          )}
          {onDismiss && (
            <Button
              variant="ghost"
              size="xs"
              iconOnly
              onClick={onDismiss}
              aria-label="Dismiss notification"
            >
              <X size={13} />
            </Button>
          )}
        </div>
      )}
    </div>
  );
}
```

## frontend/src/components/Button.tsx

```tsx
import type {
  AnchorHTMLAttributes,
  ButtonHTMLAttributes,
  ReactNode,
} from "react";
import { Loader2 } from "lucide-react";

export type ButtonVariant =
  | "primary"
  | "secondary"
  | "ghost"
  | "destructive"
  | "pill";

export type ButtonSize = "xs" | "sm" | "md";

interface BaseButtonProps {
  variant?: ButtonVariant;
  size?: ButtonSize;
  active?: boolean;
  iconOnly?: boolean;
  isLoading?: boolean;
  leftIcon?: ReactNode;
  rightIcon?: ReactNode;
  className?: string;
  children?: ReactNode;
}

export type ButtonAsButtonProps = BaseButtonProps &
  Omit<ButtonHTMLAttributes<HTMLButtonElement>, keyof BaseButtonProps> & {
    href?: undefined;
  };

export type ButtonAsAnchorProps = BaseButtonProps &
  Omit<AnchorHTMLAttributes<HTMLAnchorElement>, keyof BaseButtonProps> & {
    href: string;
  };

export type ButtonProps = ButtonAsButtonProps | ButtonAsAnchorProps;

export function Button(props: ButtonProps) {
  const {
    variant = "secondary",
    size = "sm",
    active = false,
    iconOnly = false,
    isLoading = false,
    leftIcon,
    rightIcon,
    className = "",
    children,
    ...rest
  } = props;

  const classes = [
    "ui-btn",
    `ui-btn--${variant}`,
    `ui-btn--${size}`,
    iconOnly ? "ui-btn--icon-only" : "",
    active ? "is-active" : "",
    isLoading ? "is-loading" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");

  const content = (
    <>
      {isLoading ? (
        <Loader2 size={13} className="ui-btn__spinner" aria-hidden="true" />
      ) : (
        leftIcon
      )}
      {children}
      {rightIcon}
    </>
  );

  if (typeof props.href === "string") {
    const anchorProps = rest as Omit<
      AnchorHTMLAttributes<HTMLAnchorElement>,
      keyof BaseButtonProps
    >;
    return (
      <a className={classes} {...anchorProps}>
        {content}
      </a>
    );
  }

  const {
    type = "button",
    disabled,
    ...buttonProps
  } = rest as Omit<
    ButtonHTMLAttributes<HTMLButtonElement>,
    keyof BaseButtonProps
  >;

  return (
    <button
      type={type}
      className={classes}
      disabled={disabled || isLoading}
      aria-pressed={variant === "pill" || active ? Boolean(active) : undefined}
      {...buttonProps}
    >
      {content}
    </button>
  );
}
```

## frontend/src/components/CalloutBanner.tsx

```tsx
import type { ReactNode } from "react";

export interface CalloutBannerProps {
  icon?: ReactNode;
  children: ReactNode;
}

export function CalloutBanner({ icon, children }: CalloutBannerProps) {
  return (
    <div className="signature-callout">
      {icon}
      <p>{children}</p>
    </div>
  );
}
```

## frontend/src/components/EmptyState.tsx

```tsx
import type { ReactNode } from "react";

export interface EmptyStateProps {
  icon?: ReactNode;
  title: ReactNode;
  description?: ReactNode;
  action?: ReactNode;
  compact?: boolean;
  className?: string;
}

export function EmptyState({
  icon,
  title,
  description,
  action,
  compact = false,
  className = "",
}: EmptyStateProps) {
  return (
    <div
      className={`ui-empty-state ${
        compact ? "ui-empty-state--compact" : ""
      } ${className}`.trim()}
    >
      {icon && (
        <span className="ui-empty-state__icon" aria-hidden="true">
          {icon}
        </span>
      )}
      <strong className="ui-empty-state__title">{title}</strong>
      {description && <p className="ui-empty-state__desc">{description}</p>}
      {action && <div className="ui-empty-state__action">{action}</div>}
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

## frontend/src/components/FilterChip.tsx

```tsx
import type { ReactNode } from "react";
import { X } from "lucide-react";

export interface FilterChipProps {
  label: ReactNode;
  active?: boolean;
  removable?: boolean;
  onClick?: () => void;
  title?: string;
  className?: string;
}

export function FilterChip({
  label,
  active = false,
  removable = false,
  onClick,
  title,
  className = "",
}: FilterChipProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-pressed={active}
      className={`ui-chip ${active ? "is-active" : ""} ${className}`.trim()}
    >
      <span>{label}</span>
      {removable && (
        <X size={10} className="ui-chip__remove" aria-hidden="true" />
      )}
    </button>
  );
}

export interface ChipGroupProps {
  children: ReactNode;
  ariaLabel?: string;
  className?: string;
}

export function ChipGroup({
  children,
  ariaLabel,
  className = "",
}: ChipGroupProps) {
  return (
    <div
      className={`ui-chip-group ${className}`.trim()}
      role={ariaLabel ? "group" : undefined}
      aria-label={ariaLabel}
    >
      {children}
    </div>
  );
}
```

## frontend/src/components/FormField.tsx

```tsx
import { useId, type ComponentPropsWithoutRef, type ReactNode } from "react";
import { ChevronDown, X } from "lucide-react";

export interface TextInputProps extends Omit<
  ComponentPropsWithoutRef<"input">,
  "size"
> {
  label?: ReactNode;
  compactLabel?: ReactNode;
  leadingIcon?: ReactNode;
  clearable?: boolean;
  onClear?: () => void;
}

export function TextInput({
  id,
  label,
  compactLabel,
  leadingIcon,
  clearable = false,
  onClear,
  className = "",
  value,
  ...rest
}: TextInputProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const hasValue =
    typeof value === "string" ? value.length > 0 : Boolean(value);

  const control = (
    <div className="ui-input-wrap">
      {leadingIcon && (
        <span className="ui-input__icon" aria-hidden="true">
          {leadingIcon}
        </span>
      )}
      <input
        id={inputId}
        className={`ui-input ${leadingIcon ? "has-leading-icon" : ""} ${
          clearable && hasValue ? "has-clear-btn" : ""
        } ${className}`.trim()}
        value={value}
        {...rest}
      />
      {clearable && hasValue && onClear && (
        <button
          type="button"
          className="ui-input__clear"
          onClick={onClear}
          aria-label="Clear input"
        >
          <X size={12} />
        </button>
      )}
    </div>
  );

  if (compactLabel) {
    return (
      <label htmlFor={inputId} className="compact-field">
        <span>{compactLabel}</span>
        {control}
      </label>
    );
  }

  if (label) {
    return (
      <div className="filter-group">
        <label htmlFor={inputId} className="filter-group__label">
          {label}
        </label>
        {control}
      </div>
    );
  }

  return control;
}

export interface SelectOption<T extends string | number = string> {
  value: T;
  label: string;
}

export interface SelectFieldProps<
  T extends string | number = string,
> extends Omit<
  ComponentPropsWithoutRef<"select">,
  "value" | "onChange" | "size"
> {
  label?: ReactNode;
  compactLabel?: ReactNode;
  value: T;
  options: ReadonlyArray<SelectOption<T>>;
  onChange: (value: string) => void;
}

export function SelectField<T extends string | number = string>({
  id,
  label,
  compactLabel,
  value,
  options,
  onChange,
  className = "",
  ...rest
}: SelectFieldProps<T>) {
  const generatedId = useId();
  const selectId = id ?? generatedId;

  const control = (
    <div className="ui-select-wrap">
      <select
        id={selectId}
        className={`ui-select ${className}`.trim()}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        {...rest}
      >
        {options.map((opt) => (
          <option key={String(opt.value)} value={opt.value}>
            {opt.label}
          </option>
        ))}
      </select>
      <ChevronDown
        size={13}
        className="ui-select__chevron"
        aria-hidden="true"
      />
    </div>
  );

  if (compactLabel) {
    return (
      <label htmlFor={selectId} className="compact-field">
        <span>{compactLabel}</span>
        {control}
      </label>
    );
  }

  if (label) {
    return (
      <div className="filter-group">
        <label htmlFor={selectId} className="filter-group__label">
          {label}
        </label>
        {control}
      </div>
    );
  }

  return control;
}
```

## frontend/src/components/index.ts

```ts
export { AccordionSection } from "./AccordionSection";
export type { AccordionSectionProps } from "./AccordionSection";
export { AlertBanner } from "./AlertBanner";
export type { AlertBannerProps, AlertTone } from "./AlertBanner";
export { Button } from "./Button";
export type {
  ButtonAsAnchorProps,
  ButtonAsButtonProps,
  ButtonProps,
  ButtonSize,
  ButtonVariant,
} from "./Button";
export { CalloutBanner } from "./CalloutBanner";
export type { CalloutBannerProps } from "./CalloutBanner";
export { EmptyState } from "./EmptyState";
export type { EmptyStateProps } from "./EmptyState";
export { ExternalLinkBadge } from "./ExternalLinkBadge";
export { ChipGroup, FilterChip } from "./FilterChip";
export type { ChipGroupProps, FilterChipProps } from "./FilterChip";
export { SelectField, TextInput } from "./FormField";
export type {
  SelectFieldProps,
  SelectOption,
  TextInputProps,
} from "./FormField";
export { MetricCard } from "./MetricCard";
export { DualRangeSlider, RangeSlider } from "./RangeSlider";
export type { DualRangeSliderProps, RangeSliderProps } from "./RangeSlider";
export { Skeleton, SkeletonText } from "./Skeleton";
export type {
  SkeletonProps,
  SkeletonTextProps,
  SkeletonVariant,
} from "./Skeleton";
export { LoadingPill, Spinner } from "./Spinner";
export type {
  LoadingPillProps,
  SpinnerProps,
  SpinnerSize,
  SpinnerTone,
} from "./Spinner";
export { StatusBadge } from "./StatusBadge";
export type { StatusBadgeProps, StatusBadgeTone } from "./StatusBadge";
export { ThemeToggle } from "./ThemeToggle";
export { ToastViewport } from "./Toast";
export type { ToastViewportProps } from "./Toast";
export { CheckboxRow, ToggleCard, ToggleSwitch } from "./ToggleControl";
export type {
  CheckboxRowProps,
  ToggleCardProps,
  ToggleSwitchProps,
} from "./ToggleControl";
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
        className="metric-card__value tabular-nums"
        style={accentColor ? { color: accentColor } : undefined}
      >
        {value}
      </strong>
    </div>
  );
}
```

## frontend/src/components/RangeSlider.tsx

```tsx
import { useId, type CSSProperties, type ReactNode } from "react";

function computePercent(value: number, min: number, max: number): number {
  if (max <= min) return 0;
  return Math.max(0, Math.min(100, ((value - min) / (max - min)) * 100));
}

export interface RangeSliderProps {
  id?: string;
  label: ReactNode;
  valueText: ReactNode;
  min: number;
  max: number;
  step?: number;
  value: number;
  ariaLabel?: string;
  onChange: (value: number) => void;
}

export function RangeSlider({
  id,
  label,
  valueText,
  min,
  max,
  step = 1,
  value,
  ariaLabel,
  onChange,
}: RangeSliderProps) {
  const generatedId = useId();
  const inputId = id ?? generatedId;
  const pct = computePercent(value, min, max);

  return (
    <div className="ui-slider-field">
      <div className="ui-slider-field__header">
        <label htmlFor={inputId} className="ui-slider-field__label">
          {label}
        </label>
        <strong className="ui-slider-field__value tabular-nums">
          {valueText}
        </strong>
      </div>
      <input
        id={inputId}
        type="range"
        className="ui-range"
        style={{ "--range-pct": `${pct}%` } as CSSProperties}
        min={min}
        max={max}
        step={step}
        value={value}
        aria-label={ariaLabel}
        onChange={(e) => onChange(Number(e.target.value))}
      />
    </div>
  );
}

export interface DualRangeSliderProps {
  label: ReactNode;
  valueText: ReactNode;
  minValue: number;
  maxValue: number;
  lowerMin: number;
  lowerMax: number;
  lowerStep?: number;
  upperMin: number;
  upperMax: number;
  upperStep?: number;
  lowerAriaLabel: string;
  upperAriaLabel: string;
  onChange: (nextMin: number, nextMax: number) => void;
}

export function DualRangeSlider({
  label,
  valueText,
  minValue,
  maxValue,
  lowerMin,
  lowerMax,
  lowerStep = 1,
  upperMin,
  upperMax,
  upperStep = 1,
  lowerAriaLabel,
  upperAriaLabel,
  onChange,
}: DualRangeSliderProps) {
  const lowerPct = computePercent(minValue, lowerMin, lowerMax);
  const upperPct = computePercent(maxValue, upperMin, upperMax);

  return (
    <div className="ui-slider-field">
      <div className="ui-slider-field__header">
        <span className="ui-slider-field__label">{label}</span>
        <strong className="ui-slider-field__value tabular-nums">
          {valueText}
        </strong>
      </div>
      <div className="dual-input-row">
        <input
          type="range"
          className="ui-range"
          style={{ "--range-pct": `${lowerPct}%` } as CSSProperties}
          aria-label={lowerAriaLabel}
          min={lowerMin}
          max={lowerMax}
          step={lowerStep}
          value={minValue}
          onChange={(e) => {
            const next = Number(e.target.value);
            const snappedUpper = Math.min(
              upperMax,
              Math.ceil(Math.max(next, maxValue) / upperStep) * upperStep,
            );
            onChange(next, snappedUpper);
          }}
        />
        <input
          type="range"
          className="ui-range"
          style={{ "--range-pct": `${upperPct}%` } as CSSProperties}
          aria-label={upperAriaLabel}
          min={upperMin}
          max={upperMax}
          step={upperStep}
          value={maxValue}
          onChange={(e) => {
            const next = Number(e.target.value);
            const snappedLower = Math.max(
              lowerMin,
              Math.floor(Math.min(next, minValue) / lowerStep) * lowerStep,
            );
            onChange(snappedLower, next);
          }}
        />
      </div>
    </div>
  );
}
```

## frontend/src/components/Skeleton.tsx

```tsx
import type { CSSProperties } from "react";

export type SkeletonVariant = "text" | "rect" | "circle" | "pill";

export interface SkeletonProps {
  variant?: SkeletonVariant;
  width?: number | string;
  height?: number | string;
  className?: string;
  style?: CSSProperties;
}

export function Skeleton({
  variant = "rect",
  width,
  height,
  className = "",
  style,
}: SkeletonProps) {
  const inlineStyle: CSSProperties = {
    ...(width !== undefined
      ? { width: typeof width === "number" ? `${width}px` : width }
      : {}),
    ...(height !== undefined
      ? { height: typeof height === "number" ? `${height}px` : height }
      : {}),
    ...style,
  };

  return (
    <span
      className={`ui-skeleton ui-skeleton--${variant} ${className}`.trim()}
      style={inlineStyle}
      aria-hidden="true"
    />
  );
}

export interface SkeletonTextProps {
  lines?: number;
  lastLineWidth?: string;
  className?: string;
}

export function SkeletonText({
  lines = 2,
  lastLineWidth = "68%",
  className = "",
}: SkeletonTextProps) {
  return (
    <div className={`ui-skeleton-text ${className}`.trim()} aria-hidden="true">
      {Array.from({ length: lines }, (_, idx) => (
        <Skeleton
          key={idx}
          variant="text"
          width={idx === lines - 1 && lines > 1 ? lastLineWidth : "100%"}
        />
      ))}
    </div>
  );
}
```

## frontend/src/components/Spinner.tsx

```tsx
import type { ReactNode } from "react";
import { Loader2 } from "lucide-react";

export type SpinnerSize = "xs" | "sm" | "md" | "lg";
export type SpinnerTone = "brand" | "current" | "muted";

const SIZE_PX: Record<SpinnerSize, number> = {
  xs: 12,
  sm: 14,
  md: 18,
  lg: 24,
};

export interface SpinnerProps {
  size?: SpinnerSize;
  tone?: SpinnerTone;
  label?: string;
  className?: string;
}

export function Spinner({
  size = "sm",
  tone = "brand",
  label,
  className = "",
}: SpinnerProps) {
  return (
    <span
      className={`ui-spinner ui-spinner--${tone} ${className}`.trim()}
      role={label ? "status" : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <Loader2 size={SIZE_PX[size]} className="ui-spinner__icon" />
      {label && <span className="ui-spinner__label">{label}</span>}
    </span>
  );
}

export interface LoadingPillProps {
  label: ReactNode;
  className?: string;
}

export function LoadingPill({ label, className = "" }: LoadingPillProps) {
  return (
    <div
      className={`ui-loading-pill ${className}`.trim()}
      role="status"
      aria-live="polite"
    >
      <Spinner size="xs" tone="brand" />
      <span>{label}</span>
    </div>
  );
}
```

## frontend/src/components/StatusBadge.tsx

```tsx
import type { ReactNode } from "react";

export type StatusBadgeTone = "brand" | "info" | "neutral" | "custom";

export interface StatusBadgeProps {
  tone?: StatusBadgeTone;
  customColor?: string;
  icon?: ReactNode;
  children: ReactNode;
}

export function StatusBadge({
  tone = "neutral",
  customColor,
  icon,
  children,
}: StatusBadgeProps) {
  const customStyle =
    tone === "custom" && customColor
      ? {
          backgroundColor: `${customColor}22`,
          color: customColor,
          borderColor: `${customColor}55`,
        }
      : undefined;

  return (
    <span className={`status-pill status-pill--${tone}`} style={customStyle}>
      {icon}
      <span>{children}</span>
    </span>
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

## frontend/src/components/Toast.tsx

```tsx
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  Info,
  X,
} from "lucide-react";
import type { ToastItem, ToastTone } from "../context/toast";

const TOAST_ICONS: Record<ToastTone, typeof Info> = {
  success: CheckCircle2,
  error: AlertCircle,
  warning: AlertTriangle,
  info: Info,
};

export interface ToastViewportProps {
  toasts: ToastItem[];
  onDismiss: (id: string) => void;
  onPause?: (id: string) => void;
  onResume?: (id: string, durationMs: number) => void;
}

export function ToastViewport({
  toasts,
  onDismiss,
  onPause,
  onResume,
}: ToastViewportProps) {
  if (toasts.length === 0) return null;

  return (
    <div
      className="ui-toast-viewport"
      aria-live="polite"
      aria-relevant="additions removals"
    >
      {toasts.map((toast) => {
        const Icon = TOAST_ICONS[toast.tone];
        return (
          <div
            key={toast.id}
            className={`ui-toast ui-toast--${toast.tone}`}
            role={toast.tone === "error" ? "alert" : "status"}
            onMouseEnter={() => onPause?.(toast.id)}
            onMouseLeave={() => onResume?.(toast.id, toast.durationMs)}
          >
            <span className="ui-toast__icon" aria-hidden="true">
              <Icon size={15} />
            </span>
            <div className="ui-toast__body">
              {toast.title && (
                <strong className="ui-toast__title">{toast.title}</strong>
              )}
              <span className="ui-toast__message">{toast.message}</span>
            </div>
            <button
              type="button"
              className="ui-toast__close"
              onClick={() => onDismiss(toast.id)}
              aria-label="Dismiss toast"
            >
              <X size={13} />
            </button>
          </div>
        );
      })}
    </div>
  );
}
```

## frontend/src/components/ToggleControl.tsx

```tsx
import type { ReactNode } from "react";
import { Check } from "lucide-react";

export interface ToggleSwitchProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  ariaLabel?: string;
}

export function ToggleSwitch({
  checked,
  onChange,
  ariaLabel,
}: ToggleSwitchProps) {
  return (
    <span className="ui-switch">
      <input
        type="checkbox"
        className="ui-switch__input"
        checked={checked}
        aria-label={ariaLabel}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="ui-switch__track" aria-hidden="true">
        <span className="ui-switch__thumb" />
      </span>
    </span>
  );
}

export interface ToggleCardProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  title: ReactNode;
  description?: ReactNode;
  icon?: ReactNode;
  variant?: "lens" | "banner" | "compact";
}

export function ToggleCard({
  checked,
  onChange,
  title,
  description,
  icon,
  variant = "banner",
}: ToggleCardProps) {
  return (
    <label
      className={`ui-toggle-card ui-toggle-card--${variant} ${
        checked ? "is-active" : ""
      }`}
    >
      <ToggleSwitch checked={checked} onChange={onChange} />
      {icon && <span className="ui-toggle-card__icon">{icon}</span>}
      <span className="ui-toggle-card__body">
        <strong className="ui-toggle-card__title">{title}</strong>
        {description && (
          <span className="ui-toggle-card__desc">{description}</span>
        )}
      </span>
    </label>
  );
}

export interface CheckboxRowProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  dotColor?: string;
  count?: number;
}

export function CheckboxRow({
  checked,
  onChange,
  label,
  dotColor,
  count,
}: CheckboxRowProps) {
  return (
    <label className="ui-checkbox-row">
      <span className="ui-checkbox-row__left">
        <span className="ui-checkbox">
          <input
            type="checkbox"
            className="ui-checkbox__input"
            checked={checked}
            onChange={(e) => onChange(e.target.checked)}
          />
          <span className="ui-checkbox__box" aria-hidden="true">
            {checked && <Check size={10} strokeWidth={3} />}
          </span>
        </span>
        {dotColor && (
          <span
            className="classification-item__dot"
            style={{ background: dotColor }}
          />
        )}
        <span>{label}</span>
      </span>
      {count !== undefined && (
        <span className="ui-checkbox-row__count tabular-nums">
          {count.toLocaleString()}
        </span>
      )}
    </label>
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

## frontend/src/context/toast/index.ts

```ts
export { ToastContext } from "./ToastContext";
export type {
  ToastContextValue,
  ToastItem,
  ToastOptions,
  ToastTone,
} from "./ToastContext";
export { ToastProvider } from "./ToastProvider";
export type { ToastProviderProps } from "./ToastProvider";
export { useToast } from "./useToast";
```

## frontend/src/context/toast/ToastContext.ts

```ts
import { createContext } from "react";

export type ToastTone = "success" | "error" | "info" | "warning";

export interface ToastItem {
  id: string;
  tone: ToastTone;
  title?: string;
  message: string;
  durationMs: number;
}

export interface ToastOptions {
  title?: string;
  durationMs?: number;
}

export interface ToastContextValue {
  toasts: ToastItem[];
  showToast: (
    tone: ToastTone,
    message: string,
    options?: ToastOptions,
  ) => string;
  success: (message: string, options?: ToastOptions) => string;
  error: (message: string, options?: ToastOptions) => string;
  info: (message: string, options?: ToastOptions) => string;
  warning: (message: string, options?: ToastOptions) => string;
  dismissToast: (id: string) => void;
}

export const ToastContext = createContext<ToastContextValue | null>(null);
```

## frontend/src/context/toast/ToastProvider.tsx

```tsx
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { ToastViewport } from "../../components/Toast";
import {
  ToastContext,
  type ToastItem,
  type ToastOptions,
  type ToastTone,
} from "./ToastContext";

type TimerRegistry = Map<string, number>;

const MAX_VISIBLE_TOASTS = 4;
const DEFAULT_DURATION_MS = 3600;

export interface ToastProviderProps {
  children: ReactNode;
}

export function ToastProvider({ children }: ToastProviderProps) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const timersRef = useRef<TimerRegistry>(new Map());
  const counterRef = useRef<number>(0);

  const dismissToast = useCallback((id: string) => {
    const existing = timersRef.current.get(id);
    if (existing !== undefined) {
      window.clearTimeout(existing);
      timersRef.current.delete(id);
    }
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const scheduleDismiss = useCallback((id: string, durationMs: number) => {
    if (durationMs <= 0) return;
    const existing = timersRef.current.get(id);
    if (existing !== undefined) {
      window.clearTimeout(existing);
    }
    const timer = window.setTimeout(() => {
      timersRef.current.delete(id);
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, durationMs);
    timersRef.current.set(id, timer);
  }, []);

  const pauseDismiss = useCallback((id: string) => {
    const existing = timersRef.current.get(id);
    if (existing !== undefined) {
      window.clearTimeout(existing);
      timersRef.current.delete(id);
    }
  }, []);

  const showToast = useCallback(
    (tone: ToastTone, message: string, options?: ToastOptions): string => {
      counterRef.current += 1;
      const id = `toast-${Date.now()}-${counterRef.current}`;
      const durationMs = options?.durationMs ?? DEFAULT_DURATION_MS;

      const nextItem: ToastItem = {
        id,
        tone,
        title: options?.title,
        message,
        durationMs,
      };

      setToasts((prev) => {
        const trimmed = prev.slice(-(MAX_VISIBLE_TOASTS - 1));
        return [...trimmed, nextItem];
      });

      scheduleDismiss(id, durationMs);
      return id;
    },
    [scheduleDismiss],
  );

  const success = useCallback(
    (message: string, options?: ToastOptions) =>
      showToast("success", message, options),
    [showToast],
  );

  const error = useCallback(
    (message: string, options?: ToastOptions) =>
      showToast("error", message, { durationMs: 5200, ...options }),
    [showToast],
  );

  const info = useCallback(
    (message: string, options?: ToastOptions) =>
      showToast("info", message, options),
    [showToast],
  );

  const warning = useCallback(
    (message: string, options?: ToastOptions) =>
      showToast("warning", message, { durationMs: 4400, ...options }),
    [showToast],
  );

  useEffect(() => {
    const timers = timersRef.current;
    return () => {
      timers.forEach((timerId) => window.clearTimeout(timerId));
      timers.clear();
    };
  }, []);

  const value = useMemo(
    () => ({
      toasts,
      showToast,
      success,
      error,
      info,
      warning,
      dismissToast,
    }),
    [toasts, showToast, success, error, info, warning, dismissToast],
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <ToastViewport
        toasts={toasts}
        onDismiss={dismissToast}
        onPause={pauseDismiss}
        onResume={scheduleDismiss}
      />
    </ToastContext.Provider>
  );
}
```

## frontend/src/context/toast/useToast.ts

```ts
import { useContext } from "react";
import { ToastContext, type ToastContextValue } from "./ToastContext";

export const useToast = (): ToastContextValue => {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used within a <ToastProvider>");
  }
  return ctx;
};
```

## frontend/src/features/filters/FilterSidebar.tsx

```tsx
import { useState, type KeyboardEvent } from "react";
import {
  Compass,
  Download,
  Eye,
  Gauge,
  Layers,
  MapPin,
  Mountain,
  PanelLeftClose,
  RotateCcw,
  Satellite,
  ScanSearch,
  Search,
  SearchX,
  Sparkles,
} from "lucide-react";
import {
  AccordionSection,
  Button,
  CheckboxRow,
  ChipGroup,
  DualRangeSlider,
  EmptyState,
  FilterChip,
  RangeSlider,
  SelectField,
  Skeleton,
  Spinner,
  TextInput,
  ThemeToggle,
  ToggleCard,
} from "../../components";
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
import { useToast } from "../../context/toast";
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
  isLoadingSummary: boolean;
  isLoading: boolean;
  onCollapseSidebar?: () => void;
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

const DISPLAY_LIMIT_SELECT_OPTIONS = DISPLAY_LIMIT_OPTIONS.map((cap) => ({
  value: cap,
  label: cap === 0 ? "All Matching" : `Top ${cap.toLocaleString()}`,
}));

function clampLatitude(val: number): number {
  return Math.max(-90, Math.min(90, val));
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
  isLoadingSummary,
  isLoading,
  onCollapseSidebar,
  onUpdateFilter,
  onPatchFilters,
  onToggleClassification,
  onToggleCountry,
  onApplyRegionPreset,
  onToggleSector,
  onApplyInvestigativePreset,
  onResetFilters,
}: FilterSidebarProps) {
  const toast = useToast();
  const [countryDraft, setCountryDraft] = useState("");
  const [minLatDraft, setMinLatDraft] = useState<string | null>(null);
  const [maxLatDraft, setMaxLatDraft] = useState<string | null>(null);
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

  const commitCountryDraft = (notifyInvalid = false) => {
    const rawTokens = countryDraft
      .split(/[\s,]+/)
      .map((t) => t.trim().toUpperCase())
      .filter(Boolean);
    if (rawTokens.length === 0) return;

    const validCodes = rawTokens.filter((t) => /^[A-Z]{3}$/.test(t));
    if (validCodes.length === 0) {
      if (notifyInvalid) {
        toast.warning(
          "Enter 3-letter ISO3 country codes (e.g. IND, IDN, IRQ).",
        );
      }
      return;
    }

    validCodes.forEach((code) => {
      if (!filters.selectedCountries.includes(code)) {
        onToggleCountry(code);
      }
    });
    setCountryDraft("");
  };

  const handleCountryKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "Enter" || e.key === ",") {
      e.preventDefault();
      commitCountryDraft(true);
    }
  };

  const handleLatitudeBandChange = (mode: LatitudeBandMode) => {
    setMinLatDraft(null);
    setMaxLatDraft(null);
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

  const handleCustomLatChange = (field: "minLat" | "maxLat", raw: string) => {
    if (field === "minLat") {
      setMinLatDraft(raw);
    } else {
      setMaxLatDraft(raw);
    }
    const trimmed = raw.trim();
    if (!/^-?\d+(\.\d+)?$/.test(trimmed)) return;
    const parsed = Number(trimmed);
    if (Number.isFinite(parsed)) {
      onUpdateFilter(field, clampLatitude(parsed));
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

  const geoActiveCount =
    (filters.viewportOnly ? 1 : 0) +
    (filters.selectedCountries.length > 0 ? 1 : 0) +
    (filters.latitudeBand !== "all" ? 1 : 0) +
    (filters.minFacilityKm > 0 || filters.maxFacilityKm < 250 ? 1 : 0) +
    (filters.selectedSectors.length > 0 ? 1 : 0) +
    (filters.minVolcanoKm > 0 ? 1 : 0);

  const thermalActiveCount =
    (filters.dualSatelliteOnly ? 1 : 0) +
    (filters.minDays > 2 || filters.maxDays < 8 ? 1 : 0) +
    (filters.maxSpreadM < 500 ? 1 : 0) +
    (filters.minMeanFrp > 0 || filters.maxMeanFrp < 200 ? 1 : 0) +
    (filters.minSteadiness > 0.1 ? 1 : 0) +
    (filters.minDetections > 3 ? 1 : 0) +
    (filters.minNightRatio > 0 || filters.maxNightRatio < 1 ? 1 : 0);

  const visualsActiveCount =
    (filters.showFacilitiesLayer ? 1 : 0) +
    (filters.showVolcanoesLayer ? 1 : 0) +
    (filters.recencyWindow !== "all" ? 1 : 0) +
    (filters.showHeatmap ? 1 : 0);

  const handleResetAll = () => {
    setMinLatDraft(null);
    setMaxLatDraft(null);
    onResetFilters();
    toast.info("All filters reset to defaults.");
  };

  return (
    <aside className="sidebar" aria-label="Audit Filters Sidebar">
      <header className="sidebar__header">
        <div className="sidebar__top-row">
          <div className="sidebar__brand">
            <img
              src="/favicon.png"
              alt=""
              aria-hidden="true"
              className="sidebar__brand-icon"
            />
            <div>
              <h1 className="sidebar__title">Thermal Pollution Auditor</h1>
              {summary ? (
                <span className="sidebar__subtitle">
                  VIIRS Window: {summary.date_range_utc.start} &rarr;{" "}
                  {summary.date_range_utc.end}
                </span>
              ) : isLoadingSummary ? (
                <Skeleton width={178} height={11} />
              ) : null}
            </div>
          </div>

          {onCollapseSidebar && (
            <Button
              variant="ghost"
              size="sm"
              iconOnly
              onClick={onCollapseSidebar}
              title="Collapse sidebar for full-screen map"
              aria-label="Collapse sidebar"
            >
              <PanelLeftClose size={15} />
            </Button>
          )}
        </div>
        <ThemeToggle />
      </header>

      {/* One-Click Investigative Presets */}
      <section className="filter-group">
        <div className="filter-group__header">
          <span className="filter-group__label">
            <Sparkles size={13} />
            <span>Investigative Presets</span>
          </span>
          <Button
            variant="ghost"
            size="xs"
            leftIcon={<RotateCcw size={11} />}
            onClick={handleResetAll}
            title="Reset all filters & settings"
          >
            Reset All
          </Button>
        </div>

        <ChipGroup ariaLabel="Investigative presets">
          {INVESTIGATIVE_PRESETS.map((preset) => (
            <FilterChip
              key={preset.id}
              label={preset.label}
              active={activePresetId === preset.id}
              title={preset.description}
              onClick={() => {
                setMinLatDraft(null);
                setMaxLatDraft(null);
                onApplyInvestigativePreset(preset.id);
                toast.info(`Preset active: ${preset.label}`);
              }}
            />
          ))}
        </ChipGroup>
        {activePresetMeta && (
          <p className="preset-hint">{activePresetMeta.description}</p>
        )}
      </section>

      {/* Kickoff Phrase Analytical Lens */}
      <ToggleCard
        variant="lens"
        checked={filters.afterHeadlinesOnly}
        onChange={(checked) => onUpdateFilter("afterHeadlinesOnly", checked)}
        title={<>&ldquo;After the Headlines&rdquo; Lens</>}
        description={
          <>
            Isolate chronic nocturnal emitters (&ge;3d, &ge;35% night, &sigma;
            &le;250m)
          </>
        }
      />

      {/* Classification Toggles */}
      <section className="filter-group">
        <div className="filter-group__header">
          <span className="filter-group__label">
            <Layers size={14} />
            <span>
              Classifications (
              {isLoading ? (
                <Spinner size="xs" tone="brand" label="Syncing..." />
              ) : (
                `${shownCount.toLocaleString()}${
                  matchedCount > shownCount
                    ? ` / ${matchedCount.toLocaleString()} matched`
                    : " shown"
                }`
              )}
              )
            </span>
          </span>
        </div>

        <div className="classification-list">
          {ALL_CLASSIFICATIONS.map((cls) => {
            const meta = CLASSIFICATION_META[cls];
            const totalForClass = summary?.classification_counts?.[cls];
            return (
              <div key={cls} className="classification-row-wrap">
                <CheckboxRow
                  checked={filters.selectedClasses.includes(cls)}
                  onChange={() => onToggleClassification(cls)}
                  dotColor={meta.color}
                  label={meta.label}
                  count={totalForClass}
                />
                {totalForClass === undefined && isLoadingSummary && (
                  <Skeleton width={40} height={11} />
                )}
              </div>
            );
          })}
        </div>

        {!isLoading && matchedCount === 0 && (
          <EmptyState
            compact
            icon={<SearchX size={16} />}
            title="No matching clusters"
            description="Widen your thermal, geographic, or classification filters to view candidates."
            action={
              <Button
                variant="secondary"
                size="xs"
                leftIcon={<RotateCcw size={11} />}
                onClick={handleResetAll}
              >
                Reset Filters
              </Button>
            }
          />
        )}
      </section>

      {/* Keyword Search */}
      <TextInput
        id="search-input"
        label={
          <>
            <Search size={12} />
            <span>Search Cluster / Facility / Volcano</span>
            <kbd className="kbd-hint" title="Press / or Ctrl+K to focus">
              /
            </kbd>
          </>
        }
        leadingIcon={<Search size={12} />}
        value={filters.searchQuery}
        onChange={(e) => onUpdateFilter("searchQuery", e.target.value)}
        clearable
        onClear={() => onUpdateFilter("searchQuery", "")}
        placeholder="e.g. CLU-000123, cement, refinery"
      />

      {/* Geography, Viewport & Inventory Clearance */}
      <AccordionSection
        title="Geography, Viewport & Clearance"
        icon={<Compass size={13} />}
        open={openSections.geo}
        onToggle={() => toggleSection("geo")}
        badge={geoActiveCount > 0 ? geoActiveCount : undefined}
      >
        <ToggleCard
          checked={filters.viewportOnly}
          onChange={(checked) => onUpdateFilter("viewportOnly", checked)}
          icon={<ScanSearch size={14} />}
          title="Load Clusters in Current Viewport (bbox)"
          description={
            <>
              Query all{" "}
              {summary
                ? summary.total_persistent_clusters.toLocaleString()
                : "persistent"}{" "}
              clusters inside active map bounds on pan/zoom
            </>
          }
        />

        <div className="filter-group">
          <TextInput
            id="iso3-input"
            label="Countries (ISO3 — press Enter to add)"
            value={countryDraft}
            onChange={(e) => setCountryDraft(e.target.value)}
            onKeyDown={handleCountryKeyDown}
            onBlur={() => commitCountryDraft(false)}
            placeholder="Add ISO3 code (e.g. IND, IDN, IRQ)"
          />

          {filters.selectedCountries.length > 0 && (
            <ChipGroup ariaLabel="Selected countries">
              {filters.selectedCountries.map((code) => (
                <FilterChip
                  key={code}
                  label={code}
                  active
                  removable
                  title="Remove country"
                  onClick={() => onToggleCountry(code)}
                />
              ))}
            </ChipGroup>
          )}

          <ChipGroup ariaLabel="Regional presets">
            {REGION_PRESETS.map((reg) => {
              const isActive =
                reg.countries.length > 0
                  ? reg.countries.length === filters.selectedCountries.length &&
                    reg.countries.every((c) =>
                      filters.selectedCountries.includes(c),
                    )
                  : filters.selectedCountries.length === 0 &&
                    reg.latitudeBand === filters.latitudeBand &&
                    reg.minLat === filters.minLat &&
                    reg.maxLat === filters.maxLat;
              return (
                <FilterChip
                  key={reg.id}
                  label={reg.label}
                  active={isActive}
                  onClick={() => {
                    setMinLatDraft(null);
                    setMaxLatDraft(null);
                    onApplyRegionPreset(reg);
                  }}
                />
              );
            })}
          </ChipGroup>

          {isLoadingSummary ? (
            <ChipGroup ariaLabel="Loading top uninventoried countries">
              {Array.from({ length: 5 }, (_, idx) => (
                <Skeleton key={idx} variant="pill" width={58} height={20} />
              ))}
            </ChipGroup>
          ) : (
            topCountries.length > 0 && (
              <ChipGroup ariaLabel="Top uninventoried countries">
                {topCountries.map(([code, count]) => (
                  <FilterChip
                    key={code}
                    label={`${code} (${count})`}
                    active={filters.selectedCountries.includes(code)}
                    onClick={() => onToggleCountry(code)}
                  />
                ))}
              </ChipGroup>
            )
          )}
        </div>

        <div className="filter-group">
          <span className="filter-group__label">
            Latitude Band (Solar Zenith Control)
          </span>
          <ChipGroup ariaLabel="Latitude band">
            {(
              [
                ["all", "All Latitudes"],
                ["non_polar", "|lat| < 55°"],
                ["exclude_arctic", "No Arctic >60°N"],
                ["custom", "Custom"],
              ] as const
            ).map(([mode, label]) => (
              <FilterChip
                key={mode}
                label={label}
                active={filters.latitudeBand === mode}
                onClick={() => handleLatitudeBandChange(mode)}
              />
            ))}
          </ChipGroup>

          {filters.latitudeBand === "custom" && (
            <div className="dual-input-row">
              <TextInput
                type="number"
                compactLabel="Min Lat"
                min={-90}
                max={90}
                value={minLatDraft ?? String(filters.minLat)}
                onChange={(e) =>
                  handleCustomLatChange("minLat", e.target.value)
                }
                onBlur={() => setMinLatDraft(null)}
              />
              <TextInput
                type="number"
                compactLabel="Max Lat"
                min={-90}
                max={90}
                value={maxLatDraft ?? String(filters.maxLat)}
                onChange={(e) =>
                  handleCustomLatChange("maxLat", e.target.value)
                }
                onBlur={() => setMaxLatDraft(null)}
              />
            </div>
          )}
        </div>

        <DualRangeSlider
          label="Facility Distance:"
          valueText={
            <>
              {filters.minFacilityKm} km &ndash;{" "}
              {filters.maxFacilityKm >= 250
                ? "250+ km"
                : `${filters.maxFacilityKm} km`}
            </>
          }
          minValue={filters.minFacilityKm}
          maxValue={filters.maxFacilityKm}
          lowerMin={0}
          lowerMax={50}
          lowerStep={0.5}
          upperMin={5}
          upperMax={250}
          upperStep={5}
          lowerAriaLabel="Minimum facility distance km"
          upperAriaLabel="Maximum facility distance km"
          onChange={(minFacilityKm, maxFacilityKm) =>
            onPatchFilters({ minFacilityKm, maxFacilityKm })
          }
        />

        <div className="filter-group">
          <span className="filter-group__label">
            Nearest Facility Sector{" "}
            {filters.selectedSectors.length === 0
              ? "(All)"
              : `(${filters.selectedSectors.length})`}
          </span>
          <ChipGroup ariaLabel="Facility sectors">
            {ALL_SECTORS.map((sec) => (
              <FilterChip
                key={sec}
                label={SECTOR_META[sec].label}
                active={filters.selectedSectors.includes(sec)}
                onClick={() => onToggleSector(sec)}
              />
            ))}
          </ChipGroup>
        </div>

        <RangeSlider
          id="volcano-slider"
          label="Min Volcano Clearance:"
          valueText={
            filters.minVolcanoKm === 0
              ? "Pipeline Default (5 km)"
              : `${filters.minVolcanoKm} km`
          }
          min={0}
          max={25}
          step={0.5}
          value={filters.minVolcanoKm}
          onChange={(val) => onUpdateFilter("minVolcanoKm", val)}
        />
      </AccordionSection>

      {/* Thermal, Persistence & Satellite Provenance Controls */}
      <AccordionSection
        title="Thermal & Satellite Signatures"
        icon={<Gauge size={13} />}
        open={openSections.thermal}
        onToggle={() => toggleSection("thermal")}
        badge={thermalActiveCount > 0 ? thermalActiveCount : undefined}
      >
        <ToggleCard
          checked={filters.dualSatelliteOnly}
          onChange={(checked) => onUpdateFilter("dualSatelliteOnly", checked)}
          icon={<Satellite size={14} />}
          title={
            <>
              Dual-Satellite Confirmed (N20 + N21)
              {summary?.dual_satellite_confirmed_count !== undefined
                ? ` (${summary.dual_satellite_confirmed_count.toLocaleString()})`
                : ""}
            </>
          }
          description="Observed independently by both NOAA-20 & NOAA-21"
        />

        <DualRangeSlider
          label="Active Days Range:"
          valueText={
            <>
              {filters.minDays}d &ndash;{" "}
              {filters.maxDays >= 8 ? "8d+" : `${filters.maxDays}d`}
            </>
          }
          minValue={filters.minDays}
          maxValue={filters.maxDays}
          lowerMin={2}
          lowerMax={8}
          upperMin={2}
          upperMax={8}
          lowerAriaLabel="Minimum active days"
          upperAriaLabel="Maximum active days"
          onChange={(minDays, maxDays) => onPatchFilters({ minDays, maxDays })}
        />

        <RangeSlider
          id="spread-slider"
          label={<>Max Spatial Spread (&sigma;):</>}
          valueText={
            filters.maxSpreadM >= 500
              ? "Any (<= 500 m)"
              : `<= ${filters.maxSpreadM} m`
          }
          min={25}
          max={500}
          step={25}
          value={filters.maxSpreadM}
          onChange={(val) => onUpdateFilter("maxSpreadM", val)}
        />

        <DualRangeSlider
          label="Mean FRP:"
          valueText={
            <>
              {filters.minMeanFrp} MW &ndash;{" "}
              {filters.maxMeanFrp >= 200
                ? "200+ MW"
                : `${filters.maxMeanFrp} MW`}
            </>
          }
          minValue={filters.minMeanFrp}
          maxValue={filters.maxMeanFrp}
          lowerMin={0}
          lowerMax={50}
          lowerStep={0.5}
          upperMin={5}
          upperMax={200}
          upperStep={5}
          lowerAriaLabel="Minimum mean FRP MW"
          upperAriaLabel="Maximum mean FRP MW"
          onChange={(minMeanFrp, maxMeanFrp) =>
            onPatchFilters({ minMeanFrp, maxMeanFrp })
          }
        />

        <RangeSlider
          id="steadiness-slider"
          label="Min Thermal Steadiness (Mean/Max FRP):"
          valueText={
            filters.minSteadiness <= 0.1
              ? "Any"
              : `${Math.round(filters.minSteadiness * 100)}%`
          }
          min={0.1}
          max={1}
          step={0.05}
          value={filters.minSteadiness}
          onChange={(val) => onUpdateFilter("minSteadiness", val)}
        />

        <RangeSlider
          id="detections-slider"
          label="Min Overpass Detections:"
          valueText={
            filters.minDetections <= 3
              ? "3+ hits"
              : `${filters.minDetections}+ hits`
          }
          min={3}
          max={50}
          step={1}
          value={filters.minDetections}
          onChange={(val) => onUpdateFilter("minDetections", val)}
        />

        <div className="filter-group">
          <ChipGroup ariaLabel="Diurnal burn profile">
            {(
              [
                ["all", "All"],
                ["continuous_24_7", "24/7 (35–85%)"],
                ["nocturnal", "Night (>85%)"],
                ["daytime", "Day (<15%)"],
              ] as const
            ).map(([id, label]) => (
              <FilterChip
                key={id}
                label={label}
                active={activeDiurnal === id}
                onClick={() => handleDiurnalSelect(id)}
              />
            ))}
          </ChipGroup>

          <DualRangeSlider
            label="Nighttime Ratio:"
            valueText={
              <>
                {Math.round(filters.minNightRatio * 100)}% &ndash;{" "}
                {Math.round(filters.maxNightRatio * 100)}%
              </>
            }
            minValue={filters.minNightRatio}
            maxValue={filters.maxNightRatio}
            lowerMin={0}
            lowerMax={1}
            lowerStep={0.05}
            upperMin={0}
            upperMax={1}
            upperStep={0.05}
            lowerAriaLabel="Minimum nighttime ratio"
            upperAriaLabel="Maximum nighttime ratio"
            onChange={(minNightRatio, maxNightRatio) =>
              onPatchFilters({ minNightRatio, maxNightRatio })
            }
          />
        </div>
      </AccordionSection>

      {/* Temporal, Ranking, Reference Overlays & Map Encodings */}
      <AccordionSection
        title="Ranking, Overlays & Map Encodings"
        icon={<Eye size={13} />}
        open={openSections.visuals}
        onToggle={() => toggleSection("visuals")}
        badge={visualsActiveCount > 0 ? visualsActiveCount : undefined}
      >
        <div className="filter-group">
          <span className="filter-group__label">
            Reference Catalog Overlays
          </span>
          <div className="dual-input-row">
            <ToggleCard
              variant="compact"
              checked={filters.showFacilitiesLayer}
              onChange={(checked) =>
                onUpdateFilter("showFacilitiesLayer", checked)
              }
              icon={<MapPin size={12} color="#38bdf8" />}
              title={
                <>
                  Facilities
                  {filters.showFacilitiesLayer
                    ? ` (${facilitiesInViewCount}${
                        facilitiesTotalInView > facilitiesInViewCount
                          ? `/${facilitiesTotalInView}`
                          : ""
                      })`
                    : ""}
                </>
              }
            />

            <ToggleCard
              variant="compact"
              checked={filters.showVolcanoesLayer}
              onChange={(checked) =>
                onUpdateFilter("showVolcanoesLayer", checked)
              }
              icon={<Mountain size={12} color="#a78bfa" />}
              title={
                <>
                  Volcanoes
                  {filters.showVolcanoesLayer && volcanoesCount > 0
                    ? ` (${volcanoesCount.toLocaleString()})`
                    : ""}
                </>
              }
            />
          </div>
        </div>

        <div className="filter-group">
          <span className="filter-group__label">Recency (Last Seen)</span>
          <ChipGroup ariaLabel="Recency window">
            {RECENCY_OPTIONS.map((opt) => (
              <FilterChip
                key={opt.value}
                label={opt.label}
                active={filters.recencyWindow === opt.value}
                onClick={() => onUpdateFilter("recencyWindow", opt.value)}
              />
            ))}
          </ChipGroup>
        </div>

        <SelectField
          id="sort-select"
          label="Rank / Sort Clusters By"
          value={filters.sortBy}
          options={SORT_OPTIONS}
          onChange={(val) => onUpdateFilter("sortBy", val as SortField)}
        />

        <div className="dual-input-row">
          <SelectField
            compactLabel="Circle Size"
            value={filters.mapSizeBy}
            options={MAP_SIZE_OPTIONS}
            onChange={(val) =>
              onUpdateFilter("mapSizeBy", val as MapSizeMetric)
            }
          />

          <SelectField
            compactLabel="Circle Color"
            value={filters.mapColorBy}
            options={MAP_COLOR_OPTIONS}
            onChange={(val) =>
              onUpdateFilter("mapColorBy", val as MapColorMetric)
            }
          />
        </div>

        <div className="dual-input-row">
          <SelectField
            compactLabel="Server Fetch Cap"
            value={filters.displayLimit}
            options={DISPLAY_LIMIT_SELECT_OPTIONS}
            onChange={(val) => onUpdateFilter("displayLimit", Number(val))}
          />

          <ToggleCard
            variant="compact"
            checked={filters.showHeatmap}
            onChange={(checked) => onUpdateFilter("showHeatmap", checked)}
            title="Density Heatmap"
          />
        </div>
      </AccordionSection>

      {/* Evidence Package Exports */}
      <footer className="sidebar__footer">
        <Button
          href={buildExportUrl("csv", filters, viewportBounds)}
          download
          className="ui-btn--flex"
          leftIcon={<Download size={13} />}
          onClick={() =>
            toast.info(
              `Downloading CSV (${matchedCount.toLocaleString()} matched clusters)...`,
            )
          }
          title="Download full server-matched CSV"
        >
          CSV ({matchedCount.toLocaleString()})
        </Button>
        <Button
          href={buildExportUrl("geojson", filters, viewportBounds)}
          download
          className="ui-btn--flex"
          leftIcon={<Download size={13} />}
          onClick={() =>
            toast.info("Downloading server-matched GeoJSON package...")
          }
          title="Download full server-matched GeoJSON"
        >
          GeoJSON
        </Button>
        <Button
          className="ui-btn--flex"
          leftIcon={<Download size={13} />}
          disabled={visibleFeatures.length === 0}
          onClick={() => {
            triggerClientGeoJsonDownload(visibleFeatures);
            toast.success(
              `Exported ${visibleFeatures.length.toLocaleString()} rendered clusters as GeoJSON.`,
            );
          }}
          title="Download currently rendered map pins as GeoJSON"
        >
          Rendered ({visibleFeatures.length})
        </Button>
      </footer>
    </aside>
  );
}
```

## frontend/src/features/inspector/ClusterDrawer.tsx

```tsx
import {
  Activity,
  Copy,
  ExternalLink,
  Factory,
  FileText,
  Flame,
  Mountain,
  Satellite,
  X,
} from "lucide-react";
import {
  AlertBanner,
  Button,
  CalloutBanner,
  ExternalLinkBadge,
  MetricCard,
  Skeleton,
  SkeletonText,
  StatusBadge,
} from "../../components";
import { CLASSIFICATION_META } from "../../config/audit";
import { useToast } from "../../context/toast";
import type { ClusterDetail } from "../../types/audit";
import { OverpassTimeline } from "./OverpassTimeline";

interface ClusterDrawerProps {
  cluster: ClusterDetail | null;
  selectedClusterId?: string | null;
  isLoading?: boolean;
  error?: string | null;
  onRetry?: () => void;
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

function formatEvidenceBrief(
  cluster: ClusterDetail,
  classLabel: string,
  satellites: string[],
  googleSatUrl: string,
): string {
  const fac = cluster.nearest_facility;
  const vol = cluster.nearest_volcano;
  return [
    `[GUTPA Thermal Audit Brief] ${cluster.cluster_id} (${cluster.iso3_country})`,
    `Classification: ${classLabel}${
      cluster.after_the_headlines_chronic
        ? " [After the Headlines Chronic]"
        : ""
    }`,
    `Coordinates: ${cluster.lat.toFixed(5)}, ${cluster.lon.toFixed(5)}`,
    `Scores: ATH=${cluster.ath_score.toFixed(2)} | Priority=${cluster.priority_score.toFixed(2)}`,
    `Persistence: ${cluster.distinct_days}d (${cluster.detection_count} hits) | Night Ratio: ${Math.round(
      cluster.night_ratio * 100,
    )}% | Spread: ${Math.round(cluster.spatial_spread_m)} m`,
    `Radiative Power: Mean ${cluster.mean_frp_mw.toFixed(1)} MW / Max ${cluster.max_frp_mw.toFixed(
      1,
    )} MW | Sensors: ${satellites.join("+") || "VIIRS"}`,
    `Window (UTC): ${cluster.first_seen_utc} -> ${cluster.last_seen_utc}`,
    fac
      ? `Nearest Cataloged Facility: ${fac.source_name || "Unnamed"} (${fac.sector} / ${
          fac.subsector
        }) at ${fac.distance_km.toFixed(2)} km`
      : `Nearest Cataloged Facility: None within search radius`,
    vol
      ? `Nearest GVP Volcano: ${vol.name} at ${vol.distance_km.toFixed(2)} km`
      : `Nearest GVP Volcano: None within range`,
    `Satellite Imagery: ${googleSatUrl}`,
  ].join("\n");
}

async function copyTextToClipboard(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    try {
      const textarea = document.createElement("textarea");
      textarea.value = text;
      textarea.style.position = "fixed";
      textarea.style.opacity = "0";
      document.body.appendChild(textarea);
      textarea.select();
      const ok = document.execCommand("copy");
      document.body.removeChild(textarea);
      return ok;
    } catch {
      return false;
    }
  }
}

export function ClusterDrawer({
  cluster,
  selectedClusterId = null,
  isLoading = false,
  error = null,
  onRetry,
  onClose,
}: ClusterDrawerProps) {
  const toast = useToast();

  if (!cluster && !isLoading && !error) return null;

  if (error) {
    return (
      <aside className="cluster-drawer" aria-label="Cluster Inspection Drawer">
        <div className="cluster-drawer__header">
          <div>
            <div className="cluster-drawer__id-row">
              <h2 className="cluster-drawer__title">
                {selectedClusterId ?? "Cluster Inspection"}
              </h2>
            </div>
            <p className="cluster-drawer__coords">Inspection Error</p>
          </div>
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            onClick={onClose}
            aria-label="Close inspection drawer"
            title="Close (Esc)"
          >
            <X size={18} />
          </Button>
        </div>

        <AlertBanner
          tone="error"
          title="Telemetry Load Failed"
          onRetry={onRetry}
        >
          {error}
        </AlertBanner>
      </aside>
    );
  }

  if (isLoading || !cluster) {
    return (
      <aside
        className="cluster-drawer"
        aria-label="Loading cluster inspection details"
        aria-busy="true"
      >
        <div className="cluster-drawer__header">
          <div>
            <div className="cluster-drawer__id-row">
              <h2 className="cluster-drawer__title">
                {selectedClusterId ?? <Skeleton width={104} height={18} />}
              </h2>
              <Skeleton width={36} height={18} />
            </div>
            <div className="cluster-drawer__coords">
              <Skeleton width={132} height={12} />
            </div>
          </div>
          <Button
            variant="ghost"
            size="sm"
            iconOnly
            onClick={onClose}
            aria-label="Close inspection drawer"
            title="Close (Esc)"
          >
            <X size={18} />
          </Button>
        </div>

        <div className="cluster-drawer__badges">
          <Skeleton variant="pill" width={136} height={22} />
          <Skeleton variant="pill" width={112} height={22} />
        </div>

        <div className="signature-callout">
          <SkeletonText lines={2} />
        </div>

        <div className="metric-grid">
          {Array.from({ length: 6 }, (_, i) => (
            <div key={i} className="metric-card">
              <Skeleton width="62%" height={11} />
              <Skeleton width="48%" height={15} />
            </div>
          ))}
        </div>

        <section className="drawer-section">
          <Skeleton width={160} height={13} />
          <div className="clearance-card">
            <SkeletonText lines={2} lastLineWidth="55%" />
          </div>
        </section>

        <section className="drawer-section">
          <Skeleton width={180} height={13} />
          <div className="facility-list">
            <div className="facility-card">
              <SkeletonText lines={2} lastLineWidth="72%" />
            </div>
            <div className="facility-card">
              <SkeletonText lines={2} lastLineWidth="64%" />
            </div>
          </div>
        </section>

        <section className="drawer-section">
          <Skeleton width={175} height={13} />
          <div className="overpass-timeline">
            <Skeleton width="100%" height={76} />
          </div>
        </section>
      </aside>
    );
  }

  const classMeta = CLASSIFICATION_META[cluster.classification];
  const satellites = Array.from(
    new Set(cluster.detections.map((d) => d.satellite).filter(Boolean)),
  );
  const isDualSat = satellites.includes("N20") && satellites.includes("N21");

  const googleSatUrl = `https://www.google.com/maps/@${cluster.lat},${cluster.lon},16z/data=!3m1!1e3`;
  const osmUrl = `https://www.openstreetmap.org/?mlat=${cluster.lat}&mlon=${cluster.lon}#map=16/${cluster.lat}/${cluster.lon}`;
  const sentinelUrl = `https://browser.dataspace.copernicus.eu/?zoom=15&lat=${cluster.lat}&lng=${cluster.lon}`;

  const handleCopyCoords = async () => {
    const coords = `${cluster.lat.toFixed(5)}, ${cluster.lon.toFixed(5)}`;
    const ok = await copyTextToClipboard(coords);
    if (ok) {
      toast.success(`Copied coordinates: ${coords}`);
    } else {
      toast.error("Unable to access clipboard.");
    }
  };

  const handleCopyBrief = async () => {
    const brief = formatEvidenceBrief(
      cluster,
      classMeta.label,
      satellites,
      googleSatUrl,
    );
    const ok = await copyTextToClipboard(brief);
    if (ok) {
      toast.success(
        `Copied ${cluster.cluster_id} evidence brief to clipboard.`,
      );
    } else {
      toast.error("Unable to access clipboard.");
    }
  };

  return (
    <aside className="cluster-drawer" aria-label="Cluster Inspection Drawer">
      <div className="cluster-drawer__header">
        <div>
          <div className="cluster-drawer__id-row">
            <h2 className="cluster-drawer__title">{cluster.cluster_id}</h2>
            <span className="cluster-drawer__iso">{cluster.iso3_country}</span>
          </div>
          <p className="cluster-drawer__coords tabular-nums">
            {cluster.lat.toFixed(5)}°, {cluster.lon.toFixed(5)}°
          </p>
        </div>

        <Button
          variant="ghost"
          size="sm"
          iconOnly
          onClick={onClose}
          aria-label="Close inspection drawer"
          title="Close inspection drawer (Esc)"
        >
          <X size={18} />
        </Button>
      </div>

      <div className="cluster-drawer__badges">
        <StatusBadge tone="custom" customColor={classMeta.color}>
          {classMeta.label}
        </StatusBadge>

        {cluster.after_the_headlines_chronic && (
          <StatusBadge tone="brand">After the Headlines</StatusBadge>
        )}

        <StatusBadge
          tone={isDualSat ? "info" : "neutral"}
          icon={<Satellite size={12} />}
        >
          {isDualSat
            ? "N20 + N21 Confirmed"
            : `Sensor: ${satellites.join(", ") || "VIIRS"}`}
        </StatusBadge>
      </div>

      <div className="cluster-drawer__actions">
        <Button
          variant="secondary"
          size="xs"
          className="ui-btn--flex"
          leftIcon={<Copy size={11} />}
          onClick={() => void handleCopyCoords()}
        >
          Copy Coords
        </Button>
        <Button
          variant="secondary"
          size="xs"
          className="ui-btn--flex"
          leftIcon={<FileText size={11} />}
          onClick={() => void handleCopyBrief()}
        >
          Copy Evidence Brief
        </Button>
      </div>

      <CalloutBanner icon={<Activity size={15} />}>
        {deriveSignatureSummary(cluster)}
      </CalloutBanner>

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
          <span className="clearance-distance tabular-nums">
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
                  <span className="facility-card__dist tabular-nums">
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
import { useState } from "react";
import { Flame } from "lucide-react";
import { EmptyState } from "../../components";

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
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);

  if (!detections || detections.length === 0) {
    return (
      <EmptyState
        compact
        icon={<Flame size={15} />}
        title="No overpass records"
        description="No individual VIIRS overpass timestamps were stored for this cluster."
      />
    );
  }

  const maxFrp = Math.max(...detections.map((d) => d.frp), 1);
  const satellitesPresent = Array.from(
    new Set(detections.map((d) => d.satellite).filter(Boolean)),
  );
  const isDense = detections.length > 35;

  const activeDetection =
    hoveredIdx !== null && detections[hoveredIdx]
      ? detections[hoveredIdx]
      : null;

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
        className={`overpass-bars ${isDense ? "overpass-bars--dense" : ""}`}
        role="img"
        aria-label="VIIRS FRP Overpass Timeline"
        onMouseLeave={() => setHoveredIdx(null)}
      >
        {detections.map((det, idx) => {
          const heightPct = Math.max(10, Math.round((det.frp / maxFrp) * 100));
          const isNight = det.daynight === "N";
          const isActive = hoveredIdx === idx;
          const hhmm = `${det.acq_time.slice(0, 2)}:${det.acq_time.slice(2, 4)}`;
          const label = `${det.acq_date} ${hhmm} UTC · ${det.satellite} · ${
            isNight ? "Night" : "Day"
          } · ${det.frp.toFixed(1)} MW · TI4 ${det.bright_ti4.toFixed(1)} K`;

          return (
            <div
              key={`${det.acq_date}-${det.acq_time}-${det.satellite}-${idx}`}
              className={`overpass-bar-col ${isActive ? "is-active" : ""}`}
              tabIndex={0}
              aria-label={label}
              title={label}
              onMouseEnter={() => setHoveredIdx(idx)}
              onFocus={() => setHoveredIdx(idx)}
              onBlur={() => setHoveredIdx(null)}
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

      <div className="overpass-timeline__readout tabular-nums">
        {activeDetection ? (
          <span>
            <strong>
              {activeDetection.acq_date} {activeDetection.acq_time.slice(0, 2)}:
              {activeDetection.acq_time.slice(2, 4)} UTC
            </strong>{" "}
            &middot; {activeDetection.satellite} (
            {activeDetection.daynight === "N" ? "Night" : "Day"}) &middot;{" "}
            <strong>{activeDetection.frp.toFixed(1)} MW</strong> &middot;{" "}
            {activeDetection.bright_ti4.toFixed(1)} K
          </span>
        ) : (
          <span>
            Hover or focus any bar to inspect individual VIIRS overpass
          </span>
        )}
      </div>

      <div className="overpass-timeline__axis tabular-nums">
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
  sidebarCollapsed?: boolean;
  onSelectCluster: (clusterId: string) => void;
  onViewportChange: (bounds: MapBoundsTuple, zoom: number) => void;
}

const EMPTY_FC = {
  type: "FeatureCollection" as const,
  features: [],
};

class ResetGlobalViewControl implements maplibregl.IControl {
  private container: HTMLDivElement | null = null;

  onAdd(map: maplibregl.Map): HTMLElement {
    const wrap = document.createElement("div");
    wrap.className = "maplibregl-ctrl maplibregl-ctrl-group";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "map-reset-view-btn";
    btn.title = "Reset to global view";
    btn.setAttribute("aria-label", "Reset to global view");
    btn.innerHTML =
      '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><line x1="2" y1="12" x2="22" y2="12"/><path d="M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z"/></svg>';

    btn.addEventListener("click", () => {
      map.flyTo({
        center: INITIAL_MAP_VIEW.center,
        zoom: INITIAL_MAP_VIEW.zoom,
      });
    });

    wrap.appendChild(btn);
    this.container = wrap;
    return wrap;
  }

  onRemove(): void {
    this.container?.remove();
    this.container = null;
  }
}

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
  sidebarCollapsed = false,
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
  const onSelectClusterRef = useRef(onSelectCluster);
  const onViewportChangeRef = useRef(onViewportChange);

  useEffect(() => {
    latestGeoJsonRef.current = featureCollection;
    latestFacilitiesRef.current = facilitiesCollection;
    latestVolcanoesRef.current = volcanoesCollection;
    latestActiveClusterRef.current = activeCluster;
    latestStrokeColorRef.current = theme.background.canvas;
    latestVisualsRef.current = { mapSizeBy, mapColorBy, showHeatmap };
    onSelectClusterRef.current = onSelectCluster;
    onViewportChangeRef.current = onViewportChange;
  }, [
    featureCollection,
    facilitiesCollection,
    volcanoesCollection,
    activeCluster,
    theme.background.canvas,
    mapSizeBy,
    mapColorBy,
    showHeatmap,
    onSelectCluster,
    onViewportChange,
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
    const selSrc = map.getSource("selected-cluster") as
      | maplibregl.GeoJSONSource
      | undefined;

    if (!detail) {
      connSrc?.setData(EMPTY_FC);
      facSrc?.setData(EMPTY_FC);
      selSrc?.setData(EMPTY_FC);
      return;
    }

    selSrc?.setData({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: {
            type: "Point",
            coordinates: [detail.lon, detail.lat],
          },
          properties: {},
        },
      ],
    });

    if (!detail.nearest_facility) {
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

      if (!map.getSource("selected-cluster")) {
        map.addSource("selected-cluster", {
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

      if (!map.getLayer("selected-cluster-ring")) {
        map.addLayer({
          id: "selected-cluster-ring",
          type: "circle",
          source: "selected-cluster",
          paint: {
            "circle-radius": 14,
            "circle-color": "transparent",
            "circle-stroke-width": 2.5,
            "circle-stroke-color": "#38bdf8",
            "circle-stroke-opacity": 0.95,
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
    map.addControl(new ResetGlobalViewControl(), "bottom-right");
    map.addControl(
      new maplibregl.ScaleControl({ maxWidth: 110, unit: "metric" }),
      "bottom-left",
    );

    const reportBounds = () => {
      const b = map.getBounds();
      onViewportChangeRef.current(
        [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()],
        map.getZoom(),
      );
    };

    map.on("load", reportBounds);
    map.on("moveend", reportBounds);

    map.on("style.load", () => {
      installCustomLayers(map);
    });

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
        onSelectClusterRef.current(clusterId);
      }
    });

    mapRef.current = map;
    return () => {
      hoverPopup.remove();
      popupRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, [installCustomLayers]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const frame = window.requestAnimationFrame(() => {
      map.resize();
    });
    return () => window.cancelAnimationFrame(frame);
  }, [sidebarCollapsed]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map || loadedStyleModeRef.current === resolvedMode) return;
    loadedStyleModeRef.current = resolvedMode;
    map.setStyle(MAP_BASEMAPS[resolvedMode]);
  }, [resolvedMode]);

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
import { AlertBanner, Button, LoadingPill, Skeleton } from "../../components";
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
  isLoadingSummary: boolean;
  isLoadingClusters: boolean;
  shownCount: number;
  matchedCount: number;
  viewportOnly: boolean;
  mapColorBy: MapColorMetric;
  showFacilitiesLayer: boolean;
  showVolcanoesLayer: boolean;
  onToggleViewportOnly: () => void;
  onRetry: () => void;
}

export function MapHud({
  summary,
  error,
  isLoadingSummary,
  isLoadingClusters,
  shownCount,
  matchedCount,
  viewportOnly,
  mapColorBy,
  showFacilitiesLayer,
  showVolcanoesLayer,
  onToggleViewportOnly,
  onRetry,
}: MapHudProps) {
  const { theme } = useTheme();

  if (error) {
    return (
      <div className="map-hud-stack">
        <AlertBanner
          tone="error"
          title="Audit Feed Unavailable"
          onRetry={onRetry}
        >
          {error}
        </AlertBanner>
      </div>
    );
  }

  if (isLoadingSummary || !summary) {
    return (
      <div className="map-hud-stack">
        <div className="map-hud" aria-label="Loading global audit telemetry">
          <div className="map-hud__item">
            <span className="map-hud__label">VIIRS Detections</span>
            <Skeleton width={68} height={16} />
          </div>
          <div className="map-hud__item map-hud__item--divider">
            <span className="map-hud__label">Persistent Clusters</span>
            <Skeleton width={56} height={16} />
          </div>
          <div className="map-hud__item map-hud__item--divider">
            <span className="map-hud__label">Uninventoried</span>
            <Skeleton width={56} height={16} />
          </div>
          <div className="map-hud__item map-hud__item--divider">
            <span className="map-hud__label">
              &ldquo;After Headlines&rdquo;
            </span>
            <Skeleton width={48} height={16} />
          </div>
          <div className="map-hud__item map-hud__item--divider">
            <span className="map-hud__label">Active Query</span>
            <Skeleton width={76} height={16} />
          </div>
        </div>
        <LoadingPill label="Connecting to thermal audit engine..." />
      </div>
    );
  }

  return (
    <div className="map-hud-stack">
      <div className="map-hud" aria-label="Global audit telemetry">
        <div className="map-hud__item">
          <span className="map-hud__label">VIIRS Detections</span>
          <strong className="map-hud__value tabular-nums">
            {summary.total_detections_processed.toLocaleString()}
          </strong>
        </div>
        <div className="map-hud__item map-hud__item--divider">
          <span className="map-hud__label">Persistent Clusters</span>
          <strong className="map-hud__value tabular-nums">
            {summary.total_persistent_clusters.toLocaleString()}
          </strong>
        </div>
        <div className="map-hud__item map-hud__item--divider">
          <span className="map-hud__label">Uninventoried</span>
          <strong
            className="map-hud__value tabular-nums"
            style={{ color: "#ef4444" }}
          >
            {(
              summary.classification_counts.UNINVENTORIED_CANDIDATE ?? 0
            ).toLocaleString()}
          </strong>
        </div>
        <div className="map-hud__item map-hud__item--divider">
          <span className="map-hud__label">&ldquo;After Headlines&rdquo;</span>
          <strong
            className="map-hud__value tabular-nums"
            style={{ color: theme.brand.primary }}
          >
            {summary.after_the_headlines_chronic_count.toLocaleString()}
          </strong>
        </div>
        <div className="map-hud__item map-hud__item--divider">
          <span className="map-hud__label">
            {viewportOnly ? "Viewport Match" : "Active Query"}
          </span>
          <strong className="map-hud__value tabular-nums">
            {shownCount.toLocaleString()}
            {matchedCount > shownCount
              ? ` / ${matchedCount.toLocaleString()}`
              : ""}
          </strong>
        </div>
        <div className="map-hud__item map-hud__item--divider">
          <span className="map-hud__label">Query Scope</span>
          <Button
            variant="pill"
            size="xs"
            active={viewportOnly}
            onClick={onToggleViewportOnly}
            title="Toggle between global top-N and current map viewport bounding box"
          >
            {viewportOnly ? "Viewport (bbox)" : "Global Top-N"}
          </Button>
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
          <div className="map-legend__gradient-row tabular-nums">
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
          <div className="map-legend__gradient-row tabular-nums">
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
          <div className="map-legend__gradient-row tabular-nums">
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

      {isLoadingClusters && (
        <LoadingPill
          label={
            viewportOnly
              ? "Querying clusters in viewport..."
              : "Updating cluster query..."
          }
        />
      )}

      {!isLoadingClusters && matchedCount === 0 && (
        <AlertBanner tone="info" compact>
          No persistent thermal clusters match the active filter combination.
        </AlertBanner>
      )}
    </div>
  );
}
```

## frontend/src/hooks/useAuditData.ts

```ts
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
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

interface DetailQueryState {
  requestedId: string | null;
  cluster: ClusterDetail | null;
  error: string | null;
}

export function useAuditData() {
  const [summary, setSummary] = useState<AuditSummary | null>(null);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [retryToken, setRetryToken] = useState(0);

  const [filters, setFilters] = useState<AuditFilterState>(DEFAULT_FILTERS);
  const [activePresetId, setActivePresetId] = useState<string | null>(null);
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [liveBounds, setLiveBounds] = useState<MapBoundsTuple | null>(null);
  const [debouncedBounds, setDebouncedBounds] = useState<MapBoundsTuple | null>(
    null,
  );

  const [queryState, setQueryState] = useState<ClusterQueryState>({
    filterKey: "",
    featureCollection: EMPTY_CLUSTER_COLLECTION,
    error: null,
  });

  const [facilitiesCollection, setFacilitiesCollection] =
    useState<ReferenceFacilityCollection>(EMPTY_FACILITY_COLLECTION);
  const [volcanoesCollection, setVolcanoesCollection] =
    useState<ReferenceVolcanoCollection>(EMPTY_VOLCANO_COLLECTION);

  const [detailState, setDetailState] = useState<DetailQueryState>({
    requestedId: null,
    cluster: null,
    error: null,
  });
  const detailAbortRef = useRef<AbortController | null>(null);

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

  // Fetch global summary once on mount (or manual retry)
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
  }, [retryToken]);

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
        retryToken,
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
    [activeQueryFilters, activeBbox, retryToken],
  );

  // Fetch server-filtered & sorted clusters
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
            error: "Unable to load thermal clusters from backend API.",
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
          setFacilitiesCollection(EMPTY_FACILITY_COLLECTION);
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

  // Fetch Smithsonian GVP Holocene volcanoes once when overlay is toggled ON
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

  const handleViewportChange = useCallback((bounds: MapBoundsTuple) => {
    setLiveBounds(bounds);
  }, []);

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
      const isLatitudePreset =
        region.countries.length === 0 && region.latitudeBand !== undefined;

      if (isLatitudePreset) {
        const isAlreadyActive =
          prev.selectedCountries.length === 0 &&
          prev.latitudeBand === region.latitudeBand &&
          prev.minLat === (region.minLat ?? -90) &&
          prev.maxLat === (region.maxLat ?? 90);

        if (isAlreadyActive) {
          return { ...prev, latitudeBand: "all", minLat: -90, maxLat: 90 };
        }

        return {
          ...prev,
          selectedCountries: [],
          latitudeBand: region.latitudeBand ?? "all",
          minLat: region.minLat ?? -90,
          maxLat: region.maxLat ?? 90,
        };
      }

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
        latitudeBand: region.latitudeBand ?? "all",
        minLat: region.minLat ?? -90,
        maxLat: region.maxLat ?? 90,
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

  const retryAuditData = useCallback(() => {
    setSummaryError(null);
    setRetryToken((prev) => prev + 1);
  }, []);

  const selectClusterById = useCallback(async (clusterId: string) => {
    detailAbortRef.current?.abort();
    const controller = new AbortController();
    detailAbortRef.current = controller;

    setDetailState((prev) => ({
      requestedId: clusterId,
      cluster: prev.cluster?.cluster_id === clusterId ? prev.cluster : null,
      error: null,
    }));

    try {
      const detail = await fetchClusterDetail(clusterId, controller.signal);
      if (!controller.signal.aborted) {
        setDetailState({
          requestedId: clusterId,
          cluster: detail,
          error: null,
        });
      }
    } catch (err) {
      if ((err as Error).name !== "AbortError") {
        setDetailState({
          requestedId: clusterId,
          cluster: null,
          error: `Unable to load inspection telemetry for ${clusterId}.`,
        });
      }
    }
  }, []);

  const retryClusterDetail = useCallback(() => {
    if (detailState.requestedId) {
      void selectClusterById(detailState.requestedId);
    }
  }, [detailState.requestedId, selectClusterById]);

  const clearActiveCluster = useCallback(() => {
    detailAbortRef.current?.abort();
    detailAbortRef.current = null;
    setDetailState({
      requestedId: null,
      cluster: null,
      error: null,
    });
  }, []);

  const totalMatchedCount =
    queryState.featureCollection.total_matched ??
    queryState.featureCollection.features.length;

  const isLoadingSummary = summary === null && summaryError === null;
  const isLoadingClusters = queryState.filterKey !== queryKey;
  const isLoadingDetail =
    detailState.requestedId !== null &&
    detailState.cluster?.cluster_id !== detailState.requestedId &&
    detailState.error === null;

  return {
    summary,
    filters,
    activePresetId,
    viewportBounds: activeBbox,
    featureCollection: queryState.featureCollection,
    totalMatchedCount,
    facilitiesCollection: filters.showFacilitiesLayer
      ? facilitiesCollection
      : EMPTY_FACILITY_COLLECTION,
    volcanoesCollection: filters.showVolcanoesLayer
      ? volcanoesCollection
      : EMPTY_VOLCANO_COLLECTION,
    activeCluster: detailState.cluster,
    selectedClusterId: detailState.requestedId,
    detailError: detailState.error,
    isLoadingSummary,
    isLoadingClusters,
    isLoadingDetail,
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
    retryAuditData,
    selectClusterById,
    retryClusterDetail,
    clearActiveCluster,
  };
}
```

## frontend/src/index.css

```css
@font-face {
  font-family: "Inter";
  src: url("/fonts/Inter-variable.ttf") format("truetype");
  font-weight: 100 900;
  font-style: normal;
  font-display: swap;
}

:root {
  --font-sans: "Inter", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI",
    Roboto, sans-serif;
  --ease-snappy: cubic-bezier(0.2, 0.8, 0.2, 1);
  --ease-standard: cubic-bezier(0.4, 0, 0.2, 1);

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
  --status-success-surface: #064e3b;
  --status-success-border: #34d399;
  --status-success-text: #4ade80;
  --status-error: #f87171;
  --status-error-surface: #7f1d1d;
  --status-error-border: #f87171;
  --status-error-text: #fda4af;

  --btn-primary-start: #3b82f6;
  --btn-primary-end: #1d4ed8;
  --btn-primary-text: #ffffff;
  --btn-destructive-start: #dc2626;
  --btn-destructive-end: #991b1b;
  --btn-disabled-bg: #1e293b;
  --btn-disabled-text: #475569;
  --loader-active: #ffffff;
  --loader-disabled: #475569;

  --toast-success-bg: #064e3b;
  --toast-success-border: #34d399;
  --toast-error-bg: #450a0a;
  --toast-error-border: #f87171;
  --skeleton-base: #171e27;
  --skeleton-shimmer: #374151;

  --ripple-color: rgba(255, 255, 255, 0.3);
}

*,
*::before,
*::after {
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
  background: var(--bg-canvas, #050505);
  color: var(--text-primary, #f9fafb);
  font-family: var(--font-sans);
  font-optical-sizing: auto;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
}

/* Ensure form controls and MapLibre overlays inherit Inter instead of UA defaults */
button,
input,
select,
textarea,
.maplibregl-map,
.maplibregl-popup-content,
.maplibregl-ctrl {
  font-family: inherit;
}

/* Prevent horizontal layout jitter on live telemetry, counters, and slider values */
.tabular-nums {
  font-variant-numeric: tabular-nums;
}

@media (prefers-reduced-motion: reduce) {
  *,
  *::before,
  *::after {
    animation-duration: 0.01ms !important;
    animation-iteration-count: 1 !important;
    transition-duration: 0.01ms !important;
    scroll-behavior: auto !important;
  }
}
```

## frontend/src/main.tsx

```tsx
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App.tsx";
import { ThemeProvider } from "./context/theme";
import { ToastProvider } from "./context/toast";
import "./index.css";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ThemeProvider>
      <ToastProvider>
        <App />
      </ToastProvider>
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

  root.style.setProperty("--font-sans", activeTheme.typography.fontSans);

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
  root.style.setProperty(
    "--status-success-surface",
    activeTheme.status.success.surface,
  );
  root.style.setProperty(
    "--status-success-border",
    activeTheme.status.success.border,
  );
  root.style.setProperty(
    "--status-success-text",
    activeTheme.status.success.text,
  );
  root.style.setProperty("--status-error", activeTheme.status.error.solid);
  root.style.setProperty(
    "--status-error-surface",
    activeTheme.status.error.surface,
  );
  root.style.setProperty(
    "--status-error-border",
    activeTheme.status.error.border,
  );
  root.style.setProperty("--status-error-text", activeTheme.status.error.text);

  root.style.setProperty(
    "--btn-primary-start",
    activeTheme.components.button.primary.gradientStart,
  );
  root.style.setProperty(
    "--btn-primary-end",
    activeTheme.components.button.primary.gradientEnd,
  );
  root.style.setProperty(
    "--btn-primary-text",
    activeTheme.components.button.primary.text,
  );
  root.style.setProperty(
    "--btn-destructive-start",
    activeTheme.components.button.destructive.gradientStart,
  );
  root.style.setProperty(
    "--btn-destructive-end",
    activeTheme.components.button.destructive.gradientEnd,
  );
  root.style.setProperty(
    "--btn-disabled-bg",
    activeTheme.components.button.disabled.background,
  );
  root.style.setProperty(
    "--btn-disabled-text",
    activeTheme.components.button.disabled.text,
  );
  root.style.setProperty(
    "--loader-active",
    activeTheme.components.loader.active,
  );
  root.style.setProperty(
    "--loader-disabled",
    activeTheme.components.loader.disabled,
  );

  root.style.setProperty(
    "--toast-success-bg",
    activeTheme.components.toast.success.background,
  );
  root.style.setProperty(
    "--toast-success-border",
    activeTheme.components.toast.success.border,
  );
  root.style.setProperty(
    "--toast-error-bg",
    activeTheme.components.toast.error.background,
  );
  root.style.setProperty(
    "--toast-error-border",
    activeTheme.components.toast.error.border,
  );

  root.style.setProperty(
    "--skeleton-base",
    activeTheme.components.skeleton.base,
  );
  root.style.setProperty(
    "--skeleton-shimmer",
    activeTheme.components.skeleton.shimmer,
  );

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

const FONT_SANS_STACK =
  '"Inter", system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

export const lightTheme: Theme = {
  mode: "light",

  typography: {
    fontSans: FONT_SANS_STACK,
  },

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

  typography: {
    fontSans: FONT_SANS_STACK,
  },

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

  typography: {
    fontSans: string;
  };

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
  last_seen_ts_utc?: string;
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
import type { ClusterFeature, DiurnalProfile } from "../types/audit";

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

## frontend/vite.config.ts

```ts
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  optimizeDeps: {
    exclude: ["maplibre-gl"],
  },
});
```
