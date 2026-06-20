import os
from datetime import date
from decimal import Decimal
from collections import defaultdict
import sys

sys.path.insert(0, r'c:\Projects\Edox 2.0\platform\backend')
os.chdir(r'c:\Projects\Edox 2.0\platform\backend')

from app.core.database import SessionLocal
from app.models.voucher import VoucherHeader, VoucherInventoryLine
from app.modules.connectors.services.stock_reconciliation import (
    _to_decimal,_normalize,_is_stock_affecting_voucher,_line_direction_from_extra,
    _classify_direction, MovementRow, _net_reversal_pairs,
    _net_same_voucher_item_godown_stock_journal_moves,
)

company_id=4
start=date(2025,4,1)
end=date(2026,3,31)

db=SessionLocal()
try:
    inv_rows=(
        db.query(
            VoucherHeader.id,
            VoucherHeader.voucher_date,
            VoucherHeader.voucher_type,
            VoucherInventoryLine.item_name,
            VoucherInventoryLine.godown,
            VoucherInventoryLine.quantity,
            VoucherInventoryLine.amount,
            VoucherInventoryLine.extra,
        )
        .join(VoucherInventoryLine, VoucherInventoryLine.voucher_id==VoucherHeader.id)
        .filter(VoucherHeader.company_id==company_id)
        .filter(VoucherHeader.voucher_date>=start)
        .filter(VoucherHeader.voucher_date<=end)
        .filter(VoucherHeader.is_cancelled==False)
        .filter(VoucherHeader.is_optional==False)
        .order_by(VoucherHeader.voucher_date.asc(), VoucherHeader.id.asc(), VoucherInventoryLine.id.asc())
        .all()
    )

    grouped=defaultdict(list)
    vt_raw=defaultdict(lambda: {'in':Decimal('0'),'out':Decimal('0')})
    for vid,vdate,vtype,item,godown,qty,amt,extra in inv_rows:
        if not _is_stock_affecting_voucher(vtype):
            continue
        if not item:
            continue
        q=_to_decimal(qty)
        if q==0:
            continue
        a=_to_decimal(amt)
        direction=_line_direction_from_extra(extra) or _classify_direction(vtype,q,a)
        key=(_normalize(item),'all')
        m=MovementRow(
            voucher_id=vid,voucher_date=vdate,item_name=item,godown=(godown or 'Main Location'),
            voucher_type=vtype or '',source_tag=(extra.get('source') if isinstance(extra,dict) else None),
            qty=abs(q),value=abs(a),direction=direction
        )
        grouped[key].append(m)
        vt=_normalize(vtype)
        vt_raw[vt][direction]+=abs(a)

    def totals(grouped_map):
        inward=Decimal('0')
        outward=Decimal('0')
        for lst in grouped_map.values():
            for m in lst:
                if m.direction=='in': inward+=m.value
                else: outward+=m.value
        return inward,outward

    raw_in,raw_out=totals(grouped)

    grouped_rp={k:_net_reversal_pairs(v) for k,v in grouped.items()}
    rp_in,rp_out=totals(grouped_rp)

    grouped_sj={k:_net_same_voucher_item_godown_stock_journal_moves(v) for k,v in grouped_rp.items()}
    sj_in,sj_out=totals(grouped_sj)

    print('raw', raw_in, raw_out)
    print('after_reversal_pairs', rp_in, rp_out, 'delta_out', rp_out-raw_out)
    print('after_sj_net', sj_in, sj_out, 'delta_out', sj_out-rp_out)

    vt_after=defaultdict(lambda: {'in':Decimal('0'),'out':Decimal('0')})
    for lst in grouped_sj.values():
        for m in lst:
            vt=_normalize(m.voucher_type)
            vt_after[vt][m.direction]+=m.value

    diffs=[]
    for vt in set(vt_raw)|set(vt_after):
        din=vt_after[vt]['in']-vt_raw[vt]['in']
        dout=vt_after[vt]['out']-vt_raw[vt]['out']
        if din!=0 or dout!=0:
            diffs.append((vt,din,dout))
    diffs.sort(key=lambda x: abs(x[2]), reverse=True)
    print('top voucher-type outward deltas:')
    for vt,din,dout in diffs[:50]:
        print(vt, 'din', din, 'dout', dout)
finally:
    db.close()
