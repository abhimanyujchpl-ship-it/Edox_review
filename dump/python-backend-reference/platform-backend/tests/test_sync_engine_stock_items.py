from datetime import datetime, timezone
from decimal import Decimal
from types import SimpleNamespace
import unittest

from app.modules.connectors.services.sync_engine import _update_existing_stock_item_master


class StockItemMasterUpdateTests(unittest.TestCase):
    def test_existing_opening_baseline_is_preserved(self):
        existing = SimpleNamespace(
            name="Old Name",
            parent="Old Group",
            hsn_code="1111",
            opening_balance_qty=Decimal("10.000"),
            opening_balance_value=Decimal("250.00"),
            extra={
                "opening_qty_text": "10 Nos",
                "opening_rate_text": "25/Nos",
                "godown_openings": [{"godown": "Main Location", "opening_qty": 10}],
                "reporting_uom": "Nos",
            },
            last_synced_at=None,
        )
        now = datetime.now(timezone.utc)

        _update_existing_stock_item_master(
            existing,
            {
                "name": "Updated Name",
                "parent": "Updated Group",
                "hsn_code": "2222",
                "opening_balance_qty": Decimal("99.000"),
                "opening_balance_value": Decimal("9900.00"),
                "extra": {
                    "opening_qty_text": "99 Nos",
                    "opening_rate_text": "100/Nos",
                    "godown_openings": [{"godown": "Main Location", "opening_qty": 99}],
                    "reporting_uom": "Kg",
                    "alt_unit": "Box",
                },
            },
            now,
        )

        self.assertEqual(existing.name, "Updated Name")
        self.assertEqual(existing.parent, "Updated Group")
        self.assertEqual(existing.hsn_code, "2222")
        self.assertEqual(existing.opening_balance_qty, Decimal("10.000"))
        self.assertEqual(existing.opening_balance_value, Decimal("250.00"))
        self.assertEqual(existing.extra["opening_qty_text"], "10 Nos")
        self.assertEqual(existing.extra["opening_rate_text"], "25/Nos")
        self.assertEqual(existing.extra["godown_openings"][0]["opening_qty"], 10)
        self.assertEqual(existing.extra["reporting_uom"], "Kg")
        self.assertEqual(existing.extra["alt_unit"], "Box")
        self.assertEqual(existing.last_synced_at, now)


if __name__ == "__main__":
    unittest.main()
