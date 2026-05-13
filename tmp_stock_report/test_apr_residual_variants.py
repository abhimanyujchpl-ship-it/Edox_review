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


def _sort_indices(movements, indices, mode: str):
    if mode == "rate_desc":
        return sorted(indices, key=lambda i: sr._safe_rate(movements[i].value, movements[i].qty), reverse=True)
    if mode == "rate_asc":
        return sorted(indices, key=lambda i: sr._safe_rate(movements[i].value, movements[i].qty))
    if mode == "date_desc":
        return sorted(indices, key=lambda i: movements[i].voucher_date, reverse=True)
    if mode == "date_asc":
        return sorted(indices, key=lambda i: movements[i].voucher_date)
    return list(indices)


def _role_ok(role: str | None, side: str, target_mode: str) -> bool:
    if side == "credit":
        if target_mode == "sales_only":
            return role == "sales_out"
        return role != "debit_out"
    if target_mode == "purchase_only":
        return role == "purchase_in"
    return role != "credit_in"


def patch(credit_targets: str, debit_targets: str, out_sort: str, in_sort: str, date_bound: bool):
    def impl(movements):
        if not movements:
            return movements
        adjusted = list(movements)
        out_target_indices = [
            i
            for i, m in enumerate(adjusted)
            if m.direction == "out" and m.qty > 0 and _role_ok(sr._reversal_pair_role(m.voucher_type, m.direction), "credit", credit_targets)
        ]
        in_target_indices = [
            i
            for i, m in enumerate(adjusted)
            if m.direction == "in" and m.qty > 0 and _role_ok(sr._reversal_pair_role(m.voucher_type, m.direction), "debit", debit_targets)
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

        sorted_out_targets = _sort_indices(adjusted, out_target_indices, out_sort)
        sorted_in_targets = _sort_indices(adjusted, in_target_indices, in_sort)

        for ci in credit_indices:
            corr = adjusted[ci]
            remaining = corr.qty
            for ti in sorted_out_targets:
                if remaining <= 0:
                    break
                tgt = adjusted[ti]
                if tgt.qty <= 0:
                    continue
                if date_bound and tgt.voucher_date > corr.voucher_date:
                    continue
                remaining -= sr._reduce_movement_qty(tgt, min(remaining, tgt.qty))
            corr.qty = Decimal("0")
            corr.value = Decimal("0")

        for di in debit_indices:
            corr = adjusted[di]
            remaining = corr.qty
            for ti in sorted_in_targets:
                if remaining <= 0:
                    break
                tgt = adjusted[ti]
                if tgt.qty <= 0:
                    continue
                if date_bound and tgt.voucher_date > corr.voucher_date:
                    continue
                remaining -= sr._reduce_movement_qty(tgt, min(remaining, tgt.qty))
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
            and _role_ok(sr._reversal_pair_role(row[1].voucher_type, row[1].direction), "credit", credit_targets)
        ]
        in_target_indices = [
            i
            for i, row in enumerate(adjusted)
            if row[1].direction == "in"
            and row[1].qty > 0
            and _role_ok(sr._reversal_pair_role(row[1].voucher_type, row[1].direction), "debit", debit_targets)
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

        sorted_out_targets = _sort_indices([r[1] for r in adjusted], out_target_indices, out_sort)
        sorted_in_targets = _sort_indices([r[1] for r in adjusted], in_target_indices, in_sort)

        for ci in credit_indices:
            corr = adjusted[ci][1]
            remaining = corr.qty
            for ti in sorted_out_targets:
                if remaining <= 0:
                    break
                tgt = adjusted[ti][1]
                if tgt.qty <= 0:
                    continue
                if date_bound and tgt.voucher_date > corr.voucher_date:
                    continue
                remaining -= sr._reduce_movement_qty(tgt, min(remaining, tgt.qty))
            corr.qty = Decimal("0")
            corr.value = Decimal("0")

        for di in debit_indices:
            corr = adjusted[di][1]
            remaining = corr.qty
            for ti in sorted_in_targets:
                if remaining <= 0:
                    break
                tgt = adjusted[ti][1]
                if tgt.qty <= 0:
                    continue
                if date_bound and tgt.voucher_date > corr.voucher_date:
                    continue
                remaining -= sr._reduce_movement_qty(tgt, min(remaining, tgt.qty))
            corr.qty = Decimal("0")
            corr.value = Decimal("0")

        return [row for row in adjusted if row[1].qty > 0]

    sr._net_residual_reversal_corrections = impl
    sr._net_residual_reversal_corrections_with_meta = impl_meta


def calc():
    db = SessionLocal()
    try:
        res = sr.compute_stock_reconciliation(
            db, 4, date(2025, 4, 1), date(2025, 4, 30), "fifo_perpetual", None, None, False
        )
    finally:
        db.close()
    t = res["total"]
    vals = {k: Decimal(str(t[k])) for k in ("inward_qty", "outward_qty", "inward_value", "outward_value")}
    vals["d_in_q"] = vals["inward_qty"] - REPORT["inward_qty"]
    vals["d_out_q"] = vals["outward_qty"] - REPORT["outward_qty"]
    vals["d_in_v"] = vals["inward_value"] - REPORT["inward_value"]
    vals["d_out_v"] = vals["outward_value"] - REPORT["outward_value"]
    return vals


def main():
    rows = []
    started = time.time()
    try:
        for credit_targets in ("all_out", "sales_only"):
            for debit_targets in ("all_in", "purchase_only"):
                for out_sort in ("rate_desc", "rate_asc", "date_asc", "date_desc", "none"):
                    for in_sort in ("date_asc", "rate_desc", "rate_asc", "none"):
                        for date_bound in (False, True):
                            patch(credit_targets, debit_targets, out_sort, in_sort, date_bound)
                            vals = calc()
                            rows.append(
                                (
                                    abs(vals["d_in_q"]) + abs(vals["d_out_q"]) + abs(vals["d_in_v"]) + abs(vals["d_out_v"]),
                                    credit_targets,
                                    debit_targets,
                                    out_sort,
                                    in_sort,
                                    date_bound,
                                    vals,
                                )
                            )
    finally:
        sr._net_residual_reversal_corrections = orig_resid
        sr._net_residual_reversal_corrections_with_meta = orig_resid_meta

    rows.sort(key=lambda r: r[0])
    print("tested", len(rows), "variants in", round(time.time() - started, 2), "s")
    for _, c, d, osort, isort, dbound, vals in rows[:40]:
        print(
            c,
            d,
            osort,
            isort,
            "date_bound",
            dbound,
            "d_in_q",
            vals["d_in_q"],
            "d_out_q",
            vals["d_out_q"],
            "d_in_v",
            vals["d_in_v"],
            "d_out_v",
            vals["d_out_v"],
        )


if __name__ == "__main__":
    main()
