import { useEffect, useMemo, useState } from 'react';
import api from '../lib/api';
import { Building2, Plus, Edit2, Trash2, Save, X } from 'lucide-react';
import { useCompany } from '../contexts/CompanyContext';
import { useWorkspace } from '../contexts/WorkspaceContext';
import { useToast } from '../contexts/ToastContext';

type SingleCompanyForm = {
  display_name: string;
  tally_company_name: string;
  tally_host: string;
  tally_port: number;
  sync_frequency_minutes: number;
  sync_from_date: string;
  gstin: string;
  branch_name: string;
  reporting_entity_name: string;
  branch_code: string;
  is_primary_reporting_source: boolean;
  enable_einvoice: boolean;
  enable_ewaybill: boolean;
  enable_stock: boolean;
  enable_cost_centre_extraction: boolean;
};

type BranchInput = {
  branch_name: string;
  branch_code: string;
  branch_tally_company_name: string;
  display_name: string;
  tally_host: string;
  tally_port: string;
  sync_from_date: string;
  sync_frequency_minutes: string;
  gstin: string;
  notes: string;
};

type MultiEntityForm = {
  reporting_entity_name: string;
  default_tally_host: string;
  default_tally_port: number;
  default_sync_frequency_minutes: number;
  default_sync_from_date: string;
  gstin: string;
  notes: string;
  enable_einvoice: boolean;
  enable_ewaybill: boolean;
  enable_stock: boolean;
  enable_cost_centre_extraction: boolean;
  primary_branch_index: number;
  branches: BranchInput[];
};

const emptySingleForm = (): SingleCompanyForm => ({
  display_name: '',
  tally_company_name: '',
  tally_host: 'localhost',
  tally_port: 9000,
  sync_frequency_minutes: 30,
  sync_from_date: '',
  gstin: '',
  branch_name: '',
  reporting_entity_name: '',
  branch_code: '',
  is_primary_reporting_source: false,
  enable_einvoice: true,
  enable_ewaybill: true,
  enable_stock: true,
  enable_cost_centre_extraction: false,
});

const emptyBranch = (): BranchInput => ({
  branch_name: '',
  branch_code: '',
  branch_tally_company_name: '',
  display_name: '',
  tally_host: '',
  tally_port: '',
  sync_from_date: '',
  sync_frequency_minutes: '',
  gstin: '',
  notes: '',
});

const emptyEntityForm = (): MultiEntityForm => ({
  reporting_entity_name: '',
  default_tally_host: 'localhost',
  default_tally_port: 9000,
  default_sync_frequency_minutes: 30,
  default_sync_from_date: '',
  gstin: '',
  notes: '',
  enable_einvoice: true,
  enable_ewaybill: true,
  enable_stock: true,
  enable_cost_centre_extraction: false,
  primary_branch_index: 0,
  branches: [emptyBranch()],
});

function toNullable(value: string): string | null {
  const trimmed = String(value || '').trim();
  return trimmed ? trimmed : null;
}

export default function CompaniesPage() {
  const [companies, setCompanies] = useState<any[]>([]);
  const [showForm, setShowForm] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [isMultiBranchMode, setIsMultiBranchMode] = useState(false);
  const [singleForm, setSingleForm] = useState<SingleCompanyForm>(emptySingleForm());
  const [entityForm, setEntityForm] = useState<MultiEntityForm>(emptyEntityForm());
  const { refreshCompanies } = useCompany();
  const { selectedWorkspaceId, selectedWorkspace } = useWorkspace();
  const toast = useToast();

  const load = () => api.get('/companies').then((r) => setCompanies(r.data));
  useEffect(() => {
    load();
  }, []);

  const resetForm = () => {
    setSingleForm(emptySingleForm());
    setEntityForm(emptyEntityForm());
    setEditing(null);
    setShowForm(false);
    setIsMultiBranchMode(false);
  };

  const canCreate = useMemo(() => !!selectedWorkspaceId || !!editing, [selectedWorkspaceId, editing]);

  const save = async () => {
    try {
      if (editing) {
        await api.put(`/companies/${editing.id}`, singleForm);
      } else if (!isMultiBranchMode) {
        await api.post('/companies', { ...singleForm, workspace_id: selectedWorkspaceId });
      } else {
        if (!entityForm.reporting_entity_name.trim()) {
          toast.error('Reporting Entity is required');
          return;
        }
        if (!entityForm.branches.length) {
          toast.error('At least one branch is required');
          return;
        }
        const duplicateCodes = new Set<string>();
        for (let i = 0; i < entityForm.branches.length; i += 1) {
          const row = entityForm.branches[i];
          if (!row.branch_tally_company_name.trim()) {
            toast.error(`Branch ${i + 1}: Branch Tally Name is required`);
            return;
          }
          const code = row.branch_code.trim().toLowerCase();
          if (code) {
            if (duplicateCodes.has(code)) {
              toast.error(`Duplicate Branch Code: ${row.branch_code}`);
              return;
            }
            duplicateCodes.add(code);
          }
        }
        if (
          entityForm.primary_branch_index < 0 ||
          entityForm.primary_branch_index >= entityForm.branches.length
        ) {
          toast.error('Select a valid primary branch');
          return;
        }

        await api.post('/companies/create-entity', {
          workspace_id: selectedWorkspaceId,
          reporting_entity_name: entityForm.reporting_entity_name.trim(),
          default_tally_host: entityForm.default_tally_host.trim() || 'localhost',
          default_tally_port: Number(entityForm.default_tally_port || 9000),
          default_sync_frequency_minutes: Number(entityForm.default_sync_frequency_minutes || 30),
          default_sync_from_date: toNullable(entityForm.default_sync_from_date),
          gstin: toNullable(entityForm.gstin),
          notes: toNullable(entityForm.notes),
          enable_einvoice: entityForm.enable_einvoice,
          enable_ewaybill: entityForm.enable_ewaybill,
          enable_stock: entityForm.enable_stock,
          enable_cost_centre_extraction: entityForm.enable_cost_centre_extraction,
          primary_branch_index: entityForm.primary_branch_index,
          branches: entityForm.branches.map((row) => ({
            branch_name: row.branch_name.trim() || row.display_name.trim() || row.branch_tally_company_name.trim(),
            branch_code: toNullable(row.branch_code),
            branch_tally_company_name: row.branch_tally_company_name.trim(),
            display_name: toNullable(row.display_name),
            tally_host: toNullable(row.tally_host),
            tally_port: row.tally_port.trim() ? Number(row.tally_port) : null,
            sync_from_date: toNullable(row.sync_from_date),
            sync_frequency_minutes: row.sync_frequency_minutes.trim() ? Number(row.sync_frequency_minutes) : null,
            gstin: toNullable(row.gstin),
            notes: toNullable(row.notes),
          })),
        });
      }

      resetForm();
      load();
      refreshCompanies();
    } catch (e: any) {
      toast.error(e.response?.data?.detail || 'Failed to save');
    }
  };

  const del = async (id: number) => {
    if (!confirm('Delete this company?')) return;
    await api.delete(`/companies/${id}`);
    load();
    refreshCompanies();
  };

  const edit = (c: any) => {
    setSingleForm({
      ...emptySingleForm(),
      ...c,
      tally_port: Number(c.tally_port || 9000),
      sync_frequency_minutes: Number(c.sync_frequency_minutes || 30),
    });
    setEditing(c);
    setShowForm(true);
    setIsMultiBranchMode(false);
  };

  const updateBranch = (idx: number, key: keyof BranchInput, value: string) => {
    setEntityForm((prev) => ({
      ...prev,
      branches: prev.branches.map((b, i) => (i === idx ? { ...b, [key]: value } : b)),
    }));
  };

  const addBranch = () => {
    setEntityForm((prev) => ({
      ...prev,
      branches: [...prev.branches, emptyBranch()],
    }));
  };

  const removeBranch = (idx: number) => {
    setEntityForm((prev) => {
      if (prev.branches.length <= 1) return prev;
      const nextBranches = prev.branches.filter((_, i) => i !== idx);
      let nextPrimary = prev.primary_branch_index;
      if (idx === prev.primary_branch_index) {
        nextPrimary = 0;
      } else if (idx < prev.primary_branch_index) {
        nextPrimary -= 1;
      }
      return {
        ...prev,
        branches: nextBranches,
        primary_branch_index: Math.max(0, nextPrimary),
      };
    });
  };

  return (
    <div className="space-y-4 max-w-6xl">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold text-slate-900">Companies</h1>
        <button
          onClick={() => {
            resetForm();
            setShowForm(true);
          }}
          className="h-9 px-4 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition flex items-center gap-1.5 disabled:opacity-50"
          disabled={!selectedWorkspaceId}
        >
          <Plus className="w-3.5 h-3.5" /> Add Company
        </button>
      </div>
      <p className="text-xs text-slate-500">
        Workspace: <span className="font-medium text-slate-700">{selectedWorkspace?.name || 'None selected'}</span>
      </p>

      {showForm && (
        <div className="bg-white rounded-xl border border-slate-200 p-4">
          <div className="flex justify-between mb-3">
            <h3 className="text-sm font-semibold text-slate-800">{editing ? 'Edit Company' : 'New Company'}</h3>
            <button onClick={resetForm}>
              <X className="w-4 h-4 text-slate-400" />
            </button>
          </div>

          {!editing && (
            <label className="inline-flex items-center gap-2 mb-4 text-xs text-slate-700 font-medium">
              <input
                type="checkbox"
                checked={isMultiBranchMode}
                onChange={(e) => setIsMultiBranchMode(e.target.checked)}
                className="rounded border-slate-300"
              />
              Multiple branches
            </label>
          )}

          {!isMultiBranchMode || editing ? (
            <>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {[
                  { key: 'display_name', label: 'Display Name', type: 'text' },
                  { key: 'tally_company_name', label: 'Tally Company Name', type: 'text' },
                  { key: 'tally_host', label: 'Tally Host', type: 'text' },
                  { key: 'tally_port', label: 'Tally Port', type: 'number' },
                  { key: 'sync_frequency_minutes', label: 'Sync Frequency (min)', type: 'number' },
                  { key: 'sync_from_date', label: 'Sync From Date', type: 'date' },
                  { key: 'gstin', label: 'GSTIN', type: 'text' },
                  { key: 'branch_name', label: 'Branch Name', type: 'text' },
                  { key: 'reporting_entity_name', label: 'Reporting Entity', type: 'text' },
                  { key: 'branch_code', label: 'Branch Code', type: 'text' },
                ].map((f) => (
                  <div key={f.key}>
                    <label className="block text-[10px] font-medium text-slate-500 mb-1">{f.label}</label>
                    <input
                      type={f.type}
                      value={(singleForm as any)[f.key] || ''}
                      onChange={(e) =>
                        setSingleForm((prev) => ({
                          ...prev,
                          [f.key]: f.type === 'number' ? Number(e.target.value || 0) : e.target.value,
                        }))
                      }
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500"
                    />
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap gap-4 mt-3">
                {[
                  'enable_einvoice',
                  'enable_ewaybill',
                  'enable_stock',
                  'enable_cost_centre_extraction',
                  'is_primary_reporting_source',
                ].map((k) => (
                  <label key={k} className="flex items-center gap-1.5 text-xs text-slate-600">
                    <input
                      type="checkbox"
                      checked={!!(singleForm as any)[k]}
                      onChange={(e) => setSingleForm((prev) => ({ ...prev, [k]: e.target.checked } as SingleCompanyForm))}
                      className="rounded border-slate-300"
                    />
                    {k
                      .replace('enable_', 'Enable ')
                      .replace('einvoice', 'e-Invoice')
                      .replace('ewaybill', 'e-Way Bill')
                      .replace('stock', 'Stock')
                      .replace('cost_centre_extraction', 'Cost Centre Extraction')
                      .replace('is_primary_reporting_source', 'Primary Reporting Source')}
                  </label>
                ))}
              </div>
            </>
          ) : (
            <>
              <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {[
                  { key: 'reporting_entity_name', label: 'Reporting Entity', type: 'text' },
                  { key: 'default_tally_host', label: 'Default Tally Host', type: 'text' },
                  { key: 'default_tally_port', label: 'Default Tally Port', type: 'number' },
                  { key: 'default_sync_frequency_minutes', label: 'Default Sync Frequency (min)', type: 'number' },
                  { key: 'default_sync_from_date', label: 'Default Sync From Date', type: 'date' },
                  { key: 'gstin', label: 'Default GSTIN', type: 'text' },
                ].map((f) => (
                  <div key={f.key}>
                    <label className="block text-[10px] font-medium text-slate-500 mb-1">{f.label}</label>
                    <input
                      type={f.type}
                      value={(entityForm as any)[f.key] || ''}
                      onChange={(e) =>
                        setEntityForm((prev) => ({
                          ...prev,
                          [f.key]: f.type === 'number' ? Number(e.target.value || 0) : e.target.value,
                        }))
                      }
                      className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500"
                    />
                  </div>
                ))}
              </div>

              <div className="mt-3">
                <label className="block text-[10px] font-medium text-slate-500 mb-1">Default Notes</label>
                <input
                  type="text"
                  value={entityForm.notes}
                  onChange={(e) => setEntityForm((prev) => ({ ...prev, notes: e.target.value }))}
                  className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500"
                />
              </div>

              <div className="flex flex-wrap gap-4 mt-3">
                {['enable_einvoice', 'enable_ewaybill', 'enable_stock', 'enable_cost_centre_extraction'].map((k) => (
                  <label key={k} className="flex items-center gap-1.5 text-xs text-slate-600">
                    <input
                      type="checkbox"
                      checked={!!(entityForm as any)[k]}
                      onChange={(e) => setEntityForm((prev) => ({ ...prev, [k]: e.target.checked }))}
                      className="rounded border-slate-300"
                    />
                    {k
                      .replace('enable_', 'Enable ')
                      .replace('einvoice', 'e-Invoice')
                      .replace('ewaybill', 'e-Way Bill')
                      .replace('stock', 'Stock')
                      .replace('cost_centre_extraction', 'Cost Centre Extraction')}
                  </label>
                ))}
              </div>

              <div className="mt-5 border border-slate-200 rounded-xl p-3">
                <div className="flex items-center justify-between mb-3">
                  <h4 className="text-sm font-semibold text-slate-800">Branches</h4>
                  <button
                    type="button"
                    onClick={addBranch}
                    className="h-8 px-3 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition flex items-center gap-1.5"
                  >
                    <Plus className="w-3.5 h-3.5" /> Add Branch
                  </button>
                </div>

                <div className="space-y-3">
                  {entityForm.branches.map((branch, idx) => (
                    <div key={`branch-${idx}`} className="border border-slate-200 rounded-lg p-3 bg-slate-50/50">
                      <div className="flex items-center justify-between mb-2">
                        <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700">
                          <input
                            type="radio"
                            name="primary_branch"
                            checked={entityForm.primary_branch_index === idx}
                            onChange={() => setEntityForm((prev) => ({ ...prev, primary_branch_index: idx }))}
                          />
                          Primary branch
                        </label>
                        {entityForm.branches.length > 1 && (
                          <button
                            type="button"
                            onClick={() => removeBranch(idx)}
                            className="text-xs text-red-600 hover:text-red-700"
                          >
                            Remove
                          </button>
                        )}
                      </div>

                      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
                        {[
                          { key: 'branch_name', label: 'Branch Name', required: true },
                          { key: 'branch_code', label: 'Branch Code' },
                          { key: 'branch_tally_company_name', label: 'Branch Tally Name', required: true },
                          { key: 'display_name', label: 'Display Name' },
                          { key: 'tally_host', label: 'Tally Host (override)' },
                          { key: 'tally_port', label: 'Tally Port (override)' },
                          { key: 'sync_from_date', label: 'Sync From Date (override)', type: 'date' },
                          { key: 'sync_frequency_minutes', label: 'Sync Frequency (override)' },
                          { key: 'gstin', label: 'GSTIN (override)' },
                        ].map((field) => (
                          <div key={`${idx}-${field.key}`}>
                            <label className="block text-[10px] font-medium text-slate-500 mb-1">
                              {field.label}
                              {field.required ? ' *' : ''}
                            </label>
                            <input
                              type={field.type || 'text'}
                              value={(branch as any)[field.key] || ''}
                              onChange={(e) => updateBranch(idx, field.key as keyof BranchInput, e.target.value)}
                              className="w-full h-9 px-3 rounded-lg border border-slate-200 text-xs focus:outline-none focus:ring-2 focus:ring-primary-500"
                            />
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </>
          )}

          <div className="mt-4 flex gap-2">
            <button
              onClick={save}
              disabled={!canCreate}
              className="h-9 px-5 rounded-lg bg-primary-600 text-white text-xs font-medium hover:bg-primary-700 transition flex items-center gap-1.5 disabled:opacity-50"
            >
              <Save className="w-3.5 h-3.5" /> {editing ? 'Update' : 'Create'}
            </button>
            <button onClick={resetForm} className="h-9 px-4 rounded-lg border border-slate-200 text-xs hover:bg-slate-50 transition">
              Cancel
            </button>
          </div>
        </div>
      )}

      <div className="grid gap-3">
        {companies.map((c) => (
          <div key={c.id} className="bg-white rounded-xl border border-slate-200 p-4 hover:shadow-sm transition-shadow">
            <div className="flex items-start justify-between">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-primary-50 text-primary-600 flex items-center justify-center">
                  <Building2 className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-sm font-semibold text-slate-800">{c.display_name}</h3>
                  <p className="text-[10px] text-slate-400 mt-0.5">
                    Tally: {c.tally_company_name} | {c.tally_host}:{c.tally_port}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5">
                <span
                  className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${c.is_active ? 'bg-emerald-50 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}
                >
                  {c.is_active ? 'Active' : 'Inactive'}
                </span>
                <button onClick={() => edit(c)} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-400 hover:text-primary-500 transition">
                  <Edit2 className="w-3.5 h-3.5" />
                </button>
                <button onClick={() => del(c.id)} className="p-1.5 rounded-lg hover:bg-red-50 text-slate-400 hover:text-red-500 transition">
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
            <div className="flex flex-wrap gap-3 mt-3 text-[10px] text-slate-500">
              {c.gstin && <span>GSTIN: {c.gstin}</span>}
              {c.branch_name && <span>Branch: {c.branch_name}</span>}
              {(c.reporting_entity_name || c.display_name || c.tally_company_name) && (
                <span>Reporting Entity: {c.reporting_entity_name || c.display_name || c.tally_company_name}</span>
              )}
              {c.branch_code && <span>Branch Code: {c.branch_code}</span>}
              {c.is_primary_reporting_source && <span className="text-emerald-700 font-semibold">Primary source</span>}
              <span>Sync: every {c.sync_frequency_minutes}min</span>
              <span>From: {c.sync_from_date || 'N/A'}</span>
              <span>Cost Centre Extraction: {c.enable_cost_centre_extraction ? 'Enabled' : 'Disabled'}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
