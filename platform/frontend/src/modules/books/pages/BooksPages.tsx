import ModuleComingSoonPage from "../../../pages/module/ModuleComingSoonPage";
import BooksExpensesPageContent from "./BooksExpensesPage";
import BooksMastersPageContent from "./BooksMastersPage";
import BooksPaymentsPageContent from "./BooksPaymentsPage";
import BooksPurchasePageContent from "./BooksPurchasePage";
import BooksReceiptsPageContent from "./BooksReceiptsPage";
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

export function BooksExpensesPage() {
  return <BooksExpensesPageContent />;
}

export function BooksPaymentsPage() {
  return <BooksPaymentsPageContent />;
}

export function BooksReceiptsPage() {
  return <BooksReceiptsPageContent />;
}

export function BooksLedgerPage() {
  return <BooksReceiptsPageContent />;
}

export function BooksProfitLossPage() {
  return <ModuleComingSoonPage moduleLabel="Profit & Loss" />;
}

export function BooksBalanceSheetPage() {
  return <ModuleComingSoonPage moduleLabel="Balance Sheet" />;
}
