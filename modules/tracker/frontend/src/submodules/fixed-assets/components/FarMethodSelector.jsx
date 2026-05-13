import { getFarMethod, setFarMethod } from "../services/farMethodState.js";

export default function FarMethodSelector({ value, onChange, className = "" }) {
  const selected = value || getFarMethod();

  function handleChange(event) {
    const next = setFarMethod(event.target.value);
    if (typeof onChange === "function") onChange(next);
  }

  return (
    <label className={`records-filter-label ${className}`.trim()}>
      <span className="label-title">Depreciation Method</span>
      <select className="records-filter-input" value={selected} onChange={handleChange}>
        <option value="SLM">SLM</option>
        <option value="WDV">WDV</option>
      </select>
    </label>
  );
}
