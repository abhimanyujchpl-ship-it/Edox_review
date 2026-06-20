from decimal import Decimal

from app.modules.connectors.services import xml_parser


def test_parse_voucher_inventoryallocations_fallback_extracts_inventory_lines() -> None:
    xml = """<ENVELOPE>
<BODY><DATA><COLLECTION>
  <VOUCHER>
    <DATE>20250722</DATE>
    <VOUCHERNUMBER>U5/0001/25-26/SS</VOUCHERNUMBER>
    <VOUCHERTYPENAME>U-5 Sales (SS)</VOUCHERTYPENAME>
    <PARTYLEDGERNAME>Test Party</PARTYLEDGERNAME>
    <INVENTORYALLOCATIONS.LIST>
      <STOCKITEMNAME>2.50 X 1250 X 2500 - 304 CR SS</STOCKITEMNAME>
      <ACTUALQTY>3010.000 Kgs =  47 Nos</ACTUALQTY>
      <BILLEDQTY>3010.000 Kgs =  47 Nos</BILLEDQTY>
      <RATE>195.00/Kgs</RATE>
      <AMOUNT>586950.00</AMOUNT>
      <GODOWNNAME>U-5 Steel Godown</GODOWNNAME>
      <BATCHALLOCATIONS.LIST>
        <BATCHNAME>Primary Batch</BATCHNAME>
      </BATCHALLOCATIONS.LIST>
    </INVENTORYALLOCATIONS.LIST>
  </VOUCHER>
</COLLECTION></DATA></BODY>
</ENVELOPE>"""

    vouchers = xml_parser.parse_vouchers(xml)
    assert len(vouchers) == 1
    inventory = vouchers[0]["inventory_lines"]
    assert len(inventory) == 1
    line = inventory[0]
    assert line["item_name"] == "2.50 X 1250 X 2500 - 304 CR SS"
    assert line["quantity"] == Decimal("3010.000")
    assert line["amount"] == Decimal("586950.00")
    assert isinstance(line.get("extra"), dict)
    assert line["extra"].get("source") == "INVENTORYALLOCATIONS.LIST"


def test_parse_voucher_inventoryallocations_keeps_parent_ledger_context() -> None:
    xml = """<ENVELOPE>
<BODY><DATA><COLLECTION>
  <VOUCHER>
    <DATE>20250430</DATE>
    <VOUCHERNUMBER>349</VOUCHERNUMBER>
    <VOUCHERTYPENAME>U-3 Journal</VOUCHERTYPENAME>
    <ALLLEDGERENTRIES.LIST>
      <LEDGERNAME>Import Charges @18%</LEDGERNAME>
      <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
      <AMOUNT>-280028.00</AMOUNT>
      <INVENTORYALLOCATIONS.LIST>
        <STOCKITEMNAME>5 X 2000 X 4000 - 5754 H114 (Imp) Alu Chq</STOCKITEMNAME>
        <ISDEEMEDPOSITIVE>Yes</ISDEEMEDPOSITIVE>
        <AMOUNT>-167382.90</AMOUNT>
        <BATCHALLOCATIONS.LIST>
          <GODOWNNAME>U-3 Kumbalgodu</GODOWNNAME>
          <AMOUNT>-167382.90</AMOUNT>
        </BATCHALLOCATIONS.LIST>
      </INVENTORYALLOCATIONS.LIST>
    </ALLLEDGERENTRIES.LIST>
  </VOUCHER>
</COLLECTION></DATA></BODY>
</ENVELOPE>"""

    vouchers = xml_parser.parse_vouchers(xml)

    inventory = vouchers[0]["inventory_lines"]
    assert len(inventory) == 1
    line = inventory[0]
    assert line["amount"] == Decimal("-167382.90")
    assert isinstance(line.get("extra"), dict)
    assert line["extra"].get("allocation_ledger_name") == "Import Charges @18%"
    assert line["extra"].get("allocation_ledger_amount") == 280028.0
    assert line["extra"].get("allocation_ledger_is_debit") is True
    assert line["extra"].get("allocation_parent_source") == "ALLLEDGERENTRIES.LIST"
