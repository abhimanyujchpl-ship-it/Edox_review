import { FormEvent, useEffect, useState } from "react";
import { Pencil, Plus, RefreshCw, Trash2, X } from "lucide-react";

import EdoxActionMenu from "../../../components/EdoxActionMenu";
import EdoxConfirmDialog from "../../../components/EdoxConfirmDialog";
import { debtorsFollowupApi } from "../api";

type Customer = { id: number; customer_name: string };

type ExclusionRule = {
  id: number;
  rule_name: string;
  customer_id?: number | null;
  min_amount?: number | null;
  max_amount?: number | null;
  from_invoice_date?: string | null;
  to_invoice_date?: string | null;
  reason?: string | null;
  is_active: boolean;
};

type QueueExcludedRow = {
  customer_id: number;
  customer_name: string;
  total_outstanding: number;
  bill_count: number;
  highest_bucket_name?: string | null;
  exclusion_rule_names?: string[];
};

type RuleForm = {
  id: number | null;
  rule_name: string;
  customer_id: string;
  min_amount: string;
  max_amount: string;
  from_invoice_date: string;
  to_invoice_date: string;
  reason: string;
  is_active: boolean;
};

const emptyForm = (): RuleForm => ({
  id: null,
  rule_name: "",
  customer_id: "",
  min_amount: "",
  max_amount: "",
  from_invoice_date: "",
  to_invoice_date: "",
  reason: "",
  is_active: true,
});

function asNumber(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export default function DebtorsExclusionRulesPage() {
  const [rules, setRules] = useState<ExclusionRule[]>([]);
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [excludedItems, setExcludedItems] = useState<QueueExcludedRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [showModal, setShowModal] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<ExclusionRule | null>(null);
  const [form, setForm] = useState<RuleForm>(emptyForm());

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const [rulesRes, customersRes, queueRes] = await Promise.all([
        debtorsFollowupApi.listExclusionRules(),
        debtorsFollowupApi.listCustomers(),
        debtorsFollowupApi.getFollowupQueue({ include_excluded: true }),
      ]);
      setRules((rulesRes.data || []) as ExclusionRule[]);
      setCustomers((customersRes.data || []) as Customer[]);
      setExcludedItems((queueRes.data?.excluded_items || []) as QueueExcludedRow[]);
    } catch (err: any) {
      setRules([]);
      setExcludedItems([]);
      setError(err?.response?.data?.detail || "Unable to load exclusion data.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const openCreate = () => {
    setForm(emptyForm());
    setShowModal(true);
  };

  const openEdit = (rule: ExclusionRule) => {
    setForm({
      id: rule.id,
      rule_name: rule.rule_name || "",
      customer_id: rule.customer_id ? String(rule.customer_id) : "",
      min_amount: rule.min_amount != null ? String(rule.min_amount) : "",
      max_amount: rule.max_amount != null ? String(rule.max_amount) : "",
      from_invoice_date: rule.from_invoice_date || "",
      to_invoice_date: rule.to_invoice_date || "",
      reason: rule.reason || "",
      is_active: Boolean(rule.is_active),
    });
    setShowModal(true);
  };

  const onSave = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    if (!form.rule_name.trim()) {
      setError("Rule name is required.");
      return;
    }
    if (form.min_amount && form.max_amount && asNumber(form.min_amount) > asNumber(form.max_amount)) {
      setError("Minimum amount cannot be greater than maximum amount.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const payload = {
        rule_name: form.rule_name.trim(),
        customer_id: form.customer_id ? Number(form.customer_id) : null,
        min_amount: form.min_amount ? Number(form.min_amount) : null,
        max_amount: form.max_amount ? Number(form.max_amount) : null,
        from_invoice_date: form.from_invoice_date || null,
        to_invoice_date: form.to_invoice_date || null,
        reason: form.reason.trim() || null,
        is_active: Boolean(form.is_active),
      };
      if (form.id) {
        await debtorsFollowupApi.updateExclusionRule(form.id, payload);
      } else {
        await debtorsFollowupApi.createExclusionRule(payload);
      }
      setShowModal(false);
      setForm(emptyForm());
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Unable to save exclusion rule.");
    } finally {
      setSaving(false);
    }
  };

  const onDelete = async (rule: ExclusionRule) => {
    setDeleteTarget(rule);
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await debtorsFollowupApi.deleteExclusionRule(deleteTarget.id);
      setDeleteTarget(null);
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Unable to delete exclusion rule.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Exclusion Rules</h1>
          <p className="text-xs text-slate-500">Exclude customers/invoices from follow-up queue based on configurable criteria.</p>
        </div>
        <div className="flex items-center gap-2">
          <button onClick={load} className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50 inline-flex items-center gap-1.5">
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button onClick={openCreate} className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs hover:bg-slate-800 inline-flex items-center gap-1.5">
            <Plus className="w-3.5 h-3.5" />
            New Rule
          </button>
        </div>
      </div>

      {error ? <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div> : null}

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 text-xs font-semibold text-slate-700">Configured Rules</div>
        {loading ? (
          <div className="py-8 text-center text-xs text-slate-500">Loading exclusion rules...</div>
        ) : rules.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400">No exclusion rules created.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-500">
                  <th className="text-left px-3 py-2 font-semibold">Rule</th>
                  <th className="text-left px-3 py-2 font-semibold">Customer</th>
                  <th className="text-left px-3 py-2 font-semibold">Amount Range</th>
                  <th className="text-left px-3 py-2 font-semibold">Invoice Date Range</th>
                  <th className="text-left px-3 py-2 font-semibold">Reason</th>
                  <th className="text-left px-3 py-2 font-semibold">Status</th>
                  <th className="text-right px-3 py-2 font-semibold w-24">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rules.map((rule) => (
                  <tr key={rule.id} className="border-b border-slate-50 hover:bg-slate-50/60">
                    <td className="px-3 py-2 text-slate-800 font-medium">{rule.rule_name}</td>
                    <td className="px-3 py-2 text-slate-600">
                      {rule.customer_id ? customers.find((item) => item.id === rule.customer_id)?.customer_name || `#${rule.customer_id}` : "All customers"}
                    </td>
                    <td className="px-3 py-2 text-slate-600">
                      {rule.min_amount != null || rule.max_amount != null ? `${rule.min_amount ?? "-"} to ${rule.max_amount ?? "-"}` : "Any"}
                    </td>
                    <td className="px-3 py-2 text-slate-600">
                      {rule.from_invoice_date || rule.to_invoice_date ? `${rule.from_invoice_date || "-"} to ${rule.to_invoice_date || "-"}` : "Any"}
                    </td>
                    <td className="px-3 py-2 text-slate-600">{rule.reason || "-"}</td>
                    <td className="px-3 py-2">
                      <span className={`inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold ${rule.is_active ? "bg-emerald-50 text-emerald-700" : "bg-slate-100 text-slate-700"}`}>
                        {rule.is_active ? "Active" : "Inactive"}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <EdoxActionMenu
                        actions={[
                          { key: "edit", label: "Edit", icon: <Pencil className="h-4 w-4" />, onClick: () => openEdit(rule) },
                          { key: "delete", label: "Delete", icon: <Trash2 className="h-4 w-4" />, variant: "danger", onClick: () => void onDelete(rule) },
                        ]}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 text-xs font-semibold text-slate-700">Exclusion List (Current Queue)</div>
        {excludedItems.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400">No excluded customers in current follow-up queue.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-500">
                  <th className="text-left px-3 py-2 font-semibold">Customer</th>
                  <th className="text-left px-3 py-2 font-semibold">Outstanding</th>
                  <th className="text-left px-3 py-2 font-semibold">Bills</th>
                  <th className="text-left px-3 py-2 font-semibold">Aging Bucket</th>
                  <th className="text-left px-3 py-2 font-semibold">Matched Rules</th>
                </tr>
              </thead>
              <tbody>
                {excludedItems.map((item) => (
                  <tr key={item.customer_id} className="border-b border-slate-50">
                    <td className="px-3 py-2 text-slate-700">{item.customer_name}</td>
                    <td className="px-3 py-2 text-slate-700">{asNumber(item.total_outstanding).toLocaleString()}</td>
                    <td className="px-3 py-2 text-slate-600">{asNumber(item.bill_count).toLocaleString()}</td>
                    <td className="px-3 py-2 text-slate-600">{item.highest_bucket_name || "Unbucketed"}</td>
                    <td className="px-3 py-2 text-slate-600">{(item.exclusion_rule_names || []).join(", ") || "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showModal ? (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl bg-white rounded-2xl border border-slate-200 shadow-2xl max-h-[90vh] flex flex-col">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <p className="text-sm font-semibold text-slate-900">{form.id ? "Edit Exclusion Rule" : "New Exclusion Rule"}</p>
              <button onClick={() => setShowModal(false)} className="p-1.5 rounded-lg hover:bg-slate-100">
                <X className="w-4 h-4 text-slate-500" />
              </button>
            </div>
            <form onSubmit={onSave} className="p-4 overflow-y-auto">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <label className="text-[11px] font-semibold text-slate-600">
                  Rule Name *
                  <input
                    value={form.rule_name}
                    onChange={(event) => setForm((prev) => ({ ...prev, rule_name: event.target.value }))}
                    className={inputClass}
                    required
                  />
                </label>
                <label className="text-[11px] font-semibold text-slate-600">
                  Customer (Optional)
                  <select
                    value={form.customer_id}
                    onChange={(event) => setForm((prev) => ({ ...prev, customer_id: event.target.value }))}
                    className={inputClass}
                  >
                    <option value="">All Customers</option>
                    {customers.map((item) => (
                      <option key={item.id} value={item.id}>
                        {item.customer_name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="text-[11px] font-semibold text-slate-600">
                  Min Amount
                  <input
                    type="number"
                    step="0.01"
                    value={form.min_amount}
                    onChange={(event) => setForm((prev) => ({ ...prev, min_amount: event.target.value }))}
                    className={inputClass}
                  />
                </label>
                <label className="text-[11px] font-semibold text-slate-600">
                  Max Amount
                  <input
                    type="number"
                    step="0.01"
                    value={form.max_amount}
                    onChange={(event) => setForm((prev) => ({ ...prev, max_amount: event.target.value }))}
                    className={inputClass}
                  />
                </label>
                <label className="text-[11px] font-semibold text-slate-600">
                  From Invoice Date
                  <input
                    type="date"
                    value={form.from_invoice_date}
                    onChange={(event) => setForm((prev) => ({ ...prev, from_invoice_date: event.target.value }))}
                    className={inputClass}
                  />
                </label>
                <label className="text-[11px] font-semibold text-slate-600">
                  To Invoice Date
                  <input
                    type="date"
                    value={form.to_invoice_date}
                    onChange={(event) => setForm((prev) => ({ ...prev, to_invoice_date: event.target.value }))}
                    className={inputClass}
                  />
                </label>
                <label className="sm:col-span-2 text-[11px] font-semibold text-slate-600">
                  Reason
                  <textarea
                    value={form.reason}
                    onChange={(event) => setForm((prev) => ({ ...prev, reason: event.target.value }))}
                    className={`${inputClass} h-20 py-2`}
                  />
                </label>
                <label className="sm:col-span-2 text-xs text-slate-700 inline-flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={form.is_active}
                    onChange={(event) => setForm((prev) => ({ ...prev, is_active: event.target.checked }))}
                  />
                  Rule is active
                </label>
              </div>
              <div className="pt-4 border-t border-slate-100 mt-4 sticky bottom-0 bg-white">
                <div className="flex items-center justify-end gap-2">
                  <button type="button" onClick={() => setShowModal(false)} className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50">
                    Cancel
                  </button>
                  <button type="submit" disabled={saving} className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs hover:bg-slate-800 disabled:opacity-60">
                    {saving ? "Saving..." : "Save Rule"}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      ) : null}
      <EdoxConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Exclusion Rule"
        message={`Delete exclusion rule "${deleteTarget?.rule_name || "this rule"}"? Excluded queue items may reappear if no other rule matches.`}
        confirmLabel="Delete"
        variant="danger"
        busy={saving}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

const inputClass =
  "w-full h-10 mt-1 px-3 rounded-xl border border-slate-200 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-primary-500/40";
