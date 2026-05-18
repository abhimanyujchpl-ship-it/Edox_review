import { X } from "lucide-react";
import { ReactNode } from "react";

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
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="ma-modal-overlay" onClick={onClose}>
      <div className="ma-modal" onClick={(e) => e.stopPropagation()}>
        <div className="ma-modal-head">
          <h3>{title}</h3>
          <button className="ghost-icon" onClick={onClose} aria-label="Close">
            <X size={16} />
          </button>
        </div>
        <div className="ma-modal-body">{children}</div>
      </div>
    </div>
  );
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
