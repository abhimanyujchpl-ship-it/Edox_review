type ItrDocumentActionsProps = {
  onAction: (kind: "receipt" | "receipt-form" | "json" | "xml" | "intimation") => void;
  disabled?: boolean;
};

const actions: Array<{ key: "receipt" | "receipt-form" | "json" | "xml" | "intimation"; label: string }> = [
  { key: "receipt", label: "Receipt" },
  { key: "receipt-form", label: "ITR Form" },
  { key: "json", label: "JSON" },
  { key: "xml", label: "XML" },
  { key: "intimation", label: "Intimation" },
];

export default function ItrDocumentActions({ onAction, disabled = false }: ItrDocumentActionsProps) {
  return (
    <div className="flex flex-wrap gap-2">
      {actions.map((action) => (
        <button
          key={action.key}
          type="button"
          onClick={() => onAction(action.key)}
          disabled={disabled}
          className="h-10 px-4 rounded-lg border border-slate-300 bg-white text-sm text-slate-800 hover:bg-slate-50 disabled:opacity-50"
        >
          {action.label}
        </button>
      ))}
    </div>
  );
}

