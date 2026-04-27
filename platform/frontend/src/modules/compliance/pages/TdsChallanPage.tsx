import { useEffect, useMemo, useState } from "react";

import { useToast } from "../../../contexts/ToastContext";
import api from "../../../lib/api";
import { formatInr, fyDefaults, toErrorMessage } from "../lib/tdsHelpers";

type Challan = {
  id: string;
  challanNo: string;
  challanDate: string | null;
  section: string | null;
  taxDeposited: string | number;
  totalAmount: string | number;
  bsrCode: string | null;
  verificationResult: string | null;
};

type PortalHistory = {
  id: string;
  cin: string | null;
  bankReferenceNumber: string | null;
  paymentType: string | null;
  amount: string | number | null;
  paymentDateTime: string | null;
};

type ChallanForm = {
  challanNo: string;
  challanDate: string;
  section: string;
  taxDeposited: string;
  totalAmount: string;
  bsrCode: string;
};

const EMPTY_FORM: ChallanForm = {
  challanNo: "",
  challanDate: "",
  section: "",
  taxDeposited: "",
  totalAmount: "",
  bsrCode: "",
};

export default function TdsChallanPage() {
  const toast = useToast();
  const defaults = useMemo(() => fyDefaults(new Date()), []);
  const [financialYear, setFinancialYear] = useState(defaults.financialYear);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [challans, setChallans] = useState<Challan[]>([]);
  const [portalRows, setPortalRows] = useState<PortalHistory[]>([]);
  const [form, setForm] = useState<ChallanForm>(EMPTY_FORM);

  async function loadChallans() {
    setLoading(true);
    setError("");
    try {
      const response = await api.get<{ challans: Challan[] }>("/compliance/tds/challans", {
        params: { page: 1, limit: 25 },
      });
      setChallans(response.data?.challans || []);
    } catch (err: unknown) {
      setChallans([]);
      setError(toErrorMessage(err, "Failed to load challans."));
    } finally {
      setLoading(false);
    }
  }

  async function loadPortalHistory() {
    try {
      const response = await api.get<{ rows: PortalHistory[] }>("/compliance/tds/challans/portal/payment-history", {
        params: { financialYear },
      });
      setPortalRows(response.data?.rows || []);
    } catch (err: unknown) {
      setPortalRows([]);
      toast.error(toErrorMessage(err, "Failed to load portal history."));
    }
  }

  useEffect(() => {
    loadChallans();
    loadPortalHistory();
  }, [financialYear]);

  async function createChallan() {
    if (saving) return;
    if (!form.challanNo.trim() || !form.taxDeposited || !form.totalAmount) {
      toast.error("Challan no, tax deposited, and total amount are required.");
      return;
    }
    setSaving(true);
    try {
      await api.post("/compliance/tds/challans", {
        challanNo: form.challanNo.trim(),
        challanDate: form.challanDate || undefined,
        section: form.section.trim() || undefined,
        taxDeposited: Number(form.taxDeposited),
        totalAmount: Number(form.totalAmount),
        bsrCode: form.bsrCode.trim() || undefined,
      });
      toast.success("Challan created.");
      setForm(EMPTY_FORM);
      await loadChallans();
    } catch (err: unknown) {
      toast.error(toErrorMessage(err, "Failed to create challan."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-4 max-w-7xl">
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h1 className="text-xl font-bold text-slate-900">Challan</h1>
        <p className="text-sm text-slate-600 mt-1">Manage challans and monitor portal payment history.</p>
      </div>

      {error && <div className="bg-red-50 border border-red-200 rounded-lg px-3 py-2 text-xs text-red-700">{error}</div>}

      <section className="bg-white border border-slate-200 rounded-xl p-4 space-y-3">
        <h2 className="text-sm font-semibold text-slate-900">Create Challan</h2>
        <div className="grid md:grid-cols-3 lg:grid-cols-6 gap-2">
          <input value={form.challanNo} onChange={(e) => setForm((p) => ({ ...p, challanNo: e.target.value }))} placeholder="Challan No" className="h-9 px-3 rounded-lg border border-slate-200 text-sm" />
          <input type="date" value={form.challanDate} onChange={(e) => setForm((p) => ({ ...p, challanDate: e.target.value }))} className="h-9 px-3 rounded-lg border border-slate-200 text-sm" />
          <input value={form.section} onChange={(e) => setForm((p) => ({ ...p, section: e.target.value }))} placeholder="Section" className="h-9 px-3 rounded-lg border border-slate-200 text-sm" />
          <input value={form.taxDeposited} onChange={(e) => setForm((p) => ({ ...p, taxDeposited: e.target.value }))} placeholder="Tax Deposited" className="h-9 px-3 rounded-lg border border-slate-200 text-sm" />
          <input value={form.totalAmount} onChange={(e) => setForm((p) => ({ ...p, totalAmount: e.target.value }))} placeholder="Total Amount" className="h-9 px-3 rounded-lg border border-slate-200 text-sm" />
          <input value={form.bsrCode} onChange={(e) => setForm((p) => ({ ...p, bsrCode: e.target.value }))} placeholder="BSR Code" className="h-9 px-3 rounded-lg border border-slate-200 text-sm" />
        </div>
        <button onClick={createChallan} disabled={saving} className="h-9 px-4 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 disabled:opacity-60">
          {saving ? "Saving..." : "Create Challan"}
        </button>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 text-sm font-semibold text-slate-900">Challan List</div>
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="text-left px-4 py-2.5 font-semibold">No</th>
              <th className="text-left px-4 py-2.5 font-semibold">Date</th>
              <th className="text-left px-4 py-2.5 font-semibold">Section</th>
              <th className="text-right px-4 py-2.5 font-semibold">Tax</th>
              <th className="text-right px-4 py-2.5 font-semibold">Total</th>
              <th className="text-left px-4 py-2.5 font-semibold">Verification</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-400">Loading challans...</td></tr>
            ) : challans.length === 0 ? (
              <tr><td colSpan={6} className="px-4 py-10 text-center text-slate-400">No challans found.</td></tr>
            ) : (
              challans.map((item) => (
                <tr key={item.id} className="border-t border-slate-100">
                  <td className="px-4 py-2.5 text-slate-800">{item.challanNo}</td>
                  <td className="px-4 py-2.5 text-slate-700">{item.challanDate ? new Date(item.challanDate).toLocaleDateString("en-IN") : "-"}</td>
                  <td className="px-4 py-2.5 text-slate-700">{item.section || "-"}</td>
                  <td className="px-4 py-2.5 text-right text-slate-700">{formatInr(Number(item.taxDeposited || 0))}</td>
                  <td className="px-4 py-2.5 text-right text-slate-700">{formatInr(Number(item.totalAmount || 0))}</td>
                  <td className="px-4 py-2.5 text-slate-600">{item.verificationResult || "-"}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>

      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-end justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-slate-900">Portal Payment History</p>
            <p className="text-xs text-slate-500">Financial year level challan history snapshot from sidecar DB.</p>
          </div>
          <div>
            <label className="block text-[11px] text-slate-500 mb-1">Financial Year</label>
            <input value={financialYear} onChange={(e) => setFinancialYear(e.target.value)} className="h-9 px-3 rounded-lg border border-slate-200 text-sm" />
          </div>
        </div>
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="text-left px-4 py-2.5 font-semibold">CIN</th>
              <th className="text-left px-4 py-2.5 font-semibold">Bank Ref</th>
              <th className="text-left px-4 py-2.5 font-semibold">Payment Type</th>
              <th className="text-right px-4 py-2.5 font-semibold">Amount</th>
              <th className="text-left px-4 py-2.5 font-semibold">Payment Date</th>
            </tr>
          </thead>
          <tbody>
            {portalRows.length === 0 ? (
              <tr><td colSpan={5} className="px-4 py-10 text-center text-slate-400">No portal rows for selected FY.</td></tr>
            ) : (
              portalRows.slice(0, 20).map((row) => (
                <tr key={row.id} className="border-t border-slate-100">
                  <td className="px-4 py-2.5 text-slate-700">{row.cin || "-"}</td>
                  <td className="px-4 py-2.5 text-slate-700">{row.bankReferenceNumber || "-"}</td>
                  <td className="px-4 py-2.5 text-slate-700">{row.paymentType || "-"}</td>
                  <td className="px-4 py-2.5 text-right text-slate-700">{formatInr(Number(row.amount || 0))}</td>
                  <td className="px-4 py-2.5 text-slate-700">{row.paymentDateTime ? new Date(row.paymentDateTime).toLocaleString("en-IN") : "-"}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </section>
    </div>
  );
}

