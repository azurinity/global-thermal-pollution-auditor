import csv
import io
import json
from functools import lru_cache
from typing import Literal

from fastapi import FastAPI, HTTPException, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse

from app.config import AUDIT_GEOJSON, AUDIT_JSON

app = FastAPI(
    title="Global Uninventoried Thermal Pollution Auditor API", version="1.0.0"
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


@lru_cache(maxsize=1)
def load_audit_data() -> tuple[dict, dict]:
    if not AUDIT_GEOJSON.exists() or not AUDIT_JSON.exists():
        raise RuntimeError(
            "Processed audit files missing. Run pipeline/cluster_hotspots.py first."
        )
    geojson = json.loads(AUDIT_GEOJSON.read_text(encoding="utf-8"))
    bundle = json.loads(AUDIT_JSON.read_text(encoding="utf-8"))
    return geojson, bundle


def filter_features(
    classification: str | None = None,
    iso3: str | None = None,
    min_days: int = 2,
    min_night_ratio: float = 0.0,
    min_score: float = 0.0,
    after_headlines_only: bool = False,
    search: str | None = None,
    sort_by: Literal["priority_score", "ath_score"] = "priority_score",
) -> list[dict]:
    geojson, _ = load_audit_data()
    allowed_classes = (
        {c.strip() for c in classification.split(",") if c.strip()}
        if classification
        else None
    )
    q = search.strip().lower() if search else None

    out = []
    for feat in geojson["features"]:
        p = feat["properties"]
        if allowed_classes and p["classification"] not in allowed_classes:
            continue
        if iso3 and p["iso3_country"].upper() != iso3.strip().upper():
            continue
        if p["distinct_days"] < min_days:
            continue
        if p["night_ratio"] < min_night_ratio:
            continue
        if p[sort_by] < min_score:
            continue
        if after_headlines_only and not p.get("after_the_headlines_chronic", False):
            continue
        if q:
            haystack = f"{p['cluster_id']} {p['iso3_country']} {p['nearest_facility']['source_name']} {p['nearest_volcano']['name']}".lower()
            if q not in haystack:
                continue
        out.append(feat)

    out.sort(key=lambda f: f["properties"][sort_by], reverse=True)
    return out


@app.get("/api/summary")
def get_summary():
    _, bundle = load_audit_data()
    return {k: v for k, v in bundle.items() if k != "details_by_id"}


@app.get("/api/clusters")
def get_clusters(
    classification: str | None = None,
    iso3: str | None = None,
    min_days: int = Query(2, ge=1),
    min_night_ratio: float = Query(0.0, ge=0.0, le=1.0),
    min_score: float = Query(0.0, ge=0.0),
    after_headlines_only: bool = False,
    search: str | None = None,
    sort_by: Literal["priority_score", "ath_score"] = "priority_score",
    limit: int = Query(500, ge=1, le=2000),
):
    filtered = filter_features(
        classification=classification,
        iso3=iso3,
        min_days=min_days,
        min_night_ratio=min_night_ratio,
        min_score=min_score,
        after_headlines_only=after_headlines_only,
        search=search,
        sort_by=sort_by,
    )
    return {"type": "FeatureCollection", "features": filtered[:limit]}


@app.get("/api/clusters/{cluster_id}")
def get_cluster_detail(cluster_id: str):
    _, bundle = load_audit_data()
    detail = bundle["details_by_id"].get(cluster_id)
    if not detail:
        raise HTTPException(status_code=404, detail=f"Cluster {cluster_id} not found")
    return detail


@app.get("/api/export.geojson")
def export_geojson(
    classification: str | None = None,
    iso3: str | None = None,
    min_days: int = 2,
    min_night_ratio: float = 0.0,
    after_headlines_only: bool = False,
):
    filtered = filter_features(
        classification=classification,
        iso3=iso3,
        min_days=min_days,
        min_night_ratio=min_night_ratio,
        after_headlines_only=after_headlines_only,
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
    min_days: int = 2,
    min_night_ratio: float = 0.0,
    after_headlines_only: bool = False,
):
    filtered = filter_features(
        classification=classification,
        iso3=iso3,
        min_days=min_days,
        min_night_ratio=min_night_ratio,
        after_headlines_only=after_headlines_only,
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
