import BusinessSettingsHeader from "./BusinessSettingsHeader";
import { usePayRollEntity } from "../../context/PayRollEntityContext";

type BusinessSettingsPlaceholderProps = {
  title: string;
  description: string;
};

export default function BusinessSettingsPlaceholder({ title }: BusinessSettingsPlaceholderProps) {
  const { selectedEntityName } = usePayRollEntity();

  return (
    <div className="space-y-4">
      <BusinessSettingsHeader
        title={title}
        subtitle="This Business Settings page will be developed in the next phase."
        selectedEntityName={selectedEntityName}
        setupStatus="coming_next"
      />
    </div>
  );
}
