import { useMemo, useState } from "react";

import { ELEMENT_TYPE_OPTIONS } from "../../constants/builderCatalog";
import type {
  BuilderPortal,
  BuilderSelector,
  CreateSelectorPayload,
  ElementType,
  SelectorGenerateRequest,
  SelectorGenerateResponse,
} from "../../types/builderTypes";

type SelectorGeneratorPanelProps = {
  portals: BuilderPortal[];
  selectors: BuilderSelector[];
  selectedPortalId: number | null;
  onPortalChange: (portalId: number | null) => void;
  onGenerate: (payload: SelectorGenerateRequest) => Promise<SelectorGenerateResponse>;
  onTest: (payload: { portal_id: number; selector: string; timeout_ms?: number; url?: string }) => Promise<{
    matched: boolean;
    count: number;
    message: string;
  }>;
  onSave: (payload: CreateSelectorPayload) => Promise<void>;
};

type SelectorDraft = {
  name: string;
  key: string;
  elementType: ElementType;
  outerHtml: string;
  description: string;
  timeoutMs: number;
  manualSelector: string;
};

const INITIAL_DRAFT: SelectorDraft = {
  name: "",
  key: "",
  elementType: "input",
  outerHtml: "",
  description: "",
  timeoutMs: 30000,
  manualSelector: "",
};

export default function SelectorGeneratorPanel({
  portals,
  selectors,
  selectedPortalId,
  onPortalChange,
  onGenerate,
  onTest,
  onSave,
}: SelectorGeneratorPanelProps) {
  const [draft, setDraft] = useState<SelectorDraft>(INITIAL_DRAFT);
  const [generated, setGenerated] = useState<SelectorGenerateResponse | null>(null);
  const [testMessage, setTestMessage] = useState<string | null>(null);
  const [working, setWorking] = useState(false);

  const selectedPortal = useMemo(
    () => portals.find((portalItem) => portalItem.id === selectedPortalId) || null,
    [portals, selectedPortalId]
  );

  async function handleGenerate() {
    if (!draft.outerHtml.trim()) return;
    setWorking(true);
    setTestMessage(null);
    try {
      const response = await onGenerate({
        element_name: draft.name.trim(),
        element_key: draft.key.trim(),
        element_type: draft.elementType,
        outer_html: draft.outerHtml,
      });
      setGenerated(response);
    } finally {
      setWorking(false);
    }
  }

  async function handleTest() {
    if (!selectedPortalId) return;
    const selector = draft.manualSelector.trim() || generated?.generated_selector || "";
    if (!selector) return;
    setWorking(true);
    try {
      const response = await onTest({
        portal_id: selectedPortalId,
        selector,
        timeout_ms: draft.timeoutMs,
        url: selectedPortal?.login_url || selectedPortal?.base_url,
      });
      setTestMessage(`${response.message} (matches: ${response.count})`);
    } finally {
      setWorking(false);
    }
  }

  async function handleSave() {
    if (!selectedPortalId) return;
    const selectorValue = draft.manualSelector.trim() || generated?.generated_selector || "";
    if (!selectorValue || !draft.name.trim() || !draft.key.trim()) return;

    setWorking(true);
    try {
      await onSave({
        portal_id: selectedPortalId,
        name: draft.name.trim(),
        key: draft.key.trim(),
        element_type: draft.elementType,
        selector_type: generated?.selector_type || "css",
        original_html: draft.outerHtml,
        generated_selector: generated?.generated_selector || null,
        manual_selector: draft.manualSelector.trim() || null,
        selected_selector: selectorValue,
        detected_attributes: generated?.detected_attributes || {
          tag: null,
          id: null,
          name: null,
          className: null,
          text: null,
          placeholder: null,
          ariaLabel: null,
          role: null,
          inputType: null,
          dataTestId: null,
        },
        is_required: true,
        timeout_ms: draft.timeoutMs,
        description: draft.description.trim() || null,
      });
      setDraft(INITIAL_DRAFT);
      setGenerated(null);
      setTestMessage("Selector saved successfully.");
    } finally {
      setWorking(false);
    }
  }

  const labelClass = "block text-[11px] font-semibold uppercase tracking-wide text-slate-500";
  const inputClass =
    "h-10 w-full rounded-xl border border-slate-200 bg-slate-50 px-3 text-sm text-slate-700 transition focus:border-sky-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-sky-100";
  const textareaClass =
    "w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-2.5 text-sm text-slate-700 transition focus:border-sky-400 focus:bg-white focus:outline-none focus:ring-4 focus:ring-sky-100";

  return (
    <div className="space-y-4">
      <div className="grid gap-3 md:grid-cols-3">
        <label className="space-y-1.5 md:col-span-1">
          <span className={labelClass}>Portal</span>
          <select
            className={inputClass}
            value={selectedPortalId ?? ""}
            onChange={(event) => onPortalChange(event.target.value ? Number(event.target.value) : null)}
          >
            <option value="">Select portal</option>
            {portals.map((portalItem) => (
              <option key={portalItem.id} value={portalItem.id}>
                {portalItem.name}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1.5">
          <span className={labelClass}>Element Name</span>
          <input
            value={draft.name}
            onChange={(event) => setDraft((prev) => ({ ...prev, name: event.target.value }))}
            className={inputClass}
            placeholder="Login Username"
          />
        </label>
        <label className="space-y-1.5">
          <span className={labelClass}>Element Key</span>
          <input
            value={draft.key}
            onChange={(event) =>
              setDraft((prev) => ({ ...prev, key: event.target.value.replace(/[^a-zA-Z0-9_]/g, "_").toLowerCase() }))
            }
            className={inputClass}
            placeholder="login_username"
          />
        </label>
      </div>

      <div className="grid gap-3 md:grid-cols-3">
        <label className="space-y-1.5">
          <span className={labelClass}>Element Type</span>
          <select
            className={inputClass}
            value={draft.elementType}
            onChange={(event) => setDraft((prev) => ({ ...prev, elementType: event.target.value as ElementType }))}
          >
            {ELEMENT_TYPE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </label>

        <label className="space-y-1.5">
          <span className={labelClass}>Timeout (ms)</span>
          <input
            type="number"
            min={1000}
            value={draft.timeoutMs}
            onChange={(event) => setDraft((prev) => ({ ...prev, timeoutMs: Number(event.target.value) }))}
            className={inputClass}
          />
        </label>

        <label className="space-y-1.5">
          <span className={labelClass}>Manual Selector Override</span>
          <input
            value={draft.manualSelector}
            onChange={(event) => setDraft((prev) => ({ ...prev, manualSelector: event.target.value }))}
            className={inputClass}
            placeholder='input[name="username"]'
          />
        </label>
      </div>

      <label className="block space-y-1.5">
        <span className={labelClass}>Inspected Element `outerHTML`</span>
        <textarea
          value={draft.outerHtml}
          onChange={(event) => setDraft((prev) => ({ ...prev, outerHtml: event.target.value }))}
          className={`${textareaClass} min-h-[150px] font-mono`}
          placeholder="<input id='userName' aria-label='Username' />"
        />
      </label>

      <label className="block space-y-1.5">
        <span className={labelClass}>Description</span>
        <input
          value={draft.description}
          onChange={(event) => setDraft((prev) => ({ ...prev, description: event.target.value }))}
          className={inputClass}
          placeholder="Used in login workflow"
        />
      </label>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          onClick={() => void handleGenerate()}
          disabled={working || !draft.outerHtml.trim()}
          className="h-10 rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white transition hover:bg-slate-800 disabled:opacity-60"
        >
          Generate Selector
        </button>
        <button
          type="button"
          onClick={() => void handleTest()}
          disabled={working || !selectedPortalId}
          className="h-10 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-600 transition hover:bg-slate-50 disabled:opacity-60"
        >
          Test Selector
        </button>
        <button
          type="button"
          onClick={() => void handleSave()}
          disabled={working || !selectedPortalId}
          className="h-10 rounded-xl border border-slate-200 bg-white px-4 text-sm font-semibold text-slate-600 transition hover:border-emerald-200 hover:bg-emerald-50 hover:text-emerald-700 disabled:opacity-60"
        >
          Save Selector
        </button>
      </div>

      {generated ? (
        <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50 p-4">
          <div>
            <p className={labelClass}>Generated Selector</p>
            <p className="mt-1 text-sm font-medium text-slate-700 break-all">{generated.generated_selector}</p>
          </div>
          <div className="grid gap-3 md:grid-cols-2">
            <div>
              <p className={`${labelClass} mb-1`}>Detected Attributes</p>
              <div className="space-y-0.5 text-sm text-slate-600">
                {Object.entries(generated.detected_attributes).map(([key, value]) => (
                  <p key={key}>
                    <span className="font-semibold text-slate-700">{key}</span>: {String(value ?? "-")}
                  </p>
                ))}
              </div>
            </div>
            <div>
              <p className={`${labelClass} mb-1`}>Selector Candidates</p>
              <div className="space-y-1">
                {generated.selector_candidates.map((candidate) => (
                  <div
                    key={`${candidate.selector_type}:${candidate.selector}`}
                    className="rounded-lg border border-slate-200 bg-white p-2.5"
                  >
                    <p className="text-xs text-slate-500">
                      {candidate.selector_type} - {candidate.reason}
                    </p>
                    <p className="text-sm text-slate-700 break-all">{candidate.selector}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      ) : null}

      {testMessage ? (
        <p className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm text-slate-600">
          {testMessage}
        </p>
      ) : null}

      <div className="overflow-hidden rounded-xl border border-slate-200">
        <div className="border-b border-slate-100 bg-slate-50 px-3 py-2.5">
          <p className={labelClass}>Saved Selectors ({selectors.length})</p>
        </div>
        <div className="max-h-[260px] overflow-auto">
          {selectors.length === 0 ? (
            <p className="px-3 py-3 text-sm text-slate-500">No selectors saved yet for this portal.</p>
          ) : (
            selectors.map((selector) => (
              <div key={selector.id} className="border-b border-slate-100 px-3 py-2.5 last:border-b-0">
                <p className="text-sm font-semibold text-slate-700">{selector.name}</p>
                <p className="text-xs text-slate-500">{selector.key}</p>
                <p className="mt-1 text-xs text-slate-700 break-all">{selector.selected_selector}</p>
              </div>
            ))
          )}
        </div>
      </div>
    </div>
  );
}
