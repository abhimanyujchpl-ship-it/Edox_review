import { useEffect, useState } from "react";

import { useToast } from "../../../contexts/ToastContext";
import { builderToPortalApi } from "../api/builderToPortalApi";
import BuilderPageHero from "../components/common/BuilderPageHero";
import PanelCard from "../components/common/PanelCard";
import SelectorGeneratorPanel from "../components/selectors/SelectorGeneratorPanel";
import type { BuilderPortal, BuilderSelector } from "../types/builderTypes";

export default function SelectorBuilderPage() {
  const { success, error: showError } = useToast();
  const [portals, setPortals] = useState<BuilderPortal[]>([]);
  const [selectedPortalId, setSelectedPortalId] = useState<number | null>(null);
  const [selectors, setSelectors] = useState<BuilderSelector[]>([]);
  const [loading, setLoading] = useState(true);

  async function loadPortals() {
    setLoading(true);
    try {
      const portalList = await builderToPortalApi.listPortals();
      setPortals(portalList);
      if (!selectedPortalId && portalList[0]) {
        setSelectedPortalId(portalList[0].id);
      }
    } catch (loadError) {
      showError(loadError instanceof Error ? loadError.message : "Failed to load portals");
    } finally {
      setLoading(false);
    }
  }

  async function loadSelectors(portalId: number) {
    try {
      const selectorList = await builderToPortalApi.listSelectors(portalId);
      setSelectors(selectorList);
    } catch (loadError) {
      showError(loadError instanceof Error ? loadError.message : "Failed to load selectors");
    }
  }

  useEffect(() => {
    void loadPortals();
  }, []);

  useEffect(() => {
    if (!selectedPortalId) return;
    void loadSelectors(selectedPortalId);
  }, [selectedPortalId]);

  return (
    <div className="max-w-7xl space-y-5">
      <BuilderPageHero
        title="Elements / Selector Builder"
        description="Generate resilient selectors from inspected HTML, validate them against live portals, and maintain a clean selector library for reusable workflows."
        chips={["Selector Studio", "Priority Engine", "Reusable Assets"]}
      />

      <PanelCard
        title="Selector Studio"
        subtitle="Priority-based generation: id -> data-testid -> name -> aria-label -> placeholder -> role/text -> class -> xpath"
      >
        <SelectorGeneratorPanel
          portals={portals}
          selectors={selectors}
          selectedPortalId={selectedPortalId}
          onPortalChange={(portalId) => setSelectedPortalId(portalId)}
          onGenerate={(payload) => builderToPortalApi.generateSelector(payload)}
          onTest={(payload) => builderToPortalApi.testSelector(payload)}
          onSave={async (payload) => {
            await builderToPortalApi.createSelector(payload);
            if (selectedPortalId) await loadSelectors(selectedPortalId);
            success("Selector saved.");
          }}
        />
      </PanelCard>

      {loading ? (
        <p className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-3 text-sm text-slate-500">
          Loading portal metadata...
        </p>
      ) : null}
    </div>
  );
}
