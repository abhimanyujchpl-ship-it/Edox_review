import unittest
from datetime import date
from unittest.mock import patch

from app.modules.compliance.api import gst_proxy


class _FakeScalarDb:
    def __init__(self, row):
        self.row = row

    def execute(self, *args, **kwargs):
        return self

    def mappings(self):
        return self

    def first(self):
        return self.row


class ComplianceGstReconciliationV2HelperTests(unittest.TestCase):
    def test_paginated_response_matches_sidecar_shape(self):
        response = gst_proxy._recon_v2_paginated_response(
            [{"id": 1}],
            11,
            {"page": 2, "limit": 5},
        )

        self.assertTrue(response["success"])
        self.assertEqual(response["data"]["records"], [{"id": 1}])
        self.assertEqual(response["data"]["pagination"]["totalRecords"], 11)
        self.assertEqual(response["data"]["pagination"]["totalPages"], 3)
        self.assertTrue(response["data"]["pagination"]["hasNextPage"])
        self.assertTrue(response["data"]["pagination"]["hasPrevPage"])

    def test_sales_summary_includes_confirmed_tags(self):
        scope = gst_proxy.GstinScope(gstin_id=None, gstin="", requested=False)
        with patch.object(
            gst_proxy,
            "_recon_v2_table_summary",
            side_effect=[
                {"count": 7, "taxable_value": "700.50", "total_tax": "126.09"},
                {"count": 6, "taxable_value": "600.00", "total_tax": "108.00"},
            ],
        ), patch.object(gst_proxy, "_recon_v2_sales_tagged_count", return_value=1):
            summary = gst_proxy._recon_v2_sales_summary(
                _FakeScalarDb({"count": 2}),
                client_id=1,
                financial_year_id=2,
                return_period="042025",
                scope=scope,
            )

        self.assertEqual(summary["matched"], 3)
        self.assertEqual(summary["missingInGstr1"], 3)
        self.assertEqual(summary["missingInBooks"], 4)
        self.assertEqual(summary["taxableValueDifference"], 100.5)
        self.assertEqual(summary["taxDifference"], 18.090000000000003)

    def test_purchase_summary_counts_missing_records(self):
        scope = gst_proxy.GstinScope(gstin_id=None, gstin="", requested=False)
        with patch.object(
            gst_proxy,
            "_recon_v2_table_summary",
            side_effect=[
                {"count": 4, "taxable_value": 400, "total_tax": 72},
                {"count": 6, "taxable_value": 600, "total_tax": 108},
            ],
        ):
            summary = gst_proxy._recon_v2_purchase_summary(
                _FakeScalarDb({"count": 3}),
                client_id=1,
                financial_year_id=2,
                return_period=None,
                scope=scope,
            )

        self.assertEqual(summary["matched"], 3)
        self.assertEqual(summary["missingIn2B"], 3)
        self.assertEqual(summary["missingInBooks"], 1)
        self.assertEqual(summary["taxableValueDifference"], -200)
        self.assertEqual(summary["taxDifference"], -36)

    def test_gstr3b_aggregate_sums_period_rows(self):
        aggregate = gst_proxy._recon_gstr3b_aggregate_rows(
            [
                {
                    "return_period": "042025",
                    "outward_taxable_igst": 100,
                    "itc_net_igst": 25,
                    "tax_payable_igst": 75,
                },
                {
                    "return_period": "052025",
                    "outward_taxable_igst": "40",
                    "itc_net_igst": "5",
                    "tax_payable_igst": "35",
                },
            ]
        )

        self.assertIsNotNone(aggregate)
        assert aggregate is not None
        self.assertIsNone(aggregate["return_period"])
        self.assertEqual(aggregate["outward_taxable_igst"], 140)
        self.assertEqual(aggregate["itc_net_igst"], 30)
        self.assertEqual(aggregate["tax_payable_igst"], 110)

    def test_gstr1_totals_subtract_credit_notes(self):
        totals = gst_proxy._recon_gstr1_totals(
            [
                {"invoice_type": "B2B", "taxable_value": 1000, "igst": 100, "cgst": 50, "sgst": 50, "cess": 5},
                {"invoice_type": "CDNR", "taxable_value": 200, "igst": 20, "cgst": 10, "sgst": 10, "cess": 1},
            ]
        )

        self.assertEqual(totals["taxableValue"], 800)
        self.assertEqual(totals["igst"], 80)
        self.assertEqual(totals["cgst"], 40)
        self.assertEqual(totals["sgst"], 40)
        self.assertEqual(totals["cess"], 4)

    def test_gstr2b_totals_bucket_credit_notes_by_itc_availability(self):
        totals = gst_proxy._recon_gstr2b_totals(
            [
                {"itc_availability": "Available", "note_type": None, "igst": 100, "cgst": 50, "sgst": 50, "cess": 5},
                {"itc_availability": "Y", "note_type": "C", "igst": 10, "cgst": 5, "sgst": 5, "cess": 1},
                {"itc_availability": "N", "note_type": None, "igst": 7, "cgst": 3, "sgst": 3, "cess": 0},
                {"itc_availability": "Not Available", "note_type": None, "igst": 2, "cgst": 1, "sgst": 1, "cess": 0},
            ]
        )

        self.assertEqual(totals["itcAvailable"], {"igst": 90.0, "cgst": 45.0, "sgst": 45.0, "cess": 4.0})
        self.assertEqual(totals["itcNotAvailable"], {"igst": 9.0, "cgst": 4.0, "sgst": 4.0, "cess": 0.0})

    def test_gstr3b_comparison_payload_marks_matching_values(self):
        payload = gst_proxy._recon_gstr3b_comparison_payload(
            gstr3b={
                "outward_taxable_igst": 100,
                "outward_taxable_cgst": 50,
                "outward_taxable_sgst": 50,
                "itc_net_igst": 20,
                "itc_net_cgst": 10,
                "itc_net_sgst": 10,
                "tax_payable_igst": 80,
                "tax_payable_cgst": 40,
                "tax_payable_sgst": 40,
            },
            gstr1_totals={"taxableValue": 1000, "igst": 100, "cgst": 50, "sgst": 50, "cess": 0},
            gstr2b_totals={
                "itcAvailable": {"igst": 20, "cgst": 10, "sgst": 10, "cess": 0},
                "itcNotAvailable": {"igst": 0, "cgst": 0, "sgst": 0, "cess": 0},
            },
        )

        self.assertTrue(payload["gstr3bExists"])
        for section in ("outwardSupplies", "itcClaimed", "taxLiability"):
            self.assertTrue(all(row["status"] == "match" for row in payload[section]["comparisons"]))

    def test_standard_sales_classifies_section_mismatch(self):
        gstr1 = {
            "invoice_type": "B2B",
            "invoice_number": "INV-1",
            "receiver_gstin": "29ABCDE1234F1Z5",
            "taxable_value": 1000,
            "igst": 180,
            "invoice_value": 1180,
        }
        books = {
            "invoice_type": "B2C",
            "invoice_number": "INV1",
            "customer_gstin": "",
            "taxable_value": 1000,
            "igst": 180,
            "invoice_value": 1180,
        }

        differences = gst_proxy._recon_sales_compare_invoices(gstr1, books)
        action = gst_proxy._recon_sales_classify_pair(gstr1=gstr1, books=books, differences=differences)

        self.assertIn("SECTION_MISMATCH", action["reason_codes"])
        self.assertEqual(action["action_bucket"], "classification_issue")
        self.assertTrue(action["requires_action"])

    def test_standard_sales_filters_b2c_rows(self):
        self.assertFalse(gst_proxy._recon_is_regular_gstr1_sales_row({"invoice_type": "B2CS"}))
        self.assertFalse(gst_proxy._recon_is_regular_books_sales_row({"invoice_type": "B2C"}))
        self.assertTrue(gst_proxy._recon_is_regular_books_sales_row({"invoice_type": "B2B", "customer_gstin": "29ABCDE1234F1Z5"}))

    def test_standard_purchase_classifies_itc_at_risk(self):
        gstr2b = {
            "document_type": "B2B",
            "supplier_gstin": "29ABCDE1234F1Z5",
            "invoice_number": "PINV-1",
            "itc_availability": "Not Available",
            "reason": "Supplier issue",
            "taxable_value": 1000,
            "igst": 180,
            "invoice_value": 1180,
        }
        books = {
            "invoice_type": "B2B",
            "supplier_gstin": "29ABCDE1234F1Z5",
            "invoice_number": "PINV1",
            "itc_eligible": True,
            "taxable_value": 1000,
            "igst": 180,
            "invoice_value": 1180,
        }

        differences = gst_proxy._recon_purchase_compare_invoices(gstr2b, books)
        action = gst_proxy._recon_purchase_classify_pair(gstr2b=gstr2b, books=books, differences=differences)

        self.assertEqual(differences, [])
        self.assertEqual(action["action_bucket"], "itc_at_risk")
        self.assertIn("ITC_CLAIMED_NOT_AVAILABLE", action["reason_codes"])

    def test_standard_purchase_duplicate_key_uses_supplier_and_invoice(self):
        key = gst_proxy._recon_purchase_match_key(
            {"supplier_gstin": "29abcde1234f1z5", "invoice_number": "Pinv / 001"}
        )

        self.assertEqual(key, "29ABCDE1234F1Z5_PINV001")

    def test_einvoice_books_exclusion_handles_b2c_and_missing_gstin(self):
        b2c = gst_proxy._recon_einvoice_books_exclusion({"invoice_type": "B2C", "customer_gstin": ""})
        missing_gstin = gst_proxy._recon_einvoice_books_exclusion({"invoice_type": "B2B", "customer_gstin": ""})

        self.assertEqual(b2c["action_bucket"], "einvoice_excluded_b2c")
        self.assertEqual(missing_gstin["action_bucket"], "einvoice_gstin_missing")

    def test_einvoice_generation_status_can_create_for_current_invoice(self):
        status = gst_proxy._recon_einvoice_generation_status(
            {
                "invoice_number": "INV-1",
                "invoice_date": date.today().isoformat(),
                "customer_gstin": "29ABCDE1234F1Z5",
                "place_of_supply": "29 - Karnataka",
                "invoice_value": 1180,
                "taxable_value": 1000,
                "igst": 180,
                "hsn_code": "9983",
            }
        )

        self.assertEqual(status["action_bucket"], "can_create_einvoice")
        self.assertEqual(status["days_since_invoice"], 0)

    def test_einvoice_compare_flags_non_generated_irn_status(self):
        differences = gst_proxy._recon_einvoice_compare_invoices(
            {
                "document_type": "B2B",
                "invoice_number": "INV-1",
                "receiver_gstin": "29ABCDE1234F1Z5",
                "place_of_supply": "29 - Karnataka",
                "taxable_value": 1000,
                "igst": 180,
                "invoice_value": 1180,
            },
            {
                "invoice_type": "B2B",
                "invoice_number": "INV1",
                "customer_gstin": "29ABCDE1234F1Z5",
                "place_of_supply": "29 - Karnataka",
                "taxable_value": 1000,
                "igst": 180,
                "invoice_value": 1180,
            },
        )

        self.assertEqual(differences[0]["field"], "IRN Status")
        self.assertEqual(differences[0]["einvoice"], "Not Generated")

    def test_einvoice_duplicate_warnings_group_irn_and_books_invoice(self):
        warnings = gst_proxy._recon_einvoice_duplicate_warnings(
            [
                {"id": 1, "document_type": "B2B", "receiver_gstin": "29ABCDE1234F1Z5", "invoice_number": "INV-1", "irn": "IRN1"},
                {"id": 2, "document_type": "B2B", "receiver_gstin": "29ABCDE1234F1Z5", "invoice_number": "INV-2", "irn": "IRN1"},
            ],
            [
                {"id": 3, "invoice_type": "B2B", "customer_gstin": "29ABCDE1234F1Z5", "invoice_number": "INV-3"},
                {"id": 4, "invoice_type": "B2B", "customer_gstin": "29ABCDE1234F1Z5", "invoice_number": "INV3"},
            ],
        )

        warning_keys = {(warning["source"], warning["duplicate_type"]) for warning in warnings}
        self.assertIn(("einvoice", "IRN"), warning_keys)
        self.assertIn(("books", "Invoice/GSTIN"), warning_keys)


if __name__ == "__main__":
    unittest.main()
