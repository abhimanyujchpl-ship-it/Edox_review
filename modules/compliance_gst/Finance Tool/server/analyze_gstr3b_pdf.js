// Analyze GSTR-3B PDF structure
const fs = require('fs');
const path = require('path');
const PDFParser = require('pdf2json');

async function analyzePDF() {
  const filePath = path.join(__dirname, 'uploads', 'sample_gstr3b.pdf');
  
  const pdfParser = new PDFParser();
  
  pdfParser.on('pdfParser_dataError', err => console.error(err.parserError));
  
  pdfParser.on('pdfParser_dataReady', pdfData => {
    console.log('===== GSTR-3B PDF Analysis =====\n');
    console.log('Number of pages:', pdfData.Pages?.length);
    console.log('');
    
    // Extract all text
    const allTexts = [];
    pdfData.Pages?.forEach((page, pageIndex) => {
      console.log(`\n===== Page ${pageIndex + 1} =====\n`);
      page.Texts?.forEach(textItem => {
        const text = decodeURIComponent(textItem.R?.[0]?.T || '');
        if (text.trim()) {
          allTexts.push(text);
          console.log(text);
        }
      });
    });
  });
  
  pdfParser.loadPDF(filePath);
}

analyzePDF().catch(console.error);
