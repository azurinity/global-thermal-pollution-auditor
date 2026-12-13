# SPEC.md — Global Uninventoried Thermal Pollution Auditor

**Project:** Global Uninventoried Thermal Pollution Auditor (GUTPA)  
**Competition:** Blind Spot Hackathon (by Non-Trivial) — *Hidden Pollution* ("Real emission sources missing from inventories")  
**Kickoff Phrase:** *"After the Headlines"*  
**Status:** Implemented & Empirically Validated on Global 7-Day VIIRS + Climate TRACE v5.13.0 Data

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
│   │   │   ├── config.py                 # Canonical paths, radii & DBSCAN constants
│   │   │   └── main.py                   # FastAPI REST, GeoJSON & CSV streaming API
│   │   ├── pipeline/
│   │   │   ├── build_reference_index.py  # Climate TRACE & GVP Volcano Parquet compiler
│   │   │   └── cluster_hotspots.py       # Haversine DBSCAN, cKDTree join & scoring engine
│   │   └── requirements.txt
│   └── frontend/
│       ├── src/
│       │   ├── types/audit.ts            # Shared TypeScript domain & API interfaces
│       │   ├── App.tsx                   # MapLibre GL WebGL explorer, filters & inspector
│       │   ├── index.css                 # Full-viewport dark-mode layout reset
│       │   └── main.tsx                  # React root mount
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

### Technology Stack

* **Geospatial ETL & Clustering (`Python 3.11+`):** `pandas`, `numpy`, `pyarrow`, `scikit-learn` (`DBSCAN`), `scipy` (`cKDTree`), `reverse_geocoder`, `xml.etree.ElementTree`.
* **Backend API (`FastAPI` + `Uvicorn`):** In-memory cached JSON/GeoJSON serving (`@lru_cache(maxsize=1)`), dynamic spatial/attribute filtering, and streaming CSV/GeoJSON exports.
* **Frontend Explorer (`React` + `TypeScript` + `Vite`):** `maplibre-gl` WebGL vector/circle rendering over CARTO Dark Matter basemap tiles and `lucide-react` icons.

---

## 3. Input Datasets & Parsing Guardrails

### 3.1 NASA FIRMS VIIRS 375m Active Fire Feeds

* **Files (`config.py`):**
* 7-Day Global Audit Feed: `data/raw/firms/J1_VIIRS_C2_Global_7d.csv` (NOAA-20) and `data/raw/firms/J2_VIIRS_C2_Global_7d.csv` (NOAA-21).
* 48-Hour Dev Fixture (`--48h` flag): `J1_VIIRS_C2_Global_48h.csv` and `J2_VIIRS_C2_Global_48h.csv`.


* **Constellation Policy:** Standardized exclusively on active NOAA-20 (`N20`) and NOAA-21 (`N21`) 375m VIIRS Collection 2 sensors (~1:30 PM / ~1:30 AM local solar orbital plane, ~50 minutes apart) following the late-2026 retirement of Suomi NPP VIIRS and Terra MODIS.
* **Parsing Guardrails (`cluster_hotspots.py`):**
* Read strictly by header name (`usecols=["latitude", "longitude", "bright_ti4", "bright_ti5", "acq_date", "acq_time", "satellite", "confidence", "frp", "daynight"]`).
* Zero-pad `acq_time` as string (`str.zfill(4)`) so midnight timestamps (`"0001"`) do not corrupt into integers.
* Retain nominal/high confidence detections where normalized string $\in \{\text{"n"}, \text{"h"}, \text{"nominal"}, \text{"high"}\}$ or numeric confidence $\ge 50.0$.
* Clamp negative/null `frp` values to `0.0` MW.



### 3.2 Climate TRACE Inventory v5.13.0

* **File:** `data/raw/climatetrace/DATA/emissions_co2e_100yr_v5_13_0.csv` (~1.12 GB).
* **Parsing & Deduplication Rules (`build_reference_index.py`):**
* Stream in `250,000`-row chunks (`chunksize=250_000`) to keep peak RAM under ~300 MB.
* Retain only 5 stationary thermal sectors: `{"power", "manufacturing", "fossil-fuel-operations", "waste", "mineral-extraction"}`.
* Exclude GADM administrative county-centroid subsectors (`GADM_ONLY_SUBSECTORS` such as `pulp-and-paper`, `other-chemicals`, `other-metals`, `rock-quarrying`, `heat-plants`, etc.) and any row where `source_name` contains `"gadm"` or `geometry_ref` starts with `"gadm"` so county centroids do not cause false spatial matches.
* Deduplicate monthly panel rows by `source_id`, keeping the latest 12 populated `start_time` months per facility and summing `emissions_quantity` into `annual_co2e_tonnes`.



### 3.3 Smithsonian GVP Holocene Volcano Catalog

* **File:** `data/raw/volcanoes/GVP_Volcano_List_Holocene_202612120332.xls` (SpreadsheetML XML format).
* **Parsing Rules (`build_reference_index.py`):** Sanitize unescaped XML entities inside `<Data>` tags, parse `<ss:Row>` / `<ss:Cell>` respecting sparse `ss:Index` column offsets, extract `Volcano Name`, `Volcano Number`, `Country`, `Primary Volcano Type`, `Latitude`, and `Longitude`, and drop rows missing valid coordinates.

---

## 4. Six-Stage Processing & Scoring Pipeline

### Stage 1 — Reference Index Compilation (`pipeline/build_reference_index.py`)

Compiles raw Climate TRACE and GVP volcano files into columnar Parquet indexes:

* `data/processed/global_sources.parquet` (**155,448** deduplicated point-source facilities)
* `data/processed/global_volcanoes.parquet` (**1,209** Holocene volcanoes)

### Stage 2 — Haversine DBSCAN & Temporal Persistence (`pipeline/cluster_hotspots.py`)

* **Spatial Clustering:** Converts `(latitude, longitude)` to radians and runs `sklearn.cluster.DBSCAN`:
* `metric = "haversine"`
* `algorithm = "ball_tree"`
* `eps = 0.50 / 6371.0` (`DBSCAN_EPS_KM = 0.50` km / 500 m radius to absorb 375m pixel geolocation jitter across orbital view angles)
* `min_samples = 3` (`DBSCAN_MIN_SAMPLES = 3`)


* **Noise & Persistence Filtering:** Drops unassigned noise (`raw_cluster == -1`) and retains clusters observed across at least `MIN_DISTINCT_DAYS = 2` unique UTC calendar dates (`acq_date`). Counting unique calendar days prevents two passes on the same day from triggering false multi-day persistence while doubling detection sensitivity under partial cloud cover.

### Stage 3 — Cluster Feature Extraction

For each surviving persistent cluster $i$:

* **FRP-Weighted Centroid:**

$$(\bar{\phi}_i, \bar{\lambda}_i) = \frac{\sum_k w_k (\phi_k, \lambda_k)}{\sum_k w_k}, \quad w_k = \max(\text{FRP}_k, 0.1)$$


* **Temporal & Radiative Metrics:**
* `distinct_days` ($D_i$): Count of unique `acq_date` values.
* `detection_count` ($N_i$): Total VIIRS detections in cluster $i$.
* `night_ratio` ($f_{\text{night}}$): $\frac{\text{count}(\text{daynight} == \text{"N"})}{N_i}$.
* `mean_frp_mw` ($\overline{\text{FRP}}_i$) & `max_frp_mw` ($\max \text{FRP}_i$): Mean and peak Fire Radiative Power (MW).
* `spatial_spread_m` ($\sigma_r$): Standard deviation of Haversine distances (in meters) from member detections to $(\bar{\phi}_i, \bar{\lambda}_i)$.



### Stage 4 — 3D Unit-Sphere Spatial Join & Country Attribution

Projects cluster centroids, facilities, and volcanoes onto the 3D unit sphere:


$$x = \cos\phi\cos\lambda, \quad y = \cos\phi\sin\lambda, \quad z = \sin\phi$$


Queries `scipy.spatial.cKDTree` ($k=1$ for volcanoes; $k=3$ for Climate TRACE facilities) and converts chord distance $c$ to surface kilometers ($R = 6371.0\text{ km}$):


$$d_{\text{km}} = 2R \arcsin\left(\min\left(\frac{c}{2},\; 1.0\right)\right)$$


Assigns `iso3_country` via single-process offline `reverse_geocoder.search(..., mode=1)` mapped through `ISO2_TO_ISO3` (falling back to `nearest_facility.iso3_country` for offshore/coastal pixels).

### Stage 5 — Classification & *"After the Headlines"* Scoring

1. **Deterministic Classification Rules (`config.py`):**
* `VOLCANIC_ACTIVITY`: $d_{\text{volcano}} \le 5.0\text{ km}$ (`VOLCANO_RADIUS_KM = 5.0`)
* `CATALOGED_MATCH`: $d_{\text{volcano}} > 5.0\text{ km}$ and $d_{\text{facility}} \le 1.5\text{ km}$ (`CATALOGED_RADIUS_KM = 1.5`)
* `PERIPHERAL_ANOMALY`: $d_{\text{volcano}} > 5.0\text{ km}$ and $1.5\text{ km} < d_{\text{facility}} \le 5.0\text{ km}$ (`PERIPHERAL_RADIUS_KM = 5.0`)
* `UNINVENTORIED_CANDIDATE`: $d_{\text{volcano}} > 5.0\text{ km}$ and $d_{\text{facility}} > 5.0\text{ km}$


2. **Scoring Formulas (set to `0.0` for `VOLCANIC_ACTIVITY`):**
* **Blind-Spot Priority Score:**

$$\text{priority\_score}_i = D_i \cdot \ln(1 + \overline{\text{FRP}}_i) \cdot (1 + f_{\text{night}})$$


* ***"After the Headlines"* Chronic Score (`ath_score`):**

$$\text{ath\_score}_i = \text{priority\_score}_i \cdot \left(1 + \frac{1}{1 + \sigma_r / 100}\right) \cdot \min\left(1.5,\; \frac{\overline{\text{FRP}}_i}{\max(\max\text{FRP}_i, 1.0)} + 0.5\right)$$


* ***"After the Headlines"* Chronic Flag (`after_the_headlines_chronic`):**

$$\text{classification}_i \in \{\text{UNINVENTORIED\_CANDIDATE}, \text{PERIPHERAL\_ANOMALY}\} \;\land\; D_i \ge 3 \;\land\; f_{\text{night}} \ge 0.35 \;\land\; \sigma_r \le 250.0$$





### Stage 6 — Output Serialization

Writes precomputed GeoJSON (`data/processed/audit_clusters.geojson`) and full detail/summary bundle (`data/processed/audit_clusters.json`), sorted descending by `priority_score`.

---

## 5. Verified Global Audit Benchmark (7-Day VIIRS Run)

| Metric / Classification | Count |
| --- | --- |
| Raw VIIRS Rows Read (`J1` + `J2` 7d) | **643,285** |
| Nominal/High-Confidence Detections Retained | **580,209** |
| Multi-Day Persistent Clusters (`distinct_days >= 2`) | **16,103** |
| `UNINVENTORIED_CANDIDATE` (`> 5 km` from cataloged facility) | **14,334** |
| `CATALOGED_MATCH` (`<= 1.5 km` from cataloged facility) | **1,238** |
| `PERIPHERAL_ANOMALY` (`1.5 – 5.0 km` from cataloged facility) | **505** |
| `VOLCANIC_ACTIVITY` (`<= 5.0 km` from GVP volcano) | **26** |
| `"After the Headlines"` Chronic Emitters (`after_the_headlines_chronic == true`) | **1,763** |

---

## 6. Known Technical & Domain Limitations

1. **375m Spatial Resolution:** Each VIIRS pixel spans ~375m × 375m at nadir; flagged coordinates identify a persistent physical heat anomaly requiring high-resolution optical imagery (Google Satellite / Sentinel-2) or field inspection to establish facility ownership.
2. **Recurring Agricultural & Savanna Burning:** Multi-day crop-residue or savanna fires on fixed plots in dry-season belts (e.g., `SSD`, `CAF`, `AUS`, `BRA`, `NGA`) can pass `distinct_days >= 2`; nighttime ratio ($f_{\text{night}}$) and spatial spread ($\sigma_r \le 250\text{ m}$) suppress daytime-only burns but do not eliminate all biomass fires.
3. **High-Latitude Winter Solar Zenith Angle:** Above ~60°N during December winter solstice conditions, low solar illumination causes VIIRS to tag afternoon passes as `"N"`, elevating `night_ratio` for Arctic oil/gas flaring clusters.
4. **Tropical Cloud Occlusion & Offshore Rigs:** Thick equatorial cloud cover lowers observed `distinct_days`, and uncataloged offshore rigs appear alongside onshore candidates without an EEZ coastline mask.