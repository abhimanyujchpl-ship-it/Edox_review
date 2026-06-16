import { useEffect, useMemo, useState } from "react";
import {
  Building2,
  BookCheck,
  BookOpen,
  Calculator,
  FileText,
  Gavel,
  KeyRound,
  Landmark,
  LayoutGrid,
  Link2,
  ReceiptIndianRupee,
  Settings2,
  Users,
} from "lucide-react";

import ModuleShell, { PrimaryNavItem } from "../../../components/ModuleShell";
import { useAuth } from "../../../contexts/AuthContext";
import { hasEntityAccess } from "../../../lib/permissions";
import { MODULE_OPTIONS } from "../../../pages/module/moduleOptions";

const PRIMARY_ITEMS: PrimaryNavItem[] = [
  {
    key: "master",
    label: "Master",
    icon: Building2,
    items: [
      { to: "/module/compliance/master/vendor", label: "Vendor Master", icon: Building2 },
      { to: "/module/compliance/master/customer", label: "Customer Master", icon: Users },
    ],
  },
  {
    key: "tds",
    label: "TDS",
    icon: ReceiptIndianRupee,
    items: [
      { to: "/module/compliance/tds/landing", label: "TDS Overview", icon: LayoutGrid },
      { to: "/module/compliance/tds/masters", label: "Master", icon: BookOpen },
      { to: "/module/compliance/tds/portal-session-manager", label: "Portal Session Manager", icon: BookCheck },
      { to: "/module/compliance/tds/ingestion", label: "Data Ingestion", icon: BookOpen },
      { to: "/module/compliance/tds/accounted", label: "TDS Accounted", icon: BookOpen },
      { to: "/module/compliance/tds/computation", label: "Computation Engine", icon: Calculator },
      { to: "/module/compliance/tds/section-mapping", label: "Section Mapping", icon: Gavel },
      { to: "/module/compliance/tds/reconciliation", label: "Reconciliation Center", icon: BookCheck },
      { to: "/module/compliance/tds/variance", label: "Variance Analysis", icon: FileText },
      { to: "/module/compliance/tds/challan", label: "Challan Management", icon: ReceiptIndianRupee },
      { to: "/module/compliance/tds/ledger", label: "Ledger Reconciliation", icon: Landmark },
      { to: "/module/compliance/tds/approval", label: "Approval & Finalization", icon: Settings2 },
      { to: "/module/compliance/tds/reports", label: "Reports & Dashboards", icon: LayoutGrid },
      { to: "/module/compliance/tds/adjustments", label: "Adjustments & Corrections", icon: Calculator },
      { to: "/module/compliance/tds/system-controls", label: "Validation & Controls", icon: Settings2 },
      { to: "/module/compliance/tds/filing", label: "TDS Filing", icon: FileText },
      { to: "/module/compliance/tds/3cd-reporting", label: "3CD Reporting", icon: FileText },
    ],
  },
  {
    key: "gst",
    label: "GST",
    icon: Landmark,
    items: [
      { to: "/module/compliance/gst/dashboard", label: "Dashboard", icon: LayoutGrid },
      { to: "/module/compliance/gst/clients", label: "Clients", icon: Users },
      { to: "/module/compliance/gst/api-setup", label: "GST API Setup", icon: KeyRound },
      { to: "/module/compliance/gst/gstr1", label: "GSTR-1", icon: FileText },
      { to: "/module/compliance/gst/gstr2b", label: "GSTR-2B", icon: FileText },
      { to: "/module/compliance/gst/ims", label: "IMS", icon: FileText },
      { to: "/module/compliance/gst/gstr3b", label: "GSTR-3B", icon: FileText },
      { to: "/module/compliance/gst/einvoice", label: "E-Invoice", icon: ReceiptIndianRupee },
      { to: "/module/compliance/gst/books-sales", label: "Books Sales", icon: BookOpen },
      { to: "/module/compliance/gst/file-gstr1", label: "File GSTR-1", icon: FileText },
      { to: "/module/compliance/gst/books-purchases", label: "Books Purchases", icon: BookOpen },
      { to: "/module/compliance/gst/reconciliation/sales", label: "Sales vs GSTR-1", icon: BookCheck },
      { to: "/module/compliance/gst/reconciliation/einvoice", label: "E-Invoice vs Sales", icon: BookCheck },
      { to: "/module/compliance/gst/reconciliation/purchases", label: "ITC vs GSTR-2B", icon: BookCheck },
      { to: "/module/compliance/gst/reconciliation/gstr3b", label: "GSTR-3B Control", icon: BookCheck },
      { to: "/module/compliance/gst/reports", label: "Reports", icon: Landmark },
      { to: "/module/compliance/gst/uploads", label: "Uploads", icon: ReceiptIndianRupee },
      { to: "/module/compliance/gst/ledgers", label: "Ledgers", icon: Calculator },
      { to: "/module/compliance/gst/settings", label: "Settings", icon: Settings2 },
    ],
  },
  {
    key: "26as",
    label: "26AS",
    icon: FileText,
    items: [
      { to: "/module/compliance/26as/tax-hub", label: "Tax Hub", icon: LayoutGrid },
      { to: "/module/compliance/26as/profile", label: "Profile", icon: Users },
      { to: "/module/compliance/26as/data-dock", label: "Data Dock", icon: BookOpen },
      { to: "/module/compliance/26as/tds-receivables", label: "TDS Receivables", icon: ReceiptIndianRupee },
      { to: "/module/compliance/26as/credilink", label: "Credilink", icon: Link2 },
      { to: "/module/compliance/26as/recon-hub", label: "ReconHub", icon: BookCheck },
      { to: "/module/compliance/26as/report", label: "Report", icon: FileText },
    ],
  },
];

const SELECTED_ENTITY_GSTIN_META_KEY = "selected_entity_gstin_meta";
const SELECTED_ENTITY_GSTIN_EVENT = "selected-entity-gstin-id-change";
const E_INVOICE_HIDDEN_PATHS = new Set([
  "/module/compliance/gst/einvoice",
  "/module/compliance/gst/reconciliation/einvoice",
]);

type SelectedEntityGstinMeta = {
  id: number;
  entity_id: number;
  gstin: string;
  e_invoice_applicable?: boolean;
};

function readSelectedGstinMeta(): SelectedEntityGstinMeta | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(SELECTED_ENTITY_GSTIN_META_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as SelectedEntityGstinMeta;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

export default function ComplianceModuleLayout() {
  const { user } = useAuth();
  const [selectedGstinMeta, setSelectedGstinMeta] = useState<SelectedEntityGstinMeta | null>(() =>
    readSelectedGstinMeta()
  );
  const complianceIcon =
    MODULE_OPTIONS.find((moduleItem) => moduleItem.key === "compliance")?.icon || MODULE_OPTIONS[0].icon;
  const hideEinvoiceNavigation = selectedGstinMeta?.e_invoice_applicable === false;
  const visiblePrimaryItems = useMemo(
    () =>
      PRIMARY_ITEMS.filter((item) => hasEntityAccess(user, "compliance", item.key))
        .map((item) => {
          if (!hideEinvoiceNavigation || item.key !== "gst") return item;
          return {
            ...item,
            items: item.items.filter(
              (subItem) => subItem.type === "divider" || subItem.type === "group" || !E_INVOICE_HIDDEN_PATHS.has(subItem.to)
            ),
          };
        })
        .filter((item) => item.items.some((subItem) => subItem.type !== "divider")),
    [hideEinvoiceNavigation, user]
  );

  useEffect(() => {
    const refreshFromStorage = () => setSelectedGstinMeta(readSelectedGstinMeta());
    const handleSelectedGstinEvent = (event: Event) => {
      const detail = (event as CustomEvent<{ entityGstin?: SelectedEntityGstinMeta | null }>).detail;
      if (detail && Object.prototype.hasOwnProperty.call(detail, "entityGstin")) {
        setSelectedGstinMeta(detail.entityGstin ?? null);
        return;
      }
      refreshFromStorage();
    };
    const handleStorage = (event: StorageEvent) => {
      if (!event.key || event.key === SELECTED_ENTITY_GSTIN_META_KEY) refreshFromStorage();
    };
    window.addEventListener(SELECTED_ENTITY_GSTIN_EVENT, handleSelectedGstinEvent);
    window.addEventListener("storage", handleStorage);
    window.addEventListener("focus", refreshFromStorage);
    return () => {
      window.removeEventListener(SELECTED_ENTITY_GSTIN_EVENT, handleSelectedGstinEvent);
      window.removeEventListener("storage", handleStorage);
      window.removeEventListener("focus", refreshFromStorage);
    };
  }, []);

  return (
    <ModuleShell
      appTitle="Edox"
      appSubtitle="Compliance"
      moduleLabel="Compliance"
      appIcon={complianceIcon}
      primaryItems={visiblePrimaryItems}
      moduleOptions={MODULE_OPTIONS}
      showCompanySelector
      showGstinSelector
    />
  );
}
