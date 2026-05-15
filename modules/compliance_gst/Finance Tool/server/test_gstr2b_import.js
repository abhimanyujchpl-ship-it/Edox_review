const pool = require('./config/database');
const fs = require('fs');
const path = require('path');

// Import the parsing function from gstr2b routes
const stateCodeToName = {
  '01': 'Jammu & Kashmir', '02': 'Himachal Pradesh', '03': 'Punjab',
  '04': 'Chandigarh', '05': 'Uttarakhand', '06': 'Haryana', '07': 'Delhi',
  '08': 'Rajasthan', '09': 'Uttar Pradesh', '10': 'Bihar', '11': 'Sikkim',
  '12': 'Arunachal Pradesh', '13': 'Nagaland', '14': 'Manipur', '15': 'Mizoram',
  '16': 'Tripura', '17': 'Meghalaya', '18': 'Assam', '19': 'West Bengal',
  '20': 'Jharkhand', '21': 'Odisha', '22': 'Chhattisgarh', '23': 'Madhya Pradesh',
  '24': 'Gujarat', '26': 'Dadra & Nagar Haveli and Daman & Diu', '27': 'Maharashtra',
  '28': 'Andhra Pradesh (Old)', '29': 'Karnataka', '30': 'Goa', '31': 'Lakshadweep',
  '32': 'Kerala', '33': 'Tamil Nadu', '34': 'Puducherry', '35': 'Andaman & Nicobar',
  '36': 'Telangana', '37': 'Andhra Pradesh', '38': 'Ladakh', '97': 'Other Territory',
};

const parseGSTDate = (dateStr) => {
  if (!dateStr) return null;
  const parts = dateStr.split('-');
  if (parts.length === 3) {
    const [day, month, year] = parts;
    return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  }
  return null;
};

const parseGSTR2BJson = (jsonData) => {
  const records = [];
  const data = jsonData.data || jsonData;
  const returnPeriod = data.rtnprd || '';
  const gstin = data.gstin || '';

  const processB2BInvoices = (suppliers, documentType, isRejected = false) => {
    if (!suppliers || !Array.isArray(suppliers)) return;
    
    for (const supplier of suppliers) {
      const supplierGstin = supplier.ctin || '';
      const tradeName = supplier.trdnm || '';
      const supplierFilingPeriod = supplier.supprd || '';
      const supplierFilingDate = parseGSTDate(supplier.supfildt);
      
      const invoices = supplier.inv || [];
      for (const inv of invoices) {
        records.push({
          document_type: documentType,
          is_rejected: isRejected,
          supplier_gstin: supplierGstin,
          trade_name: tradeName,
          supplier_name: tradeName,
          supplier_filing_period: supplierFilingPeriod,
          supplier_filing_date: supplierFilingDate,
          invoice_number: inv.inum || '',
          invoice_date: parseGSTDate(inv.dt),
          invoice_value: parseFloat(inv.val || 0),
          place_of_supply: stateCodeToName[inv.pos] || inv.pos || '',
          reverse_charge: inv.rev || 'N',
          taxable_value: parseFloat(inv.txval || 0),
          igst: parseFloat(inv.igst || 0),
          cgst: parseFloat(inv.cgst || 0),
          sgst: parseFloat(inv.sgst || 0),
          cess: parseFloat(inv.cess || 0),
          itc_availability: inv.itcavl || 'Y',
          reason: inv.rsn || '',
          irn: inv.irn || null,
          irn_date: parseGSTDate(inv.irngendate),
          source_type: inv.srctyp || 'GSTR-1',
          ims_status: inv.imsStatus || null,
          raw_data: inv,
        });
      }
    }
  };

  // Process docdata (main ITC available data)
  if (data.docdata) {
    const docdata = data.docdata;
    processB2BInvoices(docdata.b2b, 'B2B', false);
    processB2BInvoices(docdata.b2ba, 'B2BA', false);
  }

  // Process docRejdata (Rejected documents)
  if (data.docRejdata) {
    const rejData = data.docRejdata;
    processB2BInvoices(rejData.b2b, 'B2B', true);
    processB2BInvoices(rejData.b2ba, 'B2BA', true);
  }

  return { records, returnPeriod, gstin };
};

(async () => {
  try {
    console.log('=== Testing GSTR-2B JSON Import ===\n');
    
    // Read sample JSON
    const jsonPath = path.join(__dirname, 'uploads/sample_gstr2b.json');
    const jsonContent = fs.readFileSync(jsonPath, 'utf-8');
    const jsonData = JSON.parse(jsonContent);
    
    console.log('Parsing GSTR-2B JSON...');
    const parsed = parseGSTR2BJson(jsonData);
    
    console.log(`Return Period: ${parsed.returnPeriod}`);
    console.log(`GSTIN: ${parsed.gstin}`);
    console.log(`Total Records: ${parsed.records.length}`);
    
    // Count by document type
    const counts = {};
    parsed.records.forEach(r => {
      const key = r.is_rejected ? `${r.document_type} (Rejected)` : r.document_type;
      counts[key] = (counts[key] || 0) + 1;
    });
    console.log('\nRecords by type:');
    Object.entries(counts).forEach(([type, count]) => {
      console.log(`  ${type}: ${count}`);
    });
    
    // Use client_id = 5 (BCCPL Test Company) and financial_year_id = 4
    const clientId = 5;
    const financialYearId = 4;
    const returnPeriod = parsed.returnPeriod;
    
    // First delete any existing data for this period
    console.log('\nClearing existing data...');
    await pool.query('DELETE FROM gstr2b_data WHERE client_id = $1 AND return_period = $2', [clientId, returnPeriod]);
    
    // Insert records
    console.log('Importing records...');
    let importedCount = 0;
    let errorCount = 0;
    
    for (const record of parsed.records) {
      try {
        await pool.query(
          `INSERT INTO gstr2b_data (
            client_id, financial_year_id, return_period, document_type, is_rejected,
            supplier_gstin, supplier_name, trade_name, supplier_filing_period, supplier_filing_date,
            invoice_number, invoice_date, invoice_value, place_of_supply, reverse_charge,
            taxable_value, igst, cgst, sgst, cess, itc_availability, reason,
            irn, irn_date, source_type, ims_status, raw_data
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27)`,
          [
            clientId, financialYearId, returnPeriod, record.document_type, record.is_rejected,
            record.supplier_gstin, record.supplier_name, record.trade_name, record.supplier_filing_period, record.supplier_filing_date,
            record.invoice_number, record.invoice_date, record.invoice_value, record.place_of_supply, record.reverse_charge,
            record.taxable_value, record.igst, record.cgst, record.sgst, record.cess, record.itc_availability, record.reason,
            record.irn, record.irn_date, record.source_type, record.ims_status, JSON.stringify(record.raw_data),
          ]
        );
        importedCount++;
      } catch (err) {
        errorCount++;
        if (errorCount <= 3) console.error(`  Error: ${err.message}`);
      }
    }
    
    console.log(`\n✅ Imported: ${importedCount} records`);
    if (errorCount > 0) console.log(`❌ Errors: ${errorCount} records`);
    
    // Verify
    const verify = await pool.query(
      `SELECT document_type, is_rejected, COUNT(*) as count, SUM(taxable_value) as total_taxable
       FROM gstr2b_data WHERE client_id = $1 AND return_period = $2
       GROUP BY document_type, is_rejected ORDER BY document_type`,
      [clientId, returnPeriod]
    );
    console.log('\nVerification - Records in database:');
    console.table(verify.rows);
    
  } catch (err) {
    console.error('Error:', err.message);
  } finally {
    await pool.end();
  }
})();
