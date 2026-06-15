import { useEffect, useMemo, useState } from "react";
import { Mail, PhoneCall, PhoneOff, RefreshCw, RotateCcw } from "lucide-react";
import { useNavigate, useParams } from "react-router-dom";

import { debtorsFollowupApi } from "../api";

type QueueRow = {
  customer_id: number;
  customer_name: string;
  location?: string | null;
  customer_type?: string | null;
  assigned_sales_rep_name?: string | null;
  total_outstanding?: number | null;
  bill_count?: number | null;
  max_aging_days?: number | null;
  due_status?: string | null;
  next_followup_date?: string | null;
  last_followup_category?: string | null;
};

type SalesRep = {
  id: number;
  name: string;
  email?: string | null;
  mobile?: string | null;
};

type Customer = {
  id: number;
  customer_id?: number;
  customer_name: string;
  customer_code?: string | null;
  location?: string | null;
  customer_type?: string | null;
  custom_tag_1?: string | null;
  custom_tag_2?: string | null;
  status?: string | null;
  primary_contact_name?: string | null;
  primary_mobile?: string | null;
  primary_email?: string | null;
  alternate_contact_details?: string | null;
  assigned_sales_rep_id?: number | null;
  assigned_sales_rep?: SalesRep | null;
  assigned_sales_rep_name?: string | null;
};

type Summary = {
  total_outstanding?: number | null;
  bill_count?: number | null;
  max_aging_days?: number | null;
  average_aging_days?: number | null;
  max_aging?: number | null;
  average_aging?: number | null;
  last_followup_date?: string | null;
  last_followup_category?: string | null;
  next_followup_date?: string | null;
};

type FollowupState = {
  next_followup_date?: string | null;
  escalation_flag?: boolean;
  pinned_flag?: boolean;
};

type Transaction = {
  id: number;
  txn_id?: number;
  invoice_no?: string | null;
  invoice_date?: string | null;
  due_date?: string | null;
  balance_as_on_date?: string | null;
  pending_from?: string | null;
  original_amount?: number | null;
  outstanding_amount?: number | null;
  aging_days?: number | null;
  aging_bucket_id?: number | null;
  aging_bucket_name?: string | null;
  aging_bucket?: string | null;
  last_followup_category?: string | null;
  last_followup_date?: string | null;
  status?: string | null;
};

type HistoryRow = {
  id: number;
  followup_date_time?: string | null;
  followup_category_name?: string | null;
  remark?: string | null;
  next_followup_date?: string | null;
  call_duration_seconds?: number | null;
  source?: string | null;
  invoice_list?: unknown[] | null;
};

type Category = {
  id: number;
  category_key: string;
  category_name: string;
  status?: string | null;
  default_next_followup_days?: number | null;
};

type Bucket = {
  id: number;
  bucket_name: string;
};

type MessageState = {
  type: "success" | "error";
  text: string;
} | null;

type FieldErrors = Partial<
  Record<"customer_id" | "followup_category_id" | "remark" | "next_followup_date" | "invoice_list" | "call_end_time", string>
>;

const EMPTY_SUMMARY: Summary = {
  total_outstanding: 0,
  bill_count: 0,
  max_aging_days: 0,
  average_aging_days: 0,
  last_followup_date: null,
  last_followup_category: null,
  next_followup_date: null,
};

const EMPTY_FOLLOWUP_STATE: FollowupState = {
  next_followup_date: null,
  escalation_flag: false,
  pinned_flag: false,
};

function asNumber(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function toIsoDate(value: Date): string {
  return value.toISOString().slice(0, 10);
}

function formatDate(value?: string | null): string {
  if (!value) return "-";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "-";
  return parsed.toLocaleDateString();
}

function formatDateTime(value?: string | null): string {
  if (!value) return "-";
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "-";
  return parsed.toLocaleString();
}

function formatDuration(seconds: number): string {
  const safe = Math.max(asNumber(seconds), 0);
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

function isClosingCategoryKey(key: string): boolean {
  const upper = (key || "").toUpperCase();
  return upper === "CLOSED_FULLY_PAID" || upper === "CLOSED_WRITE_OFF_ADJUSTMENT";
}

function defaultNextDate(category: Category | undefined, disputeDays = 7): string {
  if (!category) return "";
  const today = new Date();
  const key = (category.category_key || "").toUpperCase();
  if (isClosingCategoryKey(key)) return "";
  if (key === "PROMISE_TO_PAY") {
    today.setDate(today.getDate() + 3);
    return toIsoDate(today);
  }
  if (key === "NO_RESPONSE") {
    today.setDate(today.getDate() + 2);
    return toIsoDate(today);
  }
  if (key === "DISPUTE_RAISED") {
    today.setDate(today.getDate() + Math.max(asNumber(disputeDays), 1));
    return toIsoDate(today);
  }
  if (category.default_next_followup_days != null) {
    today.setDate(today.getDate() + Math.max(asNumber(category.default_next_followup_days), 1));
    return toIsoDate(today);
  }
  today.setDate(today.getDate() + 2);
  return toIsoDate(today);
}

function extractApiError(error: any, fallback: string): string {
  const status = Number(error?.response?.status || 0);
  const detail = error?.response?.data?.detail;
  const message = typeof detail === "string" ? detail : typeof error?.message === "string" ? error.message : "";
  if (status === 403) return "You do not have permission to view these follow-up details.";
  if (status === 404) return "Customer not found or no longer available.";
  if (status === 422) return message || fallback;
  if (status >= 500) return `${fallback} Server error. Please try again.`;
  if (!error?.response && message) return `${fallback} Please check the backend connection.`;
  return message || fallback;
}

export default function DebtorsFollowupExecutionPage() {
  const navigate = useNavigate();
  const { customerId } = useParams();
  const parsedCustomerId = Number(customerId || 0);
  const routeCustomerId = Number.isFinite(parsedCustomerId) && parsedCustomerId > 0 ? parsedCustomerId : null;

  const [queueRows, setQueueRows] = useState<QueueRow[]>([]);
  const [queueLoading, setQueueLoading] = useState(false);
  const [queueError, setQueueError] = useState("");

  const [selectedCustomerId, setSelectedCustomerId] = useState<number | null>(routeCustomerId);
  const [detailsLoading, setDetailsLoading] = useState(false);
  const [detailsError, setDetailsError] = useState("");

  const [customer, setCustomer] = useState<Customer | null>(null);
  const [summary, setSummary] = useState<Summary>(EMPTY_SUMMARY);
  const [followupState, setFollowupState] = useState<FollowupState>(EMPTY_FOLLOWUP_STATE);
  const [transactions, setTransactions] = useState<Transaction[]>([]);
  const [history, setHistory] = useState<HistoryRow[]>([]);
  const [categories, setCategories] = useState<Category[]>([]);
  const [buckets, setBuckets] = useState<Bucket[]>([]);
  const [salesReps, setSalesReps] = useState<SalesRep[]>([]);

  const [message, setMessage] = useState<MessageState>(null);
  const [saving, setSaving] = useState(false);
  const [savingContact, setSavingContact] = useState(false);

  const [selectedInvoiceIds, setSelectedInvoiceIds] = useState<number[]>([]);
  const [applyScope, setApplyScope] = useState<"customer" | "selected_invoices">("customer");
  const [followupCategoryId, setFollowupCategoryId] = useState("");
  const [remark, setRemark] = useState("");
  const [nextFollowupDate, setNextFollowupDate] = useState("");
  const [callStartTime, setCallStartTime] = useState("");
  const [callEndTime, setCallEndTime] = useState("");
  const [timerTick, setTimerTick] = useState(0);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});

  const [contactForm, setContactForm] = useState({
    primary_contact_name: "",
    primary_mobile: "",
    primary_email: "",
    alternate_contact_details: "",
  });

  const [showEmailModal, setShowEmailModal] = useState(false);
  const [sendingEmail, setSendingEmail] = useState(false);
  const [emailSubject, setEmailSubject] = useState("");
  const [emailBody, setEmailBody] = useState("");

  const bucketNameById = useMemo(() => new Map(buckets.map((item) => [item.id, item.bucket_name])), [buckets]);
  const salesRepNameById = useMemo(() => new Map(salesReps.map((item) => [item.id, item.name])), [salesReps]);

  const selectedCategory = useMemo(
    () => categories.find((item) => item.id === Number(followupCategoryId)),
    [categories, followupCategoryId]
  );
  const isClosingCategory = useMemo(
    () => isClosingCategoryKey(selectedCategory?.category_key || ""),
    [selectedCategory?.category_key]
  );
  const applyToAllOutstanding = applyScope === "customer";

  useEffect(() => {
    setSelectedCustomerId(routeCustomerId);
    if (customerId && !routeCustomerId) {
      setDetailsError("Invalid customer selected.");
    }
  }, [customerId, routeCustomerId]);

  useEffect(() => {
    if (!callStartTime || callEndTime) return;
    const timer = window.setInterval(() => {
      setTimerTick((value) => value + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [callStartTime, callEndTime]);

  const callDurationSeconds = useMemo(() => {
    if (!callStartTime) return 0;
    const start = new Date(callStartTime).getTime();
    const end = callEndTime ? new Date(callEndTime).getTime() : Date.now();
    if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
    return Math.max(Math.floor((end - start) / 1000), 0);
  }, [callStartTime, callEndTime, timerTick]);

  const resetForm = () => {
    setSelectedInvoiceIds([]);
    setApplyScope("customer");
    setFollowupCategoryId("");
    setRemark("");
    setNextFollowupDate("");
    setCallStartTime("");
    setCallEndTime("");
    setFieldErrors({});
  };

  const loadMasters = async () => {
    const [categoryRes, bucketRes, salesRepRes] = await Promise.allSettled([
      debtorsFollowupApi.listCategories(),
      debtorsFollowupApi.listAgingBuckets(),
      debtorsFollowupApi.listSalesReps(),
    ]);
    if (categoryRes.status === "fulfilled") {
      const rows = Array.isArray(categoryRes.value.data) ? (categoryRes.value.data as Category[]) : [];
      setCategories(rows.filter((item) => (item.category_name || "").trim().length > 0 && item.status !== "inactive"));
    } else {
      setCategories([]);
    }
    if (bucketRes.status === "fulfilled") {
      setBuckets((Array.isArray(bucketRes.value.data) ? bucketRes.value.data : []) as Bucket[]);
    } else {
      setBuckets([]);
    }
    if (salesRepRes.status === "fulfilled") {
      setSalesReps((Array.isArray(salesRepRes.value.data) ? salesRepRes.value.data : []) as SalesRep[]);
    } else {
      setSalesReps([]);
    }
  };

  const loadQueue = async () => {
    setQueueLoading(true);
    setQueueError("");
    try {
      const response = await debtorsFollowupApi.getFollowupQueue({ include_excluded: false });
      const items = (Array.isArray(response.data?.items) ? response.data.items : []) as QueueRow[];
      const todaysRows = items.filter((item) => {
        const dueStatus = (item.due_status || "").toUpperCase();
        return dueStatus === "DUE_TODAY" || dueStatus === "OVERDUE";
      });
      setQueueRows(todaysRows.length > 0 ? todaysRows : items);
    } catch (error: any) {
      setQueueRows([]);
      setQueueError(extractApiError(error, "Unable to load follow-up queue."));
    } finally {
      setQueueLoading(false);
    }
  };

  const loadExecutionDetails = async (customerIdValue: number) => {
    setDetailsLoading(true);
    setDetailsError("");
    setMessage(null);
    try {
      const response = await debtorsFollowupApi.getFollowups(customerIdValue);
      const rawPayload = response.data || {};
      const payload = rawPayload.data && typeof rawPayload.data === "object" ? rawPayload.data : rawPayload;

      const customerPayload = (payload.customer || null) as Customer | null;
      if (!customerPayload?.id) {
        setCustomer(null);
        setSummary(EMPTY_SUMMARY);
        setFollowupState(EMPTY_FOLLOWUP_STATE);
        setTransactions([]);
        setHistory([]);
        setDetailsError("Customer not found or no longer available.");
        return;
      }
      const summaryPayload = (payload.summary || {}) as Summary;
      const followupStatePayload = (payload.followup_state || {}) as FollowupState;

      setCustomer(customerPayload);
      setSummary({
        ...EMPTY_SUMMARY,
        ...summaryPayload,
      });
      setFollowupState({
        ...EMPTY_FOLLOWUP_STATE,
        ...followupStatePayload,
      });
      setTransactions((Array.isArray(payload.transactions) ? payload.transactions : []) as Transaction[]);
      setHistory((Array.isArray(payload.history) ? payload.history : []) as HistoryRow[]);
      if (Array.isArray(payload.categories) && payload.categories.length > 0) {
        setCategories(payload.categories as Category[]);
      }

      setContactForm({
        primary_contact_name: customerPayload?.primary_contact_name || "",
        primary_mobile: customerPayload?.primary_mobile || "",
        primary_email: customerPayload?.primary_email || "",
        alternate_contact_details: customerPayload?.alternate_contact_details || "",
      });
      resetForm();
    } catch (error: any) {
      setCustomer(null);
      setSummary(EMPTY_SUMMARY);
      setFollowupState(EMPTY_FOLLOWUP_STATE);
      setTransactions([]);
      setHistory([]);
      setDetailsError(extractApiError(error, "Unable to load follow-up execution details."));
    } finally {
      setDetailsLoading(false);
    }
  };

  useEffect(() => {
    void loadMasters();
  }, []);

  useEffect(() => {
    if (selectedCustomerId) {
      void loadExecutionDetails(selectedCustomerId);
      return;
    }
    setCustomer(null);
    setSummary(EMPTY_SUMMARY);
    setFollowupState(EMPTY_FOLLOWUP_STATE);
    setTransactions([]);
    setHistory([]);
    setDetailsError("");
    resetForm();
    void loadQueue();
  }, [selectedCustomerId]);

  useEffect(() => {
    if (!selectedCategory) return;
    setNextFollowupDate(defaultNextDate(selectedCategory, 7));
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next.next_followup_date;
      return next;
    });
  }, [selectedCategory]);

  const toggleInvoice = (invoiceId: number) => {
    setSelectedInvoiceIds((prev) => (prev.includes(invoiceId) ? prev.filter((id) => id !== invoiceId) : [...prev, invoiceId]));
  };

  const openCustomerFromQueue = (queueCustomerId: number) => {
    navigate(`/debtors-followup/execution/${queueCustomerId}`);
  };

  const startCall = () => {
    setCallStartTime(new Date().toISOString());
    setCallEndTime("");
    setMessage({ type: "success", text: "Call started." });
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next.call_end_time;
      return next;
    });
  };

  const endCall = () => {
    if (!callStartTime) {
      setFieldErrors((prev) => ({ ...prev, call_end_time: "Start call before ending it." }));
      return;
    }
    const now = new Date().toISOString();
    if (new Date(now).getTime() < new Date(callStartTime).getTime()) {
      setFieldErrors((prev) => ({ ...prev, call_end_time: "Call end time cannot be before start time." }));
      return;
    }
    setCallEndTime(now);
    setFieldErrors((prev) => {
      const next = { ...prev };
      delete next.call_end_time;
      return next;
    });
    setMessage({ type: "success", text: "Call ended." });
  };

  const openEmailComposer = () => {
    if (!customer) return;
    const targetName = customer.primary_contact_name || customer.customer_name || "Customer";
    setEmailSubject(`Payment Follow-up: ${customer.customer_name || "Customer"}`);
    setEmailBody(
      `Dear ${targetName},\n\nThis is a reminder regarding outstanding invoices. Please share your payment update.\n\nRegards,\nCollections Team`
    );
    setShowEmailModal(true);
  };

  const sendFollowupEmail = async () => {
    if (!customer) return;
    const toEmail = (contactForm.primary_email || "").trim();
    const subject = emailSubject.trim();
    const body = emailBody.trim();

    if (!toEmail) {
      setMessage({ type: "error", text: "Customer contact email is missing." });
      return;
    }
    if (!subject) {
      setMessage({ type: "error", text: "Email subject is required." });
      return;
    }
    if (!body) {
      setMessage({ type: "error", text: "Email body is required." });
      return;
    }

    setSendingEmail(true);
    try {
      const response = await debtorsFollowupApi.sendFollowupEmail({
        customer_id: customer.id,
        invoice_ids: applyToAllOutstanding ? [] : selectedInvoiceIds,
        to_email: toEmail,
        subject,
        body,
      });
      const payload = response.data || {};
      if (payload.email_sent) {
        setMessage({ type: "success", text: "Notification email sent." });
        setShowEmailModal(false);
        await loadExecutionDetails(customer.id);
        await loadQueue();
      } else {
        setMessage({
          type: "error",
          text: payload.email_warning || "Email could not be sent. Please check SMTP settings.",
        });
      }
    } catch (error: any) {
      setMessage({ type: "error", text: extractApiError(error, "Email could not be sent. Please check SMTP settings.") });
    } finally {
      setSendingEmail(false);
    }
  };

  const saveContact = async () => {
    if (!customer) return;
    setSavingContact(true);
    setMessage(null);
    try {
      await debtorsFollowupApi.updateCustomerContact(customer.id, {
        primary_contact_name: contactForm.primary_contact_name.trim() || null,
        primary_mobile: contactForm.primary_mobile.trim() || null,
        primary_email: contactForm.primary_email.trim() || null,
        alternate_contact_details: contactForm.alternate_contact_details.trim() || null,
      });
      setMessage({ type: "success", text: "Contact details updated." });
      await loadExecutionDetails(customer.id);
    } catch (error: any) {
      setMessage({ type: "error", text: extractApiError(error, "Unable to update customer contact details.") });
    } finally {
      setSavingContact(false);
    }
  };

  const validateFollowup = (): boolean => {
    const nextErrors: FieldErrors = {};
    if (!customer?.id) {
      nextErrors.customer_id = "Customer selection is required.";
    }
    if (!followupCategoryId) {
      nextErrors.followup_category_id = "Follow-up category is required.";
    }
    if (!remark.trim()) {
      nextErrors.remark = "Remark is required.";
    }
    if (!isClosingCategory && !nextFollowupDate) {
      nextErrors.next_followup_date = "Next follow-up date is required for non-closing categories.";
    }
    if (!applyToAllOutstanding && selectedInvoiceIds.length === 0) {
      nextErrors.invoice_list = "Select at least one invoice for invoice-specific follow-up.";
    }
    if (callStartTime && callEndTime && new Date(callEndTime).getTime() < new Date(callStartTime).getTime()) {
      nextErrors.call_end_time = "Call end time cannot be before call start time.";
    }
    setFieldErrors(nextErrors);
    return Object.keys(nextErrors).length === 0;
  };

  const saveFollowup = async () => {
    if (!validateFollowup() || !customer) return;

    setSaving(true);
    setMessage(null);
    try {
      const payload = {
        customer_id: customer.id,
        invoice_list: applyToAllOutstanding ? [] : selectedInvoiceIds,
        followup_category_id: Number(followupCategoryId),
        remark: remark.trim(),
        next_followup_date: isClosingCategory ? null : nextFollowupDate || null,
        call_start_time: callStartTime || null,
        call_end_time: callEndTime || null,
        source: "auto_list",
        apply_to_all_outstanding: applyToAllOutstanding,
      };
      const response = await debtorsFollowupApi.saveFollowup(payload);
      const successMessage = response.data?.message || "Follow-up saved successfully.";
      setMessage({ type: "success", text: successMessage });
      await loadExecutionDetails(customer.id);
      await loadQueue();
    } catch (error: any) {
      setMessage({ type: "error", text: extractApiError(error, "Unable to save follow-up.") });
    } finally {
      setSaving(false);
    }
  };

  const maxAging = asNumber(summary.max_aging_days ?? summary.max_aging ?? 0);
  const avgAging = asNumber(summary.average_aging_days ?? summary.average_aging ?? 0);

  if (!selectedCustomerId) {
    return (
      <div className="space-y-4 max-w-[96rem]">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h1 className="text-lg font-bold text-slate-900">Follow-up Execution</h1>
            <p className="text-xs text-slate-500">Select a customer from today&apos;s queue to start debtor follow-up execution.</p>
          </div>
          <button
            onClick={loadQueue}
            className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50 inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${queueLoading ? "animate-spin" : ""}`} />
            Refresh Queue
          </button>
        </div>

        {queueError ? (
          <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 flex items-center justify-between gap-2">
            <span>{queueError}</span>
            <button onClick={loadQueue} className="h-7 px-2 rounded-md border border-rose-200 text-[11px] hover:bg-rose-100">
              Retry
            </button>
          </div>
        ) : null}

        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between text-xs">
            <span className="font-semibold text-slate-700">Today&apos;s Follow-up Queue</span>
            <span className="text-slate-500">{queueRows.length} customer(s)</span>
          </div>
          {queueLoading ? (
            <div className="py-10 text-center text-xs text-slate-500">Loading follow-up queue...</div>
          ) : queueRows.length === 0 ? (
            <div className="py-10 text-center text-xs text-slate-400">No customers in follow-up queue for today.</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 text-slate-500">
                    <th className="text-left px-3 py-2 font-semibold">Customer</th>
                    <th className="text-left px-3 py-2 font-semibold">Outstanding</th>
                    <th className="text-left px-3 py-2 font-semibold">Bills</th>
                    <th className="text-left px-3 py-2 font-semibold">Max Aging</th>
                    <th className="text-left px-3 py-2 font-semibold">Next Follow-up</th>
                    <th className="text-left px-3 py-2 font-semibold">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {queueRows.map((row) => (
                    <tr key={row.customer_id} className="border-b border-slate-50 hover:bg-slate-50/60">
                      <td className="px-3 py-2">
                        <p className="text-slate-800 font-medium">{row.customer_name}</p>
                        <p className="text-[11px] text-slate-500">
                          {row.location || "-"} | {row.customer_type || "-"} | {row.assigned_sales_rep_name || "Unassigned"}
                        </p>
                      </td>
                      <td className="px-3 py-2 text-slate-700">{asNumber(row.total_outstanding).toLocaleString()}</td>
                      <td className="px-3 py-2 text-slate-600">{asNumber(row.bill_count).toLocaleString()}</td>
                      <td className="px-3 py-2 text-slate-600">{asNumber(row.max_aging_days)} days</td>
                      <td className="px-3 py-2 text-slate-600">
                        <p>{formatDate(row.next_followup_date)}</p>
                        <p className="text-[10px] text-slate-500 mt-0.5">{row.last_followup_category || "-"}</p>
                      </td>
                      <td className="px-3 py-2">
                        <button
                          onClick={() => openCustomerFromQueue(row.customer_id)}
                          className="h-7 px-2 rounded-md bg-slate-900 text-white text-[11px] hover:bg-slate-800"
                        >
                          Open Execution
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    );
  }

  if (detailsLoading && !customer) {
    return <div className="py-10 text-center text-xs text-slate-500">Loading follow-up execution workspace...</div>;
  }

  if (!detailsLoading && !customer) {
    return (
      <div className="space-y-4">
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-xs text-rose-700">
          {detailsError || "Customer not found for follow-up execution."}
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => (selectedCustomerId ? loadExecutionDetails(selectedCustomerId) : loadQueue())}
            className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50"
          >
            Retry
          </button>
          <button onClick={() => navigate("/debtors-followup/execution")} className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs hover:bg-slate-800">
            Back to Queue
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4 max-w-[96rem]">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h1 className="text-lg font-bold text-slate-900">Follow-up Execution</h1>
          <p className="text-xs text-slate-500">Execution workspace for debtor calls, follow-up notes, and next-action planning.</p>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => (selectedCustomerId ? loadExecutionDetails(selectedCustomerId) : loadQueue())}
            className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50 inline-flex items-center gap-1.5"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${detailsLoading ? "animate-spin" : ""}`} />
            Refresh
          </button>
          <button
            onClick={() => navigate("/debtors-followup/execution")}
            className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50"
          >
            Back to Queue
          </button>
        </div>
      </div>

      {detailsError ? (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700 flex items-center justify-between gap-2">
          <span>{detailsError}</span>
          <button
            onClick={() => selectedCustomerId && loadExecutionDetails(selectedCustomerId)}
            className="h-7 px-2 rounded-md border border-rose-200 text-[11px] hover:bg-rose-100"
          >
            Retry
          </button>
        </div>
      ) : null}

      {message ? (
        <div
          className={`rounded-xl px-3 py-2 text-xs ${
            message.type === "success"
              ? "border border-emerald-200 bg-emerald-50 text-emerald-700"
              : "border border-rose-200 bg-rose-50 text-rose-700"
          }`}
        >
          {message.text}
        </div>
      ) : null}

      <div className="bg-white border border-slate-200 rounded-2xl p-4">
        <p className="text-xs font-semibold text-slate-700 mb-2">Customer Summary</p>
        <div className="grid grid-cols-1 md:grid-cols-3 xl:grid-cols-6 gap-2 text-xs">
          <SummaryTile label="Customer" value={customer?.customer_name || "-"} />
          <SummaryTile label="Customer Code" value={customer?.customer_code || "-"} />
          <SummaryTile label="Location" value={customer?.location || "-"} />
          <SummaryTile label="Customer Type" value={customer?.customer_type || "-"} />
          <SummaryTile
            label="Assigned Sales Rep"
            value={
              customer?.assigned_sales_rep?.name ||
              (customer?.assigned_sales_rep_id ? salesRepNameById.get(customer.assigned_sales_rep_id) || `#${customer.assigned_sales_rep_id}` : "Unassigned")
            }
          />
          <SummaryTile label="Total Outstanding" value={asNumber(summary.total_outstanding).toLocaleString()} />
          <SummaryTile label="Bills" value={asNumber(summary.bill_count).toLocaleString()} />
          <SummaryTile label="Max Aging" value={`${maxAging} days`} />
          <SummaryTile label="Average Aging" value={`${avgAging} days`} />
          <SummaryTile label="Last Follow-up Date" value={formatDate(summary.last_followup_date)} />
          <SummaryTile label="Last Follow-up Category" value={summary.last_followup_category || "-"} />
          <SummaryTile label="Next Follow-up Date" value={formatDate(followupState.next_followup_date || summary.next_followup_date)} />
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-4">
        <div className="xl:col-span-2 bg-white border border-slate-200 rounded-2xl overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
            <p className="text-xs font-semibold text-slate-700">Invoice / Balance Details</p>
            <label className="text-xs text-slate-600 inline-flex items-center gap-2">
              <input
                type="checkbox"
                checked={applyToAllOutstanding}
                onChange={(event) => setApplyScope(event.target.checked ? "customer" : "selected_invoices")}
              />
              Apply to all outstanding
            </label>
          </div>
          {transactions.length === 0 ? (
            <div className="py-8 text-center text-xs text-slate-400">
              No open invoices found for this customer. You can still save a customer-level follow-up.
            </div>
          ) : (
            <div className="overflow-x-auto max-h-[420px]">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-slate-50 text-slate-500">
                    <th className="text-left px-3 py-2 font-semibold">Select</th>
                    <th className="text-left px-3 py-2 font-semibold">Invoice No</th>
                    <th className="text-left px-3 py-2 font-semibold">Invoice Date</th>
                    <th className="text-left px-3 py-2 font-semibold">Due Date</th>
                    <th className="text-left px-3 py-2 font-semibold">Original Amount</th>
                    <th className="text-left px-3 py-2 font-semibold">Outstanding Amount</th>
                    <th className="text-left px-3 py-2 font-semibold">Aging Days</th>
                    <th className="text-left px-3 py-2 font-semibold">Aging Bucket</th>
                    <th className="text-left px-3 py-2 font-semibold">Last Follow-up</th>
                    <th className="text-left px-3 py-2 font-semibold">Last Follow-up Date</th>
                  </tr>
                </thead>
                <tbody>
                  {transactions.map((row) => (
                    <tr key={row.id} className="border-b border-slate-50 hover:bg-slate-50/60">
                      <td className="px-3 py-2">
                        <input
                          type="checkbox"
                          disabled={applyToAllOutstanding}
                          checked={selectedInvoiceIds.includes(row.id)}
                          onChange={() => toggleInvoice(row.id)}
                        />
                      </td>
                      <td className="px-3 py-2 text-slate-700">{row.invoice_no || "Balance-wise"}</td>
                      <td className="px-3 py-2 text-slate-600">{formatDate(row.invoice_date || row.balance_as_on_date)}</td>
                      <td className="px-3 py-2 text-slate-600">{formatDate(row.due_date || row.pending_from)}</td>
                      <td className="px-3 py-2 text-slate-600">{asNumber(row.original_amount).toLocaleString()}</td>
                      <td className="px-3 py-2 text-slate-700 font-semibold">{asNumber(row.outstanding_amount).toLocaleString()}</td>
                      <td className="px-3 py-2 text-slate-600">{asNumber(row.aging_days)} days</td>
                      <td className="px-3 py-2 text-slate-600">
                        {row.aging_bucket_name ||
                          row.aging_bucket ||
                          (row.aging_bucket_id ? bucketNameById.get(row.aging_bucket_id) || "Unbucketed" : "Unbucketed")}
                      </td>
                      <td className="px-3 py-2 text-slate-600">{row.last_followup_category || "-"}</td>
                      <td className="px-3 py-2 text-slate-600">{formatDate(row.last_followup_date)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {fieldErrors.invoice_list ? <p className="px-4 py-2 text-[11px] text-rose-600">{fieldErrors.invoice_list}</p> : null}
        </div>

        <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
          <p className="text-xs font-semibold text-slate-700">Contact & Actions</p>
          <label className="text-[11px] font-semibold text-slate-600">
            Contact Name
            <input
              value={contactForm.primary_contact_name}
              onChange={(event) => setContactForm((prev) => ({ ...prev, primary_contact_name: event.target.value }))}
              className={inputClass}
            />
          </label>
          <label className="text-[11px] font-semibold text-slate-600">
            Mobile
            <input
              value={contactForm.primary_mobile}
              onChange={(event) => setContactForm((prev) => ({ ...prev, primary_mobile: event.target.value }))}
              className={inputClass}
            />
          </label>
          <label className="text-[11px] font-semibold text-slate-600">
            Email
            <input
              value={contactForm.primary_email}
              onChange={(event) => setContactForm((prev) => ({ ...prev, primary_email: event.target.value }))}
              className={inputClass}
            />
          </label>
          <label className="text-[11px] font-semibold text-slate-600">
            Alternate Contact
            <textarea
              value={contactForm.alternate_contact_details}
              onChange={(event) => setContactForm((prev) => ({ ...prev, alternate_contact_details: event.target.value }))}
              className={`${inputClass} h-20 py-2`}
            />
          </label>
          <button
            onClick={saveContact}
            disabled={savingContact}
            className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50 disabled:opacity-60"
          >
            {savingContact ? "Updating..." : "Update Contact"}
          </button>

          <div className="pt-2 border-t border-slate-100 space-y-2">
            <button
              onClick={openEmailComposer}
              className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50 inline-flex items-center justify-center gap-1.5"
            >
              <Mail className="w-3.5 h-3.5" />
              Send Email
            </button>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={startCall}
                className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs hover:bg-slate-800 inline-flex items-center justify-center gap-1"
              >
                <PhoneCall className="w-3.5 h-3.5" />
                Start Call
              </button>
              <button
                onClick={endCall}
                className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50 inline-flex items-center justify-center gap-1"
              >
                <PhoneOff className="w-3.5 h-3.5" />
                End Call
              </button>
            </div>
            {fieldErrors.call_end_time ? <p className="text-[11px] text-rose-600">{fieldErrors.call_end_time}</p> : null}
            <p className="text-[11px] text-slate-500">Call Start: {formatDateTime(callStartTime)}</p>
            <p className="text-[11px] text-slate-500">Call End: {formatDateTime(callEndTime)}</p>
            <p className="text-[11px] text-slate-500">Call Duration: {formatDuration(callDurationSeconds)}</p>
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl p-4 space-y-3">
        <p className="text-xs font-semibold text-slate-700">Follow-up Entry</p>
        {categories.length === 0 ? (
          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-800">
            No follow-up categories configured.
          </div>
        ) : null}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          <label className="text-[11px] font-semibold text-slate-600">
            Follow-up Category *
            <select
              value={followupCategoryId}
              onChange={(event) => {
                setFollowupCategoryId(event.target.value);
                setFieldErrors((prev) => {
                  const next = { ...prev };
                  delete next.followup_category_id;
                  return next;
                });
              }}
              className={inputClass}
            >
              <option value="">Select category</option>
              {categories.map((item) => (
                <option key={item.id} value={item.id}>
                  {item.category_name}
                </option>
              ))}
            </select>
            {fieldErrors.followup_category_id ? <span className="text-[11px] text-rose-600">{fieldErrors.followup_category_id}</span> : null}
          </label>

          <label className="text-[11px] font-semibold text-slate-600">
            Next Follow-up Date {isClosingCategory ? "(Optional)" : "*"}
            <input
              type="date"
              value={nextFollowupDate}
              onChange={(event) => {
                setNextFollowupDate(event.target.value);
                setFieldErrors((prev) => {
                  const next = { ...prev };
                  delete next.next_followup_date;
                  return next;
                });
              }}
              className={inputClass}
              disabled={isClosingCategory}
            />
            {fieldErrors.next_followup_date ? <span className="text-[11px] text-rose-600">{fieldErrors.next_followup_date}</span> : null}
          </label>

          <label className="text-[11px] font-semibold text-slate-600">
            Apply Scope
            <select
              value={applyScope}
              onChange={(event) => {
                setApplyScope(event.target.value === "selected_invoices" ? "selected_invoices" : "customer");
                setFieldErrors((prev) => {
                  const next = { ...prev };
                  delete next.invoice_list;
                  return next;
                });
              }}
              className={inputClass}
            >
              <option value="customer">Customer Level (All Outstanding)</option>
              <option value="selected_invoices">Selected Invoices Only</option>
            </select>
          </label>
        </div>

        <label className="text-[11px] font-semibold text-slate-600 block">
          Remark *
          <textarea
            value={remark}
            onChange={(event) => {
              setRemark(event.target.value);
              setFieldErrors((prev) => {
                const next = { ...prev };
                delete next.remark;
                return next;
              });
            }}
            className={`${inputClass} h-24 py-2`}
          />
          {fieldErrors.remark ? <span className="text-[11px] text-rose-600">{fieldErrors.remark}</span> : null}
        </label>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-2">
          <label className="text-[11px] font-semibold text-slate-600">
            Call Start Time
            <input value={formatDateTime(callStartTime)} disabled className={inputClass} />
          </label>
          <label className="text-[11px] font-semibold text-slate-600">
            Call End Time
            <input value={formatDateTime(callEndTime)} disabled className={inputClass} />
          </label>
          <label className="text-[11px] font-semibold text-slate-600">
            Call Duration
            <input value={formatDuration(callDurationSeconds)} disabled className={inputClass} />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            onClick={resetForm}
            className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50 inline-flex items-center gap-1.5"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            Reset
          </button>
          <button
            onClick={() => navigate("/debtors-followup/execution")}
            className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50"
          >
            Back to Queue
          </button>
          <button
            onClick={saveFollowup}
            disabled={saving}
            className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs hover:bg-slate-800 disabled:opacity-60"
          >
            {saving ? "Saving..." : "Save Follow-up"}
          </button>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-100 text-xs font-semibold text-slate-700">Follow-up History</div>
        {history.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-400">No follow-up history yet.</div>
        ) : (
          <div className="overflow-x-auto max-h-[420px]">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-slate-50 text-slate-500">
                  <th className="text-left px-3 py-2 font-semibold">Date/Time</th>
                  <th className="text-left px-3 py-2 font-semibold">Category</th>
                  <th className="text-left px-3 py-2 font-semibold">Remark</th>
                  <th className="text-left px-3 py-2 font-semibold">Next Follow-up Date</th>
                  <th className="text-left px-3 py-2 font-semibold">Call Duration</th>
                  <th className="text-left px-3 py-2 font-semibold">Source</th>
                </tr>
              </thead>
              <tbody>
                {history.map((row) => (
                  <tr key={row.id} className="border-b border-slate-50 hover:bg-slate-50/60">
                    <td className="px-3 py-2 text-slate-700">{formatDateTime(row.followup_date_time)}</td>
                    <td className="px-3 py-2 text-slate-600">{row.followup_category_name || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{row.remark || "-"}</td>
                    <td className="px-3 py-2 text-slate-600">{formatDate(row.next_followup_date)}</td>
                    <td className="px-3 py-2 text-slate-600">{formatDuration(asNumber(row.call_duration_seconds))}</td>
                    <td className="px-3 py-2 text-slate-600">{row.source || "-"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {showEmailModal ? (
        <div className="fixed inset-0 z-50 bg-slate-900/45 flex items-center justify-center p-4">
          <div className="w-full max-w-2xl bg-white rounded-2xl border border-slate-200 shadow-2xl max-h-[90vh] flex flex-col">
            <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between">
              <p className="text-sm font-semibold text-slate-900">Send Email</p>
              <button onClick={() => setShowEmailModal(false)} className="p-1.5 rounded-lg hover:bg-slate-100">
                <span className="text-slate-500 text-sm">X</span>
              </button>
            </div>
            <div className="p-4 overflow-y-auto space-y-3">
              <label className="text-[11px] font-semibold text-slate-600 block">
                To
                <input
                  value={contactForm.primary_email || ""}
                  disabled
                  className={`${inputClass} bg-slate-50`}
                />
              </label>
              <label className="text-[11px] font-semibold text-slate-600 block">
                Subject
                <input value={emailSubject} onChange={(event) => setEmailSubject(event.target.value)} className={inputClass} />
              </label>
              <label className="text-[11px] font-semibold text-slate-600 block">
                Body
                <textarea value={emailBody} onChange={(event) => setEmailBody(event.target.value)} className={`${inputClass} h-44 py-2`} />
              </label>
              <p className="text-[11px] text-slate-500">
                If SMTP is not configured, this email will be skipped and you can still log follow-up manually.
              </p>
            </div>
            <div className="px-4 py-3 border-t border-slate-100 bg-white flex items-center justify-end gap-2">
              <button onClick={() => setShowEmailModal(false)} className="h-9 px-3 rounded-lg border border-slate-200 text-xs hover:bg-slate-50">
                Close
              </button>
              <button
                onClick={sendFollowupEmail}
                disabled={sendingEmail || !(contactForm.primary_email || "").trim()}
                className="h-9 px-3 rounded-lg bg-slate-900 text-white text-xs hover:bg-slate-800 disabled:opacity-60"
              >
                {sendingEmail ? "Sending..." : "Send Email"}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function SummaryTile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2">
      <p className="text-[10px] uppercase tracking-wide text-slate-500">{label}</p>
      <p className="text-sm font-semibold text-slate-800 mt-0.5">{value}</p>
    </div>
  );
}

const inputClass =
  "w-full h-10 mt-1 px-3 rounded-xl border border-slate-200 text-sm text-slate-800 focus:outline-none focus:ring-2 focus:ring-primary-500/40";
