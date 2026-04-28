/**
 * Streaming Import Utility
 * Process large Excel/CSV files in chunks without loading entire file into memory.
 */

const fs = require('fs');
const path = require('path');
const { Transform, pipeline } = require('stream');
const { promisify } = require('util');
const pool = require('../config/database');
const xlsx = require('xlsx');

const pipelineAsync = promisify(pipeline);

// Configuration
const CONFIG = {
  BATCH_SIZE: parseInt(process.env.IMPORT_BATCH_SIZE) || 1000,
  MAX_FILE_SIZE: parseInt(process.env.MAX_IMPORT_FILE_SIZE) || 100 * 1024 * 1024, // 100MB
  PROGRESS_INTERVAL: 500, // Report progress every 500 records
};

/**
 * Process JSON file in streaming mode
 */
const processJsonStream = async (filePath, processor, options = {}) => {
  const { onProgress, onError, batchSize = CONFIG.BATCH_SIZE } = options;
  
  let buffer = '';
  let batch = [];
  let totalProcessed = 0;
  let totalErrors = 0;
  let inArray = false;
  let depth = 0;
  
  const stats = fs.statSync(filePath);
  let bytesRead = 0;
  
  return new Promise((resolve, reject) => {
    const readStream = fs.createReadStream(filePath, { encoding: 'utf8' });
    
    readStream.on('data', async (chunk) => {
      buffer += chunk;
      bytesRead += chunk.length;
      
      // Try to extract complete JSON objects
      let startIndex = 0;
      
      for (let i = 0; i < buffer.length; i++) {
        const char = buffer[i];
        
        if (char === '[' && depth === 0) {
          inArray = true;
          startIndex = i + 1;
          depth++;
        } else if (char === '{') {
          depth++;
        } else if (char === '}') {
          depth--;
          
          if (depth === 1 && inArray) {
            // Complete object found
            try {
              const objStr = buffer.slice(startIndex, i + 1).trim();
              if (objStr && objStr !== ',') {
                const obj = JSON.parse(objStr.replace(/^,/, ''));
                batch.push(obj);
                
                if (batch.length >= batchSize) {
                  readStream.pause();
                  try {
                    await processor(batch);
                    totalProcessed += batch.length;
                    
                    if (onProgress && totalProcessed % CONFIG.PROGRESS_INTERVAL === 0) {
                      onProgress({
                        processed: totalProcessed,
                        errors: totalErrors,
                        progress: Math.round((bytesRead / stats.size) * 100),
                      });
                    }
                  } catch (err) {
                    totalErrors += batch.length;
                    if (onError) onError(err, batch);
                  }
                  batch = [];
                  readStream.resume();
                }
              }
              startIndex = i + 1;
            } catch (parseErr) {
              // Skip malformed object
              totalErrors++;
              startIndex = i + 1;
            }
          }
        } else if (char === ']' && depth === 1) {
          inArray = false;
          depth--;
        }
      }
      
      // Keep unprocessed part of buffer
      buffer = buffer.slice(startIndex);
    });
    
    readStream.on('end', async () => {
      // Process remaining batch
      if (batch.length > 0) {
        try {
          await processor(batch);
          totalProcessed += batch.length;
        } catch (err) {
          totalErrors += batch.length;
          if (onError) onError(err, batch);
        }
      }
      
      resolve({
        totalProcessed,
        totalErrors,
        filePath,
      });
    });
    
    readStream.on('error', reject);
  });
};

/**
 * Process CSV file in streaming mode
 */
const processCsvStream = async (filePath, processor, options = {}) => {
  const { 
    onProgress, 
    onError, 
    batchSize = CONFIG.BATCH_SIZE,
    delimiter = ',',
    hasHeader = true,
  } = options;
  
  let headers = null;
  let batch = [];
  let totalProcessed = 0;
  let totalErrors = 0;
  let lineNumber = 0;
  
  const stats = fs.statSync(filePath);
  let bytesRead = 0;
  
  return new Promise((resolve, reject) => {
    const readStream = fs.createReadStream(filePath, { encoding: 'utf8' });
    let buffer = '';
    
    readStream.on('data', async (chunk) => {
      buffer += chunk;
      bytesRead += chunk.length;
      
      const lines = buffer.split('\n');
      buffer = lines.pop(); // Keep incomplete line in buffer
      
      for (const line of lines) {
        lineNumber++;
        const trimmedLine = line.trim();
        if (!trimmedLine) continue;
        
        const values = parseCsvLine(trimmedLine, delimiter);
        
        if (hasHeader && !headers) {
          headers = values.map((h) => h.toLowerCase().replace(/[^a-z0-9_]/g, '_'));
          continue;
        }
        
        // Convert to object
        const obj = headers
          ? headers.reduce((acc, h, i) => ({ ...acc, [h]: values[i] || '' }), {})
          : values;
        
        batch.push(obj);
        
        if (batch.length >= batchSize) {
          readStream.pause();
          try {
            await processor(batch);
            totalProcessed += batch.length;
            
            if (onProgress && totalProcessed % CONFIG.PROGRESS_INTERVAL === 0) {
              onProgress({
                processed: totalProcessed,
                errors: totalErrors,
                progress: Math.round((bytesRead / stats.size) * 100),
              });
            }
          } catch (err) {
            totalErrors += batch.length;
            if (onError) onError(err, batch);
          }
          batch = [];
          readStream.resume();
        }
      }
    });
    
    readStream.on('end', async () => {
      // Process any remaining buffer
      if (buffer.trim()) {
        const values = parseCsvLine(buffer.trim(), delimiter);
        const obj = headers
          ? headers.reduce((acc, h, i) => ({ ...acc, [h]: values[i] || '' }), {})
          : values;
        batch.push(obj);
      }
      
      // Process remaining batch
      if (batch.length > 0) {
        try {
          await processor(batch);
          totalProcessed += batch.length;
        } catch (err) {
          totalErrors += batch.length;
          if (onError) onError(err, batch);
        }
      }
      
      resolve({
        totalProcessed,
        totalErrors,
        filePath,
      });
    });
    
    readStream.on('error', reject);
  });
};

/**
 * Parse a CSV line handling quoted values
 */
const parseCsvLine = (line, delimiter = ',') => {
  const result = [];
  let current = '';
  let inQuotes = false;
  
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    const nextChar = line[i + 1];
    
    if (char === '"' && !inQuotes) {
      inQuotes = true;
    } else if (char === '"' && inQuotes) {
      if (nextChar === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = false;
      }
    } else if (char === delimiter && !inQuotes) {
      result.push(current.trim());
      current = '';
    } else {
      current += char;
    }
  }
  
  result.push(current.trim());
  return result;
};

/**
 * Create batch inserter for a specific table
 */
const createBatchInserter = (tableName, columns, options = {}) => {
  const { onConflict = 'DO NOTHING', transform = null } = options;
  
  return async (batch) => {
    if (!batch || batch.length === 0) return;
    
    const transformedBatch = transform ? batch.map(transform) : batch;
    const validBatch = transformedBatch.filter(Boolean);
    
    if (validBatch.length === 0) return;
    
    // Build bulk insert query
    const placeholders = validBatch
      .map((_, rowIndex) => 
        `(${columns.map((_, colIndex) => `$${rowIndex * columns.length + colIndex + 1}`).join(', ')})`
      )
      .join(', ');
    
    const values = validBatch.flatMap((row) => columns.map((col) => row[col] ?? null));
    
    const query = `
      INSERT INTO ${tableName} (${columns.join(', ')})
      VALUES ${placeholders}
      ON CONFLICT ${onConflict}
    `;
    
    await pool.query(query, values);
  };
};

/**
 * Import GSTR-1 JSON file
 */
const importGstr1 = async (filePath, clientId, financialYearId, returnPeriod, onProgress) => {
  const columns = [
    'client_id', 'financial_year_id', 'return_period',
    'invoice_number', 'invoice_date', 'invoice_type',
    'receiver_gstin', 'receiver_name', 'taxable_value',
    'igst', 'cgst', 'sgst', 'cess', 'total_value', 'document_type',
  ];
  
  const transform = (item) => {
    if (!item.inum && !item.invoice_number) return null;
    
    return {
      client_id: clientId,
      financial_year_id: financialYearId,
      return_period: returnPeriod,
      invoice_number: item.inum || item.invoice_number,
      invoice_date: parseGstDate(item.idt || item.invoice_date),
      invoice_type: item.inv_typ || item.invoice_type || 'R',
      receiver_gstin: item.ctin || item.receiver_gstin,
      receiver_name: item.cname || item.receiver_name,
      taxable_value: parseFloat(item.txval || item.taxable_value) || 0,
      igst: parseFloat(item.iamt || item.igst) || 0,
      cgst: parseFloat(item.camt || item.cgst) || 0,
      sgst: parseFloat(item.samt || item.sgst) || 0,
      cess: parseFloat(item.csamt || item.cess) || 0,
      total_value: parseFloat(item.val || item.total_value) || 0,
      document_type: item.doc_type || 'Invoice',
    };
  };
  
  const inserter = createBatchInserter('gstr1_data', columns, { transform });
  
  return await processJsonStream(filePath, inserter, {
    batchSize: CONFIG.BATCH_SIZE,
    onProgress,
  });
};

/**
 * Import GSTR-2B JSON file
 */
const importGstr2b = async (filePath, clientId, financialYearId, returnPeriod, onProgress) => {
  const columns = [
    'client_id', 'financial_year_id', 'return_period',
    'invoice_number', 'invoice_date', 'invoice_type',
    'supplier_gstin', 'supplier_name', 'taxable_value',
    'igst', 'cgst', 'sgst', 'cess', 'total_value', 'itc_availability',
  ];
  
  const transform = (item) => {
    if (!item.inum && !item.invoice_number) return null;
    
    return {
      client_id: clientId,
      financial_year_id: financialYearId,
      return_period: returnPeriod,
      invoice_number: item.inum || item.invoice_number,
      invoice_date: parseGstDate(item.dt || item.invoice_date),
      invoice_type: item.typ || item.invoice_type || 'R',
      supplier_gstin: item.ctin || item.supplier_gstin,
      supplier_name: item.trdnm || item.supplier_name,
      taxable_value: parseFloat(item.txval || item.taxable_value) || 0,
      igst: parseFloat(item.iamt || item.igst) || 0,
      cgst: parseFloat(item.camt || item.cgst) || 0,
      sgst: parseFloat(item.samt || item.sgst) || 0,
      cess: parseFloat(item.csamt || item.cess) || 0,
      total_value: parseFloat(item.val || item.total_value) || 0,
      itc_availability: item.itc_avl || 'Y',
    };
  };
  
  const inserter = createBatchInserter('gstr2b_data', columns, { transform });
  
  return await processJsonStream(filePath, inserter, {
    batchSize: CONFIG.BATCH_SIZE,
    onProgress,
  });
};

/**
 * Import Books CSV/Excel data
 */
const importBooksData = async (filePath, clientId, financialYearId, type, onProgress) => {
  const tableName = type === 'sales' ? 'books_sales' : 'books_purchases';
  const columns = type === 'sales'
    ? ['client_id', 'financial_year_id', 'invoice_number', 'invoice_date', 
       'customer_gstin', 'customer_name', 'taxable_value', 'igst', 'cgst', 'sgst', 'total_value']
    : ['client_id', 'financial_year_id', 'invoice_number', 'invoice_date',
       'supplier_gstin', 'supplier_name', 'taxable_value', 'igst', 'cgst', 'sgst', 'total_value'];
  
  const transform = (row) => {
    const invoice = row.invoice_number || row.invoice_no || row.inv_no;
    if (!invoice) return null;
    
    const commonFields = {
      client_id: clientId,
      financial_year_id: financialYearId,
      invoice_number: invoice,
      invoice_date: parseExcelDate(row.invoice_date || row.date),
      taxable_value: parseFloat(row.taxable_value || row.taxable || row.basic) || 0,
      igst: parseFloat(row.igst || row.igst_amount) || 0,
      cgst: parseFloat(row.cgst || row.cgst_amount) || 0,
      sgst: parseFloat(row.sgst || row.sgst_amount) || 0,
      total_value: parseFloat(row.total_value || row.total || row.invoice_value) || 0,
    };
    
    if (type === 'sales') {
      return {
        ...commonFields,
        customer_gstin: row.customer_gstin || row.gstin || row.gst_no,
        customer_name: row.customer_name || row.customer || row.party_name,
      };
    } else {
      return {
        ...commonFields,
        supplier_gstin: row.supplier_gstin || row.gstin || row.gst_no,
        supplier_name: row.supplier_name || row.supplier || row.party_name,
      };
    }
  };
  
  const inserter = createBatchInserter(tableName, columns, { transform });
  
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.csv') {
    return await processCsvStream(filePath, inserter, {
      batchSize: CONFIG.BATCH_SIZE,
      onProgress,
    });
  } else {
    // For Excel, use a different approach (xlsx library with streaming)
    throw new Error('Excel streaming import requires xlsx library');
  }
};

/**
 * Parse GST date formats (DD-MM-YYYY or DD/MM/YYYY)
 */
const parseGstDate = (dateStr) => {
  if (!dateStr) return null;
  
  // Handle various date formats
  const formats = [
    /^(\d{2})[-/](\d{2})[-/](\d{4})$/, // DD-MM-YYYY
    /^(\d{4})[-/](\d{2})[-/](\d{2})$/, // YYYY-MM-DD
  ];
  
  for (const format of formats) {
    const match = String(dateStr).match(format);
    if (match) {
      if (format === formats[0]) {
        return `${match[3]}-${match[2]}-${match[1]}`; // Convert to YYYY-MM-DD
      }
      return dateStr;
    }
  }
  
  return dateStr;
};

/**
 * Parse Excel date (serial number or string)
 */
const parseExcelDate = (value) => {
  if (!value) return null;
  
  // Handle JS Date objects - use LOCAL time to preserve calendar date
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  
  // If it's a number (Excel serial date) - use xlsx library's correct conversion
  if (typeof value === 'number') {
    const parsed = xlsx.SSF.parse_date_code(value);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
    }
    return null;
  }
  
  return parseGstDate(value);
};

/**
 * Validate file before import
 */
const validateFile = (filePath) => {
  const stats = fs.statSync(filePath);
  
  if (stats.size > CONFIG.MAX_FILE_SIZE) {
    throw new Error(`File too large: ${(stats.size / 1024 / 1024).toFixed(2)}MB (max: ${CONFIG.MAX_FILE_SIZE / 1024 / 1024}MB)`);
  }
  
  const ext = path.extname(filePath).toLowerCase();
  const validExtensions = ['.json', '.csv', '.xlsx', '.xls'];
  
  if (!validExtensions.includes(ext)) {
    throw new Error(`Invalid file type: ${ext}. Supported: ${validExtensions.join(', ')}`);
  }
  
  return { size: stats.size, extension: ext };
};

module.exports = {
  CONFIG,
  processJsonStream,
  processCsvStream,
  createBatchInserter,
  importGstr1,
  importGstr2b,
  importBooksData,
  validateFile,
  parseGstDate,
  parseExcelDate,
};
