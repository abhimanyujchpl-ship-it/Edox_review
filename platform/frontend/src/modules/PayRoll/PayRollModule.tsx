import { PayRollAccessProvider } from "./context/PayRollAccessContext";
import { PayRollEntityProvider } from "./context/PayRollEntityContext";
import PayrollRoutes from "./payrollRoutes";

export default function PayRollModule() {
  return (
    <PayRollEntityProvider>
      <PayRollAccessProvider>
        <PayrollRoutes />
      </PayRollAccessProvider>
    </PayRollEntityProvider>
  );
}
