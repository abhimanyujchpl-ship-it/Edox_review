import os,sys
from datetime import date
from decimal import Decimal
import openpyxl
sys.path.insert(0,r'c:\Projects\Edox 2.0\platform\backend')
os.chdir(r'c:\Projects\Edox 2.0\platform\backend')
import app.modules.connectors.services.stock_reconciliation as sr
from app.core.database import SessionLocal

REPORT_PATH=r'c:\Projects\Edox 2.0\tmp_stock_report\stock_apr25.xlsx'
ITEMS=['0.38 X 610 - 8011 H14 (J) Alu','10 X 80 X 3660 - 121796 - 6101 T6 (H) Alu Ec','101.60 DIA X 3355 - 11052 - 6082 T6 (J) Alu']

def D(v):
    try:return Decimal(str(v)) if v is not None else Decimal('0')
    except:return Decimal('0')

def norm(v): return sr._normalize(v)

def load_rep():
    wb=openpyxl.load_workbook(REPORT_PATH,data_only=True,read_only=True)
    ws=wb[wb.sheetnames[0]]
    t={'in':Decimal('0'),'out':Decimal('0')}
    im={norm(i):{'name':i,'in':Decimal('0'),'out':Decimal('0')} for i in ITEMS}
    for row in ws.iter_rows(min_row=7,values_only=True):
        nm=row[0]
        if nm is None: continue
        n=norm(str(nm))
        if n=='grand total':
            t['in']=D(row[6]); t['out']=D(row[9]); break
        if n in im:
            im[n]['in']+=D(row[6]); im[n]['out']+=D(row[9])
    return t,im

def run():
    db=SessionLocal()
    try: res=sr.compute_stock_reconciliation(db,4,date(2025,4,1),date(2025,4,30),'fifo_perpetual',None,None,False)
    finally: db.close()
    t={'in':D(res['total']['inward_value']),'out':D(res['total']['outward_value'])}
    im={norm(i):{'in':Decimal('0'),'out':Decimal('0')} for i in ITEMS}
    for r in res['rows']:
        k=norm(r['item_name'])
        if k in im:
            im[k]['in']+=D(r['inward_value']); im[k]['out']+=D(r['outward_value'])
    return t,im

def eval(label,fn,rep_t,rep_i):
    sr._include_value_only_movement=fn
    t,i=run()
    print('\n',label,'total',t['in']-rep_t['in'],t['out']-rep_t['out'])
    for k,v in rep_i.items():
        print(' ',v['name'],'|',i[k]['in']-v['in'],i[k]['out']-v['out'])

orig=sr._include_value_only_movement
base=lambda vt: orig(vt)

def u3_jrnl(vt):
    n=norm(vt)
    if base(vt): return True
    return n.startswith('u-3') and ('jrnl' in n or 'journal' in n)

def trn_jrnl(vt):
    n=norm(vt)
    if base(vt): return True
    return ('jrnl trn' in n) and n.startswith(('u-2','u-4'))

def u3_plus_trn(vt):
    n=norm(vt)
    if base(vt): return True
    if n.startswith('u-3') and ('jrnl' in n or 'journal' in n): return True
    if ('jrnl trn' in n) and n.startswith(('u-2','u-4')): return True
    return False

def u1_jrnl(vt):
    n=norm(vt)
    if base(vt): return True
    return n.startswith('u-1') and ('jrnl' in n or 'journal' in n)

if __name__=='__main__':
    rep_t,rep_i=load_rep()
    try:
        eval('baseline',base,rep_t,rep_i)
        eval('u3_jrnl',u3_jrnl,rep_t,rep_i)
        eval('trn_jrnl',trn_jrnl,rep_t,rep_i)
        eval('u3_plus_trn',u3_plus_trn,rep_t,rep_i)
        eval('u1_jrnl',u1_jrnl,rep_t,rep_i)
    finally:
        sr._include_value_only_movement=orig
