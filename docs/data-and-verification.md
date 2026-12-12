### Step 1: Create Data Staging Folders Inside `unsolved-terminals`

Open your terminal in `unsolved-terminals` (alongside your existing `docs\` folder) and create the local data hierarchy:

```powershell
New-Item -ItemType Directory -Force -Path data\raw\firms, data\raw\climatetrace, data\raw\volcanoes, data\processed

```

Your directory structure should now look like this:

```text
unsolved-terminals/
├── data/
│   ├── processed/
│   └── raw/
│       ├── climatetrace/
│       ├── firms/
│       └── volcanoes/
└── docs/
    └── idea-and-plan.md

```

*(When you initialize Git after `01:00 WIB`, add `data/` to `.gitignore` so multi-hundred-megabyte raw CSVs are never committed to GitHub.)*

---

### Step 2: Download NASA FIRMS VIIRS 375m Global Feeds (NOAA-20 & NOAA-21)

1. **Download the 4 Direct Global NRT CSVs (No Auth Required):**
Run these commands from `unsolved-terminals` to pull both the 7-day canonical global audit datasets and the 48-hour lightweight smoke-test fixtures:


```powershell
# NOAA-20 (J1_VIIRS_C2) Global 7-Day & 48-Hour
curl.exe -L "https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_7d.csv" -o "data\raw\firms\J1_VIIRS_C2_Global_7d.csv"
curl.exe -L "https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-20-viirs-c2/csv/J1_VIIRS_C2_Global_48h.csv" -o "data\raw\firms\J1_VIIRS_C2_Global_48h.csv"

# NOAA-21 (J2_VIIRS_C2) Global 7-Day & 48-Hour
curl.exe -L "https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-21-viirs-c2/csv/J2_VIIRS_C2_Global_7d.csv" -o "data\raw\firms\J2_VIIRS_C2_Global_7d.csv"
curl.exe -L "https://firms.modaps.eosdis.nasa.gov/data/active_fire/noaa-21-viirs-c2/csv/J2_VIIRS_C2_Global_48h.csv" -o "data\raw\firms\J2_VIIRS_C2_Global_48h.csv"

```


2. **Submit Optional 14- or 30-Day Archive Requests Now:**
* Open `[https://firms.modaps.eosdis.nasa.gov/download/](https://firms.modaps.eosdis.nasa.gov/download/)` and sign in with your email or Earthdata account.


* Submit two separate CSV requests—one for **VIIRS NOAA-20 375m** and one for **VIIRS NOAA-21 375m**—covering **World** (or Eastern/Western hemispheres if row caps apply) for the past 14–30 days ending `2026-12-11`.


* Email delivery takes 10–30 minutes; once received, place the CSVs into `data\raw\firms\`.





---

### Step 3: Download & Extract Climate TRACE Global Sector Packages

1. Open `[https://climatetrace.org/data](https://climatetrace.org/data)` in your browser and switch the filter mode to **Sector**.


2. Download the global CSV ZIP archives for the **5 stationary thermal point-source sectors** only:


* `power`
* `manufacturing`
* `fossil-fuel-operations`
* `waste`
* `mineral-extraction`


3. Do **not** download `forestry-and-land-use`, `agriculture`, `road-transportation`, `shipping`, or `aviation`.


4. Extract each downloaded ZIP into its own subfolder under `data\raw\climatetrace\`:
```powershell
foreach ($sector in @("power", "manufacturing", "fossil-fuel-operations", "waste", "mineral-extraction")) {
    $zip = Get-ChildItem "$HOME\Downloads\*$sector*.zip" | Select-Object -First 1
    if ($zip) {
        Expand-Archive -Path $zip.FullName -DestinationPath "data\raw\climatetrace\$sector" -Force
        Write-Host "Extracted $($zip.Name)"
    } else {
        Write-Warning "ZIP not found for sector: $sector"
    }
}

```


*(Adjust the `$zip` path if your browser saves downloads to a different folder.)*

---

### Step 4: Download Smithsonian GVP Holocene Volcano Catalog

1. Open `[https://volcano.si.edu/](https://volcano.si.edu/)` and navigate to **Database** $\rightarrow$ **Volcanoes of the World** $\rightarrow$ **Holocene Volcano List**.


2. Click **Download / Export** (CSV or Excel format) and move the downloaded file into `data\raw\volcanoes\`.



---

### Step 5: Verify All Downloaded Datasets (Read-Only One-Liners)

Run these three validation commands from `unsolved-terminals` without saving any files to disk. They confirm that every required column, data type, and row count matches your specification.

#### 1. Verify NASA FIRMS CSVs

```powershell
python -c "import glob, pandas as pd; req={'latitude','longitude','bright_ti4','bright_ti5','acq_date','acq_time','satellite','confidence','frp','daynight'}; [print(p, '| rows:', len(df), '| missing:', req-set(df.columns), '| conf:', df['confidence'].value_counts().to_dict(), '| dates:', df['acq_date'].min(), 'to', df['acq_date'].max()) for p in sorted(glob.glob('data/raw/firms/*.csv')) for df in [pd.read_csv(p, dtype={'acq_time': str})]]"

```

* **Pass Criteria:** `missing: set()` on all files, `conf` shows `'n'`, `'h'`, and `'l'` counts, and `acq_time` remains a string.



#### 2. Verify Climate TRACE Point-Source CSVs

Each sector ZIP contains multiple tables (country summaries, ownership tables, and facility-level `*_emissions_sources.csv` files). Run this check to isolate the facility-level files and confirm the global asset count (~387,000 unique facilities):

```powershell
python -c "import glob, pandas as pd; req={'source_id','source_name','iso3_country','sector','subsector','source_type','lat','lon','start_time','emissions_quantity'}; files=[p for p in sorted(glob.glob('data/raw/climatetrace/**/*.csv', recursive=True)) if req.issubset(set(pd.read_csv(p, nrows=1).columns))]; total=0; [print('VALID:', p, '| unique_sources:', (n:=pd.read_csv(p, usecols=['source_id','lat','lon']).dropna(subset=['lat','lon'])['source_id'].nunique())) or (total:=total+n) for p in files]; print('TOTAL UNIQUE GLOBAL FACILITIES:', total)"

```

* **Pass Criteria:** All 5 sectors print a `VALID:` line and `TOTAL UNIQUE GLOBAL FACILITIES` is ~380,000–390,000. Note the exact filename suffix (typically `*_emissions_sources.csv`) so your post-kickoff script loads only those files.



#### 3. Verify Smithsonian GVP Volcano Catalog & Header Offset

GVP exports often include a 1-row banner above the column headers and use `latin-1` encoding. Check which `skiprows` offset exposes `Latitude` and `Longitude`:

```powershell
python -c "import glob, pandas as pd; [print(p, f'skiprows={s}', 'rows:', len(df), 'cols:', list(df.columns[:7])) for p in glob.glob('data/raw/volcanoes/*') for s in (0,1,2) for df in [pd.read_csv(p, skiprows=s, encoding='latin-1') if p.endswith('.csv') else pd.read_excel(p, skiprows=s)] if {'Latitude','Longitude'}.issubset(df.columns)]"

```

* **Pass Criteria:** Prints one matching line showing `skiprows=0` or `skiprows=1` and ~1,400 rows.



---

### Step 6: Verify Python, Node/pnpm, GitHub Auth, and Inspection Tools

1. **Verify Python Geospatial & API Stack (Including Offline Country Attribution):**
Since Stage 4 assigns each cluster centroid's ISO-3166 alpha-3 country code offline (`reverse_geocoder` + `pycountry` to convert ISO-2 results to `iso3_country`), verify all packages load cleanly:


```powershell
python -c "import pandas, numpy, scipy, sklearn, pyarrow, fastapi, uvicorn, openpyxl, reverse_geocoder, pycountry; print('Python stack OK')"

```


*(If `reverse_geocoder` or `pycountry` is missing, install via `pip install reverse_geocoder pycountry` now—it bundles an offline coordinate index so `cluster_hotspots.py` needs zero network calls at runtime.)*
2. **Verify Frontend Toolchain (`Node 20+` & `pnpm`):**
```powershell
node -v; pnpm -v

```


Confirm both return valid versions and that your network can reach the npm registry so scaffolding `vite`, `react`, `typescript`, `maplibre-gl`, and `lucide-react` at `01:00 WIB` takes under a minute.