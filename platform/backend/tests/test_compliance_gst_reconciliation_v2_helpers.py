import unittest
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


if __name__ == "__main__":
    unittest.main()
