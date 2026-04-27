import { useEffect, useMemo, useState } from "react";

import { useToast } from "../../../contexts/ToastContext";
import api from "../../../lib/api";

type PersonMaster = {
  id: string;
  name: string;
  isSystem: boolean;
  isActive: boolean;
};

type Deductor = {
  id: string;
  personMasterId: string;
  tan: string;
  pan: string | null;
  gstin: string | null;
  name: string;
  nameAsPerDepartment: string | null;
  address: string | null;
  city: string | null;
  state: string | null;
  pinCode: string | null;
  phoneNumber: string | null;
  email: string | null;
};

type DeductorForm = {
  personMasterId: string;
  tan: string;
  pan: string;
  gstin: string;
  name: string;
  nameAsPerDepartment: string;
  address: string;
  city: string;
  state: string;
  pinCode: string;
  phoneNumber: string;
  email: string;
};

const EMPTY_FORM: DeductorForm = {
  personMasterId: "",
  tan: "",
  pan: "",
  gstin: "",
  name: "",
  nameAsPerDepartment: "",
  address: "",
  city: "",
  state: "",
  pinCode: "",
  phoneNumber: "",
  email: "",
};

function toErrorMessage(error: unknown): string {
  const detail = (error as { response?: { data?: { detail?: string; message?: string } } })?.response?.data;
  return detail?.detail || detail?.message || "Request failed.";
}

function toForm(deductor: Deductor | null, persons: PersonMaster[]): DeductorForm {
  if (!deductor) {
    return { ...EMPTY_FORM, personMasterId: persons[0]?.id || "" };
  }
  return {
    personMasterId: deductor.personMasterId || persons[0]?.id || "",
    tan: deductor.tan || "",
    pan: deductor.pan || "",
    gstin: deductor.gstin || "",
    name: deductor.name || "",
    nameAsPerDepartment: deductor.nameAsPerDepartment || "",
    address: deductor.address || "",
    city: deductor.city || "",
    state: deductor.state || "",
    pinCode: deductor.pinCode || "",
    phoneNumber: deductor.phoneNumber || "",
    email: deductor.email || "",
  };
}

export default function MasterDataPage() {
  const toast = useToast();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [persons, setPersons] = useState<PersonMaster[]>([]);
  const [originalDeductor, setOriginalDeductor] = useState<Deductor | null>(null);
  const [form, setForm] = useState<DeductorForm>(EMPTY_FORM);

  const canSave = useMemo(
    () => !!form.personMasterId && !!form.tan.trim() && !!form.name.trim(),
    [form.personMasterId, form.tan, form.name]
  );

  async function loadMasterData() {
    setLoading(true);
    setError("");
    try {
      const [personsRes, deductorRes] = await Promise.all([
        api.get<{ persons: PersonMaster[] }>("/compliance/tds/master/persons"),
        api.get<{ deductor: Deductor | null }>("/compliance/tds/master/deductor"),
      ]);
      const nextPersons = personsRes.data?.persons || [];
      const nextDeductor = deductorRes.data?.deductor || null;
      setPersons(nextPersons);
      setOriginalDeductor(nextDeductor);
      setForm(toForm(nextDeductor, nextPersons));
    } catch (err: unknown) {
      setError(toErrorMessage(err));
      setPersons([]);
      setOriginalDeductor(null);
      setForm(EMPTY_FORM);
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadMasterData();
  }, []);

  async function saveMaster() {
    if (!canSave || saving) return;
    setSaving(true);
    try {
      const payload = {
        personMasterId: form.personMasterId,
        tan: form.tan.trim().toUpperCase(),
        pan: form.pan.trim() || undefined,
        gstin: form.gstin.trim() || undefined,
        name: form.name.trim(),
        nameAsPerDepartment: form.nameAsPerDepartment.trim() || undefined,
        address: form.address.trim() || undefined,
        city: form.city.trim() || undefined,
        state: form.state.trim() || undefined,
        pinCode: form.pinCode.trim() || undefined,
        phoneNumber: form.phoneNumber.trim() || undefined,
        email: form.email.trim() || undefined,
      };
      await api.put("/compliance/tds/master/deductor", payload);
      toast.success("Deductor master saved.");
      await loadMasterData();
    } catch (err: unknown) {
      toast.error(toErrorMessage(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4 max-w-6xl">
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h1 className="text-xl font-bold text-slate-900">Master Data</h1>
        <p className="text-sm text-slate-600 mt-1">Deductor profile and base master details for TDS processing.</p>
      </div>

      {error && (
        <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700">
          {error}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          <div>
            <label className="block text-[11px] font-medium text-slate-500 mb-1">Deductor Type</label>
            <select
              value={form.personMasterId}
              onChange={(event) => setForm((prev) => ({ ...prev, personMasterId: event.target.value }))}
              className="w-full h-9 rounded-lg border border-slate-200 px-3 text-sm"
              disabled={loading || persons.length === 0}
            >
              {persons.length === 0 ? (
                <option value="">{loading ? "Loading..." : "No master types"}</option>
              ) : (
                persons.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name}
                  </option>
                ))
              )}
            </select>
          </div>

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
          <Field
            label="Name As Per Department"
            value={form.nameAsPerDepartment}
            onChange={(value) => setForm((prev) => ({ ...prev, nameAsPerDepartment: value }))}
          />
          <Field
            label="City"
            value={form.city}
            onChange={(value) => setForm((prev) => ({ ...prev, city: value }))}
          />
          <Field
            label="State"
            value={form.state}
            onChange={(value) => setForm((prev) => ({ ...prev, state: value }))}
          />
          <Field
            label="Pin Code"
            value={form.pinCode}
            onChange={(value) => setForm((prev) => ({ ...prev, pinCode: value }))}
          />
          <Field
            label="Phone Number"
            value={form.phoneNumber}
            onChange={(value) => setForm((prev) => ({ ...prev, phoneNumber: value }))}
          />
          <Field
            label="Email"
            value={form.email}
            onChange={(value) => setForm((prev) => ({ ...prev, email: value }))}
          />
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
            onClick={saveMaster}
            disabled={!canSave || saving || loading}
            className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 transition disabled:opacity-60 disabled:cursor-not-allowed"
          >
            {saving ? "Saving..." : "Save Master"}
          </button>
          <button
            onClick={() => setForm(toForm(originalDeductor, persons))}
            disabled={loading}
            className="h-9 px-4 rounded-lg border border-slate-200 text-sm font-medium text-slate-700 hover:bg-slate-50 transition disabled:opacity-60"
          >
            Reset
          </button>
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
