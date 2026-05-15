export type UUID = string;

export type EntityType = 'Individual' | 'HUF' | 'Firm' | 'LLP' | 'Company' | 'Trust' | 'Others';
export type ClientStatus = 'Not Started' | 'Data Pending' | 'Portal Pending' | 'Import Done' | 'Matching' | 'Pending Client' | 'Pending Deductor' | 'Under Review' | 'Completed' | 'Reopened';
export type PortalStatus = 'Not Connected' | 'Consent Pending' | 'Login Pending' | 'OTP Required' | 'CAPTCHA Required' | 'Downloading' | 'Synced' | 'Failed' | 'Manual Upload Required';
export type Form26ASSyncStatus = 'Not Started' | 'Login Required' | 'OTP Required' | 'CAPTCHA Required' | 'Downloading' | 'Parsing' | 'Preview Ready' | 'Saved' | 'Failed' | 'Retry Required';
export type MatchStatus = 'Matched' | 'Partial' | 'Missing Books' | 'Missing 26AS' | 'TDS Gap' | 'Amount Gap' | 'Section Gap' | 'TAN Gap' | 'Duplicate' | 'Wrong Year' | 'TDS Pending' | 'Needs Review';
export type ActionStatus = 'Pending' | 'Reviewing' | 'Client Query' | 'Deductor Follow-up' | 'Books Correction' | 'ITR Adjustment' | 'Resolved' | 'Ignored';
export type RiskLevel = 'Low' | 'Medium' | 'High' | 'Critical';
export type RoleName = 'Admin' | 'Manager' | 'Reviewer' | 'Preparer' | 'Client';

export interface BaseEntity {
  id: UUID;
  createdAt: string;
  updatedAt: string;
}

export interface Client extends BaseEntity {
  name: string;
  pan: string;
  entityType: EntityType;
  contactEmail: string;
  contactPhone: string;
  assignedPreparerId?: UUID;
  assignedReviewerId?: UUID;
  status: ClientStatus;
  archived: boolean;
}

export interface ClientYear extends BaseEntity {
  clientId: UUID;
  financialYear: string;
  assessmentYear: string;
  status: ClientStatus;
  locked: boolean;
}

export interface PortalConsent extends BaseEntity {
  clientId: UUID;
  clientYearId: UUID;
  consentGiven: boolean;
  consentByUserId: UUID;
  consentAt: string;
  notes?: string;
}

export interface PortalConnection extends BaseEntity {
  clientId: UUID;
  clientYearId: UUID;
  panOrLoginId: string;
  encryptedCredentialRef?: string;
  status: PortalStatus;
  lastSyncedAt?: string;
}

export interface PortalDownloadJob extends BaseEntity {
  connectionId: UUID;
  initiatedBy: UUID;
  status: PortalStatus;
  progress: number;
  error?: string;
}

export interface PortalSyncLog extends BaseEntity {
  connectionId: UUID;
  action: 'Login' | 'Download' | 'Fetch' | 'Retry' | 'Sync';
  status: PortalStatus;
  message: string;
}

export interface UploadedDocument extends BaseEntity {
  clientId: UUID;
  clientYearId: UUID;
  name: string;
  type: '26AS' | 'Books Ledger' | 'TDS Receivable' | 'Form 16' | 'Form 16A' | 'Certificate' | 'Deductor Confirmation' | 'Support';
  sourceTag: 'Portal Download' | 'Manual Upload' | 'User Entry';
  version: number;
  archived: boolean;
  linkedMismatchId?: UUID;
}

export interface ImportBatch extends BaseEntity {
  clientId: UUID;
  clientYearId: UUID;
  documentId: UUID;
  status: 'Imported' | 'Error' | 'Validated';
  errorCount: number;
  duplicateCount: number;
}

export interface Form26ASRecord extends BaseEntity {
  clientId: UUID;
  clientYearId: UUID;
  pan: string;
  tan: string;
  deductorName: string;
  section: string;
  amountPaidCredited: number;
  tdsDeducted: number;
  tdsDeposited: number;
  transactionDate: string;
  bookingDate: string;
  quarter: string;
  financialYear: string;
  assessmentYear: string;
  sourceDocumentId: UUID;
  remarks?: string;
}

export interface BooksRecord extends BaseEntity {
  clientId: UUID;
  clientYearId: UUID;
  pan: string;
  tan: string;
  deductorName: string;
  section: string;
  amountPaidCredited: number;
  tdsDeducted: number;
  tdsDeposited: number;
  date: string;
  quarter: string;
  certificateNumber?: string;
  sourceDocumentId: UUID;
}

export interface ReconciliationRun extends BaseEntity {
  clientId: UUID;
  clientYearId: UUID;
  initiatedBy: UUID;
  status: 'Running' | 'Completed' | 'Failed';
  matchedCount: number;
  mismatchCount: number;
}

export interface MatchResult extends BaseEntity {
  runId: UUID;
  form26asRecordId?: UUID;
  booksRecordId?: UUID;
  confidence: number;
  matchingType: string;
  status: MatchStatus;
  trace: string;
}

export interface Mismatch extends BaseEntity {
  runId: UUID;
  type: string;
  status: MatchStatus;
  riskLevel: RiskLevel;
  description: string;
  reviewed: boolean;
  ignored: boolean;
  ignoreReason?: string;
}

export interface MismatchAction extends BaseEntity {
  mismatchId: UUID;
  assignedTo: UUID;
  status: ActionStatus;
  priority: 'Low' | 'Medium' | 'High';
  dueDate?: string;
  comments: string[];
}

export interface DeductorFollowUp extends BaseEntity {
  mismatchId: UUID;
  reason: string;
  draftMessage: string;
  history: string[];
}

export interface TaxImpactSummary extends BaseEntity {
  clientId: UUID;
  clientYearId: UUID;
  total26AS: number;
  totalBooks: number;
  claimableTds: number;
  nonClaimableTds: number;
  blockedTds: number;
  incomeMismatchValue: number;
  refundImpact: number;
  demandRisk: number;
  noticeRisk: number;
  underClaimRisk: number;
  overClaimRisk: number;
  clientRiskScore: number;
  riskLevel: RiskLevel;
}

export interface Report extends BaseEntity {
  clientId: UUID;
  clientYearId: UUID;
  reportType: string;
  format: 'JSON' | 'Excel' | 'PDF';
  generatedBy: UUID;
  payload: unknown;
}

export interface User extends BaseEntity {
  name: string;
  email: string;
  roleId: UUID;
}

export interface Role extends BaseEntity {
  name: RoleName;
}

export interface Permission extends BaseEntity {
  code: string;
  description: string;
}

export interface AuditLog extends BaseEntity {
  actorId: UUID;
  action: string;
  entityName: string;
  entityId: UUID;
  before?: unknown;
  after?: unknown;
}

export interface Notification extends BaseEntity {
  userId: UUID;
  title: string;
  message: string;
  read: boolean;
}

export interface FirmSettings extends BaseEntity {
  matchingToleranceAmount: number;
  dateMatchRangeDays: number;
  autoMatchRules: string[];
  reportBranding: string;
  riskThresholds: { medium: number; high: number; critical: number };
  defaultReviewerId?: UUID;
  statusLabels: Record<string, string>;
  reminderSettings: Record<string, string>;
  portalSyncSettings: Record<string, string>;
  credentialStoragePreference: 'Do Not Store' | 'Store Encrypted';
}

export interface ClientQuery extends BaseEntity {
  clientId: UUID;
  clientYearId: UUID;
  query: string;
  status: 'Open' | 'Answered' | 'Closed';
  replies: string[];
}

export interface DocumentTag extends BaseEntity {
  documentId: UUID;
  tag: string;
}

export interface Form26ASData extends BaseEntity {
  entity_id: string | number;
  entity_name: string;
  client_id: UUID;
  pan: string;
  financial_year: string;
  assessment_year: string;
  source_type: 'Income Tax Portal' | 'TRACES Portal' | 'Manual Upload';
  source_file_name: string;
  sync_batch_id: string;
  tan: string;
  deductor_name: string;
  section_code: string;
  transaction_date: string;
  booking_date: string;
  amount_paid_or_credited: number;
  tds_deducted: number;
  tds_deposited: number;
  quarter: string;
  status: Form26ASSyncStatus | 'Saved';
  remarks?: string;
  created_at: string;
  updated_at: string;
}

export interface Form26ASSyncHistory extends BaseEntity {
  sync_batch_id: string;
  sync_date_time: string;
  status: Form26ASSyncStatus;
  error_message: string;
  file_name: string;
  record_count: number;
}
