"""Quick test: fetch 1 week of vouchers and time it."""
import time
from app.services.tally_connector import TallyConnector

tc = TallyConnector("localhost", 9000)

# Test 1: 1 week
t0 = time.time()
raw = tc.fetch_vouchers("Allozen Pharma Pvt Ltd BLR", "20250401", "20250407")
t1 = time.time()
vc = raw.count("<VOUCHER ")
print(f"1 week (Apr 1-7): {t1-t0:.1f}s, {len(raw):,} bytes, {vc} vouchers")

# Test 2: 1 month
t0 = time.time()
raw2 = tc.fetch_vouchers("Allozen Pharma Pvt Ltd BLR", "20250401", "20250430")
t2 = time.time()
vc2 = raw2.count("<VOUCHER ")
print(f"1 month (Apr): {t2-t0:.1f}s, {len(raw2):,} bytes, {vc2} vouchers")

# Test 3: Full year (if fast enough)
print("Trying full year...")
t0 = time.time()
raw3 = tc.fetch_vouchers("Allozen Pharma Pvt Ltd BLR", "20250401", "20260325")
t3 = time.time()
vc3 = raw3.count("<VOUCHER ")
print(f"Full year: {t3-t0:.1f}s, {len(raw3):,} bytes, {vc3} vouchers")
