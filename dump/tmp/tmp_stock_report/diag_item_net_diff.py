import os,sys,re
from datetime import date
from decimal import Decimal
import openpyxl
sys.path.insert(0,r'c:\Projects\Edox 2.0\platform\backend')
os.chdir(r'c:\Projects\Edox 2.0\platform\backend')
from app.core.database import SessionLocal
from app.modules.connectors.services.stock_reconciliation import compute_stock_reconciliation,_normalize

wb=openpyxl.load_workbook(r'c:\Projects\Edox 2.0\tmp_stock_report\stock_fy_25_26.xlsx',data_only=True,read_only=True)
ws=wb[wb.sheetnames[0]]
report={}
for row in ws.iter_rows(min_row=7, values_only=True):
    name=row[0]
    if not name:
        continue
    n=_normalize(str(name))
    if n=='grand total':
        break
    def D(v):
        try: return Decimal(str(v)) if v is not None else Decimal('0')
        except: return Decimal('0')
    report[n]={
        'op': D(row[1]),
        'in': D(row[4]),
        'out': D(row[7]),
        'cl': D(row[10]),
        'name': str(name),
    }

db=SessionLocal()
try:
    rec=compute_stock_reconciliation(db,4,date(2025,4,1),date(2026,3,31),'fifo_perpetual',None,None,False)
finally:
    db.close()
app={}
for r in rec['rows']:
    n=_normalize(r['item_name'])
    app[n]={
        'op':Decimal(str(r['opening_qty'])),
        'in':Decimal(str(r['inward_qty'])),
        'out':Decimal(str(r['outward_qty'])),
        'cl':Decimal(str(r['closing_qty'])),
        'name':r['item_name']
    }

# aggregate totals diff
for k in ['op','in','out','cl']:
    at=sum((v[k] for v in app.values()),Decimal('0'))
    rt=sum((v[k] for v in report.values()),Decimal('0'))
    print(k,'app',at,'report',rt,'delta',at-rt)

# per-item deltas
rows=[]
for nm in set(app)|set(report):
    a=app.get(nm,{'op':Decimal('0'),'in':Decimal('0'),'out':Decimal('0'),'cl':Decimal('0'),'name':nm})
    t=report.get(nm,{'op':Decimal('0'),'in':Decimal('0'),'out':Decimal('0'),'cl':Decimal('0'),'name':nm})
    d_out=a['out']-t['out']
    d_in=a['in']-t['in']
    d_net=(a['in']-a['out'])-(t['in']-t['out'])
    d_cl=a['cl']-t['cl']
    if d_out!=0 or d_in!=0 or d_net!=0 or d_cl!=0:
        rows.append((abs(d_net),d_net,d_out,d_in,d_cl,a['name'] if a['name'] else t['name'],nm,a['out'],t['out'],a['in'],t['in']))

rows.sort(reverse=True)
print('top items by net qty diff (app(in-out)-report(in-out)):')
for rec2 in rows[:80]:
    _,dnet,dout,din,dcl,name,nm,aout,tout,ain,tin=rec2
    print(name,'| d_net',dnet,'d_out',dout,'d_in',din,'d_cl',dcl,'| app out/in',aout,ain,'| tally out/in',tout,tin)
