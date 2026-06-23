# Edox AWS Deployment Plan

Last updated: 2026-06-23

This is the active deployment plan for moving Edox to AWS with the current single frontend and Java Spring Boot backend.
Old Java conversion and cleanup planning documents remain archived under `dump/docs/03-java-history`.

## Current Application Baseline

| Area | Current repo location | Current local runtime | Deployment target |
| --- | --- | --- | --- |
| Frontend | `platform/frontend` | Vite dev server on `127.0.0.1:5513` | S3 private bucket + CloudFront |
| Backend | `platform/java-backend` | Spring Boot on `127.0.0.1:8126` | Docker image on ECS Fargate |
| Database | PostgreSQL local/fresh DB | Flyway enabled in Java backend | Amazon RDS for PostgreSQL |
| Migrations | `platform/java-backend/src/main/resources/db/migration` | Flyway | Flyway against RDS |
| Auth | Java JWT/security | Local env secrets | AWS Secrets Manager or SSM Parameter Store |
| Files/uploads/exports | Java backend roots via env | Local filesystem paths | S3 bucket-backed storage |
| Browser automation | Java orchestration + agent boundary | Local agent workflows | Separate worker, likely EC2/Windows if visible browser is required |

## Selected AWS Architecture

These are the recommended selections for long-term maintainability.

| Decision | Selected option | Reason | Status |
| --- | --- | --- | --- |
| AWS region | `ap-south-1` Mumbai, pending user confirmation | Closest common region for India users; lower latency | Pending confirmation |
| Frontend hosting | S3 private bucket + CloudFront + ACM SSL | Static React/Vite build is best served from CDN; CloudFront supports HTTPS/custom domain | Selected |
| Backend hosting | ECS Fargate behind Application Load Balancer | Good long-term AWS-native container runtime; no EC2 server maintenance for API | Selected |
| Container registry | Amazon ECR | Native ECS image source | Selected |
| Database | Amazon RDS PostgreSQL | Managed backups, snapshots, SSL, Multi-AZ option, PostgreSQL compatibility | Selected |
| Secrets | AWS Secrets Manager preferred; SSM Parameter Store acceptable for lower cost | Keeps DB/JWT secrets out of `.env` and repo | Selected, final service pending |
| File storage | S3 application bucket | Needed for uploads, exports, generated files, and durable storage | Selected |
| Logs | CloudWatch Logs | Native ECS/RDS/ALB log destination | Selected |
| Domain | Route 53 + ACM certificates | Clean frontend/API URLs and HTTPS | Pending domain details |
| CI/CD | GitHub Actions | Existing GitHub repo can build, test, push image, and deploy | Selected |
| App Runner | Not selected | AWS documentation says App Runner is no longer open to new customers | Rejected |
| Browser automation visible agent | Separate EC2/Windows worker if visible browser is mandatory | ECS Fargate is not appropriate for visible desktop browser sessions | Selected direction |

## Target URLs

| URL | Purpose | Status |
| --- | --- | --- |
| `https://app.<domain>` | Frontend user application | Domain pending |
| `https://api.<domain>` | Java backend API | Domain pending |
| `https://api.<domain>/actuator/health` | Backend health check | Pending backend deployment |

If no domain is available initially, we can deploy with temporary AWS URLs:

| AWS URL | Temporary usage |
| --- | --- |
| CloudFront distribution domain | Frontend testing |
| Application Load Balancer DNS | Backend/API testing |

## User Inputs Required

These should be filled before implementation starts.

| Item | Needed value | Current value |
| --- | --- | --- |
| AWS account ID | 12 digit AWS account ID | Pending |
| AWS region | Recommended `ap-south-1` | Pending confirmation |
| Domain name | Example: `edox.example.com` or root domain | Pending |
| Environment name | Recommended `staging` first, then `production` | Pending |
| Database size | Recommended start: small RDS PostgreSQL, upgrade later | Pending |
| High availability | Single-AZ for cost or Multi-AZ for production resilience | Pending |
| Secrets service | Secrets Manager or SSM Parameter Store | Pending |
| File bucket name preference | Optional custom bucket prefix | Pending |
| GitHub Actions deployment approval | Whether CI/CD should deploy automatically or manually | Pending |
| Browser automation hosting | EC2/Windows worker or local/manual worker | Pending |

## AWS Account Bootstrap Status

| Step | Status | Notes |
| --- | --- | --- |
| AWS account created | Done | User confirmed account is created. Do not commit account credentials or root details. |
| AWS authentication created | Done | User confirmed authentication is available. Next step is to verify CLI/profile access locally without storing secrets in the repo. |
| Root user MFA / protected root access | Pending confirmation | AWS recommends MFA and protecting root credentials. Use root only for account-level tasks. |
| Billing budget/alert | Pending | Recommended before creating RDS/ECS resources. |
| AWS CLI local profile | Pending | Needed so Codex can verify account/region and later run deployment commands if user approves. |
| IAM Identity Center or deployment role | Pending | Recommended for temporary credentials and least-privilege access. |

## Deployment Principles

1. Deploy staging first unless the user explicitly approves direct production.
2. Keep local `.env` for local development only; production secrets move to AWS.
3. The frontend should call `https://api.<domain>` only, never localhost or retired sidecar ports.
4. Flyway must own production schema changes.
5. RDS snapshot must be taken before any production migration or cutover.
6. Backend containers must be immutable: build once, tag, push to ECR, deploy by image tag.
7. `dump`, `.tmp`, `.runtime-logs`, `target`, `dist`, and local logs must not be included in deployment artifacts.
8. Browser automation with visible UI is not part of the ECS API task; it will be a separate worker boundary.

## Go-Wise Implementation Chart

Status values:

- `Pending`
- `In Progress`
- `Blocked`
- `Done`
- `Skipped`

| Go | Area | What we will implement | Selected choice | User input needed | Validation | Status | Notes / update after each go |
| --- | --- | --- | --- | --- | --- | --- | --- |
| Go 1 | AWS readiness inventory | Confirm repo build commands, ports, env names, Docker needs, deployment excludes | Active frontend + Java backend only | None expected | `git status`, frontend build, Java test/package | Pending |  |
| Go 2 | Production env contract | Create/update prod env templates for frontend and Java backend without real secrets | Env templates only, no secret values committed | API domain, frontend domain | Build reads env contract correctly | Pending |  |
| Go 3 | Java backend Dockerfile | Add production Dockerfile for Spring Boot backend | Multi-stage Maven/JDK build if practical | None expected | Docker build locally if Docker available | Pending |  |
| Go 4 | Backend health and profile | Ensure container starts with db profile, actuator health, CORS, uploads, exports | `/actuator/health`, db profile, AWS env vars | Final CORS origins | Backend starts locally/container | Pending |  |
| Go 5 | Frontend production build config | Add AWS production frontend env and API base URL wiring | Vite build to `dist` | API URL | `npm.cmd run build` | Pending |  |
| Go 6 | AWS resource naming | Define names for ECR, ECS cluster/service, ALB, RDS, S3, CloudFront | Consistent `edox-<env>-...` names | Env name and domain | Naming table completed | Pending |  |
| Go 7 | RDS PostgreSQL plan | Define DB instance, subnet/security, backup, snapshot, SSL, parameter basics | RDS PostgreSQL | DB size, single-AZ/Multi-AZ | RDS checklist complete | Pending |  |
| Go 8 | Flyway deployment runbook | Write exact RDS migration flow and rollback checkpoint | Flyway from Java backend | Approval before production DB migration | Migration dry run on staging DB | Pending |  |
| Go 9 | S3 file storage plan | Map upload/export/download roots to S3 strategy | S3 app files bucket | Retention preference | File workflow checklist | Pending |  |
| Go 10 | ECS Fargate plan | Define ECR image, task definition, service, autoscaling, CloudWatch logs | ECS Fargate + ALB | CPU/memory preference | Backend reachable through ALB | Pending |  |
| Go 11 | Frontend S3/CloudFront plan | Define bucket, OAC, CloudFront behaviors, SPA fallback, cache policy | Private S3 + CloudFront | Domain/certificate | Frontend reachable via CloudFront | Pending |  |
| Go 12 | Domain and TLS | Configure ACM certificates and Route 53 records | `app.<domain>` and `api.<domain>` | Domain access | HTTPS works for app/API | Pending |  |
| Go 13 | Secrets management | Move DB URL/user/pass, JWT, agent tokens, CORS into AWS secret store | Secrets Manager preferred | Secret values | ECS reads secrets; no secrets in repo | Pending |  |
| Go 14 | CI/CD | GitHub Actions build/test/deploy pipeline | Manual approval deploy first | GitHub secrets / AWS IAM role | Pipeline deploys staging | Pending |  |
| Go 15 | AWS smoke/UAT | Run Playwright login, route sweep, Java UAT against AWS URLs | Existing tests with AWS base URL | Test user/license available | All critical tests pass | Pending |  |
| Go 16 | Observability | CloudWatch logs, alarms, health checks, RDS alarms | CloudWatch + ALB health | Alert email/SNS target | Alarm test/checklist | Pending |  |
| Go 17 | Backup and rollback | Document restore, rollback image, DB snapshot restore, frontend rollback | Image tags + RDS snapshots + CloudFront invalidation | Retention decision | Rollback rehearsal on staging | Pending |  |
| Go 18 | Production cutover | Final production deployment and DNS switch | Staging-proven process | Explicit production approval | Production UAT passes | Pending |  |
| Go 19 | Browser automation worker | Deploy or document separate visible browser worker | EC2/Windows likely | Worker hosting decision | Java can queue/orchestrate worker jobs | Pending |  |
| Go 20 | Post-deploy cleanup | Remove temporary URLs, verify secrets, update runbook, cost review | Final AWS runbook | None expected | Clean repo and AWS checklist | Pending |  |

## Detailed Phase Notes

### Phase 1: AWS Readiness Inventory

Tasks:

- Confirm frontend build command: `npm.cmd run build` in `platform/frontend`.
- Confirm Java backend package command from `platform/java-backend`.
- Confirm Java backend exposes `/actuator/health`.
- Confirm frontend production API base URL is configurable.
- Confirm Flyway migrations are complete and ordered.
- Confirm deployment excludes:
  - `dump`
  - `.tmp`
  - `.runtime-logs`
  - `platform/frontend/dist`
  - `platform/java-backend/target`
  - local `.env` files

Exit criteria:

- Repo status clean.
- Frontend build passes.
- Java backend package/test passes.
- Deployment file inventory documented.

### Phase 2: Environment Contract

Backend production variables:

| Variable | Purpose | AWS source |
| --- | --- | --- |
| `SPRING_PROFILES_ACTIVE` | Use DB profile | ECS task env |
| `SERVER_PORT` | Container port, likely `8126` or `8080` | ECS task env |
| `EDOX_DB_JDBC_URL` | RDS JDBC URL | Secrets Manager/SSM |
| `EDOX_DB_USERNAME` | DB username | Secrets Manager/SSM |
| `EDOX_DB_PASSWORD` | DB password | Secrets Manager/SSM |
| `EDOX_FLYWAY_ENABLED` | Enable migrations when approved | ECS task env |
| `EDOX_FRONTEND_ORIGIN` | Frontend URL for CORS | ECS task env |
| `EDOX_CORS_ALLOWED_ORIGINS` | Allowed frontend/API origins | ECS task env |
| `EDOX_AUTH_JWT_SECRET` | JWT signing secret if currently supported by app config | Secrets Manager/SSM |
| `AGENT_SHARED_TOKEN` | Agent integration token | Secrets Manager/SSM |
| `BROWSER_AGENT_PUBLIC_API_BASE_URL` | Browser worker URL if used | ECS task env |
| `COLLECTOR_PUBLIC_API_BASE_URL` | Collector endpoint if used | ECS task env |
| `EDOX_UPLOAD_ROOT` | Upload storage location | S3-backed setting |
| `EDOX_EXPORT_ROOT` | Export storage location | S3-backed setting |
| `EDOX_DOWNLOAD_ROOT` | Download storage location | S3-backed setting |

Frontend production variables:

| Variable | Purpose | AWS source |
| --- | --- | --- |
| `VITE_API_BASE_URL` or existing equivalent | API base URL | GitHub Actions build env |
| `VITE_APP_NAME` if used | App display name | GitHub Actions build env |

Exit criteria:

- Production examples exist.
- No real secret is committed.
- Local `.env` remains local-only.

### Phase 3: Backend Container

Tasks:

- Add/verify `Dockerfile` for Java backend.
- Add `.dockerignore` to exclude local/unwanted files.
- Ensure container starts with external env variables only.
- Expose correct backend port.
- Add health check target.

Exit criteria:

- Docker image builds.
- Container starts locally if Docker is available.
- `/actuator/health` returns `UP`.

### Phase 4: RDS and Flyway

Tasks:

- Create RDS PostgreSQL.
- Configure private subnet/security groups.
- Create database user/password.
- Store DB secrets in AWS.
- Run Flyway first on staging.
- For production, take RDS snapshot before migration.

Exit criteria:

- Flyway schema history table exists.
- Java backend connects to RDS.
- Login works against RDS-backed backend.

### Phase 5: Frontend Hosting

Tasks:

- Build frontend with production API URL.
- Upload `dist` to S3 private bucket.
- Create CloudFront distribution with Origin Access Control.
- Configure SPA fallback for React routes.
- Add cache policy:
  - long cache for hashed assets
  - short/no cache for `index.html`

Exit criteria:

- Frontend opens from CloudFront.
- Refreshing deep routes works.
- Frontend calls AWS backend API, not localhost.

### Phase 6: CI/CD

Tasks:

- GitHub Actions workflow for backend:
  - test/package Java backend
  - build Docker image
  - push image to ECR
  - update ECS service
- GitHub Actions workflow for frontend:
  - install dependencies
  - build
  - sync `dist` to S3
  - invalidate CloudFront
- Use manual approval for production.

Exit criteria:

- Staging deployment can be repeated from GitHub Actions.
- Production deployment requires explicit approval.

### Phase 7: AWS UAT

Tests to run against AWS frontend URL:

| Test | Purpose | Status |
| --- | --- | --- |
| Login with `sai` | Auth and session | Pending |
| Route sweep | Blank-page/access/API failure detection | Pending |
| Java UAT access scope | Permission scope | Pending |
| Java UAT data entry | Create/read module records | Pending |
| Java UAT boundary state | File/boundary workflows | Pending |
| Java UAT sync-agent | Sync and automation queue boundaries | Pending |

Exit criteria:

- No blank pages.
- No unexpected `401`, `403`, or `500` responses.
- All critical workflows pass.

## AWS Resource Naming Draft

Use this naming unless user chooses a different prefix.

| Resource | Staging name | Production name |
| --- | --- | --- |
| ECR repo | `edox-staging-java-backend` | `edox-production-java-backend` |
| ECS cluster | `edox-staging-cluster` | `edox-production-cluster` |
| ECS service | `edox-staging-api` | `edox-production-api` |
| ALB | `edox-staging-api-alb` | `edox-production-api-alb` |
| RDS DB | `edox_staging` | `edox_production` |
| Frontend bucket | `edox-staging-frontend-<account>` | `edox-production-frontend-<account>` |
| App files bucket | `edox-staging-files-<account>` | `edox-production-files-<account>` |
| CloudWatch log group | `/edox/staging/api` | `/edox/production/api` |

## Security Checklist

| Control | Target | Status |
| --- | --- | --- |
| HTTPS only | CloudFront and ALB/API | Pending |
| Secrets outside repo | Secrets Manager/SSM | Pending |
| RDS not public unless explicitly approved | Private subnet preferred | Pending |
| RDS backups enabled | Automated backups + snapshots | Pending |
| CORS restricted | Frontend domain only | Pending |
| JWT secret strong and rotated | AWS secret | Pending |
| ALB health checks enabled | `/actuator/health` | Pending |
| CloudWatch logs enabled | ECS task logs | Pending |
| Least privilege IAM | ECS task role and deploy role | Pending |
| S3 buckets private | CloudFront OAC for frontend; IAM for app files | Pending |

## Cost Control Checklist

| Cost area | Recommendation | Status |
| --- | --- | --- |
| ECS Fargate | Start small CPU/memory and scale after usage data | Pending |
| RDS | Start with small instance for staging; production size based on expected users | Pending |
| Multi-AZ | Use for production if uptime is important; skip for staging to reduce cost | Pending |
| CloudFront | Low cost for frontend; monitor data transfer | Pending |
| Logs | Set log retention, for example 14 or 30 days initially | Pending |
| Snapshots | Keep defined retention policy | Pending |

## Rollback Strategy

| Component | Rollback approach |
| --- | --- |
| Frontend | Re-sync previous `dist` build or revert CloudFront/S3 deployment artifact |
| Backend | Redeploy previous ECR image tag to ECS service |
| Database | Restore RDS snapshot if migration causes unrecoverable issue |
| DNS | Repoint Route 53 to previous target if needed |
| Browser worker | Keep previous worker package/AMI available |

## Implementation Update Log

Use this section to record each implementation pass.

| Date | Go | Updated by | What changed | Verification | Next action |
| --- | --- | --- | --- | --- | --- |
| 2026-06-23 | Planning | Codex | Created AWS deployment plan and selected recommended architecture | Plan document created | Confirm AWS account, region, domain, staging/production choice |
| 2026-06-23 | Account bootstrap | User/Codex | User confirmed AWS account and authentication are created | Document updated only; no credentials stored | Confirm region, staging-first choice, CLI/profile access, domain, and budget alert |

## Pending Confirmations Before Go 1

| Question | Recommended answer | Final answer |
| --- | --- | --- |
| AWS account and authentication created? | Yes | Done |
| Which AWS region? | `ap-south-1` Mumbai | Pending |
| Deploy staging first? | Yes | Pending |
| Do you have a domain? | Yes, provide domain or use temporary AWS URLs first | Pending |
| Secrets service? | AWS Secrets Manager for production | Pending |
| RDS HA mode? | Single-AZ for staging, Multi-AZ for production if budget allows | Pending |
| Browser automation hosting? | Separate EC2/Windows worker if visible browser is mandatory | Pending |

## Official AWS References

- AWS ECS Fargate: https://docs.aws.amazon.com/AmazonECS/latest/developerguide/AWS_Fargate.html
- Amazon RDS for PostgreSQL: https://docs.aws.amazon.com/AmazonRDS/latest/UserGuide/CHAP_PostgreSQL.html
- Amazon S3 static website hosting: https://docs.aws.amazon.com/AmazonS3/latest/userguide/WebsiteHosting.html
- Amazon CloudFront: https://docs.aws.amazon.com/AmazonCloudFront/latest/DeveloperGuide/Introduction.html
- AWS App Runner note: https://docs.aws.amazon.com/apprunner/latest/dg/what-is-apprunner.html
