// @ts-nocheck
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';
import {
  ArrowDownUp,
  ChevronDown,
  ChevronUp,
  FilePlus2,
  IndianRupee,
  LayoutList,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Scale,
  ShieldCheck,
  StickyNote,
  Table,
  Trash2,
} from 'lucide-react';
import { cn } from '../lib/utils';
import type { FinancialStandard } from '../hooks/useFinancials';
import PeriodSelector from '../components/PeriodSelector';
import { useCompany } from '../contexts/CompanyContext';
import BalanceSheetPage from './BalanceSheetPage';
import ProfitLossPage from './ProfitLossPage';
import CashFlowPage from './CashFlowPage';
import ChangesInEquityPage from './ChangesInEquityPage';
import SignificantAccountingPoliciesPage from './SignificantAccountingPoliciesPage';
import NotesToAccountsPage from './NotesToAccountsPage';
import AnnexuresPage from './AnnexuresPage';
import DisclosureChecklistPage from './DisclosureChecklistPage';

type FinancialFramework = 'general' | 'ind_as';

type PreviewRow = {
  particulars: string;
  current: string;
  previous: string;
};

type StatementSection = {
  id: string;
  title: string;
  description: string;
  icon: LucideIcon;
  route?: string;
  routeLabel?: string;
  tag: string;
  previewLines: string[];
  previewRows: PreviewRow[];
  references: string[];
  isCustom?: boolean;
};

type InlineRenderOptions = {
  statementHeaderAction?: ReactNode;
  periodId?: number | null;
  onPeriodChange?: (id: number | null) => void;
  showPeriodSelector?: boolean;
  refreshSignal?: number;
  viewMode?: 'annual' | 'monthly';
  onViewModeChange?: (mode: 'annual' | 'monthly') => void;
  showViewModeToggle?: boolean;
};

const FRAMEWORK_STORAGE_KEY = 'financials:selected_framework';
const VIEW_MODE_STORAGE_PREFIX = 'financials:view_modes';
const SHARED_PERIOD_SECTION_IDS = new Set([
  'balance_sheet',
  'profit_loss',
  'cash_flow',
  'changes_in_equity',
  'significant_policies',
  'notes_to_accounts',
  'other_notes',
]);
const MONTHLY_VIEW_SECTION_IDS = new Set(['balance_sheet', 'profit_loss', 'cash_flow', 'changes_in_equity', 'notes_to_accounts']);
const OUTER_BLOCK_REMOVED_SECTION_IDS = new Set([
  'balance_sheet',
  'profit_loss',
  'changes_in_equity',
  'cash_flow',
  'other_notes',
]);
const DEFAULT_SHARED_VIEW_MODES: Record<string, 'annual' | 'monthly'> = {
  balance_sheet: 'annual',
  profit_loss: 'annual',
  cash_flow: 'annual',
  changes_in_equity: 'annual',
  notes_to_accounts: 'annual',
};

const GENERAL_DEFAULT_SECTIONS: StatementSection[] = [
  {
    id: 'balance_sheet',
    title: 'Balance Sheet',
    description: 'Assets, liabilities, and equity position as at reporting date.',
    icon: Scale,
    route: '/financials/balance-sheet',
    routeLabel: 'Open Balance Sheet',
    tag: 'Core Statement',
    previewLines: [
      'Current and non-current classification',
      'Equity and liabilities split as per Schedule III',
      'Cross-reference each material line to supporting notes',
    ],
    previewRows: [
      { particulars: 'Property, Plant and Equipment', current: '12,45,00,000', previous: '10,98,00,000' },
      { particulars: 'Trade Receivables', current: '4,18,00,000', previous: '3,90,00,000' },
      { particulars: 'Borrowings', current: '6,02,00,000', previous: '5,54,00,000' },
    ],
    references: ['Schedule III (General Presentation)'],
  },
  {
    id: 'profit_loss',
    title: 'Profit and Loss Account',
    description: 'Income, expenses, and net result for the reporting period.',
    icon: IndianRupee,
    route: '/financials/profit-loss',
    routeLabel: 'Open Profit and Loss',
    tag: 'Core Statement',
    previewLines: [
      'Revenue from operations and other income',
      'Expense grouping by nature',
      'Tax and profit after tax disclosure',
    ],
    previewRows: [
      { particulars: 'Revenue from Operations', current: '24,80,00,000', previous: '22,10,00,000' },
      { particulars: 'Total Expenses', current: '20,64,00,000', previous: '18,82,00,000' },
      { particulars: 'Profit After Tax', current: '3,24,00,000', previous: '2,62,00,000' },
    ],
    references: ['Schedule III (Statement of Profit and Loss)'],
  },
  {
    id: 'cash_flow',
    title: 'Cash Flow Statement',
    description: 'Operating, investing, and financing cash movement analysis.',
    icon: ArrowDownUp,
    route: '/financials/cash-flow',
    routeLabel: 'Open Cash Flow',
    tag: 'Core Statement',
    previewLines: [
      'Cash flow from operating activities',
      'Cash flow from investing activities',
      'Cash flow from financing activities',
    ],
    previewRows: [
      { particulars: 'Net Cash from Operating Activities', current: '2,71,00,000', previous: '2,05,00,000' },
      { particulars: 'Net Cash from Investing Activities', current: '-1,32,00,000', previous: '-84,00,000' },
      { particulars: 'Net Cash from Financing Activities', current: '-48,00,000', previous: '-39,00,000' },
    ],
    references: ['Ind AS 7 / AS 3 presentation concepts'],
  },
  {
    id: 'significant_policies',
    title: 'Significant Accounting Policies',
    description: 'Recognition, measurement, and estimate policies used in preparation.',
    icon: StickyNote,
    route: '/financials/significant-policies',
    routeLabel: 'Open Significant Policies',
    tag: 'Notes Section',
    previewLines: [
      'Basis of preparation',
      'Use of estimates and judgments',
      'Policy summary by material accounting areas',
    ],
    previewRows: [
      { particulars: 'Inventory valuation policy', current: 'Weighted average', previous: 'Weighted average' },
      { particulars: 'Revenue recognition basis', current: 'Control transfer', previous: 'Control transfer' },
      { particulars: 'Depreciation method', current: 'SLM', previous: 'SLM' },
    ],
    references: ['Notes presentation requirements'],
  },
  {
    id: 'notes_to_accounts',
    title: 'Notes to Accounts',
    description: 'Detailed note-wise disclosures supporting statement line items.',
    icon: StickyNote,
    route: '/financials/notes-to-accounts',
    routeLabel: 'Open Notes to Accounts',
    tag: 'Notes Section',
    previewLines: [
      'Narrative and tabular supporting details',
      'Current year and previous year comparatives',
      'Cross-link to ledger and schedule support',
    ],
    previewRows: [
      { particulars: 'Note 12 - Trade Receivables', current: '4,18,00,000', previous: '3,90,00,000' },
      { particulars: 'Note 21 - Borrowings', current: '6,02,00,000', previous: '5,54,00,000' },
      { particulars: 'Note 27 - Related Party', current: 'Disclosed', previous: 'Disclosed' },
    ],
    references: ['Schedule III note disclosures'],
  },
  {
    id: 'other_notes',
    title: 'Other Notes',
    description: 'Annexures, schedules, and supporting explanatory disclosures.',
    icon: FilePlus2,
    route: '/financials/other-notes',
    routeLabel: 'Open Other Notes',
    tag: 'Support Section',
    previewLines: [
      'Supporting schedules for key balances',
      'Annexure-wise detail of assumptions',
      'Working papers and explanatory notes',
    ],
    previewRows: [
      { particulars: 'Fixed Asset Schedule', current: 'Available', previous: 'Available' },
      { particulars: 'MSME disclosure support', current: 'Updated', previous: 'Updated' },
      { particulars: 'Ageing schedule backup', current: 'Attached', previous: 'Attached' },
    ],
    references: ['Annexure and support disclosures'],
  },
  {
    id: 'disclosures',
    title: 'Disclosures',
    description: 'Checklist-based disclosure completeness and compliance controls.',
    icon: ShieldCheck,
    route: '/financials/disclosures',
    routeLabel: 'Open Disclosures',
    tag: 'Compliance',
    previewLines: [
      'Disclosure checklist status tracking',
      'Open, complete, and pending control points',
      'Reviewer sign-off readiness',
    ],
    previewRows: [
      { particulars: 'Financial instruments disclosure', current: 'Complete', previous: 'Complete' },
      { particulars: 'Related party disclosure', current: 'In Review', previous: 'Complete' },
      { particulars: 'Contingent liability disclosure', current: 'Pending', previous: 'Complete' },
    ],
    references: ['Disclosure checklist controls'],
  },
];

const IND_AS_DEFAULT_SECTIONS: StatementSection[] = [
  {
    id: 'balance_sheet',
    title: 'Balance Sheet',
    description: 'Statement of financial position with Ind AS classification and notes.',
    icon: Scale,
    route: '/financials/balance-sheet',
    routeLabel: 'Open Balance Sheet',
    tag: 'Ind AS Core',
    previewLines: [
      'Present current and non-current assets and liabilities',
      'Show equity and liabilities with note references',
      'Align with Division II presentation ordering',
    ],
    previewRows: [
      { particulars: 'Non-current Assets', current: '14,11,00,000', previous: '12,79,00,000' },
      { particulars: 'Current Assets', current: '7,88,00,000', previous: '7,10,00,000' },
      { particulars: 'Total Equity', current: '10,05,00,000', previous: '8,76,00,000' },
    ],
    references: ['Ind AS 1', 'Schedule III Division II (Part I)'],
  },
  {
    id: 'profit_loss',
    title: 'Statement of Profit and Loss',
    description: 'Performance statement including profit or loss and OCI presentation.',
    icon: IndianRupee,
    route: '/financials/profit-loss',
    routeLabel: 'Open Statement of Profit and Loss',
    tag: 'Ind AS Core',
    previewLines: [
      'Profit or loss section with primary line items',
      'Other Comprehensive Income (OCI) section',
      'Total comprehensive income disclosure',
    ],
    previewRows: [
      { particulars: 'Profit for the Year', current: '3,24,00,000', previous: '2,62,00,000' },
      { particulars: 'Other Comprehensive Income', current: '18,00,000', previous: '12,00,000' },
      { particulars: 'Total Comprehensive Income', current: '3,42,00,000', previous: '2,74,00,000' },
    ],
    references: ['Ind AS 1', 'Schedule III Division II (Part II)'],
  },
  {
    id: 'changes_in_equity',
    title: 'Statement of Changes in Equity',
    description: 'Movement in equity components across the reporting period.',
    icon: LayoutList,
    route: '/financials/changes-in-equity',
    routeLabel: 'Open Changes in Equity',
    tag: 'Ind AS Core',
    previewLines: [
      'Opening and closing balances for equity components',
      'Changes due to profit, OCI, and transactions with owners',
      'Reconciliation of each equity class',
    ],
    previewRows: [
      { particulars: 'Opening Equity', current: '8,76,00,000', previous: '7,95,00,000' },
      { particulars: 'Changes During Year', current: '1,29,00,000', previous: '81,00,000' },
      { particulars: 'Closing Equity', current: '10,05,00,000', previous: '8,76,00,000' },
    ],
    references: ['Ind AS 1 (statement of changes in equity requirement)'],
  },
  {
    id: 'cash_flow',
    title: 'Cash Flow Statement',
    description: 'Cash flow presentation for operating, investing, and financing activities.',
    icon: ArrowDownUp,
    route: '/financials/cash-flow',
    routeLabel: 'Open Cash Flow',
    tag: 'Ind AS Core',
    previewLines: [
      'Classify cash flows by activity type',
      'Disclose net increase or decrease in cash equivalents',
      'Tie opening and closing cash balances',
    ],
    previewRows: [
      { particulars: 'Operating Activities', current: '2,71,00,000', previous: '2,05,00,000' },
      { particulars: 'Investing Activities', current: '-1,32,00,000', previous: '-84,00,000' },
      { particulars: 'Financing Activities', current: '-48,00,000', previous: '-39,00,000' },
    ],
    references: ['Ind AS 7'],
  },
  {
    id: 'significant_policies',
    title: 'Significant Accounting Policies',
    description: 'Material accounting policies and key judgments used for reporting.',
    icon: StickyNote,
    route: '/financials/significant-policies',
    routeLabel: 'Open Significant Policies',
    tag: 'Ind AS Notes',
    previewLines: [
      'Basis of preparation under Ind AS',
      'Significant judgments and estimates',
      'Policy disclosures grouped by accounting area',
    ],
    previewRows: [
      { particulars: 'Financial instrument policy', current: 'Disclosed', previous: 'Disclosed' },
      { particulars: 'Revenue recognition policy', current: 'Disclosed', previous: 'Disclosed' },
      { particulars: 'Impairment policy', current: 'Disclosed', previous: 'Disclosed' },
    ],
    references: ['Ind AS 1 (notes and significant accounting policies)'],
  },
  {
    id: 'notes_to_accounts',
    title: 'Notes to Accounts',
    description: 'Note-by-note quantitative and qualitative disclosures.',
    icon: StickyNote,
    route: '/financials/notes-to-accounts',
    routeLabel: 'Open Notes to Accounts',
    tag: 'Ind AS Notes',
    previewLines: [
      'Each material line item linked to an explanatory note',
      'Comparative disclosure for previous period',
      'Entity-specific narrative disclosures',
    ],
    previewRows: [
      { particulars: 'Note 5 - Property, Plant and Equipment', current: 'Updated', previous: 'Updated' },
      { particulars: 'Note 16 - Financial liabilities', current: 'Updated', previous: 'Updated' },
      { particulars: 'Note 30 - Capital management', current: 'Updated', previous: 'Updated' },
    ],
    references: ['Ind AS 1', 'Schedule III Division II notes'],
  },
  {
    id: 'other_notes',
    title: 'Other Notes',
    description: 'Additional explanatory notes and schedule attachments.',
    icon: FilePlus2,
    route: '/financials/other-notes',
    routeLabel: 'Open Other Notes',
    tag: 'Ind AS Notes',
    previewLines: [
      'Supplementary disclosures not covered in primary notes',
      'Entity-specific supporting analysis',
      'Audit trail and annexure references',
    ],
    previewRows: [
      { particulars: 'Segment support note', current: 'Available', previous: 'Available' },
      { particulars: 'Sensitivity analysis support', current: 'Available', previous: 'Available' },
      { particulars: 'Maturity profile support', current: 'Available', previous: 'Available' },
    ],
    references: ['Ind AS explanatory disclosures'],
  },
  {
    id: 'disclosures',
    title: 'Disclosures',
    description: 'Compliance disclosures across accounting standards and statutory requirements.',
    icon: ShieldCheck,
    route: '/financials/disclosures',
    routeLabel: 'Open Disclosures',
    tag: 'Ind AS Compliance',
    previewLines: [
      'Standards-wise disclosure checklist validation',
      'Pending disclosures and reviewer comments',
      'Completion summary before finalization',
    ],
    previewRows: [
      { particulars: 'Ind AS 107 disclosures', current: 'In Review', previous: 'Complete' },
      { particulars: 'Ind AS 24 disclosures', current: 'Complete', previous: 'Complete' },
      { particulars: 'Schedule III compliance', current: 'In Review', previous: 'Complete' },
    ],
    references: ['Ind AS 1', 'Schedule III Division II'],
  },
];

function getDefaultSections(framework: FinancialFramework): StatementSection[] {
  const source = framework === 'ind_as' ? IND_AS_DEFAULT_SECTIONS : GENERAL_DEFAULT_SECTIONS;
  return source.map((section) => ({ ...section }));
}

const FRAMEWORK_META: Record<FinancialFramework, { label: string; description: string }> = {
  general: {
    label: 'General',
    description: 'Use the current general presentation structure.',
  },
  ind_as: {
    label: 'Ind AS',
    description: 'Use Ind AS oriented statement and notes presentation.',
  },
};

const INLINE_SECTION_RENDERERS: Record<string, (standard: FinancialStandard, options?: InlineRenderOptions) => ReactNode> = {
  balance_sheet: (standard, options) => (
    <BalanceSheetPage
      standard={standard}
      headerAction={options?.statementHeaderAction}
      externalPeriodId={options?.periodId}
      onExternalPeriodChange={options?.onPeriodChange}
      showPeriodSelector={options?.showPeriodSelector}
      refreshSignal={options?.refreshSignal}
      externalViewMode={options?.viewMode}
      onExternalViewModeChange={options?.onViewModeChange}
      showViewModeToggle={options?.showViewModeToggle}
    />
  ),
  profit_loss: (standard, options) => (
    <ProfitLossPage
      standard={standard}
      headerAction={options?.statementHeaderAction}
      externalPeriodId={options?.periodId}
      onExternalPeriodChange={options?.onPeriodChange}
      showPeriodSelector={options?.showPeriodSelector}
      refreshSignal={options?.refreshSignal}
      externalViewMode={options?.viewMode}
      onExternalViewModeChange={options?.onViewModeChange}
      showViewModeToggle={options?.showViewModeToggle}
    />
  ),
  cash_flow: (standard, options) => (
    <CashFlowPage
      standard={standard}
      headerAction={options?.statementHeaderAction}
      externalPeriodId={options?.periodId}
      onExternalPeriodChange={options?.onPeriodChange}
      showPeriodSelector={options?.showPeriodSelector}
      refreshSignal={options?.refreshSignal}
      externalViewMode={options?.viewMode}
      onExternalViewModeChange={options?.onViewModeChange}
      showViewModeToggle={options?.showViewModeToggle}
    />
  ),
  changes_in_equity: (standard, options) => (
    <ChangesInEquityPage
      standard={standard}
      headerAction={options?.statementHeaderAction}
      externalPeriodId={options?.periodId}
      onExternalPeriodChange={options?.onPeriodChange}
      showPeriodSelector={options?.showPeriodSelector}
      refreshSignal={options?.refreshSignal}
      externalViewMode={options?.viewMode}
      onExternalViewModeChange={options?.onViewModeChange}
      showViewModeToggle={options?.showViewModeToggle}
    />
  ),
  significant_policies: (standard, options) => (
    <SignificantAccountingPoliciesPage
      standard={standard}
      externalPeriodId={options?.periodId}
      onExternalPeriodChange={options?.onPeriodChange}
      showPeriodSelector={options?.showPeriodSelector}
      refreshSignal={options?.refreshSignal}
    />
  ),
  notes_to_accounts: (standard, options) => (
    <NotesToAccountsPage
      standard={standard}
      externalPeriodId={options?.periodId}
      onExternalPeriodChange={options?.onPeriodChange}
      showPeriodSelector={options?.showPeriodSelector}
      refreshSignal={options?.refreshSignal}
      externalViewMode={options?.viewMode}
      onExternalViewModeChange={options?.onViewModeChange}
      showViewModeToggle={options?.showViewModeToggle}
    />
  ),
  other_notes: (standard, options) => (
    <AnnexuresPage
      standard={standard}
      externalPeriodId={options?.periodId}
      onExternalPeriodChange={options?.onPeriodChange}
      showPeriodSelector={options?.showPeriodSelector}
      refreshSignal={options?.refreshSignal}
    />
  ),
  disclosures: (_standard) => <DisclosureChecklistPage />,
};

export default function FinancialsLandingPage() {
  const [searchParams] = useSearchParams();
  const { selectedCompanyId } = useCompany();
  const appliedRouteSelectionRef = useRef('');
  const [framework, setFramework] = useState<FinancialFramework>(() => {
    if (typeof window === 'undefined') return 'general';
    const saved = localStorage.getItem(FRAMEWORK_STORAGE_KEY);
    return saved === 'ind_as' ? 'ind_as' : 'general';
  });
  const [isTabsCollapsed, setIsTabsCollapsed] = useState(false);
  const [isWorkspaceFullscreen, setIsWorkspaceFullscreen] = useState(false);
  const [layouts, setLayouts] = useState<Record<FinancialFramework, StatementSection[]>>(() => ({
    general: getDefaultSections('general'),
    ind_as: getDefaultSections('ind_as'),
  }));
  const [activeByFramework, setActiveByFramework] = useState<Record<FinancialFramework, string>>({
    general: 'balance_sheet',
    ind_as: 'balance_sheet',
  });
  const [customTitle, setCustomTitle] = useState('');
  const [customDescription, setCustomDescription] = useState('');
  const [sharedPeriodId, setSharedPeriodId] = useState<number | null>(null);
  const [periodRefreshSignal, setPeriodRefreshSignal] = useState(0);
  const [sharedViewModeBySection, setSharedViewModeBySection] = useState<Record<string, 'annual' | 'monthly'>>(
    DEFAULT_SHARED_VIEW_MODES
  );
  const [isViewModePrefsReady, setIsViewModePrefsReady] = useState(false);
  const viewModeStorageKey = `${VIEW_MODE_STORAGE_PREFIX}:${selectedCompanyId ?? 'default'}`;
  const requestedStandardParam = (searchParams.get('standard') || '').trim().toLowerCase();
  const requestedFramework: FinancialFramework | null =
    requestedStandardParam === 'ind_as'
      ? 'ind_as'
      : requestedStandardParam === 'schedule_iii'
      ? 'general'
      : null;
  const requestedSectionFromUrl = (searchParams.get('section') || '').trim().toLowerCase();
  const requestedNoteFromUrl = (searchParams.get('note') || '').trim().toLowerCase();
  const requestedSectionId = requestedSectionFromUrl || (requestedNoteFromUrl ? 'notes_to_accounts' : '');
  const requestedRouteSelectionKey = `${requestedFramework ?? ''}|${requestedSectionId}|${requestedNoteFromUrl}`;

  const sections = layouts[framework];
  const activeSectionId = activeByFramework[framework];
  const activeSection = useMemo(
    () => sections.find((section) => section.id === activeSectionId) ?? sections[0],
    [sections, activeSectionId]
  );
  const selectedStandard: FinancialStandard = framework === 'ind_as' ? 'ind_as' : 'schedule_iii';
  const inlineRenderer = activeSection ? INLINE_SECTION_RENDERERS[activeSection.id] : undefined;
  const hasInlineWorkspace = Boolean(inlineRenderer);
  const useSharedPeriodControl = Boolean(activeSection && SHARED_PERIOD_SECTION_IDS.has(activeSection.id));
  const useSharedViewModeControl = Boolean(activeSection && MONTHLY_VIEW_SECTION_IDS.has(activeSection.id));
  const removeInlineOuterBlock = Boolean(activeSection && OUTER_BLOCK_REMOVED_SECTION_IDS.has(activeSection.id));
  const activeSharedViewMode: 'annual' | 'monthly' =
    activeSection && sharedViewModeBySection[activeSection.id] ? sharedViewModeBySection[activeSection.id] : 'annual';
  const statementHeaderAction = hasInlineWorkspace ? (
    <button
      onClick={() => setIsWorkspaceFullscreen((prev) => !prev)}
      className="inline-flex items-center justify-center w-7 h-7 rounded-md border border-slate-200 bg-white text-slate-600 hover:bg-slate-50"
      title={isWorkspaceFullscreen ? 'Exit fullscreen (Esc)' : 'Open workspace in fullscreen'}
      aria-label={isWorkspaceFullscreen ? 'Exit fullscreen' : 'Open fullscreen'}
    >
      {isWorkspaceFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
    </button>
  ) : null;

  useEffect(() => {
    if (sections.length === 0) return;
    if (!sections.some((section) => section.id === activeSectionId)) {
      setActiveByFramework((prev) => ({ ...prev, [framework]: sections[0].id }));
    }
  }, [sections, framework, activeSectionId]);

  useEffect(() => {
    if (!requestedFramework && !requestedSectionId) return;
    if (requestedRouteSelectionKey === appliedRouteSelectionRef.current) return;

    let targetFramework: FinancialFramework = requestedFramework ?? framework;
    if (requestedFramework && requestedFramework !== framework) {
      setFramework(requestedFramework);
      targetFramework = requestedFramework;
    }

    let nextSectionId = requestedSectionId;
    const targetSections = layouts[targetFramework] ?? [];
    if (nextSectionId && !targetSections.some((section) => section.id === nextSectionId)) {
      nextSectionId = targetSections.some((section) => section.id === 'notes_to_accounts')
        ? 'notes_to_accounts'
        : '';
    }

    if (nextSectionId) {
      setActiveByFramework((prev) => (
        prev[targetFramework] === nextSectionId
          ? prev
          : { ...prev, [targetFramework]: nextSectionId }
      ));
    }

    appliedRouteSelectionRef.current = requestedRouteSelectionKey;
  }, [requestedFramework, requestedSectionId, requestedRouteSelectionKey, framework, layouts]);

  useEffect(() => {
    if (!isWorkspaceFullscreen) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [isWorkspaceFullscreen]);

  useEffect(() => {
    if (!isWorkspaceFullscreen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setIsWorkspaceFullscreen(false);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isWorkspaceFullscreen]);

  useEffect(() => {
    if (!hasInlineWorkspace && isWorkspaceFullscreen) {
      setIsWorkspaceFullscreen(false);
    }
  }, [hasInlineWorkspace, isWorkspaceFullscreen]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    localStorage.setItem(FRAMEWORK_STORAGE_KEY, framework);
  }, [framework]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    setIsViewModePrefsReady(false);

    const raw = localStorage.getItem(viewModeStorageKey);
    if (!raw) {
      setSharedViewModeBySection(DEFAULT_SHARED_VIEW_MODES);
      setIsViewModePrefsReady(true);
      return;
    }

    try {
      const parsed = JSON.parse(raw) as Partial<Record<string, string>>;
      const sanitized: Record<string, 'annual' | 'monthly'> = { ...DEFAULT_SHARED_VIEW_MODES };
      for (const key of Object.keys(DEFAULT_SHARED_VIEW_MODES)) {
        const value = parsed[key];
        if (value === 'annual' || value === 'monthly') sanitized[key] = value;
      }
      setSharedViewModeBySection(sanitized);
    } catch {
      setSharedViewModeBySection(DEFAULT_SHARED_VIEW_MODES);
    } finally {
      setIsViewModePrefsReady(true);
    }
  }, [viewModeStorageKey]);

  useEffect(() => {
    if (typeof window === 'undefined' || !isViewModePrefsReady) return;
    localStorage.setItem(viewModeStorageKey, JSON.stringify(sharedViewModeBySection));
  }, [isViewModePrefsReady, viewModeStorageKey, sharedViewModeBySection]);

  const setActiveSection = (sectionId: string) => {
    setActiveByFramework((prev) => ({ ...prev, [framework]: sectionId }));
  };

  const moveSection = (sectionId: string, direction: -1 | 1) => {
    setLayouts((prev) => {
      const current = [...prev[framework]];
      const index = current.findIndex((section) => section.id === sectionId);
      if (index === -1) return prev;
      const nextIndex = index + direction;
      if (nextIndex < 0 || nextIndex >= current.length) return prev;
      [current[index], current[nextIndex]] = [current[nextIndex], current[index]];
      return { ...prev, [framework]: current };
    });
  };

  const resetLayout = () => {
    setLayouts((prev) => ({ ...prev, [framework]: getDefaultSections(framework) }));
    setActiveByFramework((prev) => ({ ...prev, [framework]: 'balance_sheet' }));
  };

  const addCustomSection = () => {
    const title = customTitle.trim();
    if (!title) return;

    const customSection: StatementSection = {
      id: `custom_${Date.now()}`,
      title,
      description: customDescription.trim() || 'Custom section for company specific presentation and disclosures.',
      icon: Table,
      tag: 'Custom',
      previewLines: [
        'Company specific structure and alignment',
        'Attach custom note tables and disclosures',
        'Keep references to source schedules',
      ],
      previewRows: [
        { particulars: 'Custom line 1', current: '-', previous: '-' },
        { particulars: 'Custom line 2', current: '-', previous: '-' },
        { particulars: 'Custom line 3', current: '-', previous: '-' },
      ],
      references: ['Custom company presentation'],
      isCustom: true,
    };

    setLayouts((prev) => ({ ...prev, [framework]: [...prev[framework], customSection] }));
    setActiveByFramework((prev) => ({ ...prev, [framework]: customSection.id }));
    setCustomTitle('');
    setCustomDescription('');
  };

  const deleteCustomSection = (sectionId: string) => {
    setLayouts((prev) => ({
      ...prev,
      [framework]: prev[framework].filter((section) => section.id !== sectionId),
    }));
  };

  const handleSharedPeriodComputed = () => {
    setPeriodRefreshSignal((prev) => prev + 1);
  };
  const handleSharedViewModeChange = (mode: 'annual' | 'monthly') => {
    if (!activeSection || !MONTHLY_VIEW_SECTION_IDS.has(activeSection.id)) return;
    setSharedViewModeBySection((prev) => ({ ...prev, [activeSection.id]: mode }));
  };

  return (
    <div className="space-y-4 max-w-[96rem] mx-auto">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="text-xl font-bold text-slate-900">Financials</h1>
            <div className="inline-flex items-center rounded-lg border border-slate-200 bg-white p-1">
              {(['general', 'ind_as'] as FinancialFramework[]).map((key) => {
                const selected = framework === key;
                return (
                  <button
                    key={key}
                    onClick={() => setFramework(key)}
                    className={cn(
                      'h-7 px-2.5 rounded-md text-xs font-semibold transition',
                      selected
                        ? 'bg-teal-600 text-white shadow-sm'
                        : 'text-slate-600 hover:bg-slate-50'
                    )}
                  >
                    {FRAMEWORK_META[key].label}
                  </button>
                );
              })}
            </div>
            {useSharedPeriodControl && (
              <>
                <PeriodSelector
                  periodId={sharedPeriodId}
                  onSelect={setSharedPeriodId}
                  onComputed={handleSharedPeriodComputed}
                  standard={selectedStandard}
                  variant="compact"
                />
                {useSharedViewModeControl && (
                  <div className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 p-1 h-8">
                    <button
                      onClick={() => handleSharedViewModeChange('annual')}
                      title="Annual"
                      className={cn(
                        'h-6 inline-flex items-center justify-center px-2.5 rounded-md text-[11px] font-semibold transition min-w-8',
                        activeSharedViewMode === 'annual'
                          ? 'bg-white text-teal-700 shadow-sm border border-slate-200'
                          : 'text-slate-500 hover:text-slate-700'
                      )}
                    >
                      A
                    </button>
                    <button
                      onClick={() => handleSharedViewModeChange('monthly')}
                      title="Monthly"
                      className={cn(
                        'h-6 inline-flex items-center justify-center px-2.5 rounded-md text-[11px] font-semibold transition min-w-8',
                        activeSharedViewMode === 'monthly'
                          ? 'bg-white text-teal-700 shadow-sm border border-slate-200'
                          : 'text-slate-500 hover:text-slate-700'
                      )}
                    >
                      M
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
          <p className="text-xs text-slate-500 mt-0.5">
            Section tabs and inline statements follow the selected framework.
          </p>
        </div>
        <button
          onClick={resetLayout}
          className="h-8 px-3 rounded-lg border border-slate-200 bg-slate-50 text-xs font-medium text-slate-600 hover:bg-slate-100 transition"
        >
          Reset Section Order
        </button>
      </div>

      <div
        className={cn(
          'grid grid-cols-1 gap-4',
          isTabsCollapsed ? 'xl:grid-cols-[96px_minmax(0,1fr)]' : 'xl:grid-cols-[360px_minmax(0,1fr)]'
        )}
      >
        <div className={cn('bg-white border border-slate-200 rounded-2xl', isTabsCollapsed ? 'p-2' : 'p-3')}>
          <div className={cn('flex items-center mb-2', isTabsCollapsed ? 'justify-center' : 'justify-between')}>
            {isTabsCollapsed ? (
              <span className="text-[10px] font-semibold text-slate-400 uppercase tracking-wide">{sections.length}</span>
            ) : (
              <div>
                <h2 className="text-sm font-semibold text-slate-800">Statement Tabs</h2>
                <p className="text-[11px] text-slate-500">Use arrows to custom align section order.</p>
              </div>
            )}
            <button
              onClick={() => setIsTabsCollapsed((prev) => !prev)}
              className="h-7 w-7 rounded-lg border border-slate-200 bg-white text-slate-500 hover:bg-slate-50 flex items-center justify-center"
              title={isTabsCollapsed ? 'Expand statement tabs' : 'Collapse statement tabs'}
            >
              {isTabsCollapsed ? <PanelLeftOpen className="w-3.5 h-3.5" /> : <PanelLeftClose className="w-3.5 h-3.5" />}
            </button>
          </div>

          {isTabsCollapsed ? (
            <div className="space-y-1.5">
              {sections.map((section) => {
                const Icon = section.icon;
                const active = activeSection?.id === section.id;
                return (
                  <button
                    key={section.id}
                    onClick={() => setActiveSection(section.id)}
                    title={section.title}
                    className={cn(
                      'w-full h-10 rounded-xl border flex items-center justify-center transition',
                      active
                        ? 'border-teal-300 bg-teal-50 text-teal-700'
                        : 'border-slate-200 bg-white text-slate-500 hover:bg-slate-50'
                    )}
                  >
                    <Icon className="w-4 h-4" />
                  </button>
                );
              })}
            </div>
          ) : (
            <>
              <div className="space-y-1.5">
                {sections.map((section, index) => {
                  const Icon = section.icon;
                  const active = activeSection?.id === section.id;
                  return (
                    <div
                      key={section.id}
                      className={cn(
                        'rounded-xl border transition-all flex items-center',
                        active ? 'border-teal-300 bg-teal-50/70' : 'border-slate-200 bg-white'
                      )}
                    >
                      <button
                        onClick={() => setActiveSection(section.id)}
                        className="flex-1 text-left px-3 py-2.5 min-w-0"
                      >
                        <div className="flex items-center gap-2 min-w-0">
                          <div className={cn(
                            'w-7 h-7 rounded-lg border flex items-center justify-center flex-shrink-0',
                            active ? 'bg-white border-teal-200' : 'bg-slate-50 border-slate-200'
                          )}>
                            <Icon className={cn('w-3.5 h-3.5', active ? 'text-teal-600' : 'text-slate-500')} />
                          </div>
                          <div className="min-w-0">
                            <p className={cn('text-xs font-semibold truncate', active ? 'text-teal-700' : 'text-slate-700')}>
                              {section.title}
                            </p>
                            <p className="text-[10px] text-slate-500 truncate">{section.tag}</p>
                          </div>
                        </div>
                      </button>

                      <div className="pr-2 flex items-center gap-1">
                        <button
                          onClick={() => moveSection(section.id, -1)}
                          disabled={index === 0}
                          className="w-6 h-6 rounded-md border border-slate-200 bg-white text-slate-500 disabled:opacity-40 hover:bg-slate-50"
                          title="Move up"
                        >
                          <ChevronUp className="w-3 h-3 mx-auto" />
                        </button>
                        <button
                          onClick={() => moveSection(section.id, 1)}
                          disabled={index === sections.length - 1}
                          className="w-6 h-6 rounded-md border border-slate-200 bg-white text-slate-500 disabled:opacity-40 hover:bg-slate-50"
                          title="Move down"
                        >
                          <ChevronDown className="w-3 h-3 mx-auto" />
                        </button>
                        {section.isCustom && (
                          <button
                            onClick={() => deleteCustomSection(section.id)}
                            className="w-6 h-6 rounded-md border border-red-200 bg-white text-red-500 hover:bg-red-50"
                            title="Delete custom tab"
                          >
                            <Trash2 className="w-3 h-3 mx-auto" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="mt-3 pt-3 border-t border-slate-200 space-y-2">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Add Custom Tab</p>
                <input
                  value={customTitle}
                  onChange={(e) => setCustomTitle(e.target.value)}
                  placeholder="Custom tab title"
                  className="w-full h-8 px-2.5 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-teal-300/50"
                />
                <input
                  value={customDescription}
                  onChange={(e) => setCustomDescription(e.target.value)}
                  placeholder="Optional short description"
                  className="w-full h-8 px-2.5 rounded-lg border border-slate-200 text-xs bg-white focus:outline-none focus:ring-2 focus:ring-teal-300/50"
                />
                <button
                  onClick={addCustomSection}
                  className="h-8 w-full rounded-lg bg-teal-600 text-white text-xs font-semibold hover:bg-teal-700 transition flex items-center justify-center gap-1.5"
                >
                  <Plus className="w-3.5 h-3.5" /> Add Custom Tab
                </button>
              </div>
            </>
          )}
        </div>

        <div
          className={cn(
            'flex flex-col',
            hasInlineWorkspace && removeInlineOuterBlock && !isWorkspaceFullscreen
              ? 'overflow-visible'
              : 'bg-white border border-slate-200 rounded-2xl overflow-hidden',
            isWorkspaceFullscreen && 'fixed inset-2 sm:inset-4 z-[80] shadow-2xl bg-white border border-slate-200 rounded-2xl overflow-hidden'
          )}
        >
          {activeSection ? (
            <>
              {!hasInlineWorkspace && (
                <div className="px-5 py-4 border-b border-slate-100 bg-gradient-to-r from-slate-50 to-white">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3 min-w-0">
                      <div className="w-10 h-10 rounded-xl bg-teal-100 text-teal-700 border border-teal-200 flex items-center justify-center flex-shrink-0">
                        <activeSection.icon className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <h2 className="text-base font-bold text-slate-800">{activeSection.title}</h2>
                        <p className="text-xs text-slate-500 mt-0.5">{activeSection.description}</p>
                      </div>
                    </div>
                    <span
                      className="inline-flex items-center h-8 px-3 rounded-lg text-[11px] font-medium border border-slate-200 bg-slate-50 text-slate-500"
                    >
                      Preview only
                    </span>
                  </div>
                </div>
              )}

              <div className={cn('p-5', isWorkspaceFullscreen && 'flex-1 overflow-y-auto')}>
                {hasInlineWorkspace ? (
                  removeInlineOuterBlock ? (
                    inlineRenderer
                      ? inlineRenderer(selectedStandard, {
                          statementHeaderAction,
                          periodId: sharedPeriodId,
                          onPeriodChange: setSharedPeriodId,
                          showPeriodSelector: !useSharedPeriodControl,
                          refreshSignal: periodRefreshSignal,
                          viewMode: useSharedViewModeControl ? activeSharedViewMode : undefined,
                          onViewModeChange: useSharedViewModeControl ? handleSharedViewModeChange : undefined,
                          showViewModeToggle: !useSharedViewModeControl,
                        })
                      : null
                  ) : (
                    <div className="rounded-xl border border-slate-200 bg-slate-50/40 p-4">
                      {inlineRenderer
                        ? inlineRenderer(selectedStandard, {
                            statementHeaderAction,
                            periodId: sharedPeriodId,
                            onPeriodChange: setSharedPeriodId,
                            showPeriodSelector: !useSharedPeriodControl,
                            refreshSignal: periodRefreshSignal,
                            viewMode: useSharedViewModeControl ? activeSharedViewMode : undefined,
                            onViewModeChange: useSharedViewModeControl ? handleSharedViewModeChange : undefined,
                            showViewModeToggle: !useSharedViewModeControl,
                          })
                        : null}
                    </div>
                  )
                ) : (
                  <div className="space-y-4">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <div className="rounded-xl border border-slate-200 p-3">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-2">Preview Checklist</p>
                        <ul className="space-y-1.5">
                          {activeSection.previewLines.map((line) => (
                            <li key={line} className="text-xs text-slate-700 flex items-start gap-2">
                              <span className="mt-1 w-1.5 h-1.5 rounded-full bg-teal-500 flex-shrink-0" />
                              <span>{line}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      <div className="rounded-xl border border-slate-200 p-3">
                        <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500 mb-2">Reference Tags</p>
                        <div className="flex flex-wrap gap-1.5">
                          {activeSection.references.map((ref) => (
                            <span key={ref} className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-600">
                              {ref}
                            </span>
                          ))}
                        </div>
                      </div>
                    </div>

                    <div className="rounded-xl border border-slate-200 overflow-hidden">
                      <div className="px-3 py-2 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                        <p className="text-[11px] font-semibold text-slate-600 uppercase tracking-wide">Section Preview</p>
                        <span className="text-[10px] text-slate-500 flex items-center gap-1">
                          <Table className="w-3 h-3" /> sample layout
                        </span>
                      </div>
                      <div className="overflow-x-auto">
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="bg-white border-b border-slate-100">
                              <th className="text-left px-3 py-2 font-semibold text-slate-500">Particulars</th>
                              <th className="text-right px-3 py-2 font-semibold text-slate-500">Current</th>
                              <th className="text-right px-3 py-2 font-semibold text-slate-500">Previous</th>
                            </tr>
                          </thead>
                          <tbody>
                            {activeSection.previewRows.map((row) => (
                              <tr key={row.particulars} className="border-b border-slate-50 last:border-b-0">
                                <td className="px-3 py-2 text-slate-700">{row.particulars}</td>
                                <td className="px-3 py-2 text-right text-slate-600 tabular-nums">{row.current}</td>
                                <td className="px-3 py-2 text-right text-slate-600 tabular-nums">{row.previous}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </>
          ) : (
            <div className="p-8 text-center text-sm text-slate-400">No section selected.</div>
          )}
        </div>
      </div>
    </div>
  );
}

