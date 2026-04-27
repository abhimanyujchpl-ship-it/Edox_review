export type TdsFileHeader = {
  recordNo: number;
  fileType: string | null;
  fileVersion: string | null;
  financialYear: string | null;
  assessmentYear: string | null;
  returnType: string | null;
  quarter: string | null;
  raw: string[];
};

export type TdsDeductor = {
  recordNo: number;
  deductorName: string | null;
  address: string | null;
  tan: string | null;
  pan: string | null;
  email: string | null;
  mobile: string | null;
  financialYear: string | null;
  assessmentYear: string | null;
  returnType: string | null;
  quarter: string | null;
  raw: string[];
};

export type TdsChallan = {
  recordNo: number;
  challanKey: string;
  uniqueId: string;
  challanNo: string | null;
  bsrCode: string | null;
  challanDate: string | null;
  incomeTax: number;
  surcharge: number;
  educationCess: number;
  interest: number;
  others: number;
  totalAmount: number;
  deducteeCount: number;
  raw: string[];
};

export type TdsDeductee = {
  recordNo: number;
  challanKey: string;
  challanLink: string;
  challanNo: string | null;
  challanDate: string | null;
  quarter: string | null;
  deducteeName: string | null;
  pan: string | null;
  incomeTax: number;
  surcharge: number;
  educationCess: number;
  totalTaxPaid: number;
  amountPaid: number;
  paidDate: string | null;
  creditedDate: string | null;
  challanDateForDeductee: string | null;
  section: string | null;
  totalPaymentAmount: number;
  tdsAmount: number;
  rate: number | null;
  raw: string[];
};

export type TdsParseWarning = {
  rowNo: number;
  message: string;
  recordType: string | null;
};

export type TdsSummary = {
  deductorName: string | null;
  tan: string | null;
  pan: string | null;
  financialYear: string | null;
  assessmentYear: string | null;
  returnType: string | null;
  quarter: string | null;
  totalChallans: number;
  totalDeductees: number;
  totalTds: number;
};

export type ParsedTdsResult = {
  fileHeader: TdsFileHeader | null;
  deductor: TdsDeductor | null;
  challans: TdsChallan[];
  deductees: TdsDeductee[];
  warnings: TdsParseWarning[];
  summary: TdsSummary;
};
