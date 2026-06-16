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
    from PIL import Image, ImageDraw
except Exception:
    pystray = None
    Image = None

BACKEND_BASE_URL = os.getenv("BACKEND_BASE_URL", "http://127.0.0.1:8116/api").rstrip("/")
TALLY_HOST = os.getenv("TALLY_HOST", "localhost")
TALLY_PORT = int(os.getenv("TALLY_PORT", "9000"))
AGENT_ID = os.getenv("AGENT_ID", f"{socket.gethostname()}-collector")
AGENT_TOKEN = os.getenv("AGENT_SHARED_TOKEN", "change-me-agent-token")
CHUNK_DAYS = int(os.getenv("COLLECTOR_CHUNK_DAYS", "1"))
TALLY_FETCH_TIMEOUT_SEC = int(os.getenv("COLLECTOR_TALLY_TIMEOUT_SEC", "900"))
BACKEND_PUSH_TIMEOUT_SEC = int(os.getenv("COLLECTOR_PUSH_TIMEOUT_SEC", "900"))
ALLOW_UNFILTERED_FALLBACK = os.getenv("COLLECTOR_ALLOW_UNFILTERED_FALLBACK", "0").strip().lower() in ("1", "true", "yes")

STATE = {
    "status": "idle",
    "message": "Starting collector...",
    "job_id": None,
    "run_id": None,
    "processed": 0,
    "failed": 0,
    "last_error": None,
    "last_heartbeat": None,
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
    }


def _status_html() -> str:
    payload = _status_payload()
    state = payload["state"]
    logs_html = "\n".join(html.escape(line) for line in payload["logs"]) or "No logs yet."
    return f"""<!doctype html>
<html>
<head>
  <meta charset="utf-8" />
  <title>Tally Collector</title>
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
      <p>Agent: {html.escape(payload["agent_id"])} | Backend: {html.escape(payload["backend_base_url"])}</p>
      <div class="message">{html.escape(state.get("message") or "-")}</div>
    </section>
    <section class="grid">
      <div class="card"><div class="label">Job ID</div><div class="value">{html.escape(str(state.get("job_id") or "-"))}</div></div>
      <div class="card"><div class="label">Run ID</div><div class="value">{html.escape(str(state.get("run_id") or "-"))}</div></div>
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
        <div class="label">Fallback View</div>
        <div style="font-size:18px;font-weight:600;">Desktop window unavailable on this PC.</div>
        <p style="color:#64748b;">This page is the tray-openable progress view. It auto-refreshes every 3 seconds and shows the same collector state and logs.</p>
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


def fetch_vouchers_xml(company_name, from_date, to_date, timeout=TALLY_FETCH_TIMEOUT_SEC):
    # Prefer collection export for speed, but fall back to Voucher Register
    # because some Tally installs return zero vouchers from collection mode
    # even when the report export contains the correct day-scoped data.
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
  <COLLECTION NAME=\"VouchersExport\" ISMODIFY=\"No\">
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

        # Last-resort diagnostic path. Disabled by default because it can
        # return unrelated vouchers for every requested day.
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
        set_state(status="idle", message="Waiting for job...", job_id=None, run_id=None)
        return False
    job_id = job["id"]
    set_state(status="running", job_id=job_id, run_id=job.get("sync_run_id"), message=f"Picked job #{job_id}")
    try:
        send_heartbeat(job_id)
        company_name = get_company_name(job["company_id"])
        if not company_name:
            raise RuntimeError("Company name not found in backend")

        d_from = date.fromisoformat(job["date_from"]) if job.get("date_from") else date(2000, 1, 1)
        d_to = date.fromisoformat(job["date_to"]) if job.get("date_to") else date.today()
        if d_to < d_from:
            d_from, d_to = d_to, d_from

        processed = 0
        failed = 0
        chunks = list(iter_date_chunks(d_from, d_to, chunk_days=CHUNK_DAYS))
        total_chunks = max(1, len(chunks))

        for idx, (chunk_from, chunk_to) in enumerate(chunks, start=1):
            for attempt in range(1, 4):
                try:
                    set_state(message=f"Fetching Tally chunk {idx}/{total_chunks}: {chunk_from} to {chunk_to} (try {attempt}/3)")
                    send_heartbeat(job_id)
                    raw = fetch_vouchers_xml(company_name, chunk_from, chunk_to)
                    approx = estimate_voucher_count(raw)
                    set_state(message=f"Pushing chunk {idx}/{total_chunks} (approx {approx:,} vouchers, try {attempt}/3)")
                    resp = push_xml_batch(job_id, raw)
                    processed = resp.get("total_processed", processed)
                    failed = resp.get("total_failed", failed)
                    set_state(
                        processed=processed,
                        failed=failed,
                        message=f"Uploaded {processed:,} vouchers (chunk {idx}/{total_chunks})",
                    )
                    send_heartbeat(job_id)
                    break
                except httpx.TimeoutException:
                    if attempt >= 3:
                        raise RuntimeError(
                            f"Timed out while processing chunk {idx}/{total_chunks} "
                            f"({chunk_from} to {chunk_to}) after 3 attempts"
                        )
                    time.sleep(2)

        complete(job_id)
        set_state(
            status="idle",
            message=f"Job #{job_id} completed ({processed:,} vouchers)",
            job_id=None,
        )
    except Exception as e:
        err = str(e)
        set_state(status="error", last_error=err, message=f"Job #{job_id} failed: {err}")
        try:
            fail(job_id, err)
        except Exception as e2:
            log(f"Failed to report job failure: {e2}")

    return True


def worker_loop():
    log(f"Collector started as {AGENT_ID}")
    try:
        backend_request("POST", "/sync/agent/register", data={"agent_id": AGENT_ID, "version": "1.1"})
    except Exception as e:
        set_state(status="error", message=f"Agent registration failed: {e}", last_error=str(e))
    while not STOP_EVENT.is_set():
        worked = run_once()
        STOP_EVENT.wait(3 if worked else 8)


def create_icon_image():
    if Image is None:
        return None
    img = Image.new("RGB", (64, 64), color=(15, 23, 42))
    d = ImageDraw.Draw(img)
    d.rectangle((8, 8, 56, 56), outline=(59, 130, 246), width=4)
    d.rectangle((18, 22, 46, 42), fill=(59, 130, 246))
    return img


def launch_tray(root=None):
    if pystray is None:
        return None

    def show_window(icon=None, item=None):
        if root is not None:
            root.after(0, lambda: (root.deiconify(), root.lift()))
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
        pystray.MenuItem("Show Progress", show_window, default=True),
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
    root.title("Tally Collector")
    root.geometry("900x600")
    root.minsize(760, 500)

    status_var = tk.StringVar(value="STARTING")
    msg_var = tk.StringVar(value="Waiting for collector activity...")
    job_var = tk.StringVar(value="-")
    run_var = tk.StringVar(value="-")
    proc_var = tk.StringVar(value="0")
    fail_var = tk.StringVar(value="0")
    hb_var = tk.StringVar(value="-")

    app = ctk.CTkFrame(root, corner_radius=0, fg_color="#ebf2ff")
    app.pack(fill="both", expand=True)
    app.grid_columnconfigure(0, weight=1)
    app.grid_rowconfigure(3, weight=1)

    header = ctk.CTkFrame(app, fg_color="#ffffff", corner_radius=16, border_width=1, border_color="#dbe6ff")
    header.grid(row=0, column=0, padx=20, pady=(20, 10), sticky="ew")
    header.grid_columnconfigure(0, weight=1)

    ctk.CTkFrame(header, height=4, fg_color="#3b82f6", corner_radius=8).grid(
        row=0, column=0, columnspan=2, sticky="ew", padx=14, pady=(14, 8)
    )
    ctk.CTkLabel(
        header,
        text="Tally Collector",
        font=("Bahnschrift SemiBold", 26),
        text_color="#000000",
    ).grid(row=1, column=0, padx=16, sticky="w")
    ctk.CTkLabel(
        header,
        text="Live sync agent for voucher upload and progress tracking",
        font=("Segoe UI", 12),
        text_color="#000000",
    ).grid(row=2, column=0, padx=16, pady=(0, 14), sticky="w")

    status_badge = ctk.CTkLabel(
        header,
        textvariable=status_var,
        font=("Bahnschrift SemiBold", 13),
        text_color="#000000",
        fg_color="#dbeafe",
        corner_radius=18,
        width=140,
        height=36,
    )
    status_badge.grid(row=1, column=1, rowspan=2, padx=16, sticky="e")

    metrics = ctk.CTkFrame(app, fg_color="transparent")
    metrics.grid(row=1, column=0, padx=20, pady=(0, 10), sticky="ew")
    for i in range(5):
        metrics.grid_columnconfigure(i, weight=1)

    card_items = [
        ("Job ID", job_var),
        ("Run ID", run_var),
        ("Processed", proc_var),
        ("Failed", fail_var),
        ("Heartbeat", hb_var),
    ]
    for idx, (title, val_var) in enumerate(card_items):
        fg = "#e0f2fe" if title == "Processed" else "#ffe4e6" if title == "Failed" else "#ffffff"
        card = ctk.CTkFrame(metrics, fg_color=fg, corner_radius=14, border_width=1, border_color="#dbe6ff")
        card.grid(row=0, column=idx, padx=(0 if idx == 0 else 8, 0), sticky="nsew")
        ctk.CTkLabel(card, text=title, font=("Segoe UI", 12), text_color="#000000").pack(anchor="w", padx=12, pady=(10, 2))
        ctk.CTkLabel(card, textvariable=val_var, font=("Bahnschrift SemiBold", 18), text_color="#000000").pack(
            anchor="w", padx=12, pady=(0, 10)
        )

    message_panel = ctk.CTkFrame(app, fg_color="#ffffff", corner_radius=14, border_width=1, border_color="#dbe6ff")
    message_panel.grid(row=2, column=0, padx=20, pady=(0, 10), sticky="ew")
    ctk.CTkLabel(message_panel, text="Current Activity", font=("Segoe UI Semibold", 13), text_color="#000000").pack(
        anchor="w", padx=12, pady=(10, 4)
    )
    ctk.CTkLabel(
        message_panel,
        textvariable=msg_var,
        justify="left",
        wraplength=820,
        text_color="#000000",
        font=("Segoe UI", 12),
    ).pack(anchor="w", fill="x", padx=12, pady=(0, 10))

    logs_panel = ctk.CTkFrame(app, fg_color="#ffffff", corner_radius=14, border_width=1, border_color="#dbe6ff")
    logs_panel.grid(row=3, column=0, padx=20, pady=(0, 10), sticky="nsew")
    logs_panel.grid_columnconfigure(0, weight=1)
    logs_panel.grid_rowconfigure(1, weight=1)
    ctk.CTkLabel(logs_panel, text="Live Logs", font=("Segoe UI Semibold", 13), text_color="#000000").grid(
        row=0, column=0, padx=12, pady=(10, 4), sticky="w"
    )

    txt = ctk.CTkTextbox(
        logs_panel,
        fg_color="#f8fafc",
        text_color="#000000",
        corner_radius=10,
        border_width=1,
        border_color="#dbe6ff",
        font=("Consolas", 11),
    )
    txt.grid(row=1, column=0, padx=12, pady=(0, 12), sticky="nsew")
    txt.configure(state="disabled")

    action_row = ctk.CTkFrame(app, fg_color="transparent")
    action_row.grid(row=4, column=0, sticky="e", padx=20, pady=(0, 16))

    def exit_app():
        STOP_EVENT.set()
        root.destroy()

    ctk.CTkButton(
        action_row,
        text="Hide to Tray",
        command=root.withdraw,
        fg_color="#dbeafe",
        hover_color="#bfdbfe",
        text_color="#000000",
        font=("Bahnschrift SemiBold", 12),
        corner_radius=10,
        width=140,
    ).pack(side="left")
    ctk.CTkButton(
        action_row,
        text="Exit",
        command=exit_app,
        fg_color="#93c5fd",
        hover_color="#60a5fa",
        text_color="#000000",
        font=("Bahnschrift SemiBold", 12),
        corner_radius=10,
        width=110,
    ).pack(side="left", padx=(10, 0))

    status_colors = {
        "idle": "#dbeafe",
        "running": "#dcfce7",
        "error": "#fecaca",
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
        badge_bg = status_colors.get((st.get("status") or "").lower(), "#e2e8f0")
        status_badge.configure(fg_color=badge_bg, text_color="#000000")

        while True:
            try:
                m = LOG_Q.get_nowait()
            except queue.Empty:
                break
            txt.configure(state="normal")
            txt.insert("end", m + "\n")
            txt.see("end")
            txt.configure(state="disabled")

        if not STOP_EVENT.is_set():
            root.after(1000, tick)

    def on_close():
        root.withdraw()

    root.protocol("WM_DELETE_WINDOW", on_close)
    root.after(200, tick)
    return root


def main():
    try:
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


