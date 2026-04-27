import { useState } from "react";

type DeductorForm = {
  tan: string;
  pan: string;
  gstin: string;
  name: string;
  deductorType: string;
  address: string;
};

const DEFAULT_FORM: DeductorForm = {
  tan: "",
  pan: "",
  gstin: "",
  name: "",
  deductorType: "Company",
  address: "",
};

export default function MasterDataPage() {
  const [form, setForm] = useState<DeductorForm>(DEFAULT_FORM);
  const [saved, setSaved] = useState(false);

  return (
    <div className="space-y-4 max-w-6xl">
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h1 className="text-xl font-bold text-slate-900">Master Data</h1>
        <p className="text-sm text-slate-600 mt-1">Deductor profile and base master details for TDS processing.</p>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <Field
            label="TAN"
            value={form.tan}
            onChange={(value) => setForm((prev) => ({ ...prev, tan: value.toUpperCase() }))}
            placeholder="ABCDE12345"
          />
          <Field
            label="PAN"
            value={form.pan}
            onChange={(value) => setForm((prev) => ({ ...prev, pan: value.toUpperCase() }))}
            placeholder="ABCDE1234F"
          />
          <Field
            label="GSTIN"
            value={form.gstin}
            onChange={(value) => setForm((prev) => ({ ...prev, gstin: value.toUpperCase() }))}
            placeholder="29ABCDE1234F1Z5"
          />
          <Field
            label="Deductor Name"
            value={form.name}
            onChange={(value) => setForm((prev) => ({ ...prev, name: value }))}
            placeholder="Entity legal name"
          />
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Deductor Type</label>
            <select
              value={form.deductorType}
              onChange={(event) => setForm((prev) => ({ ...prev, deductorType: event.target.value }))}
              className="w-full h-9 rounded-lg border border-slate-200 px-3 text-sm"
            >
              {["Company", "Individual/HUF", "Firm", "Trust", "LLP"].map((item) => (
                <option key={item} value={item}>
                  {item}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="block text-[11px] font-medium text-slate-500 mb-1">Address</label>
          <textarea
            value={form.address}
            onChange={(event) => setForm((prev) => ({ ...prev, address: event.target.value }))}
            rows={3}
            className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm"
            placeholder="Registered address"
          />
        </div>

        <div className="flex items-center gap-2">
          <button
            onClick={() => setSaved(true)}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 transition"
          >
            Save Master
          </button>
          <button
            onClick={() => {
              setForm(DEFAULT_FORM);
              setSaved(false);
            }}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 transition"
          >
            Reset
          </button>
          {saved && <span className="text-xs text-emerald-700">Master details saved locally (API integration pending).</span>}
        </div>
      </div>
    </div>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <div>
      <label className="block text-[11px] font-medium text-slate-500 mb-1">{label}</label>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="w-full h-9 rounded-lg border border-slate-200 px-3 text-sm"
        placeholder={placeholder}
      />
    </div>
  );
}

