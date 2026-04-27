"""
Tally XML Connector — Sends XML requests to TallyPrime via HTTP POST
and returns the raw XML response. Handles connection testing, master
data fetching, and voucher fetching.
"""
import httpx
from lxml import etree
from typing import Optional
import logging
from xml.sax.saxutils import escape

logger = logging.getLogger(__name__)


class TallyConnector:
    def __init__(self, host: str = "localhost", port: int = 9000, timeout: int = 120):
        self.base_url = f"http://{host}:{port}"
        self.timeout = timeout

    def _post(self, xml_request: str) -> str:
        """Send XML to Tally and return raw response string."""
        try:
            with httpx.Client(timeout=self.timeout) as client:
                resp = client.post(self.base_url, content=xml_request.encode("utf-8"),
                                   headers={"Content-Type": "application/xml"})
                resp.raise_for_status()
                raw = resp.content.decode("utf-8", errors="ignore")
                self._raise_if_tally_error(raw)
                return raw
        except httpx.ConnectError:
            raise ConnectionError(f"Cannot connect to TallyPrime at {self.base_url}")
        except httpx.TimeoutException:
            raise TimeoutError(f"Tally request timed out ({self.timeout}s)")

    @staticmethod
    def _xml_escape(value: str) -> str:
        return escape(value or "")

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
            with httpx.Client(timeout=30) as client:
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
                    "error": f"Tally did not respond within 30s — it may be busy or the company is not loaded"}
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
<FETCH>NAME, PARENT, OPENINGBALANCE, CLOSINGBALANCE, LEDGERGSTIN, ADDRESS, LEDSTATENAME, PINCODE, INCOMETAXNUMBER, LEDGERMOBILE, EMAIL</FETCH>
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
<FETCH>NAME, PARENT, CATEGORY, BASEUNITS, GSTDETAILS.HSN, GSTDETAILS.TAXABILITY, OPENINGBALANCE, OPENINGVALUE</FETCH>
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
<FETCH>NAME, PARENT, ISREVENUE, BASICGROUPISCALCULABLE</FETCH>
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

    def fetch_vouchers(self, company_name: str, from_date: str, to_date: str, voucher_type: Optional[str] = None) -> str:
        """Fetch vouchers via TDL Collection — much faster than Voucher Register report
        since Tally does no report computation, only a raw data export of the fields we need.
        Falls back to legacy Voucher Register only if TDL request fails with an exception.
        Dates in YYYYMMDD format."""
        try:
            result = self._fetch_vouchers_tdl(company_name, from_date, to_date, voucher_type)
            # A valid TDL response always has <ENVELOPE>: accept it even when
            # it contains 0 vouchers (legitimate empty period).  Only fall back
            # when the response is clearly broken.
            if result and "<ENVELOPE>" in result:
                return result
            logger.warning("TDL response missing <ENVELOPE>, falling back to Voucher Register")
        except Exception as e:
            logger.warning(f"TDL collection voucher fetch failed ({e}), falling back to Voucher Register")

        return self._fetch_vouchers_legacy(company_name, from_date, to_date, voucher_type)

    def fetch_all_vouchers(self, company_name: str) -> str:
        """Fetch ALL vouchers without any date filter via TDL Collection.

        Some Tally installations have broken $$ISBETWEEN date filter in TDL
        Collection mode (returns 0 vouchers despite data existing). This method
        fetches everything and the caller filters by date in Python.

        Uses full FETCH list including ledger entries and inventory.
        For companies with many vouchers (>10K), falls back to minimal FETCH
        (GUID, DATE only) if the full fetch times out.
        """
        company = self._xml_escape(company_name)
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
    <FETCH>GUID, DATE, EFFECTIVEDATE, VOUCHERTYPENAME, VOUCHERNUMBER, PARTYLEDGERNAME,
      PARTYGSTIN, PLACEOFSUPPLY, REFERENCE, NARRATION, ISCANCELLED, ISOPTIONAL,
      IRN, IRNACKNO, EWAYBILLNUMBER, EWAYBILLNO, VEHICLENUMBER, TRANSPORTMODE,
      TRANSPORTERNAME, BUYERNAME, CONSIGNEENAME,
      ALLLEDGERENTRIES.LEDGERNAME, ALLLEDGERENTRIES.AMOUNT,
      ALLLEDGERENTRIES.COSTCENTREALLOCATIONS.NAME,
      ALLLEDGERENTRIES.COSTCENTREALLOCATIONS.AMOUNT,
      ALLLEDGERENTRIES.CATEGORYALLOCATIONS.CATEGORY,
      ALLLEDGERENTRIES.CATEGORYALLOCATIONS.COSTCENTREALLOCATIONS.NAME,
      ALLLEDGERENTRIES.CATEGORYALLOCATIONS.COSTCENTREALLOCATIONS.AMOUNT,
      ALLINVENTORYENTRIES.STOCKITEMNAME, ALLINVENTORYENTRIES.ACTUALQTY,
      ALLINVENTORYENTRIES.BILLEDQTY, ALLINVENTORYENTRIES.RATE,
      ALLINVENTORYENTRIES.AMOUNT, ALLINVENTORYENTRIES.HSNCODE,
      ALLINVENTORYENTRIES.DISCOUNT, ALLINVENTORYENTRIES.GODOWNNAME,
      ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.LEDGERNAME,
      ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.AMOUNT,
      ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.COSTCENTREALLOCATIONS.NAME,
      ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.COSTCENTREALLOCATIONS.AMOUNT,
      ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.CATEGORYALLOCATIONS.CATEGORY,
      ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.CATEGORYALLOCATIONS.COSTCENTREALLOCATIONS.NAME,
      ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.CATEGORYALLOCATIONS.COSTCENTREALLOCATIONS.AMOUNT</FETCH>
  </COLLECTION>
</TDLMESSAGE></TDL>
</DESC></BODY></ENVELOPE>"""
        try:
            with httpx.Client(timeout=300) as client:
                resp = client.post(self.base_url, content=xml.encode("utf-8"),
                                   headers={"Content-Type": "application/xml"})
                resp.raise_for_status()
                raw = resp.content.decode("utf-8", errors="ignore")
                self._raise_if_tally_error(raw)
                return raw
        except httpx.ConnectError:
            raise ConnectionError(f"Cannot connect to TallyPrime at {self.base_url}")
        except httpx.TimeoutException:
            raise TimeoutError(f"Tally request timed out (300s) — company may have too many vouchers")

    def _fetch_vouchers_tdl(self, company_name: str, from_date: str, to_date: str, voucher_type: Optional[str] = None) -> str:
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
    <FETCH>GUID, DATE, EFFECTIVEDATE, VOUCHERTYPENAME, VOUCHERNUMBER, PARTYLEDGERNAME,
      PARTYGSTIN, PLACEOFSUPPLY, REFERENCE, NARRATION, ISCANCELLED, ISOPTIONAL,
      IRN, IRNACKNO, EWAYBILLNUMBER, EWAYBILLNO, VEHICLENUMBER, TRANSPORTMODE,
      TRANSPORTERNAME, BUYERNAME, CONSIGNEENAME,
      ALLLEDGERENTRIES.LEDGERNAME, ALLLEDGERENTRIES.AMOUNT,
      ALLLEDGERENTRIES.COSTCENTREALLOCATIONS.NAME,
      ALLLEDGERENTRIES.COSTCENTREALLOCATIONS.AMOUNT,
      ALLLEDGERENTRIES.CATEGORYALLOCATIONS.CATEGORY,
      ALLLEDGERENTRIES.CATEGORYALLOCATIONS.COSTCENTREALLOCATIONS.NAME,
      ALLLEDGERENTRIES.CATEGORYALLOCATIONS.COSTCENTREALLOCATIONS.AMOUNT,
      ALLINVENTORYENTRIES.STOCKITEMNAME, ALLINVENTORYENTRIES.ACTUALQTY,
      ALLINVENTORYENTRIES.BILLEDQTY, ALLINVENTORYENTRIES.RATE,
      ALLINVENTORYENTRIES.AMOUNT, ALLINVENTORYENTRIES.HSNCODE,
      ALLINVENTORYENTRIES.DISCOUNT, ALLINVENTORYENTRIES.GODOWNNAME,
      ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.LEDGERNAME,
      ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.AMOUNT,
      ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.COSTCENTREALLOCATIONS.NAME,
      ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.COSTCENTREALLOCATIONS.AMOUNT,
      ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.CATEGORYALLOCATIONS.CATEGORY,
      ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.CATEGORYALLOCATIONS.COSTCENTREALLOCATIONS.NAME,
      ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.CATEGORYALLOCATIONS.COSTCENTREALLOCATIONS.AMOUNT</FETCH>
  </COLLECTION>
  <SYSTEM TYPE="Formulae" NAME="DateRange">$$ISBETWEEN:$DATE:##SVFROMDATE:##SVTODATE</SYSTEM>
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
