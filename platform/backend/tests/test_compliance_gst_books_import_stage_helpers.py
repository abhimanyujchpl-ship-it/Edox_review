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

    def test_upload_column_mapping_detects_common_sales_headers(self):
        row = {
            "Invoice No": "INV-1",
            "Invoice Date": "2025-04-03",
            "Party Name": "Acme",
            "Party GSTIN": "29ABCDE1234F1Z5",
            "Taxable Value": "1000",
        }

        mapping = gst_proxy._books_import_detect_column_mapping(row, "sales")

        self.assertEqual(mapping["invoice_number"], "Invoice No")
        self.assertEqual(mapping["invoice_date"], "Invoice Date")
        self.assertEqual(mapping["customer_name"], "Party Name")
        self.assertEqual(mapping["customer_gstin"], "Party GSTIN")
        self.assertEqual(mapping["taxable_value"], "Taxable Value")

    def test_csv_parser_detects_header_row_and_preserves_source_row(self):
        content = (
            "Books Export,,,,\n"
            "Invoice No,Invoice Date,Party Name,Taxable Value,IGST\n"
            "INV-1,2025-04-03,Acme,1000,180\n"
        ).encode("utf-8")

        parsed = gst_proxy._books_import_parse_tabular_file("sales.csv", content)

        self.assertEqual(parsed["headerRowIdx"], 1)
        self.assertEqual(parsed["rawHeaders"][:5], ["Invoice No", "Invoice Date", "Party Name", "Taxable Value", "IGST"])
        self.assertEqual(parsed["data"][0]["_source_row_number"], 3)

    def test_upload_row_mapping_keeps_source_row_number(self):
        row = {"Invoice No": "INV-1", "Invoice Date": "2025-04-03", "_source_row_number": 8}
        mapping = gst_proxy._books_import_detect_column_mapping(row, "sales")

        mapped = gst_proxy._books_import_mapped_upload_row(row, mapping)

        self.assertEqual(mapped["invoice_number"], "INV-1")
        self.assertEqual(mapped["invoice_date"], "2025-04-03")
        self.assertEqual(mapped["_source_row_number"], 8)


if __name__ == "__main__":
    unittest.main()
