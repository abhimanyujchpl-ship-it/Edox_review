import { PayrollEmptyState } from "./PayrollMainContent";

type PayrollSetupCardProps = {
  selectedEntityName: string;
};

export default function PayrollSetupCard({ selectedEntityName }: PayrollSetupCardProps) {
  return (
    <PayrollEmptyState
      title="Payroll submodule shell is ready."
      description={`This page will be developed in the next phase for the selected entity: ${selectedEntityName}.`}
    />
  );
}
