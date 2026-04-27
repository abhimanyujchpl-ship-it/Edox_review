import os
import time
import socket
import threading
import queue
import sys
import json
import html
import webbrowser
import traceback
from datetime import date, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse
import httpx
from lxml import etree

try:
    import tkinter as tk
except Exception:
    tk = None

try:
    import customtkinter as ctk
except Exception:
    ctk = None

try:
    import pystray
    from PIL import Image, ImageDraw, ImageFont
except Exception:
    pystray = None
    Image = None

BACKEND_BASE_URL = os.getenv("BACKEND_BASE_URL", "http://127.0.0.1:8014/api").rstrip("/")
TALLY_HOST = os.getenv("TALLY_HOST", "localhost")
TALLY_PORT = int(os.getenv("TALLY_PORT", "9000"))
AGENT_ID = os.getenv("AGENT_ID", f"{socket.gethostname()}-collector")
AGENT_TOKEN = os.getenv("AGENT_SHARED_TOKEN", "change-me-agent-token")
CHUNK_DAYS = int(os.getenv("COLLECTOR_CHUNK_DAYS", "1"))
TALLY_FETCH_TIMEOUT_SEC = int(os.getenv("COLLECTOR_TALLY_TIMEOUT_SEC", "900"))
BACKEND_PUSH_TIMEOUT_SEC = int(os.getenv("COLLECTOR_PUSH_TIMEOUT_SEC", "900"))
ALLOW_UNFILTERED_FALLBACK = os.getenv("COLLECTOR_ALLOW_UNFILTERED_FALLBACK", "0").strip().lower() in ("1", "true", "yes")

VERSION = "2.0.0"

STATE = {
    "status": "idle",
    "message": "Starting collector...",
    "job_id": None,
    "run_id": None,
    "processed": 0,
    "failed": 0,
    "last_error": None,
    "last_heartbeat": None,
    "company_name": None,
    "date_range": None,
    "chunk_progress": None,
    "tally_connected": False,
    "backend_connected": False,
}
STATE_LOCK = threading.Lock()
LOG_Q = queue.Queue()
LOG_HISTORY = []
STOP_EVENT = threading.Event()
STATUS_SERVER = None
STATUS_SERVER_URL = None
LOG_FILE_PATH = os.path.join(
    os.path.dirname(sys.executable) if getattr(sys, "frozen", False) else os.path.dirname(os.path.abspath(__file__)),
    "collector_runtime.log",
)


def set_state(**kwargs):
    with STATE_LOCK:
        STATE.update(kwargs)


def get_state():
    with STATE_LOCK:
        return dict(STATE)


def log(msg):
    stamp = time.strftime("%H:%M:%S")
    line = f"[{stamp}] {msg}"
    LOG_HISTORY.append(line)
    del LOG_HISTORY[:-500]
    LOG_Q.put(msg)
    print(msg, flush=True)
    try:
        with open(LOG_FILE_PATH, "a", encoding="utf-8") as f:
            f.write(f"[{time.strftime('%Y-%m-%d %H:%M:%S')}] {msg}\n")
    except Exception:
        pass


def _status_payload():
    return {
        "state": get_state(),
        "logs": list(LOG_HISTORY[-200:]),
        "agent_id": AGENT_ID,
        "backend_base_url": BACKEND_BASE_URL,
        "version": VERSION,
    }


def _status_html() -> str:
    payload = _status_payload()
    state = payload["state"]
    logs_html = "\n".join(html.escape(line) for line in payload["logs"]) or "No logs yet."
    tally_dot = "#22c55e" if state.get("tally_connected") else "#ef4444"
    backend_dot = "#22c55e" if state.get("backend_connected") else "#ef4444"
    return f"""<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Tally Collector v{VERSION}</title>
  <style>
    :root {{
      --bg: #f8fafc;
      --card: #ffffff;
      --line: #dbeafe;
      --ink: #0f172a;
      --muted: #64748b;
      --accent: #0f766e;
    }}
    body {{
      margin: 0;
      font-family: "Segoe UI", sans-serif;
      background: radial-gradient(circle at top right, #ccfbf1, transparent 28%), linear-gradient(180deg, #f8fafc, #eff6ff);
      color: var(--ink);
    }}
    .wrap {{ max-width: 1100px; margin: 24px auto; padding: 0 20px 32px; }}
    .hero, .card {{
      background: var(--card);
      border: 1px solid var(--line);
      border-radius: 20px;
      box-shadow: 0 18px 50px rgba(15, 23, 42, 0.08);
    }}
    .hero {{ padding: 24px; margin-bottom: 18px; }}
    .hero h1 {{ margin: 10px 0 8px; font-size: 32px; }}
    .hero p {{ margin: 0; color: var(--muted); }}
    .badge {{
      display: inline-block;
      padding: 8px 14px;
      border-radius: 999px;
      background: #ccfbf1;
      color: var(--accent);
      font-weight: 700;
    }}
    .conn-dots {{ display: flex; gap: 16px; margin-top: 8px; }}
    .conn-dot {{ display: flex; align-items: center; gap: 6px; font-size: 13px; }}
    .conn-dot .dot {{ width: 10px; height: 10px; border-radius: 50%; }}
    .grid {{
      display: grid;
      grid-template-columns: repeat(auto-fit, minmax(180px, 1fr));
      gap: 14px;
      margin-bottom: 18px;
    }}
    .card {{ padding: 18px; }}
    .label {{
      font-size: 12px;
      color: var(--muted);
      text-transform: uppercase;
      letter-spacing: 0.08em;
      margin-bottom: 6px;
    }}
    .value {{ font-size: 28px; font-weight: 700; }}
    .message {{ font-size: 18px; font-weight: 600; margin-top: 6px; }}
    .row {{ display: grid; grid-template-columns: 2fr 1fr; gap: 18px; }}
    .logs {{
      white-space: pre-wrap;
      font-family: Consolas, monospace;
      background: #f8fafc;
      border-radius: 14px;
      border: 1px solid #e2e8f0;
      padding: 14px;
      min-height: 280px;
      max-height: 520px;
      overflow: auto;
    }}
    @media (max-width: 860px) {{ .row {{ grid-template-columns: 1fr; }} }}
  </style>
</head>
<body>
  <div class="wrap">
    <section class="hero">
      <span class="badge">{html.escape((state.get("status") or "idle").upper())}</span>
      <h1>Tally Collector</h1>
      <p>Agent: {html.escape(payload["agent_id"])} | Backend: {html.escape(payload["backend_base_url"])} | v{VERSION}</p>
      <div class="conn-dots">
        <div class="conn-dot"><span class="dot" style="background:{tally_dot}"></span> Tally</div>
        <div class="conn-dot"><span class="dot" style="background:{backend_dot}"></span> Backend</div>
      </div>
      <div class="message">{html.escape(state.get("message") or "-")}</div>
    </section>
    <section class="grid">
      <div class="card"><div class="label">Company</div><div class="value" style="font-size:16px">{html.escape(str(state.get("company_name") or "-"))}</div></div>
      <div class="card"><div class="label">Date Range</div><div class="value" style="font-size:16px">{html.escape(str(state.get("date_range") or "-"))}</div></div>
      <div class="card"><div class="label">Processed</div><div class="value">{html.escape(f"{state.get('processed', 0):,}")}</div></div>
      <div class="card"><div class="label">Failed</div><div class="value">{html.escape(f"{state.get('failed', 0):,}")}</div></div>
      <div class="card"><div class="label">Heartbeat</div><div class="value">{html.escape(state.get("last_heartbeat") or "-")}</div></div>
    </section>
    <section class="row">
      <div class="card">
        <div class="label">Live Logs</div>
        <div class="logs">{logs_html}</div>
      </div>
      <div class="card">
        <div class="label">Info</div>
        <div style="font-size:14px;color:#64748b;line-height:1.7;">
          <p><b>Job ID:</b> {html.escape(str(state.get("job_id") or "-"))}</p>
          <p><b>Run ID:</b> {html.escape(str(state.get("run_id") or "-"))}</p>
          <p><b>Progress:</b> {html.escape(str(state.get("chunk_progress") or "-"))}</p>
          <p><b>Last Error:</b> {html.escape(str(state.get("last_error") or "None"))}</p>
        </div>
      </div>
    </section>
  </div>
  <script>setTimeout(() => window.location.reload(), 3000);</script>
</body>
</html>"""


class _StatusHandler(BaseHTTPRequestHandler):
    def do_GET(self):
        parsed = urlparse(self.path)
        if parsed.path == "/api/status":
            data = json.dumps(_status_payload()).encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Content-Length", str(len(data)))
            self.end_headers()
            self.wfile.write(data)
            return
        if parsed.path in ("/", "/index.html"):
            page = _status_html().encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(page)))
            self.end_headers()
            self.wfile.write(page)
            return
        self.send_response(404)
        self.end_headers()

    def log_message(self, format, *args):
        return


def launch_status_server():
    global STATUS_SERVER, STATUS_SERVER_URL
    if STATUS_SERVER is not None:
        return STATUS_SERVER_URL
    for port in range(28761, 28781):
        try:
            server = ThreadingHTTPServer(("127.0.0.1", port), _StatusHandler)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            STATUS_SERVER = server
            STATUS_SERVER_URL = f"http://127.0.0.1:{port}/"
            log(f"Status page ready at {STATUS_SERVER_URL}")
            return STATUS_SERVER_URL
        except OSError:
            continue
    return None


def _configure_tcl_tk():
    candidates = []
    if getattr(sys, "frozen", False):
        meipass = getattr(sys, "_MEIPASS", "")
        if meipass:
            candidates.append((os.path.join(meipass, "tcl8.6"), os.path.join(meipass, "tk8.6")))
            candidates.append((os.path.join(meipass, "tcl", "tcl8.6"), os.path.join(meipass, "tcl", "tk8.6")))

    base_prefix = getattr(sys, "base_prefix", sys.prefix)
    candidates.append((os.path.join(base_prefix, "tcl", "tcl8.6"), os.path.join(base_prefix, "tcl", "tk8.6")))
    exe_dir = os.path.dirname(sys.executable)
    candidates.append((os.path.join(exe_dir, "tcl", "tcl8.6"), os.path.join(exe_dir, "tcl", "tk8.6")))

    for tcl_dir, tk_dir in candidates:
        if os.path.isfile(os.path.join(tcl_dir, "init.tcl")) and os.path.isfile(os.path.join(tk_dir, "tk.tcl")):
            os.environ["TCL_LIBRARY"] = tcl_dir
            os.environ["TK_LIBRARY"] = tk_dir
            return tcl_dir, tk_dir
    return None, None


def _text(el, tag, default=""):
    ch = el.find(tag)
    if ch is not None and ch.text:
        return ch.text.strip()
    return default


def _headers():
    return {"x-agent-token": AGENT_TOKEN}


def _fmt_tally_date(d):
    return d.strftime("%Y%m%d")


def check_tally_connection():
    """Quick ping to Tally to verify it's reachable."""
    try:
        xml = (
            '<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST>'
            '<TYPE>Collection</TYPE><ID>CL</ID></HEADER>'
            '<BODY><DESC><TDL><TDLMESSAGE>'
            '<COLLECTION NAME="CL"><TYPE>Company</TYPE><FETCH>NAME</FETCH></COLLECTION>'
            '</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>'
        )
        with httpx.Client(timeout=5) as client:
            resp = client.post(
                f"http://{TALLY_HOST}:{TALLY_PORT}",
                content=xml.encode("utf-8"),
                headers={"Content-Type": "application/xml"},
            )
            resp.raise_for_status()
            set_state(tally_connected=True)
            return True
    except Exception:
        set_state(tally_connected=False)
        return False


def check_backend_connection():
    """Quick ping to backend to verify it's reachable."""
    try:
        with httpx.Client(timeout=5) as client:
            resp = client.get(f"{BACKEND_BASE_URL}/companies")
            resp.raise_for_status()
            set_state(backend_connected=True)
            return True
    except Exception:
        set_state(backend_connected=False)
        return False


def connectivity_checker():
    """Background thread that periodically checks Tally and backend connectivity."""
    while not STOP_EVENT.is_set():
        check_tally_connection()
        check_backend_connection()
        STOP_EVENT.wait(15)


def fetch_vouchers_xml(company_name, from_date, to_date, timeout=TALLY_FETCH_TIMEOUT_SEC):
    collection_xml = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VouchersExport</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
  <SVCURRENTCOMPANY>{company_name}</SVCURRENTCOMPANY>
  <SVFROMDATE>{_fmt_tally_date(from_date)}</SVFROMDATE>
  <SVTODATE>{_fmt_tally_date(to_date)}</SVTODATE>
</STATICVARIABLES>
<TDL><TDLMESSAGE>
  <COLLECTION NAME="VouchersExport" ISMODIFY="No">
    <TYPE>Voucher</TYPE>
    <FILTERS>DateRange</FILTERS>
    <FETCH>GUID,DATE,EFFECTIVEDATE,VOUCHERTYPENAME,VOUCHERNUMBER,PARTYLEDGERNAME,PARTYNAME,PARTYMAILINGNAME,PARTYPINCODE,PARTYADDRESSTYPE,PARTYGSTIN,PLACEOFSUPPLY,PLACEOFPARTY,BILLTOPLACE,SHIPTOPLACE,REFERENCE,REFERENCEDATE,NARRATION,ISCANCELLED,ISOPTIONAL,IRN,IRNACKNO,EWAYBILLNUMBER,EWAYBILLNO,VATWAYBILLNO,VATWAYBILLNUMBER,ISEWAYBILLAPPLICABLE,EWAYBILLDATE,EWAYBILLGENDATE,EWAYBILLSTATUS,EWAYBILLSTATUSTEXT,VEHICLENUMBER,GOODSVEHICLENUMBER,VATVEHICLENUMBER,VATVEHICLENO,VEHICLETYPE,TRANSPORTMODE,TRANSPORT,TRANSPORTERNAME,TRANSPORTERID,TRANSPORTERGSTIN,DISTANCE,DISTANCEKM,BUYERNAME,BASICBUYERNAME,CONSIGNEENAME,BASICBUYERADDRESS,BUYERADDRESS,BASICSHIPTOADDRESS,CONSIGNEEADDRESS,MAILINGNAME,ADDRESSTYPE,COUNTRY,GSTREGISTRATIONTYPE,PARTYGSTREGISTRATIONTYPE,ENTEREDBY,ALTEREDBY,DISPATCHFROM,DISPATCHFROMPLACE,DISPATCHFROMLOCATION,DISPATCHFROMNAME,DISPATCHFROMSTATENAME,DISPATCHFROMPINCODE,DISPATCHEDTHROUGH,DISPATCHTHROUGH,DISPATCHDATE,DESTINATION,DISPATCHDESTINATION,DISPATCHDOCNO,DISPATCHDOCUMENTNO,CARRIERNAME,CARRIERNAMEAGENT,AGENTNAME,BILLOFLADINGNO,BILLOFLADINGLRRRNO,LRRRNO,LORRYRECEIPTNO,BILLOFLADINGDATE,LRRRDATE,LORRYRECPTDATE,AIRWAYBILLDATE,PARTBMODE,TRANSPORTMODEPARTB,PARTBDOCNO,PARTBDOCUMENTNO,PARTBDOCDATE,PARTBDOCUMENTDATE,ALLLEDGERENTRIES.LEDGERNAME,ALLLEDGERENTRIES.AMOUNT,ALLLEDGERENTRIES.COSTCENTRENAME,ALLLEDGERENTRIES.BILLALLOCATIONS.NAME,ALLLEDGERENTRIES.BILLALLOCATIONS.BILLTYPE,ALLLEDGERENTRIES.BILLALLOCATIONS.BILLCREDITPERIOD,ALLLEDGERENTRIES.BILLALLOCATIONS.BILLDUEDATE,ALLLEDGERENTRIES.BILLALLOCATIONS.AMOUNT,LEDGERENTRIES.LEDGERNAME,LEDGERENTRIES.AMOUNT,LEDGERENTRIES.COSTCENTRENAME,LEDGERENTRIES.BILLALLOCATIONS.NAME,LEDGERENTRIES.BILLALLOCATIONS.BILLTYPE,LEDGERENTRIES.BILLALLOCATIONS.BILLCREDITPERIOD,LEDGERENTRIES.BILLALLOCATIONS.BILLDUEDATE,LEDGERENTRIES.BILLALLOCATIONS.AMOUNT,ALLINVENTORYENTRIES.STOCKITEMNAME,ALLINVENTORYENTRIES.ACTUALQTY,ALLINVENTORYENTRIES.BILLEDQTY,ALLINVENTORYENTRIES.RATE,ALLINVENTORYENTRIES.AMOUNT,ALLINVENTORYENTRIES.HSNCODE,ALLINVENTORYENTRIES.DISCOUNT,ALLINVENTORYENTRIES.GODOWNNAME,ALLINVENTORYENTRIES.DESTINATIONGODOWNNAME,ALLINVENTORYENTRIES.BATCHNAME,ALLINVENTORYENTRIES.BASICBATCHNAME,ALLINVENTORYENTRIES.TRACKINGNUMBER,ALLINVENTORYENTRIES.BATCHALLOCATIONS.BATCHNAME,ALLINVENTORYENTRIES.BATCHALLOCATIONS.GODOWNNAME,ALLINVENTORYENTRIES.BATCHALLOCATIONS.DESTINATIONGODOWNNAME,ALLINVENTORYENTRIES.BATCHALLOCATIONS.ACTUALQTY,ALLINVENTORYENTRIES.BATCHALLOCATIONS.BILLEDQTY,ALLINVENTORYENTRIES.BATCHALLOCATIONS.RATE,ALLINVENTORYENTRIES.BATCHALLOCATIONS.AMOUNT,ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.LEDGERNAME,ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.AMOUNT,INVENTORYENTRIES.STOCKITEMNAME,INVENTORYENTRIES.ACTUALQTY,INVENTORYENTRIES.BILLEDQTY,INVENTORYENTRIES.RATE,INVENTORYENTRIES.AMOUNT,INVENTORYENTRIES.HSNCODE,INVENTORYENTRIES.DISCOUNT,INVENTORYENTRIES.GODOWNNAME,INVENTORYENTRIES.DESTINATIONGODOWNNAME,INVENTORYENTRIES.BATCHNAME,INVENTORYENTRIES.BASICBATCHNAME,INVENTORYENTRIES.TRACKINGNUMBER,INVENTORYENTRIES.BATCHALLOCATIONS.BATCHNAME,INVENTORYENTRIES.BATCHALLOCATIONS.GODOWNNAME,INVENTORYENTRIES.BATCHALLOCATIONS.DESTINATIONGODOWNNAME,INVENTORYENTRIES.BATCHALLOCATIONS.ACTUALQTY,INVENTORYENTRIES.BATCHALLOCATIONS.BILLEDQTY,INVENTORYENTRIES.BATCHALLOCATIONS.RATE,INVENTORYENTRIES.BATCHALLOCATIONS.AMOUNT,INVENTORYENTRIES.ACCOUNTINGALLOCATIONS.LEDGERNAME,INVENTORYENTRIES.ACCOUNTINGALLOCATIONS.AMOUNT,INVENTORYENTRIESIN.STOCKITEMNAME,INVENTORYENTRIESIN.ACTUALQTY,INVENTORYENTRIESIN.BILLEDQTY,INVENTORYENTRIESIN.RATE,INVENTORYENTRIESIN.AMOUNT,INVENTORYENTRIESIN.GODOWNNAME,INVENTORYENTRIESIN.DESTINATIONGODOWNNAME,INVENTORYENTRIESIN.BATCHNAME,INVENTORYENTRIESIN.BASICBATCHNAME,INVENTORYENTRIESIN.TRACKINGNUMBER,INVENTORYENTRIESIN.BATCHALLOCATIONS.BATCHNAME,INVENTORYENTRIESIN.BATCHALLOCATIONS.GODOWNNAME,INVENTORYENTRIESIN.BATCHALLOCATIONS.DESTINATIONGODOWNNAME,INVENTORYENTRIESIN.BATCHALLOCATIONS.ACTUALQTY,INVENTORYENTRIESIN.BATCHALLOCATIONS.BILLEDQTY,INVENTORYENTRIESIN.BATCHALLOCATIONS.RATE,INVENTORYENTRIESIN.BATCHALLOCATIONS.AMOUNT,INVENTORYENTRIESIN.ACCOUNTINGALLOCATIONS.LEDGERNAME,INVENTORYENTRIESIN.ACCOUNTINGALLOCATIONS.AMOUNT,INVENTORYENTRIESOUT.STOCKITEMNAME,INVENTORYENTRIESOUT.ACTUALQTY,INVENTORYENTRIESOUT.BILLEDQTY,INVENTORYENTRIESOUT.RATE,INVENTORYENTRIESOUT.AMOUNT,INVENTORYENTRIESOUT.GODOWNNAME,INVENTORYENTRIESOUT.DESTINATIONGODOWNNAME,INVENTORYENTRIESOUT.BATCHNAME,INVENTORYENTRIESOUT.BASICBATCHNAME,INVENTORYENTRIESOUT.TRACKINGNUMBER,INVENTORYENTRIESOUT.BATCHALLOCATIONS.BATCHNAME,INVENTORYENTRIESOUT.BATCHALLOCATIONS.GODOWNNAME,INVENTORYENTRIESOUT.BATCHALLOCATIONS.DESTINATIONGODOWNNAME,INVENTORYENTRIESOUT.BATCHALLOCATIONS.ACTUALQTY,INVENTORYENTRIESOUT.BATCHALLOCATIONS.BILLEDQTY,INVENTORYENTRIESOUT.BATCHALLOCATIONS.RATE,INVENTORYENTRIESOUT.BATCHALLOCATIONS.AMOUNT,INVENTORYENTRIESOUT.ACCOUNTINGALLOCATIONS.LEDGERNAME,INVENTORYENTRIESOUT.ACCOUNTINGALLOCATIONS.AMOUNT</FETCH>
  </COLLECTION>
  <SYSTEM TYPE="Formulae" NAME="DateRange">$$ISBETWEEN:$DATE:##SVFROMDATE:##SVTODATE</SYSTEM>
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""
    legacy_xml = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Data</TYPE><ID>Voucher Register</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
  <SVCURRENTCOMPANY>{company_name}</SVCURRENTCOMPANY>
  <SVFROMDATE>{_fmt_tally_date(from_date)}</SVFROMDATE>
  <SVTODATE>{_fmt_tally_date(to_date)}</SVTODATE>
</STATICVARIABLES>
</DESC></BODY></ENVELOPE>"""

    with httpx.Client(timeout=timeout) as client:
        resp = client.post(
            f"http://{TALLY_HOST}:{TALLY_PORT}",
            content=collection_xml.encode("utf-8"),
            headers={"Content-Type": "application/xml"},
        )
        resp.raise_for_status()
        filtered = resp.text
        if estimate_voucher_count(filtered) > 0:
            return filtered

        log("Collection export returned 0 vouchers; retrying with Voucher Register")
        resp2 = client.post(
            f"http://{TALLY_HOST}:{TALLY_PORT}",
            content=legacy_xml.encode("utf-8"),
            headers={"Content-Type": "application/xml"},
        )
        resp2.raise_for_status()
        legacy = resp2.text
        if estimate_voucher_count(legacy) > 0:
            return legacy

        if not ALLOW_UNFILTERED_FALLBACK:
            return legacy

        log("Voucher Register also returned 0 vouchers; retrying unfiltered fallback (enabled)")
        fallback_xml = collection_xml.replace("<FILTERS>DateRange</FILTERS>", "").replace(
            '<SYSTEM TYPE="Formulae" NAME="DateRange">$$ISBETWEEN:$DATE:##SVFROMDATE:##SVTODATE</SYSTEM>',
            "",
        )
        resp3 = client.post(
            f"http://{TALLY_HOST}:{TALLY_PORT}",
            content=fallback_xml.encode("utf-8"),
            headers={"Content-Type": "application/xml"},
        )
        resp3.raise_for_status()
        return resp3.text


def estimate_voucher_count(raw_xml):
    parser = etree.XMLParser(recover=True, huge_tree=True, resolve_entities=False, no_network=True)
    try:
        root = etree.fromstring(raw_xml.encode("utf-8", errors="ignore"), parser=parser)
    except Exception:
        return 0
    count = 0
    for v in root.iter("VOUCHER"):
        if any([_text(v, "VOUCHERNUMBER"), _text(v, "VOUCHERTYPENAME"), _text(v, "DATE"), _text(v, "GUID")]):
            count += 1
    return count


def iter_date_chunks(d_from, d_to, chunk_days=CHUNK_DAYS):
    cur = d_from
    while cur <= d_to:
        end = min(d_to, cur + timedelta(days=chunk_days - 1))
        yield cur, end
        cur = end + timedelta(days=1)


def backend_request(method, path, timeout=60, **kwargs):
    headers = kwargs.pop("headers", {})
    headers.update(_headers())
    with httpx.Client(timeout=timeout) as client:
        resp = client.request(method, f"{BACKEND_BASE_URL}{path}", headers=headers, **kwargs)
        resp.raise_for_status()
        if resp.text:
            return resp.json()
        return {}


def pull_job():
    return backend_request("GET", "/sync/agent/job", params={"agent_id": AGENT_ID})


def send_heartbeat(job_id):
    backend_request("POST", f"/sync/agent/job/{job_id}/heartbeat")
    set_state(last_heartbeat=time.strftime("%H:%M:%S"))


def push_batch(job_id, vouchers):
    return backend_request("POST", f"/sync/agent/job/{job_id}/batch", json={"vouchers": vouchers})


def push_xml_batch(job_id, raw_xml):
    return backend_request(
        "POST",
        f"/sync/agent/job/{job_id}/xml-batch",
        timeout=BACKEND_PUSH_TIMEOUT_SEC,
        json={"xml_text": raw_xml},
    )


def complete(job_id):
    backend_request("POST", f"/sync/agent/job/{job_id}/complete")


def fail(job_id, msg):
    backend_request("POST", f"/sync/agent/job/{job_id}/fail", data={"error_summary": msg[:1000]})


def get_company_name(company_id):
    with httpx.Client(timeout=30) as client:
        r = client.get(f"{BACKEND_BASE_URL}/companies")
        r.raise_for_status()
        arr = r.json() or []
    for c in arr:
        if c.get("id") == company_id:
            return c.get("tally_company_name") or c.get("display_name")
    return None


def run_once():
    job = pull_job()
    if not job:
        set_state(status="idle", message="Waiting for job...", job_id=None, run_id=None,
                  company_name=None, date_range=None, chunk_progress=None)
        return False
    job_id = job["id"]
    set_state(status="running", job_id=job_id, run_id=job.get("sync_run_id"),
              message=f"Picked job #{job_id}")
    log(f"Picked job #{job_id}")
    try:
        send_heartbeat(job_id)
        company_name = get_company_name(job["company_id"])
        if not company_name:
            raise RuntimeError("Company name not found in backend")

        set_state(company_name=company_name)
        log(f"Company: {company_name}")

        d_from = date.fromisoformat(job["date_from"]) if job.get("date_from") else date(2000, 1, 1)
        d_to = date.fromisoformat(job["date_to"]) if job.get("date_to") else date.today()
        if d_to < d_from:
            d_from, d_to = d_to, d_from

        date_range_str = f"{d_from.strftime('%d %b %Y')} - {d_to.strftime('%d %b %Y')}"
        set_state(date_range=date_range_str)
        log(f"Date range: {date_range_str}")

        processed = 0
        failed = 0
        chunks = list(iter_date_chunks(d_from, d_to, chunk_days=CHUNK_DAYS))
        total_chunks = max(1, len(chunks))

        for idx, (chunk_from, chunk_to) in enumerate(chunks, start=1):
            for attempt in range(1, 4):
                try:
                    progress_str = f"{idx}/{total_chunks}"
                    set_state(
                        chunk_progress=progress_str,
                        message=f"Fetching Tally: chunk {progress_str} ({chunk_from} to {chunk_to}) attempt {attempt}/3",
                    )
                    log(f"Fetching chunk {progress_str}: {chunk_from} to {chunk_to} (attempt {attempt})")
                    send_heartbeat(job_id)
                    raw = fetch_vouchers_xml(company_name, chunk_from, chunk_to)
                    approx = estimate_voucher_count(raw)
                    set_state(message=f"Pushing chunk {progress_str} ({approx:,} vouchers) attempt {attempt}/3")
                    log(f"Pushing chunk {progress_str}: ~{approx:,} vouchers")
                    resp = push_xml_batch(job_id, raw)
                    processed = resp.get("total_processed", processed)
                    failed = resp.get("total_failed", failed)
                    set_state(
                        processed=processed,
                        failed=failed,
                        message=f"Uploaded {processed:,} vouchers (chunk {progress_str})",
                    )
                    log(f"Chunk {progress_str} done: {processed:,} total processed")
                    send_heartbeat(job_id)
                    break
                except httpx.TimeoutException:
                    if attempt >= 3:
                        raise RuntimeError(
                            f"Timed out while processing chunk {idx}/{total_chunks} "
                            f"({chunk_from} to {chunk_to}) after 3 attempts"
                        )
                    log(f"Timeout on chunk {idx}, retrying...")
                    time.sleep(2)

        complete(job_id)
        log(f"Job #{job_id} completed: {processed:,} vouchers")
        set_state(
            status="idle",
            message=f"Job #{job_id} completed ({processed:,} vouchers)",
            job_id=None,
            chunk_progress=None,
        )
    except Exception as e:
        err = str(e)
        log(f"Job #{job_id} failed: {err}")
        set_state(status="error", last_error=err, message=f"Job #{job_id} failed: {err}")
        try:
            fail(job_id, err)
        except Exception as e2:
            log(f"Failed to report job failure: {e2}")

    return True


def worker_loop():
    log(f"Collector v{VERSION} started as {AGENT_ID}")
    log(f"Backend: {BACKEND_BASE_URL}")
    log(f"Tally: {TALLY_HOST}:{TALLY_PORT}")

    # Initial connectivity check
    if check_tally_connection():
        log("Tally connection: OK")
    else:
        log("Tally connection: FAILED (will retry)")
    if check_backend_connection():
        log("Backend connection: OK")
    else:
        log("Backend connection: FAILED (will retry)")

    try:
        backend_request("POST", "/sync/agent/register", data={"agent_id": AGENT_ID, "version": VERSION})
        log("Agent registered with backend")
    except Exception as e:
        set_state(status="error", message=f"Agent registration failed: {e}", last_error=str(e))
        log(f"Agent registration failed: {e}")

    while not STOP_EVENT.is_set():
        worked = run_once()
        STOP_EVENT.wait(3 if worked else 8)


def create_icon_image():
    if Image is None:
        return None
    img = Image.new("RGBA", (64, 64), color=(15, 23, 42, 255))
    d = ImageDraw.Draw(img)
    # Draw a stylized "T" for Tally
    d.rounded_rectangle((4, 4, 60, 60), radius=12, fill=(30, 64, 175, 255), outline=(96, 165, 250, 255), width=2)
    # Top bar of T
    d.rectangle((14, 14, 50, 24), fill=(255, 255, 255, 255))
    # Vertical bar of T
    d.rectangle((27, 24, 37, 50), fill=(255, 255, 255, 255))
    return img


def launch_tray(root=None):
    if pystray is None:
        return None

    def show_window(icon=None, item=None):
        if root is not None:
            root.after(0, lambda: (root.deiconify(), root.lift(), root.focus_force()))
            return
        if STATUS_SERVER_URL:
            webbrowser.open(STATUS_SERVER_URL)

    def quit_app(icon=None, item=None):
        STOP_EVENT.set()
        if icon:
            icon.stop()
        if root is not None:
            root.after(0, root.destroy)

    menu = pystray.Menu(
        pystray.MenuItem("Show Tally Collector", show_window, default=True),
        pystray.MenuItem("Exit", quit_app),
    )
    icon = pystray.Icon("TallyCollector", create_icon_image(), "Tally Collector", menu)
    th = threading.Thread(target=icon.run, daemon=True)
    th.start()
    return icon


def launch_window():
    if ctk is None:
        return None

    _configure_tcl_tk()

    ctk.set_appearance_mode("light")
    ctk.set_default_color_theme("blue")

    try:
        root = ctk.CTk()
    except Exception as exc:
        log(f"Window startup failed: {exc}")
        set_state(status="error", message=f"Window startup failed: {exc}", last_error=str(exc))
        return None
    root.title(f"Tally Collector v{VERSION}")
    root.geometry("960x680")
    root.minsize(800, 560)

    status_var = tk.StringVar(value="STARTING")
    msg_var = tk.StringVar(value="Initializing collector...")
    job_var = tk.StringVar(value="-")
    run_var = tk.StringVar(value="-")
    proc_var = tk.StringVar(value="0")
    fail_var = tk.StringVar(value="0")
    hb_var = tk.StringVar(value="-")
    company_var = tk.StringVar(value="-")
    daterange_var = tk.StringVar(value="-")
    chunk_var = tk.StringVar(value="-")
    tally_conn_var = tk.StringVar(value="Checking...")
    backend_conn_var = tk.StringVar(value="Checking...")

    # ── Main container ──
    app = ctk.CTkFrame(root, corner_radius=0, fg_color="#f0f4ff")
    app.pack(fill="both", expand=True)
    app.grid_columnconfigure(0, weight=1)
    app.grid_rowconfigure(5, weight=1)

    # ── Header ──
    header = ctk.CTkFrame(app, fg_color="#ffffff", corner_radius=16, border_width=1, border_color="#dbe6ff")
    header.grid(row=0, column=0, padx=16, pady=(16, 8), sticky="ew")
    header.grid_columnconfigure(1, weight=1)

    # Accent bar
    ctk.CTkFrame(header, height=4, fg_color="#3b82f6", corner_radius=8).grid(
        row=0, column=0, columnspan=3, sticky="ew", padx=14, pady=(14, 6)
    )
    ctk.CTkLabel(
        header, text="Tally Collector", font=("Segoe UI Semibold", 24), text_color="#0f172a",
    ).grid(row=1, column=0, padx=16, sticky="w")
    ctk.CTkLabel(
        header, text=f"v{VERSION}  |  Live sync agent for Tally data extraction",
        font=("Segoe UI", 11), text_color="#64748b",
    ).grid(row=2, column=0, padx=16, pady=(0, 4), sticky="w")

    status_badge = ctk.CTkLabel(
        header, textvariable=status_var,
        font=("Segoe UI Semibold", 12), text_color="#0f172a",
        fg_color="#dbeafe", corner_radius=18, width=120, height=32,
    )
    status_badge.grid(row=1, column=2, rowspan=2, padx=16, sticky="e")

    # ── Connection indicators ──
    conn_frame = ctk.CTkFrame(header, fg_color="transparent")
    conn_frame.grid(row=3, column=0, columnspan=3, padx=16, pady=(4, 12), sticky="w")

    tally_dot = ctk.CTkLabel(conn_frame, text="\u25cf", font=("Segoe UI", 14), text_color="#94a3b8", width=16)
    tally_dot.pack(side="left")
    ctk.CTkLabel(conn_frame, text="Tally", font=("Segoe UI", 11), text_color="#64748b").pack(side="left", padx=(2, 4))
    tally_status_lbl = ctk.CTkLabel(conn_frame, textvariable=tally_conn_var, font=("Segoe UI", 11), text_color="#64748b")
    tally_status_lbl.pack(side="left", padx=(0, 16))

    backend_dot = ctk.CTkLabel(conn_frame, text="\u25cf", font=("Segoe UI", 14), text_color="#94a3b8", width=16)
    backend_dot.pack(side="left")
    ctk.CTkLabel(conn_frame, text="Backend", font=("Segoe UI", 11), text_color="#64748b").pack(side="left", padx=(2, 4))
    backend_status_lbl = ctk.CTkLabel(conn_frame, textvariable=backend_conn_var, font=("Segoe UI", 11), text_color="#64748b")
    backend_status_lbl.pack(side="left")

    # ── Job Info Row ──
    info_row = ctk.CTkFrame(app, fg_color="#ffffff", corner_radius=14, border_width=1, border_color="#dbe6ff")
    info_row.grid(row=1, column=0, padx=16, pady=(0, 8), sticky="ew")
    info_row.grid_columnconfigure((0, 1, 2), weight=1)

    for col_idx, (lbl, var) in enumerate([("Company", company_var), ("Date Range", daterange_var), ("Chunk Progress", chunk_var)]):
        f = ctk.CTkFrame(info_row, fg_color="transparent")
        f.grid(row=0, column=col_idx, padx=12, pady=10, sticky="ew")
        ctk.CTkLabel(f, text=lbl, font=("Segoe UI", 10), text_color="#94a3b8").pack(anchor="w")
        ctk.CTkLabel(f, textvariable=var, font=("Segoe UI Semibold", 13), text_color="#0f172a").pack(anchor="w")

    # ── Metrics Cards ──
    metrics = ctk.CTkFrame(app, fg_color="transparent")
    metrics.grid(row=2, column=0, padx=16, pady=(0, 8), sticky="ew")
    for i in range(5):
        metrics.grid_columnconfigure(i, weight=1)

    card_items = [
        ("Job ID", job_var, "#ffffff"),
        ("Run ID", run_var, "#ffffff"),
        ("Processed", proc_var, "#ecfdf5"),
        ("Failed", fail_var, "#fef2f2"),
        ("Heartbeat", hb_var, "#ffffff"),
    ]
    for idx, (title, val_var, fg) in enumerate(card_items):
        card = ctk.CTkFrame(metrics, fg_color=fg, corner_radius=12, border_width=1, border_color="#e2e8f0")
        card.grid(row=0, column=idx, padx=(0 if idx == 0 else 6, 0), sticky="nsew")
        ctk.CTkLabel(card, text=title, font=("Segoe UI", 10), text_color="#94a3b8").pack(anchor="w", padx=10, pady=(8, 0))
        ctk.CTkLabel(card, textvariable=val_var, font=("Segoe UI Semibold", 16), text_color="#0f172a").pack(
            anchor="w", padx=10, pady=(0, 8)
        )

    # ── Activity Banner ──
    activity = ctk.CTkFrame(app, fg_color="#ffffff", corner_radius=12, border_width=1, border_color="#dbe6ff")
    activity.grid(row=3, column=0, padx=16, pady=(0, 8), sticky="ew")
    ctk.CTkLabel(activity, text="Current Activity", font=("Segoe UI Semibold", 11), text_color="#64748b").pack(
        anchor="w", padx=12, pady=(8, 2)
    )
    activity_msg = ctk.CTkLabel(
        activity, textvariable=msg_var, justify="left", wraplength=900,
        text_color="#0f172a", font=("Segoe UI", 12),
    )
    activity_msg.pack(anchor="w", fill="x", padx=12, pady=(0, 8))

    # ── Progress Bar (shown only during running) ──
    progress_frame = ctk.CTkFrame(app, fg_color="transparent", height=6)
    progress_frame.grid(row=4, column=0, padx=16, pady=(0, 4), sticky="ew")
    progress_bar = ctk.CTkProgressBar(progress_frame, height=6, corner_radius=3, fg_color="#e2e8f0", progress_color="#3b82f6")
    progress_bar.pack(fill="x")
    progress_bar.set(0)

    # ── Logs Panel ──
    logs_panel = ctk.CTkFrame(app, fg_color="#ffffff", corner_radius=14, border_width=1, border_color="#dbe6ff")
    logs_panel.grid(row=5, column=0, padx=16, pady=(0, 8), sticky="nsew")
    logs_panel.grid_columnconfigure(0, weight=1)
    logs_panel.grid_rowconfigure(1, weight=1)

    logs_header = ctk.CTkFrame(logs_panel, fg_color="transparent")
    logs_header.grid(row=0, column=0, padx=12, pady=(8, 4), sticky="ew")
    logs_header.grid_columnconfigure(0, weight=1)
    ctk.CTkLabel(logs_header, text="Live Logs", font=("Segoe UI Semibold", 12), text_color="#0f172a").grid(
        row=0, column=0, sticky="w"
    )

    txt = ctk.CTkTextbox(
        logs_panel, fg_color="#f8fafc", text_color="#334155", corner_radius=10,
        border_width=1, border_color="#e2e8f0", font=("Consolas", 11),
    )
    txt.grid(row=1, column=0, padx=12, pady=(0, 10), sticky="nsew")
    txt.configure(state="disabled")

    # ── Action Row ──
    action_row = ctk.CTkFrame(app, fg_color="transparent")
    action_row.grid(row=6, column=0, sticky="ew", padx=16, pady=(0, 12))
    action_row.grid_columnconfigure(0, weight=1)

    agent_label = ctk.CTkLabel(
        action_row, text=f"Agent: {AGENT_ID}  |  Backend: {BACKEND_BASE_URL}",
        font=("Segoe UI", 10), text_color="#94a3b8",
    )
    agent_label.grid(row=0, column=0, sticky="w")

    btn_frame = ctk.CTkFrame(action_row, fg_color="transparent")
    btn_frame.grid(row=0, column=1, sticky="e")

    def exit_app():
        STOP_EVENT.set()
        root.destroy()

    ctk.CTkButton(
        btn_frame, text="Hide to Tray", command=root.withdraw,
        fg_color="#e2e8f0", hover_color="#cbd5e1", text_color="#334155",
        font=("Segoe UI Semibold", 12), corner_radius=10, width=120, height=34,
    ).pack(side="left")
    ctk.CTkButton(
        btn_frame, text="Exit", command=exit_app,
        fg_color="#3b82f6", hover_color="#2563eb", text_color="#ffffff",
        font=("Segoe UI Semibold", 12), corner_radius=10, width=90, height=34,
    ).pack(side="left", padx=(8, 0))

    # ── Status colors ──
    status_colors = {
        "idle": ("#dbeafe", "#1e40af"),
        "running": ("#dcfce7", "#166534"),
        "error": ("#fecaca", "#991b1b"),
    }

    def tick():
        st = get_state()
        status_text = (st.get("status") or "-").upper()
        status_var.set(status_text)
        msg_var.set(st.get("message") or "-")
        job_var.set(str(st.get("job_id") or "-"))
        run_var.set(str(st.get("run_id") or "-"))
        proc_var.set(f"{st.get('processed', 0):,}")
        fail_var.set(f"{st.get('failed', 0):,}")
        hb_var.set(st.get("last_heartbeat") or "-")
        company_var.set(st.get("company_name") or "-")
        daterange_var.set(st.get("date_range") or "-")
        chunk_var.set(st.get("chunk_progress") or "-")

        bg, fg = status_colors.get((st.get("status") or "").lower(), ("#e2e8f0", "#334155"))
        status_badge.configure(fg_color=bg, text_color=fg)

        # Connection dots
        if st.get("tally_connected"):
            tally_dot.configure(text_color="#22c55e")
            tally_conn_var.set("Connected")
        else:
            tally_dot.configure(text_color="#ef4444")
            tally_conn_var.set("Disconnected")

        if st.get("backend_connected"):
            backend_dot.configure(text_color="#22c55e")
            backend_conn_var.set("Connected")
        else:
            backend_dot.configure(text_color="#ef4444")
            backend_conn_var.set("Disconnected")

        # Progress bar
        cp = st.get("chunk_progress")
        if cp and "/" in cp and st.get("status") == "running":
            try:
                cur, tot = cp.split("/")
                progress_bar.set(int(cur) / max(1, int(tot)))
            except Exception:
                progress_bar.set(0)
            progress_frame.grid()
        else:
            progress_bar.set(0)
            if st.get("status") != "running":
                pass  # keep visible to avoid layout jump

        # Drain log queue
        while True:
            try:
                m = LOG_Q.get_nowait()
            except queue.Empty:
                break
            txt.configure(state="normal")
            txt.insert("end", f"[{time.strftime('%H:%M:%S')}] {m}\n")
            txt.see("end")
            txt.configure(state="disabled")

        if not STOP_EVENT.is_set():
            root.after(800, tick)

    def on_close():
        root.withdraw()

    root.protocol("WM_DELETE_WINDOW", on_close)
    root.after(200, tick)
    return root


def main():
    try:
        # Start connectivity checker
        conn_thread = threading.Thread(target=connectivity_checker, daemon=True)
        conn_thread.start()

        worker = threading.Thread(target=worker_loop, daemon=True)
        worker.start()

        root = launch_window()
        if root is None:
            launch_status_server()
        tray = launch_tray(root=root)

        if root is not None:
            root.mainloop()
        else:
            try:
                if STATUS_SERVER_URL:
                    webbrowser.open(STATUS_SERVER_URL)
                while not STOP_EVENT.is_set():
                    time.sleep(1)
            except KeyboardInterrupt:
                STOP_EVENT.set()

        STOP_EVENT.set()
        if STATUS_SERVER is not None:
            try:
                STATUS_SERVER.shutdown()
            except Exception:
                pass
        if tray is not None:
            try:
                tray.stop()
            except Exception:
                pass
    except Exception as ex:
        log(f"Fatal startup error: {ex}")
        try:
            with open(LOG_FILE_PATH, "a", encoding="utf-8") as f:
                f.write(traceback.format_exc() + "\n")
        except Exception:
            pass
        raise


if __name__ == "__main__":
    main()


