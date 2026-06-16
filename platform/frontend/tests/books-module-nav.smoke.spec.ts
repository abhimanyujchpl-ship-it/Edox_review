import { expect, test, type Page } from "@playwright/test";

const TEST_USER = {
  id: 9001,
  username: "books_smoke",
  email: "books.smoke@example.test",
  phone: null,
  full_name: "Books Smoke",
  role: "ADMIN",
  is_active: true,
  has_license_access: true,
  license_count: 1,
  primary_license_name: "Smoke",
  active_license_id: null,
  accessible_licenses: [],
  permissions: ["books.open"],
  modules: ["books"],
  allowed_features: [],
  allowed_access: { modules: [], entities: {} },
  effective_features: [],
  effective_access: { modules: ["books"], entities: {} },
};

const BOOKS_ITEMS = [
  { label: "Overview", path: "/module/books/overview", heading: "Books" },
  { label: "Sales", path: "/module/books/sales", heading: "Sales" },
  { label: "Purchase", path: "/module/books/purchase", heading: "Purchase" },
  { label: "Expenses", path: "/module/books/expenses", heading: "Expenses" },
  { label: "Payments", path: "/module/books/payments", heading: "Payments" },
  { label: "Receipts", path: "/module/books/receipts", heading: "Receipts" },
  { label: "Profit & Loss", path: "/module/books/profit-loss", heading: "Profit & Loss" },
  { label: "Balance Sheet", path: "/module/books/balance-sheet", heading: "Balance Sheet" },
];

const VIEWPORTS = [
  { label: "desktop", width: 1366, height: 768 },
  { label: "tablet", width: 820, height: 1180 },
  { label: "mobile", width: 390, height: 844 },
];

const SALES_SECTIONS = [
  "Sales Invoice",
  "Customer Details",
  "GST Details",
  "Receivables / Outstanding",
  "Sales Return / Credit Note",
  "Sales Reports",
  "Accounting Entry Preview",
];

const SALES_SUMMARIES = [
  "Total Sales",
  "Total Taxable Value",
  "Output GST Payable",
  "Total Receivables",
  "Amount Received",
  "Credit Notes Issued",
  "Overdue Customers",
];

const KYC_CUSTOMERS = [
  {
    id: 701,
    workspace_id: 1,
    entity_id: 19,
    party_type: "customer",
    legal_name: "Gouthami",
    trade_name: null,
    gstin: "29GOUTH1234F1Z5",
    pan: null,
    tan: null,
    state: "Karnataka",
    address: "No 12 MG Road, Bengaluru 560001",
    email: "gouthami@example.test",
    mobile: "9876543210",
    contact_person: "Gouthami",
    is_non_party: false,
    is_non_gst: false,
    msme_status: null,
    tds_applicable: false,
    gst_status: "Active",
    bank_name: null,
    bank_account_number: null,
    bank_ifsc: null,
    payment_terms: null,
    credit_terms: "30 days",
    source: "manual",
    source_reference: null,
    last_transaction_date: null,
    is_active: true,
    remarks: null,
    attachments: [],
    extra_details: {},
    kyc_status: "complete",
    is_blocked: false,
    missing_fields: [],
    reviewed_at: null,
    created_at: "2026-06-11T00:00:00Z",
    updated_at: "2026-06-11T00:00:00Z",
  },
  {
    id: 702,
    workspace_id: 1,
    entity_id: 19,
    party_type: "customer",
    legal_name: "Gouthami",
    trade_name: null,
    gstin: "29SECOND1234F1Z5",
    pan: null,
    tan: null,
    state: "Karnataka",
    address: "Second Street, Bengaluru 560002",
    email: "second@example.test",
    mobile: "9876500000",
    contact_person: null,
    is_non_party: false,
    is_non_gst: false,
    msme_status: null,
    tds_applicable: false,
    gst_status: "Active",
    bank_name: null,
    bank_account_number: null,
    bank_ifsc: null,
    payment_terms: null,
    credit_terms: "15 days",
    source: "manual",
    source_reference: null,
    last_transaction_date: null,
    is_active: true,
    remarks: null,
    attachments: [],
    extra_details: {},
    kyc_status: "complete",
    is_blocked: false,
    missing_fields: [],
    reviewed_at: null,
    created_at: "2026-06-11T00:00:00Z",
    updated_at: "2026-06-11T00:00:00Z",
  },
];

async function seedBooksSession(page: Page) {
  const salesInvoices: Record<string, unknown>[] = [];
  const creditNotes: Record<string, unknown>[] = [];
  let nextInvoiceId = 1;
  let nextCreditNoteId = 1;

  await page.route("https://fonts.googleapis.com/**", async (route) => {
    await route.fulfill({ status: 200, contentType: "text/css", body: "" });
  });
  await page.route("https://fonts.gstatic.com/**", async (route) => {
    await route.fulfill({ status: 204, body: "" });
  });
  await page.route("**/api/auth/me", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(TEST_USER) });
  });
  await page.route("**/api/companies**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([{ id: 19, workspace_id: 1, display_name: "Smoke Entity", tally_company_name: "Smoke Entity", is_active: true }]),
    });
  });
  await page.route("**/api/companies/19/books**", async (route) => {
    await route.fulfill({
      status: 200,
      contentType: "application/json",
      body: JSON.stringify([{ id: 7, entity_id: 19, name: "Primary Books", label: "Primary Books", is_active: true }]),
    });
  });
  await page.route("**/api/companies/19/gstins**", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
  });
  await page.route("**/api/kyc/parties**", async (route) => {
    await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(KYC_CUSTOMERS) });
  });
  await page.route("**/api/books/sales-invoices**", async (route) => {
    const request = route.request();
    const method = request.method().toUpperCase();
    if (method === "GET") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(salesInvoices) });
      return;
    }

    const payload = request.postDataJSON() as Record<string, unknown>;
    if (method === "POST") {
      const row = {
        id: nextInvoiceId++,
        workspace_id: 1,
        created_by_user_id: TEST_USER.id,
        created_by: TEST_USER.username,
        created_at: "2026-06-11T00:00:00Z",
        updated_at: "2026-06-11T00:00:00Z",
        ...payload,
      };
      salesInvoices.unshift(row);
      await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify(row) });
      return;
    }

    if (method === "PUT") {
      const match = new URL(request.url()).pathname.match(/\/books\/sales-invoices\/(\d+)$/);
      const id = match ? Number(match[1]) : 0;
      const index = salesInvoices.findIndex((row) => Number(row.id) === id);
      if (index === -1) {
        await route.fulfill({ status: 404, contentType: "application/json", body: JSON.stringify({ detail: "Sales invoice not found" }) });
        return;
      }
      salesInvoices[index] = {
        ...salesInvoices[index],
        ...payload,
        updated_at: "2026-06-11T00:00:01Z",
      };
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(salesInvoices[index]) });
      return;
    }

    await route.fulfill({ status: 405, contentType: "application/json", body: JSON.stringify({ detail: "Method not allowed" }) });
  });
  await page.route("**/api/books/credit-notes**", async (route) => {
    const request = route.request();
    const method = request.method().toUpperCase();
    if (method === "GET") {
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(creditNotes) });
      return;
    }

    const payload = request.postDataJSON() as Record<string, unknown>;
    if (method === "POST") {
      const row = {
        id: nextCreditNoteId++,
        workspace_id: 1,
        created_by_user_id: TEST_USER.id,
        created_by: TEST_USER.username,
        created_at: "2026-06-11T00:00:00Z",
        updated_at: "2026-06-11T00:00:00Z",
        ...payload,
      };
      creditNotes.unshift(row);
      await route.fulfill({ status: 201, contentType: "application/json", body: JSON.stringify(row) });
      return;
    }

    await route.fulfill({ status: 405, contentType: "application/json", body: JSON.stringify({ detail: "Method not allowed" }) });
  });
  await page.addInitScript((user) => {
    localStorage.setItem("platform_auth_token", "books-smoke-token");
    localStorage.setItem("platform_auth_user", JSON.stringify(user));
    localStorage.setItem("selected_company_id", "19");
    localStorage.setItem("selected_book_id", "7");
    localStorage.setItem(
      "books_sales_persons:v1:19:7",
      JSON.stringify([
        {
          id: "sp-smoke-1",
          companyId: 19,
          entityBookId: 7,
          personName: "Smoke Sales",
          employeeCode: "SP-01",
          department: "Sales",
          phone: "",
          email: "",
          isActive: true,
          updatedAt: "2026-06-11T00:00:00Z",
        },
      ])
    );
    localStorage.setItem(
      "books_invoice_series:v1:19:7",
      JSON.stringify([
        {
          id: "series-smoke-1",
          companyId: 19,
          entityBookId: 7,
          seriesName: "Smoke Invoice",
          prefix: "SMK-",
          suffix: "",
          nextNumber: 1,
          paddingDigits: 3,
          editableNumber: false,
          isActive: true,
          updatedAt: "2026-06-11T00:00:00Z",
        },
      ])
    );
    localStorage.setItem(
      "legacy_supplier_invoice_register",
      JSON.stringify({
        rows: [
          {
            vendorName: "Recovered Legacy Supplier",
            invoiceNumber: "LEGACY-PUR-001",
            invoiceDate: "2026-06-10",
            taxable: "100",
            igst: "18",
            invoiceAmount: "118",
            paymentStatus: "Submitted",
            items: [{ description: "Legacy purchase item", quantity: "1", rate: "100", gstRate: "18" }],
          },
        ],
      })
    );
  }, TEST_USER);
}

async function expectSalesPage(page: Page, verifyActions = false) {
  for (const summary of SALES_SUMMARIES) {
    await expect(page.getByText(summary, { exact: true }).first()).toBeVisible();
  }
  for (const section of SALES_SECTIONS) {
    await expect(page.getByRole("heading", { name: section, exact: true })).toBeVisible();
  }
  await expect(page.getByRole("button", { name: "Create Sales Invoice", exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: "Create Credit Note", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Export Excel", exact: true })).toBeVisible();
  await expect(page.getByRole("button", { name: "Export PDF", exact: true })).toBeVisible();
  await expect(page.getByPlaceholder("Search sales invoice")).toBeVisible();
  await expect(page.getByPlaceholder("Search customer details")).toBeVisible();
  await expect(page.getByText("No sales data available", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("SI-2026-001", { exact: true })).toHaveCount(0);
  await expect(page.getByText("ABC Traders", { exact: true })).toHaveCount(0);

  await page.getByPlaceholder("Search sales invoice").fill("no matching sales invoice");
  await expect(page.getByText("No sales data available", { exact: true }).first()).toBeVisible();
  await page.getByPlaceholder("Search sales invoice").fill("");
  await expect(page.getByText("SI-2026-001", { exact: true })).toHaveCount(0);

  if (!verifyActions) return;

  await page.getByRole("button", { name: "Create Sales Invoice", exact: true }).first().click();
  const invoiceDialog = page.getByRole("dialog", { name: "Create Sales Invoice", exact: true });
  await expect(invoiceDialog).toBeVisible();
  await invoiceDialog.getByLabel("Invoice Number").fill("SI-TEST-001");
  await invoiceDialog.getByLabel("Invoice Date").fill("2026-06-11");
  await expect(invoiceDialog.getByText("2 KYC customers available", { exact: true })).toBeVisible();
  await invoiceDialog.getByLabel("Customer Name").fill("Gouthami - 29GOUTH1234F1Z5");
  await expect(invoiceDialog.getByLabel("Customer Name")).toHaveValue("Gouthami");
  await expect(invoiceDialog.getByLabel("Customer GSTIN")).toHaveValue("29GOUTH1234F1Z5");
  await expect(invoiceDialog.getByLabel("Contact Number")).toHaveValue("9876543210");
  await expect(invoiceDialog.getByLabel("Customer Email")).toHaveValue("gouthami@example.test");
  await expect(invoiceDialog.getByLabel("Customer Address")).toHaveValue(/No 12 MG Road/);
  await expect(invoiceDialog.getByLabel("Credit Period")).toHaveValue("30");
  await expect(invoiceDialog.getByLabel("Due Date")).toHaveValue("2026-07-11");
  await invoiceDialog.getByLabel("Sales Person").selectOption({ label: "Smoke Sales (SP-01, Sales)" });
  await invoiceDialog.getByLabel("Customer Name").fill("Test Customer");
  await invoiceDialog.getByLabel("Customer GSTIN").fill("27TEST1234A1Z5");
  await invoiceDialog.getByLabel("Customer Address").fill("Mumbai");
  await invoiceDialog.getByLabel("Item / Service Name 1").fill("Consulting service");
  await invoiceDialog.getByLabel("Description 1").fill("Consulting service");
  await invoiceDialog.getByLabel("Quantity 1").fill("1");
  await invoiceDialog.getByLabel("Rate 1").fill("1000");
  await invoiceDialog.getByLabel("Discount 1").fill("100");
  await invoiceDialog.getByLabel("Item tax percentage 1").fill("18");
  await expect(invoiceDialog.getByLabel("Subtotal", { exact: true })).toHaveValue("1000.00");
  await expect(invoiceDialog.getByLabel("Discount", { exact: true })).toHaveValue("100.00");
  await invoiceDialog.getByLabel("Payment Status").selectOption("Paid");
  await invoiceDialog.getByLabel("Remarks").fill("Submitted from smoke test");
  await invoiceDialog.getByRole("button", { name: "Submit", exact: true }).click();
  await expect(page.getByText("Sales invoice submitted.", { exact: true })).toBeVisible();
  await expect(page.getByText("SI-TEST-001", { exact: true }).first()).toBeVisible();

  await page.getByRole("button", { name: "View invoice SI-TEST-001", exact: true }).click();
  const viewDialog = page.getByRole("dialog", { name: "View Invoice", exact: true });
  await expect(viewDialog).toBeVisible();
  await expect(viewDialog.getByText("SI-TEST-001", { exact: true })).toBeVisible();
  await viewDialog.getByRole("button", { name: "Close", exact: true }).click();

  await page.getByRole("button", { name: "Edit invoice SI-TEST-001", exact: true }).click();
  const editDialog = page.getByRole("dialog", { name: "Edit Sales Invoice", exact: true });
  await expect(editDialog).toBeVisible();
  await editDialog.getByLabel("Remarks").fill("Edited from smoke test");
  await editDialog.getByRole("button", { name: "Update", exact: true }).click();
  await expect(page.getByText("Sales invoice updated.", { exact: true })).toBeVisible();
  await expect(page.getByText("Edited from smoke test", { exact: true }).first()).toBeVisible();

  const invoiceDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download invoice SI-TEST-001", exact: true }).click();
  expect((await invoiceDownload).suggestedFilename()).toBe("sales-invoice-row.csv");

  await page.getByRole("button", { name: "Create Credit Note", exact: true }).click();
  const creditNoteDialog = page.getByRole("dialog", { name: "Create Credit Note", exact: true });
  await expect(creditNoteDialog).toBeVisible();
  await creditNoteDialog.getByRole("button", { name: "Close dialog", exact: true }).click();

  const reportDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export Excel", exact: true }).click();
  expect((await reportDownload).suggestedFilename()).toBe("sales-register.csv");

  await page.getByRole("button", { name: /Sales Register/ }).click();
  const reportDialog = page.getByRole("dialog", { name: "Sales Register", exact: true });
  await expect(reportDialog).toBeVisible();
  await expect(reportDialog.getByText("SI-TEST-001", { exact: true })).toBeVisible();
  const reportDialogDownload = page.waitForEvent("download");
  await reportDialog.getByRole("button", { name: "Export Excel", exact: true }).click();
  expect((await reportDialogDownload).suggestedFilename()).toBe("sales-register.csv");
  await reportDialog.getByRole("button", { name: "Close dialog", exact: true }).click();
}

async function expectExpensesPage(page: Page, verifyActions = false) {
  for (const summary of [
    "Total Expenses",
    "Taxable Expense Value",
    "Input GST Available",
    "TDS Deducted",
    "Total Payables",
    "Paid Amount",
    "Outstanding Amount",
    "Overdue Payables",
    "Number of Expense Vouchers",
    "Number of Vendors",
  ]) {
    await expect(page.getByText(summary, { exact: true }).first()).toBeVisible();
  }

  for (const section of [
    "Expense Register",
    "Vendor Details",
    "Payables / Outstanding",
    "GST Input Summary",
    "TDS Payable Report",
    "Expense Reports",
  ]) {
    await expect(page.getByRole("heading", { name: section, exact: true }).first()).toBeVisible();
  }

  await expect(page.getByRole("button", { name: "Create Expense Voucher", exact: true })).toBeVisible();
  await expect(page.getByPlaceholder("Search expense register")).toBeVisible();
  await expect(page.getByText("No expense data available", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("button", { name: /Expense Register/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Vendor-wise Expense Report/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /GST Input Summary/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /TDS Payable Report/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Outstanding Payable Report/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Monthly Expense Report/ })).toBeVisible();
  await expect(page.getByRole("button", { name: /Category-wise Expense Report/ })).toBeVisible();
  await expect(page.getByLabel("Expense Register vendor filter").locator("option", { hasText: "RentCo Properties" })).toHaveCount(0);
  await expect(page.getByLabel("Expense Register vendor filter").locator("option", { hasText: "ProServe Consultants" })).toHaveCount(0);
  await expect(page.getByLabel("Expense Register category filter").locator("option", { hasText: "Professional Fees" })).toHaveCount(1);
  await expect(page.getByLabel("Expense Register status filter").locator("option", { hasText: "Partly Paid" })).toHaveCount(1);
  await expect(page.getByLabel("GST month filter").locator("option")).toHaveCount(13);
  await expect(page.getByLabel("GST vendor filter").locator("option", { hasText: "RentCo Properties" })).toHaveCount(0);
  await expect(page.getByLabel("GST vendor filter").locator("option", { hasText: "ProServe Consultants" })).toHaveCount(0);
  await expect(page.getByLabel("GST category filter").locator("option", { hasText: "Professional Fees" })).toHaveCount(1);

  if (!verifyActions) return;
  await expect(page.getByLabel("Expense Register vendor filter").locator("option")).toHaveCount(1);

  await page.getByRole("button", { name: "Create Expense Voucher", exact: true }).click();
  const voucherDialog = page.getByRole("dialog", { name: "Create Expense Voucher", exact: true });
  await expect(voucherDialog).toBeVisible();
  await voucherDialog.getByLabel("Vendor Name").fill("Manual Expense Vendor");
  await voucherDialog.getByLabel("Vendor GSTIN").fill("27MANUA1234F1Z5");
  await voucherDialog.getByLabel("Vendor PAN").fill("MANUA1234F");
  await voucherDialog.getByLabel("Vendor Address").fill("Manual expense vendor address");
  await voucherDialog.getByLabel("Expense Category").selectOption("Professional Fees");
  await expect(voucherDialog.getByLabel("Expense Ledger")).toHaveValue("Professional Fees Ledger");
  await voucherDialog.getByLabel("Invoice Number").fill("EXP-INV-001");
  await voucherDialog.getByLabel("Invoice Date").fill("2026-06-11");
  await voucherDialog.getByLabel("Taxable Amount").fill("100000");
  await voucherDialog.getByLabel("GST Rate").selectOption("18");
  await expect(voucherDialog.getByLabel("CGST")).toHaveValue("Rs. 9,000.00");
  await expect(voucherDialog.getByLabel("SGST")).toHaveValue("Rs. 9,000.00");
  await expect(voucherDialog.getByLabel("IGST")).toHaveValue("Rs. 0.00");
  await expect(voucherDialog.getByLabel("TDS Applicable")).toHaveValue("Yes");
  await expect(voucherDialog.getByLabel("TDS Section")).toHaveValue("194J - Professional Fees");
  await expect(voucherDialog.getByLabel("TDS Rate")).toHaveValue("10");
  await expect(voucherDialog.getByLabel("TDS Amount")).toHaveValue("Rs. 10,000.00");
  await expect(voucherDialog.getByLabel("Net Payable")).toHaveValue("Rs. 1,08,000.00");
  await voucherDialog.getByLabel("Paid Amount").fill("90000");
  await voucherDialog.getByLabel("Payment Mode").selectOption("Bank Transfer");
  await voucherDialog.getByLabel("Payment Date").fill("2026-06-12");
  await voucherDialog.getByLabel("Due Date").fill("2026-07-01");
  await expect(voucherDialog.getByLabel("Balance Payable")).toHaveValue("Rs. 18,000.00");
  await expect(voucherDialog.getByLabel("Payment Status")).toHaveValue("Partly Paid");
  await voucherDialog.locator('input[type="file"]').setInputFiles({
    name: "expense-invoice.pdf",
    mimeType: "application/pdf",
    buffer: Buffer.from("expense invoice"),
  });
  await expect(voucherDialog.getByText("expense-invoice.pdf", { exact: true })).toBeVisible();
  await expect(voucherDialog.getByText("Input GST A/c Dr", { exact: true })).toBeVisible();
  await expect(voucherDialog.getByText("To TDS Payable A/c", { exact: true })).toBeVisible();
  await voucherDialog.getByRole("button", { name: "Save Voucher", exact: true }).click();

  await expect(page.getByText("Expense voucher created.", { exact: true })).toBeVisible();
  await expect(page.getByText("EDOX-EXP-0001", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("cell", { name: "Manual Expense Vendor", exact: true }).first()).toBeVisible();
  await expect(page.getByText("Rs. 1,18,000.00", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Rs. 18,000.00", { exact: true }).first()).toBeVisible();
  await expect(page.getByRole("cell", { name: "Partly Paid", exact: true }).first()).toBeVisible();

  await page.getByRole("button", { name: "View expense voucher EDOX-EXP-0001", exact: true }).click();
  const viewDialog = page.getByRole("dialog", { name: "View Expense Voucher", exact: true });
  await expect(viewDialog).toBeVisible();
  await expect(viewDialog.getByText("Accounting Entry Preview", { exact: true })).toBeVisible();
  await expect(viewDialog.getByText("expense-invoice.pdf", { exact: true })).toBeVisible();
  await viewDialog.getByRole("button", { name: "Close dialog", exact: true }).click();

  await page.getByRole("button", { name: /TDS Payable Report/ }).click();
  const reportDialog = page.getByRole("dialog", { name: "TDS Payable Report", exact: true });
  await expect(reportDialog).toBeVisible();
  await expect(reportDialog.getByRole("cell", { name: "Manual Expense Vendor", exact: true })).toBeVisible();
  await expect(reportDialog.getByRole("cell", { name: "194J - Professional Fees", exact: true })).toBeVisible();
  await reportDialog.getByRole("button", { name: "Close dialog", exact: true }).click();
}

test("Books submenu routes render and highlight responsively without console errors", async ({ page }) => {
  const consoleErrors: string[] = [];
  const requestFailures: string[] = [];
  page.on("console", (message) => {
    if (message.type() === "error") {
      const location = message.location();
      consoleErrors.push(`${message.text()} @ ${location.url || "unknown"}`);
    }
  });
  page.on("pageerror", (error) => consoleErrors.push(error.message));
  page.on("requestfailed", (request) => {
    requestFailures.push(`${request.url()} - ${request.failure()?.errorText || "failed"}`);
  });

  await seedBooksSession(page);

  for (const viewport of VIEWPORTS) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.goto("/module/books/overview");

    for (const item of BOOKS_ITEMS) {
      await page.getByRole("link", { name: item.label, exact: true }).click();
      await expect(page).toHaveURL(new RegExp(`${item.path.replace(/[/-]/g, "\\$&")}$`));
      await expect(page.getByRole("heading", { name: item.heading, exact: true })).toBeVisible();
      await expect(page.locator(`a[href="${item.path}"] > div`).first()).toContainClass("bg-slate-900");
      if (item.path === "/module/books/sales") {
        await expectSalesPage(page, viewport.label === "desktop");
      }
      if (item.path === "/module/books/expenses") {
        await expectExpensesPage(page, viewport.label === "desktop");
      }
    }

    await page.getByRole("button", { name: "Masters", exact: true }).click();
    await expect(page).toHaveURL(/\/module\/books\/masters$/);
    await expect(page.getByRole("heading", { name: "Masters", exact: true })).toBeVisible();
    await expect(page.getByRole("heading", { name: "Dispatch From / Our Addresses", exact: true })).toBeVisible();
    await expect(page.getByLabel("Address Name")).toBeVisible();
    await expect(page.getByRole("link", { name: "Masters", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Sales Person", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Invoice Series", exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Suppliers", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Sales Person", exact: true }).click();
    await expect(page).toHaveURL(/\/module\/books\/masters\/sales-person$/);
    await expect(page.getByRole("heading", { name: "Sales Person", exact: true })).toBeVisible();
    await expect(page.getByLabel("Sales Person Name")).toBeVisible();
    await page.getByLabel("Sales Person Name").fill(`Master Sales ${viewport.label}`);
    await page.getByRole("button", { name: "Save Sales Person", exact: true }).click();
    await expect(page.getByText(`Master Sales ${viewport.label}`, { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Invoice Series", exact: true }).click();
    await expect(page).toHaveURL(/\/module\/books\/masters\/invoice-series$/);
    await expect(page.getByRole("heading", { name: "Invoice Series", exact: true })).toBeVisible();
    await expect(page.getByLabel("Series Name")).toBeVisible();
    await page.getByLabel("Series Name").fill(`Smoke Series ${viewport.label}`);
    await page.getByLabel("Prefix").fill(`SI-${viewport.label.toUpperCase()}-`);
    await page.getByLabel("Next Number").fill("5");
    await page.getByLabel("Padding Digits").fill("4");
    await page.getByRole("button", { name: "Save Invoice Series", exact: true }).click();
    await expect(page.getByText(`Smoke Series ${viewport.label}`, { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Suppliers", exact: true }).click();
    await expect(page).toHaveURL(/\/module\/books\/masters\/suppliers$/);
    await expect(page.getByRole("heading", { name: "Suppliers", exact: true })).toBeVisible();
    await expect(page.getByLabel("Supplier Name")).toBeVisible();
    await page.getByLabel("Supplier Name").fill(`Smoke Supplier ${viewport.label}`);
    await page.getByLabel("Supplier Invoice Number").fill(`SUP-INV-${viewport.label.toUpperCase()}`);
    await page.getByLabel("Supplier GSTIN").fill(`29SUPPL${viewport.label.slice(0, 3).toUpperCase()}1Z5`);
    await page.getByLabel("Supplier State").selectOption("Karnataka");
    await page.getByLabel("State Code").fill("29");
    await page.getByLabel("GST Registration Type").selectOption("Regular");
    await page.getByLabel("Contact Number").fill("9876543210");
    await page.getByLabel("Email").fill(`supplier.${viewport.label}@example.test`);
    await page.getByLabel("Supplier Address").fill("Supplier address for smoke test");
    await page.getByRole("button", { name: "Save Supplier", exact: true }).click();
    await expect(page.getByText(`Smoke Supplier ${viewport.label}`, { exact: true })).toBeVisible();
    await page.goto("/module/books/purchase");
    await expect(page.getByText("LEGACY-PUR-001", { exact: true }).first()).toBeVisible();
    await expect(page.getByText("Recovered Legacy Supplier", { exact: true }).first()).toBeVisible();
    await expect(page.getByText(`Smoke Supplier ${viewport.label}`, { exact: true }).first()).toBeVisible();
    await page.getByRole("button", { name: "Add Purchase Invoice", exact: true }).first().click();
    const purchaseDialog = page.getByRole("dialog", { name: "Create Purchase Invoice", exact: true });
    await purchaseDialog.getByLabel("Supplier Name").fill(`Smoke Supplier ${viewport.label} - 29SUPPL${viewport.label.slice(0, 3).toUpperCase()}1Z5`);
    await expect(purchaseDialog.getByLabel("Supplier Invoice Number")).toHaveValue(`SUP-INV-${viewport.label.toUpperCase()}`);
    await expect(purchaseDialog.getByLabel("Supplier GSTIN")).toHaveValue(`29SUPPL${viewport.label.slice(0, 3).toUpperCase()}1Z5`);
    await purchaseDialog.getByLabel("Supplier Invoice Date").fill("2020-01-01");
    await purchaseDialog.getByLabel("Payment Terms").selectOption("30 Days");
    await expect(purchaseDialog.getByLabel("Payment Status").locator("option")).toHaveText(["Paid", "Draft", "Submitted"]);
    await expect(purchaseDialog.getByLabel("Payment Status")).toHaveValue("Draft");
    await purchaseDialog.getByLabel("GST Tax Treatment").selectOption("Intra-state");
    await purchaseDialog.getByLabel("GST Rate", { exact: true }).selectOption("12");
    await purchaseDialog.getByLabel("rate 1", { exact: true }).fill("4");
    await purchaseDialog.getByLabel("Payment Made").fill("3");
    await expect(purchaseDialog.getByLabel("CGST Input")).toHaveValue("0.24");
    await expect(purchaseDialog.getByLabel("SGST Input")).toHaveValue("0.24");
    await expect(purchaseDialog.getByLabel("Eligible ITC")).toHaveValue("0.48");
    await expect(purchaseDialog.getByLabel("Blocked ITC")).toHaveValue("0.00");
    await expect(purchaseDialog.getByLabel("Balance Payable")).toHaveValue("1.48");
    await expect(purchaseDialog.getByText("Rs. 0.24").first()).toBeVisible();
    await expect(purchaseDialog.getByLabel("Ageing Days")).not.toHaveValue("0 days");
    await purchaseDialog.getByLabel("GST Tax Treatment").selectOption("Inter-state");
    await expect(purchaseDialog.getByLabel("CGST Input")).toHaveValue("0.00");
    await expect(purchaseDialog.getByLabel("SGST Input")).toHaveValue("0.00");
    await expect(purchaseDialog.getByLabel("IGST Input")).toHaveValue("0.48");
    await purchaseDialog.getByLabel("ITC Eligibility Status").selectOption("Blocked");
    await expect(purchaseDialog.getByLabel("Eligible ITC")).toHaveValue("0.00");
    await expect(purchaseDialog.getByLabel("Blocked ITC")).toHaveValue("0.48");
    await purchaseDialog.getByRole("button", { name: "Submit", exact: true }).click();
    await expect(page.getByText("Purchase entry created.", { exact: true })).toBeVisible();
    await expect(page.getByText(`SUP-INV-${viewport.label.toUpperCase()}`, { exact: true }).first()).toBeVisible();
    await page.reload();
    await expect(page.getByText(`SUP-INV-${viewport.label.toUpperCase()}`, { exact: true }).first()).toBeVisible();
  }

  expect({ consoleErrors, requestFailures }).toEqual({ consoleErrors: [], requestFailures: [] });
});
