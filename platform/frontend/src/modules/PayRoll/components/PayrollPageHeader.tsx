import { usePayRollEntity } from "../context/PayRollEntityContext";
import { PayrollHeroCard } from "./PayrollMainContent";

type PayrollPageHeaderProps = {
  title: string;
  groupLabel: string;
  breadcrumb: string[];
  description: string;
};

export default function PayrollPageHeader({ title, groupLabel, breadcrumb, description }: PayrollPageHeaderProps) {
  const { selectedEntityName } = usePayRollEntity();

  return (
    <PayrollHeroCard
      eyebrow={breadcrumb.join(" / ")}
      title={title}
      description={description}
      selectedEntityName={selectedEntityName}
      statusLabel="Shell Ready"
      statusTone="ready"
      meta={`Group: ${groupLabel}`}
    />
  );
}
