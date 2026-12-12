export type Classification =
  | "UNINVENTORIED_CANDIDATE"
  | "PERIPHERAL_ANOMALY"
  | "CATALOGED_MATCH"
  | "VOLCANIC_ACTIVITY";

export interface NearestFacility {
  source_id: string;
  source_name: string;
  sector: string;
  subsector: string;
  iso3_country: string;
  distance_km: number;
  lat: number;
  lon: number;
}

export interface ClusterProperties {
  cluster_id: string;
  iso3_country: string;
  classification: Classification;
  priority_score: number;
  ath_score: number;
  after_the_headlines_chronic: boolean;
  distinct_days: number;
  detection_count: number;
  night_ratio: number;
  mean_frp_mw: number;
  max_frp_mw: number;
  spatial_spread_m: number;
  first_seen_utc: string;
  last_seen_utc: string;
  nearest_facility: NearestFacility;
  nearest_volcano: {
    name: string;
    distance_km: number;
  };
}

export interface ClusterFeature {
  type: "Feature";
  geometry: {
    type: "Point";
    coordinates: [number, number];
  };
  properties: ClusterProperties;
}

export interface ClusterDetail extends ClusterProperties {
  lat: number;
  lon: number;
  nearest_facilities: NearestFacility[];
  detections: Array<{
    acq_date: string;
    acq_time: string;
    satellite: string;
    frp: number;
    daynight: "D" | "N";
    bright_ti4: number;
  }>;
}
