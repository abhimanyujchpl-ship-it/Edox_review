import { useEffect, useMemo, useState } from "react";
import { FilterX, PlayCircle, Pin, PinOff, RefreshCw, ShieldOff, X } from "lucide-react";
import { useNavigate } from "react-router-dom";

import EdoxActionMenu from "../../../components/EdoxActionMenu";
import { debtorsFollowupApi } from "../api";

type QueueRow = {
  customer_id: number;
  customer_name: string;
  location?: string | null;
  customer_type?: string | null;
  custom_tag_1?: string | null;
  custom_tag_2?: string | null;
  assigned_sales_rep_id?: number | null;
  assigned_sales_rep_name?: string | null;
  total_outstanding: number;
  bill_count: number;
  highest_bucket_id?: number | null;
  highest_bucket_name?: string | null;
  max_aging_days: number;
  due_status: string;
  pinned_flag?: boolean;
  last_followup_date?: string | null;
  last_followup_category?: string | null;
  last_followup_category_id?: number | null;
  next_followup_date?: string | null;
  exclusion_rule_names?: string[];
  is_excluded?: boolean;
};

type SalesRep = { id: number; name: string };
type Category = { id: number; category_name: string };
type Bucket = { id: number; bucket_name: string };

type Filters = {
  include_excluded: boolean;
  sales_rep_id: string;
  location: string;
  customer_type: string;
  custom_tag_1: string;
  custom_tag_2: string;
  aging_bucket_id: string;
  followup_category_id: string;
  due_status: string;
};

const initialFilters: Filters = {
  include_excluded: false,
  sales_rep_id: "",
  location: "",
  customer_type: "",
  custom_tag_1: "",
  custom_tag_2: "",
  aging_bucket_id: "",
  followup_category_id: "",
  due_status: "",
};

function asNumber(value: unknown) {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

export default function DebtorsFollowupQueuePage() {
  const navigate = useNavigate();
  const [rows, setRows] = useState<QueueRow[]>([]);
  const [excludedRows, setExcludedRows] = useState<QueueRow[]>([]);
  const [salesReps, setSalesReps] = useState<SalesRep[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [buckets, setBuckets] = useState<Bucket[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [filters, setFilters] = useState<Filters>(initialFilters);
  const [excludeTarget, setExcludeTarget] = useState<QueueRow | null>(null);
  const [excludeReason, setExcludeReason] = useState("Manual exclusion from follow-up queue");

  const uniqueLocations = useMemo(() => {
    const values = new Set<string>();
    rows.forEach((row) => {
      if (row.location) values.add(row.location);
    });
    return Array.from(values).sort((a, b) => a.localeCompare(b));
  }, [rows]);

  const uniqueTypes = useMemo(() => {
    const values = new Set<string>();
    rows.forEach((row) => {
      if (row.customer_type) values.add(row.customer_type);
    });
    return Array.from(values).sort((a, b) => a.localeCompare(b));
  }, [rows]);

  const uniqueTag1 = useMemo(() => {
    const values = new Set<string>();
    rows.forEach((row) => {
      if (row.custom_tag_1) values.add(row.custom_tag_1);
    });
    return Array.from(values).sort((a, b) => a.localeCompare(b));
  }, [rows]);

  const uniqueTag2 = useMemo(() => {
    const values = new Set<string>();
    rows.forEach((row) => {
      if (row.custom_tag_2) values.add(row.custom_tag_2);
    });
    return Array.from(values).sort((a, b) => a.localeCompare(b));
  }, [rows]);

  const loadFilterMasters = async () => {
    const [categoriesRes, bucketsRes] = await Promise.allSettled([
      debtorsFollowupApi.listCategories(),
      debtorsFollowupApi.listAgingBuckets(),
    ]);
    if (categoriesRes.status === "fulfilled") {
      setCategories((categoriesRes.value.data || []) as Category[]);
    }
    if (bucketsRes.status === "fulfilled") {
      setBuckets((bucketsRes.value.data || []) as Bucket[]);
    }
  };

  const load = async () => {
    setLoading(true);
    setError("");
    try {
      const [queueRes, repsRes] = await Promise.all([
        debtorsFollowupApi.getFollowupQueue({
          include_excluded: filters.include_excluded,
          sales_rep_id: filters.sales_rep_id ? Number(filters.sales_rep_id) : undefined,
          location: filters.location || undefined,
          customer_type: filters.customer_type || undefined,
          custom_tag_1: filters.custom_tag_1 || undefined,
          custom_tag_2: filters.custom_tag_2 || undefined,
          aging_bucket_id: filters.aging_bucket_id ? Number(filters.aging_bucket_id) : undefined,
          followup_category_id: filters.followup_category_id ? Number(filters.followup_category_id) : undefined,
          due_status: filters.due_status || undefined,
        }),
        debtorsFollowupApi.listSalesReps(),
      ]);
      setRows((queueRes.data?.items || []) as QueueRow[]);
      setExcludedRows((queueRes.data?.excluded_items || []) as QueueRow[]);
      setSalesReps(((repsRes.data || []) as Array<SalesRep & { status?: string }>).filter((item) => item.status !== "inactive"));
    } catch (err: any) {
      setRows([]);
      setExcludedRows([]);
      setError(err?.response?.data?.detail || "Unable to load follow-up queue.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadFilterMasters();
  }, []);

  useEffect(() => {
    load();
  }, [filters]);

  const togglePin = async (row: QueueRow) => {
    try {
      if (row.pinned_flag) {
        await debtorsFollowupApi.unpinCustomer(row.customer_id);
      } else {
        await debtorsFollowupApi.pinCustomer(row.customer_id);
      }
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Unable to update pin status.");
    }
  };

  const openExcludeModal = (row: QueueRow) => {
    setExcludeTarget(row);
    setExcludeReason("Manual exclusion from follow-up queue");
  };

  const addExclusionFromQueue = async () => {
    if (!excludeTarget) return;
    try {
      await debtorsFollowupApi.createExclusionRule({
        rule_name: `MANUAL_EXCLUSION_${excludeTarget.customer_name}_${new Date().toISOString().slice(0, 10)}`,
        customer_id: excludeTarget.customer_id,
        reason: excludeReason.trim() || null,
        is_active: true,
      });
      setExcludeTarget(null);
      await load();
    } catch (err: any) {
      setError(err?.response?.data?.detail || "Unable to add exclusion rule for customer.");
    }
  };

  return (
    <div className="space-y-4 max-w-7xl">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Follow-up Queue</h1>
          <p className="text-xs text-slate-500">Pinned-first prioritization by aging and value, with advanced filters and queue actions.</p>
        </div>
        <button onClick={load} className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50 inline-flex items-center gap-1.5">
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-3">
        <p className="text-xs font-semibold text-slate-700 mb-2">Filters</p>
        <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-5 gap-2">
          <select value={filters.sales_rep_id} onChange={(event) => setFilters((prev) => ({ ...prev, sales_rep_id: event.target.value }))} className={inputClass}>
            <option value="">All Sales Reps</option>
            {salesReps.map((rep) => (
              <option key={rep.id} value={rep.id}>
                {rep.name}
              </option>
            ))}
          </select>
          <select value={filters.location} onChange={(event) => setFilters((prev) => ({ ...prev, location: event.target.value }))} className={inputClass}>
            <option value="">All Locations</option>
            {uniqueLocations.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
          <select value={filters.customer_type} onChange={(event) => setFilters((prev) => ({ ...prev, customer_type: event.target.value }))} className={inputClass}>
            <option value="">All Customer Types</option>
            {uniqueTypes.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
          <select value={filters.custom_tag_1} onChange={(event) => setFilters((prev) => ({ ...prev, custom_tag_1: event.target.value }))} className={inputClass}>
            <option value="">All Tag 1</option>
            {uniqueTag1.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
          <select value={filters.custom_tag_2} onChange={(event) => setFilters((prev) => ({ ...prev, custom_tag_2: event.target.value }))} className={inputClass}>
            <option value="">All Tag 2</option>
            {uniqueTag2.map((value) => (
              <option key={value} value={value}>
                {value}
              </option>
            ))}
          </select>
          <select value={filters.aging_bucket_id} onChange={(event) => setFilters((prev) => ({ ...prev, aging_bucket_id: event.target.value }))} className={inputClass}>
            <option value="">All Aging Buckets</option>
            {buckets.map((bucket) => (
              <option key={bucket.id} value={bucket.id}>
                {bucket.bucket_name}
              </option>
            ))}
          </select>
          <select
            value={filters.followup_category_id}
            onChange={(event) => setFilters((prev) => ({ ...prev, followup_category_id: event.target.value }))}
            className={inputClass}
          >
            <option value="">All Follow-up Categories</option>
            {categories.map((category) => (
              <option key={category.id} value={category.id}>
                {category.category_name}
              </option>
            ))}
          </select>
          <select value={filters.due_status} onChange={(event) => setFilters((prev) => ({ ...prev, due_status: event.target.value }))} className={inputClass}>
            <option value="">All Due Status</option>
            <option value="OVERDUE">OVERDUE</option>
            <option value="DUE_TODAY">DUE_TODAY</option>
            <option value="UPCOMING">UPCOMING</option>
            <option value="UNSCHEDULED">UNSCHEDULED</option>
          </select>
          <label className="h-9 px-3 rounded-xl border border-slate-200 text-xs text-slate-700 inline-flex items-center gap-2">
            <input
              type="checkbox"
              checked={filters.include_excluded}
              onChange={(event) => setFilters((prev) => ({ ...prev, include_excluded: event.target.checked }))}
            />
            Include Excluded
          </label>
          <button
            onClick={() => setFilters(initialFilters)}
            className="h-9 px-3 rounded-xl border border-slate-200 text-xs text-slate-700 inline-flex items-center justify-center gap-1 hover:bg-slate-50"
          >
            <FilterX className="w-3 h-3" />
            Reset
          </button>
        </div>
      </div>

      {error ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">{error}</div>
      ) : null}

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between text-xs">
          <span className="font-semibold text-slate-700">Queue Items</span>
          <span className="text-slate-500">{rows.length} rows</span>
        </div>
        {loading ? (
          <div className="py-8 text-center text-xs text-slate-500">Loading queue...</div>
        ) : rows.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400">No customers in queue.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-500">
                  <th className="text-left px-3 py-2 font-semibold">Customer</th>
                  <th className="text-left px-3 py-2 font-semibold">Outstanding</th>
                  <th className="text-left px-3 py-2 font-semibold">Bills</th>
                  <th className="text-left px-3 py-2 font-semibold">Aging</th>
                  <th className="text-left px-3 py-2 font-semibold">Sales Rep</th>
                  <th className="text-left px-3 py-2 font-semibold">Follow-up</th>
                  <th className="text-right px-3 py-2 font-semibold w-24">Actions</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.customer_id} className={`border-b border-slate-50 ${row.is_excluded ? "bg-amber-50/40" : "hover:bg-slate-50/60"}`}>
                    <td className="px-3 py-2">
                      <p className="text-slate-800 font-medium">{row.customer_name}</p>
                      <p className="text-[11px] text-slate-500">
                        {row.location || "-"} | {row.customer_type || "-"} | {row.custom_tag_1 || "-"} / {row.custom_tag_2 || "-"}
                      </p>
                    </td>
                    <td className="px-3 py-2 text-slate-700">{asNumber(row.total_outstanding).toLocaleString()}</td>
                    <td className="px-3 py-2 text-slate-700">{asNumber(row.bill_count).toLocaleString()}</td>
                    <td className="px-3 py-2 text-slate-600">
                      {row.highest_bucket_name || "Unbucketed"} ({asNumber(row.max_aging_days)}d)
                    </td>
                    <td className="px-3 py-2 text-slate-600">{row.assigned_sales_rep_name || "-"}</td>
                    <td className="px-3 py-2">
                      <p className="text-slate-700">{row.last_followup_category || "-"}</p>
                      <p className="text-[11px] text-slate-500">Next: {row.next_followup_date ? new Date(row.next_followup_date).toLocaleDateString() : "-"}</p>
                      <span className="inline-flex rounded-full px-2 py-0.5 text-[10px] font-semibold bg-slate-100 text-slate-700 mt-1">
                        {row.due_status || "UNSCHEDULED"}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right">
                      <EdoxActionMenu
                        actions={[
                          {
                            key: "execute",
                            label: "Start Follow-up",
                            icon: <PlayCircle className="h-4 w-4" />,
                            onClick: () => navigate(`/debtors-followup/execution/${row.customer_id}`),
                          },
                          {
                            key: "pin",
                            label: row.pinned_flag ? "Unpin" : "Pin to Top",
                            icon: row.pinned_flag ? <PinOff className="h-4 w-4" /> : <Pin className="h-4 w-4" />,
                            onClick: () => void togglePin(row),
                          },
                          {
                            key: "exclude",
                            label: "Exclude",
                            icon: <ShieldOff className="h-4 w-4" />,
                            variant: "warning",
                            onClick: () => openExcludeModal(row),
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
        <div className="px-4 py-3 border-b border-slate-100 text-xs font-semibold text-slate-700">Excluded Items</div>
        {excludedRows.length === 0 ? (
          <div className="py-6 text-center text-xs text-slate-400">No excluded items.</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-500">
                  <th className="text-left px-3 py-2 font-semibold">Customer</th>
                  <th className="text-left px-3 py-2 font-semibold">Outstanding</th>
                  <th className="text-left px-3 py-2 font-semibold">Bills</th>
                  <th className="text-left px-3 py-2 font-semibold">Aging</th>
                  <th className="text-left px-3 py-2 font-semibold">Matched Rules</th>
                </tr>
              </thead>
              <tbody>
                {excludedRows.map((row) => (
                  <tr key={row.customer_id} className="border-b border-slate-50">
                    <td className="px-3 py-2 text-slate-700">{row.customer_name}</td>
                    <td className="px-3 py-2 text-slate-700">{asNumber(row.total_outstanding).toLocaleString()}</td>
                    <td className="px-3 py-2 text-slate-700">{asNumber(row.bill_count).toLocaleString()}</td>
                    <td className="px-3 py-2 text-slate-600">{row.highest_bucket_name || "Unbucketed"}</td>
                    <td className="px-3 py-2 text-slate-600">{(row.exclusion_rule_names || []).join(", ") || "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {excludeTarget ? (
        <div className="fixed inset-0 z-[170] flex items-center justify-center bg-slate-900/45 p-4">
          <div className="w-full max-w-md rounded-2xl border border-slate-200 bg-white p-5 shadow-2xl">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Exclude Customer?</h3>
                <p className="mt-1 text-sm text-slate-600">This will exclude "{excludeTarget.customer_name}" from the active follow-up queue.</p>
              </div>
              <button type="button" onClick={() => setExcludeTarget(null)} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100">
                <X className="h-4 w-4" />
              </button>
            </div>
            <label className="mt-4 block text-[11px] font-semibold text-slate-600">
              Reason
              <textarea value={excludeReason} onChange={(event) => setExcludeReason(event.target.value)} className={`${inputClass} mt-1 h-24 py-2`} />
            </label>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setExcludeTarget(null)} className="h-9 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50">
                Cancel
              </button>
              <button type="button" onClick={() => void addExclusionFromQueue()} className="h-9 rounded-lg bg-amber-600 px-3 text-xs font-semibold text-white hover:bg-amber-700">
                Exclude
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

const inputClass =
  "w-full h-9 px-3 rounded-xl border border-slate-200 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-primary-500/40";
