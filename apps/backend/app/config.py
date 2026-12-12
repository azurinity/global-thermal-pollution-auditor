from pathlib import Path

# Resolve repository root (three levels up from apps/backend/app/config.py)
REPO_ROOT = Path(__file__).resolve().parents[3]
DATA_DIR = REPO_ROOT / "data"
RAW_DIR = DATA_DIR / "raw"
PROCESSED_DIR = DATA_DIR / "processed"

# Exact local raw dataset paths
CLIMATE_TRACE_CSV = RAW_DIR / "climatetrace" / "DATA" / "emissions_co2e_100yr_v5_13_0.csv"
GVP_VOLCANO_XLS = RAW_DIR / "volcanoes" / "GVP_Volcano_List_Holocene_202612120332.xls"

FIRMS_7D_FILES = [
    RAW_DIR / "firms" / "J1_VIIRS_C2_Global_7d.csv",
    RAW_DIR / "firms" / "J2_VIIRS_C2_Global_7d.csv",
]
FIRMS_48H_FILES = [
    RAW_DIR / "firms" / "J1_VIIRS_C2_Global_48h.csv",
    RAW_DIR / "firms" / "J2_VIIRS_C2_Global_48h.csv",
]

# Processed artifacts
SOURCES_PARQUET = PROCESSED_DIR / "global_sources.parquet"
VOLCANOES_PARQUET = PROCESSED_DIR / "global_volcanoes.parquet"
AUDIT_JSON = PROCESSED_DIR / "audit_clusters.json"
AUDIT_GEOJSON = PROCESSED_DIR / "audit_clusters.geojson"

# Spatial & clustering parameters
EARTH_RADIUS_KM = 6371.0
DBSCAN_EPS_KM = 0.50          # 500 m radius
DBSCAN_MIN_SAMPLES = 3
MIN_DISTINCT_DAYS = 2
VOLCANO_RADIUS_KM = 5.0
CATALOGED_RADIUS_KM = 1.5
PERIPHERAL_RADIUS_KM = 5.0