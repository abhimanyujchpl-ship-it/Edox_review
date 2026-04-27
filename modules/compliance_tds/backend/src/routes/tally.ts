import { Router } from "express";
import { SaxesParser } from "saxes";

export const tallyRouter = Router();

const DEFAULT_HOST = "127.0.0.1";
const DEFAULT_PORT = "9000";
const DEFAULT_TIMEOUT = 120000;

function escapeXml(value: unknown) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

function toTallyDate(value: unknown) {
  if (!value) return "";
  const s = String(value).trim();
  if (/^\d{8}$/.test(s)) return s;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s.replace(/-/g, "");
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return s.replace(/[^0-9]/g, "");
  const yyyy = d.getFullYear();
  const mm = String(d.getMonth() + 1).padStart(2, "0");
  const dd = String(d.getDate()).padStart(2, "0");
  return `${yyyy}${mm}${dd}`;
}

function buildEnvelope({
  id,
  companyName = "",
  staticVars = {},
  innerXml = ""
}: {
  id: string;
  companyName?: string;
  staticVars?: Record<string, string>;
  innerXml?: string;
}) {
  const vars = {
    SVEXPORTFORMAT: "$$SysName:XML",
    ...(companyName ? { SVCURRENTCOMPANY: companyName } : {}),
    ...staticVars
  };

  const staticVarsXml = Object.entries(vars)
    .map(([key, val]) => `<${key}>${escapeXml(val)}</${key}>`)
    .join("");

  return `<?xml version="1.0" encoding="utf-8"?>
<ENVELOPE>
  <HEADER>
    <VERSION>1</VERSION>
    <TALLYREQUEST>Export</TALLYREQUEST>
    <TYPE>Collection</TYPE>
    <ID>${escapeXml(id)}</ID>
  </HEADER>
  <BODY>
    <DESC>
      <STATICVARIABLES>${staticVarsXml}</STATICVARIABLES>
      ${innerXml}
    </DESC>
  </BODY>
</ENVELOPE>`;
}

function buildCollectionRequest({
  id,
  companyName,
  staticVars = {},
  collectionName,
  typeName,
  fetchFields,
  filtersXml = ""
}: {
  id: string;
  companyName: string;
  staticVars?: Record<string, string>;
  collectionName: string;
  typeName: string;
  fetchFields: string;
  filtersXml?: string;
}) {
  return buildEnvelope({
    id,
    companyName,
    staticVars,
    innerXml: `<TDL>
  <TDLMESSAGE>
    <COLLECTION NAME="${escapeXml(collectionName)}" ISMODIFY="No">
      <TYPE>${escapeXml(typeName)}</TYPE>
      ${filtersXml ? `<FILTERS>${filtersXml}</FILTERS>` : ""}
      <FETCH>${escapeXml(fetchFields)}</FETCH>
    </COLLECTION>
  </TDLMESSAGE>
</TDL>`
  });
}

async function postToTally({
  host,
  port,
  xml,
  timeout = DEFAULT_TIMEOUT
}: {
  host?: string;
  port?: string;
  xml: string;
  timeout?: number;
}) {
  const url = `http://${host || DEFAULT_HOST}:${port || DEFAULT_PORT}`;
  const controller = new AbortController();
  const timer = timeout > 0 ? setTimeout(() => controller.abort(), timeout) : null;

  try {
    const response = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/xml" },
      body: xml,
      signal: controller.signal
    });

    const text = await response.text();
    if (!response.ok) {
      throw new Error(`Tally request failed (${response.status} ${response.statusText})`);
    }
    return text;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function parseXml(raw: string) {
  try {
    const parser: any = new SaxesParser({ xmlns: false });
    const stack: Array<{ name: string; node: Record<string, unknown> }> = [];
    let root: Record<string, unknown> | null = null;
    let pendingText = "";

    const appendText = () => {
      const text = pendingText.trim();
      pendingText = "";
      if (!text || stack.length === 0) return;
      const current = stack[stack.length - 1].node;
      const existing = current["#text"];
      current["#text"] = existing ? `${String(existing)}${text}` : text;
    };

    const setChild = (parent: Record<string, unknown>, key: string, value: unknown) => {
      const existing = parent[key];
      if (existing === undefined) {
        parent[key] = value;
        return;
      }
      if (Array.isArray(existing)) {
        existing.push(value);
        return;
      }
      parent[key] = [existing, value];
    };

    parser.onopentag = (tag: any) => {
      appendText();
      const node: Record<string, unknown> = {};
      for (const [key, value] of Object.entries(tag.attributes ?? {})) {
        node[`@_${key}`] = value;
      }
      stack.push({ name: String(tag.name), node });
    };

    parser.ontext = (text: string) => {
      pendingText += text;
    };

    parser.oncdata = (text: string) => {
      pendingText += text;
    };

    parser.onclosetag = () => {
      appendText();
      const item = stack.pop();
      if (!item) return;

      const keys = Object.keys(item.node).filter((key) => key !== "#text");
      const value = keys.length === 0 && item.node["#text"] !== undefined ? item.node["#text"] : item.node;
      const parent = stack[stack.length - 1]?.node;

      if (!parent) {
        root = { [item.name]: value };
        return;
      }

      setChild(parent, item.name, value);
    };

    parser.write(raw || "").close();
    return root;
  } catch {
    return null;
  }
}

function flattenNode(node: any): any {
  if (node == null || typeof node !== "object") return node;
  if (Array.isArray(node)) return node.map(flattenNode);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(node)) {
    if (key.startsWith("@_") || key === "#text") continue;
    if (Array.isArray(value)) {
      out[key] = value.map(flattenNode);
    } else if (value && typeof value === "object") {
      out[key] = flattenNode(value);
    } else {
      out[key] = value;
    }
  }
  return out;
}

function collectRecords(node: any, tagName: string) {
  const wanted = String(tagName).toLowerCase();
  const wantedPlural = `${wanted}s`;
  const out: any[] = [];

  function walk(current: any) {
    if (current == null) return;
    if (Array.isArray(current)) {
      current.forEach(walk);
      return;
    }
    if (typeof current !== "object") return;

    for (const [key, value] of Object.entries(current)) {
      const lower = key.toLowerCase();
      if (lower === wanted || lower === wantedPlural) {
        if (Array.isArray(value)) {
          value.forEach((item) => out.push(flattenNode(item)));
        } else {
          out.push(flattenNode(value));
        }
      } else {
        walk(value);
      }
    }
  }

  walk(node);
  return out;
}

function snippet(raw: string, size = 500) {
  return String(raw || "").slice(0, size);
}

function envelopeBody(parsed: any) {
  return parsed?.ENVELOPE?.BODY?.DATA || parsed?.ENVELOPE?.BODY || parsed?.ENVELOPE || parsed;
}

function normalizeCompanyName(value: unknown) {
  return String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
}

function collectCompanyNames(node: any, raw: string) {
  const candidates = [
    ...collectRecords(node, "REMOTECOMPANY"),
    ...collectRecords(node, "COMPANY"),
    ...collectRecords(node, "COMPANYCONNECTNAME"),
    ...collectRecords(node, "SERVERCOMPANYNAME")
  ];

  const names = new Set<string>();
  const push = (value: unknown) => {
    const name = normalizeCompanyName(value);
    if (name) names.add(name);
  };

  for (const candidate of candidates) {
    if (typeof candidate === "string") {
      push(candidate);
      continue;
    }

    if (candidate && typeof candidate === "object") {
      const item = candidate as Record<string, unknown>;
      push(item.COMPANYCONNECTNAME ?? item.SERVERCOMPANYNAME ?? item.COMPANYNAME ?? item.NAME ?? item.name);
    }
  }

  if (names.size === 0) {
    const regex = /<(?:COMPANYCONNECTNAME|SERVERCOMPANYNAME|COMPANYNAME|NAME)>\s*([^<]+?)\s*<\/(?:COMPANYCONNECTNAME|SERVERCOMPANYNAME|COMPANYNAME|NAME)>/gi;
    for (const match of raw.matchAll(regex)) {
      push(match[1]);
    }
  }

  return [...names];
}

function mapLedger(x: any) {
  return {
    name: x.NAME || x.Name || "",
    parent: x.PARENT || "",
    openingBalance: x.OPENINGBALANCE || "",
    closingBalance: x.CLOSINGBALANCE || "",
    gstin: x.LEDGERGSTIN || x.GSTIN || "",
    address: x.ADDRESS || "",
    state: x.LEDSTATENAME || "",
    pincode: x.PINCODE || "",
    incomeTaxNumber: x.INCOMETAXNUMBER || "",
    mobile: x.LEDGERMOBILE || "",
    email: x.EMAIL || "",
    raw: x
  };
}

function mapStockItem(x: any) {
  return {
    name: x.NAME || "",
    parent: x.PARENT || "",
    category: x.CATEGORY || "",
    baseUnits: x.BASEUNITS || "",
    hsn: x.GSTDETAILS?.HSN || x.HSNCODE || "",
    taxability: x.GSTDETAILS?.TAXABILITY || "",
    openingBalance: x.OPENINGBALANCE || "",
    openingValue: x.OPENINGVALUE || "",
    raw: x
  };
}

function mapGroup(x: any) {
  return {
    name: x.NAME || "",
    parent: x.PARENT || "",
    isRevenue: x.ISREVENUE || "",
    basicGroupIsCalculable: x.BASICGROUPISCALCULABLE || "",
    raw: x
  };
}

function mapVoucherType(x: any) {
  return {
    name: x.NAME || "",
    parent: x.PARENT || "",
    numberingMethod: x.NUMBERINGMETHOD || "",
    raw: x
  };
}

function mapVoucher(x: any) {
  return {
    guid: x.GUID || "",
    date: x.DATE || "",
    effectiveDate: x.EFFECTIVEDATE || "",
    voucherType: x.VOUCHERTYPENAME || "",
    voucherNumber: x.VOUCHERNUMBER || "",
    partyLedgerName: x.PARTYLEDGERNAME || "",
    partyGstin: x.PARTYGSTIN || "",
    placeOfSupply: x.PLACEOFSUPPLY || "",
    reference: x.REFERENCE || "",
    narration: x.NARRATION || "",
    isCancelled: x.ISCANCELLED || "",
    isOptional: x.ISOPTIONAL || "",
    irn: x.IRN || "",
    irnAckNo: x.IRNACKNO || "",
    ewayBillNumber: x.EWAYBILLNUMBER || x.EWAYBILLNO || "",
    vehicleNumber: x.VEHICLENUMBER || "",
    transportMode: x.TRANSPORTMODE || "",
    transporterName: x.TRANSPORTERNAME || "",
    buyerName: x.BUYERNAME || "",
    consigneeName: x.CONSIGNEENAME || "",
    ledgerEntries: x.ALLLEDGERENTRIES || [],
    inventoryEntries: x.ALLINVENTORYENTRIES || [],
    raw: x
  };
}

function tallyClient(req: any) {
  const body = req.body || {};
  return {
    host: body.host || DEFAULT_HOST,
    port: body.port || DEFAULT_PORT,
    companyName: body.companyName || "",
    fromDate: toTallyDate(body.fromDate || ""),
    toDate: toTallyDate(body.toDate || ""),
    voucherType: body.voucherType || ""
  };
}

async function fetchLedgersFromTally(client: ReturnType<typeof tallyClient>) {
  const xml = buildCollectionRequest({
    id: "All Ledgers",
    companyName: client.companyName,
    collectionName: "All Ledgers",
    typeName: "Ledger",
    fetchFields: "NAME, PARENT, OPENINGBALANCE, CLOSINGBALANCE, LEDGERGSTIN, ADDRESS, LEDSTATENAME, PINCODE, INCOMETAXNUMBER, LEDGERMOBILE, EMAIL"
  });
  const raw = await postToTally({ host: client.host, port: client.port, xml });
  const parsed = parseXml(raw);
  const root = envelopeBody(parsed);
  const ledgers = collectRecords(root, "LEDGER").map(mapLedger);
  return { raw, parsed, items: ledgers };
}

async function fetchStockItemsFromTally(client: ReturnType<typeof tallyClient>) {
  const xml = buildCollectionRequest({
    id: "All Stock Items",
    companyName: client.companyName,
    collectionName: "All Stock Items",
    typeName: "StockItem",
    fetchFields: "NAME, PARENT, CATEGORY, BASEUNITS, GSTDETAILS.HSN, GSTDETAILS.TAXABILITY, OPENINGBALANCE, OPENINGVALUE"
  });
  const raw = await postToTally({ host: client.host, port: client.port, xml });
  const parsed = parseXml(raw);
  const root = envelopeBody(parsed);
  const stockItems = collectRecords(root, "STOCKITEM").map(mapStockItem);
  return { raw, parsed, items: stockItems };
}

async function fetchGroupsFromTally(client: ReturnType<typeof tallyClient>) {
  const xml = buildCollectionRequest({
    id: "All Groups",
    companyName: client.companyName,
    collectionName: "All Groups",
    typeName: "Group",
    fetchFields: "NAME, PARENT, ISREVENUE, BASICGROUPISCALCULABLE"
  });
  const raw = await postToTally({ host: client.host, port: client.port, xml });
  const parsed = parseXml(raw);
  const root = envelopeBody(parsed);
  const groups = collectRecords(root, "GROUP").map(mapGroup);
  return { raw, parsed, items: groups };
}

async function fetchVoucherTypesFromTally(client: ReturnType<typeof tallyClient>) {
  const xml = buildCollectionRequest({
    id: "All Voucher Types",
    companyName: client.companyName,
    collectionName: "All Voucher Types",
    typeName: "VoucherType",
    fetchFields: "NAME, PARENT, NUMBERINGMETHOD"
  });
  const raw = await postToTally({ host: client.host, port: client.port, xml });
  const parsed = parseXml(raw);
  const root = envelopeBody(parsed);
  const voucherTypes = collectRecords(root, "VOUCHERTYPE").map(mapVoucherType);
  return { raw, parsed, items: voucherTypes };
}

async function fetchVouchersFromTally(client: ReturnType<typeof tallyClient>) {
  const voucherTypeFilter = client.voucherType
    ? `<SYSTEM TYPE="Formulae" NAME="VoucherTypeFilter">$VOUCHERTYPENAME="${escapeXml(client.voucherType)}"</SYSTEM>`
    : "";

  const filters = client.voucherType ? "DateRange,VoucherTypeFilter" : "DateRange";

  const xml = buildCollectionRequest({
    id: "VouchersExport",
    companyName: client.companyName,
    staticVars: {
      SVFROMDATE: client.fromDate || "",
      SVTODATE: client.toDate || ""
    },
    collectionName: "VouchersExport",
    typeName: "Voucher",
    filtersXml: filters,
    fetchFields:
      [
        "GUID",
        "DATE",
        "EFFECTIVEDATE",
        "VOUCHERTYPENAME",
        "VOUCHERNUMBER",
        "PARTYLEDGERNAME",
        "PARTYGSTIN",
        "PLACEOFSUPPLY",
        "REFERENCE",
        "NARRATION",
        "ISCANCELLED",
        "ISOPTIONAL",
        "IRN",
        "IRNACKNO",
        "EWAYBILLNUMBER",
        "EWAYBILLNO",
        "VEHICLENUMBER",
        "TRANSPORTMODE",
        "TRANSPORTERNAME",
        "BUYERNAME",
        "CONSIGNEENAME",
        "ALLLEDGERENTRIES.LEDGERNAME",
        "ALLLEDGERENTRIES.AMOUNT",
        "ALLINVENTORYENTRIES.STOCKITEMNAME",
        "ALLINVENTORYENTRIES.ACTUALQTY",
        "ALLINVENTORYENTRIES.BILLEDQTY",
        "ALLINVENTORYENTRIES.RATE",
        "ALLINVENTORYENTRIES.AMOUNT",
        "ALLINVENTORYENTRIES.HSNCODE",
        "ALLINVENTORYENTRIES.DISCOUNT",
        "ALLINVENTORYENTRIES.GODOWNNAME",
        "ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.LEDGERNAME",
        "ALLINVENTORYENTRIES.ACCOUNTINGALLOCATIONS.AMOUNT"
      ].join(", ")
  }).replace("</TDLMESSAGE>", `${voucherTypeFilter}</TDLMESSAGE>`);

  const raw = await postToTally({ host: client.host, port: client.port, xml, timeout: 300000 });
  const parsed = parseXml(raw);
  const root = envelopeBody(parsed);
  const vouchers = collectRecords(root, "VOUCHER").map(mapVoucher);
  return { raw, parsed, items: vouchers };
}

async function testTallyConnection(client: ReturnType<typeof tallyClient>) {
  const xml = buildEnvelope({
    id: "List of Companies",
    innerXml: ""
  });
  const raw = await postToTally({ host: client.host, port: client.port, xml, timeout: 30000 });
  const parsed = parseXml(raw);
  const root = envelopeBody(parsed);
  const companies = collectCompanyNames(root, raw);

  const ledgers = collectRecords(root, "LEDGER").length;

  return {
    connected: true,
    companyLoaded: client.companyName ? ledgers > 0 : null,
    companiesFound: companies.slice(0, 25),
    ledgersFound: ledgers,
    rawSnippet: snippet(raw, 800)
  };
}

async function fetchCompaniesFromTally(client: ReturnType<typeof tallyClient>) {
  const xml = buildEnvelope({
    id: "List of Companies",
    innerXml: ""
  });
  const raw = await postToTally({ host: client.host, port: client.port, xml, timeout: 30000 });
  const parsed = parseXml(raw);
  const root = envelopeBody(parsed);
  const companies = collectCompanyNames(root, raw);

  return {
    raw,
    parsed,
    items: companies
  };
}

tallyRouter.get("/health", async (_req, res) => {
  res.json({ ok: true, service: "tally" });
});

tallyRouter.post("/test", async (req, res) => {
  try {
    const client = tallyClient(req);
    const result = await testTallyConnection(client);
    res.json(result);
  } catch (error) {
    res.status(500).json({
      connected: false,
      error: error instanceof Error ? error.message : "Tally connection failed"
    });
  }
});

tallyRouter.post("/companies", async (req, res) => {
  try {
    const client = tallyClient(req);
    const result = await fetchCompaniesFromTally(client);
    res.json({
      ok: true,
      count: result.items.length,
      companies: result.items,
      rawSnippet: snippet(result.raw, 800)
    });
  } catch (error) {
    res.status(500).json({
      ok: false,
      error: error instanceof Error ? error.message : "Company fetch failed"
    });
  }
});

tallyRouter.post("/fetch/ledgers", async (req, res) => {
  try {
    const client = tallyClient(req);
    const result = await fetchLedgersFromTally(client);
    res.json({
      ok: true,
      count: result.items.length,
      items: result.items,
      rawSnippet: snippet(result.raw, 800)
    });
  } catch (error) {
    res.status(500).json({
      ok: false,
      error: error instanceof Error ? error.message : "Ledger fetch failed"
    });
  }
});

tallyRouter.post("/fetch/stock-items", async (req, res) => {
  try {
    const client = tallyClient(req);
    const result = await fetchStockItemsFromTally(client);
    res.json({
      ok: true,
      count: result.items.length,
      items: result.items,
      rawSnippet: snippet(result.raw, 800)
    });
  } catch (error) {
    res.status(500).json({
      ok: false,
      error: error instanceof Error ? error.message : "Stock item fetch failed"
    });
  }
});

tallyRouter.post("/fetch/groups", async (req, res) => {
  try {
    const client = tallyClient(req);
    const result = await fetchGroupsFromTally(client);
    res.json({
      ok: true,
      count: result.items.length,
      items: result.items,
      rawSnippet: snippet(result.raw, 800)
    });
  } catch (error) {
    res.status(500).json({
      ok: false,
      error: error instanceof Error ? error.message : "Group fetch failed"
    });
  }
});

tallyRouter.post("/fetch/voucher-types", async (req, res) => {
  try {
    const client = tallyClient(req);
    const result = await fetchVoucherTypesFromTally(client);
    res.json({
      ok: true,
      count: result.items.length,
      items: result.items,
      rawSnippet: snippet(result.raw, 800)
    });
  } catch (error) {
    res.status(500).json({
      ok: false,
      error: error instanceof Error ? error.message : "Voucher type fetch failed"
    });
  }
});

tallyRouter.post("/fetch/vouchers", async (req, res) => {
  try {
    const client = tallyClient(req);
    if (!client.fromDate || !client.toDate) {
      return res.status(400).json({
        ok: false,
        error: "fromDate and toDate are required"
      });
    }

    const result = await fetchVouchersFromTally(client);
    res.json({
      ok: true,
      count: result.items.length,
      items: result.items,
      rawSnippet: snippet(result.raw, 800)
    });
  } catch (error) {
    res.status(500).json({
      ok: false,
      error: error instanceof Error ? error.message : "Voucher fetch failed"
    });
  }
});

tallyRouter.post("/sync/all", async (req, res) => {
  try {
    const client = tallyClient(req);
    const startedAt = new Date().toISOString();

    const [ledgers, stockItems, groups, voucherTypes, vouchers] = await Promise.all([
      fetchLedgersFromTally(client),
      fetchStockItemsFromTally(client),
      fetchGroupsFromTally(client),
      fetchVoucherTypesFromTally(client),
      client.fromDate && client.toDate ? fetchVouchersFromTally(client) : Promise.resolve({ items: [] })
    ]);

    res.json({
      ok: true,
      startedAt,
      finishedAt: new Date().toISOString(),
      summary: {
        ledgers: ledgers.items.length,
        stockItems: stockItems.items.length,
        groups: groups.items.length,
        voucherTypes: voucherTypes.items.length,
        vouchers: vouchers.items.length
      },
      data: {
        ledgers: ledgers.items,
        stockItems: stockItems.items,
        groups: groups.items,
        voucherTypes: voucherTypes.items,
        vouchers: vouchers.items
      }
    });
  } catch (error) {
    res.status(500).json({
      ok: false,
      error: error instanceof Error ? error.message : "Sync failed"
    });
  }
});
