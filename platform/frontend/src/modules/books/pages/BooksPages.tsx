import ModuleComingSoonPage from "../../../pages/module/ModuleComingSoonPage";
import BooksExpensesPageContent from "./BooksExpensesPage";
import BooksBalanceSheetPageContent from "./BooksBalanceSheetPage";
import BooksJournalsPageContent from "./BooksJournalsPage";
import BooksMastersPageContent from "./BooksMastersPage";
import BooksPaymentsPageContent from "./BooksPaymentsPage";
import BooksPurchaseOrderPageContent from "./BooksPurchaseOrderPage";
import BooksPurchasePageContent from "./BooksPurchasePage";
import BooksReceiptsPageContent from "./BooksReceiptsPage";
import BooksSalesPageContent from "./BooksSalesPage";
import BooksSalesOrderPageContent from "./BooksSalesOrderPage";

export function BooksOverviewPage() {
  return <ModuleComingSoonPage moduleLabel="Books" />;
}

export function BooksMastersPage() {
  return <BooksMastersPageContent />;
}

export function BooksSalesPage() {
  return <BooksSalesPageContent />;
}

export function BooksSalesOrderPage() {
  return <BooksSalesOrderPageContent />;
}

export function BooksPurchasePage() {
  return <BooksPurchasePageContent />;
}

export function BooksPurchaseOrderPage() {
  return <BooksPurchaseOrderPageContent />;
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

export function BooksJournalsPage() {
  return <BooksJournalsPageContent />;
}

export function BooksBalanceSheetPage() {
  return <BooksBalanceSheetPageContent />;
}
