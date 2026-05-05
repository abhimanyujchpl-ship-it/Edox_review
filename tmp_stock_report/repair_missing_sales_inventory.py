import os,sys
from collections import defaultdict
from datetime import date
from decimal import Decimal
from sqlalchemy import func

sys.path.insert(0,r'c:\Projects\Edox 2.0\platform\backend')
os.chdir(r'c:\Projects\Edox 2.0\platform\backend')

from app.core.database import SessionLocal
from app.models.company import Company
from app.models.sync import SyncRun
from app.models.voucher import VoucherHeader, VoucherInventoryLine
from app.modules.connectors.services.tally_connector import TallyConnector
from app.modules.connectors.services import xml_parser
from app.modules.connectors.services.sync_engine import _upsert_vouchers_from_parsed, _to_tally_date, _parse_tally_date
from app.models.raw_xml import RawXmlStore

COMPANY_ID=4
RUN_ID=20

db=SessionLocal()
try:
    company=db.query(Company).filter(Company.id==COMPANY_ID).first()
    run=db.query(SyncRun).filter(SyncRun.id==RUN_ID).first()
    if not company or not run:
        raise RuntimeError('Company or run not found')

    sales=(db.query(VoucherHeader.id, VoucherHeader.voucher_date, VoucherHeader.voucher_type, VoucherHeader.voucher_number, VoucherHeader.tally_guid)
           .filter(VoucherHeader.company_id==COMPANY_ID)
           .filter(VoucherHeader.sync_run_id==RUN_ID)
           .filter(VoucherHeader.is_cancelled==False)
           .filter(VoucherHeader.is_optional==False)
           .filter(VoucherHeader.voucher_type.ilike('%sales%'))
           .all())
    ids=[r[0] for r in sales]
    inv_counts=dict(db.query(VoucherInventoryLine.voucher_id, func.count(VoucherInventoryLine.id)).filter(VoucherInventoryLine.voucher_id.in_(ids)).group_by(VoucherInventoryLine.voucher_id).all()) if ids else {}
    missing=[r for r in sales if inv_counts.get(r[0],0)==0]
    print('missing sales vouchers to repair:',len(missing))
    if not missing:
        raise SystemExit

    by_date=defaultdict(list)
    for row in missing:
        by_date[row[1]].append(row)

    connector=TallyConnector(company.tally_host or 'localhost', company.tally_port or 9000, timeout=180)

    repaired=0
    failed=[]

    for vdate, rows in sorted(by_date.items()):
        d=_to_tally_date(vdate.isoformat())
        print('fetching date',vdate,'rows',len(rows))
        raw=connector.fetch_vouchers(company.tally_company_name, d, d, force_legacy=True)
        parsed=xml_parser.parse_vouchers_mode(raw, mode='full')

        raw_row=RawXmlStore(
            sync_run_id=RUN_ID,
            company_id=COMPANY_ID,
            request_type=f'repair_missing_inventory_{d}',
            request_xml='legacy_single_day_repair',
            response_xml=f'[{len(raw):,} bytes, {len(parsed)} vouchers]',
            status='stored',
        )
        db.add(raw_row)
        db.flush()
        raw_id=raw_row.id
        db.commit()

        idx_guid={}
        idx_triplet={}
        for v in parsed:
            h=v.get('header',{})
            guid=(h.get('tally_guid') or '').strip()
            if guid:
                idx_guid[guid]=v
            key=((h.get('voucher_number') or '').strip(), (h.get('voucher_type') or '').strip(), _parse_tally_date(h.get('voucher_date','')))
            idx_triplet[key]=v

        for vid,vd,vt,vn,guid in rows:
            target=None
            g=(guid or '').strip()
            if g and g in idx_guid:
                target=idx_guid[g]
            if target is None:
                target=idx_triplet.get(((vn or '').strip(), (vt or '').strip(), vd))
            if target is None:
                failed.append((vid,vd,vt,vn,'not found in legacy fetch'))
                continue
            inv=target.get('inventory_lines',[]) or []
            if not inv:
                failed.append((vid,vd,vt,vn,'parsed legacy still has 0 inventory lines'))
                continue
            p,f,errs=_upsert_vouchers_from_parsed(db,[target],company,run,raw_id,enable_cost_centre_txn=False)
            if f>0 or errs:
                failed.append((vid,vd,vt,vn,';'.join(errs) if errs else 'upsert failed'))
            else:
                repaired += 1
        db.commit()

    print('repaired',repaired)
    print('failed',len(failed))
    for rec in failed[:50]:
        print('FAILED',rec)

finally:
    db.close()
