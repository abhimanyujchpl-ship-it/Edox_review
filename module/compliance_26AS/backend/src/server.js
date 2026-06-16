import express from 'express';
import cors from 'cors';
import { router } from './api/routes.js';
import { db, createEntity, initializeDbStore } from './store/db.js';

const app = express();
const gatewayToken = process.env.COMPLIANCE_26AS_GATEWAY_TOKEN || 'change-me-26as-gateway-token';

function requirePlatformGateway(req, res, next) {
  if (req.path === '/health' || req.path === '/ping') {
    return next();
  }

  const token = req.header('x-platform-gateway-token');
  if (!token || token !== gatewayToken) {
    return res.status(401).json({ detail: 'Unauthorized gateway token' });
  }

  return next();
}

app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use('/api/compliance_26as', requirePlatformGateway, router);

async function bootstrap() {
  await initializeDbStore();

  if (db.roles.length === 0) {
    ['Admin', 'Manager', 'Reviewer', 'Preparer', 'Client'].forEach((name) => db.roles.push(createEntity({ name })));
    [
      'View clients','Add/edit clients','Upload files','Connect portal','Trigger portal download','Run reconciliation','Resolve mismatches','Approve reconciliation','Download reports','Manage users','Manage settings'
    ].forEach((description) => db.permissions.push(createEntity({ code: description.toLowerCase().replace(/[^a-z0-9]+/g, '_'), description })));
  }

  const port = process.env.PORT || 3310;
  app.listen(port, () => {
    console.log(`TaxLens 26AS backend running on http://localhost:${port}`);
  });
}

bootstrap().catch((error) => {
  console.error('[26AS DB] Failed to initialize backend:', error);
  process.exit(1);
});
