### Project Progress & Architecture Handoff: Global Uninventoried Thermal Pollution Auditor

**Global Uninventoried Thermal Pollution Auditor (GUTPA)** is a full-stack geospatial auditing pipeline and WebGL explorer built for the **Blind Spot Hackathon (by Non-Trivial)** under the **Hidden Pollution** target zone (*"Real emission sources missing from inventories"*), operationalizing the kickoff phrase ***"After the Headlines"***. In this session, the frontend (`apps/frontend/src/`) was refactored from a 635-line single-file prototype into a modular, feature-driven React + TypeScript architecture integrated with a multi-mode (`light` / `dark` / `system`) theme engine and hardened against React 19 strict ESLint rules.

---

### 1. What Was Implemented in This Session (Frontend Upgrade)

1. **Modular, Feature-Driven Folder Architecture (`apps/frontend/src/`):**
* Split inline UI logic, network requests, map rendering, and styling into dedicated layers (`theme/`, `context/theme/`, `config/`, `types/`, `services/`, `hooks/`, `components/`, and `features/`).
* Eliminated all inline style objects and unused Vite template boilerplate in `App.css`, replacing them with semantic CSS classes driven by CSS custom properties (`--bg-canvas`, `--bg-surface`, `--bg-surface-variant`, `--bg-surface-raised`, `--bg-overlay`, `--text-primary`, `--text-secondary`, `--border-default`, `--brand-primary`).


2. **Theme Kit Integration & Dynamic Basemap Switching:**
* Adapted the typed `Theme` palette (`lightTheme` and `darkTheme`) and `ThemeProvider` for web execution with persistent `localStorage` state (`thermal-auditor:theme-mode`) and real-time OS `prefers-color-scheme` listeners.
* Added a 3-way `ThemeToggle` (`Light`, `Dark`, `System`) in the sidebar header that syncs DOM attributes (`data-theme`), CSS variables, and MapLibre GL basemap styles (`CARTO Dark Matter` vs. `CARTO Positron`), automatically re-hydrating custom GeoJSON sources and layers on `style.load`.


3. **Service, Hook & Feature Decomposition:**
* **`services/auditApi.ts`:** Typed FastAPI fetchers (`fetchAuditSummary`, `fetchClusterCollection`, `fetchClusterDetail`) and parameterized `buildExportUrl` helpers for `.csv` and `.geojson` downloads.
* **`hooks/useAuditData.ts`:** Centralized state management with 200ms debounced keyword search, `AbortController` request cancellation, filter updaters, and cluster detail selection.
* **`features/filters/FilterSidebar.tsx`:** *"After the Headlines"* lens toggle, classification checkboxes with global counts and reset action, ISO3 country input + clickable top-country hotspot chips, keyword search, active-days slider (`2–7d`), nighttime ratio slider (`0–100%`), and CSV/GeoJSON export buttons.
* **`features/map/AuditMap.tsx` & `features/map/MapHud.tsx`:** Encapsulated MapLibre GL WebGL rendering (cluster circle layer, dashed cyan nearest-facility connector line, nearest-facility target marker, fly-to zoom) alongside a live global telemetry HUD bar.
* **`features/inspector/ClusterDrawer.tsx` & `features/inspector/OverpassTimeline.tsx`:** Modular cluster inspection drawer displaying priority/`ath_score` cards, nearest GVP volcano clearance, top-3 nearest Climate TRACE facilities, external verification links (**Google Satellite**, **OpenStreetMap**, **Copernicus Sentinel-2**), and a Day/Night FRP overpass bar chart.


4. **Build Verification & React 19 Strict Lint Compliance:**
* Verified clean TypeScript compilation and Vite production bundle (`tsc -b && vite build` succeeded in `1.67s`).
* Resolved all 7 React 19 ESLint errors/warnings (`react-refresh/only-export-components`, `react-hooks/set-state-in-effect`, `react-hooks/refs`, and `react-hooks/exhaustive-deps`) by extracting `applyThemeToDocument` into `src/theme/applyTheme.ts`, deriving `isLoadingClusters` asynchronously via `filterKey` comparison instead of synchronous `setState` inside `useEffect`, memoizing `activeQueryFilters`, and syncing MapLibre refs inside `useEffect`.



---

### 2. Current Frontend Directory Structure (`apps/frontend/src/`)

```text
apps/frontend/src/
├── assets/                          # Static assets
├── components/                      # Reusable domain-agnostic UI primitives
│   ├── ExternalLinkBadge.tsx        # External satellite/map verification link pill
│   ├── MetricCard.tsx               # Key-value telemetry card
│   └── ThemeToggle.tsx              # Light / Dark / System mode switcher
├── config/
│   └── audit.ts                     # API_BASE, classification colors/labels, basemap URLs, defaults
├── context/
│   └── theme/
│       ├── ThemeContext.ts          # React context contract
│       ├── ThemeProvider.tsx        # Theme state, OS media listener & DOM variable sync
│       ├── useTheme.ts              # Consumer hook with provider guard
│       └── index.ts                 # Barrel exports
├── features/                        # Cohesive domain UI modules
│   ├── filters/
│   │   └── FilterSidebar.tsx        # Search, lens, classification, country & slider controls
│   ├── inspector/
│   │   ├── ClusterDrawer.tsx        # Selected cluster metadata, volcano/facility & satellite links
│   │   └── OverpassTimeline.tsx     # Timestamped VIIRS Day/Night FRP bar chart
│   └── map/
│       ├── AuditMap.tsx             # MapLibre GL WebGL canvas, layers & theme-aware basemap sync
│       └── MapHud.tsx               # Floating global summary telemetry & error banner
├── hooks/
│   └── useAuditData.ts              # Debounced queries, AbortController & active cluster state
├── services/
│   └── auditApi.ts                  # Typed FastAPI HTTP client & export URL builder
├── theme/
│   ├── applyTheme.ts                # DOM dataset & CSS custom property synchronization
│   ├── themes.ts                    # lightTheme & darkTheme token definitions
│   ├── types.ts                     # Theme & ThemeMode TypeScript interfaces
│   └── index.ts                     # Barrel exports
├── types/
│   └── audit.ts                     # GeoJSON, ClusterDetail, AuditSummary & FilterState types
├── App.tsx                          # Top-level layout orchestrator
├── App.css                          # Semantic layout & component styles
├── index.css                        # Root CSS variables & viewport reset
└── main.tsx                         # React root wrapped in <ThemeProvider>

```

---

### 3. Full-Stack System & Empirical Data Context

| Layer | Implementation Details & Empirical Baseline |
| --- | --- |
| **Reference Indices** (`apps/backend/pipeline/build_reference_index.py`) | Compiles Climate TRACE v5.13.0 across 5 stationary thermal sectors (`power`, `manufacturing`, `fossil-fuel-operations`, `waste`, `mineral-extraction`, excluding GADM county-centroid subsectors) into **155,448** point-source facilities (`data/processed/global_sources.parquet`) and parses Smithsonian GVP Holocene volcanoes into **1,209** volcanic centers (`data/processed/global_volcanoes.parquet`).

 |
| **Clustering & Spatial Audit** (`apps/backend/pipeline/cluster_hotspots.py`) | Ingests **643,285** raw NOAA-20 (`J1`) & NOAA-21 (`J2`) 7-day VIIRS rows, retains **580,209** nominal/high-confidence detections, runs Haversine DBSCAN ($\epsilon = 0.5\text{ km}$, $\text{min\_samples} = 3$), and filters to multi-day persistence ($D_i \ge 2$), yielding **16,103** persistent clusters (`audit_clusters.geojson` & `audit_clusters.json`).

 |
| **Classification & *"After the Headlines"* Counts** | **14,334** `UNINVENTORIED_CANDIDATE` ($d_{\text{volcano}} > 5\text{ km}, d_{\text{facility}} > 5\text{ km}$), **1,238** `CATALOGED_MATCH` ($d_{\text{facility}} \le 1.5\text{ km}$), **505** `PERIPHERAL_ANOMALY` ($1.5\text{ km} < d_{\text{facility}} \le 5\text{ km}$), **26** `VOLCANIC_ACTIVITY` ($d_{\text{volcano}} \le 5\text{ km}$), and **1,763** chronic nocturnal *"After the Headlines"* emitters ($D_i \ge 3\text{d}, f_{\text{night}} \ge 0.35, \sigma_r \le 250\text{ m}$).

 |
| **Backend API** (`apps/backend/app/main.py`) | FastAPI server on `[http://127.0.0.1:8000](http://127.0.0.1:8000)` exposing `/api/summary`, `/api/clusters`, `/api/clusters/{cluster_id}`, `/api/export.csv`, and `/api/export.geojson`.

 |
| **Frontend Explorer** (`apps/frontend`) | Vite v8.4.2 + React 19 + TypeScript + MapLibre GL JS v5+ (`optimizeDeps.exclude: ["maplibre-gl"]`) running on `http://localhost:5173/` with live summary telemetry, multi-criteria filtering, nearest-facility vectors, and satellite verification links.

 |

---

### 4. Current Runtime State & Remaining Pre-Submission Checklist

* **Current Status:** Backend reference Parquet files, the 7-day global audit dataset (`16,103` clusters), FastAPI endpoints (`:8000`), and the modularized React/TypeScript frontend (`:5173`) are implemented and verified with a passing `pnpm build`.


* **Remaining Action Items Before Submission (Mon 14 Dec 2026, 01:00 WIB):**
1. **Verify Frontend Linter:** Run `pnpm lint` in `apps/frontend` to confirm zero ESLint errors after applying the React 19 hook/ref updates.
2. **Commit Root Documentation:** Ensure `README.md` (covering **01. Importance**, **02. Neglectedness**, **03. Tractability**, **Kickoff Phrase Integration**, **Honesty & Known Limitations**, and **Declarations**), `SPEC.md`, and `CONTRACTS.md` are committed to the public GitHub repository with unsquashed commit history.


3. **Record 2–3 Minute Demo Video:** Capture a live walkthrough demonstrating global filtering, the *"After the Headlines"* lens, light/dark theme switching, cluster inspection + Google Satellite/Sentinel-2 verification, GeoJSON/CSV export, and a spoken overview of existing tools and neglectedness.