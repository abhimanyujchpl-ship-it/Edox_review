import httpx, time
t0 = time.time()
try:
    r = httpx.post('http://localhost:9000',
        content=b'<ENVELOPE><HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Function</TYPE><FUNCTIONNAME>$$List</FUNCTIONNAME></HEADER><BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES></DESC></BODY></ENVELOPE>',
        headers={'Content-Type': 'application/xml'}, timeout=15)
    print(f'Tally OK: {time.time()-t0:.1f}s, {len(r.text)} bytes')
except Exception as e:
    print(f'Tally FAIL: {time.time()-t0:.1f}s - {e}')
