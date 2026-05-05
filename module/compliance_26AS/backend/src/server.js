import express from 'express';
import cors from 'cors';
import { router } from './api/routes.js';
import { db, createEntity } from './store/db.js';

const app = express();
app.use(cors());
app.use(express.json({ limit: '10mb' }));
app.use('/api/compliance_26as', router);

if (db.roles.length === 0) {
  ['Admin', 'Manager', 'Reviewer', 'Preparer', 'Client'].forEach((name) => db.roles.push(createEntity({ name })));
  [
    'View clients','Add/edit clients','Upload files','Connect portal','Trigger portal download','Run reconciliation','Resolve mismatches','Approve reconciliation','Download reports','Manage users','Manage settings'
  ].forEach((description) => db.permissions.push(createEntity({ code: description.toLowerCase().replace(/[^a-z0-9]+/g, '_'), description })));
}

const port = process.env.PORT || 3210;
app.listen(port, () => {
  console.log(`TaxLens 26AS backend running on http://localhost:${port}`);
});
