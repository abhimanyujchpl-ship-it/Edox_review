import { useEffect, useMemo, useState } from "react";
import {
  Alert,
  Box,
  Button,
  CardContent,
  Chip,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  Grid,
  IconButton,
  InputAdornment,
  Stack,
  Table,
  TableBody,
  TableCell,
  TableContainer,
  TableHead,
  TablePagination,
  TableRow,
  TextField,
  MenuItem,
  Typography
} from "@mui/material";
import AddIcon from "@mui/icons-material/Add";
import DeleteIcon from "@mui/icons-material/Delete";
import DownloadIcon from "@mui/icons-material/Download";
import EditIcon from "@mui/icons-material/Edit";
import FilterAltIcon from "@mui/icons-material/FilterAlt";
import SearchIcon from "@mui/icons-material/Search";
import UploadFileIcon from "@mui/icons-material/UploadFile";
import { GlassCard } from "../../components/GlassCard";
import { authHeaders, useAuth } from "../../app/auth/AuthContext";

const API_URL = import.meta.env.VITE_API_URL ?? "http://localhost:3001/api";

type Challan = {
  id: string;
  challanNo: string;
  challanDate: string | null;
  section: string | null;
  taxDeposited: string;
  interest: string | null;
  fee: string | null;
  otherAmount: string | null;
  totalAmount: string;
  bsrCode: string | null;
  verificationResult: string | null;
  interestAllocatedQ: string | null;
  otherAllocatedQ: string | null;
};

type PortalPaymentHistoryRow = {
  id: string;
  financialYear: string;
  cin: string | null;
  bankReferenceNumber: string | null;
  assessmentYear: string | null;
  paymentType: string | null;
  amount: string | null;
  paymentDateTime: string | null;
  paymentDateTimeText: string | null;
  actionAvailable: boolean;
  updatedAt: string;
};

type ChallanFormData = {
  challanNo: string;
  challanDate: string;
  section: string;
  taxDeposited: string;
  interest: string;
  fee: string;
  otherAmount: string;
  totalAmount: string;
  bsrCode: string;
  verificationResult: string;
  interestAllocatedQ: string;
  otherAllocatedQ: string;
};

type ChallanFilters = {
  challanNo: string;
  section: string;
  bsrCode: string;
  verificationResult: string;
};

type FinancialYearOption = {
  value: string;
  label: string;
};

const emptyForm: ChallanFormData = {
  challanNo: "",
  challanDate: "",
  section: "",
  taxDeposited: "0",
  interest: "0",
  fee: "0",
  otherAmount: "0",
  totalAmount: "0",
  bsrCode: "",
  verificationResult: "",
  interestAllocatedQ: "",
  otherAllocatedQ: ""
};

const emptyFilters: ChallanFilters = {
  challanNo: "",
  section: "",
  bsrCode: "",
  verificationResult: ""
};

const PORTAL_URL = "https://eportal.incometax.gov.in/iec/foservices/#/login";

function buildFinancialYearOptions(): FinancialYearOption[] {
  const currentYear = new Date().getFullYear();
  const startYears = [currentYear - 2, currentYear - 1, currentYear, currentYear + 1];
  return startYears.map((startYear) => {
    const endYear = startYear + 1;
    const value = `${startYear}-${String(endYear).slice(-2)}`;
    return {
      value,
      label: `FY ${value}`
    };
  });
}

async function downloadWorkbook(args: { token: string; workspaceId: string; companyId: string; path: string; filename: string }) {
  const res = await fetch(`${API_URL}${args.path}`, {
    headers: authHeaders(args.token, args.workspaceId, args.companyId)
  });
  if (!res.ok) {
    let errorMessage = `Download failed (${res.status})`;
    try {
      const json = await res.json();
      errorMessage = json?.message ?? errorMessage;
    } catch {
      // Keep the generic message.
    }
    throw new Error(errorMessage);
  }

  const blob = await res.blob();
  const url = window.URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = args.filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.URL.revokeObjectURL(url);
}

async function importWorkbook(args: { token: string; workspaceId: string; companyId: string; file: File }) {
  const formData = new FormData();
  formData.append("file", args.file);
  const res = await fetch(`${API_URL}/challans/import`, {
    method: "POST",
    headers: authHeaders(args.token, args.workspaceId, args.companyId),
    body: formData
  });

  let json: any = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }

  if (!res.ok) {
    throw new Error(json?.message ?? "Import failed");
  }

  return json as { total?: number; inserted?: number };
}

export function ChallanModulePage() {
  const { apiClient, token, activeWorkspaceId, activeClientId } = useAuth();
  const ready = useMemo(() => Boolean(token && activeWorkspaceId && activeClientId), [token, activeWorkspaceId, activeClientId]);
  const [challans, setChallans] = useState<Challan[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState("");
  const [filters, setFilters] = useState<ChallanFilters>(emptyFilters);
  const [page, setPage] = useState(0);
  const [rowsPerPage, setRowsPerPage] = useState(50);
  const [total, setTotal] = useState(0);
  const [dialogOpen, setDialogOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formData, setFormData] = useState<ChallanFormData>(emptyForm);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [importFile, setImportFile] = useState<File | null>(null);
  const [financialYear, setFinancialYear] = useState(buildFinancialYearOptions()[2]?.value ?? "");
  const [portalUsername, setPortalUsername] = useState("");
  const [portalPassword, setPortalPassword] = useState("");
  const [portalHistoryRows, setPortalHistoryRows] = useState<PortalPaymentHistoryRow[]>([]);
  const [portalHistoryLoading, setPortalHistoryLoading] = useState(false);
  const [portalHistorySearch, setPortalHistorySearch] = useState("");
  const [portalHistoryDownloadDialogOpen, setPortalHistoryDownloadDialogOpen] = useState(false);
  const [portalHistoryDownloadTarget, setPortalHistoryDownloadTarget] = useState<PortalPaymentHistoryRow | null>(null);
  const [portalDownloadUsername, setPortalDownloadUsername] = useState("");
  const [portalDownloadPassword, setPortalDownloadPassword] = useState("");
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<"import" | "template" | "data" | "portal" | "portal-history-sync" | "portal-history-download" | null>(null);
  const financialYearOptions = useMemo(() => buildFinancialYearOptions(), []);

  const loadPortalPaymentHistory = async () => {
    if (!ready) return;
    setPortalHistoryLoading(true);
    try {
      const res = await apiClient.get(`/challans/portal/payment-history?financialYear=${encodeURIComponent(financialYear)}`);
      const data = res.data as { rows?: PortalPaymentHistoryRow[] };
      setPortalHistoryRows(data.rows ?? []);
    } catch (err) {
      console.error(err);
      const message = (err as any)?.response?.data?.message || (err instanceof Error ? err.message : "Failed to load portal payment history.");
      setStatusError(message);
    } finally {
      setPortalHistoryLoading(false);
    }
  };

  const portalHistoryFilteredRows = useMemo(() => {
    const q = portalHistorySearch.trim().toLowerCase();
    if (!q) return portalHistoryRows;
    return portalHistoryRows.filter((row) =>
      [row.cin, row.bankReferenceNumber, row.assessmentYear, row.paymentType, row.amount, row.paymentDateTimeText]
        .map((value) => String(value ?? "").toLowerCase())
        .join(" ")
        .includes(q)
    );
  }, [portalHistoryRows, portalHistorySearch]);

  useEffect(() => {
    if (!ready) return;
    loadChallans();
    void loadPortalPaymentHistory();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, page, rowsPerPage, search, filters, financialYear]);

  useEffect(() => {
    if (!ready) setLoading(false);
  }, [ready]);

  const hasFilters = useMemo(
    () => Boolean(search.trim() || filters.challanNo.trim() || filters.section.trim() || filters.bsrCode.trim() || filters.verificationResult.trim()),
    [search, filters]
  );

  const loadChallans = async () => {
    if (!ready) return;
    setLoading(true);
    try {
      const params = new URLSearchParams({
        page: String(page + 1),
        limit: String(rowsPerPage)
      });
      const trimmedSearch = search.trim();
      if (trimmedSearch) params.set("search", trimmedSearch);
      const trimmedChallanNo = filters.challanNo.trim();
      const trimmedSection = filters.section.trim();
      const trimmedBsrCode = filters.bsrCode.trim();
      const trimmedVerificationResult = filters.verificationResult.trim();
      if (trimmedChallanNo) params.set("challanNo", trimmedChallanNo);
      if (trimmedSection) params.set("section", trimmedSection);
      if (trimmedBsrCode) params.set("bsrCode", trimmedBsrCode);
      if (trimmedVerificationResult) params.set("verificationResult", trimmedVerificationResult);

      const res = await apiClient.get(`/challans?${params.toString()}`);
      const data = res.data as { challans?: Challan[]; total?: number };
      setChallans(data.challans ?? []);
      setTotal(data.total ?? 0);
    } catch (err) {
      console.error(err);
      setStatusError("Failed to load challans");
    } finally {
      setLoading(false);
    }
  };

  const handleAdd = () => {
    setEditingId(null);
    setFormData(emptyForm);
    setDialogOpen(true);
  };

  const handleEdit = (challan: Challan) => {
    setEditingId(challan.id);
    setFormData({
      challanNo: challan.challanNo,
      challanDate: challan.challanDate ? new Date(challan.challanDate).toISOString().split("T")[0] : "",
      section: challan.section || "",
      taxDeposited: challan.taxDeposited,
      interest: challan.interest || "0",
      fee: challan.fee || "0",
      otherAmount: challan.otherAmount || "0",
      totalAmount: challan.totalAmount,
      bsrCode: challan.bsrCode || "",
      verificationResult: challan.verificationResult || "",
      interestAllocatedQ: challan.interestAllocatedQ || "",
      otherAllocatedQ: challan.otherAllocatedQ || ""
    });
    setDialogOpen(true);
  };

  const handleSave = async () => {
    try {
      setStatusMessage(null);
      setStatusError(null);
      if (editingId) {
        await apiClient.put(`/challans/${editingId}`, formData);
      } else {
        await apiClient.post("/challans", formData);
      }
      setDialogOpen(false);
      await loadChallans();
      setStatusMessage(editingId ? "Challan updated successfully." : "Challan created successfully.");
    } catch (err) {
      console.error(err);
      setStatusError("Failed to save challan");
    }
  };

  const handleDeleteClick = (id: string) => {
    setDeletingId(id);
    setDeleteDialogOpen(true);
  };

  const handleDeleteConfirm = async () => {
    if (!deletingId) return;
    try {
      await apiClient.delete(`/challans/${deletingId}`);
      setDeleteDialogOpen(false);
      setDeletingId(null);
      await loadChallans();
      setStatusMessage("Challan deleted successfully.");
    } catch (err) {
      console.error(err);
      setStatusError("Failed to delete challan");
    }
  };

  const handleDownloadTemplate = async () => {
    if (!token || !activeWorkspaceId || !activeClientId) return;
    setBusyAction("template");
    setStatusMessage(null);
    setStatusError(null);
    try {
      await downloadWorkbook({
        token,
        workspaceId: activeWorkspaceId,
        companyId: activeClientId,
        path: "/challans/export/template",
        filename: "Challan_Template.xlsx"
      });
      setStatusMessage("Template downloaded.");
    } catch (err) {
      console.error(err);
      setStatusError(err instanceof Error ? err.message : "Failed to download template");
    } finally {
      setBusyAction(null);
    }
  };

  const handleDownloadData = async () => {
    if (!token || !activeWorkspaceId || !activeClientId) return;
    setBusyAction("data");
    setStatusMessage(null);
    setStatusError(null);
    try {
      await downloadWorkbook({
        token,
        workspaceId: activeWorkspaceId,
        companyId: activeClientId,
        path: "/challans/export/data",
        filename: "Challan_Data.xlsx"
      });
      setStatusMessage("Challan data downloaded.");
    } catch (err) {
      console.error(err);
      setStatusError(err instanceof Error ? err.message : "Failed to download challan data");
    } finally {
      setBusyAction(null);
    }
  };

  const handleImport = async () => {
    if (!importFile || !token || !activeWorkspaceId || !activeClientId) return;
    setBusyAction("import");
    setStatusMessage(null);
    setStatusError(null);
    try {
      const result = await importWorkbook({
        token,
        workspaceId: activeWorkspaceId,
        companyId: activeClientId,
        file: importFile
      });
      setImportFile(null);
      await loadChallans();
      setStatusMessage(`Imported ${result.inserted ?? 0} challan rows from ${result.total ?? 0} spreadsheet rows.`);
    } catch (err) {
      console.error(err);
      setStatusError(err instanceof Error ? err.message : "Failed to import challan file");
    } finally {
      setBusyAction(null);
    }
  };

  const handlePortalAutoImport = async () => {
    if (!portalUsername.trim() || !portalPassword.trim()) {
      setStatusError("Portal username and password are required.");
      return;
    }
    if (!token || !activeWorkspaceId || !activeClientId) {
      setStatusError("Select a workspace and client before downloading challans.");
      return;
    }
    setBusyAction("portal");
    setStatusMessage(null);
    setStatusError(null);
    try {
      const res = await apiClient.post("/challans/portal/auto-import", {
        financialYear,
        username: portalUsername.trim(),
        password: portalPassword,
        portalUrl: PORTAL_URL,
        showBrowser: true
      });
      const data = res.data as { inserted?: number; total?: number; financialYear?: string; source?: string };
      setPortalPassword("");
      await loadChallans();
      await loadPortalPaymentHistory();
      setStatusMessage(
        `Portal download completed for ${data.financialYear ?? financialYear} via ${data.source ?? "portal"}: inserted ${data.inserted ?? 0} of ${data.total ?? 0} rows.`
      );
    } catch (err) {
      console.error(err);
      const message = err instanceof Error ? err.message : "Portal auto-import failed";
      setStatusError(message);
    } finally {
      setBusyAction(null);
    }
  };

  const handlePortalHistorySync = async () => {
    if (!portalUsername.trim() || !portalPassword.trim()) {
      setStatusError("Portal username and password are required.");
      return;
    }
    if (!token || !activeWorkspaceId || !activeClientId) {
      setStatusError("Select a workspace and client before syncing portal payment history.");
      return;
    }
    setBusyAction("portal-history-sync");
    setStatusMessage(null);
    setStatusError(null);
    try {
      const res = await apiClient.post("/challans/portal/payment-history/sync", {
        financialYear,
        username: portalUsername.trim(),
        password: portalPassword,
        portalUrl: PORTAL_URL,
        showBrowser: true
      });
      const data = res.data as { upserted?: number; totalRows?: number; financialYear?: string };
      setPortalPassword("");
      await loadPortalPaymentHistory();
      setStatusMessage(
        `Portal payment history synced for ${data.financialYear ?? financialYear}: ${data.upserted ?? 0} rows updated from ${data.totalRows ?? 0} scraped rows.`
      );
    } catch (err) {
      console.error(err);
      const message = (err as any)?.response?.data?.message || (err instanceof Error ? err.message : "Portal payment history sync failed");
      setStatusError(message);
    } finally {
      setBusyAction(null);
    }
  };

  const openPortalHistoryDownloadDialog = (row: PortalPaymentHistoryRow) => {
    setPortalHistoryDownloadTarget(row);
    setPortalDownloadUsername(portalUsername.trim());
    setPortalDownloadPassword("");
    setPortalHistoryDownloadDialogOpen(true);
  };

  const handlePortalHistoryDownload = async () => {
    if (!portalHistoryDownloadTarget) return;
    if (!portalDownloadUsername.trim() || !portalDownloadPassword.trim()) {
      setStatusError("Portal username and password are required for challan download.");
      return;
    }
    if (!token || !activeWorkspaceId || !activeClientId) {
      setStatusError("Select a workspace and client before downloading challan.");
      return;
    }

    setBusyAction("portal-history-download");
    setStatusMessage(null);
    setStatusError(null);
    try {
      const res = await fetch(`${API_URL}/challans/portal/payment-history/${portalHistoryDownloadTarget.id}/download`, {
        method: "POST",
        headers: {
          ...authHeaders(token, activeWorkspaceId, activeClientId),
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          username: portalDownloadUsername.trim(),
          password: portalDownloadPassword,
          portalUrl: PORTAL_URL,
          showBrowser: true
        })
      });

      if (!res.ok) {
        let msg = `Download failed (${res.status})`;
        try {
          const json = await res.json();
          msg = json?.message ?? msg;
        } catch {
          // Keep generic fallback
        }
        throw new Error(msg);
      }

      const blob = await res.blob();
      const contentDisposition = res.headers.get("content-disposition") || "";
      const fileNameMatch = contentDisposition.match(/filename=\"?([^\";]+)\"?/i);
      const filename = fileNameMatch?.[1] || `portal_challan_${portalHistoryDownloadTarget.financialYear}.pdf`;
      const url = window.URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.href = url;
      link.download = filename;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.URL.revokeObjectURL(url);

      setPortalHistoryDownloadDialogOpen(false);
      setPortalDownloadPassword("");
      setStatusMessage(`Challan downloaded for CIN ${portalHistoryDownloadTarget.cin || "-"}.`);
    } catch (err) {
      console.error(err);
      const message = (err as any)?.response?.data?.message || (err instanceof Error ? err.message : "Failed to download portal challan");
      setStatusError(message);
    } finally {
      setBusyAction(null);
    }
  };

  const handleOpenPortal = () => {
    window.open(PORTAL_URL, "_blank", "noopener,noreferrer");
    setStatusMessage(`Opened the official portal for ${financialYear}. You can use Portal Credentials & Actions to sync history or download/import challans.`);
  };

  const clearFilters = () => {
    setSearch("");
    setFilters(emptyFilters);
    setPage(0);
  };

  const formatDate = (date: string | null) => {
    if (!date) return "-";
    return new Date(date).toLocaleDateString("en-IN");
  };

  const formatAmount = (amount: string | null) => {
    if (!amount) return "-";
    const value = Number.parseFloat(amount);
    if (!Number.isFinite(value)) return "-";
    return `Rs. ${value.toLocaleString("en-IN", { maximumFractionDigits: 0 })}`;
  };

  const formatPortalDate = (iso: string | null, text: string | null) => {
    if (text?.trim()) {
      const [datePart] = text.trim().split(/\s+/);
      return datePart || "-";
    }
    if (!iso) return "-";
    return new Date(iso).toLocaleDateString("en-IN");
  };

  const formatPortalTime = (iso: string | null, text: string | null) => {
    if (text?.trim()) {
      const parts = text.trim().split(/\s+/);
      return parts.length >= 2 ? parts.slice(1).join(" ") : "-";
    }
    if (!iso) return "-";
    return new Date(iso).toLocaleTimeString("en-IN");
  };

  const stickyHeadCellSx = {
    fontWeight: 800,
    bgcolor: "#F8FBFF",
    borderBottomColor: "divider"
  };

  const filterCellSx = {
    bgcolor: "#FFFFFF",
    position: "sticky" as const,
    top: 48,
    zIndex: 2,
    borderBottomColor: "divider"
  };

  return (
    <Box className="vfx-pop" sx={{ display: "grid", gap: 2.2 }}>
      {!ready ? <Alert severity="warning">Select a workspace and client before downloading or importing challans.</Alert> : null}
      {statusMessage ? <Alert severity="success">{statusMessage}</Alert> : null}
      {statusError ? <Alert severity="error">{statusError}</Alert> : null}

      <GlassCard sx={{ overflow: "hidden" }}>
        <Box
          sx={{
            p: { xs: 2.2, md: 2.6 },
            background: "linear-gradient(135deg, rgba(17, 48, 94, 0.96), rgba(29, 78, 216, 0.88) 58%, rgba(14, 116, 144, 0.86))",
            color: "#FFFFFF"
          }}
        >
          <Box sx={{ display: "flex", justifyContent: "space-between", gap: 1.5, alignItems: { xs: "stretch", md: "center" }, flexWrap: "wrap" }}>
            <Box sx={{ maxWidth: 640 }}>
              <Typography variant="overline" sx={{ opacity: 0.82, fontWeight: 900, letterSpacing: 1.4, lineHeight: 1 }}>
                Challan Register
              </Typography>
              <Typography variant="h4" sx={{ fontWeight: 950, letterSpacing: -0.6, mt: 0.45, fontSize: { xs: "1.7rem", md: "2.25rem" } }}>
                Challan Paid Details
              </Typography>
              <Stack direction="row" spacing={1} sx={{ mt: 1.35, flexWrap: "wrap" }}>
                <Chip label={`${challans.length} visible`} sx={{ bgcolor: "rgba(255,255,255,0.16)", color: "#fff", fontWeight: 700 }} />
                <Chip label={`${total} total`} sx={{ bgcolor: "rgba(255,255,255,0.16)", color: "#fff", fontWeight: 700 }} />
                <Chip
                  label={hasFilters ? "Filters active" : "All records"}
                  sx={{ bgcolor: "rgba(255,255,255,0.16)", color: "#fff", fontWeight: 700 }}
                />
              </Stack>
            </Box>

            <Stack direction={{ xs: "column", sm: "row" }} spacing={0.9} sx={{ alignItems: "stretch" }}>
              <Button
                variant="contained"
                startIcon={<AddIcon />}
                onClick={handleAdd}
                disabled={!ready}
                sx={{ textTransform: "none", minWidth: 132 }}
              >
                Add Challan
              </Button>
            </Stack>
          </Box>
        </Box>
      </GlassCard>

      <GlassCard>
        <CardContent sx={{ p: 3 }}>
          <Typography sx={{ fontWeight: 900, mb: 1.2 }}>Import Template / Export Data</Typography>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ alignItems: { sm: "center" }, flexWrap: "wrap" }}>
            <Button
              variant="outlined"
              onClick={handleDownloadTemplate}
              startIcon={<DownloadIcon />}
              disabled={!ready || busyAction !== null}
              sx={{ textTransform: "none" }}
            >
              Download Template
            </Button>
            <Button
              variant="outlined"
              onClick={handleDownloadData}
              startIcon={<DownloadIcon />}
              disabled={!ready || busyAction !== null}
              sx={{ textTransform: "none" }}
            >
              Export Challan Data
            </Button>
            <Button
              variant="outlined"
              component="label"
              startIcon={<UploadFileIcon />}
              disabled={!ready || busyAction === "import"}
              sx={{ textTransform: "none" }}
            >
              Select Import File
              <input hidden type="file" accept=".xlsx,.xls,.csv" onChange={(e) => setImportFile(e.target.files?.[0] ?? null)} />
            </Button>
            <Button
              variant="contained"
              startIcon={<UploadFileIcon />}
              onClick={handleImport}
              disabled={!ready || !importFile || busyAction === "import"}
              sx={{ textTransform: "none" }}
            >
              Import Template
            </Button>
            <Chip label={`Selected: ${importFile ? importFile.name : "None"}`} sx={{ ml: { sm: "auto" }, maxWidth: 380 }} />
          </Stack>
        </CardContent>
      </GlassCard>

      <GlassCard>
        <CardContent sx={{ p: 3 }}>
          <Stack direction={{ xs: "column", md: "row" }} spacing={1.2} sx={{ justifyContent: "space-between", alignItems: { md: "center" }, mb: 1.4 }}>
            <Box>
              <Typography sx={{ fontWeight: 900 }}>Portal Credentials & Sync</Typography>
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                Separate control center for e-Portal sync and challan download/import.
              </Typography>
            </Box>
            <Chip label={`FY ${financialYear}`} sx={{ fontWeight: 700 }} />
          </Stack>
          <Grid container spacing={1.2}>
            <Grid item xs={12} sm={4} md={3}>
              <TextField
                select
                size="small"
                fullWidth
                label="Financial Year"
                value={financialYear}
                onChange={(e) => setFinancialYear(e.target.value)}
              >
                {financialYearOptions.map((option) => (
                  <MenuItem key={option.value} value={option.value}>
                    {option.label}
                  </MenuItem>
                ))}
              </TextField>
            </Grid>
            <Grid item xs={12} sm={8} md={3}>
              <TextField
                size="small"
                fullWidth
                label="Portal Username"
                value={portalUsername}
                onChange={(e) => setPortalUsername(e.target.value)}
                autoComplete="off"
              />
            </Grid>
            <Grid item xs={12} sm={8} md={3}>
              <TextField
                size="small"
                fullWidth
                type="password"
                label="Portal Password"
                value={portalPassword}
                onChange={(e) => setPortalPassword(e.target.value)}
                autoComplete="new-password"
              />
            </Grid>
            <Grid item xs={12} sm={4} md={3}>
              <TextField size="small" fullWidth label="Portal URL" value={PORTAL_URL} InputProps={{ readOnly: true }} />
            </Grid>
          </Grid>
          <Stack direction={{ xs: "column", sm: "row" }} spacing={1} sx={{ mt: 1.4, alignItems: { sm: "center" }, flexWrap: "wrap" }}>
            <Button variant="outlined" onClick={handleOpenPortal} sx={{ textTransform: "none" }}>
              Open Portal
            </Button>
            <Button variant="outlined" onClick={handlePortalHistorySync} disabled={busyAction === "portal-history-sync" || !ready} sx={{ textTransform: "none" }}>
              {busyAction === "portal-history-sync" ? "Syncing..." : "Sync Payment History"}
            </Button>
            <Button variant="contained" onClick={handlePortalAutoImport} disabled={busyAction === "portal" || !ready} sx={{ textTransform: "none" }}>
              {busyAction === "portal" ? "Downloading..." : "Download + Import Challans"}
            </Button>
          </Stack>
        </CardContent>
      </GlassCard>

      <GlassCard>
        <CardContent sx={{ p: 3 }}>
          <Stack direction={{ xs: "column", md: "row" }} spacing={1} sx={{ justifyContent: "space-between", alignItems: { md: "center" }, mb: 1.4 }}>
            <Typography sx={{ fontWeight: 900 }}>Challan Table View</Typography>
            <Chip label="Manual / Imported Challan Records" sx={{ fontWeight: 700 }} />
          </Stack>
          <Stack direction={{ xs: "column", lg: "row" }} spacing={1.5} sx={{ mb: 2, alignItems: { lg: "center" } }}>
            <TextField
              fullWidth
              size="small"
              placeholder="Search by challan no, BSR code, or section"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
              InputProps={{
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon fontSize="small" />
                  </InputAdornment>
                )
              }}
              sx={{ maxWidth: 520 }}
            />
            <Stack direction="row" spacing={1} sx={{ flexWrap: "wrap" }}>
              <Button
                variant="text"
                startIcon={<FilterAltIcon />}
                onClick={clearFilters}
                disabled={!hasFilters}
                sx={{ textTransform: "none" }}
              >
                Clear filters
              </Button>
            </Stack>
          </Stack>

          {loading ? (
            <Box sx={{ display: "flex", justifyContent: "center", py: 5 }}>
              <CircularProgress />
            </Box>
          ) : (
            <>
              <TableContainer sx={{ maxHeight: 640, border: "1px solid", borderColor: "divider", borderRadius: 2 }}>
                <Table stickyHeader size="small">
                  <TableHead>
                    <TableRow>
                      <TableCell sx={{ ...stickyHeadCellSx, position: "sticky", top: 0, zIndex: 3 }}>Actions</TableCell>
                      <TableCell sx={{ ...stickyHeadCellSx, position: "sticky", top: 0, zIndex: 3 }}>Unique ID</TableCell>
                      <TableCell sx={{ ...stickyHeadCellSx, position: "sticky", top: 0, zIndex: 3 }}>Challan Date</TableCell>
                      <TableCell sx={{ ...stickyHeadCellSx, position: "sticky", top: 0, zIndex: 3 }} align="right">
                        Income Tax
                      </TableCell>
                      <TableCell sx={{ ...stickyHeadCellSx, position: "sticky", top: 0, zIndex: 3 }} align="right">
                        Surcharge
                      </TableCell>
                      <TableCell sx={{ ...stickyHeadCellSx, position: "sticky", top: 0, zIndex: 3 }} align="right">
                        Education Cess
                      </TableCell>
                      <TableCell sx={{ ...stickyHeadCellSx, position: "sticky", top: 0, zIndex: 3 }} align="right">
                        Interest
                      </TableCell>
                      <TableCell sx={{ ...stickyHeadCellSx, position: "sticky", top: 0, zIndex: 3 }} align="right">
                        Others
                      </TableCell>
                      <TableCell sx={{ ...stickyHeadCellSx, position: "sticky", top: 0, zIndex: 3 }} align="right">
                        Total Amount
                      </TableCell>
                      <TableCell sx={{ ...stickyHeadCellSx, position: "sticky", top: 0, zIndex: 3 }}>Challan Serial No</TableCell>
                      <TableCell sx={{ ...stickyHeadCellSx, position: "sticky", top: 0, zIndex: 3 }}>BSR Code</TableCell>
                      <TableCell sx={{ ...stickyHeadCellSx, position: "sticky", top: 0, zIndex: 3 }}>Section</TableCell>
                      <TableCell sx={{ ...stickyHeadCellSx, position: "sticky", top: 0, zIndex: 3 }}>Interest Allocated to Quarter</TableCell>
                      <TableCell sx={{ ...stickyHeadCellSx, position: "sticky", top: 0, zIndex: 3 }}>Other Allocated to Quarter</TableCell>
                    </TableRow>
                    <TableRow>
                      <TableCell sx={filterCellSx} />
                      <TableCell sx={filterCellSx} />
                      <TableCell sx={filterCellSx} />
                      <TableCell sx={filterCellSx} />
                      <TableCell sx={filterCellSx} />
                      <TableCell sx={filterCellSx} />
                      <TableCell sx={filterCellSx} />
                      <TableCell sx={filterCellSx} />
                      <TableCell sx={filterCellSx} />
                      <TableCell sx={filterCellSx}>
                        <TextField
                          variant="standard"
                          size="small"
                          fullWidth
                          placeholder="Filter challan no"
                          value={filters.challanNo}
                          onChange={(e) => {
                            setFilters((prev) => ({ ...prev, challanNo: e.target.value }));
                            setPage(0);
                          }}
                        />
                      </TableCell>
                      <TableCell sx={filterCellSx}>
                        <TextField
                          variant="standard"
                          size="small"
                          fullWidth
                          placeholder="Filter BSR"
                          value={filters.bsrCode}
                          onChange={(e) => {
                            setFilters((prev) => ({ ...prev, bsrCode: e.target.value }));
                            setPage(0);
                          }}
                        />
                      </TableCell>
                      <TableCell sx={filterCellSx}>
                        <TextField
                          variant="standard"
                          size="small"
                          fullWidth
                          placeholder="Filter section"
                          value={filters.section}
                          onChange={(e) => {
                            setFilters((prev) => ({ ...prev, section: e.target.value }));
                            setPage(0);
                          }}
                        />
                      </TableCell>
                      <TableCell sx={filterCellSx} />
                      <TableCell sx={filterCellSx} />
                    </TableRow>
                  </TableHead>
                  <TableBody>
                    {challans.length ? (
                      challans.map((challan) => (
                        <TableRow key={challan.id} hover>
                          <TableCell>
                            <IconButton size="small" onClick={() => handleEdit(challan)} color="primary">
                              <EditIcon fontSize="small" />
                            </IconButton>
                            <IconButton size="small" onClick={() => handleDeleteClick(challan.id)} color="error">
                              <DeleteIcon fontSize="small" />
                            </IconButton>
                          </TableCell>
                          <TableCell sx={{ fontSize: "0.8rem" }}>{challan.id.slice(0, 8)}</TableCell>
                          <TableCell>{formatDate(challan.challanDate)}</TableCell>
                          <TableCell align="right">{formatAmount(challan.taxDeposited)}</TableCell>
                          <TableCell align="right">{formatAmount(challan.fee)}</TableCell>
                          <TableCell align="right">{formatAmount(challan.otherAmount)}</TableCell>
                          <TableCell align="right">{formatAmount(challan.interest)}</TableCell>
                          <TableCell align="right">0</TableCell>
                          <TableCell align="right" sx={{ fontWeight: 700 }}>
                            {formatAmount(challan.totalAmount)}
                          </TableCell>
                          <TableCell>{challan.challanNo}</TableCell>
                          <TableCell>{challan.bsrCode || "-"}</TableCell>
                          <TableCell>{challan.section || "-"}</TableCell>
                          <TableCell>{challan.interestAllocatedQ || "-"}</TableCell>
                          <TableCell>{challan.otherAllocatedQ || "-"}</TableCell>
                        </TableRow>
                      ))
                    ) : (
                      <TableRow>
                        <TableCell colSpan={14} sx={{ py: 6, textAlign: "center", color: "text.secondary" }}>
                          No challans found.
                        </TableCell>
                      </TableRow>
                    )}
                  </TableBody>
                </Table>
              </TableContainer>

              <TablePagination
                component="div"
                count={total}
                page={page}
                onPageChange={(_, newPage) => setPage(newPage)}
                rowsPerPage={rowsPerPage}
                onRowsPerPageChange={(e) => {
                  setRowsPerPage(parseInt(e.target.value, 10));
                  setPage(0);
                }}
                rowsPerPageOptions={[25, 50, 100]}
              />
            </>
          )}
        </CardContent>
      </GlassCard>

      <GlassCard>
        <CardContent sx={{ p: 3 }}>
          <Stack direction={{ xs: "column", md: "row" }} spacing={1.2} sx={{ justifyContent: "space-between", alignItems: { md: "center" }, mb: 1.6 }}>
            <Box>
              <Typography sx={{ fontWeight: 900 }}>Portal Download History Table</Typography>
              <Typography variant="body2" sx={{ color: "text.secondary" }}>
                Download-focused grid from e-Pay Tax Payment History for selected FY.
              </Typography>
            </Box>
            <Stack direction={{ xs: "column", sm: "row" }} spacing={1}>
              <Button
                variant="outlined"
                onClick={() => void loadPortalPaymentHistory()}
                disabled={!ready || portalHistoryLoading}
                sx={{ textTransform: "none" }}
              >
                {portalHistoryLoading ? "Loading..." : "Refresh History"}
              </Button>
            </Stack>
          </Stack>

          <Stack direction={{ xs: "column", md: "row" }} spacing={1.2} sx={{ mb: 1.6, alignItems: { md: "center" } }}>
            <TextField
              size="small"
              fullWidth
              placeholder="Search CIN, Bank Reference Number, AY, payment type..."
              value={portalHistorySearch}
              onChange={(e) => setPortalHistorySearch(e.target.value)}
              InputProps={{
                startAdornment: (
                  <InputAdornment position="start">
                    <SearchIcon fontSize="small" />
                  </InputAdornment>
                )
              }}
            />
            <Chip label={`FY ${financialYear}`} sx={{ fontWeight: 700 }} />
            <Chip label={`${portalHistoryFilteredRows.length} rows`} sx={{ fontWeight: 700 }} />
          </Stack>

          <TableContainer sx={{ maxHeight: 520, border: "1px solid", borderColor: "divider", borderRadius: 2 }}>
            <Table stickyHeader size="small">
              <TableHead>
                <TableRow>
                  <TableCell sx={stickyHeadCellSx}>CIN</TableCell>
                  <TableCell sx={stickyHeadCellSx}>Bank Reference Number</TableCell>
                  <TableCell sx={stickyHeadCellSx}>Assessment Year</TableCell>
                  <TableCell sx={stickyHeadCellSx}>Type of Payment</TableCell>
                  <TableCell sx={stickyHeadCellSx} align="right">
                    Amount
                  </TableCell>
                  <TableCell sx={stickyHeadCellSx}>Payment Date</TableCell>
                  <TableCell sx={stickyHeadCellSx}>Time</TableCell>
                  <TableCell sx={stickyHeadCellSx}>Action</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {portalHistoryFilteredRows.length ? (
                  portalHistoryFilteredRows.map((row) => (
                    <TableRow key={row.id} hover>
                      <TableCell>{row.cin || "-"}</TableCell>
                      <TableCell>{row.bankReferenceNumber || "-"}</TableCell>
                      <TableCell>{row.assessmentYear || "-"}</TableCell>
                      <TableCell>{row.paymentType || "-"}</TableCell>
                      <TableCell align="right">{formatAmount(row.amount)}</TableCell>
                      <TableCell>{formatPortalDate(row.paymentDateTime, row.paymentDateTimeText)}</TableCell>
                      <TableCell>{formatPortalTime(row.paymentDateTime, row.paymentDateTimeText)}</TableCell>
                      <TableCell>
                        <Button
                          size="small"
                          variant="outlined"
                          onClick={() => openPortalHistoryDownloadDialog(row)}
                          disabled={!row.actionAvailable || busyAction === "portal-history-download"}
                          sx={{ textTransform: "none" }}
                        >
                          Download Challan
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))
                ) : (
                  <TableRow>
                    <TableCell colSpan={8} sx={{ py: 4, textAlign: "center", color: "text.secondary" }}>
                      {portalHistoryLoading ? "Loading payment history..." : "No payment history rows match current selection/filter."}
                    </TableCell>
                  </TableRow>
                )}
              </TableBody>
            </Table>
          </TableContainer>
        </CardContent>
      </GlassCard>

      <Dialog open={dialogOpen} onClose={() => setDialogOpen(false)} maxWidth="md" fullWidth>
        <DialogTitle>{editingId ? "Edit Challan" : "Add Challan"}</DialogTitle>
        <DialogContent>
          <Grid container spacing={2} sx={{ mt: 0.5 }}>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                label="Challan Serial No"
                value={formData.challanNo}
                onChange={(e) => setFormData({ ...formData, challanNo: e.target.value })}
                required
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                label="Date of Challan"
                type="date"
                value={formData.challanDate}
                onChange={(e) => setFormData({ ...formData, challanDate: e.target.value })}
                InputLabelProps={{ shrink: true }}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                label="Section"
                value={formData.section}
                onChange={(e) => setFormData({ ...formData, section: e.target.value })}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                label="BSR Code"
                value={formData.bsrCode}
                onChange={(e) => setFormData({ ...formData, bsrCode: e.target.value })}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                label="Deposited - Tax"
                type="number"
                value={formData.taxDeposited}
                onChange={(e) => setFormData({ ...formData, taxDeposited: e.target.value })}
                required
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                label="Interest"
                type="number"
                value={formData.interest}
                onChange={(e) => setFormData({ ...formData, interest: e.target.value })}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                label="Fee"
                type="number"
                value={formData.fee}
                onChange={(e) => setFormData({ ...formData, fee: e.target.value })}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                label="Other Amount"
                type="number"
                value={formData.otherAmount}
                onChange={(e) => setFormData({ ...formData, otherAmount: e.target.value })}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                label="Total Amount Deposited"
                type="number"
                value={formData.totalAmount}
                onChange={(e) => setFormData({ ...formData, totalAmount: e.target.value })}
                required
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                label="Verification Result"
                value={formData.verificationResult}
                onChange={(e) => setFormData({ ...formData, verificationResult: e.target.value })}
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                label="Interest Allocated to Quarter"
                value={formData.interestAllocatedQ}
                onChange={(e) => setFormData({ ...formData, interestAllocatedQ: e.target.value })}
                placeholder="e.g., Q1-2024"
              />
            </Grid>
            <Grid item xs={12} sm={6}>
              <TextField
                fullWidth
                label="Other Allocated to Quarter"
                value={formData.otherAllocatedQ}
                onChange={(e) => setFormData({ ...formData, otherAllocatedQ: e.target.value })}
                placeholder="e.g., Q1-2024"
              />
            </Grid>
          </Grid>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDialogOpen(false)}>Cancel</Button>
          <Button onClick={handleSave} variant="contained">
            {editingId ? "Update" : "Create"}
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={deleteDialogOpen} onClose={() => setDeleteDialogOpen(false)}>
        <DialogTitle>Delete Challan</DialogTitle>
        <DialogContent>
          <Typography>Are you sure you want to delete this challan? This action cannot be undone.</Typography>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setDeleteDialogOpen(false)}>Cancel</Button>
          <Button onClick={handleDeleteConfirm} variant="contained" color="error">
            Delete
          </Button>
        </DialogActions>
      </Dialog>

      <Dialog open={portalHistoryDownloadDialogOpen} onClose={() => setPortalHistoryDownloadDialogOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle>Download Portal Challan</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ pt: 1 }}>
            <Alert severity="info">
              Enter portal credentials to download challan for the selected payment history row.
            </Alert>
            <TextField fullWidth label="CIN" value={portalHistoryDownloadTarget?.cin ?? "-"} InputProps={{ readOnly: true }} />
            <TextField fullWidth label="Bank Reference Number" value={portalHistoryDownloadTarget?.bankReferenceNumber ?? "-"} InputProps={{ readOnly: true }} />
            <TextField
              fullWidth
              label="Portal Username"
              value={portalDownloadUsername}
              onChange={(e) => setPortalDownloadUsername(e.target.value)}
              autoComplete="off"
            />
            <TextField
              fullWidth
              type="password"
              label="Portal Password"
              value={portalDownloadPassword}
              onChange={(e) => setPortalDownloadPassword(e.target.value)}
              autoComplete="new-password"
            />
          </Stack>
        </DialogContent>
        <DialogActions>
          <Button onClick={() => setPortalHistoryDownloadDialogOpen(false)}>Cancel</Button>
          <Button onClick={handlePortalHistoryDownload} variant="contained" disabled={busyAction === "portal-history-download"}>
            Download Challan
          </Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

