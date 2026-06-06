from __future__ import annotations

import unittest
from collections import Counter
from datetime import date
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import patch

from sqlalchemy import create_engine, text
from sqlalchemy.orm import sessionmaker

import app.modules.connectors.services.stock_valuation_adjusted as svc
from app.models.stock_value_adjustment import StockValueAdjustmentAllocation, StockValueAdjustmentTag
from app.modules.connectors.services.stock_valuation_adjusted import (
    AdjTallyPlan,
    CandidateLine,
    PlannedAdjTallyAllocation,
    _allocation_counts_for_adjusted_value,
    _copy_adjusted_input_columns,
    list_unallocated_value_only_vouchers,
    _plan_stock_value_adjustment_adj_tally_allocations,
)


def _line(
    *,
    line_id: int,
    voucher_id: int,
    voucher_date: date,
    voucher_type: str,
    voucher_number: str,
    reference_number: str | None,
    narration: str,
    item: str = "0.65 X 90 - 8011 H14 (H) Alu",
    godown: str = "U-5 Ahmedabad",
    qty: Decimal = Decimal("0"),
    amount: Decimal = Decimal("0"),
    kind: str = "value_only",
) -> CandidateLine:
    item_key = item.lower()
    godown_key = godown.lower()
    return CandidateLine(
        line_id=line_id,
        voucher_id=voucher_id,
        voucher_date=voucher_date,
        voucher_type=voucher_type,
        voucher_number=voucher_number,
        reference_number=reference_number,
        party_name="",
        narration=narration,
        item_name=item,
        item_key=item_key,
        godown=godown,
        godown_key=godown_key,
        qty=qty,
        amount=amount,
        direction="in",
        source="allinventoryentries.list",
        signature={
            "kind": kind,
            "voucher_date": voucher_date.isoformat(),
            "voucher_type_norm": voucher_type.lower(),
            "voucher_number_norm": voucher_number.lower(),
            "item_norm": item_key,
            "godown_norm": godown_key,
            "amount_abs": str(abs(amount)),
        },
        signature_hash=f"hash-{kind}-{line_id}",
    )


class AdjTallyLogic1Tests(unittest.TestCase):
    def _session_with_adjustment_tables(self):
        engine = create_engine("sqlite:///:memory:")
        with engine.begin() as conn:
            conn.execute(text("CREATE TABLE companies (id INTEGER PRIMARY KEY)"))
        StockValueAdjustmentTag.__table__.create(engine)
        StockValueAdjustmentAllocation.__table__.create(engine)
        SessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
        return SessionLocal()

    def test_matches_purchase_ref_in_source_narration(self) -> None:
        source = _line(
            line_id=389908,
            voucher_id=92802,
            voucher_date=date(2026, 3, 30),
            voucher_type="U-5 Discount Debitnote",
            voucher_number="549",
            reference_number="",
            narration="BEING DIS ENTRY AGAINST BILL NO IS MHTLJ251008436 QTY IS 9422 KGS",
            amount=Decimal("-75376.00"),
        )
        purchase = _line(
            line_id=389770,
            voucher_id=92567,
            voucher_date=date(2026, 3, 30),
            voucher_type="U-5 Purchases",
            voucher_number="MHTLJ251008436",
            reference_number="MHTLJ251008436",
            narration="",
            qty=Decimal("9422.000"),
            amount=Decimal("3937852.07"),
            kind="purchase",
        )

        plan = _plan_stock_value_adjustment_adj_tally_allocations([source], [purchase])

        self.assertEqual(len(plan.planned_allocations), 1)
        self.assertEqual(plan.planned_allocations[0].source.line_id, 389908)
        self.assertEqual(plan.planned_allocations[0].target.line_id, 389770)
        self.assertEqual(plan.planned_allocations[0].reason, "L1 Ref Match")
        self.assertEqual(plan.planned_allocations[0].allocation_value, Decimal("-75376.00"))

    def test_detail_export_quantity_uses_three_decimals(self) -> None:
        self.assertEqual(svc._detail_export_qty(Decimal("12.345")), 12.345)
        self.assertEqual(svc._detail_export_num(Decimal("12.346")), 12.35)

    def test_annual_detail_export_uses_weighted_sources_and_closing_row(self) -> None:
        rows = svc._detail_export_rows_from_explain(
            report_row={
                "item_name": "Item A",
                "godown": "Godown 1",
                "unit": "Kgs",
            },
            explain={
                "meta": {
                    "method_label": "Weighted Avg Annual",
                    "item_name": "Item A",
                    "godown": "Godown 1",
                    "date_to": "2026-03-31",
                },
                "summary": {
                    "opening": {"qty": 10, "rate": 20, "value": 200},
                    "closing": {"qty": 5, "rate": 30, "value": 150, "residual_value": 0},
                },
                "period_events": [
                    {
                        "voucher_date": "2026-03-01",
                        "voucher_type": "Sales",
                        "voucher_number": "S-1",
                        "particulars": "Excluded from annual source",
                        "direction": "out",
                        "qty": 1,
                        "input_rate": 99,
                        "input_value": 99,
                    }
                ],
                "weighted_closing_sources": [
                    {
                        "source_kind": "opening",
                        "source_date": "2025-03-31",
                        "voucher_type": "Opening Balance",
                        "particulars": "Opening Balance",
                        "qty_considered": 10,
                        "rate_considered": 20,
                        "value_considered": 200,
                    },
                    {
                        "source_kind": "value_only_adjustment",
                        "source_date": "2026-01-01",
                        "voucher_type": "Journal",
                        "voucher_number": "J-1",
                        "particulars": "Value only",
                        "qty_considered": 0,
                        "rate_considered": 0,
                        "value_considered": 25,
                    },
                ],
            },
            method="weighted_rolling_annual",
            adjusted=False,
            with_godowns=True,
        )

        self.assertEqual([row["Vch Type"] for row in rows], ["Opening Balance", "Journal", "Closing Stock"])
        self.assertEqual(rows[0]["Reference"], "Item A - Godown 1")
        self.assertIsNone(rows[1]["Rate"])
        self.assertEqual(rows[2]["Qty"], 5.0)
        self.assertEqual(rows[2]["Value"], 150.0)
        self.assertEqual(rows[2]["_row_style"], "closing_stock")

    def test_adj_tally_report_ignores_cross_item_allocations(self) -> None:
        self.assertFalse(
            _allocation_counts_for_adjusted_value(
                "adj_tally",
                {"item_norm": "item a"},
                {"item_norm": "item b"},
            )
        )
        self.assertTrue(
            _allocation_counts_for_adjusted_value(
                "adj_tally",
                {"item_norm": "item a"},
                {"item_norm": "item a"},
            )
        )
        self.assertTrue(
            _allocation_counts_for_adjusted_value(
                "manual",
                {"item_norm": "item a"},
                {"item_norm": "item b"},
            )
        )

    def test_value_only_detail_can_show_allocated_rows_for_target_line(self) -> None:
        source = _line(
            line_id=1,
            voucher_id=10,
            voucher_date=date(2026, 3, 30),
            voucher_type="U-5 Discount Debitnote",
            voucher_number="549",
            reference_number="",
            narration="BEING DIS ENTRY AGAINST BILL NO IS MHTLJ251008436",
            amount=Decimal("-100.00"),
        )
        purchase = _line(
            line_id=2,
            voucher_id=20,
            voucher_date=date(2026, 3, 30),
            voucher_type="U-5 Purchases",
            voucher_number="MHTLJ251008436",
            reference_number="MHTLJ251008436",
            narration="",
            qty=Decimal("1.000"),
            amount=Decimal("1000.00"),
            kind="purchase",
        )
        allocation = SimpleNamespace(
            source_signature_hash=source.signature_hash,
            source_signature=source.signature,
            target_signature_hash=purchase.signature_hash,
            target_signature=purchase.signature,
            allocation_value=Decimal("-60.00"),
            mode="adj_tally",
        )

        with patch.object(svc, "_collect_candidates", return_value=([source], [purchase])):
            with patch.object(svc, "_allocations_for_company", return_value=[allocation]):
                allocated = list_unallocated_value_only_vouchers(
                    None,
                    1,
                    date(2026, 3, 1),
                    date(2026, 3, 31),
                    item_name=source.item_name,
                    allocation_modes="adj_tally",
                    adj_tally=True,
                    allocation_view="allocated",
                    target_line_id=purchase.line_id,
                )
                unallocated = list_unallocated_value_only_vouchers(
                    None,
                    1,
                    date(2026, 3, 1),
                    date(2026, 3, 31),
                    item_name=source.item_name,
                    allocation_modes="adj_tally",
                    adj_tally=True,
                )
                wrong_target = list_unallocated_value_only_vouchers(
                    None,
                    1,
                    date(2026, 3, 1),
                    date(2026, 3, 31),
                    item_name=source.item_name,
                    allocation_modes="adj_tally",
                    adj_tally=True,
                    allocation_view="allocated",
                    target_line_id=999,
                )

        self.assertEqual(allocated["summary"]["rows"], 1)
        self.assertEqual(allocated["summary"]["total_value_only"], -100.0)
        self.assertEqual(allocated["summary"]["total_allocated"], -60.0)
        self.assertEqual(allocated["rows"][0]["value_only_amount"], -100.0)
        self.assertEqual(allocated["rows"][0]["allocated_amount"], -60.0)
        self.assertEqual(unallocated["summary"]["rows"], 1)
        self.assertEqual(unallocated["rows"][0]["unallocated_amount"], -40.0)
        self.assertEqual(wrong_target["summary"]["rows"], 0)

    def test_allocated_value_detail_summary_uses_net_signed_amounts(self) -> None:
        negative_source = _line(
            line_id=1,
            voucher_id=10,
            voucher_date=date(2026, 3, 30),
            voucher_type="U-5 Discount Debitnote",
            voucher_number="549",
            reference_number="",
            narration="Negative adjustment",
            amount=Decimal("-100.00"),
        )
        positive_source = _line(
            line_id=2,
            voucher_id=11,
            voucher_date=date(2026, 3, 31),
            voucher_type="U-5 Discount Debitnote",
            voucher_number="550",
            reference_number="",
            narration="Positive adjustment",
            amount=Decimal("80.00"),
        )
        purchase = _line(
            line_id=3,
            voucher_id=20,
            voucher_date=date(2026, 3, 30),
            voucher_type="U-5 Purchases",
            voucher_number="MHTLJ251008436",
            reference_number="MHTLJ251008436",
            narration="",
            qty=Decimal("1.000"),
            amount=Decimal("1000.00"),
            kind="purchase",
        )
        allocations = [
            SimpleNamespace(
                source_signature_hash=negative_source.signature_hash,
                source_signature=negative_source.signature,
                target_signature_hash=purchase.signature_hash,
                target_signature=purchase.signature,
                allocation_value=Decimal("-60.00"),
                mode="adj_tally",
            ),
            SimpleNamespace(
                source_signature_hash=positive_source.signature_hash,
                source_signature=positive_source.signature,
                target_signature_hash=purchase.signature_hash,
                target_signature=purchase.signature,
                allocation_value=Decimal("80.00"),
                mode="adj_tally",
            ),
        ]

        with patch.object(svc, "_collect_candidates", return_value=([negative_source, positive_source], [purchase])):
            with patch.object(svc, "_allocations_for_company", return_value=allocations):
                result = list_unallocated_value_only_vouchers(
                    None,
                    1,
                    date(2026, 3, 1),
                    date(2026, 3, 31),
                    item_name=negative_source.item_name,
                    allocation_modes="adj_tally",
                    adj_tally=True,
                    allocation_view="allocated",
                )

        self.assertEqual(result["summary"]["rows"], 2)
        self.assertEqual(result["summary"]["total_value_only"], -20.0)
        self.assertEqual(result["summary"]["total_allocated"], 20.0)

    def test_display_popup_rows_keep_adjusted_allocation_columns(self) -> None:
        display_rows = [
            {
                "line_id": 2,
                "voucher_id": 20,
                "voucher_date": "2026-03-30",
                "voucher_type": "U-5 Purchases",
                "voucher_number": "MHTLJ251008436",
                "particulars": "Purchase",
                "direction": "in",
                "qty": 1,
            }
        ]
        adjusted_rows = [
            {
                **display_rows[0],
                "input_rate_before_adj": 1000.0,
                "input_value_before_adj": 1000.0,
                "allocation_amount": -60.0,
                "input_rate_after_adj": 940.0,
                "input_value_after_adj": 940.0,
            }
        ]

        _copy_adjusted_input_columns(display_rows, adjusted_rows)

        self.assertEqual(display_rows[0]["allocation_amount"], -60.0)
        self.assertEqual(display_rows[0]["input_value_after_adj"], 940.0)

    def test_negative_closing_value_is_moved_to_residual(self) -> None:
        summary = svc.ValuationSummary()
        summary.closing.qty = Decimal("5")
        summary.closing.value = Decimal("-25")

        residual = svc._move_negative_closing_value_residual(summary)

        self.assertEqual(residual, Decimal("-25"))
        self.assertEqual(summary.closing.value, Decimal("0"))
        self.assertEqual(summary.closing.residual_value, Decimal("-25"))

    def test_matches_purchase_reference_number_when_voucher_number_differs(self) -> None:
        source = _line(
            line_id=1,
            voucher_id=10,
            voucher_date=date(2026, 3, 28),
            voucher_type="U-3 Discount Debitnote",
            voucher_number="641",
            reference_number="2503007232",
            narration="BEING QD FOR BILL 2503007232",
            amount=Decimal("-100.00"),
        )
        purchase = _line(
            line_id=2,
            voucher_id=20,
            voucher_date=date(2026, 3, 28),
            voucher_type="U-3 Purchases",
            voucher_number="PUR-LOCAL-1",
            reference_number="2503007232",
            narration="",
            qty=Decimal("1.000"),
            amount=Decimal("1000.00"),
            kind="purchase",
        )

        plan = _plan_stock_value_adjustment_adj_tally_allocations([source], [purchase])

        self.assertEqual(len(plan.planned_allocations), 1)
        self.assertEqual(plan.planned_allocations[0].reason, "L1 Ref Match")
        self.assertEqual(int(plan.counters["logic1_ref_match_pairs"]), 1)

    def test_does_not_treat_source_voucher_number_as_purchase_ref(self) -> None:
        source = _line(
            line_id=1,
            voucher_id=10,
            voucher_date=date(2026, 3, 30),
            voucher_type="U-5 Discount Debitnote",
            voucher_number="549",
            reference_number="",
            narration="Discount entry without invoice number",
            amount=Decimal("-100.00"),
        )
        future_purchase = _line(
            line_id=2,
            voucher_id=20,
            voucher_date=date(2026, 4, 1),
            voucher_type="U-5 Purchases",
            voucher_number="549",
            reference_number="549",
            narration="",
            qty=Decimal("1.000"),
            amount=Decimal("1000.00"),
            kind="purchase",
        )

        plan = _plan_stock_value_adjustment_adj_tally_allocations([source], [future_purchase])

        self.assertEqual(plan.planned_allocations, [])
        self.assertEqual(plan.suggestions_by_source_hash[source.signature_hash]["stage"], "Future Purchase")

    def test_l5_splits_multiple_purchase_refs_by_item(self) -> None:
        source_a = _line(
            line_id=1,
            voucher_id=10,
            voucher_date=date(2026, 3, 30),
            voucher_type="U-5 Discount Debitnote",
            voucher_number="549",
            reference_number="",
            narration="Discount against bills MHTLJ251008436 and MHTLJ251008437",
            item="Item A",
            amount=Decimal("-100.00"),
        )
        source_b = _line(
            line_id=4,
            voucher_id=10,
            voucher_date=date(2026, 3, 30),
            voucher_type="U-5 Discount Debitnote",
            voucher_number="549",
            reference_number="",
            narration="Discount against bills MHTLJ251008436 and MHTLJ251008437",
            item="Item B",
            amount=Decimal("-200.00"),
        )
        purchase_a = _line(
            line_id=2,
            voucher_id=20,
            voucher_date=date(2026, 3, 30),
            voucher_type="U-5 Purchases",
            voucher_number="MHTLJ251008436",
            reference_number="MHTLJ251008436",
            narration="",
            item="Item A",
            qty=Decimal("1.000"),
            amount=Decimal("1000.00"),
            kind="purchase",
        )
        purchase_b = _line(
            line_id=3,
            voucher_id=21,
            voucher_date=date(2026, 3, 30),
            voucher_type="U-5 Purchases",
            voucher_number="MHTLJ251008437",
            reference_number="MHTLJ251008437",
            narration="",
            item="Item B",
            qty=Decimal("1.000"),
            amount=Decimal("2000.00"),
            kind="purchase",
        )

        plan = _plan_stock_value_adjustment_adj_tally_allocations([source_a, source_b], [purchase_a, purchase_b])

        self.assertEqual(len(plan.planned_allocations), 2)
        self.assertEqual({row.reason for row in plan.planned_allocations}, {"L5 Ignore Item/Godown"})
        self.assertEqual(
            {row.source.line_id: row.target.voucher_id for row in plan.planned_allocations},
            {1: 20, 4: 21},
        )
        self.assertEqual(int(plan.counters["logic5_ignore_item_godown_pairs"]), 1)

    def test_ignores_short_numeric_purchase_number_from_quantity_text(self) -> None:
        source = _line(
            line_id=383803,
            voucher_id=87918,
            voucher_date=date(2026, 3, 7),
            voucher_type="U-5 Discount Debitnote",
            voucher_number="494",
            reference_number="",
            narration="BEING DIS ENTRY AGAINST BILL NO IS DNSIL2510010171 QTY IS 672.600 KGS * 8 / -",
            amount=Decimal("-2326.00"),
        )
        false_numeric_purchase = _line(
            line_id=1,
            voucher_id=11,
            voucher_date=date(2025, 11, 24),
            voucher_type="U-1 Purchases",
            voucher_number="600",
            reference_number="600",
            narration="",
            item="2 X 1500 X 1610 - 304 . (JSL) SS",
            godown="U-1 Steel Godown (Kumbalgodu)",
            qty=Decimal("1.000"),
            amount=Decimal("1000.00"),
            kind="purchase",
        )
        real_purchase = _line(
            line_id=383519,
            voucher_id=87769,
            voucher_date=date(2026, 3, 7),
            voucher_type="U-5 Purchases",
            voucher_number="DNSIL2510010171",
            reference_number="DNSIL2510010171",
            narration="",
            qty=Decimal("290.800"),
            amount=Decimal("111162.87"),
            kind="purchase",
        )

        plan = _plan_stock_value_adjustment_adj_tally_allocations([source], [false_numeric_purchase, real_purchase])

        self.assertEqual(len(plan.planned_allocations), 1)
        self.assertEqual(plan.planned_allocations[0].target.line_id, 383519)
        self.assertEqual(plan.planned_allocations[0].reason, "L1 Ref Match")

    def test_multiple_refs_use_l5_item_split_even_when_one_ref_matches_item_godown(self) -> None:
        source = _line(
            line_id=1,
            voucher_id=10,
            voucher_date=date(2026, 3, 7),
            voucher_type="U-5 Discount Debitnote",
            voucher_number="494",
            reference_number="",
            narration="Discount against DNSIL2510010171 and freight bill OTHER2510010171",
            amount=Decimal("-2326.00"),
        )
        mismatched_purchase = _line(
            line_id=2,
            voucher_id=20,
            voucher_date=date(2026, 3, 7),
            voucher_type="U-5 Purchases",
            voucher_number="OTHER2510010171",
            reference_number="OTHER2510010171",
            narration="",
            item="2 X 1500 X 1610 - 304 . (JSL) SS",
            godown="U-1 Steel Godown (Kumbalgodu)",
            qty=Decimal("1.000"),
            amount=Decimal("1000.00"),
            kind="purchase",
        )
        matching_purchase = _line(
            line_id=3,
            voucher_id=21,
            voucher_date=date(2026, 3, 7),
            voucher_type="U-5 Purchases",
            voucher_number="DNSIL2510010171",
            reference_number="DNSIL2510010171",
            narration="",
            qty=Decimal("290.800"),
            amount=Decimal("111162.87"),
            kind="purchase",
        )

        plan = _plan_stock_value_adjustment_adj_tally_allocations([source], [mismatched_purchase, matching_purchase])

        self.assertEqual(len(plan.planned_allocations), 1)
        self.assertEqual(plan.planned_allocations[0].target.line_id, 3)
        self.assertEqual(plan.planned_allocations[0].reason, "L5 Ignore Item/Godown")
        self.assertEqual(int(plan.counters["logic5_ignore_item_godown_pairs"]), 1)

    def test_same_date_exact_item_godown_list_runs_before_prior_fallback(self) -> None:
        source_a = _line(
            line_id=1,
            voucher_id=10,
            voucher_date=date(2026, 3, 7),
            voucher_type="U-5 Discount Debitnote",
            voucher_number="700",
            reference_number="",
            narration="Discount entry without purchase ref",
            item="Item A",
            godown="Godown 1",
            amount=Decimal("-100.00"),
        )
        source_b = _line(
            line_id=2,
            voucher_id=10,
            voucher_date=date(2026, 3, 7),
            voucher_type="U-5 Discount Debitnote",
            voucher_number="700",
            reference_number="",
            narration="Discount entry without purchase ref",
            item="Item B",
            godown="Godown 1",
            amount=Decimal("-200.00"),
        )
        same_date_purchase_a = _line(
            line_id=3,
            voucher_id=20,
            voucher_date=date(2026, 3, 7),
            voucher_type="U-5 Purchases",
            voucher_number="P-700",
            reference_number="P-700",
            narration="",
            item="Item A",
            godown="Godown 1",
            qty=Decimal("1.000"),
            amount=Decimal("1000.00"),
            kind="purchase",
        )
        same_date_purchase_b = _line(
            line_id=4,
            voucher_id=20,
            voucher_date=date(2026, 3, 7),
            voucher_type="U-5 Purchases",
            voucher_number="P-700",
            reference_number="P-700",
            narration="",
            item="Item B",
            godown="Godown 1",
            qty=Decimal("1.000"),
            amount=Decimal("2000.00"),
            kind="purchase",
        )
        prior_purchase_a = _line(
            line_id=5,
            voucher_id=21,
            voucher_date=date(2026, 3, 6),
            voucher_type="U-5 Purchases",
            voucher_number="P-699",
            reference_number="P-699",
            narration="",
            item="Item A",
            godown="Godown 1",
            qty=Decimal("1.000"),
            amount=Decimal("1000.00"),
            kind="purchase",
        )
        prior_purchase_b = _line(
            line_id=6,
            voucher_id=21,
            voucher_date=date(2026, 3, 6),
            voucher_type="U-5 Purchases",
            voucher_number="P-699",
            reference_number="P-699",
            narration="",
            item="Item B",
            godown="Godown 1",
            qty=Decimal("1.000"),
            amount=Decimal("2000.00"),
            kind="purchase",
        )

        plan = _plan_stock_value_adjustment_adj_tally_allocations(
            [source_a, source_b],
            [same_date_purchase_a, same_date_purchase_b, prior_purchase_a, prior_purchase_b],
        )

        self.assertEqual(len(plan.planned_allocations), 2)
        self.assertEqual({row.reason for row in plan.planned_allocations}, {"L2 Same Date Item List"})
        self.assertEqual({row.target.voucher_id for row in plan.planned_allocations}, {20})
        self.assertEqual(int(plan.counters["logic2_same_date_item_list_pairs"]), 1)

    def test_l4_ignores_godown_when_item_list_matches_same_or_prior_purchase(self) -> None:
        source = _line(
            line_id=1,
            voucher_id=10,
            voucher_date=date(2026, 3, 30),
            voucher_type="U-5 Discount Debitnote",
            voucher_number="710",
            reference_number="",
            narration="Discount without purchase ref",
            item="Item A",
            godown="Godown 1",
            amount=Decimal("-125.00"),
        )
        purchase = _line(
            line_id=2,
            voucher_id=20,
            voucher_date=date(2026, 3, 29),
            voucher_type="U-5 Purchases",
            voucher_number="P-710",
            reference_number="P-710",
            narration="",
            item="Item A",
            godown="Godown 2",
            qty=Decimal("1.000"),
            amount=Decimal("1000.00"),
            kind="purchase",
        )

        plan = _plan_stock_value_adjustment_adj_tally_allocations([source], [purchase])

        self.assertEqual(len(plan.planned_allocations), 1)
        self.assertEqual(plan.planned_allocations[0].target.line_id, 2)
        self.assertEqual(plan.planned_allocations[0].reason, "L4 Ignore Godown")
        self.assertEqual(int(plan.counters["logic4_ignore_godown_pairs"]), 1)

    def test_l5_does_not_allocate_to_different_item_from_referenced_purchase(self) -> None:
        source = _line(
            line_id=1,
            voucher_id=10,
            voucher_date=date(2026, 3, 30),
            voucher_type="U-5 Discount Debitnote",
            voucher_number="720",
            reference_number="",
            narration="Discount against bill REF123456",
            item="Item A",
            godown="Godown 1",
            amount=Decimal("-200.00"),
        )
        purchase = _line(
            line_id=2,
            voucher_id=20,
            voucher_date=date(2026, 4, 2),
            voucher_type="U-5 Purchases",
            voucher_number="REF123456",
            reference_number="REF123456",
            narration="",
            item="Item B",
            godown="Godown 2",
            qty=Decimal("1.000"),
            amount=Decimal("1000.00"),
            kind="purchase",
        )

        plan = _plan_stock_value_adjustment_adj_tally_allocations([source], [purchase])

        self.assertEqual(plan.planned_allocations, [])
        self.assertNotEqual(plan.suggestions_by_source_hash[source.signature_hash]["confidence"], "low")

    def test_l5_uses_same_item_prior_purchase_when_reference_has_different_item(self) -> None:
        source = _line(
            line_id=1,
            voucher_id=10,
            voucher_date=date(2026, 3, 30),
            voucher_type="U-5 Discount Debitnote",
            voucher_number="721",
            reference_number="",
            narration="Discount against bill REF123456",
            item="Item A",
            godown="Godown 1",
            amount=Decimal("-200.00"),
        )
        referenced_other_item = _line(
            line_id=2,
            voucher_id=20,
            voucher_date=date(2026, 3, 30),
            voucher_type="U-5 Purchases",
            voucher_number="REF123456",
            reference_number="REF123456",
            narration="",
            item="Item B",
            godown="Godown 2",
            qty=Decimal("1.000"),
            amount=Decimal("1000.00"),
            kind="purchase",
        )
        prior_same_item = _line(
            line_id=3,
            voucher_id=21,
            voucher_date=date(2026, 3, 29),
            voucher_type="U-5 Purchases",
            voucher_number="P-721",
            reference_number="P-721",
            narration="",
            item="Item A",
            godown="Godown 3",
            qty=Decimal("1.000"),
            amount=Decimal("900.00"),
            kind="purchase",
        )

        plan = _plan_stock_value_adjustment_adj_tally_allocations(
            [source],
            [referenced_other_item, prior_same_item],
        )

        self.assertEqual(len(plan.planned_allocations), 1)
        self.assertEqual(plan.planned_allocations[0].target.line_id, 3)
        self.assertEqual(plan.planned_allocations[0].reason, "L4 Ignore Godown")

    def test_l5_does_not_fallback_to_other_item_when_no_item_purchase_exists(self) -> None:
        source = _line(
            line_id=1,
            voucher_id=10,
            voucher_date=date(2026, 3, 30),
            voucher_type="U-5 Discount Debitnote",
            voucher_number="730",
            reference_number="",
            narration="Discount without matching item purchase",
            item="Item A",
            godown="Godown 1",
            amount=Decimal("-50.00"),
        )
        purchase = _line(
            line_id=2,
            voucher_id=20,
            voucher_date=date(2026, 3, 29),
            voucher_type="U-5 Purchases",
            voucher_number="P-730",
            reference_number="P-730",
            narration="",
            item="Item B",
            godown="Godown 2",
            qty=Decimal("1.000"),
            amount=Decimal("500.00"),
            kind="purchase",
        )

        plan = _plan_stock_value_adjustment_adj_tally_allocations([source], [purchase])

        self.assertEqual(plan.planned_allocations, [])
        self.assertEqual(plan.suggestions_by_source_hash[source.signature_hash]["confidence"], "none")

    def test_l5_splits_one_source_voucher_across_purchase_invoices_by_item(self) -> None:
        source_a = _line(
            line_id=1,
            voucher_id=10,
            voucher_date=date(2026, 3, 30),
            voucher_type="U-5 Discount Debitnote",
            voucher_number="735",
            reference_number="",
            narration="Discount where item list is split across purchases",
            item="Item A",
            godown="Godown 1",
            amount=Decimal("-100.00"),
        )
        source_b = _line(
            line_id=2,
            voucher_id=10,
            voucher_date=date(2026, 3, 30),
            voucher_type="U-5 Discount Debitnote",
            voucher_number="735",
            reference_number="",
            narration="Discount where item list is split across purchases",
            item="Item B",
            godown="Godown 1",
            amount=Decimal("-200.00"),
        )
        purchase_a = _line(
            line_id=3,
            voucher_id=20,
            voucher_date=date(2026, 3, 29),
            voucher_type="U-5 Purchases",
            voucher_number="P-735-A",
            reference_number="P-735-A",
            narration="",
            item="Item A",
            godown="Godown 2",
            qty=Decimal("1.000"),
            amount=Decimal("1000.00"),
            kind="purchase",
        )
        purchase_b = _line(
            line_id=4,
            voucher_id=21,
            voucher_date=date(2026, 3, 29),
            voucher_type="U-5 Purchases",
            voucher_number="P-735-B",
            reference_number="P-735-B",
            narration="",
            item="Item B",
            godown="Godown 2",
            qty=Decimal("1.000"),
            amount=Decimal("2000.00"),
            kind="purchase",
        )

        plan = _plan_stock_value_adjustment_adj_tally_allocations(
            [source_a, source_b],
            [purchase_a, purchase_b],
        )

        self.assertEqual(len(plan.planned_allocations), 2)
        self.assertEqual({row.reason for row in plan.planned_allocations}, {"L5 Ignore Item/Godown"})
        self.assertEqual(
            {row.source.line_id: row.target.voucher_id for row in plan.planned_allocations},
            {1: 20, 2: 21},
        )
        self.assertEqual(int(plan.counters["logic5_ignore_item_godown_pairs"]), 1)

    def test_future_item_godown_purchase_stays_untagged_even_with_prior_other_purchase(self) -> None:
        source = _line(
            line_id=1,
            voucher_id=10,
            voucher_date=date(2026, 3, 30),
            voucher_type="U-5 Discount Debitnote",
            voucher_number="740",
            reference_number="",
            narration="Discount without purchase ref",
            item="Item A",
            godown="Godown 1",
            amount=Decimal("-100.00"),
        )
        future_purchase = _line(
            line_id=2,
            voucher_id=20,
            voucher_date=date(2026, 4, 1),
            voucher_type="U-5 Purchases",
            voucher_number="P-740-FUT",
            reference_number="P-740-FUT",
            narration="",
            item="Item A",
            godown="Godown 1",
            qty=Decimal("1.000"),
            amount=Decimal("1000.00"),
            kind="purchase",
        )
        prior_other_purchase = _line(
            line_id=3,
            voucher_id=21,
            voucher_date=date(2026, 3, 29),
            voucher_type="U-5 Purchases",
            voucher_number="P-740-OLD",
            reference_number="P-740-OLD",
            narration="",
            item="Item B",
            godown="Godown 2",
            qty=Decimal("1.000"),
            amount=Decimal("1000.00"),
            kind="purchase",
        )

        plan = _plan_stock_value_adjustment_adj_tally_allocations(
            [source],
            [future_purchase, prior_other_purchase],
        )

        self.assertEqual(plan.planned_allocations, [])
        self.assertEqual(plan.suggestions_by_source_hash[source.signature_hash]["stage"], "Future Purchase")

    def test_prior_same_item_ignore_godown_wins_before_future_item_godown_block(self) -> None:
        source = _line(
            line_id=1,
            voucher_id=10,
            voucher_date=date(2026, 3, 30),
            voucher_type="U-5 Discount Debitnote",
            voucher_number="741",
            reference_number="",
            narration="Discount without purchase ref",
            item="Item A",
            godown="Godown 1",
            amount=Decimal("-100.00"),
        )
        future_same_godown = _line(
            line_id=2,
            voucher_id=20,
            voucher_date=date(2026, 4, 1),
            voucher_type="U-5 Purchases",
            voucher_number="P-741-FUT",
            reference_number="P-741-FUT",
            narration="",
            item="Item A",
            godown="Godown 1",
            qty=Decimal("1.000"),
            amount=Decimal("1000.00"),
            kind="purchase",
        )
        prior_same_item_other_godown = _line(
            line_id=3,
            voucher_id=21,
            voucher_date=date(2026, 3, 29),
            voucher_type="U-5 Purchases",
            voucher_number="P-741-OLD",
            reference_number="P-741-OLD",
            narration="",
            item="Item A",
            godown="Godown 2",
            qty=Decimal("1.000"),
            amount=Decimal("900.00"),
            kind="purchase",
        )

        plan = _plan_stock_value_adjustment_adj_tally_allocations(
            [source],
            [future_same_godown, prior_same_item_other_godown],
        )

        self.assertEqual(len(plan.planned_allocations), 1)
        self.assertEqual(plan.planned_allocations[0].target.line_id, 3)
        self.assertEqual(plan.planned_allocations[0].reason, "L4 Ignore Godown")
        self.assertEqual(int(plan.counters["logic4_ignore_godown_pairs"]), 1)
        self.assertEqual(int(plan.counters["only_future_purchase_found"]), 0)

    def test_apply_adj_tally_only_deactivates_stale_and_duplicate_tags(self) -> None:
        db = self._session_with_adjustment_tables()
        source = _line(
            line_id=1,
            voucher_id=10,
            voucher_date=date(2026, 3, 30),
            voucher_type="U-5 Discount Debitnote",
            voucher_number="549",
            reference_number="",
            narration="BEING DIS ENTRY AGAINST BILL NO IS MHTLJ251008436",
            amount=Decimal("-100.00"),
        )
        purchase = _line(
            line_id=2,
            voucher_id=20,
            voucher_date=date(2026, 3, 30),
            voucher_type="U-5 Purchases",
            voucher_number="MHTLJ251008436",
            reference_number="MHTLJ251008436",
            narration="",
            qty=Decimal("1.000"),
            amount=Decimal("1000.00"),
            kind="purchase",
        )
        stale_signature = {
            "voucher_date": "2026-03-30",
            "item_norm": "stale item",
            "godown_norm": "u-5 ahmedabad",
        }
        ignored_signature = {
            "voucher_date": "2026-03-30",
            "item_norm": "ignored item",
            "godown_norm": "u-5 ahmedabad",
        }
        active_planned_tag = StockValueAdjustmentTag(
            company_id=1,
            source_signature_hash=source.signature_hash,
            source_signature=source.signature,
            mode="adj_tally",
            is_active=True,
            notes="Old Reason",
            last_matched_status="matched",
        )
        duplicate_planned_tag = StockValueAdjustmentTag(
            company_id=1,
            source_signature_hash=source.signature_hash,
            source_signature=source.signature,
            mode="adj_tally",
            is_active=True,
            notes="Duplicate",
            last_matched_status="matched",
        )
        stale_tag = StockValueAdjustmentTag(
            company_id=1,
            source_signature_hash="stale-hash",
            source_signature=stale_signature,
            mode="adj_tally",
            is_active=True,
            notes="Stale",
            last_matched_status="matched",
        )
        ignored_tag = StockValueAdjustmentTag(
            company_id=1,
            source_signature_hash="ignored-hash",
            source_signature=ignored_signature,
            mode="adj_tally",
            is_active=True,
            notes="Ignored",
            last_matched_status="ignored",
        )
        db.add_all([active_planned_tag, duplicate_planned_tag, stale_tag, ignored_tag])
        db.commit()
        db.add_all(
            [
                StockValueAdjustmentAllocation(
                    company_id=1,
                    tag_id=active_planned_tag.id,
                    source_signature_hash=source.signature_hash,
                    source_signature=source.signature,
                    target_signature_hash="old-target",
                    target_signature={"voucher_date": "2026-03-29"},
                    allocation_value=Decimal("-100.00"),
                    mode="adj_tally",
                    is_active=True,
                    notes="Old Reason",
                ),
                StockValueAdjustmentAllocation(
                    company_id=1,
                    tag_id=stale_tag.id,
                    source_signature_hash="stale-hash",
                    source_signature=stale_signature,
                    target_signature_hash="stale-target",
                    target_signature={"voucher_date": "2026-03-29"},
                    allocation_value=Decimal("-10.00"),
                    mode="adj_tally",
                    is_active=True,
                    notes="Stale",
                ),
            ]
        )
        db.commit()
        plan = AdjTallyPlan(
            planned_allocations=[
                PlannedAdjTallyAllocation(
                    source=source,
                    target=purchase,
                    allocation_value=Decimal("-100.00"),
                    reason="L1 Ref Match",
                )
            ],
            suggestions_by_source_hash={},
            source_rows_tagged={source.signature_hash},
            counters=Counter({"logic1_ref_match_pairs": 1}),
        )

        with patch.object(svc, "_collect_candidates", return_value=([source], [purchase])):
            with patch.object(svc, "_plan_stock_value_adjustment_adj_tally_allocations", return_value=plan):
                result = svc.run_stock_value_adjustment_adj_tally_tag(
                    db,
                    1,
                    date(2026, 3, 1),
                    date(2026, 3, 31),
                    user_name="tester",
                    include_suggestions=False,
                )

        active_tags = db.query(StockValueAdjustmentTag).filter(StockValueAdjustmentTag.is_active == True).all()
        active_tag_counts = Counter(row.source_signature_hash for row in active_tags)
        self.assertEqual(result["summary"]["replaced_adj_tally_allocations"], 2)
        self.assertEqual(result["summary"]["replaced_adj_tally_tags"], 2)
        self.assertEqual(active_tag_counts[source.signature_hash], 1)
        self.assertEqual(active_tag_counts["stale-hash"], 0)
        self.assertEqual(active_tag_counts["ignored-hash"], 1)
        planned_tags = (
            db.query(StockValueAdjustmentTag)
            .filter(StockValueAdjustmentTag.source_signature_hash == source.signature_hash)
            .order_by(StockValueAdjustmentTag.id.asc())
            .all()
        )
        self.assertTrue(planned_tags[0].is_active)
        self.assertEqual(planned_tags[0].notes, "L1 Ref Match")
        self.assertFalse(planned_tags[1].is_active)
        active_allocations = (
            db.query(StockValueAdjustmentAllocation)
            .filter(StockValueAdjustmentAllocation.is_active == True)
            .all()
        )
        self.assertEqual(len(active_allocations), 1)
        self.assertEqual(active_allocations[0].source_signature_hash, source.signature_hash)
        self.assertEqual(active_allocations[0].target_signature_hash, purchase.signature_hash)


class CalendarWeightedValueOnlyTests(unittest.TestCase):
    def _movement(
        self,
        *,
        voucher_id: int,
        voucher_date: date,
        qty: Decimal,
        value: Decimal,
        voucher_type: str = "Purchase",
        voucher_number: str = "P-1",
        is_value_only: bool = False,
        direction: str = "in",
    ) -> svc.MovementRow:
        return svc.MovementRow(
            voucher_id=voucher_id,
            voucher_date=voucher_date,
            item_name="Item A",
            godown="Main Location",
            voucher_type=voucher_type,
            source_tag=None,
            qty=qty,
            value=value,
            direction=direction,
            voucher_number=voucher_number,
            particulars=voucher_type,
            is_value_only=is_value_only,
            line_id=voucher_id,
        )

    def test_base_weighted_rate_includes_signed_zero_qty_value_rows(self) -> None:
        purchase = self._movement(
            voucher_id=1,
            voucher_date=date(2025, 5, 10),
            qty=Decimal("10"),
            value=Decimal("100"),
            voucher_number="P-1",
        )
        value_only = self._movement(
            voucher_id=2,
            voucher_date=date(2025, 5, 15),
            voucher_type="Discount Debitnote",
            qty=Decimal("0"),
            value=Decimal("-20"),
            voucher_number="DN-1",
            is_value_only=True,
        )

        info = svc._calendar_weighted_closing_info(
            method="weighted_rolling_1m",
            opening_qty=Decimal("0"),
            opening_value=Decimal("0"),
            start_date=date(2025, 4, 1),
            end_date=date(2025, 5, 31),
            period_movements=[purchase],
            period_value_only_movements=[value_only],
            closing_qty=Decimal("5"),
        )

        self.assertIsNotNone(info)
        self.assertEqual(info["weighted_qty"], Decimal("10"))
        self.assertEqual(info["weighted_value"], Decimal("80"))
        self.assertEqual(info["rate"], Decimal("8"))
        self.assertEqual(info["closing_value"], Decimal("40"))

    def test_adj_tally_outward_value_only_is_wac_inward_value_source(self) -> None:
        purchase = self._movement(
            voucher_id=1,
            voucher_date=date(2025, 5, 10),
            qty=Decimal("10"),
            value=Decimal("100"),
            voucher_number="P-1",
        )
        value_only = self._movement(
            voucher_id=2,
            voucher_date=date(2025, 5, 15),
            voucher_type="Journal",
            qty=Decimal("0"),
            value=Decimal("-20"),
            voucher_number="J-1",
            is_value_only=True,
            direction="out",
        )
        valuation_value_only = svc._adj_tally_inward_adjustment_movement(value_only)

        info = svc._calendar_weighted_closing_info(
            method="weighted_rolling_annual",
            opening_qty=Decimal("0"),
            opening_value=Decimal("0"),
            start_date=date(2025, 4, 1),
            end_date=date(2026, 3, 31),
            period_movements=[purchase],
            period_value_only_movements=[valuation_value_only],
            closing_qty=Decimal("5"),
        )

        self.assertIsNotNone(info)
        self.assertEqual(valuation_value_only.direction, "in")
        self.assertEqual(info["weighted_qty"], Decimal("10"))
        self.assertEqual(info["weighted_value"], Decimal("80"))
        self.assertEqual(info["rate"], Decimal("8"))
        self.assertEqual([row["line_id"] for row in info["rows"]], [1, 2])

    def test_rolling_fallback_uses_prior_cumulative_average(self) -> None:
        period_movements = [
            self._movement(
                voucher_id=1,
                voucher_date=date(2025, 5, 10),
                qty=Decimal("10"),
                value=Decimal("300"),
                voucher_number="P-MAY",
            ),
            self._movement(
                voucher_id=2,
                voucher_date=date(2025, 6, 10),
                qty=Decimal("10"),
                value=Decimal("500"),
                voucher_number="P-JUN",
            ),
        ]
        value_only_movements = [
            self._movement(
                voucher_id=3,
                voucher_date=date(2025, 6, 15),
                voucher_type="Discount Debitnote",
                qty=Decimal("0"),
                value=Decimal("-60"),
                voucher_number="DN-JUN",
                is_value_only=True,
            )
        ]

        for method, selected_start in (
            ("weighted_rolling_1m", "2025-09-01"),
            ("weighted_rolling_2m", "2025-08-01"),
            ("weighted_rolling_3m", "2025-07-01"),
        ):
            info = svc._calendar_weighted_closing_info(
                method=method,
                opening_qty=Decimal("10"),
                opening_value=Decimal("100"),
                start_date=date(2025, 4, 1),
                end_date=date(2025, 9, 30),
                period_movements=period_movements,
                period_value_only_movements=value_only_movements,
                closing_qty=Decimal("5"),
            )

            self.assertIsNotNone(info)
            self.assertEqual(info["rate_source"], "prior_cumulative_weighted_fallback")
            self.assertEqual(info["selected_window_start"], selected_start)
            self.assertEqual(info["selected_window_end"], "2025-09-30")
            self.assertEqual(info["weighted_qty"], Decimal("30"))
            self.assertEqual(info["weighted_value"], Decimal("840"))
            self.assertEqual(info["rate"], Decimal("28"))
            self.assertEqual(info["closing_value"], Decimal("140"))

    def test_rolling_fallback_zero_rate_when_no_prior_qty(self) -> None:
        value_only = self._movement(
            voucher_id=1,
            voucher_date=date(2025, 5, 15),
            voucher_type="Discount Debitnote",
            qty=Decimal("0"),
            value=Decimal("-60"),
            voucher_number="DN-MAY",
            is_value_only=True,
        )

        info = svc._calendar_weighted_closing_info(
            method="weighted_rolling_1m",
            opening_qty=Decimal("0"),
            opening_value=Decimal("0"),
            start_date=date(2025, 4, 1),
            end_date=date(2025, 9, 30),
            period_movements=[],
            period_value_only_movements=[value_only],
            closing_qty=Decimal("5"),
        )

        self.assertIsNotNone(info)
        self.assertEqual(info["rate_source"], "zero_rate_no_prior_qty")
        self.assertEqual(info["weighted_qty"], Decimal("0"))
        self.assertEqual(info["weighted_value"], Decimal("-60"))
        self.assertEqual(info["rate"], Decimal("0"))
        self.assertEqual(info["closing_value"], Decimal("0"))

    def test_calendar_weighted_rate_ignores_outward_value_only_rows(self) -> None:
        stock_journal_in = self._movement(
            voucher_id=1,
            voucher_date=date(2026, 3, 21),
            voucher_type="Stock Journal",
            qty=Decimal("0.15"),
            value=Decimal("39.34"),
            voucher_number="SJ-1",
        )
        credit_note_value_only = self._movement(
            voucher_id=2,
            voucher_date=date(2026, 3, 27),
            voucher_type="Credit Note",
            qty=Decimal("0"),
            value=Decimal("-467.65"),
            voucher_number="CN-1",
            is_value_only=True,
            direction="out",
        )

        info = svc._calendar_weighted_closing_info(
            method="weighted_rolling_1m",
            opening_qty=Decimal("0"),
            opening_value=Decimal("0"),
            start_date=date(2025, 4, 1),
            end_date=date(2026, 3, 31),
            period_movements=[stock_journal_in],
            period_value_only_movements=[credit_note_value_only],
            closing_qty=Decimal("268.1"),
        )

        self.assertIsNotNone(info)
        self.assertEqual(info["rate_source"], "calendar_inward_window")
        self.assertEqual(info["weighted_qty"], Decimal("0.15"))
        self.assertEqual(info["weighted_value"], Decimal("39.34"))
        self.assertEqual(info["rate"], Decimal("262.2666666666666666666666667"))

    def test_annual_weighted_rate_includes_opening_and_period_inwards(self) -> None:
        purchase = self._movement(
            voucher_id=1,
            voucher_date=date(2026, 3, 6),
            voucher_type="Purchase",
            qty=Decimal("10"),
            value=Decimal("500"),
            voucher_number="P-1",
        )

        info = svc._calendar_weighted_closing_info(
            method="weighted_rolling_annual",
            opening_qty=Decimal("20"),
            opening_value=Decimal("200"),
            start_date=date(2025, 4, 1),
            end_date=date(2026, 3, 31),
            period_movements=[purchase],
            closing_qty=Decimal("5"),
        )

        self.assertIsNotNone(info)
        self.assertEqual(info["rate_source"], "annual_opening_and_inward")
        self.assertEqual(info["weighted_qty"], Decimal("30"))
        self.assertEqual(info["weighted_value"], Decimal("700"))
        self.assertEqual(info["rate"], Decimal("700") / Decimal("30"))
        self.assertEqual(info["closing_value"], (Decimal("700") / Decimal("30")) * Decimal("5"))
        self.assertEqual([row["source_kind"] for row in info["rows"]], ["opening", "transaction"])

    def test_annual_weighted_excludes_stock_journal_source_rows(self) -> None:
        purchase = self._movement(
            voucher_id=1,
            voucher_date=date(2026, 3, 6),
            voucher_type="Purchase",
            qty=Decimal("10"),
            value=Decimal("500"),
            voucher_number="P-1",
        )
        stock_journal_in = self._movement(
            voucher_id=2,
            voucher_date=date(2026, 3, 25),
            voucher_type="Stock Journal",
            qty=Decimal("4"),
            value=Decimal("80"),
            voucher_number="SJ-1",
        )
        _pre, period, _stats = svc._closing_valuation_movement_sets(
            opening_qty=Decimal("0"),
            opening_value=Decimal("0"),
            pre_movements=[],
            period_movements=[purchase, stock_journal_in],
            excluded_categories={"stock_journal"},
            voucher_category_lookup={},
        )

        info = svc._calendar_weighted_closing_info(
            method="weighted_rolling_annual",
            opening_qty=Decimal("0"),
            opening_value=Decimal("0"),
            start_date=date(2025, 4, 1),
            end_date=date(2026, 3, 31),
            period_movements=period,
            closing_qty=Decimal("5"),
        )

        self.assertIsNotNone(info)
        self.assertEqual(info["rate_source"], "annual_inward")
        self.assertEqual(info["weighted_qty"], Decimal("10"))
        self.assertEqual(info["weighted_value"], Decimal("500"))
        self.assertEqual(info["rate"], Decimal("50"))
        self.assertEqual([row["voucher_number"] for row in info["rows"]], ["P-1"])

    def test_annual_weighted_excludes_stock_journal_value_only_sources(self) -> None:
        purchase = self._movement(
            voucher_id=1,
            voucher_date=date(2026, 3, 6),
            voucher_type="Purchase",
            qty=Decimal("10"),
            value=Decimal("500"),
            voucher_number="P-1",
        )
        stock_journal_value_only = self._movement(
            voucher_id=2,
            voucher_date=date(2026, 3, 25),
            voucher_type="Stock Journal",
            qty=Decimal("0"),
            value=Decimal("80"),
            voucher_number="SJ-VO",
            is_value_only=True,
        )
        filtered_value_only = svc._closing_valuation_value_only_movements(
            [stock_journal_value_only],
            {"stock_journal"},
            {},
        )

        info = svc._calendar_weighted_closing_info(
            method="weighted_rolling_annual",
            opening_qty=Decimal("0"),
            opening_value=Decimal("0"),
            start_date=date(2025, 4, 1),
            end_date=date(2026, 3, 31),
            period_movements=[purchase],
            period_value_only_movements=filtered_value_only,
            closing_qty=Decimal("5"),
        )

        self.assertEqual(filtered_value_only, [])
        self.assertIsNotNone(info)
        self.assertEqual(info["weighted_qty"], Decimal("10"))
        self.assertEqual(info["weighted_value"], Decimal("500"))
        self.assertEqual([row["voucher_number"] for row in info["rows"]], ["P-1"])

    def test_excluded_stock_journal_removed_from_closing_valuation_sources(self) -> None:
        purchase = self._movement(
            voucher_id=1,
            voucher_date=date(2026, 3, 6),
            voucher_type="Purchase",
            qty=Decimal("10"),
            value=Decimal("100"),
            voucher_number="P-1",
        )
        stock_journal_in = self._movement(
            voucher_id=2,
            voucher_date=date(2026, 3, 25),
            voucher_type="Stock Journal",
            qty=Decimal("4"),
            value=Decimal("80"),
            voucher_number="SJ-1",
        )

        _pre, period, stats = svc._closing_valuation_movement_sets(
            opening_qty=Decimal("0"),
            opening_value=Decimal("0"),
            pre_movements=[],
            period_movements=[purchase, stock_journal_in],
            excluded_categories={"stock_journal"},
            voucher_category_lookup={},
        )
        _summary, trace = svc._build_method_summary(
            "fifo_perpetual",
            Decimal("0"),
            Decimal("0"),
            date(2026, 3, 1),
            [],
            period,
            [],
            include_trace=True,
        )

        self.assertEqual(stats["excluded_qty"], Decimal("4"))
        self.assertEqual(stats["fallback_qty"], Decimal("0"))
        self.assertEqual(stats["unvalued_source_qty"], Decimal("4"))
        self.assertEqual(len(period), 1)
        self.assertEqual(period[0].voucher_type, "Purchase")
        self.assertEqual(period[0].voucher_number, "P-1")
        self.assertEqual(period[0].line_id, purchase.line_id)
        self.assertTrue(trace)
        self.assertTrue(any(row.get("line_id") == purchase.line_id for row in trace["closing_layers"]))
        self.assertTrue(
            all("stock journal" not in str(row.get("voucher_type", "")).lower() for row in trace["closing_layers"])
        )

    def test_excluded_stock_journal_out_consumes_fifo_layers_without_own_value(self) -> None:
        purchase_1 = self._movement(
            voucher_id=1,
            voucher_date=date(2026, 3, 6),
            voucher_type="Purchase",
            qty=Decimal("10"),
            value=Decimal("100"),
            voucher_number="P-1",
        )
        purchase_2 = self._movement(
            voucher_id=2,
            voucher_date=date(2026, 3, 7),
            voucher_type="Purchase",
            qty=Decimal("5"),
            value=Decimal("100"),
            voucher_number="P-2",
        )
        stock_journal_out = self._movement(
            voucher_id=3,
            voucher_date=date(2026, 3, 25),
            voucher_type="Stock Journal",
            qty=Decimal("8"),
            value=Decimal("800"),
            voucher_number="SJ-OUT",
            direction="out",
        )

        _pre, period, stats = svc._closing_valuation_movement_sets(
            opening_qty=Decimal("0"),
            opening_value=Decimal("0"),
            pre_movements=[],
            period_movements=[purchase_1, purchase_2, stock_journal_out],
            excluded_categories={"stock_journal"},
            voucher_category_lookup={},
        )
        summary, trace = svc._build_method_summary(
            "fifo",
            Decimal("0"),
            Decimal("0"),
            date(2026, 3, 1),
            [],
            period,
            [],
            include_trace=True,
        )

        self.assertEqual(stats["excluded_qty"], Decimal("8"))
        self.assertEqual(summary.closing.qty, Decimal("7"))
        self.assertEqual(summary.closing.value, Decimal("120"))
        self.assertTrue(trace)
        self.assertEqual(
            [(row.get("voucher_number"), row.get("qty_balance"), row.get("value")) for row in trace["closing_layers"]],
            [("P-1", 2.0, 20.0), ("P-2", 5.0, 100.0)],
        )

    def test_excluded_stock_journal_popup_rows_keep_in_and_out_with_blank_calculation(self) -> None:
        purchase = self._movement(
            voucher_id=1,
            voucher_date=date(2026, 3, 6),
            voucher_type="Purchase",
            qty=Decimal("10"),
            value=Decimal("100"),
            voucher_number="P-1",
        )
        stock_journal_in = self._movement(
            voucher_id=2,
            voucher_date=date(2026, 3, 25),
            voucher_type="Stock Journal",
            qty=Decimal("4"),
            value=Decimal("80"),
            voucher_number="SJ-IN",
            direction="in",
        )
        stock_journal_out = self._movement(
            voucher_id=3,
            voucher_date=date(2026, 3, 26),
            voucher_type="Stock Journal",
            qty=Decimal("2"),
            value=Decimal("40"),
            voucher_number="SJ-OUT",
            direction="out",
        )

        _pre, calculation_period, _stats = svc._closing_valuation_movement_sets(
            opening_qty=Decimal("0"),
            opening_value=Decimal("0"),
            pre_movements=[],
            period_movements=[purchase, stock_journal_in, stock_journal_out],
            excluded_categories={"stock_journal"},
            voucher_category_lookup={},
        )
        _summary, calculation_trace = svc._build_method_summary(
            "fifo_perpetual",
            Decimal("0"),
            Decimal("0"),
            date(2026, 3, 1),
            [],
            calculation_period,
            [],
            include_trace=True,
        )
        _display_summary, display_trace = svc._build_method_summary(
            "fifo_perpetual",
            Decimal("0"),
            Decimal("0"),
            date(2026, 3, 1),
            [],
            [purchase, stock_journal_in, stock_journal_out],
            [],
            include_trace=True,
        )

        self.assertTrue(calculation_trace)
        self.assertTrue(display_trace)
        display_rows = display_trace["period_events"]
        svc._copy_closing_valuation_display_calculation_columns(
            display_rows,
            calculation_trace["period_events"],
            excluded_categories={"stock_journal"},
            voucher_category_lookup={},
        )

        stock_journal_rows = [
            row for row in display_rows if str(row.get("voucher_type", "")).lower() == "stock journal"
        ]
        self.assertEqual([row["direction"] for row in stock_journal_rows], ["in", "out"])
        self.assertTrue(all(row.get("closing_valuation_excluded") is True for row in stock_journal_rows))
        self.assertTrue(all(row.get("effective_rate") is None for row in stock_journal_rows))
        self.assertTrue(all(row.get("effective_value") is None for row in stock_journal_rows))
        self.assertTrue(all(row.get("after_qty") is None for row in stock_journal_rows))

        purchase_row = display_rows[0]
        self.assertFalse(purchase_row.get("closing_valuation_excluded"))
        self.assertEqual(purchase_row.get("effective_rate"), 10.0)
        self.assertEqual(purchase_row.get("after_qty"), 10.0)


class DetailExportRowsTests(unittest.TestCase):
    def test_adjusted_fifo_detail_export_uses_reduced_rows_and_allocated_reference_sheet(self) -> None:
        source = _line(
            line_id=1,
            voucher_id=10,
            voucher_date=date(2026, 3, 5),
            voucher_type="U-5 Discount Debitnote",
            voucher_number="D-1",
            reference_number="",
            narration="Discount note",
            item="Aluminium Coil",
            amount=Decimal("-10.00"),
        )
        purchase = _line(
            line_id=2,
            voucher_id=20,
            voucher_date=date(2026, 3, 6),
            voucher_type="U-5 Purchases",
            voucher_number="P-1",
            reference_number="P-1",
            narration="",
            item="Aluminium Coil",
            qty=Decimal("5.000"),
            amount=Decimal("100.00"),
            kind="purchase",
        )
        allocation = SimpleNamespace(
            id=99,
            source_signature_hash=source.signature_hash,
            source_signature=source.signature,
            target_signature_hash=purchase.signature_hash,
            target_signature=purchase.signature,
            allocation_value=Decimal("-10.00"),
            mode="adj_tally",
        )
        raw_detail_rows = [
            {
                "Reference": "Aluminium Coil",
                "Item": "Aluminium Coil",
                "Godown": "All Godowns",
                "Method": "FIFO Periodic (Adjusted)",
                "Valuation Scope": "Without Godowns",
                "Vch Date": "2026-03-01",
                "Vch Type": "Opening Balance",
                "Vch Ref": "",
                "Particulars": "Opening Balance",
                "Direction": "",
                "Opening Qty": 0.0,
                "Opening Rate": 0.0,
                "Opening Value": 0.0,
                "Value Only": False,
            },
            {
                "Reference": "Aluminium Coil",
                "Item": "Aluminium Coil",
                "Godown": "All Godowns",
                "Method": "FIFO Periodic (Adjusted)",
                "Valuation Scope": "Without Godowns",
                "Vch Date": "2026-03-06",
                "Vch Type": "U-5 Purchases",
                "Vch Ref": "P-1",
                "Particulars": "Supplier",
                "Direction": "IN",
                "Inwards Before Adj Qty": 5.0,
                "Inwards Before Adj Rate": 20.0,
                "Inwards Before Adj Value": 100.0,
                "Inwards After Adj Qty": 5.0,
                "Inwards After Adj Rate": 18.0,
                "Inwards After Adj Value": 90.0,
                "Comp. Qty": 5.0,
                "Comp. Rate": 18.0,
                "Comp. Value": 90.0,
                "Line ID": 2,
                "Value Only": False,
            },
            {
                "Reference": "Aluminium Coil",
                "Item": "Aluminium Coil",
                "Godown": "All Godowns",
                "Method": "FIFO Periodic (Adjusted)",
                "Valuation Scope": "Without Godowns",
                "Vch Date": "2026-03-05",
                "Vch Type": "U-5 Discount Debitnote",
                "Vch Ref": "D-1",
                "Particulars": "Discount note",
                "Direction": "IN",
                "Qty": 0.0,
                "Value": -10.0,
                "Line ID": 1,
                "Value Only": True,
            },
            {
                "Reference": "Aluminium Coil",
                "Item": "Aluminium Coil",
                "Godown": "All Godowns",
                "Method": "FIFO Periodic (Adjusted)",
                "Valuation Scope": "Without Godowns",
                "Vch Date": "2026-03-10",
                "Vch Type": "Sales",
                "Vch Ref": "S-1",
                "Particulars": "Customer",
                "Direction": "OUT",
                "Outwards Qty": 1.0,
                "Value Only": False,
            },
            {
                "Reference": "Aluminium Coil",
                "Item": "Aluminium Coil",
                "Godown": "All Godowns",
                "Method": "FIFO Periodic (Adjusted)",
                "Valuation Scope": "Without Godowns",
                "Vch Date": "2026-03-31",
                "Vch Type": "Closing Valuation",
                "Vch Ref": "",
                "Particulars": "Final item-level closing valuation",
                "Direction": "CLOSING",
                "Closing Qty": 5.0,
                "Closing Rate": 18.0,
                "Closing Value": 90.0,
                "Value Only": False,
            },
        ]
        report = {
            "rows": [
                {
                    "item_name": "Aluminium Coil",
                    "godown": "All Godowns",
                    "unit": "KGS",
                    "opening_qty": 0.0,
                    "opening_rate": 0.0,
                    "opening_value": 0.0,
                    "inward_qty": 5.0,
                    "inward_rate": 20.0,
                    "inward_value": 100.0,
                    "adjusted_inward_rate": 18.0,
                    "adjusted_inward_value": 90.0,
                    "allocated_value_only_inward": -10.0,
                    "outward_qty": 0.0,
                    "outward_rate": 0.0,
                    "outward_value": 0.0,
                    "adjusted_methods": {
                        "fifo": {
                            "outward": {"qty": 0, "rate": 0, "value": 0},
                            "closing": {"qty": 5, "rate": 18, "value": 90, "residual_value": 0},
                        }
                    },
                }
            ],
            "detail_export_rows": raw_detail_rows,
            "totals": {
                "adjusted_methods": {
                    "fifo": {
                        "outward": {"qty": 0, "rate": 0, "value": 0},
                        "closing": {"qty": 5, "rate": 18, "value": 90, "residual_value": 0},
                    }
                }
            },
        }

        with patch.object(svc, "compute_stock_valuation_adjusted_report", return_value=report):
            with patch.object(svc, "_collect_candidates", return_value=([source], [purchase])):
                with patch.object(svc, "_allocations_for_company", return_value=[allocation]):
                    export = svc.build_stock_valuation_adjusted_detail_export(
                        None,
                        1,
                        "2026-03-01",
                        "2026-03-31",
                        method="fifo",
                        adjusted=True,
                        allocation_modes="adj_tally",
                    )

        rows = export["rows"]
        self.assertEqual([row["Vch Type"] for row in rows], ["Opening Balance", "U-5 Purchases", "Closing Stock"])
        self.assertEqual(rows[1]["Allocated Value"], -10.0)
        self.assertEqual(rows[1]["Allocated Reference"], "AR-000001")
        self.assertEqual(rows[1]["Value (after adj)"], 90.0)
        self.assertEqual(rows[2]["Qty (after adj)"], 5.0)
        self.assertEqual(rows[2]["_row_style"], "closing_stock")
        self.assertEqual(export["item_summary_rows"][0]["Reference"], "Aluminium Coil")
        self.assertEqual(export["item_summary_rows"][0]["Closing Value"], 90.0)

        allocated_rows = export["allocated_reference_rows"]
        self.assertEqual(len(allocated_rows), 1)
        self.assertEqual(allocated_rows[0]["Allocated Ref"], "AR-000001")
        self.assertEqual(allocated_rows[0]["Vch Ref"], "D-1")
        self.assertEqual(allocated_rows[0]["Value"], -10.0)
        self.assertEqual(allocated_rows[0]["Allocated value"], -10.0)

    def test_adjusted_fifo_xlsx_has_reduced_columns_and_allocated_reference_sheet(self) -> None:
        from io import BytesIO

        from openpyxl import load_workbook

        from app.modules.connectors.api.reports import _stock_valuation_detail_xlsx_response

        export = {
            "meta": {
                "method": "fifo",
                "method_label": "FIFO Periodic",
                "adjusted": True,
                "with_godowns": False,
                "date_from": "2026-03-01",
                "date_to": "2026-03-31",
            },
            "item_summary_rows": [
                {
                    "Reference": "Aluminium Coil",
                    "Item": "Aluminium Coil",
                    "Godown": "All Godowns",
                    "Method": "FIFO Periodic (Adjusted)",
                    "Valuation Scope": "Without Godowns",
                    "Closing Qty": 5.0,
                    "Closing Rate": 18.0,
                    "Closing Value": 90.0,
                }
            ],
            "rows": [
                {
                    "Reference": "Aluminium Coil",
                    "Item": "Aluminium Coil",
                    "Godown": "All Godowns",
                    "Method": "FIFO Periodic (Adjusted)",
                    "Valuation Scope": "Without Godowns",
                    "Vch Date": "2026-03-06",
                    "Vch Type": "U-5 Purchases",
                    "Vch Ref": "P-1",
                    "Particulars": "Supplier",
                    "Qty (before adj)": 5.0,
                    "Rate (before adj)": 20.0,
                    "Value (before adj)": 100.0,
                    "Allocated Value": -10.0,
                    "Allocated Reference": "AR-000001",
                    "Qty (after adj)": 5.0,
                    "Rate (after adj)": 18.0,
                    "Value (after adj)": 90.0,
                    "Comp. Qty": 5.0,
                    "Comp. Rate": 18.0,
                    "Comp. Value": 90.0,
                },
                {
                    "Reference": "Aluminium Coil",
                    "Item": "Aluminium Coil",
                    "Godown": "All Godowns",
                    "Method": "FIFO Periodic (Adjusted)",
                    "Valuation Scope": "Without Godowns",
                    "Vch Date": "2026-03-31",
                    "Vch Type": "Closing Stock",
                    "Particulars": "Closing Stock",
                    "Qty (after adj)": 5.0,
                    "Rate (after adj)": 18.0,
                    "Value (after adj)": 90.0,
                    "_row_style": "closing_stock",
                },
            ],
            "allocated_reference_rows": [
                {
                    "Allocated Ref": "AR-000001",
                    "Vch Date": "2026-03-05",
                    "Vch Type": "U-5 Discount Debitnote",
                    "Vch Ref": "D-1",
                    "Particulars": "Discount note",
                    "Value": -10.0,
                    "Allocated value": -10.0,
                }
            ],
        }

        response = _stock_valuation_detail_xlsx_response(
            export=export,
            company_name="Metalco",
            filename_prefix="test",
        )
        wb = load_workbook(BytesIO(response.body), read_only=True)

        self.assertEqual(wb.sheetnames, ["Summary", "Details", "Allocated reference"])
        self.assertEqual(
            next(wb["Summary"].iter_rows(values_only=True)),
            (
                "Reference",
                "Item",
                "Godown",
                "Method",
                "Valuation Scope",
                "Closing Qty",
                "Closing Rate",
                "Closing Value",
            ),
        )
        self.assertEqual(
            next(wb["Details"].iter_rows(values_only=True)),
            (
                "Reference",
                "Item",
                "Godown",
                "Method",
                "Valuation Scope",
                "Vch Date",
                "Vch Type",
                "Vch Ref",
                "Particulars",
                "Qty (before adj)",
                "Rate (before adj)",
                "Value (before adj)",
                "Allocated Value",
                "Allocated Reference",
                "Qty (after adj)",
                "Rate (after adj)",
                "Value (after adj)",
                "Comp. Qty",
                "Comp. Rate",
                "Comp. Value",
            ),
        )
        self.assertEqual(
            next(wb["Allocated reference"].iter_rows(values_only=True)),
            (
                "Allocated Ref",
                "Vch Date",
                "Vch Type",
                "Vch Ref",
                "Particulars",
                "Value",
                "Allocated value",
            ),
        )

    def test_detail_export_flattens_adjusted_calculation_columns(self) -> None:
        rows = svc._detail_export_rows_from_explain(
            report_row={
                "item_name": "Aluminium Coil",
                "godown": "U-5 Ahmedabad",
                "unit": "KGS",
            },
            explain={
                "meta": {
                    "method": "fifo",
                    "method_label": "FIFO Periodic (Adjusted)",
                    "item_name": "Aluminium Coil",
                    "godown": "U-5 Ahmedabad",
                    "date_from": "2026-03-01",
                    "date_to": "2026-03-31",
                },
                "summary": {
                    "opening": {"qty": 0, "rate": 0, "value": 0},
                    "inward": {"qty": 5, "rate": 25, "value": 125},
                    "outward": {"qty": 2, "rate": 25, "value": 50},
                    "closing": {"qty": 3, "rate": 25, "value": 75, "residual_value": 0},
                },
                "period_events": [
                    {
                        "line_id": 10,
                        "voucher_id": 1,
                        "voucher_date": "2026-03-05",
                        "voucher_type": "Purchase",
                        "voucher_number": "P-1",
                        "particulars": "Supplier",
                        "godown": "U-5 Ahmedabad",
                        "direction": "in",
                        "qty": 5,
                        "input_rate_before_adj": 20,
                        "input_value_before_adj": 100,
                        "allocation_amount": 25,
                        "input_rate_after_adj": 25,
                        "input_value_after_adj": 125,
                        "effective_rate": 0,
                        "effective_value": 0,
                        "after_qty": 5,
                        "after_rate": 25,
                        "after_value": 125,
                    },
                    {
                        "line_id": 11,
                        "voucher_id": 2,
                        "voucher_date": "2026-03-10",
                        "voucher_type": "Sales",
                        "voucher_number": "S-1",
                        "particulars": "Customer",
                        "godown": "U-5 Ahmedabad",
                        "direction": "out",
                        "qty": 2,
                        "input_rate": 30,
                        "input_value": 60,
                        "effective_rate": 25,
                        "effective_value": 50,
                        "after_qty": 3,
                        "after_rate": 25,
                        "after_value": 75,
                    },
                ],
                "closing_layers": [
                    {
                        "source_kind": "transaction",
                        "source_date": "2026-03-05",
                        "line_id": 10,
                        "voucher_id": 1,
                        "voucher_number": "P-1",
                        "voucher_type": "Purchase",
                        "particulars": "Supplier",
                        "qty_balance": 3,
                        "rate": 25,
                        "value": 75,
                    }
                ],
            },
            method="fifo",
            adjusted=True,
            with_godowns=True,
        )

        self.assertEqual(len(rows), 4)
        self.assertEqual(rows[0]["Vch Type"], "Opening Balance")
        self.assertEqual(rows[1]["Inwards Before Adj Value"], 100.0)
        self.assertEqual(rows[1]["Allocated Value"], 25.0)
        self.assertEqual(rows[1]["Inwards After Adj Value"], 125.0)
        self.assertIsNone(rows[0]["Closing Value"])
        self.assertIsNone(rows[1]["Closing Value"])
        self.assertEqual(rows[1]["Comp. Qty"], 3.0)
        self.assertEqual(rows[1]["Comp. Value"], 75.0)
        self.assertEqual(rows[2]["Outwards Value"], 60.0)
        self.assertEqual(rows[2]["Outwards Valuation Value"], 50.0)
        self.assertEqual(rows[2]["Running Closing Value"], 75.0)
        self.assertEqual(rows[3]["Vch Type"], "Closing Valuation")
        self.assertEqual(rows[3]["Closing Value"], 75.0)

    def test_detail_export_caps_component_totals_to_closing_summary(self) -> None:
        rows = svc._detail_export_rows_from_explain(
            report_row={
                "item_name": "Aluminium Coil",
                "godown": "All Godowns",
                "unit": "KGS",
            },
            explain={
                "meta": {
                    "method": "fifo",
                    "method_label": "FIFO Periodic",
                    "item_name": "Aluminium Coil",
                    "godown": "All Godowns",
                    "date_from": "2026-03-01",
                    "date_to": "2026-03-31",
                },
                "summary": {
                    "opening": {"qty": 0, "rate": 0, "value": 0},
                    "inward": {"qty": 5, "rate": 10, "value": 50},
                    "outward": {"qty": 3, "rate": 10, "value": 30},
                    "closing": {"qty": 2, "rate": 10, "value": 20, "residual_value": 0},
                },
                "period_events": [
                    {
                        "line_id": 10,
                        "voucher_id": 1,
                        "voucher_date": "2026-03-05",
                        "voucher_type": "Purchase",
                        "voucher_number": "P-1",
                        "particulars": "Supplier",
                        "direction": "in",
                        "qty": 5,
                        "input_rate": 10,
                        "input_value": 50,
                        "after_qty": 5,
                        "after_rate": 10,
                        "after_value": 50,
                    }
                ],
                "closing_layers": [
                    {
                        "source_kind": "transaction",
                        "line_id": 10,
                        "voucher_id": 1,
                        "source_date": "2026-03-05",
                        "voucher_number": "P-1",
                        "voucher_type": "Purchase",
                        "particulars": "Supplier",
                        "qty_balance": 3,
                        "value": 30,
                    }
                ],
            },
            method="fifo",
            adjusted=False,
            with_godowns=False,
        )

        self.assertEqual(rows[1]["Comp. Qty"], 2.0)
        self.assertEqual(rows[1]["Comp. Value"], 20.0)

    def test_detail_export_keeps_allocation_columns_when_base_method_selected(self) -> None:
        rows = svc._detail_export_rows_from_explain(
            report_row={"item_name": "Aluminium Coil", "godown": "All Godowns", "unit": "KGS"},
            explain={
                "meta": {
                    "method": "fifo",
                    "method_label": "FIFO Periodic",
                    "item_name": "Aluminium Coil",
                    "godown": "All Godowns",
                    "date_from": "2026-03-01",
                    "date_to": "2026-03-31",
                },
                "summary": {
                    "opening": {"qty": 0, "rate": 0, "value": 0},
                    "inward": {"qty": 1, "rate": 90, "value": 90},
                    "outward": {"qty": 0, "rate": 0, "value": 0},
                    "closing": {"qty": 1, "rate": 90, "value": 90, "residual_value": 0},
                },
                "period_events": [
                    {
                        "line_id": 10,
                        "voucher_id": 1,
                        "voucher_date": "2026-03-05",
                        "voucher_type": "Purchase",
                        "voucher_number": "P-1",
                        "particulars": "Supplier",
                        "direction": "in",
                        "qty": 1,
                        "input_rate_before_adj": 100,
                        "input_value_before_adj": 100,
                        "allocation_amount": -10,
                        "input_rate_after_adj": 90,
                        "input_value_after_adj": 90,
                        "after_qty": 1,
                        "after_rate": 90,
                        "after_value": 90,
                    }
                ],
                "closing_layers": [],
            },
            method="fifo",
            adjusted=False,
            with_godowns=False,
        )

        self.assertEqual(rows[1]["Inwards Before Adj Value"], 100.0)
        self.assertEqual(rows[1]["Allocated Value"], -10.0)
        self.assertEqual(rows[1]["Inwards After Adj Value"], 90.0)

    def test_detail_export_adds_component_balance_for_negative_closing_qty(self) -> None:
        rows = svc._detail_export_rows_from_explain(
            report_row={"item_name": "Aluminium Scrap", "godown": "All Godowns", "unit": "KGS"},
            explain={
                "meta": {
                    "method": "fifo",
                    "method_label": "FIFO Periodic",
                    "item_name": "Aluminium Scrap",
                    "godown": "All Godowns",
                    "date_from": "2026-03-01",
                    "date_to": "2026-03-31",
                },
                "summary": {
                    "opening": {"qty": 0, "rate": 0, "value": 0},
                    "inward": {"qty": 0, "rate": 0, "value": 0},
                    "outward": {"qty": 5, "rate": 0, "value": 0},
                    "closing": {"qty": -5, "rate": 0, "value": 0, "residual_value": 0},
                },
                "period_events": [
                    {
                        "line_id": 11,
                        "voucher_id": 2,
                        "voucher_date": "2026-03-10",
                        "voucher_type": "Sales",
                        "voucher_number": "S-1",
                        "particulars": "Customer",
                        "direction": "out",
                        "qty": 5,
                        "input_rate": 0,
                        "input_value": 0,
                        "effective_rate": 0,
                        "effective_value": 0,
                        "after_qty": -5,
                        "after_rate": 0,
                        "after_value": 0,
                    }
                ],
                "closing_layers": [],
            },
            method="fifo",
            adjusted=False,
            with_godowns=False,
        )

        self.assertEqual(rows[-1]["Vch Type"], "Closing Component Balance")
        self.assertEqual(sum(row.get("Comp. Qty") or 0 for row in rows), -5.0)
        self.assertEqual(sum(row.get("Closing Qty") or 0 for row in rows), -5.0)

    def test_weighted_detail_export_uses_simple_movement_columns(self) -> None:
        rows = svc._detail_export_rows_from_explain(
            report_row={"item_name": "Aluminium Coil", "godown": "All Godowns", "unit": "KGS"},
            explain={
                "meta": {
                    "method": "weighted_rolling_3m",
                    "method_label": "Weighted Avg 3 Month",
                    "item_name": "Aluminium Coil",
                    "godown": "All Godowns",
                    "date_from": "2026-03-01",
                    "date_to": "2026-03-31",
                },
                "summary": {
                    "opening": {"qty": 2, "rate": 10, "value": 20},
                    "inward": {"qty": 3, "rate": 20, "value": 60},
                    "outward": {"qty": 1, "rate": 15, "value": 15},
                    "closing": {"qty": 4, "rate": 20, "value": 80, "residual_value": 0},
                },
                "period_events": [
                    {
                        "line_id": 10,
                        "voucher_id": 1,
                        "voucher_date": "2026-03-05",
                        "voucher_type": "Purchase",
                        "voucher_number": "P-1",
                        "particulars": "Supplier",
                        "direction": "in",
                        "qty": 3,
                        "input_rate_before_adj": 20,
                        "input_value_before_adj": 60,
                        "allocation_amount": 5,
                        "input_rate_after_adj": 21.666667,
                        "input_value_after_adj": 65,
                        "input_rate": 20,
                        "input_value": 60,
                        "after_qty": 5,
                        "after_rate": 16,
                        "after_value": 80,
                    }
                ],
                "weighted_closing_sources": [
                    {
                        "source_kind": "transaction",
                        "line_id": 10,
                        "voucher_id": 1,
                        "source_date": "2026-03-05",
                        "voucher_number": "P-1",
                        "voucher_type": "Purchase",
                        "particulars": "Supplier",
                        "qty_considered": 4,
                        "value_considered": 80,
                    }
                ],
            },
            method="weighted_rolling_3m",
            adjusted=True,
            with_godowns=False,
        )

        self.assertEqual(rows[0]["Qty"], 2.0)
        self.assertEqual(rows[0]["Value"], 20.0)
        self.assertEqual(rows[1]["Qty"], 3.0)
        self.assertEqual(rows[1]["Value"], 60.0)
        self.assertIsNone(rows[1]["Inwards Before Adj Value"])
        self.assertIsNone(rows[1]["Allocated Value"])
        self.assertIsNone(rows[1]["Inwards After Adj Value"])
        self.assertEqual(rows[-1]["Vch Type"], "Closing Valuation")
        self.assertEqual(rows[-1]["Closing Value"], 80.0)


if __name__ == "__main__":
    unittest.main()
