import { X } from "lucide-react";
import { ReactNode, useEffect } from "react";
import { createPortal } from "react-dom";

export function MaCard({ title, subtitle, children, actions }: { title?: string; subtitle?: string; children: ReactNode; actions?: ReactNode }) {
  return (
    <section className="card form-card">
      {(title || actions) && (
        <div className="ma-head-row">
          <div>
            {title ? <h2 className="section-title">{title}</h2> : null}
            {subtitle ? <p className="page-subtitle">{subtitle}</p> : null}
          </div>
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function MaModal({
  open,
  title,
  onClose,
  children,
  size = "lg",
  closeOnBackdrop = true,
  closeOnEscape = true,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && closeOnEscape) {
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [closeOnEscape, onClose, open]);

  if (!open) return null;

  const modalNode = (
    <div className="ma-modal-overlay" onClick={closeOnBackdrop ? onClose : undefined} role="presentation">
      <div className={`ma-modal ma-modal-${size}`} onClick={(e) => e.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="ma-modal-title">
        <div className="ma-modal-head">
          <h3 id="ma-modal-title">{title}</h3>
          <button className="ghost-icon" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="ma-modal-body">{children}</div>
      </div>
    </div>
  );

  if (typeof document === "undefined") return modalNode;
  return createPortal(modalNode, document.body);
}

export function MaDrawer({
  open,
  title,
  onClose,
  children,
  size = "lg",
  closeOnBackdrop = true,
  closeOnEscape = true,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
  size?: "sm" | "md" | "lg" | "xl";
  closeOnBackdrop?: boolean;
  closeOnEscape?: boolean;
}) {
  useEffect(() => {
    if (!open) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape" && closeOnEscape) {
        onClose();
      }
    };
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("keydown", handleKeyDown);
      document.body.style.overflow = previousOverflow;
    };
  }, [closeOnEscape, onClose, open]);

  if (!open) return null;

  const drawerNode = (
    <div className="ma-modal-overlay ma-drawer-overlay" onClick={closeOnBackdrop ? onClose : undefined} role="presentation">
      <div className={`ma-drawer ma-drawer-${size}`} onClick={(event) => event.stopPropagation()} role="dialog" aria-modal="true" aria-labelledby="ma-drawer-title">
        <div className="ma-modal-head ma-drawer-head">
          <h3 id="ma-drawer-title">{title}</h3>
          <button className="ghost-icon" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="ma-modal-body ma-drawer-body">{children}</div>
      </div>
    </div>
  );

  if (typeof document === "undefined") return drawerNode;
  return createPortal(drawerNode, document.body);
}

export function MaFormSection({ title, children }: { title: string; children: ReactNode }) {
  return (
    <fieldset className="ma-form-section">
      <legend>{title}</legend>
      <div className="grid-form">{children}</div>
    </fieldset>
  );
}

export function MaInfoGrid({ children }: { children: ReactNode }) {
  return <div className="ma-info-grid">{children}</div>;
}

export function MaInfoItem({ label, value, tone = "default" }: { label: string; value: ReactNode; tone?: "default" | "muted" }) {
  return (
    <div className={`ma-info-item ${tone === "muted" ? "muted" : ""}`}>
      <span className="ma-info-label">{label}</span>
      <div className="ma-info-value">{value}</div>
    </div>
  );
}

export function MaChip({ children, tone = "default" }: { children: ReactNode; tone?: "default" | "success" | "danger" | "muted" | "brand" }) {
  return <span className={`ma-chip ${tone}`}>{children}</span>;
}

export function MaEmpty({ title, description }: { title: string; description: string }) {
  return (
    <div className="ma-empty">
      <p className="ma-empty-title">{title}</p>
      <p className="ma-empty-subtitle">{description}</p>
    </div>
  );
}

export function MaSkeletonTable() {
  return (
    <div className="ma-skeleton-table">
      {[...Array(5)].map((_, i) => (
        <div key={i} className="ma-skeleton-row" />
      ))}
    </div>
  );
}

export function MaConfirm({
  open,
  title,
  description,
  onCancel,
  onConfirm,
  confirmLabel = "Confirm",
}: {
  open: boolean;
  title: string;
  description: string;
  onCancel: () => void;
  onConfirm: () => void;
  confirmLabel?: string;
}) {
  if (!open) return null;
  return (
    <MaModal open={open} title={title} onClose={onCancel}>
      <p className="page-subtitle">{description}</p>
      <div className="ma-actions-row">
        <button className="btn-secondary" onClick={onCancel}>Cancel</button>
        <button className="btn-danger" onClick={onConfirm}>{confirmLabel}</button>
      </div>
    </MaModal>
  );
}
