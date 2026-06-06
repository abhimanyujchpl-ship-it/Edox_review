export type ReconHubEntityContext = {
  id: number | string | null;
  name: string | null;
  pan: string | null;
  activeClientYearId: string;
  financialYear: string;
};

export type ReconHubBooksSource =
  | "edox_connector"
  | "edox_books"
  | "tally_ledger"
  | "tally_transaction"
  | "zoho_ledger"
  | "zoho_transaction";

export type ReconHubFrequency = "yearly" | "quarterly" | "monthly" | "custom";

export type ReconHubQuarter = "Q1" | "Q2" | "Q3" | "Q4";

export type ReconHubMonth =
  | "April"
  | "May"
  | "June"
  | "July"
  | "August"
  | "September"
  | "October"
  | "November"
  | "December"
  | "January"
  | "February"
  | "March";

export type ReconHubPeriodSelection = {
  frequency: ReconHubFrequency;
  quarter?: ReconHubQuarter;
  month?: ReconHubMonth;
  fromDate?: string;
  toDate?: string;
};

export type ReconHubReconcilePayload = {
  clientId: string;
  clientYearId?: string;
  financialYear: string;
  assessmentYear: string;
  booksSource: ReconHubBooksSource;
  period: ReconHubPeriodSelection;
  booksRows?: ReconHubPreviewRow[];
};

export type ReconHubDashboard = {
  totalClients?: number;
  clientsPending26AS?: number;
  clientsPendingBooks?: number;
  reconciliationInProgress?: number;
  completed?: number;
  highRiskMismatches?: number;
  total26AS?: number;
  totalBooks?: number;
  totalMismatch?: number;
};

export type ReconHubPreviewRow = Record<string, unknown>;

export type ReconHubPreviewResponse = {
  form26as?: ReconHubPreviewRow[];
  books?: ReconHubPreviewRow[];
  books_meta?: {
    source?: string;
    resolved_source?: string;
    requested_source?: string;
    books_count?: number;
    attempts?: Array<{
      status?: number;
      detail?: string;
      mappingMessage?: string;
      mappingMissing?: boolean;
      source?: string;
    }>;
  };
};

export type ReconHubImportBatch = {
  id?: string;
  status?: string;
  errorCount?: number;
  createdAt?: string;
};

export type ReconHubImportHistoryResponse = {
  batches?: ReconHubImportBatch[];
  documents?: unknown[];
};

export type ReconHubRun = {
  id?: string;
  status?: string;
  createdAt?: string;
  completedAt?: string;
  clientId?: string;
  clientYearId?: string;
  total26Rows?: number;
  totalBooksRows?: number;
  matchedCount?: number;
  partialCount?: number;
  missing26ASCount?: number;
  missingBooksCount?: number;
  totalMismatchValue?: number;
};

export type ReconHubReconciliationDashboard = {
  total26Rows?: number;
  totalBooksRows?: number;
  matchedCount?: number;
  partialCount?: number;
  missingIn26Count?: number;
  missing26ASCount?: number;
  missingInBooksCount?: number;
  missingBooksCount?: number;
  totalMismatchAmount?: number;
  totalMismatchValue?: number;
  riskScore?: number;
  riskLevel?: string;
  total26ASTDS?: number;
  totalBooksTDS?: number;
  claimableTDS?: number;
  blockedTDS?: number;
  matchPercentage?: number;
  run?: ReconHubRun;
};

export type ReconHubSnapshot = {
  dashboard: ReconHubDashboard;
  preview: ReconHubPreviewResponse;
  imports: ReconHubImportHistoryResponse;
  runs: ReconHubRun[];
  reconciliation: ReconHubReconciliationDashboard;
};

export type ReconHubSavedTableRecord = {
  id?: string;
  entity_id?: string;
  entity_name?: string;
  entity_pan?: string;
  client_id?: string;
  client_year_id?: string;
  financial_year?: string;
  assessment_year?: string;
  books_source?: string;
  period?: ReconHubPeriodSelection;
  grouping?: Record<string, boolean>;
  filters?: Record<string, string[]>;
  sort?: { col?: string; dir?: "asc" | "desc" } | null;
  visible_columns?: Array<{ key: string; label: string; align?: "left" | "right" }>;
  table?: {
    rows?: Array<Record<string, unknown>>;
    filtered_rows?: Array<Record<string, unknown>>;
    row_count?: number;
    filtered_row_count?: number;
  };
  dashboard?: Record<string, unknown>;
  snapshot?: ReconHubSnapshot;
  saved_at?: string;
  saved_by?: string;
  createdAt?: string;
  updatedAt?: string;
};

export type ReconHubSavedTableLoadResponse = {
  found: boolean;
  record?: ReconHubSavedTableRecord | null;
};

export type ReconHubSavedTableSaveResponse = {
  saved: boolean;
  persisted?: boolean;
  record: ReconHubSavedTableRecord;
};
