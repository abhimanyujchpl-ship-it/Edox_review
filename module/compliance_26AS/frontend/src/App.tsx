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

  useEffect(() => onAmountDecimalPreferenceChange(setShowAmountDecimals), []);

  return (
    <div className="shell" data-show-decimals={showAmountDecimals ? '1' : '0'}>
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
          <h2>{current}</h2>
          <Card title="Quick Actions">
            <div className="quick-row"><button>Run Match</button><button>Export Report</button></div>
          </Card>
        </div>
        <Screen />
      </main>
    </div>
  );
}
