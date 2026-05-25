import { useEffect, useMemo, useRef, useState } from "react";
import { Download, FileUp, Plus, Save, Upload, X, XCircle } from "lucide-react";
import * as XLSX from "xlsx";
import { createPortal } from "react-dom";
import { useLocation } from "react-router-dom";

import "../rent/tracker-rent.css";
import {
  getSelectedTrackerEntityId,
  subscribeTrackerEntityChange
} from "./trackerEntity.js";
import ColumnVisibilityDropdown from "./components/ColumnVisibilityDropdown.jsx";
import TrackerToast from "./components/TrackerToast.jsx";
import TrackerPagination from "./components/TrackerPagination.jsx";
import TrackerRowActions from "./components/TrackerRowActions.jsx";
import { openAttachmentFile } from "./utils/attachment.js";
import { useColumnVisibility } from "./hooks/useColumnVisibility.js";

type ModuleRecord = Record<string, unknown> & { id: string; attachments?: Array<{ id: string; filename?: string; file_url?: string }> };
type ReviewStatus = "existing" | "new" | "invalid";
type ReviewRow = { id: number; data: Record<string, unknown>; status: ReviewStatus; reason?: string; selected: boolean };
type UploadBatch = {
  id: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  moduleName: string;
  uploadedBy: string;
  totalRows: number;
  successRows: number;
  failedRows: number;
  duplicateRows: number;
  skippedRows: number;
  status: string;
  errorSummary: string;
  validationStatus: string;
  createdAt: string;
  sourceRows?: Array<Record<string, unknown>>;
  failedRowDetails?: Array<{ rowNumber: number; message: string }>;
  resultSummary?: Record<string, unknown>;
};

type FieldConfig = {
  key: string;
  label: string;
  type: "text" | "number" | "date" | "select" | "textarea" | "monthlyTable" | "file";
  required?: boolean;
  options?: string[] | ((form: Record<string, unknown>) => string[]);
  step?: string;
  showWhen?: (form: Record<string, unknown>) => boolean;
};

const PERSON_TYPE_OPTIONS = ["Company", "Other than Company"];
const COMPANY_STATUS_OPTIONS = ["Resident", "Non Resident", "Domestic", "Foreign"];
const NON_COMPANY_STATUS_OPTIONS = ["Resident", "Non Resident"];

function personClassificationFields(partyKey: string): FieldConfig[] {
  const typeKey = `${partyKey}PersonType`;
  const statusKey = `${partyKey}ResidentialStatus`;
  return [
    { key: typeKey, label: "Person Type", type: "select", required: true, options: PERSON_TYPE_OPTIONS },
    {
      key: statusKey,
      label: "Residential Status",
      type: "select",
      required: true,
      options: (form) => (form[typeKey] === "Company" ? COMPANY_STATUS_OPTIONS : NON_COMPANY_STATUS_OPTIONS)
    }
  ];
}

const API_BASE = (import.meta.env.VITE_TRACKER_API_BASE_URL as string | undefined) || "/tracker-api";
const ENTITY_REQUIRED_MESSAGE = "Please select an entity to continue";
const IMPORT_OPTIONS = [
  { value: "overwrite_insert", label: "Add & Update Data", description: "Update existing assets and insert new assets." },
  { value: "insert_only", label: "Add New Only", description: "Insert only new records. Existing records are skipped." },
  { value: "update_only", label: "Update Existing Only", description: "Update only existing records. New records are skipped." }
] as const;
const EXPORT_OPTIONS = [
  { value: "xsl", label: "Excel (XLS)" },
  { value: "csv", label: "CSV" }
] as const;
type ExportIntent = "records" | "template";

type ModuleConfig = {
  label: string;
  apiPath: string;
  subtitle: string;
  fields: FieldConfig[];
  userInputFields: string[];
  computedFields: string[];
  displayOnlyFields: string[];
  columns: string[];
  statusField?: string;
  statusLegend?: Array<{ label: string; value: string; className: string }>;
  filters?: Array<{ key: string; label: string; options: string[] }>;
};

type FormSectionConfig = {
  title: string;
  description?: string;
  fields: string[];
};

type ResolvedFormSection = {
  title: string;
  description?: string;
  fields: FieldConfig[];
};

const MODULE_CONFIG: Record<string, ModuleConfig> = {
  insurance: {
    label: "Insurance",
    apiPath: "insurance",
    subtitle: "Track policies and split premiums into monthly prepaid values.",
    statusField: "renewalStatus",
    statusLegend: [
      { label: "Yellow - Upcoming", value: "upcoming", className: "legend-existing" },
      { label: "Green - Active", value: "active", className: "legend-new" },
      { label: "Red - Renewal Pending", value: "renewal pending", className: "legend-invalid" }
    ],
    filters: [
      { key: "renewalStatus", label: "Renewal Status", options: ["Renewal Pending", "Active", "Upcoming"] }
    ],
    fields: [
      { key: "policyNumber", label: "Policy Number", type: "text", required: true },
      { key: "partyName", label: "Party Name", type: "text", required: true },
      ...personClassificationFields("party"),
      { key: "premium", label: "Premium", type: "number", required: true, step: "0.01" },
      { key: "startDate", label: "Start Date", type: "date", required: true },
      { key: "endDate", label: "End Date", type: "date", required: true },
      { key: "attachment", label: "Attachment", type: "file" }
    ],
    userInputFields: ["policyNumber", "partyName", "partyPersonType", "partyResidentialStatus", "premium", "startDate", "endDate"],
    computedFields: ["renewalStatus", "monthlyPrepaidAmount", "remainingBalance"],
    displayOnlyFields: ["attachment", "actions"],
    columns: ["policyNumber", "partyName", "premium", "startDate", "endDate", "renewalStatus", "monthlyPrepaidAmount", "remainingBalance"]
  },
  "prepaid-expenses": {
    label: "Prepaid Expenses",
    apiPath: "prepaid-expenses",
    subtitle: "Distribute prepaid expenses monthly and monitor remaining balance.",
    statusField: "renewalStatus",
    statusLegend: [
      { label: "Yellow - Upcoming", value: "upcoming", className: "legend-existing" },
      { label: "Green - Active", value: "active", className: "legend-new" },
      { label: "Red - Renewal Pending", value: "renewal pending", className: "legend-invalid" }
    ],
    filters: [
      { key: "renewalStatus", label: "Renewal Status", options: ["Renewal Pending", "Active", "Upcoming"] }
    ],
    fields: [
      { key: "partyName", label: "Party Name", type: "text", required: true },
      ...personClassificationFields("party"),
      { key: "invoiceNumber", label: "Invoice Number", type: "text", required: true },
      { key: "amount", label: "Amount", type: "number", required: true, step: "0.01" },
      { key: "startDate", label: "Start Date", type: "date", required: true },
      { key: "endDate", label: "End Date", type: "date", required: true },
      { key: "attachment", label: "Attachment", type: "file" }
    ],
    userInputFields: ["partyName", "partyPersonType", "partyResidentialStatus", "invoiceNumber", "amount", "startDate", "endDate"],
    computedFields: ["renewalStatus", "monthlyAmount", "remainingBalance"],
    displayOnlyFields: ["attachment", "actions"],
    columns: ["partyName", "invoiceNumber", "amount", "startDate", "endDate", "renewalStatus", "monthlyAmount", "remainingBalance"]
  },
  loans: {
    label: "Loans",
    apiPath: "loans",
    subtitle: "Track lender accounts, repayment schedule, and monthly validation checks.",
    statusField: "renewalStatus",
    statusLegend: [
      { label: "Yellow - Upcoming", value: "upcoming", className: "legend-existing" },
      { label: "Green - Active", value: "active", className: "legend-new" },
      { label: "Red - Renewal Pending", value: "renewal pending", className: "legend-invalid" }
    ],
    filters: [
      { key: "renewalStatus", label: "Renewal Status", options: ["Renewal Pending", "Active", "Upcoming"] }
    ],
    fields: [
      { key: "lenderName", label: "Lender Name", type: "text", required: true },
      ...personClassificationFields("lender"),
      { key: "typeOfLender", label: "Type of Lender", type: "text", required: true },
      { key: "loanType", label: "Loan Type", type: "select", required: true, options: ["Long Term", "Short Term", "Term Loan"] },
      { key: "chargeStatus", label: "Charge Status", type: "text", required: true },
      { key: "loanAccountNumber", label: "Loan Account Number", type: "text", required: true },
      { key: "typeOfDebt", label: "Type of Debt", type: "text", required: true },
      { key: "purposeOfLoan", label: "Purpose of Loan", type: "text", required: true },
      { key: "securityType", label: "Secured / Unsecured", type: "select", required: true, options: ["Secured", "Unsecured"] },
      { key: "startDate", label: "Start Date", type: "date", required: true },
      { key: "endDate", label: "End Date", type: "date", required: true },
      { key: "initialAmountTaken", label: "Initial Amount Taken", type: "number", required: true, step: "0.01" },
      { key: "closingBalance", label: "Closing Balance", type: "number", required: true, step: "0.01" },
      { key: "ledgerName", label: "Ledger Name", type: "text", required: true },
      { key: "variant", label: "Variant", type: "text", required: true },
      { key: "interestRate", label: "Interest Rate (%)", type: "number", required: true, step: "0.01" },
      { key: "emiAmount", label: "EMI Amount", type: "number", required: true, step: "0.01" },
      { key: "loanLedgerBooks", label: "Loan Ledger (Books)", type: "text", required: true },
      { key: "attachment", label: "Attachment", type: "file" }
    ],
    userInputFields: ["lenderName", "lenderPersonType", "lenderResidentialStatus", "typeOfLender", "loanType", "chargeStatus", "loanAccountNumber", "typeOfDebt", "purposeOfLoan", "securityType", "startDate", "endDate", "initialAmountTaken", "closingBalance", "ledgerName", "variant", "interestRate", "emiAmount", "loanLedgerBooks"],
    computedFields: ["monthlyInterestAmount", "expectedClosingBalance", "emiValidationStatus", "repaymentMatch", "tbMatch", "misMatch", "renewalStatus"],
    displayOnlyFields: ["attachment", "actions"],
    columns: [
      "lenderName",
      "loanType",
      "loanAccountNumber",
      "startDate",
      "endDate",
      "closingBalance",
      "emiAmount",
      "monthlyInterestAmount",
      "expectedClosingBalance",
      "emiValidationStatus",
      "repaymentMatch",
      "tbMatch",
      "misMatch",
      "renewalStatus"
    ]
  },
  investments: {
    label: "Investments",
    apiPath: "investments",
    subtitle: "Capture investments with TB alignment checks.",
    statusField: "renewalStatus",
    statusLegend: [
      { label: "Yellow - Upcoming", value: "upcoming", className: "legend-existing" },
      { label: "Green - Active", value: "active", className: "legend-new" },
      { label: "Red - Renewal Pending", value: "renewal pending", className: "legend-invalid" }
    ],
    filters: [
      { key: "renewalStatus", label: "Renewal Status", options: ["Renewal Pending", "Active", "Upcoming"] }
    ],
    fields: [
      { key: "investmentParticulars", label: "Investment Particulars", type: "text", required: true },
      { key: "startDate", label: "Start Date", type: "date", required: true },
      { key: "endDate", label: "End Date", type: "date", required: true },
      { key: "dateOfInvestment", label: "Date of Investment", type: "date" },
      { key: "typeOfInvestment", label: "Type of Investment", type: "select", required: true, options: ["Mutual Fund", "Land", "Gold"] },
      { key: "valueOfInvestment", label: "Value of Investment", type: "number", required: true, step: "0.01" },
      { key: "ledgerBooks", label: "Ledger (Books)", type: "text", required: true },
      { key: "mutualFundName", label: "Mutual Fund Name", type: "text", showWhen: (form) => form.typeOfInvestment === "Mutual Fund" },
      { key: "fundType", label: "Fund Type", type: "text", showWhen: (form) => form.typeOfInvestment === "Mutual Fund" },
      { key: "numberOfUnits", label: "Number of Units", type: "number", step: "0.0001", showWhen: (form) => form.typeOfInvestment === "Mutual Fund" },
      { key: "pricePerUnit", label: "Price per Unit", type: "number", step: "0.01", showWhen: (form) => form.typeOfInvestment === "Mutual Fund" },
      { key: "valueOfUnits", label: "Value of Units", type: "number", step: "0.01", showWhen: (form) => form.typeOfInvestment === "Mutual Fund" },
      { key: "attachment", label: "Attachment", type: "file" }
    ],
    userInputFields: ["investmentParticulars", "startDate", "endDate", "dateOfInvestment", "typeOfInvestment", "valueOfInvestment", "ledgerBooks", "mutualFundName", "fundType", "numberOfUnits", "pricePerUnit", "valueOfUnits"],
    computedFields: ["tbMatch", "renewalStatus"],
    displayOnlyFields: ["attachment", "actions"],
    columns: ["investmentParticulars", "typeOfInvestment", "startDate", "endDate", "valueOfInvestment", "tbMatch", "renewalStatus"]
  },
  deposits: {
    label: "Deposits",
    apiPath: "deposits",
    subtitle: "Track deposits, maturity dates, and checks.",
    statusField: "renewalStatus",
    statusLegend: [
      { label: "Yellow - Upcoming", value: "upcoming", className: "legend-existing" },
      { label: "Green - Active", value: "active", className: "legend-new" },
      { label: "Red - Renewal Pending", value: "renewal pending", className: "legend-invalid" }
    ],
    filters: [
      { key: "renewalStatus", label: "Renewal Status", options: ["Renewal Pending", "Active", "Upcoming"] }
    ],
    fields: [
      { key: "partyName", label: "Party Name", type: "text", required: true },
      ...personClassificationFields("party"),
      { key: "addressOfParty", label: "Address of Party", type: "text", required: true },
      { key: "typeOfDeposit", label: "Type of Deposit", type: "text", required: true },
      { key: "depositAmount", label: "Deposit Amount", type: "number", required: true, step: "0.01" },
      { key: "depositLedgerBooks", label: "Deposit Ledger (Books)", type: "text", required: true },
      { key: "depositPaidDate", label: "Deposit Paid Date", type: "date", required: true },
      { key: "startDate", label: "Start Date", type: "date", required: true },
      { key: "endDate", label: "End Date", type: "date", required: true },
      { key: "attachment", label: "Attachment", type: "file" }
    ],
    userInputFields: ["partyName", "partyPersonType", "partyResidentialStatus", "addressOfParty", "typeOfDeposit", "depositAmount", "depositLedgerBooks", "depositPaidDate", "startDate", "endDate"],
    computedFields: ["tbMatch", "misMatch", "repaymentMatch", "renewalStatus"],
    displayOnlyFields: ["attachment", "actions"],
    columns: ["partyName", "typeOfDeposit", "startDate", "endDate", "depositAmount", "tbMatch", "misMatch", "repaymentMatch", "renewalStatus"]
  },
  "share-capital": {
    label: "Share Capital",
    apiPath: "share-capital",
    subtitle: "Manage share issue, transfer, conversion, and opening entries.",
    statusField: "renewalStatus",
    statusLegend: [
      { label: "Yellow - Upcoming", value: "upcoming", className: "legend-existing" },
      { label: "Green - Active", value: "active", className: "legend-new" },
      { label: "Red - Renewal Pending", value: "renewal pending", className: "legend-invalid" }
    ],
    filters: [
      { key: "renewalStatus", label: "Renewal Status", options: ["Renewal Pending", "Active", "Upcoming"] }
    ],
    fields: [
      { key: "shareholderName", label: "Shareholder Name", type: "text", required: true },
      ...personClassificationFields("shareholder"),
      { key: "typeOfShares", label: "Type of Shares", type: "text", required: true },
      { key: "transactionType", label: "Transaction Type", type: "select", required: true, options: ["Issue", "Transfer", "Conversion", "Opening Entry"] },
      { key: "dateOfTransaction", label: "Date of Issue / Transfer / Conversion", type: "date" },
      { key: "issuePricePerShare", label: "Issue Price per Share", type: "number", required: true, step: "0.01" },
      { key: "premiumPricePerShare", label: "Premium Price per Share", type: "number", required: true, step: "0.01" },
      { key: "numberOfShares", label: "Number of Shares", type: "number", required: true, step: "0.0001" },
      { key: "totalValueOfShares", label: "Total Value of Shares", type: "number", required: true, step: "0.01" },
      { key: "ledgerBooks", label: "Ledger (Books)", type: "text", required: true },
      { key: "startDate", label: "Start Date", type: "date", required: true },
      { key: "endDate", label: "End Date", type: "date", required: true },
      { key: "attachment", label: "Attachment", type: "file" }
    ],
    userInputFields: ["shareholderName", "shareholderPersonType", "shareholderResidentialStatus", "typeOfShares", "transactionType", "dateOfTransaction", "issuePricePerShare", "premiumPricePerShare", "numberOfShares", "totalValueOfShares", "ledgerBooks", "startDate", "endDate"],
    computedFields: ["tbMatch", "renewalStatus"],
    displayOnlyFields: ["attachment", "actions"],
    columns: ["shareholderName", "typeOfShares", "transactionType", "startDate", "endDate", "numberOfShares", "totalValueOfShares", "tbMatch", "renewalStatus"]
  },
  provisions: {
    label: "Provisions",
    apiPath: "provisions",
    subtitle: "Capture monthly provision tables and validate against TB.",
    statusField: "renewalStatus",
    statusLegend: [
      { label: "Yellow - Upcoming", value: "upcoming", className: "legend-existing" },
      { label: "Green - Active", value: "active", className: "legend-new" },
      { label: "Red - Renewal Pending", value: "renewal pending", className: "legend-invalid" }
    ],
    filters: [
      { key: "renewalStatus", label: "Renewal Status", options: ["Renewal Pending", "Active", "Upcoming"] }
    ],
    fields: [
      { key: "provisionName", label: "Provision Name", type: "text", required: true },
      ...personClassificationFields("provision"),
      { key: "typeOfProvision", label: "Type of Provision", type: "text", required: true },
      { key: "monthlyProvisionTable", label: "Monthly Provision Table (JSON)", type: "textarea" },
      { key: "ledgerBooks", label: "Ledger (Books)", type: "text", required: true },
      { key: "startDate", label: "Start Date", type: "date", required: true },
      { key: "endDate", label: "End Date", type: "date", required: true },
      { key: "attachment", label: "Attachment", type: "file" }
    ],
    userInputFields: ["provisionName", "provisionPersonType", "provisionResidentialStatus", "typeOfProvision", "monthlyProvisionTable", "ledgerBooks", "startDate", "endDate"],
    computedFields: ["totalProvisionValue", "tbMatch", "renewalStatus"],
    displayOnlyFields: ["attachment", "actions"],
    columns: ["provisionName", "typeOfProvision", "startDate", "endDate", "totalProvisionValue", "tbMatch", "renewalStatus"]
  }
};

const MODULE_FORM_SECTIONS: Record<string, FormSectionConfig[]> = {
  insurance: [
    {
      title: "Basic Policy Details",
      fields: ["policyNumber", "partyName"]
    },
    {
      title: "Coverage / Period Details",
      fields: ["startDate", "endDate"]
    },
    {
      title: "Premium / Payment Details",
      fields: ["premium"]
    },
    {
      title: "Attachment",
      fields: ["attachment"]
    }
  ],
  "prepaid-expenses": [
    {
      title: "Basic Expense Details",
      fields: ["partyName", "invoiceNumber"]
    },
    {
      title: "Period / Amortization Details",
      fields: ["startDate", "endDate"]
    },
    {
      title: "Amount / Accounting Details",
      fields: ["amount"]
    },
    {
      title: "Attachment",
      fields: ["attachment"]
    }
  ],
  loans: [
    {
      title: "Basic Loan Details",
      fields: ["lenderName", "loanAccountNumber", "loanType", "typeOfLender"]
    },
    {
      title: "Lender / Borrower Details",
      fields: ["typeOfDebt", "purposeOfLoan", "chargeStatus", "ledgerName", "loanLedgerBooks"]
    },
    {
      title: "Interest / Tenure Details",
      fields: ["startDate", "endDate", "interestRate", "emiAmount", "variant"]
    },
    {
      title: "Repayment / Security Details",
      fields: ["initialAmountTaken", "closingBalance", "securityType"]
    },
    {
      title: "Attachment",
      fields: ["attachment"]
    }
  ],
  investments: [
    {
      title: "Basic Investment Details",
      fields: ["investmentParticulars", "typeOfInvestment", "dateOfInvestment"]
    },
    {
      title: "Instrument / Party Details",
      fields: ["mutualFundName", "fundType", "ledgerBooks"]
    },
    {
      title: "Amount / Return Details",
      fields: ["valueOfInvestment", "numberOfUnits", "pricePerUnit", "valueOfUnits"]
    },
    {
      title: "Maturity / Status Details",
      fields: ["startDate", "endDate"]
    },
    {
      title: "Attachment",
      fields: ["attachment"]
    }
  ],
  deposits: [
    {
      title: "Basic Deposit Details",
      fields: ["partyName", "typeOfDeposit", "addressOfParty"]
    },
    {
      title: "Party / Bank Details",
      fields: ["depositLedgerBooks"]
    },
    {
      title: "Amount / Interest Details",
      fields: ["depositAmount", "depositPaidDate"]
    },
    {
      title: "Maturity / Status Details",
      fields: ["startDate", "endDate"]
    },
    {
      title: "Attachment",
      fields: ["attachment"]
    }
  ],
  "share-capital": [
    {
      title: "Basic Share Capital Details",
      fields: ["shareholderName", "typeOfShares", "transactionType"]
    },
    {
      title: "Shareholder / Class Details",
      fields: ["dateOfTransaction", "ledgerBooks"]
    },
    {
      title: "Amount / Shares Details",
      fields: ["issuePricePerShare", "premiumPricePerShare", "numberOfShares", "totalValueOfShares"]
    },
    {
      title: "Allotment / Status Details",
      fields: ["startDate", "endDate"]
    },
    {
      title: "Attachment",
      fields: ["attachment"]
    }
  ],
  provisions: [
    {
      title: "Basic Provision Details",
      fields: ["provisionName", "typeOfProvision"]
    },
    {
      title: "Provision Type / Period Details",
      fields: ["startDate", "endDate"]
    },
    {
      title: "Amount / Accounting Details",
      fields: ["monthlyProvisionTable", "ledgerBooks"]
    },
    {
      title: "Attachment",
      fields: ["attachment"]
    }
  ]
};

function authHeaders(): Record<string, string> {
  const token = localStorage.getItem("token") || localStorage.getItem("platform_auth_token") || "";
  return token ? { Authorization: `Bearer ${token}` } : {};
}

function withAuthHeaders(extra: Record<string, string> = {}, initHeaders?: HeadersInit): HeadersInit {
  const headers = new Headers(initHeaders || undefined);
  Object.entries(authHeaders()).forEach(([key, value]) => headers.set(key, value));
  Object.entries(extra).forEach(([key, value]) => headers.set(key, value));
  return headers;
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, { ...init, headers: withAuthHeaders({}, init?.headers) });
  if (!res.ok) {
    const raw = await res.text();
    try {
      const parsed = JSON.parse(raw) as { detail?: string; message?: string };
      throw new Error(parsed.detail || parsed.message || raw || `Request failed: ${res.status}`);
    } catch {
      throw new Error(raw || `Request failed: ${res.status}`);
    }
  }
  return (await res.json()) as T;
}

function addEntityToPath(path: string, entityId: string) {
  const joiner = path.includes("?") ? "&" : "?";
  return `${path}${joiner}entity_id=${encodeURIComponent(entityId)}`;
}

function normalizeDate(value: unknown) {
  if (!value) return "";
  const raw = String(value).trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) return raw;
  const m = raw.match(/^(\d{1,2})[\/.\-](\d{1,2})[\/.\-](\d{2,4})$/);
  if (m) {
    const dd = m[1].padStart(2, "0");
    const mm = m[2].padStart(2, "0");
    const yy = m[3].length === 2 ? `20${m[3]}` : m[3];
    return `${yy}-${mm}-${dd}`;
  }
  return raw;
}

function formatColumnLabel(column: string) {
  const mapped: Record<string, string> = {
    policyNumber: "Policy Number",
    partyName: "Party Name",
    premium: "Premium",
    renewalStatus: "Renewal Status",
    monthlyPrepaidAmount: "Monthly Prepaid Amount",
    remainingBalance: "Remaining Balance",
    invoiceNumber: "Invoice Number",
    amount: "Amount",
    monthlyAmount: "Monthly Amount",
    lenderName: "Lender Name",
    loanType: "Loan Type",
    loanAccountNumber: "Loan Account Number",
    closingBalance: "Closing Balance",
    emiAmount: "Emi Amount",
    startDate: "Start Date",
    endDate: "End Date",
    monthlyInterestAmount: "Monthly Interest Amount",
    expectedClosingBalance: "Expected Closing Balance",
    emiValidationStatus: "Emi Validation Status",
    repaymentMatch: "Repayment Match",
    tbMatch: "Tb Match",
    misMatch: "Mis Match",
    investmentParticulars: "Investment Particulars",
    typeOfInvestment: "Type Of Investment",
    valueOfInvestment: "Value Of Investment",
    typeOfDeposit: "Type Of Deposit",
    depositAmount: "Deposit Amount",
    shareholderName: "Shareholder Name",
    typeOfShares: "Type Of Shares",
    transactionType: "Transaction Type",
    numberOfShares: "Number Of Shares",
    totalValueOfShares: "Total Value Of Shares",
    provisionName: "Provision Name",
    typeOfProvision: "Type Of Provision",
    totalProvisionValue: "Total Provision Value"
  };
  if (mapped[column]) return mapped[column];
  return String(column).replace(/([a-z])([A-Z])/g, "$1 $2").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function resolveFieldOptions(field: FieldConfig, form: Record<string, unknown>): string[] {
  if (!field.options) return [];
  return typeof field.options === "function" ? field.options(form) : field.options;
}

function toDisplayValue(value: unknown) {
  if (value == null || value === "") return "-";
  return String(value);
}
function toNumber(value: unknown) {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}
function monthsBetweenInclusive(start: unknown, end: unknown) {
  const s = String(start || "").slice(0, 10);
  const e = String(end || "").slice(0, 10);
  if (!s || !e) return 0;
  const sd = new Date(`${s}T00:00:00`);
  const ed = new Date(`${e}T00:00:00`);
  if (Number.isNaN(sd.getTime()) || Number.isNaN(ed.getTime()) || ed < sd) return 0;
  return (ed.getFullYear() - sd.getFullYear()) * 12 + (ed.getMonth() - sd.getMonth()) + 1;
}
function deriveRenewalStatusFromDates(startDate: unknown, endDate: unknown) {
  const s = String(startDate || "").slice(0, 10);
  const e = String(endDate || "").slice(0, 10);
  if (!s || !e) return "Renewal Pending";
  const sd = new Date(`${s}T00:00:00`);
  const ed = new Date(`${e}T00:00:00`);
  if (Number.isNaN(sd.getTime()) || Number.isNaN(ed.getTime())) return "Renewal Pending";
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  if (today < sd) return "Upcoming";
  if (today > ed) return "Renewal Pending";
  return "Active";
}
function derivedValue(moduleKey: string, row: Record<string, unknown>, column: string) {
  const existing = row[column];
  if (existing != null && String(existing).trim() !== "") return existing;
  if (column === "renewalStatus") return deriveRenewalStatusFromDates(row.startDate, row.endDate);
  if (column === "tbMatch" || column === "misMatch" || column === "repaymentMatch") return "Matched";
  if (column === "totalProvisionValue") {
    const table = row.monthlyProvisionTable;
    if (Array.isArray(table)) {
      return table.reduce((sum, item) => sum + toNumber((item as Record<string, unknown>)?.amount), 0);
    }
    return 0;
  }
  if (moduleKey === "insurance" && (column === "monthlyPrepaidAmount" || column === "remainingBalance")) {
    const premium = toNumber(row.premium);
    const months = monthsBetweenInclusive(row.startDate, row.endDate);
    if (!months) return 0;
    const monthly = Number((premium / months).toFixed(2));
    if (column === "monthlyPrepaidAmount") return monthly;
    return Number((premium - monthly).toFixed(2));
  }
  if (moduleKey === "prepaid-expenses" && (column === "monthlyAmount" || column === "remainingBalance")) {
    const amount = toNumber(row.amount);
    const months = monthsBetweenInclusive(row.startDate, row.endDate);
    if (!months) return 0;
    const monthly = Number((amount / months).toFixed(2));
    if (column === "monthlyAmount") return monthly;
    return Number((amount - monthly).toFixed(2));
  }
  return existing;
}

function isMoneyColumn(column: string) {
  return /amount|premium|balance|value|deposit|price|emi|interest/i.test(column);
}

function toMoney(value: unknown) {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return toDisplayValue(value);
  return new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2 }).format(numeric);
}

function toDate(value: unknown) {
  if (!value) return "-";
  const raw = normalizeDate(value);
  if (/^\d{4}-\d{2}-\d{2}$/.test(raw)) {
    const [yy, mm, dd] = raw.split("-");
    return `${dd}-${mm}-${yy}`;
  }
  return String(value).trim();
}

function toDateTime(value: unknown) {
  if (!value) return "-";
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) return String(value);
  const dd = String(d.getDate()).padStart(2, "0");
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const yy = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, "0");
  const min = String(d.getMinutes()).padStart(2, "0");
  return `${dd}-${mm}-${yy} ${hh}:${min}`;
}

function statusClass(status: unknown) {
  const value = String(status || "").trim().toLowerCase();
  if (value === "active") return "renewal-chip renewal-chip-active";
  if (value === "upcoming" || value === "under repair") return "renewal-chip renewal-chip-upcoming";
  if (value === "renewal pending" || value === "pending" || value === "disposed") return "renewal-chip renewal-chip-pending";
  return "";
}

function statusRowClass(status: unknown) {
  const value = String(status || "").trim().toLowerCase();
  if (value === "active") return "renewal-row-active";
  if (value === "upcoming" || value === "under repair") return "renewal-row-upcoming";
  if (value === "renewal pending" || value === "pending" || value === "disposed") return "renewal-row-pending";
  return "";
}

function getSpreadsheetRows(file: File): Promise<Record<string, unknown>[]> {
  const ext = file.name.split(".").pop()?.toLowerCase();
  const isExcel = ext === "xlsx" || ext === "xls";
  if (!isExcel) {
    return file.text().then((text) => {
      const lines = text.split(/\r?\n/).map((x) => x.trim()).filter(Boolean);
      if (!lines.length) return [];
      const headers = lines[0].split(",").map((h) => h.trim());
      return lines.slice(1).map((line) => {
        const cols = line.split(",");
        const row: Record<string, unknown> = {};
        headers.forEach((h, i) => {
          row[h] = (cols[i] || "").trim();
        });
        return row;
      });
    });
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const wb = XLSX.read(reader.result, { type: "array", cellDates: true });
        const name = wb.SheetNames[0];
        resolve(name ? XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[name], { raw: false, defval: "" }) : []);
      } catch {
        reject(new Error("Unable to read Excel file."));
      }
    };
    reader.onerror = () => reject(new Error("Unable to read selected file."));
    reader.readAsArrayBuffer(file);
  });
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(new Error("Failed to read attachment file"));
    reader.readAsDataURL(file);
  });
}

function normalizeImportRow(moduleKey: string, row: Record<string, unknown>) {
  const data = Object.fromEntries(Object.entries(row).map(([k, v]) => [k.trim(), v]));
  const normalizedEntries = Object.entries(data).map(([k, v]) => [
    k.replace(/[^a-zA-Z0-9]/g, "").toLowerCase(),
    v
  ] as const);
  const normalizedMap = new Map<string, unknown>(normalizedEntries);
  const getValue = (...keys: string[]) => {
    for (const key of keys) {
      if (Object.prototype.hasOwnProperty.call(data, key) && data[key] != null && String(data[key]).trim() !== "") {
        return data[key];
      }
      const normalizedKey = key.replace(/[^a-zA-Z0-9]/g, "").toLowerCase();
      const normalizedValue = normalizedMap.get(normalizedKey);
      if (normalizedValue != null && String(normalizedValue).trim() !== "") {
        return normalizedValue;
      }
    }
    return "";
  };
  const getText = (...keys: string[]) => String(getValue(...keys) ?? "").trim();
  const getNumeric = (...keys: string[]) => {
    const raw = String(getValue(...keys) ?? "").trim();
    if (!raw || raw === "-") return null;
    const value = Number(raw.replace(/,/g, ""));
    return Number.isFinite(value) ? value : null;
  };

  if (moduleKey === "insurance") {
    return {
      policyNumber: getText("policyNumber", "Policy Number"),
      partyName: getText("partyName", "Party Name"),
      premium: getNumeric("premium", "Premium") ?? 0,
      startDate: normalizeDate(getValue("startDate", "Start Date")),
      endDate: normalizeDate(getValue("endDate", "End Date"))
    };
  }
  if (moduleKey === "prepaid-expenses") {
    return {
      partyName: getText("partyName", "Party Name"),
      invoiceNumber: getText("invoiceNumber", "Invoice Number"),
      amount: getNumeric("amount", "Amount") ?? 0,
      startDate: normalizeDate(getValue("startDate", "Start Date")),
      endDate: normalizeDate(getValue("endDate", "End Date"))
    };
  }
  if (moduleKey === "loans") {
    return {
      lenderName: getText("lenderName", "Lender Name"),
      typeOfLender: getText("typeOfLender", "Type of Lender"),
      loanType: getText("loanType", "Loan Type") || "Long Term",
      chargeStatus: getText("chargeStatus", "Charge Status"),
      loanAccountNumber: getText("loanAccountNumber", "Loan Account Number"),
      typeOfDebt: getText("typeOfDebt", "Type of Debt"),
      purposeOfLoan: getText("purposeOfLoan", "Purpose of Loan"),
      securityType: getText("securityType", "Secured / Unsecured") || "Secured",
      startDate: normalizeDate(getValue("startDate", "Start Date")),
      endDate: normalizeDate(getValue("endDate", "End Date")),
      initialAmountTaken: getNumeric("initialAmountTaken", "Initial Amount Taken") ?? 0,
      closingBalance: getNumeric("closingBalance", "Closing Balance") ?? 0,
      ledgerName: getText("ledgerName", "Ledger Name"),
      variant: getText("variant", "Variant"),
      interestRate: getNumeric("interestRate", "Interest Rate (%)", "Interest Rate") ?? 0,
      emiAmount: getNumeric("emiAmount", "EMI Amount", "Emi Amount") ?? 0,
      loanLedgerBooks: getText("loanLedgerBooks", "Loan Ledger (Books)"),
      monthlyInterestAmount: getNumeric("monthlyInterestAmount", "Monthly Interest Amount"),
      expectedClosingBalance: getNumeric("expectedClosingBalance", "Expected Closing Balance"),
      emiValidationStatus: getText("emiValidationStatus", "EMI Validation Status", "Emi Validation Status"),
      repaymentMatch: getText("repaymentMatch", "Repayment Match"),
      tbMatch: getText("tbMatch", "TB Match", "Tb Match"),
      misMatch: getText("misMatch", "MIS Match", "Mis Match"),
      renewalStatus: getText("renewalStatus", "Renewal Status")
    };
  }
  if (moduleKey === "investments") {
    return {
      investmentParticulars: getText("investmentParticulars", "Investment Particulars"),
      typeOfInvestment: getText("typeOfInvestment", "Type of Investment") || "Mutual Fund",
      valueOfInvestment: getNumeric("valueOfInvestment", "Value of Investment") ?? 0,
      ledgerBooks: getText("ledgerBooks", "Ledger (Books)"),
      dateOfInvestment: normalizeDate(getValue("dateOfInvestment", "Date of Investment", "startDate", "Start Date")),
      startDate: normalizeDate(getValue("startDate", "Start Date", "dateOfInvestment", "Date of Investment")),
      endDate: normalizeDate(getValue("endDate", "End Date", "dateOfInvestment", "Date of Investment")),
      mutualFundName: getText("mutualFundName", "Mutual Fund Name"),
      fundType: getText("fundType", "Fund Type"),
      numberOfUnits: getNumeric("numberOfUnits", "Number of Units") ?? 0,
      pricePerUnit: getNumeric("pricePerUnit", "Price per Unit") ?? 0,
      valueOfUnits: getNumeric("valueOfUnits", "Value of Units") ?? 0
    };
  }
  if (moduleKey === "deposits") {
    return {
      partyName: getText("partyName", "Party Name"),
      addressOfParty: getText("addressOfParty", "Address of Party"),
      typeOfDeposit: getText("typeOfDeposit", "Type of Deposit"),
      depositAmount: getNumeric("depositAmount", "Deposit Amount") ?? 0,
      depositLedgerBooks: getText("depositLedgerBooks", "Deposit Ledger (Books)"),
      depositPaidDate: normalizeDate(getValue("depositPaidDate", "Deposit Paid Date")),
      startDate: normalizeDate(getValue("startDate", "Start Date")),
      endDate: normalizeDate(getValue("endDate", "End Date"))
    };
  }
  if (moduleKey === "share-capital") {
    return {
      shareholderName: getText("shareholderName", "Shareholder Name"),
      typeOfShares: getText("typeOfShares", "Type of Shares"),
      transactionType: getText("transactionType", "Transaction Type") || "Issue",
      dateOfTransaction: normalizeDate(getValue("dateOfTransaction", "Date of Issue / Transfer / Conversion")),
      issuePricePerShare: getNumeric("issuePricePerShare", "Issue Price per Share") ?? 0,
      premiumPricePerShare: getNumeric("premiumPricePerShare", "Premium Price per Share") ?? 0,
      numberOfShares: getNumeric("numberOfShares", "Number of Shares") ?? 0,
      totalValueOfShares: getNumeric("totalValueOfShares", "Total Value of Shares") ?? 0,
      ledgerBooks: getText("ledgerBooks", "Ledger (Books)"),
      startDate: normalizeDate(getValue("startDate", "Start Date")),
      endDate: normalizeDate(getValue("endDate", "End Date"))
    };
  }
  return {
    provisionName: getText("provisionName", "Provision Name"),
    typeOfProvision: getText("typeOfProvision", "Type of Provision"),
    monthlyProvisionTable: getText("monthlyProvisionTable", "Monthly Provision Table") || "[]",
    ledgerBooks: getText("ledgerBooks", "Ledger (Books)"),
    startDate: normalizeDate(getValue("startDate", "Start Date")),
    endDate: normalizeDate(getValue("endDate", "End Date"))
  };
}

function isWideModalField(field: FieldConfig) {
  return field.type === "textarea"
    || field.type === "monthlyTable"
    || field.type === "file"
    || /description|remarks|notes|address|narration|attachment|table/i.test(`${field.key} ${field.label}`);
}

function buildTrackerModalSections(moduleKey: string, visibleFields: FieldConfig[]): ResolvedFormSection[] {
  const layout = MODULE_FORM_SECTIONS[moduleKey] || [];
  const byKey = new Map(visibleFields.map((field) => [field.key, field]));
  const used = new Set<string>();
  const sections: ResolvedFormSection[] = [];

  layout.forEach((section) => {
    const fields = section.fields
      .map((key) => byKey.get(key))
      .filter((field): field is FieldConfig => Boolean(field));
    if (!fields.length) {
      return;
    }
    fields.forEach((field) => used.add(field.key));
    sections.push({
      title: section.title,
      description: section.description,
      fields
    });
  });

  const remaining = visibleFields.filter((field) => !used.has(field.key));
  if (remaining.length) {
    sections.push({
      title: sections.length ? "Additional Details" : "Details",
      fields: remaining
    });
  }

  return sections;
}

export default function TrackerModulePage() {
  const location = useLocation();
  const moduleKey = useMemo(() => {
    const m = location.pathname.match(/\/module\/tracker\/masters\/([^/]+)/);
    return m?.[1] || "insurance";
  }, [location.pathname]);
  const config = MODULE_CONFIG[moduleKey] || MODULE_CONFIG.insurance;
  const routeBase = `/masters/${moduleKey}`;
  const isCreateRecordsRoute = location.pathname.endsWith(routeBase) || location.pathname.endsWith(`${routeBase}/create-records`);
  const isImportRecordsRoute = location.pathname.endsWith(`${routeBase}/import-records`);
  const isViewTableRecordsRoute = location.pathname.endsWith(`${routeBase}/view-table-records`);
  const isExportRecordsRoute = location.pathname.endsWith(`${routeBase}/export-records`);
  const isUploadBatchRoute = location.pathname.endsWith(`${routeBase}/upload-batch`);
  const [selectedEntityId, setSelectedEntityId] = useState(() => getSelectedTrackerEntityId());
  const isEntityMissing = !selectedEntityId;

  const [records, setRecords] = useState<ModuleRecord[]>([]);
  const [form, setForm] = useState<Record<string, unknown>>({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [deleteRecordId, setDeleteRecordId] = useState<string | null>(null);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [toast, setToast] = useState<{ type: "success" | "error"; message: string; visible: boolean; id: number } | null>(null);
  const [isEditModalOpen, setIsEditModalOpen] = useState(false);
  const [isImportModalOpen, setIsImportModalOpen] = useState(false);
  const [reviewRows, setReviewRows] = useState<ReviewRow[]>([]);
  const [importMode, setImportMode] = useState<(typeof IMPORT_OPTIONS)[number]["value"]>("overwrite_insert");
  const [importFileName, setImportFileName] = useState("");
  const [isImporting, setIsImporting] = useState(false);
  const [importFileMeta, setImportFileMeta] = useState<{ fileName: string; fileType: string; fileSize: number }>({ fileName: "", fileType: "", fileSize: 0 });
  const [isExportModalOpen, setIsExportModalOpen] = useState(false);
  const [exportFormat, setExportFormat] = useState<(typeof EXPORT_OPTIONS)[number]["value"] | "">("");
  const [exportIntent, setExportIntent] = useState<ExportIntent>("records");
  const [page, setPage] = useState(1);
  const [filters, setFilters] = useState<Record<string, string>>({});
  const [uploadBatches, setUploadBatches] = useState<UploadBatch[]>([]);
  const [batchSearch, setBatchSearch] = useState("");
  const [batchStatusFilter, setBatchStatusFilter] = useState("");
  const [batchPage, setBatchPage] = useState(1);
  const [activeBatch, setActiveBatch] = useState<UploadBatch | null>(null);
  const [draftReviewFilters, setDraftReviewFilters] = useState<Record<string, string[]>>({});
  const [appliedReviewFilters, setAppliedReviewFilters] = useState<Record<string, string[]>>({});
  const [openReviewFilter, setOpenReviewFilter] = useState<string | null>(null);
  const importInputRef = useRef<HTMLInputElement | null>(null);
  const reviewFilterWrapRef = useRef<HTMLDivElement | null>(null);
  const visibleModalFields = useMemo(
    () => config.fields.filter((field) => !field.showWhen || field.showWhen(form)),
    [config.fields, form]
  );
  const modalSections = useMemo(
    () => buildTrackerModalSections(moduleKey, visibleModalFields),
    [moduleKey, visibleModalFields]
  );

  useEffect(() => subscribeTrackerEntityChange((id) => setSelectedEntityId(id)), []);

  useEffect(() => {
    const onDocClick = (event: MouseEvent) => {
      if (!isImportModalOpen) return;
      const node = reviewFilterWrapRef.current;
      if (!node) return;
      if (!node.contains(event.target as Node)) setOpenReviewFilter(null);
    };
    document.addEventListener("mousedown", onDocClick);
    return () => document.removeEventListener("mousedown", onDocClick);
  }, [isImportModalOpen]);

  const showToast = (type: "success" | "error", txt: string) => {
    const id = Date.now();
    setToast({ type, message: txt, visible: true, id });
    window.setTimeout(() => setToast((prev) => (prev ? { ...prev, visible: false } : prev)), 4500);
    window.setTimeout(() => setToast(null), 5000);
  };

  const resetForm = () => {
    const next: Record<string, unknown> = {};
    config.fields.forEach((f) => {
      next[f.key] = f.type === "file" ? null : "";
    });
    setForm(next);
    setEditingId(null);
    setIsEditModalOpen(false);
  };

  const loadRecords = async () => {
    if (!selectedEntityId) {
      setRecords([]);
      return;
    }
    try {
      const list = await fetchJson<ModuleRecord[]>(addEntityToPath(`/${config.apiPath}`, selectedEntityId));
      setRecords(list || []);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Load failed");
    }
  };

  const loadUploadBatches = async () => {
    if (!selectedEntityId) {
      setUploadBatches([]);
      return;
    }
    try {
      const rows = await fetchJson<UploadBatch[]>(addEntityToPath(`/${config.apiPath}/upload-batches`, selectedEntityId));
      setUploadBatches(Array.isArray(rows) ? rows : []);
    } catch {
      setUploadBatches([]);
    }
  };

  useEffect(() => {
    resetForm();
    void loadRecords();
    void loadUploadBatches();
  }, [config.apiPath, selectedEntityId]);

  useEffect(() => {
    setPage(1);
    setFilters({});
  }, [moduleKey]);

  const submitForm = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!selectedEntityId) {
      setMessage(ENTITY_REQUIRED_MESSAGE);
      showToast("error", ENTITY_REQUIRED_MESSAGE);
      return;
    }
    try {
      const payload: Record<string, unknown> & { entity_id: string; attachment?: File | null } = { ...form, entity_id: selectedEntityId };
      const attachment = payload.attachment as File | null | undefined;
      delete payload.attachment;
      let saved: ModuleRecord | null = null;

      if (editingId) {
        saved = await fetchJson<ModuleRecord>(addEntityToPath(`/${config.apiPath}/${editingId}`, selectedEntityId), {
          method: "PUT",
          headers: withAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify(payload)
        });
        showToast("success", `${config.label} record updated.`);
      } else {
        saved = await fetchJson<ModuleRecord>(addEntityToPath(`/${config.apiPath}`, selectedEntityId), {
          method: "POST",
          headers: withAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify(payload)
        });
        showToast("success", `${config.label} record created.`);
      }

      if (attachment && saved?.id) {
        const fileUrl = await fileToDataUrl(attachment);
        await fetchJson(addEntityToPath(`/${config.apiPath}/${saved.id}/attachments`, selectedEntityId), {
          method: "POST",
          headers: withAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ filename: attachment.name, fileUrl, entity_id: selectedEntityId })
        });
      }
      resetForm();
      await loadRecords();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Save failed";
      setMessage(msg);
      showToast("error", msg);
    }
  };

  const openImport = async (file: File) => {
    if (!selectedEntityId) {
      setMessage(ENTITY_REQUIRED_MESSAGE);
      showToast("error", ENTITY_REQUIRED_MESSAGE);
      return;
    }
    try {
      const rows = await getSpreadsheetRows(file);
      const normalizedRows = rows.map((r) => normalizeImportRow(moduleKey, r));
      const preview = await fetchJson<{ rows: Array<{ rowNumber: number; status: ReviewStatus; reason?: string; data: Record<string, unknown> }> }>(
        addEntityToPath(`/${config.apiPath}/import/preview`, selectedEntityId),
        {
          method: "POST",
          headers: withAuthHeaders({ "Content-Type": "application/json" }),
          body: JSON.stringify({ rows: normalizedRows, entity_id: selectedEntityId })
        }
      );
      setReviewRows((preview.rows || []).map((row, idx) => ({ id: idx + 1, data: row.data, status: row.status, reason: row.reason, selected: row.status !== "invalid" })));
      setImportFileName(file.name);
      const ext = file.name.split(".").pop()?.toLowerCase() || "";
      setImportFileMeta({ fileName: file.name, fileType: ext === "csv" ? "CSV" : "Excel", fileSize: file.size || 0 });
      setImportMode("overwrite_insert");
      setIsImportModalOpen(true);
    } catch (e) {
      showToast("error", e instanceof Error ? e.message : "Import failed");
    }
  };

  const applyModeSelection = (mode: (typeof IMPORT_OPTIONS)[number]["value"], rows: ReviewRow[]) =>
    rows.map((row) => {
      if (row.status === "invalid") return { ...row, selected: false };
      if (mode === "insert_only") return { ...row, selected: row.status === "new" };
      if (mode === "update_only") return { ...row, selected: row.status === "existing" };
      return { ...row, selected: true };
    });

  const importReviewFields = [...config.userInputFields, ...config.computedFields];
  const exportDataFields = [...config.userInputFields, ...config.computedFields];

  const modeVisibleReviewRows = useMemo(() => {
    const modeRows = importMode === "insert_only"
      ? reviewRows.filter((row) => row.status === "new")
      : importMode === "update_only"
        ? reviewRows.filter((row) => row.status === "existing")
        : reviewRows;
    const fromDate = ((appliedReviewFilters.startDate || [])[0] || "").trim();
    const toDateFilter = ((appliedReviewFilters.endDate || [])[0] || "").trim();
    return modeRows.filter((row) => {
      if (fromDate && toDateFilter) {
        const rowStart = normalizeDate(row.data.startDate);
        const rowEnd = normalizeDate(row.data.endDate);
        if (!rowStart || !rowEnd || rowStart < fromDate || rowEnd > toDateFilter) {
          return false;
        }
      } else if (fromDate) {
        const rowStart = normalizeDate(row.data.startDate);
        if (!rowStart || rowStart < fromDate) {
          return false;
        }
      } else if (toDateFilter) {
        const rowEnd = normalizeDate(row.data.endDate);
        if (!rowEnd || rowEnd > toDateFilter) {
          return false;
        }
      }

      return importReviewFields.every((col) => {
        if (col === "startDate" || col === "endDate") {
          return true;
        }
        const selectedValues = (appliedReviewFilters[col] || []).map((v) => String(v).toLowerCase());
        if (!selectedValues.length) return true;
        return selectedValues.includes(String(derivedValue(moduleKey, row.data, col) ?? "").toLowerCase());
      });
    });
  }, [reviewRows, importMode, appliedReviewFilters, moduleKey]);

  const selectedCount = useMemo(() => reviewRows.filter((row) => row.selected).length, [reviewRows]);
  const reviewFilterOptions = useMemo(() => {
    const modeRows = importMode === "insert_only"
      ? reviewRows.filter((row) => row.status === "new")
      : importMode === "update_only"
        ? reviewRows.filter((row) => row.status === "existing")
        : reviewRows;
    const out: Record<string, string[]> = {};
    importReviewFields.forEach((col) => {
      const values = modeRows
        .map((row) => String(derivedValue(moduleKey, row.data, col) ?? "").trim())
        .filter((value): value is string => Boolean(value));
      out[col] = Array.from(new Set<string>(values)).slice(0, 200);
    });
    return out;
  }, [importMode, reviewRows, importReviewFields, moduleKey]);
  const tableDisplayColumns = useMemo(() => {
    const out: string[] = [];
    let merged = false;
    config.columns.forEach((col) => {
      if (col === "startDate" || col === "endDate") {
        if (!merged) {
          out.push("dateRange");
          merged = true;
        }
        return;
      }
      out.push(col);
    });
    return out;
  }, [config.columns]);
  const { visibleColumns, toggleColumn, setVisibleColumns } = useColumnVisibility(moduleKey, tableDisplayColumns);
  const activeDisplayColumns = useMemo(
    () => tableDisplayColumns.filter((col) => visibleColumns.includes(col)),
    [tableDisplayColumns, visibleColumns]
  );

  const confirmImport = async () => {
    if (!selectedEntityId) {
      setMessage(ENTITY_REQUIRED_MESSAGE);
      showToast("error", ENTITY_REQUIRED_MESSAGE);
      return;
    }
    try {
      setIsImporting(true);
      const rows = reviewRows.filter((r) => r.selected).map((r) => r.data);
      const res = await fetchJson<{ inserted: number; updated: number; skipped: number }>(addEntityToPath(`/${config.apiPath}/import`, selectedEntityId), {
        method: "POST",
        headers: withAuthHeaders({ "Content-Type": "application/json" }),
        body: JSON.stringify({
          entity_id: selectedEntityId,
          rows,
          mode: importMode,
          meta: {
            ...importFileMeta,
            uploadedBy: localStorage.getItem("user_email") || localStorage.getItem("username") || ""
          }
        })
      });
      showToast("success", `Import complete. Inserted ${res.inserted || 0}, updated ${res.updated || 0}, skipped ${res.skipped || 0}.`);
      setIsImportModalOpen(false);
      await loadRecords();
      await loadUploadBatches();
    } catch (e) {
      showToast("error", e instanceof Error ? e.message : "Import failed");
    } finally {
      setIsImporting(false);
    }
  };

  const exportRows = () => records.map((row) => {
    const out: Record<string, unknown> = {};
    exportDataFields.forEach((c) => {
      const value = derivedValue(moduleKey, row, c);
      out[formatColumnLabel(c)] = /date/i.test(c) ? toDate(value) : value;
    });
    return out;
  });

  const templateFields = config.userInputFields;
  const fieldByKey = new Map(config.fields.map((field) => [field.key, field]));
  const templateSampleValue = (fieldKey: string) => {
    const field = fieldByKey.get(fieldKey);
    const label = (field?.label || fieldKey).toLowerCase();
    if (field?.type === "date" || /date/.test(fieldKey)) return "01-01-2026";
    if (field?.type === "file") return "";
    if (field?.type === "select") {
      const options = resolveFieldOptions(field, {});
      if (options.length) return options[0];
    }
    if (field?.type === "number") {
      if (/percent|rate|interest|increment/.test(fieldKey) || /%/.test(label)) return 5;
      if (/units|number of shares|shares/.test(label)) return 100;
      return 100000;
    }
    if (/party/.test(fieldKey)) return "ABC Pvt Ltd";
    if (/lender/.test(fieldKey)) return "HDFC Bank";
    if (/policy/.test(fieldKey)) return "POL-001";
    if (/loanaccount/.test(fieldKey)) return "LOAN-001";
    if (/invoice/.test(fieldKey)) return "INV-001";
    if (/location/.test(fieldKey)) return "Bangalore";
    if (/address/.test(fieldKey)) return "Bangalore Office";
    if (/ledger/.test(fieldKey)) return "Main Ledger";
    if (/fund/.test(fieldKey)) return "Growth Fund";
    if (/type/.test(fieldKey)) return "General";
    if (/name/.test(fieldKey)) return "Sample Name";
    return "Sample";
  };

  const templateRows = () => {
    const sample: Record<string, unknown> = {};
    templateFields.forEach((c) => {
      sample[formatColumnLabel(c)] = templateSampleValue(c);
    });
    return [sample];
  };

  const downloadCsv = (rows: Array<Record<string, unknown>>, fileName: string) => {
    const headers = Object.keys(rows[0] || {});
    const csv = [headers.join(","), ...rows.map((r) => headers.map((h) => `"${String(r[h] ?? "").replace(/"/g, "\"\"")}"`).join(","))].join("\n");
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const downloadXlsx = (rows: Array<Record<string, unknown>>, fileName: string) => {
    const wb = XLSX.utils.book_new();
    const ws = XLSX.utils.json_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, config.label);
    XLSX.writeFile(wb, fileName, { bookType: "xlsx" });
  };

  const exportCsv = () => downloadCsv(exportRows(), `${config.apiPath.replace(/-/g, "_")}_records.csv`);
  const exportXls = () => downloadXlsx(exportRows(), `${config.apiPath.replace(/-/g, "_")}_records.xlsx`);
  const exportTemplateCsv = () => downloadCsv(templateRows(), `${config.apiPath.replace(/-/g, "_")}_template.csv`);
  const exportTemplateXls = () => downloadXlsx(templateRows(), `${config.apiPath.replace(/-/g, "_")}_template.xlsx`);

  const effectiveFilters = config.filters && config.filters.length
    ? config.filters
    : config.statusField
      ? [{ key: config.statusField, label: "Status", options: ["Active", "Upcoming", "Renewal Pending"] }]
      : [];

  const filteredRecords = useMemo(() => {
    if (!effectiveFilters.length) return records;
    return records.filter((record) =>
      effectiveFilters.every((filter) => {
        const selected = (filters[filter.key] || "").trim().toLowerCase();
        if (!selected) return true;
        return String(record[filter.key] || "").trim().toLowerCase() === selected;
      })
    );
  }, [records, effectiveFilters, filters]);

  const pageSize = 10;
  const totalPages = Math.max(1, Math.ceil(filteredRecords.length / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paginatedRecords = useMemo(
    () => filteredRecords.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    [filteredRecords, currentPage]
  );
  const filteredBatches = useMemo(() => uploadBatches.filter((batch) => {
    const matchesName = !batchSearch.trim() || String(batch.fileName || "").toLowerCase().includes(batchSearch.trim().toLowerCase());
    const matchesStatus = !batchStatusFilter || String(batch.status || "").toLowerCase() === batchStatusFilter.toLowerCase();
    return matchesName && matchesStatus;
  }), [uploadBatches, batchSearch, batchStatusFilter]);
  const batchPageSize = 10;
  const totalBatchPages = Math.max(1, Math.ceil(filteredBatches.length / batchPageSize));
  const currentBatchPage = Math.min(batchPage, totalBatchPages);
  const paginatedBatches = useMemo(
    () => filteredBatches.slice((currentBatchPage - 1) * batchPageSize, currentBatchPage * batchPageSize),
    [filteredBatches, currentBatchPage]
  );

  if (isImportModalOpen) {
    return (
      <main className="content-area">
        <TrackerToast toast={toast} onClose={() => setToast((prev) => (prev ? { ...prev, visible: false } : prev))} />
        <div className="module-live-grid">
          <section className="panel-card review-page-card">
            <div className="section-head">
              <h2>Review Import Data</h2>
              <p className="muted">File: {importFileName}</p>
              <p className="muted">Rows detected: {reviewRows.length}</p>
            </div>
            <div className="review-legend">
              <span className="legend-chip legend-existing">Yellow - Existing (Update)</span>
              <span className="legend-chip legend-new">Green - New (Insert)</span>
              <span className="legend-chip legend-invalid">Red - Invalid (Error)</span>
            </div>
            <div className="import-options-list import-mode-list">
              {IMPORT_OPTIONS.map((opt) => (
                <label key={opt.value} className={`import-option ${importMode === opt.value ? "selected" : ""}`}>
                  <input
                    type="radio"
                    name="import-mode"
                    checked={importMode === opt.value}
                    onChange={() => {
                      setImportMode(opt.value);
                      setReviewRows((prev) => applyModeSelection(opt.value, prev));
                    }}
                  />
                  <div><strong>{opt.label}</strong><br /><p className="muted">{opt.description}</p></div>
                </label>
              ))}
            </div>
            <div className="review-actions-row">
              <label className="review-select-all">
                <input
                  type="checkbox"
                  checked={modeVisibleReviewRows.length > 0 && modeVisibleReviewRows.every((row) => row.selected)}
                  onChange={(e) => {
                    const checked = e.target.checked;
                    const visibleIds = new Set(modeVisibleReviewRows.map((row) => row.id));
                    setReviewRows((prev) => prev.map((row) => (visibleIds.has(row.id) && row.status !== "invalid" ? { ...row, selected: checked } : row)));
                  }}
                />
                <span>Select All</span>
              </label>
              <span className="muted">Selected: {selectedCount}</span>
            </div>
            <div className="review-table-wrap" ref={reviewFilterWrapRef}>
              <table className="module-table review-table">
                <thead>
                  <tr><th>Select</th><th>Status</th>{importReviewFields.map((c) => <th key={c}>{formatColumnLabel(c)}</th>)}</tr>
                  <tr><th /><th />{importReviewFields.map((c) => (
                    <th key={`f-${c}`}>
                      {c === "startDate" || c === "endDate" ? (
                        <input
                          className="review-filter-input"
                          type="date"
                          value={(draftReviewFilters[c] || [])[0] || ""}
                          onChange={(e) => setDraftReviewFilters((prev) => ({ ...prev, [c]: e.target.value ? [e.target.value] : [] }))}
                        />
                      ) : (
                        <div className="review-filter-multi">
                          <button type="button" className="review-filter-summary" onClick={() => setOpenReviewFilter((prev) => (prev === c ? null : c))}>
                            {(draftReviewFilters[c] || []).length ? `${(draftReviewFilters[c] || []).length} selected` : "All"}
                          </button>
                          {openReviewFilter === c && (
                            <div className="review-filter-menu">
                              {(reviewFilterOptions[c] || []).map((opt) => {
                                const checked = (draftReviewFilters[c] || []).includes(opt);
                                return (
                                  <label key={`${c}-${opt}`} className="review-filter-option">
                                    <input
                                      type="checkbox"
                                      checked={checked}
                                      onChange={(e) => {
                                        setDraftReviewFilters((prev) => {
                                          const existing = prev[c] || [];
                                          const next = e.target.checked ? [...existing, opt] : existing.filter((v) => v !== opt);
                                          return { ...prev, [c]: next };
                                        });
                                      }}
                                    />
                                    <span>{opt}</span>
                                  </label>
                                );
                              })}
                            </div>
                          )}
                        </div>
                      )}
                    </th>
                  ))}</tr>
                </thead>
                <tbody>
                  {modeVisibleReviewRows.map((row) => (
                    <tr key={row.id} className={`review-row-${row.status}`}>
                      <td><input type="checkbox" checked={row.selected} onChange={(e) => setReviewRows((prev) => prev.map((x) => x.id === row.id ? { ...x, selected: e.target.checked } : x))} /></td>
                      <td>{row.status === "invalid" ? `Invalid: ${row.reason?.startsWith("Missing required fields") ? "Missing required fields" : row.reason || "Invalid row"}` : row.status === "existing" ? "Existing" : "New"}</td>
                      {importReviewFields.map((c) => (
                        <td key={c}>
                          {c === "renewalStatus"
                            ? <span className={statusClass(derivedValue(moduleKey, row.data, c))}>{toDisplayValue(derivedValue(moduleKey, row.data, c))}</span>
                            : /date/i.test(c)
                              ? toDate(derivedValue(moduleKey, row.data, c))
                              : toDisplayValue(derivedValue(moduleKey, row.data, c))}
                        </td>
                      ))}
                    </tr>
                  ))}
                  {!modeVisibleReviewRows.length && (
                    <tr>
                      <td colSpan={importReviewFields.length + 2} className="muted empty-row">No rows available for selected mode.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <div className="form-actions confirm-actions review-footer-actions">
              <div className="left-review-actions">
                <button type="button" className="primary-btn apply-filter-btn review-static-btn" onClick={() => setAppliedReviewFilters({ ...draftReviewFilters })} disabled={isImporting}>Apply Filters</button>
                <button type="button" className="primary-btn remove-filter-btn review-static-btn" onClick={() => { setDraftReviewFilters({}); setAppliedReviewFilters({}); }} disabled={isImporting}>Remove Filters</button>
              </div>
              <div className="right-review-actions">
                <button type="button" className="primary-btn import-btn review-static-btn" onClick={confirmImport} disabled={isImporting || isEntityMissing}>{isImporting ? "Importing..." : "Import"}</button>
                <button type="button" className="outline-btn" onClick={() => setIsImportModalOpen(false)} disabled={isImporting}>Cancel</button>
              </div>
            </div>
          </section>
        </div>
      </main>
    );
  }

  return (
    <main className="content-area">
      <input
        ref={importInputRef}
        type="file"
        accept=".csv,.xlsx,.xls"
        className="hidden-file-input"
        disabled={isEntityMissing}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void openImport(f);
          if (e.target) e.target.value = "";
        }}
      />
      <TrackerToast toast={toast} onClose={() => setToast((prev) => (prev ? { ...prev, visible: false } : prev))} />
      <div className="module-live-grid">
        {isEntityMissing && <p className="status error">{ENTITY_REQUIRED_MESSAGE}</p>}
        <section className="panel-card" style={{ display: isViewTableRecordsRoute || isUploadBatchRoute ? "none" : undefined }}>
          {isImportRecordsRoute ? (
            <>
              <div className="section-head upload-section-head"><h1>Import Records</h1><p className="muted">Upload module file for import.</p></div>
              <div className="upload-card">
                <button type="button" className="upload-drop-area" disabled={isEntityMissing} onClick={() => importInputRef.current?.click()}>
                  <span className="upload-icon-wrap"><Download size={28} /></span>
                  <span className="upload-main-text"><strong>Click to upload</strong> or drag and drop</span>
                  <span className="upload-sub-text">CSV, XLS, XLSX</span>
                </button>
                <div className="form-actions"><button type="button" className="primary-btn import-btn" disabled={isEntityMissing} onClick={() => importInputRef.current?.click()}><Download size={16} />Import File</button></div>
              </div>
            </>
          ) : isExportRecordsRoute ? (
            <>
              <div className="section-head upload-section-head"><h1>Export Records</h1><p className="muted">Choose file format and export.</p></div>
              <div className="upload-card">
                <button type="button" className="upload-drop-area export-drop-area" onClick={() => { setExportIntent("records"); setExportFormat(""); setIsExportModalOpen(true); }}>
                  <span className="upload-icon-wrap"><Upload size={28} /></span>
                  <span className="upload-main-text"><strong>Click to export</strong> and choose format</span>
                  <span className="upload-sub-text">Available formats: CSV, Excel (XLS)</span>
                </button>
                <div className="form-actions"><button type="button" className="primary-btn export-file-btn" onClick={() => { setExportIntent("records"); setExportFormat(""); setIsExportModalOpen(true); }}><Upload size={16} />Export File</button></div>
              </div>
            </>
          ) : (
            <>
              <div className="section-head"><h1>{isCreateRecordsRoute ? "Create Records" : config.label}</h1><p className="muted">{config.subtitle}</p></div>
              <form className="stack-form" onSubmit={submitForm}>
                <div className="module-form-grid">
                  {config.fields.filter((field) => !field.showWhen || field.showWhen(form)).map((field) => (
                    <label key={field.key}>
                      <span className="label-title">{field.label}</span>
                      {field.type === "file" ? (
                        <input type="file" onChange={(e) => setForm((prev) => ({ ...prev, [field.key]: e.target.files?.[0] || null }))} required={field.required} />
                      ) : field.type === "select" ? (
                        <select value={String(form[field.key] ?? "")} onChange={(e) => setForm((prev) => ({ ...prev, [field.key]: e.target.value }))} required={field.required}>
                          <option value="">Select</option>
                          {resolveFieldOptions(field, form).map((opt) => <option key={opt} value={opt}>{opt}</option>)}
                        </select>
                      ) : field.type === "textarea" || field.type === "monthlyTable" ? (
                        <textarea value={String(form[field.key] ?? "")} onChange={(e) => setForm((prev) => ({ ...prev, [field.key]: e.target.value }))} required={field.required} />
                      ) : (
                        <input type={field.type} step={field.step} value={String(form[field.key] ?? "")} onChange={(e) => setForm((prev) => ({ ...prev, [field.key]: e.target.value }))} required={field.required} />
                      )}
                    </label>
                  ))}
                </div>
                <div className="form-actions">
                  <button type="submit" className="primary-btn module-submit-btn" disabled={isEntityMissing}><Save size={16} />{editingId ? `Update ${config.label}` : `Create ${config.label}`}</button>
                  {editingId && <button type="button" className="outline-btn" onClick={resetForm}><XCircle size={16} />Cancel</button>}
                  <button type="button" className="primary-btn import-btn" disabled={isEntityMissing} onClick={() => importInputRef.current?.click()}><FileUp size={16} />Import File</button>
                </div>
              </form>
              {message && <p className="status info">{message}</p>}
              {error && <p className="status error">{error}</p>}
            </>
          )}
        </section>

        {isViewTableRecordsRoute && (
          <section className="panel-card records-panel">
            <div className="section-head records-head-row">
              <div><h2 style={{ fontSize: "1.15rem" }}>{config.label.toUpperCase()}</h2><p className="muted">{filteredRecords.length} of {records.length} records</p></div>
              <div className="row-actions">
                <ColumnVisibilityDropdown
                  columns={tableDisplayColumns}
                  visibleColumns={visibleColumns}
                  onToggleColumn={toggleColumn}
                  onApplyColumns={setVisibleColumns}
                  labelFormatter={(column) => (column === "dateRange" ? "Date" : formatColumnLabel(column))}
                />
                <button type="button" className="primary-btn export-file-btn" onClick={() => { setExportIntent("records"); setExportFormat(""); setIsExportModalOpen(true); }}><Download size={16} />Export</button>
                <button type="button" className="primary-btn import-btn" disabled={isEntityMissing} onClick={() => importInputRef.current?.click()}><FileUp size={16} />Import</button>
                <button type="button" className="primary-btn download-template-btn" disabled={isEntityMissing} onClick={() => { setExportIntent("template"); setExportFormat(""); setIsExportModalOpen(true); }}><Download size={16} />Download Template</button>
                <button
                  type="button"
                  className="primary-btn"
                  disabled={isEntityMissing}
                  onClick={() => {
                    resetForm();
                    setIsEditModalOpen(true);
                  }}
                >
                  <Plus size={16} />Create
                </button>
              </div>
            </div>
            {!!effectiveFilters.length && (
              <div className="records-filter-row">
                {effectiveFilters.map((filter) => (
                  <label key={filter.key} className="records-filter-label">
                    <span className="label-title">{filter.label}</span>
                    <select
                      className="records-filter-input"
                      value={filters[filter.key] || ""}
                      onChange={(event) => {
                        const value = event.target.value;
                        setFilters((prev) => ({ ...prev, [filter.key]: value }));
                        setPage(1);
                      }}
                    >
                      <option value="">All</option>
                      {filter.options.map((option) => <option key={option} value={option}>{option}</option>)}
                    </select>
                  </label>
                ))}
              </div>
            )}
            {!!(config.statusLegend && config.statusLegend.length) && (
              <div className="review-legend">
                {config.statusLegend.map((item) => (
                  <span key={item.value} className={`legend-chip ${item.className}`}>{item.label}</span>
                ))}
              </div>
            )}
            <div className="table-wrap">
              <table className="module-table">
                <thead>
                  <tr>
                    <th>Sl No.</th>
                    {activeDisplayColumns.map((col) => <th key={col}>{col === "dateRange" ? "Date" : formatColumnLabel(col)}</th>)}
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedRecords.map((record, index) => (
                    <tr key={String(record.id)} className={statusRowClass(config.statusField ? record[config.statusField] : "")}>
                      <td>{(currentPage - 1) * pageSize + index + 1}</td>
                      {activeDisplayColumns.map((col) => {
                        if (col === "dateRange") {
                          return <td key={col} className="date-column-cell"><span className="date-line">Start: {toDate(record.startDate)}</span><span className="date-line">End: {toDate(record.endDate)}</span></td>;
                        }
                        const value = record[col];
                        const computed = derivedValue(moduleKey, record, col);
                        if (col === config.statusField) {
                          return <td key={col}><span className={statusClass(computed)}>{toDisplayValue(computed)}</span></td>;
                        }
                        if (/startdate|enddate|date/i.test(col)) {
                          return <td key={col}>{toDate(computed)}</td>;
                        }
                        if (isMoneyColumn(col)) {
                          return <td key={col}>{toMoney(computed)}</td>;
                        }
                        return <td key={col}>{toDisplayValue(computed)}</td>;
                      })}
                      <td className="row-actions">
                        <TrackerRowActions
                          onEdit={() => { setEditingId(String(record.id)); setForm(record); setIsEditModalOpen(true); }}
                          onDelete={() => setDeleteRecordId(String(record.id))}
                          onAttachment={() => openAttachmentFile(record.attachments?.[0])}
                          hasAttachment={Boolean(record.attachments?.[0]?.file_url)}
                        />
                      </td>
                    </tr>
                  ))}
                  {!paginatedRecords.length && (
                    <tr>
                      <td colSpan={activeDisplayColumns.length + 2} className="empty-row muted">No records found.</td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            <TrackerPagination
              currentPage={currentPage}
              totalPages={totalPages}
              totalItems={filteredRecords.length}
              pageSize={pageSize}
              onPageChange={setPage}
            />
          </section>
        )}
        {isUploadBatchRoute && (
          <section className="panel-card records-panel">
            <div className="section-head records-head-row">
              <div><h2>Upload Batch</h2><p className="muted">{filteredBatches.length} of {uploadBatches.length} batches</p></div>
            </div>
            <div className="records-filter-row">
              <label className="records-filter-label">
                <span className="label-title">Search File</span>
                <input className="records-filter-input" value={batchSearch} onChange={(e) => { setBatchSearch(e.target.value); setBatchPage(1); }} placeholder="Search by file name" />
              </label>
              <label className="records-filter-label">
                <span className="label-title">Status</span>
                <select className="records-filter-input" value={batchStatusFilter} onChange={(e) => { setBatchStatusFilter(e.target.value); setBatchPage(1); }}>
                  <option value="">All</option>
                  <option value="Completed">Completed</option>
                  <option value="Partially Completed">Partially Completed</option>
                  <option value="Failed">Failed</option>
                  <option value="Processing">Processing</option>
                </select>
              </label>
            </div>
            <div className="table-wrap">
              <table className="module-table">
                <thead>
                  <tr>
                    <th>Sl No.</th><th>File Name</th><th>File Type</th><th>Module</th><th>Date & Time</th><th>Total Rows</th><th>Success Rows</th><th>Failed Rows</th><th>Duplicate Rows</th><th>Skipped Rows</th><th>Status</th><th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {paginatedBatches.map((batch, index) => (
                    <tr key={batch.id}>
                      <td>{(currentBatchPage - 1) * batchPageSize + index + 1}</td>
                      <td>{batch.fileName || "-"}</td>
                      <td>{batch.fileType || "-"}</td>
                      <td>{batch.moduleName || config.label}</td>
                      <td>{toDateTime(batch.createdAt)}</td>
                      <td>{batch.totalRows}</td>
                      <td>{batch.successRows}</td>
                      <td>{batch.failedRows}</td>
                      <td>{batch.duplicateRows}</td>
                      <td>{batch.skippedRows}</td>
                      <td>{batch.status}</td>
                      <td className="row-actions">
                        <button
                          type="button"
                          className="outline-btn danger-btn"
                          disabled={isEntityMissing}
                          onClick={async () => {
                            if (!selectedEntityId) {
                              showToast("error", ENTITY_REQUIRED_MESSAGE);
                              return;
                            }
                            await fetchJson(addEntityToPath(`/${config.apiPath}/upload-batches/${batch.id}`, selectedEntityId), { method: "DELETE" });
                            await loadUploadBatches();
                          }}
                        >
                          Delete
                        </button>
                      </td>
                    </tr>
                  ))}
                  {!paginatedBatches.length && <tr><td colSpan={12} className="empty-row muted">No upload batches found.</td></tr>}
                </tbody>
              </table>
            </div>
            <TrackerPagination
              currentPage={currentBatchPage}
              totalPages={totalBatchPages}
              totalItems={filteredBatches.length}
              pageSize={batchPageSize}
              onPageChange={setBatchPage}
            />
          </section>
        )}
      </div>

      {activeBatch && null}

      {isEditModalOpen && createPortal(
        <div className="modal-overlay tracker-modal-backdrop" onClick={() => setIsEditModalOpen(false)}>
          <div className="modal-card modal-edit-card tracker-modal-panel" onClick={(e) => e.stopPropagation()}>
            <div className="tracker-modal-header">
              <div className="tracker-modal-title-wrap">
                <h2>{editingId ? `Edit ${config.label} Record` : `Create ${config.label}`}</h2>
                <p className="muted">{editingId ? "Update selected record details." : "Create a new record with grouped details."}</p>
              </div>
              <button
                type="button"
                className="tracker-modal-close"
                aria-label="Close create popup"
                onClick={() => setIsEditModalOpen(false)}
              >
                <X size={16} />
              </button>
            </div>
            <form className="tracker-modal-form" onSubmit={submitForm}>
              <div className="tracker-modal-body">
                {modalSections.map((section) => (
                  <section key={section.title} className="tracker-form-section">
                    <div className="tracker-form-section-head">
                      <h3>{section.title}</h3>
                      {section.description ? <p className="muted">{section.description}</p> : null}
                    </div>
                    <div className="tracker-form-grid">
                      {section.fields.map((field) => {
                        const fieldValue = form[field.key];
                        const selectedFileName = fieldValue instanceof File ? fieldValue.name : "";
                        return (
                          <label key={field.key} className={`tracker-field ${isWideModalField(field) ? "tracker-field--full" : ""}`}>
                            <span className="tracker-field-label">
                              {field.label}
                              {field.required ? <span className="tracker-field-required">*</span> : null}
                            </span>
                            {field.type === "file" ? (
                              <div className="tracker-upload-box">
                                <input
                                  type="file"
                                  className="tracker-form-control tracker-file-control"
                                  onChange={(event) => setForm((prev) => ({ ...prev, [field.key]: event.target.files?.[0] || null }))}
                                  required={field.required}
                                />
                                <span className="tracker-upload-name">{selectedFileName || "No file chosen"}</span>
                              </div>
                            ) : field.type === "select" ? (
                              <select
                                className="tracker-form-control"
                                value={String(form[field.key] ?? "")}
                                onChange={(event) => setForm((prev) => ({ ...prev, [field.key]: event.target.value }))}
                                required={field.required}
                              >
                                <option value="">Select</option>
                                {resolveFieldOptions(field, form).map((opt) => <option key={opt} value={opt}>{opt}</option>)}
                              </select>
                            ) : field.type === "textarea" || field.type === "monthlyTable" ? (
                              <textarea
                                className="tracker-form-control tracker-textarea-control"
                                value={String(form[field.key] ?? "")}
                                onChange={(event) => setForm((prev) => ({ ...prev, [field.key]: event.target.value }))}
                                required={field.required}
                              />
                            ) : (
                              <input
                                className="tracker-form-control"
                                type={field.type}
                                step={field.step}
                                value={String(form[field.key] ?? "")}
                                onChange={(event) => setForm((prev) => ({ ...prev, [field.key]: event.target.value }))}
                                required={field.required}
                              />
                            )}
                          </label>
                        );
                      })}
                    </div>
                  </section>
                ))}
              </div>
              <div className="tracker-modal-footer">
                <div className="tracker-modal-actions">
                  <button type="button" className="outline-btn" onClick={resetForm}><XCircle size={16} />Cancel</button>
                  <button type="submit" className="primary-btn module-submit-btn" disabled={isEntityMissing}><Save size={16} />{editingId ? `Update ${config.label}` : `Create ${config.label}`}</button>
                </div>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {deleteRecordId !== null && (
        <div className="modal-overlay" onClick={() => setDeleteRecordId(null)}>
          <div className="modal-card modal-confirm-card" onClick={(event) => event.stopPropagation()}>
            <h2>Confirm Delete</h2>
            <p className="muted">Are you sure you want to delete this record? This action cannot be undone.</p>
            <div className="form-actions confirm-actions">
              <button
                type="button"
                className="primary-btn delete-profile-btn"
                disabled={isEntityMissing}
                onClick={async () => {
                  try {
                    if (!selectedEntityId) {
                      showToast("error", ENTITY_REQUIRED_MESSAGE);
                      return;
                    }
                    await fetchJson(addEntityToPath(`/${config.apiPath}/${deleteRecordId}`, selectedEntityId), { method: "DELETE" });
                    setDeleteRecordId(null);
                    showToast("success", `${config.label} record deleted.`);
                    await loadRecords();
                  } catch (e) {
                    showToast("error", e instanceof Error ? e.message : "Delete failed");
                  }
                }}
              >
                Delete
              </button>
              <button type="button" className="outline-btn" onClick={() => setDeleteRecordId(null)}>Cancel</button>
            </div>
          </div>
        </div>
      )}

      {isExportModalOpen && (
        <div className="modal-overlay" onClick={() => setIsExportModalOpen(false)}>
          <div className="modal-card modal-confirm-card" onClick={(event) => event.stopPropagation()}>
            <h2>{exportIntent === "template" ? "Download Template" : "Export File"}</h2>
            <p className="muted">Choose file format for download.</p>
            <div className="import-options-list">
              {(exportIntent === "template" ? EXPORT_OPTIONS.filter((option) => option.value !== "csv") : EXPORT_OPTIONS).map((option) => (
                <label key={option.value} className={`import-option ${exportFormat === option.value ? "selected" : ""}`}>
                  <input type="radio" name="export-format" value={option.value} checked={exportFormat === option.value} onChange={() => setExportFormat(option.value)} />
                  <div><strong>{option.label}</strong></div>
                </label>
              ))}
            </div>
            <div className="form-actions confirm-actions">
              <button
                type="button"
                className="primary-btn"
                disabled={!exportFormat}
                onClick={() => {
                  if (exportIntent === "template") {
                    if (exportFormat === "csv") exportTemplateCsv();
                    if (exportFormat === "xsl") exportTemplateXls();
                  } else {
                    if (exportFormat === "csv") exportCsv();
                    if (exportFormat === "xsl") exportXls();
                  }
                  setIsExportModalOpen(false);
                }}
              >
                Download
              </button>
              <button type="button" className="outline-btn" onClick={() => setIsExportModalOpen(false)}>Cancel</button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
