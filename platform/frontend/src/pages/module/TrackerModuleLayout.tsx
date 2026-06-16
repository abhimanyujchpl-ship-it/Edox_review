import {
  Building2,
  CalendarClock,
  HandCoins,
  Landmark,
  LayoutDashboard,
  PiggyBank,
  ShieldCheck,
  WalletCards
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import ModuleShell, { PrimaryNavItem } from "../../components/ModuleShell";
import { MODULE_OPTIONS } from "./moduleOptions";

const TRACKER_API_BASE = (import.meta.env.VITE_TRACKER_API_BASE_URL as string | undefined) || "/api/tracker";
const TRACKER_ENTITY_KEY = "tracker_selected_entity_id";
const TRACKER_ENTITY_EVENT = "tracker-selected-entity-change";
const TRACKER_ENTITIES_UPDATED_EVENT = "tracker-entities-updated";
const SELECTED_LICENSE_EVENT = "selected-license-id-change";

type TrackerEntity = {
  id: string;
  entity_name: string;
  entity_code?: string;
  financial_year?: string;
  status?: string;
};

function isActiveEntityStatus(status: string | undefined) {
  return String(status || "").trim().toLowerCase() !== "inactive";
}

function authHeaders() {
  const token = localStorage.getItem("token") || localStorage.getItem("platform_auth_token") || "";
  const selectedLicenseId = String(localStorage.getItem("selected_license_id") || "").trim();
  return {
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
    ...(selectedLicenseId ? { "x-license-id": selectedLicenseId } : {})
  };
}

function getStoredEntityId() {
  return String(localStorage.getItem(TRACKER_ENTITY_KEY) || "").trim();
}

function TrackerEntitySelector() {
  const [entities, setEntities] = useState<TrackerEntity[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [selectedEntityId, setSelectedEntityId] = useState(getStoredEntityId());
  const selectableEntities = useMemo(
    () => entities.filter((item) => isActiveEntityStatus(item.status)),
    [entities]
  );

  useEffect(() => {
    async function loadEntities() {
      setLoading(true);
      setLoadError("");
      try {
        const response = await fetch(`${TRACKER_API_BASE}/entities?status=all`, {
          headers: { ...authHeaders() }
        });
        if (!response.ok) {
          throw new Error(`Failed to load tracker entities (HTTP ${response.status})`);
        }
        const data = (await response.json()) as TrackerEntity[];
        const allEntities = Array.isArray(data) ? data : [];
        const activeEntities = allEntities.filter((item) => isActiveEntityStatus(item.status));
        setEntities(allEntities);
        if (!activeEntities.length) {
          setSelectedEntityId("");
          return;
        }
        const currentSelection = getStoredEntityId() || selectedEntityId;
        const exists = activeEntities.some((item) => String(item.id) === String(currentSelection));
        if (!exists) {
          setSelectedEntityId(String(activeEntities[0].id || ""));
        }
      } catch (error) {
        setLoadError(error instanceof Error ? error.message : "Tracker service is unavailable.");
        setEntities([]);
        setSelectedEntityId("");
      } finally {
        setLoading(false);
      }
    }

    void loadEntities();
    const handleRefresh = () => {
      void loadEntities();
    };
    window.addEventListener(TRACKER_ENTITIES_UPDATED_EVENT, handleRefresh);
    window.addEventListener(SELECTED_LICENSE_EVENT, handleRefresh);
    return () => {
      window.removeEventListener(TRACKER_ENTITIES_UPDATED_EVENT, handleRefresh);
      window.removeEventListener(SELECTED_LICENSE_EVENT, handleRefresh);
    };
  }, []);

  useEffect(() => {
    const normalized = String(selectedEntityId || "").trim();
    if (normalized) {
      localStorage.setItem(TRACKER_ENTITY_KEY, normalized);
    } else {
      localStorage.removeItem(TRACKER_ENTITY_KEY);
    }
    window.dispatchEvent(
      new CustomEvent(TRACKER_ENTITY_EVENT, { detail: { entityId: normalized || null } })
    );
  }, [selectedEntityId]);

  return (
    <select
      value={selectedEntityId}
      onChange={(event) => setSelectedEntityId(event.target.value)}
      className="h-8 min-w-[320px] px-3 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
      disabled={!loading && selectableEntities.length === 0}
      title={selectedEntityId || "Select entity"}
    >
      {entities.length === 0 ? (
        <option value="">
          {loading
            ? "Loading entities..."
            : (loadError
              ? "Tracker API unavailable. Check the platform backend and refresh."
              : "No entities found for your license")}
        </option>
      ) : (
        <>
          <option value="">Select entity</option>
          {entities.map((entity) => (
            <option
              key={entity.id}
              value={entity.id}
              disabled={!isActiveEntityStatus(entity.status)}
            >
              {isActiveEntityStatus(entity.status)
                ? entity.entity_name
                : `${entity.entity_name} (Inactive)`}
            </option>
          ))}
        </>
      )}
    </select>
  );
}

const PRIMARY_ITEMS: PrimaryNavItem[] = [
  {
    key: "dashboard",
    label: "Dashboard",
    icon: LayoutDashboard,
    items: [
      { to: "/module/tracker/masters/dashboard", label: "Dashboard", icon: LayoutDashboard }
    ]
  },
  {
    key: "rent",
    label: "Rent",
    icon: Building2,
    items: [
      { to: "/module/tracker/masters/rent/view-table-records", label: "Rent", icon: Building2 },
      { to: "/module/tracker/masters/rent/upload-batch", label: "Upload Batch", icon: Building2 }
    ]
  },
  {
    key: "insurance",
    label: "Insurance",
    icon: ShieldCheck,
    items: [
      { to: "/module/tracker/masters/insurance/view-table-records", label: "Insurance", icon: ShieldCheck },
      { to: "/module/tracker/masters/insurance/upload-batch", label: "Upload Batch", icon: ShieldCheck }
    ]
  },
  {
    key: "prepaid-expenses",
    label: "Prepaid Expenses",
    icon: CalendarClock,
    items: [
      { to: "/module/tracker/masters/prepaid-expenses/view-table-records", label: "Prepaid Expenses", icon: CalendarClock },
      { to: "/module/tracker/masters/prepaid-expenses/upload-batch", label: "Upload Batch", icon: CalendarClock }
    ]
  },
  {
    key: "loans",
    label: "Loans",
    icon: Landmark,
    items: [
      { to: "/module/tracker/masters/loans/view-table-records", label: "Loans", icon: Landmark },
      { to: "/module/tracker/masters/loans/upload-batch", label: "Upload Batch", icon: Landmark }
    ]
  },
  {
    key: "investments",
    label: "Invest",
    icon: HandCoins,
    items: [
      { to: "/module/tracker/masters/investments/view-table-records", label: "Invest", icon: HandCoins },
      { to: "/module/tracker/masters/investments/upload-batch", label: "Upload Batch", icon: HandCoins }
    ]
  },
  {
    key: "deposits",
    label: "Deposits",
    icon: PiggyBank,
    items: [
      { to: "/module/tracker/masters/deposits/view-table-records", label: "Deposits", icon: PiggyBank },
      { to: "/module/tracker/masters/deposits/upload-batch", label: "Upload Batch", icon: PiggyBank }
    ]
  },
  {
    key: "share-capital",
    label: "Share Cap",
    icon: WalletCards,
    items: [
      { to: "/module/tracker/masters/share-capital/view-table-records", label: "Share Cap", icon: WalletCards },
      { to: "/module/tracker/masters/share-capital/upload-batch", label: "Upload Batch", icon: WalletCards }
    ]
  },
  {
    key: "fixed-assets",
    label: "Fixed Assets",
    icon: Building2,
    items: [
      { to: "/module/tracker/fixed-assets/dashboard", label: "Dashboard", icon: Building2 },
      { to: "/module/tracker/fixed-assets/asset-data-entry", label: "Asset Data Entry", icon: Building2 },
      { to: "/module/tracker/fixed-assets/register", label: "Fixed Asset Register", icon: Building2 },
      { to: "/module/tracker/fixed-assets/depreciation", label: "Depreciation Schedule", icon: Building2 },
      { to: "/module/tracker/fixed-assets/monthly-far", label: "Monthly FAR", icon: Building2 },
      { to: "/module/tracker/fixed-assets/schedule-iii", label: "Schedule III", icon: Building2 },
      { to: "/module/tracker/fixed-assets/master", label: "Master", icon: Building2 },
      { to: "/module/tracker/fixed-assets/tracker-status", label: "Asset Tracker Status", icon: Building2 }
    ]
  },
  {
    key: "provisions",
    label: "Provisions",
    icon: Building2,
    items: [
      { to: "/module/tracker/masters/provisions/view-table-records", label: "Provisions", icon: Building2 },
      { to: "/module/tracker/masters/provisions/upload-batch", label: "Upload Batch", icon: Building2 }
    ]
  },
];

export default function TrackerModuleLayout() {
  const trackerIcon = MODULE_OPTIONS.find((moduleItem) => moduleItem.key === "tracker")?.icon || LayoutDashboard;
  const entitySelector = useMemo(() => <TrackerEntitySelector />, []);

  return (
    <ModuleShell
      appTitle="Edox"
      appSubtitle="Tracker"
      moduleLabel="Tracker"
      appIcon={trackerIcon}
      primaryItems={PRIMARY_ITEMS}
      moduleOptions={MODULE_OPTIONS}
      showCompanySelector={false}
      headerAddon={entitySelector}
    />
  );
}
