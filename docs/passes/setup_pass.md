Here is a complete, structured summary of the project, tech stack, initialization pipeline, engineering fixes, and current runtime state—ready to add to your Gemini Notebook sources and share with your team or other AI assistants.

---

# Project Context & Current Status: Global Uninventoried Thermal Pollution Auditor

## 1. Project Overview & Competition Context

* **Event & Track:** Built for the **Blind Spot Hackathon (by Non-Trivial)** under the **Hidden Pollution** target zone (*"Real emission sources missing from inventories"*).
* **Core Problem:** Global greenhouse gas inventories (such as Climate TRACE) track major registered industrial facilities, while near-real-time satellite fire alerts (such as NASA FIRMS) treat every thermal anomaly as a wildfire without separating stationary multi-day industrial heat from moving fire fronts. Consequently, thousands of small-to-medium industrial kilns (brick, lime, charcoal), unlicensed smelters, off-grid waste incinerators, and undocumented gas flares operate outside official registries.
* **Solution:** A reproducible spatial-auditing pipeline, FastAPI backend, and interactive WebGL map explorer that clusters global satellite thermal detections, filters out natural volcanoes and cataloged industrial assets, ranks uninventoried stationary emitters, and exports verifiable GeoJSON/CSV evidence packages.
* **Kickoff Phrase Integration (*"After the Headlines"*):** Implemented as a dedicated analytical lens and scoring metric (`ath_score` / `after_the_headlines_chronic`) that isolates chronic, compact, nocturnal stationary emitters ($\ge 3$ active days, $\ge 35\%$ nighttime detections, spatial spread $\sigma \le 250\text{ m}$) that persist continuously outside transient news cycles.



---

## 2. Tech Stack & Libraries

### Backend & Data Engineering (`apps/backend`, Python 3.11+ in `.venv`)

* **Tabular & Numerical Processing:** `pandas`, `numpy`, `pyarrow` (for fast columnar `.parquet` reference indices).
* **Spatial Clustering & Indexing:**
* `scikit-learn` (`sklearn.cluster.DBSCAN` with `metric="haversine"` and `algorithm="ball_tree"`).
* `scipy` (`scipy.spatial.cKDTree` for 3D unit-sphere chord-to-surface-km nearest-neighbor queries).
* `reverse_geocoder` (`mode=1` single-process KDTree lookup + ISO2-to-ISO3 country mapping).


* **Web API & Server:** `fastapi`, `uvicorn` (`app.main:app` serving REST + GeoJSON endpoints with CORS enabled).
* **Standard Library Utilities:** `xml.etree.ElementTree` (SpreadsheetML parser for Smithsonian volcano `.xls` data), `json`, `argparse`, `csv`, `io`.

### Frontend (`apps/frontend`, Node.js / `pnpm` / Vite `v8.4.2`)

* **Framework & Language:** `react`, `typescript`, `vite` (`@vitejs/plugin-react`).
* **WebGL Mapping & Visualization:** `maplibre-gl` (v5+ ESM bundle rendering WebGL GeoJSON circle and line layers over CARTO's Dark Matter vector basemap).
* **UI Icons:** `lucide-react`.

---

## 3. Data Sources & Initialization Pipeline

### Step 1: Reference Index Compilation (`py -m pipeline.build_reference_index`)

Compiles raw external catalogs in `data/raw/` into deduplicated Parquet indexes in `data/processed/`:

1. **Smithsonian Global Volcanism Program (GVP) Holocene Catalog** (`data/raw/volcanoes/GVP_Volcano_List_Holocene_202612120332.xls`):
* Parsed SpreadsheetML XML into **`1,209` Holocene volcanoes** $\rightarrow$ `data/processed/global_volcanoes.parquet`.


2. **Climate TRACE v5.13.0 Inventory** (`data/raw/climatetrace/DATA/emissions_co2e_100yr_v5_13_0.csv`):
* Streamed in 250,000-row chunks across the 5 stationary thermal sectors (`power`, `manufacturing`, `fossil-fuel-operations`, `waste`, `mineral-extraction`), excluding GADM county-centroid subsectors (`*-gadm-0-1-2`) and deduplicating by `source_id` into **`155,448` point-source facilities** $\rightarrow$ `data/processed/global_sources.parquet`.





### Step 2: Global Spatiotemporal Clustering & Spatial Audit (`py -m pipeline.cluster_hotspots`)

Processes global 7-day near-real-time 375m VIIRS active-fire feeds from **NOAA-20 (`J1_VIIRS_C2_Global_7d.csv`)** and **NOAA-21 (`J2_VIIRS_C2_Global_7d.csv`)** (standardized post-retirement of Suomi NPP VIIRS and Terra MODIS):

1. **Ingestion & Confidence Filtering:** Read **`643,285` total VIIRS rows** across both feeds and retained **`580,209` nominal/high-confidence detections** (normalized across `"n"`, `"h"`, `"nominal"`, `"high"`, and numeric $\ge 50$).
2. **DBSCAN & Multi-Day Persistence:** Clustered detections using Haversine DBSCAN (`eps = 0.5 km`, `min_samples = 3`) and filtered for multi-day persistence (`distinct_days >= 2`), yielding **`16,103` persistent thermal clusters**.
3. **Feature Engineering & 3D Unit-Sphere Spatial Joins:**
* Computed FRP-weighted centroids, active day counts ($D_i$), detection counts ($N_i$), nighttime burn ratios ($f_{\text{night}}$), mean/max Fire Radiative Power (MW), and spatial spread ($\sigma_r$ in meters).


* Queried 3D unit-sphere `cKDTree` indexes for exact great-circle distances to the nearest volcano ($d_{\text{volcano}}$) and top-3 nearest Climate TRACE facilities ($d_{\text{facility}}$), plus offline ISO3 country attribution.




4. **Deterministic Classification & Ranking:**
* `VOLCANIC_ACTIVITY`: $d_{\text{volcano}} \le 5.0\text{ km}$
* `CATALOGED_MATCH`: $d_{\text{volcano}} > 5.0\text{ km}$ and $d_{\text{facility}} \le 1.5\text{ km}$
* `PERIPHERAL_ANOMALY`: $d_{\text{volcano}} > 5.0\text{ km}$ and $1.5\text{ km} < d_{\text{facility}} \le 5.0\text{ km}$
* `UNINVENTORIED_CANDIDATE`: $d_{\text{volcano}} > 5.0\text{ km}$ and $d_{\text{facility}} > 5.0\text{ km}$
* Ranked non-volcanic clusters using the **Blind-Spot Priority Score**:

$$\text{Score}_i = D_i \cdot \ln(1 + \overline{\text{FRP}}_i) \cdot (1 + f_{\text{night}})$$




5. **Serialization:** Wrote **`16,103` classified clusters** to `data/processed/audit_clusters.geojson` and `data/processed/audit_clusters.json`.

---

## 4. Application Architecture & Features

### FastAPI Endpoints (`[http://127.0.0.1:8000](http://127.0.0.1:8000)`)

* `GET /api/summary` — Global counts by classification, total detections processed, *"After the Headlines"* chronic emitter count, top countries by uninventoried candidates, and UTC date range.
* `GET /api/clusters` — Filterable GeoJSON `FeatureCollection` supporting `classification`, `iso3`, `min_days`, `min_night_ratio`, `min_score`, `after_headlines_only`, `search`, `sort_by` (`priority_score` or `ath_score`), and `limit` (default 500, max 2000).


* `GET /api/clusters/{cluster_id}` — Detailed single-cluster inspection payload including top-3 nearest Climate TRACE facilities and timestamped VIIRS overpass records.


* `GET /api/export.csv` & `GET /api/export.geojson` — Direct downloadable exports matching active filter parameters.



### Interactive Map UI (`http://localhost:5173/`)

* **WebGL Map Canvas:** Color-coded GeoJSON circle layer (`#ef4444` Uninventoried Candidate, `#f59e0b` Peripheral Anomaly, `#10b981` Cataloged Match, `#8b5cf6` Volcanic Activity) sized by active days.


* **Interactive Controls:** *"After the Headlines"* lens toggle, classification checkboxes, ISO3 country filter, minimum active days slider, minimum nighttime ratio slider, and CSV/GeoJSON export buttons.


* **Inspection Drawer & Satellite Verification:** Clicking any cluster flies to the coordinates, draws a dashed connector line to the nearest Climate TRACE facility, displays FRP/overpass telemetry, and provides one-click verification links to **Google Maps Satellite**, **OpenStreetMap**, and **Copernicus Browser (Sentinel-2)**.



---

## 5. Key Issues Resolved During Bring-Up

1. **VIIRS Confidence Format Normalization (`cluster_hotspots.py`):** Updated confidence filtering to accept full strings (`"nominal"`, `"high"`) and numeric confidence values ($\ge 50$) in addition to single-character codes (`"n"`, `"h"`), recovering all 580,209 valid detections.
2. **Windows Geocoding Process Mode (`cluster_hotspots.py`):** Switched `reverse_geocoder.search(..., mode=1)` to avoid Windows PowerShell `multiprocessing` spawn overhead and added full global ISO2-to-ISO3 country code mapping.
3. **Vite 8 + MapLibre GL v5 ESM & Web Worker Compatibility (`App.tsx` & `vite.config.ts`):**
* Changed `maplibre-gl` import to namespace syntax (`import * as maplibregl from "maplibre-gl"`).
* Added `optimizeDeps: { exclude: ["maplibre-gl"] }` in `apps/frontend/vite.config.ts` so MapLibre's internal WebGL worker initializes cleanly without Vite pre-bundler URL rewriting.
* Added a `latestGeoJsonRef` cache so initial API GeoJSON features render immediately once the remote CARTO basemap finishes loading.



---

## 6. What Is Currently Happening & Next Steps

* **Current State:**
* Reference indexes (`global_volcanoes.parquet`, `global_sources.parquet`) and the 7-day global audit dataset (`audit_clusters.geojson`, `audit_clusters.json` with **16,103 clusters**) are built and saved on disk.
* The FastAPI backend (`uvicorn app.main:app --reload --port 8000`) and Vite frontend (`pnpm dev` on `http://localhost:5173/`) are both running cleanly and verified end-to-end with zero console or runtime errors.


* **Remaining Hackathon Checklist:**
1. **Manual Satellite Verification:** Inspect top-ranked `UNINVENTORIED_CANDIDATE` and *"After the Headlines"* clusters via the UI's Google Satellite / Sentinel-2 links to select strong real-world case studies for the demo.


2. **Repository & `README.md` Finalization:** Ensure the public GitHub repo has complete commit history and a structured `README.md` covering **01. Importance**, **02. Neglectedness**, **03. Tractability**, **Kickoff Phrase Integration**, **Honesty & Known Limitations**, and **Declarations**.


3. **2–3 Minute Demo Video:** Record a live walkthrough showing real data filtering, cluster inspection, satellite verification, and a verbal explanation of who else works on the problem before the **Mon 14 Dec 2026, 01:00 WIB** deadline.