import { PageCard, StatusPill } from "../components/Ui";

export default function BuilderPage() {
  return (
    <div className="space-y-4 animate-fade-up">
      <PageCard
        title="Builder"
        subtitle="Design and configure TDS workflow building blocks"
        actions={<StatusPill label="Ready" tone="emerald" />}
      >
        <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-600">
          Builder workspace is ready. Add your portal builder components here.
        </div>
      </PageCard>
    </div>
  );
}
