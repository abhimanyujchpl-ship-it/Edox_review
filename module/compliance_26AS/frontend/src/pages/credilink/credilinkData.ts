export type CredilinkStatus = 'Unlinked' | 'Connected' | 'Partial' | 'Review Required' | 'Ignored';

export type MappingType = 'One-to-One Mapping' | 'One-to-Many Mapping' | 'Many-to-One Mapping' | 'Many-to-Many Mapping';

export type BooksTdsTransaction = {
  id: string;
  date: string;
  partyName: string;
  tan: string;
  section: string;
  grossAmount: number;
  tdsAmount: number;
  status: CredilinkStatus;
  voucherNo: string;
  voucherType?: string;
  refNo?: string;
  refType?: string;
  edoxId?: string;
  branch?: string;
  mappingId?: string | null;
};

export type DataDock26asTransaction = {
  id: string;
  deductorName: string;
  tan: string;
  section: string;
  transactionDate: string;
  grossAmount: number;
  tdsAmount: number;
  assessmentYear: string;
  financialYear?: string;
  importBatch: string;
  status: 'Available' | 'Linked' | 'Exception' | 'Ignored';
  mappingId?: string | null;
};

export type SmartMatchSuggestion = {
  id: string;
  booksIds: string[];
  dataDockIds: string[];
  confidence: number;
  mappingType: MappingType;
  amountMatch: boolean;
  taxableAmountMatch?: boolean;
  tdsAmountMatch?: boolean;
  sectionMatch: boolean;
  tanMatch: boolean;
  dateMatch: boolean;
  variance: number;
};
