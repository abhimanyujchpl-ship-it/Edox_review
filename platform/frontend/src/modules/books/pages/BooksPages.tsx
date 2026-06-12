import ModuleComingSoonPage from "../../../pages/module/ModuleComingSoonPage";
import BooksMastersPageContent from "./BooksMastersPage";
import BooksPurchasePageContent from "./BooksPurchasePage";
import BooksSalesPageContent from "./BooksSalesPage";

export function BooksOverviewPage() {
  return <ModuleComingSoonPage moduleLabel="Books" />;
}

export function BooksMastersPage() {
  return <BooksMastersPageContent />;
}

export function BooksSalesPage() {
  return <BooksSalesPageContent />;
}

export function BooksPurchasePage() {
  return <BooksPurchasePageContent />;
}

export function BooksPaymentsPage() {
  return <ModuleComingSoonPage moduleLabel="Payments" />;
}

export function BooksLedgerPage() {
  return <ModuleComingSoonPage moduleLabel="Receipts" />;
}

export function BooksProfitLossPage() {
  return <ModuleComingSoonPage moduleLabel="Profit & Loss" />;
}

export function BooksBalanceSheetPage() {
  return <ModuleComingSoonPage moduleLabel="Balance Sheet" />;
}
