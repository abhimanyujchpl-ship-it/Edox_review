import os,sys
from datetime import date
from decimal import Decimal
sys.path.insert(0,r'c:\Projects\Edox 2.0\platform\backend')
os.chdir(r'c:\Projects\Edox 2.0\platform\backend')
from app.core.database import SessionLocal
from app.models.voucher import VoucherHeader,VoucherInventoryLine
from app.modules.connectors.services.stock_reconciliation import _normalize,_to_decimal

items=[
'0.38 X 610 - 8011 H14 (J) Alu',
'10 X 80 X 3660 - 121796 - 6101 T6 (H) Alu Ec',
'101.60 DIA X 3355 - 11052 - 6082 T6 (J) Alu'
]
start=date(2025,4,1); end=date(2025,4,30)

for item in items:
    print('\n===',item,'===')
    db=SessionLocal()
    try:
        rows=(db.query(VoucherHeader.voucher_date,VoucherHeader.voucher_type,VoucherHeader.voucher_number,VoucherInventoryLine.quantity,VoucherInventoryLine.amount,VoucherInventoryLine.extra)
              .join(VoucherInventoryLine,VoucherInventoryLine.voucher_id==VoucherHeader.id)
              .filter(VoucherHeader.company_id==4)
              .filter(VoucherHeader.voucher_date>=start)
              .filter(VoucherHeader.voucher_date<=end)
              .filter(VoucherHeader.is_cancelled==False)
              .filter(VoucherHeader.is_optional==False)
              .filter(VoucherInventoryLine.item_name==item)
              .order_by(VoucherHeader.voucher_date.asc(),VoucherHeader.id.asc(),VoucherInventoryLine.id.asc())
              .all())
    finally:
        db.close()
    s=Decimal('0')
    for vd,vt,vno,q,a,e in rows:
        qd=_to_decimal(q); ad=_to_decimal(a)
        if qd==0 and ad!=0:
            s+=ad
            print(vd,vt,vno,'amt',ad,'source', (e or {}).get('source') if isinstance(e,dict) else None, 'dir', (e or {}).get('direction') if isinstance(e,dict) else None)
    print('zero_qty_sum',s,'count',sum(1 for vd,vt,vno,q,a,e in rows if _to_decimal(q)==0 and _to_decimal(a)!=0))
