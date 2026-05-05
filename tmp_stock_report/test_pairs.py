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

orig_skip=sr._reversal_pair_skip_indices
orig_net=sr._net_reversal_pairs
orig_net_meta=sr._net_reversal_pairs_with_meta


def calc(label):
    db=SessionLocal(); t=time.time()
    try:
        res=sr.compute_stock_reconciliation(db,4,date(2025,4,1),date(2026,3,31),'fifo_perpetual',None,None,False)
        tot=res['total']
        inq=Decimal(str(tot['inward_qty'])); outq=Decimal(str(tot['outward_qty'])); clq=Decimal(str(tot['closing_qty']))
        print(label, 'elapsed', round(time.time()-t,3), 'in', inq, 'out', outq, 'cl', clq, 'd_out', outq-REPORT_OUT, 'd_in', inq-REPORT_IN, 'd_cl', clq-REPORT_CL)
    finally:
        db.close()

try:
    calc('baseline')

    sr._reversal_pair_skip_indices=lambda movements: set()
    calc('no strict pair skip')

    # no strict skip + no residual net
    def only_identity(movs):
        return movs
    def net_noop(movs):
        return movs
    def net_noop_meta(rows):
        return rows
    sr._net_reversal_pairs=net_noop
    sr._net_reversal_pairs_with_meta=net_noop_meta
    calc('no pair and no residual')

finally:
    sr._reversal_pair_skip_indices=orig_skip
    sr._net_reversal_pairs=orig_net
    sr._net_reversal_pairs_with_meta=orig_net_meta
