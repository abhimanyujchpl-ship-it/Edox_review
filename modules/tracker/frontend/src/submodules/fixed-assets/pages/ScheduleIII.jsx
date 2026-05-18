import { useEffect, useState } from "react";

import "../../rent/tracker-rent.css";
import FarMethodSelector from "../components/FarMethodSelector.jsx";
import { getScheduleIIIReport } from "../services/fixedAssetApi";
import {
  getSelectedTrackerEntityId,
  subscribeTrackerEntityChange
} from "../../common/trackerEntity.js";
import { getFarMethod, subscribeFarMethodChange } from "../services/farMethodState.js";

const ENTITY_REQUIRED_MESSAGE = "Please select an entity to continue";

function formatMoney(value) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2
  }).format(Number(value || 0));
}

export default function ScheduleIII() {
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [selectedEntityId, setSelectedEntityId] = useState(() => getSelectedTrackerEntityId());
  const [farMethod, setFarMethod] = useState(() => getFarMethod());
  const isEntityMissing = !selectedEntityId;

  useEffect(() => subscribeTrackerEntityChange((id) => setSelectedEntityId(id)), []);
  useEffect(() => subscribeFarMethodChange((method) => setFarMethod(method)), []);

  useEffect(() => {
    if (!selectedEntityId) {
      setRows([]);
      setError(ENTITY_REQUIRED_MESSAGE);
      return undefined;
    }
    let cancelled = false;

    async function loadScheduleIIIReport() {
      setLoading(true);
      setError("");
      try {
        const response = await getScheduleIIIReport(farMethod);
        const reportRows = Array.isArray(response?.data)
          ? response.data
          : Array.isArray(response)
            ? response
            : [];
        if (!cancelled) {
          setRows(reportRows);
        }
      } catch (requestError) {
        if (!cancelled) {
          setRows([]);
          setError(requestError instanceof Error ? requestError.message : "Failed to load Schedule III report.");
        }
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    }

    loadScheduleIIIReport();
    return () => {
      cancelled = true;
    };
  }, [selectedEntityId, farMethod]);

  return (
    <main className="content-area">
      <section className="panel-card records-panel">
        <div className="section-head records-head-row">
          <div>
            <h1>Schedule III</h1>
            <p className="muted">{rows.length} rows</p>
          </div>
        </div>
        <div className="records-filter-row">
          <FarMethodSelector value={farMethod} onChange={setFarMethod} />
        </div>

        {isEntityMissing ? <p className="status error">{ENTITY_REQUIRED_MESSAGE}</p> : null}
        {loading ? <p className="status info">Loading Schedule III report...</p> : null}
        {error ? <p className="status error">{error}</p> : null}

        <div className="table-wrap">
          <table className="module-table">
            <thead>
              <tr>
                <th>Schedule III Name</th>
                <th>Category</th>
                <th>Opening Gross Block</th>
                <th>Additions</th>
                <th>Deductions</th>
                <th>Closing Gross Block</th>
                <th>Opening Accumulated Depreciation</th>
                <th>Depreciation</th>
                <th>Closing Accumulated Depreciation</th>
                <th>Net Carrying Value</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={`${row.scheduleIIIName || "schedule"}-${row.category || "category"}-${index}`}>
                  <td>{row.scheduleIIIName || "-"}</td>
                  <td>{row.category || "-"}</td>
                  <td>{formatMoney(row.openingGrossBlock)}</td>
                  <td>{formatMoney(row.additions)}</td>
                  <td>{formatMoney(row.deductions)}</td>
                  <td>{formatMoney(row.closingGrossBlock)}</td>
                  <td>{formatMoney(row.openingAccumulatedDepreciation)}</td>
                  <td>{formatMoney(row.depreciation)}</td>
                  <td>{formatMoney(row.closingAccumulatedDepreciation)}</td>
                  <td>{formatMoney(row.netCarryingValue)}</td>
                </tr>
              ))}
              {!loading && !rows.length ? (
                <tr>
                  <td colSpan={10} className="empty-row muted">No Schedule III rows found.</td>
                </tr>
              ) : null}
            </tbody>
          </table>
        </div>
      </section>
    </main>
  );
}
