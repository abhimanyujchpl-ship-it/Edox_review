import os,sys
from datetime import date
from decimal import Decimal
import openpyxl
sys.path.insert(0,r'c:\Projects\Edox 2.0\platform\backend')
os.chdir(r'c:\Projects\Edox 2.0\platform\backend')
from app.core.database import SessionLocal
from app.modules.connectors.services.stock_reconciliation import compute_stock_reconciliation,_normalize

def D(v):
    try:return Decimal(str(v)) if v is not None else Decimal('0')
    except:return Decimal('0')

wb=openpyxl.load_workbook(r'c:\Projects\Edox 2.0\tmp_stock_report\stock_apr25.xlsx',data_only=True,read_only=True)
ws=wb[wb.sheetnames[0]]
rep={}
for row in ws.iter_rows(min_row=7, values_only=True):
    nm=row[0]
    if not nm: continue
    n=_normalize(str(nm))
    if n=='grand total': break
    rec=rep.setdefault(n,{'name':str(nm),'out':Decimal('0'),'in':Decimal('0')})
    rec['out'] += D(row[9]); rec['in'] += D(row[6])

db=SessionLocal()
try:
    res=compute_stock_reconciliation(db,4,date(2025,4,1),date(2025,4,30),'fifo_perpetual',None,None,False)
finally:
    db.close()
app={}
for r in res['rows']:
    n=_normalize(r['item_name'])
    rec=app.setdefault(n,{'name':r['item_name'],'out':Decimal('0'),'in':Decimal('0')})
    rec['out'] += D(r['outward_value']); rec['in'] += D(r['inward_value'])

rows=[]
for k in sorted(set(rep)|set(app)):
    a=app.get(k,{'name':k,'out':Decimal('0'),'in':Decimal('0')})
    t=rep.get(k,{'name':k,'out':Decimal('0'),'in':Decimal('0')})
    dout=a['out']-t['out']
    if dout!=0:
        rows.append((abs(dout),dout,a['in']-t['in'],a['name'],t['name']))
rows.sort(reverse=True)
print('count',len(rows),'sum_dout',sum((r[1] for r in rows),Decimal('0')))
for _,dout,din,an,tn in rows[:120]:
    print('dout',dout,'din',din,'|',an,'|',tn)
