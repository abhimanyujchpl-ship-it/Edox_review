"""Quick inline test - one endpoint at a time."""
import urllib.request
import urllib.error
import json
import sys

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
        resp = urllib.request.urlopen(r, timeout=15)
        raw = resp.read().decode()
        return resp.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as e:
        bd = e.read()
        try:
            return e.code, json.loads(bd.decode())
        except Exception:
            return e.code, bd.decode() if bd else str(e)
    except Exception as e:
        return 0, str(e)

# Login
status, data = req("POST", "/api/auth/login", {"username": "admin", "password": "Admin@123"})
if status != 200:
    print(f"Login failed: {status} {data}")
    sys.exit(1)
token = data["access_token"]
h = {"Authorization": "Bearer " + token, "X-Workspace-Id": "1", "X-Company-Id": "1"}
print("Login OK")

test = sys.argv[1] if len(sys.argv) > 1 else "all"

if test in ("tb", "all"):
    s, d = req("GET", "/api/trial-balance/list?company_id=1", headers=h)
    print(f"TB List: {s} - count={len(d) if isinstance(d,list) else d}")

if test in ("sched", "all"):
    s, d = req("GET", "/api/schedules/generate?company_id=1", headers=h)
    if isinstance(d, dict) and "error" not in d:
        for k,v in d.items():
            print(f"  Schedule {k}: rows={len(v.get('rows',[]))}")
    else:
        print(f"Schedules: {s} => {d}")

if test in ("analytics", "all"):
    for ep in ["kpis", "trends", "variance", "insights"]:
        s, d = req("GET", f"/api/analytics/{ep}?company_id=1", headers=h)
        print(f"Analytics/{ep}: {s}")

if test in ("adj", "all"):
    s, d = req("GET", "/api/adjustments/list?company_id=1", headers=h)
    print(f"Adjustments: {s} - count={len(d) if isinstance(d,list) else d}")

if test in ("map", "all"):
    s, d = req("GET", "/api/mapping/templates?company_id=1", headers=h)
    print(f"Mapping: {s} - count={len(d) if isinstance(d,list) else d}")

if test in ("val", "all"):
    s, d = req("GET", "/api/validation/run?company_id=1", headers=h)
    print(f"Validation: {s} - keys={list(d.keys()) if isinstance(d,dict) else d}")

if test in ("disc", "all"):
    s, d = req("GET", "/api/disclosures/checklists?company_id=1", headers=h)
    print(f"Disclosures: {s} - count={len(d) if isinstance(d,list) else d}")

if test in ("doc", "all"):
    s, d = req("GET", "/api/documents/list?company_id=1", headers=h)
    print(f"Documents: {s} - count={len(d) if isinstance(d,list) else d}")

if test in ("search", "all"):
    s, d = req("GET", "/api/search/global?q=cash&company_id=1", headers=h)
    print(f"Search: {s} - keys={list(d.keys()) if isinstance(d,dict) else d}")

print("DONE")
