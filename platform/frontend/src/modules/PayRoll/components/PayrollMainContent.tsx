import type { ReactNode } from "react";
import { Building2, CheckCircle2, Clock3, FileBadge, Plus, Sparkles } from "lucide-react";

import { cn } from "../../../lib/utils";
import "./payrollMainContent.css";

type PayrollMainContentProps = {
  children: ReactNode;
  className?: string;
};

export type PayrollHeroStatusTone = "draft" | "completed" | "ready" | "info" | "warning";

type PayrollHeroCardProps = {
  title: string;
  eyebrow?: string;
  description?: ReactNode;
  selectedEntityName?: string;
  entityLabel?: string;
  statusLabel?: string;
  statusTone?: PayrollHeroStatusTone;
  lastUpdatedText?: string;
  meta?: ReactNode;
  actions?: ReactNode;
  className?: string;
};

type PayrollEmptyStateProps = {
  title: string;
  description?: ReactNode;
  actionLabel?: string;
  disabled?: boolean;
  onAction?: () => void;
  className?: string;
};

function StatusIcon({ tone }: { tone: PayrollHeroStatusTone }) {
  if (tone === "completed") return <CheckCircle2 size={16} />;
  if (tone === "ready") return <Sparkles size={16} />;
  return <Clock3 size={16} />;
}

export default function PayrollMainContent({ children, className }: PayrollMainContentProps) {
  return <div className={cn("payroll-ui-main payroll-main-shell", className)}>{children}</div>;
}

export function PayrollHeroCard({
  title,
  eyebrow = "Payroll",
  description,
  selectedEntityName,
  entityLabel = "Selected Entity",
  statusLabel,
  statusTone = "draft",
  lastUpdatedText,
  meta,
  actions,
  className,
}: PayrollHeroCardProps) {
  return (
    <section className={cn("payroll-hero-card", actions ? "payroll-hero-card--has-actions" : "", className)}>
      <div className="payroll-hero-copy">
        <div className="payroll-hero-kicker-row">
          <p className="payroll-hero-eyebrow">{eyebrow}</p>
          {statusLabel ? (
            <span className={cn("payroll-status-badge", `payroll-status-badge--${statusTone}`)}>
              <StatusIcon tone={statusTone} />
              {statusLabel}
            </span>
          ) : null}
        </div>

        <h1 className="payroll-hero-title">{title}</h1>
        {description ? <p className="payroll-hero-description">{description}</p> : null}

        <div className="payroll-hero-meta">
          <span className="payroll-entity-pill">
            <Building2 size={17} />
            <strong>{entityLabel}:</strong>
            <span>{selectedEntityName || "Please select an entity to continue."}</span>
            {selectedEntityName ? <i aria-hidden="true" /> : null}
          </span>
          {lastUpdatedText ? (
            <span className="payroll-hero-pill">
              <Clock3 size={15} />
              {lastUpdatedText}
            </span>
          ) : null}
          {meta ? <span className="payroll-hero-pill">{meta}</span> : null}
          {actions ? <div className="payroll-hero-actions">{actions}</div> : null}
        </div>
      </div>

      <div className="payroll-hero-visual" aria-hidden="true">
        <div className="payroll-hero-dots" />
        <div className="payroll-hero-wave" />
        <div className="payroll-hero-hex" />
        <div className="payroll-hero-id-card">
          <div className="payroll-hero-avatar" />
          <div className="payroll-hero-lines">
            <span />
            <span />
            <span />
          </div>
        </div>
      </div>
    </section>
  );
}

export function PayrollEmptyState({
  title,
  description,
  actionLabel,
  disabled,
  onAction,
  className,
}: PayrollEmptyStateProps) {
  return (
    <section className={cn("payroll-empty-state", className)}>
      <div className="payroll-empty-illustration" aria-hidden="true">
        <div className="payroll-empty-card">
          <FileBadge size={38} />
          <span />
          <span />
        </div>
      </div>
      <h2>{title}</h2>
      {description ? <p>{description}</p> : null}
      {actionLabel && onAction ? (
        <button type="button" disabled={disabled} onClick={onAction}>
          <Plus size={17} />
          {actionLabel}
        </button>
      ) : null}
    </section>
  );
}
