import { useEffect, useRef, useState } from "react";
import { PanelLeftOpen } from "lucide-react";
import "./App.css";
import { Button } from "./components";
import { FilterSidebar } from "./features/filters/FilterSidebar";
import { ClusterDrawer } from "./features/inspector/ClusterDrawer";
import { AuditMap } from "./features/map/AuditMap";
import { MapHud } from "./features/map/MapHud";
import { useAuditData } from "./hooks/useAuditData";

function isEditableElement(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    target.isContentEditable
  );
}

export default function App() {
  const {
    summary,
    filters,
    activePresetId,
    viewportBounds,
    featureCollection,
    totalMatchedCount,
    facilitiesCollection,
    volcanoesCollection,
    activeCluster,
    selectedClusterId,
    detailError,
    isLoadingSummary,
    isLoadingClusters,
    isLoadingDetail,
    error,
    handleViewportChange,
    updateFilter,
    patchFilters,
    toggleClassification,
    toggleCountry,
    applyRegionPreset,
    toggleSector,
    applyInvestigativePreset,
    resetFilters,
    retryAuditData,
    selectClusterById,
    retryClusterDetail,
    clearActiveCluster,
  } = useAuditData();

  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const pendingSearchFocusRef = useRef(false);

  const hasDrawerOpen = Boolean(
    activeCluster || isLoadingDetail || detailError,
  );

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape" && hasDrawerOpen) {
        if (isEditableElement(e.target)) {
          (e.target as HTMLElement).blur();
          return;
        }
        e.preventDefault();
        clearActiveCluster();
        return;
      }

      const isSlashShortcut =
        e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey;
      const isCmdKShortcut =
        (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k";

      if (isSlashShortcut || isCmdKShortcut) {
        if (isSlashShortcut && isEditableElement(e.target)) return;
        e.preventDefault();
        if (sidebarCollapsed) {
          pendingSearchFocusRef.current = true;
          setSidebarCollapsed(false);
        } else {
          const searchEl = document.getElementById(
            "search-input",
          ) as HTMLInputElement | null;
          searchEl?.focus();
          searchEl?.select();
        }
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [hasDrawerOpen, clearActiveCluster, sidebarCollapsed]);

  useEffect(() => {
    if (!sidebarCollapsed && pendingSearchFocusRef.current) {
      pendingSearchFocusRef.current = false;
      const searchEl = document.getElementById(
        "search-input",
      ) as HTMLInputElement | null;
      searchEl?.focus();
      searchEl?.select();
    }
  }, [sidebarCollapsed]);

  return (
    <div
      className={`app-shell ${sidebarCollapsed ? "is-sidebar-collapsed" : ""} ${
        hasDrawerOpen ? "has-drawer-open" : ""
      }`.trim()}
    >
      {!sidebarCollapsed && (
        <FilterSidebar
          summary={summary}
          filters={filters}
          activePresetId={activePresetId}
          viewportBounds={viewportBounds}
          shownCount={featureCollection.features.length}
          matchedCount={totalMatchedCount}
          visibleFeatures={featureCollection.features}
          facilitiesInViewCount={facilitiesCollection.features.length}
          facilitiesTotalInView={facilitiesCollection.total_matched}
          volcanoesCount={volcanoesCollection.features.length}
          isLoadingSummary={isLoadingSummary}
          isLoading={isLoadingClusters}
          onCollapseSidebar={() => setSidebarCollapsed(true)}
          onUpdateFilter={updateFilter}
          onPatchFilters={patchFilters}
          onToggleClassification={toggleClassification}
          onToggleCountry={toggleCountry}
          onApplyRegionPreset={applyRegionPreset}
          onToggleSector={toggleSector}
          onApplyInvestigativePreset={applyInvestigativePreset}
          onResetFilters={resetFilters}
        />
      )}

      <main className="app-main">
        {sidebarCollapsed && (
          <div className="sidebar-restore-wrap">
            <Button
              variant="secondary"
              size="sm"
              leftIcon={<PanelLeftOpen size={14} />}
              onClick={() => setSidebarCollapsed(false)}
              title="Expand filter sidebar (or press /)"
            >
              Filters
            </Button>
          </div>
        )}

        <AuditMap
          featureCollection={featureCollection}
          facilitiesCollection={facilitiesCollection}
          volcanoesCollection={volcanoesCollection}
          activeCluster={activeCluster}
          mapSizeBy={filters.mapSizeBy}
          mapColorBy={filters.mapColorBy}
          showHeatmap={filters.showHeatmap}
          sidebarCollapsed={sidebarCollapsed}
          onSelectCluster={selectClusterById}
          onViewportChange={handleViewportChange}
        />

        <MapHud
          summary={summary}
          error={error}
          isLoadingSummary={isLoadingSummary}
          isLoadingClusters={isLoadingClusters}
          shownCount={featureCollection.features.length}
          matchedCount={totalMatchedCount}
          viewportOnly={filters.viewportOnly}
          mapColorBy={filters.mapColorBy}
          showFacilitiesLayer={filters.showFacilitiesLayer}
          showVolcanoesLayer={filters.showVolcanoesLayer}
          onToggleViewportOnly={() =>
            updateFilter("viewportOnly", !filters.viewportOnly)
          }
          onRetry={retryAuditData}
        />

        {hasDrawerOpen && (
          <ClusterDrawer
            cluster={activeCluster}
            selectedClusterId={selectedClusterId}
            isLoading={isLoadingDetail}
            error={detailError}
            onRetry={retryClusterDetail}
            onClose={clearActiveCluster}
          />
        )}
      </main>
    </div>
  );
}
