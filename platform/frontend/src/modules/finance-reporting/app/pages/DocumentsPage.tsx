// @ts-nocheck
import { useState, useEffect, useCallback, useRef } from "react";
import { useCompany } from "../contexts/CompanyContext";
import { useAuth } from "../../../../contexts/AuthContext";
import api from "../lib/api";
import { Upload, Download, Trash2, File, FileText, Image, Archive, Search, Send, CheckCircle2, XCircle } from "lucide-react";
import { isLicenseReadOnly } from "../../../../lib/permissions";

const fileTypeIcons: Record<string, any> = {
  pdf: FileText,
  xlsx: FileText,
  xls: FileText,
  docx: FileText,
  doc: FileText,
  csv: FileText,
  jpg: Image,
  jpeg: Image,
  png: Image,
  gif: Image,
  zip: Archive,
  rar: Archive,
};

const lockedStatuses = new Set(["locked", "reviewed", "verified"]);

function normalizeStatus(value: string | null | undefined) {
  return (value || "draft").toLowerCase();
}

export default function DocumentsPage() {
  const { selectedCompanyId } = useCompany();
  const { user } = useAuth();
  const [documents, setDocuments] = useState<any[]>([]);
  const [loading, setLoading] = useState(false);
  const [stats, setStats] = useState<any>(null);
  const [searchTerm, setSearchTerm] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("");
  const [entityFilter, setEntityFilter] = useState("");
  const [uploading, setUploading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const readOnly = isLicenseReadOnly(user);
  const workspaceRole = (user?.workspace_role || "viewer").toLowerCase();
  const isViewer = workspaceRole === "viewer";
  const isEditor = workspaceRole === "editor" || workspaceRole === "admin" || workspaceRole === "owner";
  const isReviewer = workspaceRole === "reviewer" || workspaceRole === "admin" || workspaceRole === "owner";

  const fetchDocuments = useCallback(async () => {
    if (!selectedCompanyId) return;
    setLoading(true);
    try {
      const { data } = await api.get("/documents/list", {
        params: {
          company_id: selectedCompanyId,
          search: searchTerm || undefined,
          category: categoryFilter || undefined,
          entity_type: entityFilter || undefined,
        },
      });
      setDocuments(data || []);
    } catch (error) {
      console.error(error);
    }
    setLoading(false);
  }, [selectedCompanyId, searchTerm, categoryFilter, entityFilter]);

  const fetchStats = useCallback(async () => {
    if (!selectedCompanyId) return;
    try {
      const { data } = await api.get("/documents/stats/summary", { params: { company_id: selectedCompanyId } });
      setStats(data);
    } catch (error) {
      console.error(error);
    }
  }, [selectedCompanyId]);

  useEffect(() => {
    fetchDocuments();
    fetchStats();
  }, [fetchDocuments, fetchStats]);

  const uploadFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    if (!file || !selectedCompanyId) return;
    if (readOnly || !isEditor) {
      alert(readOnly ? "License expired. Workspace is read-only." : "Viewer: View & Download only");
      return;
    }
    setUploading(true);
    const formData = new FormData();
    formData.append("file", file);
    formData.append("company_id", String(selectedCompanyId));
    formData.append("title", file.name);
    formData.append("entity_type", "general");
    try {
      await api.post("/documents/upload", formData, { headers: { "Content-Type": "multipart/form-data" } });
      await fetchDocuments();
      await fetchStats();
    } catch (error: any) {
      alert(error.response?.data?.detail || "Upload failed");
    }
    setUploading(false);
    if (fileInputRef.current) fileInputRef.current.value = "";
  };

  const submitForReview = async (id: number) => {
    if (readOnly) {
      alert("License expired. Workspace is read-only.");
      return;
    }
    try {
      await api.patch(`/documents/${id}/submit-review`);
      await fetchDocuments();
      await fetchStats();
    } catch (error: any) {
      alert(error.response?.data?.detail || "Unable to submit for review");
    }
  };

  const approveDocument = async (id: number) => {
    if (readOnly) {
      alert("License expired. Workspace is read-only.");
      return;
    }
    try {
      await api.patch(`/documents/${id}/approve`, { comments: "Approved" });
      await fetchDocuments();
      await fetchStats();
    } catch (error: any) {
      alert(error.response?.data?.detail || "Unable to approve document");
    }
  };

  const rejectDocument = async (id: number) => {
    if (readOnly) {
      alert("License expired. Workspace is read-only.");
      return;
    }
    const comments = window.prompt("Reject comments (optional):", "") || "";
    try {
      await api.patch(`/documents/${id}/reject`, { comments });
      await fetchDocuments();
      await fetchStats();
    } catch (error: any) {
      alert(error.response?.data?.detail || "Unable to reject document");
    }
  };

  const deleteDoc = async (id: number, status: string) => {
    if (readOnly) {
      alert("License expired. Workspace is read-only.");
      return;
    }
    if (lockedStatuses.has(normalizeStatus(status))) {
      alert("Data LOCKED — no further edits");
      return;
    }
    if (!window.confirm("Delete this document?")) return;
    try {
      await api.delete(`/documents/${id}`);
      await fetchDocuments();
      await fetchStats();
    } catch (error: any) {
      alert(error.response?.data?.detail || "Delete failed");
    }
  };

  const downloadDoc = (id: number) => {
    window.open(`/api/documents/${id}/download`, "_blank");
  };

  const formatSize = (bytes: number) => {
    if (bytes < 1024) return `${bytes} B`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  };

  const statusLabel = (status: string) => {
    const normalized = normalizeStatus(status);
    if (normalized === "submitted_for_review") return "Submitted";
    if (normalized === "reviewed") return "Reviewed";
    if (normalized === "verified") return "Verified";
    return normalized.charAt(0).toUpperCase() + normalized.slice(1);
  };

  const statusToneClass = (status: string) => {
    const normalized = normalizeStatus(status);
    if (normalized === "rejected") return "bg-red-50 text-red-700";
    if (lockedStatuses.has(normalized)) return "bg-emerald-50 text-emerald-700";
    if (normalized === "submitted_for_review") return "bg-amber-50 text-amber-700";
    return "bg-slate-100 text-slate-700";
  };

  return (
    <div className="space-y-5 max-w-5xl mx-auto">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="text-lg font-bold text-slate-800">Documents</h1>
          <p className="text-xs text-slate-500">Review workflow with lock protection and read-only enforcement</p>
        </div>
        <div>
          <input type="file" ref={fileInputRef} onChange={uploadFile} className="hidden" />
          <button
            onClick={() => fileInputRef.current?.click()}
            disabled={uploading || readOnly || !isEditor}
            className="flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg bg-teal-600 text-white hover:bg-teal-700 disabled:opacity-50"
          >
            <Upload className="w-3.5 h-3.5" /> {uploading ? "Uploading..." : "Upload"}
          </button>
        </div>
      </div>

      {readOnly ? (
        <div className="rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs text-amber-900">
          License expired. Workspace is read-only. Contact Master Admin to renew license.
        </div>
      ) : null}

      {isViewer ? (
        <div className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">
          Viewer: View & Download only
        </div>
      ) : null}

      {stats && (
        <div className="grid grid-cols-3 gap-3">
          <div className="bg-white rounded-xl border border-slate-200 p-3">
            <p className="text-xs text-slate-500">Total Documents</p>
            <p className="text-xl font-bold text-slate-800">{stats.total_documents}</p>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-3">
            <p className="text-xs text-slate-500">Total Size</p>
            <p className="text-xl font-bold text-slate-800">{stats.total_size_mb} MB</p>
          </div>
          <div className="bg-white rounded-xl border border-slate-200 p-3">
            <p className="text-xs text-slate-500">Workflow</p>
            <div className="flex flex-wrap gap-1 mt-1">
              {Object.entries(stats.by_workflow_status || {}).map(([status, count]: [string, any]) => (
                <span key={status} className="px-1.5 py-0.5 bg-slate-100 text-slate-600 rounded text-[10px]">
                  {status} ({count})
                </span>
              ))}
            </div>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
          <input
            type="text"
            value={searchTerm}
            onChange={(event) => setSearchTerm(event.target.value)}
            placeholder="Search documents..."
            className="w-full text-xs border border-slate-200 rounded-lg pl-8 pr-3 py-1.5"
          />
        </div>
        <select value={categoryFilter} onChange={(event) => setCategoryFilter(event.target.value)} className="text-xs border border-slate-200 rounded-lg px-3 py-1.5">
          <option value="">All Categories</option>
          <option value="invoice">Invoice</option>
          <option value="agreement">Agreement</option>
          <option value="supporting">Supporting</option>
          <option value="receipt">Receipt</option>
          <option value="other">Other</option>
        </select>
        <select value={entityFilter} onChange={(event) => setEntityFilter(event.target.value)} className="text-xs border border-slate-200 rounded-lg px-3 py-1.5">
          <option value="">All Types</option>
          <option value="voucher">Voucher</option>
          <option value="ledger">Ledger</option>
          <option value="note">Note</option>
          <option value="adjustment">Adjustment</option>
          <option value="general">General</option>
        </select>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 divide-y divide-slate-100">
        {loading ? (
          <div className="text-center py-8 text-slate-400 text-sm">Loading...</div>
        ) : documents.length === 0 ? (
          <div className="text-center py-8 text-slate-400 text-sm">No documents found</div>
        ) : documents.map((doc) => {
          const Icon = fileTypeIcons[doc.file_type] || File;
          const status = normalizeStatus(doc.workflow_status);
          const isLocked = lockedStatuses.has(status);
          const canSubmit = isEditor && !readOnly && (status === "draft" || status === "rejected");
          const canReview = isReviewer && !readOnly && status === "submitted_for_review";
          const canDelete = (workspaceRole === "admin" || workspaceRole === "owner") && !readOnly && !isLocked;
          return (
            <div key={doc.id} className="px-4 py-3 hover:bg-slate-50">
              <div className="flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <Icon className="w-4 h-4 text-slate-400 flex-shrink-0" />
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-700 truncate">{doc.title}</p>
                    <p className="text-xs text-slate-500">
                      .{doc.file_type} • {formatSize(doc.file_size)} • {doc.entity_type}
                      {doc.category && <span> • {doc.category}</span>}
                      {doc.uploaded_by && <span> • by {doc.uploaded_by}</span>}
                    </p>
                    {doc.review_comments ? (
                      <p className="text-[11px] text-slate-500 mt-0.5">Review comments: {doc.review_comments}</p>
                    ) : null}
                  </div>
                </div>
                <div className="flex items-center gap-1 flex-shrink-0">
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${statusToneClass(status)}`}>
                    {statusLabel(status)}
                  </span>
                  {isLocked ? (
                    <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-indigo-50 text-indigo-700">
                      Data LOCKED — no further edits
                    </span>
                  ) : null}
                </div>
              </div>
              <div className="mt-2 flex flex-wrap items-center gap-1">
                <button onClick={() => downloadDoc(doc.id)} title="Download" className="p-1.5 rounded hover:bg-blue-50 text-blue-600">
                  <Download className="w-3.5 h-3.5" />
                </button>
                {canSubmit ? (
                  <button onClick={() => submitForReview(doc.id)} title="Submit for review" className="p-1.5 rounded hover:bg-amber-50 text-amber-600">
                    <Send className="w-3.5 h-3.5" />
                  </button>
                ) : null}
                {canReview ? (
                  <>
                    <button onClick={() => approveDocument(doc.id)} title="Approve" className="p-1.5 rounded hover:bg-emerald-50 text-emerald-600">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                    </button>
                    <button onClick={() => rejectDocument(doc.id)} title="Reject" className="p-1.5 rounded hover:bg-red-50 text-red-600">
                      <XCircle className="w-3.5 h-3.5" />
                    </button>
                  </>
                ) : null}
                {canDelete ? (
                  <button onClick={() => deleteDoc(doc.id, status)} title="Delete" className="p-1.5 rounded hover:bg-red-50 text-red-600">
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                ) : null}
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}
