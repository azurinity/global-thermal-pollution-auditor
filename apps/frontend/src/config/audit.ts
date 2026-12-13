import type {
  AuditFilterState,
  Classification,
  FacilitySector,
  InvestigativePreset,
  MapColorMetric,
  MapSizeMetric,
  RecencyWindow,
  RegionPreset,
  SortField,
} from "../types/audit";

export const API_BASE =
  import.meta.env.VITE_API_BASE || "http://127.0.0.1:8000";

export interface ClassificationMeta {
  label: string;
  shortLabel: string;
  color: string;
}

export const CLASSIFICATION_META: Record<Classification, ClassificationMeta> = {
  UNINVENTORIED_CANDIDATE: {
    label: "Uninventoried Candidate",
    shortLabel: "Uninventoried",
    color: "#ef4444",
  },
  PERIPHERAL_ANOMALY: {
    label: "Peripheral Anomaly",
    shortLabel: "Peripheral",
    color: "#f59e0b",
  },
  CATALOGED_MATCH: {
    label: "Cataloged Match",
    shortLabel: "Cataloged",
    color: "#10b981",
  },
  VOLCANIC_ACTIVITY: {
    label: "Volcanic Activity",
    shortLabel: "Volcanic",
    color: "#8b5cf6",
  },
};

export const ALL_CLASSIFICATIONS = Object.keys(
  CLASSIFICATION_META,
) as Classification[];

export interface SectorMeta {
  label: string;
  color: string;
}

export const SECTOR_META: Record<FacilitySector, SectorMeta> = {
  power: { label: "Power", color: "#3b82f6" },
  manufacturing: { label: "Manufacturing", color: "#f59e0b" },
  "fossil-fuel-operations": { label: "Fossil Fuels", color: "#ef4444" },
  waste: { label: "Waste", color: "#10b981" },
  "mineral-extraction": { label: "Minerals", color: "#a855f7" },
};

export const ALL_SECTORS = Object.keys(SECTOR_META) as FacilitySector[];

export const DEFAULT_FILTERS: AuditFilterState = {
  selectedClasses: [
    "UNINVENTORIED_CANDIDATE",
    "PERIPHERAL_ANOMALY",
    "CATALOGED_MATCH",
  ],
  afterHeadlinesOnly: false,
  searchQuery: "",

  viewportOnly: false,
  selectedCountries: [],
  latitudeBand: "all",
  minLat: -90,
  maxLat: 90,
  minFacilityKm: 0,
  maxFacilityKm: 250,
  selectedSectors: [],
  minVolcanoKm: 0,

  minDays: 2,
  maxDays: 8,
  maxSpreadM: 500,
  minMeanFrp: 0,
  maxMeanFrp: 200,
  minSteadiness: 0.1,
  minDetections: 3,
  dualSatelliteOnly: false,
  minNightRatio: 0,
  maxNightRatio: 1,

  recencyWindow: "all",
  sortBy: "priority_score",
  displayLimit: 1000,
  mapSizeBy: "distinct_days",
  mapColorBy: "classification",
  showHeatmap: false,
  showFacilitiesLayer: false,
  showVolcanoesLayer: false,
};

export const INVESTIGATIVE_PRESETS: InvestigativePreset[] = [
  {
    id: "ath_industrial",
    label: "ATH Industrial",
    description:
      "Non-polar (|lat| < 55°), >=4d, >=40% night, tight <=150m point sources",
    patch: {
      selectedClasses: ["UNINVENTORIED_CANDIDATE"],
      afterHeadlinesOnly: true,
      latitudeBand: "non_polar",
      minLat: -55,
      maxLat: 55,
      minDays: 4,
      maxDays: 8,
      minNightRatio: 0.4,
      maxNightRatio: 1,
      maxSpreadM: 150,
      sortBy: "ath_score",
    },
  },
  {
    id: "brick_kilns",
    label: "Brick / Lime Kilns",
    description:
      "Low-to-mid FRP (1–15 MW), <=150m spread, >=4d, subtropical/tropical",
    patch: {
      selectedClasses: ["UNINVENTORIED_CANDIDATE", "PERIPHERAL_ANOMALY"],
      afterHeadlinesOnly: false,
      latitudeBand: "custom",
      minLat: -45,
      maxLat: 45,
      minMeanFrp: 1,
      maxMeanFrp: 15,
      maxSpreadM: 150,
      minDays: 4,
      maxDays: 8,
      minNightRatio: 0.35,
      maxNightRatio: 1,
      sortBy: "ath_score",
    },
  },
  {
    id: "gas_flares",
    label: "Undocumented Flares",
    description:
      "High FRP (>=15 MW), >=60% night, <=200m spread near fossil-fuel basins",
    patch: {
      selectedClasses: ["UNINVENTORIED_CANDIDATE", "PERIPHERAL_ANOMALY"],
      afterHeadlinesOnly: false,
      minMeanFrp: 15,
      maxMeanFrp: 200,
      minNightRatio: 0.6,
      maxNightRatio: 1,
      maxSpreadM: 200,
      selectedSectors: ["fossil-fuel-operations"],
      sortBy: "mean_frp_mw",
    },
  },
  {
    id: "peripheral_expansions",
    label: "Plant Expansions",
    description:
      "Peripheral anomalies 1.5–5.0 km outside cataloged facilities (>=3d)",
    patch: {
      selectedClasses: ["PERIPHERAL_ANOMALY"],
      afterHeadlinesOnly: false,
      minFacilityKm: 1.5,
      maxFacilityKm: 5.0,
      minDays: 3,
      maxDays: 8,
      sortBy: "priority_score",
    },
  },
  {
    id: "newly_emerged",
    label: "Active Last 48h",
    description:
      "Uninventoried & peripheral hotspots active in the last 48 hours",
    patch: {
      selectedClasses: ["UNINVENTORIED_CANDIDATE", "PERIPHERAL_ANOMALY"],
      afterHeadlinesOnly: false,
      recencyWindow: "48h",
      minDays: 2,
      maxDays: 8,
      sortBy: "last_seen_utc",
    },
  },
];

export const REGION_PRESETS: RegionPreset[] = [
  {
    id: "south_se_asia",
    label: "South & SE Asia",
    countries: [
      "IND",
      "IDN",
      "VNM",
      "THA",
      "MMR",
      "BGD",
      "PAK",
      "PHL",
      "MYS",
      "KHM",
      "LAO",
    ],
  },
  {
    id: "mena",
    label: "MENA",
    countries: [
      "IRQ",
      "SAU",
      "DZA",
      "IRN",
      "EGY",
      "ARE",
      "KWT",
      "OMN",
      "QAT",
      "LBY",
      "SYR",
      "TUR",
    ],
  },
  {
    id: "africa_sub",
    label: "Sub-Saharan Africa",
    countries: [
      "NGA",
      "ZAF",
      "COD",
      "ZMB",
      "AGO",
      "TZA",
      "MOZ",
      "GHA",
      "CMR",
      "SSD",
      "CAF",
    ],
  },
  {
    id: "americas",
    label: "Americas",
    countries: [
      "USA",
      "BRA",
      "MEX",
      "COL",
      "VEN",
      "ARG",
      "PER",
      "CHL",
      "CAN",
      "ECU",
    ],
  },
  {
    id: "arctic_basins",
    label: "Arctic (>60°N)",
    countries: [],
    latitudeBand: "custom",
    minLat: 60,
    maxLat: 90,
  },
];

export const SORT_OPTIONS: Array<{ value: SortField; label: string }> = [
  { value: "priority_score", label: "Blind-Spot Priority Score" },
  { value: "ath_score", label: "ATH Chronic Score" },
  { value: "mean_frp_mw", label: "Mean Radiant Power (MW)" },
  { value: "max_frp_mw", label: "Peak Radiant Power (MW)" },
  { value: "distinct_days", label: "Active Days (Longest)" },
  { value: "detection_count", label: "Detection Count (Highest)" },
  { value: "spatial_spread_m", label: "Tightest Point Source (Spread ↑)" },
  { value: "nearest_facility_km", label: "Deepest Blind Spot (Dist ↓)" },
  { value: "last_seen_utc", label: "Most Recent Detection" },
];

export const MAP_SIZE_OPTIONS: Array<{ value: MapSizeMetric; label: string }> =
  [
    { value: "distinct_days", label: "Active Days (2d–8d)" },
    { value: "mean_frp_mw", label: "Mean FRP (MW)" },
    { value: "ath_score", label: "ATH Chronic Score" },
    { value: "detection_count", label: "Detection Count" },
    { value: "fixed", label: "Fixed Compact Pin" },
  ];

export const MAP_COLOR_OPTIONS: Array<{
  value: MapColorMetric;
  label: string;
}> = [
  { value: "classification", label: "Audit Classification" },
  { value: "ath_score", label: "ATH Score Gradient" },
  { value: "night_ratio", label: "Nighttime Burn Ratio" },
  { value: "mean_frp_mw", label: "Mean FRP Intensity" },
  { value: "sector", label: "Nearest Facility Sector" },
];

export const RECENCY_OPTIONS: Array<{ value: RecencyWindow; label: string }> = [
  { value: "all", label: "All 7d" },
  { value: "72h", label: "72h" },
  { value: "48h", label: "48h" },
  { value: "24h", label: "24h" },
];

export const DISPLAY_LIMIT_OPTIONS = [250, 500, 1000, 2000, 5000, 0];

export const MAP_BASEMAPS: Record<"light" | "dark", string> = {
  dark: "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
  light: "https://basemaps.cartocdn.com/gl/positron-gl-style/style.json",
};

export const INITIAL_MAP_VIEW = {
  center: [25, 15] as [number, number],
  zoom: 1.8,
  focusZoom: 11,
};
