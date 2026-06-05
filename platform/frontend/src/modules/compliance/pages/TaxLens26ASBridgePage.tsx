import "../../../../../../module/compliance_26AS/frontend/src/styles/app.css";
import { useEffect, useMemo } from "react";
import { useLocation } from "react-router-dom";
import { Card } from "../../../../../../module/compliance_26AS/frontend/src/components/Ui";
import { screenRegistry } from "../../../../../../module/compliance_26AS/frontend/src/pages/screens";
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
const ENTITY_ID_STORAGE_KEYS = [SELECTED_COMPANY_KEY, "selected_entity_id", "selectedCompanyId", "selectedEntityId"];
const ENTITY_NAME_STORAGE_KEYS = [SELECTED_COMPANY_NAME_KEY, "selected_entity_name", "selectedCompanyName", "selectedEntityName"];
const ENTITY_PAN_STORAGE_KEYS = [SELECTED_COMPANY_PAN_KEY, "selected_entity_pan", "selectedCompanyPan", "selectedEntityPan"];

(globalThis as any).__TAXLENS_26AS_API__ = TAXLENS_26AS_API_BASE;

function getSelectedCompanyId(): number | null {
  for (const key of ENTITY_ID_STORAGE_KEYS) {
    const parsed = Number(localStorage.getItem(key) || "");
    if (Number.isInteger(parsed) && parsed > 0) return parsed;
  }
  return null;
}

export default function TaxLens26ASBridgePage() {
  const { pathname } = useLocation();

  const slugToScreen: Record<string, string> = {
    "tax-hub": "Tax Hub Dashboard",
    "client-vault": "Tax Hub Dashboard",
    "profile": "Profile",
    "data-dock": "Data Dock Upload",
    "tds-receivables": "TDS Receivables",
    "credilink": "Credilink",
    "recon-hub": "ReconHub",
    "report": "Report",
  };

  const key = pathname.split("/").pop() || "tax-hub";
  const screenName = slugToScreen[key] || "Tax Hub Dashboard";
  const Screen = useMemo(() => {
    return screenRegistry[screenName];
  }, [screenName]);

  useEffect(() => {
    let mounted = true;

    function publishEntityContext(id: number | null, name: string | null, pan: string | null) {
      (globalThis as any).__TAXLENS_26AS_ENTITY__ = { id, name, pan };
      if (id) ENTITY_ID_STORAGE_KEYS.forEach((key) => localStorage.setItem(key, String(id)));
      else ENTITY_ID_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
      if (name) ENTITY_NAME_STORAGE_KEYS.forEach((key) => localStorage.setItem(key, name));
      else ENTITY_NAME_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
      if (pan) ENTITY_PAN_STORAGE_KEYS.forEach((key) => localStorage.setItem(key, pan));
      else ENTITY_PAN_STORAGE_KEYS.forEach((key) => localStorage.removeItem(key));
      window.dispatchEvent(new CustomEvent(TAXLENS_ENTITY_CHANGED_EVENT, { detail: { id, name, pan } }));
    }

    async function syncEntityContext() {
      const selectedId = getSelectedCompanyId();
      if (!selectedId) {
        publishEntityContext(null, null, null);
        return;
      }

      try {
        const response = await api.get<Company[]>("/companies");
        if (!mounted) return;
        const company = (response.data || []).find((item) => item.id === selectedId);
        const nextName = company?.display_name || company?.tally_company_name || `Entity #${selectedId}`;
        const nextPan = company?.pan ? String(company.pan).trim().toUpperCase() : null;
        publishEntityContext(selectedId, nextName, nextPan);
      } catch {
        if (!mounted) return;
        const fallbackName = `Entity #${selectedId}`;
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
