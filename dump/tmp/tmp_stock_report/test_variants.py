import os,sys,time,copy,re
from datetime import date
from decimal import Decimal

sys.path.insert(0,r'c:\Projects\Edox 2.0\platform\backend')
os.chdir(r'c:\Projects\Edox 2.0\platform\backend')

import app.modules.connectors.services.stock_reconciliation as sr
from app.core.database import SessionLocal

REPORT_IN=Decimal('17559177.066')
REPORT_OUT=Decimal('17500891.312')
REPORT_CL=Decimal('1403408.62')

orig_resid=sr._net_residual_reversal_corrections
orig_resid_meta=sr._net_residual_reversal_corrections_with_meta


def _reduce(m, q):
    return sr._reduce_movement_qty(m,q)


def role(m):
    return sr._reversal_pair_role(m.voucher_type, m.direction)


def calc(label):
    db=SessionLocal()
    t=time.time()
    try:
        res=sr.compute_stock_reconciliation(db,4,date(2025,4,1),date(2026,3,31),'fifo_perpetual',None,None,False)
        tot=res['total']
        inq=Decimal(str(tot['inward_qty']))
        outq=Decimal(str(tot['outward_qty']))
        clq=Decimal(str(tot['closing_qty']))
        print(label,'elapsed',round(time.time()-t,3),'in',inq,'out',outq,'cl',clq,'d_out',outq-REPORT_OUT,'d_in',inq-REPORT_IN,'d_cl',clq-REPORT_CL)
    finally:
        db.close()


def patch_variant(credit_targets='all_out', debit_targets='all_in', date_bound=False):
    def impl(movements):
        if not movements:
            return movements
        adjusted=list(movements)

        def target_indices(kind):
            idxs=[]
            for i,m in enumerate(adjusted):
                r=role(m)
                if kind=='credit':
                    if m.direction!='out' or m.qty<=0 or r=='debit_out':
                        continue
                    if credit_targets=='sales_only' and sr._reversal_pair_role(m.voucher_type,m.direction)!='sales_out':
                        continue
                    idxs.append(i)
                else:
                    if m.direction!='in' or m.qty<=0 or r=='credit_in':
                        continue
                    if debit_targets=='purchase_only' and sr._reversal_pair_role(m.voucher_type,m.direction)!='purchase_in':
                        continue
                    idxs.append(i)
            return idxs

        credit_indices=[i for i,m in enumerate(adjusted) if role(m)=='credit_in' and m.qty>0]
        debit_indices=[i for i,m in enumerate(adjusted) if role(m)=='debit_out' and m.qty>0]

        for ci in credit_indices:
            c=adjusted[ci]
            rem=c.qty
            t_idxs=target_indices('credit')
            for ti in t_idxs:
                if rem<=0:
                    break
                t=adjusted[ti]
                if t.qty<=0:
                    continue
                if date_bound and t.voucher_date>c.voucher_date:
                    continue
                rem -= _reduce(t, min(rem,t.qty))
            c.qty=Decimal('0'); c.value=Decimal('0')

        for di in debit_indices:
            c=adjusted[di]
            rem=c.qty
            t_idxs=target_indices('debit')
            for ti in t_idxs:
                if rem<=0:
                    break
                t=adjusted[ti]
                if t.qty<=0:
                    continue
                if date_bound and t.voucher_date>c.voucher_date:
                    continue
                rem -= _reduce(t, min(rem,t.qty))
            c.qty=Decimal('0'); c.value=Decimal('0')

        return [m for m in adjusted if m.qty>0]

    def impl_meta(rows):
        if not rows:
            return rows
        adjusted=list(rows)

        def m(i):
            return adjusted[i][1]

        def target_indices(kind):
            idxs=[]
            for i,row in enumerate(adjusted):
                mm=row[1]; r=role(mm)
                if kind=='credit':
                    if mm.direction!='out' or mm.qty<=0 or r=='debit_out':
                        continue
                    if credit_targets=='sales_only' and sr._reversal_pair_role(mm.voucher_type,mm.direction)!='sales_out':
                        continue
                    idxs.append(i)
                else:
                    if mm.direction!='in' or mm.qty<=0 or r=='credit_in':
                        continue
                    if debit_targets=='purchase_only' and sr._reversal_pair_role(mm.voucher_type,mm.direction)!='purchase_in':
                        continue
                    idxs.append(i)
            return idxs

        credit_indices=[i for i,row in enumerate(adjusted) if role(row[1])=='credit_in' and row[1].qty>0]
        debit_indices=[i for i,row in enumerate(adjusted) if role(row[1])=='debit_out' and row[1].qty>0]

        for ci in credit_indices:
            c=adjusted[ci][1]; rem=c.qty
            t_idxs=target_indices('credit')
            for ti in t_idxs:
                if rem<=0: break
                tt=adjusted[ti][1]
                if tt.qty<=0: continue
                if date_bound and tt.voucher_date>c.voucher_date:
                    continue
                rem -= _reduce(tt, min(rem,tt.qty))
            c.qty=Decimal('0'); c.value=Decimal('0')

        for di in debit_indices:
            c=adjusted[di][1]; rem=c.qty
            t_idxs=target_indices('debit')
            for ti in t_idxs:
                if rem<=0: break
                tt=adjusted[ti][1]
                if tt.qty<=0: continue
                if date_bound and tt.voucher_date>c.voucher_date:
                    continue
                rem -= _reduce(tt, min(rem,tt.qty))
            c.qty=Decimal('0'); c.value=Decimal('0')

        return [row for row in adjusted if row[1].qty>0]

    sr._net_residual_reversal_corrections=impl
    sr._net_residual_reversal_corrections_with_meta=impl_meta

try:
    calc('baseline')

    # Variant: strict targets only
    patch_variant('sales_only','purchase_only',False)
    calc('sales/purchase only')

    # Variant: strict + date bound
    patch_variant('sales_only','purchase_only',True)
    calc('sales/purchase + date<=corr')

    # Variant: date bound only
    patch_variant('all_out','all_in',True)
    calc('all targets + date<=corr')

finally:
    sr._net_residual_reversal_corrections=orig_resid
    sr._net_residual_reversal_corrections_with_meta=orig_resid_meta
