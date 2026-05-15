# GST Reconciliation Tool

A comprehensive web application for Chartered Accountants to reconcile GST returns (GSTR-1, GSTR-2B, GSTR-3B) with books data.

## 🚀 Features

### Authentication
- ✅ Email & Password login
- ✅ Google OAuth integration
- ✅ Password reset with OTP via email
- ✅ JWT-based session management

### Core Features
- ✅ Multi-workspace support
- ✅ Client management
- ✅ GSTIN validation
- 🔜 GSTR-1 import & reconciliation
- 🔜 GSTR-2B import & reconciliation
- 🔜 GSTR-3B verification
- 🔜 Books data import (Sales, Purchases)
- 🔜 Comprehensive reports

## 🛠️ Tech Stack

- **Frontend**: React 18, Vite, Material-UI
- **Backend**: Node.js, Express.js
- **Database**: PostgreSQL
- **Authentication**: JWT, Passport.js (Google OAuth)

## 📋 Prerequisites

1. **Node.js** (v18 or higher)
2. **PostgreSQL** (v14 or higher)
3. **npm** or **yarn**

## ⚙️ Setup Instructions

### 1. Clone and Install Dependencies

```bash
# Navigate to project folder
cd "C:\Projects\Finance Tool"

# Install all dependencies (root, client, server)
npm run install:all
```

### 2. Configure PostgreSQL Database

The application uses PostgreSQL with these default settings:
- **Host**: localhost
- **Port**: 5432
- **Username**: postgres
- **Password**: Sai2.0
- **Database**: gst_reconciliation

Create the database:
```sql
CREATE DATABASE gst_reconciliation;
```

Or run this in pgAdmin or psql.

### 3. Initialize Database Tables

```bash
npm run db:init
```

This will create all necessary tables:
- users
- workspaces
- workspace_members
- clients
- otp_codes
- gstr1_data
- gstr2b_data
- books_sales
- books_purchases

### 4. Configure Environment Variables

Edit `server/.env` file:

```env
# Server
PORT=5002
NODE_ENV=development

# Database (already configured)
DB_HOST=localhost
DB_PORT=5432
DB_NAME=gst_reconciliation
DB_USER=postgres
DB_PASSWORD=Sai2.0

# JWT
JWT_SECRET=your-super-secret-jwt-key-change-in-production

# Google OAuth (Get from Google Cloud Console)
GOOGLE_CLIENT_ID=your-google-client-id
GOOGLE_CLIENT_SECRET=your-google-client-secret
GOOGLE_CALLBACK_URL=http://localhost:5002/api/auth/google/callback

# Email (For OTP - use Gmail with App Password)
EMAIL_HOST=smtp.gmail.com
EMAIL_PORT=587
EMAIL_USER=your-email@gmail.com
EMAIL_PASSWORD=your-app-specific-password

# Frontend URL
FRONTEND_URL=http://localhost:5174
```

### 5. Start Development Servers

```bash
# Start both frontend and backend
npm run dev

# Or start separately:
npm run dev:server  # Backend on http://localhost:5002
npm run dev:client  # Frontend on http://localhost:5174
```

### 6. Access the Application

Open your browser and go to: **http://localhost:5174**

## 📁 Project Structure

```
Finance Tool/
├── client/                 # Frontend (Vite + React)
│   ├── src/
│   │   ├── components/     # Reusable components
│   │   ├── context/        # React Context providers
│   │   ├── pages/          # Page components
│   │   ├── services/       # API services
│   │   └── App.jsx         # Main app component
│   └── package.json
│
├── server/                 # Backend (Node.js + Express)
│   ├── config/             # Database & Passport config
│   ├── middleware/         # Auth middleware
│   ├── routes/             # API routes
│   ├── scripts/            # DB initialization
│   ├── utils/              # Email service
│   ├── index.js            # Server entry point
│   └── package.json
│
├── DEVELOPMENT_PLAN.md     # Detailed development roadmap
├── package.json            # Root package.json
└── README.md               # This file
```

## 🔐 Setting Up Google OAuth (Optional)

1. Go to [Google Cloud Console](https://console.cloud.google.com/)
2. Create a new project
3. Enable Google+ API
4. Go to Credentials → Create OAuth 2.0 Client ID
5. Set Authorized redirect URI: `http://localhost:5002/api/auth/google/callback`
6. Copy Client ID and Secret to `.env` file

## 📧 Setting Up Email OTP (Optional)

For Gmail:
1. Enable 2-Factor Authentication on your Google account
2. Go to Google Account → Security → App passwords
3. Generate a new app password
4. Use this password in `EMAIL_PASSWORD` in `.env`

## 🎯 API Endpoints

### Authentication
- `POST /api/auth/register` - Register new user
- `POST /api/auth/login` - Login with email/password
- `GET /api/auth/google` - Google OAuth login
- `POST /api/auth/forgot-password` - Request OTP
- `POST /api/auth/verify-otp` - Verify OTP
- `POST /api/auth/reset-password` - Reset password
- `GET /api/auth/me` - Get current user

### Workspaces
- `GET /api/workspaces` - Get all workspaces
- `POST /api/workspaces` - Create workspace
- `GET /api/workspaces/:id` - Get workspace details
- `PUT /api/workspaces/:id` - Update workspace
- `DELETE /api/workspaces/:id` - Delete workspace

### Clients
- `GET /api/clients/workspace/:id` - Get clients by workspace
- `POST /api/clients` - Create client
- `GET /api/clients/:id` - Get client details
- `PUT /api/clients/:id` - Update client
- `DELETE /api/clients/:id` - Delete client

## 📝 Next Steps (Development Roadmap)

See [DEVELOPMENT_PLAN.md](./DEVELOPMENT_PLAN.md) for detailed roadmap including:
- Phase 2: Client & Workspace Management
- Phase 3: Data Import Module
- Phase 4: Reconciliation Engine
- Phase 5: Reports & Analytics
- Phase 6: Advanced Features

## 🤝 Support

For any queries, please reach out to the development team.

---

Built with ❤️ for Chartered Accountants
