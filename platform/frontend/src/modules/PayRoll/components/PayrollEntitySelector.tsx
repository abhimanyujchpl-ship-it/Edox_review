import { usePayRollEntity } from "../context/PayRollEntityContext";

export default function PayrollEntitySelector() {
  const { entities, loading, loadError, selectedEntityId, selectedEntityName, setSelectedEntityId } = usePayRollEntity();

  return (
    <select
      value={selectedEntityId ?? ""}
      onChange={(event) => setSelectedEntityId(event.target.value ? Number(event.target.value) : null)}
      className="h-8 min-w-[280px] px-3 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40"
      disabled={loading || entities.length === 0}
      title={selectedEntityName || "Select entity"}
    >
      {entities.length === 0 ? (
        <option value="">{loading ? "Loading entities..." : loadError ? "Entities unavailable" : "No entities"}</option>
      ) : (
        entities.map((entity) => (
          <option key={entity.id} value={entity.id}>
            {entity.display_name || entity.tally_company_name}
          </option>
        ))
      )}
    </select>
  );
}
