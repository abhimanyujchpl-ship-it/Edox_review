import { useMemo, useState } from "react";

type Deductee = {
  id: number;
  name: string;
  pan: string;
  type: string;
};

const PERSON_TYPES = ["Individual/HUF", "Company", "Firm", "Trust", "AOP", "LLP"];

export default function DeducteesPage() {
  const [items, setItems] = useState<Deductee[]>([]);
  const [name, setName] = useState("");
  const [pan, setPan] = useState("");
  const [type, setType] = useState(PERSON_TYPES[0]);
  const [query, setQuery] = useState("");

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return items;
    return items.filter((item) => `${item.name} ${item.pan} ${item.type}`.toLowerCase().includes(q));
  }, [items, query]);

  const addItem = () => {
    const trimmedName = name.trim();
    const trimmedPan = pan.trim().toUpperCase();
    if (!trimmedName || !trimmedPan) return;
    setItems((prev) => [...prev, { id: Date.now(), name: trimmedName, pan: trimmedPan, type }]);
    setName("");
    setPan("");
    setType(PERSON_TYPES[0]);
  };

  return (
    <div className="space-y-4 max-w-6xl">
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <h1 className="text-xl font-bold text-slate-900">Deductees</h1>
        <p className="text-sm text-slate-600 mt-1">Maintain deductee directory used for section and rate determination.</p>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
        <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <input
            value={name}
            onChange={(event) => setName(event.target.value)}
            placeholder="Deductee name"
            className="h-9 rounded-lg border border-slate-200 px-3 text-sm"
          />
          <input
            value={pan}
            onChange={(event) => setPan(event.target.value)}
            placeholder="PAN"
            className="h-9 rounded-lg border border-slate-200 px-3 text-sm uppercase"
          />
          <select
            value={type}
            onChange={(event) => setType(event.target.value)}
            className="h-9 rounded-lg border border-slate-200 px-3 text-sm"
          >
            {PERSON_TYPES.map((item) => (
              <option key={item} value={item}>
                {item}
              </option>
            ))}
          </select>
          <button onClick={addItem} className="h-9 rounded-lg bg-primary-600 text-white text-sm font-medium hover:bg-primary-700 transition">
            Add Deductee
          </button>
        </div>

        <input
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder="Search deductees"
          className="h-9 w-full rounded-lg border border-slate-200 px-3 text-sm"
        />
      </div>

      <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <table className="w-full text-sm">
          <thead className="bg-slate-50 text-slate-600">
            <tr>
              <th className="text-left px-4 py-2.5 font-semibold">Name</th>
              <th className="text-left px-4 py-2.5 font-semibold">PAN</th>
              <th className="text-left px-4 py-2.5 font-semibold">Type</th>
              <th className="text-right px-4 py-2.5 font-semibold">Action</th>
            </tr>
          </thead>
          <tbody>
            {filtered.length === 0 ? (
              <tr>
                <td colSpan={4} className="px-4 py-10 text-center text-slate-400">
                  No deductees found.
                </td>
              </tr>
            ) : (
              filtered.map((item) => (
                <tr key={item.id} className="border-t border-slate-100">
                  <td className="px-4 py-2.5 text-slate-800">{item.name}</td>
                  <td className="px-4 py-2.5 text-slate-700 font-medium">{item.pan}</td>
                  <td className="px-4 py-2.5 text-slate-600">{item.type}</td>
                  <td className="px-4 py-2.5 text-right">
                    <button
                      onClick={() => setItems((prev) => prev.filter((row) => row.id !== item.id))}
                      className="h-8 px-3 rounded-lg border border-red-200 text-red-600 text-xs font-medium hover:bg-red-50 transition"
                    >
                      Delete
                    </button>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}

