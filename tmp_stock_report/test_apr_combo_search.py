import os
import sys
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

orig_sig = sr._reversal_pair_signature
orig_resid = sr._net_residual_reversal_corrections
orig_resid_meta = sr._net_residual_reversal_corrections_with_meta


def set_sig(mode: str):
    if mode == "q_only":
        sr._reversal_pair_signature = lambda m: (m.qty.quantize(Decimal("0.001")),)
    else:
        sr._reversal_pair_signature = lambda m: (
            m.qty.quantize(Decimal("0.001")),
            m.value.quantize(Decimal("0.01")),
        )


def patch_residual(out_sort: str, in_sort: str):
    def sort_idx(ms, idxs, mode):
        if mode == "rate_desc":
            return sorted(idxs, key=lambda i: sr._safe_rate(ms[i].value, ms[i].qty), reverse=True)
        if mode == "rate_asc":
            return sorted(idxs, key=lambda i: sr._safe_rate(ms[i].value, ms[i].qty))
        if mode == "date_desc":
            return sorted(idxs, key=lambda i: ms[i].voucher_date, reverse=True)
        if mode == "date_asc":
            return sorted(idxs, key=lambda i: ms[i].voucher_date)
        return list(idxs)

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
        out_targets = sort_idx(adjusted, out_target_indices, out_sort)
        in_targets = sort_idx(adjusted, in_target_indices, in_sort)
        for ci in credit_indices:
            corr = adjusted[ci]
            rem = corr.qty
            for ti in out_targets:
                if rem <= 0:
                    break
                tgt = adjusted[ti]
                if tgt.qty <= 0:
                    continue
                rem -= sr._reduce_movement_qty(tgt, min(rem, tgt.qty))
            corr.qty = Decimal("0")
            corr.value = Decimal("0")
        for di in debit_indices:
            corr = adjusted[di]
            rem = corr.qty
            for ti in in_targets:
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
        out_targets = sort_idx([r[1] for r in adjusted], out_target_indices, out_sort)
        in_targets = sort_idx([r[1] for r in adjusted], in_target_indices, in_sort)
        for ci in credit_indices:
            corr = adjusted[ci][1]
            rem = corr.qty
            for ti in out_targets:
                if rem <= 0:
                    break
                tgt = adjusted[ti][1]
                if tgt.qty <= 0:
                    continue
                rem -= sr._reduce_movement_qty(tgt, min(rem, tgt.qty))
            corr.qty = Decimal("0")
            corr.value = Decimal("0")
        for di in debit_indices:
            corr = adjusted[di][1]
            rem = corr.qty
            for ti in in_targets:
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
    try:
        res = sr.compute_stock_reconciliation(
            db, 4, date(2025, 4, 1), date(2025, 4, 30), "fifo_perpetual", None, None, False
        )
    finally:
        db.close()
    t = res["total"]
    in_q = Decimal(str(t["inward_qty"]))
    out_q = Decimal(str(t["outward_qty"]))
    in_v = Decimal(str(t["inward_value"]))
    out_v = Decimal(str(t["outward_value"]))
    return {
        "d_in_q": in_q - REPORT["inward_qty"],
        "d_out_q": out_q - REPORT["outward_qty"],
        "d_in_v": in_v - REPORT["inward_value"],
        "d_out_v": out_v - REPORT["outward_value"],
    }


def main():
    rows = []
    try:
        for sig in ("q_only", "q_and_value"):
            set_sig(sig)
            for out_sort in ("rate_desc", "rate_asc", "date_asc", "date_desc"):
                for in_sort in ("date_asc", "rate_desc", "rate_asc"):
                    patch_residual(out_sort, in_sort)
                    vals = calc()
                    score = abs(vals["d_in_q"]) + abs(vals["d_out_q"]) + abs(vals["d_in_v"]) + abs(vals["d_out_v"])
                    rows.append((score, sig, out_sort, in_sort, vals))
    finally:
        sr._reversal_pair_signature = orig_sig
        sr._net_residual_reversal_corrections = orig_resid
        sr._net_residual_reversal_corrections_with_meta = orig_resid_meta

    rows.sort(key=lambda r: r[0])
    for _, sig, out_sort, in_sort, vals in rows:
        print(sig, out_sort, in_sort, vals)


if __name__ == "__main__":
    main()
