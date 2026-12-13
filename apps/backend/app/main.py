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


@app.get("/api/health")
def get_health():
    audit_ready = AUDIT_GEOJSON.exists() and AUDIT_JSON.exists()
    references_ready = SOURCES_PARQUET.exists() and VOLCANOES_PARQUET.exists()
    return {
        "status": "ok" if audit_ready else "degraded",
        "audit_ready": audit_ready,
        "references_ready": references_ready,
    }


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
