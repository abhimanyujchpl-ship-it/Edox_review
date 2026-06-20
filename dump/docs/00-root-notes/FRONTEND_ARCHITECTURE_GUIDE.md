# EDOX 2.0 Frontend Architecture Guide

## 🎯 Overview
This document explains the complete frontend UI/UX architecture of EDOX 2.0 to help integrate other applications into this structure.

---

## 📦 Tech Stack

### Core Technologies
- **Framework**: React 18.3.1 with TypeScript
- **Routing**: React Router DOM v7.13.1
- **Styling**: TailwindCSS v4.2.2
- **Build Tool**: Vite 6.0.7
- **HTTP Client**: Axios 1.13.6
- **Icons**: Lucide React 0.577.0
- **Charts**: Recharts 3.8.1
- **Excel Export**: XLSX 0.18.5

### Development Server
- **Host**: 127.0.0.1
- **Port**: 5013
- **Strict Port**: Yes

---

## 🏗️ Application Architecture

### 1. **Entry Point Structure**

```
App.tsx (Root)
├── BrowserRouter
├── AuthProvider (Authentication Context)
├── ToastProvider (Notifications Context)
└── AppRoutes (Route Configuration)
```

### 2. **Layout Hierarchy**

#### **Two Layout Systems:**

#### A. **Simple Layout** (`Layout.tsx`)
Used for: Platform-level pages (Dashboard, Modules list, etc.)

**Structure:**
```
┌─────────────────────────────────────────────┐
│  Sidebar (Primary)  │  Header (Secondary)   │
│  - Logo             │  - Toggle Button      │
│  - Navigation       │  - Page Title         │
│  - Sign Out         │  - Company Selector   │
│                     │  - User Info          │
│                     ├───────────────────────│
│                     │  Main Content Area    │
│                     │  (Outlet)             │
└─────────────────────────────────────────────┘
```

**Features:**
- Single collapsible sidebar (60px collapsed / 240px expanded)
- Top header with company selector
- Direct navigation items
- No nested navigation

#### B. **Module Shell** (`ModuleShell.tsx`)
Used for: Complex modules with sub-navigation

**Structure:**
```
┌──────────────────────────────────────────────────────────┐
│ Primary │ Secondary (Pinned/Hover) │  Header             │
│ Nav     │ Nav                      │  - Module Switcher  │
│ (64px)  │ (240px)                  │  - Company Selector │
│         │                          │  - Profile Menu     │
│ - Icon  │ - Module Title           ├─────────────────────│
│ - Label │ - Section Label          │                     │
│ - Menu  │ - Sub-navigation         │  Main Content       │
│         │   • Item 1               │  (Outlet)           │
│         │   • Item 2               │                     │
│         │   • Item 3               │                     │
│         │                          │                     │
│ Sign    │                          │                     │
│ Out     │                          │                     │
└──────────────────────────────────────────────────────────┘
```

**Features:**
- **Primary Navigation** (64px): Icon-based vertical menu
- **Secondary Navigation** (240px): Detailed sub-menu
  - **Pinned Mode**: Always visible
  - **Hover Mode**: Appears on hover as flyout
- **Smart Navigation**: Auto-detects active section based on URL
- **User Preference**: Remembers pinned/hover mode per user

---

## 🎨 Design System

### Color Palette
```css
/* Primary Colors */
slate-50   : #f8fafc  /* Backgrounds */
slate-100  : #f1f5f9  /* Page background */
slate-200  : #e2e8f0  /* Borders */
slate-500  : #64748b  /* Secondary text */
slate-600  : #475569  /* Primary text */
slate-700  : #334155  /* Headings */
slate-900  : #0f172a  /* Active/Dark elements */

/* Accent Colors */
primary-500: Custom primary color
red-50/600 : Error/Logout states
emerald-50/700: Success states
blue-50/700: Info states
```

### Typography
```css
/* Font Sizes */
text-[9px]   : Tiny labels (primary nav)
text-[10px]  : Small labels
text-[11px]  : Body small
text-xs (12px): Body text
text-sm (14px): Headings small
text-base (16px): Headings
text-lg (18px): Page titles
text-xl (20px): Large numbers

/* Font Weights */
font-medium (500): Default
font-semibold (600): Sub-headings
font-bold (700): Headings
font-extrabold (800): Stats/Numbers
```

### Spacing & Sizing
```css
/* Heights */
h-8  : 32px (Buttons, inputs)
h-14 : 56px (Headers)

/* Widths */
w-60 : 240px (Sidebar expanded)
w-[64px]: 64px (Primary nav)
w-[74px]: 74px (Sidebar collapsed)

/* Padding */
p-2, p-2.5, p-3, p-4 (8px, 10px, 12px, 16px)

/* Gaps */
gap-2, gap-2.5, gap-3 (8px, 10px, 12px)

/* Border Radius */
rounded-lg : 8px (Buttons, cards)
rounded-xl : 12px (Panels, modals)
rounded-2xl: 16px (Large cards)
rounded-3xl: 24px (Flyouts)
rounded-full: Full circle (Pills)
```

### Component Patterns

#### **Button Styles**
```tsx
// Primary Button
className="h-8 px-3 rounded-lg bg-slate-900 text-white hover:bg-slate-800"

// Secondary Button
className="h-8 px-3 rounded-lg border border-slate-200 text-slate-600 hover:bg-slate-50"

// Danger Button
className="h-8 px-3 rounded-lg border border-slate-200 text-slate-600 hover:bg-red-50 hover:text-red-600"

// Icon Button
className="h-8 w-8 rounded-lg border border-slate-200 text-slate-500 hover:bg-slate-50"
```

#### **Card Styles**
```tsx
// Standard Card
className="bg-white rounded-xl border border-slate-200 p-3"

// Hover Card
className="bg-white rounded-xl border border-slate-200 p-3 hover:shadow-lg hover:shadow-slate-200/50 transition-all"

// Stat Card
className="bg-white rounded-xl border border-slate-200/80 p-3.5 hover:shadow-lg transition-all"
```

#### **Input Styles**
```tsx
// Text Input
className="h-8 px-3 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700 focus:outline-none focus:ring-2 focus:ring-primary-500/40"

// Select Dropdown
className="h-8 min-w-[260px] px-3 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700"
```

#### **Table Styles**
```tsx
// Table Container
className="bg-white rounded-xl border border-slate-200 overflow-hidden"

// Table Header
className="bg-slate-50/80 text-[9px] uppercase tracking-wider text-slate-500"

// Table Row
className="hover:bg-slate-50/60 transition-colors"
```

---

## 🔐 Authentication System

### Auth Context (`AuthContext.tsx`)

**Features:**
- JWT token-based authentication
- User session persistence (localStorage)
- Multi-license support
- License switching capability

**User Object Structure:**
```typescript
type AuthUser = {
  id: number;
  username: string;
  email: string;
  phone: string | null;
  full_name: string;
  role: string;
  is_active: boolean;
  has_license_access: boolean;
  license_count: number;
  primary_license_name: string | null;
  active_license_id: number | null;
  accessible_licenses: AccessibleLicense[];
  created_at?: string | null;
};

type AccessibleLicense = {
  id: number;
  license_name: string;
  owner_username: string | null;
};
```

**Auth Methods:**
```typescript
const { 
  user,                    // Current user object
  token,                   // JWT token
  selectedLicenseId,       // Active license ID
  loading,                 // Loading state
  login,                   // Login function
  register,                // Register function
  resetPassword,           // Password reset
  setSelectedLicenseId,    // Switch license
  logout                   // Logout function
} = useAuth();
```

**Storage Keys:**
- `auth_token`: JWT token
- `auth_user`: User object (JSON)
- `selected_license_id`: Active license ID
- `selected_company_id`: Active company ID
- `secondary-nav-mode:{userId}`: Navigation preference

---

## 🧭 Routing Architecture

### Route Structure

```
/ (Root)
├── /login
├── /signup
├── /forgot-password
├── /no-license
├── / (Dashboard - ModuleHomePage)
└── /module/{module-name}
    ├── /module/admin
    │   ├── masters/financial-years
    │   └── masters/license-access
    ├── /module/connectors
    │   ├── companies
    │   ├── sync
    │   ├── masters/voucher-map
    │   ├── masters/ledger-tax-map
    │   ├── masters/stock-items
    │   ├── masters/ledgers
    │   ├── reports/day-book
    │   ├── reports/registers
    │   ├── reports/data
    │   ├── reports/duties-taxes
    │   └── reports/stock-reco
    ├── /module/compliance
    │   ├── gst/*
    │   ├── tds/*
    │   ├── 26as/*
    │   └── master/*
    ├── /module/finance-reporting
    │   ├── financials/*
    │   ├── books-review/*
    │   ├── documents
    │   ├── analytics
    │   └── search
    ├── /module/tracker
    │   └── masters/*
    ├── /module/books-closure
    └── /module/books
```

### Protected Routes

**ProtectedRoute Component:**
```tsx
<ProtectedRoute allowWithoutLicense={false}>
  <YourComponent />
</ProtectedRoute>
```

**Features:**
- Redirects to `/login` if not authenticated
- Redirects to `/no-license` if no license access
- Shows loading state during auth check

---

## 📋 Module Configuration

### Module Options (`moduleOptions.ts`)

**Module Definition:**
```typescript
type ModuleOption = {
  key: string;           // Unique identifier
  label: string;         // Display name
  to: string;            // Route path
  icon: LucideIcon;      // Icon component
  description: string;   // Short description
};
```

**Available Modules:**
1. **Admin** - User, masters, and license administration
2. **Connectors** - Integration connectors and extractors
3. **Compliance** - Compliance and GST workflows
4. **Finance Reporting** - Financial statements and MIS
5. **Books Closure** - Period close controls
6. **Tracker** - Masters and tracking workflows
7. **Books** - General books module

---

## 🎛️ Navigation Configuration

### Primary Navigation Items

**Structure:**
```typescript
type PrimaryNavItem = {
  key: string;              // Unique key
  label: string;            // Display label
  icon: LucideIcon;         // Icon component
  items: SecondaryNavItem[]; // Sub-navigation
};
```

### Secondary Navigation Items

**Structure:**
```typescript
type SecondaryNavItem = {
  to: string;                    // Route path
  label: string;                 // Display label
  icon: LucideIcon;              // Icon component
  children?: SecondaryNavItem[]; // Nested items (optional)
};
```

**Example Configuration:**
```typescript
const primaryItems: PrimaryNavItem[] = [
  {
    key: "masters",
    label: "Masters",
    icon: Database,
    items: [
      { to: "/module/myapp/masters/users", label: "Users", icon: Users },
      { to: "/module/myapp/masters/roles", label: "Roles", icon: Shield },
      { 
        to: "/module/myapp/masters/settings", 
        label: "Settings", 
        icon: Settings,
        children: [
          { to: "/module/myapp/masters/settings/general", label: "General", icon: Cog },
          { to: "/module/myapp/masters/settings/advanced", label: "Advanced", icon: Wrench }
        ]
      }
    ]
  }
];
```

---

## 🔄 State Management

### Context Providers

#### 1. **AuthContext**
- User authentication state
- License management
- Token handling

#### 2. **ToastContext**
- Notification system
- Success/Error messages

### Local Storage Keys

```typescript
// Authentication
AUTH_TOKEN_KEY = "auth_token"
AUTH_USER_KEY = "auth_user"
SELECTED_LICENSE_KEY = "selected_license_id"

// Application State
SELECTED_COMPANY_KEY = "selected_company_id"
SECONDARY_NAV_MODE_PREFIX = "secondary-nav-mode"
```

### Custom Events

```typescript
// Company Selection Changed
window.dispatchEvent(
  new CustomEvent("selected-company-id-change", { 
    detail: { companyId: number } 
  })
);

// Entities Updated
window.dispatchEvent(new CustomEvent("entities-updated"));

// License Changed
window.dispatchEvent(
  new CustomEvent("selected-license-id-change", { 
    detail: { licenseId: number } 
  })
);
```

---

## 🎨 UI Components

### Company Selector

**Features:**
- Dropdown in header
- Persists selection to localStorage
- Broadcasts change events
- Auto-refresh capability
- Fallback to GST entities API

**Usage:**
```tsx
<ModuleShell
  showCompanySelector={true}
  // ... other props
/>
```

### Module Switcher

**Features:**
- Dropdown menu in header
- Quick navigation between modules
- Icon-based menu items

### Profile Menu

**Features:**
- User information display
- Email and phone
- License selector (if multiple licenses)
- Dropdown in header

---

## 📱 Responsive Design

### Breakpoints
```css
sm:  640px  /* Small devices */
md:  768px  /* Medium devices */
lg:  1024px /* Large devices */
xl:  1280px /* Extra large */
2xl: 1536px /* 2X Extra large */
```

### Grid Layouts
```tsx
// 2 columns on mobile, 4 on large screens
className="grid grid-cols-2 lg:grid-cols-4 gap-3"

// 1 column on mobile, 2 on small, 3 on large
className="grid sm:grid-cols-2 lg:grid-cols-3 gap-4"
```

---

## 🔌 API Integration

### API Client (`lib/api.ts`)

**Base Configuration:**
```typescript
import axios from 'axios';

const api = axios.create({
  baseURL: process.env.VITE_API_URL || 'http://localhost:8000',
  headers: {
    'Content-Type': 'application/json'
  }
});

// Request interceptor (adds auth token)
api.interceptors.request.use((config) => {
  const token = localStorage.getItem('auth_token');
  if (token) {
    config.headers.Authorization = `Bearer ${token}`;
  }
  return config;
});

// Response interceptor (handles errors)
api.interceptors.response.use(
  (response) => response,
  (error) => {
    if (error.response?.status === 401) {
      // Redirect to login
    }
    return Promise.reject(error);
  }
);
```

**Usage:**
```typescript
// GET request
const response = await api.get<DataType>('/endpoint');
const data = response.data;

// POST request
await api.post('/endpoint', { key: 'value' });

// PUT request
await api.put('/endpoint/:id', { key: 'value' });

// DELETE request
await api.delete('/endpoint/:id');
```

---

## 🎯 How to Integrate Your Application

### Step 1: Create Module Option

**File:** `src/pages/module/moduleOptions.ts`

```typescript
import { YourIcon } from "lucide-react";

export const MODULE_OPTIONS: ModuleOption[] = [
  // ... existing modules
  {
    key: "your-app",
    label: "Your App Name",
    to: "/module/your-app",
    icon: YourIcon,
    description: "Your app description"
  }
];
```

### Step 2: Create Module Layout

**File:** `src/pages/module/YourAppModuleLayout.tsx`

```typescript
import ModuleShell from "../../components/ModuleShell";
import { MODULE_OPTIONS } from "./moduleOptions";
import { YourIcon, SubIcon1, SubIcon2 } from "lucide-react";

const primaryItems = [
  {
    key: "section1",
    label: "Section 1",
    icon: SubIcon1,
    items: [
      { to: "/module/your-app/page1", label: "Page 1", icon: SubIcon1 },
      { to: "/module/your-app/page2", label: "Page 2", icon: SubIcon2 }
    ]
  }
];

export default function YourAppModuleLayout() {
  return (
    <ModuleShell
      appTitle="Your App"
      appSubtitle="App Subtitle"
      moduleLabel="Your App"
      appIcon={YourIcon}
      primaryItems={primaryItems}
      moduleOptions={MODULE_OPTIONS}
      showCompanySelector={true} // or false
    />
  );
}
```

### Step 3: Create Pages

**File:** `src/modules/your-app/pages/YourPage.tsx`

```typescript
import { useState, useEffect } from "react";
import api from "../../../lib/api";

export default function YourPage() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.get('/your-endpoint')
      .then(response => setData(response.data))
      .finally(() => setLoading(false));
  }, []);

  if (loading) {
    return <div>Loading...</div>;
  }

  return (
    <div className="space-y-4 max-w-7xl">
      <h1 className="text-lg font-bold text-slate-900">Your Page</h1>
      {/* Your content */}
    </div>
  );
}
```

### Step 4: Add Routes

**File:** `src/App.tsx`

```typescript
import YourAppModuleLayout from "./pages/module/YourAppModuleLayout";
import YourPage from "./modules/your-app/pages/YourPage";

// Inside AppRoutes component:
<Route
  path="/module/your-app"
  element={
    <ProtectedRoute>
      <YourAppModuleLayout />
    </ProtectedRoute>
  }
>
  <Route index element={<Navigate to="page1" replace />} />
  <Route path="page1" element={<YourPage />} />
  <Route path="page2" element={<AnotherPage />} />
</Route>
```

### Step 5: Use Common Patterns

#### **Data Table Pattern:**
```tsx
<div className="bg-white rounded-xl border border-slate-200 overflow-hidden">
  <div className="px-4 py-2.5 border-b border-slate-100">
    <h3 className="text-xs font-bold text-slate-700">Table Title</h3>
  </div>
  <div className="overflow-x-auto">
    <table className="w-full text-[11px]">
      <thead>
        <tr className="bg-slate-50/80 text-[9px] uppercase">
          <th className="text-left py-2 px-3">Column</th>
        </tr>
      </thead>
      <tbody>
        <tr className="hover:bg-slate-50/60">
          <td className="py-2 px-3">Data</td>
        </tr>
      </tbody>
    </table>
  </div>
</div>
```

#### **Stat Cards Pattern:**
```tsx
<div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
  <div className="bg-white rounded-xl border border-slate-200 p-3.5">
    <div className="flex items-center gap-3">
      <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-teal-500 to-emerald-600 flex items-center justify-center">
        <Icon className="w-5 h-5 text-white" />
      </div>
      <div>
        <p className="text-xl font-extrabold text-slate-900">1,234</p>
        <p className="text-[10px] text-slate-500">Label</p>
      </div>
    </div>
  </div>
</div>
```

#### **Form Pattern:**
```tsx
<form className="space-y-3">
  <div>
    <label className="block text-xs font-medium text-slate-700 mb-1">
      Field Label
    </label>
    <input
      type="text"
      className="w-full h-8 px-3 rounded-lg border border-slate-200 bg-slate-50 text-xs"
    />
  </div>
  <button className="h-8 px-4 rounded-lg bg-slate-900 text-white text-xs">
    Submit
  </button>
</form>
```

---

## 🎨 Icon System

**Using Lucide React:**
```typescript
import { 
  Home, Users, Settings, Database, FileText,
  ChevronRight, Plus, Edit, Trash, Search
} from "lucide-react";

// Usage
<Home className="w-4 h-4" />
<Users className="w-5 h-5 text-slate-600" />
```

**Common Icons:**
- Navigation: `Home`, `Menu`, `ChevronRight`, `ChevronDown`
- Actions: `Plus`, `Edit`, `Trash`, `Save`, `X`
- Data: `Database`, `FileText`, `Table2`, `BarChart`
- Users: `User`, `Users`, `CircleUserRound`
- Status: `Check`, `AlertCircle`, `Info`, `XCircle`

---

## 📊 Utility Functions

### Format Utilities (`lib/utils.ts`)

```typescript
// Merge Tailwind classes
import { clsx } from "clsx";
import { twMerge } from "tailwind-merge";

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

// Format numbers
export function formatNumber(value: number): string {
  return new Intl.NumberFormat('en-IN').format(value);
}

// Format dates
export function formatDateTime(date: string | null): string {
  if (!date) return '-';
  return new Date(date).toLocaleString('en-IN');
}

// Format currency
export function formatCurrency(value: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR'
  }).format(value);
}
```

---

## 🚀 Best Practices

### 1. **Component Organization**
```
src/
├── components/          # Shared components
├── contexts/            # React contexts
├── lib/                 # Utilities
├── modules/             # Feature modules
│   └── your-app/
│       ├── components/  # Module-specific components
│       ├── pages/       # Module pages
│       └── types/       # TypeScript types
└── pages/               # Top-level pages
```

### 2. **Naming Conventions**
- Components: PascalCase (`UserList.tsx`)
- Files: camelCase (`api.ts`, `utils.ts`)
- CSS Classes: kebab-case (Tailwind)
- Constants: UPPER_SNAKE_CASE

### 3. **TypeScript Types**
```typescript
// Always define types for API responses
type ApiResponse<T> = {
  data: T;
  message?: string;
  status: number;
};

// Use type inference where possible
const [data, setData] = useState<YourType | null>(null);
```

### 4. **Error Handling**
```typescript
try {
  const response = await api.get('/endpoint');
  setData(response.data);
} catch (error) {
  console.error('Error:', error);
  // Show toast notification
} finally {
  setLoading(false);
}
```

### 5. **Loading States**
```typescript
if (loading) {
  return (
    <div className="h-64 flex items-center justify-center">
      <RefreshCw className="w-5 h-5 animate-spin text-slate-500" />
    </div>
  );
}
```

---

## 📝 Summary Checklist

To integrate your application:

- [ ] Add module to `moduleOptions.ts`
- [ ] Create module layout with `ModuleShell`
- [ ] Define primary and secondary navigation
- [ ] Create page components
- [ ] Add routes to `App.tsx`
- [ ] Use consistent styling (Tailwind classes)
- [ ] Implement loading states
- [ ] Handle errors gracefully
- [ ] Use TypeScript types
- [ ] Follow naming conventions
- [ ] Test navigation flow
- [ ] Test company selector (if needed)
- [ ] Test authentication flow

---

## 🎓 Key Concepts

1. **Modular Architecture**: Each feature is a self-contained module
2. **Nested Routing**: React Router handles nested layouts
3. **Context-Based State**: Auth and Toast use React Context
4. **Persistent State**: localStorage for user preferences
5. **Event-Driven**: Custom events for cross-component communication
6. **Responsive Design**: Mobile-first with Tailwind breakpoints
7. **Type Safety**: TypeScript for all components
8. **Consistent Styling**: Tailwind utility classes
9. **Icon System**: Lucide React for all icons
10. **API Integration**: Axios with interceptors

---

## 📞 Support

For questions or issues:
1. Check existing modules for examples
2. Review component patterns in `components/`
3. Examine module layouts in `pages/module/`
4. Study navigation configs in module layouts

---

**End of Guide**
