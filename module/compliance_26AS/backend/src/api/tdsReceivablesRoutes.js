import express from 'express';
import { tdsReceivablesService } from '../services/tdsReceivablesService.js';

export const tdsReceivablesRouter = express.Router();

const RECEIVABLE_ACCOUNTED_OPTIONS = {
  queryOverrides: { tds_mapping_category: 'tds_receivable' }
};

function getErrorStatus(error) {
  if (error?.statusCode) return error.statusCode;
  if (error?.status) return error.status;
  return error?.name === 'AbortError' ? 504 : 502;
}

function getErrorDetail(error) {
  if (error?.name === 'AbortError') {
    return 'TDS Receivables upstream request timed out.';
  }
  return error?.message || 'Unable to load TDS Receivables data.';
}

async function sendJson(req, res, upstreamPath, options = {}) {
  try {
    const result = await tdsReceivablesService.forwardJson(req, upstreamPath, options);
    return res.status(result.status).json(result.payload);
  } catch (error) {
    return res.status(getErrorStatus(error)).json({ detail: getErrorDetail(error) });
  }
}

async function sendDownload(req, res, upstreamPath) {
  try {
    const result = await tdsReceivablesService.forwardDownload(req, upstreamPath, RECEIVABLE_ACCOUNTED_OPTIONS);
    Object.entries(result.headers).forEach(([key, value]) => res.setHeader(key, value));
    return res.status(result.status).send(result.body);
  } catch (error) {
    return res.status(getErrorStatus(error)).json({ detail: getErrorDetail(error) });
  }
}

tdsReceivablesRouter.get('/chart-of-accounts/saved', (req, res) =>
  sendJson(req, res, '/ingestion/chart_of_accounts/saved')
);

tdsReceivablesRouter.get('/accounted/transactions', (req, res) =>
  sendJson(req, res, '/accounted/transactions', RECEIVABLE_ACCOUNTED_OPTIONS)
);

tdsReceivablesRouter.get('/accounted/deducted', (req, res) =>
  sendJson(req, res, '/accounted/deducted', RECEIVABLE_ACCOUNTED_OPTIONS)
);

tdsReceivablesRouter.get('/accounted/paid', (req, res) =>
  sendJson(req, res, '/accounted/paid', RECEIVABLE_ACCOUNTED_OPTIONS)
);

tdsReceivablesRouter.get('/accounted/reconciliation', (req, res) =>
  sendJson(req, res, '/accounted/reconciliation', RECEIVABLE_ACCOUNTED_OPTIONS)
);

tdsReceivablesRouter.post('/accounted/without-expense-tags/save', (req, res) =>
  sendJson(req, res, '/accounted/without-expense-tags/save', {
    method: 'POST',
    body: { rows: Array.isArray(req.body?.rows) ? req.body.rows : [] }
  })
);

tdsReceivablesRouter.get('/accounted/section-maps/saved', (req, res) => {
  try {
    return res.json(tdsReceivablesService.getSectionMapRows(req));
  } catch (error) {
    return res.status(getErrorStatus(error)).json({ detail: getErrorDetail(error) });
  }
});

tdsReceivablesRouter.post('/accounted/section-maps/save', async (req, res) => {
  try {
    return res.json(await tdsReceivablesService.saveSectionMapRows(req));
  } catch (error) {
    return res.status(getErrorStatus(error)).json({ detail: getErrorDetail(error) });
  }
});

tdsReceivablesRouter.post('/accounted/final-rows/save', async (req, res) => {
  try {
    return res.json(await tdsReceivablesService.saveFinalRows(req));
  } catch (error) {
    return res.status(getErrorStatus(error)).json({ detail: getErrorDetail(error) });
  }
});

tdsReceivablesRouter.get('/accounted/export', (req, res) =>
  sendDownload(req, res, '/accounted/export')
);
