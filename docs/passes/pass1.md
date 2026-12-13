## Project Context & Progression Status: Global Uninventoried Thermal Pollution Auditor

### 1. Project Identity, Competition Context & Kickoff Phrase

* **Competition & Track:** Built for the **Blind Spot Hackathon (by Non-Trivial)** under the **Hidden Pollution** target zone (*"Real emission sources missing from inventories"*).
* **Core Problem:** Global greenhouse gas inventories (such as Climate TRACE) track major registered industrial facilities, while near-real-time satellite fire trackers (such as NASA FIRMS) treat every thermal anomaly as a wildfire without separating stationary multi-day industrial heat from moving fire fronts. Thousands of small-to-medium industrial kilns (brick, lime, charcoal), unlicensed smelters, off-grid waste incinerators, and undocumented gas flares operate outside official registries.
* **System Solution:** A reproducible spatial-auditing pipeline, FastAPI REST/GeoJSON service, and interactive WebGL map explorer that clusters global satellite thermal detections, filters out natural volcanoes and cataloged industrial assets, ranks uninventoried stationary emitters, and exports verifiable GeoJSON/CSV evidence packages.
* **Kickoff Phrase Integration (*"After the Headlines"*):** Media coverage and fire dashboards spike around massive, short-lived wildfires and move on once the smoke clears—leaving chronic, stationary, mid-intensity industrial polluters burning night after night *after the headlines fade*. This is encoded directly into the pipeline and UI via:
* **`ath_score` (*After the Headlines* Chronic Score):** Modulates the base Blind-Spot Priority Score ($\text{Score}_i = D_i \cdot \ln(1 + \overline{\text{FRP}}_i) \cdot (1 + f_{\text{night}})$) to reward tight point-source spatial compactness ($\sigma_r$) and steady radiant power over erratic wildfire spikes:

$$\text{ATH\_Score}_i = \text{Score}_i \cdot \left(1 + \frac{1}{1 + \sigma_r / 100}\right) \cdot \min\left(1.5,\; \frac{\overline{\text{FRP}}_i}{\max(\max\text{FRP}_i, 1.0)} + 0.5\right)$$


* **`after_the_headlines_chronic` Flag:** Boolean flag isolating `UNINVENTORIED_CANDIDATE` or `PERIPHERAL_ANOMALY` clusters active across $D_i \ge 3$ distinct days, with nighttime burn ratio $f_{\text{night}} \ge 0.35$ and spatial spread $\sigma_r \le 250\text{ m}$.
* **UI Filter Lens:** Sidebar toggle (`?after_headlines_only=true&sort_by=ath_score`) isolating chronic nocturnal point-source emitters.





---

### 2. Repository Structure & Tech Stack

```text
global-thermal-pollution-auditor/
├── apps/
│   ├── backend/
│   │   ├── app/
│   │   │   ├── config.py         # Paths, spatial radii, DBSCAN & Earth radius constants
│   │   │   └── main.py           # FastAPI endpoints (/summary, /clusters, /export.*)
│   │   ├── pipeline/
│   │   │   ├── build_reference_index.py  # Climate TRACE & GVP Volcano Parquet compiler
│   │   │   └── cluster_hotspots.py       # Haversine DBSCAN, cKDTree join, scoring, GeoJSON/JSON
│   │   └── requirements.txt
│   └── frontend/
│       ├── src/
│       │   ├── types/audit.ts    # TypeScript interfaces for GeoJSON features, details & summary
│       │   ├── App.tsx           # MapLibre GL WebGL explorer, filters, HUD & inspection drawer
│       │   ├── index.css
│       │   └── main.tsx
│       └── vite.config.ts
├── data/
│   ├── raw/                      # Climate TRACE CSV, FIRMS VIIRS 7d/48h CSVs, GVP Volcano XLS
│   └── processed/                # global_sources.parquet, global_volcanoes.parquet, audit_clusters.*
└── README.md

```

* **Backend & Geospatial Pipeline (`apps/backend`, Python 3.11+ in `.venv`):**
* `pandas`, `numpy`, `pyarrow` (chunked CSV ingestion and columnar `.parquet` storage)
* `scikit-learn` (`DBSCAN` with `metric="haversine"` and `algorithm="ball_tree"`)
* `scipy` (`scipy.spatial.cKDTree` for 3D unit-sphere chord-to-surface-km nearest-neighbor queries)
* `reverse_geocoder` (`mode=1` single-process KDTree lookup + ISO2-to-ISO3 country mapping)
* `fastapi`, `uvicorn` (REST + GeoJSON/CSV streaming endpoints with CORS enabled)
* `xml.etree.ElementTree` (SpreadsheetML XML sanitizer/parser for Smithsonian volcano `.xls` data)


* **Frontend (`apps/frontend`, Node.js / `pnpm` / Vite v8.4.2):**
* `react`, `typescript`, `vite` (`@vitejs/plugin-react`)
* `maplibre-gl` (v5+ ESM WebGL renderer over CARTO Dark Matter vector tiles)
* `lucide-react` (UI icons)





---

### 3. Data Pipeline & Empirical Global Audit Results (7-Day VIIRS Window)

1. **Reference Index Compilation (`py -m pipeline.build_reference_index`):**
* **Smithsonian GVP Holocene Volcanoes (`GVP_Volcano_List_Holocene_202612120332.xls`):** Parsed into **1,209** Holocene volcanoes (`data/processed/global_volcanoes.parquet`).
* **Climate TRACE Inventory v5.13.0 (`emissions_co2e_100yr_v5_13_0.csv`):** Streamed across 5 stationary thermal sectors (`power`, `manufacturing`, `fossil-fuel-operations`, `waste`, `mineral-extraction`), excluding GADM county-centroid subsectors (`*-gadm-0-1-2`) and deduplicating by `source_id` (summing latest 12 populated months) into **155,448** point-source facilities (`data/processed/global_sources.parquet`).


2. **Global Spatiotemporal Clustering & Spatial Join (`py -m pipeline.cluster_hotspots`):**
* **VIIRS Ingestion:** Concatenated NOAA-20 (`J1_VIIRS_C2_Global_7d.csv`) and NOAA-21 (`J2_VIIRS_C2_Global_7d.csv`) feeds (**643,285** raw rows) and retained **580,209** nominal/high-confidence detections.
* **DBSCAN & Persistence Filter:** Clustered via Haversine DBSCAN ($\epsilon = 0.5\text{ km}$, $\text{min\_samples} = 3$) and filtered to multi-day persistence (`distinct_days >= 2`), yielding **16,103** persistent thermal clusters (`audit_clusters.geojson` & `audit_clusters.json`).
* **Classification Rules & Exact Global Counts:**
* `UNINVENTORIED_CANDIDATE` ($d_{\text{volcano}} > 5.0\text{ km}$ and $d_{\text{facility}} > 5.0\text{ km}$): **14,334** clusters
* `CATALOGED_MATCH` ($d_{\text{volcano}} > 5.0\text{ km}$ and $d_{\text{facility}} \le 1.5\text{ km}$): **1,238** clusters
* `PERIPHERAL_ANOMALY` ($d_{\text{volcano}} > 5.0\text{ km}$ and $1.5\text{ km} < d_{\text{facility}} \le 5.0\text{ km}$): **505** clusters
* `VOLCANIC_ACTIVITY` ($d_{\text{volcano}} \le 5.0\text{ km}$): **26** clusters
* **"After the Headlines" Chronic Emitters** (`after_the_headlines_chronic == true`): **1,763** clusters


* **Top Countries by Uninventoried Candidates:** `SSD` (2,784), `CAF` (1,880), `AUS` (1,545), `BRA` (1,059), `NGA` (929), `GHA` (594), `ETH` (519), `IND` (459), `TCD` (394), `CMR` (333), `USA` (305), `CIV` (200), `GIN` (199), `IDN` (168), `BFA` (161).





#### Verified Representative Case Studies (`|lat| < 55°`, Chronic Nocturnal Point Sources)

* **`CLU-002792` (`IRQ`, `34.896218°N, 43.805139°E`):** 8 active days, 67.6% nighttime detections, 21.43 MW mean FRP (`ATH = 51.12`), nearest Climate TRACE facility 27.18 km away.
* **`CLU-001131` (`LBY`, `28.891495°N, 20.960457°E`):** 8 active days, 82.1% nighttime detections, 10.94 MW mean FRP (`ATH = 47.21`), 69.9 km from AGOCO Sarir Refinery.
* **`CLU-000105` (`DZA`, `32.135899°N, 6.469292°E`):** 8 active days, 100% nighttime detections, 7.04 MW mean FRP (`ATH = 46.16`), 53.52 km from Hassi Berkine South Gas Power Station.
* **`CLU-004658` (`MNG`, `45.754653°N, 115.723785°E`):** 7 active days, 100% nighttime detections, 5.81 MW mean FRP (`ATH = 45.43`), 95.33 km from nearest cataloged resource.
* **`CLU-001085` (`SAU`, `25.425193°N, 49.244493°E`):** 7 active days, 86.1% nighttime detections, 21.49 MW mean FRP (`ATH = 44.12`), 24.28 km from Faras Power Plant.

---

### 4. Backend API & Frontend Explorer Architecture

* **FastAPI Endpoints (`[http://127.0.0.1:8000](http://127.0.0.1:8000)`):**
* `GET /api/summary` — Global counts by classification, total detections processed, *"After the Headlines"* chronic count, top countries by uninventoried candidates, and UTC date window.
* `GET /api/clusters` — Filterable GeoJSON `FeatureCollection` (`classification`, `iso3`, `min_days`, `min_night_ratio`, `min_score`, `after_headlines_only`, `search`, `sort_by` [`priority_score` | `ath_score`], `limit` up to 2,000).
* `GET /api/clusters/{cluster_id}` — Detailed single-cluster payload with top-3 nearest Climate TRACE facilities, nearest GVP volcano, and timestamped VIIRS overpass records.
* `GET /api/export.csv` & `GET /api/export.geojson` — Direct downloadable exports matching active filter parameters.


* **Interactive WebGL Explorer (`http://localhost:5173/`):**
* **Global HUD & Hotspot Chips:** Live global telemetry banner (`/api/summary`) and clickable top-country ISO3 filter chips.
* **Sidebar Controls:** *"After the Headlines"* lens toggle, classification checkboxes with global totals, ISO3 country filter, keyword search (`cluster_id` / facility / volcano), minimum active days slider (`2–7`), minimum nighttime ratio slider (`0–100%`), and CSV/GeoJSON export buttons.
* **Map Canvas & Inspection Drawer:** WebGL circle layer colored by classification and sized by active days; clicking a cluster flies to the site, draws a dashed cyan vector connector to the nearest Climate TRACE facility marker, renders a Day/Night FRP overpass bar chart, shows nearest-volcano clearance and top-3 facilities, and provides one-click external verification links (**Google Satellite**, **OpenStreetMap**, **Copernicus Sentinel-2 Browser**).





---

### 5. Key Engineering Issues Resolved

1. **VIIRS Confidence Format Normalization (`cluster_hotspots.py`):** Expanded confidence filtering to match `"n"`, `"h"`, `"nominal"`, `"high"`, and numeric values $\ge 50$, recovering all 580,209 valid detections.
2. **Windows Geocoding Process Mode (`cluster_hotspots.py`):** Switched `reverse_geocoder.search(..., mode=1)` to avoid Windows multiprocessing spawn overhead and added full global ISO2-to-ISO3 country mapping.
3. **Vite 8 + MapLibre GL v5 ESM & Worker Compatibility (`App.tsx` & `vite.config.ts`):** Used namespace import (`import * as maplibregl from "maplibre-gl"`), excluded `maplibre-gl` from Vite `optimizeDeps`, and added `latestGeoJsonRef` caching so initial GeoJSON clusters render immediately once remote basemap tiles load.



---

### 6. Current State & Remaining Pre-Submission Checklist

* **Current Runtime State:** Reference Parquet indexes (`1,209` volcanoes, `155,448` facilities) and the 7-day global audit dataset (`16,103` clusters) are generated on disk; both FastAPI (`:8000`) and Vite (`:5173`) run cleanly end-to-end.


* **Remaining Tasks Before Submission Cutoff (Mon 14 Dec 2026, 01:00 WIB):**
1. **Apply Final Frontend UI Telemetry (`audit.ts` & `App.tsx`) & Root `README.md`:** Wire `/api/summary` HUD bar, country hotspot chips, search box, and FRP bar chart into `App.tsx`, and commit the rubric-aligned `README.md` (**01. Importance**, **02. Neglectedness**, **03. Tractability**, **Kickoff Phrase Integration**, **Honesty & Known Limitations**, and **Declarations**).
2. **Visual Satellite Check (Optional Quick Verification):** Open 2–3 case-study links above (e.g., `CLU-002792`, `CLU-001131`, `CLU-001085`) on Google Satellite to note surface facility structures for narration.