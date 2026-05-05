import os, sys
from datetime import date
from decimal import Decimal
from collections import defaultdict
import openpyxl

sys.path.insert(0, r'c:\Projects\Edox 2.0\platform\backend')
os.chdir(r'c:\Projects\Edox 2.0\platform\backend')

from app.core.database import SessionLocal
from app.models.voucher import VoucherHeader, VoucherInventoryLine
from app.modules.connectors.services.stock_reconciliation import (
    _to_decimal,_normalize,_is_stock_affecting_voucher,_line_direction_from_extra,
    _classify_direction, MovementRow, _net_reversal_pairs,
    _net_same_voucher_item_godown_stock_journal_moves,
    compute_stock_reconciliation
)

company_id=4
start=date(2025,4,1)
end=date(2026,3,31)

# Tally report parse
wb=openpyxl.load_workbook(r'c:\Projects\Edox 2.0\tmp_stock_report\stock_fy_25_26.xlsx', data_only=True, read_only=True)
ws=wb[wb.sheetnames[0]]
report={}  # norm name -> out qty
for r in range(7, ws.max_row):
    name=ws.cell(r,1).value
    if not name:
        continue
    if str(name).strip().lower()=='grand total':
        continue
    outq=ws.cell(r,8).value
    if outq is None:
        outq=0
    try:
        outq=Decimal(str(outq))
    except Exception:
        outq=Decimal('0')
    report[_normalize(str(name))]=outq
report_total=Decimal(str(ws.cell(ws.max_row,8).value or 0))

# app reconcile total

db=SessionLocal()
try:
    rec=compute_stock_reconciliation(db,company_id,start,end,'fifo_perpetual',None,None,False)
    app_total=Decimal(str(rec['total']['outward_qty']))
    print('app_total_out_qty',app_total)
    print('report_total_out_qty',report_total)
    print('delta app-report',app_total-report_total)

    app_rows={_normalize(r['item_name']): Decimal(str(r['outward_qty'])) for r in rec['rows']}
    diffs=[]
    for nm in set(report)|set(app_rows):
        d=app_rows.get(nm,Decimal('0'))-report.get(nm,Decimal('0'))
        if d!=0:
            diffs.append((d,nm,app_rows.get(nm,Decimal('0')),report.get(nm,Decimal('0'))))
    diffs.sort(key=lambda x: abs(x[0]), reverse=True)
    print('item diff count', len(diffs))
    for d,nm,a,t in diffs[:40]:
        print(float(d), '|', nm, '| app', float(a), '| tally', float(t))

    # Build raw vs net qty by item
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
    raw_out=defaultdict(lambda: Decimal('0'))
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
        if direction=='out':
            raw_out[key[0]] += abs(q)

    net_out=defaultdict(lambda: Decimal('0'))
    for key,lst in grouped.items():
        lst2=_net_reversal_pairs(lst)
        lst3=_net_same_voucher_item_godown_stock_journal_moves(lst2)
        for m in lst3:
            if m.direction=='out':
                net_out[key[0]] += m.qty

    shrink=[]
    for nm in set(raw_out)|set(net_out):
        d=net_out.get(nm,Decimal('0'))-raw_out.get(nm,Decimal('0'))
        if d!=0:
            shrink.append((d,nm,raw_out.get(nm,Decimal('0')),net_out.get(nm,Decimal('0'))))
    shrink.sort(key=lambda x: x[0])
    print('largest outward qty reductions after netting:')
    for d,nm,rw,nt in shrink[:40]:
        print(float(d),'|',nm,'| raw',float(rw),'| net',float(nt))

finally:
    db.close()
