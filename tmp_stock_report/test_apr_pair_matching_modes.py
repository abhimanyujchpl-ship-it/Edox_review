import os
import sys
from collections import defaultdict, deque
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

orig_skip = sr._reversal_pair_skip_indices


def skip_indices_closest(movements, value_aware: bool):
    if not movements:
        return set()

    sales_out = defaultdict(deque)
    credit_in = defaultdict(deque)
    purchase_in = defaultdict(deque)
    debit_out = defaultdict(deque)

    for idx, m in enumerate(movements):
        role = sr._reversal_pair_role(m.voucher_type, m.direction)
        if role is None:
            continue
        sig = (m.qty.quantize(Decimal("0.001")),)
        if role == "sales_out":
            sales_out[sig].append(idx)
        elif role == "credit_in":
            credit_in[sig].append(idx)
        elif role == "purchase_in":
            purchase_in[sig].append(idx)
        elif role == "debit_out":
            debit_out[sig].append(idx)

    skip = set()

    def pair_side(a_map, b_map):
        for sig, a_q in a_map.items():
            b_q = b_map.get(sig)
            if not b_q:
                continue
            if not value_aware:
                pair_count = min(len(a_q), len(b_q))
                for _ in range(pair_count):
                    skip.add(a_q.popleft())
                    skip.add(b_q.popleft())
                continue

            a_list = list(a_q)
            b_list = list(b_q)
            used_b = set()
            for ai in a_list:
                av = movements[ai].value
                best = None
                best_abs = None
                for bj in b_list:
                    if bj in used_b:
                        continue
                    diff = abs(av - movements[bj].value)
                    if best_abs is None or diff < best_abs:
                        best_abs = diff
                        best = bj
                if best is None:
                    continue
                used_b.add(best)
                skip.add(ai)
                skip.add(best)
            a_q.clear()
            b_q.clear()

    pair_side(sales_out, credit_in)
    pair_side(purchase_in, debit_out)
    return skip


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
    try:
        print("baseline", calc())
        sr._reversal_pair_skip_indices = lambda movements: skip_indices_closest(movements, value_aware=False)
        print("qty_queue_custom", calc())
        sr._reversal_pair_skip_indices = lambda movements: skip_indices_closest(movements, value_aware=True)
        print("qty_closest_value", calc())
    finally:
        sr._reversal_pair_skip_indices = orig_skip


if __name__ == "__main__":
    main()
