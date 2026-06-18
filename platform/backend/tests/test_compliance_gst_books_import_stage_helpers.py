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

    def test_gstr1_json_builder_creates_b2b_payload(self):
        rows = [
            {
                "id": 10,
                "return_period": "042025",
                "invoice_number": "INV-1",
                "invoice_date": "2025-04-03",
                "book_date": "2025-04-03",
                "customer_gstin": "29ABCDE1234F1Z5",
                "place_of_supply": "29-Karnataka",
                "taxable_value": 1000,
                "igst": 180,
                "cgst": 0,
                "sgst": 0,
                "cess": 0,
                "invoice_value": 1180,
                "rate": 18,
                "hsn_code": "9983",
            }
        ]

        payload = gst_proxy._books_gstr1_build_json(
            rows,
            {"gstin": "29AAAAA0000A1Z5", "state_code": "29"},
        )

        self.assertEqual(payload["gstin"], "29AAAAA0000A1Z5")
        self.assertEqual(payload["fp"], "042025")
        self.assertEqual(payload["b2b"][0]["ctin"], "29ABCDE1234F1Z5")
        self.assertEqual(payload["b2b"][0]["inv"][0]["inum"], "INV-1")
        self.assertEqual(payload["b2b"][0]["inv"][0]["itms"][0]["itm_det"]["iamt"], 180)
        self.assertEqual(payload["hsn"]["hsn_b2b"][0]["hsn_sc"], "9983")

    def test_direct_import_fingerprint_changes_with_key_fields(self):
        base = {
            "invoice_type": "Regular",
            "customer_gstin": "29ABCDE1234F1Z5",
            "invoice_number": "INV-1",
            "invoice_date": "2025-04-03",
            "taxable_value": 1000,
            "igst": 180,
            "cgst": 0,
            "sgst": 0,
            "cess": 0,
            "invoice_value": 1180,
            "voucher_reference": "VR-1",
        }

        same = dict(base)
        changed = {**base, "invoice_number": "INV-2"}

        self.assertEqual(
            gst_proxy._books_direct_import_fingerprint(base, "sales"),
            gst_proxy._books_direct_import_fingerprint(same, "sales"),
        )
        self.assertNotEqual(
            gst_proxy._books_direct_import_fingerprint(base, "sales"),
            gst_proxy._books_direct_import_fingerprint(changed, "sales"),
        )


if __name__ == "__main__":
    unittest.main()
