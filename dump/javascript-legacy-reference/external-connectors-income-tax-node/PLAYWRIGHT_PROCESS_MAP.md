# Playwright Process Map (Legacy -> EDOX Services)

This map tracks how legacy `src/server.js` automation logic is split into maintainable services in `modules/External_Connectors/Income_Tax/backend/src/services`.

## 1) Portal Browser/Session

Legacy process group:

- `launchPersistentContext`
- `channel: msedge`
- `headless: false`
- `acceptDownloads: true`
- temp persistent profile
- profile cleanup
- anti-bot init script (`navigator.webdriver`, `window.chrome`, `languages`, `plugins`)
- diagnostics screenshot + HTML capture
- safe resource optimization only

Target service mapping:

- `backend/src/services/portal/browserContext.service.js`
- `backend/src/services/portal/portalDiagnostics.service.js`
- `backend/src/services/portal/portalNavigation.service.js`
- `backend/src/utils/safePath.js`
- `backend/src/utils/constants.js`

## 2) Portal Login

Legacy process group:

- `openPortalLoginPage`
- `submitPortalUserId`
- `waitForPortalPasswordPage`
- `confirmPortalSecureAccess`
- `fillPortalPassword`
- login/continue button click orchestration
- `waitForPortalLoginCompletion`
- dashboard detection
- CAPTCHA/OTP detection
- permission denied detection
- invalid password detection
- net banking recovery
- popup dismissal

Target service mapping:

- `backend/src/services/portal/portalLogin.service.js`
- `backend/src/services/portal/captcha.service.js`
- `backend/src/services/portal/portalNavigation.service.js`
- `backend/src/services/portal/portalSelectors.service.js`
- `backend/src/services/portal/portalDiagnostics.service.js`

## 3) ITR Downloads

Legacy process group:

- `openItrPortalYearSelection`
- `navigateToFiledReturns`
- `openFiledReturnsDirectly`
- `applyAssessmentYearFilter`
- `buildAssessmentYearVariants`
- `searchFiledReturnRowAcrossPages`
- pagination handling helpers
- `findFiledReturnRow`
- trigger ITR download
- document kinds: `receipt`, `receipt-form`, `json`, `xml`, `intimation`
- `startPortalDownload`
- response fallback handling
- file naming and metadata save

Target service mapping:

- `backend/src/services/portal/filedReturns.service.js`
- `backend/src/services/portal/itrDownload.service.js`
- `backend/src/services/portal/portalDownload.service.js`
- `backend/src/services/storage/fileStore.service.js`
- `backend/src/services/storage/metadataStore.service.js`
- `backend/src/utils/assessmentYears.js`
- `backend/src/utils/fileNames.js`
- `backend/src/utils/mimeTypes.js`

## 4) Form 26AS

Legacy process group:

- `download26AsPdfFromPortal`
- `navigateToForm26AsPortalFlow`
- `openForm26AsDirectly`
- `openForm26AsViaMenu`
- `waitForTraces26AsWindow`
- `proceedToAnnualTaxStatementPage`
- `apply26AsSelectionFilters`
- select assessment year + view type
- `trigger26AsPortalPdfDownload`
- pdf capture hook
- PDF buffer validation
- async job status + polling
- metadata save

Target service mapping:

- `backend/src/services/portal/form26asDownload.service.js`
- `backend/src/services/portal/portalNavigation.service.js`
- `backend/src/services/portal/portalDownload.service.js`
- `backend/src/services/jobs/jobStore.service.js`
- `backend/src/services/jobs/automationQueue.service.js`
- `backend/src/services/storage/metadataStore.service.js`

## 5) AIS/TIS

Legacy process group:

- `downloadAisDocumentFromPortal`
- `navigateToAisPortalFlow`
- `openAisViaMenu`
- `openAisDirectly`
- `waitForAisPortalWindow`
- `proceedToAisMainPage`
- `ensureAisDetailsPage`
- select financial year
- select user/PAN
- select AIS/TIS
- trigger download
- metadata save

Target service mapping:

- `backend/src/services/portal/aisDownload.service.js`
- `backend/src/services/portal/portalNavigation.service.js`
- `backend/src/services/portal/portalDownload.service.js`
- `backend/src/services/storage/metadataStore.service.js`

## 6) Cross-Cutting Behavior

- Saved files list/view/download/delete -> `backend/src/controllers/savedFiles.controller.js` + storage services
- Diagnostics -> `backend/src/services/portal/portalDiagnostics.service.js` + `backend/data/diagnostics/`
- Path safety -> `backend/src/utils/safePath.js`
- Validation -> `backend/src/utils/validation.js`
- Job status APIs -> `backend/src/controllers/jobs.controller.js` + job services
