import { useEffect, useMemo, useState } from "react";

import "../../rent/tracker-rent.css";
import AssetGroups from "./AssetGroups";
import AssetItems from "./AssetItems";
import FarMethodSelector from "../components/FarMethodSelector.jsx";
import UsefulLifeMaster from "./UsefulLifeMaster";
import { getFarMethod, subscribeFarMethodChange } from "../services/farMethodState.js";

const MASTER_TABS = [
  { key: "useful-life", label: "Useful Life" },
  { key: "groups", label: "Class of Assets" },
  { key: "items", label: "Group of Assets" }
];

export default function Master() {
  const [activeTab, setActiveTab] = useState("useful-life");
  const [farMethod, setFarMethod] = useState(() => getFarMethod());

  useEffect(() => subscribeFarMethodChange((method) => setFarMethod(method)), []);

  const ActiveComponent = useMemo(() => {
    if (activeTab === "groups") return AssetGroups;
    if (activeTab === "items") return AssetItems;
    return UsefulLifeMaster;
  }, [activeTab]);

  return (
    <main className="content-area">
      <section className="panel-card records-panel">
        <div className="section-head">
          <h1>Master</h1>
          <p className="muted">Manage FAR useful life, Class of Assets, and Group of Assets.</p>
        </div>

        <div className="row-actions" style={{ marginBottom: 12 }}>
          <FarMethodSelector value={farMethod} onChange={setFarMethod} />
          {MASTER_TABS.map((tab) => (
            <button
              key={tab.key}
              type="button"
              className={activeTab === tab.key ? "primary-btn" : "outline-btn"}
              onClick={() => setActiveTab(tab.key)}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <ActiveComponent />
      </section>
    </main>
  );
}
