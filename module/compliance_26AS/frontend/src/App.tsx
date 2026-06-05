import React, { useEffect, useMemo, useState } from 'react';
import { screenRegistry } from './pages/screens';
import { getShowAmountDecimals, onAmountDecimalPreferenceChange } from './lib/currency';

const modules = [
  'Tax Hub', 'Profile', 'Data Dock', 'TDS Receivables', 'Credilink', 'ReconHub', 'Report'
];
const primaryNavScreens = [
  'Tax Hub Dashboard',
  'Profile',
  'Data Dock Upload',
  'TDS Receivables',
  'Credilink',
  'ReconHub',
  'Report'
];

export function App() {
  const [current, setCurrent] = useState('Tax Hub Dashboard');
  const [showAmountDecimals, setShowAmountDecimals] = useState(getShowAmountDecimals());
  const Screen = useMemo(() => screenRegistry[current], [current]);
  const isDataDock = current.includes('Data Dock');
  const screenTheme = current.includes('Data Dock') ? 'screen-data-dock' : 'screen-vibrant';

  useEffect(() => onAmountDecimalPreferenceChange(setShowAmountDecimals), []);

  return (
    <div className={`shell ${screenTheme}`} data-screen={current} data-show-decimals={showAmountDecimals ? '1' : '0'}>
      <aside className="sidebar">
        <h1>TaxLens 26AS</h1>
        <p>Simple 26AS Reconciliation</p>
        <div className="module-list">
          {modules.map((m) => <div key={m} className="module-chip">{m}</div>)}
        </div>
        <div className="nav">
          {primaryNavScreens.map((name) => (
            <button key={name} onClick={() => setCurrent(name)} className={current === name ? 'active' : ''}>{name}</button>
          ))}
        </div>
      </aside>
      <main className="main main-container">
        {!isDataDock ? (
          <div className="hero">
            <div className="hero-header-row">
              <h2>{current}</h2>
              <span className="screen-pill">Compliance Workspace</span>
            </div>
          </div>
        ) : null}
        <Screen />
      </main>
    </div>
  );
}
