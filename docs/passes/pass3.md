# Project Context & Handoff: Global Uninventoried Thermal Pollution Auditor (GUTPA)

## 1. Project Identity, Competition Context & Kickoff Phrase
* **Competition & Track:** Built for the **Blind Spot Hackathon (by Non-Trivial)** under the **Hidden Pollution** target zone (*"Real emission sources missing from inventories"*).
* **Submission Deadline:** Monday, Dec 14, 2026 at 01:00 WIB (target submission buffer: 00:30 WIB).
* **Core Problem (The Blind Spot):** Global greenhouse gas inventories (such as Climate TRACE) track major registered industrial facilities, while near-real-time satellite fire trackers (such as NASA FIRMS) treat every thermal anomaly as a wildfire without separating stationary multi-day industrial heat from moving fire fronts. Thousands of small-to-medium industrial kilns (brick, lime, charcoal), unlicensed smelters, off-grid waste incinerators, and undocumented gas flares operate outside official registries.
* **System Solution:** A reproducible spatial-auditing pipeline, FastAPI REST/GeoJSON service, and interactive WebGL map explorer that ingests global 375m satellite thermal detections, clusters them into multi-day stationary hotspots, filters out natural Holocene volcanoes and cataloged industrial assets, ranks uninventoried stationary emitters, and exports verifiable GeoJSON/CSV evidence packages.
* **Kickoff Phrase Integration (*"After the Headlines"*):** Media coverage and wildfire dashboards spike around sudden, massive blazes and move on once the smoke clears—leaving **chronic, stationary, mid-intensity industrial emitters** burning night after night *after the headlines fade*. This is encoded directly into the mathematical scoring engine, API, and UI:
  * **`ath_score` (*After the Headlines* Chronic Score):** Modulates the base Blind-Spot Priority Score ($\text{Score}_i = D_i \cdot \ln(1 + \overline{\text{FRP}}_i) \cdot (1 + f_{\text{night}})$) to reward tight point-source spatial compactness ($\sigma_r$) and steady radiant output over erratic wildfire spikes:
    $$\text{ATH\_Score}_i = \text{Score}_i \cdot \left(1 + \frac{1}{1 + \sigma_r / 100}\right) \cdot \min\left(1.5,\; \frac{\overline{\text{FRP}}_i}{\max(\max\text{FRP}_i, 1.0)} + 0.5\right)$$
  * **`after_the_headlines_chronic` Flag:** Isolates `UNINVENTORIED_CANDIDATE` or `PERIPHERAL_ANOMALY` clusters active across $D_i \ge 3$ distinct days, with nighttime burn ratio $f_{\text{night}} \ge 0.35$ and spatial spread $\sigma_r \le 250\text{ m}$.
  * **Interactive UI Lens & Presets:** Dedicated *"After the Headlines"* Lens toggle and one-click investigative presets (`?after_headlines_only=true&sort_by=ath_score`) isolating chronic nocturnal point-source emitters.

---

## 2. Repository Structure & Tech Stack

```text
global-thermal-pollution-auditor/
├── apps/
│   ├── backend/
│   │   ├── app/
│   │   │   ├── config.py                 # Canonical paths, spatial radii, DBSCAN & Earth constants
│   │   │   └── main.py                   # FastAPI REST, GeoJSON, reference overlay & CSV/GeoJSON export API
│   │   ├── pipeline/
│   │   │   ├── build_reference_index.py  # Climate TRACE & Smithsonian GVP Volcano Parquet compiler
│   │   │   └── cluster_hotspots.py       # Haversine DBSCAN, 3D cKDTree join, scoring & serialization
│   │   └── requirements.txt
│   └── frontend/
│       ├── src/
│       │   ├── components/               # Reusable UI primitives (e.g., ThemeToggle)
│       │   ├── config/audit.ts           # Classification metadata, sector metadata, basemaps, presets
│       │   ├── context/theme/            # ThemeProvider & useTheme context (light / dark / system)
│       │   ├── features/
│       │   │   ├── filters/FilterSidebar.tsx       # Presets, thermal/spatial filters, overlays, exports
│       │   │   ├── inspector/ClusterDrawer.tsx     # Enriched cluster details, clearances, satellite links
│       │   │   ├── inspector/OverpassTimeline.tsx  # Day/Night FRP bar chart with N20/N21 provenance
│       │   │   ├── map/AuditMap.tsx                # MapLibre GL WebGL layers, overlays, heatmap, popups
│       │   │   └── map/MapHud.tsx                  # Live global telemetry HUD bar & dynamic legend
│       │   ├── hooks/useAuditData.ts     # Debounced queries, AbortController, bbox viewport sync
│       │   ├── services/auditApi.ts      # Typed FastAPI fetchers & export URL builders
│       │   ├── theme/                    # Typed light/dark palettes & DOM CSS variable applier
│       │   ├── types/audit.ts            # Shared TypeScript interfaces for GeoJSON, details & summary
│       │   ├── utils/                    # Client-side filter/sort & export helpers
│       │   ├── App.tsx                   # Top-level layout composition
│       │   ├── App.css                   # Theme-driven CSS custom properties & component styles
│       │   └── main.tsx                  # React 19 root mount
│       └── vite.config.ts
├── data/
│   ├── raw/
│   │   ├── climatetrace/DATA/emissions_co2e_100yr_v5_13_0.csv
│   │   ├── firms/{J1,J2}_VIIRS_C2_Global_{7d,48h}.csv
│   │   └── volcanoes/GVP_Volcano_List_Holocene_202612120332.xls
│   └── processed/
│       ├── global_sources.parquet        # 155,448 deduplicated Climate TRACE facilities
│       ├── global_volcanoes.parquet      # 1,209 Smithsonian GVP Holocene volcanoes
│       ├── audit_clusters.geojson        # 16,103 persistent thermal cluster features
│       └── audit_clusters.json           # Summary telemetry + per-cluster overpass details
├── SPEC.md
├── CONTRACTS.md
└── README.md

```

* **Backend & Geospatial Pipeline (`apps/backend`, Python 3.11+ in `.venv`):**
* `pandas`, `numpy`, `pyarrow` (chunked CSV ingestion and columnar `.parquet` indexes)
* `scikit-learn` (`DBSCAN` with `metric="haversine"` and `algorithm="ball_tree"`)
* `scipy` (`scipy.spatial.cKDTree` for 3D unit-sphere chord-to-surface-km nearest-neighbor queries)
* `reverse_geocoder` (`mode=1` single-process KDTree lookup + full global ISO2-to-ISO3 country attribution)
* `fastapi`, `uvicorn` (`@lru_cache(maxsize=1)` cached datasets, REST + GeoJSON/CSV streaming endpoints with CORS)
* `xml.etree.ElementTree` (SpreadsheetML XML sanitizer/parser for Smithsonian volcano `.xls` data)


* **Frontend Explorer (`apps/frontend`, Node.js / `pnpm` / Vite v8.4.2):**
* `react` (React 19), `typescript`, `vite` (`@vitejs/plugin-react`)
* `maplibre-gl` (WebGL vector/circle/heatmap renderer over CARTO Dark Matter & CARTO Positron basemaps)
* `lucide-react` (UI icons)



---

## 3. Data Pipeline & Empirical Global Audit Results (7-Day VIIRS Window)

### Step 1: Reference Index Compilation (`py -m pipeline.build_reference_index`)

* **Smithsonian GVP Holocene Volcanoes (`GVP_Volcano_List_Holocene_202612120332.xls`):** Parsed into **1,209** Holocene volcanic centers (`data/processed/global_volcanoes.parquet`).
* **Climate TRACE Inventory v5.13.0 (`emissions_co2e_100yr_v5_13_0.csv`):** Streamed in 250,000-row chunks across 5 stationary thermal sectors (`power`, `manufacturing`, `fossil-fuel-operations`, `waste`, `mineral-extraction`), excluding GADM county-centroid subsectors (`*-gadm-0-1-2`) and deduplicating by `source_id` (summing the latest 12 populated months) into **155,448** point-source facilities (`data/processed/global_sources.parquet`).

### Step 2: Global Spatiotemporal Clustering & Spatial Audit (`py -m pipeline.cluster_hotspots`)

* **VIIRS Ingestion (Post-2026 Constellation Policy):** Concatenated NOAA-20 (`J1_VIIRS_C2_Global_7d.csv`) and NOAA-21 (`J2_VIIRS_C2_Global_7d.csv`) 375m feeds (**643,285** raw rows) and retained **580,209** nominal/high-confidence detections.
* **DBSCAN & Multi-Day Persistence Filter:** Clustered via Haversine DBSCAN ($\epsilon = 0.5\text{ km}$, $\text{min\_samples} = 3$) and filtered to multi-day persistence ($D_i \ge 2$ unique UTC dates), yielding **16,103** persistent thermal clusters (`audit_clusters.geojson` & `audit_clusters.json`).
* **Classification Rules & Verified Global Counts:**
* `UNINVENTORIED_CANDIDATE` ($d_{\text{volcano}} > 5.0\text{ km}$ and $d_{\text{facility}} > 5.0\text{ km}$): **14,334** clusters
* `CATALOGED_MATCH` ($d_{\text{volcano}} > 5.0\text{ km}$ and $d_{\text{facility}} \le 1.5\text{ km}$): **1,238** clusters
* `PERIPHERAL_ANOMALY` ($d_{\text{volcano}} > 5.0\text{ km}$ and $1.5\text{ km} < d_{\text{facility}} \le 5.0\text{ km}$): **505** clusters
* `VOLCANIC_ACTIVITY` ($d_{\text{volcano}} \le 5.0\text{ km}$): **26** clusters
* **"After the Headlines" Chronic Emitters** (`after_the_headlines_chronic == true`): **1,763** clusters


* **Top Countries by Uninventoried Candidates:** `SSD` (2,784), `CAF` (1,880), `AUS` (1,545), `BRA` (1,059), `NGA` (929), `GHA` (594), `ETH` (519), `IND` (459), `TCD` (394), `CMR` (333), `USA` (305), `CIV` (200), `GIN` (199), `IDN` (168), `BFA` (161).
* **Representative Verified Mid-Latitude Case Studies (`|lat| < 55°`):**
* `CLU-002792` (`IRQ`, `34.8962°N, 43.8051°E`): 8 active days, 67.6% nighttime passes, 21.43 MW mean FRP (`ATH = 51.12`), **27.18 km** from nearest Climate TRACE facility in Iraq's Baiji/Saladin corridor.
* `CLU-001131` (`LBY`, `28.8915°N, 20.9605°E`): 8 active days, 82.1% nighttime passes, 10.94 MW mean FRP (`ATH = 47.21`), **69.90 km** from AGOCO Sarir Refinery.
* `CLU-000105` (`DZA`, `32.1359°N, 6.4693°E`): 8 active days, 100% nighttime passes, 7.04 MW mean FRP (`ATH = 46.16`), **53.52 km** from Hassi Berkine South Gas Power Station.
* `CLU-004658` (`MNG`, `45.7547°N, 115.7238°E`): 7 active days, 100% nighttime passes, 5.81 MW mean FRP (`ATH = 45.43`), **95.33 km** from nearest cataloged resource in eastern Mongolia.
* `CLU-001085` (`SAU`, `25.4252°N, 49.2445°E`): 7 active days, 86.1% nighttime passes, 21.49 MW mean FRP (`ATH = 44.12`), **24.28 km** from Faras Power Plant.



---

## 4. Implemented Full-Stack Features (Completed Through Phase 3)

### Backend FastAPI Service (`http://127.0.0.1:8000`)

* **`GET /api/summary`:** Returns global detection totals, persistent cluster counts, classification breakdown, *"After the Headlines"* chronic count, dual-satellite (`N20 + N21`) confirmed count, top uninventoried countries, and UTC date window.
* **`GET /api/clusters`:** Full server-side filtering and ranking across all **16,103** clusters, supporting `bbox` viewport bounds, `classification`, comma-separated `iso3` codes, `min_days`/`max_days`, `min_night_ratio`/`max_night_ratio`, `min_frp`/`max_frp`, `min_steadiness`, `max_spread_m`, `min_detections`, `min_facility_km`/`max_facility_km`, `min_volcano_km`, `sectors`, `min_lat`/`max_lat`, `recency_hours`, `dual_satellite_only`, `after_headlines_only`, `search`, 9 `sort_by` modes, and `limit` up to 5,000 (or `0` for all matching), returning `total_matched` and `returned_count`.
* **`GET /api/clusters/{cluster_id}`:** Returns full single-cluster payload with top-3 nearest Climate TRACE facilities (including `annual_co2e_tonnes`), nearest GVP volcano clearance, and timestamped VIIRS overpass records (`N20` / `N21`).
* **`GET /api/facilities` & `GET /api/volcanoes`:** Viewport (`bbox`)-filtered GeoJSON FeatureCollections serving cached Climate TRACE facilities (155,448) and Smithsonian GVP volcanoes (1,209) as toggleable map overlays.
* **`GET /api/export.csv` & `GET /api/export.geojson`:** Streaming downloads matching all active filter parameters.

### Interactive WebGL Explorer (`http://localhost:5173/`)

* **Global Telemetry HUD & Dynamic Legend (`MapHud.tsx`):** Displays global detection/cluster counts, *"After the Headlines"* count, matched vs. rendered counts, `Global Top-N` vs. `Viewport (bbox)` mode pill, clickable top-country ISO3 hotspot chips, and a live legend adapting to active color encodings and reference layers.
* **Modular Filter Sidebar (`FilterSidebar.tsx`):**
* **One-Click Investigative Presets:** *"After the Headlines"* Industrial, Brick / Lime Kilns, Undocumented Gas Flares, Peripheral Facility Expansions, and Newly Emerged (48h).
* **Kickoff Phrase & Classification Filters:** *"After the Headlines"* Lens toggle and classification checkboxes with global totals.
* **Physical & Thermal Signature Controls:** Active Days dual-range (2–8d), Spatial Compactness max slider (10–500 m), Mean FRP range, Thermal Steadiness Ratio ($\overline{\text{FRP}} / \max\text{FRP}$), Min Detection Count, Diurnal Burn Profile chips + Nighttime Ratio range (0–100%), and **Dual-Satellite Confirmed (`N20 + N21`)** toggle.
* **Geography, Viewport & Clearance Controls:** Multi-country ISO3 tag input + Regional presets, Latitude Band filter (All, Non-Polar `|lat| < 55°`, Exclude Arctic `> 60°N`, custom min/max), **Load Clusters in Current Viewport (`bbox`)** toggle, Inventory Clearance distance range, Nearest Facility Sector multi-select, and Volcano Buffer slider.
* **Ranking, Reference Overlays & Exports:** 9 sort modes, Recency pills (24h / 48h / 72h / 7d), Display Cap selector, dynamic circle Size & Color metric selectors, Density Heatmap toggle, **Climate TRACE Facilities** & **GVP Volcanoes** overlay toggles, and CSV/GeoJSON export buttons.


* **WebGL Map Canvas & Enriched Inspection Drawer (`AuditMap.tsx`, `ClusterDrawer.tsx`, `OverpassTimeline.tsx`):**
* **Theme Switching (`ThemeToggle.tsx`):** Light / Dark / System theme engine syncing CSS variables and CARTO Dark Matter / CARTO Positron basemaps with automatic WebGL layer re-hydration.
* **Cluster Inspection & Verification:** Clicking any cluster flies to the site, draws a dashed cyan vector connector to a target marker on the nearest Climate TRACE facility, displays `priority_score` and `ath_score` cards, `N20 + N21 Confirmed` and `Active <= 48h` badges, a physical thermal-signature diagnostic summary, nearest volcano clearance, top-3 nearest Climate TRACE facilities, a Day/Night FRP overpass bar chart with sensor provenance, and one-click external links (**Google Satellite**, **OpenStreetMap**, **Copernicus Sentinel-2 Browser**).



---

## 5. Key Engineering Issues Resolved

1. **VIIRS Confidence Normalization (`cluster_hotspots.py`):** Expanded confidence filtering to match `"n"`, `"h"`, `"nominal"`, `"high"`, and numeric values $\ge 50$, recovering all 580,209 valid detections.
2. **Windows Geocoding Process Mode (`cluster_hotspots.py`):** Switched `reverse_geocoder.search(..., mode=1)` to eliminate Windows PowerShell multiprocessing spawn overhead and added complete global ISO2-to-ISO3 country mapping.
3. **Vite 8 + MapLibre GL ESM & Worker Compatibility (`vite.config.ts` & `AuditMap.tsx`):** Configured `optimizeDeps: { exclude: ["maplibre-gl"] }`, namespace ESM import (`import * as maplibregl from "maplibre-gl"`), and `style.load` source/layer re-hydration across basemap switches.
4. **React 19 Strict ESLint Compliance:** Eliminated synchronous `setState` inside `useEffect`, extracted non-component theme DOM helpers into `theme/applyTheme.ts`, and stabilized map ref lifecycles for zero ESLint errors/warnings.

---

## 6. Current State & Phase 4 (Final Pre-Submission Checklist)

* **Current State:** All backend pipelines, processed Parquet/GeoJSON/JSON datasets (`16,103` clusters), FastAPI endpoints (`:8000`), and modularized Phase 1–3 React/TypeScript frontend components (`:5173`) are implemented. **No further application code editing is required** unless a final verification check uncovers a bug.
* **Remaining Phase 4 Actions (Before Mon 14 Dec 2026, 01:00 WIB):**
1. **Final Lint & Build Check:** Run `pnpm lint` and `pnpm build` in `apps/frontend` to confirm 0 errors/warnings.
2. **Documentation Sync:** Ensure `README.md` (with required rubric sections **01. Importance**, **02. Neglectedness**, **03. Tractability**, **Kickoff Phrase Integration**, **Honesty & Known Limitations**, and **Declarations**), `SPEC.md`, and `CONTRACTS.md` are up to date with Phase 1–3 features and committed with full, unsquashed `git` history.
3. **Record 2–3 Minute Demo Video:** Capture a live walkthrough on real data showing global filtering, the *"After the Headlines"* lens, reference catalog overlays, cluster inspection + Google Satellite/Sentinel-2 verification, GeoJSON/CSV export, and a spoken overview of existing tools and neglectedness.

