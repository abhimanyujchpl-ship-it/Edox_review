import "../../../../../../module/compliance_26AS/frontend/src/styles/app.css";
import { useEffect, useMemo, useState } from "react";
import { useLocation } from "react-router-dom";
import { Card } from "../../../../../../module/compliance_26AS/frontend/src/components/Ui";
import { screenRegistry } from "../../../../../../module/compliance_26AS/frontend/src/pages/screens";
import ReconciliationCenterPage from "../../../../../../module/compliance_26AS/frontend/src/pages/ReconciliationCenterPage";
import api from "../../../lib/api";

type Company = {
  id: number;
  display_name: string;
  tally_company_name: string;
  pan?: string | null;
};

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_COMPANY_NAME_KEY = "selected_company_name";
const SELECTED_COMPANY_PAN_KEY = "selected_company_pan";
const TAXLENS_ENTITY_CHANGED_EVENT = "taxlens-entity-changed";
const TAXLENS_26AS_API_BASE =
  ((import.meta as any).env?.VITE_26AS_API_BASE_URL as string | undefined)?.trim() || "/api/compliance_26as";

(globalThis as any).__TAXLENS_26AS_API__ = TAXLENS_26AS_API_BASE;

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
    "data-dock": "Data Dock Upload",
    "reconciliation": "Reconciliation Center",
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
  const Screen = useMemo(() => {
    if (key === "reconciliation") return ReconciliationCenterPage;
    return screenRegistry[screenName];
  }, [key, screenName]);

  useEffect(() => {
    let mounted = true;

    function publishEntityContext(id: number | null, name: string | null, pan: string | null) {
      (globalThis as any).__TAXLENS_26AS_ENTITY__ = { id, name, pan };
      if (name) localStorage.setItem(SELECTED_COMPANY_NAME_KEY, name);
      else localStorage.removeItem(SELECTED_COMPANY_NAME_KEY);
      if (pan) localStorage.setItem(SELECTED_COMPANY_PAN_KEY, pan);
      else localStorage.removeItem(SELECTED_COMPANY_PAN_KEY);
      window.dispatchEvent(new CustomEvent(TAXLENS_ENTITY_CHANGED_EVENT, { detail: { id, name, pan } }));
    }

    async function syncEntityContext() {
      const selectedId = getSelectedCompanyId();
      setEntityId(selectedId);
      if (!selectedId) {
        setEntityName("No Entity Selected");
        publishEntityContext(null, null, null);
        return;
      }

      try {
        const response = await api.get<Company[]>("/companies");
        if (!mounted) return;
        const company = (response.data || []).find((item) => item.id === selectedId);
        const nextName = company?.display_name || company?.tally_company_name || `Entity #${selectedId}`;
        const nextPan = company?.pan ? String(company.pan).trim().toUpperCase() : null;
        setEntityName(nextName);
        publishEntityContext(selectedId, nextName, nextPan);
      } catch {
        if (!mounted) return;
        const fallbackName = `Entity #${selectedId}`;
        setEntityName(fallbackName);
        publishEntityContext(selectedId, fallbackName, null);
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
