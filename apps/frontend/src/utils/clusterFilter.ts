import type { ClusterFeature, DiurnalProfile } from "../types/audit";

export function detectDiurnalProfile(
  minNight: number,
  maxNight: number,
): DiurnalProfile {
  if (minNight <= 0.01 && maxNight >= 0.99) return "all";
  if (Math.abs(minNight - 0.35) < 0.02 && Math.abs(maxNight - 0.85) < 0.02) {
    return "continuous_24_7";
  }
  if (minNight >= 0.84 && maxNight >= 0.99) return "nocturnal";
  if (minNight <= 0.01 && maxNight <= 0.16) return "daytime";
  return "all";
}

export function triggerClientGeoJsonDownload(
  features: ClusterFeature[],
  filename = "thermal_audit_filtered.geojson",
): void {
  const payload = JSON.stringify(
    {
      type: "FeatureCollection",
      features,
    },
    null,
    2,
  );
  const blob = new Blob([payload], { type: "application/geo+json" });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  document.body.removeChild(anchor);
  URL.revokeObjectURL(url);
}
