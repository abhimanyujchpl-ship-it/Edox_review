import type { PayrollNavItem } from "../types";

type PayrollSecondaryNavProps = {
  items: PayrollNavItem[];
  activePath: string;
  onNavigate: (path: string) => void;
};

function normalizePath(path: string) {
  return path.length > 1 ? path.replace(/\/+$/, "") : path;
}

function isActivePath(activePath: string, itemPath: string) {
  const normalizedActive = normalizePath(activePath);
  const normalizedItem = normalizePath(itemPath);
  return normalizedActive === normalizedItem || normalizedActive.startsWith(`${normalizedItem}/`);
}

export default function PayrollSecondaryNav({ items, activePath, onNavigate }: PayrollSecondaryNavProps) {
  function renderItems(rows: PayrollNavItem[], level = 0) {
    return rows.map((item) => {
      if (item.children?.length && !item.path) {
        return (
          <div key={item.id} className={level > 0 ? "ml-4" : ""}>
            <div className="mb-1 mt-1 px-2.5 text-[10px] font-semibold uppercase tracking-wide text-slate-400">{item.label}</div>
            {renderItems(item.children, level + 1)}
          </div>
        );
      }

      if (!item.path) return null;

      const isActive = isActivePath(activePath, item.path);
      return (
        <div key={item.id} className={level > 0 ? "ml-4" : ""}>
          <button
            onClick={() => onNavigate(item.path!)}
            className={[
              "w-full mb-1.5 transition-colors flex items-center h-9 px-2.5 gap-2.5 rounded-lg text-left",
              isActive ? "bg-slate-900 text-white" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900",
            ].join(" ")}
            title={item.label}
          >
            {item.icon ? <item.icon className="w-4 h-4 flex-shrink-0" /> : <span className="w-4 h-4" />}
            <span className="text-xs font-medium whitespace-nowrap">{item.label}</span>
          </button>
          {item.children?.length ? renderItems(item.children, level + 1) : null}
        </div>
      );
    });
  }

  return <nav className="flex-1 overflow-y-auto p-2">{renderItems(items)}</nav>;
}
