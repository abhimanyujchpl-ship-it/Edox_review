import "../../../../../../module/compliance_26AS/frontend/src/styles/app.css";
import { useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import { Card } from "../../../../../../module/compliance_26AS/frontend/src/components/Ui";
import { screenRegistry } from "../../../../../../module/compliance_26AS/frontend/src/pages/screens";
import api from "../../../lib/api";

type Company = {
  id: number;
  display_name: string;
  tally_company_name: string;
};

const SELECTED_COMPANY_KEY = "selected_company_id";

function getSelectedCompanyId(): number | null {
  const raw = localStorage.getItem(SELECTED_COMPANY_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

export default function TaxLens26ASBridgePage() {
  const { pathname } = useLocation();
  const [entityName, setEntityName] = useState("No Entity Selected");
  const [entityId, setEntityId] = useState<number | null>(getSelectedCompanyId());

  const slugToScreen: Record<string, string> = {
    "tax-hub": "Tax Hub Dashboard",
    "client-vault": "Tax Hub Dashboard",
    "portal-sync": "Portal Sync",
    "data-dock": "Data Dock Upload",
    "match-engine": "Match Engine",
    "gap-finder": "Gap Finder List",
    "tax-impact": "Tax Impact",
    "action-desk": "Action Desk",
    "report-studio": "Report Studio",
    "review-flow": "Review Flow",
    "control-panel": "Control Panel Settings",
  };

  const key = pathname.split("/").pop() || "tax-hub";
  const screenName = slugToScreen[key] || "Tax Hub Dashboard";
  const Screen = useMemo(() => screenRegistry[screenName], [screenName]);

  useEffect(() => {
    let mounted = true;

    async function syncEntityContext() {
      const selectedId = getSelectedCompanyId();
      setEntityId(selectedId);
      if (!selectedId) {
        setEntityName("No Entity Selected");
        (globalThis as any).__TAXLENS_26AS_ENTITY__ = { id: null, name: null };
        return;
      }

      try {
        const response = await api.get<Company[]>("/companies");
        if (!mounted) return;
        const company = (response.data || []).find((item) => item.id === selectedId);
        const nextName = company?.display_name || company?.tally_company_name || `Entity #${selectedId}`;
        setEntityName(nextName);
        (globalThis as any).__TAXLENS_26AS_ENTITY__ = { id: selectedId, name: nextName };
      } catch {
        if (!mounted) return;
        setEntityName(`Entity #${selectedId}`);
        (globalThis as any).__TAXLENS_26AS_ENTITY__ = { id: selectedId, name: `Entity #${selectedId}` };
      }
    }

    syncEntityContext();

    function onSelectionChanged() {
      syncEntityContext();
    }

    window.addEventListener("selected-company-id-change", onSelectionChanged as EventListener);
    return () => {
      mounted = false;
      window.removeEventListener("selected-company-id-change", onSelectionChanged as EventListener);
    };
  }, []);

  return (
    <div className="panel">
      <div className="card">
        <div className="card-title">TaxLens 26AS</div>
        <div className="card-value" style={{ fontSize: 28, marginTop: 4 }}>{screenName}</div>
        <div style={{ marginTop: 8, fontSize: 13 }}>
          <strong>Entity:</strong> {entityName} {entityId ? `(ID: ${entityId})` : ""}
        </div>
      </div>
      {Screen ? (
        <Screen />
      ) : (
        <Card title="Page Not Found">
          <p>Requested 26AS module page is not available.</p>
        </Card>
      )}
    </div>
  );
}
