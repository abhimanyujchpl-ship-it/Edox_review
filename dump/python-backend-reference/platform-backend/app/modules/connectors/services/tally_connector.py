"""
Tally XML Connector — Sends XML requests to TallyPrime via HTTP POST
and returns the raw XML response. Handles connection testing, master
data fetching, and voucher fetching.
"""
import httpx
from lxml import etree
from typing import Optional
import logging
import time
import re
from xml.sax.saxutils import escape

logger = logging.getLogger(__name__)


class TallyConnector:
    def __init__(self, host: str = "localhost", port: int = 9000, timeout: int = 120):
        self.base_url = f"http://{host}:{port}"
        self.timeout = timeout

    def _post(self, xml_request: str) -> str:
        """Send XML to Tally and return raw response string."""
        last_exc = None
        for attempt in range(1, 4):
            try:
                with httpx.Client(timeout=self.timeout) as client:
                    resp = client.post(self.base_url, content=xml_request.encode("utf-8"),
                                       headers={"Content-Type": "application/xml"})
                    resp.raise_for_status()
                    raw = resp.content.decode("utf-8", errors="ignore")
                    self._raise_if_tally_error(raw)
                    return raw
            except httpx.ConnectError as e:
                last_exc = e
                if attempt < 3:
                    time.sleep(1.0 * attempt)
                    continue
                raise ConnectionError(f"Cannot connect to TallyPrime at {self.base_url}")
            except httpx.TimeoutException as e:
                last_exc = e
                if attempt < 3:
                    time.sleep(1.5 * attempt)
                    continue
                raise TimeoutError(f"Tally request timed out ({self.timeout}s)")
            except httpx.TransportError as e:
                last_exc = e
                if attempt < 3:
                    logger.warning("Tally transport error attempt %s/3: %s", attempt, e)
                    time.sleep(1.5 * attempt)
                    continue
                raise ConnectionError(f"Tally transport error at {self.base_url}: {e}")
        if last_exc:
            raise ConnectionError(str(last_exc))
        raise ConnectionError(f"Tally request failed at {self.base_url}")

    @staticmethod
    def _xml_escape(value: str) -> str:
        return escape(value or "")

    @staticmethod
    def _voucher_nodes_count(xml_text: str | None) -> int:
        if not xml_text:
            return 0
        return len(re.findall(r"<VOUCHER\b", xml_text, flags=re.IGNORECASE))

    @staticmethod
    def _voucher_fetch_fields(compact: bool = False) -> str:
        if compact:
            return (
                "GUID, DATE, EFFECTIVEDATE, VOUCHERTYPENAME, VOUCHERNUMBER, PARTYLEDGERNAME, PARTYNAME, "
                "PARTYGSTIN, PLACEOFSUPPLY, PLACEOFPARTY, BILLTOPLACE, SHIPTOPLACE, REFERENCE, NARRATION, ISCANCELLED, ISOPTIONAL, "
                "IRN, IRNACKNO, EWAYBILLNUMBER, EWAYBILLNO, VATWAYBILLNO, VATWAYBILLNUMBER, "
                "ISEWAYBILLAPPLICABLE, EWAYBILLSTATUS, EWAYBILLSTATUSTEXT, EWAYBILLDATE, EWAYBILLGENDATE, "
                "VEHICLENUMBER, GOODSVEHICLENUMBER, VATVEHICLENUMBER, VATVEHICLENO, VEHICLETYPE, TRANSPORTMODE, "
                "TRANSPORTERNAME, TRANSPORTERID, TRANSPORTERGSTIN, DISPATCHFROM, DISPATCHFROMPLACE, DISPATCHFROMLOCATION, "
                "DISPATCHFROMNAME, DISPATCHFROMSTATENAME, DISPATCHFROMPINCODE, DISPATCHEDTHROUGH, DISPATCHTHROUGH, "
                "DISPATCHDATE, DESTINATION, DISPATCHDESTINATION, DISPATCHDOCNO, DISPATCHDOCUMENTNO, "
                "CARRIERNAME, CARRIERNAMEAGENT, AGENTNAME, BILLOFLADINGNO, BILLOFLADINGLRRRNO, LRRRNO, LORRYRECEIPTNO, "
                "BILLOFLADINGDATE, LRRRDATE, LORRYRECPTDATE, AIRWAYBILLDATE, PARTBMODE, TRANSPORTMODEPARTB, "
                "PARTBDOCNO, PARTBDOCUMENTNO, PARTBDOCDATE, PARTBDOCUMENTDATE, "
                "ALLLEDGERENTRIES.LEDGERNAME, ALLLEDGERENTRIES.AMOUNT, "
                "ALLLEDGERENTRIES.BILLALLOCATIONS.NAME, ALLLEDGERENTRIES.BILLALLOCATIONS.BILLTYPE, "
                "ALLLEDGERENTRIES.BILLALLOCATIONS.BILLCREDITPERIOD, ALLLEDGERENTRIES.BILLALLOCATIONS.BILLDUEDATE, "
                "ALLLEDGERENTRIES.BILLALLOCATIONS.AMOUNT, "
                "ALLINVENTORYENTRIES.STOCKITEMNAME, ALLINVENTORYENTRIES.ACTUALQTY, "
                "ALLINVENTORYENTRIES.BILLEDQTY, ALLINVENTORYENTRIES.RATE, "
                "ALLINVENTORYENTRIES.AMOUNT, ALLINVENTORYENTRIES.HSNCODE, "
                "ALLINVENTORYENTRIES.DISCOUNT, ALLINVENTORYENTRIES.GODOWNNAME, "
                "ALLINVENTORYENTRIES.DESTINATIONGODOWNNAME, ALLINVENTORYENTRIES.BATCHNAME, "
                "ALLINVENTORYENTRIES.BASICBATCHNAME, "
                "ALLINVENTORYENTRIES.BATCHALLOCATIONS.BATCHNAME, "
                "ALLINVENTORYENTRIES.BATCHALLOCATIONS.GODOWNNAME, "
                "ALLINVENTORYENTRIES.BATCHALLOCATIONS.DESTINATIONGODOWNNAME, "
                "ALLINVENTORYENTRIES.BATCHALLOCATIONS.ACTUALQTY, "
                "ALLINVENTORYENTRIES.BATCHALLOCATIONS.BILLEDQTY, "
                "ALLINVENTORYENTRIES.BATCHALLOCATIONS.RATE, "
                "ALLINVENTORYENTRIES.BATCHALLOCATIONS.AMOUNT, "
                "ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.LEDGERNAME, "
                "ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.AMOUNT, "
                "INVENTORYENTRIESIN.STOCKITEMNAME, INVENTORYENTRIESIN.ACTUALQTY, "
                "INVENTORYENTRIESIN.BILLEDQTY, INVENTORYENTRIESIN.RATE, INVENTORYENTRIESIN.AMOUNT, "
                "INVENTORYENTRIESIN.GODOWNNAME, INVENTORYENTRIESIN.DESTINATIONGODOWNNAME, "
                "INVENTORYENTRIESIN.BATCHNAME, INVENTORYENTRIESIN.BASICBATCHNAME, INVENTORYENTRIESIN.TRACKINGNUMBER, "
                "INVENTORYENTRIESIN.BATCHALLOCATIONS.BATCHNAME, INVENTORYENTRIESIN.BATCHALLOCATIONS.GODOWNNAME, "
                "INVENTORYENTRIESIN.BATCHALLOCATIONS.DESTINATIONGODOWNNAME, INVENTORYENTRIESIN.BATCHALLOCATIONS.ACTUALQTY, "
                "INVENTORYENTRIESIN.BATCHALLOCATIONS.BILLEDQTY, INVENTORYENTRIESIN.BATCHALLOCATIONS.RATE, "
                "INVENTORYENTRIESIN.BATCHALLOCATIONS.AMOUNT, INVENTORYENTRIESIN.ACCOUNTINGALLOCATIONS.LEDGERNAME, "
                "INVENTORYENTRIESIN.ACCOUNTINGALLOCATIONS.AMOUNT, "
                "INVENTORYENTRIESOUT.STOCKITEMNAME, INVENTORYENTRIESOUT.ACTUALQTY, "
                "INVENTORYENTRIESOUT.BILLEDQTY, INVENTORYENTRIESOUT.RATE, INVENTORYENTRIESOUT.AMOUNT, "
                "INVENTORYENTRIESOUT.GODOWNNAME, INVENTORYENTRIESOUT.DESTINATIONGODOWNNAME, "
                "INVENTORYENTRIESOUT.BATCHNAME, INVENTORYENTRIESOUT.BASICBATCHNAME, INVENTORYENTRIESOUT.TRACKINGNUMBER, "
                "INVENTORYENTRIESOUT.BATCHALLOCATIONS.BATCHNAME, INVENTORYENTRIESOUT.BATCHALLOCATIONS.GODOWNNAME, "
                "INVENTORYENTRIESOUT.BATCHALLOCATIONS.DESTINATIONGODOWNNAME, INVENTORYENTRIESOUT.BATCHALLOCATIONS.ACTUALQTY, "
                "INVENTORYENTRIESOUT.BATCHALLOCATIONS.BILLEDQTY, INVENTORYENTRIESOUT.BATCHALLOCATIONS.RATE, "
                "INVENTORYENTRIESOUT.BATCHALLOCATIONS.AMOUNT, INVENTORYENTRIESOUT.ACCOUNTINGALLOCATIONS.LEDGERNAME, "
                "INVENTORYENTRIESOUT.ACCOUNTINGALLOCATIONS.AMOUNT"
            )
        return (
            "GUID, DATE, EFFECTIVEDATE, VOUCHERTYPENAME, VOUCHERNUMBER, PARTYLEDGERNAME, "
            "PARTYNAME, PARTYMAILINGNAME, PARTYPINCODE, PARTYADDRESSTYPE, PARTYGSTIN, "
            "PLACEOFSUPPLY, BILLTOPLACE, SHIPTOPLACE, REFERENCE, NARRATION, ISCANCELLED, ISOPTIONAL, "
            "IRN, IRNACKNO, EWAYBILLNUMBER, EWAYBILLNO, VATWAYBILLNO, VATWAYBILLNUMBER, "
            "ISEWAYBILLAPPLICABLE, EWAYBILLSTATUS, EWAYBILLSTATUSTEXT, EWAYBILLDATE, EWAYBILLGENDATE, "
            "VEHICLENUMBER, GOODSVEHICLENUMBER, VATVEHICLENUMBER, VATVEHICLENO, TRANSPORTMODE, "
            "TRANSPORTERNAME, TRANSPORTERID, TRANSPORTERGSTIN, BUYERNAME, BASICBUYERNAME, CONSIGNEENAME, "
            "DISPATCHFROM, DISPATCHFROMPLACE, DISPATCHFROMLOCATION, DISPATCHFROMNAME, DISPATCHFROMSTATENAME, DISPATCHFROMPINCODE, "
            "DISPATCHEDTHROUGH, DISPATCHTHROUGH, DISPATCHDATE, DESTINATION, DISPATCHDESTINATION, DISPATCHDOCNO, DISPATCHDOCUMENTNO, "
            "CARRIERNAME, CARRIERNAMEAGENT, AGENTNAME, BILLOFLADINGNO, BILLOFLADINGLRRRNO, LRRRNO, LORRYRECEIPTNO, "
            "BILLOFLADINGDATE, LRRRDATE, LORRYRECPTDATE, AIRWAYBILLDATE, PARTBMODE, TRANSPORTMODEPARTB, PARTBDOCNO, PARTBDOCUMENTNO, PARTBDOCDATE, PARTBDOCUMENTDATE, "
            "ALLLEDGERENTRIES.LEDGERNAME, ALLLEDGERENTRIES.AMOUNT, "
            "ALLLEDGERENTRIES.COSTCENTREALLOCATIONS.NAME, "
            "ALLLEDGERENTRIES.COSTCENTREALLOCATIONS.AMOUNT, "
            "ALLLEDGERENTRIES.CATEGORYALLOCATIONS.CATEGORY, "
            "ALLLEDGERENTRIES.CATEGORYALLOCATIONS.COSTCENTREALLOCATIONS.NAME, "
            "ALLLEDGERENTRIES.CATEGORYALLOCATIONS.COSTCENTREALLOCATIONS.AMOUNT, "
            "ALLINVENTORYENTRIES.STOCKITEMNAME, ALLINVENTORYENTRIES.ACTUALQTY, "
            "ALLINVENTORYENTRIES.BILLEDQTY, ALLINVENTORYENTRIES.RATE, "
            "ALLINVENTORYENTRIES.AMOUNT, ALLINVENTORYENTRIES.HSNCODE, "
            "ALLINVENTORYENTRIES.DISCOUNT, ALLINVENTORYENTRIES.GODOWNNAME, "
            "ALLINVENTORYENTRIES.DESTINATIONGODOWNNAME, ALLINVENTORYENTRIES.BATCHNAME, "
            "ALLINVENTORYENTRIES.BASICBATCHNAME, "
            "ALLINVENTORYENTRIES.BATCHALLOCATIONS.BATCHNAME, "
            "ALLINVENTORYENTRIES.BATCHALLOCATIONS.GODOWNNAME, "
            "ALLINVENTORYENTRIES.BATCHALLOCATIONS.DESTINATIONGODOWNNAME, "
            "ALLINVENTORYENTRIES.BATCHALLOCATIONS.ACTUALQTY, "
            "ALLINVENTORYENTRIES.BATCHALLOCATIONS.BILLEDQTY, "
            "ALLINVENTORYENTRIES.BATCHALLOCATIONS.RATE, "
            "ALLINVENTORYENTRIES.BATCHALLOCATIONS.AMOUNT, "
            "ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.LEDGERNAME, "
            "ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.AMOUNT, "
            "ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.COSTCENTREALLOCATIONS.NAME, "
            "ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.COSTCENTREALLOCATIONS.AMOUNT, "
            "ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.CATEGORYALLOCATIONS.CATEGORY, "
            "ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.CATEGORYALLOCATIONS.COSTCENTREALLOCATIONS.NAME, "
            "ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.CATEGORYALLOCATIONS.COSTCENTREALLOCATIONS.AMOUNT, "
            "INVENTORYENTRIESIN.STOCKITEMNAME, INVENTORYENTRIESIN.ACTUALQTY, "
            "INVENTORYENTRIESIN.BILLEDQTY, INVENTORYENTRIESIN.RATE, INVENTORYENTRIESIN.AMOUNT, "
            "INVENTORYENTRIESIN.GODOWNNAME, INVENTORYENTRIESIN.DESTINATIONGODOWNNAME, "
            "INVENTORYENTRIESIN.BATCHNAME, INVENTORYENTRIESIN.BASICBATCHNAME, INVENTORYENTRIESIN.TRACKINGNUMBER, "
            "INVENTORYENTRIESIN.BATCHALLOCATIONS.BATCHNAME, INVENTORYENTRIESIN.BATCHALLOCATIONS.GODOWNNAME, "
            "INVENTORYENTRIESIN.BATCHALLOCATIONS.DESTINATIONGODOWNNAME, INVENTORYENTRIESIN.BATCHALLOCATIONS.ACTUALQTY, "
            "INVENTORYENTRIESIN.BATCHALLOCATIONS.BILLEDQTY, INVENTORYENTRIESIN.BATCHALLOCATIONS.RATE, "
            "INVENTORYENTRIESIN.BATCHALLOCATIONS.AMOUNT, INVENTORYENTRIESIN.ACCOUNTINGALLOCATIONS.LEDGERNAME, "
            "INVENTORYENTRIESIN.ACCOUNTINGALLOCATIONS.AMOUNT, "
            "INVENTORYENTRIESOUT.STOCKITEMNAME, INVENTORYENTRIESOUT.ACTUALQTY, "
            "INVENTORYENTRIESOUT.BILLEDQTY, INVENTORYENTRIESOUT.RATE, INVENTORYENTRIESOUT.AMOUNT, "
            "INVENTORYENTRIESOUT.GODOWNNAME, INVENTORYENTRIESOUT.DESTINATIONGODOWNNAME, "
            "INVENTORYENTRIESOUT.BATCHNAME, INVENTORYENTRIESOUT.BASICBATCHNAME, INVENTORYENTRIESOUT.TRACKINGNUMBER, "
            "INVENTORYENTRIESOUT.BATCHALLOCATIONS.BATCHNAME, INVENTORYENTRIESOUT.BATCHALLOCATIONS.GODOWNNAME, "
            "INVENTORYENTRIESOUT.BATCHALLOCATIONS.DESTINATIONGODOWNNAME, INVENTORYENTRIESOUT.BATCHALLOCATIONS.ACTUALQTY, "
            "INVENTORYENTRIESOUT.BATCHALLOCATIONS.BILLEDQTY, INVENTORYENTRIESOUT.BATCHALLOCATIONS.RATE, "
            "INVENTORYENTRIESOUT.BATCHALLOCATIONS.AMOUNT, INVENTORYENTRIESOUT.ACCOUNTINGALLOCATIONS.LEDGERNAME, "
            "INVENTORYENTRIESOUT.ACCOUNTINGALLOCATIONS.AMOUNT"
        )

    @staticmethod
    def _voucher_fetch_fields_no_stock(compact: bool = False) -> str:
        """Voucher fetch list optimized for non-stock entities."""
        if compact:
            return (
                "GUID, DATE, EFFECTIVEDATE, VOUCHERTYPENAME, VOUCHERNUMBER, PARTYLEDGERNAME, PARTYNAME, "
                "PARTYGSTIN, PLACEOFSUPPLY, PLACEOFPARTY, BILLTOPLACE, SHIPTOPLACE, REFERENCE, NARRATION, ISCANCELLED, ISOPTIONAL, "
                "IRN, IRNACKNO, EWAYBILLNUMBER, EWAYBILLNO, VATWAYBILLNO, VATWAYBILLNUMBER, "
                "ISEWAYBILLAPPLICABLE, EWAYBILLSTATUS, EWAYBILLSTATUSTEXT, EWAYBILLDATE, EWAYBILLGENDATE, "
                "VEHICLENUMBER, GOODSVEHICLENUMBER, VATVEHICLENUMBER, VATVEHICLENO, VEHICLETYPE, TRANSPORTMODE, "
                "TRANSPORTERNAME, TRANSPORTERID, TRANSPORTERGSTIN, DISPATCHFROM, DISPATCHFROMPLACE, DISPATCHFROMLOCATION, "
                "DISPATCHFROMNAME, DISPATCHFROMSTATENAME, DISPATCHFROMPINCODE, DISPATCHEDTHROUGH, DISPATCHTHROUGH, "
                "DISPATCHDATE, DESTINATION, DISPATCHDESTINATION, DISPATCHDOCNO, DISPATCHDOCUMENTNO, "
                "CARRIERNAME, CARRIERNAMEAGENT, AGENTNAME, BILLOFLADINGNO, BILLOFLADINGLRRRNO, LRRRNO, LORRYRECEIPTNO, "
                "BILLOFLADINGDATE, LRRRDATE, LORRYRECPTDATE, AIRWAYBILLDATE, PARTBMODE, TRANSPORTMODEPARTB, "
                "PARTBDOCNO, PARTBDOCUMENTNO, PARTBDOCDATE, PARTBDOCUMENTDATE, "
                "ALLLEDGERENTRIES.LEDGERNAME, ALLLEDGERENTRIES.AMOUNT, "
                "ALLLEDGERENTRIES.BILLALLOCATIONS.NAME, ALLLEDGERENTRIES.BILLALLOCATIONS.BILLTYPE, "
                "ALLLEDGERENTRIES.BILLALLOCATIONS.BILLCREDITPERIOD, ALLLEDGERENTRIES.BILLALLOCATIONS.BILLDUEDATE, "
                "ALLLEDGERENTRIES.BILLALLOCATIONS.AMOUNT, "
                "ALLLEDGERENTRIES.COSTCENTREALLOCATIONS.NAME, ALLLEDGERENTRIES.COSTCENTREALLOCATIONS.AMOUNT, "
                "ALLLEDGERENTRIES.CATEGORYALLOCATIONS.CATEGORY, "
                "ALLLEDGERENTRIES.CATEGORYALLOCATIONS.COSTCENTREALLOCATIONS.NAME, "
                "ALLLEDGERENTRIES.CATEGORYALLOCATIONS.COSTCENTREALLOCATIONS.AMOUNT"
            )
        return (
            "GUID, DATE, EFFECTIVEDATE, VOUCHERTYPENAME, VOUCHERNUMBER, PARTYLEDGERNAME, "
            "PARTYNAME, PARTYMAILINGNAME, PARTYPINCODE, PARTYADDRESSTYPE, PARTYGSTIN, "
            "PLACEOFSUPPLY, BILLTOPLACE, SHIPTOPLACE, REFERENCE, NARRATION, ISCANCELLED, ISOPTIONAL, "
            "IRN, IRNACKNO, EWAYBILLNUMBER, EWAYBILLNO, VATWAYBILLNO, VATWAYBILLNUMBER, "
            "ISEWAYBILLAPPLICABLE, EWAYBILLSTATUS, EWAYBILLSTATUSTEXT, EWAYBILLDATE, EWAYBILLGENDATE, "
            "VEHICLENUMBER, GOODSVEHICLENUMBER, VATVEHICLENUMBER, VATVEHICLENO, TRANSPORTMODE, "
            "TRANSPORTERNAME, TRANSPORTERID, TRANSPORTERGSTIN, BUYERNAME, BASICBUYERNAME, CONSIGNEENAME, "
            "DISPATCHFROM, DISPATCHFROMPLACE, DISPATCHFROMLOCATION, DISPATCHFROMNAME, DISPATCHFROMSTATENAME, DISPATCHFROMPINCODE, "
            "DISPATCHEDTHROUGH, DISPATCHTHROUGH, DISPATCHDATE, DESTINATION, DISPATCHDESTINATION, DISPATCHDOCNO, DISPATCHDOCUMENTNO, "
            "CARRIERNAME, CARRIERNAMEAGENT, AGENTNAME, BILLOFLADINGNO, BILLOFLADINGLRRRNO, LRRRNO, LORRYRECEIPTNO, "
            "BILLOFLADINGDATE, LRRRDATE, LORRYRECPTDATE, AIRWAYBILLDATE, PARTBMODE, TRANSPORTMODEPARTB, PARTBDOCNO, PARTBDOCUMENTNO, PARTBDOCDATE, PARTBDOCUMENTDATE, "
            "ALLLEDGERENTRIES.LEDGERNAME, ALLLEDGERENTRIES.AMOUNT, "
            "ALLLEDGERENTRIES.BILLALLOCATIONS.NAME, ALLLEDGERENTRIES.BILLALLOCATIONS.BILLTYPE, "
            "ALLLEDGERENTRIES.BILLALLOCATIONS.BILLCREDITPERIOD, ALLLEDGERENTRIES.BILLALLOCATIONS.BILLDUEDATE, "
            "ALLLEDGERENTRIES.BILLALLOCATIONS.AMOUNT, "
            "ALLLEDGERENTRIES.COSTCENTREALLOCATIONS.NAME, "
            "ALLLEDGERENTRIES.COSTCENTREALLOCATIONS.AMOUNT, "
            "ALLLEDGERENTRIES.CATEGORYALLOCATIONS.CATEGORY, "
            "ALLLEDGERENTRIES.CATEGORYALLOCATIONS.COSTCENTREALLOCATIONS.NAME, "
            "ALLLEDGERENTRIES.CATEGORYALLOCATIONS.COSTCENTREALLOCATIONS.AMOUNT"
        )

    @staticmethod
    def _parse_xml_root(raw_xml: str):
        """Parse possibly dirty XML (invalid char refs/control chars) safely."""
        try:
            import re
            fixed = re.sub(r'&(?!(?:amp|lt|gt|apos|quot|#\d+|#x[\da-fA-F]+);)', '&amp;', raw_xml or "")
            # Strip invalid XML 1.0 character references (e.g. &#4;) that corrupt
            # lxml entity handling in recover mode.
            fixed = re.sub(r'&#([0-8]|1[12]|1[4-9]|2\d|3[01]);', '', fixed)
            parser = etree.XMLParser(recover=True, huge_tree=True, resolve_entities=False, no_network=True)
            return etree.fromstring(fixed.encode("utf-8", errors="ignore"), parser=parser)
        except Exception:
            return None

    def _raise_if_tally_error(self, raw_xml: str) -> None:
        """Raise RuntimeError if Tally returns STATUS=0 or LINEERROR."""
        root = self._parse_xml_root(raw_xml)
        if root is None:
            # Not valid XML even after recovery - let downstream handle raw text.
            return

        status = (root.findtext(".//STATUS") or "").strip()
        line_errors = []
        for el in root.iter("LINEERROR"):
            if el.text and el.text.strip():
                line_errors.append(el.text.strip())

        if status == "0" or line_errors:
            message = "; ".join(line_errors) if line_errors else "Tally returned STATUS=0"
            raise RuntimeError(message)

    def check_company_loaded(self, company_name: str) -> dict:
        """Quick check (< 10s) whether a company is actually loaded in Tally.

        Returns dict with keys:
          loaded: bool — True if company has data accessible
          ledger_count: int — number of ledgers found (0 = not loaded)
          error: str | None — error message if check failed
        """
        company = self._xml_escape(company_name)
        xml = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>LoadCheck</ID></HEADER>
<BODY><DESC><STATICVARIABLES>
<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{company}</SVCURRENTCOMPANY>
</STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="LoadCheck"><TYPE>Ledger</TYPE>
<FETCH>NAME</FETCH></COLLECTION>
</TDLMESSAGE></TDL></DESC></BODY></ENVELOPE>"""
        try:
            with httpx.Client(timeout=max(60, self.timeout)) as client:
                resp = client.post(self.base_url, content=xml.encode("utf-8"),
                                   headers={"Content-Type": "application/xml"})
                raw = resp.content.decode("utf-8", errors="ignore")
                root = self._parse_xml_root(raw)
                if root is None:
                    return {"loaded": False, "ledger_count": 0, "error": "Invalid XML response"}
                ledger_count = sum(1 for el in root.iter("LEDGER")
                                   if (el.findtext("NAME") or el.get("NAME") or "").strip())
                return {
                    "loaded": ledger_count > 0,
                    "ledger_count": ledger_count,
                    "error": None if ledger_count > 0 else (
                        f"Company '{company_name}' is not currently open in TallyPrime. "
                        f"Please open the company in TallyPrime and try again."
                    ),
                }
        except httpx.ConnectError:
            return {"loaded": False, "ledger_count": 0,
                    "error": f"Cannot connect to TallyPrime at {self.base_url}"}
        except httpx.TimeoutException:
            return {"loaded": False, "ledger_count": 0,
                    "error": f"Tally did not respond within {max(60, self.timeout)}s — it may be busy or the company is not loaded"}
        except Exception as e:
            return {"loaded": False, "ledger_count": 0, "error": str(e)}

    def test_connection(self, company_name: str = "") -> dict:
        """Test if Tally is reachable using the same path used during sync."""
        try:
            raw = self.fetch_ledgers(company_name) if company_name else self._post("""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Data</TYPE><ID>List of Companies</ID></HEADER>
<BODY><DESC><STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT></STATICVARIABLES></DESC></BODY>
</ENVELOPE>""")
            root = self._parse_xml_root(raw)
            if root is None:
                return {"connected": False, "error": "Invalid XML received from Tally"}

            companies = [c.text.strip() for c in root.iter("SVCURRENTCOMPANY") if c.text and c.text.strip()]
            if not companies:
                companies = [c.text.strip() for c in root.iter("COMPANYNAME") if c.text and c.text.strip()]

            ledgers = [
                (el.findtext("NAME") or el.get("NAME") or "").strip()
                for el in root.iter("LEDGER")
                if (el.findtext("NAME") or el.get("NAME") or "").strip()
            ]

            ledger_count_text = root.findtext(".//CMPINFO/LEDGER")
            company_loaded = None
            if company_name:
                if len(ledgers) > 0:
                    company_loaded = True
                elif ledger_count_text and ledger_count_text.isdigit():
                    company_loaded = int(ledger_count_text) > 0
                else:
                    company_loaded = False

            return {
                "connected": True,
                "companies_found": companies[:20],
                "company_loaded": company_loaded,
                "ledgers_found": len(ledgers),
                "raw_snippet": raw[:500],
            }
        except (ConnectionError, TimeoutError, RuntimeError) as e:
            return {"connected": False, "error": str(e)}
        except Exception as e:
            return {"connected": False, "error": f"Unexpected error: {str(e)}"}

    def fetch_ledgers(self, company_name: str) -> str:
        company = self._xml_escape(company_name)
        xml = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>All Ledgers</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>{company}</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="All Ledgers" ISMODIFY="No">
<TYPE>Ledger</TYPE>
<FETCH>NAME, PARENT, PRIMARYGROUP, OPENINGBALANCE, CLOSINGBALANCE, LEDGERGSTIN, ADDRESS, LEDSTATENAME, PINCODE, INCOMETAXNUMBER, LEDGERMOBILE, EMAIL</FETCH>
</COLLECTION>
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""
        return self._post(xml)

    def fetch_stock_items(self, company_name: str) -> str:
        company = self._xml_escape(company_name)
        xml = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>All Stock Items</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>{company}</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="All Stock Items" ISMODIFY="No">
<TYPE>StockItem</TYPE>
<FETCH>NAME, PARENT, CATEGORY, BASEUNITS, ADDITIONALUNITS, CONVERSION, OPENINGBALANCE, OPENINGVALUE, OPENINGRATE, BATCHALLOCATIONS.GODOWNNAME, BATCHALLOCATIONS.BATCHNAME, BATCHALLOCATIONS.OPENINGBALANCE, BATCHALLOCATIONS.OPENINGVALUE, BATCHALLOCATIONS.OPENINGRATE, GSTAPPLICABLE, GSTTYPEOFSUPPLY, GSTREPUOM, GSTDETAILS.APPLICABLEFROM, GSTDETAILS.SRCOFGSTDETAILS, GSTDETAILS.TAXABILITY, GSTDETAILS.STATEWISEDETAILS.STATENAME, GSTDETAILS.STATEWISEDETAILS.RATEDETAILS.GSTRATEDUTYHEAD, GSTDETAILS.STATEWISEDETAILS.RATEDETAILS.GSTRATE, GSTDETAILS.STATEWISEDETAILS.RATEDETAILS.GSTRATEPERUNIT, HSNDETAILS.APPLICABLEFROM, HSNDETAILS.SRCOFHSNDETAILS, HSNDETAILS.HSNCODE, REPORTINGUOMDETAILS.APPLICABLEFROM, REPORTINGUOMDETAILS.REPORTINGUOMNAME</FETCH>
</COLLECTION>
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""
        return self._post(xml)

    def fetch_stock_groups(self, company_name: str) -> str:
        company = self._xml_escape(company_name)
        xml = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>All Stock Groups</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>{company}</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="All Stock Groups" ISMODIFY="No">
<TYPE>StockGroup</TYPE>
<FETCH>NAME, PARENT, GSTAPPLICABLE, GSTTYPEOFSUPPLY, GSTREPUOM, GSTDETAILS.APPLICABLEFROM, GSTDETAILS.SRCOFGSTDETAILS, GSTDETAILS.TAXABILITY, GSTDETAILS.STATEWISEDETAILS.STATENAME, GSTDETAILS.STATEWISEDETAILS.RATEDETAILS.GSTRATEDUTYHEAD, GSTDETAILS.STATEWISEDETAILS.RATEDETAILS.GSTRATE, GSTDETAILS.STATEWISEDETAILS.RATEDETAILS.GSTRATEPERUNIT, HSNDETAILS.APPLICABLEFROM, HSNDETAILS.SRCOFHSNDETAILS, HSNDETAILS.HSNCODE, REPORTINGUOMDETAILS.APPLICABLEFROM, REPORTINGUOMDETAILS.REPORTINGUOMNAME</FETCH>
</COLLECTION>
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""
        return self._post(xml)

    def fetch_groups(self, company_name: str) -> str:
        company = self._xml_escape(company_name)
        xml = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>All Groups</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>{company}</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="All Groups" ISMODIFY="No">
<TYPE>Group</TYPE>
<FETCH>NAME, PARENT, PRIMARYGROUP, ISREVENUE, BASICGROUPISCALCULABLE</FETCH>
</COLLECTION>
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""
        return self._post(xml)

    def fetch_voucher_types(self, company_name: str) -> str:
        company = self._xml_escape(company_name)
        xml = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>All Voucher Types</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>{company}</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="All Voucher Types" ISMODIFY="No">
<TYPE>VoucherType</TYPE>
<FETCH>NAME, PARENT, NUMBERINGMETHOD</FETCH>
</COLLECTION>
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""
        return self._post(xml)

    def fetch_godowns(self, company_name: str) -> str:
        company = self._xml_escape(company_name)
        xml = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>All Godowns</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>{company}</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="All Godowns" ISMODIFY="No">
<TYPE>Godown</TYPE>
<FETCH>NAME, PARENT, ADDRESS</FETCH>
</COLLECTION>
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""
        return self._post(xml)

    def fetch_cost_centres(self, company_name: str) -> str:
        company = self._xml_escape(company_name)
        xml = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>All Cost Centres</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>{company}</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="All Cost Centres" ISMODIFY="No">
<TYPE>CostCentre</TYPE>
<FETCH>NAME, PARENT, CATEGORY</FETCH>
</COLLECTION>
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""
        return self._post(xml)

    def fetch_units(self, company_name: str) -> str:
        company = self._xml_escape(company_name)
        xml = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>All Units</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES><SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT><SVCURRENTCOMPANY>{company}</SVCURRENTCOMPANY></STATICVARIABLES>
<TDL><TDLMESSAGE>
<COLLECTION NAME="All Units" ISMODIFY="No">
<TYPE>Unit</TYPE>
<FETCH>SYMBOL, FORMALNAME, ISSIMPLEUNIT</FETCH>
</COLLECTION>
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""
        return self._post(xml)

    def fetch_vouchers(
        self,
        company_name: str,
        from_date: str,
        to_date: str,
        voucher_type: Optional[str] = None,
        force_legacy: bool = False,
        force_compact: bool = False,
        include_stock: bool = True,
    ) -> str:
        """Fetch vouchers via TDL Collection — much faster than Voucher Register report
        since Tally does no report computation, only a raw data export of the fields we need.
        Falls back to legacy report and unfiltered collection when date-filtered
        exports return empty envelopes on some Tally installations.
        Dates in YYYYMMDD format."""
        if force_legacy:
            return self._fetch_vouchers_legacy(company_name, from_date, to_date, voucher_type)
        if force_compact:
            return self._fetch_vouchers_tdl(
                company_name,
                from_date,
                to_date,
                voucher_type,
                compact=True,
                include_stock=include_stock,
            )

        legacy_result: str | None = None
        try:
            result = self._fetch_vouchers_tdl(
                company_name,
                from_date,
                to_date,
                voucher_type,
                include_stock=include_stock,
            )
            # Some Tally instances return an empty envelope for date-filtered
            # TDL calls even when vouchers exist in the period.
            if result and "<ENVELOPE>" in result and self._voucher_nodes_count(result) > 0:
                return result
            logger.warning("TDL response empty/invalid, trying compact TDL before legacy fallback")
            compact = self._fetch_vouchers_tdl(
                company_name,
                from_date,
                to_date,
                voucher_type,
                compact=True,
                include_stock=include_stock,
            )
            if compact and "<ENVELOPE>" in compact and self._voucher_nodes_count(compact) > 0:
                return compact
        except Exception as e:
            logger.warning(f"TDL full voucher fetch failed ({e}), trying compact TDL")
            try:
                compact = self._fetch_vouchers_tdl(
                    company_name,
                    from_date,
                    to_date,
                    voucher_type,
                    compact=True,
                    include_stock=include_stock,
                )
                if compact and "<ENVELOPE>" in compact and self._voucher_nodes_count(compact) > 0:
                    return compact
            except Exception as ce:
                logger.warning(f"TDL compact voucher fetch failed ({ce}), falling back to Voucher Register")
        try:
            legacy = self._fetch_vouchers_legacy(company_name, from_date, to_date, voucher_type)
            if legacy and "<ENVELOPE>" in legacy and self._voucher_nodes_count(legacy) > 0:
                return legacy
            legacy_result = legacy
            logger.warning("Legacy voucher export returned 0 vouchers, trying unfiltered collection fallback")
        except Exception as le:
            logger.warning(f"Legacy voucher fetch failed ({le}), trying unfiltered collection fallback")

        try:
            unfiltered = self._fetch_vouchers_tdl_unfiltered(
                company_name,
                voucher_type=voucher_type,
                compact=True,
                include_stock=include_stock,
            )
            if unfiltered and "<ENVELOPE>" in unfiltered and self._voucher_nodes_count(unfiltered) > 0:
                return unfiltered
        except Exception as ue:
            logger.warning(f"Unfiltered compact fallback failed ({ue}), trying unfiltered full fetch")

        try:
            unfiltered_full = self._fetch_vouchers_tdl_unfiltered(
                company_name,
                voucher_type=voucher_type,
                compact=False,
                include_stock=include_stock,
            )
            if unfiltered_full and "<ENVELOPE>" in unfiltered_full and self._voucher_nodes_count(unfiltered_full) > 0:
                return unfiltered_full
        except Exception as ue2:
            logger.warning(f"Unfiltered full fallback failed ({ue2})")

        if legacy_result is not None:
            return legacy_result
        return self._fetch_vouchers_legacy(company_name, from_date, to_date, voucher_type)

    def fetch_all_vouchers(
        self,
        company_name: str,
        compact: bool = False,
        timeout: int = 900,
        include_stock: bool = True,
    ) -> str:
        """Fetch ALL vouchers without any date filter via TDL Collection.

        Some Tally installations have broken $$ISBETWEEN date filter in TDL
        Collection mode (returns 0 vouchers despite data existing). This method
        fetches everything and the caller filters by date in Python.

        Uses a full or compact FETCH list including ledger and inventory lines.
        """
        company = self._xml_escape(company_name)
        fetch_fields = (
            self._voucher_fetch_fields(compact=compact)
            if include_stock
            else self._voucher_fetch_fields_no_stock(compact=compact)
        )
        xml = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VouchersExport</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
  <SVCURRENTCOMPANY>{company}</SVCURRENTCOMPANY>
</STATICVARIABLES>
<TDL><TDLMESSAGE>
  <COLLECTION NAME="VouchersExport" ISMODIFY="No">
    <TYPE>Voucher</TYPE>
    <FETCH>{fetch_fields}</FETCH>
  </COLLECTION>
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""
        try:
            with httpx.Client(timeout=timeout) as client:
                resp = client.post(self.base_url, content=xml.encode("utf-8"),
                                   headers={"Content-Type": "application/xml"})
                resp.raise_for_status()
                raw = resp.content.decode("utf-8", errors="ignore")
                self._raise_if_tally_error(raw)
                return raw
        except httpx.ConnectError:
            raise ConnectionError(f"Cannot connect to TallyPrime at {self.base_url}")
        except httpx.TimeoutException:
            raise TimeoutError(f"Tally request timed out ({timeout}s) — company may have too many vouchers")

    def _fetch_vouchers_tdl(
        self,
        company_name: str,
        from_date: str,
        to_date: str,
        voucher_type: Optional[str] = None,
        compact: bool = False,
        include_stock: bool = True,
    ) -> str:
        """Fast voucher export using TDL Collection with only required fields.

        Tally processes a Collection dump ~5–10× faster than a Voucher Register
        report because it skips balance computation, formatting, and aggregation.
        The date filter ($$ISBETWEEN) is applied inside Tally via the global
        SVFROMDATE / SVTODATE variables that we pass as STATICVARIABLES.
        """
        company = self._xml_escape(company_name)
        vtype_filter = ""
        if voucher_type:
            vtype_filter = f"""        <FILTERS>VoucherTypeFilter</FILTERS>"""

        vtype_formula = ""
        if voucher_type:
            vt = self._xml_escape(voucher_type)
            vtype_formula = f"""<SYSTEM TYPE="Formulae" NAME="VoucherTypeFilter">$VOUCHERTYPENAME="{vt}"</SYSTEM>"""

        fetch_fields = (
            self._voucher_fetch_fields(compact=compact)
            if include_stock
            else self._voucher_fetch_fields_no_stock(compact=compact)
        )
        xml = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VouchersExport</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
  <SVCURRENTCOMPANY>{company}</SVCURRENTCOMPANY>
  <SVFROMDATE>{from_date}</SVFROMDATE>
  <SVTODATE>{to_date}</SVTODATE>
</STATICVARIABLES>
<TDL><TDLMESSAGE>
  <COLLECTION NAME="VouchersExport" ISMODIFY="No">
    <TYPE>Voucher</TYPE>
    <FILTERS>DateRange{","  + "VoucherTypeFilter" if voucher_type else ""}</FILTERS>
    <FETCH>{fetch_fields}</FETCH>
  </COLLECTION>
  <SYSTEM TYPE="Formulae" NAME="DateRange">$$ISBETWEEN:$DATE:##SVFROMDATE:##SVTODATE</SYSTEM>
  {vtype_formula}
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""
        return self._post(xml)

    def _fetch_vouchers_tdl_unfiltered(
        self,
        company_name: str,
        voucher_type: Optional[str] = None,
        compact: bool = False,
        include_stock: bool = True,
    ) -> str:
        """Collection export without DateRange filter.

        Needed as fallback for Tally installations where $$ISBETWEEN-based
        date filters return empty voucher envelopes.
        """
        company = self._xml_escape(company_name)
        vtype_formula = ""
        if voucher_type:
            vt = self._xml_escape(voucher_type)
            vtype_formula = f"""<SYSTEM TYPE="Formulae" NAME="VoucherTypeFilter">$VOUCHERTYPENAME="{vt}"</SYSTEM>"""

        fetch_fields = (
            self._voucher_fetch_fields(compact=compact)
            if include_stock
            else self._voucher_fetch_fields_no_stock(compact=compact)
        )
        xml = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Collection</TYPE><ID>VouchersExport</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
  <SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
  <SVCURRENTCOMPANY>{company}</SVCURRENTCOMPANY>
</STATICVARIABLES>
<TDL><TDLMESSAGE>
  <COLLECTION NAME="VouchersExport" ISMODIFY="No">
    <TYPE>Voucher</TYPE>
    <FILTERS>{'VoucherTypeFilter' if voucher_type else ''}</FILTERS>
    <FETCH>{fetch_fields}</FETCH>
  </COLLECTION>
  {vtype_formula}
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""
        return self._post(xml)

    def _fetch_vouchers_legacy(self, company_name: str, from_date: str, to_date: str, voucher_type: Optional[str] = None) -> str:
        """Legacy Voucher Register report fetch — slower but always works."""
        company = self._xml_escape(company_name)
        vtype_filter = ""
        if voucher_type:
            vtype_filter = f"<VOUCHERTYPENAME>{self._xml_escape(voucher_type)}</VOUCHERTYPENAME>"

        xml = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Data</TYPE><ID>Voucher Register</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{company}</SVCURRENTCOMPANY>
<SVFROMDATE>{from_date}</SVFROMDATE>
<SVTODATE>{to_date}</SVTODATE>
{vtype_filter}
</STATICVARIABLES>
</DESC></BODY></ENVELOPE>"""
        return self._post(xml)

    def fetch_daybook(self, company_name: str, from_date: str, to_date: str) -> str:
        company = self._xml_escape(company_name)
        xml = f"""<ENVELOPE>
<HEADER><VERSION>1</VERSION><TALLYREQUEST>Export</TALLYREQUEST><TYPE>Data</TYPE><ID>Day Book</ID></HEADER>
<BODY><DESC>
<STATICVARIABLES>
<SVEXPORTFORMAT>$$SysName:XML</SVEXPORTFORMAT>
<SVCURRENTCOMPANY>{company}</SVCURRENTCOMPANY>
<SVFROMDATE>{from_date}</SVFROMDATE>
<SVTODATE>{to_date}</SVTODATE>
</STATICVARIABLES>
</DESC></BODY></ENVELOPE>"""
        return self._post(xml)
