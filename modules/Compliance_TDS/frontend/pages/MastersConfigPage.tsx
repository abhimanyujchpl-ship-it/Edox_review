import { Fragment, useEffect, useMemo, useState } from "react";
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
