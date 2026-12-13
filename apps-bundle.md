# HEADER

- **Source Directory:** `C:\Mnr\global-thermal-pollution-auditor\apps`
- **Total Files:** 12

**Contents:**
- backend/app/main.py
- frontend/src/App.css
- frontend/src/App.tsx
- frontend/src/config/audit.ts
- frontend/src/features/filters/FilterSidebar.tsx
- frontend/src/features/inspector/ClusterDrawer.tsx
- frontend/src/features/inspector/OverpassTimeline.tsx
- frontend/src/features/map/AuditMap.tsx
- frontend/src/features/map/MapHud.tsx
- frontend/src/hooks/useAuditData.ts
- frontend/src/services/auditApi.ts
- frontend/src/types/audit.ts

---

# FILES
## backend/app/main.py

```python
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

.app-main {
  flex: 1;
  position: relative;
  min-width: 0;
}

.map-canvas {
  width: 100%;
  height: 100%;
}

/* Sidebar */
.sidebar {
  width: 340px;
  padding: 16px;
  background: var(--bg-surface);
  border-right: 1px solid var(--border-default);
  display: flex;
  flex-direction: column;
  gap: 14px;
  overflow-y: auto;
}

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
  display: flex;
  gap: 8px;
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
  padding: 10px;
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

/* Filter Groups */
.filter-group {
  display: flex;
  flex-direction: column;
  gap: 6px;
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
  font-size: 12px;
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
  font-size: 11px;
  cursor: pointer;
}

.text-action-btn:hover {
  color: var(--text-primary);
  border-color: var(--brand-primary);
}

.classification-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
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
  width: 10px;
  height: 10px;
  border-radius: 50%;
  flex-shrink: 0;
}

.classification-item__count {
  font-size: 11px;
  color: var(--text-secondary);
}

.text-input {
  width: 100%;
  padding: 7px 9px;
  border-radius: 6px;
  border: 1px solid var(--border-default);
  background: var(--bg-canvas);
  color: var(--text-primary);
  font-size: 12px;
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
  padding: 8px;
  border-radius: 6px;
  border: 1px solid var(--border-default);
  background: var(--bg-surface-raised);
  color: var(--text-primary);
  text-decoration: none;
  font-size: 12px;
  font-weight: 500;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 5px;
  transition: border-color 0.15s ease;
}

.export-btn:hover {
  border-color: var(--brand-primary);
}

/* Global Summary Map HUD */
.map-hud {
  position: absolute;
  top: 16px;
  left: 16px;
  display: flex;
  gap: 12px;
  background: var(--bg-overlay);
  border: 1px solid var(--border-default);
  border-radius: 8px;
  padding: 8px 14px;
  font-size: 11px;
  backdrop-filter: blur(8px);
  z-index: 2;
}

.map-hud--error {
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

/* Inspection Drawer */
.inspector-drawer {
  position: absolute;
  top: 16px;
  right: 16px;
  width: 355px;
  max-height: calc(100vh - 32px);
  overflow-y: auto;
  background: var(--bg-overlay);
  border: 1px solid var(--border-default);
  border-radius: 10px;
  padding: 16px;
  backdrop-filter: blur(10px);
  z-index: 3;
}

.inspector-drawer__top {
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.inspector-drawer__badge {
  font-size: 12px;
  font-weight: 700;
}

.icon-close-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 4px;
  border: none;
  border-radius: 5px;
  background: transparent;
  color: var(--text-secondary);
  cursor: pointer;
}

.icon-close-btn:hover {
  background: var(--bg-surface-raised);
  color: var(--text-primary);
}

.inspector-drawer__title {
  margin: 6px 0 2px;
  font-size: 16px;
}

.inspector-drawer__coords {
  margin: 0 0 10px;
  font-size: 12px;
  color: var(--text-secondary);
}

.metric-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px;
  margin-bottom: 10px;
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

.volcano-banner {
  background: var(--bg-surface-variant);
  border: 1px solid var(--border-default);
  padding: 7px 9px;
  border-radius: 6px;
  font-size: 11px;
  margin-bottom: 10px;
  display: flex;
  align-items: center;
  gap: 6px;
  color: var(--text-primary);
}

.inspector-section {
  font-size: 12px;
  margin-bottom: 12px;
}

.inspector-section__label {
  color: var(--text-secondary);
  margin-bottom: 5px;
  display: flex;
  align-items: center;
  gap: 4px;
}

.facility-list {
  display: flex;
  flex-direction: column;
  gap: 4px;
}

.facility-card {
  background: var(--bg-surface-variant);
  border: 1px solid var(--border-default);
  padding: 6px 8px;
  border-radius: 6px;
}

.facility-card.is-nearest {
  background: var(--bg-surface-raised);
  border-left: 3px solid #38bdf8;
}

.facility-card__row {
  display: flex;
  justify-content: space-between;
  gap: 6px;
}

.facility-card__name {
  font-size: 11px;
}

.facility-card__dist {
  color: #38bdf8;
  font-size: 11px;
  white-space: nowrap;
}

.facility-card__subsector {
  color: var(--text-secondary);
  font-size: 10px;
  margin-top: 2px;
}

.verification-links {
  display: flex;
  gap: 8px;
  flex-wrap: wrap;
  margin-bottom: 12px;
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

/* Overpass FRP Timeline */
.overpass-header {
  color: var(--text-secondary);
  margin-bottom: 6px;
  display: flex;
  justify-content: space-between;
  align-items: center;
}

.overpass-header__title {
  display: inline-flex;
  align-items: center;
  gap: 4px;
}

.overpass-header__legend {
  display: inline-flex;
  gap: 8px;
  font-size: 10px;
}

.legend-night {
  color: #38bdf8;
}

.legend-day {
  color: #fbbf24;
}

.overpass-list {
  max-height: 165px;
  overflow-y: auto;
  font-size: 11px;
}

.overpass-row {
  padding: 5px 0;
  border-bottom: 1px solid var(--border-default);
}

.overpass-row__meta {
  display: flex;
  justify-content: space-between;
  margin-bottom: 3px;
}

.overpass-bar {
  height: 4px;
  background: var(--bg-surface-variant);
  border-radius: 2px;
  overflow: hidden;
}

.overpass-bar__fill {
  height: 100%;
}

.overpass-bar__fill.is-night {
  background: #38bdf8;
}

.overpass-bar__fill.is-day {
  background: #fbbf24;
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
    featureCollection,
    activeCluster,
    isLoadingClusters,
    error,
    updateFilter,
    toggleClassification,
    resetFilters,
    selectClusterById,
    clearActiveCluster,
  } = useAuditData();

  return (
    <div className="app-shell">
      <FilterSidebar
        summary={summary}
        filters={filters}
        shownCount={featureCollection.features.length}
        isLoading={isLoadingClusters}
        onUpdateFilter={updateFilter}
        onToggleClassification={toggleClassification}
        onResetFilters={resetFilters}
      />

      <main className="app-main">
        <AuditMap
          featureCollection={featureCollection}
          activeCluster={activeCluster}
          onSelectCluster={selectClusterById}
        />

        <MapHud summary={summary} error={error} />

        {activeCluster && (
          <ClusterDrawer cluster={activeCluster} onClose={clearActiveCluster} />
        )}
      </main>
    </div>
  );
}
```

## frontend/src/config/audit.ts

```ts
import type { AuditFilterState, Classification } from "../types/audit";

export const API_BASE =
  import.meta.env.VITE_API_BASE || "http://127.0.0.1:8000";

export interface ClassificationMeta {
  label: string;
  color: string;
}

export const CLASSIFICATION_META: Record<Classification, ClassificationMeta> = {
  UNINVENTORIED_CANDIDATE: {
    label: "Uninventoried Candidate",
    color: "#ef4444",
  },
  PERIPHERAL_ANOMALY: {
    label: "Peripheral Anomaly",
    color: "#f59e0b",
  },
  CATALOGED_MATCH: {
    label: "Cataloged Match",
    color: "#10b981",
  },
  VOLCANIC_ACTIVITY: {
    label: "Volcanic Activity",
    color: "#8b5cf6",
  },
};

export const ALL_CLASSIFICATIONS = Object.keys(
  CLASSIFICATION_META,
) as Classification[];

export const DEFAULT_FILTERS: AuditFilterState = {
  selectedClasses: [
    "UNINVENTORIED_CANDIDATE",
    "PERIPHERAL_ANOMALY",
    "CATALOGED_MATCH",
  ],
  iso3: "",
  searchQuery: "",
  minDays: 2,
  minNightRatio: 0,
  afterHeadlinesOnly: false,
};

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

## frontend/src/features/filters/FilterSidebar.tsx

```tsx
import { Download, Flame, Layers, RotateCcw, Search } from "lucide-react";
import { ThemeToggle } from "../../components/ThemeToggle";
import { ALL_CLASSIFICATIONS, CLASSIFICATION_META } from "../../config/audit";
import { buildExportUrl } from "../../services/auditApi";
import type {
  AuditFilterState,
  AuditSummary,
  Classification,
} from "../../types/audit";

interface FilterSidebarProps {
  summary: AuditSummary | null;
  filters: AuditFilterState;
  shownCount: number;
  isLoading: boolean;
  onUpdateFilter: <K extends keyof AuditFilterState>(
    key: K,
    value: AuditFilterState[K],
  ) => void;
  onToggleClassification: (cls: Classification) => void;
  onResetFilters: () => void;
}

export function FilterSidebar({
  summary,
  filters,
  shownCount,
  isLoading,
  onUpdateFilter,
  onToggleClassification,
  onResetFilters,
}: FilterSidebarProps) {
  const topCountries = summary
    ? Object.entries(summary.top_countries_uninventoried).slice(0, 6)
    : [];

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
              Classifications ({isLoading ? "..." : `${shownCount} shown`})
            </span>
          </span>
          <button
            type="button"
            className="text-action-btn"
            onClick={onResetFilters}
            title="Reset all filters"
          >
            <RotateCcw size={12} />
            <span>Reset</span>
          </button>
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

      {/* Country Filter & Hotspot Chips */}
      <section className="filter-group">
        <label htmlFor="iso3-input" className="filter-group__label">
          Country Filter (ISO3)
        </label>
        <input
          id="iso3-input"
          className="text-input"
          value={filters.iso3}
          onChange={(e) => onUpdateFilter("iso3", e.target.value)}
          placeholder="All countries (e.g. IND, IDN, CHN)"
        />
        {topCountries.length > 0 && (
          <div className="chip-grid">
            {topCountries.map(([code, count]) => {
              const active = filters.iso3.trim().toUpperCase() === code;
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() => onUpdateFilter("iso3", active ? "" : code)}
                  className={`hotspot-chip ${active ? "is-active" : ""}`}
                >
                  {code} ({count})
                </button>
              );
            })}
          </div>
        )}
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
          placeholder="e.g. CLU-000123 or refinery name"
        />
      </section>

      {/* Persistence & Nighttime Sliders */}
      <section className="filter-group">
        <label htmlFor="days-slider" className="filter-group__label">
          Min Active Days: <strong>{filters.minDays}d</strong>
        </label>
        <input
          id="days-slider"
          type="range"
          className="range-input"
          min={2}
          max={7}
          value={filters.minDays}
          onChange={(e) => onUpdateFilter("minDays", Number(e.target.value))}
        />
      </section>

      <section className="filter-group">
        <label htmlFor="night-slider" className="filter-group__label">
          Min Nighttime Ratio:{" "}
          <strong>{Math.round(filters.minNightRatio * 100)}%</strong>
        </label>
        <input
          id="night-slider"
          type="range"
          className="range-input"
          min={0}
          max={1}
          step={0.05}
          value={filters.minNightRatio}
          onChange={(e) =>
            onUpdateFilter("minNightRatio", Number(e.target.value))
          }
        />
      </section>

      {/* Evidence Package Exports */}
      <footer className="sidebar__footer">
        <a
          href={buildExportUrl("csv", filters)}
          className="export-btn"
          download
        >
          <Download size={14} />
          <span>CSV</span>
        </a>
        <a
          href={buildExportUrl("geojson", filters)}
          className="export-btn"
          download
        >
          <Download size={14} />
          <span>GeoJSON</span>
        </a>
      </footer>
    </aside>
  );
}
```

## frontend/src/features/inspector/ClusterDrawer.tsx

```tsx
import { MapPin, Mountain, X } from "lucide-react";
import { ExternalLinkBadge } from "../../components/ExternalLinkBadge";
import { MetricCard } from "../../components/MetricCard";
import { CLASSIFICATION_META } from "../../config/audit";
import type { ClusterDetail } from "../../types/audit";
import { OverpassTimeline } from "./OverpassTimeline";

interface ClusterDrawerProps {
  cluster: ClusterDetail;
  onClose: () => void;
}

export function ClusterDrawer({ cluster, onClose }: ClusterDrawerProps) {
  const classMeta = CLASSIFICATION_META[cluster.classification];
  const facilities = cluster.nearest_facilities ?? [cluster.nearest_facility];

  return (
    <aside className="inspector-drawer" aria-label="Cluster inspection details">
      <div className="inspector-drawer__top">
        <span
          className="inspector-drawer__badge"
          style={{ color: classMeta.color }}
        >
          {cluster.classification}
        </span>
        <button
          type="button"
          onClick={onClose}
          className="icon-close-btn"
          aria-label="Close cluster details"
        >
          <X size={15} />
        </button>
      </div>

      <h2 className="inspector-drawer__title">
        {cluster.cluster_id} ({cluster.iso3_country})
      </h2>
      <p className="inspector-drawer__coords">
        {cluster.lat.toFixed(5)}, {cluster.lon.toFixed(5)} &bull; Spread
        &sigma;: {cluster.spatial_spread_m}m
      </p>

      <div className="metric-grid">
        <MetricCard
          label="Priority / ATH Score"
          value={`${cluster.priority_score} / ${cluster.ath_score}`}
        />
        <MetricCard
          label="Active Days / Night %"
          value={`${cluster.distinct_days}d / ${Math.round(
            cluster.night_ratio * 100,
          )}%`}
        />
      </div>

      {/* Nearest GVP Volcano Clearance */}
      <div className="volcano-banner">
        <Mountain size={13} color="#a78bfa" />
        <span>
          Nearest GVP Volcano: <strong>{cluster.nearest_volcano.name}</strong> (
          {cluster.nearest_volcano.distance_km} km)
        </span>
      </div>

      {/* Nearest Climate TRACE Assets */}
      <section className="inspector-section">
        <div className="inspector-section__label">
          <MapPin size={12} color="#38bdf8" />
          <span>Nearest Climate TRACE Assets</span>
        </div>

        <div className="facility-list">
          {facilities.map((fac, idx) => (
            <div
              key={`${fac.source_id}-${idx}`}
              className={`facility-card ${idx === 0 ? "is-nearest" : ""}`}
            >
              <div className="facility-card__row">
                <strong className="facility-card__name">
                  {fac.source_name}
                </strong>
                <span className="facility-card__dist">
                  {fac.distance_km} km
                </span>
              </div>
              <div className="facility-card__subsector">
                {fac.sector} / {fac.subsector}
              </div>
            </div>
          ))}
        </div>
      </section>

      {/* External Satellite Verification Links */}
      <div className="verification-links">
        <ExternalLinkBadge
          href={`https://www.google.com/maps/@${cluster.lat},${cluster.lon},16z/data=!3m1!1e3`}
          label="Google Satellite"
        />
        <ExternalLinkBadge
          href={`https://www.openstreetmap.org/#map=16/${cluster.lat}/${cluster.lon}`}
          label="OpenStreetMap"
        />
        <ExternalLinkBadge
          href={`https://browser.dataspace.copernicus.eu/?zoom=15&lat=${cluster.lat}&lng=${cluster.lon}`}
          label="Sentinel-2"
        />
      </div>

      <OverpassTimeline
        detections={cluster.detections}
        detectionCount={cluster.detection_count}
        maxFrpMw={cluster.max_frp_mw}
      />
    </aside>
  );
}
```

## frontend/src/features/inspector/OverpassTimeline.tsx

```tsx
import { Radio } from "lucide-react";
import type { ClusterDetail } from "../../types/audit";

interface OverpassTimelineProps {
  detections: ClusterDetail["detections"];
  detectionCount: number;
  maxFrpMw: number;
}

export function OverpassTimeline({
  detections,
  detectionCount,
  maxFrpMw,
}: OverpassTimelineProps) {
  const safeMaxFrp = Math.max(maxFrpMw, 1);

  return (
    <section className="inspector-section">
      <div className="overpass-header">
        <span className="overpass-header__title">
          <Radio size={13} />
          <span>VIIRS Overpasses ({detectionCount})</span>
        </span>
        <span className="overpass-header__legend">
          <span className="legend-night">&#9632; Night</span>
          <span className="legend-day">&#9632; Day</span>
        </span>
      </div>

      <div className="overpass-list">
        {detections.map((d, idx) => {
          const pct = Math.min(100, Math.round((d.frp / safeMaxFrp) * 100));
          const isNight = d.daynight === "N";
          return (
            <div
              key={`${d.acq_date}-${d.acq_time}-${idx}`}
              className="overpass-row"
            >
              <div className="overpass-row__meta">
                <span>
                  {d.acq_date} {d.acq_time}Z ({d.satellite}/{d.daynight})
                </span>
                <strong>{d.frp} MW</strong>
              </div>
              <div className="overpass-bar">
                <div
                  className={`overpass-bar__fill ${
                    isNight ? "is-night" : "is-day"
                  }`}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </div>
          );
        })}
      </div>
    </section>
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
} from "../../config/audit";
import { useTheme } from "../../context/theme";
import type {
  ClusterDetail,
  ClusterFeatureCollection,
} from "../../types/audit";

interface AuditMapProps {
  featureCollection: ClusterFeatureCollection;
  activeCluster: ClusterDetail | null;
  onSelectCluster: (clusterId: string) => void;
}

const EMPTY_FC = {
  type: "FeatureCollection" as const,
  features: [],
};

export function AuditMap({
  featureCollection,
  activeCluster,
  onSelectCluster,
}: AuditMapProps) {
  const { resolvedMode, theme } = useTheme();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const initialStyleRef = useRef<string>(MAP_BASEMAPS[resolvedMode]);
  const loadedStyleModeRef = useRef<"light" | "dark">(resolvedMode);

  const latestGeoJsonRef = useRef<ClusterFeatureCollection>(featureCollection);
  const latestActiveClusterRef = useRef<ClusterDetail | null>(activeCluster);
  const latestStrokeColorRef = useRef<string>(theme.background.canvas);

  // Keep refs synchronized outside render for MapLibre style.load callbacks
  useEffect(() => {
    latestGeoJsonRef.current = featureCollection;
    latestActiveClusterRef.current = activeCluster;
    latestStrokeColorRef.current = theme.background.canvas;
  }, [featureCollection, activeCluster, theme.background.canvas]);

  const syncOverlaySources = useCallback((map: maplibregl.Map) => {
    const clusterSrc = map.getSource("clusters") as
      | maplibregl.GeoJSONSource
      | undefined;
    clusterSrc?.setData(latestGeoJsonRef.current);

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
      if (!map.getSource("clusters")) {
        map.addSource("clusters", {
          type: "geojson",
          data: latestGeoJsonRef.current,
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
            "circle-radius": [
              "interpolate",
              ["linear"],
              ["get", "distinct_days"],
              2,
              5,
              7,
              11,
            ],
            "circle-color": [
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
            ],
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

    map.addControl(new maplibregl.NavigationControl(), "bottom-right");

    map.on("style.load", () => {
      installCustomLayers(map);
    });

    map.on("mouseenter", "cluster-circles", () => {
      map.getCanvas().style.cursor = "pointer";
    });

    map.on("mouseleave", "cluster-circles", () => {
      map.getCanvas().style.cursor = "";
    });

    map.on("click", "cluster-circles", (e) => {
      const clusterId = e.features?.[0]?.properties?.cluster_id;
      if (typeof clusterId === "string" && clusterId.length > 0) {
        onSelectCluster(clusterId);
      }
    });

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, [installCustomLayers, onSelectCluster]);

  // Swap basemap style cleanly when theme mode changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || loadedStyleModeRef.current === resolvedMode) return;
    loadedStyleModeRef.current = resolvedMode;
    map.setStyle(MAP_BASEMAPS[resolvedMode]);
  }, [resolvedMode]);

  // Push updated GeoJSON features to MapLibre source
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const src = map.getSource("clusters") as
      | maplibregl.GeoJSONSource
      | undefined;
    src?.setData(featureCollection);
  }, [featureCollection]);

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
import { useTheme } from "../../context/theme";
import type { AuditSummary } from "../../types/audit";

interface MapHudProps {
  summary: AuditSummary | null;
  error: string | null;
}

export function MapHud({ summary, error }: MapHudProps) {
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
    </div>
  );
}
```

## frontend/src/hooks/useAuditData.ts

```ts
import { useCallback, useEffect, useMemo, useState } from "react";
import { DEFAULT_FILTERS } from "../config/audit";
import {
  fetchAuditSummary,
  fetchClusterCollection,
  fetchClusterDetail,
} from "../services/auditApi";
import type {
  AuditFilterState,
  AuditSummary,
  Classification,
  ClusterDetail,
  ClusterFeatureCollection,
} from "../types/audit";

const EMPTY_COLLECTION: ClusterFeatureCollection = {
  type: "FeatureCollection",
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
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [queryState, setQueryState] = useState<ClusterQueryState>({
    filterKey: "",
    featureCollection: EMPTY_COLLECTION,
    error: null,
  });
  const [activeCluster, setActiveCluster] = useState<ClusterDetail | null>(
    null,
  );

  // Debounce free-text search to avoid excessive API calls while typing
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setDebouncedSearch(filters.searchQuery);
    }, 200);
    return () => window.clearTimeout(timer);
  }, [filters.searchQuery]);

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
      selectedClasses: filters.selectedClasses,
      iso3: filters.iso3,
      searchQuery: debouncedSearch,
      minDays: filters.minDays,
      minNightRatio: filters.minNightRatio,
      afterHeadlinesOnly: filters.afterHeadlinesOnly,
    }),
    [
      filters.selectedClasses,
      filters.iso3,
      debouncedSearch,
      filters.minDays,
      filters.minNightRatio,
      filters.afterHeadlinesOnly,
    ],
  );

  const currentFilterKey = JSON.stringify(activeQueryFilters);

  // Fetch filtered GeoJSON clusters whenever active query filters change
  useEffect(() => {
    const controller = new AbortController();
    const key = JSON.stringify(activeQueryFilters);

    fetchClusterCollection(activeQueryFilters, controller.signal)
      .then((fc) => {
        setQueryState({
          filterKey: key,
          featureCollection: fc,
          error: null,
        });
      })
      .catch((err: unknown) => {
        if ((err as Error).name !== "AbortError") {
          setQueryState((prev) => ({
            ...prev,
            filterKey: key,
            error: "Unable to load thermal clusters.",
          }));
        }
      });

    return () => controller.abort();
  }, [activeQueryFilters]);

  const updateFilter = useCallback(
    <K extends keyof AuditFilterState>(key: K, value: AuditFilterState[K]) => {
      setFilters((prev) => ({ ...prev, [key]: value }));
    },
    [],
  );

  const toggleClassification = useCallback((cls: Classification) => {
    setFilters((prev) => ({
      ...prev,
      selectedClasses: prev.selectedClasses.includes(cls)
        ? prev.selectedClasses.filter((item) => item !== cls)
        : [...prev.selectedClasses, cls],
    }));
  }, []);

  const resetFilters = useCallback(() => {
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

  return {
    summary,
    filters,
    featureCollection: queryState.featureCollection,
    activeCluster,
    isLoadingClusters: queryState.filterKey !== currentFilterKey,
    error: queryState.error ?? summaryError,
    updateFilter,
    toggleClassification,
    resetFilters,
    selectClusterById,
    clearActiveCluster,
  };
}
```

## frontend/src/services/auditApi.ts

```ts
import { API_BASE } from "../config/audit";
import type {
  AuditFilterState,
  AuditSummary,
  ClusterDetail,
  ClusterFeatureCollection,
} from "../types/audit";

function buildFilterSearchParams(
  filters: AuditFilterState,
  includeQueryControls: boolean,
): URLSearchParams {
  const params = new URLSearchParams({
    classification: filters.selectedClasses.join(","),
    min_days: String(filters.minDays),
    min_night_ratio: String(filters.minNightRatio),
    after_headlines_only: String(filters.afterHeadlinesOnly),
  });

  if (filters.iso3.trim()) {
    params.set("iso3", filters.iso3.trim().toUpperCase());
  }

  if (includeQueryControls) {
    params.set(
      "sort_by",
      filters.afterHeadlinesOnly ? "ath_score" : "priority_score",
    );
    params.set("limit", "1000");

    if (filters.searchQuery.trim()) {
      params.set("search", filters.searchQuery.trim());
    }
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
  signal?: AbortSignal,
): Promise<ClusterFeatureCollection> {
  const params = buildFilterSearchParams(filters, true);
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

export function buildExportUrl(
  format: "csv" | "geojson",
  filters: AuditFilterState,
): string {
  const params = buildFilterSearchParams(filters, false);
  return `${API_BASE}/api/export.${format}?${params.toString()}`;
}
```

## frontend/src/types/audit.ts

```ts
export type Classification =
  | "UNINVENTORIED_CANDIDATE"
  | "PERIPHERAL_ANOMALY"
  | "CATALOGED_MATCH"
  | "VOLCANIC_ACTIVITY";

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
  features: ClusterFeature[];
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
  top_countries_uninventoried: Record<string, number>;
  date_range_utc: {
    start: string;
    end: string;
  };
}

export interface AuditFilterState {
  selectedClasses: Classification[];
  iso3: string;
  searchQuery: string;
  minDays: number;
  minNightRatio: number;
  afterHeadlinesOnly: boolean;
}
```
