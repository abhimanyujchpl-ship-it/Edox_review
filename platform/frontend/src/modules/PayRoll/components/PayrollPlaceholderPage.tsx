import PayrollPageHeader from "./PayrollPageHeader";
import PayrollSetupCard from "./PayrollSetupCard";
import { usePayRollEntity } from "../context/PayRollEntityContext";

type PayrollPlaceholderPageProps = {
  title: string;
  groupLabel: string;
  description: string;
  breadcrumb: string[];
};

export default function PayrollPlaceholderPage({ title, groupLabel, description, breadcrumb }: PayrollPlaceholderPageProps) {
  const { selectedEntityName } = usePayRollEntity();

  return (
    <div className="space-y-4">
      <PayrollPageHeader title={title} groupLabel={groupLabel} description={description} breadcrumb={breadcrumb} />

      {selectedEntityName ? (
        <PayrollSetupCard selectedEntityName={selectedEntityName} />
      ) : (
        <section className="rounded-2xl border border-slate-200 bg-white px-4 py-3">
          <p className="text-sm font-medium text-slate-900">Please select an entity to continue.</p>
        </section>
      )}
    </div>
  );
}
