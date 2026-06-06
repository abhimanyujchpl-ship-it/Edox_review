export type SectionDetailCategory = 'TDS' | 'TCS';

export type SectionDetailRow = {
  sectionNo: string;
  description: string;
  category: SectionDetailCategory;
};

export type SectionDetailsReportYear = {
  financialYear: string;
  taxYear: string;
  rows: SectionDetailRow[];
};

function sectionRow(sectionNo: string, description: string): SectionDetailRow {
  return {
    sectionNo,
    description,
    category: sectionNo.toUpperCase().startsWith('206C') ? 'TCS' : 'TDS',
  };
}

const FY_2022_23_SECTION_DETAILS: SectionDetailRow[] = [
  sectionRow('192', 'Salary'),
  sectionRow('192A', 'TDS on PF withdrawal'),
  sectionRow('193', 'Interest on Securities'),
  sectionRow('194', 'Dividends'),
  sectionRow("194A", "Interest other than 'Interest on securities'"),
  sectionRow('194B', 'Winning from lottery or crossword puzzle, etc'),
  sectionRow('194BB', 'Winning from horse race'),
  sectionRow('194C', 'Payments to contractors and sub-contractors'),
  sectionRow('194D', 'Insurance commission'),
  sectionRow('194DA', 'Payment in respect of life insurance policy'),
  sectionRow('194E', 'Payments to non-resident sportsmen or sports associations'),
  sectionRow('194EE', 'Payments in respect of deposits under National Savings Scheme'),
  sectionRow('194F', 'Payments on account of repurchase of units by Mutual Fund or Unit Trust of India'),
  sectionRow('194G', 'Commission, price, etc. on sale of lottery tickets'),
  sectionRow('194H', 'Commission or brokerage'),
  sectionRow('194I(a)', 'Rent on hiring of plant and machinery'),
  sectionRow('194I(b)', 'Rent on other than plant and machinery'),
  sectionRow('194IA', 'TDS on Sale of immovable property'),
  sectionRow('194IB', 'Payment of rent by certain individuals or Hindu undivided family'),
  sectionRow('194IC', 'Payment under specified agreement'),
  sectionRow('194J(a)', 'Fees for technical services'),
  sectionRow('194J(b)', 'Fees for professional services or royalty etc'),
  sectionRow('194K', 'Income payable to a resident assessee in respect of units of a specified mutual fund or of the units of the Unit Trust of India'),
  sectionRow('194LA', 'Payment of compensation on acquisition of certain immovable'),
  sectionRow('194LB', 'Income by way of Interest from Infrastructure Debt fund'),
  sectionRow('194LC', 'Income by way of interest from specified company payable to a non-resident'),
  sectionRow('194LBA', 'Certain income from units of a business trust'),
  sectionRow('194LBB', 'Income in respect of units of investment fund'),
  sectionRow('194LBC', 'Income in respect of investment in securitization trust'),
  sectionRow('194R', 'Benefits or perquisites of business or profession'),
  sectionRow('194S', 'Payment of consideration for transfer of virtual digital asset by persons other than specified persons'),
  sectionRow('Proviso to section 194B', 'Winnings from lotteries and crossword puzzles, etc where consideration is made in kind or cash is not sufficient to meet the tax liability and tax has been paid before such winnings are released'),
  sectionRow('First Proviso to sub-section(1) of section 194R', 'Benefits or perquisites of business or profession where such benefit is provided in kind or where part in cash is not sufficient to meet tax liability and tax required to be deducted is paid before such benefit is released'),
  sectionRow('Proviso to sub-section(1) of section 194S', 'Payment for transfer of virtual digital asset where payment is in kind or in exchange of another virtual digital asset and tax required to be deducted is paid before such payment is released'),
  sectionRow('194LD', 'TDS on interest on bonds / government securities'),
  sectionRow('194M', 'Payment of certain sums by certain individuals or Hindu Undivided Family'),
  sectionRow('194N', 'Payment of certain amounts in cash other than cases covered by first proviso or third proviso'),
  sectionRow('194O', 'Payment of certain sums by e-commerce operator to e-commerce participant'),
  sectionRow('194P', 'Deduction of tax in case of specified senior citizen'),
  sectionRow('194Q', 'Deduction of tax at source on payment of certain sum for purchase of goods'),
  sectionRow('195', 'Other sums payable to a non-resident'),
  sectionRow('196A', 'Income in respect of units of non-residents'),
  sectionRow('196B', 'Payments in respect of units to an offshore fund'),
  sectionRow('196C', 'Income from foreign currency bonds or shares of Indian'),
  sectionRow('196D', 'Income of foreign institutional investors from securities'),
  sectionRow('196DA', 'Income of specified fund from securities'),
  sectionRow('206CA', 'Collection at source from alcoholic liquor for human'),
  sectionRow('206CB', 'Collection at source from timber obtained under forest lease'),
  sectionRow('206CC', 'Collection at source from timber obtained by any mode other than a forest lease'),
  sectionRow('206CD', 'Collection at source from any other forest produce (not being tendu leaves)'),
  sectionRow('206CE', 'Collection at source from any scrap'),
  sectionRow('206CF', 'Collection at source from contractors or licensee or lease relating to parking lots'),
  sectionRow('206CG', 'Collection at source from contractors or licensee or lease relating to toll plaza'),
  sectionRow('206CH', 'Collection at source from contractors or licensee or lease relating to mine or quarry'),
  sectionRow('206CI', 'Collection at source from tendu Leaves'),
  sectionRow('206CJ', 'Collection at source from on sale of certain Minerals'),
  sectionRow('206CK', 'Collection at source on cash sale of Bullion and Jewellery'),
  sectionRow('206CL', 'Collection at source on sale of Motor vehicle'),
  sectionRow('206CM', 'Collection at source on sale in cash of any goods(other than bullion/jewelry)'),
  sectionRow('206CN', 'Collection at source on providing of any services(other than Chapter-XVII-B)'),
  sectionRow('206CO', 'Collection at source on remittance under LRS for purchase of overseas tour program package'),
  sectionRow('206CP', 'Collection at source on remittance under LRS for educational loan taken from financial institution mentioned in section 80E'),
  sectionRow('206CQ', 'Collection at source on remittance under LRS for purpose other than for purchase of overseas tour package or for educational loan taken from financial institution'),
  sectionRow('206CR', 'Collection at source on sale of goods'),
];

export const SECTION_DETAILS_REPORT_YEARS: SectionDetailsReportYear[] = [
  {
    financialYear: '2022-23',
    taxYear: '2023-24',
    rows: FY_2022_23_SECTION_DETAILS,
  },
];

export function getSectionDetailsReportYear(financialYear: string): SectionDetailsReportYear {
  return SECTION_DETAILS_REPORT_YEARS.find((year) => year.financialYear === financialYear) || SECTION_DETAILS_REPORT_YEARS[0];
}
