# Master Project Specification & Execution Blueprint: Global Uninventoried Thermal Pollution Auditor

**Competition:** Blind Spot Hackathon (by Non-Trivial)

**Target Zone:** *Hidden Pollution* ("Real emission sources missing from inventories")

**Timezone Anchor:** Western Indonesian Time (`WIB`, `UTC+7`)

**Document Purpose:** Canonical technical, operational, and rubric specification for human teammates and AI coding assistants (Claude, GPT, Gemini).

---

## 1. Competition Rules, Deadlines & Compliance Guardrails

### Hard Schedule (Converted from AoE `UTC-12` to Jakarta `UTC+7`)

| Milestone | Official Time (AoE) | Jakarta Time (`WIB`, `UTC+7`) | Operational Rule |
| --- | --- | --- | --- |
| **Kickoff & Secret Phrase Reveal** | Sat 12 Dec 2026, 06:00 AoE | **Sun 13 Dec 2026, 01:00 WIB** | Phrase released via email and Discord. Project repo creation and coding start **only after** this timestamp. |
| **Submission Deadline** | Sun 13 Dec 2026, 06:00 AoE | **Mon 14 Dec 2026, 01:00 WIB** | Hard 24-hour cutoff via official submission form. |
| **Non-Trivial Priority Deadline** | Tue 15 Dec 2026, 23:59 Home TZ | **Tue 15 Dec 2026, 23:59 WIB** | Independent application deadline for Non-Trivial's 2027 Research Foundations Program. |

### Mandatory Deliverables & Anti-Disqualification Rules

1. **Zero Scored Code Before Kickoff:** Do **not** write application, parser, clustering, or UI code before **Sun 13 Dec 2026, 01:00 WIB**. Pre-existing code receives zero points, and hiding pre-existing code triggers immediate disqualification.
2. **Fresh Public Repository:** Create a brand-new public GitHub repository *after* `01:00 WIB` Sunday and preserve the complete commit history (no squashing history).
3. **Structured `README.md`:** Must answer three questions in exact order:
* `01. Why does this matter?` (Importance — highest weight; passes the Stage 1 Importance Gate)
* `02. Who else is working on it?` (Neglectedness — documented search queries, named existing tools, and exact missing capability)
* `03. Why is 24 hours enough?` (Tractability — working end-to-end tool on real data + one clearly named next step)
* Plus dedicated sections for **Kickoff Phrase Integration**, **Honesty & Known Limitations**, and **Declarations** (listing every AI tool and external dataset/reference file used).


4. **Meaningful Kickoff Phrase Integration:** Connect the `01:00 WIB` phrase to the tool's filtering logic, analytical view, or scoring model—avoid superficial puns.
5. **2–3 Minute Demo Video:** Must show the prototype running live on real data (no hardcoded mock arrays) and verbally state who else is working on the problem.

---

## 2. Pre-Kickoff Preparation Checklist (Complete Saturday, Dec 12 Before 19:00 WIB)

All tasks below are **research, data acquisition, and environment verification**—permitted prior to kickoff. Complete them before **19:00 WIB** so the team can sleep from **19:00 to 00:40 WIB**.

### A. Public Datasets to Download & Verify Locally

1. **Climate TRACE Global Thermal-Sector Dynamic Package (`v5.13.0`, CC-BY-4.0)**
* **Portal:** [https://climatetrace.org/data?mode=advanced](https://climatetrace.org/data?mode=advanced)
* **Export Configuration:**
  * **Download type:** `Emissions` | **Gas:** `co2e_100yr` | **Time granularity:** `Monthly` (`2025-11` to `2026-11`)
  * **Geographical & Sector aggregation:** `Individual sources`
  * **Included Sectors (5 stationary thermal sectors):** `power`, `manufacturing`, `fossil-fuel-operations`, `waste`, `mineral-extraction`
* **Local File Layout (`data/raw/climatetrace/`):**
  * `DATA/emissions_co2e_100yr_v5_13_0.csv` (~1.12 GB single consolidated CSV across all 5 sectors)
  * `ABOUT_THE_DATA/detailed_data_schema_v5_13_0.csv` & `about_the_data_v5_13_0.pdf`
  * `README.txt` (records export parameters and dataset version `v5.13.0`)
* **Fast Smoke-Test Fixture:** Slice the first 50,000 rows or filter `iso3_country == "IDN"` in memory when testing script syntax, while using the full deduplicated Parquet index (`data/processed/global_sources.parquet`) for all audit runs.
* **Exclusion Rule:** Exclude `forestry-and-land-use`, `agriculture`, `transportation`, `buildings`, and `fluorinated-gases`. Within the 5 downloaded sectors, also exclude GADM administrative-centroid subsectors (defined with `*-gadm-0-1-2` asset definitions in `detailed_data_schema_v5_13_0.csv`) so county centroids do not falsely match nearby point-source thermal anomalies.

2. **NASA FIRMS VIIRS 375m Active Fire CSVs (Public / No Auth)**
* **Active Constellation Policy (Post-Dec 2026):** Following NASA's retirement of Suomi NPP VIIRS (Nov 2, 2026) and Terra MODIS (Dec 1, 2026), standardize exclusively on active 375m VIIRS C2 feeds from **NOAA-20 (`J1_VIIRS_C2`)** and **NOAA-21 (`J2_VIIRS_C2`)**. Both satellites fly in the ~1:30 PM / ~1:30 AM orbital plane (~50 minutes apart) with identical 375m sensors and CSV schemas, doubling global overpass density without schema changes.
* **Global 7-Day Near-Real-Time CSVs (Canonical Global Audit Dataset):**
  * NOAA-20: [https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_7d.csv](https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_7d.csv) (~35–45 MB)
  * NOAA-21: [https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-21-viirs-c2/csv/J2_VIIRS_C2_Global_7d.csv](https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-21-viirs-c2/csv/J2_VIIRS_C2_Global_7d.csv) (~35–45 MB)
* **Global 48-Hour Near-Real-Time CSVs (Lightweight Global Dev Fixtures):**
  * NOAA-20: [https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_48h.csv](https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_48h.csv) (~11 MB)
  * NOAA-21: [https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-21-viirs-c2/csv/J2_VIIRS_C2_Global_48h.csv](https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-21-viirs-c2/csv/J2_VIIRS_C2_Global_48h.csv) (~11 MB)
* **Optional Global 14–30 Day Historical Archive (Submit Request Today):** Visit [https://firms.modaps.eosdis.nasa.gov/download/](https://firms.modaps.eosdis.nasa.gov/download/) and submit separate 14- or 30-day **World** CSV archive requests for **VIIRS NOAA-20 375m** and **VIIRS NOAA-21 375m** (or split into Eastern/Western hemispheres if row limits apply) as an optional extended-window supplement to the 7-day global feed.

3. **Smithsonian Global Volcanism Program (GVP) Holocene Volcano Catalog**
* **Portal:** [https://volcano.si.edu/](https://volcano.si.edu/) (Holocene Volcano List CSV/XLS export, ~1,400 active/Holocene volcanoes worldwide with `Volcano Name`, `Country`, `Latitude`, `Longitude`).
* **Purpose:** Automatically separates natural volcanic lava domes (e.g., Semeru, Merapi, Ibu, Dukono, Etna, Kilauea) from uninventoried industrial heat sources globally.



### B. Environment & Logistics Readiness

* **Python Environment (3.11+):** Verify installation of `pandas`, `numpy`, `scipy`, `scikit-learn`, `pyarrow`, `fastapi`, `uvicorn`.
* **Frontend Environment (Node 20+):** Verify `pnpm` (or `npm`), `vite`, `react`, `typescript`, `maplibre-gl` (or `leaflet` + `react-leaflet`), `lucide-react`.
* **Account & Hardware Check:** Confirm GitHub push permissions, Discord login for all 4 members, OBS/screen-recorder audio levels, and mobile hotspot backup.
* **Mandatory Rest Window:** **19:00 WIB – 00:40 WIB** Saturday night.

---

## 3. Core Technical Specification

### 3.1 Problem Definition & System Goal

* **Blind Spot:** Existing emissions inventories (such as Climate TRACE) catalog major registered facilities (large power stations, refineries, cement/steel complexes), while satellite fire trackers (such as NASA FIRMS) treat every thermal anomaly as a wildfire alert. Neither system isolates **stationary, recurring small-to-medium industrial kilns, unlicensed smelters, off-grid waste incinerators, or undocumented flares** operating outside official registries.
* **System Output:** A reproducible spatial-auditing engine and interactive web map that ingests global satellite thermal detections, isolates persistent point-source heat clusters, cross-references them against Climate TRACE's global point-source asset catalog and global volcano coordinates, ranks uninventoried candidates by persistence and radiant power, and exports verifiable GeoJSON/CSV evidence packages.

### 3.2 Input Dataset Schemas & Parsing Rules

#### Input 1: NASA FIRMS VIIRS 375m CSV (NOAA-20 & NOAA-21)

| Column | Type | Example | Mandatory Parsing & Filtering Rule |
| --- | --- | --- | --- |
| `latitude` | `float64` | `-6.91472` | WGS84 pixel center latitude (`[-90, 90]`). |
| `longitude` | `float64` | `107.60981` | WGS84 pixel center longitude (`[-180, 180]`). |
| `bright_ti4` | `float64` | `338.45` | Channel I4 (3.74 µm) brightness temperature (Kelvin). |
| `bright_ti5` | `float64` | `296.12` | Channel I5 (11.45 µm) background brightness temperature (Kelvin). |
| `acq_date` | `string` | `"2026-12-08"` | UTC date (`YYYY-MM-DD`). |
| `acq_time` | `string` | `"0615"` | UTC `HHMM`. **Must read as `str` and apply `.zfill(4)`** so `"0001"` does not become integer `1`. |
| `satellite` | `string` | `"N20"` / `"N21"` | Source spacecraft (`N20` = NOAA-20, `N21` = NOAA-21); retain for detection provenance across concatenated feeds. |
| `confidence` | `string` | `"n"` / `"h"` / `"l"` | **Filter:** Keep only `confidence in {"n", "h"}`. Drop `"l"` (low-confidence sun-glint noise). |
| `frp` | `float64` | `12.4` | Fire Radiative Power in megawatts (MW). Clamp negative/null values to `0.0`. |
| `daynight` | `string` | `"D"` or `"N"` | Daytime (`"D"`) vs. Nighttime (`"N"`) satellite overpass. |

*Schema Guardrail:* Always read columns by header name (`usecols=[...]`), never by positional column index, because NRT global feeds omit the `instrument` column included in archive downloads. Both `J1_VIIRS_C2` (NOAA-20) and `J2_VIIRS_C2` (NOAA-21) share identical column headers and can be concatenated directly prior to filtering.

#### Input 2: Climate TRACE Point-Source Inventory (`DATA/emissions_co2e_100yr_v5_13_0.csv`)

| Column | Type | Example | Mandatory Parsing & Deduplication Rule |
| --- | --- | --- | --- |
| `source_id` | `string` | `"1849201"` | Unique asset ID. **Deduplicate by `source_id`** (raw CSV repeats every facility across monthly rows). |
| `source_name` | `string` | `"Suralaya Power Station"` | Human-readable facility name. |
| `iso3_country` | `string` | `"IDN"` | ISO-3166 alpha-3 country code. |
| `sector` | `string` | `"power"` | Retain only `{"power", "manufacturing", "fossil-fuel-operations", "waste", "mineral-extraction"}`. |
| `subsector` | `string` | `"electricity-generation"` | Subsector label. Exclude GADM county-centroid subsectors (where `geometry_ref` / asset definition is `gadm-0-1-2`) to retain true point-source facilities. |
| `source_type` | `string` | `"coal"` | Granular facility type (nullable for some subsectors). |
| `lat` / `lon` | `float64` | `-5.8912` / `106.0281` | WGS84 facility coordinates. Drop rows with null coordinates. |
| `start_time` | `string` | `"2026-09-01"` | Filter to the latest 12 populated months per `source_id` before summing `emissions_quantity`. |
| `emissions_quantity` | `float64` | `412500.0` | Summed over the latest 12 months as `annual_co2e_tonnes`. |

*Memory Guardrail:* Because `emissions_co2e_100yr_v5_13_0.csv` is ~1.12 GB, stream it with `pd.read_csv(..., usecols=[...], chunksize=250_000)` in `build_reference_index.py` so peak memory stays below 300 MB and execution finishes in ~5–8 seconds.

### 3.3 Six-Stage Processing Pipeline

1. **Stage 1 — Inventory Deduplication (`build_reference_index.py`):**
* Stream `data/raw/climatetrace/DATA/emissions_co2e_100yr_v5_13_0.csv` in 250,000-row chunks using `usecols=[...]`, filter to the 5 valid thermal sectors and true point-source subsectors (excluding GADM county-centroid aggregates), group by `source_id`, sum the most recent 12 months of `emissions_quantity`, and write `data/processed/global_sources.parquet`.
* Parse the Smithsonian GVP volcano SpreadsheetML `.xls` (`data/raw/volcanoes/*.xls`) via `xml.etree.ElementTree` (respecting `ss:Index` cell offsets) into `data/processed/global_volcanoes.parquet`.


2. **Stage 2 — Global Spatiotemporal Clustering (`cluster_hotspots.py`):**
* Load and concatenate active global FIRMS VIIRS CSVs (NOAA-20 `J1_VIIRS_C2` + NOAA-21 `J2_VIIRS_C2`), filter `confidence in {"n", "h"}`, convert `(latitude, longitude)` to radians, and run `sklearn.cluster.DBSCAN`:
  * `metric="haversine"`
  * `algorithm="ball_tree"` (guarantees $O(N \log N)$ runtime and low memory across 300k–500k global detections)
  * `eps = 0.5 / 6371.0` (500 meters on Earth's surface—absorbs 375m VIIRS pixel geolocation jitter across orbital angles)
  * `min_samples = 3`
* Drop noise detections (`cluster_id == -1`).
* **Temporal Persistence Filter:** Keep only clusters where `distinct_days >= 2` (at least 2 unique `acq_date` calendar days). Because `distinct_days` counts unique calendar dates rather than raw overpass counts, combining NOAA-20 and NOAA-21 increases multi-day detection sensitivity under partial cloud cover without letting two passes on the same day trigger false persistence.


3. **Stage 3 — Cluster Feature Extraction:**
For each surviving cluster $i$:
* **FRP-Weighted Centroid:** $(\bar{\phi}_i, \bar{\lambda}_i) = \frac{\sum w_k (\phi_k, \lambda_k)}{\sum w_k}$ where $w_k = \max(\text{FRP}_k, 0.1)$.
* **Distinct Active Days ($D_i$):** Count of unique `acq_date` values.
* **Total Detections ($N_i$):** Number of VIIRS pixels in cluster $i$.
* **Nighttime Burn Ratio ($f_{\text{night}}$):** $\frac{\text{count}(\text{daynight} == \text{"N"})}{N_i}$. Continuous industrial furnaces, smelters, and flares operate overnight ($f_{\text{night}} \ge 0.35$), whereas open agricultural burning occurs predominantly during daylight.
* **Radiant Power Metrics:** Mean FRP ($\overline{\text{FRP}}_i$) and Max FRP ($\max(\text{FRP}_i)$) in MW.
* **Spatial Spread ($\sigma_r$):** Standard deviation of Haversine distances (in meters) from individual detections to $(\bar{\phi}_i, \bar{\lambda}_i)$. True point sources exhibit $\sigma_r < 250\text{ m}$.


4. **Stage 4 — Exact Global Nearest-Neighbor Spatial Join & Country Attribution (`scipy.spatial.cKDTree`):**
* Project cluster centroids, deduplicated Climate TRACE facilities, and global volcanoes from degrees $(\phi, \lambda)$ onto the 3D unit sphere:

$$x = \cos\phi\cos\lambda, \quad y = \cos\phi\sin\lambda, \quad z = \sin\phi$$

* Query `cKDTree` (`k=1`) against volcanoes to obtain chord distance $c_{\text{volc}}$ and against Climate TRACE facilities to obtain chord distance $c_{\text{fac}}$.
* Convert chord distance $c$ to surface kilometers ($R = 6371.0\text{ km}$):

$$d_{\text{km}} = 2R \arcsin\left(\frac{c}{2}\right)$$

* **Centroid Country (`iso3_country`) Assignment:** Assign each cluster centroid's ISO-3166 alpha-3 country code via offline `reverse_geocoder` (or Natural Earth Admin-0 polygons, falling back to `nearest_facility.iso3_country` for offshore/coastal pixels) so global country leaderboards and `?iso3=` filters remain accurate near international borders.




5. **Stage 5 — Deterministic Classification & Blind-Spot Priority Scoring:**

| Classification Label | Exact Rule | Operational Meaning |
| --- | --- | --- |
| **`VOLCANIC_ACTIVITY`** | $d_{\text{volcano}} \le 5.0\text{ km}$ | Natural volcanic lava dome/fumarole; separated into a toggleable layer. |
| **`CATALOGED_MATCH`** | $d_{\text{volcano}} > 5.0\text{ km}$ AND $d_{\text{facility}} \le 1.5\text{ km}$ | Persistent heat source matches a known Climate TRACE facility (validates sensor precision). |
| **`PERIPHERAL_ANOMALY`** | $d_{\text{volcano}} > 5.0\text{ km}$ AND $1.5\text{ km} < d_{\text{facility}} \le 5.0\text{ km}$ | Unlisted heat source adjacent to a known industrial zone (e.g., unpermitted expansion or neighboring kiln). |
| **`UNINVENTORIED_CANDIDATE`** | $d_{\text{volcano}} > 5.0\text{ km}$ AND $d_{\text{facility}} > 5.0\text{ km}$ | Stationary, recurring heat source with **no cataloged facility within 5 km** (primary blind-spot target). |

* **Blind-Spot Priority Score** (computed for all non-volcanic clusters):

$$\text{Score}_i = D_i \cdot \ln(1 + \overline{\text{FRP}}_i) \cdot (1 + f_{\text{night}})$$



6. **Stage 6 — Output Serialization & API Contract:**
* Write precomputed audit results to `data/processed/audit_clusters.json` and `data/processed/audit_clusters.geojson` so both the FastAPI server and a standalone CLI/notebook can serve results with zero latency.



---

## 4. Backend–Frontend Interface Contract

Define this exact JSON schema immediately after kickoff so backend and frontend engineers build in parallel without integration friction.

### API Endpoints (`FastAPI`)

* `GET /api/summary` — Global aggregate counts by classification, total detections processed, top countries by uninventoried candidates, and dataset UTC date range.
* `GET /api/clusters` — Query params: `classification`, `iso3`, `min_days`, `min_night_ratio`, `min_score`, `search`, `limit` (default `500`, max `2000`). **Always sorts by `priority_score DESC` prior to applying `limit`** so global queries surface the highest-confidence industrial blind spots first. Returns GeoJSON `FeatureCollection`.
* `GET /api/clusters/{cluster_id}` — Returns full cluster metadata, nearest 3 Climate TRACE facilities with distances, and individual timestamped VIIRS detection records (`acq_date`, `acq_time`, `satellite`, `frp`, `daynight`, `bright_ti4`) for time-series charting.
* `GET /api/export.csv` & `GET /api/export.geojson` — Downloads filtered global or country-scoped results directly.

### Cluster GeoJSON Feature Schema

```json
{
  "type": "Feature",
  "geometry": {
    "type": "Point",
    "coordinates": [106.8456, -6.2088]
  },
  "properties": {
    "cluster_id": "CLU-000142",
    "iso3_country": "IDN",
    "classification": "UNINVENTORIED_CANDIDATE",
    "priority_score": 8.42,
    "distinct_days": 5,
    "detection_count": 11,
    "night_ratio": 0.64,
    "mean_frp_mw": 14.8,
    "max_frp_mw": 29.3,
    "spatial_spread_m": 142.5,
    "first_seen_utc": "2026-12-06",
    "last_seen_utc": "2026-12-12",
    "nearest_facility": {
      "source_id": "1849201",
      "source_name": "Example Cement Plant",
      "sector": "manufacturing",
      "subsector": "cement",
      "iso3_country": "IDN",
      "distance_km": 18.4,
      "lat": -6.3512,
      "lon": 106.9102
    },
    "nearest_volcano": {
      "name": "Salak",
      "distance_km": 48.2
    }
  }
}
```

### Frontend UI Components (`React` + `TypeScript` + `CSS Modules`)

* **Interactive Global Map (`MapLibre GL JS`):** Renders cluster points as WebGL GeoJSON circle layers (maintaining 60 FPS across thousands of global features) colored by classification (`#ef4444` Uninventoried Candidate, `#f59e0b` Peripheral Anomaly, `#10b981` Cataloged Match, `#8b5cf6` Volcanic Activity [off by default]). Clicking a point flies to its coordinates and draws a dashed line to its nearest Climate TRACE facility with a distance label.
* **Filter Sidebar:** Classification toggles, Country (`ISO3`) selector, `Min Active Days` slider, `Min Nighttime Burn Ratio` slider, **Kickoff Phrase Filter/Metric Lens**, and CSV/GeoJSON export buttons.
* **Inspection Drawer:** Displays exact coordinates (`lat, lon`), country code, one-click external verification links (Google Maps Satellite, OpenStreetMap, Copernicus Browser / Sentinel-2 centered at `(lat, lon)`), detection FRP timeline chart, day/night split bar, and nearest inventoried facility comparison.

---

## 5. Pre-Drafted Rubric Answers (`01–02–03` & Honesty Section)

Adapt the **Kickoff Phrase** integration once revealed at `01:00 WIB`, and paste the core structure below into `README.md`:

### `01. Why does this matter? (Importance)`

Global greenhouse gas and particulate inventories rely heavily on self-reported national registries and satellite computer-vision models trained on large, known industrial facilities (such as Climate TRACE's ~387,000 point-source thermal assets). However, thousands of small-to-medium industrial kilns (brick, lime, charcoal), unlicensed smelters, off-grid waste incinerators, and undocumented flares operate outside official registries. These uninventoried emitters drive severe localized $\text{PM}_{2.5}$ health burdens and create systematic downward bias in regional emissions accounting. Bridging satellite thermal anomaly streams with facility-level inventories gives environmental regulators, investigative journalists, and researchers exact coordinates of persistent heat sources that are currently invisible in emissions databases.

### `02. Who else is working on it? (Neglectedness)`

* **Searches Conducted:** Queried GitHub (`"FIRMS" "Climate TRACE"`, `"uninventoried" thermal emissions`, `"VIIRS" industrial hotspot`), Google Scholar (`"VIIRS" "Climate TRACE" inventory gap`, `"stationary thermal anomalies" industrial kiln`), NASA FIRMS documentation, and Climate TRACE methodology documentation.
* **Existing Tools & What Is Missing:**
1. **NASA FIRMS & Global Forest Watch:** Deliver global 375m VIIRS active-fire alerts in near real time (standardized on NOAA-20 and NOAA-21 following the November–December 2026 retirement of Suomi NPP VIIRS and Terra MODIS), but treat all thermal detections through a wildfire/deforestation lens without separating stationary multi-day industrial heat from moving fire fronts or checking facility registries.
2. **Climate TRACE:** Uses multi-sensor satellite imagery and machine learning to estimate facility-level emissions globally, but restricts tracking to cataloged assets in its sector registries—leaving unlisted kilns, illegal smelters, and informal waste burning outside its inventory.
3. **Academic Remote-Sensing Papers:** Individual studies have used VIIRS nightfire or FRP clustering to detect specific regional brick kilns or gas flares in one-off static datasets, but no open-source, reproducible tool continuously cross-references global FIRMS thermal clusters against Climate TRACE's facility catalog to surface uninventoried gaps.



### `03. Why is 24 hours enough? (Tractability)`

Both NASA FIRMS VIIRS active-fire detections and Climate TRACE point-source facility catalogs are distributed as clean, structured tabular datasets with WGS84 coordinates. Spatial clustering (`DBSCAN` with Haversine distance) and 3D unit-sphere nearest-neighbor matching (`cKDTree`) execute across hundreds of thousands of global points in under 5 seconds on standard CPU hardware without requiring GPU model training. Within 24 hours, we deliver a complete, reproducible ingestion pipeline, a validated global audit dataset, and an interactive map explorer with direct satellite inspection links and GeoJSON/CSV exports.

* **Named Next Step:** Integrate automated Sentinel-2 / OpenStreetMap land-use classification (`landuse=industrial` / `quarry` / `landfill` polygon lookup via Overpass API) and multi-month seasonal baselines to automatically distinguish permanent industrial kilns from recurring agricultural field-burning plots.

### `Honesty & Known Limitations`

1. **375m Spatial Resolution Cannot Establish Legal Ownership:** Each VIIRS pixel covers ~375m × 375m at nadir; a flagged coordinate identifies a persistent physical heat signature, not the legal operator, which requires high-resolution optical imagery or ground inspection.
2. **Seasonal Agricultural Burning on Fixed Plots:** Farmers burning crop residue on the exact same field across consecutive days within a 7-to-30-day window can satisfy multi-day persistence filters; our nighttime burn ratio ($f_{\text{night}}$) helps deprioritize daytime-only agricultural fires, but does not eliminate all false positives.
3. **Tropical Cloud Cover Occlusion:** VIIRS thermal infrared bands cannot penetrate dense cloud cover, meaning active day counts ($D_i$) represent a conservative lower bound on true operating days in equatorial regions.
4. **Offshore Oil & Gas Flaring:** Uncataloged offshore rigs in marine basins appear as persistent high-FRP nighttime point sources; without an offshore EEZ/coastline polygon mask, they appear alongside onshore candidates.
5. **Afternoon-Only Daytime Overpass Window (Post-Terra MODIS Retirement):** Following NASA's December 1, 2026 cessation of Terra MODIS (~10:30 AM morning overpass) and November 2, 2026 retirement of Suomi NPP VIIRS, active NOAA-20 and NOAA-21 VIIRS observations sample thermal activity during early-afternoon (~1:30 PM) and overnight (~1:30 AM) passes (~50 minutes apart). While this naturally suppresses morning-only agricultural burn clutter and favors continuous industrial kilns/smelters, intermittent facilities operating solely during morning hours may be under-sampled.

---

## 6. 24-Hour Team Execution Schedule (`Sun 13 Dec 01:00 WIB` – `Mon 14 Dec 01:00 WIB`)

| Time Window (`WIB`) | Phase | Role 1: Data & Geospatial | Role 2: Backend & API | Role 3: Frontend Map UI | Role 4: Neglectedness, QA & Video |
| --- | --- | --- | --- | --- | --- |
| **01:00 – 02:00** | **Kickoff & Repo Init** | Read secret phrase; create fresh public GitHub repo; commit empty `README.md` skeleton & declarations. | Design exact kickoff-phrase filter/metric hook with team. | Scaffold Vite + React + TS + CSS Modules + MapLibre GL project. | Log kickoff phrase, timestamp, and AI tool declarations in `README.md`. |
| **02:00 – 03:30** | **Core Data Engine** | Write `build_reference_index.py` (Climate TRACE + GVP volcanoes) and run on downloaded files. | Write `cluster_hotspots.py` (Haversine DBSCAN + `cKDTree` join + scoring). | Build map base layer, pin styling, and side inspection drawer with mock schema. | Run and document Google Scholar / GitHub neglectedness search log. |
| **03:30 – 08:00** | **Rest Shift** | **Sleep / Pair Rotation** (ensure at least 4 hours of sleep per member). | **Sleep / Pair Rotation** | **Sleep / Pair Rotation** | **Sleep / Pair Rotation** |
| **08:00 – 12:00** | **End-to-End Wiring** | Tune DBSCAN/distance thresholds on real FIRMS data; inspect top 20 uninventoried hits manually. | Build FastAPI endpoints (`/summary`, `/clusters`, `/clusters/{id}`, `/export.*`). | Connect live FastAPI endpoints; implement filters, FRP timeline chart, and export buttons. | Verify top flagged coordinates on Google Maps / Sentinel-2 to collect real demo case studies. |
| **12:00 – 16:00** | **Phrase & Polish** | Implement the kickoff-phrase analytical filter/view in the scoring & API pipeline. | Add error handling, query caching, and CLI reproducibility script (`make run`). | Add kickoff-phrase UI controls, nearest-facility connector line, and responsive layout. | Draft complete `01–02–03` narrative and `Honesty & Known Limitations` section. |
| **16:00 – 20:00** | **Verification & QA** | Re-run full pipeline from scratch on clean clone to guarantee 100% reproducibility. | Verify CSV/GeoJSON exports and API edge cases (empty filters, invalid IDs). | Fix visual bugs; verify external satellite links and legend clarity. | Cross-check every claim in `README.md` against actual code outputs. |
| **20:00 – 23:00** | **Freeze & Video** | **Code Freeze at 20:00 WIB.** Finalize commit history and `README.md`. | Assist with live demo query selection. | Prepare clean browser state for screen capture. | Record, edit, and verify **2–3 minute demo video** (showing live app + stating who else works on the problem). |
| **23:00 – 00:30** | **Submission Buffer** | Upload video, verify public repo visibility (test in incognito window), and submit official form before **00:30 WIB** (30-min safety margin before `01:00 WIB` cutoff). |  |  |  |