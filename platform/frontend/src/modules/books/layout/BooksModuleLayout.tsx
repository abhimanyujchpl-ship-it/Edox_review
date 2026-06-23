import {
  BookOpen,
  CreditCard,
  FileText,
  LayoutDashboard,
  MapPinned,
  ReceiptText,
  Scale,
  ShoppingCart,
  WalletCards,
} from "lucide-react";

import ModuleShell, { type PrimaryNavItem } from "../../../components/ModuleShell";
import { MODULE_OPTIONS } from "../../../pages/module/moduleOptions";

const PRIMARY_ITEMS: PrimaryNavItem[] = [
  {
    key: "overview",
    label: "Overview",
    icon: LayoutDashboard,
    items: [
      { to: "/module/books/overview", label: "Overview", icon: LayoutDashboard },
      { to: "/module/books/sales-order", label: "Sales Order", icon: FileText },
      { to: "/module/books/sales", label: "Sales", icon: ReceiptText },
      { to: "/module/books/purchase-order", label: "Purchase Order", icon: FileText },
      { to: "/module/books/purchase", label: "Purchase", icon: ShoppingCart },
      { to: "/module/books/expenses", label: "Expenses", icon: WalletCards },
      { to: "/module/books/payments", label: "Payments", icon: CreditCard },
      { to: "/module/books/receipts", label: "Receipts", icon: BookOpen },
      { to: "/module/books/journals", label: "Journals", icon: BookOpen },
      { to: "/module/books/balance-sheet", label: "Balance Sheet", icon: Scale },
    ],
  },
  {
    key: "masters",
    label: "Masters",
    icon: MapPinned,
    items: [
      { to: "/module/books/masters", label: "Masters", icon: MapPinned, matchChildren: true },
    ],
  },
];

export default function BooksModuleLayout() {
  const booksIcon = MODULE_OPTIONS.find((moduleItem) => moduleItem.key === "books")?.icon || WalletCards;

  return (
    <ModuleShell
      appTitle="Edox"
      appSubtitle="Books"
      moduleLabel="Books"
      appIcon={booksIcon}
      primaryItems={PRIMARY_ITEMS}
      moduleOptions={MODULE_OPTIONS}
      showCompanySelector
      showBookSelector
    />
  );
}
