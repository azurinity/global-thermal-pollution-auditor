# SPEC.md — Global Uninventoried Thermal Pollution Auditor

**Project:** Global Uninventoried Thermal Pollution Auditor (GUTPA)  
**Competition:** Blind Spot Hackathon (by Non-Trivial) — *Hidden Pollution* ("Real emission sources missing from inventories")  
**Kickoff Phrase:** *"After the Headlines"*  
**Status:** Finalized & Empirically Validated on Global 7-Day VIIRS + Climate TRACE v5.13.0 Data

---

## 1. System Purpose & Core Blind Spot

Global greenhouse gas and air-quality registries (such as Climate TRACE) track major registered industrial complexes, whereas near-real-time satellite fire alerts (such as NASA FIRMS) treat every thermal anomaly as a wildfire without separating stationary multi-day industrial heat from moving fire fronts. Thousands of small-to-medium brick and lime kilns, unlicensed smelters, off-grid waste incinerators, and undocumented gas flares operate outside official registries.

This system ingests global 375m satellite thermal detections, clusters them into multi-day stationary hotspots, excludes natural Holocene volcanoes and cataloged industrial assets, ranks uninventoried emitters by persistence and nocturnal steadiness (*"After the Headlines"*), and serves both an interactive WebGL map explorer and downloadable GeoJSON/CSV evidence packages.

---

## 2. Repository & Runtime Architecture

```text
global-thermal-pollution-auditor/
├── apps/
│   ├── backend/
│   │   ├── app/
│   │   │   ├── __init__.py
│   │   │   ├── config.py                       # Canonical paths, spatial radii & DBSCAN constants
│   │   │   └── main.py                         # FastAPI REST, spatial overlay & GeoJSON/CSV API
│   │   ├── pipeline/
│   │   │   ├── __init__.py
│   │   │   ├── build_reference_index.py        # Climate TRACE & GVP Volcano Parquet compiler
│   │   │   └── cluster_hotspots.py             # Haversine DBSCAN, 3D cKDTree join & scoring engine
│   │   └── requirements.txt
│   └── frontend/
│       ├── src/
│       │   ├── components/                     # Reusable UI primitives (Accordion, Button, Sliders,
│       │   │                                   # Badges, Skeletons, AlertBanner, ThemeToggle)
│       │   ├── config/
│       │   │   └── audit.ts                    # Classifications, sectors, presets, basemaps, defaults
│       │   ├── context/
│       │   │   ├── theme/                      # ThemeProvider & useTheme (light / dark / system)
│       │   │   └── toast/                      # ToastProvider & useToast notification system
│       │   ├── features/
│       │   │   ├── filters/FilterSidebar.tsx   # Collapsible sidebar, presets, multi-metric filters
│       │   │   ├── inspector/
│       │   │   │   ├── ClusterDrawer.tsx       # Enriched cluster telemetry, clearances & brief copy
│       │   │   │   └── OverpassTimeline.tsx    # Interactive Day/Night FRP bar chart (N20/N21)
│       │   │   └── map/
│       │   │       ├── AuditMap.tsx            # MapLibre GL WebGL layers, overlays, heatmap & ring
│       │   │       └── MapHud.tsx              # Floating telemetry HUD bar & dynamic legend
│       │   ├── hooks/
│       │   │   └── useAuditData.ts             # Debounced API sync, AbortController & active cluster
│       │   ├── services/
│       │   │   └── auditApi.ts                 # Typed FastAPI fetchers & export URL builders
│       │   ├── theme/                          # Light/dark token palettes & DOM CSS variable applier
│       │   ├── types/
│       │   │   └── audit.ts                    # Shared TypeScript interfaces for GeoJSON & API state
│       │   ├── utils/
│       │   │   └── clusterFilter.ts            # Export URL query builder & client helpers
│       │   ├── App.tsx                         # Top-level layout & keyboard shortcuts (/, Ctrl+K, Esc)
│       │   ├── App.css                         # Semantic layout & component styles
│       │   ├── index.css                       # Root CSS tokens & viewport reset
│       │   └── main.tsx                        # React 19 root mount
│       ├── index.html
│       ├── package.json
│       ├── tsconfig.json
│       ├── tsconfig.app.json
│       ├── tsconfig.node.json
│       └── vite.config.ts
├── data/
│   ├── raw/
│   │   ├── climatetrace/DATA/emissions_co2e_100yr_v5_13_0.csv
│   │   ├── firms/{J1,J2}_VIIRS_C2_Global_{7d,48h}.csv
│   │   └── volcanoes/GVP_Volcano_List_Holocene_202612120332.xls
│   └── processed/
│       ├── global_sources.parquet              # 155,448 deduplicated Climate TRACE facilities
│       ├── global_volcanoes.parquet            # 1,209 Smithsonian GVP Holocene volcanoes
│       ├── audit_clusters.geojson              # 16,103 persistent thermal cluster features
│       └── audit_clusters.json                 # Summary telemetry + per-cluster overpass details
├── LICENSE
├── README.md
├── SPEC.md
├── CONTRACTS.md
├── architecture-and-quickstart.md
└── declarations.md
```

---

## 3. Data Ingestion & Reference Index Compilation (`build_reference_index.py`)

1. **Smithsonian Global Volcanism Program (GVP) Holocene Catalog:**
   * Reads `data/raw/volcanoes/GVP_Volcano_List_Holocene_202612120332.xls` (SpreadsheetML XML format).
   * Sanitizes unescaped `<` characters inside `<Data>` elements prior to `xml.etree.ElementTree` parsing.
   * Outputs **1,209** Holocene volcanic centers with WGS84 coordinates to `data/processed/global_volcanoes.parquet`.

2. **Climate TRACE Emissions Inventory (v5.13.0, CC BY 4.0):**
   * Streams `data/raw/climatetrace/DATA/emissions_co2e_100yr_v5_13_0.csv` in `250,000`-row chunks to keep memory usage bounded.
   * Retains only the five stationary thermal sectors: `power`, `manufacturing`, `fossil-fuel-operations`, `waste`, and `mineral-extraction`.
   * Excludes county/regional centroid aggregates (`*-gadm-0-1-2` subsectors and row-level GADM administrative records) so administrative centroids do not create false facility matches.
   * Deduplicates by `source_id` (aggregating the latest 12 populated monthly `emissions_quantity` values into `annual_co2e_tonnes`), producing **155,448** point-source facilities in `data/processed/global_sources.parquet`.

---

## 4. Spatiotemporal Clustering, Spatial Join & Scoring (`cluster_hotspots.py`)

1. **NASA FIRMS VIIRS 375m Ingestion:**
   * Concatenates NOAA-20 (`J1_VIIRS_C2_Global_7d.csv`) and NOAA-21 (`J2_VIIRS_C2_Global_7d.csv`) global feeds (**643,285** raw rows) and filters to nominal (`"n"`) and high (`"h"`) confidence detections (**580,209** detections).

2. **Haversine DBSCAN & Persistence Filter:**
   * Clusters detections in spherical coordinates using `sklearn.cluster.DBSCAN(eps=0.50 / 6371.0, min_samples=3, metric="haversine", algorithm="ball_tree")`.
   * Enforces multi-day persistence (`distinct_days >= 2`), yielding **16,103** stationary thermal clusters.

3. **Antimeridian-Safe Spherical Feature Extraction:**
   * Computes 3D unit-sphere FRP-weighted cluster centroids projected back to WGS84 `(lat, lon)`, preventing coordinate distortion across the $`\pm 180^\circ`$ antimeridian.
   * Computes `distinct_days` ($`D_i`$), `detection_count` ($`N_i`$), nighttime burn ratio ($`f_{\mathrm{night}}`$), `mean_frp_mw` ($`\overline{\mathrm{FRP}_i}`$), `max_frp_mw`, and antimeridian-safe RMS spatial spread (`spatial_spread_m`, $`\sigma_r`$).

4. **3D Unit-Sphere Spatial Join & Country Attribution:**
   * Builds `scipy.spatial.cKDTree` indexes over 3D unit-sphere coordinates for both `global_volcanoes.parquet` and `global_sources.parquet`, converting chord distance $`c`$ to great-circle surface distance $`d = 2 R_\oplus \arcsin(\min(1.0, c / 2))`$ ($`R_\oplus = 6371.0\text{ km}`$).
   * Records the nearest volcano (`nearest_volcano`) and top-3 nearest Climate TRACE facilities (`nearest_facilities` + `nearest_facility`).
   * Performs offline reverse geocoding (`reverse_geocoder`, `mode=1`) mapped through a 249-territory ISO-3166 alpha-2 to alpha-3 lookup table (`iso3_country`).

5. **Four-Tier Audit Classification:**
   * `VOLCANIC_ACTIVITY` (**26**): $`d_{\mathrm{volcano}} \le 5.0\text{ km}`$
   * `CATALOGED_MATCH` (**1,238**): $`d_{\mathrm{volcano}} > 5.0\text{ km}`$ and $`d_{\mathrm{facility}} \le 1.5\text{ km}`$
   * `PERIPHERAL_ANOMALY` (**505**): $`d_{\mathrm{volcano}} > 5.0\text{ km}`$ and $`1.5\text{ km} < d_{\mathrm{facility}} \le 5.0\text{ km}`$
   * `UNINVENTORIED_CANDIDATE` (**14,334**): $`d_{\mathrm{volcano}} > 5.0\text{ km}`$ and $`d_{\mathrm{facility}} > 5.0\text{ km}`$

6. **Blind-Spot & *"After the Headlines"* Scoring:**
   * **Blind-Spot Priority Score** ($`0`$ for volcanic clusters):

     ```math
     \mathrm{Score}_i = D_i \cdot \ln\!\left(1 + \overline{\mathrm{FRP}_i}\right) \cdot \left(1 + f_{\mathrm{night}}\right)
     ```

   * **After the Headlines Chronic Score (`ath_score`):**

      ```math
      \begin{aligned}
      \mathrm{ATH\_Score}_i &= \mathrm{Score}_i \cdot \left(1 + \frac{1}{1 + \sigma_r / 100}\right) \\
      &\quad \cdot \min\!\left(1.5,\; \frac{\overline{\mathrm{FRP}_i}}{\max(\max(\mathrm{FRP}_i), 1.0)} + 0.5\right)
      \end{aligned}
      ```

   * **`after_the_headlines_chronic` Flag (1,763 clusters):** `true` when `classification` is `UNINVENTORIED_CANDIDATE` or `PERIPHERAL_ANOMALY`, $`D_i \ge 3`$, $`f_{\mathrm{night}} \ge 0.35`$, and $`\sigma_r \le 250.0\text{ m}`$.

---

## 5. FastAPI Service & Interactive WebGL Explorer

1. **Backend API (`apps/backend/app/main.py`):**
   * Exposes `/api/health` for deployment readiness checks and caches precomputed datasets in memory via `@lru_cache(maxsize=1)`.
   * Derives exact UTC timestamps (`last_seen_ts_utc`) for sub-day `recency_hours` filtering (`24h`, `48h`, `72h`).
   * Normalizes unwrapped MapLibre viewport `bbox` strings and handles antimeridian-crossing bounding boxes (`min_lon > max_lon`).
   * Shares one canonical `ClusterFilterParams` dependency (24 filter/sort parameters) across `/api/clusters`, `/api/export.geojson`, and `/api/export.csv` (21 columns).
   * Serves viewport-bounded reference catalogs (`/api/facilities`, `/api/volcanoes`) with `regex=False` safe substring search.

2. **Frontend Explorer (`apps/frontend/src/`):**
   * Built with React 19, TypeScript, Vite, Lucide icons, and MapLibre GL JS v5+ over CARTO Dark Matter and CARTO Positron vector basemaps.
   * Features a collapsible sidebar (`map.resize()` synchronized), 5 investigative presets, 5 regional presets, multi-country ISO3 filtering, latitude band & buffered custom latitude bounds, physical/thermal/clearance sliders, 9 ranking modes, 5 dynamic size encodings, 5 dynamic color encodings, optional FRP heatmap overlay, facility/volcano reference layers, active cluster selection ring, nearest-facility vector link, `AbortController`-guarded inspection drawer, interactive VIIRS overpass timeline, keyboard shortcuts (`/` or `Ctrl+K` to search, `Escape` to close drawer), and one-click clipboard copy for coordinates and formatted evidence briefs.

---

## 6. Known Technical & Domain Limitations

1. **375m Spatial Resolution:** Each VIIRS pixel spans ~375m × 375m at nadir; flagged coordinates identify a persistent physical heat anomaly requiring high-resolution optical imagery (Google Satellite / Sentinel-2) or field inspection to establish facility ownership.
2. **Recurring Agricultural & Savanna Burning:** Multi-day crop-residue or savanna fires on fixed plots in dry-season belts (e.g., `SSD`, `CAF`, `AUS`, `BRA`, `NGA`) can pass `distinct_days >= 2`; nighttime ratio ($`f_{\mathrm{night}}`$) and spatial spread ($`\sigma_r \le 250\text{ m}`$) suppress daytime-only burns but do not eliminate all biomass fires.
3. **High-Latitude Winter Solar Zenith Angle:** Above ~60°N during December winter solstice conditions, low solar elevation causes VIIRS to flag afternoon overpasses as `"N"`, elevating `night_ratio` for Arctic oil/gas flaring clusters.
4. **Tropical Cloud Occlusion & Offshore Rigs:** Thick equatorial cloud cover lowers observed `distinct_days`, and uncataloged offshore rigs appear alongside onshore candidates without an Exclusive Economic Zone (EEZ) coastline mask.
5. **Afternoon/Overnight Overpass Sampling:** NOAA-20 and NOAA-21 VIIRS sensors sample around ~1:30 PM and ~1:30 AM local solar time, suppressing morning-only agricultural clutter while potentially under-sampling facilities operating solely during morning shifts.
6. **Prioritization Heuristics vs. Physical Emission Rates:** `priority_score` and `ath_score` rank spatiotemporal persistence and compactness for human review; they are not calibrated measurements of $`\mathrm{CO_2e}`$ tonnage or $`\mathrm{PM_{2.5}}`$ concentration.