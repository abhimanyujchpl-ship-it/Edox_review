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
};

export type ReconHubReconciliationDashboard = {
  total26Rows?: number;
  totalBooksRows?: number;
  matchedCount?: number;
  partialCount?: number;
  missingIn26Count?: number;
  missingInBooksCount?: number;
  totalMismatchAmount?: number;
  riskScore?: number;
  riskLevel?: string;
  run?: ReconHubRun;
};

export type ReconHubSnapshot = {
  dashboard: ReconHubDashboard;
  preview: ReconHubPreviewResponse;
  imports: ReconHubImportHistoryResponse;
  runs: ReconHubRun[];
  reconciliation: ReconHubReconciliationDashboard;
};
