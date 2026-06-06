import React, { useEffect, useMemo, useState } from 'react';
import { formatDisplayDate, formatDisplayDateTime, isDateOnlyColumnName, isDateTimeColumnName } from '../lib/dateFormat';
import { formatInr, getShowAmountDecimals, onAmountDecimalPreferenceChange, setShowAmountDecimals } from '../lib/currency';

const AMOUNT_HINTS = [
  'amount',
  'tds',
  'tcs',
  'tax',
  'taxable',
  'gst',
  'invoice',
  'total',
  'payable',
  'receivable',
  'deposited',
  'blocked',
  'delta',
  'impact',
  'claimable',
  'other',
  'debit',
  'credit',
  'balance',
  'net'
];

function isAmountColumn(column: string) {
  const normalized = String(column || '').toLowerCase();
  return AMOUNT_HINTS.some((hint) => normalized.includes(hint));
}

function parseAmount(value: unknown): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value !== 'string') return null;
  const clean = value
    .replace(/,/g, '')
    .replace(/[\u20B9]/g, '')
    .replace(/\b(?:rs\.?|inr)\b/gi, '')
    .trim();
  if (!clean) return null;
  const parsed = Number(clean);
  return Number.isFinite(parsed) ? parsed : null;
}

function formatCellValue(column: string, value: unknown): React.ReactNode {
  if (React.isValidElement(value)) return value;
  if (isDateTimeColumnName(column)) return formatDisplayDateTime(value);
  if (isDateOnlyColumnName(column)) return formatDisplayDate(value);
  if (!isAmountColumn(column)) return value === null || value === undefined ? '-' : String(value);
  const parsed = parseAmount(value);
  if (parsed === null) return value === null || value === undefined ? '-' : String(value);
  return formatInr(parsed);
}

export function Card(props: { title: string; value?: string | number; children?: React.ReactNode; tone?: 'sky' | 'mint' | 'amber' | 'rose' }) {
  return (
    <div className={`card tone-${props.tone || 'sky'}`}>
      <div className="card-title">{props.title}</div>
      {props.value !== undefined && <div className="card-value">{props.value}</div>}
      {props.children}
    </div>
  );
}

export function Badge(props: { label: string; kind?: 'ok' | 'warn' | 'risk' | 'info' }) {
  return <span className={`badge ${props.kind || 'info'}`}>{props.label}</span>;
}

function AmountViewToggle({ showDecimals, onToggle }: { showDecimals: boolean; onToggle: (show: boolean) => void }) {
  return (
    <label className="table-amount-toggle">
      <input
        type="checkbox"
        checked={showDecimals}
        onChange={(event) => onToggle(event.target.checked)}
      />
      Show decimals
    </label>
  );
}

export function GridTable(props: { columns: string[]; rows: Array<Record<string, any>> }) {
  const [showDecimals, setShowDecimalsLocal] = useState(getShowAmountDecimals());
  const hasAmountColumns = useMemo(() => props.columns.some((column) => isAmountColumn(column)), [props.columns]);

  useEffect(() => onAmountDecimalPreferenceChange(setShowDecimalsLocal), []);

  const onToggleAmountView = (show: boolean) => {
    setShowAmountDecimals(show);
  };

  return (
    <div className="table-wrap table-scroll">
      {hasAmountColumns ? (
        <div className="table-tools">
          <AmountViewToggle showDecimals={showDecimals} onToggle={onToggleAmountView} />
        </div>
      ) : null}
      <table>
        <thead><tr>{props.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
        <tbody>
          {props.rows.map((r, i) => <tr key={i} className={r.__rowClass || ''}>{props.columns.map((c) => <td key={c}>{formatCellValue(c, r[c])}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  );
}
