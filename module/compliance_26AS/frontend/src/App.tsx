import React, { useEffect, useMemo, useState } from 'react';
import { Card } from './components/Ui';
import { screenRegistry } from './pages/screens';
import { getShowAmountDecimals, onAmountDecimalPreferenceChange } from './lib/currency';

const modules = [
  'Tax Hub','Data Dock','Match Engine','Gap Finder','Tax Impact','Action Desk','Report Studio','Review Flow','Control Panel'
];
const primaryNavScreens = [
  'Match Engine',
  'Gap Finder List',
  'Tax Impact',
  'Action Desk',
  'Report Studio',
  'Review Flow',
  'Control Panel Settings'
];

export function App() {
  const [current, setCurrent] = useState('Match Engine');
  const [showAmountDecimals, setShowAmountDecimals] = useState(getShowAmountDecimals());
  const Screen = useMemo(() => screenRegistry[current], [current]);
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
        <div className="hero">
          <div className="hero-header-row">
            <h2>{current}</h2>
            <span className="screen-pill">Compliance Workspace</span>
          </div>
          <Card title="Quick Actions">
            <div className="quick-row">
              <button onClick={() => window.dispatchEvent(new CustomEvent('taxlens-quick-run'))}>Run Match</button>
              <button onClick={() => window.dispatchEvent(new CustomEvent('taxlens-generate-demo'))}>Generate Demo Dataset</button>
              <button onClick={() => window.dispatchEvent(new CustomEvent('taxlens-quick-export'))}>Export Report</button>
            </div>
          </Card>
        </div>
        <Screen />
      </main>
    </div>
  );
}
