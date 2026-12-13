import { useCallback, useEffect, useRef } from "react";
import * as maplibregl from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import {
  CLASSIFICATION_META,
  INITIAL_MAP_VIEW,
  MAP_BASEMAPS,
  SECTOR_META,
} from "../../config/audit";
import { useTheme } from "../../context/theme";
import type {
  ClusterDetail,
  ClusterFeatureCollection,
  MapBoundsTuple,
  MapColorMetric,
  MapSizeMetric,
  ReferenceFacilityCollection,
  ReferenceVolcanoCollection,
} from "../../types/audit";

interface AuditMapProps {
  featureCollection: ClusterFeatureCollection;
  facilitiesCollection: ReferenceFacilityCollection;
  volcanoesCollection: ReferenceVolcanoCollection;
  activeCluster: ClusterDetail | null;
  mapSizeBy: MapSizeMetric;
  mapColorBy: MapColorMetric;
  showHeatmap: boolean;
  onSelectCluster: (clusterId: string) => void;
  onViewportChange: (bounds: MapBoundsTuple, zoom: number) => void;
}

const EMPTY_FC = {
  type: "FeatureCollection" as const,
  features: [],
};

function buildCircleRadiusExpression(
  metric: MapSizeMetric,
): maplibregl.DataDrivenPropertyValueSpecification<number> {
  switch (metric) {
    case "mean_frp_mw":
      return [
        "interpolate",
        ["linear"],
        ["get", "mean_frp_mw"],
        1,
        4.5,
        15,
        8,
        60,
        14,
      ];
    case "ath_score":
      return [
        "interpolate",
        ["linear"],
        ["get", "ath_score"],
        5,
        4.5,
        25,
        8,
        60,
        14,
      ];
    case "detection_count":
      return [
        "interpolate",
        ["linear"],
        ["get", "detection_count"],
        3,
        4.5,
        15,
        8,
        50,
        14,
      ];
    case "fixed":
      return 6;
    case "distinct_days":
    default:
      return ["interpolate", ["linear"], ["get", "distinct_days"], 2, 5, 8, 12];
  }
}

function buildCircleColorExpression(
  metric: MapColorMetric,
): maplibregl.DataDrivenPropertyValueSpecification<string> {
  switch (metric) {
    case "ath_score":
      return [
        "interpolate",
        ["linear"],
        ["get", "ath_score"],
        5,
        "#38bdf8",
        20,
        "#f59e0b",
        45,
        "#ef4444",
      ];
    case "night_ratio":
      return [
        "interpolate",
        ["linear"],
        ["get", "night_ratio"],
        0,
        "#fbbf24",
        0.5,
        "#a855f7",
        1,
        "#38bdf8",
      ];
    case "mean_frp_mw":
      return [
        "interpolate",
        ["linear"],
        ["get", "mean_frp_mw"],
        1,
        "#fde047",
        15,
        "#f97316",
        50,
        "#dc2626",
      ];
    case "sector":
      return [
        "match",
        ["coalesce", ["get", "sector", ["get", "nearest_facility"]], "unknown"],
        "power",
        SECTOR_META.power.color,
        "manufacturing",
        SECTOR_META.manufacturing.color,
        "fossil-fuel-operations",
        SECTOR_META["fossil-fuel-operations"].color,
        "waste",
        SECTOR_META.waste.color,
        "mineral-extraction",
        SECTOR_META["mineral-extraction"].color,
        "#94a3b8",
      ];
    case "classification":
    default:
      return [
        "match",
        ["get", "classification"],
        "UNINVENTORIED_CANDIDATE",
        CLASSIFICATION_META.UNINVENTORIED_CANDIDATE.color,
        "PERIPHERAL_ANOMALY",
        CLASSIFICATION_META.PERIPHERAL_ANOMALY.color,
        "CATALOGED_MATCH",
        CLASSIFICATION_META.CATALOGED_MATCH.color,
        "VOLCANIC_ACTIVITY",
        CLASSIFICATION_META.VOLCANIC_ACTIVITY.color,
        "#94a3b8",
      ];
  }
}

export function AuditMap({
  featureCollection,
  facilitiesCollection,
  volcanoesCollection,
  activeCluster,
  mapSizeBy,
  mapColorBy,
  showHeatmap,
  onSelectCluster,
  onViewportChange,
}: AuditMapProps) {
  const { resolvedMode, theme } = useTheme();

  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const initialStyleRef = useRef<string>(MAP_BASEMAPS[resolvedMode]);
  const loadedStyleModeRef = useRef<"light" | "dark">(resolvedMode);

  const latestGeoJsonRef = useRef<ClusterFeatureCollection>(featureCollection);
  const latestFacilitiesRef =
    useRef<ReferenceFacilityCollection>(facilitiesCollection);
  const latestVolcanoesRef =
    useRef<ReferenceVolcanoCollection>(volcanoesCollection);
  const latestActiveClusterRef = useRef<ClusterDetail | null>(activeCluster);
  const latestStrokeColorRef = useRef<string>(theme.background.canvas);
  const latestVisualsRef = useRef({
    mapSizeBy,
    mapColorBy,
    showHeatmap,
  });

  useEffect(() => {
    latestGeoJsonRef.current = featureCollection;
    latestFacilitiesRef.current = facilitiesCollection;
    latestVolcanoesRef.current = volcanoesCollection;
    latestActiveClusterRef.current = activeCluster;
    latestStrokeColorRef.current = theme.background.canvas;
    latestVisualsRef.current = { mapSizeBy, mapColorBy, showHeatmap };
  }, [
    featureCollection,
    facilitiesCollection,
    volcanoesCollection,
    activeCluster,
    theme.background.canvas,
    mapSizeBy,
    mapColorBy,
    showHeatmap,
  ]);

  const syncOverlaySources = useCallback((map: maplibregl.Map) => {
    const clusterSrc = map.getSource("clusters") as
      | maplibregl.GeoJSONSource
      | undefined;
    clusterSrc?.setData(latestGeoJsonRef.current);

    const facCatalogSrc = map.getSource("reference-facilities") as
      | maplibregl.GeoJSONSource
      | undefined;
    facCatalogSrc?.setData(latestFacilitiesRef.current);

    const volcanoSrc = map.getSource("reference-volcanoes") as
      | maplibregl.GeoJSONSource
      | undefined;
    volcanoSrc?.setData(latestVolcanoesRef.current);

    const detail = latestActiveClusterRef.current;
    const connSrc = map.getSource("connector") as
      | maplibregl.GeoJSONSource
      | undefined;
    const facSrc = map.getSource("nearest-facility-point") as
      | maplibregl.GeoJSONSource
      | undefined;

    if (!detail) {
      connSrc?.setData(EMPTY_FC);
      facSrc?.setData(EMPTY_FC);
      return;
    }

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

    facSrc?.setData({
      type: "FeatureCollection",
      features: [
        {
          type: "Feature",
          geometry: {
            type: "Point",
            coordinates: [
              detail.nearest_facility.lon,
              detail.nearest_facility.lat,
            ],
          },
          properties: {},
        },
      ],
    });
  }, []);

  const installCustomLayers = useCallback(
    (map: maplibregl.Map) => {
      const visuals = latestVisualsRef.current;

      if (!map.getSource("clusters")) {
        map.addSource("clusters", {
          type: "geojson",
          data: latestGeoJsonRef.current,
        });
      }

      if (!map.getSource("reference-facilities")) {
        map.addSource("reference-facilities", {
          type: "geojson",
          data: latestFacilitiesRef.current,
        });
      }

      if (!map.getSource("reference-volcanoes")) {
        map.addSource("reference-volcanoes", {
          type: "geojson",
          data: latestVolcanoesRef.current,
        });
      }

      if (!map.getSource("connector")) {
        map.addSource("connector", {
          type: "geojson",
          data: EMPTY_FC,
        });
      }

      if (!map.getSource("nearest-facility-point")) {
        map.addSource("nearest-facility-point", {
          type: "geojson",
          data: EMPTY_FC,
        });
      }

      if (!map.getLayer("cluster-heatmap")) {
        map.addLayer({
          id: "cluster-heatmap",
          type: "heatmap",
          source: "clusters",
          maxzoom: 8,
          layout: {
            visibility: visuals.showHeatmap ? "visible" : "none",
          },
          paint: {
            "heatmap-weight": [
              "interpolate",
              ["linear"],
              ["get", "ath_score"],
              0,
              0.2,
              50,
              1,
            ],
            "heatmap-intensity": [
              "interpolate",
              ["linear"],
              ["zoom"],
              0,
              0.8,
              7,
              2,
            ],
            "heatmap-radius": [
              "interpolate",
              ["linear"],
              ["zoom"],
              0,
              14,
              7,
              28,
            ],
            "heatmap-opacity": [
              "interpolate",
              ["linear"],
              ["zoom"],
              4,
              0.75,
              7.5,
              0,
            ],
          },
        });
      }

      if (!map.getLayer("reference-volcanoes-circle")) {
        map.addLayer({
          id: "reference-volcanoes-circle",
          type: "circle",
          source: "reference-volcanoes",
          paint: {
            "circle-radius": [
              "interpolate",
              ["linear"],
              ["zoom"],
              1,
              3,
              8,
              6.5,
            ],
            "circle-color": "#a78bfa",
            "circle-opacity": 0.65,
            "circle-stroke-width": 1.2,
            "circle-stroke-color": "#4c1d95",
          },
        });
      }

      if (!map.getLayer("reference-facilities-circle")) {
        map.addLayer({
          id: "reference-facilities-circle",
          type: "circle",
          source: "reference-facilities",
          paint: {
            "circle-radius": [
              "interpolate",
              ["linear"],
              ["zoom"],
              2,
              2.5,
              9,
              5.5,
            ],
            "circle-color": "#06b6d4",
            "circle-opacity": 0.65,
            "circle-stroke-width": 1,
            "circle-stroke-color": "#0e7490",
          },
        });
      }

      if (!map.getLayer("connector-line")) {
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
      }

      if (!map.getLayer("nearest-facility-circle")) {
        map.addLayer({
          id: "nearest-facility-circle",
          type: "circle",
          source: "nearest-facility-point",
          paint: {
            "circle-radius": 6,
            "circle-color": "#38bdf8",
            "circle-stroke-width": 2,
            "circle-stroke-color": latestStrokeColorRef.current,
          },
        });
      }

      if (!map.getLayer("cluster-circles")) {
        map.addLayer({
          id: "cluster-circles",
          type: "circle",
          source: "clusters",
          paint: {
            "circle-radius": buildCircleRadiusExpression(visuals.mapSizeBy),
            "circle-color": buildCircleColorExpression(visuals.mapColorBy),
            "circle-stroke-width": 1.2,
            "circle-stroke-color": latestStrokeColorRef.current,
            "circle-opacity": 0.9,
          },
        });
      }

      syncOverlaySources(map);
    },
    [syncOverlaySources],
  );

  // Initialize MapLibre instance once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = new maplibregl.Map({
      container: containerRef.current,
      style: initialStyleRef.current,
      center: INITIAL_MAP_VIEW.center,
      zoom: INITIAL_MAP_VIEW.zoom,
    });

    const hoverPopup = new maplibregl.Popup({
      closeButton: false,
      closeOnClick: false,
      offset: 10,
      className: "cluster-hover-popup",
    });
    popupRef.current = hoverPopup;

    map.addControl(new maplibregl.NavigationControl(), "bottom-right");

    const reportBounds = () => {
      const b = map.getBounds();
      onViewportChange(
        [b.getWest(), b.getSouth(), b.getEast(), b.getNorth()],
        map.getZoom(),
      );
    };

    map.on("load", reportBounds);
    map.on("moveend", reportBounds);

    map.on("style.load", () => {
      installCustomLayers(map);
    });

    // Cluster hover tooltip
    map.on("mousemove", "cluster-circles", (e) => {
      map.getCanvas().style.cursor = "pointer";
      const feat = e.features?.[0];
      const props = feat?.properties;
      if (!props || !e.lngLat) return;

      const nightPct = Math.round(Number(props.night_ratio ?? 0) * 100);
      hoverPopup
        .setLngLat(e.lngLat)
        .setHTML(
          `<div class="map-tooltip">
            <strong>${props.cluster_id}</strong> (${props.iso3_country})<br/>
            <span>ATH: <b>${props.ath_score}</b> &bull; ${props.distinct_days}d &bull; ${nightPct}% night</span><br/>
            <span>FRP: <b>${props.mean_frp_mw} MW</b> &bull; &sigma; ${props.spatial_spread_m}m</span>
          </div>`,
        )
        .addTo(map);
    });

    map.on("mouseleave", "cluster-circles", () => {
      map.getCanvas().style.cursor = "";
      hoverPopup.remove();
    });

    // Reference Climate TRACE facility hover tooltip
    map.on("mousemove", "reference-facilities-circle", (e) => {
      const clusterHits = map.queryRenderedFeatures(e.point, {
        layers: ["cluster-circles"],
      });
      if (clusterHits.length > 0) return;

      const props = e.features?.[0]?.properties;
      if (!props || !e.lngLat) return;

      const tonnes = Number(props.annual_co2e_tonnes ?? 0).toLocaleString();
      hoverPopup
        .setLngLat(e.lngLat)
        .setHTML(
          `<div class="map-tooltip">
            <strong style="color:#38bdf8">${props.source_name}</strong> (${props.iso3_country})<br/>
            <span>${props.sector} / ${props.subsector}</span><br/>
            <span>Annual CO2e: <b>${tonnes} t</b></span>
          </div>`,
        )
        .addTo(map);
    });

    map.on("mouseleave", "reference-facilities-circle", () => {
      hoverPopup.remove();
    });

    // Reference GVP volcano hover tooltip
    map.on("mousemove", "reference-volcanoes-circle", (e) => {
      const clusterHits = map.queryRenderedFeatures(e.point, {
        layers: ["cluster-circles"],
      });
      if (clusterHits.length > 0) return;

      const props = e.features?.[0]?.properties;
      if (!props || !e.lngLat) return;

      hoverPopup
        .setLngLat(e.lngLat)
        .setHTML(
          `<div class="map-tooltip">
            <strong style="color:#a78bfa">${props.volcano_name}</strong> (${props.country})<br/>
            <span>GVP Holocene &bull; ${props.volcano_type}</span>
          </div>`,
        )
        .addTo(map);
    });

    map.on("mouseleave", "reference-volcanoes-circle", () => {
      hoverPopup.remove();
    });

    map.on("click", "cluster-circles", (e) => {
      const clusterId = e.features?.[0]?.properties?.cluster_id;
      if (typeof clusterId === "string" && clusterId.length > 0) {
        onSelectCluster(clusterId);
      }
    });

    mapRef.current = map;
    return () => {
      hoverPopup.remove();
      popupRef.current = null;
      map.remove();
      mapRef.current = null;
    };
  }, [installCustomLayers, onSelectCluster, onViewportChange]);

  // Swap basemap style cleanly when theme mode changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map || loadedStyleModeRef.current === resolvedMode) return;
    loadedStyleModeRef.current = resolvedMode;
    map.setStyle(MAP_BASEMAPS[resolvedMode]);
  }, [resolvedMode]);

  // Update visual encodings dynamically without reloading basemap
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (map.getLayer("cluster-circles")) {
      map.setPaintProperty(
        "cluster-circles",
        "circle-radius",
        buildCircleRadiusExpression(mapSizeBy),
      );
      map.setPaintProperty(
        "cluster-circles",
        "circle-color",
        buildCircleColorExpression(mapColorBy),
      );
      map.setPaintProperty(
        "cluster-circles",
        "circle-stroke-color",
        theme.background.canvas,
      );
    }

    if (map.getLayer("nearest-facility-circle")) {
      map.setPaintProperty(
        "nearest-facility-circle",
        "circle-stroke-color",
        theme.background.canvas,
      );
    }

    if (map.getLayer("cluster-heatmap")) {
      map.setLayoutProperty(
        "cluster-heatmap",
        "visibility",
        showHeatmap ? "visible" : "none",
      );
    }
  }, [mapSizeBy, mapColorBy, showHeatmap, theme.background.canvas]);

  // Push updated GeoJSON features to MapLibre sources
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const src = map.getSource("clusters") as
      | maplibregl.GeoJSONSource
      | undefined;
    src?.setData(featureCollection);
  }, [featureCollection]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const src = map.getSource("reference-facilities") as
      | maplibregl.GeoJSONSource
      | undefined;
    src?.setData(facilitiesCollection);
  }, [facilitiesCollection]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const src = map.getSource("reference-volcanoes") as
      | maplibregl.GeoJSONSource
      | undefined;
    src?.setData(volcanoesCollection);
  }, [volcanoesCollection]);

  // Fly to selected cluster and draw nearest-facility connector vector
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    syncOverlaySources(map);

    if (activeCluster) {
      map.flyTo({
        center: [activeCluster.lon, activeCluster.lat],
        zoom: INITIAL_MAP_VIEW.focusZoom,
      });
    }
  }, [activeCluster, syncOverlaySources]);

  return <div ref={containerRef} className="map-canvas" />;
}
