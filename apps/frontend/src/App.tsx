import { useEffect, useRef, useState } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import { Download, ExternalLink, Flame, Layers, Radio } from "lucide-react";
import type {
  Classification,
  ClusterDetail,
  ClusterFeature,
} from "./types/audit";

const API_BASE = "http://localhost:8000";

const CLASS_COLORS: Record<Classification, string> = {
  UNINVENTORIED_CANDIDATE: "#ef4444",
  PERIPHERAL_ANOMALY: "#f59e0b",
  CATALOGED_MATCH: "#10b981",
  VOLCANIC_ACTIVITY: "#8b5cf6",
};

interface ClusterFeatureCollection {
  type: "FeatureCollection";
  features: ClusterFeature[];
}

export default function App() {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const latestGeoJsonRef = useRef<ClusterFeatureCollection>({
    type: "FeatureCollection",
    features: [],
  });

  const [selectedClasses, setSelectedClasses] = useState<Classification[]>([
    "UNINVENTORIED_CANDIDATE",
    "PERIPHERAL_ANOMALY",
    "CATALOGED_MATCH",
  ]);
  const [iso3, setIso3] = useState("");
  const [minDays, setMinDays] = useState(2);
  const [minNightRatio, setMinNightRatio] = useState(0);
  const [afterHeadlinesOnly, setAfterHeadlinesOnly] = useState(false);
  const [features, setFeatures] = useState<ClusterFeature[]>([]);
  const [activeCluster, setActiveCluster] = useState<ClusterDetail | null>(
    null,
  );

  // Initialize MapLibre GL map
  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: mapContainerRef.current,
      style: "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json",
      center: [25, 15],
      zoom: 1.8,
    });

    map.addControl(new maplibregl.NavigationControl(), "bottom-right");

    map.on("load", () => {
      map.addSource("clusters", {
        type: "geojson",
        data: latestGeoJsonRef.current,
      });

      map.addSource("connector", {
        type: "geojson",
        data: { type: "FeatureCollection", features: [] },
      });

      map.addLayer({
        id: "connector-line",
        type: "line",
        source: "connector",
        paint: {
          "line-color": "#38bdf8",
          "line-width": 2,
          "line-dasharray": [2, 2],
        },
      });

      map.addLayer({
        id: "cluster-circles",
        type: "circle",
        source: "clusters",
        paint: {
          "circle-radius": [
            "interpolate",
            ["linear"],
            ["get", "distinct_days"],
            2,
            5,
            7,
            11,
          ],
          "circle-color": [
            "match",
            ["get", "classification"],
            "UNINVENTORIED_CANDIDATE",
            "#ef4444",
            "PERIPHERAL_ANOMALY",
            "#f59e0b",
            "CATALOGED_MATCH",
            "#10b981",
            "VOLCANIC_ACTIVITY",
            "#8b5cf6",
            "#94a3b8",
          ],
          "circle-stroke-width": 1.2,
          "circle-stroke-color": "#0f172a",
          "circle-opacity": 0.9,
        },
      });

      map.on("mouseenter", "cluster-circles", () => {
        map.getCanvas().style.cursor = "pointer";
      });

      map.on("mouseleave", "cluster-circles", () => {
        map.getCanvas().style.cursor = "";
      });

      map.on("click", "cluster-circles", async (e) => {
        const feat = e.features?.[0];
        const clusterId = feat?.properties?.cluster_id;
        if (!clusterId) return;
        const res = await fetch(`${API_BASE}/api/clusters/${clusterId}`);
        if (res.ok) {
          const detail: ClusterDetail = await res.json();
          setActiveCluster(detail);
          map.flyTo({ center: [detail.lon, detail.lat], zoom: 11 });
          const connSrc = map.getSource("connector") as
            | maplibregl.GeoJSONSource
            | undefined;
          connSrc?.setData({
            type: "FeatureCollection",
            features: [
              {
                type: "Feature",
                geometry: {
                  type: "LineString",
                  coordinates: [
                    [detail.lon, detail.lat],
                    [detail.nearest_facility.lon, detail.nearest_facility.lat],
                  ],
                },
                properties: {},
              },
            ],
          });
        }
      });
    });

    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Fetch filtered GeoJSON clusters
  useEffect(() => {
    const params = new URLSearchParams({
      classification: selectedClasses.join(","),
      min_days: String(minDays),
      min_night_ratio: String(minNightRatio),
      after_headlines_only: String(afterHeadlinesOnly),
      sort_by: afterHeadlinesOnly ? "ath_score" : "priority_score",
      limit: "1000",
    });
    if (iso3.trim()) params.set("iso3", iso3.trim().toUpperCase());

    fetch(`${API_BASE}/api/clusters?${params.toString()}`)
      .then((r) => r.json())
      .then((fc: ClusterFeatureCollection) => {
        latestGeoJsonRef.current = fc;
        setFeatures(fc.features ?? []);
        const src = mapRef.current?.getSource("clusters") as
          | maplibregl.GeoJSONSource
          | undefined;
        src?.setData(fc);
      })
      .catch(console.error);
  }, [selectedClasses, iso3, minDays, minNightRatio, afterHeadlinesOnly]);

  const toggleClass = (c: Classification) => {
    setSelectedClasses((prev) =>
      prev.includes(c) ? prev.filter((item) => item !== c) : [...prev, c],
    );
  };

  const exportQuery = new URLSearchParams({
    classification: selectedClasses.join(","),
    min_days: String(minDays),
    min_night_ratio: String(minNightRatio),
    after_headlines_only: String(afterHeadlinesOnly),
    ...(iso3.trim() ? { iso3: iso3.trim().toUpperCase() } : {}),
  }).toString();

  return (
    <div
      style={{
        display: "flex",
        height: "100vh",
        width: "100vw",
        background: "#090d16",
        color: "#f8fafc",
        fontFamily: "system-ui, sans-serif",
      }}
    >
      {/* Filter Sidebar */}
      <aside
        style={{
          width: 320,
          padding: 16,
          borderRight: "1px solid #1e293b",
          display: "flex",
          flexDirection: "column",
          gap: 14,
          overflowY: "auto",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <Flame size={20} color="#ef4444" />
          <strong style={{ fontSize: 15 }}>Thermal Pollution Auditor</strong>
        </div>

        {/* Kickoff Phrase Lens */}
        <label
          style={{
            background: "#111827",
            border: "1px solid #334155",
            borderRadius: 8,
            padding: 10,
            display: "flex",
            gap: 8,
            cursor: "pointer",
          }}
        >
          <input
            type="checkbox"
            checked={afterHeadlinesOnly}
            onChange={(e) => setAfterHeadlinesOnly(e.target.checked)}
          />
          <div>
            <div style={{ fontSize: 13, fontWeight: 600, color: "#38bdf8" }}>
              "After the Headlines" Lens
            </div>
            <div style={{ fontSize: 11, color: "#94a3b8" }}>
              Isolate chronic nocturnal emitters (&ge;3d, &ge;35% night, &sigma;
              &le;250m)
            </div>
          </div>
        </label>

        {/* Classifications */}
        <div>
          <div
            style={{
              fontSize: 12,
              color: "#94a3b8",
              marginBottom: 6,
              display: "flex",
              alignItems: "center",
              gap: 4,
            }}
          >
            <Layers size={14} /> Classifications ({features.length} shown)
          </div>
          {(Object.keys(CLASS_COLORS) as Classification[]).map((cls) => (
            <label
              key={cls}
              style={{
                display: "flex",
                alignItems: "center",
                gap: 8,
                fontSize: 12,
                marginBottom: 6,
                cursor: "pointer",
              }}
            >
              <input
                type="checkbox"
                checked={selectedClasses.includes(cls)}
                onChange={() => toggleClass(cls)}
              />
              <span
                style={{
                  width: 10,
                  height: 10,
                  borderRadius: "50%",
                  background: CLASS_COLORS[cls],
                }}
              />
              <span>{cls.replace("_", " ")}</span>
            </label>
          ))}
        </div>

        {/* Country ISO3 */}
        <div>
          <label
            style={{
              fontSize: 12,
              color: "#94a3b8",
              display: "block",
              marginBottom: 4,
            }}
          >
            Country Filter (ISO3, e.g. IDN, IND, CHN)
          </label>
          <input
            value={iso3}
            onChange={(e) => setIso3(e.target.value)}
            placeholder="All countries"
            style={{
              width: "100%",
              padding: "6px 8px",
              borderRadius: 6,
              border: "1px solid #334155",
              background: "#0f172a",
              color: "#f8fafc",
            }}
          />
        </div>

        {/* Persistence & Nighttime Sliders */}
        <div>
          <label style={{ fontSize: 12, color: "#94a3b8" }}>
            Min Active Days: {minDays}
          </label>
          <input
            type="range"
            min={2}
            max={7}
            value={minDays}
            onChange={(e) => setMinDays(Number(e.target.value))}
            style={{ width: "100%" }}
          />
        </div>

        <div>
          <label style={{ fontSize: 12, color: "#94a3b8" }}>
            Min Nighttime Ratio: {Math.round(minNightRatio * 100)}%
          </label>
          <input
            type="range"
            min={0}
            max={1}
            step={0.05}
            value={minNightRatio}
            onChange={(e) => setMinNightRatio(Number(e.target.value))}
            style={{ width: "100%" }}
          />
        </div>

        {/* Export Buttons */}
        <div style={{ marginTop: "auto", display: "flex", gap: 8 }}>
          <a
            href={`${API_BASE}/api/export.csv?${exportQuery}`}
            style={{
              flex: 1,
              padding: "8px",
              borderRadius: 6,
              background: "#1e293b",
              color: "#f8fafc",
              textDecoration: "none",
              fontSize: 12,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 4,
            }}
          >
            <Download size={14} /> CSV
          </a>
          <a
            href={`${API_BASE}/api/export.geojson?${exportQuery}`}
            style={{
              flex: 1,
              padding: "8px",
              borderRadius: 6,
              background: "#1e293b",
              color: "#f8fafc",
              textDecoration: "none",
              fontSize: 12,
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              gap: 4,
            }}
          >
            <Download size={14} /> GeoJSON
          </a>
        </div>
      </aside>

      {/* Main WebGL Map */}
      <main style={{ flex: 1, position: "relative" }}>
        <div ref={mapContainerRef} style={{ width: "100%", height: "100%" }} />

        {/* Inspection Drawer */}
        {activeCluster && (
          <section
            style={{
              position: "absolute",
              top: 16,
              right: 16,
              width: 340,
              maxHeight: "calc(100vh - 32px)",
              overflowY: "auto",
              background: "rgba(15, 23, 42, 0.96)",
              border: "1px solid #334155",
              borderRadius: 10,
              padding: 16,
            }}
          >
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <span
                style={{
                  fontSize: 12,
                  fontWeight: 700,
                  color: CLASS_COLORS[activeCluster.classification],
                }}
              >
                {activeCluster.classification}
              </span>
              <button
                onClick={() => setActiveCluster(null)}
                style={{
                  background: "none",
                  border: "none",
                  color: "#94a3b8",
                  cursor: "pointer",
                }}
              >
                ✕
              </button>
            </div>
            <h3 style={{ margin: "6px 0 2px", fontSize: 16 }}>
              {activeCluster.cluster_id} ({activeCluster.iso3_country})
            </h3>
            <div style={{ fontSize: 12, color: "#94a3b8", marginBottom: 10 }}>
              {activeCluster.lat.toFixed(5)}, {activeCluster.lon.toFixed(5)}{" "}
              &bull; Spread &sigma;: {activeCluster.spatial_spread_m}m
            </div>

            <div
              style={{
                display: "grid",
                gridTemplateColumns: "1fr 1fr",
                gap: 8,
                fontSize: 12,
                marginBottom: 12,
              }}
            >
              <div
                style={{ background: "#1e293b", padding: 8, borderRadius: 6 }}
              >
                <div style={{ color: "#94a3b8" }}>Priority / ATH Score</div>
                <strong>
                  {activeCluster.priority_score} / {activeCluster.ath_score}
                </strong>
              </div>
              <div
                style={{ background: "#1e293b", padding: 8, borderRadius: 6 }}
              >
                <div style={{ color: "#94a3b8" }}>Active Days / Night %</div>
                <strong>
                  {activeCluster.distinct_days}d /{" "}
                  {Math.round(activeCluster.night_ratio * 100)}%
                </strong>
              </div>
            </div>

            <div style={{ fontSize: 12, marginBottom: 12 }}>
              <div style={{ color: "#94a3b8", marginBottom: 4 }}>
                Nearest Climate TRACE Asset
              </div>
              <div
                style={{ background: "#1e293b", padding: 8, borderRadius: 6 }}
              >
                <strong>{activeCluster.nearest_facility.source_name}</strong>
                <div style={{ color: "#94a3b8" }}>
                  {activeCluster.nearest_facility.sector} /{" "}
                  {activeCluster.nearest_facility.subsector} &bull;{" "}
                  <span style={{ color: "#38bdf8" }}>
                    {activeCluster.nearest_facility.distance_km} km away
                  </span>
                </div>
              </div>
            </div>

            {/* External Verification Links */}
            <div
              style={{
                display: "flex",
                gap: 6,
                flexWrap: "wrap",
                marginBottom: 12,
              }}
            >
              <a
                href={`https://www.google.com/maps/@${activeCluster.lat},${activeCluster.lon},16z/data=!3m1!1e3`}
                target="_blank"
                rel="noreferrer"
                style={{
                  fontSize: 11,
                  color: "#38bdf8",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 3,
                }}
              >
                Google Satellite <ExternalLink size={11} />
              </a>
              <a
                href={`https://www.openstreetmap.org/#map=16/${activeCluster.lat}/${activeCluster.lon}`}
                target="_blank"
                rel="noreferrer"
                style={{
                  fontSize: 11,
                  color: "#38bdf8",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 3,
                }}
              >
                OpenStreetMap <ExternalLink size={11} />
              </a>
              <a
                href={`https://browser.dataspace.copernicus.eu/?zoom=15&lat=${activeCluster.lat}&lng=${activeCluster.lon}`}
                target="_blank"
                rel="noreferrer"
                style={{
                  fontSize: 11,
                  color: "#38bdf8",
                  display: "inline-flex",
                  alignItems: "center",
                  gap: 3,
                }}
              >
                Sentinel-2 <ExternalLink size={11} />
              </a>
            </div>

            {/* Detection FRP Timeline */}
            <div style={{ fontSize: 12 }}>
              <div
                style={{
                  color: "#94a3b8",
                  marginBottom: 4,
                  display: "flex",
                  alignItems: "center",
                  gap: 4,
                }}
              >
                <Radio size={13} /> VIIRS Overpasses (
                {activeCluster.detection_count})
              </div>
              <div style={{ maxHeight: 140, overflowY: "auto", fontSize: 11 }}>
                {activeCluster.detections.map((d, idx) => (
                  <div
                    key={idx}
                    style={{
                      display: "flex",
                      justifyContent: "space-between",
                      padding: "3px 0",
                      borderBottom: "1px solid #1e293b",
                    }}
                  >
                    <span>
                      {d.acq_date} {d.acq_time}Z ({d.satellite}/{d.daynight})
                    </span>
                    <strong>{d.frp} MW</strong>
                  </div>
                ))}
              </div>
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
