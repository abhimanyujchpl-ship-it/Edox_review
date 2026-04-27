# Go Live Guide (Cloud SQL + Cloud Run + Firebase Hosting)

This guide is for your current app:
- Frontend: React/Vite (`frontend`)
- Backend: FastAPI (`backend`)
- DB: PostgreSQL

Recommended production stack:
1. Cloud SQL for PostgreSQL (main database)
2. Cloud Run (backend API)
3. Firebase Hosting (frontend + `/api` rewrite to Cloud Run)
4. BigQuery later (optional, reporting only)

## 0) One-time tools (your laptop)

Install:
1. Google Cloud CLI (`gcloud`)
2. Firebase CLI (`npm install -g firebase-tools`)
3. Node.js 20+

Login:
```powershell
gcloud auth login
gcloud auth application-default login
firebase login
```

## 1) Set your deployment values

Run these in PowerShell (replace values):
```powershell
$PROJECT_ID = "your-project-id"
$REGION = "asia-south1"
$SQL_INSTANCE = "tally-sql-prod"
$SQL_DB = "tally_extractor"
$SQL_USER = "tally_app"
$SQL_PASS = "UseOnlyLettersNumbers123"  # keep URL-safe for easier setup
$AR_REPO = "tally-images"
$SERVICE = "tally-backend"
$SECRET_KEY = "replace-with-long-random-secret"

gcloud config set project $PROJECT_ID
$PROJECT_NUMBER = gcloud projects describe $PROJECT_ID --format="value(projectNumber)"
$RUN_SA = "$PROJECT_NUMBER-compute@developer.gserviceaccount.com"
$CB_SA = "$PROJECT_NUMBER@cloudbuild.gserviceaccount.com"
```

## 2) Enable required Google APIs

```powershell
gcloud services enable `
  run.googleapis.com `
  cloudbuild.googleapis.com `
  artifactregistry.googleapis.com `
  sqladmin.googleapis.com `
  secretmanager.googleapis.com `
  iam.googleapis.com
```

Grant required permissions:
```powershell
gcloud projects add-iam-policy-binding $PROJECT_ID `
  --member="serviceAccount:$RUN_SA" `
  --role="roles/cloudsql.client"

gcloud projects add-iam-policy-binding $PROJECT_ID `
  --member="serviceAccount:$RUN_SA" `
  --role="roles/secretmanager.secretAccessor"

gcloud projects add-iam-policy-binding $PROJECT_ID `
  --member="serviceAccount:$CB_SA" `
  --role="roles/artifactregistry.writer"
```

## 3) Create Cloud SQL (PostgreSQL)

Create instance:
```powershell
gcloud sql instances create $SQL_INSTANCE `
  --database-version=POSTGRES_16 `
  --region=$REGION `
  --cpu=1 `
  --memory=3840MB `
  --storage-size=20GB
```

Create database and app user:
```powershell
gcloud sql databases create $SQL_DB --instance=$SQL_INSTANCE
gcloud sql users create $SQL_USER --instance=$SQL_INSTANCE --password=$SQL_PASS
```

## 4) Create Secret Manager key for JWT

```powershell
$SECRET_KEY | gcloud secrets create tally-secret-key --data-file=-
```

If secret already exists:
```powershell
$SECRET_KEY | gcloud secrets versions add tally-secret-key --data-file=-
```

## 5) Build backend image (using Cloud Build)

Create Artifact Registry repo:
```powershell
gcloud artifacts repositories create $AR_REPO `
  --repository-format=docker `
  --location=$REGION `
  --description="Tally backend images"
```

Build and push image:
```powershell
$IMAGE_URI = "$REGION-docker.pkg.dev/$PROJECT_ID/$AR_REPO/$SERVICE:latest"

gcloud builds submit `
  --config cloudbuild.backend.yaml `
  --substitutions _IMAGE_URI=$IMAGE_URI `
  .
```

## 6) Deploy backend to Cloud Run

Cloud SQL connection name:
```powershell
$CONN = "$PROJECT_ID:$REGION:$SQL_INSTANCE"
```

DB URL (Cloud Run + Cloud SQL socket):
```powershell
$DATABASE_URL = "postgresql+psycopg2://$SQL_USER`:$SQL_PASS@/$SQL_DB?host=/cloudsql/$CONN"
```

Deploy:
```powershell
gcloud run deploy $SERVICE `
  --image=$IMAGE_URI `
  --region=$REGION `
  --allow-unauthenticated `
  --platform=managed `
  --add-cloudsql-instances=$CONN `
  --set-secrets SECRET_KEY=tally-secret-key:latest `
  --set-env-vars DATABASE_URL=$DATABASE_URL,ENVIRONMENT=production,LOG_LEVEL=INFO,ALLOWED_ORIGINS=https://YOUR_FIREBASE_DOMAIN
```

After deploy, copy backend URL from output. It looks like:
`https://tally-backend-xxxxx-xx.a.run.app`

## 7) Create first admin user (clean production init)

This app now includes `backend/app/init_admin.py` for production admin creation without demo data.

Create one-time Cloud Run Job:
```powershell
gcloud run jobs create tally-init-admin `
  --image=$IMAGE_URI `
  --region=$REGION `
  --add-cloudsql-instances=$CONN `
  --set-env-vars DATABASE_URL=$DATABASE_URL,ADMIN_USERNAME=admin,ADMIN_EMAIL=you@yourcompany.com,ADMIN_PASSWORD=ChangeMeNow123!,ADMIN_FULL_NAME=System Administrator `
  --set-secrets SECRET_KEY=tally-secret-key:latest `
  --command=python `
  --args=-m,app.init_admin
```

Execute job once:
```powershell
gcloud run jobs execute tally-init-admin --region=$REGION --wait
```

Optional: delete this job after successful run.

## 8) Deploy frontend to Firebase Hosting

Build frontend:
```powershell
cd frontend
npm ci
npm run build
cd ..
```

Use templates from repo:
1. Copy `.firebaserc.example` to `.firebaserc`
2. Set your project id in `.firebaserc`
3. Copy `firebase.json.example` to `firebase.json`
4. In `firebase.json`, confirm:
   - `serviceId` is your backend service (`tally-backend`)
   - `region` matches backend region

PowerShell:
```powershell
Copy-Item .firebaserc.example .firebaserc
Copy-Item firebase.json.example firebase.json
```

Then deploy hosting:
```powershell
firebase deploy --only hosting
```

Firebase gives a URL like:
`https://your-project-id.web.app`

## 9) Update backend CORS to final frontend domain

Run once with your actual frontend URL:
```powershell
gcloud run services update $SERVICE `
  --region=$REGION `
  --update-env-vars ALLOWED_ORIGINS=https://your-project-id.web.app,https://your-project-id.firebaseapp.com
```

## 10) Go-live validation checklist

1. Backend health: open `https://<cloud-run-url>/api/health`
2. Frontend opens at Firebase URL
3. Login with admin account created in step 7
4. Create workspace and entity in UI
5. Test Tally connection from Sync page
6. Run Sync Masters and Sync Vouchers
7. Verify reports and exports

## 11) BigQuery (later, optional)

Use BigQuery only for analytics dashboards and large reporting.
Do not replace app transactional DB initially.

When ready:
1. Keep Cloud SQL as source of truth
2. Replicate Cloud SQL -> BigQuery (Datastream or scheduled ETL)
3. Build BI dashboards on BigQuery

## Notes

- Local dev ports remain:
  - Backend: `8007`
  - Frontend: `5177`
- In Cloud Run, backend automatically supports platform port via `PORT` env var.
