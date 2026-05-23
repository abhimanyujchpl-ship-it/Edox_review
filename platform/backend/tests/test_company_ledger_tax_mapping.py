import unittest

from app.api import companies


class CompanyLedgerTaxMappingTests(unittest.TestCase):
    def test_suggests_section_ledger_as_tds_payable(self) -> None:
        self.assertEqual(
            "tds_payable",
            companies._suggest_ledger_tax_tag("194C Payable", None, "Duties & Taxes", None),
        )

    def test_duties_and_taxes_ledgers_are_mapping_candidates(self) -> None:
        self.assertEqual(
            "duties_taxes",
            companies._suggest_ledger_tax_tag("Contractor Deduction", None, "Duties & Taxes", None),
        )


if __name__ == "__main__":
    unittest.main()
