const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const PDFParser = require('pdf2json');
const pool = require('../config/database');
const authMiddleware = require('../middleware/auth');
const { createUploadRecord, finalizeUpload, recordValidationErrors } = require('../utils/uploadTracking');

const router = express.Router();
router.use(authMiddleware);

// Configure multer for file uploads
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const uploadDir = path.join(__dirname, '../uploads');
    if (!fs.existsSync(uploadDir)) {
      fs.mkdirSync(uploadDir, { recursive: true });
    }
    cb(null, uploadDir);
  },
  filename: (req, file, cb) => {
    cb(null, `gstr3b-${Date.now()}-${file.originalname}`);
  },
});

const upload = multer({
  storage,
  fileFilter: (req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (ext === '.pdf') {
      cb(null, true);
    } else {
      cb(new Error('Only PDF files are allowed'));
    }
  },
  limits: { fileSize: 10 * 1024 * 1024 },
});

// Create/update GSTR-3B table with is_frozen column
const ensureTable = async () => {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS gstr3b_data (
      id SERIAL PRIMARY KEY,
      client_id INTEGER REFERENCES clients(id) ON DELETE CASCADE,
      financial_year_id INTEGER REFERENCES financial_years(id),
      return_period VARCHAR(10) NOT NULL,
      
      -- Table 3.1 - Outward supplies
      outward_taxable_value DECIMAL(15, 2) DEFAULT 0,
      outward_taxable_igst DECIMAL(15, 2) DEFAULT 0,
      outward_taxable_cgst DECIMAL(15, 2) DEFAULT 0,
      outward_taxable_sgst DECIMAL(15, 2) DEFAULT 0,
      outward_taxable_cess DECIMAL(15, 2) DEFAULT 0,
      outward_zero_rated_value DECIMAL(15, 2) DEFAULT 0,
      outward_zero_rated_igst DECIMAL(15, 2) DEFAULT 0,
      outward_zero_rated DECIMAL(15, 2) DEFAULT 0,
      outward_nil_rated DECIMAL(15, 2) DEFAULT 0,
      outward_exempt DECIMAL(15, 2) DEFAULT 0,
      inward_reverse_charge_value DECIMAL(15, 2) DEFAULT 0,
      inward_reverse_charge DECIMAL(15, 2) DEFAULT 0,
      inward_reverse_charge_igst DECIMAL(15, 2) DEFAULT 0,
      inward_reverse_charge_cgst DECIMAL(15, 2) DEFAULT 0,
      inward_reverse_charge_sgst DECIMAL(15, 2) DEFAULT 0,
      inward_reverse_charge_cess DECIMAL(15, 2) DEFAULT 0,
      non_gst_outward DECIMAL(15, 2) DEFAULT 0,
      
      -- Table 3.2 - Interstate supplies to unregistered
      interstate_unreg_taxable DECIMAL(15, 2) DEFAULT 0,
      interstate_unreg_igst DECIMAL(15, 2) DEFAULT 0,
      interstate_comp_taxable DECIMAL(15, 2) DEFAULT 0,
      interstate_comp_igst DECIMAL(15, 2) DEFAULT 0,
      interstate_uin_taxable DECIMAL(15, 2) DEFAULT 0,
      interstate_uin_igst DECIMAL(15, 2) DEFAULT 0,
      
      -- Table 4 - Eligible ITC
      itc_import_goods_igst DECIMAL(15, 2) DEFAULT 0,
      itc_import_goods_cgst DECIMAL(15, 2) DEFAULT 0,
      itc_import_goods_sgst DECIMAL(15, 2) DEFAULT 0,
      itc_import_goods_cess DECIMAL(15, 2) DEFAULT 0,
      itc_import_services_igst DECIMAL(15, 2) DEFAULT 0,
      itc_import_services_cgst DECIMAL(15, 2) DEFAULT 0,
      itc_import_services_sgst DECIMAL(15, 2) DEFAULT 0,
      itc_import_services_cess DECIMAL(15, 2) DEFAULT 0,
      itc_reverse_charge_igst DECIMAL(15, 2) DEFAULT 0,
      itc_reverse_charge_cgst DECIMAL(15, 2) DEFAULT 0,
      itc_reverse_charge_sgst DECIMAL(15, 2) DEFAULT 0,
      itc_reverse_charge_cess DECIMAL(15, 2) DEFAULT 0,
      itc_isd_igst DECIMAL(15, 2) DEFAULT 0,
      itc_isd_cgst DECIMAL(15, 2) DEFAULT 0,
      itc_isd_sgst DECIMAL(15, 2) DEFAULT 0,
      itc_isd_cess DECIMAL(15, 2) DEFAULT 0,
      itc_other_igst DECIMAL(15, 2) DEFAULT 0,
      itc_other_cgst DECIMAL(15, 2) DEFAULT 0,
      itc_other_sgst DECIMAL(15, 2) DEFAULT 0,
      itc_other_cess DECIMAL(15, 2) DEFAULT 0,
      itc_igst DECIMAL(15, 2) DEFAULT 0,
      itc_cgst DECIMAL(15, 2) DEFAULT 0,
      itc_sgst DECIMAL(15, 2) DEFAULT 0,
      itc_cess DECIMAL(15, 2) DEFAULT 0,
      itc_reversed_igst DECIMAL(15, 2) DEFAULT 0,
      itc_reversed_cgst DECIMAL(15, 2) DEFAULT 0,
      itc_reversed_sgst DECIMAL(15, 2) DEFAULT 0,
      itc_reversed_cess DECIMAL(15, 2) DEFAULT 0,
      itc_reversed_other_igst DECIMAL(15, 2) DEFAULT 0,
      itc_reversed_other_cgst DECIMAL(15, 2) DEFAULT 0,
      itc_reversed_other_sgst DECIMAL(15, 2) DEFAULT 0,
      itc_reversed_other_cess DECIMAL(15, 2) DEFAULT 0,
      itc_net_igst DECIMAL(15, 2) DEFAULT 0,
      itc_net_cgst DECIMAL(15, 2) DEFAULT 0,
      itc_net_sgst DECIMAL(15, 2) DEFAULT 0,
      itc_net_cess DECIMAL(15, 2) DEFAULT 0,
      itc_ineligible_igst DECIMAL(15, 2) DEFAULT 0,
      itc_ineligible_cgst DECIMAL(15, 2) DEFAULT 0,
      itc_ineligible_sgst DECIMAL(15, 2) DEFAULT 0,
      itc_ineligible_cess DECIMAL(15, 2) DEFAULT 0,
      
      -- Table 5 - Exempt, Nil, Non-GST inward supplies
      exempt_inter DECIMAL(15, 2) DEFAULT 0,
      exempt_intra DECIMAL(15, 2) DEFAULT 0,
      nil_inter DECIMAL(15, 2) DEFAULT 0,
      nil_intra DECIMAL(15, 2) DEFAULT 0,
      non_gst_inter DECIMAL(15, 2) DEFAULT 0,
      non_gst_intra DECIMAL(15, 2) DEFAULT 0,
      
      -- Interest and late fee
      interest_igst DECIMAL(15, 2) DEFAULT 0,
      interest_cgst DECIMAL(15, 2) DEFAULT 0,
      interest_sgst DECIMAL(15, 2) DEFAULT 0,
      interest_cess DECIMAL(15, 2) DEFAULT 0,
      late_fee_cgst DECIMAL(15, 2) DEFAULT 0,
      late_fee_sgst DECIMAL(15, 2) DEFAULT 0,
      
      -- Table 6.1 - Payment of tax
      tax_payable_igst DECIMAL(15, 2) DEFAULT 0,
      tax_payable_cgst DECIMAL(15, 2) DEFAULT 0,
      tax_payable_sgst DECIMAL(15, 2) DEFAULT 0,
      tax_payable_cess DECIMAL(15, 2) DEFAULT 0,
      tax_paid_cash_igst DECIMAL(15, 2) DEFAULT 0,
      tax_paid_cash_cgst DECIMAL(15, 2) DEFAULT 0,
      tax_paid_cash_sgst DECIMAL(15, 2) DEFAULT 0,
      tax_paid_cash_cess DECIMAL(15, 2) DEFAULT 0,
      tax_paid_itc_igst DECIMAL(15, 2) DEFAULT 0,
      tax_paid_itc_cgst DECIMAL(15, 2) DEFAULT 0,
      tax_paid_itc_sgst DECIMAL(15, 2) DEFAULT 0,
      tax_paid_itc_cess DECIMAL(15, 2) DEFAULT 0,
      tax_payable_rcm_igst DECIMAL(15, 2) DEFAULT 0,
      tax_payable_rcm_cgst DECIMAL(15, 2) DEFAULT 0,
      tax_payable_rcm_sgst DECIMAL(15, 2) DEFAULT 0,
      tax_payable_rcm_cess DECIMAL(15, 2) DEFAULT 0,
      tax_paid_cash_rcm_igst DECIMAL(15, 2) DEFAULT 0,
      tax_paid_cash_rcm_cgst DECIMAL(15, 2) DEFAULT 0,
      tax_paid_cash_rcm_sgst DECIMAL(15, 2) DEFAULT 0,
      tax_paid_cash_rcm_cess DECIMAL(15, 2) DEFAULT 0,
      interest DECIMAL(15, 2) DEFAULT 0,
      late_fee DECIMAL(15, 2) DEFAULT 0,
      
      -- Filing info
      filing_status VARCHAR(20) DEFAULT 'Not Filed',
      filing_date DATE,
      arn VARCHAR(50),
      gstin VARCHAR(15),
      legal_name VARCHAR(255),
      trade_name VARCHAR(255),
      
      -- Freeze status
      is_frozen BOOLEAN DEFAULT FALSE,
      
      created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
      
      UNIQUE(client_id, return_period)
    );
  `);
  
  // Add is_frozen column if not exists
  await pool.query(`
    DO $$ 
    BEGIN 
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'is_frozen') THEN
        ALTER TABLE gstr3b_data ADD COLUMN is_frozen BOOLEAN DEFAULT FALSE;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'gstin') THEN
        ALTER TABLE gstr3b_data ADD COLUMN gstin VARCHAR(15);
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'legal_name') THEN
        ALTER TABLE gstr3b_data ADD COLUMN legal_name VARCHAR(255);
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'trade_name') THEN
        ALTER TABLE gstr3b_data ADD COLUMN trade_name VARCHAR(255);
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'outward_taxable_value') THEN
        ALTER TABLE gstr3b_data ADD COLUMN outward_taxable_value DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'inward_reverse_charge_value') THEN
        ALTER TABLE gstr3b_data ADD COLUMN inward_reverse_charge_value DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'inward_reverse_charge_cgst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN inward_reverse_charge_cgst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'inward_reverse_charge_sgst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN inward_reverse_charge_sgst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'non_gst_outward') THEN
        ALTER TABLE gstr3b_data ADD COLUMN non_gst_outward DECIMAL(15, 2) DEFAULT 0;
      END IF;
      -- Section 3.1.1 ECO columns
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'eco_taxable_value_i') THEN
        ALTER TABLE gstr3b_data ADD COLUMN eco_taxable_value_i DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'eco_igst_i') THEN
        ALTER TABLE gstr3b_data ADD COLUMN eco_igst_i DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'eco_cgst_i') THEN
        ALTER TABLE gstr3b_data ADD COLUMN eco_cgst_i DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'eco_sgst_i') THEN
        ALTER TABLE gstr3b_data ADD COLUMN eco_sgst_i DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'eco_cess_i') THEN
        ALTER TABLE gstr3b_data ADD COLUMN eco_cess_i DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'eco_taxable_value_ii') THEN
        ALTER TABLE gstr3b_data ADD COLUMN eco_taxable_value_ii DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'eco_igst_ii') THEN
        ALTER TABLE gstr3b_data ADD COLUMN eco_igst_ii DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'eco_cgst_ii') THEN
        ALTER TABLE gstr3b_data ADD COLUMN eco_cgst_ii DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'eco_sgst_ii') THEN
        ALTER TABLE gstr3b_data ADD COLUMN eco_sgst_ii DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'eco_cess_ii') THEN
        ALTER TABLE gstr3b_data ADD COLUMN eco_cess_ii DECIMAL(15, 2) DEFAULT 0;
      END IF;
      -- Additional missing columns
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'outward_zero_rated_value') THEN
        ALTER TABLE gstr3b_data ADD COLUMN outward_zero_rated_value DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'outward_nil_rated_value') THEN
        ALTER TABLE gstr3b_data ADD COLUMN outward_nil_rated_value DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'outward_nil_rated_igst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN outward_nil_rated_igst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'outward_nil_rated_cgst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN outward_nil_rated_cgst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'outward_nil_rated_sgst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN outward_nil_rated_sgst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'outward_nil_rated_cess') THEN
        ALTER TABLE gstr3b_data ADD COLUMN outward_nil_rated_cess DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'interstate_uin_taxable') THEN
        ALTER TABLE gstr3b_data ADD COLUMN interstate_uin_taxable DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'interstate_uin_igst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN interstate_uin_igst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'itc_reversed_other_igst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN itc_reversed_other_igst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'itc_reversed_other_cgst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN itc_reversed_other_cgst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'itc_reversed_other_sgst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN itc_reversed_other_sgst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'itc_reversed_other_cess') THEN
        ALTER TABLE gstr3b_data ADD COLUMN itc_reversed_other_cess DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'itc_ineligible_other_igst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN itc_ineligible_other_igst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'itc_ineligible_other_cgst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN itc_ineligible_other_cgst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'itc_ineligible_other_sgst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN itc_ineligible_other_sgst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'itc_ineligible_other_cess') THEN
        ALTER TABLE gstr3b_data ADD COLUMN itc_ineligible_other_cess DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'tax_payable_rcm_igst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN tax_payable_rcm_igst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'tax_payable_rcm_cgst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN tax_payable_rcm_cgst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'tax_payable_rcm_sgst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN tax_payable_rcm_sgst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'tax_payable_rcm_cess') THEN
        ALTER TABLE gstr3b_data ADD COLUMN tax_payable_rcm_cess DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'tax_paid_cash_rcm_igst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN tax_paid_cash_rcm_igst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'tax_paid_cash_rcm_cgst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN tax_paid_cash_rcm_cgst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'tax_paid_cash_rcm_sgst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN tax_paid_cash_rcm_sgst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'tax_paid_cash_rcm_cess') THEN
        ALTER TABLE gstr3b_data ADD COLUMN tax_paid_cash_rcm_cess DECIMAL(15, 2) DEFAULT 0;
      END IF;
    END $$;
  `);
};

let gstr3bSchemaReadyPromise = ensureTable().catch((error) => {
  console.error('gstr3b ensureTable:', error);
});

router.use(async (req, res, next) => {
  if (gstr3bSchemaReadyPromise) {
    await gstr3bSchemaReadyPromise;
    gstr3bSchemaReadyPromise = null;
  }
  next();
});

// Parse number from string
const parseNumber = (str) => {
  if (!str || str === '-') return 0;
  const cleaned = String(str).replace(/[^\d.-]/g, '');
  return parseFloat(cleaned) || 0;
};

// Parse GSTR-3B PDF
const parseGSTR3BPDF = (filePath) => {
  return new Promise((resolve, reject) => {
    const pdfParser = new PDFParser();
    
    pdfParser.on('pdfParser_dataError', err => reject(err.parserError));
    
    pdfParser.on('pdfParser_dataReady', pdfData => {
      try {
        // Extract all text items with positions
        const allTexts = [];
        pdfData.Pages?.forEach((page, pageIndex) => {
          page.Texts?.forEach(textItem => {
            const text = decodeURIComponent(textItem.R?.[0]?.T || '');
            if (text.trim()) {
              allTexts.push({
                text: text.trim(),
                page: pageIndex,
                x: textItem.x,
                y: textItem.y
              });
            }
          });
        });
        
        // Join all text for pattern matching
        const fullText = allTexts.map(t => t.text).join('\n');
        
        const data = {
          // Filing info
          gstin: '',
          legal_name: '',
          trade_name: '',
          arn: '',
          filing_date: null,
          return_period: '',
          filing_status: 'Filed',
          
          // Table 3.1 - Outward Supplies
          outward_taxable_value: 0,
          outward_taxable_igst: 0,
          outward_taxable_cgst: 0,
          outward_taxable_sgst: 0,
          outward_taxable_cess: 0,
          outward_zero_rated: 0,
          outward_nil_rated: 0,
          inward_reverse_charge_value: 0,
          inward_reverse_charge_igst: 0,
          inward_reverse_charge_cgst: 0,
          inward_reverse_charge_sgst: 0,
          inward_reverse_charge_cess: 0,
          non_gst_outward: 0,
          
          // Table 3.2 - Interstate supplies
          interstate_unreg_taxable: 0,
          interstate_unreg_igst: 0,
          interstate_comp_taxable: 0,
          interstate_comp_igst: 0,
          
          // Table 4 - Eligible ITC
          itc_import_goods_igst: 0,
          itc_import_goods_cgst: 0,
          itc_import_goods_sgst: 0,
          itc_import_goods_cess: 0,
          itc_import_services_igst: 0,
          itc_import_services_cgst: 0,
          itc_import_services_sgst: 0,
          itc_import_services_cess: 0,
          itc_reverse_charge_igst: 0,
          itc_reverse_charge_cgst: 0,
          itc_reverse_charge_sgst: 0,
          itc_reverse_charge_cess: 0,
          itc_isd_igst: 0,
          itc_isd_cgst: 0,
          itc_isd_sgst: 0,
          itc_isd_cess: 0,
          itc_other_igst: 0,
          itc_other_cgst: 0,
          itc_other_sgst: 0,
          itc_other_cess: 0,
          itc_reversed_igst: 0,
          itc_reversed_cgst: 0,
          itc_reversed_sgst: 0,
          itc_reversed_cess: 0,
          itc_net_igst: 0,
          itc_net_cgst: 0,
          itc_net_sgst: 0,
          itc_net_cess: 0,
          itc_ineligible_igst: 0,
          itc_ineligible_cgst: 0,
          itc_ineligible_sgst: 0,
          itc_ineligible_cess: 0,
          
          // Table 5
          exempt_inter: 0,
          exempt_intra: 0,
          non_gst_inter: 0,
          non_gst_intra: 0,
          
          // Table 6.1 - Tax Payment
          tax_payable_igst: 0,
          tax_payable_cgst: 0,
          tax_payable_sgst: 0,
          tax_payable_cess: 0,
          tax_paid_cash_igst: 0,
          tax_paid_cash_cgst: 0,
          tax_paid_cash_sgst: 0,
          tax_paid_cash_cess: 0,
          tax_paid_itc_igst: 0,
          tax_paid_itc_cgst: 0,
          tax_paid_itc_sgst: 0,
          tax_paid_itc_cess: 0,
          tax_payable_rcm_igst: 0,
          tax_payable_rcm_cgst: 0,
          tax_payable_rcm_sgst: 0,
          tax_payable_rcm_cess: 0,
          tax_paid_cash_rcm_igst: 0,
          tax_paid_cash_rcm_cgst: 0,
          tax_paid_cash_rcm_sgst: 0,
          tax_paid_cash_rcm_cess: 0,
          interest_igst: 0,
          interest_cgst: 0,
          interest_sgst: 0,
          interest_cess: 0,
          late_fee_cgst: 0,
          late_fee_sgst: 0,
        };
        
        // Extract GSTIN
        for (let i = 0; i < allTexts.length; i++) {
          if (allTexts[i].text === 'supplier' && allTexts[i+1]) {
            const gstin = allTexts[i+1].text;
            if (/^\d{2}[A-Z]{5}\d{4}[A-Z]\d[A-Z\d][A-Z\d]$/.test(gstin)) {
              data.gstin = gstin;
            }
          }
        }
        
        // Extract ARN (format: AB290425385891L)
        for (let i = 0; i < allTexts.length; i++) {
          if (allTexts[i].text === '2(c).' && allTexts[i+1]?.text === 'ARN' && allTexts[i+2]) {
            const arnCandidate = allTexts[i+2].text;
            if (/^[A-Z]{2}\d+[A-Z]$/.test(arnCandidate)) {
              data.arn = arnCandidate;
            }
          }
        }
        
        // Extract Legal Name (after "2(a). Legal name of the registered person")
        for (let i = 0; i < allTexts.length; i++) {
          if (allTexts[i].text === '2(a).' && allTexts[i+1]?.text === 'Legal') {
            // Find "person" and then collect the name until "2(b)."
            for (let j = i; j < Math.min(i + 15, allTexts.length); j++) {
              if (allTexts[j].text === 'person') {
                let name = '';
                for (let k = j + 1; k < Math.min(j + 10, allTexts.length); k++) {
                  if (allTexts[k].text.match(/^2\(b\)\.?$/)) break;
                  name += (name ? ' ' : '') + allTexts[k].text;
                }
                data.legal_name = name;
                break;
              }
            }
            break;
          }
        }
        
        // Extract Trade Name (after "2(b). Trade name, if any")
        for (let i = 0; i < allTexts.length; i++) {
          if (allTexts[i].text === '2(b).' && allTexts[i+1]?.text === 'Trade') {
            // Find "any" and then collect the name until "2(c)."
            for (let j = i; j < Math.min(i + 15, allTexts.length); j++) {
              if (allTexts[j].text === 'any') {
                let name = '';
                for (let k = j + 1; k < Math.min(j + 10, allTexts.length); k++) {
                  if (allTexts[k].text.match(/^2\(c\)\.?$/)) break;
                  name += (name ? ' ' : '') + allTexts[k].text;
                }
                data.trade_name = name;
                break;
              }
            }
            break;
          }
        }
        
        // Extract Date of ARN
        for (let i = 0; i < allTexts.length; i++) {
          if (allTexts[i].text === '2(d).' && allTexts[i+1]?.text === 'Date') {
            // Look for date pattern
            for (let j = i; j < Math.min(i + 10, allTexts.length); j++) {
              const dateMatch = allTexts[j].text.match(/(\d{2})\/(\d{2})\/(\d{4})/);
              if (dateMatch) {
                data.filing_date = `${dateMatch[3]}-${dateMatch[2]}-${dateMatch[1]}`;
                break;
              }
            }
          }
        }
        
        // Extract Period
        for (let i = 0; i < allTexts.length; i++) {
          if (allTexts[i].text === 'Period' && allTexts[i+1]) {
            const month = allTexts[i+1].text;
            const monthMap = {
              'January': '01', 'February': '02', 'March': '03', 'April': '04',
              'May': '05', 'June': '06', 'July': '07', 'August': '08',
              'September': '09', 'October': '10', 'November': '11', 'December': '12'
            };
            if (monthMap[month]) {
              // Look for year
              for (let j = 0; j < allTexts.length; j++) {
                if (allTexts[j].text === 'Year' && allTexts[j+1]) {
                  const yearStr = allTexts[j+1].text; // e.g., "2025-26"
                  const fyMatch = yearStr.match(/^(\d{4})-(\d{2,4})$/);
                  if (fyMatch) {
                    const firstYear = parseInt(fyMatch[1]);
                    const secondYearPart = fyMatch[2];
                    // Handle both "2025-26" (2-digit suffix) and "2025-2026" (4-digit suffix)
                    const secondYear = secondYearPart.length === 2
                      ? Math.floor(firstYear / 100) * 100 + parseInt(secondYearPart)
                      : parseInt(secondYearPart);
                    // In Indian FY: Jan(01), Feb(02), Mar(03) belong to the SECOND calendar year
                    // e.g. FY "2025-26", January → 2026; FY "2025-26", April → 2025
                    const monthNum = parseInt(monthMap[month]);
                    const calendarYear = monthNum <= 3 ? secondYear : firstYear;
                    data.return_period = monthMap[month] + calendarYear;
                  } else {
                    // Fallback: plain 4-digit year string
                    const yearMatch = yearStr.match(/(\d{4})/);
                    if (yearMatch) {
                      data.return_period = monthMap[month] + yearMatch[1];
                    }
                  }
                }
              }
            }
          }
        }
        
        // Parse numbers by finding patterns
        // Table 3.1(a) - Outward taxable supplies
        for (let i = 0; i < allTexts.length; i++) {
          if (allTexts[i].text === 'exempted)' && allTexts[i+1]) {
            // Next 5 numbers are: Taxable Value, IGST, CGST, SGST, CESS
            let numIndex = 0;
            for (let j = i + 1; j < Math.min(i + 20, allTexts.length) && numIndex < 5; j++) {
              const num = parseNumber(allTexts[j].text);
              if (!isNaN(num) && allTexts[j].text.match(/[\d.]+/)) {
                if (numIndex === 0) data.outward_taxable_value = num;
                else if (numIndex === 1) data.outward_taxable_igst = num;
                else if (numIndex === 2) data.outward_taxable_cgst = num;
                else if (numIndex === 3) data.outward_taxable_sgst = num;
                else if (numIndex === 4) data.outward_taxable_cess = num;
                numIndex++;
              }
            }
            break;
          }
        }
        
        // Table 3.1(b) - Zero rated
        for (let i = 0; i < allTexts.length; i++) {
          if (allTexts[i].text === 'rated)' && allTexts[i-1]?.text === '(zero') {
            let numIndex = 0;
            for (let j = i + 1; j < Math.min(i + 10, allTexts.length) && numIndex < 2; j++) {
              const num = parseNumber(allTexts[j].text);
              if (!isNaN(num) && allTexts[j].text.match(/[\d.]+/)) {
                if (numIndex === 0) data.outward_zero_rated = num;
                numIndex++;
              }
            }
            break;
          }
        }
        
        // Table 3.1(d) - Inward supplies (reverse charge)
        for (let i = 0; i < allTexts.length; i++) {
          if (allTexts[i].text === 'charge)' && allTexts[i-1]?.text === 'reverse') {
            let numIndex = 0;
            for (let j = i + 1; j < Math.min(i + 20, allTexts.length) && numIndex < 5; j++) {
              const num = parseNumber(allTexts[j].text);
              if (!isNaN(num) && allTexts[j].text.match(/[\d.]+/)) {
                if (numIndex === 0) data.inward_reverse_charge_value = num;
                else if (numIndex === 1) data.inward_reverse_charge_igst = num;
                else if (numIndex === 2) data.inward_reverse_charge_cgst = num;
                else if (numIndex === 3) data.inward_reverse_charge_sgst = num;
                else if (numIndex === 4) data.inward_reverse_charge_cess = num;
                numIndex++;
              }
            }
            break;
          }
        }
        
        // Table 3.2 - Interstate supplies
        for (let i = 0; i < allTexts.length; i++) {
          if (allTexts[i].text === 'Unregistered' && allTexts[i+1]?.text === 'Persons') {
            let numIndex = 0;
            for (let j = i + 2; j < Math.min(i + 10, allTexts.length) && numIndex < 2; j++) {
              const num = parseNumber(allTexts[j].text);
              if (!isNaN(num) && allTexts[j].text.match(/[\d.]+/)) {
                if (numIndex === 0) data.interstate_unreg_taxable = num;
                else if (numIndex === 1) data.interstate_unreg_igst = num;
                numIndex++;
              }
            }
          }
          if (allTexts[i].text === 'Composition' && allTexts[i+1]?.text === 'Taxable') {
            let numIndex = 0;
            for (let j = i + 2; j < Math.min(i + 10, allTexts.length) && numIndex < 2; j++) {
              const num = parseNumber(allTexts[j].text);
              if (!isNaN(num) && allTexts[j].text.match(/[\d.]+/)) {
                if (numIndex === 0) data.interstate_comp_taxable = num;
                else if (numIndex === 1) data.interstate_comp_igst = num;
                numIndex++;
              }
            }
          }
        }
        
        // Table 4 - ITC
        // (1) Import of goods
        for (let i = 0; i < allTexts.length; i++) {
          if (allTexts[i].text === 'goods' && allTexts[i-1]?.text === 'of' && allTexts[i-2]?.text === 'Import') {
            let numIndex = 0;
            for (let j = i + 1; j < Math.min(i + 15, allTexts.length) && numIndex < 4; j++) {
              const num = parseNumber(allTexts[j].text);
              if (!isNaN(num) && allTexts[j].text.match(/[\d.]+/)) {
                if (numIndex === 0) data.itc_import_goods_igst = num;
                else if (numIndex === 1) data.itc_import_goods_cgst = num;
                else if (numIndex === 2) data.itc_import_goods_sgst = num;
                else if (numIndex === 3) data.itc_import_goods_cess = num;
                numIndex++;
              }
            }
          }
        }
        
        // (3) Inward supplies liable to reverse charge
        for (let i = 0; i < allTexts.length; i++) {
          if (allTexts[i].text === 'above)' && allTexts[i-1]?.text === '2') {
            let numIndex = 0;
            for (let j = i + 1; j < Math.min(i + 15, allTexts.length) && numIndex < 4; j++) {
              const num = parseNumber(allTexts[j].text);
              if (!isNaN(num) && allTexts[j].text.match(/[\d.]+/)) {
                if (numIndex === 0) data.itc_reverse_charge_igst = num;
                else if (numIndex === 1) data.itc_reverse_charge_cgst = num;
                else if (numIndex === 2) data.itc_reverse_charge_sgst = num;
                else if (numIndex === 3) data.itc_reverse_charge_cess = num;
                numIndex++;
              }
            }
          }
        }
        
        // (5) All other ITC
        for (let i = 0; i < allTexts.length; i++) {
          if (allTexts[i].text === 'ITC' && allTexts[i-1]?.text === 'other' && allTexts[i-2]?.text === 'All') {
            let numIndex = 0;
            for (let j = i + 1; j < Math.min(i + 15, allTexts.length) && numIndex < 4; j++) {
              const num = parseNumber(allTexts[j].text);
              if (!isNaN(num) && allTexts[j].text.match(/[\d.]+/)) {
                if (numIndex === 0) data.itc_other_igst = num;
                else if (numIndex === 1) data.itc_other_cgst = num;
                else if (numIndex === 2) data.itc_other_sgst = num;
                else if (numIndex === 3) data.itc_other_cess = num;
                numIndex++;
              }
            }
          }
        }
        
        // C. Net ITC available
        for (let i = 0; i < allTexts.length; i++) {
          if (allTexts[i].text === 'B)' && allTexts[i-1]?.text === '(A-') {
            let numIndex = 0;
            for (let j = i + 1; j < Math.min(i + 15, allTexts.length) && numIndex < 4; j++) {
              const num = parseNumber(allTexts[j].text);
              if (!isNaN(num) && allTexts[j].text.match(/[\d.]+/)) {
                if (numIndex === 0) data.itc_net_igst = num;
                else if (numIndex === 1) data.itc_net_cgst = num;
                else if (numIndex === 2) data.itc_net_sgst = num;
                else if (numIndex === 3) data.itc_net_cess = num;
                numIndex++;
              }
            }
          }
        }
        
        // Table 5 - Exempt supplies
        for (let i = 0; i < allTexts.length; i++) {
          if (allTexts[i].text === 'supply' && allTexts[i-1]?.text === 'rated') {
            let numIndex = 0;
            for (let j = i + 1; j < Math.min(i + 10, allTexts.length) && numIndex < 2; j++) {
              const num = parseNumber(allTexts[j].text);
              if (!isNaN(num) && allTexts[j].text.match(/[\d.]+/)) {
                if (numIndex === 0) data.exempt_inter = num;
                else if (numIndex === 1) data.exempt_intra = num;
                numIndex++;
              }
            }
          }
          if (allTexts[i].text === 'supply' && allTexts[i-1]?.text === 'GST') {
            let numIndex = 0;
            for (let j = i + 1; j < Math.min(i + 10, allTexts.length) && numIndex < 2; j++) {
              const num = parseNumber(allTexts[j].text);
              if (!isNaN(num) && allTexts[j].text.match(/[\d.]+/)) {
                if (numIndex === 0) data.non_gst_inter = num;
                else if (numIndex === 1) data.non_gst_intra = num;
                numIndex++;
              }
            }
          }
        }
        
        // Table 6.1 - Tax Payment
        // Parse numbers carefully - PDF splits "193635.00" as "193635.0" and "0"
        const combineNumbers = (texts, startIdx, count, options = {}) => {
          const values = [];
          let currentNum = '';
          const includeDash = options.includeDash === true;
          for (let j = startIdx; j < Math.min(startIdx + count * 3, texts.length) && values.length < count; j++) {
            const t = texts[j].text;
            // Skip dashes
            if (t === '-') {
              if (currentNum) {
                values.push(parseNumber(currentNum));
                currentNum = '';
              }
              if (includeDash) {
                values.push(0);
              }
              continue;
            }
            // Check if it's a number part
            if (/^[\d,.]+$/.test(t)) {
              // If previous was a decimal number ending in .0 and current is just digits
              if (currentNum && currentNum.endsWith('.0') && /^\d$/.test(t)) {
                currentNum = currentNum.slice(0, -1) + t;
                values.push(parseNumber(currentNum));
                currentNum = '';
              } else if (currentNum) {
                values.push(parseNumber(currentNum));
                currentNum = t;
              } else {
                currentNum = t;
              }
            } else {
              if (currentNum) {
                values.push(parseNumber(currentNum));
                currentNum = '';
              }
            }
          }
          if (currentNum) values.push(parseNumber(currentNum));
          return values;
        };

        const mapPaymentValues = (values) => {
          const hasAdjustment = values.length >= 9;
          const pick = (idxWithAdj, idxNoAdj) => {
            const idx = hasAdjustment ? idxWithAdj : idxNoAdj;
            return values[idx] || 0;
          };
          return {
            payable: values[0] || 0,
            itc_igst: pick(3, 1),
            itc_cgst: pick(4, 2),
            itc_sgst: pick(5, 3),
            itc_cess: pick(6, 4),
            cash: pick(7, 5),
            interest: pick(8, 6),
            late_fee: pick(9, 7),
          };
        };

        const mapPaymentValuesB = (values) => {
          if (!values || values.length === 0) return { payable: 0, cash: 0, interest: 0, late_fee: 0 };
          if (values.length >= 8) {
            return {
              payable: values[0] || 0,
              cash: values[7] || 0,
              interest: values[8] || 0,
              late_fee: values[9] || 0,
            };
          }
          if (values.length >= 4) {
            return {
              payable: values[0] || 0,
              cash: values[3] || 0,
              interest: values[4] || 0,
              late_fee: values[5] || 0,
            };
          }
          return {
            payable: values[0] || 0,
            cash: values[1] || 0,
            interest: values[2] || 0,
            late_fee: values[3] || 0,
          };
        };

        const findTokenSequence = (tokens, start, end) => {
          const normalized = tokens.map((t) => t.toLowerCase());
          for (let i = start; i <= end - normalized.length; i++) {
            let match = true;
            for (let k = 0; k < normalized.length; k++) {
              const text = (allTexts[i + k]?.text || '').toLowerCase();
              if (text !== normalized[k]) {
                match = false;
                break;
              }
            }
            if (match) return i;
          }
          return -1;
        };

        const parseRowByLabel = (labelTokens, start, end, count = 11) => {
          const idx = findTokenSequence(labelTokens, start, end);
          if (idx < 0) return null;
          const values = combineNumbers(allTexts, idx + labelTokens.length, count, { includeDash: true });
          return mapPaymentValues(values);
        };

        // Parse 6.1 Payment of Tax section with all columns
        // PDF columns: Tax payable, Adjustment, Net Tax Payable, ITC-IGST, ITC-CGST, ITC-SGST, ITC-Cess, Paid in Cash, Interest, Late Fee
        // We need: tax_payable, tax_paid_itc (ITC breakdown), tax_paid_cash
        
        // Section (A) - Other than reverse charge
        let igstA = { payable: 0, itc_igst: 0, itc_cgst: 0, itc_sgst: 0, itc_cess: 0, cash: 0, interest: 0 };
        let cgstA = { payable: 0, itc_igst: 0, itc_cgst: 0, itc_sgst: 0, itc_cess: 0, cash: 0, interest: 0, late_fee: 0 };
        let sgstA = { payable: 0, itc_igst: 0, itc_cgst: 0, itc_sgst: 0, itc_cess: 0, cash: 0, interest: 0, late_fee: 0 };
        let cessA = { payable: 0, itc_cess: 0, cash: 0, interest: 0 };
        
        // Section (B) - Reverse charge
        let igstB = { payable: 0, cash: 0 };
        let cgstB = { payable: 0, cash: 0 };
        let sgstB = { payable: 0, cash: 0 };
        let cessB = { payable: 0, cash: 0 };
        
        // Find section (A) - Other than reverse charge
        for (let i = 0; i < allTexts.length; i++) {
          if (allTexts[i].text === 'charge' && allTexts[i-1]?.text === 'reverse' && 
              allTexts[i-2]?.text === 'than' && allTexts[i-3]?.text === 'Other') {
            
            // Find Integrated tax row in section (A)
            for (let j = i; j < Math.min(i + 50, allTexts.length); j++) {
              if (allTexts[j].text === 'Integrated' && allTexts[j+1]?.text === 'tax') {
                const values = combineNumbers(allTexts, j + 2, 11, { includeDash: true });
                const mapped = mapPaymentValues(values);
                igstA.payable = mapped.payable;
                igstA.itc_igst = mapped.itc_igst;
                igstA.itc_cgst = mapped.itc_cgst;
                igstA.itc_sgst = mapped.itc_sgst;
                igstA.itc_cess = mapped.itc_cess;
                igstA.cash = mapped.cash;
                igstA.interest = mapped.interest;
                break;
              }
            }
            
            // Find Central tax row
            for (let j = i; j < Math.min(i + 80, allTexts.length); j++) {
              if (allTexts[j].text === 'Central' && allTexts[j+1]?.text === 'tax') {
                const values = combineNumbers(allTexts, j + 2, 11, { includeDash: true });
                const mapped = mapPaymentValues(values);
                cgstA.payable = mapped.payable;
                cgstA.itc_cgst = mapped.itc_cgst;
                cgstA.cash = mapped.cash;
                cgstA.interest = mapped.interest;
                cgstA.late_fee = mapped.late_fee;
                break;
              }
            }
            
            // Find State/UT tax row
            for (let j = i; j < Math.min(i + 100, allTexts.length); j++) {
              if ((allTexts[j].text === 'State/' || allTexts[j].text === 'State/UT') && 
                  (allTexts[j+1]?.text === 'UT' || allTexts[j+1]?.text === 'tax')) {
                const values = combineNumbers(allTexts, j + 2, 11, { includeDash: true });
                const mapped = mapPaymentValues(values);
                sgstA.payable = mapped.payable;
                sgstA.itc_sgst = mapped.itc_sgst;
                sgstA.cash = mapped.cash;
                sgstA.interest = mapped.interest;
                sgstA.late_fee = mapped.late_fee;
                break;
              }
            }
            
            // Find Cess row
            for (let j = i; j < Math.min(i + 120, allTexts.length); j++) {
              if (allTexts[j].text === 'Cess' && allTexts[j-1]?.text !== 'UT') {
                const values = combineNumbers(allTexts, j + 1, 11, { includeDash: true });
                const mapped = mapPaymentValues(values);
                cessA.payable = mapped.payable;
                cessA.itc_cess = mapped.itc_cess;
                cessA.cash = mapped.cash;
                cessA.interest = mapped.interest;
                break;
              }
            }
            break;
          }
        }
        
        // Find section (B) - Reverse charge and supplies made u/s 9(5)
        const paymentIdx = allTexts.findIndex((t, idx) => {
          const text = (t.text || '').toLowerCase();
          if (text.includes('6.1')) return true;
          if (text === 'payment' && (allTexts[idx + 1]?.text || '').toLowerCase() === 'of') return true;
          return false;
        });
        const scanStart = paymentIdx >= 0 ? paymentIdx : 0;
        const scanEnd = Math.min(scanStart + 600, allTexts.length);
        const sectionBIdx =
          findTokenSequence(['reverse', 'charge', 'and'], scanStart, scanEnd) >= 0
            ? findTokenSequence(['reverse', 'charge', 'and'], scanStart, scanEnd)
            : findTokenSequence(['9(5)'], scanStart, scanEnd);
        const bStart = sectionBIdx >= 0 ? sectionBIdx : scanStart;
        const bEnd = Math.min(bStart + 200, allTexts.length);

        // Find tax rows in section (B)
        for (let j = bStart; j < Math.min(bStart + 50, bEnd); j++) {
          if (allTexts[j].text === 'Integrated' && allTexts[j+1]?.text === 'tax') {
            const values = combineNumbers(allTexts, j + 2, 11, { includeDash: true });
            const mapped = mapPaymentValuesB(values);
            igstB.payable = mapped.payable;
            igstB.cash = mapped.cash;
            break;
          }
        }
        
        for (let j = bStart; j < Math.min(bStart + 80, bEnd); j++) {
          if (allTexts[j].text === 'Central' && allTexts[j+1]?.text === 'tax') {
            const values = combineNumbers(allTexts, j + 2, 11, { includeDash: true });
            const mapped = mapPaymentValuesB(values);
            cgstB.payable = mapped.payable;
            cgstB.cash = mapped.cash;
            break;
          }
        }
        
        for (let j = bStart; j < Math.min(bStart + 100, bEnd); j++) {
          if ((allTexts[j].text === 'State/' || allTexts[j].text === 'State/UT') && 
              (allTexts[j+1]?.text === 'UT' || allTexts[j+1]?.text === 'tax')) {
            const values = combineNumbers(allTexts, j + 2, 11, { includeDash: true });
            const mapped = mapPaymentValuesB(values);
            sgstB.payable = mapped.payable;
            sgstB.cash = mapped.cash;
            break;
          }
        }
        
        for (let j = bStart; j < Math.min(bStart + 120, bEnd); j++) {
          if (allTexts[j].text === 'Cess' && allTexts[j-1]?.text !== 'UT') {
            const values = combineNumbers(allTexts, j + 1, 11, { includeDash: true });
            const mapped = mapPaymentValuesB(values);
            cessB.payable = mapped.payable;
            cessB.cash = mapped.cash;
            break;
          }
        }

        const hasAValues = [
          igstA.payable, cgstA.payable, sgstA.payable, cessA.payable,
          igstA.cash, cgstA.cash, sgstA.cash, cessA.cash,
          igstA.itc_igst, cgstA.itc_cgst, sgstA.itc_sgst, cessA.itc_cess,
        ].some((v) => v > 0);

        if (!hasAValues) {
          const paymentIdx = allTexts.findIndex((t, idx) => {
            const text = (t.text || '').toLowerCase();
            if (text.includes('6.1')) return true;
            if (text === 'payment' && (allTexts[idx + 1]?.text || '').toLowerCase() === 'of') return true;
            return false;
          });
          const scanStart = paymentIdx >= 0 ? paymentIdx : 0;
          const scanEnd = Math.min(scanStart + 500, allTexts.length);

          const igstRow = parseRowByLabel(['integrated', 'tax'], scanStart, scanEnd, 11);
          const cgstRow = parseRowByLabel(['central', 'tax'], scanStart, scanEnd, 11);
          const sgstRow = parseRowByLabel(['state/ut', 'tax'], scanStart, scanEnd, 11)
            || parseRowByLabel(['state/', 'ut', 'tax'], scanStart, scanEnd, 11)
            || parseRowByLabel(['state', 'ut', 'tax'], scanStart, scanEnd, 11);
          const cessRow = parseRowByLabel(['cess'], scanStart, scanEnd, 11);

          if (igstRow) {
            igstA.payable = igstRow.payable;
            igstA.itc_igst = igstRow.itc_igst;
            igstA.itc_cgst = igstRow.itc_cgst;
            igstA.itc_sgst = igstRow.itc_sgst;
            igstA.itc_cess = igstRow.itc_cess;
            igstA.cash = igstRow.cash;
            igstA.interest = igstRow.interest;
          }
          if (cgstRow) {
            cgstA.payable = cgstRow.payable;
            cgstA.itc_cgst = cgstRow.itc_cgst;
            cgstA.cash = cgstRow.cash;
            cgstA.interest = cgstRow.interest;
            cgstA.late_fee = cgstRow.late_fee;
          }
          if (sgstRow) {
            sgstA.payable = sgstRow.payable;
            sgstA.itc_sgst = sgstRow.itc_sgst;
            sgstA.cash = sgstRow.cash;
            sgstA.interest = sgstRow.interest;
            sgstA.late_fee = sgstRow.late_fee;
          }
          if (cessRow) {
            cessA.payable = cessRow.payable;
            cessA.itc_cess = cessRow.itc_cess;
            cessA.cash = cessRow.cash;
            cessA.interest = cessRow.interest;
          }
        }

        // Store reverse charge (B) values separately for UI display
        data.tax_payable_rcm_igst = igstB.payable;
        data.tax_payable_rcm_cgst = cgstB.payable;
        data.tax_payable_rcm_sgst = sgstB.payable;
        data.tax_payable_rcm_cess = cessB.payable;
        data.tax_paid_cash_rcm_igst = igstB.cash;
        data.tax_paid_cash_rcm_cgst = cgstB.cash;
        data.tax_paid_cash_rcm_sgst = sgstB.cash;
        data.tax_paid_cash_rcm_cess = cessB.cash;
        
        // Set tax payable (A + B)
        data.tax_payable_igst = igstA.payable + igstB.payable;
        data.tax_payable_cgst = cgstA.payable + cgstB.payable;
        data.tax_payable_sgst = sgstA.payable + sgstB.payable;
        data.tax_payable_cess = cessA.payable + cessB.payable;
        
        // Set tax paid through ITC (from section A, as RCM in B doesn't use ITC credits)
        // For IGST payable, ITC can come from IGST, CGST, SGST
        data.tax_paid_itc_igst = igstA.itc_igst + igstA.itc_cgst + igstA.itc_sgst;
        data.tax_paid_itc_cgst = cgstA.itc_cgst;
        data.tax_paid_itc_sgst = sgstA.itc_sgst;
        data.tax_paid_itc_cess = cessA.itc_cess;
        
        // Set tax paid in cash (A + B)
        data.tax_paid_cash_igst = igstA.cash + igstB.cash;
        data.tax_paid_cash_cgst = cgstA.cash + cgstB.cash;
        data.tax_paid_cash_sgst = sgstA.cash + sgstB.cash;
        data.tax_paid_cash_cess = cessA.cash + cessB.cash;
        
        // Set interest and late fee
        data.interest_igst = igstA.interest;
        data.interest_cgst = cgstA.interest;
        data.interest_sgst = sgstA.interest;
        data.interest_cess = cessA.interest;
        data.late_fee_cgst = cgstA.late_fee;
        data.late_fee_sgst = sgstA.late_fee;
        
        resolve(data);
      } catch (error) {
        reject(error);
      }
    });
    
    pdfParser.loadPDF(filePath);
  });
};

// Get GSTR-3B data for a client
// Map database columns to frontend form field names
const mapToFrontend = (record) => {
  if (!record) return null;
  return {
    ...record,
    // Table 3.1
    table3_1_a_taxable_value: record.outward_taxable_value || 0,
    table3_1_a_igst: record.outward_taxable_igst || 0,
    table3_1_a_cgst: record.outward_taxable_cgst || 0,
    table3_1_a_sgst: record.outward_taxable_sgst || 0,
    table3_1_a_cess: record.outward_taxable_cess || 0,
    table3_1_b_taxable_value: record.outward_zero_rated || 0,
    table3_1_b_igst: 0,
    table3_1_c_taxable_value: record.outward_nil_rated || 0,
    table3_1_c_igst: 0,
    table3_1_c_cgst: 0,
    table3_1_c_sgst: 0,
    table3_1_c_cess: 0,
    table3_1_d_taxable_value: record.inward_reverse_charge_value || 0,
    table3_1_d_igst: record.inward_reverse_charge_igst || 0,
    table3_1_d_cgst: record.inward_reverse_charge_cgst || 0,
    table3_1_d_sgst: record.inward_reverse_charge_sgst || 0,
    table3_1_d_cess: record.inward_reverse_charge_cess || 0,
    table3_1_e_taxable_value: record.non_gst_outward || 0,
    // Table 3.2
    table3_2_unreg_taxable_value: record.interstate_unreg_taxable || 0,
    table3_2_unreg_igst: record.interstate_unreg_igst || 0,
    table3_2_comp_taxable_value: record.interstate_comp_taxable || 0,
    table3_2_comp_igst: record.interstate_comp_igst || 0,
    table3_2_uin_taxable_value: 0,
    table3_2_uin_igst: 0,
    // Table 4 - ITC
    table4_a_igst: record.itc_igst || 0,
    table4_a_cgst: record.itc_cgst || 0,
    table4_a_sgst: record.itc_sgst || 0,
    table4_a_cess: record.itc_cess || 0,
    table4_b1_igst: record.itc_reversed_igst || 0,
    table4_b1_cgst: record.itc_reversed_cgst || 0,
    table4_b1_sgst: record.itc_reversed_sgst || 0,
    table4_b1_cess: record.itc_reversed_cess || 0,
    table4_b2_igst: 0,
    table4_b2_cgst: 0,
    table4_b2_sgst: 0,
    table4_b2_cess: 0,
    table4_c_igst: record.itc_net_igst || 0,
    table4_c_cgst: record.itc_net_cgst || 0,
    table4_c_sgst: record.itc_net_sgst || 0,
    table4_c_cess: record.itc_net_cess || 0,
    table4_d1_igst: record.itc_ineligible_igst || 0,
    table4_d1_cgst: record.itc_ineligible_cgst || 0,
    table4_d1_sgst: record.itc_ineligible_sgst || 0,
    table4_d1_cess: record.itc_ineligible_cess || 0,
    table4_d2_igst: 0,
    table4_d2_cgst: 0,
    table4_d2_sgst: 0,
    table4_d2_cess: 0,
    // Table 5
    table5_a_interstate: record.exempt_inter || 0,
    table5_a_intrastate: record.exempt_intra || 0,
    table5_b_interstate: record.nil_inter || 0,
    table5_b_intrastate: record.nil_intra || 0,
    table5_c_interstate: record.non_gst_inter || 0,
    table5_c_intrastate: record.non_gst_intra || 0,
    // Table 6.1
    table6_1_igst_payable: record.tax_payable_igst || 0,
    table6_1_igst_paid: record.tax_paid_cash_igst || record.tax_paid_itc_igst || 0,
    table6_1_cgst_payable: record.tax_payable_cgst || 0,
    table6_1_cgst_paid: record.tax_paid_cash_cgst || record.tax_paid_itc_cgst || 0,
    table6_1_sgst_payable: record.tax_payable_sgst || 0,
    table6_1_sgst_paid: record.tax_paid_cash_sgst || record.tax_paid_itc_sgst || 0,
    table6_1_cess_payable: record.tax_payable_cess || 0,
    table6_1_cess_paid: record.tax_paid_cash_cess || record.tax_paid_itc_cess || 0,
  };
};

router.get('/client/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { returnPeriod, financialYearId, start_date, end_date } = req.query;

    let query = `SELECT * FROM gstr3b_data WHERE client_id = $1`;
    const params = [clientId];

    if (returnPeriod) {
      params.push(returnPeriod);
      query += ` AND return_period = $${params.length}`;
    }

    if (start_date) {
      params.push(start_date);
      query += ` AND to_date(return_period, 'MMYYYY') >= $${params.length}::date`;
    }

    if (end_date) {
      params.push(end_date);
      query += ` AND to_date(return_period, 'MMYYYY') <= $${params.length}::date`;
    }

    if (financialYearId) {
      params.push(financialYearId);
      query += ` AND financial_year_id = $${params.length}`;
    }

    query += ` ORDER BY return_period DESC`;

    const data = await pool.query(query, params);

    res.json({
      success: true,
      data: { records: data.rows.map(mapToFrontend) },
    });
  } catch (error) {
    console.error('Get GSTR-3B error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Get single GSTR-3B record
router.get('/client/:clientId/:returnPeriod', async (req, res) => {
  try {
    const { clientId, returnPeriod } = req.params;

    const data = await pool.query(
      `SELECT * FROM gstr3b_data WHERE client_id = $1 AND return_period = $2`,
      [clientId, returnPeriod]
    );

    if (data.rows.length === 0) {
      return res.json({
        success: true,
        data: { record: null },
      });
    }

    res.json({
      success: true,
      data: { record: mapToFrontend(data.rows[0]) },
    });
  } catch (error) {
    console.error('Get GSTR-3B record error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Import GSTR-3B from PDF
router.post('/import', upload.single('file'), async (req, res) => {
  let uploadRecord;
  let bodyReturnPeriod;
  try {
    const { clientId, financialYearId, returnPeriod } = req.body;
    bodyReturnPeriod = returnPeriod;
    
    if (!req.file) {
      return res.status(400).json({ success: false, message: 'No file uploaded.' });
    }

    if (!clientId) {
      return res.status(400).json({ success: false, message: 'Client ID is required.' });
    }

    uploadRecord = await createUploadRecord({
      clientId,
      financialYearId,
      userId: req.user?.id,
      uploadType: 'gstr3b',
      returnPeriod: returnPeriod || null,
      file: req.file,
    });

    const filePath = req.file.path;
    
    try {
      // Parse PDF
      const pdfData = await parseGSTR3BPDF(filePath);
      
      // Use return period from PDF or from request
      const finalReturnPeriod = pdfData.return_period || returnPeriod;
      
      if (!finalReturnPeriod) {
        if (uploadRecord?.id) {
          await finalizeUpload(uploadRecord.id, {
            status: 'error',
            processed: 0,
            success: 0,
            failed: 1,
            errorMessage: 'Return period could not be detected from PDF.',
          });
        }
        return res.status(400).json({
          success: false,
          message: 'Could not detect return period from PDF. Please provide it manually.',
        });
      }
      
      // Check if record exists
      const existing = await pool.query(
        `SELECT id, is_frozen FROM gstr3b_data WHERE client_id = $1 AND return_period = $2`,
        [clientId, finalReturnPeriod]
      );
      
      if (existing.rows.length > 0 && existing.rows[0].is_frozen) {
        if (uploadRecord?.id) {
          await finalizeUpload(uploadRecord.id, {
            status: 'error',
            processed: 0,
            success: 0,
            failed: 1,
            errorMessage: 'This GSTR-3B record is frozen.',
            returnPeriod: finalReturnPeriod,
          });
        }
        return res.status(400).json({
          success: false,
          message: 'This GSTR-3B record is frozen. Please unfreeze it first to import new data.',
        });
      }
      
      // Upsert the data
      let result;
      if (existing.rows.length > 0) {
        result = await pool.query(
          `UPDATE gstr3b_data SET
            financial_year_id = $1, gstin = $2, legal_name = $3, trade_name = $4,
            arn = $5, filing_date = $6, filing_status = $7,
            outward_taxable_value = $8, outward_taxable_igst = $9, outward_taxable_cgst = $10, outward_taxable_sgst = $11, outward_taxable_cess = $12,
            outward_zero_rated = $13, inward_reverse_charge_value = $14,
            inward_reverse_charge_igst = $15, inward_reverse_charge_cgst = $16, inward_reverse_charge_sgst = $17, inward_reverse_charge_cess = $18,
            non_gst_outward = $19,
            interstate_unreg_taxable = $20, interstate_unreg_igst = $21, interstate_comp_taxable = $22, interstate_comp_igst = $23,
            itc_import_goods_igst = $24, itc_import_goods_cgst = $25, itc_import_goods_sgst = $26, itc_import_goods_cess = $27,
            itc_reverse_charge_igst = $28, itc_reverse_charge_cgst = $29, itc_reverse_charge_sgst = $30, itc_reverse_charge_cess = $31,
            itc_other_igst = $32, itc_other_cgst = $33, itc_other_sgst = $34, itc_other_cess = $35,
            itc_net_igst = $36, itc_net_cgst = $37, itc_net_sgst = $38, itc_net_cess = $39,
            itc_ineligible_igst = $40, itc_ineligible_cgst = $41, itc_ineligible_sgst = $42, itc_ineligible_cess = $43,
            exempt_inter = $44, exempt_intra = $45, non_gst_inter = $46, non_gst_intra = $47,
            tax_payable_igst = $48, tax_payable_cgst = $49, tax_payable_sgst = $50, tax_payable_cess = $51,
            tax_paid_cash_igst = $52, tax_paid_cash_cgst = $53, tax_paid_cash_sgst = $54, tax_paid_cash_cess = $55,
            tax_paid_itc_igst = $56, tax_paid_itc_cgst = $57, tax_paid_itc_sgst = $58, tax_paid_itc_cess = $59,
            tax_payable_rcm_igst = $60, tax_payable_rcm_cgst = $61, tax_payable_rcm_sgst = $62, tax_payable_rcm_cess = $63,
            tax_paid_cash_rcm_igst = $64, tax_paid_cash_rcm_cgst = $65, tax_paid_cash_rcm_sgst = $66, tax_paid_cash_rcm_cess = $67,
            interest_igst = $68, interest_cgst = $69, interest_sgst = $70, interest_cess = $71,
            late_fee_cgst = $72, late_fee_sgst = $73,
            updated_at = NOW()
          WHERE client_id = $74 AND return_period = $75
          RETURNING *`,
          [
            financialYearId, pdfData.gstin, pdfData.legal_name, pdfData.trade_name,
            pdfData.arn, pdfData.filing_date, pdfData.filing_status,
            pdfData.outward_taxable_value, pdfData.outward_taxable_igst, pdfData.outward_taxable_cgst, pdfData.outward_taxable_sgst, pdfData.outward_taxable_cess,
            pdfData.outward_zero_rated, pdfData.inward_reverse_charge_value,
            pdfData.inward_reverse_charge_igst, pdfData.inward_reverse_charge_cgst, pdfData.inward_reverse_charge_sgst, pdfData.inward_reverse_charge_cess,
            pdfData.non_gst_outward,
            pdfData.interstate_unreg_taxable, pdfData.interstate_unreg_igst, pdfData.interstate_comp_taxable, pdfData.interstate_comp_igst,
            pdfData.itc_import_goods_igst, pdfData.itc_import_goods_cgst, pdfData.itc_import_goods_sgst, pdfData.itc_import_goods_cess,
            pdfData.itc_reverse_charge_igst, pdfData.itc_reverse_charge_cgst, pdfData.itc_reverse_charge_sgst, pdfData.itc_reverse_charge_cess,
            pdfData.itc_other_igst, pdfData.itc_other_cgst, pdfData.itc_other_sgst, pdfData.itc_other_cess,
            pdfData.itc_net_igst, pdfData.itc_net_cgst, pdfData.itc_net_sgst, pdfData.itc_net_cess,
            pdfData.itc_ineligible_igst, pdfData.itc_ineligible_cgst, pdfData.itc_ineligible_sgst, pdfData.itc_ineligible_cess,
            pdfData.exempt_inter, pdfData.exempt_intra, pdfData.non_gst_inter, pdfData.non_gst_intra,
            pdfData.tax_payable_igst, pdfData.tax_payable_cgst, pdfData.tax_payable_sgst, pdfData.tax_payable_cess,
            pdfData.tax_paid_cash_igst, pdfData.tax_paid_cash_cgst, pdfData.tax_paid_cash_sgst, pdfData.tax_paid_cash_cess,
            pdfData.tax_paid_itc_igst, pdfData.tax_paid_itc_cgst, pdfData.tax_paid_itc_sgst, pdfData.tax_paid_itc_cess,
            pdfData.tax_payable_rcm_igst, pdfData.tax_payable_rcm_cgst, pdfData.tax_payable_rcm_sgst, pdfData.tax_payable_rcm_cess,
            pdfData.tax_paid_cash_rcm_igst, pdfData.tax_paid_cash_rcm_cgst, pdfData.tax_paid_cash_rcm_sgst, pdfData.tax_paid_cash_rcm_cess,
            pdfData.interest_igst, pdfData.interest_cgst, pdfData.interest_sgst, pdfData.interest_cess,
            pdfData.late_fee_cgst, pdfData.late_fee_sgst,
            clientId, finalReturnPeriod
          ]
        );
      } else {
        result = await pool.query(
          `INSERT INTO gstr3b_data (
            client_id, return_period, financial_year_id, gstin, legal_name, trade_name,
            arn, filing_date, filing_status,
            outward_taxable_value, outward_taxable_igst, outward_taxable_cgst, outward_taxable_sgst, outward_taxable_cess,
            outward_zero_rated, inward_reverse_charge_value,
            inward_reverse_charge_igst, inward_reverse_charge_cgst, inward_reverse_charge_sgst, inward_reverse_charge_cess,
            non_gst_outward,
            interstate_unreg_taxable, interstate_unreg_igst, interstate_comp_taxable, interstate_comp_igst,
            itc_import_goods_igst, itc_import_goods_cgst, itc_import_goods_sgst, itc_import_goods_cess,
            itc_reverse_charge_igst, itc_reverse_charge_cgst, itc_reverse_charge_sgst, itc_reverse_charge_cess,
            itc_other_igst, itc_other_cgst, itc_other_sgst, itc_other_cess,
            itc_net_igst, itc_net_cgst, itc_net_sgst, itc_net_cess,
            itc_ineligible_igst, itc_ineligible_cgst, itc_ineligible_sgst, itc_ineligible_cess,
            exempt_inter, exempt_intra, non_gst_inter, non_gst_intra,
            tax_payable_igst, tax_payable_cgst, tax_payable_sgst, tax_payable_cess,
            tax_paid_cash_igst, tax_paid_cash_cgst, tax_paid_cash_sgst, tax_paid_cash_cess,
            tax_paid_itc_igst, tax_paid_itc_cgst, tax_paid_itc_sgst, tax_paid_itc_cess,
            tax_payable_rcm_igst, tax_payable_rcm_cgst, tax_payable_rcm_sgst, tax_payable_rcm_cess,
            tax_paid_cash_rcm_igst, tax_paid_cash_rcm_cgst, tax_paid_cash_rcm_sgst, tax_paid_cash_rcm_cess,
            interest_igst, interest_cgst, interest_sgst, interest_cess,
            late_fee_cgst, late_fee_sgst,
            is_frozen
          ) VALUES (
            $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20,
            $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31, $32, $33, $34, $35, $36, $37, $38, $39, $40,
            $41, $42, $43, $44, $45, $46, $47, $48, $49, $50, $51, $52, $53,
            $54, $55, $56, $57, $58, $59, $60, $61, $62, $63, $64, $65, $66, $67,
            $68, $69, $70, $71, $72, $73, $74, $75,
            TRUE
          ) RETURNING *`,
          [
            clientId, finalReturnPeriod, financialYearId, pdfData.gstin, pdfData.legal_name, pdfData.trade_name,
            pdfData.arn, pdfData.filing_date, pdfData.filing_status,
            pdfData.outward_taxable_value, pdfData.outward_taxable_igst, pdfData.outward_taxable_cgst, pdfData.outward_taxable_sgst, pdfData.outward_taxable_cess,
            pdfData.outward_zero_rated, pdfData.inward_reverse_charge_value,
            pdfData.inward_reverse_charge_igst, pdfData.inward_reverse_charge_cgst, pdfData.inward_reverse_charge_sgst, pdfData.inward_reverse_charge_cess,
            pdfData.non_gst_outward,
            pdfData.interstate_unreg_taxable, pdfData.interstate_unreg_igst, pdfData.interstate_comp_taxable, pdfData.interstate_comp_igst,
            pdfData.itc_import_goods_igst, pdfData.itc_import_goods_cgst, pdfData.itc_import_goods_sgst, pdfData.itc_import_goods_cess,
            pdfData.itc_reverse_charge_igst, pdfData.itc_reverse_charge_cgst, pdfData.itc_reverse_charge_sgst, pdfData.itc_reverse_charge_cess,
            pdfData.itc_other_igst, pdfData.itc_other_cgst, pdfData.itc_other_sgst, pdfData.itc_other_cess,
            pdfData.itc_net_igst, pdfData.itc_net_cgst, pdfData.itc_net_sgst, pdfData.itc_net_cess,
            pdfData.itc_ineligible_igst, pdfData.itc_ineligible_cgst, pdfData.itc_ineligible_sgst, pdfData.itc_ineligible_cess,
            pdfData.exempt_inter, pdfData.exempt_intra, pdfData.non_gst_inter, pdfData.non_gst_intra,
            pdfData.tax_payable_igst, pdfData.tax_payable_cgst, pdfData.tax_payable_sgst, pdfData.tax_payable_cess,
            pdfData.tax_paid_cash_igst, pdfData.tax_paid_cash_cgst, pdfData.tax_paid_cash_sgst, pdfData.tax_paid_cash_cess,
            pdfData.tax_paid_itc_igst, pdfData.tax_paid_itc_cgst, pdfData.tax_paid_itc_sgst, pdfData.tax_paid_itc_cess,
            pdfData.tax_payable_rcm_igst, pdfData.tax_payable_rcm_cgst, pdfData.tax_payable_rcm_sgst, pdfData.tax_payable_rcm_cess,
            pdfData.tax_paid_cash_rcm_igst, pdfData.tax_paid_cash_rcm_cgst, pdfData.tax_paid_cash_rcm_sgst, pdfData.tax_paid_cash_rcm_cess,
            pdfData.interest_igst, pdfData.interest_cgst, pdfData.interest_sgst, pdfData.interest_cess,
            pdfData.late_fee_cgst, pdfData.late_fee_sgst
          ]
        );
      }
      
      if (uploadRecord?.id) {
        await finalizeUpload(uploadRecord.id, {
          processed: 1,
          success: 1,
          failed: 0,
          returnPeriod: finalReturnPeriod,
        });
      }
      
      res.json({
        success: true,
        message: `GSTR-3B imported successfully for period ${finalReturnPeriod}.`,
        data: {
          record: result.rows[0],
          detected: {
            gstin: pdfData.gstin,
            arn: pdfData.arn,
            period: finalReturnPeriod,
            filing_date: pdfData.filing_date
          }
        },
      });
      
    } catch (parseError) {
      if (uploadRecord?.id) {
        await finalizeUpload(uploadRecord.id, {
          status: 'error',
          processed: 0,
          success: 0,
          failed: 1,
          errorMessage: parseError.message,
          returnPeriod: bodyReturnPeriod || null,
        });
      }
      throw parseError;
    }
    
  } catch (error) {
    if (uploadRecord?.id) {
      try {
        await finalizeUpload(uploadRecord.id, {
          status: 'error',
          processed: 0,
          success: 0,
          failed: 1,
          errorMessage: error.message,
          returnPeriod: bodyReturnPeriod || null,
        });
      } catch (finalizeErr) {
        console.error('Finalize upload error:', finalizeErr);
      }
    }
    console.error('Import GSTR-3B error:', error);
    res.status(500).json({ success: false, message: 'Server error: ' + error.message });
  }
});

// Toggle freeze status
router.post('/toggle-freeze/:clientId/:returnPeriod', async (req, res) => {
  try {
    const { clientId, returnPeriod } = req.params;
    
    const result = await pool.query(
      `UPDATE gstr3b_data SET is_frozen = NOT is_frozen, updated_at = NOW() 
       WHERE client_id = $1 AND return_period = $2 RETURNING *`,
      [clientId, returnPeriod]
    );
    
    if (result.rows.length === 0) {
      return res.status(404).json({ success: false, message: 'Record not found.' });
    }
    
    const isFrozen = result.rows[0].is_frozen;
    res.json({
      success: true,
      message: isFrozen ? 'GSTR-3B is now frozen.' : 'GSTR-3B is now editable.',
      data: { record: result.rows[0] },
    });
  } catch (error) {
    console.error('Toggle freeze error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Create or Update GSTR-3B (Upsert) - only if not frozen
router.post('/', async (req, res) => {
  try {
    const data = req.body;
    
    const clientId = data.clientId || data.client_id;
    const returnPeriod = data.returnPeriod || data.return_period;
    const financialYearId = data.financialYearId || data.financial_year_id;

    if (!clientId || !returnPeriod) {
      return res.status(400).json({
        success: false,
        message: 'Client ID and return period are required.',
      });
    }

    // Check if record exists and is frozen
    const existing = await pool.query(
      `SELECT id, is_frozen FROM gstr3b_data WHERE client_id = $1 AND return_period = $2`,
      [clientId, returnPeriod]
    );

    if (existing.rows.length > 0 && existing.rows[0].is_frozen) {
      return res.status(400).json({
        success: false,
        message: 'This GSTR-3B record is frozen and cannot be edited. Please unfreeze it first.',
      });
    }

    let result;
    if (existing.rows.length > 0) {
      result = await pool.query(
        `UPDATE gstr3b_data SET
          financial_year_id = $1,
          outward_taxable_igst = $2, outward_taxable_cgst = $3, outward_taxable_sgst = $4, outward_taxable_cess = $5,
          outward_zero_rated = $6, outward_nil_rated = $7, outward_exempt = $8, inward_reverse_charge = $9,
          interstate_unreg_taxable = $10, interstate_unreg_igst = $11, interstate_comp_taxable = $12, interstate_comp_igst = $13,
          itc_igst = $14, itc_cgst = $15, itc_sgst = $16, itc_cess = $17,
          itc_reversed_igst = $18, itc_reversed_cgst = $19, itc_reversed_sgst = $20, itc_reversed_cess = $21,
          itc_net_igst = $22, itc_net_cgst = $23, itc_net_sgst = $24, itc_net_cess = $25,
          itc_ineligible_igst = $26, itc_ineligible_cgst = $27, itc_ineligible_sgst = $28, itc_ineligible_cess = $29,
          exempt_inter = $30, exempt_intra = $31, nil_inter = $32, nil_intra = $33,
          non_gst_inter = $34, non_gst_intra = $35,
          tax_payable_igst = $36, tax_payable_cgst = $37, tax_payable_sgst = $38, tax_payable_cess = $39,
          tax_paid_cash_igst = $40, tax_paid_cash_cgst = $41, tax_paid_cash_sgst = $42, tax_paid_cash_cess = $43,
          tax_paid_itc_igst = $44, tax_paid_itc_cgst = $45, tax_paid_itc_sgst = $46, tax_paid_itc_cess = $47,
          tax_payable_rcm_igst = $48, tax_payable_rcm_cgst = $49, tax_payable_rcm_sgst = $50, tax_payable_rcm_cess = $51,
          tax_paid_cash_rcm_igst = $52, tax_paid_cash_rcm_cgst = $53, tax_paid_cash_rcm_sgst = $54, tax_paid_cash_rcm_cess = $55,
          interest = $56, late_fee = $57, filing_status = $58, filing_date = $59, arn = $60,
          updated_at = NOW()
        WHERE client_id = $61 AND return_period = $62
        RETURNING *`,
        [
          data.financial_year_id || financialYearId,
          data.outward_taxable_igst || 0, data.outward_taxable_cgst || 0, data.outward_taxable_sgst || 0, data.outward_taxable_cess || 0,
          data.outward_zero_rated || 0, data.outward_nil_rated || 0, data.outward_exempt || 0, data.inward_reverse_charge || 0,
          data.interstate_unreg_taxable || 0, data.interstate_unreg_igst || 0, data.interstate_comp_taxable || 0, data.interstate_comp_igst || 0,
          data.itc_igst || 0, data.itc_cgst || 0, data.itc_sgst || 0, data.itc_cess || 0,
          data.itc_reversed_igst || 0, data.itc_reversed_cgst || 0, data.itc_reversed_sgst || 0, data.itc_reversed_cess || 0,
          data.itc_net_igst || 0, data.itc_net_cgst || 0, data.itc_net_sgst || 0, data.itc_net_cess || 0,
          data.itc_ineligible_igst || 0, data.itc_ineligible_cgst || 0, data.itc_ineligible_sgst || 0, data.itc_ineligible_cess || 0,
          data.exempt_inter || 0, data.exempt_intra || 0, data.nil_inter || 0, data.nil_intra || 0,
          data.non_gst_inter || 0, data.non_gst_intra || 0,
          data.tax_payable_igst || 0, data.tax_payable_cgst || 0, data.tax_payable_sgst || 0, data.tax_payable_cess || 0,
          data.tax_paid_cash_igst || 0, data.tax_paid_cash_cgst || 0, data.tax_paid_cash_sgst || 0, data.tax_paid_cash_cess || 0,
          data.tax_paid_itc_igst || 0, data.tax_paid_itc_cgst || 0, data.tax_paid_itc_sgst || 0, data.tax_paid_itc_cess || 0,
          data.tax_payable_rcm_igst || 0, data.tax_payable_rcm_cgst || 0, data.tax_payable_rcm_sgst || 0, data.tax_payable_rcm_cess || 0,
          data.tax_paid_cash_rcm_igst || 0, data.tax_paid_cash_rcm_cgst || 0, data.tax_paid_cash_rcm_sgst || 0, data.tax_paid_cash_rcm_cess || 0,
          data.interest || 0, data.late_fee || 0, data.filing_status || 'Not Filed', data.filing_date, data.arn,
          clientId, returnPeriod
        ]
      );
    } else {
      result = await pool.query(
        `INSERT INTO gstr3b_data (
          client_id, return_period, financial_year_id,
          outward_taxable_igst, outward_taxable_cgst, outward_taxable_sgst, outward_taxable_cess,
          outward_zero_rated, outward_nil_rated, outward_exempt, inward_reverse_charge,
          interstate_unreg_taxable, interstate_unreg_igst, interstate_comp_taxable, interstate_comp_igst,
          itc_igst, itc_cgst, itc_sgst, itc_cess,
          itc_reversed_igst, itc_reversed_cgst, itc_reversed_sgst, itc_reversed_cess,
          itc_net_igst, itc_net_cgst, itc_net_sgst, itc_net_cess,
          itc_ineligible_igst, itc_ineligible_cgst, itc_ineligible_sgst, itc_ineligible_cess,
          exempt_inter, exempt_intra, nil_inter, nil_intra, non_gst_inter, non_gst_intra,
          tax_payable_igst, tax_payable_cgst, tax_payable_sgst, tax_payable_cess,
          tax_paid_cash_igst, tax_paid_cash_cgst, tax_paid_cash_sgst, tax_paid_cash_cess,
          tax_paid_itc_igst, tax_paid_itc_cgst, tax_paid_itc_sgst, tax_paid_itc_cess,
          tax_payable_rcm_igst, tax_payable_rcm_cgst, tax_payable_rcm_sgst, tax_payable_rcm_cess,
          tax_paid_cash_rcm_igst, tax_paid_cash_rcm_cgst, tax_paid_cash_rcm_sgst, tax_paid_cash_rcm_cess,
          interest, late_fee, filing_status, filing_date, arn
        ) VALUES (
          $1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15,
          $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28, $29, $30, $31,
          $32, $33, $34, $35, $36, $37, $38, $39, $40, $41, $42, $43, $44, $45, $46, $47, $48, $49, $50, $51, $52, $53,
          $54, $55, $56, $57, $58, $59, $60, $61,
          $62, $63, $64, $65, $66
        ) RETURNING *`,
        [
          clientId, returnPeriod, data.financial_year_id || financialYearId,
          data.outward_taxable_igst || 0, data.outward_taxable_cgst || 0, data.outward_taxable_sgst || 0, data.outward_taxable_cess || 0,
          data.outward_zero_rated || 0, data.outward_nil_rated || 0, data.outward_exempt || 0, data.inward_reverse_charge || 0,
          data.interstate_unreg_taxable || 0, data.interstate_unreg_igst || 0, data.interstate_comp_taxable || 0, data.interstate_comp_igst || 0,
          data.itc_igst || 0, data.itc_cgst || 0, data.itc_sgst || 0, data.itc_cess || 0,
          data.itc_reversed_igst || 0, data.itc_reversed_cgst || 0, data.itc_reversed_sgst || 0, data.itc_reversed_cess || 0,
          data.itc_net_igst || 0, data.itc_net_cgst || 0, data.itc_net_sgst || 0, data.itc_net_cess || 0,
          data.itc_ineligible_igst || 0, data.itc_ineligible_cgst || 0, data.itc_ineligible_sgst || 0, data.itc_ineligible_cess || 0,
          data.exempt_inter || 0, data.exempt_intra || 0, data.nil_inter || 0, data.nil_intra || 0,
          data.non_gst_inter || 0, data.non_gst_intra || 0,
          data.tax_payable_igst || 0, data.tax_payable_cgst || 0, data.tax_payable_sgst || 0, data.tax_payable_cess || 0,
          data.tax_paid_cash_igst || 0, data.tax_paid_cash_cgst || 0, data.tax_paid_cash_sgst || 0, data.tax_paid_cash_cess || 0,
          data.tax_paid_itc_igst || 0, data.tax_paid_itc_cgst || 0, data.tax_paid_itc_sgst || 0, data.tax_paid_itc_cess || 0,
          data.tax_payable_rcm_igst || 0, data.tax_payable_rcm_cgst || 0, data.tax_payable_rcm_sgst || 0, data.tax_payable_rcm_cess || 0,
          data.tax_paid_cash_rcm_igst || 0, data.tax_paid_cash_rcm_cgst || 0, data.tax_paid_cash_rcm_sgst || 0, data.tax_paid_cash_rcm_cess || 0,
          data.interest || 0, data.late_fee || 0, data.filing_status || 'Not Filed', data.filing_date, data.arn
        ]
      );
    }

    res.json({
      success: true,
      message: 'GSTR-3B saved successfully.',
      data: { record: result.rows[0] },
    });
  } catch (error) {
    console.error('Save GSTR-3B error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Delete GSTR-3B record
router.delete('/:clientId/:returnPeriod', async (req, res) => {
  try {
    const { clientId, returnPeriod } = req.params;

    await pool.query(
      'DELETE FROM gstr3b_data WHERE client_id = $1 AND return_period = $2',
      [clientId, returnPeriod]
    );

    res.json({ success: true, message: 'GSTR-3B deleted.' });
  } catch (error) {
    console.error('Delete GSTR-3B error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Get Monthly Consolidated GSTR-3B for Month-on-Month view
router.get('/monthly-consolidated/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, fromMonth, fromYear, toMonth, toYear } = req.query;

    if (!financialYearId) {
      return res.status(400).json({
        success: false,
        message: 'Financial year ID is required.',
      });
    }

    const result = await pool.query(
      `SELECT * FROM gstr3b_data 
       WHERE client_id = $1 AND financial_year_id = $2
       ORDER BY return_period ASC`,
      [clientId, financialYearId]
    );

    // Get financial year details
    const fyResult = await pool.query(
      `SELECT * FROM financial_years WHERE id = $1`,
      [financialYearId]
    );

    const financialYear = fyResult.rows[0];
    
    // Generate months based on FY and optional range
    const months = [];
    if (financialYear) {
      // Parse FY name - handles formats like "FY 2025-26", "2025-26", "2025-2026"
      const fyName = financialYear.name || '';
      const yearMatch = fyName.match(/(\d{4})/);
      const fyStartYear = yearMatch ? parseInt(yearMatch[1]) : 2024;
      // FY runs from April to March
      const allMonths = ['04', '05', '06', '07', '08', '09', '10', '11', '12', '01', '02', '03'];
      
      // If range is specified, filter months accordingly
      if (fromMonth && fromYear && toMonth && toYear) {
        const fromMonthNum = parseInt(fromMonth);
        const fromYearNum = parseInt(fromYear);
        const toMonthNum = parseInt(toMonth);
        const toYearNum = parseInt(toYear);
        
        allMonths.forEach((month, idx) => {
          const monthNum = parseInt(month);
          const year = idx < 9 ? fyStartYear : fyStartYear + 1;
          
          // Check if this month falls within the range
          const monthDate = year * 100 + monthNum;
          const fromDate = fromYearNum * 100 + fromMonthNum;
          const toDate = toYearNum * 100 + toMonthNum;
          
          if (monthDate >= fromDate && monthDate <= toDate) {
            months.push({
              period: month + year,
              label: getMonthLabel(month) + "'" + String(year).slice(-2),
            });
          }
        });
      } else {
        // Show all months in FY
        allMonths.forEach((month, idx) => {
          const year = idx < 9 ? fyStartYear : fyStartYear + 1;
          months.push({
            period: month + year,
            label: getMonthLabel(month) + "'" + String(year).slice(-2),
          });
        });
      }
    }

    // Map records by period
    const recordsByPeriod = {};
    result.rows.forEach(row => {
      recordsByPeriod[row.return_period] = mapToFrontend(row);
    });

    res.json({
      success: true,
      data: {
        months,
        records: recordsByPeriod,
        financialYear: financialYear?.name || '',
      },
    });
  } catch (error) {
    console.error('Get monthly consolidated GSTR-3B error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Helper function for month labels
const getMonthLabel = (monthNum) => {
  const labels = {
    '01': 'Jan', '02': 'Feb', '03': 'Mar', '04': 'Apr',
    '05': 'May', '06': 'Jun', '07': 'Jul', '08': 'Aug',
    '09': 'Sep', '10': 'Oct', '11': 'Nov', '12': 'Dec',
  };
  return labels[monthNum] || monthNum;
};

// Export Single Month GSTR-3B as Excel
router.get('/export/single/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId, returnPeriod } = req.query;

    if (!financialYearId || !returnPeriod) {
      return res.status(400).json({
        success: false,
        message: 'Financial year ID and return period are required.',
      });
    }

    const result = await pool.query(
      `SELECT g.*, c.trade_name as client_name, fy.name as fy_name
       FROM gstr3b_data g
       LEFT JOIN clients c ON g.client_id = c.id
       LEFT JOIN financial_years fy ON g.financial_year_id = fy.id
       WHERE g.client_id = $1 AND g.financial_year_id = $2 AND g.return_period = $3`,
      [clientId, financialYearId, returnPeriod]
    );

    if (result.rows.length === 0) {
      return res.status(404).json({
        success: false,
        message: 'No GSTR-3B data found for the specified period.',
      });
    }

    const data = result.rows[0];
    const XLSX = require('xlsx');

    // Create workbook
    const wb = XLSX.utils.book_new();

    // Format period for display
    const monthNames = ['', 'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const monthNum = parseInt(returnPeriod.substring(0, 2));
    const year = returnPeriod.substring(2);
    const periodLabel = monthNames[monthNum] + ' ' + year;

    // Sheet 1: Header Info
    const headerData = [
      ['GSTR-3B Summary'],
      [''],
      ['Client', data.client_name || ''],
      ['GSTIN', data.gstin || ''],
      ['Legal Name', data.legal_name || ''],
      ['Trade Name', data.trade_name || ''],
      ['Return Period', periodLabel],
      ['Financial Year', data.fy_name || ''],
      ['ARN', data.arn || ''],
      ['Filing Date', data.filing_date ? new Date(data.filing_date).toLocaleDateString('en-IN') : ''],
    ];

    // Sheet 2: 3.1 Outward Supplies
    const section31 = [
      ['3.1 Details of Outward Supplies and Inward Supplies liable to Reverse Charge'],
      [''],
      ['Nature of Supplies', 'Taxable Value', 'IGST', 'CGST', 'SGST/UTGST', 'CESS'],
      ['(a) Outward taxable supplies', data.outward_taxable_value || 0, data.outward_taxable_igst || 0, data.outward_taxable_cgst || 0, data.outward_taxable_sgst || 0, data.outward_taxable_cess || 0],
      ['(b) Outward taxable supplies (zero rated)', data.outward_zero_rated_value || data.outward_zero_rated || 0, data.outward_zero_rated_igst || 0, '', '', ''],
      ['(c) Other outward supplies (Nil rated, exempted)', data.outward_nil_rated_value || 0, data.outward_nil_rated_igst || 0, data.outward_nil_rated_cgst || 0, data.outward_nil_rated_sgst || 0, data.outward_nil_rated_cess || 0],
      ['(d) Inward supplies (liable to reverse charge)', data.inward_reverse_charge_value || 0, data.inward_reverse_charge_igst || 0, data.inward_reverse_charge_cgst || 0, data.inward_reverse_charge_sgst || 0, data.inward_reverse_charge_cess || 0],
      ['(e) Non-GST outward supplies', data.non_gst_outward || 0, '', '', '', ''],
    ];

    // Sheet 3: 4. Eligible ITC
    const section4 = [
      ['4. Eligible ITC'],
      [''],
      ['Details', 'IGST', 'CGST', 'SGST/UTGST', 'CESS'],
      ['(A) ITC Available'],
      ['(1) Import of goods', data.itc_import_goods_igst || 0, data.itc_import_goods_cgst || 0, data.itc_import_goods_sgst || 0, data.itc_import_goods_cess || 0],
      ['(2) Import of services', data.itc_import_services_igst || 0, data.itc_import_services_cgst || 0, data.itc_import_services_sgst || 0, data.itc_import_services_cess || 0],
      ['(3) Inward supplies liable to RCM', data.itc_reverse_charge_igst || 0, data.itc_reverse_charge_cgst || 0, data.itc_reverse_charge_sgst || 0, data.itc_reverse_charge_cess || 0],
      ['(4) Inward supplies from ISD', data.itc_isd_igst || 0, data.itc_isd_cgst || 0, data.itc_isd_sgst || 0, data.itc_isd_cess || 0],
      ['(5) All other ITC', data.itc_other_igst || 0, data.itc_other_cgst || 0, data.itc_other_sgst || 0, data.itc_other_cess || 0],
      ['Total ITC Available', data.itc_igst || 0, data.itc_cgst || 0, data.itc_sgst || 0, data.itc_cess || 0],
      [''],
      ['(B) ITC Reversed'],
      ['(1) As per rules 42 & 43', data.itc_reversed_igst || 0, data.itc_reversed_cgst || 0, data.itc_reversed_sgst || 0, data.itc_reversed_cess || 0],
      ['(2) Others', data.itc_reversed_other_igst || 0, data.itc_reversed_other_cgst || 0, data.itc_reversed_other_sgst || 0, data.itc_reversed_other_cess || 0],
      [''],
      ['(C) Net ITC Available', data.itc_net_igst || 0, data.itc_net_cgst || 0, data.itc_net_sgst || 0, data.itc_net_cess || 0],
      [''],
      ['(D) Ineligible ITC'],
      ['(1) As per section 17(5)', data.itc_ineligible_igst || 0, data.itc_ineligible_cgst || 0, data.itc_ineligible_sgst || 0, data.itc_ineligible_cess || 0],
      ['(2) Others', data.itc_ineligible_other_igst || 0, data.itc_ineligible_other_cgst || 0, data.itc_ineligible_other_sgst || 0, data.itc_ineligible_other_cess || 0],
    ];

    // Sheet 4: 6.1 Payment of Tax
    const section61 = [
      ['6.1 Payment of Tax'],
      [''],
      ['Description', 'Tax Payable', 'Paid through ITC', 'Paid in Cash', 'Total Tax Paid'],
      ['Integrated Tax', data.tax_payable_igst || 0, data.tax_paid_itc_igst || 0, data.tax_paid_cash_igst || 0, (data.tax_paid_itc_igst || 0) + (data.tax_paid_cash_igst || 0)],
      ['Central Tax', data.tax_payable_cgst || 0, data.tax_paid_itc_cgst || 0, data.tax_paid_cash_cgst || 0, (data.tax_paid_itc_cgst || 0) + (data.tax_paid_cash_cgst || 0)],
      ['State/UT Tax', data.tax_payable_sgst || 0, data.tax_paid_itc_sgst || 0, data.tax_paid_cash_sgst || 0, (data.tax_paid_itc_sgst || 0) + (data.tax_paid_cash_sgst || 0)],
      ['Cess', data.tax_payable_cess || 0, data.tax_paid_itc_cess || 0, data.tax_paid_cash_cess || 0, (data.tax_paid_itc_cess || 0) + (data.tax_paid_cash_cess || 0)],
      [''],
      ['Interest & Late Fee'],
      ['Description', 'IGST', 'CGST', 'SGST/UTGST', 'CESS'],
      ['Interest', data.interest_igst || 0, data.interest_cgst || 0, data.interest_sgst || 0, data.interest_cess || 0],
      ['Late Fee', '', data.late_fee_cgst || 0, data.late_fee_sgst || 0, ''],
    ];

    // Create worksheets
    const ws1 = XLSX.utils.aoa_to_sheet(headerData);
    const ws2 = XLSX.utils.aoa_to_sheet(section31);
    const ws3 = XLSX.utils.aoa_to_sheet(section4);
    const ws4 = XLSX.utils.aoa_to_sheet(section61);

    // Set column widths
    ws1['!cols'] = [{ wch: 20 }, { wch: 40 }];
    ws2['!cols'] = [{ wch: 50 }, { wch: 15 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }];
    ws3['!cols'] = [{ wch: 40 }, { wch: 12 }, { wch: 12 }, { wch: 12 }, { wch: 12 }];
    ws4['!cols'] = [{ wch: 20 }, { wch: 15 }, { wch: 15 }, { wch: 15 }, { wch: 15 }];

    XLSX.utils.book_append_sheet(wb, ws1, 'Summary');
    XLSX.utils.book_append_sheet(wb, ws2, '3.1 Outward Supplies');
    XLSX.utils.book_append_sheet(wb, ws3, '4. Eligible ITC');
    XLSX.utils.book_append_sheet(wb, ws4, '6.1 Payment');

    // Generate buffer
    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename=GSTR3B_${returnPeriod}.xlsx`);
    res.send(buffer);

  } catch (error) {
    console.error('Export single GSTR-3B error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

// Export Monthly GSTR-3B (Month-on-Month) as Excel
router.get('/export/monthly/:clientId', async (req, res) => {
  try {
    const { clientId } = req.params;
    const { financialYearId } = req.query;

    if (!financialYearId) {
      return res.status(400).json({
        success: false,
        message: 'Financial year ID is required.',
      });
    }

    const result = await pool.query(
      `SELECT g.*, c.trade_name as client_name, fy.name as fy_name
       FROM gstr3b_data g
       LEFT JOIN clients c ON g.client_id = c.id
       LEFT JOIN financial_years fy ON g.financial_year_id = fy.id
       WHERE g.client_id = $1 AND g.financial_year_id = $2
       ORDER BY g.return_period ASC`,
      [clientId, financialYearId]
    );

    // Get financial year details
    const fyResult = await pool.query(
      `SELECT * FROM financial_years WHERE id = $1`,
      [financialYearId]
    );

    const financialYear = fyResult.rows[0];
    const clientName = result.rows[0]?.client_name || '';
    const fyName = result.rows[0]?.fy_name || financialYear?.name || '';

    // Generate all months for the financial year
    const startYear = parseInt(fyName.split('-')[0]) || 2024;
    const monthOrder = ['04', '05', '06', '07', '08', '09', '10', '11', '12', '01', '02', '03'];
    const months = monthOrder.map((month, idx) => {
      const year = idx < 9 ? startYear : startYear + 1;
      return {
        period: month + year,
        label: getMonthLabel(month) + "'" + String(year).slice(-2),
      };
    });

    // Map records by period
    const recordsByPeriod = {};
    result.rows.forEach(row => {
      recordsByPeriod[row.return_period] = row;
    });

    const XLSX = require('xlsx');
    const wb = XLSX.utils.book_new();

    // Helper to get value for period
    const getValue = (period, field) => {
      const record = recordsByPeriod[period];
      return record ? (record[field] || 0) : 0;
    };

    // Build header row
    const headerRow = ['Particulars', ...months.map(m => m.label), 'Total'];

    // Section 3.1 data
    const section31Data = [
      ['3.1 OUTWARD SUPPLIES', ...Array(months.length + 1).fill('')],
      headerRow,
      ['(a) Outward taxable supplies - Taxable Value', ...months.map(m => getValue(m.period, 'outward_taxable_value')), months.reduce((sum, m) => sum + getValue(m.period, 'outward_taxable_value'), 0)],
      ['    IGST', ...months.map(m => getValue(m.period, 'outward_taxable_igst')), months.reduce((sum, m) => sum + getValue(m.period, 'outward_taxable_igst'), 0)],
      ['    CGST', ...months.map(m => getValue(m.period, 'outward_taxable_cgst')), months.reduce((sum, m) => sum + getValue(m.period, 'outward_taxable_cgst'), 0)],
      ['    SGST/UTGST', ...months.map(m => getValue(m.period, 'outward_taxable_sgst')), months.reduce((sum, m) => sum + getValue(m.period, 'outward_taxable_sgst'), 0)],
      ['    CESS', ...months.map(m => getValue(m.period, 'outward_taxable_cess')), months.reduce((sum, m) => sum + getValue(m.period, 'outward_taxable_cess'), 0)],
      [''],
      ['(b) Zero Rated - Taxable Value', ...months.map(m => getValue(m.period, 'outward_zero_rated_value') || getValue(m.period, 'outward_zero_rated')), months.reduce((sum, m) => sum + (getValue(m.period, 'outward_zero_rated_value') || getValue(m.period, 'outward_zero_rated')), 0)],
      ['    IGST', ...months.map(m => getValue(m.period, 'outward_zero_rated_igst')), months.reduce((sum, m) => sum + getValue(m.period, 'outward_zero_rated_igst'), 0)],
      [''],
      ['(d) Inward RCM - Taxable Value', ...months.map(m => getValue(m.period, 'inward_reverse_charge_value')), months.reduce((sum, m) => sum + getValue(m.period, 'inward_reverse_charge_value'), 0)],
      ['    IGST', ...months.map(m => getValue(m.period, 'inward_reverse_charge_igst')), months.reduce((sum, m) => sum + getValue(m.period, 'inward_reverse_charge_igst'), 0)],
      ['    CGST', ...months.map(m => getValue(m.period, 'inward_reverse_charge_cgst')), months.reduce((sum, m) => sum + getValue(m.period, 'inward_reverse_charge_cgst'), 0)],
      ['    SGST/UTGST', ...months.map(m => getValue(m.period, 'inward_reverse_charge_sgst')), months.reduce((sum, m) => sum + getValue(m.period, 'inward_reverse_charge_sgst'), 0)],
    ];

    // Section 4 ITC data
    const section4Data = [
      [''],
      ['4. ELIGIBLE ITC', ...Array(months.length + 1).fill('')],
      headerRow,
      ['(A) ITC Available - IGST', ...months.map(m => getValue(m.period, 'itc_igst')), months.reduce((sum, m) => sum + getValue(m.period, 'itc_igst'), 0)],
      ['(A) ITC Available - CGST', ...months.map(m => getValue(m.period, 'itc_cgst')), months.reduce((sum, m) => sum + getValue(m.period, 'itc_cgst'), 0)],
      ['(A) ITC Available - SGST', ...months.map(m => getValue(m.period, 'itc_sgst')), months.reduce((sum, m) => sum + getValue(m.period, 'itc_sgst'), 0)],
      ['(A) ITC Available - CESS', ...months.map(m => getValue(m.period, 'itc_cess')), months.reduce((sum, m) => sum + getValue(m.period, 'itc_cess'), 0)],
      [''],
      ['(C) Net ITC - IGST', ...months.map(m => getValue(m.period, 'itc_net_igst')), months.reduce((sum, m) => sum + getValue(m.period, 'itc_net_igst'), 0)],
      ['(C) Net ITC - CGST', ...months.map(m => getValue(m.period, 'itc_net_cgst')), months.reduce((sum, m) => sum + getValue(m.period, 'itc_net_cgst'), 0)],
      ['(C) Net ITC - SGST', ...months.map(m => getValue(m.period, 'itc_net_sgst')), months.reduce((sum, m) => sum + getValue(m.period, 'itc_net_sgst'), 0)],
      ['(C) Net ITC - CESS', ...months.map(m => getValue(m.period, 'itc_net_cess')), months.reduce((sum, m) => sum + getValue(m.period, 'itc_net_cess'), 0)],
    ];

    // Section 6.1 Payment data
    const section61Data = [
      [''],
      ['6.1 PAYMENT OF TAX', ...Array(months.length + 1).fill('')],
      headerRow,
      ['Tax Payable - IGST', ...months.map(m => getValue(m.period, 'tax_payable_igst')), months.reduce((sum, m) => sum + getValue(m.period, 'tax_payable_igst'), 0)],
      ['Tax Payable - CGST', ...months.map(m => getValue(m.period, 'tax_payable_cgst')), months.reduce((sum, m) => sum + getValue(m.period, 'tax_payable_cgst'), 0)],
      ['Tax Payable - SGST', ...months.map(m => getValue(m.period, 'tax_payable_sgst')), months.reduce((sum, m) => sum + getValue(m.period, 'tax_payable_sgst'), 0)],
      ['Tax Payable - CESS', ...months.map(m => getValue(m.period, 'tax_payable_cess')), months.reduce((sum, m) => sum + getValue(m.period, 'tax_payable_cess'), 0)],
      [''],
      ['Paid through ITC - IGST', ...months.map(m => getValue(m.period, 'tax_paid_itc_igst')), months.reduce((sum, m) => sum + getValue(m.period, 'tax_paid_itc_igst'), 0)],
      ['Paid through ITC - CGST', ...months.map(m => getValue(m.period, 'tax_paid_itc_cgst')), months.reduce((sum, m) => sum + getValue(m.period, 'tax_paid_itc_cgst'), 0)],
      ['Paid through ITC - SGST', ...months.map(m => getValue(m.period, 'tax_paid_itc_sgst')), months.reduce((sum, m) => sum + getValue(m.period, 'tax_paid_itc_sgst'), 0)],
      ['Paid through ITC - CESS', ...months.map(m => getValue(m.period, 'tax_paid_itc_cess')), months.reduce((sum, m) => sum + getValue(m.period, 'tax_paid_itc_cess'), 0)],
      [''],
      ['Paid in Cash - IGST', ...months.map(m => getValue(m.period, 'tax_paid_cash_igst')), months.reduce((sum, m) => sum + getValue(m.period, 'tax_paid_cash_igst'), 0)],
      ['Paid in Cash - CGST', ...months.map(m => getValue(m.period, 'tax_paid_cash_cgst')), months.reduce((sum, m) => sum + getValue(m.period, 'tax_paid_cash_cgst'), 0)],
      ['Paid in Cash - SGST', ...months.map(m => getValue(m.period, 'tax_paid_cash_sgst')), months.reduce((sum, m) => sum + getValue(m.period, 'tax_paid_cash_sgst'), 0)],
      ['Paid in Cash - CESS', ...months.map(m => getValue(m.period, 'tax_paid_cash_cess')), months.reduce((sum, m) => sum + getValue(m.period, 'tax_paid_cash_cess'), 0)],
      [''],
      ['Interest - IGST', ...months.map(m => getValue(m.period, 'interest_igst')), months.reduce((sum, m) => sum + getValue(m.period, 'interest_igst'), 0)],
      ['Interest - CGST', ...months.map(m => getValue(m.period, 'interest_cgst')), months.reduce((sum, m) => sum + getValue(m.period, 'interest_cgst'), 0)],
      ['Interest - SGST', ...months.map(m => getValue(m.period, 'interest_sgst')), months.reduce((sum, m) => sum + getValue(m.period, 'interest_sgst'), 0)],
      ['Late Fee - CGST', ...months.map(m => getValue(m.period, 'late_fee_cgst')), months.reduce((sum, m) => sum + getValue(m.period, 'late_fee_cgst'), 0)],
      ['Late Fee - SGST', ...months.map(m => getValue(m.period, 'late_fee_sgst')), months.reduce((sum, m) => sum + getValue(m.period, 'late_fee_sgst'), 0)],
    ];

    // Combine all data
    const allData = [
      ['GSTR-3B Month-on-Month Summary'],
      ['Client: ' + clientName],
      ['Financial Year: ' + fyName],
      [''],
      ...section31Data,
      ...section4Data,
      ...section61Data,
    ];

    const ws = XLSX.utils.aoa_to_sheet(allData);

    // Set column widths
    ws['!cols'] = [{ wch: 35 }, ...months.map(() => ({ wch: 12 })), { wch: 14 }];

    XLSX.utils.book_append_sheet(wb, ws, 'GSTR-3B Monthly');

    // Generate buffer
    const buffer = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename=GSTR3B_Monthly_${fyName.replace(/\//g, '-')}.xlsx`);
    res.send(buffer);

  } catch (error) {
    console.error('Export monthly GSTR-3B error:', error);
    res.status(500).json({ success: false, message: 'Server error.' });
  }
});

module.exports = router;
