import os
import sys
import time
from datetime import date
from decimal import Decimal

sys.path.insert(0, r"c:\Projects\Edox 2.0\platform\backend")
os.chdir(r"c:\Projects\Edox 2.0\platform\backend")

import app.modules.connectors.services.stock_reconciliation as sr
from app.core.database import SessionLocal


REPORT = {
    "inward_qty": Decimal("1278980.37"),
    "outward_qty": Decimal("1426892.112"),
    "inward_value": Decimal("434465061.05"),
    "outward_value": Decimal("500649009.05"),
}

orig_resid = sr._net_residual_reversal_corrections
orig_resid_meta = sr._net_residual_reversal_corrections_with_meta


def _take_qty_only(target, take: Decimal) -> None:
    if take <= 0 or target.qty <= 0:
        return
    if take >= target.qty:
        target.qty = Decimal("0")
        target.value = Decimal("0")
        return
    old_qty = target.qty
    target.qty = old_qty - take
    factor = target.qty / old_qty
    target.value *= factor


def patch(mode: str):
    def apply_credit(corr, target, take: Decimal, rem_val: list[Decimal]) -> None:
        if mode == "target_rate":
            sr._reduce_movement_qty(target, take)
            return
        old_qty = target.qty
        if old_qty <= 0:
            return
        if mode == "corr_rate":
            corr_rate = sr._safe_rate(abs(corr.value), corr.qty if corr.qty > 0 else old_qty)
            reduce_val = corr_rate * take
        elif mode == "corr_proportional":
            # consume correction's own total value proportionally across consumed qty
            unit = (rem_val[0] / take) if take > 0 and rem_val[0] > 0 and corr.qty > 0 else sr._safe_rate(abs(corr.value), corr.qty)
            reduce_val = unit * take
        elif mode == "min_target_corr":
            corr_rate = sr._safe_rate(abs(corr.value), corr.qty if corr.qty > 0 else old_qty)
            target_rate = sr._safe_rate(target.value, target.qty)
            reduce_val = min(corr_rate, target_rate) * take
        elif mode == "max_target_corr":
            corr_rate = sr._safe_rate(abs(corr.value), corr.qty if corr.qty > 0 else old_qty)
            target_rate = sr._safe_rate(target.value, target.qty)
            reduce_val = max(corr_rate, target_rate) * take
        else:
            sr._reduce_movement_qty(target, take)
            return

        if take >= target.qty:
            target.qty = Decimal("0")
            target.value = Decimal("0")
        else:
            target.qty = target.qty - take
            target.value = max(Decimal("0"), target.value - reduce_val)
        rem_val[0] = max(Decimal("0"), rem_val[0] - reduce_val)

    def impl(movements):
        if not movements:
            return movements
        adjusted = list(movements)
        out_target_indices = [
            i
            for i, m in enumerate(adjusted)
            if m.direction == "out"
            and m.qty > 0
            and sr._reversal_pair_role(m.voucher_type, m.direction) != "debit_out"
        ]
        in_target_indices = [
            i
            for i, m in enumerate(adjusted)
            if m.direction == "in"
            and m.qty > 0
            and sr._reversal_pair_role(m.voucher_type, m.direction) != "credit_in"
        ]
        credit_indices = [
            i
            for i, m in enumerate(adjusted)
            if sr._reversal_pair_role(m.voucher_type, m.direction) == "credit_in" and m.qty > 0
        ]
        debit_indices = [
            i
            for i, m in enumerate(adjusted)
            if sr._reversal_pair_role(m.voucher_type, m.direction) == "debit_out" and m.qty > 0
        ]

        out_targets = sorted(
            out_target_indices,
            key=lambda i: sr._safe_rate(adjusted[i].value, adjusted[i].qty),
            reverse=True,
        )
        for ci in credit_indices:
            corr = adjusted[ci]
            rem_qty = corr.qty
            rem_val = [abs(corr.value)]
            for ti in out_targets:
                if rem_qty <= 0:
                    break
                tgt = adjusted[ti]
                if tgt.qty <= 0:
                    continue
                take = min(rem_qty, tgt.qty)
                apply_credit(corr, tgt, take, rem_val)
                rem_qty -= take
            corr.qty = Decimal("0")
            corr.value = Decimal("0")

        for di in debit_indices:
            corr = adjusted[di]
            rem = corr.qty
            for ti in in_target_indices:
                if rem <= 0:
                    break
                tgt = adjusted[ti]
                if tgt.qty <= 0:
                    continue
                rem -= sr._reduce_movement_qty(tgt, min(rem, tgt.qty))
            corr.qty = Decimal("0")
            corr.value = Decimal("0")

        return [m for m in adjusted if m.qty > 0]

    def impl_meta(rows):
        if not rows:
            return rows
        adjusted = list(rows)
        out_target_indices = [
            i
            for i, row in enumerate(adjusted)
            if row[1].direction == "out"
            and row[1].qty > 0
            and sr._reversal_pair_role(row[1].voucher_type, row[1].direction) != "debit_out"
        ]
        in_target_indices = [
            i
            for i, row in enumerate(adjusted)
            if row[1].direction == "in"
            and row[1].qty > 0
            and sr._reversal_pair_role(row[1].voucher_type, row[1].direction) != "credit_in"
        ]
        credit_indices = [
            i
            for i, row in enumerate(adjusted)
            if sr._reversal_pair_role(row[1].voucher_type, row[1].direction) == "credit_in" and row[1].qty > 0
        ]
        debit_indices = [
            i
            for i, row in enumerate(adjusted)
            if sr._reversal_pair_role(row[1].voucher_type, row[1].direction) == "debit_out" and row[1].qty > 0
        ]

        out_targets = sorted(
            out_target_indices,
            key=lambda i: sr._safe_rate(adjusted[i][1].value, adjusted[i][1].qty),
            reverse=True,
        )
        for ci in credit_indices:
            corr = adjusted[ci][1]
            rem_qty = corr.qty
            rem_val = [abs(corr.value)]
            for ti in out_targets:
                if rem_qty <= 0:
                    break
                tgt = adjusted[ti][1]
                if tgt.qty <= 0:
                    continue
                take = min(rem_qty, tgt.qty)
                apply_credit(corr, tgt, take, rem_val)
                rem_qty -= take
            corr.qty = Decimal("0")
            corr.value = Decimal("0")

        for di in debit_indices:
            corr = adjusted[di][1]
            rem = corr.qty
            for ti in in_target_indices:
                if rem <= 0:
                    break
                tgt = adjusted[ti][1]
                if tgt.qty <= 0:
                    continue
                rem -= sr._reduce_movement_qty(tgt, min(rem, tgt.qty))
            corr.qty = Decimal("0")
            corr.value = Decimal("0")

        return [row for row in adjusted if row[1].qty > 0]

    sr._net_residual_reversal_corrections = impl
    sr._net_residual_reversal_corrections_with_meta = impl_meta


def calc():
    db = SessionLocal()
    t = time.time()
    try:
        res = sr.compute_stock_reconciliation(
            db, 4, date(2025, 4, 1), date(2025, 4, 30), "fifo_perpetual", None, None, False
        )
        tot = res["total"]
        vals = {k: Decimal(str(tot[k])) for k in ("inward_qty", "outward_qty", "inward_value", "outward_value")}
        vals["elapsed"] = round(time.time() - t, 3)
        vals["d_in_q"] = vals["inward_qty"] - REPORT["inward_qty"]
        vals["d_out_q"] = vals["outward_qty"] - REPORT["outward_qty"]
        vals["d_in_v"] = vals["inward_value"] - REPORT["inward_value"]
        vals["d_out_v"] = vals["outward_value"] - REPORT["outward_value"]
        return vals
    finally:
        db.close()


def main():
    try:
        for mode in ("target_rate", "corr_rate", "corr_proportional", "min_target_corr", "max_target_corr"):
            patch(mode)
            vals = calc()
            print(
                mode,
                "elapsed",
                vals["elapsed"],
                "d_in_q",
                vals["d_in_q"],
                "d_out_q",
                vals["d_out_q"],
                "d_in_v",
                vals["d_in_v"],
                "d_out_v",
                vals["d_out_v"],
            )
    finally:
        sr._net_residual_reversal_corrections = orig_resid
        sr._net_residual_reversal_corrections_with_meta = orig_resid_meta


if __name__ == "__main__":
    main()
