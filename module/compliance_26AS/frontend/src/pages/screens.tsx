import React, { useEffect, useRef, useState } from 'react';
import { Badge, Card, GridTable } from '../components/Ui';
import { apiDelete, apiGet, apiPatch, apiPost } from '../lib/api';

type Dashboard = {
  totalClients: number;
  clientsPending26AS: number;
  clientsPendingBooks: number;
  reconciliationInProgress: number;
  completed: number;
  highRiskMismatches: number;
  total26AS: number;
  totalBooks: number;
  recentActivity: Array<{ action: string; createdAt: string; entityName: string }>;
};

type Client = { id: string; pan: string; name: string; entityType: string; status: string; archived: boolean };
type ClientYear = { id: string; clientId: string; financialYear: string; assessmentYear: string; status: string; locked?: boolean };
type Mismatch = { id: string; type: string; riskLevel: string; status: string; reviewed: boolean; ignored: boolean };
type UploadedDocument = {
  id: string;
  clientId: string;
  clientYearId: string;
  name: string;
  type: string;
  sourceTag: string;
  fileSize: number;
  createdAt: string;
};

const MODULE_API_BASE = (globalThis as any).__TAXLENS_26AS_API__ || 'http://127.0.0.1:3210/api/compliance_26as';
const SELECTED_COMPANY_KEY = 'selected_company_id';
const SELECTED_COMPANY_NAME_KEY = 'selected_company_name';

function getEntityContext() {
  const fromGlobal = (globalThis as any).__TAXLENS_26AS_ENTITY__;
  const rawId = localStorage.getItem(SELECTED_COMPANY_KEY);
  const cachedName = localStorage.getItem(SELECTED_COMPANY_NAME_KEY);
  const parsedId = rawId ? Number(rawId) : null;
  const localId = parsedId && Number.isInteger(parsedId) && parsedId > 0 ? parsedId : null;
  const id = fromGlobal?.id ?? localId;
  const name = fromGlobal?.name || cachedName || null;
  return { id, name };
}

function currentFinancialYear() {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const start = month >= 4 ? year : year - 1;
  const endShort = String((start + 1) % 100).padStart(2, '0');
  return `${start}-${endShort}`;
}

function assessmentYearFromFinancialYear(financialYear: string) {
  const parts = financialYear.split('-');
  const start = Number(parts[0]);
  if (!Number.isFinite(start)) return '2026-27';
  const ayStart = start + 1;
  const ayEndShort = String((ayStart + 1) % 100).padStart(2, '0');
  return `${ayStart}-${ayEndShort}`;
}

function buildFinancialYearOptions(count = 8) {
  const now = new Date();
  const year = now.getFullYear();
  const month = now.getMonth() + 1;
  const currentStart = month >= 4 ? year : year - 1;
  const options: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const start = currentStart - i;
    options.push(`${start}-${String((start + 1) % 100).padStart(2, '0')}`);
  }
  return options;
}

function fmt(n: number) {
  return new Intl.NumberFormat('en-IN').format(Math.round(n || 0));
}
function compactYearRange(value: string) {
  const match = String(value || '').match(/^(\d{4})-(\d{4})$/);
  if (!match) return value;
  return `${match[1]}-${match[2].slice(-2)}`;
}
function friendlyColumn(column: string) {
  const source = String(column || '');
  const prefix = source.startsWith('parent_') ? 'Parent ' : source.startsWith('child_') ? 'Child ' : '';
  const raw = source.replace(/^parent_/, '').replace(/^child_/, '');
  return `${prefix}${raw.replace(/_/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase())}`;
}
const PAN_RE = /^[A-Z]{5}[0-9]{4}[A-Z]$/;
const TAN_RE = /^[A-Z]{4}[0-9]{5}[A-Z]$/;
function toErrorMessage(error: unknown) {
  if (error instanceof Error) return error.message;
  return 'Unexpected error';
}

function useClientsYears() {
  const [clients, setClients] = useState<Client[]>([]);
  const [years, setYears] = useState<ClientYear[]>([]);
  const [entityRefreshTick, setEntityRefreshTick] = useState(0);
  async function load() {
    const [allClients, allYears] = await Promise.all([apiGet<Client[]>('/clients'), apiGet<ClientYear[]>('/years')]);
    const entity = getEntityContext();

    if (!entity.id) {
      setClients(allClients);
      setYears(allYears);
      return;
    }

    let selectedClient = allClients.find((c: any) => String((c as any).externalEntityId || '') === String(entity.id));
    if (!selectedClient) {
      selectedClient = await apiPost<Client>('/clients', {
        name: entity.name || `Selected Entity ${entity.id}`,
        pan: 'ABCDE1234F',
        entityType: 'Company',
        contactEmail: '',
        contactPhone: '',
        status: 'Not Started',
        externalEntityId: entity.id
      });
    }

    const entityYears = allYears.filter((y) => y.clientId === selectedClient!.id);
    if (entity.name) {
      localStorage.setItem(SELECTED_COMPANY_NAME_KEY, entity.name);
      (globalThis as any).__TAXLENS_26AS_ENTITY__ = { id: entity.id, name: entity.name };
    } else if (selectedClient?.name) {
      localStorage.setItem(SELECTED_COMPANY_NAME_KEY, selectedClient.name);
      (globalThis as any).__TAXLENS_26AS_ENTITY__ = { id: entity.id, name: selectedClient.name };
    }
    if (entityYears.length === 0) {
      const fy = currentFinancialYear();
      const createdYear = await apiPost<ClientYear>('/years', {
        clientId: selectedClient.id,
        financialYear: fy,
        assessmentYear: assessmentYearFromFinancialYear(fy),
        status: 'Not Started'
      });
      setClients([selectedClient]);
      setYears([createdYear]);
      return;
    }

    setClients([selectedClient]);
    setYears(entityYears);
  }
  useEffect(() => { load(); }, [entityRefreshTick]);
  useEffect(() => {
    function onStorage(event: StorageEvent) {
      if (event.key === SELECTED_COMPANY_KEY) setEntityRefreshTick((x) => x + 1);
    }
    function onEntityChanged() {
      setEntityRefreshTick((x) => x + 1);
    }
    window.addEventListener('storage', onStorage);
    window.addEventListener('taxlens-entity-changed', onEntityChanged as EventListener);
    const interval = window.setInterval(() => {
      const current = localStorage.getItem(SELECTED_COMPANY_KEY);
      const marker = (window as any).__TAXLENS_26AS_LAST_ENTITY__;
      if (current !== marker) {
        (window as any).__TAXLENS_26AS_LAST_ENTITY__ = current;
        setEntityRefreshTick((x) => x + 1);
      }
    }, 1000);
    return () => {
      window.removeEventListener('storage', onStorage);
      window.removeEventListener('taxlens-entity-changed', onEntityChanged as EventListener);
      window.clearInterval(interval);
    };
  }, []);
  return { clients, years, reload: load };
}

export function TaxHubDashboard() {
  const [data, setData] = useState<Dashboard | null>(null);
  const [error, setError] = useState('');
  const entity = getEntityContext();
  useEffect(() => {
    (async () => {
      try {
        setData(await apiGet<Dashboard>('/dashboard'));
      } catch {
        setError('Unable to load dashboard. Start compliance_26AS backend at :3210.');
      }
    })();
  }, []);
  if (error) return <Card title="Tax Hub"><p>{error}</p></Card>;
  if (!data) return <Card title="Tax Hub"><p>Loading...</p></Card>;
  const items = [
    ['Selected Entity', entity.name || 'Not Selected'], ['Pending 26AS', data.clientsPending26AS], ['Pending Books', data.clientsPendingBooks], ['In Progress', data.reconciliationInProgress],
    ['Completed', data.completed], ['High Risk', data.highRiskMismatches], ['26AS TDS', fmt(data.total26AS)], ['Books TDS', fmt(data.totalBooks)]
  ];
  return (
    <div className="panel">
      <div className="grid">{items.map(([k, v]) => <Card key={String(k)} title={String(k)} value={String(v)} tone="mint" />)}</div>
      <Card title="Recent Activity"><GridTable columns={['Event', 'Entity', 'At']} rows={data.recentActivity.slice(0, 10).map((x) => ({ Event: x.action, Entity: x.entityName, At: new Date(x.createdAt).toLocaleString() }))} /></Card>
    </div>
  );
}

export function ClientVaultList() {
  const { clients, years, reload } = useClientsYears();
  const entity = getEntityContext();

  const rows = clients.map((c) => {
    const y = years.filter((x) => x.clientId === c.id).slice(-1)[0];
    return { PAN: c.pan, Client: c.name, Entity: c.entityType, FY: y?.financialYear || '-', AY: y?.assessmentYear || '-', Status: y?.status || c.status };
  });

  return (
    <div className="panel">
      <Card title="Entity Sync">
        <p>26AS uses the global top-bar selected entity.</p>
        <p><strong>Current Entity:</strong> {entity.name || 'No entity selected'}</p>
        <button onClick={reload}>Refresh Entity Sync</button>
      </Card>
      <Card title="Entity Mapping"><GridTable columns={['PAN', 'Client', 'Entity', 'FY', 'AY', 'Status']} rows={rows} /></Card>
    </div>
  );
}

export function PortalSync() {
  const { clients, years } = useClientsYears();
  const [clientId, setClientId] = useState('');
  const [clientYearId, setClientYearId] = useState('');
  const [financialYear, setFinancialYear] = useState(currentFinancialYear());
  const [portalType, setPortalType] = useState<'TRACES' | 'IT_PORTAL'>('TRACES');
  const [pan, setPan] = useState('');
  const [password, setPassword] = useState('');
  const [consent, setConsent] = useState(false);
  const [saveCredentials, setSaveCredentials] = useState(false);
  const [otp, setOtp] = useState('');
  const [captcha, setCaptcha] = useState('');
  const [session, setSession] = useState<any>(null);
  const [automationRun, setAutomationRun] = useState<any>(null);
  const [history, setHistory] = useState<{ sessions: any[]; history: any[]; audit: any[] }>({ sessions: [], history: [], audit: [] });
  const [records, setRecords] = useState<any[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [sortBy, setSortBy] = useState('createdAt');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');
  const [search, setSearch] = useState('');
  const [filterTan, setFilterTan] = useState('');
  const [filterSection, setFilterSection] = useState('');
  const [stateMsg, setStateMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [sourceFile, setSourceFile] = useState<any>(null);
  const fyOptions = Array.from(new Set([
    ...buildFinancialYearOptions(20),
    ...years.filter((y) => y.clientId === clientId).map((y) => y.financialYear)
  ]));

  useEffect(() => {
    if (clients[0]) setClientId((v) => v || clients[0].id);
  }, [clients]);
  useEffect(() => {
    const y = years.find((x) => x.clientId === clientId && x.financialYear === financialYear) || years.find((x) => x.clientId === clientId);
    if (y) {
      setClientYearId(y.id);
      setFinancialYear(y.financialYear);
    }
  }, [clientId, years]);
  useEffect(() => {
    const c = clients.find((x) => x.id === clientId);
    if (c) setPan(c.pan || '');
  }, [clientId, clients]);

  const selectedClient = clients.find((x) => x.id === clientId);
  const selectedYear = years.find((x) => x.id === clientYearId);
  const assessmentYear = assessmentYearFromFinancialYear(financialYear);

  async function ensureClientYearForSelectedFY() {
    if (!clientId) return '';
    const existing = years.find((y) => y.clientId === clientId && y.financialYear === financialYear);
    if (existing) return existing.id;
    const created = await apiPost<ClientYear>('/years', {
      clientId,
      financialYear,
      assessmentYear: assessmentYearFromFinancialYear(financialYear),
      status: 'Not Started'
    });
    setClientYearId(created.id);
    return created.id;
  }

  async function loadHistoryAndPreview(nextPage = page) {
    const [h, p] = await Promise.all([
      apiGet<{ sessions: any[]; history: any[]; audit: any[] }>('/portal/form26as/history'),
      apiGet<{ rows: any[]; total: number }>(`/portal/form26as/preview?page=${nextPage}&pageSize=${pageSize}&sortBy=${encodeURIComponent(sortBy)}&sortOrder=${sortOrder}&search=${encodeURIComponent(search)}&financial_year=${encodeURIComponent(financialYear)}&entity_id=${encodeURIComponent(String(getEntityContext().id || ''))}&tan=${encodeURIComponent(filterTan)}&section_code=${encodeURIComponent(filterSection)}`)
    ]);
    setHistory(h);
    setRecords(p.rows);
    setTotal(p.total);
  }
  useEffect(() => {
    loadHistoryAndPreview().catch(() => setStateMsg('Unable to load portal sync history.'));
  }, [page, pageSize, sortBy, sortOrder]);

  async function startSync() {
    if (!selectedClient) {
      setStateMsg('Select entity first.');
      return;
    }
    if (!PAN_RE.test(pan.trim().toUpperCase())) {
      setStateMsg('Enter a valid PAN before starting sync.');
      return;
    }
    if (!consent) {
      setStateMsg('Consent is required before login.');
      return;
    }
    setBusy(true);
    try {
      const ensuredClientYearId = await ensureClientYearForSelectedFY();
      const started = await apiPost<any>('/portal/form26as/sync/start', {
        entity_id: getEntityContext().id || selectedClient.id,
        entity_name: selectedClient.name,
        client_id: selectedClient.id,
        pan: pan.toUpperCase(),
        financial_year: financialYear,
        portal_type: portalType,
        password,
        save_credentials: saveCredentials
      });
      setSession(started);
      let run: any = null;
      try {
        run = await apiPost<any>('/portal/form26as/automation/start', {
          session_id: started.id,
          portal_type: portalType,
          pan: pan.toUpperCase(),
          password,
          financial_year: financialYear,
          assessment_year: assessmentYear
        });
        setAutomationRun(run);
      } catch (automationError) {
        setAutomationRun(null);
        setStateMsg(`Sync started. Automation launch failed: ${toErrorMessage(automationError)}. You can continue via OTP/CAPTCHA/manual upload fallback.`);
      }
      if (ensuredClientYearId) setClientYearId(ensuredClientYearId);
      if (run) setStateMsg(`Sync started. Automation status: ${run.status}.`);
      await loadHistoryAndPreview(1);
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function syncStep(step: 'login' | 'otp' | 'captcha' | 'download') {
    if (!session) return;
    setBusy(true);
    try {
      if (step === 'otp' && automationRun?.id) {
        const nextRun = await apiPost<any>(`/portal/form26as/automation/${automationRun.id}/otp`, { otp });
        setAutomationRun(nextRun);
        setStateMsg(`Automation status: ${nextRun.status}`);
      } else if (step === 'captcha' && automationRun?.id) {
        const nextRun = await apiPost<any>(`/portal/form26as/automation/${automationRun.id}/captcha`, { captcha });
        setAutomationRun(nextRun);
        setStateMsg(`Automation status: ${nextRun.status}`);
      } else {
        const next = await apiPost<any>(`/portal/form26as/sync/${session.id}/step`, { step, otp, captcha });
        setSession(next);
        setStateMsg(`Sync status: ${next.status}`);
      }
      await loadHistoryAndPreview();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function uploadFallback(file: File | null) {
    if (!file || !session) return;
    setBusy(true);
    try {
      const form = new FormData();
      form.append('file', file);
      form.append('source_type', 'Manual Upload');
      const response = await fetch(`${MODULE_API_BASE}/portal/form26as/upload/${session.id}`, { method: 'POST', body: form });
      const parsed = await response.json();
      if (!response.ok) throw new Error(parsed?.error || 'Manual upload failed');
      setStateMsg(`Parsed ${parsed.parsedRows.length} rows from manual upload.`);
      await loadHistoryAndPreview(1);
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function saveBatch() {
    if (!session?.sync_batch_id) return;
    setBusy(true);
    try {
      const result = await apiPost<any>('/portal/form26as/save', { sync_batch_id: session.sync_batch_id });
      setStateMsg(`Saved ${result.recordsSaved} records.`);
      await loadHistoryAndPreview();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function download(format: 'pdf' | 'xlsx') {
    if (!session?.sync_batch_id) return;
    const resp = await fetch(`${MODULE_API_BASE}/portal/form26as/download/${session.sync_batch_id}/${format}`);
    if (!resp.ok) {
      const msg = await resp.text();
      setStateMsg(msg || 'Download failed.');
      return;
    }
    const blob = await resp.blob();
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = format === 'pdf' ? `26AS_${financialYear}_${selectedClient?.name || 'ENTITY'}.pdf` : `26AS_${financialYear}_${selectedClient?.name || 'ENTITY'}.xlsx`;
    a.click();
    URL.revokeObjectURL(url);
    setStateMsg(`Downloaded ${format.toUpperCase()} and saved to document history.`);
  }

  async function loadSourceFile() {
    if (!session?.sync_batch_id) return;
    try {
      const file = await apiGet<any>(`/portal/form26as/source-file/${session.sync_batch_id}`);
      setSourceFile(file);
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }

  async function retrySync() {
    if (!session) return;
    const retried = await apiPost<any>(`/portal/form26as/retry/${session.id}`, { error_message: 'Retry requested by user' });
    setSession(retried);
    setStateMsg('Retry status marked. Continue with login/download steps.');
    await loadHistoryAndPreview();
  }

  async function refreshAutomationStatus() {
    if (!automationRun?.id) return;
    try {
      const s = await apiGet<any>(`/portal/form26as/automation/${automationRun.id}/status`);
      setAutomationRun(s);
      if (s.status === 'Failed') {
        const debugHint = s.debugPath ? ` Debug: ${s.debugPath}` : '';
        setStateMsg(`Automation failed: ${s.error || s.message || 'Unknown error'}.${debugHint} Use Retry Sync or manual upload fallback.`);
      }
      if (String(s?.error || '').toLowerCase().includes('permission denied')) {
        setStateMsg('TRACES blocked direct access (Permission Denied). System switched to fallback path. If still blocked, use Retry Sync or manual upload.');
      }
      if (s.status === 'Preview Ready') {
        setStateMsg(s.message || 'Automation completed and preview is ready.');
        await loadHistoryAndPreview(1);
      }
    } catch {
      // no-op
    }
  }
  useEffect(() => {
    if (!automationRun?.id) return;
    const id = window.setInterval(() => { refreshAutomationStatus(); }, 4000);
    return () => window.clearInterval(id);
  }, [automationRun?.id]);

  async function deleteStoredCredential() {
    if (!session) return;
    await apiDelete(`/portal/form26as/credentials/${session.id}`);
    setStateMsg('Stored credentials deleted.');
  }

  return (
    <div className="panel portal-sync-screen">
      <div className="portal-sync-hero">
        <div className="portal-sync-hero-orb" />
        <h3>Portal Sync Workspace</h3>
        <p>Securely sync Form 26AS, parse records, preview data, and save batches with full auditability.</p>
      </div>
      <Card title="Portal Sync - Simple 26AS Reconciliation">
        <div className="portal-sync-grid">
          <div className="portal-field">
            <label>Entity</label>
            <select value={clientId} onChange={(e) => setClientId(e.target.value)}>{clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
          </div>
          <div className="portal-field">
            <label>Financial Year</label>
            <select value={financialYear} onChange={(e) => setFinancialYear(e.target.value)}>{fyOptions.map((fy) => <option key={fy} value={fy}>{fy}</option>)}</select>
          </div>
          <div className="portal-field">
            <label>Assessment Year</label>
            <input value={assessmentYear} readOnly />
          </div>
          <div className="portal-field">
            <label>Portal Selection</label>
            <select value={portalType} onChange={(e) => setPortalType(e.target.value as any)}>
            <option value="TRACES">TRACES Portal</option>
            <option value="IT_PORTAL">Income Tax Portal</option>
            </select>
          </div>
          <div className="portal-field">
            <label>PAN / User ID</label>
            <input placeholder="PAN/User ID" value={pan} onChange={(e) => setPan(e.target.value.toUpperCase())} />
          </div>
          <div className="portal-field">
            <label>Password</label>
            <input placeholder="Password" type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
          </div>
          <label className="portal-check"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /> Consent before login</label>
          <label className="portal-check"><input type="checkbox" checked={saveCredentials} onChange={(e) => setSaveCredentials(e.target.checked)} /> Save credentials encrypted</label>
        </div>
        <div className="portal-actions-row">
          <button className="btn-primary" onClick={startSync} disabled={busy}>Start Sync</button>
          <button className="btn-secondary" onClick={deleteStoredCredential} disabled={!session}>Delete Stored Credential</button>
        </div>
        <div className="portal-auth-block">
          <div className="portal-field"><label>OTP</label><input placeholder="OTP" value={otp} onChange={(e) => setOtp(e.target.value)} /></div>
          <div className="portal-field"><label>CAPTCHA</label><input placeholder="CAPTCHA" value={captcha} onChange={(e) => setCaptcha(e.target.value)} /></div>
          <div className="portal-actions-row">
            <button className="btn-secondary" onClick={() => syncStep('login')} disabled={!session || busy}>Login</button>
            <button className="btn-secondary" onClick={() => syncStep('otp')} disabled={!session || busy}>Submit OTP</button>
            <button className="btn-secondary" onClick={() => syncStep('captcha')} disabled={!session || busy}>Submit CAPTCHA</button>
            <button className="btn-primary" onClick={() => syncStep('download')} disabled={!session || busy}>Download & Parse</button>
          </div>
          <div className="portal-actions-row">
            <div className="portal-file"><input type="file" onChange={(e) => uploadFallback(e.target.files?.[0] || null)} /></div>
            <button className="btn-warning" onClick={retrySync} disabled={!session}>Retry Sync</button>
          </div>
        </div>
        <p className="portal-message">{stateMsg}</p>
        <div className="portal-badge-row">
          <Badge label={`Portal URL: ${portalType === 'TRACES' ? 'https://www.tdscpc.gov.in' : 'https://www.incometax.gov.in/iec/foportal/'}`} kind="info" />
          <Badge label={`Current Status: ${session?.status || 'Not Started'}`} kind={session?.status === 'Failed' ? 'risk' : 'info'} />
          <Badge label={`Automation: ${automationRun?.status || 'Not Started'}`} kind={automationRun?.status === 'Failed' ? 'risk' : 'info'} />
          {automationRun?.debugPath ? <Badge label={`Debug saved`} kind="warn" /> : null}
        </div>
      </Card>

      <Card title="Parsed 26AS Table">
        <div className="portal-filters-grid">
          <input placeholder="Search" value={search} onChange={(e) => setSearch(e.target.value)} />
          <input placeholder="Filter TAN" value={filterTan} onChange={(e) => setFilterTan(e.target.value)} />
          <input placeholder="Filter Section" value={filterSection} onChange={(e) => setFilterSection(e.target.value)} />
          <select value={sortBy} onChange={(e) => setSortBy(e.target.value)}>
            <option value="createdAt">Created</option><option value="entity_name">Entity Name</option><option value="tan">TAN</option><option value="amount_paid_or_credited">Amount</option>
          </select>
          <select value={sortOrder} onChange={(e) => setSortOrder(e.target.value as any)}><option value="desc">Desc</option><option value="asc">Asc</option></select>
          <button className="btn-primary" onClick={() => loadHistoryAndPreview(1)}>Apply</button>
        </div>
        <GridTable columns={['Entity Name', 'PAN', 'Financial Year', 'Assessment Year', 'TAN', 'Deductor Name', 'Section', 'Transaction Date', 'Booking Date', 'Amount Paid/Credited', 'TDS Deducted', 'TDS Deposited', 'Quarter', 'Source', 'Status', 'Remarks']} rows={records.map((r) => ({ 'Entity Name': r.entity_name, PAN: r.pan, 'Financial Year': r.financial_year, 'Assessment Year': r.assessment_year, TAN: r.tan, 'Deductor Name': r.deductor_name, Section: r.section_code, 'Transaction Date': r.transaction_date, 'Booking Date': r.booking_date, 'Amount Paid/Credited': r.amount_paid_or_credited, 'TDS Deducted': r.tds_deducted, 'TDS Deposited': r.tds_deposited, Quarter: r.quarter, Source: r.source_type, Status: r.status, Remarks: r.remarks }))} />
        <div className="portal-table-actions">
          <button className="btn-secondary" onClick={() => setPage(Math.max(1, page - 1))}>Prev</button>
          <span className="portal-page-text">Page {page} | Total {total}</span>
          <button className="btn-secondary" onClick={() => setPage(page + 1)}>Next</button>
          <select value={String(pageSize)} onChange={(e) => setPageSize(Number(e.target.value))}><option value="10">10</option><option value="20">20</option><option value="50">50</option></select>
          <button className="btn-secondary" onClick={loadSourceFile}>View Source File</button>
          <button className="btn-primary" onClick={saveBatch}>Save</button>
          <button className="btn-secondary" onClick={() => download('pdf')}>Download PDF</button>
          <button className="btn-secondary" onClick={() => download('xlsx')}>Download Excel</button>
        </div>
        {sourceFile ? <p className="portal-source-note">Source: {sourceFile.source_file_name} ({sourceFile.source_type})</p> : null}
      </Card>

      <Card title="Sync History">
        <GridTable columns={['Sync Date/Time', 'Status', 'Error Message', 'File Name', 'Record Count']} rows={history.history.slice(-25).reverse().map((x) => ({ 'Sync Date/Time': new Date(x.sync_date_time).toLocaleString(), Status: x.status, 'Error Message': x.error_message || '-', 'File Name': x.file_name || '-', 'Record Count': x.record_count || 0 }))} />
      </Card>
    </div>
  );
}

export function DataDockUpload() {
  const { clients, years } = useClientsYears();
  const [clientId, setClientId] = useState('');
  const [clientYearId, setClientYearId] = useState('');
  const [zipFile, setZipFile] = useState<File | null>(null);
  const [pickedFiles, setPickedFiles] = useState<File[]>([]);
  const [dragOver, setDragOver] = useState(false);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const [booksFiles, setBooksFiles] = useState<File[]>([]);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [password, setPassword] = useState('');
  const [requirePassword, setRequirePassword] = useState(false);
  const [importBatchId, setImportBatchId] = useState('');
  const [selectedFile, setSelectedFile] = useState('');
  const [candidates, setCandidates] = useState<string[]>([]);
  const [previewRows, setPreviewRows] = useState<any[]>([]);
  const [partsData, setPartsData] = useState<any[]>([]);
  const [partsSummary, setPartsSummary] = useState<any[]>([]);
  const [selectedPart, setSelectedPart] = useState('PART-I');
  const [uploadedReady, setUploadedReady] = useState(false);
  const [convertBusy, setConvertBusy] = useState(false);
  const [headerReady, setHeaderReady] = useState(false);
  const [header, setHeader] = useState<any>({});
  const [search, setSearch] = useState('');
  const [partFilter, setPartFilter] = useState('');
  const [tanFilter, setTanFilter] = useState('');
  const [sectionFilter, setSectionFilter] = useState('');
  const [statusMsg, setStatusMsg] = useState('');
  const [duplicateAction, setDuplicateAction] = useState('');
  const [busy, setBusy] = useState(false);
  const [booksBusy, setBooksBusy] = useState(false);
  const [sortBy, setSortBy] = useState('part');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [page, setPage] = useState(1);
  const pageSize = 12;
  useEffect(() => { if (clients[0]) setClientId((x) => x || clients[0].id); }, [clients]);
  useEffect(() => { const first = years.find((y) => y.clientId === clientId); if (first) setClientYearId(first.id); }, [clientId, years]);
  const selectedClient = clients.find((x) => x.id === clientId);
  const selectedYear = years.find((x) => x.id === clientYearId);

  async function uploadBooksAndSync() {
    if (!clientId || !clientYearId || booksFiles.length === 0) {
      setStatusMsg('Select entity, year, and at least one Books file.');
      return;
    }
    setBooksBusy(true);
    try {
      const form = new FormData();
      form.append('clientId', clientId);
      form.append('clientYearId', clientYearId);
      form.append('type', 'Books');
      form.append('sourceTag', 'Client Upload');
      for (const file of booksFiles) form.append('files', file);
      const uploadResponse = await fetch(`${MODULE_API_BASE}/data/upload`, { method: 'POST', body: form });
      if (!uploadResponse.ok) throw new Error('Books upload failed');
      const uploaded = await uploadResponse.json();
      const today = new Date().toISOString().slice(0, 10);
      await apiPost('/data/import', {
        form26asRecords: [],
        booksRecords: [{
          clientId,
          clientYearId,
          pan: selectedClient?.pan || 'ABCDE1234F',
          tan: tanFilter || 'ABCD12345E',
          deductorName: 'Books Import',
          section: sectionFilter || '194C',
          amountPaidCredited: 0,
          tdsDeducted: 0,
          tdsDeposited: 0,
          date: today,
          quarter: 'Q1',
          certificateNumber: `BOOKS-${Date.now()}`,
          financialYear: selectedYear?.financialYear || '',
          assessmentYear: selectedYear?.assessmentYear || '',
          sourceDocumentId: uploaded?.[0]?.id || `books-${Date.now()}`
        }]
      });
      setStatusMsg(`Books upload and sync completed (${uploaded?.length || 0} files).`);
      setBooksFiles([]);
    } catch (error) {
      setStatusMsg(toErrorMessage(error));
    } finally {
      setBooksBusy(false);
    }
  }
  function uploadZip() {
    if (!zipFile || !/\.zip$/i.test(zipFile.name)) { setStatusMsg('Please select a valid .zip file.'); return; }
    setUploadedReady(false);
    setHeaderReady(false);
    setPreviewRows([]);
    setPartsData([]);
    setPartsSummary([]);
    setHeader({});
    const form = new FormData(); form.append('file', zipFile); form.append('client_id', clientId); form.append('entity_name', selectedClient?.name || ''); form.append('entity_id', String(getEntityContext().id || clientId)); form.append('pan', selectedClient?.pan || ''); form.append('financial_year', selectedYear?.financialYear || ''); form.append('assessment_year', selectedYear?.assessmentYear || '');
    if (password) form.append('password', password); if (importBatchId) form.append('import_batch_id', importBatchId); if (selectedFile) form.append('selected_file', selectedFile);
    const xhr = new XMLHttpRequest(); xhr.open('POST', `${MODULE_API_BASE}/data-dock/26as/upload-zip`);
    xhr.upload.onprogress = (e) => { if (e.lengthComputable) setUploadProgress(Math.round((e.loaded / e.total) * 100)); };
    xhr.onload = () => {
      try {
        const data = JSON.parse(xhr.responseText || '{}');
        if (xhr.status >= 400) { setStatusMsg(data.error || 'Upload failed'); return; }
        setImportBatchId(data.import_batch_id || importBatchId);
        setRequirePassword(!!data.password_required);
        setCandidates(data.candidates || []);
        if (data.password_required) {
          setUploadedReady(false);
          setStatusMsg('Password required. Enter password and click Upload ZIP again.');
          return;
        }
        if (data.file_selection_required) {
          setUploadedReady(false);
          setStatusMsg('Multiple files found. Select extracted file and click Upload ZIP again.');
          return;
        }
        setStatusMsg(`Uploaded ${zipFile.name}. Click Convert to parse and preview.`);
        setRequirePassword(false);
        setUploadedReady(true);
      } catch { setStatusMsg('Invalid server response'); }
    };
    xhr.onerror = () => setStatusMsg('Network error during upload');
    xhr.send(form);
  }
  async function convertUploadedData() {
    if (!importBatchId) {
      setStatusMsg('Upload ZIP first.');
      return;
    }
    setConvertBusy(true);
    try {
      const data = await apiGet<any>(`/data-dock/26as/preview/${importBatchId}`);
      setPreviewRows([...(data.normalized?.tds || []), ...(data.normalized?.tcs || []), ...(data.normalized?.defaults || [])]);
      setPartsData(data.parts || []);
      setPartsSummary(data.summary || []);
      setHeader(data.header || {});
      setHeaderReady(true);
      const totalRows = (data.summary || []).reduce((count: number, part: any) => count + Number(part.record_count || 0), 0);
      setStatusMsg(`Converted and loaded ${totalRows} rows.`);
    } catch (error) {
      const message = toErrorMessage(error);
      if (message.includes('Document not found')) {
        setStatusMsg('Upload is not parse-ready yet. Complete password/file selection step and click Upload ZIP again, then Convert.');
      } else {
        setStatusMsg(message);
      }
    } finally {
      setConvertBusy(false);
    }
  }
  async function saveRecords() {
    if (!importBatchId) return;
    setBusy(true);
    try {
      const result = await apiPost<any>('/data-dock/26as/save', { import_batch_id: importBatchId, duplicate_action: duplicateAction || undefined });
      if (result.duplicate_warning) { setStatusMsg(`Detected ${result.duplicate_count} duplicate rows. Choose action and click Save again.`); return; }
      setStatusMsg(`Saved batch ${importBatchId}. Duplicates: ${result.duplicate_count || 0}`);
    } catch (error) { setStatusMsg(toErrorMessage(error)); } finally { setBusy(false); }
  }
  async function downloadExcel() {
    if (!importBatchId) return;
    const response = await fetch(`${MODULE_API_BASE}/data-dock/26as/download/${importBatchId}/excel`); if (!response.ok) { setStatusMsg('Unable to download Excel'); return; }
    const blob = await response.blob(); const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `26AS_${selectedYear?.financialYear || 'FY'}_${(selectedClient?.name || 'ENTITY').replace(/[^a-zA-Z0-9]/g, '_')}.xlsx`; a.click(); URL.revokeObjectURL(url); setStatusMsg('Excel downloaded.');
  }
  function onPickSource(files: FileList | null) {
    const picked = Array.from(files || []);
    setPickedFiles(picked);
    const zip = picked.find((file) => /\.zip$/i.test(file.name)) || null;
    setZipFile(zip);
    setStatusMsg(zip ? `ZIP selected: ${zip.name}` : 'No ZIP selected. Please choose a .zip file.');
  }
  function onDropFiles(event: React.DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragOver(false);
    onPickSource(event.dataTransfer.files);
  }
  const filtered = previewRows.filter((row) => (!search || JSON.stringify(row).toLowerCase().includes(search.toLowerCase())) && (!partFilter || row.part === partFilter) && (!tanFilter || String(row.tan || '').includes(tanFilter)) && (!sectionFilter || String(row.section_code || '').includes(sectionFilter)));
  const sorted = [...filtered].sort((a, b) => { const av = String(a[sortBy] || ''); const bv = String(b[sortBy] || ''); return sortDir === 'asc' ? av.localeCompare(bv) : bv.localeCompare(av); });
  const paged = sorted.slice((page - 1) * pageSize, page * pageSize);
  const totals = {
    amount: filtered.reduce((sum, row) => sum + Number(row.amount || 0), 0),
    tax: filtered.reduce((sum, row) => sum + Number(row.tax_value || 0), 0),
    deposited: filtered.reduce((sum, row) => sum + Number(row.deposited || 0), 0)
  };
  const activePart = partsData.find((part) => part.part_name === selectedPart) || partsData[0];
  const activePartHasParentChild = !!activePart?.tables?.some((table: any) =>
    (table.columns || []).some((column: string) => String(column).includes('deductor_') || String(column).includes('collector_') || String(column).includes('total_'))
    && (table.columns || []).some((column: string) => String(column).includes('transaction_') || String(column).includes('section') || String(column).includes('status_of_booking'))
  );
  const matchChecks = {
    pan: header.pan && selectedClient?.pan ? String(header.pan).toUpperCase() === String(selectedClient.pan).toUpperCase() : null,
    fy: header.financial_year && selectedYear?.financialYear ? String(header.financial_year) === String(selectedYear.financialYear) : null,
    ay: header.assessment_year && selectedYear?.assessmentYear ? String(header.assessment_year) === String(selectedYear.assessmentYear) : null
  };
  const overallMatchStatus =
    [matchChecks.pan, matchChecks.fy, matchChecks.ay].every((value) => value === true) ? 'Matched' :
    [matchChecks.pan, matchChecks.fy, matchChecks.ay].some((value) => value === false) ? 'Mismatch' : 'Not Checked';
  return <div className="panel portal-sync-screen data-dock-screen">
    <div className="portal-sync-hero"><div className="portal-sync-hero-orb" /><h3>Data Dock Upload</h3></div>
    <div className="data-dock-two-cards">
    <Card title="Upload 26AS (ZIP + Parse)" ><div className="quick-row dd-upload-row" style={{ flexWrap: 'wrap' }}>
      <div
        className={`dd-dropzone ${dragOver ? 'active' : ''}`}
        onDragOver={(event) => { event.preventDefault(); setDragOver(true); }}
        onDragLeave={() => setDragOver(false)}
        onDrop={onDropFiles}
        onClick={() => folderInputRef.current?.click()}
      >
        <input ref={folderInputRef} type="file" accept=".zip,application/zip" onChange={(e) => onPickSource(e.target.files)} />
        <span>Drag & drop ZIP here or click to choose ZIP</span>
      </div>
      <button className="btn-upload dd-btn dd-upload-btn" onClick={uploadZip}>{requirePassword ? 'Retry with Password' : 'Upload ZIP'}</button>
      <button className="btn-primary dd-btn dd-convert-btn" onClick={convertUploadedData} disabled={!uploadedReady || convertBusy}>{convertBusy ? 'Converting...' : 'Convert'}</button>
    </div><p>Picked: {pickedFiles.length} file(s) | ZIP: {zipFile?.name || '-'} | Progress: {uploadProgress}%</p><div style={{ height: 8, background: '#dbeafe', borderRadius: 12 }}><div style={{ width: `${uploadProgress}%`, height: '100%', background: 'linear-gradient(90deg,#06b6d4,#6366f1)', borderRadius: 12, transition: 'width .25s ease' }} /></div></Card>
    <div className="quick-row dd-upload-meta-row" style={{ flexWrap: 'wrap' }}>
      <input
        type="password"
        placeholder="ZIP password (only if required)"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      <select value={selectedFile} onChange={(e) => setSelectedFile(e.target.value)} disabled={candidates.length <= 1}>
        <option value="">Select extracted file (if prompted)</option>
        {candidates.map((entry) => <option key={entry}>{entry}</option>)}
      </select>
      {requirePassword ? <Badge label="Password Required" kind="warn" /> : null}
      {candidates.length > 1 ? <Badge label="File Selection Required" kind="warn" /> : null}
    </div>
    <Card title="Upload Books & Sync Books">
      <div className="quick-row" style={{ flexWrap: 'wrap' }}>
        <input type="file" multiple onChange={(e) => setBooksFiles(Array.from(e.target.files || []))} />
        <button className="btn-warning dd-btn" onClick={uploadBooksAndSync} disabled={booksBusy}>{booksBusy ? 'Syncing...' : 'Upload & Sync Books'}</button>
      </div>
      <div className="portal-badge-row">
        <Badge label={`Books files: ${booksFiles.length}`} kind="info" />
        <Badge label="Instant sync to Books store" kind="ok" />
      </div>
    </Card>
    </div>
    {statusMsg ? <Card title="Status"><p>{statusMsg}</p></Card> : null}
    <Card title="Header Extracted">
      {!headerReady ? <p style={{ margin: 0, color: '#6b7280' }}>No extracted data yet. Upload and Convert to view details.</p> :
      <div className="quick-row header-badges" style={{ flexWrap: 'wrap' }}>
        <Badge label={`Assessee: ${header.name_of_assessee || '-'}`} kind="warn" />
        <Badge label={`PAN: ${header.pan || '-'}`} kind="info" />
        <Badge label={`Created: ${header.file_creation_date || '-'}`} kind="info" />
        <Badge label={`FY: ${compactYearRange(header.financial_year || '-')}`} kind="ok" />
        <Badge label={`AY: ${compactYearRange(header.assessment_year || '-')}`} kind="ok" />
        <Badge label={`Address: ${header.address || '-'}`} kind="info" />
        <Badge label={`Match Status: ${overallMatchStatus}`} kind={overallMatchStatus === 'Matched' ? 'ok' : overallMatchStatus === 'Mismatch' ? 'risk' : 'warn'} />
      </div>}
    </Card>
    <Card title="Preview Table"><section className="preview-section"><div className="quick-row filters" style={{ flexWrap: 'wrap' }}>
      <input placeholder="Search any field" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
      <select value={partFilter} onChange={(e) => setPartFilter(e.target.value)}><option value="">All Parts</option><option>PART-I</option><option>PART-VI</option><option>PART-X</option></select>
      <input placeholder="Filter TAN" value={tanFilter} onChange={(e) => setTanFilter(e.target.value)} />
      <input placeholder="Filter section" value={sectionFilter} onChange={(e) => setSectionFilter(e.target.value)} />
      <select value={sortBy} onChange={(e) => setSortBy(e.target.value)}><option value="part">Part</option><option value="tan">TAN</option><option value="section_code">Section</option><option value="transaction_date">Transaction Date</option></select>
      <select value={sortDir} onChange={(e) => setSortDir(e.target.value as 'asc' | 'desc')}><option value="asc">Asc</option><option value="desc">Desc</option></select>
    </div>
      <div className="quick-row part-tabs" style={{ flexWrap: 'nowrap', marginBottom: 6 }}>
        {partsSummary.map((part) => <button key={part.part_name} className={selectedPart === part.part_name ? 'btn-primary dd-btn' : 'btn-secondary dd-btn'} onClick={() => setSelectedPart(part.part_name)}>{part.part_name} ({part.record_count})</button>)}
      </div>
      {activePart ? (
        <>
          <p style={{ margin: '4px 0', fontWeight: 600 }}>
            {activePart.part_name} {activePart.part_title ? `- ${activePart.part_title}` : ''} ({activePart.status})
            {' '}| Parent-child mode: <span style={{ color: activePartHasParentChild ? '#15803d' : '#64748b' }}>{activePartHasParentChild ? 'ON' : 'OFF'}</span>
          </p>
          {activePart.status === 'NO_TRANSACTIONS' ? <p style={{ margin: 0 }}>No Transactions Present</p> : null}
          {activePart.tables.map((table: any, tableIndex: number) => {
            const tableRows = table.rows || [];
            const filteredTableRows = tableRows.filter((row: any) => !search || JSON.stringify(row).toLowerCase().includes(search.toLowerCase()));
            const startIndex = (page - 1) * pageSize;
            const pagedTableRows = filteredTableRows.slice(startIndex, startIndex + pageSize);
            return <div key={`${activePart.part_name}-${table.table_name}-${tableIndex}`} style={{ marginTop: 8 }}>
              <p style={{ margin: '4px 0', fontWeight: 600 }}>{table.table_name} (Rows: {filteredTableRows.length})</p>
              <GridTable columns={table.columns.map((column: string) => friendlyColumn(column))} rows={pagedTableRows.map((row: any) => {
                const mapped: Record<string, any> = {};
                table.columns.forEach((column: string) => { mapped[friendlyColumn(column)] = row[column] ?? ''; });
                return mapped;
              })} />
            </div>;
          })}
        </>
      ) : null}
      <div className="quick-row" style={{ flexWrap: 'wrap', marginTop: 8 }}><Badge label={`Records: ${filtered.length}`} kind="info" /><Badge label={`Total Amount: ${fmt(totals.amount)}`} kind="ok" /><Badge label={`Total TDS/TCS: ${fmt(totals.tax)}`} kind="warn" /><Badge label={`Total Deposited: ${fmt(totals.deposited)}`} kind="ok" /><button className="btn-secondary dd-btn" onClick={() => setPage((p) => Math.max(1, p - 1))}>Prev</button><button className="btn-secondary dd-btn" onClick={() => setPage((p) => p + 1)}>Next</button></div>
      <div className="quick-row" style={{ flexWrap: 'wrap', marginTop: 8 }}><select value={duplicateAction} onChange={(e) => setDuplicateAction(e.target.value)}><option value="">Duplicate handling</option><option value="skip">Skip duplicates</option><option value="replace">Replace existing batch</option><option value="new_version">Save as new version</option></select><button className="btn-primary dd-btn" onClick={saveRecords} disabled={busy || !importBatchId}>{busy ? 'Saving...' : 'Save'}</button></div>
    </section></Card>
  </div>;
}

export function ImportHistory() {
  const [data, setData] = useState<any>({ batches: [], documents: [] });
  const [stateMsg, setStateMsg] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 10;
  async function load() {
    try {
      setData(await apiGet('/data/import-history'));
      setStateMsg('');
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }
  useEffect(() => { load(); }, []);
  const batches = [...(data.batches || [])].reverse();
  const totalPages = Math.max(1, Math.ceil(batches.length / pageSize));
  const paged = batches.slice((page - 1) * pageSize, page * pageSize);
  return (
    <Card title="Import History">
      <div className="quick-row" style={{ justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
        <button onClick={load}>Refresh</button>
        <div className="quick-row">
          <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1}>Prev</button>
          <span>Page {page}/{totalPages}</span>
          <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page >= totalPages}>Next</button>
        </div>
      </div>
      {stateMsg && <p>{stateMsg}</p>}
      <GridTable columns={['Batch', 'Status', 'Errors', 'Created']} rows={paged.map((b: any) => ({ Batch: b.id.slice(0, 8), Status: b.status, Errors: b.errorCount, Created: new Date(b.createdAt).toLocaleString() }))} />
    </Card>
  );
}

export function DataPreview() {
  const [data, setData] = useState<any>({ form26as: [], books: [] });
  const [view, setView] = useState<'26AS' | 'Books'>('26AS');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 12;
  const [stateMsg, setStateMsg] = useState('');
  async function load() {
    try {
      setData(await apiGet('/data/preview'));
      setStateMsg('');
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }
  useEffect(() => { load(); }, []);
  const rows = (view === '26AS' ? data.form26as : data.books).filter((x: any) => {
    const needle = search.trim().toLowerCase();
    if (!needle) return true;
    return [x.pan, x.tan, x.deductorName, x.section].join(' ').toLowerCase().includes(needle);
  });
  const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
  const paged = rows.slice((page - 1) * pageSize, page * pageSize);
  return (
    <Card title="Data Preview">
      <div className="quick-row" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
        <select value={view} onChange={(e) => { setView(e.target.value as '26AS' | 'Books'); setPage(1); }}>
          <option>26AS</option>
          <option>Books</option>
        </select>
        <input placeholder="Search PAN/TAN/Deductor/Section" value={search} onChange={(e) => { setSearch(e.target.value); setPage(1); }} />
        <Badge label={`Rows: ${rows.length}`} kind="info" />
        <Badge label={`TDS Sum: ${fmt(rows.reduce((sum: number, x: any) => sum + Number(x.tdsDeducted || 0), 0))}`} kind="ok" />
        <button onClick={load}>Refresh</button>
      </div>
      {stateMsg && <p>{stateMsg}</p>}
      <GridTable columns={['PAN', 'TAN', 'Deductor', 'Section', 'TDS', 'Quarter']} rows={paged.map((x: any) => ({ PAN: x.pan, TAN: x.tan, Deductor: x.deductorName, Section: x.section, TDS: fmt(x.tdsDeducted), Quarter: x.quarter || '-' }))} />
      <div className="quick-row" style={{ marginTop: 8 }}>
        <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1}>Prev</button>
        <span>Page {page}/{totalPages}</span>
        <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page >= totalPages}>Next</button>
      </div>
    </Card>
  );
}

export function MatchEngine() {
  const { years } = useClientsYears();
  const [runs, setRuns] = useState<any[]>([]);
  const [stateMsg, setStateMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [lastResults, setLastResults] = useState<{ matches: any[]; mismatches: any[] } | null>(null);
  async function run() {
    setBusy(true);
    try {
      const y = years[0];
      if (!y) {
        setStateMsg('No client year available.');
        return;
      }
      const r = await apiPost<any>('/reconciliation/run', { clientId: y.clientId, clientYearId: y.id, initiatedBy: 'system' });
      const results = await apiGet<{ matches: any[]; mismatches: any[] }>('/reconciliation/results/' + r.id);
      setRuns((prev) => [r, ...prev]);
      setLastResults(results);
      setStateMsg('Reconciliation completed.');
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  return <Card title="Match Engine"><button onClick={run} disabled={busy}>{busy ? 'Running...' : 'Run Reconciliation'}</button><p>{stateMsg}</p>{lastResults && <div className="quick-row"><Badge label={`Last Run Matches: ${lastResults.matches.length}`} kind="ok" /><Badge label={`Last Run Mismatches: ${lastResults.mismatches.length}`} kind="warn" /></div>}<GridTable columns={['Run', 'Status', 'Matched', 'Mismatch']} rows={runs.map((r) => ({ Run: r.id.slice(0, 8), Status: r.status, Matched: r.matchedCount, Mismatch: r.mismatchCount }))} /></Card>;
}

export function GapFinderList() {
  const [rows, setRows] = useState<Mismatch[]>([]);
  const [risk, setRisk] = useState('');
  const [type, setType] = useState('');
  const [statusFilter, setStatusFilter] = useState('');
  const [page, setPage] = useState(1);
  const pageSize = 10;
  async function load() { setRows(await apiGet('/gaps')); }
  useEffect(() => { load(); }, []);
  async function review(id: string) { await apiPatch('/gaps/' + id + '/review', {}); await load(); }
  async function ignore(id: string) { await apiPatch('/gaps/' + id + '/ignore', { reason: 'Validated difference' }); await load(); }
  const filtered = rows.filter((r) => (!risk || r.riskLevel === risk) && (!type || r.type === type) && (!statusFilter || r.status === statusFilter));
  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paged = filtered.slice((page - 1) * pageSize, page * pageSize);
  const riskOptions = Array.from(new Set(rows.map((r) => r.riskLevel)));
  const typeOptions = Array.from(new Set(rows.map((r) => r.type)));
  const statusOptions = Array.from(new Set(rows.map((r) => r.status)));
  return (
    <Card title="Gap Finder List">
      <div className="quick-row" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
        <select value={risk} onChange={(e) => { setRisk(e.target.value); setPage(1); }}>
          <option value="">All Risk</option>
          {riskOptions.map((x) => <option key={x}>{x}</option>)}
        </select>
        <select value={type} onChange={(e) => { setType(e.target.value); setPage(1); }}>
          <option value="">All Type</option>
          {typeOptions.map((x) => <option key={x}>{x}</option>)}
        </select>
        <select value={statusFilter} onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}>
          <option value="">All Status</option>
          {statusOptions.map((x) => <option key={x}>{x}</option>)}
        </select>
        <button onClick={load}>Refresh</button>
      </div>
      <GridTable columns={['Type', 'Risk', 'Status', 'Reviewed', 'Ignored']} rows={paged.map((r) => ({ Type: r.type, Risk: r.riskLevel, Status: r.status, Reviewed: r.reviewed ? 'Yes' : 'No', Ignored: r.ignored ? 'Yes' : 'No' }))} />
      <div className="quick-row" style={{ flexWrap: 'wrap', marginTop: 8 }}>
        {paged.map((r) => <div key={r.id}><button onClick={() => review(r.id)}>Review {r.id.slice(0, 4)}</button><button onClick={() => ignore(r.id)}>Ignore {r.id.slice(0, 4)}</button></div>)}
      </div>
      <div className="quick-row" style={{ marginTop: 8 }}>
        <button onClick={() => setPage((p) => Math.max(1, p - 1))} disabled={page <= 1}>Prev</button>
        <span>Page {page}/{totalPages}</span>
        <button onClick={() => setPage((p) => Math.min(totalPages, p + 1))} disabled={page >= totalPages}>Next</button>
      </div>
    </Card>
  );
}
export function GapFinderDetail() { return <GapFinderList />; }

export function TaxImpact() {
  const { years } = useClientsYears();
  const [s, setS] = useState<any>(null);
  useEffect(() => { (async () => { if (years[0]) setS(await apiPost('/tax-impact', { clientId: years[0].clientId, clientYearId: years[0].id })); })(); }, [years]);
  if (!s) return <Card title="Tax Impact"><p>No data yet.</p></Card>;
  return <div className="grid"><Card title="26AS TDS" value={fmt(s.total26AS)} tone="mint" /><Card title="Books TDS" value={fmt(s.totalBooks)} tone="mint" /><Card title="Blocked TDS" value={fmt(s.blockedTds)} tone="amber" /><Card title="Risk" value={s.riskLevel} tone="rose" /></div>;
}

export function ActionDesk() {
  const [actions, setActions] = useState<any[]>([]);
  const [mismatches, setMismatches] = useState<Mismatch[]>([]);
  const [newAction, setNewAction] = useState({ mismatchId: '', assignedTo: 'preparer-1', priority: 'High', status: 'Pending' });
  const [stateMsg, setStateMsg] = useState('');
  async function load() {
    const [a, g] = await Promise.all([apiGet<any[]>('/actions'), apiGet<Mismatch[]>('/gaps')]);
    setActions(a);
    setMismatches(g);
  }
  useEffect(() => { load(); }, []);
  useEffect(() => {
    if (mismatches[0] && !newAction.mismatchId) setNewAction((s) => ({ ...s, mismatchId: mismatches[0].id }));
  }, [mismatches]);
  async function createAction() {
    if (!newAction.mismatchId || !newAction.assignedTo.trim()) {
      setStateMsg('Select mismatch and assignee to create action.');
      return;
    }
    try {
      await apiPost('/actions', { ...newAction, comments: ['Initial assignment'] });
      setStateMsg('Action created.');
      await load();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }
  async function markDone(id: string) {
    try {
      await apiPatch('/actions/' + id, { status: 'Completed' });
      setStateMsg('Action marked completed.');
      await load();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }
  return (
    <Card title="Action Desk">
      <div className="quick-row" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
        <select value={newAction.mismatchId} onChange={(e) => setNewAction({ ...newAction, mismatchId: e.target.value })}>
          {mismatches.map((m) => <option key={m.id} value={m.id}>{`${m.id.slice(0, 6)} | ${m.type} | ${m.riskLevel}`}</option>)}
        </select>
        <input value={newAction.assignedTo} onChange={(e) => setNewAction({ ...newAction, assignedTo: e.target.value })} placeholder="Assignee" />
        <select value={newAction.priority} onChange={(e) => setNewAction({ ...newAction, priority: e.target.value })}><option>Low</option><option>Medium</option><option>High</option></select>
        <button onClick={createAction}>Create Action</button>
        <button onClick={load}>Refresh</button>
      </div>
      <GridTable columns={['Mismatch', 'Assignee', 'Priority', 'Status']} rows={actions.map((a) => ({ Mismatch: String(a.mismatchId || '').slice(0, 6), Assignee: a.assignedTo, Priority: a.priority, Status: a.status }))} />
      {stateMsg && <p>{stateMsg}</p>}
      <div className="quick-row" style={{ flexWrap: 'wrap', marginTop: 8 }}>
        {actions.filter((a) => a.status !== 'Completed').slice(0, 10).map((a) => <button key={a.id} onClick={() => markDone(a.id)}>Mark Done {String(a.mismatchId || '').slice(0, 4)}</button>)}
      </div>
    </Card>
  );
}

export function DeductorFollowUp() {
  const [items, setItems] = useState<any[]>([]);
  const [mismatches, setMismatches] = useState<Mismatch[]>([]);
  const [draft, setDraft] = useState({ mismatchId: '', reason: 'TDS not reflected in 26AS', draftMessage: 'Please file correction statement.' });
  const [stateMsg, setStateMsg] = useState('');
  async function load() {
    const [f, g] = await Promise.all([apiGet<any[]>('/follow-ups'), apiGet<Mismatch[]>('/gaps')]);
    setItems(f);
    setMismatches(g);
  }
  useEffect(() => { load(); }, []);
  useEffect(() => {
    if (mismatches[0] && !draft.mismatchId) setDraft((s) => ({ ...s, mismatchId: mismatches[0].id }));
  }, [mismatches]);
  async function add() {
    if (!draft.mismatchId || !draft.reason.trim() || !draft.draftMessage.trim()) {
      setStateMsg('Mismatch, reason and draft message are required.');
      return;
    }
    try {
      await apiPost('/follow-ups', { ...draft, history: [] });
      setStateMsg('Follow-up created.');
      await load();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }
  async function closeFollowup(id: string) {
    try {
      await apiPatch('/follow-ups/' + id, { status: 'Closed' });
      setStateMsg('Follow-up closed.');
      await load();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }
  return (
    <Card title="Deductor Follow-up">
      <div className="quick-row" style={{ flexWrap: 'wrap', marginBottom: 8 }}>
        <select value={draft.mismatchId} onChange={(e) => setDraft({ ...draft, mismatchId: e.target.value })}>
          {mismatches.map((m) => <option key={m.id} value={m.id}>{`${m.id.slice(0, 6)} | ${m.type}`}</option>)}
        </select>
        <input value={draft.reason} onChange={(e) => setDraft({ ...draft, reason: e.target.value })} />
        <input value={draft.draftMessage} onChange={(e) => setDraft({ ...draft, draftMessage: e.target.value })} />
        <button onClick={add}>Create Follow-up</button>
      </div>
      <GridTable columns={['Mismatch', 'Reason', 'Draft', 'Status']} rows={items.map((x) => ({ Mismatch: String(x.mismatchId || '').slice(0, 6), Reason: x.reason, Draft: x.draftMessage, Status: x.status || 'Open' }))} />
      {stateMsg && <p>{stateMsg}</p>}
      <div className="quick-row" style={{ flexWrap: 'wrap', marginTop: 8 }}>
        {items.filter((x) => (x.status || 'Open') !== 'Closed').slice(0, 10).map((x) => <button key={x.id} onClick={() => closeFollowup(x.id)}>Close {String(x.mismatchId || '').slice(0, 4)}</button>)}
      </div>
    </Card>
  );
}

export function ReportStudio() {
  const { years } = useClientsYears();
  const [reports, setReports] = useState<any[]>([]);
  async function load() { setReports(await apiGet('/reports')); }
  useEffect(() => { load(); }, []);
  const [stateMsg, setStateMsg] = useState('');
  const [busy, setBusy] = useState(false);
  const [reportType, setReportType] = useState('26AS reconciliation report');
  const [format, setFormat] = useState('JSON');
  async function generatePack() {
    setBusy(true);
    try {
      if (!years[0]) {
        setStateMsg('No client year available for report generation.');
        return;
      }
      await apiPost('/reports/generate-pack', { clientId: years[0].clientId, clientYearId: years[0].id, generatedBy: 'reviewer-1' });
      setStateMsg('Report pack generated.');
      await load();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }
  async function createSingleReport() {
    try {
      if (!years[0]) {
        setStateMsg('No client year available for report generation.');
        return;
      }
      await apiPost('/reports', { clientId: years[0].clientId, clientYearId: years[0].id, reportType, format, generatedBy: 'reviewer-1', payload: { requestedAt: new Date().toISOString() } });
      setStateMsg('Report generated.');
      await load();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }
  return <Card title="Report Studio"><div className="quick-row" style={{ flexWrap: 'wrap' }}><button onClick={generatePack} disabled={busy}>{busy ? 'Generating...' : 'Generate Full Report Pack'}</button><select value={reportType} onChange={(e) => setReportType(e.target.value)}><option>26AS reconciliation report</option><option>TDS mismatch report</option><option>Deductor-wise report</option><option>Section-wise report</option></select><select value={format} onChange={(e) => setFormat(e.target.value)}><option>JSON</option><option>CSV</option><option>XLSX</option></select><button onClick={createSingleReport}>Generate Single Report</button></div><p>{stateMsg}</p><GridTable columns={['Type', 'Format', 'Generated By']} rows={reports.map((r) => ({ Type: r.reportType, Format: r.format, 'Generated By': r.generatedBy }))} /></Card>;
}

export function ReviewFlow() {
  const { years, reload } = useClientsYears();
  const [history, setHistory] = useState<any[]>([]);
  const y = years[0];
  async function refreshHistory() {
    if (!y) return;
    setHistory(await apiGet('/review/history/' + y.id));
  }
  useEffect(() => { refreshHistory(); }, [y?.id]);
  const [stateMsg, setStateMsg] = useState('');
  async function submit() { try { if (!y) return; await apiPost('/review/submit', { clientYearId: y.id }); setStateMsg('Submitted for review.'); await reload(); await refreshHistory(); } catch (error) { setStateMsg(toErrorMessage(error)); } }
  async function approve() { try { if (!y) return; await apiPost('/review/approve', { clientYearId: y.id }); setStateMsg('Approved and locked.'); await reload(); await refreshHistory(); } catch (error) { setStateMsg(toErrorMessage(error)); } }
  async function reject() { try { if (!y) return; await apiPost('/review/reject', { clientYearId: y.id, reason: 'Evidence required' }); setStateMsg('Rejected and reopened.'); await reload(); await refreshHistory(); } catch (error) { setStateMsg(toErrorMessage(error)); } }
  return <Card title="Review Flow"><div className="quick-row"><button onClick={submit}>Submit</button><button onClick={approve}>Approve & Lock</button><button onClick={reject}>Reject/Reopen</button></div><p>Current: <strong>{y?.status || '-'}</strong> {y?.locked ? <Badge label="Locked" kind="ok" /> : <Badge label="Unlocked" kind="warn" />}</p>{stateMsg && <p>{stateMsg}</p>}<GridTable columns={['Action', 'At']} rows={history.map((h) => ({ Action: h.action, At: new Date(h.createdAt).toLocaleString() }))} /></Card>;
}


export function ControlPanelSettings() {
  const [settings, setSettings] = useState<any>(null);
  const [users, setUsers] = useState<any[]>([]);
  const [roles, setRoles] = useState<any>({ roles: [], permissions: [] });
  const [audit, setAudit] = useState<any[]>([]);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [stateMsg, setStateMsg] = useState('');

  async function load() {
    const [s, u, r, a, n] = await Promise.all([
      apiGet<any>('/control-panel/settings'),
      apiGet<any[]>('/users'),
      apiGet<any>('/control-panel/roles'),
      apiGet<any[]>('/control-panel/audit'),
      apiGet<any[]>('/notifications')
    ]);
    setSettings(s);
    setUsers(u);
    setRoles(r);
    setAudit(a);
    setNotifications(n);
  }
  useEffect(() => { load(); }, []);

  async function saveSettings() {
    try {
      await apiPost('/control-panel/settings', {
        matchingToleranceAmount: 10,
        dateMatchRangeDays: 30,
        autoMatchRules: ['PAN+TAN exact', 'Amount tolerance'],
        reportBranding: 'TaxLens 26AS',
        riskThresholds: { medium: 35, high: 65, critical: 85 },
        statusLabels: {},
        reminderSettings: { cadence: 'daily' },
        portalSyncSettings: { retry: 'enabled' },
        credentialStoragePreference: 'Do Not Store'
      });
      setStateMsg('Settings saved.');
      await load();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }

  async function addUser() {
    try {
      await apiPost('/users', { name: 'Reviewer One', email: `reviewer${users.length + 1}@taxlens.local`, roleId: roles.roles[2]?.id || 'reviewer' });
      setStateMsg('User added.');
      await load();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }

  async function runBulk() {
    try {
      await apiPost('/control-panel/bulk', { operation: 'bulk-reminders', payload: [{ userId: 'manager', title: 'Pending reviewer approval', message: 'Please close under-review cases' }] });
      setStateMsg('Bulk reminder completed.');
      await load();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }
  async function runBulkReconciliation() {
    const years = await apiGet<any[]>('/years');
    const payload = years.slice(0, 3).map((y) => ({ clientId: y.clientId, clientYearId: y.id, initiatedBy: 'manager' }));
    if (payload.length === 0) return;
    try {
      await apiPost('/control-panel/bulk', { operation: 'bulk-reconciliation-run', payload });
      setStateMsg('Bulk reconciliation initiated.');
      await load();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }
  async function runBulkReportGeneration() {
    const years = await apiGet<any[]>('/years');
    const payload = years.slice(0, 3).map((y) => ({ clientId: y.clientId, clientYearId: y.id, reportType: '26AS reconciliation report', format: 'JSON', generatedBy: 'manager' }));
    if (payload.length === 0) return;
    try {
      await apiPost('/control-panel/bulk', { operation: 'bulk-report-generation', payload });
      setStateMsg('Bulk report generation completed.');
      await load();
    } catch (error) {
      setStateMsg(toErrorMessage(error));
    }
  }

  return (
    <div className="panel">
      <Card title="Control Panel Settings"><button onClick={saveSettings}>Save Default Settings</button><p>{settings ? 'Settings configured' : 'No settings saved'}</p></Card>
      {stateMsg && <Card title="Status"><p>{stateMsg}</p></Card>}
      <Card title="Access Roles"><GridTable columns={['Role']} rows={roles.roles.map((r: any) => ({ Role: r.name }))} /></Card>
      <Card title="Users"><button onClick={addUser}>Add User</button><GridTable columns={['Name', 'Email']} rows={users.map((u) => ({ Name: u.name, Email: u.email }))} /></Card>
      <Card title="Bulk Operations">
        <div className="quick-row" style={{ flexWrap: 'wrap' }}>
          <button onClick={runBulk}>Run Bulk Reminder</button>
          <button onClick={runBulkReconciliation}>Run Bulk Reconciliation</button>
          <button onClick={runBulkReportGeneration}>Run Bulk Report Generation</button>
        </div>
      </Card>
      <Card title="Notifications"><GridTable columns={['Title', 'Message', 'Read']} rows={notifications.map((n) => ({ Title: n.title, Message: n.message, Read: n.read ? 'Yes' : 'No' }))} /></Card>
      <Card title="Audit Trail"><GridTable columns={['Action', 'Entity', 'At']} rows={audit.slice(-20).reverse().map((x) => ({ Action: x.action, Entity: x.entityName, At: new Date(x.createdAt).toLocaleString() }))} /></Card>
    </div>
  );
}

export function AccessRoles() { return <ControlPanelSettings />; }
export function AuditTrail() { return <ControlPanelSettings />; }
export function BulkOperations() { return <ControlPanelSettings />; }

export const screenRegistry: Record<string, React.ComponentType> = {
  'Tax Hub Dashboard': TaxHubDashboard,
  'Client Vault List': ClientVaultList,
  'Add/Edit Client': ClientVaultList,
  'Client Detail': ClientVaultList,
  'Year Detail': ClientVaultList,
  'Portal Sync': PortalSync,
  'Portal Download Status': PortalSync,
  'Data Dock Upload': DataDockUpload,
  'Import History': ImportHistory,
  'Data Preview': DataPreview,
  'Match Engine': MatchEngine,
  'Gap Finder List': GapFinderList,
  'Gap Finder Detail': GapFinderDetail,
  'Tax Impact': TaxImpact,
  'Action Desk': ActionDesk,
  'Deductor Follow-up': DeductorFollowUp,
  'Report Studio': ReportStudio,
  'Review Flow': ReviewFlow,
  'Control Panel Settings': ControlPanelSettings,
  'Access Roles': AccessRoles,
  'Audit Trail': AuditTrail,
  'Bulk Operations': BulkOperations
};
