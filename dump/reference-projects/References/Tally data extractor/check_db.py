from sqlalchemy import create_engine, text
engine = create_engine("postgresql://tally_admin:TallyExtract%402024@127.0.0.1:5432/tally_extractor")
with engine.connect() as conn:
    cols = conn.execute(text("SELECT column_name FROM information_schema.columns WHERE table_name='companies' ORDER BY ordinal_position")).fetchall()
    print("Columns:", [c[0] for c in cols])
    rows = conn.execute(text("SELECT * FROM companies ORDER BY id")).fetchall()
    for r in rows:
        print(f"  {r}")
