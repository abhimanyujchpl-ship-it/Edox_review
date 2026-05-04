import React from 'react';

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

export function GridTable(props: { columns: string[]; rows: Array<Record<string, any>> }) {
  return (
    <div className="table-wrap table-scroll">
      <table>
        <thead><tr>{props.columns.map((c) => <th key={c}>{c}</th>)}</tr></thead>
        <tbody>
          {props.rows.map((r, i) => <tr key={i} className={r.__rowClass || ''}>{props.columns.map((c) => <td key={c}>{r[c]}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  );
}
