import unittest

from app.modules.compliance.api import gst_proxy


class ComplianceGstTaggingHelperTests(unittest.TestCase):
    def test_gstr1_exact_match_uses_normalized_invoice_and_records_gstin_signal(self):
        cfg = gst_proxy.COMPLIANCE_GST_TAGGING_CONFIGS["gstr1_books"]

        exact, partial = gst_proxy._tagging_find_auto_matches(
            cfg,
            [
                {
                    "id": 1,
                    "invoice_number": "INV-001",
                    "receiver_gstin": "29ABCDE1234F1Z5",
                    "taxable_value": 1000,
                }
            ],
            [
                {
                    "id": 9,
                    "invoice_number": "INV001",
                    "customer_gstin": "29ABCDE1234F1Z5",
                    "taxable_value": 1000,
                }
            ],
        )

        self.assertEqual(partial, [])
        self.assertEqual(len(exact), 1)
        self.assertEqual(exact[0]["gstr1_id"], 1)
        self.assertEqual(exact[0]["books_sales_id"], 9)
        self.assertTrue(exact[0]["is_confirmed"])
        self.assertEqual(exact[0]["match_fields"], {"invoice_number": True, "gstin": True})

    def test_einvoice_partial_match_requires_exact_gstin(self):
        cfg = gst_proxy.COMPLIANCE_GST_TAGGING_CONFIGS["einvoice_books"]

        exact, partial = gst_proxy._tagging_find_auto_matches(
            cfg,
            [
                {
                    "id": 2,
                    "invoice_number": "EINV-100",
                    "receiver_gstin": "29ABCDE1234F1Z5",
                    "taxable_value": 1000,
                }
            ],
            [
                {
                    "id": 20,
                    "invoice_number": "EINV-101",
                    "customer_gstin": "29ABCDE1234F1Z5",
                    "taxable_value": 1000,
                },
                {
                    "id": 21,
                    "invoice_number": "EINV-100",
                    "customer_gstin": "27ABCDE1234F1Z5",
                    "taxable_value": 1000,
                },
            ],
        )

        self.assertEqual(exact, [])
        self.assertEqual(len(partial), 1)
        self.assertEqual(partial[0]["einvoice_id"], 2)
        self.assertEqual(partial[0]["books_sales_id"], 20)
        self.assertFalse(partial[0]["is_confirmed"])


if __name__ == "__main__":
    unittest.main()
