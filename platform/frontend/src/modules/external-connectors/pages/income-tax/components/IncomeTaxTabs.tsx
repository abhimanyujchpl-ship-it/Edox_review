export type IncomeTaxTabKey = "itr" | "epay_tax" | "form26as" | "ais" | "filed_forms" | "files" | "jobs";

type IncomeTaxTabsProps = {
  activeTab: IncomeTaxTabKey;
  onChange: (tab: IncomeTaxTabKey) => void;
};

const tabs: Array<{ key: IncomeTaxTabKey; label: string }> = [
  { key: "itr", label: "Filed Returns" },
  { key: "epay_tax", label: "E-Pay Tax" },
  { key: "form26as", label: "Form 26AS" },
  { key: "ais", label: "AIS / TIS" },
  { key: "filed_forms", label: "Filed Forms" },
  { key: "files", label: "Saved Files" },
  { key: "jobs", label: "Jobs / Logs" },
];

export default function IncomeTaxTabs({ activeTab, onChange }: IncomeTaxTabsProps) {
  return (
    <nav aria-label="Income Tax sections" className="mb-4 flex flex-wrap gap-3">
      {tabs.map((tab) => {
        const isActive = tab.key === activeTab;
        return (
          <button
            key={tab.key}
            type="button"
            onClick={() => onChange(tab.key)}
            aria-current={isActive ? "page" : undefined}
            className={`rounded-full border px-5 py-2 text-sm font-medium transition-colors ${
              isActive
                ? "border-slate-900 bg-slate-900 text-white"
                : "border-slate-300 bg-white text-slate-700 hover:bg-slate-100 hover:text-slate-900"
            }`}
          >
            {tab.label}
          </button>
        );
      })}
    </nav>
  );
}
