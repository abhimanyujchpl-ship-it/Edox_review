import os,sys,time
from datetime import date
from decimal import Decimal
sys.path.insert(0,r'c:\Projects\Edox 2.0\platform\backend')
os.chdir(r'c:\Projects\Edox 2.0\platform\backend')
import app.modules.connectors.services.stock_reconciliation as sr
from app.core.database import SessionLocal

REPORT_OUT=Decimal('17500891.312')
REPORT_IN=Decimal('17559177.066')
REPORT_CL=Decimal('1403408.62')
orig=sr._is_stock_affecting_voucher

def calc(label):
    db=SessionLocal(); t=time.time()
    try:
        res=sr.compute_stock_reconciliation(db,4,date(2025,4,1),date(2026,3,31),'fifo_perpetual',None,None,False)
        tot=res['total'];inq=Decimal(str(tot['inward_qty']));outq=Decimal(str(tot['outward_qty']));clq=Decimal(str(tot['closing_qty']))
        print(label,'elapsed',round(time.time()-t,3),'in',inq,'out',outq,'cl',clq,'d_out',outq-REPORT_OUT,'d_in',inq-REPORT_IN,'d_cl',clq-REPORT_CL)
    finally:
        db.close()

try:
    calc('baseline')
    def include_delivery(vt):
        n=sr._normalize(vt)
        if not n:
            return True
        # same as baseline but keep delivery challan/note as stock affecting
        skip=('proforma','purchase order','sales order','quotation','estimate','enquiry')
        return not any(k in n for k in skip)
    sr._is_stock_affecting_voucher=include_delivery
    calc('include delivery challan/note')

    sr._is_stock_affecting_voucher=lambda vt: True
    calc('include all voucher types')
finally:
    sr._is_stock_affecting_voucher=orig
