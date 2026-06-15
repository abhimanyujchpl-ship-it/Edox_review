import { FormEvent, type ReactNode, useEffect, useMemo, useState } from "react";
import { Pencil, Plus, RefreshCw, Trash2, X } from "lucide-react";

import EdoxActionMenu from "../../../components/EdoxActionMenu";
import EdoxConfirmDialog from "../../../components/EdoxConfirmDialog";
import { debtorsFollowupApi } from "../api";

type SettingsPayload = {
  aging_base: "invoice_date" | "due_date";
  no_response_escalation_count: number;
  default_dispute_next_days: number;
};

type AgingBucket = {
  id: number;
  bucket_name: string;
  min_days: number;
  max_days?: number | null;
  display_order: number;
};

type Category = {
  id: number;
  category_key: string;
  category_name: string;
  description?: string | null;
  default_next_followup_days?: number | null;
  escalation_flag: boolean;
  color_code?: string | null;
  status: "active" | "inactive";
};

type Holiday = {
  id: number;
  holiday_date: string;
  holiday_name: string;
  description?: string | null;
};

type BucketForm = {
  id: number | null;
  bucket_name: string;
  min_days: string;
  max_days: string;
  display_order: string;
};

type CategoryForm = {
  id: number | null;
  category_key: string;
  category_name: string;
  description: string;
  default_next_followup_days: string;
  escalation_flag: boolean;
  color_code: string;
  status: "active" | "inactive";
};

type HolidayForm = {
  id: number | null;
  holiday_date: string;
  holiday_name: string;
  description: string;
};

const emptyBucket = (): BucketForm => ({
  id: null,
  bucket_name: "",
  min_days: "0",
  max_days: "",
  display_order: "1",
});

const emptyCategory = (): CategoryForm => ({
  id: null,
  category_key: "",
  category_name: "",
  description: "",
  default_next_followup_days: "",
  escalation_flag: false,
  color_code: "#64748b",
  status: "active",
});

const emptyHoliday = (): HolidayForm => ({
  id: null,
  holiday_date: "",
  holiday_name: "",
  description: "",
});

export default function DebtorsSettingsPage() {
  const [settings, setSettings] = useState<SettingsPayload>({
    aging_base: "due_date",
    no_response_escalation_count: 3,
    default_dispute_next_days: 7,
  });
  const [buckets, setBuckets] = useState<AgingBucket[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const [showBucketModal, setShowBucketModal] = useState(false);
  const [showCategoryModal, setShowCategoryModal] = useState(false);
  const [showHolidayModal, setShowHolidayModal] = useState(false);
  const [bucketForm, setBucketForm] = useState<BucketForm>(emptyBucket());
  const [categoryForm, setCategoryForm] = useState<CategoryForm>(emptyCategory());
  const [holidayForm, setHolidayForm] = useState<HolidayForm>(emptyHoliday());
  const [deleteTarget, setDeleteTarget] = useState<
    | { type: "bucket"; id: number; label: string }
    | { type: "category"; id: number; label: string }
    | { type: "holiday"; id: number; label: string }
    | null
  >(null);

  const sortedBuckets = useMemo(
    () => [...buckets].sort((a, b) => Number(a.display_order) - Number(b.display_order)),
    [buckets]
  );

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const [settingsRes, holidaysRes] = await Promise.all([debtorsFollowupApi.getSettings(), debtorsFollowupApi.listHolidays()]);
      setSettings((settingsRes.data?.settings || {}) as SettingsPayload);
      setBuckets((settingsRes.data?.aging_buckets || []) as AgingBucket[]);
      setCategories((settingsRes.data?.categories || []) as Category[]);
      setHolidays((holidaysRes.data || []) as Holiday[]);
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Unable to load module settings.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const saveSettings = async () => {
    setSaving(true);
    setError("");
    try {
      await debtorsFollowupApi.updateSettings(settings);
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Unable to update settings.");
    } finally {
      setSaving(false);
    }
  };

  const saveBucket = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const payload = {
        bucket_name: bucketForm.bucket_name.trim(),
        min_days: Number(bucketForm.min_days),
        max_days: bucketForm.max_days ? Number(bucketForm.max_days) : null,
        display_order: Number(bucketForm.display_order),
      };
      if (bucketForm.id) {
        await debtorsFollowupApi.updateAgingBucket(bucketForm.id, payload);
      } else {
        await debtorsFollowupApi.createAgingBucket(payload);
      }
      setShowBucketModal(false);
      setBucketForm(emptyBucket());
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Unable to save aging bucket.");
    } finally {
      setSaving(false);
    }
  };

  const saveCategory = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const payload = {
        category_key: categoryForm.category_key.trim().toUpperCase(),
        category_name: categoryForm.category_name.trim(),
        description: categoryForm.description.trim() || null,
        default_next_followup_days: categoryForm.default_next_followup_days ? Number(categoryForm.default_next_followup_days) : null,
        escalation_flag: Boolean(categoryForm.escalation_flag),
        color_code: categoryForm.color_code.trim() || null,
        status: categoryForm.status,
      };
      if (categoryForm.id) {
        await debtorsFollowupApi.updateCategory(categoryForm.id, payload);
      } else {
        await debtorsFollowupApi.createCategory(payload);
      }
      setShowCategoryModal(false);
      setCategoryForm(emptyCategory());
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Unable to save follow-up category.");
    } finally {
      setSaving(false);
    }
  };

  const saveHoliday = async (event: FormEvent) => {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      const payload = {
        holiday_date: holidayForm.holiday_date,
        holiday_name: holidayForm.holiday_name.trim(),
        description: holidayForm.description.trim() || null,
      };
      if (holidayForm.id) {
        await debtorsFollowupApi.updateHoliday(holidayForm.id, payload);
      } else {
        await debtorsFollowupApi.createHoliday(payload);
      }
      setShowHolidayModal(false);
      setHolidayForm(emptyHoliday());
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Unable to save holiday.");
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      if (deleteTarget.type === "bucket") await debtorsFollowupApi.deleteAgingBucket(deleteTarget.id);
      if (deleteTarget.type === "category") await debtorsFollowupApi.deleteCategory(deleteTarget.id);
      if (deleteTarget.type === "holiday") await debtorsFollowupApi.deleteHoliday(deleteTarget.id);
      setDeleteTarget(null);
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.detail || `Unable to delete ${deleteTarget.type}.`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Debtors Follow-up Settings</h1>
          <p className="text-xs text-slate-500">Manage aging logic, category rules, bucket master, and holidays.</p>
        </div>
        <button onClick={load} className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50 inline-flex items-center gap-1.5">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {error ? <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div> : null}

      <div className="bg-white border border-slate-200 rounded-2xl p-4">
        <p className="text-xs font-semibold text-slate-700 mb-2">Core Settings</p>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          <label className="text-xs text-slate-600">
            Aging Base
            <select
              value={settings.aging_base}
              onChange={(event) => setSettings((prev) => ({ ...prev, aging_base: event.target.value as "invoice_date" | "due_date" }))}
              className={inputClass}
            >
              <option value="invoice_date">Invoice Date</option>
              <option value="due_date">Due Date</option>
            </select>
          </label>
          <label className="text-xs text-slate-600">
            No Response Escalation Count
            <input
              type="number"
              min={1}
              value={settings.no_response_escalation_count || 1}
              onChange={(event) =>
                setSettings((prev) => ({ ...prev, no_response_escalation_count: Math.max(Number(event.target.value || 1), 1) }))
              }
              className={inputClass}
            />
          </label>
          <label className="text-xs text-slate-600">
            Default Dispute Next Follow-up (Days)
            <input
              type="number"
              min={1}
              value={settings.default_dispute_next_days || 1}
              onChange={(event) =>
                setSettings((prev) => ({ ...prev, default_dispute_next_days: Math.max(Number(event.target.value || 1), 1) }))
              }
              className={inputClass}
            />
          </label>
        </div>
        <div className="pt-3">
          <button
            onClick={saveSettings}
            disabled={saving}
            className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs hover:bg-slate-800 disabled:opacity-60"
          >
            {saving ? "Saving..." : "Save Settings"}
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
            <p className="text-xs font-semibold text-slate-700">Aging Buckets</p>
            <button
              onClick={() => {
                setBucketForm(emptyBucket());
                setShowBucketModal(true);
              }}
              className="h-7 px-2 rounded-md bg-slate-900 text-white text-[11px] inline-flex items-center gap-1"
            >
              <Plus className="w-3 h-3" />
              Add
            </button>
          </div>
          {loading ? (
            <div className="py-8 text-center text-xs text-slate-500">Loading buckets...</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 text-slate-500">
                    <th className="text-left px-3 py-2 font-semibold">Bucket</th>
                    <th className="text-left px-3 py-2 font-semibold">Range</th>
                    <th className="text-left px-3 py-2 font-semibold">Order</th>
                    <th className="text-right px-3 py-2 font-semibold w-24">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {sortedBuckets.map((bucket) => (
                    <tr key={bucket.id} className="border-b border-slate-50">
                      <td className="px-3 py-2 text-slate-700">{bucket.bucket_name}</td>
                      <td className="px-3 py-2 text-slate-600">
                        {bucket.min_days} - {bucket.max_days == null ? "Open" : bucket.max_days}
                      </td>
                      <td className="px-3 py-2 text-slate-600">{bucket.display_order}</td>
                      <td className="px-3 py-2 text-right">
                        <EdoxActionMenu
                          actions={[
                            {
                              key: "edit",
                              label: "Edit",
                              icon: <Pencil className="h-4 w-4" />,
                              onClick: () => {
                                setBucketForm({
                                  id: bucket.id,
                                  bucket_name: bucket.bucket_name,
                                  min_days: String(bucket.min_days),
                                  max_days: bucket.max_days == null ? "" : String(bucket.max_days),
                                  display_order: String(bucket.display_order),
                                });
                                setShowBucketModal(true);
                              },
                            },
                            {
                              key: "delete",
                              label: "Delete",
                              icon: <Trash2 className="h-4 w-4" />,
                              variant: "danger",
                              onClick: () => setDeleteTarget({ type: "bucket", id: bucket.id, label: bucket.bucket_name }),
                            },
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
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
            <p className="text-xs font-semibold text-slate-700">Holidays</p>
            <button
              onClick={() => {
                setHolidayForm(emptyHoliday());
                setShowHolidayModal(true);
              }}
              className="h-7 px-2 rounded-md bg-slate-900 text-white text-[11px] inline-flex items-center gap-1"
            >
              <Plus className="w-3 h-3" />
              Add
            </button>
          </div>
          {loading ? (
            <div className="py-8 text-center text-xs text-slate-500">Loading holidays...</div>
          ) : holidays.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">No holidays configured.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 text-slate-500">
                    <th className="text-left px-3 py-2 font-semibold">Date</th>
                    <th className="text-left px-3 py-2 font-semibold">Holiday</th>
                    <th className="text-left px-3 py-2 font-semibold">Description</th>
                    <th className="text-right px-3 py-2 font-semibold w-24">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {holidays.map((holiday) => (
                    <tr key={holiday.id} className="border-b border-slate-50">
                      <td className="px-3 py-2 text-slate-700">{holiday.holiday_date}</td>
                      <td className="px-3 py-2 text-slate-700">{holiday.holiday_name}</td>
                      <td className="px-3 py-2 text-slate-600">{holiday.description || "-"}</td>
                      <td className="px-3 py-2 text-right">
                        <EdoxActionMenu
                          actions={[
                            {
                              key: "edit",
                              label: "Edit",
                              icon: <Pencil className="h-4 w-4" />,
                              onClick: () => {
                                setHolidayForm({
                                  id: holiday.id,
                                  holiday_date: holiday.holiday_date,
                                  holiday_name: holiday.holiday_name,
                                  description: holiday.description || "",
                                });
                                setShowHolidayModal(true);
                              },
                            },
                            {
                              key: "delete",
                              label: "Delete",
                              icon: <Trash2 className="h-4 w-4" />,
                              variant: "danger",
                              onClick: () => setDeleteTarget({ type: "holiday", id: holiday.id, label: holiday.holiday_name }),
                            },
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
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <p className="text-xs font-semibold text-slate-700">Follow-up Categories</p>
          <button
            onClick={() => {
              setCategoryForm(emptyCategory());
              setShowCategoryModal(true);
            }}
            className="h-7 px-2 rounded-md bg-slate-900 text-white text-[11px] inline-flex items-center gap-1"
          >
            <Plus className="w-3 h-3" />
            Add Category
          </button>
        </div>
        {loading ? (
          <div className="py-8 text-center text-xs text-slate-500">Loading categories...</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-500">
                  <th className="text-left px-3 py-2 font-semibold">Key</th>
                  <th className="text-left px-3 py-2 font-semibold">Name</th>
                  <th className="text-left px-3 py-2 font-semibold">Default Next Days</th>
                  <th className="text-left px-3 py-2 font-semibold">Escalation</th>
                  <th className="text-left px-3 py-2 font-semibold">Color</th>
                  <th className="text-left px-3 py-2 font-semibold">Status</th>
                  <th className="text-right px-3 py-2 font-semibold w-24">Actions</th>
                </tr>
              </thead>
              <tbody>
                {categories.map((category) => (
                  <tr key={category.id} className="border-b border-slate-50">
                    <td className="px-3 py-2 text-slate-700">{category.category_key}</td>
                    <td className="px-3 py-2 text-slate-700">{category.category_name}</td>
                    <td className="px-3 py-2 text-slate-600">{category.default_next_followup_days ?? "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{category.escalation_flag ? "Yes" : "No"}</td>
                    <td className="px-3 py-2 text-slate-600">
                      <span className="inline-flex items-center gap-1">
                        <span className="w-3 h-3 rounded-full border border-slate-200" style={{ backgroundColor: category.color_code || "#64748b" }} />
                        {category.color_code || "-"}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-slate-600">{category.status}</td>
                    <td className="px-3 py-2 text-right">
                      <EdoxActionMenu
                        actions={[
                          {
                            key: "edit",
                            label: "Edit",
                            icon: <Pencil className="h-4 w-4" />,
                            onClick: () => {
                              setCategoryForm({
                                id: category.id,
                                category_key: category.category_key,
                                category_name: category.category_name,
                                description: category.description || "",
                                default_next_followup_days:
                                  category.default_next_followup_days == null ? "" : String(category.default_next_followup_days),
                                escalation_flag: Boolean(category.escalation_flag),
                                color_code: category.color_code || "#64748b",
                                status: category.status,
                              });
                              setShowCategoryModal(true);
                            },
                          },
                          {
                            key: "delete",
                            label: "Delete",
                            icon: <Trash2 className="h-4 w-4" />,
                            variant: "danger",
                            onClick: () => setDeleteTarget({ type: "category", id: category.id, label: category.category_name }),
                          },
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

      {showBucketModal ? (
        <Modal title={bucketForm.id ? "Edit Aging Bucket" : "Add Aging Bucket"} onClose={() => setShowBucketModal(false)}>
          <form onSubmit={saveBucket} className="space-y-3">
            <label className="text-[11px] font-semibold text-slate-600">
              Bucket Name
              <input value={bucketForm.bucket_name} onChange={(event) => setBucketForm((prev) => ({ ...prev, bucket_name: event.target.value }))} className={inputClass} />
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
              <label className="text-[11px] font-semibold text-slate-600">
                Min Days
                <input type="number" value={bucketForm.min_days} onChange={(event) => setBucketForm((prev) => ({ ...prev, min_days: event.target.value }))} className={inputClass} />
              </label>
              <label className="text-[11px] font-semibold text-slate-600">
                Max Days (optional)
                <input type="number" value={bucketForm.max_days} onChange={(event) => setBucketForm((prev) => ({ ...prev, max_days: event.target.value }))} className={inputClass} />
              </label>
              <label className="text-[11px] font-semibold text-slate-600">
                Display Order
                <input type="number" value={bucketForm.display_order} onChange={(event) => setBucketForm((prev) => ({ ...prev, display_order: event.target.value }))} className={inputClass} />
              </label>
            </div>
            <ModalFooter saving={saving} label={bucketForm.id ? "Update Bucket" : "Create Bucket"} />
          </form>
        </Modal>
      ) : null}

      {showCategoryModal ? (
        <Modal title={categoryForm.id ? "Edit Category" : "Add Category"} onClose={() => setShowCategoryModal(false)}>
          <form onSubmit={saveCategory} className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <label className="text-[11px] font-semibold text-slate-600">
                Category Key
                <input value={categoryForm.category_key} onChange={(event) => setCategoryForm((prev) => ({ ...prev, category_key: event.target.value }))} className={inputClass} />
              </label>
              <label className="text-[11px] font-semibold text-slate-600">
                Category Name
                <input value={categoryForm.category_name} onChange={(event) => setCategoryForm((prev) => ({ ...prev, category_name: event.target.value }))} className={inputClass} />
              </label>
              <label className="text-[11px] font-semibold text-slate-600">
                Default Next Days
                <input
                  type="number"
                  min={0}
                  value={categoryForm.default_next_followup_days}
                  onChange={(event) => setCategoryForm((prev) => ({ ...prev, default_next_followup_days: event.target.value }))}
                  className={inputClass}
                />
              </label>
              <label className="text-[11px] font-semibold text-slate-600">
                Color
                <input value={categoryForm.color_code} onChange={(event) => setCategoryForm((prev) => ({ ...prev, color_code: event.target.value }))} className={inputClass} />
              </label>
              <label className="text-[11px] font-semibold text-slate-600">
                Status
                <select
                  value={categoryForm.status}
                  onChange={(event) => setCategoryForm((prev) => ({ ...prev, status: event.target.value as "active" | "inactive" }))}
                  className={inputClass}
                >
                  <option value="active">active</option>
                  <option value="inactive">inactive</option>
                </select>
              </label>
              <label className="text-xs text-slate-700 inline-flex items-center gap-2 mt-7">
                <input
                  type="checkbox"
                  checked={categoryForm.escalation_flag}
                  onChange={(event) => setCategoryForm((prev) => ({ ...prev, escalation_flag: event.target.checked }))}
                />
                Escalation Category
              </label>
            </div>
            <label className="text-[11px] font-semibold text-slate-600 block">
              Description
              <textarea
                value={categoryForm.description}
                onChange={(event) => setCategoryForm((prev) => ({ ...prev, description: event.target.value }))}
                className={`${inputClass} h-20 py-2`}
              />
            </label>
            <ModalFooter saving={saving} label={categoryForm.id ? "Update Category" : "Create Category"} />
          </form>
        </Modal>
      ) : null}

      {showHolidayModal ? (
        <Modal title={holidayForm.id ? "Edit Holiday" : "Add Holiday"} onClose={() => setShowHolidayModal(false)}>
          <form onSubmit={saveHoliday} className="space-y-3">
            <label className="text-[11px] font-semibold text-slate-600">
              Holiday Date
              <input type="date" value={holidayForm.holiday_date} onChange={(event) => setHolidayForm((prev) => ({ ...prev, holiday_date: event.target.value }))} className={inputClass} />
            </label>
            <label className="text-[11px] font-semibold text-slate-600">
              Holiday Name
              <input value={holidayForm.holiday_name} onChange={(event) => setHolidayForm((prev) => ({ ...prev, holiday_name: event.target.value }))} className={inputClass} />
            </label>
            <label className="text-[11px] font-semibold text-slate-600 block">
              Description
              <textarea
                value={holidayForm.description}
                onChange={(event) => setHolidayForm((prev) => ({ ...prev, description: event.target.value }))}
                className={`${inputClass} h-20 py-2`}
              />
            </label>
            <ModalFooter saving={saving} label={holidayForm.id ? "Update Holiday" : "Create Holiday"} />
          </form>
        </Modal>
      ) : null}
      <EdoxConfirmDialog
        open={Boolean(deleteTarget)}
        title={
          deleteTarget?.type === "bucket"
            ? "Delete Aging Bucket"
            : deleteTarget?.type === "category"
              ? "Delete Follow-up Category"
              : "Delete Holiday"
        }
        message={`Delete "${deleteTarget?.label || "this record"}"? This action cannot be undone.`}
        confirmLabel="Delete"
        variant="danger"
        busy={saving}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}

function Modal({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
      <div className="w-full max-w-2xl bg-white rounded-2xl border border-slate-200 shadow-2xl max-h-[90vh] flex flex-col">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
          <p className="text-sm font-semibold text-slate-900">{title}</p>
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-slate-100">
            <X className="w-4 h-4 text-slate-500" />
          </button>
        </div>
        <div className="p-4 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

function ModalFooter({ saving, label }: { saving: boolean; label: string }) {
  return (
    <div className="pt-3 border-t border-slate-100 sticky bottom-0 bg-white">
      <div className="flex items-center justify-end gap-2">
        <button type="submit" disabled={saving} className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs hover:bg-slate-800 disabled:opacity-60">
          {saving ? "Saving..." : label}
        </button>
      </div>
    </div>
  );
}

const inputClass =
  "w-full h-10 mt-1 px-3 rounded-xl border border-slate-200 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-primary-500/40";
