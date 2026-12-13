# Global Uninventoried Thermal Pollution Auditor

> **Blind Spot Hackathon (Non-Trivial) — Target Zone: Hidden Pollution (*"Real emission sources missing from inventories"*)**

An open-source geospatial auditing pipeline, FastAPI service, and WebGL map explorer that cross-references global satellite thermal anomaly streams (NASA FIRMS VIIRS 375m) against facility-level emissions inventories (Climate TRACE v5.13.0) and Holocene volcano catalogs (Smithsonian GVP) to surface stationary, recurring industrial heat sources missing from official registries.

---

## 01. Why does this matter? (Importance)

Global greenhouse gas and air-quality inventories rely heavily on self-reported national registries and satellite computer-vision models trained on large, pre-registered industrial facilities (such as Climate TRACE's point-source assets). However, thousands of small-to-medium brick and lime kilns, unlicensed smelters, off-grid waste incinerators, and undocumented gas flares operate outside official registries. These uninventoried emitters drive severe localized $\text{PM}_{2.5}$ health burdens and create systematic downward bias in regional emissions accounting.

By isolating stationary, multi-day heat signatures located $>5\text{ km}$ from any cataloged industrial asset or volcano, this tool gives environmental regulators, investigative journalists, and emissions researchers exact WGS84 coordinates, radiant power timelines, and one-click satellite verification links for persistent polluters missing from global inventories.

---

## 02. Who else is working on it? (Neglectedness)

* **Searches Conducted:**
  * GitHub: `"FIRMS" "Climate TRACE"`, `"uninventoried" thermal emissions`, `"VIIRS" industrial hotspot`
  * Google Scholar: `"VIIRS" "Climate TRACE" inventory gap`, `"stationary thermal anomalies" industrial kiln`
  * Technical Documentation: NASA FIRMS VIIRS Collection 2 NRT documentation, Climate TRACE v5.13.0 asset schema, and Smithsonian GVP Holocene Volcano List v5.4.1.
* **Existing Tools & Missing Capability:**
  1. **NASA FIRMS & Global Forest Watch:** Deliver near-real-time global 375m VIIRS active-fire detections (standardized on NOAA-20 and NOAA-21), but treat every hotspot through a wildfire and deforestation lens without separating stationary multi-day industrial heat from moving fire fronts or checking facility registries.
  2. **Climate TRACE:** Uses multi-sensor satellite imagery and machine learning to estimate facility-level emissions globally, but restricts tracking to cataloged assets in its sector registries—leaving unlisted kilns, informal smelters, and undocumented flares outside its inventory.
  3. **Academic Remote-Sensing Studies:** Individual papers have applied VIIRS nightfire or Fire Radiative Power (FRP) clustering to map regional brick kilns or gas flares in static one-off datasets, but no open-source, reproducible tool continuously cross-references global FIRMS thermal clusters against Climate TRACE's facility catalog to surface uninventoried blind spots.

---

## 03. Why is 24 hours enough? (Tractability)

Both NASA FIRMS VIIRS active-fire detections and Climate TRACE facility inventories are distributed as structured tabular datasets with WGS84 coordinates. Haversine DBSCAN clustering and 3D unit-sphere nearest-neighbor matching (`scipy.spatial.cKDTree`) execute across hundreds of thousands of global detections in seconds on standard CPU hardware without requiring GPU model training. Within 24 hours, we built and validated:

1. A reproducible ETL and spatial-auditing pipeline processing **643,285** raw VIIRS rows and **155,448** deduplicated Climate TRACE facilities into **16,103** persistent multi-day thermal clusters.
2. A FastAPI REST/GeoJSON/CSV backend and interactive MapLibre GL JS explorer with filtering, nearest-facility vector connectors, FRP time-series charts, and direct Google Satellite / Sentinel-2 / OpenStreetMap inspection links.
* **Named Next Step:** Integrate automated OpenStreetMap land-use polygon checks (`landuse=industrial`, `quarry`, `landfill` via Overpass API) and multi-month seasonal baselines to separate permanent industrial kilns from recurring agricultural field-burning plots.

---

## Kickoff Phrase Integration: *"After the Headlines"*

Media coverage and public fire dashboards spike around massive, short-lived wildfires and move on once the smoke clears—leaving **chronic, stationary, mid-intensity industrial emitters** burning quietly night after night *after the headlines fade*.

We encode *"After the Headlines"* directly into the mathematical scoring engine, API, and user interface:

1. **After the Headlines Chronic Score (`ath_score`):** Modulates the base Blind-Spot Priority Score ($\text{Score}_i = D_i \cdot \ln(1 + \overline{\text{FRP}}_i) \cdot (1 + f_{\text{night}})$) to reward tight point-source spatial compactness ($\sigma_r$) and steady radiant output over erratic wildfire-like flare-ups:
   $$\text{ATH\_Score}_i = \text{Score}_i \cdot \left(1 + \frac{1}{1 + \sigma_r / 100}\right) \cdot \min\left(1.5,\; \frac{\overline{\text{FRP}}_i}{\max(\max\text{FRP}_i, 1.0)} + 0.5\right)$$
2. **Chronic Off-Cycle Flag (`after_the_headlines_chronic`):** Isolates uninventoried or peripheral clusters active across $D_i \ge 3$ distinct days, with nighttime burn ratio $f_{\text{night}} \ge 0.35$ and tight spatial spread $\sigma_r \le 250\text{ m}$.
3. **Interactive UI Lens:** A dedicated **"After the Headlines" Lens** toggle in the sidebar (`?after_headlines_only=true&sort_by=ath_score`) filters out transient daytime agricultural/wildfire clutter to spotlight **1,763** chronic nocturnal industrial emitters.

---

## Empirical Global Audit Results (7-Day VIIRS Window)

| Audit Metric / Classification | Rule / Definition | Count |
| :--- | :--- | ---: |
| **Climate TRACE Reference Facilities** | Deduplicated point sources across 5 stationary thermal sectors | **155,448** |
| **Smithsonian GVP Volcanoes** | Holocene volcanic centers exclusion catalog | **1,209** |
| **VIIRS Detections Processed** | Nominal/high confidence from 643,285 NOAA-20 (`J1`) & NOAA-21 (`J2`) rows | **580,209** |
| **Multi-Day Persistent Clusters** | Haversine DBSCAN ($\epsilon = 500\text{ m}$, $\text{min\_samples} = 3$, $D_i \ge 2\text{ days}$) | **16,103** |
| `UNINVENTORIED_CANDIDATE` | $d_{\text{volcano}} > 5.0\text{ km}$ and $d_{\text{facility}} > 5.0\text{ km}$ | **14,334** |
| `CATALOGED_MATCH` | $d_{\text{volcano}} > 5.0\text{ km}$ and $d_{\text{facility}} \le 1.5\text{ km}$ | **1,238** |
| `PERIPHERAL_ANOMALY` | $d_{\text{volcano}} > 5.0\text{ km}$ and $1.5\text{ km} < d_{\text{facility}} \le 5.0\text{ km}$ | **505** |
| `VOLCANIC_ACTIVITY` | $d_{\text{volcano}} \le 5.0\text{ km}$ | **26** |
| **"After the Headlines" Chronic Emitters** | Uninventoried/peripheral, $D_i \ge 3\text{d}$, $f_{\text{night}} \ge 0.35$, $\sigma_r \le 250\text{ m}$ | **1,763** |

* **Top Countries by Uninventoried Candidates:** South Sudan (`SSD`: 2,784), Central African Republic (`CAF`: 1,880), Australia (`AUS`: 1,545), Brazil (`BRA`: 1,059), Nigeria (`NGA`: 929), Ghana (`GHA`: 594), Ethiopia (`ETH`: 519), India (`IND`: 459), Chad (`TCD`: 394), Cameroon (`CMR`: 333), United States (`USA`: 305), Indonesia (`IDN`: 168).
* **Representative Verified Blind-Spot Candidates:**
  * **`CLU-002792` (`IRQ`, `34.8962°N, 43.8051°E`):** Active across **8 consecutive days** (`67.6%` nighttime passes, `21.43 MW` mean FRP, `ATH = 51.12`), located **27.18 km** from the nearest Climate TRACE asset in Iraq's Baiji/Saladin industrial corridor.
  * **`CLU-003219` (`RUS`, `68.5252°N, 79.9533°E`):** Active across **8 consecutive days** (`25.06 MW` mean FRP, `ATH = 62.94`), located **80.83 km** from the nearest Climate TRACE facility in the Yamal-Nenets gas-flaring region.

---

## Honesty & Known Limitations

1. **375m Spatial Resolution Cannot Establish Legal Ownership:** Each VIIRS pixel spans ~375m × 375m at nadir; flagged coordinates identify a persistent physical heat signature requiring high-resolution optical imagery or ground inspection.
2. **Seasonal Agricultural & Savanna Burning:** Recurring crop-residue or savanna fires burning across consecutive days in dry-season belts (e.g., Sub-Saharan Africa, Northern Australia, Brazil) can pass multi-day persistence thresholds; our nighttime ratio ($f_{\text{night}}$) and *"After the Headlines"* compactness filter suppress daytime-only burns but do not eliminate all biomass burning.
3. **High-Latitude Winter Solar Zenith Angle (`night_ratio`):** At latitudes above ~60°N during December winter solstice conditions, low solar elevation causes VIIRS to flag even afternoon overpasses as `"N"`, elevating `night_ratio` for Arctic oil-and-gas flaring clusters.
4. **Tropical Cloud Cover Occlusion:** VIIRS thermal infrared bands cannot penetrate thick cloud cover, making active day counts ($D_i$) a conservative lower bound in equatorial regions.
5. **Offshore Oil & Gas Flaring:** Uncataloged offshore rigs appear alongside onshore industrial candidates without an Exclusive Economic Zone (EEZ) coastline mask.
6. **Afternoon/Overnight Overpass Sampling:** Active NOAA-20 and NOAA-21 VIIRS sensors observe Earth around ~1:30 PM and ~1:30 AM local solar time, naturally suppressing morning-only agricultural clutter while potentially under-sampling facilities operating exclusively during morning shifts.

---

## Architecture & Quickstart

```text
global-thermal-pollution-auditor/
├── apps/
│   ├── backend/
│   │   ├── app/                  # FastAPI server (main.py) & parameters (config.py)
│   │   ├── pipeline/             # build_reference_index.py & cluster_hotspots.py
│   │   └── requirements.txt
│   └── frontend/                 # Vite + React + TypeScript + MapLibre GL JS explorer
├── data/
│   ├── raw/                      # Climate TRACE CSV, FIRMS VIIRS 7d CSVs, GVP Volcano XLS
│   └── processed/                # Parquet indexes + audit_clusters.json / .geojson
└── README.md

```

### 1. Run the Data & Clustering Pipeline

```bash
cd apps/backend
python -m venv .venv
# Windows PowerShell: .\.venv\Scripts\Activate.ps1  |  macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt

# Compile Climate TRACE (155,448 point sources) & GVP Volcanoes (1,209)
py -m pipeline.build_reference_index

# Cluster 643,285 global VIIRS detections & generate audit GeoJSON/JSON
py -m pipeline.cluster_hotspots

```

### 2. Start Backend API & Interactive WebGL Map

```bash
# Terminal 1 (Backend on [http://127.0.0.1:8000](http://127.0.0.1:8000))
cd apps/backend
uvicorn app.main:app --reload --port 8000

# Terminal 2 (Frontend on http://localhost:5173)
cd apps/frontend
pnpm install
pnpm dev

```

---

## Declarations

* **External Datasets Used:**
* **Climate TRACE Emissions Inventory v5.13.0** (`emissions_co2e_100yr_v5_13_0.csv`, CC BY 4.0)
* **NASA FIRMS VIIRS 375m Active Fire NRT Feeds** (`J1_VIIRS_C2_Global_7d.csv` NOAA-20 & `J2_VIIRS_C2_Global_7d.csv` NOAA-21)
* **Smithsonian Global Volcanism Program (GVP) Holocene Volcano List v5.4.1** (`GVP_Volcano_List_Holocene.xls`)


* **AI Tools Used:**
* **Gemini:** Used for system architecture planning, Python/TypeScript code scaffolding, debugging Vite/MapLibre worker integration, and documentation editing.
