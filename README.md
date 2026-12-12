# Global Uninventoried Thermal Pollution Auditor

## 01. Why does this matter? (Importance)
Global greenhouse gas and particulate inventories rely heavily on self-reported national registries and satellite computer-vision models trained on large, known industrial facilities (such as Climate TRACE's point-source thermal assets). However, thousands of small-to-medium industrial kilns (brick, lime, charcoal), unlicensed smelters, off-grid waste incinerators, and undocumented flares operate outside official registries. These uninventoried emitters drive severe localized PM2.5 health burdens and create systematic downward bias in regional emissions accounting. Bridging satellite thermal anomaly streams with facility-level inventories gives environmental regulators, investigative journalists, and researchers exact coordinates of persistent heat sources missing from emissions databases.

## 02. Who else is working on it? (Neglectedness)
* **Search Queries Documented:** GitHub (`"FIRMS" "Climate TRACE"`, `"uninventoried" thermal emissions`, `"VIIRS" industrial hotspot`), Google Scholar (`"VIIRS" "Climate TRACE" inventory gap`, `"stationary thermal anomalies" industrial kiln`), NASA FIRMS documentation, and Climate TRACE v5.13.0 methodology documentation.
* **Existing Tools & Missing Capability:**
  1. **NASA FIRMS & Global Forest Watch:** Deliver global 375m VIIRS active-fire alerts in near real time (standardized on NOAA-20 and NOAA-21), but treat all thermal detections through a wildfire/deforestation lens without separating stationary multi-day industrial heat from moving fire fronts or checking facility registries.
  2. **Climate TRACE:** Uses multi-sensor satellite imagery and machine learning to estimate facility-level emissions globally, but restricts tracking to cataloged assets in its sector registries—leaving unlisted kilns, illegal smelters, and informal waste burning outside its inventory.
  3. **Academic Remote-Sensing Studies:** Individual studies have used VIIRS nightfire or FRP clustering to detect regional brick kilns or gas flares in static one-off datasets, but no open-source tool continuously cross-references global FIRMS thermal clusters against Climate TRACE's facility catalog to surface uninventoried gaps.

## 03. Why is 24 hours enough? (Tractability)
Both NASA FIRMS VIIRS active-fire detections and Climate TRACE point-source facility catalogs are distributed as structured tabular datasets with WGS84 coordinates. Haversine DBSCAN clustering and 3D unit-sphere nearest-neighbor matching (`cKDTree`) execute across hundreds of thousands of global points in seconds on standard CPU hardware without GPU training. Within 24 hours, we deliver a reproducible ingestion pipeline, a validated global audit dataset, and an interactive map explorer with direct satellite inspection links and GeoJSON/CSV exports.
* **Named Next Step:** Integrate automated OpenStreetMap land-use polygon lookup (`landuse=industrial` / `quarry` / `landfill` via Overpass API) and multi-month seasonal baselines to distinguish permanent industrial kilns from recurring agricultural field-burning plots.

## Kickoff Phrase Integration ("After the Headlines")
Environmental news cycles and fire dashboards spike around massive, short-lived wildfires and move on once the smoke clears—leaving chronic, mid-intensity industrial polluters burning quietly night after night *after the headlines fade*. We operationalize this in our engine via the **After the Headlines Chronic Score (`ath_score`)** and UI lens toggle, which rewards multi-day persistence ($D_i \ge 3$), nocturnal operation ($f_{\text{night}} \ge 0.35$), tight spatial compactness ($\sigma_r \le 250\text{ m}$), and steady radiant output while deprioritizing erratic daytime fire spikes.

## Honesty & Known Limitations
1. **375m Spatial Resolution Cannot Establish Legal Ownership:** Each VIIRS pixel spans ~375m × 375m at nadir; flagged coordinates identify a persistent physical heat signature requiring high-resolution optical imagery or ground verification.
2. **Seasonal Agricultural Burning on Fixed Plots:** Crop residue burned on the exact same field across consecutive days can satisfy multi-day persistence; our nighttime burn ratio ($f_{\text{night}}$) deprioritizes daytime burns but does not eliminate all false positives.
3. **Tropical Cloud Cover Occlusion:** VIIRS thermal infrared bands cannot penetrate dense cloud cover, making active day counts ($D_i$) a conservative lower bound in equatorial regions.
4. **Offshore Oil & Gas Flaring:** Uncataloged offshore rigs appear as persistent high-FRP nighttime point sources alongside onshore candidates without an EEZ coastline mask.
5. **Afternoon/Night Overpass Sampling:** Active NOAA-20 and NOAA-21 VIIRS sensors sample thermal activity around ~1:30 PM and ~1:30 AM local solar time, which suppresses morning-only agricultural clutter while potentially under-sampling facilities operating solely during morning hours.

## Declarations
* **External Datasets:**
  * Climate TRACE Emissions Inventory v5.13.0 (CC BY 4.0)
  * NASA FIRMS VIIRS 375m Active Fire NRT Feeds (`J1_VIIRS_C2` NOAA-20 & `J2_VIIRS_C2` NOAA-21)
  * Smithsonian Global Volcanism Program (GVP) Holocene Volcano List v5.4.1
* **AI Tools Used:** Gemini (architecture design, pipeline/API/frontend code scaffolding, and documentation editing).