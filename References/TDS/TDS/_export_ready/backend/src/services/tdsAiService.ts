import { env } from "../config/env.js";

export type TdsAiSource = {
  title?: string;
  kind?: string;
  text?: string;
  fileName?: string;
  mimeType?: string;
  base64Data?: string;
};

export type TdsAiHistoryMessage = {
  role: "user" | "assistant";
  text: string;
};

export type TdsRuleDraft = {
  id: string;
  name: string;
  section: string;
  transactionType: string;
  deductor: string;
  deductee: string;
  thresholdType: "single" | "aggregate";
  thresholdValue: number;
  rate: number;
  effectiveDate: string;
  priority: number;
  status: "active" | "inactive";
  source: "ai";
  aiConfidence: number;
};

export type TdsAiDecodedDraft = {
  ruleDraft: TdsRuleDraft;
  ruleTitle?: string;
  detailedTransactionNature?: string;
  ruleType?: "base_rule" | "threshold_exemption" | "exception" | "override" | "historical_proviso" | "alternate_rate" | "special_applicability";
  residentStatusApplicability?: "resident" | "non_resident" | "both" | "unclear";
  thresholdInterpretation?: string;
  amountBasisForDeduction?: "full_amount" | "from_first_rupee" | "after_threshold" | "excess_only" | "unclear";
  triggerEvent?: "payment" | "credit" | "earlier_of_payment_or_credit" | "accrual" | "booking" | "mixed" | "unclear";
  extractedLegalMeaning: string;
  supportText: string;
  confidence: number;
  confidenceReason?: string;
  ambiguityPoints: string[];
  clarificationPoints: string[];
  fieldsNeedingConfirmation?: string[];
  sourceReferences?: string[];
  warnings?: string[];
  legalShape: {
    section?: string;
    subsection?: string;
    clause?: string;
    proviso?: string;
    explanation?: string;
    applicability?: string;
    residentStatus?: "resident" | "non_resident" | "both" | "unclear";
    thresholdBasis?: "single" | "aggregate" | "cumulative" | "mixed" | "unclear";
    tdsBaseApplication?: "full_amount" | "from_first_rupee" | "after_threshold" | "excess_only" | "unclear";
    triggerEvent?: "payment" | "credit" | "earlier_of_payment_or_credit" | "accrual" | "booking" | "mixed" | "unclear";
    effectivePeriod?: string;
    exceptions?: string[];
    overrides?: string[];
    dependencies?: string[];
  };
};

export type TdsAiChatResult = {
  assistantMessage: string;
  analysisSummary?: string;
  clarificationQuestions: string[];
  ruleDrafts: TdsAiDecodedDraft[];
  warnings?: string[];
  conflicts?: string[];
  modelInfo: {
    mode: "live" | "fallback";
    model: string;
    service?: string;
    version?: string;
    pipeline?: string;
  };
  // backward compatibility for older frontend shape
  ruleDraft: TdsRuleDraft;
};

type LiveModelResponse = {
  assistantMessage?: string;
  analysisSummary?: string;
  clarificationQuestions?: string[];
  warnings?: string[];
  conflicts?: string[];
  modelInfo?: {
    model?: string;
    service?: string;
    version?: string;
    pipeline?: string;
  };
  ruleDrafts?: Array<{
    ruleDraft?: Partial<TdsRuleDraft>;
    ruleTitle?: string;
    detailedTransactionNature?: string;
    ruleType?: TdsAiDecodedDraft["ruleType"];
    residentStatusApplicability?: TdsAiDecodedDraft["residentStatusApplicability"];
    thresholdInterpretation?: string;
    amountBasisForDeduction?: TdsAiDecodedDraft["amountBasisForDeduction"];
    triggerEvent?: TdsAiDecodedDraft["triggerEvent"];
    extractedLegalMeaning?: string;
    supportText?: string;
    confidence?: number;
    confidenceReason?: string;
    ambiguityPoints?: string[];
    clarificationPoints?: string[];
    fieldsNeedingConfirmation?: string[];
    sourceReferences?: string[];
    warnings?: string[];
    legalShape?: TdsAiDecodedDraft["legalShape"];
  }>;
};

function shortText(value: string, max = 200): string {
  const normalized = value.replace(/\s+/g, " ").trim();
  if (normalized.length <= max) return normalized;
  return `${normalized.slice(0, max)}...`;
}

function logPayload(label: string, payload: unknown) {
  try {
    console.info(`[TDS_AI] ${label}: ${JSON.stringify(payload)}`);
  } catch {
    console.info(`[TDS_AI] ${label}: [unserializable payload]`);
  }
}

function sanitizeRuleDraft(raw: Partial<TdsRuleDraft>, fallback: TdsRuleDraft): TdsRuleDraft {
  const thresholdType = raw.thresholdType === "aggregate" ? "aggregate" : "single";
  const status = raw.status === "inactive" ? "inactive" : "active";
  const thresholdValue = Number(raw.thresholdValue);
  const rate = Number(raw.rate);
  const priority = Number(raw.priority);
  const confidence = Number(raw.aiConfidence);

  return {
    id: raw.id?.trim() || `R-AI-${Date.now()}`,
    name: raw.name?.trim() || fallback.name,
    section: raw.section?.trim().toUpperCase() || fallback.section,
    transactionType: raw.transactionType?.trim() || fallback.transactionType,
    deductor: raw.deductor?.trim() || fallback.deductor,
    deductee: raw.deductee?.trim() || fallback.deductee,
    thresholdType,
    thresholdValue: Number.isFinite(thresholdValue) && thresholdValue >= 0 ? thresholdValue : fallback.thresholdValue,
    rate: Number.isFinite(rate) && rate >= 0 ? rate : fallback.rate,
    effectiveDate: raw.effectiveDate?.trim() || fallback.effectiveDate,
    priority: Number.isFinite(priority) && priority > 0 ? Math.floor(priority) : fallback.priority,
    status,
    source: "ai",
    aiConfidence: Number.isFinite(confidence) ? Math.min(0.99, Math.max(0.5, confidence)) : fallback.aiConfidence
  };
}

const SMALL_NUMBERS: Record<string, number> = {
  zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19,
  twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90
};

function wordsToNumber(phrase: string): number | null {
  const tokens = phrase.toLowerCase().replace(/-/g, " ").split(/\s+/).filter(Boolean);
  if (!tokens.length) return null;
  let total = 0;
  let current = 0;
  for (const t of tokens) {
    if (t === "and") continue;
    if (SMALL_NUMBERS[t] != null) {
      current += SMALL_NUMBERS[t];
      continue;
    }
    if (t === "hundred") {
      current = (current || 1) * 100;
      continue;
    }
    if (t === "thousand") {
      total += (current || 1) * 1000;
      current = 0;
      continue;
    }
    if (t === "lakh" || t === "lac") {
      total += (current || 1) * 100000;
      current = 0;
      continue;
    }
    if (t === "crore") {
      total += (current || 1) * 10000000;
      current = 0;
      continue;
    }
    return null;
  }
  const value = total + current;
  return value > 0 ? value : null;
}

function extractAmountWords(text: string): number[] {
  const matches = text.match(/\b(?:one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|thirty|forty|fifty|sixty|seventy|eighty|ninety|hundred|thousand|lakh|lac|crore|and|-|\s)+\s+rupees?\b/gi) ?? [];
  return matches
    .map((m) => m.replace(/\s+rupees?\b/i, "").trim())
    .map(wordsToNumber)
    .filter((n): n is number => Number.isFinite(n));
}

function extractLikelyThreshold(text: string): number | null {
  const digitCandidates = Array.from(text.matchAll(/\b\d{1,3}(?:,\d{2,3})*(?:\.\d+)?\b/g))
    .map((m) => ({ idx: m.index ?? -1, raw: m[0], value: Number(m[0].replace(/,/g, "")) }))
    .filter((x) => Number.isFinite(x.value) && x.value > 0)
    .filter((x) => x.value < 1000000000)
    .filter((x) => {
      const ctx = text.slice(Math.max(0, x.idx - 45), Math.min(text.length, x.idx + 45)).toLowerCase();
      const yearOnly = x.value >= 1900 && x.value <= 2099 && /(year|w\.e\.f|with effect|from \d{1,2})/.test(ctx);
      if (yearOnly) return false;
      return /(rupee|rs\.?|amount|exceed|does not exceed|threshold|aggregate|credited|paid)/.test(ctx);
    })
    .map((x) => x.value);

  const wordCandidates = extractAmountWords(text);
  const merged = [...digitCandidates, ...wordCandidates].filter((v) => v >= 1000);
  if (!merged.length) return null;
  return Math.min(...merged);
}

function inferTriggerEvent(text: string): TdsAiDecodedDraft["triggerEvent"] {
  const t = text.toLowerCase();
  if (/credit.+payment.+whichever is earlier|payment.+credit.+whichever is earlier/.test(t)) return "earlier_of_payment_or_credit";
  if (/accrual/.test(t)) return "accrual";
  if (/booking/.test(t)) return "booking";
  if (/credit/.test(t) && /payment/.test(t)) return "mixed";
  if (/credit/.test(t)) return "credit";
  if (/payment/.test(t)) return "payment";
  return "unclear";
}

function extractFallbackDraft(message: string, sources: TdsAiSource[]): TdsAiDecodedDraft {
  const combined = `${message}\n${sources.map((s) => s.text ?? "").join("\n")}`;
  const sectionMatch = combined.match(/194[A-Z]/i);
  const thresholdValue = extractLikelyThreshold(combined);
  const rateMatch = combined.match(/(\d{1,2})(?:\s*%| percent)/i);
  const thresholdType = /aggregate|cumulative|likely to be credited or paid during the financial year|financial year basis|aggregate of amounts/i.test(combined) ? "aggregate" : "single";
  const transactionType = /insurance\s+commission|commission.*insurance|insurance.*commission/i.test(combined)
    ? "Insurance Commission"
    : /rent/i.test(combined)
    ? "Rent - Land/Building"
    : /interest/i.test(combined)
      ? "Interest"
      : /commission/i.test(combined)
        ? "Commission"
        : "Professional Fees";
  const noDeductionUntilThreshold = /no deduction shall be made|does not exceed/i.test(combined);
  const excessOnly = /amount exceeding|excess of/i.test(combined);
  const amountBasis: TdsAiDecodedDraft["amountBasisForDeduction"] =
    excessOnly ? "excess_only" : noDeductionUntilThreshold ? "after_threshold" : /from the first rupee/i.test(combined) ? "from_first_rupee" : "full_amount";
  const triggerEvent = inferTriggerEvent(combined);
  const residentStatusApplicability: TdsAiDecodedDraft["residentStatusApplicability"] =
    /to a resident/.test(combined.toLowerCase()) ? "resident" : /non-resident|nonresident/.test(combined.toLowerCase()) ? "non_resident" : "unclear";
  const ruleType: TdsAiDecodedDraft["ruleType"] =
    /provided that|provided further|subject to|notwithstanding|other than/.test(combined.toLowerCase())
      ? "exception"
      : noDeductionUntilThreshold
        ? "threshold_exemption"
        : "base_rule";

  const draft: TdsRuleDraft = {
    id: `R-AI-${Date.now()}`,
    name: `AI Draft - ${sectionMatch?.[0]?.toUpperCase() ?? "New Section"}`,
    section: sectionMatch?.[0]?.toUpperCase() ?? "194J",
    transactionType,
    deductor: "Company",
    deductee: "Individual/HUF",
    thresholdType,
    thresholdValue: thresholdValue ?? 30000,
    rate: rateMatch ? Number(rateMatch[1]) : 10,
    effectiveDate: new Date().toISOString().slice(0, 10),
    priority: 2,
    status: "active",
    source: "ai",
    aiConfidence: 0.68
  };

  return {
    ruleDraft: draft,
    ruleTitle: draft.name,
    detailedTransactionNature: `${transactionType} based on charging provision and context phrases.`,
    ruleType,
    residentStatusApplicability,
    thresholdInterpretation:
      thresholdType === "aggregate"
        ? "Threshold appears cumulative/aggregate for financial-year style applicability."
        : "Threshold appears per-transaction or direct single-limit trigger.",
    amountBasisForDeduction: amountBasis,
    triggerEvent,
    extractedLegalMeaning:
      "Initial legal decoding prepared from your text. Live legal interpretation can produce deeper proviso/explanation handling.",
    supportText:
      sources[0]?.text?.slice(0, 280) ||
      "No detailed source text available for quote. Add the exact section/circular extract for stronger decoding.",
    confidence: 0.68,
    confidenceReason: "Fallback semantic parser used; live LLM not configured.",
    ambiguityPoints: [
      "Exact applicability trigger (payment vs credit vs earlier of both) is unclear.",
      "TDS base application (full amount vs excess only) could not be confirmed from available text."
    ],
    clarificationPoints: [
      "Should TDS apply from first rupee or only after threshold crossing?",
      "Is this rule for resident, non-resident, or both?"
    ],
    fieldsNeedingConfirmation: [
      "Whether threshold applies per transaction or full financial year aggregate",
      "Whether deduction is on full amount or only excess amount above threshold"
    ],
    sourceReferences: sources.map((s, i) => `${s.title || `Source ${i + 1}`} (${s.kind || "document"})`).slice(0, 5),
    warnings: thresholdValue == null ? ["Threshold inferred with low certainty; explicit amount not detected."] : [],
    legalShape: {
      section: draft.section,
      applicability: "Likely professional/contract-related applicability inferred.",
      residentStatus: "unclear",
      thresholdBasis: draft.thresholdType === "aggregate" ? "aggregate" : "single",
      tdsBaseApplication: "unclear",
      triggerEvent: "unclear",
      effectivePeriod: draft.effectiveDate
    }
  };
}

function sanitizeDecodedDraft(raw: NonNullable<LiveModelResponse["ruleDrafts"]>[number], fallback: TdsAiDecodedDraft): TdsAiDecodedDraft {
  const safeConfidence = Number(raw?.confidence);
  return {
    ruleDraft: sanitizeRuleDraft(raw?.ruleDraft ?? {}, fallback.ruleDraft),
    ruleTitle: raw?.ruleTitle?.trim() || fallback.ruleTitle,
    detailedTransactionNature: raw?.detailedTransactionNature?.trim() || fallback.detailedTransactionNature,
    ruleType: raw?.ruleType ?? fallback.ruleType,
    residentStatusApplicability: raw?.residentStatusApplicability ?? fallback.residentStatusApplicability,
    thresholdInterpretation: raw?.thresholdInterpretation?.trim() || fallback.thresholdInterpretation,
    amountBasisForDeduction: raw?.amountBasisForDeduction ?? fallback.amountBasisForDeduction,
    triggerEvent: raw?.triggerEvent ?? fallback.triggerEvent,
    extractedLegalMeaning: raw?.extractedLegalMeaning?.trim() || fallback.extractedLegalMeaning,
    supportText: raw?.supportText?.trim() || fallback.supportText,
    confidence: Number.isFinite(safeConfidence) ? Math.min(0.99, Math.max(0.4, safeConfidence)) : fallback.confidence,
    confidenceReason: raw?.confidenceReason?.trim() || fallback.confidenceReason,
    ambiguityPoints: Array.isArray(raw?.ambiguityPoints) ? raw.ambiguityPoints.filter(Boolean) : fallback.ambiguityPoints,
    clarificationPoints: Array.isArray(raw?.clarificationPoints) ? raw.clarificationPoints.filter(Boolean) : fallback.clarificationPoints,
    fieldsNeedingConfirmation: Array.isArray(raw?.fieldsNeedingConfirmation) ? raw.fieldsNeedingConfirmation.filter(Boolean) : fallback.fieldsNeedingConfirmation,
    sourceReferences: Array.isArray(raw?.sourceReferences) ? raw.sourceReferences.filter(Boolean) : fallback.sourceReferences,
    warnings: Array.isArray(raw?.warnings) ? raw.warnings.filter(Boolean) : fallback.warnings,
    legalShape: raw?.legalShape ?? fallback.legalShape
  };
}

async function callLiveModel(args: {
  message: string;
  sources: TdsAiSource[];
  chatHistory: TdsAiHistoryMessage[];
}): Promise<LiveModelResponse | null> {
  if (!env.AI_API_KEY) return null;

  const { message, sources, chatHistory } = args;
  const sourceText = sources
    .map((s, i) => {
      const text = s.text ?? (s.base64Data ? `[binary source: ${s.fileName ?? "document"}]` : "");
      return `Source ${i + 1} (${s.kind ?? "document"}${s.title ? `: ${s.title}` : ""}):\n${text}`;
    })
    .join("\n\n");
  const historyText = chatHistory
    .slice(-10)
    .map((h, i) => `${i + 1}. [${h.role}] ${h.text}`)
    .join("\n");

  const systemPrompt = [
    "Update behavior: you are a legal-rule decoding engine, not a keyword extractor or first-number parser.",
    "You are an expert Indian TDS legal-rule decoding assistant.",
    "You must read legal text semantically, structurally, and contextually to infer legal intent.",
    "Pipeline: Read -> Interpret -> Decode -> Ask -> Draft -> Refine -> Approve.",
    "Extract and interpret section, subsection, clause, proviso, explanation, transaction context, deductor/deductee, resident relevance, threshold, threshold basis, trigger event, effective period, exceptions/overrides/dependencies.",
    "Classify numbers by meaning: section/date/threshold/rate/reference/history year. Never use first number blindly.",
    "Interpret legal phrases like no deduction shall be made, amount exceeding, whichever is earlier, provided that, notwithstanding, aggregate likely to be credited or paid during FY.",
    "Support amount words normalization: twenty thousand=20000, one lakh=100000, fifty thousand=50000.",
    "If law implies meaning indirectly, infer and explain.",
    "Generate one or more rule drafts when multiple branches/alternatives/exceptions/historical provisos exist.",
    "If ambiguity remains, ask targeted clarification questions.",
    "Respond in strict JSON only."
  ].join(" ");

  const responseSchemaHint = {
    assistantMessage: "string",
    clarificationQuestions: ["string"],
    ruleDrafts: [
      {
        ruleDraft: {
          name: "string",
          section: "string",
          transactionType: "string",
          deductor: "string",
          deductee: "string",
          thresholdType: "single|aggregate",
          thresholdValue: 0,
          rate: 0,
          effectiveDate: "YYYY-MM-DD",
          priority: 1,
          status: "active|inactive",
          aiConfidence: 0.5
        },
        ruleTitle: "string",
        detailedTransactionNature: "string",
        ruleType: "base_rule|threshold_exemption|exception|override|historical_proviso|alternate_rate|special_applicability",
        residentStatusApplicability: "resident|non_resident|both|unclear",
        thresholdInterpretation: "string",
        amountBasisForDeduction: "full_amount|from_first_rupee|after_threshold|excess_only|unclear",
        triggerEvent: "payment|credit|earlier_of_payment_or_credit|accrual|booking|mixed|unclear",
        extractedLegalMeaning: "string",
        supportText: "string",
        confidence: 0.5,
        confidenceReason: "string",
        ambiguityPoints: ["string"],
        clarificationPoints: ["string"],
        fieldsNeedingConfirmation: ["string"],
        sourceReferences: ["string"],
        warnings: ["string"],
        legalShape: {
          section: "string",
          subsection: "string",
          clause: "string",
          proviso: "string",
          explanation: "string",
          applicability: "string",
          residentStatus: "resident|non_resident|both|unclear",
          thresholdBasis: "single|aggregate|cumulative|mixed|unclear",
          tdsBaseApplication: "full_amount|from_first_rupee|after_threshold|excess_only|unclear",
          triggerEvent: "payment|credit|earlier_of_payment_or_credit|accrual|booking|mixed|unclear",
          effectivePeriod: "string",
          exceptions: ["string"],
          overrides: ["string"],
          dependencies: ["string"]
        }
      }
    ]
  };

  const userPrompt =
    `User input:\n${message}\n\n` +
    `Conversation history:\n${historyText || "No prior history"}\n\n` +
    `Sources:\n${sourceText || "No source provided"}\n\n` +
    `Return JSON matching this structure:\n${JSON.stringify(responseSchemaHint, null, 2)}`;

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), env.AI_TIMEOUT_MS);
  try {
    const response = await fetch(env.AI_API_URL, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.AI_API_KEY}`,
        "Content-Type": "application/json"
      },
      body: JSON.stringify({
        model: env.AI_MODEL,
        temperature: 0.1,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt }
        ]
      }),
      signal: controller.signal
    });

    if (!response.ok) return null;
    const data = (await response.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content;
    if (!content) return null;
    const parsed = JSON.parse(content) as LiveModelResponse;
    if (!parsed || typeof parsed !== "object") return null;
    return parsed;
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function generateTdsAiRuleDraft(args: {
  message: string;
  sources: TdsAiSource[];
  chatHistory: TdsAiHistoryMessage[];
}): Promise<TdsAiChatResult> {
  const pythonAttempt = await callPythonAiService(args);
  const pythonResult = pythonAttempt.result;
  if (pythonResult) return pythonResult;

  const fallbackDraft = extractFallbackDraft(args.message, args.sources);
  const live = await callLiveModel(args);

  if (!live) {
    return {
      assistantMessage:
        `Python AI service unavailable at ${env.PY_AI_SERVICE_URL}. I decoded the legal text with TypeScript fallback parser.`,
      analysisSummary: "Fallback parser executed because Python AI service and live API decoder were unavailable.",
      clarificationQuestions: fallbackDraft.clarificationPoints,
      ruleDrafts: [fallbackDraft],
      warnings: pythonAttempt.error ? [`Python service call failed: ${pythonAttempt.error}`] : ["Python service did not return a usable decode response."],
      conflicts: [],
      modelInfo: { mode: "fallback", model: "baseline-legal-parser" },
      ruleDraft: fallbackDraft.ruleDraft
    };
  }

  const safeDraftsRaw = Array.isArray(live.ruleDrafts) && live.ruleDrafts.length ? live.ruleDrafts : [{ ruleDraft: fallbackDraft.ruleDraft }];
  const decodedDrafts = safeDraftsRaw.map((d) => sanitizeDecodedDraft(d, fallbackDraft));

  const clarificationQuestions = Array.isArray(live.clarificationQuestions)
    ? live.clarificationQuestions.filter(Boolean)
    : decodedDrafts.flatMap((d) => d.clarificationPoints).slice(0, 6);

  return {
    assistantMessage: live.assistantMessage?.trim() || "Legal text decoded. Review draft(s), answer clarifications, and approve.",
    analysisSummary: live.analysisSummary?.trim() || "Live AI decoder returned legal-rule interpretation output.",
    clarificationQuestions,
    ruleDrafts: decodedDrafts,
    warnings: Array.isArray(live.warnings) ? live.warnings.filter(Boolean) : [],
    conflicts: Array.isArray(live.conflicts) ? live.conflicts.filter(Boolean) : [],
    modelInfo: {
      mode: "live",
      model: live.modelInfo?.model ?? env.AI_MODEL,
      service: live.modelInfo?.service ?? "typescript-ai-gateway",
      version: live.modelInfo?.version,
      pipeline: live.modelInfo?.pipeline
    },
    ruleDraft: decodedDrafts[0]?.ruleDraft ?? fallbackDraft.ruleDraft
  };
}

async function callPythonAiService(args: {
  message: string;
  sources: TdsAiSource[];
  chatHistory: TdsAiHistoryMessage[];
}): Promise<{ result: TdsAiChatResult | null; error?: string }> {
  const baseEndpoints = [env.PY_AI_SERVICE_URL];
  const localhostFallbacks = ["http://localhost:8002", "http://127.0.0.1:8002"];
  for (const fallback of localhostFallbacks) {
    if (!baseEndpoints.includes(fallback) && env.PY_AI_SERVICE_URL !== fallback) {
      baseEndpoints.push(fallback);
    }
  }

  const once = async (): Promise<{ result: TdsAiChatResult | null; error?: string }> => {
  let lastError = "Unknown network/error";
  for (const endpoint of baseEndpoints) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), env.PY_AI_TIMEOUT_MS);
  try {
    logPayload("python_request", {
      endpoint: `${endpoint}/v1/tds/decode`,
      timeoutMs: env.PY_AI_TIMEOUT_MS,
      messagePreview: shortText(args.message, 240),
      sourceCount: args.sources.length,
      sources: args.sources.map((s, idx) => ({
        idx: idx + 1,
        title: s.title,
        kind: s.kind,
        textChars: s.text?.length ?? 0,
        hasBase64: Boolean(s.base64Data),
        fileName: s.fileName,
        mimeType: s.mimeType
      })),
      chatHistoryCount: args.chatHistory.length
    });

    const response = await fetch(`${endpoint}/v1/tds/decode`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(args),
      signal: controller.signal
    });
    if (!response.ok) {
      const errorBody = await response.text().catch(() => "");
      logPayload("python_error_response", {
        status: response.status,
        statusText: response.statusText,
        bodyPreview: shortText(errorBody, 400)
      });
      return { result: null, error: `HTTP ${response.status}` };
    }
    const payload = (await response.json()) as Partial<TdsAiChatResult> & {
      analysisSummary?: string;
      warnings?: string[];
      conflicts?: string[];
    };
    logPayload("python_response", {
      assistantMessagePreview: shortText(payload.assistantMessage ?? "", 240),
      analysisSummaryPreview: shortText(payload.analysisSummary ?? "", 240),
      clarificationCount: payload.clarificationQuestions?.length ?? 0,
      ruleDraftCount: payload.ruleDrafts?.length ?? 0,
      warningsCount: payload.warnings?.length ?? 0,
      conflictsCount: payload.conflicts?.length ?? 0,
      modelInfo: payload.modelInfo
    });

    if (!payload?.ruleDrafts?.length) {
      logPayload("python_validation_error", { error: "Missing ruleDrafts", payloadKeys: Object.keys(payload ?? {}) });
      return { result: null, error: "Missing ruleDrafts in response." };
    }

    const fallbackDecodedDraft = extractFallbackDraft(args.message, args.sources);
    const fallbackDraft = fallbackDecodedDraft.ruleDraft;
    const sanitizedDrafts = payload.ruleDrafts
      .map((raw) => sanitizeDecodedDraft(raw as NonNullable<LiveModelResponse["ruleDrafts"]>[number], fallbackDecodedDraft))
      .filter(Boolean);

    if (!sanitizedDrafts.length) {
      logPayload("python_validation_error", { error: "ruleDrafts could not be sanitized" });
      return { result: null, error: "Python response ruleDrafts could not be sanitized." };
    }

    const primaryRuleDraft = payload.ruleDraft
      ? sanitizeRuleDraft(payload.ruleDraft, fallbackDraft)
      : sanitizedDrafts[0]?.ruleDraft ?? fallbackDraft;

    return { result: {
      assistantMessage: payload.assistantMessage ?? "Python AI legal decoding complete.",
      analysisSummary: payload.analysisSummary,
      clarificationQuestions: payload.clarificationQuestions ?? [],
      ruleDrafts: sanitizedDrafts,
      warnings: payload.warnings ?? [],
      conflicts: payload.conflicts ?? [],
      modelInfo: {
        mode: "live",
        model: payload.modelInfo?.model ?? "python-legal-decoder",
        service: payload.modelInfo?.service ?? `python-ai-service (${endpoint})`,
        version: payload.modelInfo?.version,
        pipeline: payload.modelInfo?.pipeline
      },
      ruleDraft: primaryRuleDraft
    }};
  } catch (error) {
    const reason = error instanceof Error ? error.message : "Unknown network/error";
    lastError = `${endpoint}: ${reason}`;
    logPayload("python_call_exception", {
      endpoint,
      reason,
      timeoutMs: env.PY_AI_TIMEOUT_MS
    });
  } finally {
    clearTimeout(timeoutId);
  }
  }
  return { result: null, error: lastError };
  };

  const first = await once();
  if (first.result) return first;
  // One retry for transient network/service startup failures.
  return once();
}
