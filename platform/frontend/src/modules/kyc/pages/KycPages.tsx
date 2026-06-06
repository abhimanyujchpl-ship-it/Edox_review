import { useEffect, useMemo, useState, type ChangeEvent, type ReactNode } from "react";
import {
  ArrowLeft,
  BadgeCheck,
  Building2,
  CheckCircle2,
  Contact,
  Edit2,
  FileText,
  IdCard,
  Landmark,
  MapPin,
  Plus,
  RefreshCw,
  ReceiptText,
  Scale,
  Search,
  ShieldCheck,
  Store,
  Trash2,
  Upload,
  UserRound,
  UsersRound,
  X,
} from "lucide-react";
import { useSearchParams } from "react-router-dom";

import api from "../../../lib/api";
import { useToast } from "../../../contexts/ToastContext";

const SELECTED_COMPANY_KEY = "selected_company_id";
const SELECTED_COMPANY_EVENT = "selected-company-id-change";

type KycEntity = {
  id: number;
  workspace_id: number | null;
  display_name: string;
  entity_code: string | null;
  group_name: string | null;
  pan: string | null;
  gstin: string | null;
  is_active: boolean;
};

type KycOverview = {
  entity: KycEntity;
  registrations: Record<string, number>;
  vendors: Record<string, number>;
  customers: Record<string, number>;
  contacts: Record<string, number>;
  team: Record<string, number>;
};

type KycBackfillResult = {
  entity_id: number;
  sources: string[];
  ledgers_scanned: number;
  vouchers_scanned: number;
  seeded_count: number;
  created_count: number;
  blocked_count: number;
  review_links: Array<{ label: string; url: string }>;
};

type RegistrationType =
  | "gst"
  | "mca"
  | "dsc"
  | "key_person"
  | "pan"
  | "tan"
  | "esi"
  | "pf"
  | "pt"
  | "income_tax"
  | "shops_establishment"
  | "business_place";

type RegistrationAttachment = {
  name: string;
  size?: number;
  type?: string;
  data_url?: string;
  document_type?: string;
  captured_at?: string;
  last_modified?: number;
};

type Registration = {
  id: number;
  entity_id: number;
  registration_type: RegistrationType;
  display_name: string | null;
  registration_number: string | null;
  issuing_authority: string | null;
  login_id: string | null;
  effective_date: string | null;
  expiry_date: string | null;
  is_active: boolean;
  remarks: string | null;
  attachments: RegistrationAttachment[];
  source: string;
  status: string;
  missing_fields: string[];
  extra_details: Record<string, unknown>;
  created_at: string | null;
  updated_at: string | null;
};

type RegistrationAmendmentChange = {
  field: string;
  label: string;
  previous_value: string;
  new_value: string;
};

type RegistrationAmendment = {
  from_date: string;
  to_date: string;
  effective_from: string;
  previous_value: string;
  new_value: string;
  remarks: string;
  changes: RegistrationAmendmentChange[];
};

type RegistrationForm = {
  registration_type: RegistrationType;
  display_name: string;
  registration_number: string;
  issuing_authority: string;
  login_id: string;
  effective_date: string;
  expiry_date: string;
  is_active: boolean;
  remarks: string;
  attachments: RegistrationAttachment[];
  extra_details: Record<string, string>;
  amendments: RegistrationAmendment[];
};

type RegistrationDetailField = {
  key: string;
  label: string;
  type?: "text" | "date" | "textarea" | "select";
  options?: string[];
};

type RegistrationViewConfig = {
  value: RegistrationType;
  label: string;
  icon: typeof IdCard;
  tone: string;
  numberLabel: string;
  nameLabel: string;
  authorityLabel?: string;
  loginLabel?: string;
  effectiveLabel?: string;
  expiryLabel?: string;
  detailFields: RegistrationDetailField[];
};

type PartyType = "vendor" | "customer";

type Party = {
  id: number;
  entity_id: number;
  party_type: PartyType;
  legal_name: string;
  trade_name: string | null;
  gstin: string | null;
  pan: string | null;
  tan: string | null;
  state: string | null;
  address: string | null;
  email: string | null;
  mobile: string | null;
  contact_person: string | null;
  is_non_party: boolean;
  is_non_gst: boolean;
  msme_status: string | null;
  tds_applicable: boolean;
  gst_status: string | null;
  bank_name: string | null;
  bank_account_number: string | null;
  bank_ifsc: string | null;
  payment_terms: string | null;
  credit_terms: string | null;
  source: string;
  source_reference: string | null;
  last_transaction_date: string | null;
  is_active: boolean;
  remarks: string | null;
  kyc_status: string;
  is_blocked: boolean;
  missing_fields: string[];
  reviewed_at: string | null;
};

type PartyForm = {
  legal_name: string;
  trade_name: string;
  gstin: string;
  pan: string;
  tan: string;
  state: string;
  address: string;
  email: string;
  mobile: string;
  contact_person: string;
  is_non_party: boolean;
  is_non_gst: boolean;
  msme_status: string;
  tds_applicable: boolean;
  gst_status: string;
  bank_name: string;
  bank_account_number: string;
  bank_ifsc: string;
  payment_terms: string;
  credit_terms: string;
  source: string;
  source_reference: string;
  last_transaction_date: string;
  is_active: boolean;
  remarks: string;
};

type ContactRow = {
  id: number;
  entity_id: number;
  contact_type: "vendor" | "customer" | "internal" | "other";
  linked_party_id: number | null;
  linked_party_name: string | null;
  linked_user_id: number | null;
  name: string;
  designation: string | null;
  department: string | null;
  mobile: string | null;
  email: string | null;
  is_active: boolean;
  remarks: string | null;
};

type ContactForm = {
  contact_type: ContactRow["contact_type"];
  linked_party_id: string;
  linked_user_id: string;
  name: string;
  designation: string;
  department: string;
  mobile: string;
  email: string;
  is_active: boolean;
  remarks: string;
};

type TeamMember = {
  user_id: number | null;
  assignment_id: number | null;
  name: string;
  email: string;
  role: string;
  status: string;
  access_level: string;
  modules: string[];
  entity_scoped: boolean;
  last_login_at: string | null;
};

type PanCategoryConfig = {
  code: string;
  label: string;
  entityTypes: string[];
  identityField: "father_name" | "date_of_birth_or_incorporation";
  identityLabel: string;
};

type PendingAmendment = {
  changes: RegistrationAmendmentChange[];
  from_date: string;
  to_date: string;
};

const REGISTRATION_OPTIONS: Array<{ value: RegistrationType; label: string }> = [
  { value: "gst", label: "GST" },
  { value: "mca", label: "MCA / Company Law" },
  { value: "dsc", label: "Registered DSC" },
  { value: "key_person", label: "Key Person" },
  { value: "pan", label: "PAN" },
  { value: "tan", label: "TAN" },
  { value: "shops_establishment", label: "S & E" },
  { value: "business_place", label: "Business Place" },
  { value: "esi", label: "ESI" },
  { value: "pf", label: "PF" },
  { value: "pt", label: "Professional Tax" },
];

const REGISTRATION_CONFIGS: RegistrationViewConfig[] = [
  {
    value: "pan",
    label: "PAN",
    icon: IdCard,
    tone: "bg-pink-500 text-white",
    numberLabel: "PAN",
    nameLabel: "Name as per PAN",
    effectiveLabel: "PAN Effective From",
    detailFields: [],
  },
  {
    value: "income_tax",
    label: "Income Tax",
    icon: FileText,
    tone: "bg-teal-500 text-white",
    numberLabel: "PAN / Assessee ID",
    nameLabel: "Assessee Name",
    authorityLabel: "Assessing Officer / Jurisdiction",
    loginLabel: "Income Tax Login ID",
    effectiveLabel: "Effective From",
    detailFields: [
      { key: "ao_code", label: "AO Code" },
      { key: "ward_circle", label: "Ward / Circle" },
      { key: "filing_status", label: "Filing Status", type: "select", options: ["Active", "Pending", "Dormant"] },
    ],
  },
  {
    value: "tan",
    label: "TAN",
    icon: BadgeCheck,
    tone: "bg-blue-500 text-white",
    numberLabel: "TAN",
    nameLabel: "Deductor / Collector Name",
    authorityLabel: "TDS Jurisdiction",
    loginLabel: "TRACES Login ID",
    effectiveLabel: "TAN Effective From",
    detailFields: [
      { key: "deductor_category", label: "Deductor Category" },
      { key: "ao_code", label: "AO Code" },
      { key: "traces_status", label: "TRACES Status", type: "select", options: ["Registered", "Pending", "Inactive"] },
    ],
  },
  {
    value: "gst",
    label: "GST",
    icon: ReceiptText,
    tone: "bg-sky-500 text-white",
    numberLabel: "GSTIN",
    nameLabel: "Legal Name",
    authorityLabel: "State / Centre Jurisdiction",
    loginLabel: "GST Portal Username",
    effectiveLabel: "Registration Date",
    expiryLabel: "Cancellation / Valid Till",
    detailFields: [
      { key: "trade_name", label: "Trade Name" },
      { key: "state", label: "State" },
      { key: "taxpayer_type", label: "Taxpayer Type", type: "select", options: ["Regular", "Composition", "SEZ", "ISD", "Casual", "Non Resident"] },
      { key: "principal_place", label: "Principal Place of Business", type: "textarea" },
    ],
  },
  {
    value: "mca",
    label: "Company Law",
    icon: Scale,
    tone: "bg-purple-500 text-white",
    numberLabel: "CIN / LLPIN",
    nameLabel: "Company / LLP Name",
    authorityLabel: "ROC",
    effectiveLabel: "Incorporation Date",
    detailFields: [
      { key: "company_type", label: "Company Type" },
      { key: "registered_office", label: "Registered Office", type: "textarea" },
      { key: "mca_status", label: "MCA Status", type: "select", options: ["Active", "Strike Off", "Dormant", "Under Process"] },
    ],
  },
  {
    value: "shops_establishment",
    label: "S & E",
    icon: ReceiptText,
    tone: "bg-pink-500 text-white",
    numberLabel: "S&E Registration No.",
    nameLabel: "Establishment Name",
    authorityLabel: "Local Authority",
    effectiveLabel: "Effective From",
    expiryLabel: "Valid Till",
    detailFields: [
      { key: "state", label: "State" },
      { key: "nature_of_business", label: "Nature of Business" },
      { key: "employee_count", label: "Employee Count" },
    ],
  },
  {
    value: "business_place",
    label: "Business Place",
    icon: MapPin,
    tone: "bg-emerald-600 text-white",
    numberLabel: "Place / Branch Code",
    nameLabel: "Place Name",
    effectiveLabel: "Effective From",
    expiryLabel: "Effective To",
    detailFields: [
      { key: "address", label: "Address", type: "textarea" },
      { key: "state", label: "State" },
      { key: "gstin", label: "Linked GSTIN" },
      { key: "place_type", label: "Place Type", type: "select", options: ["Principal", "Additional", "Branch", "Warehouse", "Factory"] },
    ],
  },
  {
    value: "key_person",
    label: "Key Person",
    icon: UserRound,
    tone: "bg-orange-500 text-white",
    numberLabel: "DIN / PAN",
    nameLabel: "Person Name",
    effectiveLabel: "Effective From",
    expiryLabel: "Effective To",
    detailFields: [
      { key: "designation", label: "Designation" },
      { key: "email", label: "Email" },
      { key: "mobile", label: "Mobile" },
      { key: "role_scope", label: "Role Scope", type: "select", options: ["Director", "Partner", "Authorized Signatory", "Promoter", "Manager", "Other"] },
    ],
  },
  {
    value: "dsc",
    label: "Registered DSC",
    icon: ShieldCheck,
    tone: "bg-violet-600 text-white",
    numberLabel: "Certificate Serial No.",
    nameLabel: "DSC Holder Name",
    authorityLabel: "Certifying Authority",
    effectiveLabel: "Issued On",
    expiryLabel: "Valid Till",
    detailFields: [
      { key: "class", label: "Class", type: "select", options: ["Class 2", "Class 3", "DGFT", "Other"] },
      { key: "token_id", label: "Token ID" },
      { key: "provider", label: "Provider" },
    ],
  },
  {
    value: "esi",
    label: "ESI",
    icon: Landmark,
    tone: "bg-cyan-600 text-white",
    numberLabel: "ESI Code",
    nameLabel: "Employer Name",
    authorityLabel: "ESIC Branch Office",
    loginLabel: "ESI Login ID",
    effectiveLabel: "Coverage From",
    detailFields: [
      { key: "branch_office", label: "Branch Office" },
      { key: "employee_count", label: "Covered Employees" },
    ],
  },
  {
    value: "pf",
    label: "PF",
    icon: Landmark,
    tone: "bg-indigo-500 text-white",
    numberLabel: "PF Establishment Code",
    nameLabel: "Employer Name",
    authorityLabel: "EPFO Office",
    loginLabel: "EPFO Login ID",
    effectiveLabel: "Coverage From",
    detailFields: [
      { key: "pf_region", label: "PF Region" },
      { key: "lin", label: "LIN" },
    ],
  },
  {
    value: "pt",
    label: "Professional Tax",
    icon: ReceiptText,
    tone: "bg-amber-500 text-white",
    numberLabel: "PT Registration No.",
    nameLabel: "Employer / Professional Name",
    authorityLabel: "State Tax Authority",
    loginLabel: "PT Login ID",
    effectiveLabel: "Effective From",
    expiryLabel: "Valid Till",
    detailFields: [
      { key: "state", label: "State" },
      { key: "return_frequency", label: "Return Frequency", type: "select", options: ["Monthly", "Quarterly", "Half-yearly", "Annual"] },
    ],
  },
];

const HIDDEN_REGISTRATION_TYPES: RegistrationType[] = ["income_tax"];
const VISIBLE_REGISTRATION_CONFIGS = REGISTRATION_CONFIGS.filter((config) => !HIDDEN_REGISTRATION_TYPES.includes(config.value));

const REGISTRATION_CONFIG_BY_TYPE = Object.fromEntries(
  REGISTRATION_CONFIGS.map((config) => [config.value, config])
) as Record<RegistrationType, RegistrationViewConfig>;

const PAN_CATEGORY_CONFIG_BY_CODE: Record<string, PanCategoryConfig> = {
  P: { code: "P", label: "Individual", entityTypes: ["Individual"], identityField: "father_name", identityLabel: "Father Name" },
  C: {
    code: "C",
    label: "Company",
    entityTypes: ["Private Limited Company", "Public Limited Company", "One Person Company", "Section 8 Company", "Producer Company", "Foreign Company", "Other Company"],
    identityField: "date_of_birth_or_incorporation",
    identityLabel: "Date of Incorporation",
  },
  H: { code: "H", label: "HUF", entityTypes: ["Hindu Undivided Family"], identityField: "date_of_birth_or_incorporation", identityLabel: "Date of Formation" },
  A: { code: "A", label: "Association of Persons", entityTypes: ["AOP", "Society", "Club / Association", "Other AOP"], identityField: "date_of_birth_or_incorporation", identityLabel: "Date of Formation" },
  B: { code: "B", label: "Body of Individuals", entityTypes: ["BOI"], identityField: "date_of_birth_or_incorporation", identityLabel: "Date of Formation" },
  G: { code: "G", label: "Government", entityTypes: ["Central Government", "State Government", "Local Government", "Government Agency"], identityField: "date_of_birth_or_incorporation", identityLabel: "Date of Formation" },
  J: { code: "J", label: "Artificial Juridical Person", entityTypes: ["Artificial Juridical Person"], identityField: "date_of_birth_or_incorporation", identityLabel: "Date of Formation" },
  L: { code: "L", label: "Local Authority", entityTypes: ["Local Authority"], identityField: "date_of_birth_or_incorporation", identityLabel: "Date of Formation" },
  F: { code: "F", label: "Firm", entityTypes: ["Partnership Firm", "Limited Liability Partnership", "Other Firm"], identityField: "date_of_birth_or_incorporation", identityLabel: "Date of Formation" },
  T: { code: "T", label: "Trust", entityTypes: ["Private Trust", "Public Trust", "Charitable Trust", "Religious Trust", "Other Trust"], identityField: "date_of_birth_or_incorporation", identityLabel: "Date of Formation" },
};

const PAN_STATUS_OPTIONS = ["Active", "Inactive"];
const PAN_ATTACHMENT_MAX_BYTES = 5 * 1024 * 1024;

const inputClass =
  "h-9 w-full rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-primary-500/40";
const textAreaClass =
  "min-h-20 w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-800 focus:outline-none focus:ring-2 focus:ring-primary-500/40";

function nullable(value: string | null | undefined) {
  const trimmed = String(value || "").trim();
  return trimmed ? trimmed : null;
}

function normalizeLabel(value: string | null | undefined) {
  return String(value || "")
    .replace(/_/g, " ")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function formatDate(value: string | null | undefined) {
  if (!value) return "-";
  const dt = new Date(value);
  if (Number.isNaN(dt.getTime())) return value;
  return dt.toLocaleDateString("en-GB");
}

function readSelectedEntityId(): number | null {
  const parsed = Number(localStorage.getItem(SELECTED_COMPANY_KEY) || "");
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function readQueryEntityId(searchParams: URLSearchParams): number | null {
  const parsed = Number(searchParams.get("entity_id") || "");
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function writeSelectedEntityId(entityId: number | null) {
  if (entityId) localStorage.setItem(SELECTED_COMPANY_KEY, String(entityId));
  else localStorage.removeItem(SELECTED_COMPANY_KEY);
  window.dispatchEvent(new CustomEvent(SELECTED_COMPANY_EVENT, { detail: { companyId: entityId } }));
}

function getPanCategoryConfig(pan: string | null | undefined): PanCategoryConfig | null {
  const code = String(pan || "").trim().toUpperCase().charAt(3);
  return PAN_CATEGORY_CONFIG_BY_CODE[code] || null;
}

function getPanEntityType(details: Record<string, string>, pan: string | null | undefined): string {
  const config = getPanCategoryConfig(pan);
  if (!config) return String(details.pan_entity_type || "");
  return config.entityTypes.length === 1 ? config.entityTypes[0] : String(details.pan_entity_type || "");
}

function formatAttachmentSize(size: number | undefined): string {
  if (!size) return "";
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(1)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("Unable to read file."));
    reader.readAsDataURL(file);
  });
}

function useSelectedKycEntity() {
  const [searchParams, setSearchParams] = useSearchParams();
  const queryEntityId = readQueryEntityId(searchParams);
  const [entities, setEntities] = useState<KycEntity[]>([]);
  const [selectedEntityId, setSelectedEntityIdState] = useState<number | null>(queryEntityId || readSelectedEntityId());
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  function setUrlEntityId(entityId: number | null) {
    const params = new URLSearchParams(window.location.search);
    const current = readQueryEntityId(params);
    if ((current || null) === (entityId || null)) return;
    if (entityId) params.set("entity_id", String(entityId));
    else params.delete("entity_id");
    setSearchParams(params, { replace: true });
  }

  function setSelectedEntityId(entityId: number | null) {
    setSelectedEntityIdState(entityId);
    writeSelectedEntityId(entityId);
    setUrlEntityId(entityId);
  }

  async function loadEntities() {
    setLoading(true);
    setError("");
    try {
      const response = await api.get<KycEntity[]>("/kyc/entities");
      const list = response.data || [];
      setEntities(list);
      const desired = readQueryEntityId(new URLSearchParams(window.location.search)) || readSelectedEntityId();
      const next = list.find((item) => item.id === desired)?.id || list[0]?.id || null;
      setSelectedEntityIdState(next);
      writeSelectedEntityId(next);
      setUrlEntityId(next);
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Failed to load KYC entities.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadEntities();
  }, []);

  useEffect(() => {
    const nextId = queryEntityId;
    if (nextId && nextId !== selectedEntityId) {
      setSelectedEntityIdState(nextId);
      writeSelectedEntityId(nextId);
    }
  }, [queryEntityId]);

  useEffect(() => {
    const onSelected = (event: Event) => {
      const payload = (event as CustomEvent<{ companyId?: number | null }>).detail;
      if (payload && "companyId" in payload) setSelectedEntityIdState(payload.companyId || null);
    };
    window.addEventListener(SELECTED_COMPANY_EVENT, onSelected as EventListener);
    return () => window.removeEventListener(SELECTED_COMPANY_EVENT, onSelected as EventListener);
  }, []);

  const selectedEntity = entities.find((item) => item.id === selectedEntityId) || null;
  return { entities, selectedEntity, selectedEntityId, setSelectedEntityId, loading, error, reload: loadEntities };
}

function EntityGate({ title, icon: Icon, children }: { title: string; icon: typeof IdCard; children: (entity: KycEntity) => ReactNode }) {
  const { entities, selectedEntity, selectedEntityId, setSelectedEntityId, loading, error } = useSelectedKycEntity();

  if (loading) return <div className="rounded-lg border border-slate-200 bg-white p-5 text-sm text-slate-500">Loading KYC entity...</div>;
  if (error) return <div className="rounded-lg border border-rose-200 bg-rose-50 p-5 text-sm text-rose-700">{error}</div>;
  if (!selectedEntity) return <div className="rounded-lg border border-slate-200 bg-white p-5 text-sm text-slate-500">No entity available for KYC.</div>;

  return (
    <div className="space-y-4">
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white p-4">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary-50 text-primary-700">
            <Icon className="h-5 w-5" />
          </div>
          <div>
            <p className="text-sm font-semibold text-slate-900">{title}</p>
            <p className="text-xs text-slate-500">{selectedEntity.display_name}</p>
          </div>
        </div>
        <select value={selectedEntityId || ""} onChange={(event) => setSelectedEntityId(Number(event.target.value) || null)} className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs text-slate-700">
          {entities.map((entity) => (
            <option key={entity.id} value={entity.id}>{entity.display_name}</option>
          ))}
        </select>
      </section>
      {children(selectedEntity)}
    </div>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-[11px] font-semibold text-slate-600">{label}</span>
      {children}
    </label>
  );
}

function Modal({ title, children, onClose }: { title: string; children: ReactNode; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/40 p-4">
      <div className="flex max-h-[90vh] w-full max-w-4xl flex-col rounded-lg border border-slate-200 bg-white shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-100 px-4 py-3">
          <h2 className="text-sm font-semibold text-slate-900">{title}</h2>
          <button onClick={onClose} className="rounded-md p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700">
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="overflow-y-auto p-4">{children}</div>
      </div>
    </div>
  );
}

function StatusBadge({ value }: { value: string }) {
  const normalized = value.toLowerCase();
  const tone =
    normalized === "complete" || normalized === "active"
      ? "border-emerald-200 bg-emerald-50 text-emerald-700"
      : normalized === "needs_review" || normalized === "incomplete" || normalized === "expired"
        ? "border-amber-200 bg-amber-50 text-amber-800"
        : normalized === "inactive"
          ? "border-slate-200 bg-slate-100 text-slate-600"
          : "border-red-200 bg-red-50 text-red-700";
  return <span className={`inline-flex rounded-full border px-2 py-0.5 text-[11px] font-semibold ${tone}`}>{normalizeLabel(value)}</span>;
}

function MetricCard({ label, value, icon: Icon }: { label: string; value: number; icon: typeof IdCard }) {
  return (
    <div className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="flex items-center justify-between">
        <p className="text-xs font-medium text-slate-500">{label}</p>
        <Icon className="h-4 w-4 text-slate-400" />
      </div>
      <p className="mt-2 text-2xl font-semibold text-slate-900">{value}</p>
    </div>
  );
}

function ModalActions({ saving, onCancel, onSave, saveLabel = "Save" }: { saving: boolean; onCancel: () => void; onSave: () => void; saveLabel?: string }) {
  return (
    <div className="mt-4 flex justify-end gap-2 border-t border-slate-100 pt-4">
      <button onClick={onCancel} className="h-9 rounded-lg border border-slate-200 px-4 text-xs text-slate-700 hover:bg-slate-50">Cancel</button>
      <button onClick={onSave} disabled={saving} className="inline-flex h-9 items-center gap-1 rounded-lg bg-primary-600 px-4 text-xs font-semibold text-white hover:bg-primary-700 disabled:opacity-50">
        <CheckCircle2 className="h-3.5 w-3.5" />
        {saving ? "Saving..." : saveLabel}
      </button>
    </div>
  );
}

export function KycOverviewPage() {
  return (
    <EntityGate title="KYC Overview" icon={IdCard}>
      {(entity) => <KycOverviewContent entity={entity} />}
    </EntityGate>
  );
}

function SummaryBlock({ title, data }: { title: string; data: Record<string, number> }) {
  return (
    <div className="rounded-lg border border-slate-200 p-3">
      <p className="text-xs font-semibold text-slate-900">{title}</p>
      <div className="mt-2 grid grid-cols-2 gap-2 text-xs">
        {Object.entries(data).map(([key, value]) => (
          <div key={key} className="rounded-md bg-slate-50 px-2 py-1.5">
            <div className="text-slate-500">{normalizeLabel(key)}</div>
            <div className="font-semibold text-slate-900">{value}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function KycOverviewContent({ entity }: { entity: KycEntity }) {
  const toast = useToast();
  const [overview, setOverview] = useState<KycOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [backfilling, setBackfilling] = useState(false);

  async function loadOverview() {
    setLoading(true);
    try {
      const response = await api.get<KycOverview>(`/kyc/entities/${entity.id}/overview`);
      setOverview(response.data);
    } finally {
      setLoading(false);
    }
  }

  async function backfill() {
    setBackfilling(true);
    try {
      const response = await api.post<KycBackfillResult>(`/kyc/entities/${entity.id}/backfill`);
      toast.success(`KYC backfill completed. ${response.data.seeded_count || 0} rows seeded.`);
      await loadOverview();
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || "Failed to backfill KYC data.");
    } finally {
      setBackfilling(false);
    }
  }

  useEffect(() => {
    void loadOverview();
  }, [entity.id]);

  if (loading) return <div className="rounded-lg border border-slate-200 bg-white p-5 text-sm text-slate-500">Loading overview...</div>;
  if (!overview) return <div className="rounded-lg border border-slate-200 bg-white p-5 text-sm text-slate-500">No overview available.</div>;

  return (
    <>
      <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Registrations" value={overview.registrations.total || 0} icon={ShieldCheck} />
        <MetricCard label="Vendor Pending" value={overview.vendors.pending || 0} icon={Store} />
        <MetricCard label="Customer Pending" value={overview.customers.pending || 0} icon={Building2} />
        <MetricCard label="Team Members" value={overview.team.total || 0} icon={UsersRound} />
      </div>
      <section className="rounded-lg border border-slate-200 bg-white p-4">
        <div className="mb-3 flex justify-end">
          <button onClick={backfill} disabled={backfilling} className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50">
            <RefreshCw className={`h-3.5 w-3.5 ${backfilling ? "animate-spin" : ""}`} />
            {backfilling ? "Backfilling..." : "Fetch / Import KYC"}
          </button>
        </div>
        <div className="grid gap-3 md:grid-cols-3">
          <SummaryBlock title="Registrations" data={overview.registrations} />
          <SummaryBlock title="Vendors" data={overview.vendors} />
          <SummaryBlock title="Customers" data={overview.customers} />
        </div>
      </section>
    </>
  );
}

function emptyAmendment(): RegistrationAmendment {
  return { from_date: "", to_date: "", effective_from: "", previous_value: "", new_value: "", remarks: "", changes: [] };
}

function emptyRegistrationForm(): RegistrationForm {
  return {
    registration_type: "gst",
    display_name: "",
    registration_number: "",
    issuing_authority: "",
    login_id: "",
    effective_date: "",
    expiry_date: "",
    is_active: true,
    remarks: "",
    attachments: [],
    extra_details: {},
    amendments: [],
  };
}

function cleanRegistrationAttachments(form: RegistrationForm): RegistrationAttachment[] {
  return form.attachments
    .filter((item) => String(item.name || "").trim())
    .map((item) => ({
      name: String(item.name || "").trim(),
      size: Number.isFinite(Number(item.size)) ? Number(item.size) : undefined,
      type: item.type || undefined,
      data_url: item.data_url || undefined,
      document_type: item.document_type || undefined,
      captured_at: item.captured_at || undefined,
      last_modified: Number.isFinite(Number(item.last_modified)) ? Number(item.last_modified) : undefined,
    }));
}

function readRegistrationAttachments(row: Registration): RegistrationAttachment[] {
  const attachments = Array.isArray(row.attachments) ? row.attachments : [];
  return attachments
    .filter((item): item is RegistrationAttachment => Boolean(item) && typeof item === "object" && Boolean(item.name))
    .map((item) => ({
      name: String(item.name || ""),
      size: Number.isFinite(Number(item.size)) ? Number(item.size) : undefined,
      type: item.type ? String(item.type) : undefined,
      data_url: item.data_url ? String(item.data_url) : undefined,
      document_type: item.document_type ? String(item.document_type) : undefined,
      captured_at: item.captured_at ? String(item.captured_at) : undefined,
      last_modified: Number.isFinite(Number(item.last_modified)) ? Number(item.last_modified) : undefined,
    }));
}

function readRegistrationDetails(row: Registration): Record<string, string> {
  const output: Record<string, string> = {};
  const details = row.extra_details && typeof row.extra_details === "object" ? row.extra_details : {};
  for (const [key, value] of Object.entries(details)) {
    if (key === "amendments") continue;
    if (value === null || value === undefined) continue;
    output[key] = String(value);
  }
  return output;
}

function readRegistrationAmendments(row: Registration): RegistrationAmendment[] {
  const details = row.extra_details && typeof row.extra_details === "object" ? row.extra_details : {};
  const amendments = Array.isArray(details.amendments) ? details.amendments : [];
  return amendments
    .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
    .map((item) => {
      const changes = Array.isArray(item.changes)
        ? item.changes
            .filter((change): change is Record<string, unknown> => Boolean(change) && typeof change === "object")
            .map((change) => ({
              field: String(change.field || ""),
              label: String(change.label || "Change"),
              previous_value: String(change.previous_value || ""),
              new_value: String(change.new_value || ""),
            }))
        : [];
      const previousValue = String(item.previous_value || "");
      const newValue = String(item.new_value || "");
      return {
        from_date: String(item.from_date || item.effective_from || ""),
        to_date: String(item.to_date || ""),
        effective_from: String(item.effective_from || item.from_date || ""),
        previous_value: previousValue,
        new_value: newValue,
        remarks: String(item.remarks || ""),
        changes: changes.length ? changes : previousValue || newValue ? [{ field: "legacy", label: "Change", previous_value: previousValue, new_value: newValue }] : [],
      };
    });
}

function cleanRegistrationDetails(form: RegistrationForm): Record<string, unknown> {
  const details: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(form.extra_details)) {
    const text = String(value || "").trim();
    if (text && key !== "pan_category" && key !== "pan_category_code") details[key] = text;
  }
  if (form.registration_type === "pan") {
    const panCategory = getPanCategoryConfig(form.registration_number);
    if (panCategory && panCategory.entityTypes.length === 1) {
      details.pan_entity_type = panCategory.entityTypes[0];
    }
  }
  const amendments = form.amendments
    .map((item) => {
      const changes = (item.changes || []).filter((change) => change.previous_value !== change.new_value);
      return {
        from_date: nullable(item.from_date),
        to_date: nullable(item.to_date),
        effective_from: nullable(item.from_date || item.effective_from),
        previous_value: changes.map((change) => `${change.label}: ${change.previous_value || "-"}`).join("\n") || nullable(item.previous_value),
        new_value: changes.map((change) => `${change.label}: ${change.new_value || "-"}`).join("\n") || nullable(item.new_value),
        changes,
      };
    })
    .filter((item) => item.from_date || item.to_date || item.previous_value || item.new_value || item.changes.length);
  if (amendments.length) details.amendments = amendments;
  return details;
}

function registrationLastUpdated(rows: Registration[], type: RegistrationType): string {
  const dates = rows
    .filter((row) => row.registration_type === type)
    .map((row) => row.updated_at || row.created_at)
    .filter((value): value is string => Boolean(value))
    .map((value) => new Date(value))
    .filter((value) => !Number.isNaN(value.getTime()))
    .sort((a, b) => b.getTime() - a.getTime());
  if (!dates[0]) return "No data";
  return dates[0].toLocaleDateString("en-GB");
}

function registrationDetailSummary(row: Registration): string {
  const config = REGISTRATION_CONFIG_BY_TYPE[row.registration_type];
  const details = readRegistrationDetails(row);
  if (row.registration_type === "pan") {
    const panCategory = getPanCategoryConfig(row.registration_number);
    const entityType = getPanEntityType(details, row.registration_number);
    const identityValue = panCategory?.identityField ? details[panCategory.identityField] : "";
    const parts = [
      entityType ? `Entity Type: ${entityType}` : "",
      details.pan_status ? `PAN Status: ${details.pan_status}` : "",
      identityValue && panCategory ? `${panCategory.identityLabel}: ${identityValue}` : "",
    ].filter(Boolean);
    return parts.slice(0, 3).join(" | ") || "-";
  }
  const parts = config.detailFields
    .map((field) => {
      const value = details[field.key];
      return value ? `${field.label}: ${value}` : "";
    })
    .filter(Boolean);
  return parts.slice(0, 2).join(" | ") || "-";
}

function registrationAmendmentCount(row: Registration): number {
  return readRegistrationAmendments(row).length;
}

function buildPanAmendmentChanges(row: Registration, form: RegistrationForm): RegistrationAmendmentChange[] {
  const details = readRegistrationDetails(row);
  const panCategory = getPanCategoryConfig(form.registration_number || row.registration_number);
  const changes: RegistrationAmendmentChange[] = [];
  const addChange = (field: string, label: string, previous: string | null | undefined, next: string | null | undefined) => {
    const previousText = String(previous || "").trim();
    const nextText = String(next || "").trim();
    if (!previousText || previousText === "Entity PAN" || previousText === nextText) return;
    changes.push({ field, label, previous_value: previousText, new_value: nextText || "-" });
  };

  addChange("display_name", "Name as per PAN", row.display_name, form.display_name);
  addChange("pan_entity_type", "Entity Type", getPanEntityType(details, row.registration_number), getPanEntityType(form.extra_details, form.registration_number));
  addChange("pan_status", "PAN Status", details.pan_status, form.extra_details.pan_status);
  addChange("effective_date", "PAN Effective From", row.effective_date, form.effective_date);
  if (panCategory) {
    addChange(panCategory.identityField, panCategory.identityLabel, details[panCategory.identityField], form.extra_details[panCategory.identityField]);
  }
  return changes;
}

function AmendmentHistoryModal({ row, onClose }: { row: Registration; onClose: () => void }) {
  const amendments = readRegistrationAmendments(row);
  return (
    <Modal title="Amendment Details" onClose={onClose}>
      {amendments.length === 0 ? (
        <p className="text-sm text-slate-500">No amendments captured.</p>
      ) : (
        <div className="space-y-3">
          {amendments.map((amendment, index) => (
            <div key={index} className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <div className="grid gap-2 text-xs sm:grid-cols-2">
                <div><span className="font-semibold text-slate-600">Effective From: </span>{formatDate(amendment.from_date)}</div>
                <div><span className="font-semibold text-slate-600">Effective To: </span>{formatDate(amendment.to_date)}</div>
              </div>
              <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200 bg-white">
                <table className="w-full min-w-[620px] text-xs">
                  <thead className="bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 text-left font-semibold">Field</th>
                      <th className="px-3 py-2 text-left font-semibold">Before</th>
                      <th className="px-3 py-2 text-left font-semibold">After</th>
                    </tr>
                  </thead>
                  <tbody>
                    {amendment.changes.map((change, changeIndex) => (
                      <tr key={changeIndex} className="border-t border-slate-100">
                        <td className="px-3 py-2 font-medium text-slate-700">{change.label}</td>
                        <td className="whitespace-pre-wrap px-3 py-2 text-slate-600">{change.previous_value || "-"}</td>
                        <td className="whitespace-pre-wrap px-3 py-2 text-slate-600">{change.new_value || "-"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}
    </Modal>
  );
}

export function KycRegistrationsPage() {
  return (
    <EntityGate title="Registrations" icon={ShieldCheck}>
      {(entity) => <RegistrationsContent entity={entity} />}
    </EntityGate>
  );
}

function RegistrationsContent({ entity }: { entity: KycEntity }) {
  const toast = useToast();
  const [rows, setRows] = useState<Registration[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeRegistrationTab, setActiveRegistrationTab] = useState<"registrations" | "permanent_document">("registrations");
  const [filterType, setFilterType] = useState<RegistrationType | "">("");
  const [editing, setEditing] = useState<Registration | null>(null);
  const [showEditor, setShowEditor] = useState(false);
  const [form, setForm] = useState<RegistrationForm>(emptyRegistrationForm());
  const [saving, setSaving] = useState(false);
  const [pendingAmendment, setPendingAmendment] = useState<PendingAmendment | null>(null);
  const [viewingAmendments, setViewingAmendments] = useState<Registration | null>(null);
  const [showPanIncomeTax, setShowPanIncomeTax] = useState(false);
  const selectedRows = useMemo(() => (filterType ? rows.filter((row) => row.registration_type === filterType) : rows), [filterType, rows]);
  const activeConfig = REGISTRATION_CONFIG_BY_TYPE[form.registration_type];
  const selectedConfig = filterType ? REGISTRATION_CONFIG_BY_TYPE[filterType] : null;
  const isPanForm = form.registration_type === "pan";
  const panCategory = isPanForm ? getPanCategoryConfig(form.registration_number) : null;
  const panEntityTypeOptions = panCategory?.entityTypes || [];
  const selectedPanEntityType = form.extra_details.pan_entity_type || (panEntityTypeOptions.length === 1 ? panEntityTypeOptions[0] : "");
  const registrationOptions = editing ? REGISTRATION_OPTIONS : REGISTRATION_OPTIONS.filter((option) => option.value !== "pan");

  function withPanDefaults(nextForm: RegistrationForm): RegistrationForm {
    if (nextForm.registration_type !== "pan") return nextForm;
    const panNumber = (nextForm.registration_number || entity.pan || "").toUpperCase();
    const nextCategory = getPanCategoryConfig(panNumber);
    const nextDetails = { ...nextForm.extra_details };
    delete nextDetails.pan_category;
    delete nextDetails.pan_category_code;
    if (nextCategory && nextCategory.entityTypes.length === 1) nextDetails.pan_entity_type = nextCategory.entityTypes[0];
    if (panNumber) nextDetails.income_tax_login_id = panNumber;
    else delete nextDetails.income_tax_login_id;
    const currentName = String(nextForm.display_name || "").trim();
    const displayName = !currentName || currentName === "Entity PAN" ? entity.display_name : nextForm.display_name;
    const incorporatedDate = nextCategory?.identityField === "date_of_birth_or_incorporation" ? String(nextDetails.date_of_birth_or_incorporation || "") : "";
    return {
      ...nextForm,
      display_name: displayName,
      registration_number: panNumber,
      effective_date: nextForm.effective_date || incorporatedDate,
      remarks: "",
      extra_details: nextDetails,
    };
  }

  async function loadRows() {
    setLoading(true);
    try {
      const response = await api.get<Registration[]>("/kyc/registrations", { params: { entity_id: entity.id } });
      setRows(response.data || []);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadRows();
  }, [entity.id]);

  function openCreate(type: RegistrationType = filterType || "gst") {
    setEditing(null);
    setShowPanIncomeTax(false);
    setForm(withPanDefaults({ ...emptyRegistrationForm(), registration_type: type }));
    setShowEditor(true);
  }

  function openEdit(row: Registration) {
    const details = readRegistrationDetails(row);
    setEditing(row);
    setShowPanIncomeTax(
      row.registration_type === "pan" &&
        Boolean(details.income_tax_password || details.income_tax_ao_code || details.income_tax_ward_circle)
    );
    setForm(
      withPanDefaults({
        registration_type: row.registration_type,
        display_name: row.display_name || "",
        registration_number: row.registration_number || "",
        issuing_authority: row.issuing_authority || "",
        login_id: row.login_id || "",
        effective_date: row.effective_date || "",
        expiry_date: row.expiry_date || "",
        is_active: row.is_active,
        remarks: row.remarks || "",
        attachments: readRegistrationAttachments(row),
        extra_details: details,
        amendments: readRegistrationAmendments(row),
      })
    );
    setShowEditor(true);
  }

  function validateRegistrationForm(formToSave: RegistrationForm): boolean {
    if (formToSave.registration_type !== "pan") return true;
    const savePanCategory = getPanCategoryConfig(formToSave.registration_number);
    const savePanEntityType = String(formToSave.extra_details.pan_entity_type || "").trim();
    if (!savePanCategory) {
      toast.error("PAN category cannot be derived from the fourth character.");
      return false;
    }
    if (savePanCategory.entityTypes.length > 1 && !savePanEntityType) {
      toast.error("Entity type is required for PAN.");
      return false;
    }
    if (savePanEntityType && !savePanCategory.entityTypes.includes(savePanEntityType)) {
      toast.error("Select a valid entity type for this PAN.");
      return false;
    }
    return true;
  }

  async function persistRegistration(formToSave: RegistrationForm) {
    setSaving(true);
    try {
      const payload = {
        ...formToSave,
        entity_id: entity.id,
        display_name: nullable(formToSave.display_name),
        registration_number: nullable(formToSave.registration_number),
        issuing_authority: nullable(formToSave.issuing_authority),
        login_id: nullable(formToSave.login_id),
        effective_date: nullable(formToSave.effective_date),
        expiry_date: nullable(formToSave.expiry_date),
        remarks: nullable(formToSave.remarks),
        attachments: cleanRegistrationAttachments(formToSave),
        extra_details: cleanRegistrationDetails(formToSave),
      };
      if (editing) await api.put(`/kyc/registrations/${editing.id}`, payload);
      else await api.post("/kyc/registrations", payload);
      setShowEditor(false);
      setPendingAmendment(null);
      toast.success("Registration saved.");
      await loadRows();
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || "Failed to save registration.");
    } finally {
      setSaving(false);
    }
  }

  async function save() {
    const formToSave = withPanDefaults(form);
    if (!validateRegistrationForm(formToSave)) return;
    if (editing && formToSave.registration_type === "pan") {
      const changes = buildPanAmendmentChanges(editing, formToSave);
      if (changes.length) {
        setPendingAmendment({ changes, from_date: "", to_date: "" });
        return;
      }
    }
    await persistRegistration(formToSave);
  }

  async function confirmAmendment() {
    if (!pendingAmendment?.from_date) {
      toast.error("Effective from date is required.");
      return;
    }
    const formToSave = withPanDefaults(form);
    const amendment: RegistrationAmendment = {
      ...emptyAmendment(),
      from_date: pendingAmendment.from_date,
      to_date: pendingAmendment.to_date,
      effective_from: pendingAmendment.from_date,
      previous_value: pendingAmendment.changes.map((change) => `${change.label}: ${change.previous_value || "-"}`).join("\n"),
      new_value: pendingAmendment.changes.map((change) => `${change.label}: ${change.new_value || "-"}`).join("\n"),
      changes: pendingAmendment.changes,
    };
    await persistRegistration({ ...formToSave, amendments: [...formToSave.amendments, amendment] });
  }

  async function remove(row: Registration) {
    if (!window.confirm("Deactivate this registration?")) return;
    try {
      await api.delete(`/kyc/registrations/${row.id}`);
      toast.success("Registration deactivated.");
      await loadRows();
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || "Failed to deactivate registration.");
    }
  }

  function changeRegistrationType(type: RegistrationType) {
    setShowPanIncomeTax(false);
    setForm((prev) => withPanDefaults({ ...prev, registration_type: type, attachments: [], extra_details: {}, amendments: [] }));
  }

  function updateExtraDetail(key: string, value: string) {
    setForm((prev) => {
      const nextDetails = { ...prev.extra_details, [key]: value };
      const shouldSyncPanEffectiveDate =
        prev.registration_type === "pan" &&
        key === "date_of_birth_or_incorporation" &&
        (!prev.effective_date || prev.effective_date === prev.extra_details.date_of_birth_or_incorporation);
      return {
        ...prev,
        effective_date: shouldSyncPanEffectiveDate ? value : prev.effective_date,
        extra_details: nextDetails,
      };
    });
  }

  async function addPanAttachment(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files || []);
    event.target.value = "";
    if (!files.length) return;
    const acceptedFiles = files.filter((file) => file.size <= PAN_ATTACHMENT_MAX_BYTES);
    if (acceptedFiles.length !== files.length) toast.error("PAN attachment must be 5 MB or smaller.");
    if (!acceptedFiles.length) return;
    const capturedAt = new Date().toISOString();
    try {
      const attachments = await Promise.all(
        acceptedFiles.map(async (file) => ({
          name: file.name,
          size: file.size,
          type: file.type || undefined,
          data_url: await readFileAsDataUrl(file),
          document_type: "pan",
          captured_at: capturedAt,
          last_modified: file.lastModified,
        }))
      );
      setForm((prev) => ({ ...prev, attachments: [...prev.attachments, ...attachments] }));
    } catch {
      toast.error("Failed to read PAN attachment.");
    }
  }

  function removeAttachment(index: number) {
    setForm((prev) => ({ ...prev, attachments: prev.attachments.filter((_, itemIndex) => itemIndex !== index) }));
  }

  const panAmendmentChanges = editing && isPanForm ? buildPanAmendmentChanges(editing, withPanDefaults(form)) : [];

  return (
    <>
      <section className="rounded-lg border border-slate-200 bg-white p-2">
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => setActiveRegistrationTab("registrations")} className={`h-9 rounded-lg px-3 text-xs font-semibold ${activeRegistrationTab === "registrations" ? "bg-primary-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}>
            Registrations
          </button>
          <button type="button" onClick={() => setActiveRegistrationTab("permanent_document")} className={`h-9 rounded-lg px-3 text-xs font-semibold ${activeRegistrationTab === "permanent_document" ? "bg-primary-600 text-white" : "text-slate-600 hover:bg-slate-50"}`}>
            Permanent Document
          </button>
        </div>
      </section>

      {activeRegistrationTab === "permanent_document" ? (
        <section className="min-h-[220px] rounded-lg border border-slate-200 bg-white p-5">
          <p className="text-sm font-semibold text-slate-900">Permanent Document</p>
        </section>
      ) : selectedConfig ? (
        <section className="rounded-lg border border-slate-200 bg-white p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <button type="button" onClick={() => setFilterType("")} className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50" title="Back to registration blocks">
                <ArrowLeft className="h-4 w-4" />
              </button>
              <div>
                <p className="text-sm font-semibold text-slate-900">{selectedConfig.label} Details</p>
                <p className="text-xs text-slate-500">{selectedRows.length} {selectedRows.length === 1 ? "record" : "records"} available</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button onClick={loadRows} className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh
              </button>
              {selectedConfig.value !== "pan" && (
                <button onClick={() => openCreate(selectedConfig.value)} className="inline-flex h-9 items-center gap-1 rounded-lg bg-primary-600 px-3 text-xs font-semibold text-white hover:bg-primary-700">
                  <Plus className="h-3.5 w-3.5" />
                  Add {selectedConfig.label}
                </button>
              )}
            </div>
          </div>
          <RegistrationTable registrationType={selectedConfig.value} rows={selectedRows} loading={loading} onEdit={openEdit} onRemove={remove} onViewAmendments={setViewingAmendments} />
        </section>
      ) : (
        <section className="rounded-lg border border-slate-200 bg-sky-50/70 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-sm font-semibold text-slate-900">Registration Records</p>
              <p className="text-xs text-slate-500">{entity.display_name}</p>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button onClick={loadRows} className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                <RefreshCw className="h-3.5 w-3.5" />
                Refresh
              </button>
              <button onClick={() => openCreate()} className="inline-flex h-9 items-center gap-1 rounded-lg bg-primary-600 px-3 text-xs font-semibold text-white hover:bg-primary-700">
                <Plus className="h-3.5 w-3.5" />
                Add
              </button>
            </div>
          </div>
          <div className="grid gap-x-6 gap-y-8 pt-8 sm:grid-cols-2 xl:grid-cols-4">
            {VISIBLE_REGISTRATION_CONFIGS.map((config) => {
              const Icon = config.icon;
              const typeRows = rows.filter((row) => row.registration_type === config.value);
              return (
                <button key={config.value} type="button" onClick={() => setFilterType(config.value)} className="group relative min-h-[148px] rounded-lg border border-slate-200 bg-white p-5 pt-12 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-primary-200 hover:shadow-md">
                  <div className={`absolute -top-5 left-8 flex h-14 w-14 items-center justify-center rounded-full shadow-sm ${config.tone}`}>
                    <Icon className="h-6 w-6" />
                  </div>
                  <div className="flex min-h-[86px] flex-col">
                    <div className="text-base font-semibold text-slate-700">{config.label}</div>
                    {typeRows.length > 0 && <div className="mt-3 inline-flex w-fit rounded-full border border-slate-200 bg-slate-50 px-2 py-0.5 text-[11px] font-semibold text-slate-600">{typeRows.length} {typeRows.length === 1 ? "record" : "records"}</div>}
                    <div className="mt-auto self-end text-[10px] text-slate-500">Last updated - {registrationLastUpdated(rows, config.value)}</div>
                  </div>
                </button>
              );
            })}
          </div>
        </section>
      )}

      {showEditor && (
        <Modal title={editing ? `Edit ${activeConfig.label}` : `Add ${activeConfig.label}`} onClose={() => setShowEditor(false)}>
          <div className="grid gap-3 sm:grid-cols-2">
            {!isPanForm && (
              <Field label="Type">
                <select disabled={Boolean(editing)} value={form.registration_type} onChange={(event) => changeRegistrationType(event.target.value as RegistrationType)} className={inputClass}>
                  {registrationOptions.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
                </select>
              </Field>
            )}
            <Field label={activeConfig.nameLabel}>
              <input value={form.display_name} onChange={(event) => setForm((prev) => ({ ...prev, display_name: event.target.value }))} className={inputClass} />
            </Field>
            <Field label={activeConfig.numberLabel}>
              <input disabled={isPanForm} value={form.registration_number} onChange={(event) => setForm((prev) => ({ ...prev, registration_number: event.target.value.toUpperCase() }))} className={`${inputClass} disabled:bg-slate-50 disabled:text-slate-500`} />
            </Field>
            {activeConfig.authorityLabel && !isPanForm && <Field label={activeConfig.authorityLabel}><input value={form.issuing_authority} onChange={(event) => setForm((prev) => ({ ...prev, issuing_authority: event.target.value }))} className={inputClass} /></Field>}
            {activeConfig.loginLabel && <Field label={activeConfig.loginLabel}><input value={form.login_id} onChange={(event) => setForm((prev) => ({ ...prev, login_id: event.target.value }))} className={inputClass} /></Field>}
            {!isPanForm && (
              <Field label={activeConfig.effectiveLabel || "Effective Date"}>
                <input type="date" value={form.effective_date} onChange={(event) => setForm((prev) => ({ ...prev, effective_date: event.target.value }))} className={inputClass} />
              </Field>
            )}
            {activeConfig.expiryLabel && <Field label={activeConfig.expiryLabel}><input type="date" value={form.expiry_date} onChange={(event) => setForm((prev) => ({ ...prev, expiry_date: event.target.value }))} className={inputClass} /></Field>}
            <label className="mt-6 flex items-center gap-2 text-xs text-slate-700">
              <input type="checkbox" checked={form.is_active} onChange={(event) => setForm((prev) => ({ ...prev, is_active: event.target.checked }))} />
              Active
            </label>

            {isPanForm && (
              <div className="sm:col-span-2">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs font-semibold text-slate-900">PAN Details</p>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    {panEntityTypeOptions.length > 1 ? (
                      <Field label="Entity Type *">
                        <select value={selectedPanEntityType} onChange={(event) => updateExtraDetail("pan_entity_type", event.target.value)} className={inputClass}>
                          <option value="">Select</option>
                          {panEntityTypeOptions.map((option) => <option key={option} value={option}>{option}</option>)}
                        </select>
                      </Field>
                    ) : (
                      <Field label="Entity Type">
                        <input disabled value={selectedPanEntityType || "-"} className={`${inputClass} disabled:bg-white disabled:text-slate-700`} />
                      </Field>
                    )}
                    {panCategory && (
                      <Field label={panCategory.identityLabel}>
                        <input type={panCategory.identityField === "date_of_birth_or_incorporation" ? "date" : "text"} value={form.extra_details[panCategory.identityField] || ""} onChange={(event) => updateExtraDetail(panCategory.identityField, event.target.value)} className={inputClass} />
                      </Field>
                    )}
                    <Field label="PAN Status">
                      <select value={form.extra_details.pan_status || ""} onChange={(event) => updateExtraDetail("pan_status", event.target.value)} className={inputClass}>
                        <option value="">Select</option>
                        {PAN_STATUS_OPTIONS.map((option) => <option key={option} value={option}>{option}</option>)}
                      </select>
                    </Field>
                    <Field label="PAN Effective From">
                      <input type="date" value={form.effective_date} onChange={(event) => setForm((prev) => ({ ...prev, effective_date: event.target.value }))} className={inputClass} />
                    </Field>
                    <div className="sm:col-span-2">
                      <button type="button" onClick={() => setShowPanIncomeTax((prev) => !prev)} className="inline-flex h-9 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                        <FileText className="h-3.5 w-3.5" />
                        {showPanIncomeTax ? "Hide Income Tax" : "Income Tax"}
                      </button>
                    </div>
                    {showPanIncomeTax && (
                      <div className="sm:col-span-2 rounded-lg border border-slate-200 bg-white p-3">
                        <p className="text-xs font-semibold text-slate-900">Income Tax</p>
                        <div className="mt-3 grid gap-3 sm:grid-cols-2">
                          <Field label="Income Tax Login ID">
                            <input disabled value={form.extra_details.income_tax_login_id || form.registration_number || ""} className={`${inputClass} disabled:bg-slate-50 disabled:text-slate-500`} />
                          </Field>
                          <Field label="Income Tax Login Password">
                            <input type="password" autoComplete="new-password" value={form.extra_details.income_tax_password || ""} onChange={(event) => updateExtraDetail("income_tax_password", event.target.value)} className={inputClass} />
                          </Field>
                          <Field label="AO Code">
                            <input value={form.extra_details.income_tax_ao_code || ""} onChange={(event) => updateExtraDetail("income_tax_ao_code", event.target.value)} className={inputClass} />
                          </Field>
                          <Field label="Ward / Circle">
                            <input value={form.extra_details.income_tax_ward_circle || ""} onChange={(event) => updateExtraDetail("income_tax_ward_circle", event.target.value)} className={inputClass} />
                          </Field>
                        </div>
                      </div>
                    )}
                    <div className="sm:col-span-2">
                      <label className="inline-flex h-9 cursor-pointer items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                        <Upload className="h-3.5 w-3.5" />
                        Attach PAN
                        <input type="file" accept=".pdf,.jpg,.jpeg,.png" multiple onChange={addPanAttachment} className="hidden" />
                      </label>
                      {form.attachments.length > 0 && (
                        <div className="mt-2 space-y-2">
                          {form.attachments.map((attachment, index) => (
                            <div key={`${attachment.name}-${index}`} className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs">
                              <span className="min-w-0 truncate text-slate-700">{attachment.name}{attachment.size ? <span className="ml-2 text-slate-400">{formatAttachmentSize(attachment.size)}</span> : null}</span>
                              <span className="flex shrink-0 items-center gap-1">
                                {attachment.data_url && (
                                  <button type="button" onClick={() => window.open(attachment.data_url, "_blank", "noopener,noreferrer")} className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50" title="Open attachment">
                                    <FileText className="h-3.5 w-3.5" />
                                  </button>
                                )}
                                <button type="button" onClick={() => removeAttachment(index)} className="rounded-md border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50" title="Remove attachment">
                                  <Trash2 className="h-3.5 w-3.5" />
                                </button>
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeConfig.detailFields.length > 0 && (
              <div className="sm:col-span-2">
                <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <p className="text-xs font-semibold text-slate-900">Type Specific Details</p>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    {activeConfig.detailFields.map((field) => (
                      <Field key={field.key} label={field.label}>
                        {field.type === "textarea" ? (
                          <textarea value={form.extra_details[field.key] || ""} onChange={(event) => updateExtraDetail(field.key, event.target.value)} className={textAreaClass} />
                        ) : field.type === "select" ? (
                          <select value={form.extra_details[field.key] || ""} onChange={(event) => updateExtraDetail(field.key, event.target.value)} className={inputClass}>
                            <option value="">Select</option>
                            {(field.options || []).map((option) => <option key={option} value={option}>{option}</option>)}
                          </select>
                        ) : (
                          <input type={field.type === "date" ? "date" : "text"} value={form.extra_details[field.key] || ""} onChange={(event) => updateExtraDetail(field.key, event.target.value)} className={inputClass} />
                        )}
                      </Field>
                    ))}
                  </div>
                </div>
              </div>
            )}
            {!isPanForm && (
              <div className="sm:col-span-2">
                <Field label="Remarks">
                  <textarea value={form.remarks} onChange={(event) => setForm((prev) => ({ ...prev, remarks: event.target.value }))} className={textAreaClass} />
                </Field>
              </div>
            )}
          </div>
          <ModalActions saving={saving} onCancel={() => setShowEditor(false)} onSave={save} saveLabel={panAmendmentChanges.length ? "Amend" : "Save"} />
        </Modal>
      )}

      {pendingAmendment && (
        <Modal title="Capture Amendment" onClose={() => setPendingAmendment(null)}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Effective From *">
              <input type="date" value={pendingAmendment.from_date} onChange={(event) => setPendingAmendment((prev) => prev ? { ...prev, from_date: event.target.value } : prev)} className={inputClass} />
            </Field>
            <Field label="Effective To">
              <input type="date" value={pendingAmendment.to_date} onChange={(event) => setPendingAmendment((prev) => prev ? { ...prev, to_date: event.target.value } : prev)} className={inputClass} />
            </Field>
          </div>
          <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200">
            <table className="w-full min-w-[620px] text-xs">
              <thead className="bg-slate-50 text-slate-600">
                <tr>
                  <th className="px-3 py-2 text-left font-semibold">Field</th>
                  <th className="px-3 py-2 text-left font-semibold">Before</th>
                  <th className="px-3 py-2 text-left font-semibold">After</th>
                </tr>
              </thead>
              <tbody>
                {pendingAmendment.changes.map((change) => (
                  <tr key={change.field} className="border-t border-slate-100">
                    <td className="px-3 py-2 font-medium text-slate-700">{change.label}</td>
                    <td className="px-3 py-2 text-slate-600">{change.previous_value || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{change.new_value || "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <ModalActions saving={saving} onCancel={() => setPendingAmendment(null)} onSave={confirmAmendment} saveLabel="Save Amendment" />
        </Modal>
      )}

      {viewingAmendments && <AmendmentHistoryModal row={viewingAmendments} onClose={() => setViewingAmendments(null)} />}
    </>
  );
}

function RegistrationTable({
  registrationType,
  rows,
  loading,
  onEdit,
  onRemove,
  onViewAmendments,
}: {
  registrationType?: RegistrationType | "";
  rows: Registration[];
  loading: boolean;
  onEdit: (row: Registration) => void;
  onRemove: (row: Registration) => void;
  onViewAmendments: (row: Registration) => void;
}) {
  const isPanTable = registrationType === "pan";
  const columnCount = isPanTable ? 8 : 11;

  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200">
      <table className={`${isPanTable ? "min-w-[900px]" : "min-w-[1200px]"} w-full text-xs`}>
        <thead className="bg-slate-50 text-slate-600">
          {isPanTable ? (
            <tr>
              <th className="px-3 py-2 text-left font-semibold">Name</th>
              <th className="px-3 py-2 text-left font-semibold">Type</th>
              <th className="px-3 py-2 text-left font-semibold">Status</th>
              <th className="px-3 py-2 text-left font-semibold">Incorporation</th>
              <th className="px-3 py-2 text-left font-semibold">Effective</th>
              <th className="px-3 py-2 text-left font-semibold">Amendments</th>
              <th className="px-3 py-2 text-left font-semibold">Missing</th>
              <th className="px-3 py-2 text-right font-semibold">Actions</th>
            </tr>
          ) : (
            <tr>
              <th className="px-3 py-2 text-left font-semibold">Type</th>
              <th className="px-3 py-2 text-left font-semibold">Name</th>
              <th className="px-3 py-2 text-left font-semibold">Number</th>
              <th className="px-3 py-2 text-left font-semibold">Authority</th>
              <th className="px-3 py-2 text-left font-semibold">Key Details</th>
              <th className="px-3 py-2 text-left font-semibold">Effective</th>
              <th className="px-3 py-2 text-left font-semibold">Valid Till</th>
              <th className="px-3 py-2 text-left font-semibold">Amendments</th>
              <th className="px-3 py-2 text-left font-semibold">Status</th>
              <th className="px-3 py-2 text-left font-semibold">Missing</th>
              <th className="px-3 py-2 text-right font-semibold">Actions</th>
            </tr>
          )}
        </thead>
        <tbody>
          {loading ? (
            <tr><td colSpan={columnCount} className="px-3 py-6 text-center text-slate-500">Loading...</td></tr>
          ) : rows.length === 0 ? (
            <tr><td colSpan={columnCount} className="px-3 py-6 text-center text-slate-500">No registrations.</td></tr>
          ) : (
            rows.map((row) => {
              const rowConfig = REGISTRATION_CONFIG_BY_TYPE[row.registration_type];
              const amendmentCount = registrationAmendmentCount(row);
              const amendmentCell = amendmentCount ? (
                <button type="button" onClick={() => onViewAmendments(row)} className="rounded-md border border-slate-200 px-2 py-1 text-[11px] font-semibold text-primary-700 hover:bg-slate-50">
                  {amendmentCount} captured
                </button>
              ) : "-";
              const actionsCell = (
                <div className="flex justify-end gap-1">
                  <button onClick={() => onEdit(row)} className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50" title="Edit">
                    <Edit2 className="h-3.5 w-3.5" />
                  </button>
                  <button onClick={() => onRemove(row)} className="rounded-md border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50" title="Deactivate">
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
              if (isPanTable) {
                const details = readRegistrationDetails(row);
                const panStatus = String(details.pan_status || "").trim();
                const incorporationDate = String(details.date_of_birth_or_incorporation || "").trim();
                return (
                  <tr key={row.id} className="border-t border-slate-100">
                    <td className="px-3 py-2 font-medium text-slate-800">{row.display_name || "-"}</td>
                    <td className="px-3 py-2 text-slate-700">{getPanEntityType(details, row.registration_number) || "-"}</td>
                    <td className="px-3 py-2">{panStatus ? <StatusBadge value={panStatus} /> : "-"}</td>
                    <td className="px-3 py-2 text-slate-700">{formatDate(incorporationDate)}</td>
                    <td className="px-3 py-2 text-slate-700">{formatDate(row.effective_date)}</td>
                    <td className="px-3 py-2 text-slate-600">{amendmentCell}</td>
                    <td className="px-3 py-2 text-slate-600">{row.missing_fields.length ? row.missing_fields.join(", ") : "-"}</td>
                    <td className="px-3 py-2">{actionsCell}</td>
                  </tr>
                );
              }
              return (
                <tr key={row.id} className="border-t border-slate-100">
                  <td className="px-3 py-2 font-medium text-slate-800">{rowConfig.label}</td>
                  <td className="px-3 py-2 text-slate-700">{row.display_name || "-"}</td>
                  <td className="px-3 py-2 text-slate-700">{row.registration_number || "-"}</td>
                  <td className="px-3 py-2 text-slate-700">{row.issuing_authority || "-"}</td>
                  <td className="max-w-[260px] px-3 py-2 text-slate-600">{registrationDetailSummary(row)}</td>
                  <td className="px-3 py-2 text-slate-700">{formatDate(row.effective_date)}</td>
                  <td className="px-3 py-2 text-slate-700">{formatDate(row.expiry_date)}</td>
                  <td className="px-3 py-2 text-slate-600">{amendmentCell}</td>
                  <td className="px-3 py-2"><StatusBadge value={row.status} /></td>
                  <td className="px-3 py-2 text-slate-600">{row.missing_fields.length ? row.missing_fields.join(", ") : "-"}</td>
                  <td className="px-3 py-2">{actionsCell}</td>
                </tr>
              );
            })
          )}
        </tbody>
      </table>
    </div>
  );
}

function emptyPartyForm(source = "manual"): PartyForm {
  return {
    legal_name: "",
    trade_name: "",
    gstin: "",
    pan: "",
    tan: "",
    state: "",
    address: "",
    email: "",
    mobile: "",
    contact_person: "",
    is_non_party: false,
    is_non_gst: false,
    msme_status: "",
    tds_applicable: false,
    gst_status: "",
    bank_name: "",
    bank_account_number: "",
    bank_ifsc: "",
    payment_terms: "",
    credit_terms: "",
    source,
    source_reference: "",
    last_transaction_date: "",
    is_active: true,
    remarks: "",
  };
}

export function KycVendorsPage() {
  return (
    <EntityGate title="Vendors" icon={Store}>
      {(entity) => <PartiesContent entity={entity} partyType="vendor" />}
    </EntityGate>
  );
}

export function KycCustomersPage() {
  return (
    <EntityGate title="Customers" icon={Building2}>
      {(entity) => <PartiesContent entity={entity} partyType="customer" />}
    </EntityGate>
  );
}

function PartiesContent({ entity, partyType }: { entity: KycEntity; partyType: PartyType }) {
  const toast = useToast();
  const [rows, setRows] = useState<Party[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [editing, setEditing] = useState<Party | null>(null);
  const [showEditor, setShowEditor] = useState(false);
  const [form, setForm] = useState<PartyForm>(emptyPartyForm());
  const [saving, setSaving] = useState(false);
  const label = partyType === "vendor" ? "Vendor" : "Customer";

  async function loadRows() {
    setLoading(true);
    try {
      const response = await api.get<Party[]>("/kyc/parties", { params: { entity_id: entity.id, party_type: partyType, search: search.trim() || undefined } });
      setRows(response.data || []);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadRows();
  }, [entity.id, partyType]);

  function openCreate(source = "manual") {
    setEditing(null);
    setForm(emptyPartyForm(source));
    setShowEditor(true);
  }

  function openEdit(row: Party) {
    setEditing(row);
    setForm({
      legal_name: row.legal_name || "",
      trade_name: row.trade_name || "",
      gstin: row.gstin || "",
      pan: row.pan || "",
      tan: row.tan || "",
      state: row.state || "",
      address: row.address || "",
      email: row.email || "",
      mobile: row.mobile || "",
      contact_person: row.contact_person || "",
      is_non_party: row.is_non_party,
      is_non_gst: row.is_non_gst,
      msme_status: row.msme_status || "",
      tds_applicable: row.tds_applicable,
      gst_status: row.gst_status || "",
      bank_name: row.bank_name || "",
      bank_account_number: row.bank_account_number || "",
      bank_ifsc: row.bank_ifsc || "",
      payment_terms: row.payment_terms || "",
      credit_terms: row.credit_terms || "",
      source: row.source || "manual",
      source_reference: row.source_reference || "",
      last_transaction_date: row.last_transaction_date || "",
      is_active: row.is_active,
      remarks: row.remarks || "",
    });
    setShowEditor(true);
  }

  async function save() {
    const isNonParty = Boolean(form.is_non_party);
    const isNonGst = Boolean(form.is_non_gst);
    const hideGstin = isNonParty || isNonGst;
    setSaving(true);
    try {
      const payload = {
        ...form,
        entity_id: entity.id,
        party_type: partyType,
        legal_name: form.legal_name.trim(),
        trade_name: nullable(form.trade_name),
        gstin: hideGstin ? null : nullable(form.gstin.toUpperCase()),
        pan: isNonParty ? null : nullable(form.pan.toUpperCase()),
        tan: isNonParty ? null : nullable(form.tan.toUpperCase()),
        state: isNonParty ? null : nullable(form.state),
        address: nullable(form.address),
        email: nullable(form.email),
        mobile: nullable(form.mobile),
        contact_person: nullable(form.contact_person),
        msme_status: nullable(form.msme_status),
        gst_status: nullable(form.gst_status),
        bank_name: nullable(form.bank_name),
        bank_account_number: nullable(form.bank_account_number),
        bank_ifsc: nullable(form.bank_ifsc.toUpperCase()),
        payment_terms: nullable(form.payment_terms),
        credit_terms: nullable(form.credit_terms),
        source_reference: nullable(form.source_reference),
        last_transaction_date: nullable(form.last_transaction_date),
        remarks: nullable(form.remarks),
      };
      if (editing) await api.put(`/kyc/parties/${editing.id}`, payload);
      else await api.post("/kyc/parties", payload);
      setShowEditor(false);
      toast.success(`${label} saved.`);
      await loadRows();
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || `Failed to save ${label.toLowerCase()}.`);
    } finally {
      setSaving(false);
    }
  }

  async function remove(row: Party) {
    if (!window.confirm(`Deactivate this ${label.toLowerCase()}?`)) return;
    try {
      await api.delete(`/kyc/parties/${row.id}`);
      toast.success(`${label} deactivated.`);
      await loadRows();
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || `Failed to deactivate ${label.toLowerCase()}.`);
    }
  }

  const formIsNonParty = Boolean(form.is_non_party);
  const formIsNonGst = Boolean(form.is_non_gst);
  const hideGstinField = formIsNonParty || formIsNonGst;
  const showNonPartyOptionalFields = !formIsNonParty;
  const setNonParty = (checked: boolean) => {
    setForm((prev) => ({
      ...prev,
      is_non_party: checked,
      gstin: checked ? "" : prev.gstin,
      pan: checked ? "" : prev.pan,
      tan: checked ? "" : prev.tan,
      state: checked ? "" : prev.state,
    }));
  };
  const setNonGst = (checked: boolean) => {
    setForm((prev) => ({
      ...prev,
      is_non_gst: checked,
      gstin: checked ? "" : prev.gstin,
    }));
  };

  return (
    <>
      <section className="rounded-lg border border-slate-200 bg-white p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-slate-900">{label}s</p>
            <p className="text-xs text-slate-500">{entity.display_name}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-3.5 w-3.5 text-slate-400" />
              <input value={search} onChange={(event) => setSearch(event.target.value)} className={`${inputClass} pl-9`} placeholder={`Search ${label.toLowerCase()}s`} />
            </div>
            <button onClick={loadRows} className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50">
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh
            </button>
            <button onClick={() => openCreate("manual")} className="inline-flex h-9 items-center gap-1 rounded-lg bg-primary-600 px-3 text-xs font-semibold text-white hover:bg-primary-700">
              <Plus className="h-3.5 w-3.5" />
              Add {label}
            </button>
          </div>
        </div>
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="min-w-[1150px] w-full text-xs">
            <thead className="bg-slate-50 text-slate-600">
              <tr>
                <th className="px-3 py-2 text-left font-semibold">Legal Name</th>
                <th className="px-3 py-2 text-left font-semibold">Trade Name</th>
                <th className="px-3 py-2 text-left font-semibold">GSTIN</th>
                <th className="px-3 py-2 text-left font-semibold">PAN</th>
                <th className="px-3 py-2 text-left font-semibold">Contact</th>
                <th className="px-3 py-2 text-left font-semibold">KYC</th>
                <th className="px-3 py-2 text-left font-semibold">Missing</th>
                <th className="px-3 py-2 text-right font-semibold">Actions</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr><td colSpan={8} className="px-3 py-6 text-center text-slate-500">Loading...</td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={8} className="px-3 py-6 text-center text-slate-500">No rows.</td></tr>
              ) : rows.map((row) => (
                <tr key={row.id} className="border-t border-slate-100">
                  <td className="px-3 py-2">
                    <p className="font-medium text-slate-800">{row.legal_name}</p>
                    <div className="mt-1 flex flex-wrap gap-1">
                      {row.is_non_party ? <span className="rounded-full border border-sky-200 bg-sky-50 px-1.5 py-0.5 text-[11px] font-semibold text-sky-700">Non-party</span> : null}
                      {row.is_non_gst ? <span className="rounded-full border border-emerald-200 bg-emerald-50 px-1.5 py-0.5 text-[11px] font-semibold text-emerald-700">Non GST</span> : null}
                    </div>
                  </td>
                  <td className="px-3 py-2 text-slate-700">{row.trade_name || "-"}</td>
                  <td className="px-3 py-2 text-slate-700">{row.is_non_party || row.is_non_gst ? "-" : row.gstin || "-"}</td>
                  <td className="px-3 py-2 text-slate-700">{row.is_non_party ? "-" : row.pan || "-"}</td>
                  <td className="px-3 py-2 text-slate-600">{row.contact_person || row.email || row.mobile || "-"}</td>
                  <td className="px-3 py-2"><StatusBadge value={row.kyc_status} /></td>
                  <td className="px-3 py-2 text-slate-600">{row.missing_fields.length ? row.missing_fields.join(", ") : "-"}</td>
                  <td className="px-3 py-2">
                    <div className="flex justify-end gap-1">
                      <button onClick={() => openEdit(row)} className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50" title="Edit"><Edit2 className="h-3.5 w-3.5" /></button>
                      <button onClick={() => remove(row)} className="rounded-md border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50" title="Deactivate"><Trash2 className="h-3.5 w-3.5" /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {showEditor && (
        <Modal title={editing ? `Edit ${label}` : `Add ${label}`} onClose={() => setShowEditor(false)}>
          <div className="grid gap-3 md:grid-cols-3">
            <Field label="Legal Name"><input value={form.legal_name} onChange={(event) => setForm((prev) => ({ ...prev, legal_name: event.target.value }))} className={inputClass} /></Field>
            <Field label="Trade Name"><input value={form.trade_name} onChange={(event) => setForm((prev) => ({ ...prev, trade_name: event.target.value }))} className={inputClass} /></Field>
            <label className="mt-6 flex items-center gap-2 text-xs text-slate-700"><input type="checkbox" checked={form.is_non_party} onChange={(event) => setNonParty(event.target.checked)} /> Non-party</label>
            <label className="mt-6 flex items-center gap-2 text-xs text-slate-700"><input type="checkbox" checked={form.is_non_gst} onChange={(event) => setNonGst(event.target.checked)} /> Non GST</label>
            {showNonPartyOptionalFields ? (
              <>
                <Field label="State"><input value={form.state} onChange={(event) => setForm((prev) => ({ ...prev, state: event.target.value }))} className={inputClass} /></Field>
                {!hideGstinField ? (
                  <Field label="GSTIN"><input value={form.gstin} onChange={(event) => setForm((prev) => ({ ...prev, gstin: event.target.value.toUpperCase() }))} className={inputClass} /></Field>
                ) : null}
                <Field label="PAN"><input value={form.pan} onChange={(event) => setForm((prev) => ({ ...prev, pan: event.target.value.toUpperCase() }))} className={inputClass} /></Field>
                <Field label="TAN"><input value={form.tan} onChange={(event) => setForm((prev) => ({ ...prev, tan: event.target.value.toUpperCase() }))} className={inputClass} /></Field>
                <Field label="Contact Person"><input value={form.contact_person} onChange={(event) => setForm((prev) => ({ ...prev, contact_person: event.target.value }))} className={inputClass} /></Field>
                <Field label="Email"><input value={form.email} onChange={(event) => setForm((prev) => ({ ...prev, email: event.target.value }))} className={inputClass} /></Field>
                <Field label="Mobile"><input value={form.mobile} onChange={(event) => setForm((prev) => ({ ...prev, mobile: event.target.value }))} className={inputClass} /></Field>
                <Field label="MSME Status"><input value={form.msme_status} onChange={(event) => setForm((prev) => ({ ...prev, msme_status: event.target.value }))} className={inputClass} /></Field>
                <Field label="GST Status"><input value={form.gst_status} onChange={(event) => setForm((prev) => ({ ...prev, gst_status: event.target.value }))} className={inputClass} /></Field>
                <Field label={partyType === "vendor" ? "Payment Terms" : "Credit Terms"}>
                  <input value={partyType === "vendor" ? form.payment_terms : form.credit_terms} onChange={(event) => setForm((prev) => partyType === "vendor" ? { ...prev, payment_terms: event.target.value } : { ...prev, credit_terms: event.target.value })} className={inputClass} />
                </Field>
                <Field label="Bank Name"><input value={form.bank_name} onChange={(event) => setForm((prev) => ({ ...prev, bank_name: event.target.value }))} className={inputClass} /></Field>
                <Field label="Bank Account"><input value={form.bank_account_number} onChange={(event) => setForm((prev) => ({ ...prev, bank_account_number: event.target.value }))} className={inputClass} /></Field>
                <Field label="IFSC"><input value={form.bank_ifsc} onChange={(event) => setForm((prev) => ({ ...prev, bank_ifsc: event.target.value.toUpperCase() }))} className={inputClass} /></Field>
                <label className="mt-6 flex items-center gap-2 text-xs text-slate-700"><input type="checkbox" checked={form.tds_applicable} onChange={(event) => setForm((prev) => ({ ...prev, tds_applicable: event.target.checked }))} /> TDS Applicable</label>
              </>
            ) : null}
            <label className="mt-6 flex items-center gap-2 text-xs text-slate-700"><input type="checkbox" checked={form.is_active} onChange={(event) => setForm((prev) => ({ ...prev, is_active: event.target.checked }))} /> Active</label>
            {showNonPartyOptionalFields ? (
              <div className="md:col-span-3"><Field label="Address"><textarea value={form.address} onChange={(event) => setForm((prev) => ({ ...prev, address: event.target.value }))} className={textAreaClass} /></Field></div>
            ) : null}
            <div className="md:col-span-3"><Field label="Remarks"><textarea value={form.remarks} onChange={(event) => setForm((prev) => ({ ...prev, remarks: event.target.value }))} className={textAreaClass} /></Field></div>
          </div>
          <ModalActions saving={saving} onCancel={() => setShowEditor(false)} onSave={save} />
        </Modal>
      )}
    </>
  );
}

function emptyContactForm(type: ContactRow["contact_type"] = "other"): ContactForm {
  return { contact_type: type, linked_party_id: "", linked_user_id: "", name: "", designation: "", department: "", mobile: "", email: "", is_active: true, remarks: "" };
}

export function KycContactsPage() {
  return (
    <EntityGate title="Contacts" icon={Contact}>
      {(entity) => <ContactsContent entity={entity} />}
    </EntityGate>
  );
}

function ContactsContent({ entity }: { entity: KycEntity }) {
  const toast = useToast();
  const [rows, setRows] = useState<ContactRow[]>([]);
  const [parties, setParties] = useState<Party[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<ContactRow | null>(null);
  const [showEditor, setShowEditor] = useState(false);
  const [form, setForm] = useState<ContactForm>(emptyContactForm());
  const [saving, setSaving] = useState(false);

  async function loadRows() {
    setLoading(true);
    try {
      const [contacts, vendors, customers] = await Promise.all([
        api.get<ContactRow[]>("/kyc/contacts", { params: { entity_id: entity.id } }),
        api.get<Party[]>("/kyc/parties", { params: { entity_id: entity.id, party_type: "vendor" } }),
        api.get<Party[]>("/kyc/parties", { params: { entity_id: entity.id, party_type: "customer" } }),
      ]);
      setRows(contacts.data || []);
      setParties([...(vendors.data || []), ...(customers.data || [])]);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadRows();
  }, [entity.id]);

  function openCreate(type: ContactRow["contact_type"] = "other") {
    setEditing(null);
    setForm(emptyContactForm(type));
    setShowEditor(true);
  }

  function openEdit(row: ContactRow) {
    setEditing(row);
    setForm({
      contact_type: row.contact_type,
      linked_party_id: row.linked_party_id ? String(row.linked_party_id) : "",
      linked_user_id: row.linked_user_id ? String(row.linked_user_id) : "",
      name: row.name || "",
      designation: row.designation || "",
      department: row.department || "",
      mobile: row.mobile || "",
      email: row.email || "",
      is_active: row.is_active,
      remarks: row.remarks || "",
    });
    setShowEditor(true);
  }

  async function save() {
    setSaving(true);
    try {
      const payload = {
        ...form,
        entity_id: entity.id,
        linked_party_id: form.linked_party_id ? Number(form.linked_party_id) : null,
        linked_user_id: form.linked_user_id ? Number(form.linked_user_id) : null,
        designation: nullable(form.designation),
        department: nullable(form.department),
        mobile: nullable(form.mobile),
        email: nullable(form.email),
        remarks: nullable(form.remarks),
      };
      if (editing) await api.put(`/kyc/contacts/${editing.id}`, payload);
      else await api.post("/kyc/contacts", payload);
      setShowEditor(false);
      toast.success("Contact saved.");
      await loadRows();
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || "Failed to save contact.");
    } finally {
      setSaving(false);
    }
  }

  async function remove(row: ContactRow) {
    if (!window.confirm("Deactivate this contact?")) return;
    try {
      await api.delete(`/kyc/contacts/${row.id}`);
      toast.success("Contact deactivated.");
      await loadRows();
    } catch (err: any) {
      toast.error(err?.response?.data?.detail || "Failed to deactivate contact.");
    }
  }

  return (
    <>
      <section className="rounded-lg border border-slate-200 bg-white p-4">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div><p className="text-sm font-semibold text-slate-900">Contacts</p><p className="text-xs text-slate-500">{entity.display_name}</p></div>
          <div className="flex flex-wrap items-center gap-2">
            <button onClick={() => openCreate("vendor")} className="h-9 rounded-lg border border-slate-200 px-3 text-xs text-slate-700 hover:bg-slate-50">Vendor</button>
            <button onClick={() => openCreate("customer")} className="h-9 rounded-lg border border-slate-200 px-3 text-xs text-slate-700 hover:bg-slate-50">Customer</button>
            <button onClick={() => openCreate("internal")} className="h-9 rounded-lg border border-slate-200 px-3 text-xs text-slate-700 hover:bg-slate-50">Internal</button>
            <button onClick={() => openCreate("other")} className="h-9 rounded-lg bg-primary-600 px-3 text-xs font-semibold text-white hover:bg-primary-700">Add</button>
          </div>
        </div>
        <div className="overflow-x-auto rounded-lg border border-slate-200">
          <table className="min-w-[900px] w-full text-xs">
            <thead className="bg-slate-50 text-slate-600"><tr><th className="px-3 py-2 text-left font-semibold">Type</th><th className="px-3 py-2 text-left font-semibold">Name</th><th className="px-3 py-2 text-left font-semibold">Linked Party</th><th className="px-3 py-2 text-left font-semibold">Designation</th><th className="px-3 py-2 text-left font-semibold">Email</th><th className="px-3 py-2 text-left font-semibold">Mobile</th><th className="px-3 py-2 text-right font-semibold">Actions</th></tr></thead>
            <tbody>
              {loading ? <tr><td colSpan={7} className="px-3 py-6 text-center text-slate-500">Loading...</td></tr> : rows.length === 0 ? <tr><td colSpan={7} className="px-3 py-6 text-center text-slate-500">No contacts.</td></tr> : rows.map((row) => (
                <tr key={row.id} className="border-t border-slate-100">
                  <td className="px-3 py-2 text-slate-700">{normalizeLabel(row.contact_type)}</td>
                  <td className="px-3 py-2 font-medium text-slate-800">{row.name}</td>
                  <td className="px-3 py-2 text-slate-700">{row.linked_party_name || "-"}</td>
                  <td className="px-3 py-2 text-slate-700">{row.designation || "-"}</td>
                  <td className="px-3 py-2 text-slate-700">{row.email || "-"}</td>
                  <td className="px-3 py-2 text-slate-700">{row.mobile || "-"}</td>
                  <td className="px-3 py-2"><div className="flex justify-end gap-1"><button onClick={() => openEdit(row)} className="rounded-md border border-slate-200 p-1.5 text-slate-600 hover:bg-slate-50"><Edit2 className="h-3.5 w-3.5" /></button><button onClick={() => remove(row)} className="rounded-md border border-rose-200 p-1.5 text-rose-600 hover:bg-rose-50"><Trash2 className="h-3.5 w-3.5" /></button></div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      {showEditor && (
        <Modal title={editing ? "Edit Contact" : "Add Contact"} onClose={() => setShowEditor(false)}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Type">
              <select value={form.contact_type} onChange={(event) => setForm((prev) => ({ ...prev, contact_type: event.target.value as ContactRow["contact_type"], linked_party_id: "" }))} className={inputClass}>
                {["vendor", "customer", "internal", "other"].map((type) => <option key={type} value={type}>{normalizeLabel(type)}</option>)}
              </select>
            </Field>
            {(form.contact_type === "vendor" || form.contact_type === "customer") && (
              <Field label="Linked Party">
                <select value={form.linked_party_id} onChange={(event) => setForm((prev) => ({ ...prev, linked_party_id: event.target.value }))} className={inputClass}>
                  <option value="">Select</option>
                  {parties.filter((party) => party.party_type === form.contact_type).map((party) => <option key={party.id} value={party.id}>{party.legal_name}</option>)}
                </select>
              </Field>
            )}
            <Field label="Name"><input value={form.name} onChange={(event) => setForm((prev) => ({ ...prev, name: event.target.value }))} className={inputClass} /></Field>
            <Field label="Designation"><input value={form.designation} onChange={(event) => setForm((prev) => ({ ...prev, designation: event.target.value }))} className={inputClass} /></Field>
            <Field label="Department"><input value={form.department} onChange={(event) => setForm((prev) => ({ ...prev, department: event.target.value }))} className={inputClass} /></Field>
            <Field label="Email"><input value={form.email} onChange={(event) => setForm((prev) => ({ ...prev, email: event.target.value }))} className={inputClass} /></Field>
            <Field label="Mobile"><input value={form.mobile} onChange={(event) => setForm((prev) => ({ ...prev, mobile: event.target.value }))} className={inputClass} /></Field>
            <label className="mt-6 flex items-center gap-2 text-xs text-slate-700"><input type="checkbox" checked={form.is_active} onChange={(event) => setForm((prev) => ({ ...prev, is_active: event.target.checked }))} /> Active</label>
            <div className="sm:col-span-2"><Field label="Remarks"><textarea value={form.remarks} onChange={(event) => setForm((prev) => ({ ...prev, remarks: event.target.value }))} className={textAreaClass} /></Field></div>
          </div>
          <ModalActions saving={saving} onCancel={() => setShowEditor(false)} onSave={save} />
        </Modal>
      )}
    </>
  );
}

export function KycTeamPage() {
  return (
    <EntityGate title="Team" icon={UsersRound}>
      {(entity) => <TeamContent entity={entity} />}
    </EntityGate>
  );
}

function TeamContent({ entity }: { entity: KycEntity }) {
  const [rows, setRows] = useState<TeamMember[]>([]);
  const [loading, setLoading] = useState(true);

  async function loadRows() {
    setLoading(true);
    try {
      const response = await api.get<TeamMember[]>("/kyc/team", { params: { entity_id: entity.id } });
      setRows(response.data || []);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadRows();
  }, [entity.id]);

  return (
    <section className="rounded-lg border border-slate-200 bg-white p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <div><p className="text-sm font-semibold text-slate-900">Team Access</p><p className="text-xs text-slate-500">{entity.display_name}</p></div>
        <button onClick={loadRows} className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-200 px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50"><RefreshCw className="h-3.5 w-3.5" />Refresh</button>
      </div>
      <div className="overflow-x-auto rounded-lg border border-slate-200">
        <table className="min-w-[760px] w-full text-xs">
          <thead className="bg-slate-50 text-slate-600"><tr><th className="px-3 py-2 text-left font-semibold">Name</th><th className="px-3 py-2 text-left font-semibold">Email</th><th className="px-3 py-2 text-left font-semibold">Role</th><th className="px-3 py-2 text-left font-semibold">Access</th><th className="px-3 py-2 text-left font-semibold">Status</th><th className="px-3 py-2 text-left font-semibold">Last Login</th></tr></thead>
          <tbody>
            {loading ? <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-500">Loading...</td></tr> : rows.length === 0 ? <tr><td colSpan={6} className="px-3 py-6 text-center text-slate-500">No team members.</td></tr> : rows.map((row, index) => (
              <tr key={`${row.user_id || "user"}-${index}`} className="border-t border-slate-100">
                <td className="px-3 py-2 font-medium text-slate-800">{row.name}</td>
                <td className="px-3 py-2 text-slate-700">{row.email}</td>
                <td className="px-3 py-2 text-slate-700">{row.role}</td>
                <td className="px-3 py-2 text-slate-700">{row.access_level}</td>
                <td className="px-3 py-2"><StatusBadge value={row.status} /></td>
                <td className="px-3 py-2 text-slate-700">{formatDate(row.last_login_at)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
