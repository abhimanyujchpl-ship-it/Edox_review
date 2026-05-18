import { useMemo } from "react";

import type { BuilderPortal, CreatePortalPayload } from "../../types/builderTypes";
import { normalizeCode } from "../../utils/formatters";

type PortalFormProps = {
  value: Partial<CreatePortalPayload>;
  onChange: (next: Partial<CreatePortalPayload>) => void;
  onSubmit: () => void;
  submitting?: boolean;
  mode: "create" | "edit";
};

function boolValue(value: unknown): boolean {
  return value === true;
}

type AccessToggleKey = "login_required" | "captcha_required" | "otp_required";
type RuntimeToggleKey = "headless_default" | "is_active";

const ACCESS_TOGGLES: Array<{ key: AccessToggleKey; label: string; hint: string }> = [
  {
    key: "login_required",
    label: "Login Required",
    hint: "Enable when credentials are needed before workflow actions can run.",
  },
  {
    key: "captcha_required",
    label: "Captcha Required",
    hint: "Mark portals where manual or assisted captcha handling is expected.",
  },
  {
    key: "otp_required",
    label: "OTP Required",
    hint: "Use this when authentication requires one-time passcodes.",
  },
];

const RUNTIME_TOGGLES: Array<{ key: RuntimeToggleKey; label: string; hint: string }> = [
  {
    key: "headless_default",
    label: "Headless Default",
    hint: "Run automation without opening the browser window by default.",
  },
  {
    key: "is_active",
    label: "Portal Active",
    hint: "Inactive portals stay archived and hidden from operational selection.",
  },
];

export default function PortalForm({ value, onChange, onSubmit, submitting = false, mode }: PortalFormProps) {
  const defaults = useMemo<Partial<BuilderPortal>>(
    () => ({
      login_required: true,
      captcha_required: false,
      otp_required: false,
      default_timeout_ms: 30000,
      headless_default: true,
      is_active: true,
    }),
    []
  );

  const merged = { ...defaults, ...value };
  const fieldLabelClass = "block text-[11px] font-semibold uppercase tracking-[0.08em] text-slate-600";
  const inputClass =
    "h-11 w-full rounded-2xl border border-slate-200 bg-white px-3.5 text-sm text-slate-700 placeholder:text-slate-400 shadow-sm shadow-slate-200/60 transition focus:border-sky-400 focus:outline-none focus:ring-4 focus:ring-sky-100";
  const checkboxClass = "h-4 w-4 rounded border-slate-300 accent-sky-600";
  const sectionClass = "rounded-2xl border border-slate-200/90 bg-slate-50/80 p-4 sm:p-5";
  const sectionTitleClass = "text-xs font-semibold uppercase tracking-[0.12em] text-slate-500";

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
    >
      <div className="grid gap-4 xl:grid-cols-12">
        <div className={`${sectionClass} xl:col-span-7`}>
          <p className={sectionTitleClass}>Identity</p>
          <p className="mt-1 text-xs text-slate-500">Name the portal clearly so teams can identify it quickly.</p>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <label className="space-y-1.5">
              <span className={fieldLabelClass}>Portal Name</span>
              <input
                value={merged.name || ""}
                onChange={(event) => {
                  const nextName = event.target.value;
                  const currentNameCode = normalizeCode(String(value.name || ""));
                  const hasManualCode = Boolean(value.code) && value.code !== currentNameCode;
                  onChange({
                    ...value,
                    name: nextName,
                    // Keep syncing code with name unless user intentionally edited code.
                    code: hasManualCode ? value.code : normalizeCode(nextName),
                  });
                }}
                className={inputClass}
                placeholder="GST Filing Portal"
                required
              />
            </label>
            <label className="space-y-1.5">
              <span className={fieldLabelClass}>Portal Code</span>
              <input
                value={merged.code || ""}
                onChange={(event) => onChange({ ...value, code: normalizeCode(event.target.value) })}
                className={inputClass}
                placeholder="gst-filing-portal"
                required
              />
            </label>
          </div>

          <label className="mt-3 block space-y-1.5">
            <span className={fieldLabelClass}>Description</span>
            <textarea
              value={merged.description || ""}
              onChange={(event) => onChange({ ...value, description: event.target.value })}
              className="min-h-[120px] w-full rounded-2xl border border-slate-200 bg-white px-3.5 py-3 text-sm text-slate-700 placeholder:text-slate-400 shadow-sm shadow-slate-200/60 transition focus:border-sky-400 focus:outline-none focus:ring-4 focus:ring-sky-100"
              placeholder="Describe the portal purpose, expected use cases, and special runtime notes."
            />
          </label>
        </div>

        <div className={`${sectionClass} xl:col-span-5`}>
          <p className={sectionTitleClass}>Access Controls</p>
          <p className="mt-1 text-xs text-slate-500">
            Capture authentication requirements once so workflow authors do not have to guess.
          </p>
          <div className="mt-4 space-y-2.5">
            {ACCESS_TOGGLES.map((toggle) => {
              const checked = boolValue(merged[toggle.key]);
              return (
                <label
                  key={toggle.key}
                  className={`flex items-start gap-3 rounded-2xl border px-3.5 py-3 transition ${
                    checked
                      ? "border-sky-300 bg-sky-50/80"
                      : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={(event) =>
                      onChange({
                        ...value,
                        [toggle.key]: event.target.checked,
                      } as Partial<CreatePortalPayload>)
                    }
                    className={`${checkboxClass} mt-0.5`}
                  />
                  <span>
                    <span className="block text-sm font-semibold text-slate-700">{toggle.label}</span>
                    <span className="mt-0.5 block text-xs text-slate-500">{toggle.hint}</span>
                  </span>
                </label>
              );
            })}
          </div>
        </div>
      </div>

      <div className="grid gap-4 xl:grid-cols-12">
        <div className={`${sectionClass} xl:col-span-7`}>
          <p className={sectionTitleClass}>Endpoints</p>
          <p className="mt-1 text-xs text-slate-500">Define primary runtime URLs used during portal navigation.</p>
          <div className="mt-4 grid gap-3 md:grid-cols-2">
            <label className="space-y-1.5">
              <span className={fieldLabelClass}>Base URL</span>
              <input
                value={merged.base_url || ""}
                onChange={(event) => onChange({ ...value, base_url: event.target.value })}
                className={inputClass}
                placeholder="https://portal.example.com"
                required
              />
            </label>
            <label className="space-y-1.5">
              <span className={fieldLabelClass}>Login URL</span>
              <input
                value={merged.login_url || ""}
                onChange={(event) => onChange({ ...value, login_url: event.target.value })}
                className={inputClass}
                placeholder="https://portal.example.com/login"
              />
            </label>
          </div>
        </div>

        <div className={`${sectionClass} xl:col-span-5`}>
          <p className={sectionTitleClass}>Runtime Defaults</p>
          <p className="mt-1 text-xs text-slate-500">
            These defaults apply to new runs and can still be overridden when needed.
          </p>
          <div className="mt-4 grid gap-3">
            <label className="space-y-1.5">
              <span className={fieldLabelClass}>Default Timeout (ms)</span>
              <input
                type="number"
                min={1000}
                value={merged.default_timeout_ms ?? 30000}
                onChange={(event) => {
                  const nextValue = Number(event.target.value);
                  onChange({
                    ...value,
                    default_timeout_ms: Number.isFinite(nextValue) ? nextValue : 30000,
                  });
                }}
                className={inputClass}
              />
              <p className="text-[11px] text-slate-500">Use at least 1000 ms for stable login flows.</p>
            </label>
            <label className="space-y-1.5">
              <span className={fieldLabelClass}>Company ID</span>
              <input
                type="number"
                min={1}
                value={merged.company_id ?? ""}
                onChange={(event) =>
                  onChange({
                    ...value,
                    company_id: event.target.value ? Number(event.target.value) : null,
                  })
                }
                className={inputClass}
                placeholder="Optional"
              />
            </label>
            <div className="space-y-2.5 pt-1">
              {RUNTIME_TOGGLES.map((toggle) => {
                const checked = boolValue(merged[toggle.key]);
                return (
                  <label
                    key={toggle.key}
                    className={`flex items-start gap-3 rounded-2xl border px-3.5 py-3 transition ${
                      checked
                        ? "border-sky-300 bg-sky-50/80"
                        : "border-slate-200 bg-white hover:border-slate-300 hover:bg-slate-50/70"
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={(event) =>
                        onChange({
                          ...value,
                          [toggle.key]: event.target.checked,
                        } as Partial<CreatePortalPayload>)
                      }
                      className={`${checkboxClass} mt-0.5`}
                    />
                    <span>
                      <span className="block text-sm font-semibold text-slate-700">{toggle.label}</span>
                      <span className="mt-0.5 block text-xs text-slate-500">{toggle.hint}</span>
                    </span>
                  </label>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      <div className="flex items-center justify-end rounded-2xl border border-slate-200/90 bg-white px-4 py-3">
        <button
          type="submit"
          disabled={submitting}
          className="h-10 rounded-xl bg-slate-900 px-6 text-sm font-semibold text-white shadow-lg shadow-slate-300/50 transition hover:bg-slate-800 disabled:cursor-not-allowed disabled:opacity-60"
        >
          {submitting ? "Saving..." : mode === "create" ? "Create Portal" : "Update Portal"}
        </button>
      </div>
    </form>
  );
}
