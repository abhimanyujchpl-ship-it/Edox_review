export type CredilinkStatus = 'Linked' | 'Review' | 'Pending';

export type CredilinkRow = {
  id: string;
  source: string;
  linkType: string;
  partyName: string;
  tan: string;
  pan: string;
  confidence: number;
  owner: string;
  status: CredilinkStatus;
};

export const CREDILINK_ROWS: CredilinkRow[] = [
  {
    id: 'credilink-001',
    source: '26AS',
    linkType: 'Deductor TAN',
    partyName: 'Apex Services Private Limited',
    tan: 'MUMA12345B',
    pan: 'AAECA1234F',
    confidence: 96,
    owner: 'Profile',
    status: 'Linked',
  },
  {
    id: 'credilink-002',
    source: 'Books',
    linkType: 'Customer PAN',
    partyName: 'Northstar Consulting LLP',
    tan: 'DELN54321C',
    pan: 'AANFN4321K',
    confidence: 88,
    owner: 'TDS Receivables',
    status: 'Review',
  },
  {
    id: 'credilink-003',
    source: 'Profile',
    linkType: 'Ledger Mapping',
    partyName: 'Bluewave Industries Limited',
    tan: 'BLRB98765D',
    pan: 'AACCB8765L',
    confidence: 91,
    owner: 'Data Dock',
    status: 'Linked',
  },
  {
    id: 'credilink-004',
    source: '26AS',
    linkType: 'Name Match',
    partyName: 'Meridian Finserv Limited',
    tan: 'PUNE45678E',
    pan: 'AADCM4567N',
    confidence: 73,
    owner: 'ReconHub',
    status: 'Pending',
  },
];
