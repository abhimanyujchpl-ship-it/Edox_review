import os,sys
sys.path.insert(0,r"c:\Projects\Edox 2.0\platform\backend")
os.chdir(r"c:\Projects\Edox 2.0\platform\backend")
from app.core.database import SessionLocal
from app.models.voucher import VoucherHeader

db = SessionLocal()
try:
    print(db.query(VoucherHeader).filter(VoucherHeader.company_id==4).count())
finally:
    db.close()
