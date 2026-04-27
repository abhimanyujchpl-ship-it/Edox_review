"""Quick test of all new API endpoints."""
import urllib.request
import urllib.error
import json

BASE = "http://localhost:8007"

def req(method, path, body=None, headers=None):
    if headers is None:
        headers = {}
    url = BASE + path
    data = json.dumps(body).encode() if body else None
    if data:
        headers["Content-Type"] = "application/json"
    r = urllib.request.Request(url, data=data, headers=headers, method=method)
    try:
        resp = urllib.request.urlopen(r)
        return resp.status, json.loads(resp.read().decode())
    except urllib.error.HTTPError as e:
        bd = e.read()
        try:
            return e.code, json.loads(bd.decode())
        except Exception:
            return e.code, bd.decode() if bd else str(e)

# Login
status, data = req("POST", "/api/auth/login", {"username": "admin", "password": "Admin@123"})
assert status == 200, f"Login failed: {data}"
token = data["access_token"]
h = {"Authorization": "Bearer " + token, "X-Workspace-Id": "1", "X-Company-Id": "1"}
print("Login OK")

# 1. TB Generate
status, data = req("POST", "/api/trial-balance/generate", {"company_id": 1, "from_date": "2025-04-01", "to_date": "2026-03-31", "name": "TB API Test"}, h)
print(f"1. TB Generate: {status} - balanced={data.get('is_balanced')}, lines={data.get('lines_count')}")
tb_id = data.get("trial_balance_id")

# 2. TB Fetch by ID
status, data = req("GET", f"/api/trial-balance/{tb_id}", headers=h)
print(f"2. TB Fetch: {status} - lines={len(data.get('lines', []))}, groups={len(data.get('groups', {}))}")
if data.get("lines"):
    l = data["lines"][0]
    print(f"   First line keys: {list(l.keys())}")

# 3. TB List
status, data = req("GET", "/api/trial-balance/list?company_id=1", headers=h)
print(f"3. TB List: {status} - count={len(data)}")

# 4. Schedules Generate
status, data = req("GET", "/api/schedules/generate?company_id=1", headers=h)
print(f"4. Schedules: {status} - keys={list(data.keys()) if isinstance(data,dict) else type(data)}")
if isinstance(data, dict):
    for k, v in data.items():
        if isinstance(v, dict):
            print(f"   {k}: rows={len(v.get('rows',[]))}, cols={len(v.get('columns',[]))}")

# 5. Analytics KPIs
status, data = req("GET", "/api/analytics/kpis?company_id=1", headers=h)
print(f"5. Analytics KPIs: {status} - keys={list(data.keys()) if isinstance(data,dict) else 'N/A'}")

# 6. Analytics Trends
status, data = req("GET", "/api/analytics/trends?company_id=1", headers=h)
print(f"6. Analytics Trends: {status} - months={len(data.get('months',[])) if isinstance(data,dict) else 'N/A'}")

# 7. Analytics Variance
status, data = req("GET", "/api/analytics/variance?company_id=1", headers=h)
print(f"7. Analytics Variance: {status} - items={len(data.get('items',[])) if isinstance(data,dict) else 'N/A'}")

# 8. Analytics Insights
status, data = req("GET", "/api/analytics/insights?company_id=1", headers=h)
print(f"8. Analytics Insights: {status} - insights={len(data.get('insights',[])) if isinstance(data,dict) else 'N/A'}")

# 9. Adjustments List
status, data = req("GET", "/api/adjustments/list?company_id=1", headers=h)
print(f"9. Adjustments List: {status} - count={len(data) if isinstance(data,list) else 'N/A'}")

# 10. Mapping Templates
status, data = req("GET", "/api/mapping/templates?company_id=1", headers=h)
print(f"10. Mapping Templates: {status} - count={len(data) if isinstance(data,list) else 'N/A'}")

# 11. Validation Run
status, data = req("GET", "/api/validation/run?company_id=1", headers=h)
print(f"11. Validation Run: {status} - keys={list(data.keys()) if isinstance(data,dict) else 'N/A'}")

# 12. Validation Dashboard
status, data = req("GET", "/api/validation/dashboard?company_id=1", headers=h)
print(f"12. Validation Dashboard: {status} - keys={list(data.keys()) if isinstance(data,dict) else 'N/A'}")

# 13. Disclosures
status, data = req("GET", "/api/disclosures/checklists?company_id=1", headers=h)
print(f"13. Disclosures: {status} - count={len(data) if isinstance(data,list) else 'N/A'}")

# 14. Documents
status, data = req("GET", "/api/documents/list?company_id=1", headers=h)
print(f"14. Documents: {status} - count={len(data) if isinstance(data,list) else 'N/A'}")

# 15. Search
status, data = req("GET", "/api/search/global?q=cash&company_id=1", headers=h)
print(f"15. Search: {status} - keys={list(data.keys()) if isinstance(data,dict) else 'N/A'}")

# 16. Period Locks
status, data = req("GET", "/api/trial-balance/period-locks/list?company_id=1", headers=h)
print(f"16. Period Locks: {status} - count={len(data) if isinstance(data,list) else 'N/A'}")

print("\n=== ALL TESTS COMPLETE ===")
