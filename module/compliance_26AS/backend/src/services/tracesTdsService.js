function clean(value) {
  return String(value ?? '').trim();
}

function parseDateDdMmYyyy(value) {
  const raw = clean(value).replace(/[^\d]/g, '');
  if (!/^\d{8}$/.test(raw)) return clean(value);
  const dd = raw.slice(0, 2);
  const mm = raw.slice(2, 4);
  const yyyy = raw.slice(4, 8);
  return `${yyyy}-${mm}-${dd}`;
}

function parseNumber(value) {
  const raw = clean(value).replace(/,/g, '');
  if (!raw) return 0;
  const normalized = raw.replace(/^0+(?=\d)/, '');
  const num = Number(normalized);
  return Number.isFinite(num) ? num : 0;
}

function toRow(cells, lineNo) {
  return {
    recordType: clean(cells[0]).toUpperCase(),
    cells: cells.map(clean),
    lineNo
  };
}

function toExportRows(parsed) {
  const rows = [];
  for (const batch of parsed.batches) {
    for (const challan of batch.challans) {
      if (!challan.deductees.length) {
        rows.push({
          batch_tan: batch.tan,
          batch_name: batch.name,
          challan_number: challan.challanNumber,
          challan_bsr_code: challan.bsrCode,
          challan_date: challan.challanDate,
          challan_total_amount: challan.totalAmount,
          challan_total_tds: challan.totalTds,
          deductee_name: '',
          deductee_pan: '',
          section_code: '',
          transaction_date: '',
          amount_paid: 0,
          tds_deducted: 0,
          tds_deposited: 0
        });
        continue;
      }
      for (const dd of challan.deductees) {
        rows.push({
          batch_tan: batch.tan,
          batch_name: batch.name,
          challan_number: challan.challanNumber,
          challan_bsr_code: challan.bsrCode,
          challan_date: challan.challanDate,
          challan_total_amount: challan.totalAmount,
          challan_total_tds: challan.totalTds,
          deductee_name: dd.name,
          deductee_pan: dd.pan,
          section_code: dd.sectionCode,
          transaction_date: dd.transactionDate,
          amount_paid: dd.amountPaid,
          tds_deducted: dd.tdsDeducted,
          tds_deposited: dd.tdsDeposited
        });
      }
    }
  }
  return rows;
}

function toCsv(rows) {
  const columns = [
    'batch_tan', 'batch_name', 'challan_number', 'challan_bsr_code', 'challan_date',
    'challan_total_amount', 'challan_total_tds', 'deductee_name', 'deductee_pan',
    'section_code', 'transaction_date', 'amount_paid', 'tds_deducted', 'tds_deposited'
  ];
  return [
    columns.join(','),
    ...rows.map((row) => columns.map((col) => `"${String(row[col] ?? '').replace(/"/g, '""')}"`).join(','))
  ].join('\n');
}

function parseTdsText(text) {
  const lines = String(text || '').split(/\r?\n/).filter((line) => clean(line));
  const records = lines.map((line, index) => toRow(line.split('^'), index + 1));

  const parsed = {
    fileHeader: null,
    batches: [],
    unlinkedDeductees: []
  };

  let currentBatch = null;
  let currentChallan = null;

  for (const row of records) {
    if (row.recordType === 'FH') {
      parsed.fileHeader = {
        lineNo: row.lineNo,
        fileVersion: clean(row.cells[1]),
        fileCreationDate: parseDateDdMmYyyy(row.cells[2]),
        raw: row.cells
      };
      continue;
    }

    if (row.recordType === 'BH') {
      currentBatch = {
        lineNo: row.lineNo,
        tan: clean(row.cells[1]),
        name: clean(row.cells[2]),
        address: clean(row.cells[3]),
        challans: []
      };
      parsed.batches.push(currentBatch);
      currentChallan = null;
      continue;
    }

    if (row.recordType === 'CD') {
      const challan = {
        lineNo: row.lineNo,
        challanNumber: clean(row.cells[1]),
        bsrCode: clean(row.cells[2]),
        challanDate: parseDateDdMmYyyy(row.cells[3]),
        totalAmount: parseNumber(row.cells[4]),
        totalTds: parseNumber(row.cells[5]),
        deductees: []
      };
      if (!currentBatch) {
        currentBatch = { lineNo: row.lineNo, tan: '', name: '', address: '', challans: [] };
        parsed.batches.push(currentBatch);
      }
      currentBatch.challans.push(challan);
      currentChallan = challan;
      continue;
    }

    if (row.recordType === 'DD') {
      const deductee = {
        lineNo: row.lineNo,
        serialNo: clean(row.cells[1]),
        name: clean(row.cells[2]),
        pan: clean(row.cells[3]),
        sectionCode: clean(row.cells[4]),
        transactionDate: parseDateDdMmYyyy(row.cells[5]),
        amountPaid: parseNumber(row.cells[6]),
        tdsDeducted: parseNumber(row.cells[7]),
        tdsDeposited: parseNumber(row.cells[8])
      };
      if (currentChallan) {
        currentChallan.deductees.push(deductee);
      } else {
        parsed.unlinkedDeductees.push(deductee);
      }
      continue;
    }
  }

  const summary = {
    challanCount: parsed.batches.reduce((sum, batch) => sum + batch.challans.length, 0),
    deducteeCount: parsed.batches.reduce((sum, batch) => sum + batch.challans.reduce((c, ch) => c + ch.deductees.length, 0), 0),
    totalTax: parsed.batches.reduce((sum, batch) => sum + batch.challans.reduce((c, ch) => c + ch.totalTds, 0), 0),
    unlinkedDeductees: parsed.unlinkedDeductees.length
  };

  const exportRows = toExportRows(parsed);
  return { ...parsed, summary, exportRows };
}

export const tracesTdsService = {
  parseFileBuffer(buffer) {
    const text = Buffer.isBuffer(buffer) ? buffer.toString('utf8') : String(buffer || '');
    return parseTdsText(text);
  },
  toXlsxLikeBuffer(parsed) {
    const csv = toCsv(parsed.exportRows || []);
    return Buffer.from(csv, 'utf8');
  }
};

