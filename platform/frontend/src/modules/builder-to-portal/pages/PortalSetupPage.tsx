import { useEffect, useMemo, useState } from "react";
import { Copy, Download, Plus, Trash2 } from "lucide-react";

import { useToast } from "../../../contexts/ToastContext";
import { builderToPortalApi } from "../api/builderToPortalApi";
import BuilderPageHero from "../components/common/BuilderPageHero";
import PanelCard from "../components/common/PanelCard";
import PortalForm from "../components/forms/PortalForm";
import SimpleTable, { type TableColumn } from "../components/tables/SimpleTable";
import type { BuilderPortal, CreatePortalPayload } from "../types/builderTypes";

const EMPTY_PORTAL: Partial<CreatePortalPayload> = {
  name: "",
  code: "",
  description: "",
  base_url: "",
  login_url: "",
  login_required: true,
  captcha_required: false,
  otp_required: false,
  default_timeout_ms: 30000,
  headless_default: true,
  is_active: true,
  company_id: null,
};

export default function PortalSetupPage() {
  const { success, error: showError } = useToast();
  const [portals, setPortals] = useState<BuilderPortal[]>([]);
  const [selectedPortalId, setSelectedPortalId] = useState<number | null>(null);
  const [form, setForm] = useState<Partial<CreatePortalPayload>>(EMPTY_PORTAL);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);

  const selectedPortal = useMemo(
    () => portals.find((portalItem) => portalItem.id === selectedPortalId) || null,
    [portals, selectedPortalId]
  );

  async function loadPortals() {
    setLoading(true);
    try {
      const list = await builderToPortalApi.listPortals();
      setPortals(list);
      if (list.length > 0 && !selectedPortalId) {
        setSelectedPortalId(list[0].id);
        setForm(list[0]);
      }
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to load portals");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadPortals();
  }, []);

  const columns: TableColumn<BuilderPortal>[] = [
    {
      key: "name",
      header: "Portal",
      render: (row) => (
        <div>
          <p className="font-semibold text-slate-800">{row.name}</p>
          <p className="text-xs text-slate-500">{row.code}</p>
        </div>
      ),
    },
    {
      key: "base_url",
      header: "Base URL",
      render: (row) => <span className="inline-block max-w-[18rem] truncate">{row.base_url}</span>,
    },
    {
      key: "status",
      header: "Status",
      render: (row) => (
        <span
          className={`rounded-full border px-2.5 py-1 text-xs font-semibold ${row.is_active ? "border-emerald-200 bg-emerald-50 text-emerald-700" : "border-slate-200 bg-slate-50 text-slate-600"}`}
        >
          {row.is_active ? "Active" : "Inactive"}
        </span>
      ),
    },
  ];

  async function handleSave() {
    if (!form.name || !form.code || !form.base_url) {
      showError("Portal name, code, and base URL are required.");
      return;
    }
    setSaving(true);
    try {
      if (selectedPortal) {
        await builderToPortalApi.updatePortal(selectedPortal.id, form);
        success("Portal updated.");
      } else {
        await builderToPortalApi.createPortal(form as CreatePortalPayload);
        success("Portal created.");
      }
      await loadPortals();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to save portal.");
    } finally {
      setSaving(false);
    }
  }

  async function handleDelete() {
    if (!selectedPortal) return;
    try {
      await builderToPortalApi.deletePortal(selectedPortal.id);
      success("Portal deleted.");
      setSelectedPortalId(null);
      setForm(EMPTY_PORTAL);
      await loadPortals();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to delete portal.");
    }
  }

  async function handleDuplicate() {
    if (!selectedPortal) return;
    const copyPayload: CreatePortalPayload = {
      name: `${selectedPortal.name} Copy`,
      code: `${selectedPortal.code}-copy`,
      description: selectedPortal.description || "",
      base_url: selectedPortal.base_url,
      login_url: selectedPortal.login_url || "",
      login_required: selectedPortal.login_required,
      captcha_required: selectedPortal.captcha_required,
      otp_required: selectedPortal.otp_required,
      default_timeout_ms: selectedPortal.default_timeout_ms,
      headless_default: selectedPortal.headless_default,
      is_active: selectedPortal.is_active,
      company_id: selectedPortal.company_id,
    };
    try {
      await builderToPortalApi.createPortal(copyPayload);
      success("Portal duplicated.");
      await loadPortals();
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to duplicate portal.");
    }
  }

  async function handleExport() {
    if (!selectedPortal) return;
    try {
      const payload = await builderToPortalApi.exportPortal(selectedPortal.id);
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `${selectedPortal.code}-portal-config.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      success("Portal configuration exported.");
    } catch (err) {
      showError(err instanceof Error ? err.message : "Failed to export portal.");
    }
  }

  return (
    <div className="w-full space-y-6">
      <BuilderPageHero
        title="Portal Setup"
        description="Define portal metadata, auth expectations, and runtime defaults once, then reuse them across workflows and test runs."
        chips={["Reusable Portals", "Auth Flags", "Exportable Config"]}
        actions={
          <button
            type="button"
            className="inline-flex h-10 items-center gap-1.5 rounded-xl bg-slate-900 px-4 text-sm font-semibold text-white shadow-lg shadow-slate-400/40 transition hover:bg-slate-800"
            onClick={() => {
              setSelectedPortalId(null);
              setForm(EMPTY_PORTAL);
            }}
          >
            <Plus className="h-4 w-4" />
            New Portal
          </button>
        }
      />

      <div className="grid gap-5 xl:grid-cols-12">
        <PanelCard
          className="xl:col-span-4 2xl:col-span-3"
          title="Configured Portals"
          subtitle="Reusable portal definitions"
          actions={
            <span className="rounded-full border border-slate-200 bg-slate-50 px-2.5 py-1 text-xs font-semibold text-slate-600">
              {portals.length} total
            </span>
          }
        >
          <SimpleTable
            columns={columns}
            rows={portals}
            emptyMessage={loading ? "Loading portals..." : "No portals created yet."}
          />
          <div className="mt-4 space-y-2">
            {portals.map((portalItem) => (
              <button
                key={portalItem.id}
                type="button"
                onClick={() => {
                  setSelectedPortalId(portalItem.id);
                  setForm(portalItem);
                }}
                className={`w-full rounded-xl border px-3 py-2.5 text-left transition ${selectedPortalId === portalItem.id ? "border-slate-900 bg-slate-900 text-white shadow-sm shadow-slate-400/30" : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"}`}
              >
                <p className="text-sm font-semibold">{portalItem.name}</p>
                <p className={`truncate text-xs ${selectedPortalId === portalItem.id ? "text-slate-200" : "text-slate-500"}`}>
                  {portalItem.base_url}
                </p>
              </button>
            ))}
          </div>
        </PanelCard>

        <PanelCard
          className="xl:col-span-8 2xl:col-span-9"
          title={selectedPortal ? `Edit Portal #${selectedPortal.id}` : "Create Portal"}
          subtitle="Portal-level setup and runtime defaults"
          actions={
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => void handleDuplicate()}
                disabled={!selectedPortal}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Copy className="h-4 w-4" />
                Duplicate
              </button>
              <button
                type="button"
                onClick={() => void handleExport()}
                disabled={!selectedPortal}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-600 transition hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Download className="h-4 w-4" />
                Export
              </button>
              <button
                type="button"
                onClick={() => void handleDelete()}
                disabled={!selectedPortal}
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 text-sm font-medium text-slate-600 transition hover:border-red-200 hover:bg-red-50 hover:text-red-600 disabled:cursor-not-allowed disabled:opacity-60"
              >
                <Trash2 className="h-4 w-4" />
                Delete
              </button>
            </div>
          }
        >
          <PortalForm
            value={form}
            onChange={setForm}
            onSubmit={() => void handleSave()}
            submitting={saving}
            mode={selectedPortal ? "edit" : "create"}
          />
        </PanelCard>
      </div>
    </div>
  );
}
