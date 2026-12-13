## Architecture & Quickstart

```text
global-thermal-pollution-auditor/
├── apps/
│   ├── backend/
│   │   ├── app/                  # FastAPI server (main.py) & constants (config.py)
│   │   ├── pipeline/             # build_reference_index.py & cluster_hotspots.py
│   │   └── requirements.txt      # Python dependencies
│   └── frontend/                 # Modular React 19 + TypeScript + MapLibre GL JS explorer
│       └── package.json          # Frontend dependencies
├── data/
│   ├── raw/                      # Climate TRACE CSV, FIRMS VIIRS 7d CSVs, GVP Volcano XLS
│   └── processed/                # Parquet indexes + audit_clusters.json / .geojson
├── LICENSE
├── README.md
├── SPEC.md
├── CONTRACTS.md
├── architecture-and-quickstart.md
└── declarations.md
```

### Dependencies Overview

* **Backend & Spatial Pipeline (`apps/backend/requirements.txt`, Python 3.11+):**
  * `pandas`, `numpy`, `pyarrow` — Chunked CSV ingestion and columnar `.parquet` storage.
  * `scikit-learn` — Haversine `DBSCAN` (`ball_tree`) spatiotemporal clustering.
  * `scipy` — 3D unit-sphere `cKDTree` nearest-neighbor spatial joins.
  * `reverse_geocoder` — Offline reverse geocoding mapped to ISO-3166 alpha-3 country codes.
  * `fastapi`, `uvicorn[standard]` — REST, GeoJSON, reference overlay, and CSV streaming endpoints.

* **Frontend WebGL Explorer (`apps/frontend/package.json`, Node.js 20+ / `pnpm`):**
  * `react`, `react-dom`, `typescript`, `vite` — Component UI framework and build toolchain.
  * `maplibre-gl` — Hardware-accelerated WebGL vector/circle/heatmap map rendering.
  * `lucide-react` — Crisp UI iconography.

---

### 1. Prepare Local Repository

Clone this repository into your PC:

```powershell
# GitHub CLI
gh repo clone azurinity/global-thermal-pollution-auditor

# Or using standard Git:
git clone https://github.com/azurinity/global-thermal-pollution-auditor.git
cd global-thermal-pollution-auditor
```

Open this [Google Drive folder](https://drive.google.com/drive/folders/1RDMRO0o60CTRqrQkDWeWtNjUxO6dlAB4?usp=sharing) and download `data.zip`.

Extract the downloaded `data.zip` into the root of the cloned repository so the folder structure matches what's shown in [SPEC.md](./SPEC.md). *(Large raw CSV/Parquet archives are excluded from GitHub due to file size limits.)*

---

### 2. Backend & Spatial Pipeline Setup

**Note:** You may need to install Python 3.13+ before doing the rest of the steps. (recommended)
```powershell
cd apps/backend
python -m venv .venv      # or, use "py" instead of "python" if you use the "py" prefix. And apply that for the rest of the commands.
.\.venv\Scripts\Activate.ps1        # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt

# Compile Climate TRACE (155,448 point sources) & GVP Volcanoes (1,209)
python -m pipeline.build_reference_index

# Cluster 643,285 global VIIRS detections & generate audit GeoJSON/JSON
python -m pipeline.cluster_hotspots

# Start FastAPI server on http://127.0.0.1:8000
uvicorn app.main:app --reload --port 8000
```

Keep this terminal running (API listens on `http://127.0.0.1:8000`).

---

### 3. Frontend Explorer Setup

Open a second terminal at the repository root:

```powershell
cd apps/frontend
pnpm install
pnpm dev
```

Open `http://localhost:5173/` in your browser.