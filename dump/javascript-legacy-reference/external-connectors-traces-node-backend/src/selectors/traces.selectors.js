// export const tracesSelectors = {
//   loginUserIdInput: "//input[contains(translate(@placeholder,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),'user id') or contains(translate(@placeholder,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),'tan') or contains(translate(@aria-label,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),'user id') or contains(translate(@aria-label,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),'tan')]",
//   loginUserIdLabelToInput: "//*[contains(translate(normalize-space(.),'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),'enter your user id')]/following::input[1]",
//   complianceFlutterNode: "//flt-semantics[contains(translate(.,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),'compliance under income-tax act') or contains(translate(.,'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),'compliance')]",
//   downloadsMenu: "//span[contains(@class,'menutext') and normalize-space()='Downloads']",
//   requestedDownloadsLink: "//a[contains(@href,'filedownload')]",
//   tableRows: "//table//tr",
//   viewAllRadioId: 'search3',
//   requestNumberInputId: 'requestno',
//   dateFromInputId: 'fromDate',
//   dateToInputId: 'toDate',
//   searchButtonId: 'btnsearch',
//   downloadHttpButtonId: 'downloadhttp'
// };




export const tracesSelectors = {
  loginUserIdInput: "//input[contains(@placeholder,'User') or contains(@placeholder,'Enter TAN')]",
  loginUserIdLabelToInput: "//*[contains(translate(normalize-space(.),'ABCDEFGHIJKLMNOPQRSTUVWXYZ','abcdefghijklmnopqrstuvwxyz'),'enter your user id')]/following::input[1]",

  complianceFlutterNode: "//flt-semantics[contains(.,'Compliance under Income-tax Act')]",

  downloadsMenu: "//span[contains(@class,'menutext') and contains(normalize-space(.),'Downloads')]",
  statementsPaymentsMenu: "//span[contains(@class,'menutext') and contains(normalize-space(.),'Statements') and contains(normalize-space(.),'Payments')]",
  statementStatusLink: "//a[contains(normalize-space(.),'Statement Status')]",
  statementStatusSubmitLink: "//a[contains(normalize-space(.),'View Statement Status')]",

  requestedDownloadsLink: "//a[contains(@href,'filedownload') and contains(.,'Requested Downloads')]",

  tableRows: "//table//tbody/tr[td]",

  requestNumberRadioId: 'search1',
  dateRangeRadioId: 'search2',
  viewAllRadioId: 'search3',
  requestNumberInputId: 'reqNo',
  requestNumberGoButtonId: 'getListByReqId',
  dateFromInputId: 'frmDate',
  dateToInputId: 'toDate',
  dateRangeGoButtonId: 'getListByDate',
  searchButtonId: 'btnsearch',
  downloadHttpButtonId: 'downloadhttp'
};
