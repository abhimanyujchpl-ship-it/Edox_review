/**
 * Get current return period in MMYYYY format
 * @returns {string} Current return period (e.g., "022026" for February 2026)
 */
export const getCurrentReturnPeriod = () => {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const year = now.getFullYear();
  return `${month}${year}`;
};

/**
 * Get previous month's return period in MMYYYY format
 * @returns {string} Previous month's return period
 */
export const getPreviousReturnPeriod = () => {
  const now = new Date();
  now.setMonth(now.getMonth() - 1);
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const year = now.getFullYear();
  return `${month}${year}`;
};

/**
 * Get current financial year based on date
 * @param {Date} date - Date to check (defaults to now)
 * @returns {{ startYear: number, endYear: number, name: string }}
 */
export const getCurrentFinancialYear = (date = new Date()) => {
  const month = date.getMonth() + 1; // 1-indexed
  const year = date.getFullYear();
  
  // Financial year starts in April (month 4)
  const startYear = month >= 4 ? year : year - 1;
  const endYear = startYear + 1;
  
  return {
    startYear,
    endYear,
    name: `${startYear}-${String(endYear).slice(-2)}`, // e.g., "2025-26"
    yearStart: `${startYear}-04-01`,
    yearEnd: `${endYear}-03-31`,
  };
};

/**
 * Check if a return period is within a financial year
 * @param {string} returnPeriod - Return period in MMYYYY format
 * @param {{ startYear: number, endYear: number }} fy - Financial year object
 * @returns {boolean}
 */
export const isReturnPeriodInFY = (returnPeriod, fy) => {
  if (!returnPeriod || !fy) return false;
  
  const month = parseInt(returnPeriod.substring(0, 2), 10);
  const year = parseInt(returnPeriod.substring(2), 10);
  
  // April-December of start year
  if (month >= 4 && month <= 12 && year === fy.startYear) return true;
  // January-March of end year
  if (month >= 1 && month <= 3 && year === fy.endYear) return true;
  
  return false;
};

/**
 * Get suggested return period for a financial year
 * Prefers current month if within FY, otherwise returns first month of FY
 * @param {{ startYear: number, endYear: number }} fy - Financial year object
 * @returns {string} Suggested return period in MMYYYY format
 */
export const getSuggestedReturnPeriod = (fy) => {
  if (!fy) return '';
  
  const current = getCurrentReturnPeriod();
  
  // If current month is within this FY, suggest it
  if (isReturnPeriodInFY(current, fy)) {
    return current;
  }
  
  // Otherwise, suggest first month of FY (April)
  return `04${fy.startYear}`;
};

/**
 * Format return period for display (Full format: "Feb 2026")
 * @param {string} period - Return period in MMYYYY format
 * @returns {string} Formatted string (e.g., "Feb 2026")
 */
export const formatReturnPeriodShort = (period) => {
  if (!period || period.length < 6) return '';
  
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const month = parseInt(period.substring(0, 2), 10);
  const year = period.substring(2);
  
  return `${monthNames[month - 1]} ${year}`;
};

/**
 * Format return period in MMMYY format (e.g., "JAN25", "FEB26")
 * @param {string} period - Return period in MMYYYY format
 * @returns {string} Formatted string (e.g., "JAN25")
 */
export const formatReturnPeriodMMMYY = (period) => {
  if (!period || period.length < 6) return period || '';
  
  const monthNames = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];
  const month = parseInt(period.substring(0, 2), 10);
  const year = period.substring(4); // Last 2 digits of year
  
  if (month < 1 || month > 12) return period;
  return `${monthNames[month - 1]}${year}`;
};

/**
 * Parse return period from various formats to MMYYYY
 * @param {string} period - Return period in various formats (MMYYYY, MMMYY, "Jan 2026", etc.)
 * @returns {string} Normalized MMYYYY format
 */
export const normalizeReturnPeriod = (period) => {
  if (!period) return '';
  const s = String(period).trim();
  
  // Already in MMYYYY format
  if (/^\d{6}$/.test(s)) return s;
  
  // MMMYY format (e.g., "JAN25")
  const mmmyy = s.match(/^([A-Z]{3})(\d{2})$/i);
  if (mmmyy) {
    const monthNames = { JAN: '01', FEB: '02', MAR: '03', APR: '04', MAY: '05', JUN: '06', JUL: '07', AUG: '08', SEP: '09', OCT: '10', NOV: '11', DEC: '12' };
    const month = monthNames[mmmyy[1].toUpperCase()];
    const yearShort = mmmyy[2];
    const year = parseInt(yearShort, 10) >= 50 ? `19${yearShort}` : `20${yearShort}`;
    return month ? `${month}${year}` : '';
  }
  
  return s;
};

export default {
  getCurrentReturnPeriod,
  getPreviousReturnPeriod,
  getCurrentFinancialYear,
  isReturnPeriodInFY,
  getSuggestedReturnPeriod,
  formatReturnPeriodShort,
  formatReturnPeriodMMMYY,
  normalizeReturnPeriod,
};
