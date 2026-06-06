import {
  BadgeCheck,
  Banknote,
  BookCheck,
  BriefcaseBusiness,
  Building2,
  CalendarCheck,
  ClipboardCheck,
  FileCheck2,
  FileSpreadsheet,
  Landmark,
  ReceiptText,
  Scale,
  ShieldCheck,
  WalletCards,
} from "lucide-react";

import ModuleShell, { PrimaryNavItem } from "../../../components/ModuleShell";
import { MODULE_OPTIONS } from "../../../pages/module/moduleOptions";

const PRIMARY_ITEMS: PrimaryNavItem[] = [
  {
    key: "control",
    label: "Control",
    icon: CalendarCheck,
    items: [
      { to: "/module/books-closure/dashboard", label: "Dashboard", icon: FileCheck2 },
      { to: "/module/books-closure/masters", label: "Masters", icon: Building2 },
      { to: "/module/books-closure/closure", label: "Month Close", icon: BadgeCheck },
    ],
  },
  {
    key: "brs",
    label: "BRS",
    icon: Banknote,
    items: [
      { to: "/module/books-closure/bank-reconciliation", label: "Bank Reconciliation", icon: Banknote },
    ],
  },
  {
    key: "reviews",
    label: "Reviews",
    icon: BookCheck,
    items: [
      { to: "/module/books-closure/reviews/general-ledger", label: "General Ledger", icon: BookCheck },
      { to: "/module/books-closure/reviews/journals", label: "Journals", icon: ClipboardCheck },
      { to: "/module/books-closure/reviews/accruals", label: "Accruals", icon: FileSpreadsheet },
      { to: "/module/books-closure/reviews/provisions", label: "Provisions", icon: ShieldCheck },
      { to: "/module/books-closure/reviews/prepaids", label: "Prepaids", icon: WalletCards },
      { to: "/module/books-closure/reviews/fixed-assets", label: "Fixed Assets", icon: Landmark },
      { to: "/module/books-closure/reviews/receivables", label: "Receivables", icon: ReceiptText },
      { to: "/module/books-closure/reviews/payables", label: "Payables", icon: BriefcaseBusiness },
      { to: "/module/books-closure/reviews/expenses", label: "Expenses", icon: Scale },
      { to: "/module/books-closure/reviews/exceptions", label: "Exceptions", icon: FileCheck2 },
    ],
  },
  {
    key: "compliance",
    label: "Compliance",
    icon: ShieldCheck,
    items: [
      { to: "/module/books-closure/compliance", label: "Compliance Status", icon: ShieldCheck },
    ],
  },
];

export default function BooksClosureModuleLayout() {
  const closureIcon =
    MODULE_OPTIONS.find((moduleItem) => moduleItem.key === "books-closure")?.icon || FileCheck2;

  return (
    <ModuleShell
      appTitle="Edox"
      appSubtitle="Books Closure"
      moduleLabel="Books Closure"
      appIcon={closureIcon}
      primaryItems={PRIMARY_ITEMS}
      moduleOptions={MODULE_OPTIONS}
      showCompanySelector
      showBookSelector
    />
  );
}

