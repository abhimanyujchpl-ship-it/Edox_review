const path = require('path');
const fs = require('fs');
const PDFParser = require('pdf2json');

// Test PDF parsing directly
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
        
        const fullText = allTexts.map(t => t.text).join('\n');
        console.log('PDF parsed successfully!');
        console.log('Number of text items:', allTexts.length);
        
        // Extract GSTIN
        const gstinMatch = fullText.match(/GSTIN\s*[:\-]?\s*(\d{2}[A-Z]{5}\d{4}[A-Z]\d[A-Z\d][A-Z\d])/i);
        console.log('GSTIN:', gstinMatch ? gstinMatch[1] : 'Not found');
        
        // Extract ARN
        const arnMatch = fullText.match(/ARN\s*[:\-]?\s*([A-Z]{2}\d+[A-Z])/i);
        console.log('ARN:', arnMatch ? arnMatch[1] : 'Not found');
        
        // Extract period
        const periodMatch = fullText.match(/(January|February|March|April|May|June|July|August|September|October|November|December)\s*20\d{2}-?\d{0,2}/i);
        console.log('Period:', periodMatch ? periodMatch[0] : 'Not found');
        
        // Look for Table 3.1 data
        console.log('\n--- Looking for Table 3.1 (Outward Supplies) ---');
        
        // Find numbers that look like tax values
        const taxableValueMatch = fullText.match(/7635348\.49/);
        console.log('Taxable Value 7635348.49 found:', taxableValueMatch ? 'Yes' : 'No');
        
        const cgstMatch = fullText.match(/193635\.03/);
        console.log('CGST 193635.03 found:', cgstMatch ? 'Yes' : 'No');
        
        resolve({ success: true });
        
      } catch (err) {
        reject(err);
      }
    });
    
    pdfParser.loadPDF(filePath);
  });
};

const testFile = path.join(__dirname, 'uploads', 'sample_gstr3b.pdf');
console.log('Testing PDF file:', testFile);
console.log('File exists:', fs.existsSync(testFile));

parseGSTR3BPDF(testFile)
  .then(result => {
    console.log('\nTest completed successfully!');
  })
  .catch(err => {
    console.error('Error:', err);
  });
