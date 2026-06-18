import unittest

from app.modules.compliance.api import gst_proxy


class ComplianceGstBooksImportStageHelperTests(unittest.TestCase):
    def test_sales_stage_row_normalizes_connector_shape(self):
        row = {
            "invoice_number": " INV-001 ",
            "invoice_date": "03-Apr-25",
            "book_date": "2025-04-03",
            "customer_gstin": "29abcde1234f1z5",
            "taxable_value": "1,000.00",
            "igst": "180.00",
            "cgst": "",
            "sgst": "",
            "cess": "0",
            "other_amount": "20",
            "invoice_value": "",
        }

        normalized = gst_proxy._books_import_normalize_sales_row(row)

        self.assertEqual(normalized["invoice_date"], "2025-04-03")
        self.assertEqual(normalized["customer_gstin"], "29ABCDE1234F1Z5")
        self.assertEqual(normalized["invoice_value"], 1200.0)

    def test_non_gst_default_decision_uses_skip(self):
        row = {"customer_name": "Non GST", "party_is_non_gst": "yes"}
        normalized = gst_proxy._books_import_normalize_sales_row(row)

        decision = gst_proxy._books_import_default_decision(row, normalized, "sales")

        self.assertEqual(decision["decision"], "skip")
        self.assertTrue(decision["non_gst"])

    def test_match_confidence_exact_record(self):
        row = {
            "invoice_number": "INV-1",
            "invoice_date": "2025-04-03",
            "customer_gstin": "29ABCDE1234F1Z5",
            "taxable_value": 1000,
            "igst": 180,
            "cgst": 0,
            "sgst": 0,
        }

        confidence, differences = gst_proxy._books_import_match_confidence(row, dict(row), "sales")

        self.assertEqual(confidence, 100)
        self.assertEqual(differences, [])


if __name__ == "__main__":
    unittest.main()
