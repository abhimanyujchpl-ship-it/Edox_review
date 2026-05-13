import { X } from "lucide-react";
import { createPortal } from "react-dom";

export default function TrackerToast({ toast, onClose }) {
  if (!toast) return null;
  return createPortal(
    <div className={`tracker-toast tracker-toast-${toast.type} ${toast.visible ? "show" : "hide"}`} key={toast.id}>
      <span>{toast.message}</span>
      <button type="button" className="tracker-toast-close" onClick={onClose} aria-label="Close notification">
        <X size={15} />
      </button>
    </div>,
    document.body
  );
}

