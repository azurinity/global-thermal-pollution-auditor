## Architecture & Quickstart

```text
global-thermal-pollution-auditor/
├── apps/
│   ├── backend/
│   │   ├── app/                  # FastAPI server (main.py) & constants (config.py)
│   │   ├── pipeline/             # build_reference_index.py & cluster_hotspots.py
│   │   └── requirements.txt
│   └── frontend/                 # Modular React 19 + TypeScript + MapLibre GL JS explorer
├── data/
│   ├── raw/                      # Climate TRACE CSV, FIRMS VIIRS 7d CSVs, GVP Volcano XLS
│   └── processed/                # Parquet indexes + audit_clusters.json / .geojson
├── SPEC.md
├── CONTRACTS.md
└── README.md

```

### 1. Prepare Local Repository

Clone this repository into your PC.
```powershell
# GitHub CLI
gh repo clone azurinity/global-thermal-pollution-auditor

# If using Git, instead:
git clone https://github.com/azurinity/global-thermal-pollution-auditor.git
```

Open this Google Drive [https://drive.google.com/drive/folders/1RDMRO0o60CTRqrQkDWeWtNjUxO6dlAB4?usp=sharing](link), and download `data.zip`.

Extract the downloaded `data.zip` into the root of the cloned repository. That's it.
(Data cannot be pushed into GitHub remote repository due to its size. Thanks for your understanding.)

### 2. Backend & Spatial Pipeline Setup

```powershell
cd apps/backend
py -m venv .venv
.\.venv\Scripts\Activate.ps1        # macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt

# Compile Climate TRACE & Smithsonian GVP reference Parquet indexes
py -m pipeline.build_reference_index

# Run global Haversine DBSCAN clustering, cKDTree spatial join & scoring
py -m pipeline.cluster_hotspots

# Start FastAPI server on [http://127.0.0.1:8000](http://127.0.0.1:8000)
uvicorn app.main:app --reload --port 8000

```

### 3. Frontend Explorer Setup

```powershell
cd apps/frontend
pnpm install
pnpm dev

```

Open `http://localhost:5173/` in your browser.

---