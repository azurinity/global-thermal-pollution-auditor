# Global Uninventoried Thermal Pollution Auditor

> **Blind Spot Hackathon (by Non-Trivial) — Target Zone: Hidden Pollution (*"Real emission sources missing from inventories"*)**

When we think about industrial pollution, we usually picture large factories, power plants, and other facilities already documented in official records. **But what about the sources that are not there?**

The **Global Uninventoried Thermal Pollution Auditor (GUTPA)** is an open-source geospatial auditing pipeline, FastAPI service, and interactive WebGL map explorer that cross-references three public datasets:
- **NASA FIRMS VIIRS 375m:** Near-real-time satellite thermal anomaly detections (NOAA-20 and NOAA-21).
- **Climate TRACE v5.13.0:** Facility-level greenhouse gas emissions inventories.
- **Smithsonian GVP Holocene Volcano Catalog:** Documented volcanic centers.

Rather than declaring that a flagged coordinate is an illegal factory or a confirmed pollution source—which satellite thermal detections alone cannot establish—this system identifies persistent, stationary heat signatures located far from cataloged industrial assets and volcanic centers, giving researchers, regulators, and journalists a verifiable starting point for further investigation.

---

## Documentation & Project Files

* **[SPEC.md](./SPEC.md)** — System architecture, data pipeline methodology, mathematical scoring formulas, and technical specifications.
* **[CONTRACTS.md](./CONTRACTS.md)** — Parquet schemas, precomputed GeoJSON/JSON contracts, FastAPI endpoints, and MapLibre GL layer specs.
* **[architecture-and-quickstart.md](./architecture-and-quickstart.md)** — Repository layout, Google Drive dataset setup, dependencies, and local run instructions.
* **[declarations.md](./declarations.md)** — External dataset attributions, licenses, and AI tooling declarations.
* **[apps/backend/requirements.txt](./apps/backend/requirements.txt)** & **[apps/frontend/package.json](./apps/frontend/package.json)** — Python and Node.js dependency manifests.
* **[LICENSE](./LICENSE)** — Open-source MIT License governing this codebase.

---

## AI Development & Chat Logs

In accordance with hackathon transparency guidelines, the AI-assisted engineering and architecture conversations involved in creating this repository are linked below:

* [1st conversation](https://share.gemini.google/bsympWoZTs6f)
* [2nd conversation](https://share.gemini.google/5o1mLBsSTDse)
* [3rd conversation](https://share.gemini.google/dIsIxalmKc0k)
* [4th conversation](https://share.gemini.google/pmDuJZHUxtGv)
* [5th conversation](https://share.gemini.google/UA0QsJt0WXlp)
* [6th conversation](https://share.gemini.google/7tTssWHS35QU)
* [7th conversation](https://share.gemini.google/Us2h4oCsGlfo)
* [8th conversation](https://share.gemini.google/ds3zLlC7BX5Q)
* [9th conversation](https://share.gemini.google/4pFUo1i1o8Yo)
* [10th conversation](https://share.gemini.google/IaBoFm2feAPh)
* [11th conversation](https://share.gemini.google/G1QiVj67mlgI)
* [12th conversation](https://claude.ai/share/8fe3573d-e69c-4be7-9eb2-54c24f969646)
* [13th conversation](https://share.gemini.google/AinyDDIt1sdV)

---

## 01. Why does this matter? (Importance)

Environmental inventories help researchers and policymakers understand where emissions come from and how they change over time. However, global registries rely heavily on self-reported national filings and satellite computer-vision models trained on large, pre-registered industrial complexes (such as Climate TRACE's point-source assets). When a source is missing or poorly documented, the resulting picture is incomplete.

This matters particularly for smaller or less-documented operations that often sit outside official records, such as:
- Small and medium-sized brick or lime kilns.
- Unlicensed or informal smelting operations.
- Off-grid waste incineration sites.
- Undocumented oil and gas flares.

These uninventoried emitters can drive severe localized $`\mathrm{PM_{2.5}}`$ air pollution while creating systematic downward bias in regional emissions estimates. Our approach looks at the problem from the opposite direction: instead of starting from known facility lists, we start from global satellite thermal observations and compare them against existing registries. If a stationary, multi-day heat signal repeatedly appears $`>5\text{ km}`$ from any cataloged facility or Holocene volcano, it becomes a concrete candidate for optical satellite and field verification.

---

## 02. Who else is working on it? (Neglectedness)

* **Search Queries Documented:**
  * GitHub: `"FIRMS" "Climate TRACE"`, `"uninventoried" thermal emissions`, `"VIIRS" industrial hotspot`
  * Google Scholar: `"VIIRS" "Climate TRACE" inventory gap`, `"stationary thermal anomalies" industrial kiln`
  * Technical Documentation: NASA FIRMS VIIRS Collection 2 NRT documentation, Climate TRACE v5.13.0 asset schema, and Smithsonian GVP Holocene Volcano List v5.4.1.
* **Existing Tools & Exact Missing Capability:**
  1. **NASA FIRMS & Global Forest Watch:** Deliver near-real-time global 375m VIIRS active-fire detections (NOAA-20 and NOAA-21), but treat every hotspot through a wildfire and deforestation lens without separating stationary multi-day industrial heat from moving fire fronts or checking facility registries.
  2. **Climate TRACE:** Uses multi-sensor satellite imagery and machine learning to estimate facility-level emissions globally, but restricts tracking to cataloged assets in its sector registries—leaving unlisted kilns, informal smelters, and undocumented flares outside its inventory.
  3. **Academic Remote-Sensing Studies:** Individual papers have applied VIIRS nightfire or Fire Radiative Power (FRP) clustering to map regional brick kilns or gas flares in static one-off datasets, but no open-source, reproducible tool continuously cross-references global FIRMS thermal clusters against Climate TRACE's facility catalog to surface uninventoried blind spots.

---

## 03. Why is 24 hours enough? (Tractability)

We chose this problem because the necessary observational and reference datasets already exist as structured tabular records with WGS84 coordinates—meaning we do not need to build a new satellite sensor or train a deep-learning model from scratch, and can instead focus on spatial clustering, spherical indexing, and interactive verification.

### Technical Approach
1. **Haversine DBSCAN Clustering (`sklearn.cluster.DBSCAN`):** Groups nearby 375m VIIRS thermal detections into stationary multi-day spatial clusters ($`\epsilon = 500\text{ m}`$, `min_samples = 3`, active across $`D_i \ge 2`$ distinct days).
2. **3D Unit-Sphere Spatial Join (`scipy.spatial.cKDTree`):** Projects WGS84 coordinates onto a 3D unit sphere to compute exact great-circle distances against cataloged Climate TRACE facilities and Smithsonian GVP volcanoes while accounting for Earth's curvature and the $`\pm 180^\circ`$ antimeridian.

These methods process hundreds of thousands of global detections in seconds on standard CPU hardware without requiring GPU training.

### What We Built in 24 Hours
1. **Data Processing & Spatial Auditing Pipeline:** Streamed **643,285** raw VIIRS rows (retaining **580,209** nominal/high-confidence detections) and **155,448** deduplicated Climate TRACE facilities (excluding GADM county-centroid aggregates) alongside **1,209** Holocene volcanoes to generate **16,103** persistent multi-day thermal clusters.
2. **FastAPI Backend Service:** Built a REST, GeoJSON, and CSV streaming API supporting 24 unified filter/sort parameters, viewport bounding-box queries (`bbox`), exact UTC recency filtering, and reference catalog overlays (`/api/facilities`, `/api/volcanoes`).
3. **Interactive WebGL Map Explorer:** Built a modular React 19 + TypeScript + MapLibre GL JS explorer featuring investigative presets, Light/Dark/System themes, dynamic circle size/color encodings, nearest-facility vector connectors, interactive Day/Night FRP overpass timelines with dual-satellite (`N20` + `N21`) confirmation, one-click evidence brief copying, and direct links to Google Satellite, Sentinel-2, and OpenStreetMap.

* **Named Next Step:** Integrate automated OpenStreetMap land-use polygon checks (`landuse=industrial`, `quarry`, `landfill` via Overpass API) and multi-month seasonal baselines to separate permanent industrial kilns from recurring agricultural field-burning plots before human review.

---

## 04. Kickoff Phrase Integration: *"After the Headlines"*

Large wildfires and dramatic environmental emergencies capture immediate headlines and public fire trackers—and then fade from attention once the smoke clears. Meanwhile, **chronic, stationary, mid-intensity industrial emitters** continue burning quietly night after night *after the headlines fade*.

We encode *"After the Headlines"* directly into the scoring engine, API, and UI:

1. **Blind-Spot Priority Score:** Combines multi-day recurrence ($`D_i`$), average Fire Radiative Power ($`\overline{\mathrm{FRP}_i}`$), and nighttime detection proportion ($`f_{\mathrm{night}}`$) ($`0`$ for volcanic clusters):

   ```math
   \mathrm{Score}_i = D_i \cdot \ln\!\left(1 + \overline{\mathrm{FRP}_i}\right) \cdot \left(1 + f_{\mathrm{night}}\right)
   ```

2. **"After the Headlines" Chronic Score (`ath_score`):** Modulates the base priority score to reward tight point-source spatial compactness ($`\sigma_r`$) and steady radiant output over erratic wildfire-like flare-ups:

   ```math
   \begin{aligned}
   \mathrm{ATH\_Score}_i &= \mathrm{Score}_i \cdot \left(1 + \frac{1}{1 + \sigma_r / 100}\right) \\
   &\quad \cdot \min\!\left(1.5,\; \frac{\overline{\mathrm{FRP}_i}}{\max(\max(\mathrm{FRP}_i), 1.0)} + 0.5\right)
   \end{aligned}
   ```

   *(Note: `priority_score` and `ath_score` are project-defined prioritization heuristics for ranking investigation candidates, not calibrated measurements of emissions or toxicity.)*

3. **Chronic Off-Cycle Flag (`after_the_headlines_chronic`):** Flags `UNINVENTORIED_CANDIDATE` or `PERIPHERAL_ANOMALY` clusters active across $`D_i \ge 3`$ distinct days, with nighttime ratio $`f_{\mathrm{night}} \ge 0.35`$ and spatial spread $`\sigma_r \le 250\text{ m}`$.
4. **Interactive Map Lens & Presets:** Toggling **"After the Headlines" Lens** (`?after_headlines_only=true&sort_by=ath_score`) or selecting investigative presets (**ATH Industrial**, **Brick / Lime Kilns**, **Undocumented Flares**, **Plant Expansions**, **Active Last 48h**) isolates **1,763** chronic nocturnal point-source candidates.

---

## 05. Empirical Global Audit Results (7-Day VIIRS Window)

### Dataset & Classification Summary

| Audit Metric / Classification | Rule / Source | Count |
| :--- | :--- | ---: |
| **Climate TRACE Reference Facilities** | Deduplicated across 5 stationary thermal sectors (GADM centroids excluded) | **155,448** |
| **Smithsonian GVP Volcanic Centers** | Holocene volcano exclusion catalog | **1,209** |
| **Raw VIIRS Rows Processed** | NOAA-20 (`J1`) and NOAA-21 (`J2`) 7-day feeds | **643,285** |
| **VIIRS Detections Retained** | Nominal and high confidence (`n`, `h`) | **580,209** |
| **Persistent Multi-Day Clusters** | Haversine DBSCAN ($`\epsilon = 500\text{ m}`$, `min_samples = 3`, $`D_i \ge 2\text{ days}`$) | **16,103** |
| `UNINVENTORIED_CANDIDATE` | $`d_{\mathrm{volcano}} > 5.0\text{ km}`$ and $`d_{\mathrm{facility}} > 5.0\text{ km}`$ | **14,334** |
| `CATALOGED_MATCH` | $`d_{\mathrm{volcano}} > 5.0\text{ km}`$ and $`d_{\mathrm{facility}} \le 1.5\text{ km}`$ | **1,238** |
| `PERIPHERAL_ANOMALY` | $`d_{\mathrm{volcano}} > 5.0\text{ km}`$ and $`1.5\text{ km} < d_{\mathrm{facility}} \le 5.0\text{ km}`$ | **505** |
| `VOLCANIC_ACTIVITY` | $`d_{\mathrm{volcano}} \le 5.0\text{ km}`$ | **26** |
| **"After the Headlines" Chronic Emitters** | Uninventoried/peripheral, $`D_i \ge 3\text{d}`$, $`f_{\mathrm{night}} \ge 0.35`$, $`\sigma_r \le 250\text{ m}`$ | **1,763** |

### Top 15 Countries by Uninventoried Candidate Count

| Country | ISO3 | Candidates | Country | ISO3 | Candidates | Country | ISO3 | Candidates |
| :--- | :---: | ---: | :--- | :---: | ---: | :--- | :---: | ---: |
| South Sudan | `SSD` | 2,784 | Ghana | `GHA` | 594 | United States | `USA` | 305 |
| Central African Republic | `CAF` | 1,880 | Ethiopia | `ETH` | 519 | Côte d'Ivoire | `CIV` | 200 |
| Australia | `AUS` | 1,545 | India | `IND` | 459 | Guinea | `GIN` | 199 |
| Brazil | `BRA` | 1,059 | Chad | `TCD` | 394 | Indonesia | `IDN` | 168 |
| Nigeria | `NGA` | 929 | Cameroon | `CMR` | 333 | Burkina Faso | `BFA` | 161 |

*(These counts reflect the output of the current detection and spatial-matching rules and should not be interpreted as rankings of countries by total pollution or illegal activity, as seasonal land-cover burning, cloud cover, and inventory coverage vary across regions.)*

### Representative Candidate Clusters

* **Candidate `CLU-002792` — Iraq (`IRQ`, `34.89622°N, 43.80514°E`):** Active across **8 consecutive days** (`67.6%` nighttime passes, `21.43 MW` mean FRP, `ATH = 51.12`), located **27.18 km** from the nearest Climate TRACE asset in the Baiji/Saladin industrial corridor.
* **Candidate `CLU-003219` — Russia (`RUS`, `68.52520°N, 79.95330°E`):** Active across **8 consecutive days** (`25.06 MW` mean FRP, `ATH = 62.94`), located **80.83 km** from the nearest Climate TRACE facility in the Yamal-Nenets gas-flaring region.

---

## 06. Honesty & Known Limitations

1. **Satellite Resolution Cannot Establish Legal Ownership:** VIIRS has a nominal spatial resolution of 375m × 375m at nadir. Flagged coordinates identify a persistent thermal detection area rather than a specific building, machine, or legal operator; high-resolution optical imagery or ground inspection is required to verify the source.
2. **Seasonal Agricultural & Savanna Burning:** Recurring crop-residue or savanna fires on fixed plots in dry-season belts (e.g., Sub-Saharan Africa, Northern Australia, Brazil) can pass multi-day persistence thresholds. Nighttime detection ratios ($`f_{\mathrm{night}}`$) and spatial compactness ($`\sigma_r \le 250\text{ m}`$) suppress daytime-only burns but do not eliminate all biomass burning.
3. **High-Latitude Winter Solar Zenith Angle:** At latitudes above ~60°N during December winter solstice conditions, low solar elevation can cause afternoon VIIRS overpasses to be tagged as `"N"`, elevating `night_ratio` for Arctic oil-and-gas flaring clusters.
4. **Cloud Cover Occlusion:** Thick tropical cloud cover blocks thermal infrared observations, making observed active-day counts ($`D_i`$) a conservative lower bound in equatorial regions.
5. **Offshore Oil & Gas Flaring:** The current pipeline does not apply an Exclusive Economic Zone (EEZ) coastline mask, so uncataloged offshore rigs appear alongside onshore candidates.
6. **Overpass Sampling Windows:** NOAA-20 and NOAA-21 VIIRS sensors observe Earth around ~1:30 PM and ~1:30 AM local solar time, suppressing morning-only agricultural clutter while potentially under-sampling facilities operating solely during morning shifts.
7. **Prioritization Scores Are Not Pollution Measurements:** `priority_score` and `ath_score` rank spatiotemporal anomalies for investigation—they are not validated estimates of greenhouse gas tonnage, $`\mathrm{PM_{2.5}}`$ concentration, toxicity, or regulatory noncompliance.

### What We Can Responsibly Conclude
This pipeline demonstrates that open satellite thermal streams and facility-level emissions inventories can be systematically cross-referenced at global scale to surface reproducible blind-spot candidates. Rather than claiming that all 14,334 uninventoried candidates are industrial polluters, the tool makes potential registry gaps visible, explains why each cluster was flagged, and equips investigators with exportable evidence and optical satellite verification links.

---

## 07. Setup, Architecture & Declarations

* **Architecture & Local Quickstart:** See **[architecture-and-quickstart.md](./architecture-and-quickstart.md)** for full setup instructions, the Google Drive dataset archive link, and commands to run the Python pipeline, FastAPI server, and React/MapLibre frontend.
* **System Specification & API Contracts:** See **[SPEC.md](./SPEC.md)** and **[CONTRACTS.md](./CONTRACTS.md)**.
* **Data Sources, AI Declarations & License:** See **[declarations.md](./declarations.md)** and **[LICENSE](./LICENSE)**.

---

## 08. README & Documentation Writers

* Oliver Lukito — [GitHub Profile](https://github.com/azurinity)
* Angel Chen — [GitHub Profile](https://github.com/kaikai111666888-creator)
* Gemini 4 Hydrogen — [Google AI Studio Intro](https://aistudio.google.com/docs/models/gemini-4-hydrogen)
* Claude Sonnet 5.5 — [Claude Platform Intro](https://platform.claude.com/docs/en/models/sonnet-5-5/overview)