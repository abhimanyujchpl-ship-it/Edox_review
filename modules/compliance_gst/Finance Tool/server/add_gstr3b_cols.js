const pool = require('./config/database');

(async () => {
  // Add missing columns
  await pool.query(`
    DO $$ 
    BEGIN 
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'inward_reverse_charge_igst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN inward_reverse_charge_igst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'inward_reverse_charge_cess') THEN
        ALTER TABLE gstr3b_data ADD COLUMN inward_reverse_charge_cess DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'itc_import_goods_igst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN itc_import_goods_igst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'itc_import_goods_cgst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN itc_import_goods_cgst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'itc_import_goods_sgst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN itc_import_goods_sgst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'itc_import_goods_cess') THEN
        ALTER TABLE gstr3b_data ADD COLUMN itc_import_goods_cess DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'itc_reverse_charge_igst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN itc_reverse_charge_igst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'itc_reverse_charge_cgst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN itc_reverse_charge_cgst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'itc_reverse_charge_sgst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN itc_reverse_charge_sgst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'itc_reverse_charge_cess') THEN
        ALTER TABLE gstr3b_data ADD COLUMN itc_reverse_charge_cess DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'itc_other_igst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN itc_other_igst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'itc_other_cgst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN itc_other_cgst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'itc_other_sgst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN itc_other_sgst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'itc_other_cess') THEN
        ALTER TABLE gstr3b_data ADD COLUMN itc_other_cess DECIMAL(15, 2) DEFAULT 0;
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
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'interest_igst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN interest_igst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'interest_cgst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN interest_cgst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'interest_sgst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN interest_sgst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'interest_cess') THEN
        ALTER TABLE gstr3b_data ADD COLUMN interest_cess DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'late_fee_cgst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN late_fee_cgst DECIMAL(15, 2) DEFAULT 0;
      END IF;
      IF NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_name = 'gstr3b_data' AND column_name = 'late_fee_sgst') THEN
        ALTER TABLE gstr3b_data ADD COLUMN late_fee_sgst DECIMAL(15, 2) DEFAULT 0;
      END IF;
    END $$;
  `);
  console.log('Columns added successfully!');
  process.exit(0);
})().catch(e => { console.error(e); process.exit(1); });
