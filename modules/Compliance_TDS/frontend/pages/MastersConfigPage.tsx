import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { PageCard, StatusPill } from "../components/Ui";
import { tdsApi } from "../lib/api";

type Area = "deductor" | "vendor" | "deductee" | "lower_deduction" | "exclusion" | "no_deduction" | "applicability" | "person" | "keyword";

type RecordRow = {
  id?: number;
  record_key: string;
  status: string;
  payload: Record<string, any>;
};

type MasterArea = Parameters<typeof tdsApi.listMaster>[0];

type DeductorForm = {
  tan: string;
  pan: string;
  gstin: string;
  name: string;
  nameAsPerDepartment: string;
  deductorType: string;
  address: string;
  city: string;
  state: string;
  pinCode: string;
  phoneNumber: string;
  email: string;
  authorizedName: string;
  authorizedDesignation: string;
  authorizedEmail: string;
  authorizedMobile: string;
};
type DeducteeForm = {
  name: string;
  pan: string;
  residentialStatus: string;
  personStatus: string;
  panValidityStatus: "validated" | "invalid" | "pending";
  lastPanValidationDate: string;
};
type DeducteeRowStatus = "New" | "Modified" | "Duplicate" | "Deleted" | "Saved";
type DeducteeWorkingRow = {
  local_id: string;
  id?: number;
  name: string;
  pan: string;
  residential_status: string;
  person_status: string;
  pan_validity_status: "validated" | "invalid" | "pending";
  last_pan_validation_date: string;
  marked_deleted?: boolean;
};

type ApplicabilityRule = {
  recordKey: string;
  sectionNumber: string;
  sectionName: string;
  deductorType: string;
  deductorResidentialStatus: string;
  deductorCompanyType: string;
  deductorBusinessProfession: string;
  deductorTurnover: string;
  deducteeType: string;
  deducteeResidentialStatus: string;
  deducteeCompanyType: string;
  deducteeBusinessProfession: string;
  deducteeTurnover: string;
  natureOfTransaction: string;
  singleThreshold: string;
  aggregateThreshold: string;
  tdsRate: string;
  timeOfDeduction: string;
  paymentMode: string;
  status: string;
};

const tabs: Array<{ key: Area; label: string }> = [
  { key: "deductor", label: "Deductor" },
  { key: "vendor", label: "Vendor" },
  { key: "deductee", label: "Deductee" },
  { key: "lower_deduction", label: "Lower Deduction" },
  { key: "exclusion", label: "Exclusion" },
  { key: "no_deduction", label: "No Deduction" },
  { key: "applicability", label: "Applicability Rules" },
  { key: "person", label: "Person" },
  { key: "keyword", label: "Keyword" },
];

const personTypesByResidentialStatus: Record<"Resident" | "Non-Resident", string[]> = {
  Resident: [
    "Individual",
    "Hindu Undivided Family (HUF)",
    "Association of Person (AOP)",
    "Body of Individual (BOI)",
    "Trust",
    "Company",
    "Firm",
    "Co-operative Society",
    "Artificial Judiciary Person",
  ],
  "Non-Resident": [
    "Individual",
    "Hindu Undivided Family (HUF)",
    "Association of Person (AOP)",
    "Body of Individual (BOI)",
    "Trust",
    "Company",
    "Firm",
    "Co-operative Society",
    "Artificial Judiciary Person",
  ],
};

const personStatusStyles: Record<"Resident" | "Non-Resident", { wrap: string; title: string; chip: string }> = {
  Resident: {
    wrap: "border-emerald-200 bg-emerald-50",
    title: "text-emerald-900",
    chip: "border-emerald-200 bg-white text-emerald-900",
  },
  "Non-Resident": {
    wrap: "border-orange-200 bg-orange-50",
    title: "text-orange-900",
    chip: "border-orange-200 bg-white text-orange-900",
  },
};

const personConfig = {
  companyType: ["Indian Company", "Foreign Company"],
  residencyStatus: ["Resident", "Non-Resident", "Any"],
  businessProfession: ["Business", "Profession", "Any"],
  turnover: ["No limit", "Below Threshold", "Above Threshold", "Any"],
  domesticFlag: ["Yes", "No"],
} as const;

const personMaster = Array.from(
  new Set([
    ...personTypesByResidentialStatus.Resident,
    ...personTypesByResidentialStatus["Non-Resident"],
  ]),
);

function normalizePersonType(value: string): string {
  const raw = String(value || "").trim();
  if (!raw) return "Unmapped Person";
  const matched = personMaster.find((p) => p.toLowerCase() === raw.toLowerCase());
  return matched || "Unmapped Person";
}

const yearBaseOptions = ["FY 2025-26", "FY 2026-27", "FY 2027-28", "FY 2028-29", "FY 2029-30"];

const applicabilityColumns: Array<{ key: keyof ApplicabilityRule; label: string; filter: "select" | "text" }> = [
  { key: "sectionNumber", label: "Section Number", filter: "select" },
  { key: "sectionName", label: "Section Name", filter: "text" },
  { key: "deductorType", label: "Deductor Type", filter: "select" },
  { key: "deducteeType", label: "Deductee Type", filter: "select" },
  { key: "natureOfTransaction", label: "Nature of Transaction", filter: "text" },
  { key: "singleThreshold", label: "Threshold (Single)", filter: "text" },
  { key: "aggregateThreshold", label: "Threshold (Aggregate)", filter: "text" },
  { key: "tdsRate", label: "TDS Rate (%)", filter: "text" },
  { key: "timeOfDeduction", label: "Time of Deduction", filter: "select" },
  { key: "paymentMode", label: "Payment Mode", filter: "select" },
];

function pick(payload: Record<string, any>, keys: string[], fallback = ""): string {
  for (const key of keys) {
    const value = payload?.[key];
    if (value !== undefined && value !== null && String(value).trim() !== "") {
      return String(value);
    }
  }
  return fallback;
}

function isMasterArea(area: Area): area is MasterArea {
  return ["vendor", "deductee", "applicability", "lower_deduction", "exclusion", "no_deduction"].includes(area);
}

export default function MastersConfigPage() {
  const [active, setActive] = useState<Area>("applicability");
  const [rows, setRows] = useState<RecordRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [deductorForm, setDeductorForm] = useState<DeductorForm>({
    tan: "",
    pan: "",
    gstin: "",
    name: "",
    nameAsPerDepartment: "",
    deductorType: "",
    address: "",
    city: "",
    state: "",
    pinCode: "",
    phoneNumber: "",
    email: "",
    authorizedName: "",
    authorizedDesignation: "",
    authorizedEmail: "",
    authorizedMobile: "",
  });
  const [deductorMessage, setDeductorMessage] = useState("");
  const [deductorError, setDeductorError] = useState("");
  const [selectedYear, setSelectedYear] = useState("FY 2025-26");
  const [columnFilters, setColumnFilters] = useState<Record<string, string>>({});
  const [expandedRowKey, setExpandedRowKey] = useState<string>("");

  async function loadData() {
    setLoading(true);
    setError("");
    try {
      const area: MasterArea | null = active === "keyword" ? "applicability" : isMasterArea(active) ? active : null;
      if (!area) {
        setRows([]);
        return;
      }
      const res = await tdsApi.listMaster(area, { q: query || undefined, status: statusFilter || undefined });
      setRows(res.rows || []);
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Unable to load records");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    setMessage("");
    setError("");
    setColumnFilters({});
    setExpandedRowKey("");
  }, [active]);

  useEffect(() => {
    if (active === "keyword" || isMasterArea(active)) {
      loadData();
      return;
    }
    setRows([]);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active]);

  const yearOptions = useMemo(() => {
    const fromRows = rows
      .map((row) => String(row.payload?.financial_year || row.payload?.financialYear || "").trim())
      .filter(Boolean);
    return Array.from(new Set([...yearBaseOptions, ...fromRows])).sort((a, b) => a.localeCompare(b));
  }, [rows]);

  const applicabilityRows = useMemo<ApplicabilityRule[]>(() => {
    const mapped = rows
      .filter((row) => {
        const fy = String(row.payload?.financial_year || row.payload?.financialYear || "").trim();
        return fy === selectedYear;
      })
      .map((row) => ({
        recordKey: row.record_key,
        sectionNumber: pick(row.payload, ["section_code", "section_number", "sectionNumber"]),
        sectionName: pick(row.payload, ["section_name", "sectionName"]),
        deductorType: pick(row.payload, ["deductor_type", "deductorType"]),
        deductorResidentialStatus: pick(row.payload, ["deductor_residential_status", "deductorResidentialStatus"], "Resident"),
        deductorCompanyType: pick(row.payload, ["deductor_company_type", "deductorCompanyType"], "Any"),
        deductorBusinessProfession: pick(row.payload, ["deductor_business_profession", "deductorBusinessProfession"], "Any"),
        deductorTurnover: pick(row.payload, ["deductor_turnover", "deductorTurnover"], "Any"),
        deducteeType: pick(row.payload, ["deductee_type", "deducteeType"]),
        deducteeResidentialStatus: pick(row.payload, ["deductee_residential_status", "deducteeResidentialStatus"], "Resident"),
        deducteeCompanyType: pick(row.payload, ["deductee_company_type", "deducteeCompanyType"], "Any"),
        deducteeBusinessProfession: pick(row.payload, ["deductee_business_profession", "deducteeBusinessProfession"], "Any"),
        deducteeTurnover: pick(row.payload, ["deductee_turnover", "deducteeTurnover"], "Any"),
        natureOfTransaction: pick(row.payload, ["nature_of_transaction", "natureOfTransaction", "transaction_nature"]),
        singleThreshold: pick(row.payload, ["threshold_single_transaction", "single_transaction_threshold", "transaction_threshold"], "0"),
        aggregateThreshold: pick(row.payload, ["threshold_aggregate_transaction", "aggregate_transaction_threshold", "aggregate_threshold"], "0"),
        tdsRate: pick(row.payload, ["tds_rate", "default_rate", "tdsRate"], "0"),
        timeOfDeduction: pick(row.payload, ["time_of_deduction", "timeOfDeduction"], ""),
        paymentMode: pick(row.payload, ["payment_mode", "paymentMode"], ""),
        status: row.status || "active",
      }))
      .map((rule) => {
        const resolvedDeductorType = normalizePersonType(rule.deductorType);
        const resolvedDeducteeType = normalizePersonType(rule.deducteeType);

        return {
          ...rule,
          deductorType: resolvedDeductorType,
          deducteeType: resolvedDeducteeType,
        };
      });

    const has194CCompany = mapped.some(
      (rule) => String(rule.sectionNumber).trim() === "194C" && rule.deductorType === "Company" && rule.deducteeType === "Company",
    );
    const has194CIndividual = mapped.some(
      (rule) => String(rule.sectionNumber).trim() === "194C" && rule.deductorType === "Company" && rule.deducteeType === "Individual",
    );
    const has194H = mapped.some((rule) => String(rule.sectionNumber).trim() === "194H");
    const has194J = mapped.some((rule) => String(rule.sectionNumber).trim() === "194J");
    if (!has194CCompany) {
      mapped.push({
        recordKey: `seed-194c-company-${selectedYear}`,
        sectionNumber: "194C",
        sectionName: "Payments to Contractors",
        deductorType: "Company",
        deductorResidentialStatus: "Resident",
        deductorCompanyType: "Domestic",
        deductorBusinessProfession: "Any",
        deductorTurnover: "No limit",
        deducteeType: "Company",
        deducteeResidentialStatus: "Resident",
        deducteeCompanyType: "Domestic",
        deducteeBusinessProfession: "Any",
        deducteeTurnover: "No limit",
        natureOfTransaction: "Work Contract",
        singleThreshold: "30000",
        aggregateThreshold: "100000",
        tdsRate: "2",
        timeOfDeduction: "Time of payment",
        paymentMode: "Bank",
        status: "active",
      });
    }
    if (!has194CIndividual) {
      mapped.push({
        recordKey: `seed-194c-individual-${selectedYear}`,
        sectionNumber: "194C",
        sectionName: "Payments to Contractors",
        deductorType: "Company",
        deductorResidentialStatus: "Resident",
        deductorCompanyType: "Domestic",
        deductorBusinessProfession: "Any",
        deductorTurnover: "No limit",
        deducteeType: "Individual",
        deducteeResidentialStatus: "Resident",
        deducteeCompanyType: "Not Applicable",
        deducteeBusinessProfession: "Any",
        deducteeTurnover: "No limit",
        natureOfTransaction: "Work Contract",
        singleThreshold: "30000",
        aggregateThreshold: "100000",
        tdsRate: "1",
        timeOfDeduction: "Time of payment",
        paymentMode: "Bank",
        status: "active",
      });
    }
    if (!has194H) {
      mapped.push({
        recordKey: `seed-194h-${selectedYear}`,
        sectionNumber: "194H",
        sectionName: "Commission or brokerage",
        deductorType: "Company",
        deductorResidentialStatus: "Any",
        deductorCompanyType: "Any",
        deductorBusinessProfession: "Any",
        deductorTurnover: "No limit",
        deducteeType: "Company",
        deducteeResidentialStatus: "Resident",
        deducteeCompanyType: "Any",
        deducteeBusinessProfession: "Any",
        deducteeTurnover: "No limit",
        natureOfTransaction: "Commission",
        singleThreshold: "20000",
        aggregateThreshold: "20000",
        tdsRate: "2",
        timeOfDeduction: "Time of payment or any",
        paymentMode: "Bank",
        status: "active",
      });
    }
    if (!has194J) {
      mapped.push({
        recordKey: `seed-194j-${selectedYear}`,
        sectionNumber: "194J",
        sectionName: "Fees for professional or technical services",
        deductorType: "Company",
        deductorResidentialStatus: "Any",
        deductorCompanyType: "Any",
        deductorBusinessProfession: "Any",
        deductorTurnover: "No limit",
        deducteeType: "Company",
        deducteeResidentialStatus: "Resident",
        deducteeCompanyType: "Any",
        deducteeBusinessProfession: "Any",
        deducteeTurnover: "No limit",
        natureOfTransaction: "Profession fees",
        singleThreshold: "50000",
        aggregateThreshold: "50000",
        tdsRate: "10",
        timeOfDeduction: "Time of payment or any",
        paymentMode: "Bank",
        status: "active",
      });
    }

    return mapped.filter((rule) =>
      applicabilityColumns.every((column) => {
        const filter = (columnFilters[column.key] || "").trim().toLowerCase();
        if (!filter) return true;
        const rawValue = rule[column.key];
        const value = Array.isArray(rawValue) ? rawValue.join(", ").toLowerCase() : String(rawValue ?? "").toLowerCase();
        return value.includes(filter);
      }),
    );
  }, [rows, selectedYear, columnFilters]);

  const keywordGroups = useMemo(() => {
    const sourceRows = rows
      .filter((row) => {
        const fy = String(row.payload?.financial_year || row.payload?.financialYear || "").trim();
        return fy === selectedYear;
      })
      .map((row) => ({
        nature: pick(row.payload, ["nature_of_transaction", "natureOfTransaction", "transaction_nature"], "Unmapped Nature"),
        keywords: pick(row.payload, ["keywords", "keyword_set", "nature_keywords", "keyword"], ""),
      }));

    return sourceRows.map((row) => {
      const chips = row.keywords
        ? row.keywords.split(",").map((x) => x.trim()).filter(Boolean)
        : row.nature.split(",").map((x) => x.trim()).filter(Boolean);
      return { nature: row.nature, chips: Array.from(new Set(chips)) };
    });
  }, [rows, selectedYear]);

  const columnSelectOptions = useMemo(() => {
    const options: Record<string, string[]> = {};
    for (const column of applicabilityColumns) {
      if (column.filter !== "select") continue;
      options[column.key] = Array.from(
        new Set(
          applicabilityRows
            .map((row) => String(row[column.key] ?? "").trim())
            .filter(Boolean),
        ),
      ).sort((a, b) => a.localeCompare(b));
    }
    return options;
  }, [applicabilityRows]);

  const isDeductorConfigured = useMemo(() => {
    return Boolean(deductorForm.tan.trim() && deductorForm.name.trim() && deductorForm.deductorType.trim());
  }, [deductorForm]);

  function updateDeductorField<K extends keyof DeductorForm>(key: K, value: DeductorForm[K]) {
    setDeductorForm((prev) => ({ ...prev, [key]: value }));
  }

  function clearDeductorForm() {
    setDeductorForm({
      tan: "",
      pan: "",
      gstin: "",
      name: "",
      nameAsPerDepartment: "",
      deductorType: "",
      address: "",
      city: "",
      state: "",
      pinCode: "",
      phoneNumber: "",
      email: "",
      authorizedName: "",
      authorizedDesignation: "",
      authorizedEmail: "",
      authorizedMobile: "",
    });
    setDeductorMessage("");
    setDeductorError("");
  }

  function saveDeductor() {
    setDeductorMessage("");
    setDeductorError("");
    if (!deductorForm.tan.trim() || !deductorForm.name.trim() || !deductorForm.deductorType.trim()) {
      setDeductorError("TAN, Name and Deductor Type are required.");
      return;
    }
    setDeductorMessage("Deductor saved.");
  }

  return (
    <div className="space-y-4 animate-fade-up">
      <PageCard
        title="Master & Configuration"
        subtitle="Year-wise applicability rules with filterable columns"
        actions={<StatusPill label={loading ? "Loading" : "Ready"} tone={loading ? "amber" : "emerald"} />}
      >
        <div className="mb-4 flex flex-wrap items-center gap-2">
          {tabs.map((tab) => (
            <button
              key={tab.key}
              onClick={() => setActive(tab.key)}
              className={`rounded-full border px-5 py-1.5 text-sm font-medium transition ${
                active === tab.key
                  ? "border-transparent bg-gradient-to-r from-cyan-500 via-blue-500 to-indigo-600 text-white shadow-md"
                  : "border-slate-300 bg-slate-50 text-slate-700 hover:border-cyan-300 hover:bg-cyan-50"
              }`}
            >
              {tab.label}
            </button>
          ))}
          {active === "applicability" ? (
            <div className="ml-auto flex items-center gap-2 rounded-full border border-cyan-200 bg-gradient-to-r from-cyan-50 to-blue-50 px-3 py-1.5">
              <span className="text-[11px] font-semibold uppercase tracking-wide text-cyan-800">Financial Year</span>
              <select
                value={selectedYear}
                onChange={(e) => setSelectedYear(e.target.value)}
                className="rounded-full border border-cyan-300 bg-gradient-to-r from-cyan-100 to-blue-100 px-3 py-1 text-xs font-semibold text-cyan-900 outline-none focus:ring-2 focus:ring-cyan-300"
              >
                {yearOptions.map((year) => (
                  <option key={year} value={year}>
                    {year}
                  </option>
                ))}
              </select>
            </div>
          ) : null}
        </div>

        {error ? <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{error}</div> : null}
        {message ? <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700">{message}</div> : null}

        <div className="mt-2 rounded-2xl border border-slate-200 bg-white p-3 shadow-sm">
          {active === "applicability" ? (
            <div className="mb-3 flex flex-wrap gap-2">
              <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
              <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs">
                <option value="">All status</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
              </select>
              <button onClick={loadData} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-700 hover:bg-slate-50">Apply</button>
            </div>
          ) : null}

          {active === "deductor" ? (
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="mb-4 flex flex-wrap items-center gap-2 border-b border-slate-100 pb-3">
                <div className="flex items-center gap-2">
                  <div className="grid h-8 w-8 place-items-center rounded-lg bg-blue-50 text-blue-700">
                    <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
                      <path d="M3 7h18M3 12h18M3 17h18" />
                      <path d="M7 3v18" />
                    </svg>
                  </div>
                  <h3 className="text-base font-semibold text-slate-900">Deductor Details</h3>
                </div>
                <div className="ml-auto">
                  <StatusPill label={isDeductorConfigured ? "Configured" : "Not configured"} tone={isDeductorConfigured ? "emerald" : "amber"} />
                </div>
              </div>

              {deductorError ? <div className="mb-3 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-700">{deductorError}</div> : null}
              {deductorMessage ? <div className="mb-3 rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs text-emerald-700">{deductorMessage}</div> : null}

              <div className="grid gap-3 lg:grid-cols-3">
                <Input value={deductorForm.tan} onChange={(v) => updateDeductorField("tan", v)} placeholder="TAN *" />
                <Input value={deductorForm.pan} onChange={(v) => updateDeductorField("pan", v)} placeholder="PAN" />
                <Input value={deductorForm.gstin} onChange={(v) => updateDeductorField("gstin", v)} placeholder="GSTIN" />
              </div>

              <div className="mt-3 grid gap-3 lg:grid-cols-2">
                <Input value={deductorForm.name} onChange={(v) => updateDeductorField("name", v)} placeholder="Name *" />
                <Input value={deductorForm.nameAsPerDepartment} onChange={(v) => updateDeductorField("nameAsPerDepartment", v)} placeholder="Name as per Department" />
              </div>

              <div className="mt-3">
                <Select
                  value={deductorForm.deductorType}
                  onChange={(v) => updateDeductorField("deductorType", v)}
                  placeholder="Deductor Type *"
                  options={["Company", "Firm", "Individual", "Trust", "Government", "Other"]}
                />
              </div>

              <div className="mt-3">
                <TextArea value={deductorForm.address} onChange={(v) => updateDeductorField("address", v)} placeholder="Address" rows={3} />
              </div>

              <div className="mt-3 grid gap-3 lg:grid-cols-3">
                <Input value={deductorForm.city} onChange={(v) => updateDeductorField("city", v)} placeholder="City" />
                <Input value={deductorForm.state} onChange={(v) => updateDeductorField("state", v)} placeholder="State" />
                <Input value={deductorForm.pinCode} onChange={(v) => updateDeductorField("pinCode", v)} placeholder="Pin Code" />
              </div>

              <div className="mt-3 grid gap-3 lg:grid-cols-2">
                <Input value={deductorForm.phoneNumber} onChange={(v) => updateDeductorField("phoneNumber", v)} placeholder="Phone Number" />
                <Input value={deductorForm.email} onChange={(v) => updateDeductorField("email", v)} placeholder="Email" />
              </div>

              <div className="mt-6">
                <div className="mb-3 flex items-center gap-3">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.22em] text-slate-400">Authorized Person</p>
                  <div className="h-px flex-1 bg-slate-100" />
                </div>

                <div className="grid gap-3 lg:grid-cols-2">
                  <Input value={deductorForm.authorizedName} onChange={(v) => updateDeductorField("authorizedName", v)} placeholder="Name" />
                  <Input value={deductorForm.authorizedDesignation} onChange={(v) => updateDeductorField("authorizedDesignation", v)} placeholder="Designation" />
                </div>
                <div className="mt-3 grid gap-3 lg:grid-cols-2">
                  <Input value={deductorForm.authorizedEmail} onChange={(v) => updateDeductorField("authorizedEmail", v)} placeholder="Email-ID" />
                  <Input value={deductorForm.authorizedMobile} onChange={(v) => updateDeductorField("authorizedMobile", v)} placeholder="Mobile Number" />
                </div>
              </div>

              <div className="mt-5 flex flex-wrap items-center gap-2">
                <button
                  onClick={saveDeductor}
                  disabled={!deductorForm.tan.trim() || !deductorForm.name.trim() || !deductorForm.deductorType.trim()}
                  className="rounded-full bg-gradient-to-r from-blue-600 to-indigo-600 px-5 py-2 text-xs font-semibold text-white shadow-sm disabled:cursor-not-allowed disabled:opacity-60"
                >
                  Save Deductor
                </button>
                <button
                  onClick={clearDeductorForm}
                  className="rounded-full border border-slate-300 bg-white px-5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Clear
                </button>
              </div>
            </div>
          ) : active === "deductee" ? (
            <DeducteeManagementPanel />
          ) : active === "person" ? (
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <p className="mb-2 text-xs font-semibold text-slate-700">Person Types by Residential Status</p>
              <div className="space-y-3">
                {(Object.keys(personTypesByResidentialStatus) as Array<keyof typeof personTypesByResidentialStatus>).map((status) => (
                  <div key={status} className={`rounded-lg border p-3 ${personStatusStyles[status].wrap}`}>
                    <p className={`mb-2 text-xs font-semibold ${personStatusStyles[status].title}`}>{status}</p>
                    <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {personTypesByResidentialStatus[status].map((person) => (
                        <div key={`${status}-${person}`} className={`rounded-lg border px-3 py-2 text-xs ${personStatusStyles[status].chip}`}>
                          {person}
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              <div className="mt-4">
                <p className="mb-2 text-xs font-semibold text-slate-700">Company Configuration</p>
                <div className="grid gap-3 md:grid-cols-5">
                  <div className="rounded-lg border border-indigo-200 bg-indigo-50 p-3">
                    <p className="mb-2 text-xs font-semibold text-indigo-900">Company Type</p>
                    <div className="space-y-2">
                      {personConfig.companyType.map((value) => (
                        <div key={value} className="rounded-md border border-indigo-200 bg-white px-3 py-2 text-xs text-indigo-900">
                          {value}
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3">
                    <p className="mb-2 text-xs font-semibold text-emerald-900">Residency Status</p>
                    <div className="space-y-2">
                      {personConfig.residencyStatus.map((value) => (
                        <div key={value} className="rounded-md border border-emerald-200 bg-white px-3 py-2 text-xs text-emerald-900">
                          {value}
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
                    <p className="mb-2 text-xs font-semibold text-amber-900">Domestic Flag</p>
                    <div className="space-y-2">
                      {personConfig.domesticFlag.map((value) => (
                        <div key={value} className="rounded-md border border-amber-200 bg-white px-3 py-2 text-xs text-amber-900">
                          {value}
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="rounded-lg border border-purple-200 bg-purple-50 p-3">
                    <p className="mb-2 text-xs font-semibold text-purple-900">Business / Profession</p>
                    <div className="space-y-2">
                      {personConfig.businessProfession.map((value) => (
                        <div key={value} className="rounded-md border border-purple-200 bg-white px-3 py-2 text-xs text-purple-900">
                          {value}
                        </div>
                      ))}
                    </div>
                  </div>
                  <div className="rounded-lg border border-rose-200 bg-rose-50 p-3">
                    <p className="mb-2 text-xs font-semibold text-rose-900">Turnover</p>
                    <div className="space-y-2">
                      {personConfig.turnover.map((value) => (
                        <div key={value} className="rounded-md border border-rose-200 bg-white px-3 py-2 text-xs text-rose-900">
                          {value}
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : active === "keyword" ? (
            <div className="rounded-xl border border-slate-200 bg-white p-3">
              <p className="mb-2 text-xs font-semibold text-slate-700">Nature of Transaction Keywords ({selectedYear})</p>
              <div className="space-y-2">
                {keywordGroups.map((group, index) => (
                  <div key={`${group.nature}-${index}`} className="rounded-lg border border-indigo-200 bg-indigo-50 p-3">
                    <p className="text-xs font-semibold text-indigo-900">{group.nature}</p>
                    <div className="mt-2 flex flex-wrap gap-1">
                      {group.chips.length ? (
                        group.chips.map((chip, chipIndex) => (
                          <span
                            key={`${group.nature}-${chip}`}
                            className={`rounded-full border px-2 py-0.5 text-[11px] ${
                              chipIndex % 4 === 0
                                ? "border-rose-200 bg-rose-100 text-rose-800"
                                : chipIndex % 4 === 1
                                  ? "border-amber-200 bg-amber-100 text-amber-800"
                                  : chipIndex % 4 === 2
                                    ? "border-teal-200 bg-teal-100 text-teal-800"
                                    : "border-violet-200 bg-violet-100 text-violet-800"
                            }`}
                          >
                            {chip}
                          </span>
                        ))
                      ) : (
                        <span className="text-[11px] text-slate-500">No keywords mapped.</span>
                      )}
                    </div>
                  </div>
                ))}
                {!keywordGroups.length ? <div className="text-xs text-slate-500">No keyword mappings found for {selectedYear}.</div> : null}
              </div>
            </div>
          ) : active !== "applicability" ? (
            <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-600">
              Table view is enabled for Applicability Rules. Select the Applicability Rules tab.
            </div>
          ) : (
            <div className="max-h-[65vh] overflow-auto rounded-xl border border-slate-200">
              <table className="min-w-[1600px] text-xs">
                <thead>
                  <tr className="text-left text-slate-600">
                    <th className="sticky left-0 top-0 z-30 border-b border-slate-200 bg-gradient-to-r from-slate-200 to-slate-100 px-2 py-2 font-semibold">
                      #
                    </th>
                    {applicabilityColumns.map((column) => (
                      <th key={column.key} className="sticky top-0 z-20 border-b border-slate-200 bg-gradient-to-r from-cyan-100 to-blue-100 px-2 py-2 font-semibold">
                        <div>{column.label}</div>
                        {column.filter === "select" ? (
                          <select
                            value={columnFilters[column.key] || ""}
                            onChange={(e) => setColumnFilters((prev) => ({ ...prev, [column.key]: e.target.value }))}
                            className="mt-1 w-full rounded-md border border-indigo-200 bg-white px-2 py-1 text-[11px] text-slate-700 outline-none focus:ring-1 focus:ring-indigo-300"
                          >
                            <option value="">All</option>
                            {(columnSelectOptions[column.key] || []).map((value) => (
                              <option key={value} value={value}>
                                {value}
                              </option>
                            ))}
                          </select>
                        ) : (
                          <input
                            value={columnFilters[column.key] || ""}
                            onChange={(e) => setColumnFilters((prev) => ({ ...prev, [column.key]: e.target.value }))}
                            placeholder="Filter"
                            className="mt-1 w-full rounded-md border border-fuchsia-200 bg-white px-2 py-1 text-[11px] text-slate-700 outline-none focus:ring-1 focus:ring-fuchsia-300"
                          />
                        )}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {applicabilityRows.map((rule, idx) => (
                    <Fragment key={`${rule.recordKey}-${idx}`}>
                      <tr
                        className="cursor-pointer border-b border-slate-100 odd:bg-white even:bg-cyan-50/30 hover:bg-cyan-50"
                        onClick={() => setExpandedRowKey((prev) => (prev === rule.recordKey ? "" : rule.recordKey))}
                      >
                        <td className="sticky left-0 z-10 bg-inherit px-2 py-2 font-semibold text-slate-600">{idx + 1}</td>
                        {applicabilityColumns.map((column) => (
                          <td key={`${rule.recordKey}-${column.key}`} className="px-2 py-2 text-slate-700">
                            {column.key === "deductorType" ? (
                              <div className="font-medium text-slate-800">{rule.deductorType}</div>
                            ) : column.key === "deducteeType" ? (
                              <div className="font-medium text-slate-800">{rule.deducteeType}</div>
                            ) : column.key === "natureOfTransaction" ? (
                              <span>{String(rule.natureOfTransaction || "")}</span>
                            ) : column.key === "tdsRate" ? (
                              <span>{String(rule.tdsRate).replace(/%/g, "")}%</span>
                            ) : (
                              String(rule[column.key] ?? "")
                            )}
                          </td>
                        ))}
                      </tr>
                      {expandedRowKey === rule.recordKey ? (
                        <tr className="border-b border-slate-200 bg-white">
                          <td colSpan={applicabilityColumns.length + 1} className="px-3 py-3">
                            <div className="rounded-xl border border-slate-200 bg-gradient-to-r from-slate-50 via-white to-slate-50 p-3">
                              <p className="mb-2 text-xs font-semibold text-slate-700">Rule Details</p>
                              <div className="grid gap-3 md:grid-cols-2">
                                <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-2">
                                  <p className="mb-1 text-[11px] font-semibold text-emerald-800">Deductor Tags</p>
                                  <div className="flex flex-wrap gap-1">
                                    <Tag tone="emerald" label={`Residential: ${rule.deductorResidentialStatus}`} />
                                    <Tag tone="indigo" label={`Type: ${rule.deductorCompanyType}`} />
                                    <Tag tone="violet" label={`Business/Prof: ${rule.deductorBusinessProfession}`} />
                                    <Tag tone="amber" label={`Turnover: ${rule.deductorTurnover}`} />
                                  </div>
                                </div>
                                <div className="rounded-lg border border-sky-200 bg-sky-50 p-2">
                                  <p className="mb-1 text-[11px] font-semibold text-sky-800">Deductee Tags</p>
                                  <div className="flex flex-wrap gap-1">
                                    <Tag tone="emerald" label={`Residential: ${rule.deducteeResidentialStatus}`} />
                                    <Tag tone="indigo" label={`Type: ${rule.deducteeCompanyType}`} />
                                    <Tag tone="violet" label={`Business/Prof: ${rule.deducteeBusinessProfession}`} />
                                    <Tag tone="amber" label={`Turnover: ${rule.deducteeTurnover}`} />
                                  </div>
                                </div>
                              </div>
                            </div>
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  ))}
                  {!applicabilityRows.length ? (
                    <tr>
                      <td colSpan={applicabilityColumns.length + 1} className="px-2 py-5 text-center text-slate-500">
                        No applicability rules found for {selectedYear}.
                      </td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </PageCard>
    </div>
  );
}

function getSelectedEntityContext() {
  const id = Number(localStorage.getItem("selected_company_id") || "0");
  const name = localStorage.getItem("selected_company_name") || "Selected Entity";
  return { entityId: Number.isFinite(id) && id > 0 ? id : 0, entityName: name };
}

function mapServerDeducteeToWorking(row: any): DeducteeWorkingRow {
  return {
    local_id: `db-${row.id}`,
    id: row.id,
    name: String(row.name || ""),
    pan: String(row.pan || ""),
    residential_status: String(row.residential_status || "Resident"),
    person_status: String(row.person_status || "Individual"),
    pan_validity_status: (String(row.pan_validity_status || "pending").toLowerCase() as "validated" | "invalid" | "pending"),
    last_pan_validation_date: String(row.last_pan_validation_date || ""),
    marked_deleted: false,
  };
}

function DeducteeManagementPanel() {
  const [entity, setEntity] = useState(getSelectedEntityContext());
  const [snapshotVersion, setSnapshotVersion] = useState("");
  const [snapshotRows, setSnapshotRows] = useState<DeducteeWorkingRow[]>([]);
  const [gridRows, setGridRows] = useState<DeducteeWorkingRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [toast, setToast] = useState("");
  const [error, setError] = useState("");
  const [search, setSearch] = useState("");
  const [resFilter, setResFilter] = useState("");
  const [personFilter, setPersonFilter] = useState("");
  const [panStatusFilter, setPanStatusFilter] = useState("");
  const [sortBy, setSortBy] = useState<keyof DeducteeWorkingRow>("name");
  const [sortDir, setSortDir] = useState<"asc" | "desc">("asc");
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [draft, setDraft] = useState<DeducteeForm>({ name: "", pan: "", residentialStatus: "Resident", personStatus: "Individual", panValidityStatus: "pending", lastPanValidationDate: "" });
  const [showSummary, setShowSummary] = useState(false);
  const [uploadPreview, setUploadPreview] = useState<any | null>(null);
  const uploadInputRef = useRef<HTMLInputElement | null>(null);

  const snapshotById = useMemo(() => Object.fromEntries(snapshotRows.filter((x) => x.id).map((x) => [x.id as number, x])), [snapshotRows]);
  const rowStatusMap = useMemo<Record<string, DeducteeRowStatus>>(() => {
    const result: Record<string, DeducteeRowStatus> = {};
    const panCount: Record<string, number> = {};
    gridRows.filter((x) => !x.marked_deleted).forEach((x) => {
      const pan = String(x.pan || "").toUpperCase();
      if (pan) panCount[pan] = (panCount[pan] || 0) + 1;
    });
    for (const row of gridRows) {
      const pan = String(row.pan || "").toUpperCase();
      if (row.marked_deleted) result[row.local_id] = "Deleted";
      else if (pan && (panCount[pan] || 0) > 1) result[row.local_id] = "Duplicate";
      else if (!row.id) result[row.local_id] = "New";
      else {
        const snap = snapshotById[row.id];
        const same = snap
          && snap.name === row.name
          && snap.pan === row.pan
          && snap.residential_status === row.residential_status
          && snap.person_status === row.person_status
          && snap.pan_validity_status === row.pan_validity_status
          && (snap.last_pan_validation_date || "") === (row.last_pan_validation_date || "");
        result[row.local_id] = same ? "Saved" : "Modified";
      }
    }
    return result;
  }, [gridRows, snapshotById]);
  const unsavedCount = useMemo(() => gridRows.filter((x) => rowStatusMap[x.local_id] !== "Saved").length, [gridRows, rowStatusMap]);

  async function loadFromDb(nextEntityId = entity.entityId) {
    if (!nextEntityId) return;
    setLoading(true);
    setError("");
    try {
      try {
        const res = await tdsApi.listDeductees(nextEntityId);
        const normalized = (res.rows || []).map(mapServerDeducteeToWorking);
        setSnapshotRows(normalized);
        setGridRows(normalized.map((x) => ({ ...x, local_id: `${x.local_id}` })));
        setSnapshotVersion(String(res.snapshot_version || ""));
      } catch (inner: any) {
        const detail = inner?.response?.data?.detail || inner?.message || "";
        if (String(detail).toLowerCase().includes("not found")) {
          const legacy = await tdsApi.listMaster("deductee");
          const normalized = (legacy.rows || [])
            .filter((r: any) => String(r.status || "").toLowerCase() !== "deleted")
            .map((r: any) =>
              mapServerDeducteeToWorking({
                id: r.id,
                name: String(r.payload?.name || r.payload?.deductee_name || ""),
                pan: String(r.payload?.pan || ""),
                residential_status: String(r.payload?.residential_status || "Resident"),
                person_status: String(r.payload?.person_status || "Individual"),
                pan_validity_status: String(r.payload?.pan_validity_status || r.payload?.pan_status || "pending"),
                last_pan_validation_date: String(r.payload?.last_pan_validation_date || r.payload?.pan_validation_date || ""),
              }),
            );
          setSnapshotRows(normalized);
          setGridRows(normalized);
          setSnapshotVersion("");
          setToast("Using legacy deductee API fallback. Backend restart/update needed for new /deductees APIs.");
        } else {
          throw inner;
        }
      }
      setSelected({});
      setPage(1);
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Unable to load deductees");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => { loadFromDb(); }, [entity.entityId]);
  useEffect(() => {
    const onBeforeUnload = (ev: BeforeUnloadEvent) => {
      if (unsavedCount > 0) {
        ev.preventDefault();
        ev.returnValue = "";
      }
    };
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [unsavedCount]);
  useEffect(() => {
    const id = window.setInterval(() => {
      const next = getSelectedEntityContext();
      if (next.entityId !== entity.entityId) {
        if (unsavedCount > 0 && !window.confirm("You have unsaved deductee changes. Discard and switch entity?")) {
          localStorage.setItem("selected_company_id", String(entity.entityId));
          localStorage.setItem("selected_company_name", entity.entityName);
          window.dispatchEvent(new Event("storage"));
          return;
        }
        setEntity(next);
      }
    }, 1000);
    return () => window.clearInterval(id);
  }, [entity, unsavedCount]);

  function setRow(localId: string, patch: Partial<DeducteeWorkingRow>) {
    setGridRows((prev) => prev.map((x) => (x.local_id === localId ? { ...x, ...patch } : x)));
  }

  function addDeductee() {
    setToast("");
    setError("");
    const pan = draft.pan.trim().toUpperCase();
    if (!draft.name.trim()) return setError("Name is required");
    if (!/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(pan)) return setError("Valid PAN is required");
    const duplicate = gridRows.some((x) => !x.marked_deleted && String(x.pan).toUpperCase() === pan);
    if (duplicate) return setError("Duplicate PAN in grid");
    const local = `new-${Date.now()}-${Math.random().toString(16).slice(2, 7)}`;
    setGridRows((prev) => [{ local_id: local, name: draft.name.trim(), pan, residential_status: draft.residentialStatus, person_status: draft.personStatus, pan_validity_status: draft.panValidityStatus, last_pan_validation_date: draft.lastPanValidationDate, marked_deleted: false }, ...prev]);
    setDraft({ name: "", pan: "", residentialStatus: "Resident", personStatus: "Individual", panValidityStatus: "pending", lastPanValidationDate: "" });
    setToast("Deductee staged. Click Save Records to commit.");
  }

  function deleteSelectedRows() {
    const keys = Object.keys(selected).filter((k) => selected[k]);
    if (!keys.length) return;
    setGridRows((prev) =>
      prev
        .map((row) => (keys.includes(row.local_id) ? (row.id ? { ...row, marked_deleted: true } : null) : row))
        .filter(Boolean) as DeducteeWorkingRow[],
    );
    setSelected({});
  }

  function parseDiff() {
    const creates = gridRows.filter((x) => rowStatusMap[x.local_id] === "New");
    const updates = gridRows.filter((x) => rowStatusMap[x.local_id] === "Modified");
    const deletes = gridRows.filter((x) => rowStatusMap[x.local_id] === "Deleted");
    const duplicates = gridRows.filter((x) => rowStatusMap[x.local_id] === "Duplicate");
    const invalid = gridRows.filter((x) => !x.marked_deleted && (!x.name.trim() || !/^[A-Z]{5}[0-9]{4}[A-Z]$/.test(String(x.pan).toUpperCase())));
    return { creates, updates, deletes, duplicates, invalid };
  }

  async function saveRecords() {
    const diff = parseDiff();
    if (diff.duplicates.length || diff.invalid.length) {
      setShowSummary(true);
      return;
    }
    const payload = {
      create: diff.creates.map((x) => ({ name: x.name, pan: x.pan, residential_status: x.residential_status, person_status: x.person_status, pan_validity_status: x.pan_validity_status, last_pan_validation_date: x.last_pan_validation_date || "" })),
      update: diff.updates.map((x) => ({ id: x.id, name: x.name, pan: x.pan, residential_status: x.residential_status, person_status: x.person_status, pan_validity_status: x.pan_validity_status, last_pan_validation_date: x.last_pan_validation_date || "" })),
      delete: diff.deletes.map((x) => ({ id: x.id })),
      client_version: snapshotVersion,
    };
    try {
      setLoading(true);
      const res = await tdsApi.batchSaveDeductees(entity.entityId, payload);
      if (!res.ok) throw new Error((res.failed || []).map((x: any) => x.reason).join("; ") || "Batch save failed");
      setToast(`Saved. Created: ${res.created}, Updated: ${res.updated}, Deleted: ${res.deleted}`);
      const normalized = (res.rows || []).map(mapServerDeducteeToWorking);
      setSnapshotRows(normalized);
      setGridRows(normalized);
      setSnapshotVersion(String(res.snapshot_version || ""));
      setShowSummary(false);
    } catch (e: any) {
      setError(e?.response?.data?.detail || e?.message || "Save failed");
    } finally {
      setLoading(false);
    }
  }

  async function handleExcelPreview(file: File | null) {
    if (!file) return;
    try {
      const preview = await tdsApi.previewDeducteeUpload(entity.entityId, file);
      setUploadPreview(preview);
    } catch (e: any) {
      setError(e?.response?.data?.detail || "Upload preview failed");
    } finally {
      if (uploadInputRef.current) uploadInputRef.current.value = "";
    }
  }

  function applyUploadRows() {
    if (!uploadPreview) return;
    const valid = (uploadPreview.preview_rows || []).filter((x: any) => x.status === "valid").map((x: any) => x.payload);
    const incoming: DeducteeWorkingRow[] = valid.map((x: any) => ({ local_id: `upl-${Date.now()}-${Math.random().toString(16).slice(2, 7)}`, name: String(x.name || x.deductee_name || ""), pan: String(x.pan || "").toUpperCase(), residential_status: String(x.residential_status || "Resident"), person_status: String(x.person_status || "Individual"), pan_validity_status: String(x.pan_validity_status || "pending") as "validated" | "invalid" | "pending", last_pan_validation_date: String(x.last_pan_validation_date || ""), marked_deleted: false }));
    setGridRows((prev) => [...incoming, ...prev]);
    setUploadPreview(null);
    setToast(`Staged ${incoming.length} uploaded rows`);
  }

  async function downloadTemplate() {
    const blob = await tdsApi.downloadDeducteeTemplate();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = "tds_deductee_template.xlsx";
    anchor.click();
    URL.revokeObjectURL(url);
  }

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    let data = [...gridRows];
    if (q) data = data.filter((x) => x.name.toLowerCase().includes(q) || x.pan.toLowerCase().includes(q));
    if (resFilter) data = data.filter((x) => x.residential_status === resFilter);
    if (personFilter) data = data.filter((x) => x.person_status === personFilter);
    if (panStatusFilter) data = data.filter((x) => x.pan_validity_status === panStatusFilter);
    data.sort((a, b) => {
      const av = String(a[sortBy] ?? "");
      const bv = String(b[sortBy] ?? "");
      return sortDir === "asc" ? av.localeCompare(bv) : bv.localeCompare(av);
    });
    return data;
  }, [gridRows, search, resFilter, personFilter, panStatusFilter, sortBy, sortDir]);
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const pageRows = filtered.slice((page - 1) * pageSize, page * pageSize);

  const diff = parseDiff();
  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-slate-200 bg-white p-4">
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <h3 className="text-base font-semibold text-slate-900">Deductee Management</h3>
          <span className="rounded-full border border-slate-300 px-3 py-1 text-xs text-slate-700">Entity: {entity.entityName} (ID: {entity.entityId || "-"})</span>
          <span className="rounded-full border border-amber-300 bg-amber-50 px-3 py-1 text-xs text-amber-800">Unsaved changes: {unsavedCount}</span>
        </div>
        {error ? <div className="mb-2 rounded-lg border border-rose-200 bg-rose-50 p-2 text-xs text-rose-700">{error}</div> : null}
        {toast ? <div className="mb-2 rounded-lg border border-emerald-200 bg-emerald-50 p-2 text-xs text-emerald-700">{toast}</div> : null}
        <div className="grid gap-2 md:grid-cols-3">
          <Input value={draft.name} onChange={(v) => setDraft((p) => ({ ...p, name: v }))} placeholder="Name *" />
          <input
            value={draft.pan}
            onChange={(e) => setDraft((p) => ({ ...p, pan: e.target.value.toUpperCase() }))}
            onKeyDown={(e) => { if (e.key === "Enter") addDeductee(); }}
            placeholder="PAN *"
            className={fieldBaseClasses()}
            aria-label="PAN"
          />
          <Select value={draft.residentialStatus} onChange={(v) => setDraft((p) => ({ ...p, residentialStatus: v }))} placeholder="Residential Status" options={["Resident", "Non-Resident"]} />
          <Select value={draft.personStatus} onChange={(v) => setDraft((p) => ({ ...p, personStatus: v }))} placeholder="Person Status" options={["Individual", "Company", "Firm", "HUF", "AOP", "Trust", "Others"]} />
          <Select value={draft.panValidityStatus} onChange={(v) => setDraft((p) => ({ ...p, panValidityStatus: v as "validated" | "invalid" | "pending" }))} placeholder="PAN Validity Status" options={["validated", "invalid", "pending"]} />
          <input aria-label="Last PAN Validation Date" type="date" value={draft.lastPanValidationDate} onChange={(e) => setDraft((p) => ({ ...p, lastPanValidationDate: e.target.value }))} onKeyDown={(e) => { if (e.key === "Enter") addDeductee(); }} className={fieldBaseClasses()} />
        </div>
        <div className="mt-3">
          <button onClick={addDeductee} className="w-full rounded-xl bg-blue-700 px-5 py-3 text-sm font-bold text-white shadow">
            Add Deductee
          </button>
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          <button onClick={addDeductee} className="rounded-full bg-blue-700 px-5 py-2 text-xs font-bold text-white shadow">Add Deductee</button>
          <input ref={uploadInputRef} type="file" accept=".xlsx,.xls,.csv" className="hidden" onChange={(e) => handleExcelPreview(e.target.files?.[0] || null)} />
          <button onClick={() => uploadInputRef.current?.click()} className="rounded-full border border-cyan-300 bg-cyan-50 px-4 py-2 text-xs font-semibold text-cyan-800">Upload Excel</button>
          <button onClick={downloadTemplate} className="rounded-full border border-indigo-300 bg-indigo-50 px-4 py-2 text-xs font-semibold text-indigo-800">Download Template</button>
          <button onClick={() => { if (unsavedCount > 0 && !window.confirm("Discard unsaved changes and refresh from DB?")) return; loadFromDb(); }} className="rounded-full border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700">Refresh</button>
          <button disabled={!unsavedCount || loading} onClick={() => setShowSummary(true)} className="rounded-full bg-emerald-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">Save Records</button>
          <button onClick={deleteSelectedRows} className="rounded-full border border-rose-300 bg-rose-50 px-4 py-2 text-xs font-semibold text-rose-800">Delete Selected</button>
        </div>
      </div>

      <div className="rounded-xl border border-slate-200 bg-white p-3">
        <div className="mb-2 grid gap-2 md:grid-cols-6">
          <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search Name/PAN" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <select value={resFilter} onChange={(e) => setResFilter(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs"><option value="">All Residential</option><option>Resident</option><option>Non-Resident</option></select>
          <input value={personFilter} onChange={(e) => setPersonFilter(e.target.value)} placeholder="Person Status" className="rounded-lg border border-slate-300 px-3 py-2 text-xs" />
          <select value={panStatusFilter} onChange={(e) => setPanStatusFilter(e.target.value)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs"><option value="">All PAN Status</option><option value="validated">validated</option><option value="invalid">invalid</option><option value="pending">pending</option></select>
          <select value={sortBy} onChange={(e) => setSortBy(e.target.value as keyof DeducteeWorkingRow)} className="rounded-lg border border-slate-300 px-3 py-2 text-xs"><option value="name">Sort: Name</option><option value="pan">Sort: PAN</option><option value="person_status">Sort: Person</option></select>
          <select value={sortDir} onChange={(e) => setSortDir(e.target.value as "asc" | "desc")} className="rounded-lg border border-slate-300 px-3 py-2 text-xs"><option value="asc">Asc</option><option value="desc">Desc</option></select>
        </div>
        <div className="overflow-auto rounded-xl border border-slate-200">
          <table className="min-w-full text-xs">
            <thead><tr className="bg-slate-50 text-left text-slate-600"><th className="px-2 py-2"><input aria-label="Select all rows" type="checkbox" checked={pageRows.length > 0 && pageRows.every((x) => selected[x.local_id])} onChange={(e) => setSelected((prev) => Object.fromEntries(pageRows.map((x) => [x.local_id, e.target.checked])))} /></th><th className="px-2 py-2">Name</th><th className="px-2 py-2">PAN</th><th className="px-2 py-2">Residential</th><th className="px-2 py-2">Person</th><th className="px-2 py-2">PAN Validity</th><th className="px-2 py-2">Validation Date</th><th className="px-2 py-2">Status</th><th className="px-2 py-2">Action</th></tr></thead>
            <tbody>
              {pageRows.map((row) => (
                <tr key={row.local_id} className={`border-t border-slate-100 ${row.marked_deleted ? "opacity-50" : ""}`}>
                  <td className="px-2 py-2"><input aria-label={`Select ${row.pan}`} type="checkbox" checked={!!selected[row.local_id]} onChange={(e) => setSelected((p) => ({ ...p, [row.local_id]: e.target.checked }))} /></td>
                  <td className="px-2 py-2"><input value={row.name} disabled={!!row.marked_deleted} onChange={(e) => setRow(row.local_id, { name: e.target.value })} className="w-full rounded border border-slate-300 px-2 py-1" /></td>
                  <td className="px-2 py-2"><input value={row.pan} disabled={!!row.marked_deleted} onChange={(e) => setRow(row.local_id, { pan: e.target.value.toUpperCase() })} className="w-full rounded border border-slate-300 px-2 py-1" /></td>
                  <td className="px-2 py-2"><select value={row.residential_status} disabled={!!row.marked_deleted} onChange={(e) => setRow(row.local_id, { residential_status: e.target.value })} className="w-full rounded border border-slate-300 px-2 py-1"><option>Resident</option><option>Non-Resident</option></select></td>
                  <td className="px-2 py-2"><input value={row.person_status} disabled={!!row.marked_deleted} onChange={(e) => setRow(row.local_id, { person_status: e.target.value })} className="w-full rounded border border-slate-300 px-2 py-1" /></td>
                  <td className="px-2 py-2"><select value={row.pan_validity_status} disabled={!!row.marked_deleted} onChange={(e) => setRow(row.local_id, { pan_validity_status: e.target.value as "validated" | "invalid" | "pending" })} className="w-full rounded border border-slate-300 px-2 py-1"><option value="validated">validated</option><option value="invalid">invalid</option><option value="pending">pending</option></select></td>
                  <td className="px-2 py-2"><input type="date" value={row.last_pan_validation_date || ""} disabled={!!row.marked_deleted} onChange={(e) => setRow(row.local_id, { last_pan_validation_date: e.target.value })} className="w-full rounded border border-slate-300 px-2 py-1" /></td>
                  <td className="px-2 py-2"><span className="rounded-full border border-slate-300 px-2 py-0.5">{rowStatusMap[row.local_id]}</span></td>
                  <td className="px-2 py-2"><button onClick={() => setGridRows((prev) => prev.map((x) => x.local_id === row.local_id ? (x.id ? { ...x, marked_deleted: !x.marked_deleted } : { ...x, marked_deleted: true }) : x).filter((x) => !(x.marked_deleted && !x.id)))} className="rounded border border-rose-300 bg-rose-50 px-2 py-1 text-rose-700">{row.marked_deleted ? "Undo" : "Delete"}</button></td>
                </tr>
              ))}
              {!pageRows.length ? <tr><td colSpan={9} className="px-2 py-4 text-center text-slate-500">No rows</td></tr> : null}
            </tbody>
          </table>
        </div>
        <div className="mt-2 flex items-center justify-between text-xs text-slate-600">
          <div>Page {page}/{totalPages}</div>
          <div className="flex gap-2"><button onClick={() => setPage((p) => Math.max(1, p - 1))} className="rounded border px-2 py-1">Prev</button><button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} className="rounded border px-2 py-1">Next</button><select value={pageSize} onChange={(e) => { setPageSize(Number(e.target.value)); setPage(1); }} className="rounded border px-2 py-1"><option value={10}>10</option><option value={25}>25</option><option value={50}>50</option></select></div>
        </div>
      </div>

      {uploadPreview ? (
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-sm font-semibold text-slate-800">Upload Preview: valid {uploadPreview.valid_rows} / invalid {uploadPreview.invalid_rows}</p>
          {!!uploadPreview.errors?.length && <div className="mt-2 rounded border border-rose-200 bg-rose-50 p-2 text-xs text-rose-700">{uploadPreview.errors.slice(0, 10).map((x: any) => `Row ${x.row_number}: ${x.message}`).join(" | ")}</div>}
          <div className="mt-3 flex gap-2">
            <button onClick={applyUploadRows} className="rounded-full bg-blue-600 px-4 py-2 text-xs font-semibold text-white">Add Valid Rows To Grid</button>
            <button onClick={() => setUploadPreview(null)} className="rounded-full border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700">Close Preview</button>
          </div>
        </div>
      ) : null}

      {showSummary ? (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
          <div className="max-h-[90vh] w-full max-w-4xl overflow-auto rounded-xl bg-white p-4">
            <h4 className="text-base font-semibold text-slate-900">Save Summary</h4>
            <p className="text-xs text-slate-600">Entity ID: {entity.entityId}</p>
            <div className="mt-2 grid gap-2 md:grid-cols-5 text-xs">
              <div className="rounded border p-2">New: {diff.creates.length}</div>
              <div className="rounded border p-2">Modified: {diff.updates.length}</div>
              <div className="rounded border p-2">Deleted: {diff.deletes.length}</div>
              <div className="rounded border p-2">Duplicates: {diff.duplicates.length}</div>
              <div className="rounded border p-2">Invalid: {diff.invalid.length}</div>
            </div>
            <div className="mt-3 text-xs text-slate-700 space-y-1">
              <p>Newly Added: {diff.creates.map((x) => `${x.name} (${x.pan})`).join(", ") || "-"}</p>
              <p>Modified: {diff.updates.map((x) => `${x.name} (${x.pan})`).join(", ") || "-"}</p>
              <p>Deleted: {diff.deletes.map((x) => `${x.name} (${x.pan})`).join(", ") || "-"}</p>
              <p>Duplicates: {diff.duplicates.map((x) => `${x.name} (${x.pan})`).join(", ") || "-"}</p>
            </div>
            <div className="mt-4 flex gap-2">
              <button onClick={() => setShowSummary(false)} className="rounded-full border border-slate-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700">Cancel</button>
              <button disabled={diff.duplicates.length > 0 || diff.invalid.length > 0} onClick={saveRecords} className="rounded-full bg-emerald-600 px-4 py-2 text-xs font-semibold text-white disabled:opacity-50">Confirm Save</button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function fieldBaseClasses(extra = ""): string {
  return `w-full rounded-2xl border border-slate-300 bg-white px-4 py-3 text-sm text-slate-800 shadow-sm outline-none transition focus:border-blue-500 focus:ring-2 focus:ring-blue-100 ${extra}`;
}

function Input({ value, onChange, placeholder }: { value: string; onChange: (value: string) => void; placeholder: string }) {
  return <input value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} className={fieldBaseClasses()} />;
}

function TextArea({ value, onChange, placeholder, rows = 3 }: { value: string; onChange: (value: string) => void; placeholder: string; rows?: number }) {
  return <textarea value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} rows={rows} className={fieldBaseClasses("resize-none")} />;
}

function Select({ value, onChange, placeholder, options }: { value: string; onChange: (value: string) => void; placeholder: string; options: string[] }) {
  return (
    <div className="relative">
      <select value={value} onChange={(e) => onChange(e.target.value)} className={fieldBaseClasses("appearance-none pr-10")}>
        <option value="">{placeholder}</option>
        {options.map((opt) => (
          <option key={opt} value={opt}>
            {opt}
          </option>
        ))}
      </select>
      <div className="pointer-events-none absolute right-4 top-1/2 -translate-y-1/2 text-slate-400">
        <svg viewBox="0 0 20 20" className="h-4 w-4" fill="currentColor">
          <path
            fillRule="evenodd"
            d="M5.23 7.21a.75.75 0 0 1 1.06.02L10 10.94l3.71-3.71a.75.75 0 1 1 1.06 1.06l-4.24 4.24a.75.75 0 0 1-1.06 0L5.21 8.29a.75.75 0 0 1 .02-1.08z"
            clipRule="evenodd"
          />
        </svg>
      </div>
    </div>
  );
}

function Tag({ label, tone }: { label: string; tone: "emerald" | "indigo" | "violet" | "amber" | "rose" | "teal" | "cyan" | "fuchsia" | "sky" | "lime" | "pink" | "orange" }) {
  const toneMap: Record<string, string> = {
    emerald: "border-emerald-200 bg-emerald-100 text-emerald-800",
    indigo: "border-indigo-200 bg-indigo-100 text-indigo-800",
    violet: "border-violet-200 bg-violet-100 text-violet-800",
    amber: "border-amber-200 bg-amber-100 text-amber-800",
    rose: "border-rose-200 bg-rose-100 text-rose-800",
    teal: "border-teal-200 bg-teal-100 text-teal-800",
    cyan: "border-cyan-200 bg-cyan-100 text-cyan-800",
    fuchsia: "border-fuchsia-200 bg-fuchsia-100 text-fuchsia-800",
    sky: "border-sky-200 bg-sky-100 text-sky-800",
    lime: "border-lime-200 bg-lime-100 text-lime-800",
    pink: "border-pink-200 bg-pink-100 text-pink-800",
    orange: "border-orange-200 bg-orange-100 text-orange-800",
  };
  return <span className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${toneMap[tone]}`}>{label}</span>;
}
