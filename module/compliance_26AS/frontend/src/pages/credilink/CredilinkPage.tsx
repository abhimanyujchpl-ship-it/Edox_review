import React, { useEffect, useMemo, useState } from 'react';
import { Badge, Card, GridTable } from '../../components/Ui';
import { CREDILINK_ROWS, type CredilinkStatus } from './credilinkData';
import './CredilinkPage.css';

const TAXLENS_ENTITY_CHANGED_EVENT = 'taxlens-entity-changed';
const SELECTED_COMPANY_EVENT = 'selected-company-id-change';
const ENTITY_NAME_STORAGE_KEYS = ['selected_company_name', 'selected_entity_name', 'selectedCompanyName', 'selectedEntityName'];
const ENTITY_PAN_STORAGE_KEYS = ['selected_company_pan', 'selected_entity_pan', 'selectedCompanyPan', 'selectedEntityPan'];

type StatusFilter = 'all' | CredilinkStatus;

function readFirstStoredValue(keys: string[]) {
  for (const key of keys) {
    const value = localStorage.getItem(key);
    if (String(value || '').trim()) return value || '';
  }
  return '';
}

function getEntityContext() {
  const fromGlobal = (globalThis as any).__TAXLENS_26AS_ENTITY__ || {};
  return {
    name: String(fromGlobal.name || readFirstStoredValue(ENTITY_NAME_STORAGE_KEYS) || 'Entity not selected'),
    pan: String(fromGlobal.pan || readFirstStoredValue(ENTITY_PAN_STORAGE_KEYS) || 'PAN unavailable'),
  };
}

function statusKind(status: CredilinkStatus) {
  if (status === 'Linked') return 'ok';
  if (status === 'Review') return 'warn';
  return 'info';
}

export default function CredilinkPage() {
  const [entityContext, setEntityContext] = useState(getEntityContext);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [refreshCount, setRefreshCount] = useState(0);

  useEffect(() => {
    function updateEntityContext() {
      setEntityContext(getEntityContext());
    }

    window.addEventListener(TAXLENS_ENTITY_CHANGED_EVENT, updateEntityContext as EventListener);
    window.addEventListener(SELECTED_COMPANY_EVENT, updateEntityContext as EventListener);
    return () => {
      window.removeEventListener(TAXLENS_ENTITY_CHANGED_EVENT, updateEntityContext as EventListener);
      window.removeEventListener(SELECTED_COMPANY_EVENT, updateEntityContext as EventListener);
    };
  }, []);

  const filteredRows = useMemo(() => {
    const query = search.trim().toLowerCase();
    return CREDILINK_ROWS.filter((row) => {
      const matchesStatus = statusFilter === 'all' || row.status === statusFilter;
      if (!matchesStatus) return false;
      if (!query) return true;
      return [row.source, row.linkType, row.partyName, row.tan, row.pan, row.owner, row.status]
        .join(' ')
        .toLowerCase()
        .includes(query);
    });
  }, [search, statusFilter]);

  const linkedCount = CREDILINK_ROWS.filter((row) => row.status === 'Linked').length;
  const reviewCount = CREDILINK_ROWS.filter((row) => row.status === 'Review').length;
  const pendingCount = CREDILINK_ROWS.filter((row) => row.status === 'Pending').length;
  const averageConfidence = Math.round(CREDILINK_ROWS.reduce((sum, row) => sum + row.confidence, 0) / CREDILINK_ROWS.length);
  const refreshedAt = useMemo(
    () => new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
    [refreshCount],
  );

  return (
    <div className="credilink-screen">
      <header className="credilink-header">
        <div>
          <div className="credilink-kicker">26AS Submodule</div>
          <h1>Credilink</h1>
          <div className="credilink-badges">
            <Badge label={entityContext.name} kind="info" />
            <Badge label={entityContext.pan} kind="ok" />
          </div>
        </div>
        <div className="credilink-actions">
          <Badge label={`Updated ${refreshedAt}`} kind="info" />
          <button type="button" onClick={() => setRefreshCount((count) => count + 1)}>Refresh</button>
        </div>
      </header>

      <div className="credilink-stat-grid">
        <Card title="Linked Parties" value={linkedCount} tone="mint" />
        <Card title="Review Queue" value={reviewCount} tone="amber" />
        <Card title="Pending Links" value={pendingCount} tone="sky" />
        <Card title="Confidence" value={`${averageConfidence}%`} tone="mint" />
      </div>

      <Card title="Credit Link Register">
        <div className="credilink-toolbar">
          <div className="credilink-filter-row">
            <input
              aria-label="Search Credilink register"
              placeholder="Search party, PAN, TAN"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
            <select
              aria-label="Filter Credilink status"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value as StatusFilter)}
            >
              <option value="all">All Statuses</option>
              <option value="Linked">Linked</option>
              <option value="Review">Review</option>
              <option value="Pending">Pending</option>
            </select>
          </div>
          <Badge label={`${filteredRows.length} rows`} kind="info" />
        </div>
        <GridTable
          columns={['Party', 'TAN', 'PAN', 'Source', 'Link Type', 'Confidence', 'Owner', 'Status']}
          rows={filteredRows.map((row) => ({
            Party: row.partyName,
            TAN: row.tan,
            PAN: row.pan,
            Source: row.source,
            'Link Type': row.linkType,
            Confidence: `${row.confidence}%`,
            Owner: row.owner,
            Status: <Badge label={row.status} kind={statusKind(row.status)} />,
          }))}
        />
      </Card>

      <Card title="Link Health">
        <div className="credilink-flow-grid">
          <div className="credilink-flow-item">
            <strong>Profile</strong>
            <span>Customer PAN and TAN references are available for matching.</span>
          </div>
          <div className="credilink-flow-item">
            <strong>TDS Receivables</strong>
            <span>Receivable ledgers are grouped by party and tax identity.</span>
          </div>
          <div className="credilink-flow-item">
            <strong>ReconHub</strong>
            <span>Linked credits are ready for reconciliation review.</span>
          </div>
        </div>
      </Card>
    </div>
  );
}
