import AddRoundedIcon from "@mui/icons-material/AddRounded";
import AutoAwesomeRoundedIcon from "@mui/icons-material/AutoAwesomeRounded";
import AutorenewRoundedIcon from "@mui/icons-material/AutorenewRounded";
import CheckCircleRoundedIcon from "@mui/icons-material/CheckCircleRounded";
import ChevronRightRoundedIcon from "@mui/icons-material/ChevronRightRounded";
import ContentCopyRoundedIcon from "@mui/icons-material/ContentCopyRounded";
import DeleteRoundedIcon from "@mui/icons-material/DeleteRounded";
import DescriptionRoundedIcon from "@mui/icons-material/DescriptionRounded";
import DoneAllRoundedIcon from "@mui/icons-material/DoneAllRounded";
import DragIndicatorRoundedIcon from "@mui/icons-material/DragIndicatorRounded";
import EditRoundedIcon from "@mui/icons-material/EditRounded";
import ExpandLessRoundedIcon from "@mui/icons-material/ExpandLessRounded";
import ExpandMoreRoundedIcon from "@mui/icons-material/ExpandMoreRounded";
import KeyboardArrowDownRoundedIcon from "@mui/icons-material/KeyboardArrowDownRounded";
import KeyboardArrowUpRoundedIcon from "@mui/icons-material/KeyboardArrowUpRounded";
import PercentRoundedIcon from "@mui/icons-material/PercentRounded";
import PersonRoundedIcon from "@mui/icons-material/PersonRounded";
import PlayArrowRoundedIcon from "@mui/icons-material/PlayArrowRounded";
import RuleRoundedIcon from "@mui/icons-material/RuleRounded";
import SaveRoundedIcon from "@mui/icons-material/SaveRounded";
import SmartToyRoundedIcon from "@mui/icons-material/SmartToyRounded";
import UploadFileRoundedIcon from "@mui/icons-material/UploadFileRounded";
import VisibilityOffRoundedIcon from "@mui/icons-material/VisibilityOffRounded";
import VisibilityRoundedIcon from "@mui/icons-material/VisibilityRounded";
import WarningAmberRoundedIcon from "@mui/icons-material/WarningAmberRounded";
import { keyframes } from "@emotion/react";
import {
  Alert,
  Box,
  Button,
  CardContent,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Divider,
  Grid,
  IconButton,
  MenuItem,
  Paper,
  Skeleton,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableRow,
  Tab,
  Tabs,
  TextField,
  Tooltip,
  Typography
} from "@mui/material";
import { type ChangeEvent, useEffect, useMemo, useRef, useState } from "react";
import { useAuth } from "../../app/auth/AuthContext";
import { GlassCard } from "../../components/GlassCard";

type RuleSource = "default" | "manual" | "ai";
type RuleStatus = "active" | "inactive";
type ThresholdType = "single" | "aggregate";

type TdsRule = {
  id: string;
  name: string;
  section: string;
  transactionType: string;
  deductor: string;
  deductee: string;
  thresholdType: ThresholdType;
  thresholdValue: number;
  rate: number;
  effectiveDate: string;
  priority: number;
  status: RuleStatus;
  source: RuleSource;
  aiConfidence?: number;
};

type NotebookSource = {
  id: string;
  title: string;
  kind: "Law" | "Circular" | "Notes";
  status: "Pending" | "Parsed" | "Error";
  text?: string;
  fileName?: string;
  mimeType?: string;
  base64Data?: string;
};

type ChatMessage = {
  id: string;
  role: "user" | "assistant";
  text: string;
};

type TestCategory = "created" | "applied" | "default" | "manual" | "ai";

type TestResult = {
  matched: boolean;
  thresholdPassed: boolean;
  rateApplied: number;
  tds: number;
  explanation: string;
};

type AiChatApiResponse = {
  assistantMessage: string;
  analysisSummary?: string;
  clarificationQuestions?: string[];
  warnings?: string[];
  conflicts?: string[];
  ruleDraft?: Partial<TdsRule>;
  ruleDrafts?: Array<{
    ruleDraft?: Partial<TdsRule>;
    ruleTitle?: string;
    detailedTransactionNature?: string;
    ruleType?: string;
    residentStatusApplicability?: string;
    thresholdInterpretation?: string;
    amountBasisForDeduction?: string;
    triggerEvent?: string;
    extractedLegalMeaning?: string;
    supportText?: string;
    confidence?: number;
    confidenceReason?: string;
    ambiguityPoints?: string[];
    clarificationPoints?: string[];
    fieldsNeedingConfirmation?: string[];
    sourceReferences?: string[];
    warnings?: string[];
    legalShape?: {
      section?: string;
      subsection?: string;
      clause?: string;
      proviso?: string;
      explanation?: string;
      applicability?: string;
      residentStatus?: string;
      thresholdBasis?: string;
      tdsBaseApplication?: string;
      triggerEvent?: string;
      effectivePeriod?: string;
      exceptions?: string[];
      overrides?: string[];
      dependencies?: string[];
    };
  }>;
  modelInfo?: {
    mode?: "live" | "fallback";
    model?: string;
    service?: string;
    version?: string;
    pipeline?: string;
  };
};

type AiDecodedDraft = {
  ruleDraft: Partial<TdsRule>;
  ruleTitle?: string;
  detailedTransactionNature?: string;
  ruleType?: string;
  residentStatusApplicability?: string;
  thresholdInterpretation?: string;
  amountBasisForDeduction?: string;
  triggerEvent?: string;
  extractedLegalMeaning: string;
  supportText: string;
  confidence: number;
  confidenceReason?: string;
  ambiguityPoints: string[];
  clarificationPoints: string[];
  fieldsNeedingConfirmation?: string[];
  sourceReferences?: string[];
  warnings?: string[];
  legalShape?: {
    section?: string;
    subsection?: string;
    clause?: string;
    proviso?: string;
    explanation?: string;
    applicability?: string;
    residentStatus?: string;
    thresholdBasis?: string;
    tdsBaseApplication?: string;
    triggerEvent?: string;
    effectivePeriod?: string;
    exceptions?: string[];
    overrides?: string[];
    dependencies?: string[];
  };
};

const fadeUp = keyframes`
  from { opacity: 0; transform: translateY(10px); }
  to { opacity: 1; transform: translateY(0); }
`;

const shimmer = keyframes`
  0% { background-position: -200% 0; }
  100% { background-position: 200% 0; }
`;

const transactionOptions = [
  "Contract Payment",
  "Professional Fees",
  "Rent - Land/Building",
  "Commission",
  "Interest",
  "Salary"
];

const partyOptions = [
  "Company",
  "Firm",
  "Individual/HUF",
  "Trust",
  "Government",
  "AOP/BOI"
];

const moduleItems = [
  { key: "default", label: "Default Rules" },
  { key: "manual", label: "Manual Rules" },
  { key: "ai", label: "AI Update" },
  { key: "repo", label: "Rule Repository" },
  { key: "applicable", label: "Select Applicable Rules" },
  { key: "applied", label: "Applied Rules" },
  { key: "test", label: "Test Rules" }
] as const;

type ModuleKey = (typeof moduleItems)[number]["key"];
type TopSectionKey = "tds" | "other" | "dataset";
type OtherRuleKey = "exceptions" | "overrides";
type DatasetKey = "person" | "rate" | "nature";

type DatasetRate = {
  id: string;
  section: string;
  rate: string;
  note: string;
};

type NatureKeywordEntry = {
  id: string;
  name: string;
  keywords: string[];
};

type PersonMasterEntry = {
  id: string;
  name: string;
  isSystem: boolean;
  isActive: boolean;
};

const otherRuleItems: Array<{ key: OtherRuleKey; label: string }> = [
  { key: "exceptions", label: "Exception Rules" },
  { key: "overrides", label: "Priority Overrides" }
];

const datasetItems: Array<{ key: DatasetKey; label: string; icon: JSX.Element }> = [
  { key: "person", label: "Person", icon: <PersonRoundedIcon fontSize="small" /> },
  { key: "rate", label: "Rate", icon: <PercentRoundedIcon fontSize="small" /> },
  { key: "nature", label: "Nature of Transaction", icon: <RuleRoundedIcon fontSize="small" /> }
];

const defaultRulesSeed: TdsRule[] = [
  {
    id: "R-194C-1",
    name: "194C Contractor - Company",
    section: "194C",
    transactionType: "Contract Payment",
    deductor: "Company",
    deductee: "Company",
    thresholdType: "aggregate",
    thresholdValue: 100000,
    rate: 2,
    effectiveDate: "2025-04-01",
    priority: 1,
    status: "active",
    source: "default"
  },
  {
    id: "R-194J-1",
    name: "194J Professional Fees",
    section: "194J",
    transactionType: "Professional Fees",
    deductor: "Company",
    deductee: "Individual/HUF",
    thresholdType: "single",
    thresholdValue: 30000,
    rate: 10,
    effectiveDate: "2025-04-01",
    priority: 1,
    status: "active",
    source: "default"
  },
  {
    id: "R-194I-1",
    name: "194I Rent",
    section: "194I",
    transactionType: "Rent - Land/Building",
    deductor: "Company",
    deductee: "Firm",
    thresholdType: "aggregate",
    thresholdValue: 240000,
    rate: 10,
    effectiveDate: "2025-04-01",
    priority: 2,
    status: "active",
    source: "default"
  }
];

function sourceColor(source: RuleSource) {
  if (source === "default") return { bg: "#E0ECFF", fg: "#1D4ED8" };
  if (source === "manual") return { bg: "#DCFCE7", fg: "#166534" };
  return { bg: "#F3E8FF", fg: "#6B21A8" };
}

function statusColor(status: RuleStatus) {
  return status === "active"
    ? { bg: "#DCFCE7", fg: "#166534" }
    : { bg: "#FEF3C7", fg: "#92400E" };
}

function formatCurrency(value: number) {
  return new Intl.NumberFormat("en-IN", { maximumFractionDigits: 0 }).format(value);
}

function sanitizeSectionName(value: string) {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "");
}

export function TdsRuleModulePage() {
  const { apiClient } = useAuth();
  const [sidebarHidden, setSidebarHidden] = useState(false);
  const [activeTopSection, setActiveTopSection] = useState<TopSectionKey>("tds");
  const [collapsedSections, setCollapsedSections] = useState<Record<TopSectionKey, boolean>>({
    tds: false,
    other: false,
    dataset: false
  });
  const [moduleKey, setModuleKey] = useState<ModuleKey>("default");
  const [otherRuleKey, setOtherRuleKey] = useState<OtherRuleKey>("exceptions");
  const [datasetKey, setDatasetKey] = useState<DatasetKey>("person");
  const [rules, setRules] = useState<TdsRule[]>([
    ...defaultRulesSeed,
    {
      id: "R-MAN-100",
      name: "Manual - Commission threshold",
      section: "194H",
      transactionType: "Commission",
      deductor: "Company",
      deductee: "Firm",
      thresholdType: "single",
      thresholdValue: 15000,
      rate: 5,
      effectiveDate: "2025-04-01",
      priority: 3,
      status: "active",
      source: "manual"
    },
    {
      id: "R-AI-111",
      name: "AI - Interest payment checks",
      section: "194A",
      transactionType: "Interest",
      deductor: "Firm",
      deductee: "Individual/HUF",
      thresholdType: "aggregate",
      thresholdValue: 40000,
      rate: 10,
      effectiveDate: "2025-04-01",
      priority: 4,
      status: "active",
      source: "ai",
      aiConfidence: 0.87
    }
  ]);
  const [selectedRuleIds, setSelectedRuleIds] = useState<string[]>(["R-194C-1", "R-194J-1", "R-AI-111"]);
  const [appliedRuleIds, setAppliedRuleIds] = useState<string[]>([]);
  const [canEditDefault] = useState(true);
  const [personName, setPersonName] = useState("");
  const [personMasters, setPersonMasters] = useState<PersonMasterEntry[]>([]);
  const [personLoading, setPersonLoading] = useState(false);
  const [personSaving, setPersonSaving] = useState(false);
  const [personError, setPersonError] = useState<string | null>(null);
  const [rateForm, setRateForm] = useState({ section: "", rate: "", note: "" });
  const [rateEntries, setRateEntries] = useState<DatasetRate[]>([]);
  const [natureForm, setNatureForm] = useState({ name: "", keywordText: "" });
  const [natureEntries, setNatureEntries] = useState<NatureKeywordEntry[]>([]);
  const [natureSavedIds, setNatureSavedIds] = useState<string[]>([]);
  const [natureEditId, setNatureEditId] = useState<string | null>(null);
  const [natureSaving, setNatureSaving] = useState(false);
  const [natureLoading, setNatureLoading] = useState(false);
  const [natureError, setNatureError] = useState<string | null>(null);

  const [manualForm, setManualForm] = useState({
    section: "",
    transactionType: "",
    deductor: "Company",
    deductee: "Individual/HUF",
    thresholdType: "single" as ThresholdType,
    thresholdValue: "",
    rate: "",
    effectiveDate: "",
    priority: "1"
  });

  const [sourceTag, setSourceTag] = useState<NotebookSource["kind"]>("Law");
  const [sourceText, setSourceText] = useState("");
  const [sources, setSources] = useState<NotebookSource[]>([]);
  const sourceFileInputRef = useRef<HTMLInputElement | null>(null);
  const [chatInput, setChatInput] = useState("");
  const [chatLoading, setChatLoading] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);
  const [aiModelInfo, setAiModelInfo] = useState<{
    mode: "live" | "fallback";
    model: string;
    service?: string;
    version?: string;
    pipeline?: string;
  } | null>(null);
  const [chat, setChat] = useState<ChatMessage[]>([
    {
      id: "C-0",
      role: "assistant",
      text: "Share section extract or upload a PDF summary. I will ask clarifications, then generate a structured TDS rule draft."
    }
  ]);
  const [aiDraftBundles, setAiDraftBundles] = useState<AiDecodedDraft[]>([]);
  const [activeAiDraftIndex, setActiveAiDraftIndex] = useState(0);
  const [aiClarificationQuestions, setAiClarificationQuestions] = useState<string[]>([]);
  const [aiAssistantMessage, setAiAssistantMessage] = useState("");
  const [aiAnalysisSummary, setAiAnalysisSummary] = useState("");
  const [aiWarnings, setAiWarnings] = useState<string[]>([]);
  const [aiConflicts, setAiConflicts] = useState<string[]>([]);
  const [aiBasisOpen, setAiBasisOpen] = useState(false);
  const [aiBasisExpandSupport, setAiBasisExpandSupport] = useState(false);
  const [aiDraft, setAiDraft] = useState<Partial<TdsRule> | null>(null);

  const [repoTab, setRepoTab] = useState<"all" | RuleSource>("all");
  const [repoView, setRepoView] = useState<"table" | "card">("table");

  const [selectorQuery, setSelectorQuery] = useState("");
  const [leftPicked, setLeftPicked] = useState<string[]>([]);
  const [rightPicked, setRightPicked] = useState<string[]>([]);

  const [testCategory, setTestCategory] = useState<TestCategory>("applied");
  const [testRuleId, setTestRuleId] = useState("");
  const [testInputs, setTestInputs] = useState({
    amount: "",
    aggregateValue: "",
    date: "",
    deductor: "Company",
    deductee: "Individual/HUF",
    transactionType: ""
  });
  const [testResult, setTestResult] = useState<TestResult | null>(null);

  const defaultRules = useMemo(() => rules.filter((r) => r.source === "default"), [rules]);
  const manualNatureOptions = useMemo(
    () =>
      natureEntries
        .map((entry) => entry.name.trim())
        .filter(Boolean)
        .sort((a, b) => a.localeCompare(b)),
    [natureEntries]
  );
  const partySelectionOptions = useMemo(() => {
    const activeEntries = personMasters
      .filter((entry) => entry.isActive)
      .map((entry) => entry.name.trim())
      .filter(Boolean);
    return activeEntries.length ? activeEntries : partyOptions;
  }, [personMasters]);

  const ruleWarnings = useMemo(() => {
    const thresholdValue = Number(manualForm.thresholdValue);
    if (!manualForm.section || !manualForm.transactionType || !Number.isFinite(thresholdValue)) return [];

    return rules
      .filter(
        (r) =>
          r.section.toLowerCase() === manualForm.section.toLowerCase() &&
          r.transactionType.toLowerCase() === manualForm.transactionType.toLowerCase() &&
          r.deductor === manualForm.deductor &&
          r.deductee === manualForm.deductee
      )
      .map(
        (r) =>
          `Potential overlap with ${r.name} (${r.thresholdType} threshold ${formatCurrency(r.thresholdValue)} @ ${r.rate}%).`
      );
  }, [manualForm, rules]);

  const allRuleMap = useMemo(() => new Map(rules.map((r) => [r.id, r])), [rules]);

  const leftRules = useMemo(() => {
    const q = selectorQuery.trim().toLowerCase();
    return rules
      .filter((r) => !selectedRuleIds.includes(r.id))
      .filter((r) => (q ? `${r.name} ${r.section} ${r.transactionType}`.toLowerCase().includes(q) : true));
  }, [rules, selectedRuleIds, selectorQuery]);

  const rightRules = useMemo(
    () => selectedRuleIds.map((id) => allRuleMap.get(id)).filter((r): r is TdsRule => Boolean(r)),
    [selectedRuleIds, allRuleMap]
  );
  const appliedRules = useMemo(
    () => appliedRuleIds.map((id) => allRuleMap.get(id)).filter((r): r is TdsRule => Boolean(r)),
    [appliedRuleIds, allRuleMap]
  );

  const filteredRepoRules = useMemo(
    () => (repoTab === "all" ? rules : rules.filter((r) => r.source === repoTab)),
    [rules, repoTab]
  );

  const testRules = useMemo(() => {
    if (testCategory === "created") return rules.filter((r) => r.source !== "default");
    if (testCategory === "applied") return rules.filter((r) => appliedRuleIds.includes(r.id));
    if (testCategory === "default") return rules.filter((r) => r.source === "default");
    if (testCategory === "manual") return rules.filter((r) => r.source === "manual");
    return rules.filter((r) => r.source === "ai");
  }, [rules, appliedRuleIds, testCategory]);

  const selectedTestRule = useMemo(() => testRules.find((r) => r.id === testRuleId) ?? null, [testRules, testRuleId]);
  const selectedAiDraftBundle = useMemo(
    () => aiDraftBundles[activeAiDraftIndex] ?? null,
    [aiDraftBundles, activeAiDraftIndex]
  );

  const addManualRule = () => {
    const section = sanitizeSectionName(manualForm.section.trim());
    const threshold = Number(manualForm.thresholdValue);
    const rate = Number(manualForm.rate);
    const priority = Number(manualForm.priority);

    if (
      !section ||
      !/^[A-Z0-9]+$/.test(section) ||
      !manualForm.transactionType.trim() ||
      !manualForm.effectiveDate ||
      !Number.isFinite(threshold) ||
      !Number.isFinite(rate)
    ) {
      return;
    }

    const newRule: TdsRule = {
      id: `R-MAN-${Date.now()}`,
      name: `${section} ${manualForm.transactionType}`,
      section,
      transactionType: manualForm.transactionType,
      deductor: manualForm.deductor,
      deductee: manualForm.deductee,
      thresholdType: manualForm.thresholdType,
      thresholdValue: threshold,
      rate,
      effectiveDate: manualForm.effectiveDate,
      priority: Number.isFinite(priority) ? priority : 1,
      status: "active",
      source: "manual"
    };

    setRules((prev) => [newRule, ...prev]);
    setManualForm({
      section: "",
      transactionType: "",
      deductor: "Company",
      deductee: "Individual/HUF",
      thresholdType: "single",
      thresholdValue: "",
      rate: "",
      effectiveDate: "",
      priority: "1"
    });
  };

  const addSource = () => {
    const text = sourceText.trim();
    if (!text) return;
    const next: NotebookSource = {
      id: `S-${Date.now()}`,
      title: `${sourceTag} Source ${sources.length + 1}`,
      kind: sourceTag,
      status: "Pending",
      text
    };
    setSources((prev) => [next, ...prev]);
    setSourceText("");
  };

  const onPickSourceFile = () => {
    sourceFileInputRef.current?.click();
  };

  const onSourceFileChange = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result ?? ""));
        reader.onerror = () => reject(new Error("Failed to read file"));
        reader.readAsDataURL(file);
      });
      const base64Data = dataUrl.includes(",") ? dataUrl.split(",")[1] : dataUrl;
      setSources((prev) => [
        {
          id: `S-${Date.now()}`,
          title: `${sourceTag} File: ${file.name}`,
          kind: sourceTag,
          status: "Pending",
          fileName: file.name,
          mimeType: file.type || "application/octet-stream",
          base64Data,
          text: ""
        },
        ...prev
      ]);
    } finally {
      event.target.value = "";
    }
  };

  const runAiChat = async (overrideMessage?: string) => {
    const text = (overrideMessage ?? chatInput).trim();
    if (!text) return;

    const userMessage: ChatMessage = { id: `C-${Date.now()}`, role: "user", text };
    setChat((prev) => [...prev, userMessage]);
    if (!overrideMessage) setChatInput("");
    setChatLoading(true);
    setAiError(null);

    try {
      const chatHistoryPayload = [...chat, userMessage].slice(-20).map((m) => ({ role: m.role, text: m.text }));
      const result = await apiClient.post("/tds/ai/chat", {
        message: text,
        sources: sources.map((s) => ({
          title: s.title,
          kind: s.kind,
          text: s.text,
          fileName: s.fileName,
          mimeType: s.mimeType,
          base64Data: s.base64Data
        })),
        chatHistory: chatHistoryPayload
      });
      const payload = result.data as AiChatApiResponse;
      const bundles: AiDecodedDraft[] = (payload.ruleDrafts ?? [])
        .map((item) => ({
          ruleDraft: { ...(item.ruleDraft ?? {}), source: "ai" as RuleSource },
          ruleTitle: item.ruleTitle,
          detailedTransactionNature: item.detailedTransactionNature,
          ruleType: item.ruleType,
          residentStatusApplicability: item.residentStatusApplicability,
          thresholdInterpretation: item.thresholdInterpretation,
          amountBasisForDeduction: item.amountBasisForDeduction,
          triggerEvent: item.triggerEvent,
          extractedLegalMeaning: item.extractedLegalMeaning ?? "Legal meaning extracted.",
          supportText: item.supportText ?? "",
          confidence: item.confidence ?? Number(item.ruleDraft?.aiConfidence ?? 0.7),
          confidenceReason: item.confidenceReason,
          ambiguityPoints: item.ambiguityPoints ?? [],
          clarificationPoints: item.clarificationPoints ?? [],
          fieldsNeedingConfirmation: item.fieldsNeedingConfirmation ?? [],
          sourceReferences: item.sourceReferences ?? [],
          warnings: item.warnings ?? [],
          legalShape: item.legalShape
        }))
        .filter((item) => Boolean(
          item.ruleDraft.section ||
          item.ruleDraft.transactionType ||
          item.ruleType ||
          item.extractedLegalMeaning ||
          item.supportText
        ));

      const preferredDraftIndex = bundles.findIndex((bundle) => bundle.ruleType === "base_rule");
      const nextActiveIndex = preferredDraftIndex >= 0 ? preferredDraftIndex : 0;
      const firstDraft =
        bundles[nextActiveIndex]?.ruleDraft ??
        bundles[0]?.ruleDraft ??
        ({
          ...(payload.ruleDraft ?? {}),
          source: "ai"
        } as Partial<TdsRule>);

      setAiDraft(firstDraft);
      setAiDraftBundles(bundles);
      setActiveAiDraftIndex(nextActiveIndex);
      setAiAssistantMessage(payload.assistantMessage ?? "");
      setAiAnalysisSummary(payload.analysisSummary ?? "");
      setAiWarnings(payload.warnings ?? []);
      setAiConflicts(payload.conflicts ?? []);
      setAiClarificationQuestions(
        payload.clarificationQuestions ?? bundles[nextActiveIndex]?.clarificationPoints ?? []
      );
      setSources((prev) => prev.map((s) => ({ ...s, status: "Parsed" })));
      setAiModelInfo({
        mode: payload.modelInfo?.mode ?? "fallback",
        model: payload.modelInfo?.model ?? "unknown",
        service: payload.modelInfo?.service,
        version: payload.modelInfo?.version,
        pipeline: payload.modelInfo?.pipeline
      });
      setChat((prev) => [
        ...prev,
        {
          id: `C-${Date.now()}-AI`,
          role: "assistant",
          text: payload.assistantMessage || "Legal text decoded. Review output drafts and clarifications."
        },
        ...((payload.clarificationQuestions ?? bundles[nextActiveIndex]?.clarificationPoints ?? []).slice(0, 5).map((q, idx) => ({
          id: `C-${Date.now()}-Q-${idx}`,
          role: "assistant" as const,
          text: `Clarification ${idx + 1}: ${q}`
        })))
      ]);
      if (!bundles.length && !payload.ruleDraft) {
        setAiError("AI response did not contain any usable draft. Please provide more source detail.");
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : "AI service call failed.";
      setAiError(message);
      setSources((prev) =>
        prev.map((s) => (s.status === "Parsed" ? s : { ...s, status: "Error" }))
      );
      setChat((prev) => [
        ...prev,
        {
          id: `C-${Date.now()}-ERR`,
          role: "assistant",
          text: "I could not reach the AI service right now. Please retry after checking backend AI configuration."
        }
      ]);
    } finally {
      setChatLoading(false);
    }
  };

  const createRuleFromAiDraft = (draft: Partial<TdsRule>, source: RuleSource) => {
    if (!draft?.section || !draft.transactionType || !draft.thresholdValue || !draft.rate) return;
    const finalRule: TdsRule = {
      id: draft.id ?? `R-${source.toUpperCase()}-${Date.now()}`,
      name: draft.name ?? `${source === "manual" ? "Manual" : "AI"} Rule ${draft.section}`,
      section: draft.section,
      transactionType: draft.transactionType,
      deductor: draft.deductor ?? "Company",
      deductee: draft.deductee ?? "Individual/HUF",
      thresholdType: draft.thresholdType ?? "single",
      thresholdValue: Number(draft.thresholdValue),
      rate: Number(draft.rate),
      effectiveDate: draft.effectiveDate ?? "2026-04-01",
      priority: Number(draft.priority ?? 1),
      status: "active",
      source,
      aiConfidence: draft.aiConfidence
    };
    setRules((prev) => [finalRule, ...prev]);
  };

  const approveAiRule = (draftOverride?: Partial<TdsRule>) => {
    const draftToApprove = draftOverride ?? aiDraft;
    if (!draftToApprove) return;
    createRuleFromAiDraft(draftToApprove, "ai");
    setAiDraft(null);
    setAiDraftBundles([]);
    setAiClarificationQuestions([]);
    setAiAssistantMessage("");
    setAiAnalysisSummary("");
    setAiWarnings([]);
    setAiConflicts([]);
    setModuleKey("repo");
  };

  const saveAsAiRule = (draftOverride?: Partial<TdsRule>) => {
    const draftToSave = draftOverride ?? aiDraft;
    if (!draftToSave) return;
    createRuleFromAiDraft(draftToSave, "ai");
  };

  const convertToManualRule = (draftOverride?: Partial<TdsRule>) => {
    const draftToConvert = draftOverride ?? aiDraft;
    if (!draftToConvert) return;
    createRuleFromAiDraft(draftToConvert, "manual");
  };

  const askAiToRefineDraft = (draftBundle: AiDecodedDraft) => {
    const refinePrompt = [
      `Refine this draft for section ${draftBundle.ruleDraft.section ?? "unknown"}.`,
      draftBundle.ruleTitle ? `Rule title: ${draftBundle.ruleTitle}.` : "",
      draftBundle.thresholdInterpretation ? `Current threshold interpretation: ${draftBundle.thresholdInterpretation}.` : "",
      draftBundle.amountBasisForDeduction ? `Current amount basis: ${draftBundle.amountBasisForDeduction}.` : "",
      "Please improve legal decoding, split exception/proviso rules if needed, and return updated structured drafts."
    ]
      .filter(Boolean)
      .join(" ");
    setChatInput(refinePrompt);
    void runAiChat(refinePrompt);
  };

  const cloneRule = (rule: TdsRule) => {
    const clone: TdsRule = {
      ...rule,
      id: `${rule.id}-CLONE-${Date.now()}`,
      name: `${rule.name} (Clone)`,
      source: "manual"
    };
    setRules((prev) => [clone, ...prev]);
  };

  const toggleRule = (id: string) => {
    setRules((prev) => prev.map((r) => (r.id === id ? { ...r, status: r.status === "active" ? "inactive" : "active" } : r)));
  };

  const moveToSelected = () => {
    if (!leftPicked.length) return;
    setSelectedRuleIds((prev) => [...prev, ...leftPicked]);
    setLeftPicked([]);
  };

  const moveAllToSelected = () => {
    setSelectedRuleIds((prev) => [...prev, ...leftRules.map((r) => r.id)]);
    setLeftPicked([]);
  };

  const removeFromSelected = () => {
    if (!rightPicked.length) return;
    setSelectedRuleIds((prev) => prev.filter((id) => !rightPicked.includes(id)));
    setRightPicked([]);
  };

  const removeAllSelected = () => {
    setSelectedRuleIds([]);
    setRightPicked([]);
  };

  const moveSelectedOrder = (id: string, direction: "up" | "down") => {
    setSelectedRuleIds((prev) => {
      const idx = prev.indexOf(id);
      if (idx < 0) return prev;
      const next = [...prev];
      const swapWith = direction === "up" ? idx - 1 : idx + 1;
      if (swapWith < 0 || swapWith >= next.length) return prev;
      [next[idx], next[swapWith]] = [next[swapWith], next[idx]];
      return next;
    });
  };

  const applySelectedRules = () => {
    setAppliedRuleIds([...selectedRuleIds]);
  };

  const toggleSectionCollapse = (section: TopSectionKey) => {
    setCollapsedSections((prev) => ({ ...prev, [section]: !prev[section] }));
  };

  const loadPersonMasters = async () => {
    setPersonLoading(true);
    setPersonError(null);
    try {
      const res = await apiClient.get("/master/persons");
      const data = res.data as { persons: PersonMasterEntry[] };
      setPersonMasters(data.persons ?? []);
    } catch {
      setPersonError("Failed to load person master entries");
    } finally {
      setPersonLoading(false);
    }
  };

  const loadNatureEntries = async () => {
    setNatureLoading(true);
    setNatureError(null);
    try {
      const res = await apiClient.get("/master/nature-of-transaction");
      const data = res.data as { entries: NatureKeywordEntry[] };
      setNatureEntries(data.entries ?? []);
      setNatureSavedIds((data.entries ?? []).map((e) => e.id));
    } catch {
      setNatureError("Failed to load entries");
    } finally {
      setNatureLoading(false);
    }
  };

  useEffect(() => {
    void loadPersonMasters();
    void loadNatureEntries();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const addPerson = async () => {
    const next = personName.trim();
    if (!next) return;
    if (personMasters.some((p) => p.name.toLowerCase() === next.toLowerCase())) return;
    setPersonSaving(true);
    setPersonError(null);
    try {
      const res = await apiClient.post("/master/persons", { name: next });
      const data = res.data as { person?: PersonMasterEntry };
      if (data.person) {
        setPersonMasters((prev) => [...prev, data.person!].sort((a, b) => {
          if (a.isSystem !== b.isSystem) return a.isSystem ? -1 : 1;
          return a.name.localeCompare(b.name);
        }));
      } else {
        await loadPersonMasters();
      }
      setPersonName("");
    } catch {
      setPersonError("Failed to add person master entry");
    } finally {
      setPersonSaving(false);
    }
  };

  const deletePerson = async (entry: PersonMasterEntry) => {
    if (entry.isSystem) return;
    setPersonSaving(true);
    setPersonError(null);
    try {
      await apiClient.delete(`/master/persons/${entry.id}`);
      setPersonMasters((prev) => prev.filter((p) => p.id !== entry.id));
    } catch {
      setPersonError("Failed to delete person master entry");
    } finally {
      setPersonSaving(false);
    }
  };

  const addRate = () => {
    if (!rateForm.section.trim() || !rateForm.rate.trim()) return;
    setRateEntries((prev) => [
      ...prev,
      {
        id: `RATE-${Date.now()}`,
        section: rateForm.section.toUpperCase(),
        rate: rateForm.rate,
        note: rateForm.note
      }
    ]);
    setRateForm({ section: "", rate: "", note: "" });
  };

  const addNatureEntry = () => {
    const name = natureForm.name.trim();
    if (!name) return;
    const keywords = natureForm.keywordText
      .split(",")
      .map((k) => k.trim())
      .filter(Boolean);
    const tempId = `NATURE-UNSAVED-${Date.now()}`;
    setNatureEntries((prev) => [
      ...prev,
      { id: tempId, name, keywords }
    ]);
    setNatureForm({ name: "", keywordText: "" });
  };

  const saveNatureEntry = async (entry: NatureKeywordEntry) => {
    setNatureSaving(true);
    setNatureError(null);
    try {
      const isEdit = natureSavedIds.includes(entry.id);
      if (isEdit) {
        const res = await apiClient.put(`/master/nature-of-transaction/${entry.id}`, {
          name: entry.name,
          keywords: entry.keywords
        });
        const data = res.data as { entry: NatureKeywordEntry };
        setNatureEntries((prev) => prev.map((e) => e.id === entry.id ? data.entry : e));
        setNatureSavedIds((prev) => prev.includes(data.entry.id) ? prev : prev.map((id) => id === entry.id ? data.entry.id : id));
      } else {
        const res = await apiClient.post("/master/nature-of-transaction", {
          name: entry.name,
          keywords: entry.keywords
        });
        const data = res.data as { entry: NatureKeywordEntry };
        // Replace the temp entry with the DB entry
        setNatureEntries((prev) => prev.map((e) => e.id === entry.id ? data.entry : e));
        setNatureSavedIds((prev) => [...prev, data.entry.id]);
      }
      setNatureEditId(null);
    } catch {
      setNatureError("Failed to save entry");
    } finally {
      setNatureSaving(false);
    }
  };

  const deleteNatureEntry = async (entryId: string) => {
    const isSaved = natureSavedIds.includes(entryId);
    if (isSaved) {
      setNatureSaving(true);
      try {
        await apiClient.delete(`/master/nature-of-transaction/${entryId}`);
        setNatureEntries((prev) => prev.filter((e) => e.id !== entryId));
        setNatureSavedIds((prev) => prev.filter((id) => id !== entryId));
      } catch {
        setNatureError("Failed to delete entry");
      } finally {
        setNatureSaving(false);
      }
    } else {
      // Locally added unsaved entry – just remove from list
      setNatureEntries((prev) => prev.filter((e) => e.id !== entryId));
    }
  };

  const startEditNature = (entry: NatureKeywordEntry) => {
    setNatureEditId(entry.id);
    setNatureForm({ name: entry.name, keywordText: entry.keywords.join(", ") });
  };

  const applyEditNature = () => {
    if (!natureEditId) return;
    const name = natureForm.name.trim();
    if (!name) return;
    const keywords = natureForm.keywordText.split(",").map((k) => k.trim()).filter(Boolean);
    const updated: NatureKeywordEntry = { id: natureEditId, name, keywords };
    setNatureEntries((prev) => prev.map((e) => e.id === natureEditId ? updated : e));
    setNatureForm({ name: "", keywordText: "" });
    setNatureEditId(null);
    // If already saved to DB, persist the change immediately
    if (natureSavedIds.includes(natureEditId)) {
      saveNatureEntry(updated);
    }
  };

  const onRunTest = () => {
    if (!selectedTestRule) return;
    const amount = Number(testInputs.amount);
    const aggregate = Number(testInputs.aggregateValue || testInputs.amount);
    const thresholdBase = selectedTestRule.thresholdType === "aggregate" ? aggregate : amount;

    const transactionMatch = !testInputs.transactionType || testInputs.transactionType === selectedTestRule.transactionType;
    const partyMatch = testInputs.deductor === selectedTestRule.deductor && testInputs.deductee === selectedTestRule.deductee;
    const thresholdPassed = Number.isFinite(thresholdBase) && thresholdBase >= selectedTestRule.thresholdValue;
    const matched = Boolean(transactionMatch && partyMatch && thresholdPassed);
    const tds = matched && Number.isFinite(amount) ? (amount * selectedTestRule.rate) / 100 : 0;

    const explanation = matched
      ? `Matched section ${selectedTestRule.section}. ${selectedTestRule.thresholdType} threshold passed; rate ${selectedTestRule.rate}% applied.`
      : `Rule did not match due to ${!transactionMatch ? "transaction mismatch" : !partyMatch ? "deductor/deductee mismatch" : "threshold not met"}.`;

    setTestResult({
      matched,
      thresholdPassed,
      rateApplied: matched ? selectedTestRule.rate : 0,
      tds,
      explanation
    });
  };

  const renderDefaultRules = () => (
    <GlassCard sx={{ animation: `${fadeUp} .28s ease` }}>
      <CardContent sx={{ p: 3 }}>
        <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1.5 }}>
          <Typography sx={{ fontSize: 20, fontWeight: 900 }}>Default Rules</Typography>
          <Chip label={canEditDefault ? "Editable" : "View Only"} size="small" sx={{ bgcolor: "#E2E8F0", fontWeight: 700 }} />
        </Stack>
        <Table size="small">
          <TableHead>
            <TableRow>
              <TableCell sx={{ fontWeight: 800 }}>Section</TableCell>
              <TableCell sx={{ fontWeight: 800 }}>Transaction Type</TableCell>
              <TableCell sx={{ fontWeight: 800 }}>Deductor / Deductee</TableCell>
              <TableCell sx={{ fontWeight: 800 }}>Threshold</TableCell>
              <TableCell sx={{ fontWeight: 800 }}>Rate</TableCell>
              <TableCell sx={{ fontWeight: 800 }}>Status</TableCell>
            </TableRow>
          </TableHead>
          <TableBody>
            {defaultRules.map((rule) => {
              const st = statusColor(rule.status);
              return (
                <TableRow key={rule.id}>
                  <TableCell>{rule.section}</TableCell>
                  <TableCell>{rule.transactionType}</TableCell>
                  <TableCell>{rule.deductor} {"->"} {rule.deductee}</TableCell>
                  <TableCell>
                    {rule.thresholdType === "aggregate" ? "Aggregate" : "Single"} {formatCurrency(rule.thresholdValue)}
                  </TableCell>
                  <TableCell>{rule.rate}%</TableCell>
                  <TableCell>
                    <Chip label={rule.status} size="small" sx={{ bgcolor: st.bg, color: st.fg, fontWeight: 700 }} />
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </CardContent>
    </GlassCard>
  );

  const renderManualRules = () => (
    <Grid container spacing={2.2} sx={{ animation: `${fadeUp} .3s ease` }}>
      <Grid item xs={12} lg={7.4}>
        <GlassCard>
          <CardContent sx={{ p: 3, display: "grid", gap: 1.3 }}>
            <Typography sx={{ fontSize: 20, fontWeight: 900 }}>Manual Rule Creation</Typography>
            <Grid container spacing={1.2}>
              <Grid item xs={12} sm={4}>
                <TextField
                  label="Section Name"
                  size="small"
                  fullWidth
                  value={manualForm.section}
                  onChange={(e) =>
                    setManualForm((p) => ({ ...p, section: sanitizeSectionName(e.target.value) }))
                  }
                  placeholder="194J"
                  helperText="Only letters and numbers allowed."
                />
              </Grid>
              <Grid item xs={12} sm={8}>
                <TextField
                  select
                  label="Nature of Transaction"
                  size="small"
                  fullWidth
                  value={manualForm.transactionType}
                  onChange={(e) => setManualForm((p) => ({ ...p, transactionType: e.target.value }))}
                >
                  <MenuItem value="" disabled>
                    Select from Primary Dataset
                  </MenuItem>
                  {manualNatureOptions.map((item) => (
                    <MenuItem key={item} value={item}>
                      {item}
                    </MenuItem>
                  ))}
                </TextField>
                {manualNatureOptions.length === 0 ? (
                  <Typography variant="caption" sx={{ color: "text.secondary", display: "block", pt: 0.8 }}>
                    No nature entries available. Add entries under Primary Dataset {"->"} Nature of Transaction.
                  </Typography>
                ) : null}
              </Grid>

              <Grid item xs={12} sm={6}>
                <TextField
                  select
                  label="Deductor"
                  size="small"
                  fullWidth
                  value={manualForm.deductor}
                  onChange={(e) => setManualForm((p) => ({ ...p, deductor: e.target.value }))}
                >
                  {partySelectionOptions.map((item) => (
                    <MenuItem key={item} value={item}>
                      {item}
                    </MenuItem>
                  ))}
                </TextField>
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField
                  select
                  label="Deductee"
                  size="small"
                  fullWidth
                  value={manualForm.deductee}
                  onChange={(e) => setManualForm((p) => ({ ...p, deductee: e.target.value }))}
                >
                  {partySelectionOptions.map((item) => (
                    <MenuItem key={item} value={item}>
                      {item}
                    </MenuItem>
                  ))}
                </TextField>
              </Grid>

              <Grid item xs={12} sm={4}>
                <TextField
                  select
                  label="Threshold Type"
                  size="small"
                  fullWidth
                  value={manualForm.thresholdType}
                  onChange={(e) => setManualForm((p) => ({ ...p, thresholdType: e.target.value as ThresholdType }))}
                >
                  <MenuItem value="single">Single Transaction</MenuItem>
                  <MenuItem value="aggregate">Aggregate Value</MenuItem>
                </TextField>
              </Grid>
              <Grid item xs={12} sm={4}>
                <TextField
                  label={manualForm.thresholdType === "aggregate" ? "Aggregate Threshold" : "Single Threshold"}
                  size="small"
                  fullWidth
                  type="number"
                  value={manualForm.thresholdValue}
                  onChange={(e) => setManualForm((p) => ({ ...p, thresholdValue: e.target.value }))}
                />
              </Grid>
              <Grid item xs={12} sm={4}>
                <TextField
                  label="TDS Rate (%)"
                  size="small"
                  fullWidth
                  type="number"
                  value={manualForm.rate}
                  onChange={(e) => setManualForm((p) => ({ ...p, rate: e.target.value }))}
                />
              </Grid>

              <Grid item xs={12} sm={6}>
                <TextField
                  label="Effective Date"
                  size="small"
                  type="date"
                  fullWidth
                  value={manualForm.effectiveDate}
                  onChange={(e) => setManualForm((p) => ({ ...p, effectiveDate: e.target.value }))}
                  InputLabelProps={{ shrink: true }}
                />
              </Grid>
              <Grid item xs={12} sm={6}>
                <TextField
                  label="Rule Priority"
                  size="small"
                  type="number"
                  fullWidth
                  value={manualForm.priority}
                  onChange={(e) => setManualForm((p) => ({ ...p, priority: e.target.value }))}
                />
              </Grid>
            </Grid>

            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mt: 0.6 }}>
              <Typography variant="caption" sx={{ color: "text.secondary" }}>
                Inline validation + live preview enabled
              </Typography>
              <Button
                variant="contained"
                startIcon={<AddRoundedIcon />}
                onClick={addManualRule}
                sx={{
                  borderRadius: 99,
                  px: 2.1,
                  background: "linear-gradient(135deg,#1D4ED8,#6D28D9)",
                  boxShadow: "0 10px 24px rgba(79,70,229,0.32)",
                  "&:hover": { boxShadow: "0 12px 28px rgba(79,70,229,0.38)" }
                }}
              >
                Create Rule
              </Button>
            </Stack>
          </CardContent>
        </GlassCard>
      </Grid>

      <Grid item xs={12} lg={4.6}>
        <GlassCard sx={{ height: "100%" }}>
          <CardContent sx={{ p: 3, display: "grid", gap: 1.2 }}>
            <Typography sx={{ fontWeight: 900 }}>Rule Logic Preview</Typography>
            <Paper
              variant="outlined"
              sx={{
                p: 1.6,
                borderRadius: 3,
                borderColor: "#DBEAFE",
                bgcolor: "#F8FAFF",
                animation: `${fadeUp} .2s ease`
              }}
            >
              <Typography variant="body2" sx={{ color: "#0F172A" }}>
                IF section is <b>{manualForm.section || "[section]"}</b> and transaction is <b>{manualForm.transactionType || "[nature]"}</b>,
                deductor <b>{manualForm.deductor}</b>, deductee <b>{manualForm.deductee}</b>,
                then apply <b>{manualForm.rate || "[rate]"}%</b> when {manualForm.thresholdType} value {" >="} <b>{manualForm.thresholdValue || "[threshold]"}</b>.
              </Typography>
            </Paper>

            {ruleWarnings.length ? (
              <Alert severity="warning" icon={<WarningAmberRoundedIcon fontSize="small" />}>
                <Stack sx={{ gap: 0.4 }}>
                  {ruleWarnings.map((warn) => (
                    <Typography key={warn} variant="caption">{warn}</Typography>
                  ))}
                </Stack>
              </Alert>
            ) : (
              <Alert severity="success">No conflicting threshold overlap detected for current inputs.</Alert>
            )}
          </CardContent>
        </GlassCard>
      </Grid>
    </Grid>
  );

  const renderAiUpdate = () => (
    <Grid container spacing={2.1} sx={{ animation: `${fadeUp} .3s ease` }}>
      <Grid item xs={12} md={4}>
        <GlassCard sx={{ height: "100%" }}>
          <CardContent sx={{ p: 2.4, display: "grid", gap: 1.2 }}>
            <Stack direction="row" spacing={0.8} alignItems="center">
              <DescriptionRoundedIcon color="primary" />
              <Typography sx={{ fontWeight: 900 }}>Source</Typography>
            </Stack>
            <TextField multiline minRows={6} placeholder="Paste law text, circular summary, or note..." value={sourceText} onChange={(e) => setSourceText(e.target.value)} />
            <Stack direction="row" spacing={1}>
              <TextField select size="small" value={sourceTag} onChange={(e) => setSourceTag(e.target.value as NotebookSource["kind"])} sx={{ minWidth: 130 }}>
                <MenuItem value="Law">Law</MenuItem>
                <MenuItem value="Circular">Circular</MenuItem>
                <MenuItem value="Notes">Notes</MenuItem>
              </TextField>
              <Button variant="outlined" startIcon={<UploadFileRoundedIcon />} sx={{ borderRadius: 2 }} onClick={onPickSourceFile}>
                Upload PDF
              </Button>
            </Stack>
            <input ref={sourceFileInputRef} type="file" accept=".pdf,.txt,.doc,.docx" style={{ display: "none" }} onChange={onSourceFileChange} />
            <Button variant="contained" onClick={addSource} sx={{ borderRadius: 2, fontWeight: 800 }}>
              Add Source
            </Button>
            <Divider />
            <Stack sx={{ gap: 0.8, maxHeight: 280, overflow: "auto", pr: 0.2 }}>
              {sources.length === 0 ? (
                <Paper variant="outlined" sx={{ p: 1.2, borderRadius: 2 }}>
                  <Typography variant="caption" sx={{ color: "text.secondary" }}>No source added yet.</Typography>
                </Paper>
              ) : (
                sources.map((s) => (
                  <Paper key={s.id} sx={{ p: 1.2, borderRadius: 2.5, transition: "all 180ms ease", "&:hover": { transform: "translateY(-2px)", boxShadow: "0 10px 20px rgba(59,130,246,0.16)" } }}>
                    <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.5 }}>
                      <Typography sx={{ fontWeight: 700, fontSize: 13 }}>{s.title}</Typography>
                      <Stack direction="row" spacing={0.5}>
                        <Chip label={s.kind} size="small" sx={{ bgcolor: "#EEF2FF", color: "#4338CA" }} />
                        <Chip
                          label={s.status}
                          size="small"
                          sx={{
                            bgcolor: s.status === "Parsed" ? "#DCFCE7" : s.status === "Error" ? "#FEE2E2" : "#FEF3C7",
                            color: s.status === "Parsed" ? "#166534" : s.status === "Error" ? "#B91C1C" : "#92400E"
                          }}
                        />
                      </Stack>
                    </Stack>
                    <Typography variant="caption" sx={{ color: "text.secondary" }}>
                      {s.text ? `${s.text.slice(0, 160)}${s.text.length > 160 ? "..." : ""}` : `Uploaded file: ${s.fileName ?? "document"} (${s.mimeType ?? "unknown"})`}
                    </Typography>
                  </Paper>
                ))
              )}
            </Stack>
          </CardContent>
        </GlassCard>
      </Grid>

      <Grid item xs={12} md={4}>
        <GlassCard sx={{ height: "100%" }}>
          <CardContent sx={{ p: 2.4, display: "grid", gap: 1.2 }}>
            {(() => {
              const isPythonService = Boolean(aiModelInfo?.service && /python|tds-legal-decoder/i.test(aiModelInfo.service));
              const runtimeLabel = !aiModelInfo
                ? "Unknown"
                : aiModelInfo.mode === "fallback"
                  ? "TypeScript fallback parser"
                  : isPythonService
                    ? "Python AI service"
                    : "TypeScript live AI";
              return (
                <Alert severity={aiModelInfo?.mode === "fallback" ? "warning" : "success"} sx={{ py: 0.4 }}>
                  <Typography variant="caption" sx={{ fontWeight: 800, display: "block" }}>Running on: {runtimeLabel}</Typography>
                  {aiModelInfo ? (
                    <Typography variant="caption" sx={{ color: "text.secondary" }}>
                      model={aiModelInfo.model}
                      {aiModelInfo.service ? ` | service=${aiModelInfo.service}` : ""}
                      {aiModelInfo.version ? ` | version=${aiModelInfo.version}` : ""}
                      {aiModelInfo.pipeline ? ` | pipeline=${aiModelInfo.pipeline}` : ""}
                    </Typography>
                  ) : null}
                </Alert>
              );
            })()}
            <Stack direction="row" spacing={0.8} alignItems="center">
              <SmartToyRoundedIcon color="primary" />
              <Typography sx={{ fontWeight: 900 }}>Chat</Typography>
            </Stack>
            {aiError ? <Alert severity="warning">{aiError}</Alert> : null}
            {aiAnalysisSummary ? (
              <Paper variant="outlined" sx={{ p: 1, borderRadius: 2, bgcolor: "#F8FAFC" }}>
                <Typography variant="caption" sx={{ fontWeight: 800, color: "text.secondary", display: "block", mb: 0.3 }}>
                  Analysis Summary
                </Typography>
                <Typography variant="body2">{aiAnalysisSummary}</Typography>
              </Paper>
            ) : null}
            {aiClarificationQuestions.length > 0 ? (
              <Stack direction="row" spacing={0.6} sx={{ flexWrap: "wrap" }}>
                {aiClarificationQuestions.slice(0, 8).map((q) => (
                  <Chip key={q} size="small" label={q} onClick={() => setChatInput(q)} sx={{ bgcolor: "#EFF6FF", color: "#1E3A8A", cursor: "pointer" }} />
                ))}
              </Stack>
            ) : null}
            <Box sx={{ height: 320, overflow: "auto", pr: 0.4, display: "grid", gap: 0.8 }}>
              {chat.map((m) => (
                <Box key={m.id} sx={{ justifySelf: m.role === "user" ? "end" : "start", maxWidth: "88%", px: 1.1, py: 0.9, borderRadius: 2, bgcolor: m.role === "user" ? "#DBEAFE" : "#EEF2FF", animation: `${fadeUp} .2s ease` }}>
                  <Typography variant="caption" sx={{ fontWeight: 700, color: "#334155", display: "block", mb: 0.4 }}>
                    {m.role === "user" ? "You" : "AI Analyst"}
                  </Typography>
                  <Typography variant="body2">{m.text}</Typography>
                </Box>
              ))}
              {chatLoading ? (
                <Box sx={{ justifySelf: "start", px: 1.2, py: 0.9, borderRadius: 2, bgcolor: "#EEF2FF", minWidth: 130 }}>
                  <Typography variant="body2" sx={{ color: "#475569" }}>Analyzing law text...</Typography>
                  <Box sx={{ mt: 0.8, height: 6, borderRadius: 99, background: "linear-gradient(90deg, #dbeafe, #c4b5fd, #dbeafe)", backgroundSize: "200% 100%", animation: `${shimmer} 1.1s linear infinite` }} />
                </Box>
              ) : null}
            </Box>
            <Stack direction="row" spacing={1}>
              <TextField fullWidth size="small" placeholder="Ask AI to decode, split provisos, or refine..." value={chatInput} onChange={(e) => setChatInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && runAiChat()} />
              <Button variant="contained" onClick={() => runAiChat()} sx={{ borderRadius: 2 }}>Send</Button>
            </Stack>
          </CardContent>
        </GlassCard>
      </Grid>

      <Grid item xs={12} md={4}>
        <GlassCard sx={{ height: "100%" }}>
          <CardContent sx={{ p: 2.4, display: "grid", gap: 1.2 }}>
            <Stack direction="row" spacing={0.8} alignItems="center">
              <AutoAwesomeRoundedIcon color="primary" />
              <Typography sx={{ fontWeight: 900 }}>Output</Typography>
              {aiModelInfo?.version ? <Chip size="small" label={`v${aiModelInfo.version}`} sx={{ ml: "auto", bgcolor: "#F1F5F9" }} /> : null}
            </Stack>

            {!aiDraft && !aiDraftBundles.length ? (
              <Stack sx={{ gap: 1 }}>
                <Skeleton variant="rounded" height={32} />
                <Skeleton variant="rounded" height={32} />
                <Skeleton variant="rounded" height={32} />
                <Skeleton variant="rounded" height={120} />
              </Stack>
            ) : (
              <>
                <Stack sx={{ gap: 0.8, maxHeight: 245, overflow: "auto", pr: 0.2 }}>
                  {aiDraftBundles.map((draftBundle, idx) => (
                    <Paper
                      key={`${draftBundle.ruleDraft.id ?? "draft"}-${idx}`}
                      onClick={() => {
                        setActiveAiDraftIndex(idx);
                        setAiDraft(draftBundle.ruleDraft);
                        setAiClarificationQuestions(draftBundle.clarificationPoints.length ? draftBundle.clarificationPoints : aiClarificationQuestions);
                      }}
                      sx={{
                        p: 1.1,
                        borderRadius: 2.2,
                        border: activeAiDraftIndex === idx ? "1px solid #A5B4FC" : "1px solid #E2E8F0",
                        bgcolor: activeAiDraftIndex === idx ? "#EEF2FF" : "#FFFFFF",
                        cursor: "pointer"
                      }}
                    >
                      <Stack direction="row" justifyContent="space-between" alignItems="center">
                        <Typography sx={{ fontWeight: 800, fontSize: 13 }}>
                          {draftBundle.ruleDraft.section ?? "Section"} - {draftBundle.ruleDraft.transactionType ?? "Draft"}
                        </Typography>
                        <Stack direction="row" spacing={0.5}>
                          {draftBundle.ruleType ? <Chip size="small" label={draftBundle.ruleType} sx={{ bgcolor: "#E0E7FF", color: "#3730A3" }} /> : null}
                          <Chip size="small" label={`${Math.round(draftBundle.confidence * 100)}%`} sx={{ bgcolor: "#F3E8FF", color: "#6B21A8" }} />
                        </Stack>
                      </Stack>
                      <Typography variant="caption" sx={{ color: "text.secondary", display: "block", mt: 0.4 }}>
                        threshold: {draftBundle.ruleDraft.thresholdType ?? "single"} / {draftBundle.ruleDraft.thresholdValue ?? 0}, rate: {draftBundle.ruleDraft.rate ?? 0}%, trigger: {draftBundle.triggerEvent ?? "unclear"}
                      </Typography>
                    </Paper>
                  ))}
                </Stack>

                {selectedAiDraftBundle ? (
                  <Paper variant="outlined" sx={{ p: 1.2, borderRadius: 2.5, borderColor: "#E9D5FF", bgcolor: "#FAF5FF" }}>
                    <Stack direction="row" spacing={0.5} sx={{ mb: 1, flexWrap: "wrap" }}>
                      {selectedAiDraftBundle.ruleType ? <Chip size="small" label={`Type: ${selectedAiDraftBundle.ruleType}`} sx={{ bgcolor: "#E0E7FF", color: "#3730A3" }} /> : null}
                      {selectedAiDraftBundle.residentStatusApplicability ? <Chip size="small" label={`Resident: ${selectedAiDraftBundle.residentStatusApplicability}`} sx={{ bgcolor: "#FEF3C7", color: "#92400E" }} /> : null}
                      {selectedAiDraftBundle.amountBasisForDeduction ? <Chip size="small" label={`Basis: ${selectedAiDraftBundle.amountBasisForDeduction}`} sx={{ bgcolor: "#DCFCE7", color: "#166534" }} /> : null}
                    </Stack>
                    <Grid container spacing={1}>
                      <Grid item xs={12}><TextField size="small" fullWidth label="Section" value={aiDraft?.section ?? ""} onChange={(e) => setAiDraft((p) => ({ ...p, section: e.target.value }))} /></Grid>
                      <Grid item xs={12}><TextField size="small" fullWidth label="Transaction Type" value={aiDraft?.transactionType ?? ""} onChange={(e) => setAiDraft((p) => ({ ...p, transactionType: e.target.value }))} /></Grid>
                      <Grid item xs={6}><TextField size="small" fullWidth label="Threshold Value" type="number" value={aiDraft?.thresholdValue ?? ""} onChange={(e) => setAiDraft((p) => ({ ...p, thresholdValue: Number(e.target.value) }))} /></Grid>
                      <Grid item xs={6}><TextField size="small" fullWidth label="Rate (%)" type="number" value={aiDraft?.rate ?? ""} onChange={(e) => setAiDraft((p) => ({ ...p, rate: Number(e.target.value) }))} /></Grid>
                    </Grid>
                    {(selectedAiDraftBundle.warnings?.length ?? 0) > 0 ? (
                      <Alert severity="warning" sx={{ mt: 1 }}>
                        {selectedAiDraftBundle.warnings?.map((w) => <Typography key={w} variant="caption" sx={{ display: "block" }}>- {w}</Typography>)}
                      </Alert>
                    ) : null}
                    {(selectedAiDraftBundle.ambiguityPoints?.length ?? 0) > 0 ? (
                      <Alert severity="info" sx={{ mt: 1 }}>
                        {selectedAiDraftBundle.ambiguityPoints?.slice(0, 4).map((p) => <Typography key={p} variant="caption" sx={{ display: "block" }}>- {p}</Typography>)}
                      </Alert>
                    ) : null}
                    <Stack direction="row" spacing={0.8} sx={{ mt: 1.1, flexWrap: "wrap" }}>
                      <Button size="small" variant="outlined" onClick={() => setAiBasisOpen(true)}>View Basis</Button>
                      <Button size="small" startIcon={<EditRoundedIcon />} variant="outlined">Edit</Button>
                      <Button size="small" startIcon={<DoneAllRoundedIcon />} variant="contained" onClick={() => approveAiRule(aiDraft ?? selectedAiDraftBundle.ruleDraft)}>Approve</Button>
                      <Button size="small" variant="outlined" onClick={() => saveAsAiRule(aiDraft ?? selectedAiDraftBundle.ruleDraft)}>Save as AI Rule</Button>
                      <Button size="small" variant="outlined" onClick={() => convertToManualRule(aiDraft ?? selectedAiDraftBundle.ruleDraft)}>Convert to Manual</Button>
                      <Button size="small" startIcon={<AutorenewRoundedIcon />} variant="text" onClick={() => runAiChat()}>Re-run</Button>
                      <Button size="small" variant="text" onClick={() => askAiToRefineDraft(selectedAiDraftBundle)}>Ask AI to refine</Button>
                    </Stack>
                  </Paper>
                ) : null}
              </>
            )}
          </CardContent>
        </GlassCard>
      </Grid>

      <Dialog open={aiBasisOpen} onClose={() => setAiBasisOpen(false)} fullWidth maxWidth="md">
        <DialogTitle>AI Basis View</DialogTitle>
        <DialogContent sx={{ display: "grid", gap: 1.1 }}>
          <Paper variant="outlined" sx={{ p: 1.1, borderRadius: 2 }}>
            <Typography variant="caption" sx={{ fontWeight: 800, color: "text.secondary", display: "block", mb: 0.4 }}>Assistant Reply</Typography>
            <Typography variant="body2">{aiAssistantMessage || "No assistant reply available."}</Typography>
          </Paper>
          {aiAnalysisSummary ? (
            <Paper variant="outlined" sx={{ p: 1.1, borderRadius: 2 }}>
              <Typography variant="caption" sx={{ fontWeight: 800, color: "text.secondary", display: "block", mb: 0.4 }}>Analysis Summary</Typography>
              <Typography variant="body2">{aiAnalysisSummary}</Typography>
            </Paper>
          ) : null}
          <Paper variant="outlined" sx={{ p: 1.1, borderRadius: 2 }}>
            <Typography variant="caption" sx={{ fontWeight: 800, color: "text.secondary", display: "block", mb: 0.4 }}>Extracted Legal Meaning</Typography>
            <Typography variant="body2">{selectedAiDraftBundle?.extractedLegalMeaning ?? "No extracted legal meaning available."}</Typography>
          </Paper>
          <Paper variant="outlined" sx={{ p: 1.1, borderRadius: 2 }}>
            <Stack direction="row" justifyContent="space-between" alignItems="center" sx={{ mb: 0.4 }}>
              <Typography variant="caption" sx={{ fontWeight: 800, color: "text.secondary" }}>Supporting Source Excerpt</Typography>
              <Button size="small" onClick={() => setAiBasisExpandSupport((prev) => !prev)}>
                {aiBasisExpandSupport ? "Collapse" : "Expand"}
              </Button>
            </Stack>
            <Typography variant="body2">
              {(() => {
                const fullText = selectedAiDraftBundle?.supportText || "No supporting excerpt available.";
                if (aiBasisExpandSupport || fullText.length <= 600) return fullText;
                return `${fullText.slice(0, 600)}...`;
              })()}
            </Typography>
          </Paper>
          <Paper variant="outlined" sx={{ p: 1.1, borderRadius: 2 }}>
            <Typography variant="caption" sx={{ fontWeight: 800, color: "text.secondary", display: "block", mb: 0.4 }}>Decoded Draft Details</Typography>
            <Typography variant="body2">Rule Type: {selectedAiDraftBundle?.ruleType ?? "-"}</Typography>
            <Typography variant="body2">Detailed Transaction Nature: {selectedAiDraftBundle?.detailedTransactionNature ?? "-"}</Typography>
            <Typography variant="body2">Resident Status Applicability: {selectedAiDraftBundle?.residentStatusApplicability ?? "-"}</Typography>
            <Typography variant="body2">Threshold Interpretation: {selectedAiDraftBundle?.thresholdInterpretation ?? "-"}</Typography>
            <Typography variant="body2">Amount Basis for Deduction: {selectedAiDraftBundle?.amountBasisForDeduction ?? "-"}</Typography>
            <Typography variant="body2">Trigger Event: {selectedAiDraftBundle?.triggerEvent ?? "-"}</Typography>
            <Typography variant="body2">Confidence: {Math.round((selectedAiDraftBundle?.confidence ?? 0) * 100)}%</Typography>
            <Typography variant="body2">Confidence Reason: {selectedAiDraftBundle?.confidenceReason ?? "-"}</Typography>
          </Paper>
          {(selectedAiDraftBundle?.clarificationPoints?.length ?? 0) > 0 ? (
            <Alert severity="info">
              <Typography variant="caption" sx={{ fontWeight: 700, display: "block", mb: 0.3 }}>Clarification Points</Typography>
              {selectedAiDraftBundle?.clarificationPoints.map((q) => <Typography key={q} variant="caption" sx={{ display: "block" }}>- {q}</Typography>)}
            </Alert>
          ) : null}
          {(selectedAiDraftBundle?.fieldsNeedingConfirmation?.length ?? 0) > 0 ? (
            <Alert severity="warning">
              <Typography variant="caption" sx={{ fontWeight: 700, display: "block", mb: 0.3 }}>Fields Needing Confirmation</Typography>
              {selectedAiDraftBundle?.fieldsNeedingConfirmation?.map((q) => <Typography key={q} variant="caption" sx={{ display: "block" }}>- {q}</Typography>)}
            </Alert>
          ) : null}
          {(aiWarnings.length > 0 || (selectedAiDraftBundle?.warnings?.length ?? 0) > 0) ? (
            <Alert severity="warning">
              {[...aiWarnings, ...(selectedAiDraftBundle?.warnings ?? [])].map((w) => (
                <Typography key={w} variant="caption" sx={{ display: "block" }}>- {w}</Typography>
              ))}
            </Alert>
          ) : null}
          {aiConflicts.length > 0 ? (
            <Alert severity="error">
              {aiConflicts.map((c) => <Typography key={c} variant="caption" sx={{ display: "block" }}>- {c}</Typography>)}
            </Alert>
          ) : null}
          {(selectedAiDraftBundle?.sourceReferences?.length ?? 0) > 0 ? (
            <Paper variant="outlined" sx={{ p: 1.1, borderRadius: 2 }}>
              <Typography variant="caption" sx={{ fontWeight: 800, color: "text.secondary", display: "block", mb: 0.4 }}>Source References Used by AI</Typography>
              {selectedAiDraftBundle?.sourceReferences?.map((ref) => <Typography key={ref} variant="caption" sx={{ display: "block" }}>- {ref}</Typography>)}
            </Paper>
          ) : null}
          <Paper variant="outlined" sx={{ p: 1.1, borderRadius: 2 }}>
            <Typography variant="caption" sx={{ fontWeight: 800, color: "text.secondary", display: "block", mb: 0.4 }}>Full Source Input Preview</Typography>
            <Stack sx={{ gap: 0.7, maxHeight: 180, overflow: "auto" }}>
              {sources.map((src) => (
                <Paper key={src.id} variant="outlined" sx={{ p: 0.8, borderRadius: 1.6 }}>
                  <Typography variant="caption" sx={{ fontWeight: 700, display: "block" }}>
                    {src.title} ({src.kind}) - {src.status}
                  </Typography>
                  <Typography variant="caption" sx={{ color: "text.secondary" }}>
                    {src.text ? src.text : `File: ${src.fileName ?? "document"} (${src.mimeType ?? "unknown"})`}
                  </Typography>
                </Paper>
              ))}
            </Stack>
          </Paper>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setAiBasisOpen(false)}>Close</Button>
        </DialogActions>
      </Dialog>
    </Grid>
  );

  const renderRepository = () => (
    <GlassCard sx={{ animation: `${fadeUp} .3s ease` }}>
      <CardContent sx={{ p: 3, display: "grid", gap: 1.4 }}>
        <Stack direction={{ xs: "column", md: "row" }} justifyContent="space-between" alignItems={{ xs: "flex-start", md: "center" }}>
          <Tabs
            value={repoTab}
            onChange={(_, value) => setRepoTab(value)}
            sx={{ minHeight: 34, "& .MuiTab-root": { minHeight: 34, textTransform: "none", fontWeight: 700 } }}
          >
            <Tab label="All" value="all" />
            <Tab label="Default" value="default" />
            <Tab label="Manual" value="manual" />
            <Tab label="AI Generated" value="ai" />
          </Tabs>

          <Stack direction="row" spacing={1}>
            <Button variant={repoView === "table" ? "contained" : "outlined"} size="small" onClick={() => setRepoView("table")}>Table</Button>
            <Button variant={repoView === "card" ? "contained" : "outlined"} size="small" onClick={() => setRepoView("card")}>Card</Button>
          </Stack>
        </Stack>

        {repoView === "table" ? (
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell sx={{ fontWeight: 800 }}>Rule</TableCell>
                <TableCell sx={{ fontWeight: 800 }}>Section</TableCell>
                <TableCell sx={{ fontWeight: 800 }}>Source</TableCell>
                <TableCell sx={{ fontWeight: 800 }}>Priority</TableCell>
                <TableCell sx={{ fontWeight: 800 }}>Status</TableCell>
                <TableCell sx={{ fontWeight: 800 }}>Actions</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {filteredRepoRules.map((rule) => {
                const src = sourceColor(rule.source);
                const st = statusColor(rule.status);
                return (
                  <TableRow key={rule.id}>
                    <TableCell>{rule.name}</TableCell>
                    <TableCell>{rule.section}</TableCell>
                    <TableCell><Chip label={rule.source} size="small" sx={{ bgcolor: src.bg, color: src.fg }} /></TableCell>
                    <TableCell>{rule.priority}</TableCell>
                    <TableCell><Chip label={rule.status} size="small" sx={{ bgcolor: st.bg, color: st.fg }} /></TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={0.5}>
                        <Tooltip title="View"><IconButton size="small"><ChevronRightRoundedIcon fontSize="small" /></IconButton></Tooltip>
                        <Tooltip title="Edit"><IconButton size="small"><EditRoundedIcon fontSize="small" /></IconButton></Tooltip>
                        <Tooltip title="Clone"><IconButton size="small" onClick={() => cloneRule(rule)}><ContentCopyRoundedIcon fontSize="small" /></IconButton></Tooltip>
                        <Button size="small" variant="text" onClick={() => toggleRule(rule.id)}>{rule.status === "active" ? "Deactivate" : "Activate"}</Button>
                      </Stack>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        ) : (
          <Grid container spacing={1.2}>
            {filteredRepoRules.map((rule) => {
              const src = sourceColor(rule.source);
              return (
                <Grid item xs={12} md={6} lg={4} key={rule.id}>
                  <Paper
                    sx={{
                      p: 1.3,
                      borderRadius: 3,
                      border: "1px solid #E2E8F0",
                      transition: "all .2s ease",
                      "&:hover": { transform: "translateY(-4px)", boxShadow: "0 14px 28px rgba(15,23,42,.12)" }
                    }}
                  >
                    <Stack direction="row" justifyContent="space-between" alignItems="center">
                      <Typography sx={{ fontWeight: 800, fontSize: 14 }}>{rule.section}</Typography>
                      <Chip label={rule.source} size="small" sx={{ bgcolor: src.bg, color: src.fg }} />
                    </Stack>
                    <Typography sx={{ mt: 0.6 }}>{rule.transactionType}</Typography>
                    <Typography variant="caption" sx={{ color: "text.secondary" }}>
                      {rule.thresholdType} {formatCurrency(rule.thresholdValue)} | {rule.rate}%
                    </Typography>
                    <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
                      <Button size="small" variant="outlined" startIcon={<EditRoundedIcon />}>Edit</Button>
                      <Button size="small" variant="outlined" startIcon={<ContentCopyRoundedIcon />} onClick={() => cloneRule(rule)}>Clone</Button>
                    </Stack>
                  </Paper>
                </Grid>
              );
            })}
          </Grid>
        )}
      </CardContent>
    </GlassCard>
  );

  const renderApplicable = () => (
    <GlassCard sx={{ animation: `${fadeUp} .3s ease` }}>
      <CardContent sx={{ p: 3 }}>
        <Stack direction={{ xs: "column", md: "row" }} alignItems={{ xs: "stretch", md: "center" }} spacing={1} sx={{ mb: 1.2 }}>
          <Typography sx={{ fontWeight: 900, flex: 1 }}>Select Applicable Rules</Typography>
          <TextField
            size="small"
            placeholder="Search rule"
            value={selectorQuery}
            onChange={(e) => setSelectorQuery(e.target.value)}
            sx={{ minWidth: 220 }}
          />
        </Stack>

        <Grid container spacing={1.4}>
          <Grid item xs={12} md={5}>
            <Paper variant="outlined" sx={{ p: 1.2, borderRadius: 2.5, minHeight: 330 }}>
              <Typography sx={{ fontWeight: 800, mb: 1 }}>All Rules</Typography>
              <Stack sx={{ gap: 0.8, maxHeight: 280, overflow: "auto" }}>
                {leftRules.map((rule) => (
                  <Paper
                    key={rule.id}
                    variant="outlined"
                    onClick={() =>
                      setLeftPicked((prev) => (prev.includes(rule.id) ? prev.filter((id) => id !== rule.id) : [...prev, rule.id]))
                    }
                    sx={{
                      p: 1,
                      borderRadius: 2,
                      cursor: "pointer",
                      bgcolor: leftPicked.includes(rule.id) ? "#DBEAFE" : "white",
                      transition: "all .15s ease"
                    }}
                  >
                    <Typography sx={{ fontWeight: 700, fontSize: 13 }}>{rule.name}</Typography>
                    <Typography variant="caption" sx={{ color: "text.secondary" }}>
                      {rule.section} | {rule.rate}%
                    </Typography>
                  </Paper>
                ))}
              </Stack>
            </Paper>
          </Grid>

          <Grid item xs={12} md={2}>
            <Stack alignItems="center" justifyContent="center" sx={{ height: "100%", gap: 0.8 }}>
              <Button variant="contained" onClick={moveToSelected} sx={{ minWidth: 56 }}>{">"}</Button>
              <Button variant="outlined" onClick={moveAllToSelected} sx={{ minWidth: 56 }}>{">>"}</Button>
              <Button variant="contained" color="warning" onClick={removeFromSelected} sx={{ minWidth: 56 }}>{"<"}</Button>
              <Button variant="outlined" color="warning" onClick={removeAllSelected} sx={{ minWidth: 56 }}>{"<<"}</Button>
            </Stack>
          </Grid>

          <Grid item xs={12} md={5}>
            <Paper variant="outlined" sx={{ p: 1.2, borderRadius: 2.5, minHeight: 330, display: "grid", gap: 1 }}>
              <Typography sx={{ fontWeight: 800, mb: 1 }}>Selected Rules</Typography>
              <Stack sx={{ gap: 0.8, maxHeight: 280, overflow: "auto" }}>
                {rightRules.map((rule, idx) => (
                  <Paper
                    key={rule.id}
                    variant="outlined"
                    draggable
                    onDragStart={(e) => e.dataTransfer.setData("text/plain", rule.id)}
                    onDragOver={(e) => e.preventDefault()}
                    onDrop={(e) => {
                      const draggedId = e.dataTransfer.getData("text/plain");
                      if (!draggedId || draggedId === rule.id) return;
                      setSelectedRuleIds((prev) => {
                        const from = prev.indexOf(draggedId);
                        const to = prev.indexOf(rule.id);
                        if (from < 0 || to < 0) return prev;
                        const next = [...prev];
                        const [item] = next.splice(from, 1);
                        next.splice(to, 0, item);
                        return next;
                      });
                    }}
                    onClick={() =>
                      setRightPicked((prev) => (prev.includes(rule.id) ? prev.filter((id) => id !== rule.id) : [...prev, rule.id]))
                    }
                    sx={{
                      p: 1,
                      borderRadius: 2,
                      cursor: "grab",
                      bgcolor: rightPicked.includes(rule.id) ? "#E9D5FF" : "white",
                      transition: "all .15s ease"
                    }}
                  >
                    <Stack direction="row" alignItems="center" justifyContent="space-between">
                      <Stack direction="row" spacing={0.7} alignItems="center">
                        <DragIndicatorRoundedIcon sx={{ color: "#64748B", fontSize: 17 }} />
                        <Typography sx={{ fontWeight: 700, fontSize: 13 }}>{idx + 1}. {rule.name}</Typography>
                      </Stack>
                      <Stack direction="row" spacing={0.2}>
                        <IconButton size="small" onClick={(e) => { e.stopPropagation(); moveSelectedOrder(rule.id, "up"); }}>
                          <KeyboardArrowUpRoundedIcon fontSize="small" />
                        </IconButton>
                        <IconButton size="small" onClick={(e) => { e.stopPropagation(); moveSelectedOrder(rule.id, "down"); }}>
                          <KeyboardArrowDownRoundedIcon fontSize="small" />
                        </IconButton>
                      </Stack>
                    </Stack>
                  </Paper>
                ))}
              </Stack>
              <Button
                variant="contained"
                startIcon={<DoneAllRoundedIcon />}
                onClick={applySelectedRules}
                disabled={rightRules.length === 0}
                sx={{ borderRadius: 2, mt: 0.4 }}
              >
                Apply Rules
              </Button>
            </Paper>
          </Grid>
        </Grid>
      </CardContent>
    </GlassCard>
  );

  const renderApplied = () => (
    <GlassCard sx={{ animation: `${fadeUp} .3s ease` }}>
      <CardContent sx={{ p: 3, display: "grid", gap: 1.2 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center">
          <Typography sx={{ fontSize: 20, fontWeight: 900 }}>Applied Rules</Typography>
          <Chip
            label={`${appliedRules.length} applied`}
            size="small"
            sx={{ bgcolor: "#DCFCE7", color: "#166534", fontWeight: 800 }}
          />
        </Stack>
        {appliedRules.length === 0 ? (
          <Alert severity="info">No rules applied yet. Go to Select Applicable Rules and click Apply Rules.</Alert>
        ) : (
          <Table size="small">
            <TableHead>
              <TableRow>
                <TableCell sx={{ fontWeight: 800 }}>Order</TableCell>
                <TableCell sx={{ fontWeight: 800 }}>Rule</TableCell>
                <TableCell sx={{ fontWeight: 800 }}>Section</TableCell>
                <TableCell sx={{ fontWeight: 800 }}>Type</TableCell>
                <TableCell sx={{ fontWeight: 800 }}>Rate</TableCell>
                <TableCell sx={{ fontWeight: 800 }}>Threshold</TableCell>
              </TableRow>
            </TableHead>
            <TableBody>
              {appliedRules.map((rule, idx) => (
                <TableRow key={rule.id}>
                  <TableCell>{idx + 1}</TableCell>
                  <TableCell>{rule.name}</TableCell>
                  <TableCell>{rule.section}</TableCell>
                  <TableCell>{rule.transactionType}</TableCell>
                  <TableCell>{rule.rate}%</TableCell>
                  <TableCell>
                    {rule.thresholdType} {formatCurrency(rule.thresholdValue)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </GlassCard>
  );

  const renderTest = () => (
    <Grid container spacing={2} sx={{ animation: `${fadeUp} .3s ease` }}>
      <Grid item xs={12} lg={4.8}>
        <GlassCard>
          <CardContent sx={{ p: 3, display: "grid", gap: 1.1 }}>
            <Typography sx={{ fontWeight: 900 }}>Test Rules</Typography>
            <TextField select size="small" label="Category" value={testCategory} onChange={(e) => setTestCategory(e.target.value as TestCategory)}>
              <MenuItem value="created">Created Rules</MenuItem>
              <MenuItem value="applied">Applied Rules</MenuItem>
              <MenuItem value="default">Default Rules</MenuItem>
              <MenuItem value="manual">Manual Rules</MenuItem>
              <MenuItem value="ai">AI Rules</MenuItem>
            </TextField>

            <TextField
              select
              size="small"
              label="Select One Rule"
              value={testRuleId}
              onChange={(e) => {
                setTestRuleId(e.target.value);
                setTestResult(null);
              }}
            >
              {testRules.map((rule) => (
                <MenuItem key={rule.id} value={rule.id}>
                  {rule.section} - {rule.name}
                </MenuItem>
              ))}
            </TextField>

            <Button variant="contained" startIcon={<PlayArrowRoundedIcon />} onClick={onRunTest} disabled={!selectedTestRule}>
              Run
            </Button>
          </CardContent>
        </GlassCard>
      </Grid>

      <Grid item xs={12} lg={7.2}>
        <GlassCard>
          <CardContent sx={{ p: 3, display: "grid", gap: 1.2 }}>
            <Typography sx={{ fontWeight: 900 }}>Test Engine</Typography>
            {!selectedTestRule ? (
              <Alert severity="info">Select a rule and click Run.</Alert>
            ) : (
              <>
                <Paper variant="outlined" sx={{ p: 1.2, borderRadius: 2 }}>
                  <Typography sx={{ fontWeight: 800 }}>Rule Info</Typography>
                  <Typography variant="body2" sx={{ color: "text.secondary" }}>
                    {selectedTestRule.name} | {selectedTestRule.section} | threshold {formatCurrency(selectedTestRule.thresholdValue)} ({selectedTestRule.thresholdType}) | rate {selectedTestRule.rate}%
                  </Typography>
                </Paper>

                <Grid container spacing={1.1}>
                  <Grid item xs={12} sm={6}>
                    <TextField size="small" label="Amount" type="number" fullWidth value={testInputs.amount} onChange={(e) => setTestInputs((p) => ({ ...p, amount: e.target.value }))} />
                  </Grid>
                  {selectedTestRule.thresholdType === "aggregate" ? (
                    <Grid item xs={12} sm={6}>
                      <TextField size="small" label="Aggregate Value" type="number" fullWidth value={testInputs.aggregateValue} onChange={(e) => setTestInputs((p) => ({ ...p, aggregateValue: e.target.value }))} />
                    </Grid>
                  ) : null}
                  <Grid item xs={12} sm={6}>
                    <TextField size="small" type="date" label="Date" InputLabelProps={{ shrink: true }} fullWidth value={testInputs.date} onChange={(e) => setTestInputs((p) => ({ ...p, date: e.target.value }))} />
                  </Grid>
                  <Grid item xs={12} sm={6}>
                    <TextField select size="small" label="Transaction" fullWidth value={testInputs.transactionType} onChange={(e) => setTestInputs((p) => ({ ...p, transactionType: e.target.value }))}>
                      <MenuItem value="">Auto</MenuItem>
                      {transactionOptions.map((item) => <MenuItem key={item} value={item}>{item}</MenuItem>)}
                    </TextField>
                  </Grid>
                  <Grid item xs={12} sm={6}>
                    <TextField select size="small" label="Deductor" fullWidth value={testInputs.deductor} onChange={(e) => setTestInputs((p) => ({ ...p, deductor: e.target.value }))}>
                      {partySelectionOptions.map((item) => <MenuItem key={item} value={item}>{item}</MenuItem>)}
                    </TextField>
                  </Grid>
                  <Grid item xs={12} sm={6}>
                    <TextField select size="small" label="Deductee" fullWidth value={testInputs.deductee} onChange={(e) => setTestInputs((p) => ({ ...p, deductee: e.target.value }))}>
                      {partySelectionOptions.map((item) => <MenuItem key={item} value={item}>{item}</MenuItem>)}
                    </TextField>
                  </Grid>
                </Grid>

                {testResult ? (
                  <Paper
                    sx={{
                      p: 1.2,
                      borderRadius: 2.2,
                      border: `1px solid ${testResult.matched ? "#BBF7D0" : "#FECACA"}`,
                      bgcolor: testResult.matched ? "#F0FDF4" : "#FEF2F2",
                      animation: `${fadeUp} .2s ease`
                    }}
                  >
                    <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 0.6 }}>
                      {testResult.matched ? <CheckCircleRoundedIcon sx={{ color: "#16A34A" }} /> : <WarningAmberRoundedIcon sx={{ color: "#DC2626" }} />}
                      <Typography sx={{ fontWeight: 900 }}>
                        {testResult.matched ? "✅ Match" : "❌ Not Match"}
                      </Typography>
                    </Stack>
                    <Typography variant="body2">Threshold Check: {testResult.thresholdPassed ? "Passed" : "Failed"}</Typography>
                    <Typography variant="body2">TDS Rate Applied: {testResult.rateApplied}%</Typography>
                    <Typography variant="body2">Calculated TDS: Rs {formatCurrency(Math.round(testResult.tds))}</Typography>
                    <Typography variant="caption" sx={{ color: "text.secondary" }}>{testResult.explanation}</Typography>
                  </Paper>
                ) : null}
              </>
            )}
          </CardContent>
        </GlassCard>
      </Grid>
    </Grid>
  );

  const renderOtherRules = () => (
    <GlassCard sx={{ animation: `${fadeUp} .3s ease` }}>
      <CardContent sx={{ p: 3, display: "grid", gap: 1.2 }}>
        <Stack direction="row" justifyContent="space-between" alignItems="center">
          <Typography sx={{ fontSize: 20, fontWeight: 900 }}>Other Rules</Typography>
          <Chip label={otherRuleKey === "exceptions" ? "Exception Rules" : "Priority Overrides"} size="small" sx={{ bgcolor: "#F1F5F9", fontWeight: 700 }} />
        </Stack>
        <Paper
          sx={{
            p: 1.8,
            borderRadius: 3,
            background: "linear-gradient(120deg,#F8FAFC 0%,#EEF2FF 60%,#ECFEFF 100%)"
          }}
        >
          {otherRuleKey === "exceptions" ? (
            <>
              <Typography sx={{ fontWeight: 800, mb: 0.8 }}>Exception Rules</Typography>
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                Configure edge-case logic such as PAN unavailable, treaty overrides, and exemption declarations.
              </Typography>
            </>
          ) : (
            <>
              <Typography sx={{ fontWeight: 800, mb: 0.8 }}>Priority Overrides</Typography>
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                Resolve conflicting sections by business priority and apply deterministic tie-break conditions.
              </Typography>
            </>
          )}
        </Paper>
      </CardContent>
    </GlassCard>
  );

  const renderPrimaryDataset = () => (
    <GlassCard sx={{ animation: `${fadeUp} .3s ease` }}>
      <CardContent sx={{ p: 3, display: "grid", gap: 1.2 }}>
        <Typography sx={{ fontSize: 20, fontWeight: 900 }}>Primary Dataset</Typography>

        {datasetKey === "person" ? (
          <Paper variant="outlined" sx={{ p: 1.4, borderRadius: 2.5 }}>
            <Typography sx={{ fontWeight: 800, mb: 1 }}>Person Master</Typography>
            {personError ? <Alert severity="error" onClose={() => setPersonError(null)} sx={{ mb: 1 }}>{personError}</Alert> : null}
            <Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ mb: 1 }}>
              <TextField
                size="small"
                label="Person Name"
                value={personName}
                onChange={(e) => setPersonName(e.target.value)}
                fullWidth
              />
              <Button
                variant="contained"
                onClick={() => void addPerson()}
                disabled={personSaving || !personName.trim()}
              >
                {personSaving ? "Saving..." : "Add"}
              </Button>
            </Stack>
            {personLoading ? (
              <Stack alignItems="center" sx={{ py: 2 }}>
                <CircularProgress size={22} />
              </Stack>
            ) : (
              <Stack direction="row" spacing={0.6} sx={{ flexWrap: "wrap" }}>
                {personMasters.map((person) => (
                  <Chip
                    key={person.id}
                    label={person.name}
                    onDelete={!person.isSystem ? () => void deletePerson(person) : undefined}
                    deleteIcon={!person.isSystem ? <DeleteRoundedIcon /> : undefined}
                    sx={{
                      mb: 0.6,
                      bgcolor: person.isSystem ? "#F1F5F9" : "#EEF2FF",
                      color: person.isSystem ? "#475569" : "#3730A3"
                    }}
                  />
                ))}
              </Stack>
            )}
          </Paper>
        ) : null}

        {datasetKey === "rate" ? (
          <Paper variant="outlined" sx={{ p: 1.4, borderRadius: 2.5, display: "grid", gap: 1 }}>
            <Typography sx={{ fontWeight: 800 }}>Rate</Typography>
            <Grid container spacing={1}>
              <Grid item xs={12} sm={3}>
                <TextField
                  size="small"
                  label="Section"
                  value={rateForm.section}
                  onChange={(e) => setRateForm((prev) => ({ ...prev, section: e.target.value }))}
                  fullWidth
                />
              </Grid>
              <Grid item xs={12} sm={3}>
                <TextField
                  size="small"
                  label="Rate (%)"
                  value={rateForm.rate}
                  onChange={(e) => setRateForm((prev) => ({ ...prev, rate: e.target.value }))}
                  fullWidth
                />
              </Grid>
              <Grid item xs={12} sm={4}>
                <TextField
                  size="small"
                  label="Note"
                  value={rateForm.note}
                  onChange={(e) => setRateForm((prev) => ({ ...prev, note: e.target.value }))}
                  fullWidth
                />
              </Grid>
              <Grid item xs={12} sm={2}>
                <Button variant="contained" fullWidth onClick={addRate}>Add</Button>
              </Grid>
            </Grid>
            {rateEntries.map((entry) => (
              <Paper key={entry.id} variant="outlined" sx={{ p: 1, borderRadius: 2 }}>
                <Typography sx={{ fontWeight: 700 }}>{entry.section} - {entry.rate}%</Typography>
                {entry.note ? <Typography variant="caption" sx={{ color: "text.secondary" }}>{entry.note}</Typography> : null}
              </Paper>
            ))}
          </Paper>
        ) : null}

        {datasetKey === "nature" ? (
          <Paper variant="outlined" sx={{ p: 1.4, borderRadius: 2.5, display: "grid", gap: 1 }}>
            <Stack direction="row" alignItems="center" justifyContent="space-between">
              <Typography sx={{ fontWeight: 800 }}>Nature of Transaction</Typography>
              <Typography variant="caption" sx={{ color: "#64748B", bgcolor: "#F1F5F9", px: 1, py: 0.4, borderRadius: 1 }}>
                Shared across all clients
              </Typography>
            </Stack>
            {natureError ? <Alert severity="error" onClose={() => setNatureError(null)}>{natureError}</Alert> : null}
            {/* Add / Edit form */}
            <Grid container spacing={1} alignItems="center">
              <Grid item xs={12} sm={4}>
                <TextField
                  size="small"
                  label="Name"
                  value={natureForm.name}
                  onChange={(e) => setNatureForm((prev) => ({ ...prev, name: e.target.value }))}
                  fullWidth
                />
              </Grid>
              <Grid item xs={12} sm={1} sx={{ display: "flex", alignItems: "center", justifyContent: "center" }}>
                <Typography sx={{ fontWeight: 800, color: "#475569" }}>{"->"}</Typography>
              </Grid>
              <Grid item xs={12} sm={5}>
                <TextField
                  size="small"
                  label="Keywords (comma separated)"
                  placeholder="rent, lease, office rent"
                  value={natureForm.keywordText}
                  onChange={(e) => setNatureForm((prev) => ({ ...prev, keywordText: e.target.value }))}
                  fullWidth
                />
              </Grid>
              <Grid item xs={12} sm={2}>
                {natureEditId ? (
                  <Stack direction="row" spacing={0.5}>
                    <Button variant="contained" size="small" fullWidth onClick={applyEditNature} sx={{ fontSize: 11 }}>Update</Button>
                    <Button variant="outlined" size="small" onClick={() => { setNatureEditId(null); setNatureForm({ name: "", keywordText: "" }); }} sx={{ fontSize: 11, minWidth: 32 }}>✕</Button>
                  </Stack>
                ) : (
                  <Button variant="contained" fullWidth onClick={addNatureEntry}>Add</Button>
                )}
              </Grid>
            </Grid>
            <Typography variant="caption" sx={{ color: "text.secondary" }}>
              Enter multiple keywords separated by comma. Example: rent, lease, building.
            </Typography>
            {/* Entry list */}
            {natureLoading ? (
              <Stack alignItems="center" sx={{ py: 2 }}><CircularProgress size={22} /></Stack>
            ) : (
              <Stack sx={{ gap: 0.8 }}>
                {natureEntries.map((entry) => {
                  const isSaved = natureSavedIds.includes(entry.id);
                  const isBeingEdited = natureEditId === entry.id;
                  return (
                    <Paper
                      key={entry.id}
                      variant="outlined"
                      sx={{
                        p: 1,
                        borderRadius: 2,
                        borderColor: !isSaved ? "#FCD34D" : undefined,
                        bgcolor: !isSaved ? "#FFFBEB" : undefined
                      }}
                    >
                      <Stack direction="row" alignItems="flex-start" justifyContent="space-between" spacing={1}>
                        <Box sx={{ flex: 1 }}>
                          <Stack direction="row" alignItems="center" spacing={0.8}>
                            <Typography sx={{ fontWeight: 700 }}>{entry.name}</Typography>
                            {!isSaved ? (
                              <Chip label="Unsaved" size="small" sx={{ bgcolor: "#FEF3C7", color: "#92400E", fontSize: 10, height: 18 }} />
                            ) : (
                              <Chip label="Saved" size="small" sx={{ bgcolor: "#DCFCE7", color: "#166534", fontSize: 10, height: 18 }} />
                            )}
                          </Stack>
                          <Stack direction="row" spacing={0.6} sx={{ flexWrap: "wrap", mt: 0.6 }}>
                            {entry.keywords.map((keyword) => (
                              <Chip key={`${entry.id}-${keyword}`} label={keyword} size="small" sx={{ mb: 0.4 }} />
                            ))}
                          </Stack>
                        </Box>
                        <Stack direction="row" spacing={0.5} alignItems="center">
                          {!isSaved ? (
                            <Tooltip title="Save to database">
                              <span>
                                <Button
                                  size="small"
                                  variant="contained"
                                  color="success"
                                  startIcon={<SaveRoundedIcon sx={{ fontSize: 14 }} />}
                                  disabled={natureSaving}
                                  onClick={() => saveNatureEntry(entry)}
                                  sx={{ fontSize: 11, py: 0.4, px: 1 }}
                                >
                                  Save
                                </Button>
                              </span>
                            </Tooltip>
                          ) : null}
                          <Tooltip title={isBeingEdited ? "Editing…" : "Edit"}>
                            <span>
                              <IconButton
                                size="small"
                                disabled={natureSaving}
                                onClick={() => startEditNature(entry)}
                                sx={{ color: "#1D4ED8" }}
                              >
                                <EditRoundedIcon sx={{ fontSize: 16 }} />
                              </IconButton>
                            </span>
                          </Tooltip>
                          {isSaved ? (
                            <Tooltip title="Save changes to database">
                              <span>
                                <IconButton
                                  size="small"
                                  disabled={natureSaving}
                                  onClick={() => saveNatureEntry(entry)}
                                  sx={{ color: "#16A34A" }}
                                >
                                  <SaveRoundedIcon sx={{ fontSize: 16 }} />
                                </IconButton>
                              </span>
                            </Tooltip>
                          ) : null}
                          <Tooltip title="Delete">
                            <span>
                              <IconButton
                                size="small"
                                disabled={natureSaving}
                                onClick={() => deleteNatureEntry(entry.id)}
                                sx={{ color: "#DC2626" }}
                              >
                                <DeleteRoundedIcon sx={{ fontSize: 16 }} />
                              </IconButton>
                            </span>
                          </Tooltip>
                        </Stack>
                      </Stack>
                    </Paper>
                  );
                })}
                {natureEntries.length === 0 && !natureLoading ? (
                  <Typography variant="caption" sx={{ color: "text.secondary", textAlign: "center", py: 2 }}>
                    No entries yet. Add one above.
                  </Typography>
                ) : null}
              </Stack>
            )}
          </Paper>
        ) : null}
      </CardContent>
    </GlassCard>
  );

  return (
    <Box className="vfx-pop" sx={{ display: "grid", gap: 2 }}>
      <GlassCard
        sx={{
          overflow: "hidden",
          background: "linear-gradient(125deg, rgba(255,255,255,0.92) 0%, rgba(234,244,255,0.92) 46%, rgba(245,236,255,0.92) 100%)"
        }}
      >
        <CardContent sx={{ p: 3, display: "flex", justifyContent: "space-between", alignItems: "center", flexWrap: "wrap", gap: 1.2 }}>
          <Box>
            <Typography variant="h5" sx={{ fontWeight: 950, letterSpacing: -0.4 }}>
              TDS RULE
            </Typography>
            <Typography variant="body2" sx={{ color: "text.secondary" }}>
              Smart rule engine with default, manual, and AI-generated rule orchestration.
            </Typography>
          </Box>
          <Stack direction="row" spacing={1} alignItems="center">
            <Chip icon={<CheckCircleRoundedIcon />} label={`${rules.length} Rules`} sx={{ bgcolor: "#DBEAFE", color: "#1D4ED8", fontWeight: 800 }} />
            <Chip icon={<DoneAllRoundedIcon />} label={`${appliedRuleIds.length} Applied`} sx={{ bgcolor: "#DCFCE7", color: "#166534", fontWeight: 800 }} />
            <Button
              size="small"
              variant="outlined"
              startIcon={sidebarHidden ? <VisibilityRoundedIcon /> : <VisibilityOffRoundedIcon />}
              onClick={() => setSidebarHidden((prev) => !prev)}
              sx={{ borderRadius: 99 }}
            >
              {sidebarHidden ? "Show Section Bar" : "Hide Section Bar"}
            </Button>
          </Stack>
        </CardContent>
      </GlassCard>

      <Grid container spacing={2}>
        {!sidebarHidden ? (
          <Grid item xs={12} lg={3}>
            <GlassCard
              sx={{
                background: "linear-gradient(150deg, rgba(255,255,255,0.96) 0%, rgba(248,250,252,0.96) 45%, rgba(238,242,255,0.94) 100%)"
              }}
            >
              <CardContent sx={{ p: 1.2, display: "grid", gap: 0.9 }}>
                <Paper variant="outlined" sx={{ borderRadius: 3, overflow: "hidden" }}>
                  <Button
                    onClick={() => {
                      setActiveTopSection("tds");
                      toggleSectionCollapse("tds");
                    }}
                    sx={{ width: "100%", justifyContent: "space-between", textTransform: "none", fontWeight: 900, color: "#334155", p: 1.1 }}
                    endIcon={collapsedSections.tds ? <ExpandMoreRoundedIcon /> : <ExpandLessRoundedIcon />}
                  >
                    TDS RULE
                  </Button>
                  {!collapsedSections.tds ? (
                    <Stack sx={{ p: 0.8, pt: 0, gap: 0.6 }}>
                      {moduleItems.map((item) => {
                        const active = activeTopSection === "tds" && moduleKey === item.key;
                        return (
                          <Button
                            key={item.key}
                            onClick={() => {
                              setActiveTopSection("tds");
                              setModuleKey(item.key);
                            }}
                            sx={{
                              justifyContent: "flex-start",
                              textTransform: "none",
                              fontWeight: 700,
                              borderRadius: 99,
                              px: 1.2,
                              py: 1,
                              color: active ? "#1E40AF" : "#334155",
                              background: active ? "linear-gradient(135deg,#DBEAFE,#EDE9FE)" : "transparent",
                              border: active ? "1px solid #BFDBFE" : "1px solid transparent",
                              transition: "all .18s ease",
                              "&:hover": { transform: "translateX(3px)", background: "#F8FAFC" }
                            }}
                            endIcon={active ? <ChevronRightRoundedIcon /> : undefined}
                          >
                            {item.label}
                          </Button>
                        );
                      })}
                    </Stack>
                  ) : null}
                </Paper>

                <Paper variant="outlined" sx={{ borderRadius: 3, overflow: "hidden" }}>
                  <Button
                    onClick={() => {
                      setActiveTopSection("other");
                      toggleSectionCollapse("other");
                    }}
                    sx={{ width: "100%", justifyContent: "space-between", textTransform: "none", fontWeight: 900, color: "#334155", p: 1.1 }}
                    endIcon={collapsedSections.other ? <ExpandMoreRoundedIcon /> : <ExpandLessRoundedIcon />}
                  >
                    Other Rules
                  </Button>
                  {!collapsedSections.other ? (
                    <Stack sx={{ p: 0.8, pt: 0, gap: 0.6 }}>
                      {otherRuleItems.map((item) => {
                        const active = activeTopSection === "other" && otherRuleKey === item.key;
                        return (
                          <Button
                            key={item.key}
                            onClick={() => {
                              setActiveTopSection("other");
                              setOtherRuleKey(item.key);
                            }}
                            sx={{
                              justifyContent: "flex-start",
                              textTransform: "none",
                              fontWeight: 700,
                              borderRadius: 99,
                              px: 1.2,
                              py: 1,
                              color: active ? "#7C2D12" : "#334155",
                              background: active ? "linear-gradient(135deg,#FEF3C7,#FFEDD5)" : "transparent",
                              border: active ? "1px solid #FDE68A" : "1px solid transparent"
                            }}
                          >
                            {item.label}
                          </Button>
                        );
                      })}
                    </Stack>
                  ) : null}
                </Paper>

                <Paper variant="outlined" sx={{ borderRadius: 3, overflow: "hidden" }}>
                  <Button
                    onClick={() => {
                      setActiveTopSection("dataset");
                      toggleSectionCollapse("dataset");
                    }}
                    sx={{ width: "100%", justifyContent: "space-between", textTransform: "none", fontWeight: 900, color: "#334155", p: 1.1 }}
                    endIcon={collapsedSections.dataset ? <ExpandMoreRoundedIcon /> : <ExpandLessRoundedIcon />}
                  >
                    Primary Dataset
                  </Button>
                  {!collapsedSections.dataset ? (
                    <Stack sx={{ p: 0.8, pt: 0, gap: 0.6 }}>
                      {datasetItems.map((item) => {
                        const active = activeTopSection === "dataset" && datasetKey === item.key;
                        return (
                          <Button
                            key={item.key}
                            onClick={() => {
                              setActiveTopSection("dataset");
                              setDatasetKey(item.key);
                            }}
                            startIcon={item.icon}
                            sx={{
                              justifyContent: "flex-start",
                              textTransform: "none",
                              fontWeight: 700,
                              borderRadius: 99,
                              px: 1.2,
                              py: 1,
                              color: active ? "#065F46" : "#334155",
                              background: active ? "linear-gradient(135deg,#D1FAE5,#CCFBF1)" : "transparent",
                              border: active ? "1px solid #99F6E4" : "1px solid transparent"
                            }}
                          >
                            {item.label}
                          </Button>
                        );
                      })}
                    </Stack>
                  ) : null}
                </Paper>
              </CardContent>
            </GlassCard>
          </Grid>
        ) : null}

        <Grid item xs={12} lg={sidebarHidden ? 12 : 9}>
          {activeTopSection === "tds" ? (
            <>
              {moduleKey === "default" && renderDefaultRules()}
              {moduleKey === "manual" && renderManualRules()}
              {moduleKey === "ai" && renderAiUpdate()}
              {moduleKey === "repo" && renderRepository()}
              {moduleKey === "applicable" && renderApplicable()}
              {moduleKey === "applied" && renderApplied()}
              {moduleKey === "test" && renderTest()}
            </>
          ) : null}
          {activeTopSection === "other" ? renderOtherRules() : null}
          {activeTopSection === "dataset" ? renderPrimaryDataset() : null}
        </Grid>
      </Grid>
    </Box>
  );
}
