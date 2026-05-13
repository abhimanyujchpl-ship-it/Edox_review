import os,sys
from datetime import date
from decimal import Decimal
sys.path.insert(0,r'c:\Projects\Edox 2.0\platform\backend')
os.chdir(r'c:\Projects\Edox 2.0\platform\backend')
from app.core.database import SessionLocal
from app.models.voucher import VoucherHeader,VoucherInventoryLine
from app.modules.connectors.services.stock_reconciliation import _normalize,_to_decimal,_line_direction_from_extra,_classify_direction,_value_only_direction

start=date(2025,4,1); end=date(2025,4,30)
db=SessionLocal()
try:
    rows=(db.query(VoucherHeader.voucher_type,VoucherHeader.voucher_number,VoucherHeader.voucher_date,VoucherInventoryLine.item_name,VoucherInventoryLine.quantity,VoucherInventoryLine.amount,VoucherInventoryLine.extra)
          .join(VoucherInventoryLine,VoucherInventoryLine.voucher_id==VoucherHeader.id)
          .filter(VoucherHeader.company_id==4)
          .filter(VoucherHeader.voucher_date>=start)
          .filter(VoucherHeader.voucher_date<=end)
          .filter(VoucherHeader.is_cancelled==False)
          .filter(VoucherHeader.is_optional==False)
          .all())
finally:
    db.close()

s=Decimal('0'); c=0
for vt,vno,vd,item,q,a,e in rows:
    n=_normalize(vt)
    qd=_to_decimal(q); ad=_to_decimal(a)
    if qd!=0 or ad==0:
        continue
    if 'dis/note' not in n and 'dis note' not in n:
        continue
    c+=1
    d=_line_direction_from_extra(e) or _classify_direction(vt,qd,ad)
    d=_value_only_direction(vt,d)
    if d=='in': s+=ad
    else: s+=ad
    print(vd,vt,vno,item,ad,d)
print('count',c,'sum',s)
