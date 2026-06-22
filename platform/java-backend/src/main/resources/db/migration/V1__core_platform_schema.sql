-- Core platform schema baseline for a Java/Flyway-owned Edox database.
-- Generated from the currently working local schema; data and flyway history are intentionally excluded.
-- Later V2+ migrations remain idempotent module hardening migrations.
--
-- PostgreSQL database dump
--


-- Dumped from database version 18.0
-- Dumped by pg_dump version 18.0

SET statement_timeout = 0;
SET lock_timeout = 0;
SET idle_in_transaction_session_timeout = 0;
SET transaction_timeout = 0;
SET client_encoding = 'UTF8';
SET standard_conforming_strings = on;
SELECT pg_catalog.set_config('search_path', '', false);
SET check_function_bodies = false;
SET xmloption = content;
SET client_min_messages = warning;
SET row_security = off;

--
-- Name: public; Type: SCHEMA; Schema: -; Owner: -
--

-- *not* creating schema, since initdb creates it


--
-- Name: CompanyRole; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."CompanyRole" AS ENUM (
    'ADMIN',
    'ACCOUNTANT',
    'VIEWER'
);


--
-- Name: ReconStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ReconStatus" AS ENUM (
    'MATCHED',
    'AMOUNT_MISMATCH',
    'SECTION_MISMATCH',
    'PAN_MISMATCH',
    'NOT_REFLECTED',
    'EXTRA_IN_26AS'
);


--
-- Name: ReconciliationRunStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."ReconciliationRunStatus" AS ENUM (
    'QUEUED',
    'RUNNING',
    'COMPLETED',
    'FAILED'
);


--
-- Name: UploadSourceType; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."UploadSourceType" AS ENUM (
    'BOOKS',
    'FORM26AS',
    'TRACES_CONSO',
    'CHALLANS',
    'TDS_PAYABLE',
    'APPLICABILITY_MASTER',
    'LOWER_DEDUCTION'
);


--
-- Name: UploadStatus; Type: TYPE; Schema: public; Owner: -
--

CREATE TYPE public."UploadStatus" AS ENUM (
    'PROCESSING',
    'COMPLETED',
    'FAILED'
);


SET default_tablespace = '';

SET default_table_access_method = heap;

--
-- Name: ApplicabilityMaster; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ApplicabilityMaster" (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    "companyId" text NOT NULL,
    "uploadBatchId" text NOT NULL,
    section text NOT NULL,
    "ratePercent" numeric(7,4) NOT NULL,
    "thresholdAmount" numeric(15,2),
    "noPanRatePercent" numeric(7,4),
    "effectiveFrom" timestamp(3) without time zone,
    "effectiveTo" timestamp(3) without time zone,
    notes text,
    "rawRow" jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: AuditLog; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."AuditLog" (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    "companyId" text NOT NULL,
    "userId" text,
    action text NOT NULL,
    "entityType" text,
    "entityId" text,
    meta jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: BooksTds; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."BooksTds" (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    "companyId" text NOT NULL,
    "uploadBatchId" text NOT NULL,
    pan text NOT NULL,
    tan text NOT NULL,
    "deductorName" text,
    section text NOT NULL,
    "amountPaid" numeric(15,2) NOT NULL,
    "tdsDeducted" numeric(15,2) NOT NULL,
    "tdsDeposited" numeric(15,2),
    "txnDate" timestamp(3) without time zone,
    "periodKey" text NOT NULL,
    "rawRow" jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: Challan; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Challan" (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    "companyId" text NOT NULL,
    "uploadBatchId" text NOT NULL,
    "challanNo" text NOT NULL,
    "challanDate" timestamp(3) without time zone,
    section text,
    "taxDeposited" numeric(15,2) NOT NULL,
    interest numeric(15,2),
    fee numeric(15,2),
    "otherAmount" numeric(15,2),
    "totalAmount" numeric(15,2) NOT NULL,
    "bsrCode" text,
    "verificationResult" text,
    "interestAllocatedQ" text,
    "otherAllocatedQ" text,
    "periodKey" text NOT NULL,
    "rawRow" jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: Company; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Company" (
    id text NOT NULL,
    "workspaceId" text NOT NULL,
    name text NOT NULL,
    "isActive" boolean DEFAULT true NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: CompanyMembership; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."CompanyMembership" (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    "userId" text NOT NULL,
    "workspaceId" text NOT NULL,
    "companyId" text NOT NULL,
    role public."CompanyRole" DEFAULT 'VIEWER'::public."CompanyRole" NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: DeductorDetail; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."DeductorDetail" (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    "companyId" text NOT NULL,
    "personMasterId" text NOT NULL,
    tan text NOT NULL,
    pan text,
    gstin text,
    name text NOT NULL,
    "nameAsPerDepartment" text,
    address text,
    city text,
    state text,
    "pinCode" text,
    "phoneNumber" text,
    email text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: Form26asTds; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Form26asTds" (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    "companyId" text NOT NULL,
    "uploadBatchId" text NOT NULL,
    pan text NOT NULL,
    tan text NOT NULL,
    "deductorName" text,
    section text NOT NULL,
    "amountPaid" numeric(15,2) NOT NULL,
    "tdsDeducted" numeric(15,2) NOT NULL,
    "tdsDeposited" numeric(15,2),
    "creditDate" timestamp(3) without time zone,
    "periodKey" text NOT NULL,
    "rawRow" jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: LowerDeductionCertificate; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."LowerDeductionCertificate" (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    "companyId" text NOT NULL,
    "uploadBatchId" text NOT NULL,
    pan text NOT NULL,
    section text,
    "ratePercent" numeric(7,4) NOT NULL,
    "certificateNo" text,
    "effectiveFrom" timestamp(3) without time zone,
    "effectiveTo" timestamp(3) without time zone,
    "rawRow" jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: NatureOfTransaction; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."NatureOfTransaction" (
    id text NOT NULL,
    "userId" text NOT NULL,
    name text NOT NULL,
    keywords text DEFAULT '[]'::text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: PersonMaster; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."PersonMaster" (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    "companyId" text NOT NULL,
    name text NOT NULL,
    "isSystem" boolean DEFAULT false NOT NULL,
    "isActive" boolean DEFAULT true NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: PortalPaymentHistory; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."PortalPaymentHistory" (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    "companyId" text NOT NULL,
    "financialYear" text NOT NULL,
    "sourceKey" text NOT NULL,
    cin text,
    "bankReferenceNumber" text,
    "assessmentYear" text,
    "paymentType" text,
    amount numeric(15,2),
    "paymentDateTime" timestamp(3) without time zone,
    "paymentDateTimeText" text,
    "actionAvailable" boolean DEFAULT true NOT NULL,
    "rawRow" jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: ReconciliationResult; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ReconciliationResult" (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    "runId" text NOT NULL,
    "booksId" text,
    "form26asId" text,
    status public."ReconStatus" NOT NULL,
    "amountDiff" numeric(15,2),
    reason text,
    resolved boolean DEFAULT false NOT NULL,
    "resolvedById" text,
    "resolvedAt" timestamp(3) without time zone,
    comment text,
    "followUpRequired" boolean DEFAULT false NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: ReconciliationRun; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."ReconciliationRun" (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    "companyId" text NOT NULL,
    "createdById" text NOT NULL,
    status public."ReconciliationRunStatus" DEFAULT 'QUEUED'::public."ReconciliationRunStatus" NOT NULL,
    "tolerancePaise" integer DEFAULT 1000 NOT NULL,
    "fromDate" timestamp(3) without time zone,
    "toDate" timestamp(3) without time zone,
    stats jsonb,
    "errorMessage" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "startedAt" timestamp(3) without time zone,
    "finishedAt" timestamp(3) without time zone
);


--
-- Name: TdsPayableLedger; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TdsPayableLedger" (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    "companyId" text NOT NULL,
    "uploadBatchId" text NOT NULL,
    "voucherNo" text,
    "vendorName" text,
    pan text,
    section text NOT NULL,
    "amountPaid" numeric(15,2) NOT NULL,
    "tdsPayable" numeric(15,2) NOT NULL,
    "txnDate" timestamp(3) without time zone,
    "periodKey" text NOT NULL,
    "rawRow" jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: TracesConsoTds; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TracesConsoTds" (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    "companyId" text NOT NULL,
    "uploadBatchId" text NOT NULL,
    pan text NOT NULL,
    tan text NOT NULL,
    "deductorName" text,
    section text NOT NULL,
    "amountPaid" numeric(15,2) NOT NULL,
    "tdsDeducted" numeric(15,2) NOT NULL,
    "challanNo" text,
    "bsrCode" text,
    "challanDate" timestamp(3) without time zone,
    "creditDate" timestamp(3) without time zone,
    "periodKey" text NOT NULL,
    "rawRow" jsonb,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: TracesConversion; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."TracesConversion" (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    "companyId" text NOT NULL,
    "savedByUserId" text,
    "sourceFileName" text,
    "financialYear" text NOT NULL,
    "assessmentYear" text NOT NULL,
    quarter text NOT NULL,
    "returnType" text NOT NULL,
    "parsedData" jsonb NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: UploadBatch; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."UploadBatch" (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    "companyId" text NOT NULL,
    "userId" text NOT NULL,
    "sourceType" public."UploadSourceType" NOT NULL,
    filename text NOT NULL,
    status public."UploadStatus" DEFAULT 'PROCESSING'::public."UploadStatus" NOT NULL,
    "rowsTotal" integer DEFAULT 0 NOT NULL,
    "rowsInserted" integer DEFAULT 0 NOT NULL,
    "errorMessage" text,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: User; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."User" (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    email text NOT NULL,
    name text,
    "passwordHash" text NOT NULL,
    "isActive" boolean DEFAULT true NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: UserInvitation; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."UserInvitation" (
    id text DEFAULT (gen_random_uuid())::text NOT NULL,
    email text NOT NULL,
    "workspaceId" text NOT NULL,
    "companyId" text NOT NULL,
    role public."CompanyRole" DEFAULT 'VIEWER'::public."CompanyRole" NOT NULL,
    token text NOT NULL,
    status text DEFAULT 'PENDING'::text NOT NULL,
    "expiresAt" timestamp(3) without time zone,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "acceptedAt" timestamp(3) without time zone
);


--
-- Name: UserPreference; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."UserPreference" (
    "userId" text NOT NULL,
    theme text DEFAULT 'light'::text NOT NULL,
    "sidebarCollapsed" boolean DEFAULT false NOT NULL,
    "emailNotifications" boolean DEFAULT true NOT NULL,
    timezone text DEFAULT 'Asia/Calcutta'::text NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: Workspace; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public."Workspace" (
    id text NOT NULL,
    name text NOT NULL,
    "isActive" boolean DEFAULT true NOT NULL,
    "createdAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    "updatedAt" timestamp(3) without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: adjustment_entries; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.adjustment_entries (
    id integer NOT NULL,
    company_id integer NOT NULL,
    period_id integer,
    entry_number character varying(50) NOT NULL,
    entry_date date NOT NULL,
    narration text,
    total_amount numeric(18,2),
    status character varying(30),
    version integer,
    created_by character varying(100),
    approved_by character varying(100),
    approved_at timestamp with time zone,
    reversed_by character varying(100),
    reversed_at timestamp with time zone,
    tags json,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    financial_basis character varying(40) DEFAULT 'general_mis_fin'::character varying
);


--
-- Name: adjustment_entries_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.adjustment_entries_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: adjustment_entries_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.adjustment_entries_id_seq OWNED BY public.adjustment_entries.id;


--
-- Name: adjustment_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.adjustment_lines (
    id integer NOT NULL,
    adjustment_id integer NOT NULL,
    ledger_name character varying(500) NOT NULL,
    ledger_id integer,
    amount numeric(18,2) NOT NULL,
    is_debit boolean NOT NULL,
    narration text,
    cost_centre character varying(255)
);


--
-- Name: adjustment_lines_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.adjustment_lines_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: adjustment_lines_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.adjustment_lines_id_seq OWNED BY public.adjustment_lines.id;


--
-- Name: adjustment_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.adjustment_logs (
    id integer NOT NULL,
    adjustment_id integer NOT NULL,
    action character varying(50) NOT NULL,
    performed_by character varying(100),
    old_data json,
    new_data json,
    notes text,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: adjustment_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.adjustment_logs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: adjustment_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.adjustment_logs_id_seq OWNED BY public.adjustment_logs.id;


--
-- Name: admin_financial_years; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.admin_financial_years (
    id integer NOT NULL,
    name character varying(255) NOT NULL,
    fy_year character varying(20) NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    is_active boolean DEFAULT false NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    workspace_id integer NOT NULL
);


--
-- Name: admin_financial_years_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.admin_financial_years_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: admin_financial_years_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.admin_financial_years_id_seq OWNED BY public.admin_financial_years.id;


--
-- Name: audit_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.audit_log (
    id integer NOT NULL,
    user_id integer,
    username character varying(100),
    action character varying(50) NOT NULL,
    resource character varying(100),
    resource_id character varying(50),
    details json,
    ip_address character varying(50),
    created_at timestamp with time zone DEFAULT now(),
    workspace_id integer,
    company_id integer,
    branch_id integer
);


--
-- Name: audit_log_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.audit_log_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: audit_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.audit_log_id_seq OWNED BY public.audit_log.id;


--
-- Name: books_closure_adjustment_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.books_closure_adjustment_links (
    id integer NOT NULL,
    closure_period_id integer NOT NULL,
    task_id integer,
    adjustment_id integer NOT NULL,
    company_id integer NOT NULL,
    source_issue character varying(255),
    created_by character varying(120),
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: books_closure_adjustment_links_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.books_closure_adjustment_links_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: books_closure_adjustment_links_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.books_closure_adjustment_links_id_seq OWNED BY public.books_closure_adjustment_links.id;


--
-- Name: books_closure_bank_accounts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.books_closure_bank_accounts (
    id integer NOT NULL,
    company_id integer NOT NULL,
    entity_book_id integer,
    ledger_id integer,
    ledger_name character varying(500),
    account_name character varying(255) NOT NULL,
    bank_name character varying(255),
    account_number character varying(80),
    ifsc character varying(40),
    branch_name character varying(255),
    account_type character varying(80),
    opening_balance numeric(18,2),
    is_active boolean,
    notes text,
    created_by character varying(120),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: books_closure_bank_accounts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.books_closure_bank_accounts_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: books_closure_bank_accounts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.books_closure_bank_accounts_id_seq OWNED BY public.books_closure_bank_accounts.id;


--
-- Name: books_closure_bank_statement_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.books_closure_bank_statement_lines (
    id integer NOT NULL,
    statement_id integer NOT NULL,
    company_id integer NOT NULL,
    transaction_date date NOT NULL,
    value_date date,
    narration text,
    reference character varying(255),
    cheque_number character varying(120),
    debit numeric(18,2),
    credit numeric(18,2),
    amount numeric(18,2) NOT NULL,
    balance numeric(18,2),
    match_status character varying(40) NOT NULL,
    matched_amount numeric(18,2),
    raw json,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: books_closure_bank_statement_lines_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.books_closure_bank_statement_lines_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: books_closure_bank_statement_lines_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.books_closure_bank_statement_lines_id_seq OWNED BY public.books_closure_bank_statement_lines.id;


--
-- Name: books_closure_bank_statements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.books_closure_bank_statements (
    id integer NOT NULL,
    company_id integer NOT NULL,
    entity_book_id integer,
    bank_account_id integer NOT NULL,
    closure_period_id integer,
    period_year integer NOT NULL,
    period_month integer NOT NULL,
    file_name character varying(500) NOT NULL,
    file_type character varying(40),
    column_map json,
    status character varying(40) NOT NULL,
    total_lines integer,
    matched_lines integer,
    unmatched_lines integer,
    uploaded_by character varying(120),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: books_closure_bank_statements_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.books_closure_bank_statements_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: books_closure_bank_statements_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.books_closure_bank_statements_id_seq OWNED BY public.books_closure_bank_statements.id;


--
-- Name: books_closure_brs_matches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.books_closure_brs_matches (
    id integer NOT NULL,
    statement_id integer NOT NULL,
    statement_line_id integer NOT NULL,
    voucher_id integer,
    voucher_ledger_line_id integer,
    match_group_key character varying(80),
    match_type character varying(80) NOT NULL,
    confidence integer,
    amount numeric(18,2) NOT NULL,
    status character varying(40) NOT NULL,
    notes text,
    extra json,
    created_by character varying(120),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: books_closure_brs_matches_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.books_closure_brs_matches_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: books_closure_brs_matches_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.books_closure_brs_matches_id_seq OWNED BY public.books_closure_brs_matches.id;


--
-- Name: books_closure_evidence; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.books_closure_evidence (
    id integer NOT NULL,
    closure_period_id integer NOT NULL,
    task_id integer,
    company_id integer NOT NULL,
    title character varying(255) NOT NULL,
    file_name character varying(500),
    file_type character varying(80),
    file_size integer,
    storage_path character varying(1000),
    notes text,
    uploaded_by character varying(120),
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: books_closure_evidence_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.books_closure_evidence_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: books_closure_evidence_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.books_closure_evidence_id_seq OWNED BY public.books_closure_evidence.id;


--
-- Name: books_closure_masters; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.books_closure_masters (
    id integer NOT NULL,
    company_id integer NOT NULL,
    entity_book_id integer,
    master_type character varying(80) NOT NULL,
    code character varying(120),
    name character varying(255) NOT NULL,
    description text,
    config json,
    is_active boolean,
    created_by character varying(120),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: books_closure_masters_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.books_closure_masters_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: books_closure_masters_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.books_closure_masters_id_seq OWNED BY public.books_closure_masters.id;


--
-- Name: books_closure_periods; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.books_closure_periods (
    id integer NOT NULL,
    company_id integer NOT NULL,
    entity_book_id integer,
    period_year integer NOT NULL,
    period_month integer NOT NULL,
    period_quarter integer NOT NULL,
    status character varying(40) NOT NULL,
    closed_by character varying(120),
    closed_at timestamp with time zone,
    reopened_by character varying(120),
    reopened_at timestamp with time zone,
    notes text,
    extra json,
    created_by character varying(120),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: books_closure_periods_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.books_closure_periods_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: books_closure_periods_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.books_closure_periods_id_seq OWNED BY public.books_closure_periods.id;


--
-- Name: books_closure_tasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.books_closure_tasks (
    id integer NOT NULL,
    closure_period_id integer NOT NULL,
    company_id integer NOT NULL,
    area_key character varying(80) NOT NULL,
    item_key character varying(120) NOT NULL,
    title character varying(255) NOT NULL,
    status character varying(40) NOT NULL,
    owner character varying(120),
    due_date date,
    is_required boolean,
    is_waived boolean,
    waived_by character varying(120),
    waived_at timestamp with time zone,
    materiality_amount numeric(18,2),
    remarks text,
    source_module character varying(80),
    source_url character varying(500),
    extra json,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: books_closure_tasks_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.books_closure_tasks_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: books_closure_tasks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.books_closure_tasks_id_seq OWNED BY public.books_closure_tasks.id;


--
-- Name: books_credit_notes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.books_credit_notes (
    id integer NOT NULL,
    workspace_id integer,
    company_id integer,
    entity_book_id integer,
    credit_note_number character varying(120) NOT NULL,
    credit_note_date date NOT NULL,
    original_invoice_number character varying(120) NOT NULL,
    customer_name character varying(255) NOT NULL,
    reason text,
    taxable_value_reduction numeric(18,2) NOT NULL,
    gst_reduction numeric(18,2) NOT NULL,
    total_credit_note_value numeric(18,2) NOT NULL,
    created_by_user_id integer,
    created_by character varying(120),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: books_credit_notes_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.books_credit_notes_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: books_credit_notes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.books_credit_notes_id_seq OWNED BY public.books_credit_notes.id;


--
-- Name: books_import_audit_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.books_import_audit_log (
    id integer NOT NULL,
    batch_id integer,
    user_id integer,
    client_id integer,
    workspace_id integer,
    action character varying(50) NOT NULL,
    entity_type character varying(30),
    entity_id integer,
    old_values jsonb,
    new_values jsonb,
    metadata jsonb,
    ip_address character varying(50),
    user_agent text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: books_import_audit_log_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.books_import_audit_log_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: books_import_audit_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.books_import_audit_log_id_seq OWNED BY public.books_import_audit_log.id;


--
-- Name: books_import_batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.books_import_batches (
    id integer NOT NULL,
    client_id integer,
    financial_year_id integer,
    gstin_id integer,
    user_id integer,
    batch_code character varying(50) NOT NULL,
    module character varying(20) NOT NULL,
    import_mode character varying(20) DEFAULT 'strict'::character varying NOT NULL,
    period_type character varying(20) DEFAULT 'month'::character varying NOT NULL,
    return_period character varying(10),
    start_date date,
    end_date date,
    original_filename character varying(255),
    stored_filename character varying(255),
    file_size integer,
    status character varying(30) DEFAULT 'pending'::character varying NOT NULL,
    total_rows integer DEFAULT 0,
    matched_count integer DEFAULT 0,
    conflict_count integer DEFAULT 0,
    missing_count integer DEFAULT 0,
    new_count integer DEFAULT 0,
    inserted_count integer DEFAULT 0,
    updated_count integer DEFAULT 0,
    ignored_count integer DEFAULT 0,
    flagged_count integer DEFAULT 0,
    total_taxable_value numeric(15,2) DEFAULT 0,
    total_igst numeric(15,2) DEFAULT 0,
    total_cgst numeric(15,2) DEFAULT 0,
    total_sgst numeric(15,2) DEFAULT 0,
    total_cess numeric(15,2) DEFAULT 0,
    error_message text,
    error_details jsonb,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    staged_at timestamp without time zone,
    reviewed_at timestamp without time zone,
    applied_at timestamp without time zone,
    completed_at timestamp without time zone,
    match_settings jsonb DEFAULT '{"tolerance": {"amount": 1.0, "dateDays": 2}, "primaryKeys": ["invoice_number", "gstin", "date"], "autoApproveMatched": false, "categorizeValidation": true}'::jsonb,
    CONSTRAINT books_import_batches_import_mode_check CHECK (((import_mode)::text = ANY (ARRAY[('strict'::character varying)::text, ('flexible'::character varying)::text]))),
    CONSTRAINT books_import_batches_module_check CHECK (((module)::text = ANY (ARRAY[('sales'::character varying)::text, ('purchases'::character varying)::text]))),
    CONSTRAINT books_import_batches_period_type_check CHECK (((period_type)::text = ANY (ARRAY[('month'::character varying)::text, ('range'::character varying)::text]))),
    CONSTRAINT books_import_batches_status_check CHECK (((status)::text = ANY (ARRAY[('pending'::character varying)::text, ('processing'::character varying)::text, ('staged'::character varying)::text, ('reviewing'::character varying)::text, ('applying'::character varying)::text, ('completed'::character varying)::text, ('cancelled'::character varying)::text, ('error'::character varying)::text])))
);


--
-- Name: books_import_batches_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.books_import_batches_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: books_import_batches_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.books_import_batches_id_seq OWNED BY public.books_import_batches.id;


--
-- Name: books_import_missing_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.books_import_missing_items (
    id integer NOT NULL,
    batch_id integer,
    module character varying(20) NOT NULL,
    existing_record_id integer NOT NULL,
    invoice_number character varying(100),
    invoice_date date,
    party_name character varying(255),
    party_gstin character varying(15),
    taxable_value numeric(15,2),
    igst numeric(15,2),
    cgst numeric(15,2),
    sgst numeric(15,2),
    invoice_value numeric(15,2),
    decision character varying(30) DEFAULT 'pending'::character varying,
    decision_reason text,
    decision_by integer,
    decision_at timestamp without time zone,
    final_status character varying(20),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT books_import_missing_items_decision_check CHECK (((decision)::text = ANY (ARRAY[('pending'::character varying)::text, ('keep'::character varying)::text, ('mark_cancelled'::character varying)::text, ('mark_inactive'::character varying)::text, ('pending_verification'::character varying)::text, ('flag_audit'::character varying)::text, ('delete'::character varying)::text]))),
    CONSTRAINT books_import_missing_items_module_check CHECK (((module)::text = ANY (ARRAY[('sales'::character varying)::text, ('purchases'::character varying)::text])))
);


--
-- Name: books_import_missing_items_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.books_import_missing_items_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: books_import_missing_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.books_import_missing_items_id_seq OWNED BY public.books_import_missing_items.id;


--
-- Name: books_import_staging_purchases; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.books_import_staging_purchases (
    id integer NOT NULL,
    batch_id integer,
    row_number integer NOT NULL,
    invoice_number character varying(100),
    invoice_date date,
    supplier_name character varying(255),
    supplier_gstin character varying(15),
    book_voucher_number character varying(100),
    book_voucher_date date,
    voucher_type character varying(50),
    ledger_name character varying(255),
    expense_category character varying(255),
    place_of_supply character varying(100),
    reverse_charge character varying(10),
    applicable_tax_rate_pct numeric(5,2),
    note_type character varying(20),
    other_amount numeric(15,2) DEFAULT 0,
    boe_date date,
    boe_number character varying(100),
    invoice_value numeric(15,2),
    taxable_value numeric(15,2),
    igst numeric(15,2) DEFAULT 0,
    cgst numeric(15,2) DEFAULT 0,
    sgst numeric(15,2) DEFAULT 0,
    cess numeric(15,2) DEFAULT 0,
    rate numeric(5,2),
    hsn_code character varying(10),
    description text,
    itc_eligible boolean DEFAULT true,
    computed_return_period character varying(10),
    in_2b character varying(20) DEFAULT 'unknown'::character varying,
    itc_status character varying(30) DEFAULT 'unknown'::character varying,
    is_time_barred boolean DEFAULT false,
    is_rcm boolean DEFAULT false,
    section_16_4_deadline date,
    match_category character varying(20) DEFAULT 'new'::character varying NOT NULL,
    match_confidence numeric(5,2) DEFAULT 0,
    matched_existing_id integer,
    differences jsonb DEFAULT '[]'::jsonb,
    variance_taxable numeric(15,2) DEFAULT 0,
    variance_igst numeric(15,2) DEFAULT 0,
    variance_cgst numeric(15,2) DEFAULT 0,
    variance_sgst numeric(15,2) DEFAULT 0,
    variance_total numeric(15,2) DEFAULT 0,
    validation_errors jsonb DEFAULT '[]'::jsonb,
    validation_warnings jsonb DEFAULT '[]'::jsonb,
    is_valid boolean DEFAULT true,
    is_out_of_period boolean DEFAULT false,
    is_duplicate_in_upload boolean DEFAULT false,
    decision character varying(30) DEFAULT 'pending'::character varying,
    decision_reason text,
    decision_by integer,
    decision_at timestamp without time zone,
    final_status character varying(20),
    final_result_id integer,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT books_import_staging_purchases_decision_check CHECK (((decision)::text = ANY (ARRAY[('pending'::character varying)::text, ('accept_uploaded'::character varying)::text, ('keep_existing'::character varying)::text, ('merge'::character varying)::text, ('mark_duplicate'::character varying)::text, ('reject'::character varying)::text, ('hold'::character varying)::text, ('import'::character varying)::text, ('skip'::character varying)::text]))),
    CONSTRAINT books_import_staging_purchases_final_status_check CHECK (((final_status)::text = ANY (ARRAY[('imported'::character varying)::text, ('updated'::character varying)::text, ('ignored'::character varying)::text, ('rejected'::character varying)::text, ('flagged'::character varying)::text]))),
    CONSTRAINT books_import_staging_purchases_in_2b_check CHECK (((in_2b)::text = ANY (ARRAY[('yes'::character varying)::text, ('no'::character varying)::text, ('unknown'::character varying)::text]))),
    CONSTRAINT books_import_staging_purchases_match_category_check CHECK (((match_category)::text = ANY (ARRAY[('matched'::character varying)::text, ('conflict'::character varying)::text, ('missing_in_upload'::character varying)::text, ('new'::character varying)::text])))
);


--
-- Name: books_import_staging_purchases_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.books_import_staging_purchases_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: books_import_staging_purchases_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.books_import_staging_purchases_id_seq OWNED BY public.books_import_staging_purchases.id;


--
-- Name: books_import_staging_sales; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.books_import_staging_sales (
    id integer NOT NULL,
    batch_id integer,
    row_number integer NOT NULL,
    invoice_number character varying(100),
    invoice_date date,
    book_date date,
    customer_name character varying(255),
    customer_gstin character varying(15),
    place_of_supply character varying(100),
    reverse_charge character varying(10),
    applicable_tax_rate_pct numeric(5,2),
    invoice_type character varying(50),
    note_type character varying(20),
    ecommerce_gstin character varying(15),
    other_amount numeric(15,2) DEFAULT 0,
    sales_ledger_name character varying(255),
    vch_type character varying(50),
    voucher_reference character varying(100),
    invoice_value numeric(15,2),
    taxable_value numeric(15,2),
    igst numeric(15,2) DEFAULT 0,
    cgst numeric(15,2) DEFAULT 0,
    sgst numeric(15,2) DEFAULT 0,
    cess numeric(15,2) DEFAULT 0,
    rate numeric(5,2),
    hsn_code character varying(10),
    description text,
    computed_return_period character varying(10),
    match_category character varying(20) DEFAULT 'new'::character varying NOT NULL,
    match_confidence numeric(5,2) DEFAULT 0,
    matched_existing_id integer,
    differences jsonb DEFAULT '[]'::jsonb,
    variance_taxable numeric(15,2) DEFAULT 0,
    variance_igst numeric(15,2) DEFAULT 0,
    variance_cgst numeric(15,2) DEFAULT 0,
    variance_sgst numeric(15,2) DEFAULT 0,
    variance_total numeric(15,2) DEFAULT 0,
    validation_errors jsonb DEFAULT '[]'::jsonb,
    validation_warnings jsonb DEFAULT '[]'::jsonb,
    is_valid boolean DEFAULT true,
    is_out_of_period boolean DEFAULT false,
    is_duplicate_in_upload boolean DEFAULT false,
    decision character varying(30) DEFAULT 'pending'::character varying,
    decision_reason text,
    decision_by integer,
    decision_at timestamp without time zone,
    final_status character varying(20),
    final_result_id integer,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT books_import_staging_sales_decision_check CHECK (((decision)::text = ANY (ARRAY[('pending'::character varying)::text, ('accept_uploaded'::character varying)::text, ('keep_existing'::character varying)::text, ('merge'::character varying)::text, ('mark_duplicate'::character varying)::text, ('reject'::character varying)::text, ('hold'::character varying)::text, ('import'::character varying)::text, ('skip'::character varying)::text]))),
    CONSTRAINT books_import_staging_sales_final_status_check CHECK (((final_status)::text = ANY (ARRAY[('imported'::character varying)::text, ('updated'::character varying)::text, ('ignored'::character varying)::text, ('rejected'::character varying)::text, ('flagged'::character varying)::text]))),
    CONSTRAINT books_import_staging_sales_match_category_check CHECK (((match_category)::text = ANY (ARRAY[('matched'::character varying)::text, ('conflict'::character varying)::text, ('missing_in_upload'::character varying)::text, ('new'::character varying)::text])))
);


--
-- Name: books_import_staging_sales_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.books_import_staging_sales_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: books_import_staging_sales_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.books_import_staging_sales_id_seq OWNED BY public.books_import_staging_sales.id;


--
-- Name: books_import_transfer_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.books_import_transfer_items (
    id integer NOT NULL,
    batch_id integer,
    module character varying(20) NOT NULL,
    row_number integer,
    voucher_id integer,
    voucher_number character varying(100),
    voucher_date date,
    effective_date date,
    voucher_type character varying(100),
    reference_number character varying(100),
    party_name character varying(255),
    debit_total numeric(18,2) DEFAULT 0,
    credit_total numeric(18,2) DEFAULT 0,
    difference numeric(18,2) DEFAULT 0,
    tolerance numeric(18,2) DEFAULT 0,
    classification_status character varying(32) DEFAULT 'balanced'::character varying,
    transfer_reason text,
    needs_ledger_mapping boolean DEFAULT false,
    unknown_ledgers jsonb DEFAULT '[]'::jsonb,
    debit_ledgers jsonb DEFAULT '[]'::jsonb,
    credit_ledgers jsonb DEFAULT '[]'::jsonb,
    ledger_lines jsonb DEFAULT '[]'::jsonb,
    source_details jsonb DEFAULT '{}'::jsonb,
    validation_warnings jsonb DEFAULT '[]'::jsonb,
    decision character varying(50) DEFAULT 'pending'::character varying,
    decision_reason text,
    decision_by integer,
    decision_at timestamp without time zone,
    final_status character varying(50),
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT books_import_transfer_items_module_check CHECK (((module)::text = ANY (ARRAY[('sales'::character varying)::text, ('purchases'::character varying)::text])))
);


--
-- Name: books_import_transfer_items_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.books_import_transfer_items_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: books_import_transfer_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.books_import_transfer_items_id_seq OWNED BY public.books_import_transfer_items.id;


--
-- Name: books_import_update_snapshots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.books_import_update_snapshots (
    id integer NOT NULL,
    batch_id integer NOT NULL,
    module character varying(20) NOT NULL,
    target_table character varying(40) NOT NULL,
    target_record_id integer NOT NULL,
    old_data jsonb NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: books_import_update_snapshots_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.books_import_update_snapshots_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: books_import_update_snapshots_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.books_import_update_snapshots_id_seq OWNED BY public.books_import_update_snapshots.id;


--
-- Name: books_purchases; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.books_purchases (
    id integer NOT NULL,
    client_id integer,
    financial_year_id integer,
    return_period character varying(10),
    invoice_number character varying(100),
    invoice_date date,
    supplier_name character varying(255),
    supplier_gstin character varying(15),
    book_voucher_number character varying(100),
    book_voucher_date date,
    voucher_type character varying(50),
    ledger_name character varying(255),
    expense_category character varying(255),
    place_of_supply character varying(100),
    reverse_charge character varying(10),
    applicable_tax_rate_pct numeric(5,2),
    note_type character varying(20),
    other_amount numeric(15,2) DEFAULT 0,
    boe_date date,
    boe_number character varying(100),
    invoice_value numeric(15,2),
    taxable_value numeric(15,2),
    igst numeric(15,2) DEFAULT 0,
    cgst numeric(15,2) DEFAULT 0,
    sgst numeric(15,2) DEFAULT 0,
    cess numeric(15,2) DEFAULT 0,
    rate numeric(5,2),
    hsn_code character varying(10),
    description text,
    itc_eligible boolean DEFAULT true,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    gstin_id integer,
    fingerprint character varying(64),
    invoice_type character varying(50),
    tax_rate numeric(9,2)
);


--
-- Name: books_purchases_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.books_purchases_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: books_purchases_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.books_purchases_id_seq OWNED BY public.books_purchases.id;


--
-- Name: books_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.books_records (
    id integer NOT NULL,
    workspace_id integer,
    company_id integer,
    entity_book_id integer,
    record_type character varying(80) NOT NULL,
    client_id character varying(160) NOT NULL,
    record_number character varying(160),
    record_date date,
    payload json NOT NULL,
    created_by_user_id integer,
    created_by character varying(120),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: books_records_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.books_records_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: books_records_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.books_records_id_seq OWNED BY public.books_records.id;


--
-- Name: books_sales; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.books_sales (
    id integer NOT NULL,
    client_id integer,
    financial_year_id integer,
    return_period character varying(10),
    invoice_number character varying(100),
    invoice_date date,
    book_date date,
    customer_name character varying(255),
    customer_gstin character varying(15),
    place_of_supply character varying(100),
    reverse_charge character varying(10),
    applicable_tax_rate_pct numeric(5,2),
    invoice_type character varying(50),
    note_type character varying(20),
    ecommerce_gstin character varying(15),
    other_amount numeric(15,2) DEFAULT 0,
    sales_ledger_name character varying(255),
    vch_type character varying(50),
    voucher_reference character varying(100),
    invoice_value numeric(15,2),
    taxable_value numeric(15,2),
    igst numeric(15,2) DEFAULT 0,
    cgst numeric(15,2) DEFAULT 0,
    sgst numeric(15,2) DEFAULT 0,
    cess numeric(15,2) DEFAULT 0,
    rate numeric(5,2),
    hsn_code character varying(10),
    description text,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    gstin_id integer,
    fingerprint character varying(64),
    tax_rate numeric(9,2),
    is_ignored boolean DEFAULT false,
    ignore_reason text,
    ignored_by integer,
    ignored_at timestamp without time zone
);


--
-- Name: books_sales_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.books_sales_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: books_sales_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.books_sales_id_seq OWNED BY public.books_sales.id;


--
-- Name: books_sales_invoices; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.books_sales_invoices (
    id integer NOT NULL,
    workspace_id integer,
    company_id integer,
    entity_book_id integer,
    invoice_number character varying(120) NOT NULL,
    invoice_date date NOT NULL,
    customer_name character varying(255) NOT NULL,
    customer_gstin character varying(20),
    customer_address text,
    description text,
    taxable_value numeric(18,2) NOT NULL,
    gst_rate character varying(40),
    cgst numeric(18,2) NOT NULL,
    sgst numeric(18,2) NOT NULL,
    igst numeric(18,2) NOT NULL,
    total_invoice_value numeric(18,2) NOT NULL,
    payment_status character varying(30) NOT NULL,
    remarks text,
    created_by_user_id integer,
    created_by character varying(120),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: books_sales_invoices_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.books_sales_invoices_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: books_sales_invoices_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.books_sales_invoices_id_seq OWNED BY public.books_sales_invoices.id;


--
-- Name: branch_book_mappings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.branch_book_mappings (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    branch_id integer NOT NULL,
    book_id integer NOT NULL,
    effective_from date DEFAULT CURRENT_DATE NOT NULL,
    effective_to date,
    is_active boolean,
    notes text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: branch_book_mappings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.branch_book_mappings_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: branch_book_mappings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.branch_book_mappings_id_seq OWNED BY public.branch_book_mappings.id;


--
-- Name: branch_gstin_mappings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.branch_gstin_mappings (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    branch_id integer NOT NULL,
    gstin_id integer NOT NULL,
    effective_from date DEFAULT CURRENT_DATE NOT NULL,
    effective_to date,
    is_active boolean,
    notes text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: branch_gstin_mappings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.branch_gstin_mappings_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: branch_gstin_mappings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.branch_gstin_mappings_id_seq OWNED BY public.branch_gstin_mappings.id;


--
-- Name: browser_automation_agent_pairings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.browser_automation_agent_pairings (
    id integer NOT NULL,
    pair_code character varying(16) NOT NULL,
    agent_id character varying(120) NOT NULL,
    version character varying(40),
    machine_json text,
    capabilities_json text,
    status character varying(30) NOT NULL,
    issued_agent_token character varying(255),
    workspace_id integer,
    completed_by_user_id integer,
    issued_at timestamp with time zone DEFAULT now(),
    expires_at timestamp with time zone NOT NULL,
    completed_at timestamp with time zone,
    claimed_at timestamp with time zone
);


--
-- Name: browser_automation_agent_pairings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.browser_automation_agent_pairings_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: browser_automation_agent_pairings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.browser_automation_agent_pairings_id_seq OWNED BY public.browser_automation_agent_pairings.id;


--
-- Name: browser_automation_agents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.browser_automation_agents (
    id integer NOT NULL,
    agent_id character varying(120) NOT NULL,
    token_hash character varying(128) NOT NULL,
    status character varying(30) NOT NULL,
    version character varying(40),
    machine_json text,
    capabilities_json text,
    last_seen_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    workspace_id integer,
    paired_by_user_id integer
);


--
-- Name: browser_automation_agents_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.browser_automation_agents_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: browser_automation_agents_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.browser_automation_agents_id_seq OWNED BY public.browser_automation_agents.id;


--
-- Name: browser_automation_job_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.browser_automation_job_events (
    id integer NOT NULL,
    job_id integer NOT NULL,
    agent_id character varying(120),
    state character varying(80) NOT NULL,
    message text,
    details_json text,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: browser_automation_job_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.browser_automation_job_events_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: browser_automation_job_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.browser_automation_job_events_id_seq OWNED BY public.browser_automation_job_events.id;


--
-- Name: browser_automation_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.browser_automation_jobs (
    id integer NOT NULL,
    module character varying(60) NOT NULL,
    action character varying(120) NOT NULL,
    status character varying(30) NOT NULL,
    requires_user boolean NOT NULL,
    headless boolean NOT NULL,
    payload_json text,
    result_json text,
    error_json text,
    status_message text,
    assigned_agent_id character varying(120),
    workspace_id integer,
    entity_id integer,
    created_by_user_id integer,
    assigned_at timestamp with time zone,
    last_heartbeat_at timestamp with time zone,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: browser_automation_jobs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.browser_automation_jobs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: browser_automation_jobs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.browser_automation_jobs_id_seq OWNED BY public.browser_automation_jobs.id;


--
-- Name: builder_execution_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.builder_execution_logs (
    id bigint NOT NULL,
    run_id bigint NOT NULL,
    step_id bigint,
    level text NOT NULL,
    message text NOT NULL,
    details jsonb,
    screenshot_path text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: builder_execution_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.builder_execution_logs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: builder_execution_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.builder_execution_logs_id_seq OWNED BY public.builder_execution_logs.id;


--
-- Name: builder_outputs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.builder_outputs (
    id bigint NOT NULL,
    run_id bigint NOT NULL,
    step_id bigint,
    output_type text NOT NULL,
    output_key text NOT NULL,
    output_value jsonb,
    file_path text,
    file_name text,
    mime_type text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: builder_outputs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.builder_outputs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: builder_outputs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.builder_outputs_id_seq OWNED BY public.builder_outputs.id;


--
-- Name: builder_portals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.builder_portals (
    id bigint NOT NULL,
    license_id bigint NOT NULL,
    company_id bigint,
    name text NOT NULL,
    code text NOT NULL,
    description text,
    base_url text NOT NULL,
    login_url text,
    login_required boolean DEFAULT true NOT NULL,
    captcha_required boolean DEFAULT false NOT NULL,
    otp_required boolean DEFAULT false NOT NULL,
    default_timeout_ms integer DEFAULT 30000 NOT NULL,
    headless_default boolean DEFAULT true NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_by bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: builder_portals_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.builder_portals_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: builder_portals_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.builder_portals_id_seq OWNED BY public.builder_portals.id;


--
-- Name: builder_selectors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.builder_selectors (
    id bigint NOT NULL,
    portal_id bigint NOT NULL,
    name text NOT NULL,
    key text NOT NULL,
    element_type text NOT NULL,
    selector_type text NOT NULL,
    selector_value text NOT NULL,
    original_html text,
    generated_selector text,
    manual_selector text,
    selected_selector text NOT NULL,
    detected_attributes jsonb DEFAULT '{}'::jsonb NOT NULL,
    is_required boolean DEFAULT true NOT NULL,
    timeout_ms integer DEFAULT 30000 NOT NULL,
    description text,
    created_by bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: builder_selectors_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.builder_selectors_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: builder_selectors_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.builder_selectors_id_seq OWNED BY public.builder_selectors.id;


--
-- Name: builder_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.builder_sessions (
    id bigint NOT NULL,
    user_id bigint NOT NULL,
    portal_id bigint NOT NULL,
    company_id bigint,
    license_id bigint NOT NULL,
    status text NOT NULL,
    current_url text,
    current_state text,
    browser_context_key text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    last_activity_at timestamp with time zone DEFAULT now() NOT NULL,
    closed_at timestamp with time zone
);


--
-- Name: builder_sessions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.builder_sessions_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: builder_sessions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.builder_sessions_id_seq OWNED BY public.builder_sessions.id;


--
-- Name: builder_workflow_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.builder_workflow_runs (
    id bigint NOT NULL,
    workflow_id bigint NOT NULL,
    portal_id bigint NOT NULL,
    user_id bigint NOT NULL,
    company_id bigint,
    license_id bigint NOT NULL,
    session_id bigint,
    status text NOT NULL,
    runtime_inputs jsonb DEFAULT '{}'::jsonb NOT NULL,
    started_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    duration_ms integer,
    error_step_id bigint,
    error_message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: builder_workflow_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.builder_workflow_runs_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: builder_workflow_runs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.builder_workflow_runs_id_seq OWNED BY public.builder_workflow_runs.id;


--
-- Name: builder_workflow_steps; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.builder_workflow_steps (
    id bigint NOT NULL,
    workflow_id bigint NOT NULL,
    step_order integer NOT NULL,
    step_name text NOT NULL,
    action_type text NOT NULL,
    selector_id bigint,
    url text,
    value_source text,
    fixed_value text,
    runtime_input_key text,
    wait_before_ms integer DEFAULT 0 NOT NULL,
    wait_after_ms integer DEFAULT 0 NOT NULL,
    timeout_ms integer DEFAULT 30000 NOT NULL,
    retry_count integer DEFAULT 0 NOT NULL,
    continue_on_failure boolean DEFAULT false NOT NULL,
    screenshot_on_failure boolean DEFAULT true NOT NULL,
    validation_rule jsonb DEFAULT '{}'::jsonb NOT NULL,
    step_config jsonb DEFAULT '{}'::jsonb NOT NULL,
    notes text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: builder_workflow_steps_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.builder_workflow_steps_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: builder_workflow_steps_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.builder_workflow_steps_id_seq OWNED BY public.builder_workflow_steps.id;


--
-- Name: builder_workflows; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.builder_workflows (
    id bigint NOT NULL,
    portal_id bigint NOT NULL,
    name text NOT NULL,
    code text NOT NULL,
    description text,
    version integer DEFAULT 1 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_by bigint NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: builder_workflows_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.builder_workflows_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: builder_workflows_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.builder_workflows_id_seq OWNED BY public.builder_workflows.id;


--
-- Name: business_user_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.business_user_assignments (
    id integer NOT NULL,
    admin_user_id integer NOT NULL,
    license_id integer NOT NULL,
    workspace_id integer NOT NULL,
    assigned_email character varying(255) NOT NULL,
    assigned_name character varying(255),
    assigned_user_id integer,
    status character varying(20) DEFAULT 'pending'::character varying NOT NULL,
    workspace_role character varying(40) DEFAULT 'viewer'::character varying NOT NULL,
    module_keys jsonb DEFAULT '[]'::jsonb NOT NULL,
    group_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
    entity_ids jsonb DEFAULT '[]'::jsonb NOT NULL,
    permissions jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_by integer,
    activated_at timestamp with time zone,
    disabled_at timestamp with time zone,
    removed_at timestamp with time zone,
    last_login_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    module_entities jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: business_user_assignments_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.business_user_assignments_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: business_user_assignments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.business_user_assignments_id_seq OWNED BY public.business_user_assignments.id;


--
-- Name: cash_ledger; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cash_ledger (
    id integer NOT NULL,
    client_id integer NOT NULL,
    financial_year_id integer NOT NULL,
    upload_id integer,
    gstin character varying(15),
    sr_no integer,
    date_of_deposit date,
    time_of_deposit time without time zone,
    reporting_date date,
    reference_no character varying(255),
    tax_period character varying(20),
    description text,
    transaction_type character varying(10),
    igst_tax_debit numeric(15,2) DEFAULT 0,
    igst_interest_debit numeric(15,2) DEFAULT 0,
    igst_penalty_debit numeric(15,2) DEFAULT 0,
    igst_fee_debit numeric(15,2) DEFAULT 0,
    igst_others_debit numeric(15,2) DEFAULT 0,
    igst_total_debit numeric(15,2) DEFAULT 0,
    cgst_tax_debit numeric(15,2) DEFAULT 0,
    cgst_interest_debit numeric(15,2) DEFAULT 0,
    cgst_penalty_debit numeric(15,2) DEFAULT 0,
    cgst_fee_debit numeric(15,2) DEFAULT 0,
    cgst_others_debit numeric(15,2) DEFAULT 0,
    cgst_total_debit numeric(15,2) DEFAULT 0,
    sgst_tax_debit numeric(15,2) DEFAULT 0,
    sgst_interest_debit numeric(15,2) DEFAULT 0,
    sgst_penalty_debit numeric(15,2) DEFAULT 0,
    sgst_fee_debit numeric(15,2) DEFAULT 0,
    sgst_others_debit numeric(15,2) DEFAULT 0,
    sgst_total_debit numeric(15,2) DEFAULT 0,
    cess_tax_debit numeric(15,2) DEFAULT 0,
    cess_interest_debit numeric(15,2) DEFAULT 0,
    cess_penalty_debit numeric(15,2) DEFAULT 0,
    cess_fee_debit numeric(15,2) DEFAULT 0,
    cess_others_debit numeric(15,2) DEFAULT 0,
    cess_total_debit numeric(15,2) DEFAULT 0,
    igst_tax_balance numeric(15,2) DEFAULT 0,
    igst_interest_balance numeric(15,2) DEFAULT 0,
    igst_penalty_balance numeric(15,2) DEFAULT 0,
    igst_fee_balance numeric(15,2) DEFAULT 0,
    igst_others_balance numeric(15,2) DEFAULT 0,
    igst_total_balance numeric(15,2) DEFAULT 0,
    cgst_tax_balance numeric(15,2) DEFAULT 0,
    cgst_interest_balance numeric(15,2) DEFAULT 0,
    cgst_penalty_balance numeric(15,2) DEFAULT 0,
    cgst_fee_balance numeric(15,2) DEFAULT 0,
    cgst_others_balance numeric(15,2) DEFAULT 0,
    cgst_total_balance numeric(15,2) DEFAULT 0,
    sgst_tax_balance numeric(15,2) DEFAULT 0,
    sgst_interest_balance numeric(15,2) DEFAULT 0,
    sgst_penalty_balance numeric(15,2) DEFAULT 0,
    sgst_fee_balance numeric(15,2) DEFAULT 0,
    sgst_others_balance numeric(15,2) DEFAULT 0,
    sgst_total_balance numeric(15,2) DEFAULT 0,
    cess_tax_balance numeric(15,2) DEFAULT 0,
    cess_interest_balance numeric(15,2) DEFAULT 0,
    cess_penalty_balance numeric(15,2) DEFAULT 0,
    cess_fee_balance numeric(15,2) DEFAULT 0,
    cess_others_balance numeric(15,2) DEFAULT 0,
    cess_total_balance numeric(15,2) DEFAULT 0,
    is_frozen boolean DEFAULT false,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT cash_ledger_transaction_type_check CHECK (((transaction_type)::text = ANY (ARRAY[('Debit'::character varying)::text, ('Credit'::character varying)::text])))
);


--
-- Name: cash_ledger_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.cash_ledger_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: cash_ledger_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.cash_ledger_id_seq OWNED BY public.cash_ledger.id;


--
-- Name: client_connector_credentials; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.client_connector_credentials (
    id integer NOT NULL,
    client_id integer NOT NULL,
    connector_id integer NOT NULL,
    pan character varying(20),
    username character varying(255),
    encrypted_password text NOT NULL,
    tan character varying(40),
    status character varying(50) NOT NULL,
    last_authenticated_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    login_type character varying(10) DEFAULT 'PAN'::character varying NOT NULL
);


--
-- Name: client_connector_credentials_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.client_connector_credentials_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: client_connector_credentials_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.client_connector_credentials_id_seq OWNED BY public.client_connector_credentials.id;


--
-- Name: client_gstins; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.client_gstins (
    id integer NOT NULL,
    client_id integer,
    gstin character varying(15) NOT NULL,
    trade_name character varying(255),
    state character varying(100),
    state_code character varying(2),
    is_primary boolean DEFAULT false,
    is_active boolean DEFAULT true,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    gstn_username character varying(150),
    e_invoice_applicable boolean DEFAULT true
);


--
-- Name: client_gstins_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.client_gstins_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: client_gstins_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.client_gstins_id_seq OWNED BY public.client_gstins.id;


--
-- Name: clients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.clients (
    id integer NOT NULL,
    workspace_id integer,
    name character varying(255) NOT NULL,
    gstin character varying(15),
    trade_name character varying(255),
    legal_name character varying(255),
    address text,
    state character varying(100),
    state_code character varying(2),
    pin_code character varying(6),
    email character varying(255),
    phone character varying(20),
    registration_type character varying(50),
    is_active boolean DEFAULT true,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: clients_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.clients_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: clients_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.clients_id_seq OWNED BY public.clients.id;


--
-- Name: companies; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.companies (
    id integer NOT NULL,
    display_name character varying(255) NOT NULL,
    tally_company_name character varying(255) NOT NULL,
    tally_host character varying(255),
    tally_port integer,
    is_active boolean,
    sync_frequency_minutes integer,
    sync_from_date character varying(10),
    default_timezone character varying(50),
    voucher_types_include json,
    voucher_types_exclude json,
    voucher_type_category_map json,
    ledger_tax_tag_map json,
    raw_xml_retention_days integer,
    enable_einvoice boolean,
    enable_ewaybill boolean,
    enable_stock boolean,
    enable_cost_centre_extraction boolean,
    gstin character varying(20),
    branch_name character varying(255),
    notes text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    workspace_id integer,
    group_id integer,
    entity_code character varying(80),
    has_multiple_branches boolean DEFAULT false,
    pan character varying(15)
);


--
-- Name: companies_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.companies_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: companies_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.companies_id_seq OWNED BY public.companies.id;


--
-- Name: compliance_26as_state; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_26as_state (
    id smallint NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    saved_at timestamp with time zone DEFAULT now() NOT NULL,
    data jsonb NOT NULL
);


--
-- Name: compliance_period_verifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_period_verifications (
    id integer NOT NULL,
    client_id integer NOT NULL,
    financial_year_id integer NOT NULL,
    return_period character varying(10) NOT NULL,
    is_verified boolean DEFAULT false NOT NULL,
    notes text,
    verified_by integer,
    verified_at timestamp without time zone,
    unverified_by integer,
    unverified_at timestamp without time zone,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: compliance_period_verifications_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.compliance_period_verifications_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: compliance_period_verifications_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.compliance_period_verifications_id_seq OWNED BY public.compliance_period_verifications.id;


--
-- Name: compliance_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_settings (
    id integer NOT NULL,
    client_id integer NOT NULL,
    settings jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: compliance_settings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.compliance_settings_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: compliance_settings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.compliance_settings_id_seq OWNED BY public.compliance_settings.id;


--
-- Name: compliance_status_overrides; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_status_overrides (
    id integer NOT NULL,
    client_id integer NOT NULL,
    financial_year_id integer NOT NULL,
    return_period character varying(10) NOT NULL,
    module_key character varying(32) NOT NULL,
    override_status character varying(64) NOT NULL,
    reason text,
    requested_by integer,
    requested_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    approval_status character varying(16) DEFAULT 'APPROVED'::character varying NOT NULL,
    reviewed_by integer,
    reviewed_at timestamp without time zone,
    reviewer_notes text,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: compliance_status_overrides_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.compliance_status_overrides_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: compliance_status_overrides_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.compliance_status_overrides_id_seq OWNED BY public.compliance_status_overrides.id;


--
-- Name: compliance_tds_audit_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_tds_audit_events (
    id integer NOT NULL,
    company_id integer NOT NULL,
    event_type character varying(64) NOT NULL,
    module character varying(64) NOT NULL,
    actor character varying(120) NOT NULL,
    entity_type character varying(64) NOT NULL,
    entity_key character varying(128) NOT NULL,
    status character varying(32) NOT NULL,
    details json NOT NULL,
    before_values json NOT NULL,
    after_values json NOT NULL,
    created_at timestamp without time zone NOT NULL
);


--
-- Name: compliance_tds_audit_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.compliance_tds_audit_events_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: compliance_tds_audit_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.compliance_tds_audit_events_id_seq OWNED BY public.compliance_tds_audit_events.id;


--
-- Name: compliance_tds_commit_staging_rows; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_tds_commit_staging_rows (
    id integer NOT NULL,
    job_id character varying(64) NOT NULL,
    company_id integer NOT NULL,
    ingestion_type character varying(32) NOT NULL,
    upload_id character varying(64) NOT NULL,
    row_index integer NOT NULL,
    row_status character varying(32) NOT NULL,
    payload json NOT NULL,
    created_at timestamp without time zone NOT NULL
);


--
-- Name: compliance_tds_commit_staging_rows_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.compliance_tds_commit_staging_rows_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: compliance_tds_commit_staging_rows_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.compliance_tds_commit_staging_rows_id_seq OWNED BY public.compliance_tds_commit_staging_rows.id;


--
-- Name: compliance_tds_exclusion_overrides; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_tds_exclusion_overrides (
    id integer NOT NULL,
    company_id integer NOT NULL,
    record_key character varying(128) NOT NULL,
    include_record boolean NOT NULL,
    reason text NOT NULL,
    actor character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL
);


--
-- Name: compliance_tds_exclusion_overrides_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.compliance_tds_exclusion_overrides_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: compliance_tds_exclusion_overrides_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.compliance_tds_exclusion_overrides_id_seq OWNED BY public.compliance_tds_exclusion_overrides.id;


--
-- Name: compliance_tds_exclusion_rules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_tds_exclusion_rules (
    id integer NOT NULL,
    company_id integer NOT NULL,
    rule_key character varying(128) NOT NULL,
    ledger_keyword character varying(128) NOT NULL,
    default_excluded boolean NOT NULL,
    allow_override boolean NOT NULL,
    status character varying(32) NOT NULL,
    created_by character varying(120) NOT NULL,
    updated_by character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: compliance_tds_exclusion_rules_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.compliance_tds_exclusion_rules_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: compliance_tds_exclusion_rules_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.compliance_tds_exclusion_rules_id_seq OWNED BY public.compliance_tds_exclusion_rules.id;


--
-- Name: compliance_tds_mismatch_alerts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_tds_mismatch_alerts (
    id integer NOT NULL,
    company_id integer NOT NULL,
    alert_type character varying(64) NOT NULL,
    source_module character varying(64) NOT NULL,
    severity character varying(16) NOT NULL,
    pan character varying(16) NOT NULL,
    vendor character varying(120) NOT NULL,
    section character varying(32) NOT NULL,
    record_key character varying(128) NOT NULL,
    status character varying(32) NOT NULL,
    message text NOT NULL,
    metadata_json json NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: compliance_tds_mismatch_alerts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.compliance_tds_mismatch_alerts_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: compliance_tds_mismatch_alerts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.compliance_tds_mismatch_alerts_id_seq OWNED BY public.compliance_tds_mismatch_alerts.id;


--
-- Name: compliance_tds_pan_verification_downloads; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_tds_pan_verification_downloads (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    session_id character varying(256) NOT NULL,
    token_number character varying(128) NOT NULL,
    file_name character varying(300) NOT NULL,
    mime_type character varying(120) NOT NULL,
    size_bytes integer NOT NULL,
    file_base64 text NOT NULL,
    pan_status_rows_json text CONSTRAINT compliance_tds_pan_verification_d_pan_status_rows_json_not_null NOT NULL,
    created_by character varying(120) NOT NULL,
    updated_by character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL,
    last_updated_at timestamp without time zone CONSTRAINT compliance_tds_pan_verification_downlo_last_updated_at_not_null NOT NULL
);


--
-- Name: compliance_tds_pan_verification_downloads_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.compliance_tds_pan_verification_downloads_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: compliance_tds_pan_verification_downloads_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.compliance_tds_pan_verification_downloads_id_seq OWNED BY public.compliance_tds_pan_verification_downloads.id;


--
-- Name: compliance_tds_pan_verification_tokens; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_tds_pan_verification_tokens (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    session_id character varying(256) NOT NULL,
    token_number character varying(128) NOT NULL,
    status character varying(24) NOT NULL,
    submitted_at character varying(80) NOT NULL,
    available_at character varying(80) NOT NULL,
    can_download boolean NOT NULL,
    context text NOT NULL,
    created_by character varying(120) NOT NULL,
    updated_by character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL,
    last_updated_at timestamp without time zone NOT NULL
);


--
-- Name: compliance_tds_pan_verification_tokens_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.compliance_tds_pan_verification_tokens_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: compliance_tds_pan_verification_tokens_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.compliance_tds_pan_verification_tokens_id_seq OWNED BY public.compliance_tds_pan_verification_tokens.id;


--
-- Name: compliance_tds_processing_batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_tds_processing_batches (
    id integer NOT NULL,
    company_id integer NOT NULL,
    batch_id character varying(64) NOT NULL,
    batch_type character varying(64) NOT NULL,
    status character varying(32) NOT NULL,
    total_records integer NOT NULL,
    processed_records integer NOT NULL,
    failed_records integer NOT NULL,
    chunk_size integer NOT NULL,
    duration_ms integer NOT NULL,
    metadata_json json NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: compliance_tds_processing_batches_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.compliance_tds_processing_batches_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: compliance_tds_processing_batches_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.compliance_tds_processing_batches_id_seq OWNED BY public.compliance_tds_processing_batches.id;


--
-- Name: compliance_tds_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_tds_records (
    id integer NOT NULL,
    company_id integer NOT NULL,
    record_type character varying(64) NOT NULL,
    record_key character varying(128) NOT NULL,
    status character varying(32) NOT NULL,
    amount numeric(18,2),
    payload json NOT NULL,
    notes text,
    approved boolean NOT NULL,
    locked boolean NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: compliance_tds_records_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.compliance_tds_records_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: compliance_tds_records_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.compliance_tds_records_id_seq OWNED BY public.compliance_tds_records.id;


--
-- Name: compliance_tds_upload_error_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_tds_upload_error_logs (
    id integer NOT NULL,
    company_id integer NOT NULL,
    upload_id character varying(64) NOT NULL,
    ingestion_type character varying(32) NOT NULL,
    row_number integer NOT NULL,
    error_code character varying(64) NOT NULL,
    message text NOT NULL,
    row_data json NOT NULL,
    created_at timestamp without time zone NOT NULL
);


--
-- Name: compliance_tds_upload_error_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.compliance_tds_upload_error_logs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: compliance_tds_upload_error_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.compliance_tds_upload_error_logs_id_seq OWNED BY public.compliance_tds_upload_error_logs.id;


--
-- Name: compliance_tds_upload_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_tds_upload_logs (
    id integer NOT NULL,
    company_id integer NOT NULL,
    upload_id character varying(64) NOT NULL,
    ingestion_type character varying(32) NOT NULL,
    file_name character varying(255) NOT NULL,
    status character varying(32) NOT NULL,
    summary json NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: compliance_tds_upload_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.compliance_tds_upload_logs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: compliance_tds_upload_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.compliance_tds_upload_logs_id_seq OWNED BY public.compliance_tds_upload_logs.id;


--
-- Name: compliance_tds_validation_issues; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_tds_validation_issues (
    id integer NOT NULL,
    company_id integer NOT NULL,
    validation_run_id character varying(64) NOT NULL,
    module character varying(64) NOT NULL,
    stage character varying(64) NOT NULL,
    issue_type character varying(64) NOT NULL,
    record_key character varying(128) NOT NULL,
    pan character varying(16) NOT NULL,
    vendor character varying(120) NOT NULL,
    section character varying(32) NOT NULL,
    status character varying(32) NOT NULL,
    message text NOT NULL,
    details json NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: compliance_tds_validation_issues_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.compliance_tds_validation_issues_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: compliance_tds_validation_issues_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.compliance_tds_validation_issues_id_seq OWNED BY public.compliance_tds_validation_issues.id;


--
-- Name: compliance_traces_conso_request_details; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_traces_conso_request_details (
    id integer NOT NULL,
    company_id integer NOT NULL,
    source_mode character varying(16) NOT NULL,
    form_type character varying(16) NOT NULL,
    financial_year character varying(16) NOT NULL,
    quarter character varying(16) NOT NULL,
    token_number character varying(128) NOT NULL,
    bsr_code character varying(32) NOT NULL,
    tax_deposit_date character varying(16) CONSTRAINT compliance_traces_conso_request_detai_tax_deposit_date_not_null NOT NULL,
    challan_serial_no character varying(64) CONSTRAINT compliance_traces_conso_request_deta_challan_serial_no_not_null NOT NULL,
    challan_amount numeric(18,2),
    cd_record_number character varying(64) CONSTRAINT compliance_traces_conso_request_detai_cd_record_number_not_null NOT NULL,
    cd_rows json NOT NULL,
    status character varying(32) NOT NULL,
    created_by character varying(120) NOT NULL,
    updated_by character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: compliance_traces_conso_request_details_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.compliance_traces_conso_request_details_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: compliance_traces_conso_request_details_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.compliance_traces_conso_request_details_id_seq OWNED BY public.compliance_traces_conso_request_details.id;


--
-- Name: compliance_traces_deductees; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_traces_deductees (
    id integer NOT NULL,
    traces_file_id integer NOT NULL,
    client_id integer NOT NULL,
    tan character varying(32) NOT NULL,
    financial_year character varying(16) NOT NULL,
    quarter character varying(16) NOT NULL,
    return_type character varying(32) NOT NULL,
    challan_no character varying(64) NOT NULL,
    pan character varying(16) NOT NULL,
    deductee_name character varying(180) NOT NULL,
    section character varying(32) NOT NULL,
    booking_date character varying(16) NOT NULL,
    transaction_date character varying(16) NOT NULL,
    deduction_amount numeric(18,2),
    traces_tds numeric(18,2),
    payload_json json NOT NULL,
    created_at timestamp without time zone NOT NULL
);


--
-- Name: compliance_traces_deductees_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.compliance_traces_deductees_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: compliance_traces_deductees_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.compliance_traces_deductees_id_seq OWNED BY public.compliance_traces_deductees.id;


--
-- Name: compliance_traces_files; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.compliance_traces_files (
    id integer NOT NULL,
    client_id integer NOT NULL,
    tan character varying(32) NOT NULL,
    financial_year character varying(16) NOT NULL,
    assessment_year character varying(16) NOT NULL,
    quarter character varying(16) NOT NULL,
    return_type character varying(32) NOT NULL,
    raw_json json NOT NULL,
    summary_json json NOT NULL,
    created_at timestamp without time zone NOT NULL
);


--
-- Name: compliance_traces_files_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.compliance_traces_files_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: compliance_traces_files_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.compliance_traces_files_id_seq OWNED BY public.compliance_traces_files.id;


--
-- Name: connector_fetch_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.connector_fetch_logs (
    id integer NOT NULL,
    client_id integer NOT NULL,
    connector_id integer NOT NULL,
    status character varying(60) NOT NULL,
    message text,
    raw_response_path text,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: connector_fetch_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.connector_fetch_logs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: connector_fetch_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.connector_fetch_logs_id_seq OWNED BY public.connector_fetch_logs.id;


--
-- Name: cost_category_master; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cost_category_master (
    id integer NOT NULL,
    company_id integer NOT NULL,
    name character varying(500) NOT NULL,
    parent character varying(500),
    extra json,
    last_synced_at timestamp with time zone
);


--
-- Name: cost_category_master_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.cost_category_master_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: cost_category_master_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.cost_category_master_id_seq OWNED BY public.cost_category_master.id;


--
-- Name: cost_centre_master; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.cost_centre_master (
    id integer NOT NULL,
    company_id integer NOT NULL,
    name character varying(500) NOT NULL,
    parent character varying(500),
    category character varying(255),
    extra json,
    last_synced_at timestamp with time zone
);


--
-- Name: cost_centre_master_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.cost_centre_master_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: cost_centre_master_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.cost_centre_master_id_seq OWNED BY public.cost_centre_master.id;


--
-- Name: credit_ledger; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.credit_ledger (
    id integer NOT NULL,
    client_id integer NOT NULL,
    financial_year_id integer NOT NULL,
    upload_id integer,
    gstin character varying(15),
    sr_no integer,
    date date,
    reference_no character varying(255),
    tax_period character varying(20),
    description text,
    transaction_type character varying(10),
    credit_igst numeric(15,2) DEFAULT 0,
    credit_cgst numeric(15,2) DEFAULT 0,
    credit_sgst numeric(15,2) DEFAULT 0,
    credit_cess numeric(15,2) DEFAULT 0,
    credit_total numeric(15,2) DEFAULT 0,
    balance_igst numeric(15,2) DEFAULT 0,
    balance_cgst numeric(15,2) DEFAULT 0,
    balance_sgst numeric(15,2) DEFAULT 0,
    balance_cess numeric(15,2) DEFAULT 0,
    balance_total numeric(15,2) DEFAULT 0,
    is_frozen boolean DEFAULT false,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT credit_ledger_transaction_type_check CHECK (((transaction_type)::text = ANY (ARRAY[('Debit'::character varying)::text, ('Credit'::character varying)::text])))
);


--
-- Name: credit_ledger_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.credit_ledger_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: credit_ledger_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.credit_ledger_id_seq OWNED BY public.credit_ledger.id;


--
-- Name: daily_stock_movements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.daily_stock_movements (
    id integer NOT NULL,
    company_id integer NOT NULL,
    movement_date date NOT NULL,
    item_name character varying(500) NOT NULL,
    godown character varying(255) NOT NULL,
    inward_qty numeric(18,3) NOT NULL,
    inward_value numeric(18,2) NOT NULL,
    outward_qty numeric(18,3) NOT NULL,
    outward_value numeric(18,2) NOT NULL,
    net_qty numeric(18,3) NOT NULL,
    net_value numeric(18,2) NOT NULL,
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: daily_stock_movements_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.daily_stock_movements_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: daily_stock_movements_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.daily_stock_movements_id_seq OWNED BY public.daily_stock_movements.id;


--
-- Name: debtor_aging_buckets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.debtor_aging_buckets (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    bucket_name character varying(120) NOT NULL,
    min_days integer NOT NULL,
    max_days integer,
    display_order integer NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: debtor_aging_buckets_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.debtor_aging_buckets_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: debtor_aging_buckets_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.debtor_aging_buckets_id_seq OWNED BY public.debtor_aging_buckets.id;


--
-- Name: debtor_customer_followup_state; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.debtor_customer_followup_state (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    customer_id integer NOT NULL,
    last_followup_id integer,
    last_followup_date date,
    last_followup_category_id integer,
    next_followup_date date,
    escalation_flag boolean NOT NULL,
    pinned_flag boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: debtor_customer_followup_state_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.debtor_customer_followup_state_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: debtor_customer_followup_state_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.debtor_customer_followup_state_id_seq OWNED BY public.debtor_customer_followup_state.id;


--
-- Name: debtor_customers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.debtor_customers (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    customer_name character varying(255) NOT NULL,
    customer_code character varying(120),
    location character varying(255),
    customer_type character varying(120),
    custom_tag_1 character varying(120),
    custom_tag_2 character varying(120),
    primary_contact_name character varying(255),
    primary_mobile character varying(40),
    primary_email character varying(255),
    alternate_contact_details text,
    assigned_sales_rep_id integer,
    status character varying(20) NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    legal_name character varying(255),
    gstin character varying(20),
    pan character varying(20),
    alternate_phone character varying(40),
    address text,
    city character varying(120),
    state character varying(120),
    pincode character varying(20),
    tags jsonb,
    credit_limit numeric(18,2),
    payment_terms character varying(120),
    opening_outstanding numeric(18,2),
    notes text
);


--
-- Name: debtor_customers_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.debtor_customers_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: debtor_customers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.debtor_customers_id_seq OWNED BY public.debtor_customers.id;


--
-- Name: debtor_exclusion_rules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.debtor_exclusion_rules (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    rule_name character varying(255) NOT NULL,
    customer_id integer,
    min_amount numeric(18,2),
    max_amount numeric(18,2),
    from_invoice_date date,
    to_invoice_date date,
    reason text,
    is_active boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: debtor_exclusion_rules_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.debtor_exclusion_rules_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: debtor_exclusion_rules_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.debtor_exclusion_rules_id_seq OWNED BY public.debtor_exclusion_rules.id;


--
-- Name: debtor_followup_categories; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.debtor_followup_categories (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    category_key character varying(120) NOT NULL,
    category_name character varying(255) NOT NULL,
    description text,
    default_next_followup_days integer,
    escalation_flag boolean NOT NULL,
    color_code character varying(20),
    status character varying(20) NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: debtor_followup_categories_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.debtor_followup_categories_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: debtor_followup_categories_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.debtor_followup_categories_id_seq OWNED BY public.debtor_followup_categories.id;


--
-- Name: debtor_followup_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.debtor_followup_history (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    customer_id integer NOT NULL,
    invoice_list json,
    followup_date_time timestamp with time zone DEFAULT now() NOT NULL,
    followup_category_id integer,
    remark text NOT NULL,
    call_start_time timestamp with time zone,
    call_end_time timestamp with time zone,
    call_duration_seconds integer,
    created_by integer,
    next_followup_date date,
    source character varying(30) NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: debtor_followup_history_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.debtor_followup_history_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: debtor_followup_history_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.debtor_followup_history_id_seq OWNED BY public.debtor_followup_history.id;


--
-- Name: debtor_holidays; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.debtor_holidays (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    holiday_date date NOT NULL,
    holiday_name character varying(255) NOT NULL,
    description text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: debtor_holidays_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.debtor_holidays_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: debtor_holidays_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.debtor_holidays_id_seq OWNED BY public.debtor_holidays.id;


--
-- Name: debtor_sales_rep_mappings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.debtor_sales_rep_mappings (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    customer_id integer NOT NULL,
    sales_rep_id integer NOT NULL,
    priority_flag boolean NOT NULL,
    effective_from date NOT NULL,
    effective_to date,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: debtor_sales_rep_mappings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.debtor_sales_rep_mappings_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: debtor_sales_rep_mappings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.debtor_sales_rep_mappings_id_seq OWNED BY public.debtor_sales_rep_mappings.id;


--
-- Name: debtor_sales_reps; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.debtor_sales_reps (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    name character varying(255) NOT NULL,
    email character varying(255),
    mobile character varying(40),
    location character varying(255),
    status character varying(20) NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    employee_code character varying(120),
    designation character varying(255),
    notes text
);


--
-- Name: debtor_sales_reps_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.debtor_sales_reps_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: debtor_sales_reps_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.debtor_sales_reps_id_seq OWNED BY public.debtor_sales_reps.id;


--
-- Name: debtor_transactions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.debtor_transactions (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    customer_id integer NOT NULL,
    invoice_no character varying(120),
    invoice_date date,
    due_date date,
    balance_as_on_date date,
    pending_from date,
    original_amount numeric(18,2) NOT NULL,
    outstanding_amount numeric(18,2) NOT NULL,
    previous_outstanding_amount numeric(18,2),
    aging_days integer NOT NULL,
    aging_bucket_id integer,
    source_upload_id integer NOT NULL,
    status character varying(30) NOT NULL,
    change_status character varying(30) NOT NULL,
    assigned_sales_rep_id integer,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: debtor_transactions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.debtor_transactions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: debtor_transactions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.debtor_transactions_id_seq OWNED BY public.debtor_transactions.id;


--
-- Name: debtor_upload_batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.debtor_upload_batches (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    upload_date timestamp with time zone DEFAULT now() NOT NULL,
    uploaded_by integer,
    file_name character varying(255) NOT NULL,
    upload_type character varying(20) NOT NULL,
    status character varying(30) NOT NULL,
    total_records integer NOT NULL,
    new_entries_count integer NOT NULL,
    closed_entries_count integer NOT NULL,
    value_changed_count integer NOT NULL,
    preview_payload json,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: debtor_upload_batches_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.debtor_upload_batches_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: debtor_upload_batches_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.debtor_upload_batches_id_seq OWNED BY public.debtor_upload_batches.id;


--
-- Name: disclosure_checklists; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.disclosure_checklists (
    id integer NOT NULL,
    company_id integer NOT NULL,
    period_id integer,
    name character varying(255) NOT NULL,
    checklist_type character varying(50) NOT NULL,
    description text,
    total_items integer,
    completed_items integer,
    reviewed_items integer,
    status character varying(30),
    created_by character varying(100),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    financial_basis character varying(40) DEFAULT 'general_mis_fin'::character varying
);


--
-- Name: disclosure_checklists_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.disclosure_checklists_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: disclosure_checklists_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.disclosure_checklists_id_seq OWNED BY public.disclosure_checklists.id;


--
-- Name: disclosure_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.disclosure_items (
    id integer NOT NULL,
    checklist_id integer NOT NULL,
    section character varying(100),
    reference character varying(100),
    requirement text NOT NULL,
    guidance text,
    status character varying(30),
    compliance_note text,
    reviewed_by character varying(100),
    reviewed_at timestamp with time zone,
    completed_by character varying(100),
    completed_at timestamp with time zone,
    display_order integer,
    is_mandatory boolean,
    linked_note_id integer,
    extra json
);


--
-- Name: disclosure_items_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.disclosure_items_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: disclosure_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.disclosure_items_id_seq OWNED BY public.disclosure_items.id;


--
-- Name: documents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.documents (
    id integer NOT NULL,
    company_id integer NOT NULL,
    entity_type character varying(50) NOT NULL,
    entity_id integer,
    title character varying(500) NOT NULL,
    description text,
    file_name character varying(500) NOT NULL,
    file_type character varying(50),
    file_size integer,
    mime_type character varying(100),
    storage_path character varying(1000) NOT NULL,
    category character varying(100),
    tags json,
    uploaded_by character varying(100),
    is_active boolean,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    workflow_status character varying(40) DEFAULT 'draft'::character varying NOT NULL,
    submitted_at timestamp with time zone,
    reviewed_at timestamp with time zone,
    reviewed_by character varying(120),
    review_comments text,
    locked_at timestamp with time zone,
    locked_by character varying(120)
);


--
-- Name: documents_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.documents_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: documents_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.documents_id_seq OWNED BY public.documents.id;


--
-- Name: downloaded_documents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.downloaded_documents (
    id integer NOT NULL,
    user_id integer NOT NULL,
    entity_id text NOT NULL,
    request_number text,
    financial_year text,
    quarter text,
    form_type text,
    file_processed text,
    status text,
    row_data jsonb,
    stored_file_name text,
    original_file_name text,
    file_path text,
    file_size bigint,
    downloaded_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    session_type text DEFAULT 'deductor'::text NOT NULL,
    assessment_year text,
    ack_no text,
    remarks text
);


--
-- Name: downloaded_documents_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.downloaded_documents_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: downloaded_documents_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.downloaded_documents_id_seq OWNED BY public.downloaded_documents.id;


--
-- Name: e_invoice_data; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.e_invoice_data (
    id integer NOT NULL,
    client_id integer,
    financial_year_id integer,
    return_period character varying(10),
    document_type character varying(20),
    receiver_gstin character varying(15),
    receiver_name character varying(255),
    invoice_number character varying(100),
    invoice_date date,
    invoice_value numeric(15,2),
    place_of_supply character varying(100),
    reverse_charge character varying(1),
    applicable_tax_rate_pct numeric(5,2),
    invoice_type character varying(50),
    ecommerce_gstin character varying(15),
    rate numeric(5,2),
    taxable_value numeric(15,2),
    igst numeric(15,2) DEFAULT 0,
    cgst numeric(15,2) DEFAULT 0,
    sgst numeric(15,2) DEFAULT 0,
    cess numeric(15,2) DEFAULT 0,
    note_number character varying(100),
    note_date date,
    note_type character varying(20),
    note_supply_type character varying(50),
    ur_type character varying(50),
    export_type character varying(50),
    port_code character varying(20),
    shipping_bill_number character varying(50),
    shipping_bill_date date,
    irn character varying(100),
    irn_date date,
    einvoice_status character varying(50),
    gstr1_autopop_date date,
    gstr1_autopop_status character varying(100),
    gstr1_autopop_error text,
    raw_data jsonb,
    gstin_id integer,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    fingerprint character varying(64)
);


--
-- Name: e_invoice_data_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.e_invoice_data_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: e_invoice_data_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.e_invoice_data_id_seq OWNED BY public.e_invoice_data.id;


--
-- Name: einvoice_books_tags; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.einvoice_books_tags (
    id integer NOT NULL,
    client_id integer NOT NULL,
    financial_year_id integer NOT NULL,
    einvoice_id integer NOT NULL,
    books_sales_id integer NOT NULL,
    match_type character varying(20) NOT NULL,
    match_score numeric(5,2),
    match_fields jsonb,
    is_confirmed boolean DEFAULT false,
    tagged_by integer,
    tagged_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    untagged_at timestamp without time zone,
    untagged_by integer,
    notes text
);


--
-- Name: einvoice_books_tags_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.einvoice_books_tags_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: einvoice_books_tags_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.einvoice_books_tags_id_seq OWNED BY public.einvoice_books_tags.id;


--
-- Name: entity_books; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.entity_books (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    book_name character varying(255) NOT NULL,
    tally_company_name character varying(255),
    tally_host character varying(255),
    tally_port integer,
    is_primary boolean,
    is_active boolean,
    notes text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    source_type character varying(30) DEFAULT 'tally'::character varying NOT NULL,
    zoho_client_id character varying(255),
    zoho_client_secret_encrypted text,
    zoho_refresh_token_encrypted text,
    zoho_accounts_domain character varying(255),
    zoho_api_domain character varying(255),
    zoho_organization_id character varying(80),
    zoho_organization_name character varying(255),
    zoho_token_status character varying(30),
    zoho_last_token_verified_at timestamp with time zone
);


--
-- Name: entity_books_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.entity_books_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: entity_books_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.entity_books_id_seq OWNED BY public.entity_books.id;


--
-- Name: entity_branches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.entity_branches (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    branch_name character varying(255) NOT NULL,
    branch_code character varying(80),
    is_primary boolean,
    is_active boolean,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: entity_branches_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.entity_branches_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: entity_branches_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.entity_branches_id_seq OWNED BY public.entity_branches.id;


--
-- Name: entity_gstins; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.entity_gstins (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    gstin character varying(20) NOT NULL,
    pan character varying(15) NOT NULL,
    state_code character varying(2),
    state_name character varying(100),
    registration_type character varying(50),
    is_active boolean,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    gstn_username character varying(150),
    gstn_password_encrypted text,
    workspace_id integer,
    book_id integer,
    e_invoice_applicable boolean DEFAULT true,
    whitebooks_base_url character varying(255),
    whitebooks_email character varying(255),
    whitebooks_client_id character varying(255),
    whitebooks_client_secret_encrypted text,
    whitebooks_gst_username character varying(150),
    whitebooks_ip_address character varying(64),
    whitebooks_txn_encrypted text,
    whitebooks_token_status character varying(30),
    whitebooks_last_otp_at timestamp with time zone,
    whitebooks_last_auth_at timestamp with time zone,
    whitebooks_last_gstr2b_test_at timestamp with time zone,
    whitebooks_gstin_override character varying(20),
    whitebooks_last_gstr2b_request_id character varying(120)
);


--
-- Name: entity_gstins_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.entity_gstins_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: entity_gstins_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.entity_gstins_id_seq OWNED BY public.entity_gstins.id;


--
-- Name: external_connector_client_access; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.external_connector_client_access (
    id integer NOT NULL,
    user_id integer NOT NULL,
    client_id integer NOT NULL,
    is_active boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: external_connector_client_access_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.external_connector_client_access_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: external_connector_client_access_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.external_connector_client_access_id_seq OWNED BY public.external_connector_client_access.id;


--
-- Name: external_connectors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.external_connectors (
    id integer NOT NULL,
    name character varying(120) NOT NULL,
    slug character varying(60) NOT NULL,
    status character varying(40) NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: external_connectors_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.external_connectors_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: external_connectors_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.external_connectors_id_seq OWNED BY public.external_connectors.id;


--
-- Name: financial_annexures; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.financial_annexures (
    id integer NOT NULL,
    period_id integer NOT NULL,
    note_id integer,
    title character varying(500) NOT NULL,
    columns json,
    rows json,
    display_order integer,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: financial_annexures_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.financial_annexures_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: financial_annexures_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.financial_annexures_id_seq OWNED BY public.financial_annexures.id;


--
-- Name: financial_line_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.financial_line_items (
    id integer NOT NULL,
    period_id integer NOT NULL,
    statement character varying(30) NOT NULL,
    section character varying(80) NOT NULL,
    parent_id integer,
    label character varying(500) NOT NULL,
    note_ref character varying(10),
    current_amount numeric(18,2),
    previous_amount numeric(18,2),
    is_total boolean,
    is_heading boolean,
    display_order integer,
    is_editable boolean,
    extra json
);


--
-- Name: financial_line_items_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.financial_line_items_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: financial_line_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.financial_line_items_id_seq OWNED BY public.financial_line_items.id;


--
-- Name: financial_notes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.financial_notes (
    id integer NOT NULL,
    period_id integer NOT NULL,
    note_number character varying(10) NOT NULL,
    title character varying(500) NOT NULL,
    content_type character varying(20),
    text_content text,
    table_data json,
    display_order integer,
    note_type character varying(50),
    statement_balance numeric(18,2),
    is_auto_populated boolean,
    extra json,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: financial_notes_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.financial_notes_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: financial_notes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.financial_notes_id_seq OWNED BY public.financial_notes.id;


--
-- Name: financial_periods; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.financial_periods (
    id integer NOT NULL,
    company_id integer NOT NULL,
    name character varying(100) NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    previous_period_id integer,
    previous_start_date date,
    previous_end_date date,
    is_audited boolean,
    status character varying(30),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    financial_basis character varying(40) DEFAULT 'general_mis_fin'::character varying
);


--
-- Name: financial_periods_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.financial_periods_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: financial_periods_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.financial_periods_id_seq OWNED BY public.financial_periods.id;


--
-- Name: financial_years; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.financial_years (
    id integer NOT NULL,
    client_id integer,
    year_start date NOT NULL,
    year_end date NOT NULL,
    name character varying(50) NOT NULL,
    is_active boolean DEFAULT true,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: financial_years_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.financial_years_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: financial_years_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.financial_years_id_seq OWNED BY public.financial_years.id;


--
-- Name: fixed_asset_class_master; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fixed_asset_class_master (
    id uuid NOT NULL,
    entity_id uuid NOT NULL,
    class_name text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: fixed_asset_cost_centre_master; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fixed_asset_cost_centre_master (
    id uuid NOT NULL,
    entity_id uuid NOT NULL,
    cost_centre_name text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: fixed_asset_group_master; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fixed_asset_group_master (
    id uuid NOT NULL,
    entity_id uuid NOT NULL,
    class_id uuid NOT NULL,
    group_name text NOT NULL,
    status text DEFAULT 'Active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: fixed_asset_location_master; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fixed_asset_location_master (
    id uuid NOT NULL,
    entity_id uuid NOT NULL,
    location_name text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: fixed_asset_useful_life_master; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fixed_asset_useful_life_master (
    id uuid NOT NULL,
    entity_id uuid NOT NULL,
    name text NOT NULL,
    useful_life_years numeric(12,4) NOT NULL,
    depreciation_rate numeric(12,6) DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT fixed_asset_useful_life_master_useful_life_years_check CHECK ((useful_life_years > (0)::numeric))
);


--
-- Name: fixed_asset_vendor_master; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fixed_asset_vendor_master (
    id uuid NOT NULL,
    entity_id uuid NOT NULL,
    vendor_code text NOT NULL,
    vendor_name text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: fixed_assets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.fixed_assets (
    id uuid NOT NULL,
    entity_id uuid NOT NULL,
    asset_no text,
    asset_code text,
    category text,
    sub_category text,
    schedule_iii_name text,
    description text,
    location text,
    person_in_charge text,
    supplier_name text,
    invoice_number text,
    invoice_date date,
    cost numeric(18,2) DEFAULT 0 NOT NULL,
    gst numeric(18,2) DEFAULT 0 NOT NULL,
    total_value numeric(18,2) DEFAULT 0 NOT NULL,
    capitalisation_date date,
    useful_life numeric(10,2),
    residual_value numeric(18,2),
    depreciation_rate numeric(10,4),
    accumulated_depreciation numeric(18,2) DEFAULT 0 NOT NULL,
    net_value numeric(18,2) DEFAULT 0 NOT NULL,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    attachments jsonb DEFAULT '[]'::jsonb NOT NULL,
    gst_claimed boolean DEFAULT true NOT NULL,
    depreciation_method text DEFAULT 'SLM'::text NOT NULL,
    residual_rate_percent numeric(10,4) DEFAULT 5 NOT NULL,
    depreciation_end_date date,
    disposal_date date,
    sale_value numeric(18,2) DEFAULT 0 NOT NULL,
    purchase_date date,
    asset_condition text DEFAULT 'Good'::text NOT NULL,
    assigned_to text,
    notes text,
    vendor_code text,
    vendor_name text,
    vendor_code_mode text DEFAULT 'AUTO'::text NOT NULL,
    account_date date,
    capitalised_date date,
    uploaded_by text,
    upload_mode text DEFAULT 'MANUAL'::text NOT NULL,
    asset_category_id uuid,
    taxable_amount numeric(18,2) DEFAULT 0 NOT NULL,
    gst_amount numeric(18,2) DEFAULT 0 NOT NULL,
    invoice_value numeric(18,2) DEFAULT 0 NOT NULL,
    location_id uuid,
    cost_centre_id uuid,
    cost_centre_name text,
    useful_life_months integer,
    asset_ledger_name text,
    is_asset_sold boolean DEFAULT false NOT NULL,
    sale_date date,
    remarks text,
    depreciable_base text DEFAULT 'WITH_GST'::text NOT NULL
);


--
-- Name: form_3cd_report_audit_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.form_3cd_report_audit_log (
    id integer NOT NULL,
    report_id integer NOT NULL,
    action character varying(64) NOT NULL,
    old_value_json json NOT NULL,
    new_value_json json NOT NULL,
    changed_by character varying(120) NOT NULL,
    changed_at timestamp without time zone NOT NULL
);


--
-- Name: form_3cd_report_audit_log_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.form_3cd_report_audit_log_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: form_3cd_report_audit_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.form_3cd_report_audit_log_id_seq OWNED BY public.form_3cd_report_audit_log.id;


--
-- Name: form_3cd_report_rows; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.form_3cd_report_rows (
    id integer NOT NULL,
    report_id integer NOT NULL,
    subsection character varying(120) NOT NULL,
    row_order integer NOT NULL,
    source_type character varying(16) NOT NULL,
    row_data_json json NOT NULL,
    totals_json json NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: form_3cd_report_rows_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.form_3cd_report_rows_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: form_3cd_report_rows_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.form_3cd_report_rows_id_seq OWNED BY public.form_3cd_report_rows.id;


--
-- Name: form_3cd_reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.form_3cd_reports (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    financial_year character varying(16) NOT NULL,
    assessment_year character varying(16) NOT NULL,
    clause_no character varying(16) NOT NULL,
    status character varying(24) NOT NULL,
    finalized_at timestamp without time zone,
    finalized_by character varying(120) NOT NULL,
    created_by character varying(120) NOT NULL,
    updated_by character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: form_3cd_reports_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.form_3cd_reports_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: form_3cd_reports_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.form_3cd_reports_id_seq OWNED BY public.form_3cd_reports.id;


--
-- Name: global_users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.global_users (
    id integer NOT NULL,
    username character varying(120) NOT NULL,
    email character varying(255) NOT NULL,
    phone character varying(40),
    full_name character varying(255) NOT NULL,
    role character varying(50) NOT NULL,
    is_active boolean NOT NULL,
    password_hash character varying(255) NOT NULL,
    last_login_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    CONSTRAINT ck_global_users_role CHECK ((upper((role)::text) = ANY (ARRAY['USER'::text, 'ADMIN'::text, 'MASTER_ADMIN'::text])))
);


--
-- Name: global_users_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.global_users_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: global_users_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.global_users_id_seq OWNED BY public.global_users.id;


--
-- Name: godown_master; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.godown_master (
    id integer NOT NULL,
    company_id integer NOT NULL,
    name character varying(500) NOT NULL,
    parent character varying(500),
    address text,
    extra json,
    last_synced_at timestamp with time zone
);


--
-- Name: godown_master_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.godown_master_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: godown_master_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.godown_master_id_seq OWNED BY public.godown_master.id;


--
-- Name: group_master; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.group_master (
    id integer NOT NULL,
    company_id integer NOT NULL,
    name character varying(500) NOT NULL,
    parent character varying(500),
    primary_group character varying(255),
    is_revenue boolean,
    extra json,
    last_synced_at timestamp with time zone
);


--
-- Name: group_master_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.group_master_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: group_master_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.group_master_id_seq OWNED BY public.group_master.id;


--
-- Name: gst_activity_log; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.gst_activity_log (
    id integer NOT NULL,
    client_id integer NOT NULL,
    financial_year_id integer,
    module_key character varying(32) NOT NULL,
    action_type character varying(64) NOT NULL,
    severity character varying(16) DEFAULT 'info'::character varying NOT NULL,
    entity_type character varying(64),
    entity_ids jsonb,
    details jsonb,
    created_by integer,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: gst_activity_log_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.gst_activity_log_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: gst_activity_log_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.gst_activity_log_id_seq OWNED BY public.gst_activity_log.id;


--
-- Name: gst_client_compliance_profiles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.gst_client_compliance_profiles (
    id integer NOT NULL,
    client_id integer NOT NULL,
    registration_type character varying(32) DEFAULT 'regular'::character varying NOT NULL,
    filing_frequency character varying(16) DEFAULT 'monthly'::character varying NOT NULL,
    qrmp_enabled boolean DEFAULT false NOT NULL,
    iff_enabled boolean DEFAULT false NOT NULL,
    iff_months integer[] DEFAULT ARRAY[1, 2] NOT NULL,
    pmt06_required boolean DEFAULT false NOT NULL,
    notes text,
    created_by integer,
    updated_by integer,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: gst_client_compliance_profiles_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.gst_client_compliance_profiles_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: gst_client_compliance_profiles_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.gst_client_compliance_profiles_id_seq OWNED BY public.gst_client_compliance_profiles.id;


--
-- Name: gst_filing_summary; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.gst_filing_summary (
    id integer NOT NULL,
    client_id integer NOT NULL,
    financial_year_id integer NOT NULL,
    return_period character varying(10) NOT NULL,
    return_type character varying(16) NOT NULL,
    filing_status character varying(32) DEFAULT 'NOT_FILED'::character varying NOT NULL,
    filed_date date,
    due_date date,
    arn character varying(64),
    source character varying(32) DEFAULT 'MANUAL'::character varying NOT NULL,
    raw_data jsonb,
    synced_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    created_by integer,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: gst_filing_summary_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.gst_filing_summary_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: gst_filing_summary_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.gst_filing_summary_id_seq OWNED BY public.gst_filing_summary.id;


--
-- Name: gst_month_close_events; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.gst_month_close_events (
    id integer NOT NULL,
    client_id integer NOT NULL,
    financial_year_id integer,
    return_period character varying(10),
    event_type character varying(64) NOT NULL,
    severity character varying(16) DEFAULT 'info'::character varying NOT NULL,
    details jsonb,
    created_by integer,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: gst_month_close_events_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.gst_month_close_events_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: gst_month_close_events_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.gst_month_close_events_id_seq OWNED BY public.gst_month_close_events.id;


--
-- Name: gst_month_close_status; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.gst_month_close_status (
    id integer NOT NULL,
    client_id integer NOT NULL,
    financial_year_id integer NOT NULL,
    return_period character varying(10) NOT NULL,
    gstr1a_status character varying(32) DEFAULT 'NOT_REVIEWED'::character varying NOT NULL,
    gstr1a_notes text,
    gstr1a_required_override boolean,
    approval_status character varying(32) DEFAULT 'DRAFT'::character varying NOT NULL,
    approved_by integer,
    approved_at timestamp without time zone,
    approval_notes text,
    is_frozen boolean DEFAULT false NOT NULL,
    frozen_by integer,
    frozen_at timestamp without time zone,
    freeze_notes text,
    updated_by integer,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: gst_month_close_status_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.gst_month_close_status_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: gst_month_close_status_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.gst_month_close_status_id_seq OWNED BY public.gst_month_close_status.id;


--
-- Name: gst_pmt06_challans; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.gst_pmt06_challans (
    id integer NOT NULL,
    client_id integer NOT NULL,
    financial_year_id integer NOT NULL,
    return_period character varying(10) NOT NULL,
    challan_status character varying(32) DEFAULT 'PENDING'::character varying NOT NULL,
    challan_date date,
    challan_ref character varying(80),
    amount numeric(15,2) DEFAULT 0 NOT NULL,
    notes text,
    created_by integer,
    updated_by integer,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: gst_pmt06_challans_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.gst_pmt06_challans_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: gst_pmt06_challans_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.gst_pmt06_challans_id_seq OWNED BY public.gst_pmt06_challans.id;


--
-- Name: gst_portal_download_files; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.gst_portal_download_files (
    id integer NOT NULL,
    workspace_id integer,
    client_id integer NOT NULL,
    source_run_id character varying(64) DEFAULT ''::character varying NOT NULL,
    company_name text DEFAULT ''::text NOT NULL,
    gstin character varying(15) DEFAULT ''::character varying NOT NULL,
    financial_year character varying(32) DEFAULT ''::character varying NOT NULL,
    return_period character varying(10) DEFAULT ''::character varying NOT NULL,
    return_type character varying(32) NOT NULL,
    quarter character varying(16) DEFAULT ''::character varying NOT NULL,
    month character varying(20) DEFAULT ''::character varying NOT NULL,
    file_format character varying(32) DEFAULT ''::character varying NOT NULL,
    file_name text NOT NULL,
    file_ext character varying(16) DEFAULT ''::character varying NOT NULL,
    content_type text DEFAULT ''::text NOT NULL,
    file_size bigint DEFAULT 0 NOT NULL,
    sha256 character varying(64) NOT NULL,
    local_file_path text DEFAULT ''::text NOT NULL,
    file_content bytea NOT NULL,
    metadata jsonb DEFAULT '{}'::jsonb NOT NULL,
    downloaded_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    created_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL,
    updated_at timestamp with time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: gst_portal_download_files_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.gst_portal_download_files_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: gst_portal_download_files_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.gst_portal_download_files_id_seq OWNED BY public.gst_portal_download_files.id;


--
-- Name: gstr1_books_tags; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.gstr1_books_tags (
    id integer NOT NULL,
    client_id integer NOT NULL,
    financial_year_id integer NOT NULL,
    gstr1_id integer NOT NULL,
    books_sales_id integer NOT NULL,
    match_type character varying(20) NOT NULL,
    match_score numeric(5,2),
    match_fields jsonb,
    is_confirmed boolean DEFAULT false,
    tagged_by integer,
    tagged_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    untagged_at timestamp without time zone,
    untagged_by integer,
    notes text,
    gstr1_fingerprint character varying(255),
    books_fingerprint character varying(255)
);


--
-- Name: gstr1_books_tags_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.gstr1_books_tags_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: gstr1_books_tags_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.gstr1_books_tags_id_seq OWNED BY public.gstr1_books_tags.id;


--
-- Name: gstr1_data; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.gstr1_data (
    id integer NOT NULL,
    client_id integer,
    financial_year_id integer,
    return_period character varying(10),
    invoice_type character varying(20),
    supplier_gstin character varying(15),
    receiver_gstin character varying(15),
    receiver_name character varying(255),
    invoice_number character varying(100),
    invoice_date date,
    invoice_value numeric(15,2),
    place_of_supply character varying(100),
    reverse_charge character varying(1),
    taxable_value numeric(15,2),
    igst numeric(15,2) DEFAULT 0,
    cgst numeric(15,2) DEFAULT 0,
    sgst numeric(15,2) DEFAULT 0,
    cess numeric(15,2) DEFAULT 0,
    rate numeric(5,2),
    filing_date date,
    arn character varying(50),
    raw_data jsonb,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    party_gstin character varying(15),
    gstin_id integer,
    fingerprint character varying(255),
    tax_rate numeric(9,2),
    note_type character varying(20),
    hsn_code character varying(20),
    description text,
    uqc character varying(20),
    quantity numeric(15,3) DEFAULT 0,
    nil_rated numeric(15,2) DEFAULT 0,
    exempted numeric(15,2) DEFAULT 0,
    non_gst numeric(15,2) DEFAULT 0
);


--
-- Name: gstr1_data_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.gstr1_data_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: gstr1_data_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.gstr1_data_id_seq OWNED BY public.gstr1_data.id;


--
-- Name: gstr2b_data; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.gstr2b_data (
    id integer NOT NULL,
    client_id integer,
    financial_year_id integer,
    return_period character varying(10),
    generated_date date,
    supplier_gstin character varying(15),
    supplier_name character varying(255),
    invoice_number character varying(100),
    invoice_date date,
    invoice_value numeric(15,2),
    place_of_supply character varying(100),
    reverse_charge character varying(1),
    taxable_value numeric(15,2),
    igst numeric(15,2) DEFAULT 0,
    cgst numeric(15,2) DEFAULT 0,
    sgst numeric(15,2) DEFAULT 0,
    cess numeric(15,2) DEFAULT 0,
    itc_availability character varying(20),
    reason character varying(255),
    raw_data jsonb,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    document_type character varying(20),
    is_rejected boolean DEFAULT false,
    trade_name character varying(255),
    supplier_filing_period character varying(20),
    supplier_filing_date date,
    irn character varying(100),
    irn_date date,
    source_type character varying(50),
    ims_status character varying(50),
    note_type character varying(20),
    note_number character varying(100),
    note_date date,
    original_invoice_number character varying(100),
    original_invoice_date date,
    port_code character varying(20),
    boe_number character varying(100),
    boe_date date,
    isd_doc_number character varying(100),
    isd_doc_date date,
    isd_doc_type character varying(50),
    gstin_id integer,
    fingerprint character varying(255),
    rate numeric(9,2),
    tax_rate numeric(9,2)
);


--
-- Name: gstr2b_data_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.gstr2b_data_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: gstr2b_data_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.gstr2b_data_id_seq OWNED BY public.gstr2b_data.id;


--
-- Name: gstr2b_purchases_tags; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.gstr2b_purchases_tags (
    id integer NOT NULL,
    client_id integer NOT NULL,
    financial_year_id integer NOT NULL,
    gstr2b_id integer NOT NULL,
    books_purchases_id integer NOT NULL,
    match_type character varying(20) NOT NULL,
    match_score numeric(5,2),
    match_fields jsonb,
    is_confirmed boolean DEFAULT false,
    tagged_by integer,
    tagged_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    untagged_at timestamp without time zone,
    untagged_by integer,
    notes text,
    gstr2b_fingerprint character varying(255),
    books_fingerprint character varying(255)
);


--
-- Name: gstr2b_purchases_tags_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.gstr2b_purchases_tags_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: gstr2b_purchases_tags_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.gstr2b_purchases_tags_id_seq OWNED BY public.gstr2b_purchases_tags.id;


--
-- Name: gstr3b_data; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.gstr3b_data (
    id integer NOT NULL,
    client_id integer,
    financial_year_id integer,
    return_period character varying(10) NOT NULL,
    outward_taxable_value numeric(15,2) DEFAULT 0,
    outward_taxable_igst numeric(15,2) DEFAULT 0,
    outward_taxable_cgst numeric(15,2) DEFAULT 0,
    outward_taxable_sgst numeric(15,2) DEFAULT 0,
    outward_taxable_cess numeric(15,2) DEFAULT 0,
    outward_zero_rated_value numeric(15,2) DEFAULT 0,
    outward_zero_rated_igst numeric(15,2) DEFAULT 0,
    outward_zero_rated numeric(15,2) DEFAULT 0,
    outward_nil_rated numeric(15,2) DEFAULT 0,
    outward_exempt numeric(15,2) DEFAULT 0,
    inward_reverse_charge_value numeric(15,2) DEFAULT 0,
    inward_reverse_charge numeric(15,2) DEFAULT 0,
    inward_reverse_charge_igst numeric(15,2) DEFAULT 0,
    inward_reverse_charge_cgst numeric(15,2) DEFAULT 0,
    inward_reverse_charge_sgst numeric(15,2) DEFAULT 0,
    inward_reverse_charge_cess numeric(15,2) DEFAULT 0,
    non_gst_outward numeric(15,2) DEFAULT 0,
    interstate_unreg_taxable numeric(15,2) DEFAULT 0,
    interstate_unreg_igst numeric(15,2) DEFAULT 0,
    interstate_comp_taxable numeric(15,2) DEFAULT 0,
    interstate_comp_igst numeric(15,2) DEFAULT 0,
    interstate_uin_taxable numeric(15,2) DEFAULT 0,
    interstate_uin_igst numeric(15,2) DEFAULT 0,
    itc_import_goods_igst numeric(15,2) DEFAULT 0,
    itc_import_goods_cgst numeric(15,2) DEFAULT 0,
    itc_import_goods_sgst numeric(15,2) DEFAULT 0,
    itc_import_goods_cess numeric(15,2) DEFAULT 0,
    itc_import_services_igst numeric(15,2) DEFAULT 0,
    itc_import_services_cgst numeric(15,2) DEFAULT 0,
    itc_import_services_sgst numeric(15,2) DEFAULT 0,
    itc_import_services_cess numeric(15,2) DEFAULT 0,
    itc_reverse_charge_igst numeric(15,2) DEFAULT 0,
    itc_reverse_charge_cgst numeric(15,2) DEFAULT 0,
    itc_reverse_charge_sgst numeric(15,2) DEFAULT 0,
    itc_reverse_charge_cess numeric(15,2) DEFAULT 0,
    itc_isd_igst numeric(15,2) DEFAULT 0,
    itc_isd_cgst numeric(15,2) DEFAULT 0,
    itc_isd_sgst numeric(15,2) DEFAULT 0,
    itc_isd_cess numeric(15,2) DEFAULT 0,
    itc_other_igst numeric(15,2) DEFAULT 0,
    itc_other_cgst numeric(15,2) DEFAULT 0,
    itc_other_sgst numeric(15,2) DEFAULT 0,
    itc_other_cess numeric(15,2) DEFAULT 0,
    itc_igst numeric(15,2) DEFAULT 0,
    itc_cgst numeric(15,2) DEFAULT 0,
    itc_sgst numeric(15,2) DEFAULT 0,
    itc_cess numeric(15,2) DEFAULT 0,
    itc_reversed_igst numeric(15,2) DEFAULT 0,
    itc_reversed_cgst numeric(15,2) DEFAULT 0,
    itc_reversed_sgst numeric(15,2) DEFAULT 0,
    itc_reversed_cess numeric(15,2) DEFAULT 0,
    itc_reversed_other_igst numeric(15,2) DEFAULT 0,
    itc_reversed_other_cgst numeric(15,2) DEFAULT 0,
    itc_reversed_other_sgst numeric(15,2) DEFAULT 0,
    itc_reversed_other_cess numeric(15,2) DEFAULT 0,
    itc_net_igst numeric(15,2) DEFAULT 0,
    itc_net_cgst numeric(15,2) DEFAULT 0,
    itc_net_sgst numeric(15,2) DEFAULT 0,
    itc_net_cess numeric(15,2) DEFAULT 0,
    itc_ineligible_igst numeric(15,2) DEFAULT 0,
    itc_ineligible_cgst numeric(15,2) DEFAULT 0,
    itc_ineligible_sgst numeric(15,2) DEFAULT 0,
    itc_ineligible_cess numeric(15,2) DEFAULT 0,
    exempt_inter numeric(15,2) DEFAULT 0,
    exempt_intra numeric(15,2) DEFAULT 0,
    nil_inter numeric(15,2) DEFAULT 0,
    nil_intra numeric(15,2) DEFAULT 0,
    non_gst_inter numeric(15,2) DEFAULT 0,
    non_gst_intra numeric(15,2) DEFAULT 0,
    interest_igst numeric(15,2) DEFAULT 0,
    interest_cgst numeric(15,2) DEFAULT 0,
    interest_sgst numeric(15,2) DEFAULT 0,
    interest_cess numeric(15,2) DEFAULT 0,
    late_fee_cgst numeric(15,2) DEFAULT 0,
    late_fee_sgst numeric(15,2) DEFAULT 0,
    tax_payable_igst numeric(15,2) DEFAULT 0,
    tax_payable_cgst numeric(15,2) DEFAULT 0,
    tax_payable_sgst numeric(15,2) DEFAULT 0,
    tax_payable_cess numeric(15,2) DEFAULT 0,
    tax_paid_cash_igst numeric(15,2) DEFAULT 0,
    tax_paid_cash_cgst numeric(15,2) DEFAULT 0,
    tax_paid_cash_sgst numeric(15,2) DEFAULT 0,
    tax_paid_cash_cess numeric(15,2) DEFAULT 0,
    tax_paid_itc_igst numeric(15,2) DEFAULT 0,
    tax_paid_itc_cgst numeric(15,2) DEFAULT 0,
    tax_paid_itc_sgst numeric(15,2) DEFAULT 0,
    tax_paid_itc_cess numeric(15,2) DEFAULT 0,
    tax_payable_rcm_igst numeric(15,2) DEFAULT 0,
    tax_payable_rcm_cgst numeric(15,2) DEFAULT 0,
    tax_payable_rcm_sgst numeric(15,2) DEFAULT 0,
    tax_payable_rcm_cess numeric(15,2) DEFAULT 0,
    tax_paid_cash_rcm_igst numeric(15,2) DEFAULT 0,
    tax_paid_cash_rcm_cgst numeric(15,2) DEFAULT 0,
    tax_paid_cash_rcm_sgst numeric(15,2) DEFAULT 0,
    tax_paid_cash_rcm_cess numeric(15,2) DEFAULT 0,
    interest numeric(15,2) DEFAULT 0,
    late_fee numeric(15,2) DEFAULT 0,
    filing_status character varying(20) DEFAULT 'Not Filed'::character varying,
    filing_date date,
    arn character varying(50),
    gstin character varying(15),
    legal_name character varying(255),
    trade_name character varying(255),
    is_frozen boolean DEFAULT false,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    eco_taxable_value_i numeric(15,2) DEFAULT 0,
    eco_igst_i numeric(15,2) DEFAULT 0,
    eco_cgst_i numeric(15,2) DEFAULT 0,
    eco_sgst_i numeric(15,2) DEFAULT 0,
    eco_cess_i numeric(15,2) DEFAULT 0,
    eco_taxable_value_ii numeric(15,2) DEFAULT 0,
    eco_igst_ii numeric(15,2) DEFAULT 0,
    eco_cgst_ii numeric(15,2) DEFAULT 0,
    eco_sgst_ii numeric(15,2) DEFAULT 0,
    eco_cess_ii numeric(15,2) DEFAULT 0,
    outward_nil_rated_value numeric(15,2) DEFAULT 0,
    outward_nil_rated_igst numeric(15,2) DEFAULT 0,
    outward_nil_rated_cgst numeric(15,2) DEFAULT 0,
    outward_nil_rated_sgst numeric(15,2) DEFAULT 0,
    outward_nil_rated_cess numeric(15,2) DEFAULT 0,
    itc_ineligible_other_igst numeric(15,2) DEFAULT 0,
    itc_ineligible_other_cgst numeric(15,2) DEFAULT 0,
    itc_ineligible_other_sgst numeric(15,2) DEFAULT 0,
    itc_ineligible_other_cess numeric(15,2) DEFAULT 0,
    gstin_id integer
);


--
-- Name: gstr3b_data_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.gstr3b_data_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: gstr3b_data_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.gstr3b_data_id_seq OWNED BY public.gstr3b_data.id;


--
-- Name: ims_action_approval_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ims_action_approval_requests (
    id integer NOT NULL,
    client_id integer NOT NULL,
    financial_year_id integer NOT NULL,
    action_status character varying(32) NOT NULL,
    record_ids integer[] DEFAULT '{}'::integer[] NOT NULL,
    request_notes text,
    requested_by integer,
    requested_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    approval_status character varying(16) DEFAULT 'PENDING'::character varying NOT NULL,
    reviewed_by integer,
    reviewed_at timestamp without time zone,
    reviewer_notes text,
    applied_count integer DEFAULT 0 NOT NULL,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: ims_action_approval_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.ims_action_approval_requests_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ims_action_approval_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.ims_action_approval_requests_id_seq OWNED BY public.ims_action_approval_requests.id;


--
-- Name: ims_action_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ims_action_history (
    id integer NOT NULL,
    client_id integer NOT NULL,
    financial_year_id integer,
    gstr2b_id integer NOT NULL,
    previous_action_status character varying(32),
    new_action_status character varying(32) NOT NULL,
    action_source character varying(32) DEFAULT 'manual'::character varying,
    notes text,
    acted_by integer,
    acted_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    context jsonb,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: ims_action_history_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.ims_action_history_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ims_action_history_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.ims_action_history_id_seq OWNED BY public.ims_action_history.id;


--
-- Name: ims_actions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ims_actions (
    id integer NOT NULL,
    client_id integer NOT NULL,
    financial_year_id integer NOT NULL,
    gstr2b_id integer NOT NULL,
    action_status character varying(32) NOT NULL,
    action_source character varying(32) DEFAULT 'manual'::character varying,
    notes text,
    acted_by integer,
    acted_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: ims_actions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.ims_actions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ims_actions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.ims_actions_id_seq OWNED BY public.ims_actions.id;


--
-- Name: income_tax_epay_applicable_acts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.income_tax_epay_applicable_acts (
    id bigint NOT NULL,
    user_id integer NOT NULL,
    entity_id text NOT NULL,
    company_id text,
    workflow_type text DEFAULT 'deductor'::text NOT NULL,
    applicable_act_key text NOT NULL,
    applicable_act_label text NOT NULL,
    portal_order integer,
    fetched_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: income_tax_epay_applicable_acts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.income_tax_epay_applicable_acts_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: income_tax_epay_applicable_acts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.income_tax_epay_applicable_acts_id_seq OWNED BY public.income_tax_epay_applicable_acts.id;


--
-- Name: income_tax_epay_tax_rows; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.income_tax_epay_tax_rows (
    id bigint NOT NULL,
    user_id integer NOT NULL,
    entity_id text NOT NULL,
    workflow_type text DEFAULT 'deductor'::text NOT NULL,
    tab_key text NOT NULL,
    row_key text NOT NULL,
    crn text,
    payment_type text,
    tax_year text,
    amount_text text,
    mode text,
    status text,
    created_on_text text,
    valid_till_text text,
    saved_on_date date,
    source_url text,
    source_captured_at timestamp with time zone,
    portal_row jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    row_uid text,
    row_hash text,
    applicable_act_key text,
    applicable_act_label text,
    tab_type text,
    assessment_year text,
    type_of_payment text,
    amount_value text,
    saved_on_text text,
    cin text,
    bank_reference_number text,
    payment_date_time_text text,
    file_id text,
    original_file_name text,
    stored_file_name text,
    mime_type text,
    file_size bigint,
    storage_key text,
    download_status text,
    downloaded_at timestamp with time zone,
    portal_row_index integer,
    portal_page_number integer,
    last_seen_at timestamp with time zone
);


--
-- Name: income_tax_epay_tax_rows_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.income_tax_epay_tax_rows_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: income_tax_epay_tax_rows_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.income_tax_epay_tax_rows_id_seq OWNED BY public.income_tax_epay_tax_rows.id;


--
-- Name: income_tax_filed_form_details; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.income_tax_filed_form_details (
    id bigint NOT NULL,
    user_id integer NOT NULL,
    entity_id text NOT NULL,
    workflow_type text DEFAULT 'deductor'::text NOT NULL,
    filed_form_id bigint NOT NULL,
    applicable_form_act_key text,
    form_type text,
    form_name text,
    assessment_year text,
    assessment_year_display text,
    filing_type text,
    latest_status text,
    latest_status_date text,
    acknowledgement_no text,
    filing_date text,
    filed_by text,
    document_type text,
    available_documents_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    status_history_json jsonb DEFAULT '[]'::jsonb NOT NULL,
    file_id text,
    original_file_name text,
    stored_file_name text,
    mime_type text,
    file_size bigint,
    storage_key text,
    downloaded_at timestamp with time zone,
    download_status text,
    portal_card_index integer,
    row_uid text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: income_tax_filed_form_details_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.income_tax_filed_form_details_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: income_tax_filed_form_details_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.income_tax_filed_form_details_id_seq OWNED BY public.income_tax_filed_form_details.id;


--
-- Name: income_tax_filed_forms; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.income_tax_filed_forms (
    id bigint NOT NULL,
    user_id integer NOT NULL,
    entity_id text NOT NULL,
    workflow_type text DEFAULT 'deductor'::text NOT NULL,
    applicable_form_act_key text NOT NULL,
    applicable_form_act_label text NOT NULL,
    form_type text,
    form_name text,
    statement_description text,
    filings_till_date text,
    recently_filed_assessment_years_json jsonb DEFAULT '[]'::jsonb CONSTRAINT income_tax_filed_forms_recently_filed_assessment_years_not_null NOT NULL,
    has_view_all boolean DEFAULT false NOT NULL,
    portal_card_index integer,
    portal_page_number integer,
    row_uid text NOT NULL,
    last_synced_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: income_tax_filed_forms_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.income_tax_filed_forms_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: income_tax_filed_forms_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.income_tax_filed_forms_id_seq OWNED BY public.income_tax_filed_forms.id;


--
-- Name: income_tax_form26as_options; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.income_tax_form26as_options (
    id bigint NOT NULL,
    user_id integer NOT NULL,
    entity_id text NOT NULL,
    company_id text,
    workflow_type text DEFAULT 'deductor'::text NOT NULL,
    assessment_years jsonb DEFAULT '[]'::jsonb NOT NULL,
    view_types jsonb DEFAULT '[]'::jsonb NOT NULL,
    fetched_at timestamp with time zone,
    source text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: income_tax_form26as_options_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.income_tax_form26as_options_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: income_tax_form26as_options_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.income_tax_form26as_options_id_seq OWNED BY public.income_tax_form26as_options.id;


--
-- Name: income_tax_saved_files; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.income_tax_saved_files (
    id bigint NOT NULL,
    user_id integer NOT NULL,
    entity_id text NOT NULL,
    workflow_type text DEFAULT 'deductor'::text NOT NULL,
    file_id text NOT NULL,
    category text,
    source text,
    assessment_year text,
    financial_year text,
    document_kind text,
    document_type text,
    view_as text,
    file_name text,
    original_file_name text,
    stored_file_name text,
    storage_path text,
    mime_type text,
    file_size bigint,
    downloaded_at timestamp with time zone,
    portal_user_id_masked text,
    company_id text,
    metadata jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    source_module text,
    assessment_year_display text,
    filing_type text,
    latest_status text,
    latest_status_date text,
    acknowledgement_no text,
    filing_date text,
    itr_type text,
    filed_by text,
    filing_section text,
    download_status text,
    storage_key text,
    status_history_json jsonb,
    portal_card_index integer,
    is_latest_for_year boolean DEFAULT false NOT NULL,
    return_record_uid text
);


--
-- Name: income_tax_saved_files_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.income_tax_saved_files_id_seq
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: income_tax_saved_files_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.income_tax_saved_files_id_seq OWNED BY public.income_tax_saved_files.id;


--
-- Name: kyc_contacts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.kyc_contacts (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    entity_id integer NOT NULL,
    contact_type character varying(40) NOT NULL,
    linked_party_id integer,
    linked_user_id integer,
    name character varying(255) NOT NULL,
    designation character varying(255),
    department character varying(255),
    mobile character varying(40),
    email character varying(255),
    is_active boolean NOT NULL,
    remarks text,
    extra_details json NOT NULL,
    created_by integer,
    updated_by integer,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: kyc_contacts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.kyc_contacts_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: kyc_contacts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.kyc_contacts_id_seq OWNED BY public.kyc_contacts.id;


--
-- Name: kyc_parties; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.kyc_parties (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    entity_id integer NOT NULL,
    party_type character varying(20) NOT NULL,
    legal_name character varying(255) NOT NULL,
    trade_name character varying(255),
    gstin character varying(20),
    pan character varying(15),
    tan character varying(15),
    state character varying(100),
    address text,
    email character varying(255),
    mobile character varying(40),
    contact_person character varying(255),
    msme_status character varying(80),
    tds_applicable boolean NOT NULL,
    gst_status character varying(80),
    bank_name character varying(255),
    bank_account_number character varying(80),
    bank_ifsc character varying(20),
    payment_terms character varying(120),
    credit_terms character varying(120),
    source character varying(60) NOT NULL,
    source_reference character varying(255),
    last_transaction_date date,
    reviewed_at timestamp with time zone,
    is_active boolean NOT NULL,
    remarks text,
    attachments json NOT NULL,
    extra_details json NOT NULL,
    created_by integer,
    updated_by integer,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    is_non_party boolean DEFAULT false NOT NULL,
    is_non_gst boolean DEFAULT false NOT NULL
);


--
-- Name: kyc_parties_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.kyc_parties_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: kyc_parties_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.kyc_parties_id_seq OWNED BY public.kyc_parties.id;


--
-- Name: kyc_registrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.kyc_registrations (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    entity_id integer NOT NULL,
    registration_type character varying(60) NOT NULL,
    display_name character varying(255),
    registration_number character varying(120),
    issuing_authority character varying(255),
    login_id character varying(255),
    effective_date date,
    expiry_date date,
    is_active boolean NOT NULL,
    remarks text,
    attachments json NOT NULL,
    extra_details json NOT NULL,
    source character varying(40) NOT NULL,
    created_by integer,
    updated_by integer,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: kyc_registrations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.kyc_registrations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: kyc_registrations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.kyc_registrations_id_seq OWNED BY public.kyc_registrations.id;


--
-- Name: ledger_master; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.ledger_master (
    id integer NOT NULL,
    company_id integer NOT NULL,
    tally_guid character varying(255),
    name character varying(500) NOT NULL,
    parent character varying(500),
    primary_group character varying(255),
    is_revenue boolean,
    opening_balance numeric(18,2),
    closing_balance numeric(18,2),
    gstin character varying(20),
    address text,
    state character varying(100),
    pincode character varying(32),
    pan character varying(15),
    contact character varying(255),
    email character varying(255),
    extra json,
    last_synced_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: ledger_master_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.ledger_master_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: ledger_master_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.ledger_master_id_seq OWNED BY public.ledger_master.id;


--
-- Name: liability_ledger; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.liability_ledger (
    id integer NOT NULL,
    client_id integer NOT NULL,
    financial_year_id integer NOT NULL,
    upload_id integer,
    gstin character varying(15),
    tax_period character varying(20),
    gstr3b_igst numeric(15,2) DEFAULT 0,
    gstr3b_cgst numeric(15,2) DEFAULT 0,
    gstr3b_sgst numeric(15,2) DEFAULT 0,
    gstr3b_cess numeric(15,2) DEFAULT 0,
    gstr2b_igst numeric(15,2) DEFAULT 0,
    gstr2b_cgst numeric(15,2) DEFAULT 0,
    gstr2b_sgst numeric(15,2) DEFAULT 0,
    gstr2b_cess numeric(15,2) DEFAULT 0,
    diff_igst numeric(15,2) DEFAULT 0,
    diff_cgst numeric(15,2) DEFAULT 0,
    diff_sgst numeric(15,2) DEFAULT 0,
    diff_cess numeric(15,2) DEFAULT 0,
    cumulative_igst numeric(15,2) DEFAULT 0,
    cumulative_cgst numeric(15,2) DEFAULT 0,
    cumulative_sgst numeric(15,2) DEFAULT 0,
    cumulative_cess numeric(15,2) DEFAULT 0,
    percent_igst numeric(10,2) DEFAULT 0,
    percent_cgst numeric(10,2) DEFAULT 0,
    percent_sgst numeric(10,2) DEFAULT 0,
    percent_cess numeric(10,2) DEFAULT 0,
    is_frozen boolean DEFAULT false,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: liability_ledger_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.liability_ledger_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: liability_ledger_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.liability_ledger_id_seq OWNED BY public.liability_ledger.id;


--
-- Name: license_activity_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.license_activity_logs (
    id integer NOT NULL,
    license_id integer NOT NULL,
    action character varying(80) NOT NULL,
    message text,
    actor character varying(255) NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: license_activity_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.license_activity_logs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: license_activity_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.license_activity_logs_id_seq OWNED BY public.license_activity_logs.id;


--
-- Name: license_allowed_access; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.license_allowed_access (
    id integer NOT NULL,
    license_id integer NOT NULL,
    allowed_access json NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: license_allowed_access_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.license_allowed_access_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: license_allowed_access_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.license_allowed_access_id_seq OWNED BY public.license_allowed_access.id;


--
-- Name: license_user_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.license_user_links (
    id integer NOT NULL,
    license_id integer NOT NULL,
    user_id integer NOT NULL,
    role character varying(40) NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: license_user_links_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.license_user_links_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: license_user_links_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.license_user_links_id_seq OWNED BY public.license_user_links.id;


--
-- Name: licenses; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.licenses (
    id integer NOT NULL,
    license_key character varying(120) NOT NULL,
    user_id integer NOT NULL,
    workspace_id integer NOT NULL,
    status character varying(40) NOT NULL,
    max_collaborators integer NOT NULL,
    allowed_features json NOT NULL,
    issued_at timestamp with time zone NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    created_by character varying(255) NOT NULL,
    updated_by character varying(255),
    initial_password_changed boolean NOT NULL,
    notes text,
    is_active boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    license_name character varying(255),
    plan_name character varying(255),
    plan_type character varying(120),
    owner_role character varying(40) DEFAULT 'business_owner'::character varying,
    start_date timestamp with time zone,
    renewal_date timestamp with time zone,
    permission_version integer DEFAULT 1
);


--
-- Name: licenses_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.licenses_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: licenses_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.licenses_id_seq OWNED BY public.licenses.id;


--
-- Name: lower_no_deduction; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.lower_no_deduction (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    deductee_id integer NOT NULL,
    pan character varying(16) NOT NULL,
    financial_year character varying(16) NOT NULL,
    certificate_number character varying(128) NOT NULL,
    validation_status character varying(32) NOT NULL,
    validity_status character varying(32) NOT NULL,
    remarks text NOT NULL,
    created_by character varying(120) NOT NULL,
    updated_by character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: lower_no_deduction_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.lower_no_deduction_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: lower_no_deduction_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.lower_no_deduction_id_seq OWNED BY public.lower_no_deduction.id;


--
-- Name: mapping_rules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mapping_rules (
    id integer NOT NULL,
    template_id integer NOT NULL,
    source_type character varying(30) NOT NULL,
    source_value character varying(500) NOT NULL,
    source_pattern character varying(500),
    target_statement character varying(30) NOT NULL,
    target_note_ref character varying(10) NOT NULL,
    target_label character varying(500),
    split_percentage integer,
    split_target_note_ref character varying(10),
    sign integer,
    priority integer,
    is_active boolean,
    notes text
);


--
-- Name: mapping_rules_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.mapping_rules_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: mapping_rules_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.mapping_rules_id_seq OWNED BY public.mapping_rules.id;


--
-- Name: mapping_templates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.mapping_templates (
    id integer NOT NULL,
    company_id integer,
    name character varying(255) NOT NULL,
    description text,
    standard character varying(30),
    is_system boolean,
    is_active boolean,
    industry character varying(100),
    created_by character varying(100),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: mapping_templates_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.mapping_templates_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: mapping_templates_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.mapping_templates_id_seq OWNED BY public.mapping_templates.id;


--
-- Name: master_admin_otps; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.master_admin_otps (
    id integer NOT NULL,
    email character varying(255) NOT NULL,
    otp_hash character varying(128) NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    consumed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: master_admin_otps_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.master_admin_otps_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: master_admin_otps_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.master_admin_otps_id_seq OWNED BY public.master_admin_otps.id;


--
-- Name: master_admin_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.master_admin_sessions (
    id integer NOT NULL,
    user_id integer NOT NULL,
    token_hash character varying(128) NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: master_admin_sessions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.master_admin_sessions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: master_admin_sessions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.master_admin_sessions_id_seq OWNED BY public.master_admin_sessions.id;


--
-- Name: metalco_mis_category; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.metalco_mis_category (
    id integer NOT NULL,
    company_id integer NOT NULL,
    statement_type character varying(40) NOT NULL,
    main_category character varying(255) NOT NULL,
    sub_category character varying(255) NOT NULL,
    is_active boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: metalco_mis_category_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.metalco_mis_category_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: metalco_mis_category_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.metalco_mis_category_id_seq OWNED BY public.metalco_mis_category.id;


--
-- Name: metalco_mis_cost_centre; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.metalco_mis_cost_centre (
    id integer NOT NULL,
    company_id integer NOT NULL,
    name character varying(500) NOT NULL,
    parent character varying(500),
    category character varying(255),
    source_kind character varying(40) NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: metalco_mis_cost_centre_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.metalco_mis_cost_centre_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: metalco_mis_cost_centre_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.metalco_mis_cost_centre_id_seq OWNED BY public.metalco_mis_cost_centre.id;


--
-- Name: metalco_mis_cost_centre_mapping; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.metalco_mis_cost_centre_mapping (
    id integer NOT NULL,
    company_id integer NOT NULL,
    cost_centre_name character varying(500) NOT NULL,
    identifier character varying(160) NOT NULL,
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: metalco_mis_cost_centre_mapping_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.metalco_mis_cost_centre_mapping_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: metalco_mis_cost_centre_mapping_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.metalco_mis_cost_centre_mapping_id_seq OWNED BY public.metalco_mis_cost_centre_mapping.id;


--
-- Name: metalco_mis_ledger; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.metalco_mis_ledger (
    id integer NOT NULL,
    company_id integer NOT NULL,
    name character varying(500) NOT NULL,
    parent character varying(500),
    primary_group character varying(255),
    is_revenue boolean NOT NULL,
    opening_balance numeric(18,2) NOT NULL,
    closing_balance numeric(18,2) NOT NULL,
    source_kind character varying(40) NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: metalco_mis_ledger_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.metalco_mis_ledger_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: metalco_mis_ledger_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.metalco_mis_ledger_id_seq OWNED BY public.metalco_mis_ledger.id;


--
-- Name: metalco_mis_ledger_mapping; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.metalco_mis_ledger_mapping (
    id integer NOT NULL,
    company_id integer NOT NULL,
    ledger_name character varying(500) NOT NULL,
    identifier character varying(160) NOT NULL,
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: metalco_mis_ledger_mapping_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.metalco_mis_ledger_mapping_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: metalco_mis_ledger_mapping_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.metalco_mis_ledger_mapping_id_seq OWNED BY public.metalco_mis_ledger_mapping.id;


--
-- Name: metalco_mis_structure_item; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.metalco_mis_structure_item (
    id integer NOT NULL,
    company_id integer NOT NULL,
    statement_type character varying(40) NOT NULL,
    main_category character varying(255) NOT NULL,
    sub_category character varying(255) NOT NULL,
    identifier character varying(160) NOT NULL,
    display_order integer NOT NULL,
    is_active boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: metalco_mis_structure_item_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.metalco_mis_structure_item_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: metalco_mis_structure_item_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.metalco_mis_structure_item_id_seq OWNED BY public.metalco_mis_structure_item.id;


--
-- Name: metalco_mis_transaction; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.metalco_mis_transaction (
    id integer NOT NULL,
    company_id integer NOT NULL,
    source_voucher_id integer,
    source_line_id integer,
    voucher_date date NOT NULL,
    voucher_ref character varying(255),
    voucher_type character varying(255),
    ledger_name character varying(500) NOT NULL,
    ledger_group character varying(500),
    dr_amount numeric(18,2) NOT NULL,
    cr_amount numeric(18,2) NOT NULL,
    party_name character varying(500),
    narration text,
    cost_centre character varying(255),
    branch_name character varying(255),
    source_kind character varying(40) NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: metalco_mis_transaction_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.metalco_mis_transaction_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: metalco_mis_transaction_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.metalco_mis_transaction_id_seq OWNED BY public.metalco_mis_transaction.id;


--
-- Name: metalco_mis_voucher_type; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.metalco_mis_voucher_type (
    id integer NOT NULL,
    company_id integer NOT NULL,
    name character varying(255) NOT NULL,
    parent character varying(255),
    numbering_method character varying(100),
    is_active boolean NOT NULL,
    source_kind character varying(40) NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: metalco_mis_voucher_type_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.metalco_mis_voucher_type_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: metalco_mis_voucher_type_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.metalco_mis_voucher_type_id_seq OWNED BY public.metalco_mis_voucher_type.id;


--
-- Name: metalco_mis_voucher_type_mapping; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.metalco_mis_voucher_type_mapping (
    id integer NOT NULL,
    company_id integer NOT NULL,
    voucher_type_name character varying(255) NOT NULL,
    identifier character varying(160) NOT NULL,
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: metalco_mis_voucher_type_mapping_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.metalco_mis_voucher_type_mapping_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: metalco_mis_voucher_type_mapping_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.metalco_mis_voucher_type_mapping_id_seq OWNED BY public.metalco_mis_voucher_type_mapping.id;


--
-- Name: otp_codes; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.otp_codes (
    id integer NOT NULL,
    user_id integer,
    email character varying(255) NOT NULL,
    otp character varying(6) NOT NULL,
    purpose character varying(50) DEFAULT 'password_reset'::character varying,
    expires_at timestamp without time zone NOT NULL,
    is_used boolean DEFAULT false,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: otp_codes_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.otp_codes_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: otp_codes_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.otp_codes_id_seq OWNED BY public.otp_codes.id;


--
-- Name: payroll_approval_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_approval_requests (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    employee_id integer,
    employee_code character varying(120),
    employee_name character varying(255),
    operation_key character varying(160),
    payroll_month character varying(7),
    operation_date date,
    amount numeric(14,2),
    status character varying(50) DEFAULT 'draft'::character varying NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by integer,
    updated_by integer,
    deleted_at timestamp with time zone
);


--
-- Name: payroll_approval_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_approval_requests_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_approval_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_approval_requests_id_seq OWNED BY public.payroll_approval_requests.id;


--
-- Name: payroll_attendance_import_batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_attendance_import_batches (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    batch_name character varying(255),
    payroll_month character varying(7),
    upload_file_name character varying(255),
    total_rows integer DEFAULT 0 NOT NULL,
    valid_rows integer DEFAULT 0 NOT NULL,
    error_rows integer DEFAULT 0 NOT NULL,
    status character varying(50) DEFAULT 'draft'::character varying NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by integer,
    updated_by integer,
    deleted_at timestamp with time zone
);


--
-- Name: payroll_attendance_import_batches_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_attendance_import_batches_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_attendance_import_batches_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_attendance_import_batches_id_seq OWNED BY public.payroll_attendance_import_batches.id;


--
-- Name: payroll_attendance_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_attendance_records (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    employee_id integer,
    employee_code character varying(120),
    employee_name character varying(255),
    operation_key character varying(160),
    payroll_month character varying(7),
    operation_date date,
    amount numeric(14,2),
    status character varying(50) DEFAULT 'draft'::character varying NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by integer,
    updated_by integer,
    deleted_at timestamp with time zone,
    department_id integer,
    shift_id integer,
    attendance_date date,
    check_in_time character varying(40),
    check_out_time character varying(40),
    work_hours character varying(20),
    ot_hours character varying(20),
    late_by_minutes integer DEFAULT 0 NOT NULL,
    early_exit_minutes integer DEFAULT 0 NOT NULL,
    location_name text,
    latitude numeric(12,8),
    longitude numeric(12,8),
    attendance_status character varying(50),
    activity_status character varying(50),
    final_attendance_status character varying(50)
);


--
-- Name: payroll_attendance_records_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_attendance_records_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_attendance_records_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_attendance_records_id_seq OWNED BY public.payroll_attendance_records.id;


--
-- Name: payroll_comp_off_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_comp_off_requests (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    employee_id integer,
    employee_code character varying(120),
    employee_name character varying(255),
    operation_key character varying(160),
    payroll_month character varying(7),
    operation_date date,
    amount numeric(14,2),
    status character varying(50) DEFAULT 'draft'::character varying NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by integer,
    updated_by integer,
    deleted_at timestamp with time zone
);


--
-- Name: payroll_comp_off_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_comp_off_requests_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_comp_off_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_comp_off_requests_id_seq OWNED BY public.payroll_comp_off_requests.id;


--
-- Name: payroll_company_details; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_company_details (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    company_name character varying(255),
    payroll_display_name character varying(255),
    legal_name character varying(255),
    company_code character varying(80),
    company_type character varying(80),
    date_of_incorporation date,
    payroll_start_month character varying(7),
    address_line_1 character varying(255),
    address_line_2 character varying(255),
    city character varying(120),
    state character varying(120),
    country character varying(120),
    pin_code character varying(12),
    contact_person character varying(255),
    contact_email character varying(255),
    contact_mobile character varying(20),
    alternate_email character varying(255),
    website character varying(255),
    pan character varying(20),
    tan character varying(20),
    gstin character varying(20),
    cin_or_llpin character varying(50),
    pf_establishment_code character varying(80),
    esic_employer_code character varying(80),
    professional_tax_registration_number character varying(80),
    labour_welfare_fund_registration_number character varying(80),
    logo_url character varying(500),
    payslip_footer_text text,
    authorized_signatory_name character varying(255),
    authorized_signatory_designation character varying(255),
    setup_status character varying(20) DEFAULT 'draft'::character varying NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by integer,
    updated_by integer
);


--
-- Name: payroll_company_details_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_company_details_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_company_details_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_company_details_id_seq OWNED BY public.payroll_company_details.id;


--
-- Name: payroll_employee_loans_advances; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_employee_loans_advances (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    employee_id integer,
    employee_code character varying(120),
    employee_name character varying(255),
    operation_key character varying(160),
    payroll_month character varying(7),
    operation_date date,
    amount numeric(14,2),
    status character varying(50) DEFAULT 'draft'::character varying NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by integer,
    updated_by integer,
    deleted_at timestamp with time zone
);


--
-- Name: payroll_employee_loans_advances_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_employee_loans_advances_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_employee_loans_advances_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_employee_loans_advances_id_seq OWNED BY public.payroll_employee_loans_advances.id;


--
-- Name: payroll_employee_salary_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_employee_salary_assignments (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    employee_id integer NOT NULL,
    employee_code character varying(120),
    employee_name character varying(255),
    department_id integer,
    department_name character varying(255),
    designation_id integer,
    designation_name character varying(255),
    salary_structure_id integer,
    salary_structure_name character varying(255),
    fixed_monthly_salary numeric(14,2) DEFAULT 0 CONSTRAINT payroll_employee_salary_assignmen_fixed_monthly_salary_not_null NOT NULL,
    annual_ctc numeric(14,2) DEFAULT 0 NOT NULL,
    pf_applicable boolean DEFAULT false NOT NULL,
    existing_pf_member boolean DEFAULT false NOT NULL,
    pf_deduct_on character varying(80) DEFAULT 'wage_ceiling'::character varying NOT NULL,
    esi_applicable boolean DEFAULT false NOT NULL,
    disabled_employee boolean DEFAULT false NOT NULL,
    pt_applicable boolean DEFAULT false NOT NULL,
    work_state character varying(120),
    tds_applicable boolean DEFAULT false NOT NULL,
    tax_regime character varying(20) DEFAULT 'new'::character varying NOT NULL,
    pan_available boolean DEFAULT true NOT NULL,
    ot_applicable boolean DEFAULT false NOT NULL,
    payroll_start_month character varying(7) CONSTRAINT payroll_employee_salary_assignment_payroll_start_month_not_null NOT NULL,
    effective_from character varying(7) NOT NULL,
    effective_to character varying(7),
    status character varying(50) DEFAULT 'active'::character varying NOT NULL,
    created_by integer,
    updated_by integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    deleted_at timestamp with time zone
);


--
-- Name: payroll_employee_salary_assignments_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_employee_salary_assignments_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_employee_salary_assignments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_employee_salary_assignments_id_seq OWNED BY public.payroll_employee_salary_assignments.id;


--
-- Name: payroll_leave_applications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_leave_applications (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    employee_id integer,
    employee_code character varying(120),
    employee_name character varying(255),
    operation_key character varying(160),
    payroll_month character varying(7),
    operation_date date,
    amount numeric(14,2),
    status character varying(50) DEFAULT 'draft'::character varying NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by integer,
    updated_by integer,
    deleted_at timestamp with time zone
);


--
-- Name: payroll_leave_applications_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_leave_applications_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_leave_applications_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_leave_applications_id_seq OWNED BY public.payroll_leave_applications.id;


--
-- Name: payroll_leave_balances; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_leave_balances (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    employee_id integer,
    employee_code character varying(120),
    employee_name character varying(255),
    leave_type_id integer,
    leave_type_code character varying(120),
    leave_type_name character varying(255),
    balance_year integer NOT NULL,
    opening_balance numeric(8,2) DEFAULT 0 NOT NULL,
    accrued_leave numeric(8,2) DEFAULT 0 NOT NULL,
    used_leave numeric(8,2) DEFAULT 0 NOT NULL,
    pending_leave numeric(8,2) DEFAULT 0 NOT NULL,
    available_balance numeric(8,2) DEFAULT 0 NOT NULL,
    lop_days numeric(8,2) DEFAULT 0 NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by integer,
    updated_by integer
);


--
-- Name: payroll_leave_balances_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_leave_balances_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_leave_balances_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_leave_balances_id_seq OWNED BY public.payroll_leave_balances.id;


--
-- Name: payroll_leave_ledger; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_leave_ledger (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    employee_id integer,
    employee_code character varying(120),
    employee_name character varying(255),
    leave_type_id integer,
    leave_type_code character varying(120),
    leave_type_name character varying(255),
    transaction_date date DEFAULT CURRENT_DATE NOT NULL,
    transaction_type character varying(80) NOT NULL,
    credit numeric(8,2) DEFAULT 0 NOT NULL,
    debit numeric(8,2) DEFAULT 0 NOT NULL,
    balance numeric(8,2) DEFAULT 0 NOT NULL,
    reference_type character varying(80),
    reference_id integer,
    remarks text,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by integer,
    updated_by integer
);


--
-- Name: payroll_leave_ledger_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_leave_ledger_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_leave_ledger_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_leave_ledger_id_seq OWNED BY public.payroll_leave_ledger.id;


--
-- Name: payroll_master_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_master_records (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    master_type character varying(120) NOT NULL,
    record_code character varying(160),
    display_name character varying(255),
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    setup_status character varying(20) DEFAULT 'draft'::character varying NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by integer,
    updated_by integer,
    deleted_at timestamp with time zone
);


--
-- Name: payroll_master_records_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_master_records_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_master_records_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_master_records_id_seq OWNED BY public.payroll_master_records.id;


--
-- Name: payroll_missed_punch_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_missed_punch_requests (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    employee_id integer,
    employee_code character varying(120),
    employee_name character varying(255),
    operation_key character varying(160),
    payroll_month character varying(7),
    operation_date date,
    amount numeric(14,2),
    status character varying(50) DEFAULT 'draft'::character varying NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by integer,
    updated_by integer,
    deleted_at timestamp with time zone
);


--
-- Name: payroll_missed_punch_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_missed_punch_requests_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_missed_punch_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_missed_punch_requests_id_seq OWNED BY public.payroll_missed_punch_requests.id;


--
-- Name: payroll_monthly_processing; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_monthly_processing (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    payroll_month character varying(7) NOT NULL,
    employee_id integer NOT NULL,
    employee_code character varying(120),
    employee_name character varying(255),
    department_id integer,
    department_name character varying(255),
    designation_id integer,
    designation_name character varying(255),
    salary_structure_id integer,
    salary_structure_name character varying(255),
    employee_category character varying(120),
    working_days numeric(8,2) DEFAULT 0 NOT NULL,
    present_days numeric(8,2) DEFAULT 0 NOT NULL,
    leave_days numeric(8,2) DEFAULT 0 NOT NULL,
    lop_days numeric(8,2) DEFAULT 0 NOT NULL,
    ot_hours numeric(10,2) DEFAULT 0 NOT NULL,
    fixed_monthly_salary numeric(14,2) DEFAULT 0 NOT NULL,
    basic numeric(14,2) DEFAULT 0 NOT NULL,
    hra numeric(14,2) DEFAULT 0 NOT NULL,
    conveyance numeric(14,2) DEFAULT 0 NOT NULL,
    special_allowance numeric(14,2) DEFAULT 0 NOT NULL,
    bonus_incentive numeric(14,2) DEFAULT 0 NOT NULL,
    ot_amount numeric(14,2) DEFAULT 0 NOT NULL,
    gross_earnings numeric(14,2) DEFAULT 0 NOT NULL,
    lop_deduction numeric(14,2) DEFAULT 0 NOT NULL,
    pf_employee numeric(14,2) DEFAULT 0 NOT NULL,
    pf_employer numeric(14,2) DEFAULT 0 NOT NULL,
    esi_employee numeric(14,2) DEFAULT 0 NOT NULL,
    esi_employer numeric(14,2) DEFAULT 0 NOT NULL,
    professional_tax numeric(14,2) DEFAULT 0 NOT NULL,
    tds numeric(14,2) DEFAULT 0 NOT NULL,
    advance_deduction numeric(14,2) DEFAULT 0 NOT NULL,
    loan_recovery numeric(14,2) DEFAULT 0 NOT NULL,
    other_deduction numeric(14,2) DEFAULT 0 NOT NULL,
    total_deductions numeric(14,2) DEFAULT 0 NOT NULL,
    net_payable numeric(14,2) DEFAULT 0 NOT NULL,
    payment_status character varying(50) DEFAULT 'pending'::character varying NOT NULL,
    processing_status character varying(50) DEFAULT 'generated'::character varying NOT NULL,
    lop_calculation_basis character varying(50) DEFAULT 'calendar_days'::character varying NOT NULL,
    remarks text,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_by integer,
    updated_by integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    calendar_days numeric(8,2) DEFAULT 0 NOT NULL,
    holiday_days numeric(8,2) DEFAULT 0 NOT NULL,
    week_off_days numeric(8,2) DEFAULT 0 NOT NULL,
    payable_days numeric(8,2) DEFAULT 0 NOT NULL,
    half_day_count numeric(8,2) DEFAULT 0 NOT NULL,
    paid_leave_days numeric(8,2) DEFAULT 0 NOT NULL,
    unpaid_leave_days numeric(8,2) DEFAULT 0 NOT NULL,
    absent_days numeric(8,2) DEFAULT 0 NOT NULL,
    missed_punch_days numeric(8,2) DEFAULT 0 NOT NULL,
    not_recorded_days numeric(8,2) DEFAULT 0 NOT NULL,
    per_day_salary numeric(14,2) DEFAULT 0 NOT NULL,
    gross_salary numeric(14,2) DEFAULT 0 NOT NULL,
    basic_da numeric(14,2) DEFAULT 0 NOT NULL,
    medical_allowance numeric(14,2) DEFAULT 0 NOT NULL,
    travel_allowance numeric(14,2) DEFAULT 0 NOT NULL,
    worked_days numeric(8,2) DEFAULT 0 NOT NULL,
    basic_da_earned numeric(14,2) DEFAULT 0 NOT NULL,
    basic_da_for_pf numeric(14,2) DEFAULT 0 NOT NULL,
    gross_earned numeric(14,2) DEFAULT 0 NOT NULL,
    employee_pf numeric(14,2) DEFAULT 0 NOT NULL,
    employer_pf numeric(14,2) DEFAULT 0 NOT NULL,
    food_other_deduction numeric(14,2) DEFAULT 0 NOT NULL,
    payable_after_deduction numeric(14,2) DEFAULT 0 NOT NULL,
    total_earnings numeric(14,2) DEFAULT 0 NOT NULL
);


--
-- Name: payroll_monthly_processing_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_monthly_processing_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_monthly_processing_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_monthly_processing_id_seq OWNED BY public.payroll_monthly_processing.id;


--
-- Name: payroll_notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_notifications (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    audience character varying(80),
    notification_type character varying(80),
    title character varying(255) NOT NULL,
    message text NOT NULL,
    scheduled_at timestamp with time zone,
    status character varying(50) DEFAULT 'draft'::character varying NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by integer,
    updated_by integer,
    deleted_at timestamp with time zone
);


--
-- Name: payroll_notifications_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_notifications_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_notifications_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_notifications_id_seq OWNED BY public.payroll_notifications.id;


--
-- Name: payroll_payment_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_payment_records (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    payout_batch_id integer,
    payout_line_id integer,
    employee_id integer,
    employee_code character varying(120),
    employee_name character varying(255),
    payroll_month character varying(7),
    payment_mode character varying(80),
    payment_date date,
    payment_reference character varying(160),
    amount numeric(14,2) DEFAULT 0 NOT NULL,
    status character varying(50) DEFAULT 'paid'::character varying NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by integer,
    updated_by integer
);


--
-- Name: payroll_payment_records_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_payment_records_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_payment_records_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_payment_records_id_seq OWNED BY public.payroll_payment_records.id;


--
-- Name: payroll_payout_batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_payout_batches (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    salary_advice_batch_id integer,
    payroll_month character varying(7) NOT NULL,
    status character varying(50) DEFAULT 'draft'::character varying NOT NULL,
    total_employees integer DEFAULT 0 NOT NULL,
    total_net_payable numeric(14,2) DEFAULT 0 NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by integer,
    updated_by integer,
    deleted_at timestamp with time zone
);


--
-- Name: payroll_payout_batches_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_payout_batches_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_payout_batches_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_payout_batches_id_seq OWNED BY public.payroll_payout_batches.id;


--
-- Name: payroll_payout_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_payout_lines (
    id integer NOT NULL,
    payout_batch_id integer NOT NULL,
    entity_id integer NOT NULL,
    salary_advice_line_id integer,
    employee_id integer,
    employee_code character varying(120),
    employee_name character varying(255),
    department character varying(255),
    designation character varying(255),
    net_payable numeric(14,2) DEFAULT 0 NOT NULL,
    payment_mode character varying(80),
    payment_date date,
    payment_reference character varying(160),
    payment_remarks text,
    status character varying(50) DEFAULT 'draft'::character varying NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by integer,
    updated_by integer
);


--
-- Name: payroll_payout_lines_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_payout_lines_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_payout_lines_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_payout_lines_id_seq OWNED BY public.payroll_payout_lines.id;


--
-- Name: payroll_payout_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_payout_settings (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    configuration_name character varying(255),
    payroll_frequency character varying(50),
    effective_from_month character varying(7),
    effective_to_month character varying(7),
    is_default boolean DEFAULT true NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    payroll_cycle_type character varying(50),
    cycle_start_day integer,
    cycle_end_day integer,
    payout_month character varying(50),
    payout_date_type character varying(50),
    fixed_payout_day integer,
    missing_day_handling character varying(50),
    weekend_holiday_adjustment character varying(50),
    holiday_calendar_source character varying(50),
    attendance_cutoff_type character varying(80),
    attendance_cutoff_day integer,
    leave_approval_cutoff_type character varying(80),
    leave_approval_cutoff_day integer,
    reimbursement_cutoff_type character varying(80),
    reimbursement_cutoff_day integer,
    variable_pay_cutoff_type character varying(80),
    variable_pay_cutoff_day integer,
    payroll_approval_deadline_type character varying(80),
    payroll_approval_deadline_day integer,
    auto_release_payslip boolean DEFAULT false NOT NULL,
    payslip_release_timing character varying(80),
    release_days_after_payout integer,
    send_payslip_email_notification boolean DEFAULT false CONSTRAINT payroll_payout_settings_send_payslip_email_notificatio_not_null NOT NULL,
    send_employee_app_notification boolean DEFAULT false NOT NULL,
    allow_salary_hold boolean DEFAULT true NOT NULL,
    allow_payroll_reopen_after_lock boolean DEFAULT false CONSTRAINT payroll_payout_settings_allow_payroll_reopen_after_loc_not_null NOT NULL,
    auto_lock_payroll_after_payout boolean DEFAULT true NOT NULL,
    lock_after_days integer,
    require_approval_before_payout boolean DEFAULT true NOT NULL,
    approval_levels integer,
    enable_payroll_reminders boolean DEFAULT true NOT NULL,
    reminder_days_before_payout text,
    reminder_recipients text,
    reminder_message text,
    setup_status character varying(20) DEFAULT 'draft'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by integer,
    updated_by integer
);


--
-- Name: payroll_payout_settings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_payout_settings_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_payout_settings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_payout_settings_id_seq OWNED BY public.payroll_payout_settings.id;


--
-- Name: payroll_processing_audit_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_processing_audit_logs (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    payroll_month character varying(7),
    monthly_processing_id integer,
    employee_id integer,
    action character varying(120) NOT NULL,
    previous_value jsonb DEFAULT '{}'::jsonb NOT NULL,
    new_value jsonb DEFAULT '{}'::jsonb NOT NULL,
    remarks text,
    created_by integer,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: payroll_processing_audit_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_processing_audit_logs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_processing_audit_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_processing_audit_logs_id_seq OWNED BY public.payroll_processing_audit_logs.id;


--
-- Name: payroll_reimbursements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_reimbursements (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    employee_id integer,
    employee_code character varying(120),
    employee_name character varying(255),
    operation_key character varying(160),
    payroll_month character varying(7),
    operation_date date,
    amount numeric(14,2),
    status character varying(50) DEFAULT 'draft'::character varying NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by integer,
    updated_by integer,
    deleted_at timestamp with time zone
);


--
-- Name: payroll_reimbursements_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_reimbursements_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_reimbursements_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_reimbursements_id_seq OWNED BY public.payroll_reimbursements.id;


--
-- Name: payroll_report_exports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_report_exports (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    report_key character varying(160) NOT NULL,
    export_format character varying(40) NOT NULL,
    filters jsonb DEFAULT '{}'::jsonb NOT NULL,
    status character varying(50) DEFAULT 'generated'::character varying NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by integer,
    updated_by integer
);


--
-- Name: payroll_report_exports_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_report_exports_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_report_exports_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_report_exports_id_seq OWNED BY public.payroll_report_exports.id;


--
-- Name: payroll_salary_advice_batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_salary_advice_batches (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    payroll_month character varying(7) NOT NULL,
    department character varying(255),
    employee_group character varying(255),
    status character varying(50) DEFAULT 'draft'::character varying NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by integer,
    updated_by integer,
    deleted_at timestamp with time zone
);


--
-- Name: payroll_salary_advice_batches_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_salary_advice_batches_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_salary_advice_batches_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_salary_advice_batches_id_seq OWNED BY public.payroll_salary_advice_batches.id;


--
-- Name: payroll_salary_advice_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_salary_advice_lines (
    id integer NOT NULL,
    batch_id integer NOT NULL,
    entity_id integer NOT NULL,
    employee_id integer,
    employee_code character varying(120),
    employee_name character varying(255),
    department character varying(255),
    designation character varying(255),
    pay_days numeric(8,2) DEFAULT 0 NOT NULL,
    lop_days numeric(8,2) DEFAULT 0 NOT NULL,
    earnings_placeholder numeric(14,2) DEFAULT 0 NOT NULL,
    deductions_placeholder numeric(14,2) DEFAULT 0 NOT NULL,
    reimbursements numeric(14,2) DEFAULT 0 NOT NULL,
    loan_advance_recovery_placeholder numeric(14,2) DEFAULT 0 CONSTRAINT payroll_salary_advice_lines_loan_advance_recovery_plac_not_null NOT NULL,
    draft_net_payable_placeholder numeric(14,2) DEFAULT 0 CONSTRAINT payroll_salary_advice_lines_draft_net_payable_placehol_not_null NOT NULL,
    status character varying(50) DEFAULT 'draft_advice'::character varying NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: payroll_salary_advice_lines_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_salary_advice_lines_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_salary_advice_lines_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_salary_advice_lines_id_seq OWNED BY public.payroll_salary_advice_lines.id;


--
-- Name: payroll_salary_components; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_salary_components (
    id integer NOT NULL,
    salary_structure_id integer NOT NULL,
    entity_id integer NOT NULL,
    component_name character varying(255),
    component_code character varying(120),
    component_type character varying(50),
    calculation_method character varying(80),
    calculation_value numeric(14,2),
    statutory_mapping character varying(80),
    taxable boolean DEFAULT true NOT NULL,
    included_in_gross boolean DEFAULT false NOT NULL,
    included_in_ctc boolean DEFAULT true NOT NULL,
    affect_pf_wages boolean DEFAULT false NOT NULL,
    affect_esi_wages boolean DEFAULT false NOT NULL,
    deduct_from_net_pay boolean DEFAULT false NOT NULL,
    show_in_payslip boolean DEFAULT true NOT NULL,
    display_order integer DEFAULT 1 NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: payroll_salary_components_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_salary_components_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_salary_components_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_salary_components_id_seq OWNED BY public.payroll_salary_components.id;


--
-- Name: payroll_salary_import_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_salary_import_logs (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    salary_structure_id integer,
    import_type character varying(80) DEFAULT 'salary_structure'::character varying NOT NULL,
    file_name character varying(255),
    total_rows integer DEFAULT 0 NOT NULL,
    valid_rows integer DEFAULT 0 NOT NULL,
    error_rows integer DEFAULT 0 NOT NULL,
    status character varying(50) DEFAULT 'preview'::character varying NOT NULL,
    errors jsonb DEFAULT '[]'::jsonb NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by integer,
    updated_by integer
);


--
-- Name: payroll_salary_import_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_salary_import_logs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_salary_import_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_salary_import_logs_id_seq OWNED BY public.payroll_salary_import_logs.id;


--
-- Name: payroll_salary_statutory_rules; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_salary_statutory_rules (
    id integer NOT NULL,
    salary_structure_id integer NOT NULL,
    entity_id integer NOT NULL,
    pf_applicable boolean DEFAULT false NOT NULL,
    existing_pf_member boolean DEFAULT false NOT NULL,
    pf_wage_limit numeric(14,2) DEFAULT 15000 NOT NULL,
    pf_deduct_on character varying(80) DEFAULT 'wage_ceiling'::character varying NOT NULL,
    pf_employee_rate numeric(8,4) DEFAULT 12 NOT NULL,
    pf_employer_rate numeric(8,4) DEFAULT 12 NOT NULL,
    esi_applicable boolean DEFAULT false NOT NULL,
    esi_wage_limit numeric(14,2) DEFAULT 21000 NOT NULL,
    esi_disabled_wage_limit numeric(14,2) DEFAULT 25000 NOT NULL,
    esi_employee_rate numeric(8,4) DEFAULT 0.75 NOT NULL,
    esi_employer_rate numeric(8,4) DEFAULT 3.25 NOT NULL,
    esi_continue_until_period_end boolean DEFAULT true CONSTRAINT payroll_salary_statutory_ru_esi_continue_until_period__not_null NOT NULL,
    pt_applicable boolean DEFAULT false NOT NULL,
    pt_work_state character varying(120),
    pt_salary_slab character varying(255),
    pt_deduction_amount numeric(14,2) DEFAULT 200 NOT NULL,
    tds_applicable boolean DEFAULT false NOT NULL,
    tds_pan_available boolean DEFAULT true NOT NULL,
    tds_tax_regime character varying(20) DEFAULT 'new'::character varying NOT NULL,
    tds_annual_salary_estimate numeric(14,2),
    tds_previous_employer_income numeric(14,2) DEFAULT 0 CONSTRAINT payroll_salary_statutory_ru_tds_previous_employer_inco_not_null NOT NULL,
    tds_previous_tax_paid numeric(14,2) DEFAULT 0 NOT NULL,
    tds_monthly_override numeric(14,2),
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by integer,
    updated_by integer
);


--
-- Name: payroll_salary_statutory_rules_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_salary_statutory_rules_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_salary_statutory_rules_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_salary_statutory_rules_id_seq OWNED BY public.payroll_salary_statutory_rules.id;


--
-- Name: payroll_salary_structures; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_salary_structures (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    structure_name character varying(255),
    structure_code character varying(120),
    description text,
    employee_category character varying(80),
    salary_frequency character varying(50),
    salary_input_basis character varying(80),
    payable_days_basis character varying(80),
    default_monthly_days integer,
    round_off_rule character varying(80),
    decimal_precision integer,
    effective_from_month character varying(7),
    effective_to_month character varying(7),
    is_default boolean DEFAULT false NOT NULL,
    is_active boolean DEFAULT true NOT NULL,
    show_ctc_in_payslip boolean DEFAULT false NOT NULL,
    show_employer_contributions_in_payslip boolean DEFAULT false CONSTRAINT payroll_salary_structures_show_employer_contributions__not_null NOT NULL,
    show_ytd_values_in_payslip boolean DEFAULT true NOT NULL,
    show_leave_balance_in_payslip boolean DEFAULT true CONSTRAINT payroll_salary_structures_show_leave_balance_in_paysli_not_null NOT NULL,
    show_attendance_days_in_payslip boolean DEFAULT true CONSTRAINT payroll_salary_structures_show_attendance_days_in_pays_not_null NOT NULL,
    payslip_component_grouping character varying(80),
    setup_status character varying(20) DEFAULT 'draft'::character varying NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by integer,
    updated_by integer,
    deleted_at timestamp with time zone,
    fixed_monthly_salary numeric(14,2),
    annual_ctc_reference numeric(14,2)
);


--
-- Name: payroll_salary_structures_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_salary_structures_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_salary_structures_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_salary_structures_id_seq OWNED BY public.payroll_salary_structures.id;


--
-- Name: payroll_ticket_comments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_ticket_comments (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    ticket_id integer NOT NULL,
    comment_text text NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by integer,
    updated_by integer
);


--
-- Name: payroll_ticket_comments_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_ticket_comments_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_ticket_comments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_ticket_comments_id_seq OWNED BY public.payroll_ticket_comments.id;


--
-- Name: payroll_tickets; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_tickets (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    employee_id integer,
    employee_code character varying(120),
    employee_name character varying(255),
    category character varying(120) NOT NULL,
    priority character varying(50) DEFAULT 'medium'::character varying NOT NULL,
    description text NOT NULL,
    assigned_to character varying(255),
    status character varying(50) DEFAULT 'open'::character varying NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by integer,
    updated_by integer,
    deleted_at timestamp with time zone
);


--
-- Name: payroll_tickets_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_tickets_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_tickets_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_tickets_id_seq OWNED BY public.payroll_tickets.id;


--
-- Name: payroll_vouchers; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_vouchers (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    employee_id integer,
    employee_code character varying(120),
    employee_name character varying(255),
    operation_key character varying(160),
    payroll_month character varying(7),
    operation_date date,
    amount numeric(14,2),
    status character varying(50) DEFAULT 'draft'::character varying NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by integer,
    updated_by integer,
    deleted_at timestamp with time zone
);


--
-- Name: payroll_vouchers_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_vouchers_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_vouchers_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_vouchers_id_seq OWNED BY public.payroll_vouchers.id;


--
-- Name: payroll_wfh_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.payroll_wfh_requests (
    id integer NOT NULL,
    entity_id integer NOT NULL,
    employee_id integer,
    employee_code character varying(120),
    employee_name character varying(255),
    operation_key character varying(160),
    payroll_month character varying(7),
    operation_date date,
    amount numeric(14,2),
    status character varying(50) DEFAULT 'draft'::character varying NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    created_by integer,
    updated_by integer,
    deleted_at timestamp with time zone
);


--
-- Name: payroll_wfh_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.payroll_wfh_requests_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: payroll_wfh_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.payroll_wfh_requests_id_seq OWNED BY public.payroll_wfh_requests.id;


--
-- Name: period_locks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.period_locks (
    id integer NOT NULL,
    company_id integer NOT NULL,
    period_year integer NOT NULL,
    period_month integer NOT NULL,
    is_locked boolean,
    locked_by character varying(100),
    locked_at timestamp with time zone DEFAULT now(),
    unlocked_by character varying(100),
    unlocked_at timestamp with time zone,
    reason text,
    financial_basis character varying(40) DEFAULT 'general_mis_fin'::character varying
);


--
-- Name: period_locks_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.period_locks_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: period_locks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.period_locks_id_seq OWNED BY public.period_locks.id;


--
-- Name: permissions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.permissions (
    id integer NOT NULL,
    code character varying(120) NOT NULL,
    module character varying(80) NOT NULL,
    action character varying(80) NOT NULL,
    description character varying(255),
    is_active boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: permissions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.permissions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: permissions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.permissions_id_seq OWNED BY public.permissions.id;


--
-- Name: raw_xml_store; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.raw_xml_store (
    id integer NOT NULL,
    sync_run_id integer,
    company_id integer NOT NULL,
    request_type character varying(100) NOT NULL,
    request_xml text,
    response_xml text,
    status character varying(30),
    error_message text,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: raw_xml_store_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.raw_xml_store_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: raw_xml_store_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.raw_xml_store_id_seq OWNED BY public.raw_xml_store.id;


--
-- Name: requested_download_rows_cache; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.requested_download_rows_cache (
    id integer NOT NULL,
    user_id integer NOT NULL,
    entity_id text NOT NULL,
    request_date text,
    request_number text,
    financial_year text,
    quarter text,
    form_type text,
    file_processed text,
    status text,
    row_data jsonb,
    fetched_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    session_type text DEFAULT 'deductor'::text NOT NULL,
    assessment_year text,
    ack_no text,
    remarks text
);


--
-- Name: requested_download_rows_cache_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.requested_download_rows_cache_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: requested_download_rows_cache_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.requested_download_rows_cache_id_seq OWNED BY public.requested_download_rows_cache.id;


--
-- Name: retail_mis_connector_snapshot; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.retail_mis_connector_snapshot (
    id integer NOT NULL,
    company_id integer NOT NULL,
    name character varying(500) NOT NULL,
    dr_amount numeric(18,2) NOT NULL,
    cr_amount numeric(18,2) NOT NULL,
    net_amount numeric(18,2) NOT NULL,
    line_count integer NOT NULL,
    voucher_count integer NOT NULL,
    fetched_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: retail_mis_connector_snapshot_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.retail_mis_connector_snapshot_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: retail_mis_connector_snapshot_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.retail_mis_connector_snapshot_id_seq OWNED BY public.retail_mis_connector_snapshot.id;


--
-- Name: retail_mis_cost_centre; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.retail_mis_cost_centre (
    id integer NOT NULL,
    company_id integer NOT NULL,
    name character varying(500) NOT NULL,
    dr_amount numeric(18,2) NOT NULL,
    cr_amount numeric(18,2) NOT NULL,
    net_amount numeric(18,2) NOT NULL,
    line_count integer NOT NULL,
    voucher_count integer NOT NULL,
    source_kind character varying(40) NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: retail_mis_cost_centre_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.retail_mis_cost_centre_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: retail_mis_cost_centre_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.retail_mis_cost_centre_id_seq OWNED BY public.retail_mis_cost_centre.id;


--
-- Name: retail_mis_cost_centre_mapping; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.retail_mis_cost_centre_mapping (
    id integer NOT NULL,
    company_id integer NOT NULL,
    cost_centre_name character varying(500) NOT NULL,
    mode character varying(40) NOT NULL,
    master_id integer,
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: retail_mis_cost_centre_mapping_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.retail_mis_cost_centre_mapping_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: retail_mis_cost_centre_mapping_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.retail_mis_cost_centre_mapping_id_seq OWNED BY public.retail_mis_cost_centre_mapping.id;


--
-- Name: retail_mis_import_audit; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.retail_mis_import_audit (
    id integer NOT NULL,
    company_id integer NOT NULL,
    fetched_at timestamp with time zone,
    selected_buckets json,
    excess_action character varying(40),
    imported_count integer NOT NULL,
    updated_count integer NOT NULL,
    removed_count integer NOT NULL,
    matched_kept_count integer NOT NULL,
    selected_rows_count integer NOT NULL,
    summary json,
    triggered_by_user_id integer,
    triggered_by_username character varying(120),
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: retail_mis_import_audit_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.retail_mis_import_audit_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: retail_mis_import_audit_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.retail_mis_import_audit_id_seq OWNED BY public.retail_mis_import_audit.id;


--
-- Name: retail_mis_ledger; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.retail_mis_ledger (
    id integer NOT NULL,
    company_id integer NOT NULL,
    name character varying(500) NOT NULL,
    parent character varying(500),
    primary_group character varying(255),
    is_revenue boolean NOT NULL,
    opening_balance numeric(18,2) NOT NULL,
    closing_balance numeric(18,2) NOT NULL,
    source_kind character varying(40) NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: retail_mis_ledger_connector_snapshot; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.retail_mis_ledger_connector_snapshot (
    id integer NOT NULL,
    company_id integer NOT NULL,
    name character varying(500) NOT NULL,
    parent character varying(500),
    primary_group character varying(255),
    is_revenue boolean NOT NULL,
    opening_balance numeric(18,2) NOT NULL,
    closing_balance numeric(18,2) NOT NULL,
    fetched_at timestamp with time zone NOT NULL,
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: retail_mis_ledger_connector_snapshot_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.retail_mis_ledger_connector_snapshot_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: retail_mis_ledger_connector_snapshot_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.retail_mis_ledger_connector_snapshot_id_seq OWNED BY public.retail_mis_ledger_connector_snapshot.id;


--
-- Name: retail_mis_ledger_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.retail_mis_ledger_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: retail_mis_ledger_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.retail_mis_ledger_id_seq OWNED BY public.retail_mis_ledger.id;


--
-- Name: retail_mis_ledger_mapping; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.retail_mis_ledger_mapping (
    id integer NOT NULL,
    company_id integer NOT NULL,
    ledger_name character varying(500) NOT NULL,
    identifier character varying(160) NOT NULL,
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: retail_mis_ledger_mapping_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.retail_mis_ledger_mapping_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: retail_mis_ledger_mapping_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.retail_mis_ledger_mapping_id_seq OWNED BY public.retail_mis_ledger_mapping.id;


--
-- Name: retail_mis_master; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.retail_mis_master (
    id integer NOT NULL,
    company_id integer NOT NULL,
    store_code character varying(120) NOT NULL,
    store_name character varying(500) NOT NULL,
    sqf numeric(18,3),
    investment numeric(18,2),
    type character varying(80) NOT NULL,
    category character varying(120) NOT NULL,
    address text,
    state character varying(120),
    city character varying(120),
    open_date date,
    store_status character varying(80),
    is_active boolean NOT NULL,
    extra json,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: retail_mis_master_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.retail_mis_master_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: retail_mis_master_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.retail_mis_master_id_seq OWNED BY public.retail_mis_master.id;


--
-- Name: retail_mis_structure_item; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.retail_mis_structure_item (
    id integer NOT NULL,
    company_id integer NOT NULL,
    statement_type character varying(40) NOT NULL,
    main_category character varying(255) NOT NULL,
    sub_category character varying(255),
    sub_sub_category character varying(255),
    identifier character varying(160) NOT NULL,
    is_calculated boolean NOT NULL,
    expression text,
    display_order integer NOT NULL,
    is_active boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: retail_mis_structure_item_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.retail_mis_structure_item_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: retail_mis_structure_item_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.retail_mis_structure_item_id_seq OWNED BY public.retail_mis_structure_item.id;


--
-- Name: retail_mis_structure_library_item; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.retail_mis_structure_library_item (
    id integer NOT NULL,
    company_id integer NOT NULL,
    statement_type character varying(40) NOT NULL,
    main_category character varying(255) NOT NULL,
    sub_category character varying(255),
    sub_sub_category character varying(255),
    is_active boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    display_order integer DEFAULT 0
);


--
-- Name: retail_mis_structure_library_item_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.retail_mis_structure_library_item_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: retail_mis_structure_library_item_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.retail_mis_structure_library_item_id_seq OWNED BY public.retail_mis_structure_library_item.id;


--
-- Name: retail_mis_structure_order_audit; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.retail_mis_structure_order_audit (
    id integer NOT NULL,
    company_id integer NOT NULL,
    statement_type character varying(40) NOT NULL,
    action character varying(60) NOT NULL,
    ordered_main_category_ids json CONSTRAINT retail_mis_structure_order_a_ordered_main_category_ids_not_null NOT NULL,
    triggered_by_user_id integer,
    triggered_by_username character varying(120),
    note text,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: retail_mis_structure_order_audit_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.retail_mis_structure_order_audit_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: retail_mis_structure_order_audit_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.retail_mis_structure_order_audit_id_seq OWNED BY public.retail_mis_structure_order_audit.id;


--
-- Name: role_permissions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.role_permissions (
    id integer NOT NULL,
    role_id integer NOT NULL,
    permission_id integer NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: role_permissions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.role_permissions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: role_permissions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.role_permissions_id_seq OWNED BY public.role_permissions.id;


--
-- Name: roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.roles (
    id integer NOT NULL,
    code character varying(80) NOT NULL,
    name character varying(120) NOT NULL,
    description character varying(255),
    is_active boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: roles_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.roles_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: roles_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.roles_id_seq OWNED BY public.roles.id;


--
-- Name: schema_migrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.schema_migrations (
    id character varying(128) NOT NULL,
    executed_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP NOT NULL
);


--
-- Name: statement_status_rows_cache; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.statement_status_rows_cache (
    id integer NOT NULL,
    user_id integer NOT NULL,
    entity_id text NOT NULL,
    token_number text,
    statement_type text,
    financial_year text,
    quarter text,
    form_type text,
    filing_date text,
    status text,
    status_as_on_date text,
    remarks text,
    row_data jsonb,
    fetched_at timestamp with time zone DEFAULT now() NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: statement_status_rows_cache_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.statement_status_rows_cache_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: statement_status_rows_cache_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.statement_status_rows_cache_id_seq OWNED BY public.statement_status_rows_cache.id;


--
-- Name: stock_item_master; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stock_item_master (
    id integer NOT NULL,
    company_id integer NOT NULL,
    tally_guid character varying(255),
    name character varying(500) NOT NULL,
    parent character varying(500),
    category character varying(255),
    base_unit character varying(50),
    hsn_code character varying(20),
    sac_code character varying(20),
    gst_rate numeric(5,2),
    opening_balance_qty numeric(18,3),
    opening_balance_value numeric(18,2),
    extra json,
    last_synced_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: stock_item_master_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.stock_item_master_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: stock_item_master_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.stock_item_master_id_seq OWNED BY public.stock_item_master.id;


--
-- Name: stock_value_adjustment_allocations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stock_value_adjustment_allocations (
    id integer NOT NULL,
    company_id integer NOT NULL,
    source_signature_hash character varying(128) CONSTRAINT stock_value_adjustment_allocatio_source_signature_hash_not_null NOT NULL,
    source_signature json NOT NULL,
    target_signature_hash character varying(128) CONSTRAINT stock_value_adjustment_allocatio_target_signature_hash_not_null NOT NULL,
    target_signature json NOT NULL,
    allocation_value numeric(18,2) NOT NULL,
    mode character varying(20) NOT NULL,
    is_active boolean NOT NULL,
    notes text,
    created_by character varying(120),
    updated_by character varying(120),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    tag_id integer
);


--
-- Name: stock_value_adjustment_allocations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.stock_value_adjustment_allocations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: stock_value_adjustment_allocations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.stock_value_adjustment_allocations_id_seq OWNED BY public.stock_value_adjustment_allocations.id;


--
-- Name: stock_value_adjustment_tags; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.stock_value_adjustment_tags (
    id integer NOT NULL,
    company_id integer NOT NULL,
    source_signature_hash character varying(128) NOT NULL,
    source_signature json NOT NULL,
    mode character varying(20) NOT NULL,
    is_active boolean NOT NULL,
    notes text,
    created_by character varying(120),
    updated_by character varying(120),
    last_matched_status character varying(30) NOT NULL,
    last_matched_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: stock_value_adjustment_tags_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.stock_value_adjustment_tags_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: stock_value_adjustment_tags_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.stock_value_adjustment_tags_id_seq OWNED BY public.stock_value_adjustment_tags.id;


--
-- Name: sync_agent_jobs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sync_agent_jobs (
    id integer NOT NULL,
    sync_run_id integer NOT NULL,
    company_id integer NOT NULL,
    status character varying(30) NOT NULL,
    agent_id character varying(120),
    date_from character varying(10),
    date_to character varying(10),
    payload text,
    error_summary text,
    assigned_at timestamp with time zone,
    heartbeat_at timestamp with time zone,
    completed_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    entity_book_id integer,
    target_agent_id character varying(120),
    requested_by_user_id integer
);


--
-- Name: sync_agent_jobs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sync_agent_jobs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sync_agent_jobs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sync_agent_jobs_id_seq OWNED BY public.sync_agent_jobs.id;


--
-- Name: sync_agent_registrations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sync_agent_registrations (
    id integer NOT NULL,
    agent_id character varying(120) NOT NULL,
    token_hash character varying(128) NOT NULL,
    status character varying(30) NOT NULL,
    collector_version character varying(40),
    machine_name character varying(255),
    company_id integer,
    paired_by_user_id integer,
    paired_at timestamp with time zone,
    last_seen_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    workspace_id integer
);


--
-- Name: sync_agent_registrations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sync_agent_registrations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sync_agent_registrations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sync_agent_registrations_id_seq OWNED BY public.sync_agent_registrations.id;


--
-- Name: sync_collector_pairings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sync_collector_pairings (
    id integer NOT NULL,
    pair_code character varying(16) NOT NULL,
    agent_id character varying(120) NOT NULL,
    collector_version character varying(40),
    machine_name character varying(255),
    requested_api_base_url character varying(500),
    status character varying(30) NOT NULL,
    issued_agent_token character varying(255),
    company_id integer,
    completed_by_user_id integer,
    issued_at timestamp with time zone DEFAULT now(),
    expires_at timestamp with time zone NOT NULL,
    completed_at timestamp with time zone,
    claimed_at timestamp with time zone,
    workspace_id integer
);


--
-- Name: sync_collector_pairings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sync_collector_pairings_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sync_collector_pairings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sync_collector_pairings_id_seq OWNED BY public.sync_collector_pairings.id;


--
-- Name: sync_offline_sources; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sync_offline_sources (
    id integer NOT NULL,
    company_id integer NOT NULL,
    filename character varying(255) NOT NULL,
    file_size integer NOT NULL,
    uploaded_by character varying(100),
    xml_content text NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: sync_offline_sources_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sync_offline_sources_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sync_offline_sources_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sync_offline_sources_id_seq OWNED BY public.sync_offline_sources.id;


--
-- Name: sync_runs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.sync_runs (
    id integer NOT NULL,
    company_id integer NOT NULL,
    sync_type character varying(50) NOT NULL,
    module character varying(100),
    status character varying(30) NOT NULL,
    started_at timestamp with time zone DEFAULT now(),
    finished_at timestamp with time zone,
    records_processed integer,
    records_failed integer,
    total_records integer,
    error_summary text,
    triggered_by character varying(100),
    date_from character varying(10),
    date_to character varying(10),
    progress_note text,
    windows_done integer,
    strategy character varying(30) DEFAULT 'offline_only'::character varying NOT NULL,
    load_mode character varying(30) DEFAULT 'full'::character varying NOT NULL,
    offline_source_id integer,
    stage character varying(50),
    stage_status character varying(30),
    last_activity_at timestamp with time zone,
    fallback_reason text,
    checkpoint_token text,
    entity_book_id integer
);


--
-- Name: sync_runs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.sync_runs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: sync_runs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.sync_runs_id_seq OWNED BY public.sync_runs.id;


--
-- Name: system_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.system_settings (
    id integer NOT NULL,
    workspace_id integer,
    key character varying(120) NOT NULL,
    value_json json,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: system_settings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.system_settings_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: system_settings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.system_settings_id_seq OWNED BY public.system_settings.id;


--
-- Name: tally_voucher_ledger_line_imports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tally_voucher_ledger_line_imports (
    id integer NOT NULL,
    company_id integer NOT NULL,
    import_from_date date NOT NULL,
    import_to_date date NOT NULL,
    source_row_index integer NOT NULL,
    tally_company_name text,
    voucher_date date,
    ledger_name text NOT NULL,
    voucher_type text,
    voucher_no text,
    debit_amount numeric(18,2) NOT NULL,
    credit_amount numeric(18,2) NOT NULL,
    ref_type text,
    ref_no text,
    narration text,
    guid text,
    master_id text,
    alter_id text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: tally_voucher_ledger_line_imports_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tally_voucher_ledger_line_imports_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tally_voucher_ledger_line_imports_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tally_voucher_ledger_line_imports_id_seq OWNED BY public.tally_voucher_ledger_line_imports.id;


--
-- Name: tb_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tb_versions (
    id integer NOT NULL,
    trial_balance_id integer NOT NULL,
    version_number integer NOT NULL,
    status character varying(30) NOT NULL,
    snapshot_data json,
    changed_by character varying(100),
    change_reason text,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: tb_versions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tb_versions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tb_versions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tb_versions_id_seq OWNED BY public.tb_versions.id;


--
-- Name: tds_applicability_master; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_applicability_master (
    id integer NOT NULL,
    company_id integer NOT NULL,
    upload_batch_id integer NOT NULL,
    section character varying(20) NOT NULL,
    rate_percent numeric(7,4) NOT NULL,
    threshold_amount numeric(15,2),
    no_pan_rate_percent numeric(7,4),
    effective_from timestamp with time zone,
    effective_to timestamp with time zone,
    notes text,
    raw_row json,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: tds_applicability_master_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_applicability_master_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_applicability_master_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_applicability_master_id_seq OWNED BY public.tds_applicability_master.id;


--
-- Name: tds_books_row; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_books_row (
    id integer NOT NULL,
    company_id integer NOT NULL,
    upload_batch_id integer NOT NULL,
    pan character varying(20) NOT NULL,
    tan character varying(20) NOT NULL,
    deductor_name character varying(255),
    section character varying(20) NOT NULL,
    amount_paid numeric(15,2) NOT NULL,
    tds_deducted numeric(15,2) NOT NULL,
    tds_deposited numeric(15,2),
    txn_date timestamp with time zone,
    period_key character varying(20) NOT NULL,
    raw_row json,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: tds_books_row_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_books_row_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_books_row_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_books_row_id_seq OWNED BY public.tds_books_row.id;


--
-- Name: tds_challan; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_challan (
    id integer NOT NULL,
    company_id integer NOT NULL,
    upload_batch_id integer NOT NULL,
    challan_no character varying(100) NOT NULL,
    challan_date timestamp with time zone,
    section character varying(20),
    tax_deposited numeric(15,2) NOT NULL,
    interest numeric(15,2),
    fee numeric(15,2),
    other_amount numeric(15,2),
    total_amount numeric(15,2) NOT NULL,
    bsr_code character varying(50),
    verification_result character varying(255),
    interest_allocated_q character varying(20),
    other_allocated_q character varying(20),
    period_key character varying(20) NOT NULL,
    raw_row json,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: tds_challan_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_challan_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_challan_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_challan_id_seq OWNED BY public.tds_challan.id;


--
-- Name: tds_deductor_detail; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_deductor_detail (
    id integer NOT NULL,
    company_id integer NOT NULL,
    person_master_id integer NOT NULL,
    tan character varying(20) NOT NULL,
    pan character varying(20),
    gstin character varying(20),
    name character varying(255) NOT NULL,
    name_as_per_department character varying(255),
    address text,
    city character varying(100),
    state character varying(100),
    pin_code character varying(20),
    phone_number character varying(40),
    email character varying(255),
    auth_person_name character varying(255),
    auth_person_designation character varying(255),
    auth_person_email character varying(255),
    auth_person_mobile character varying(40),
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: tds_deductor_detail_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_deductor_detail_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_deductor_detail_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_deductor_detail_id_seq OWNED BY public.tds_deductor_detail.id;


--
-- Name: tds_filing_audit_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_filing_audit_logs (
    id integer NOT NULL,
    company_id integer NOT NULL,
    filing_id character varying(64) NOT NULL,
    module character varying(64) NOT NULL,
    action character varying(64) NOT NULL,
    entity_name character varying(64) NOT NULL,
    entity_key character varying(128) NOT NULL,
    before_values json NOT NULL,
    after_values json NOT NULL,
    metadata_json json NOT NULL,
    actor character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL
);


--
-- Name: tds_filing_audit_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_filing_audit_logs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_filing_audit_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_filing_audit_logs_id_seq OWNED BY public.tds_filing_audit_logs.id;


--
-- Name: tds_filing_challan_allocations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_filing_challan_allocations (
    id integer NOT NULL,
    company_id integer NOT NULL,
    filing_id character varying(64) NOT NULL,
    record_key character varying(128) NOT NULL,
    status character varying(32) NOT NULL,
    version_no integer NOT NULL,
    payload json NOT NULL,
    created_by character varying(120) NOT NULL,
    updated_by character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: tds_filing_challan_allocations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_filing_challan_allocations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_filing_challan_allocations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_filing_challan_allocations_id_seq OWNED BY public.tds_filing_challan_allocations.id;


--
-- Name: tds_filing_challans; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_filing_challans (
    id integer NOT NULL,
    company_id integer NOT NULL,
    filing_id character varying(64) NOT NULL,
    record_key character varying(128) NOT NULL,
    status character varying(32) NOT NULL,
    version_no integer NOT NULL,
    payload json NOT NULL,
    created_by character varying(120) NOT NULL,
    updated_by character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: tds_filing_challans_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_filing_challans_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_filing_challans_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_filing_challans_id_seq OWNED BY public.tds_filing_challans.id;


--
-- Name: tds_filing_consolidated_files; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_filing_consolidated_files (
    id integer NOT NULL,
    company_id integer NOT NULL,
    filing_id character varying(64) NOT NULL,
    record_key character varying(128) NOT NULL,
    status character varying(32) NOT NULL,
    version_no integer NOT NULL,
    payload json NOT NULL,
    created_by character varying(120) NOT NULL,
    updated_by character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: tds_filing_consolidated_files_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_filing_consolidated_files_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_filing_consolidated_files_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_filing_consolidated_files_id_seq OWNED BY public.tds_filing_consolidated_files.id;


--
-- Name: tds_filing_correction_returns; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_filing_correction_returns (
    id integer NOT NULL,
    company_id integer NOT NULL,
    filing_id character varying(64) NOT NULL,
    correction_id character varying(64) NOT NULL,
    correction_type character varying(64) NOT NULL,
    original_token_number character varying(64) NOT NULL,
    previous_token_number character varying(64) NOT NULL,
    correction_sequence integer NOT NULL,
    status character varying(32) NOT NULL,
    payload json NOT NULL,
    created_by character varying(120) NOT NULL,
    updated_by character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: tds_filing_correction_returns_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_filing_correction_returns_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_filing_correction_returns_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_filing_correction_returns_id_seq OWNED BY public.tds_filing_correction_returns.id;


--
-- Name: tds_filing_correction_versions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_filing_correction_versions (
    id integer NOT NULL,
    company_id integer NOT NULL,
    filing_id character varying(64) NOT NULL,
    correction_id character varying(64) NOT NULL,
    version_no integer NOT NULL,
    status character varying(32) NOT NULL,
    change_reason text NOT NULL,
    snapshot json NOT NULL,
    created_by character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL
);


--
-- Name: tds_filing_correction_versions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_filing_correction_versions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_filing_correction_versions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_filing_correction_versions_id_seq OWNED BY public.tds_filing_correction_versions.id;


--
-- Name: tds_filing_deductee_transactions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_filing_deductee_transactions (
    id integer NOT NULL,
    company_id integer NOT NULL,
    filing_id character varying(64) NOT NULL,
    record_key character varying(128) NOT NULL,
    status character varying(32) NOT NULL,
    version_no integer NOT NULL,
    payload json NOT NULL,
    created_by character varying(120) NOT NULL,
    updated_by character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: tds_filing_deductee_transactions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_filing_deductee_transactions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_filing_deductee_transactions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_filing_deductee_transactions_id_seq OWNED BY public.tds_filing_deductee_transactions.id;


--
-- Name: tds_filing_deductors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_filing_deductors (
    id integer NOT NULL,
    company_id integer NOT NULL,
    filing_id character varying(64) NOT NULL,
    record_key character varying(128) NOT NULL,
    status character varying(32) NOT NULL,
    version_no integer NOT NULL,
    payload json NOT NULL,
    created_by character varying(120) NOT NULL,
    updated_by character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: tds_filing_deductors_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_filing_deductors_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_filing_deductors_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_filing_deductors_id_seq OWNED BY public.tds_filing_deductors.id;


--
-- Name: tds_filing_employees; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_filing_employees (
    id integer NOT NULL,
    company_id integer NOT NULL,
    filing_id character varying(64) NOT NULL,
    record_key character varying(128) NOT NULL,
    status character varying(32) NOT NULL,
    version_no integer NOT NULL,
    payload json NOT NULL,
    created_by character varying(120) NOT NULL,
    updated_by character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: tds_filing_employees_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_filing_employees_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_filing_employees_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_filing_employees_id_seq OWNED BY public.tds_filing_employees.id;


--
-- Name: tds_filing_export_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_filing_export_history (
    id integer NOT NULL,
    company_id integer NOT NULL,
    filing_id character varying(64) NOT NULL,
    entity_name character varying(64) NOT NULL,
    format character varying(16) NOT NULL,
    summary json NOT NULL,
    created_by character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL
);


--
-- Name: tds_filing_export_history_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_filing_export_history_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_filing_export_history_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_filing_export_history_id_seq OWNED BY public.tds_filing_export_history.id;


--
-- Name: tds_filing_form16_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_filing_form16_records (
    id integer NOT NULL,
    company_id integer NOT NULL,
    filing_id character varying(64) NOT NULL,
    record_key character varying(128) NOT NULL,
    status character varying(32) NOT NULL,
    version_no integer NOT NULL,
    payload json NOT NULL,
    created_by character varying(120) NOT NULL,
    updated_by character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: tds_filing_form16_records_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_filing_form16_records_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_filing_form16_records_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_filing_form16_records_id_seq OWNED BY public.tds_filing_form16_records.id;


--
-- Name: tds_filing_form16a_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_filing_form16a_records (
    id integer NOT NULL,
    company_id integer NOT NULL,
    filing_id character varying(64) NOT NULL,
    record_key character varying(128) NOT NULL,
    status character varying(32) NOT NULL,
    version_no integer NOT NULL,
    payload json NOT NULL,
    created_by character varying(120) NOT NULL,
    updated_by character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: tds_filing_form16a_records_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_filing_form16a_records_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_filing_form16a_records_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_filing_form16a_records_id_seq OWNED BY public.tds_filing_form16a_records.id;


--
-- Name: tds_filing_fvu_error_reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_filing_fvu_error_reports (
    id integer NOT NULL,
    company_id integer NOT NULL,
    filing_id character varying(64) NOT NULL,
    version_no integer NOT NULL,
    row_key character varying(128) NOT NULL,
    error_code character varying(64) NOT NULL,
    message text NOT NULL,
    details json NOT NULL,
    created_at timestamp without time zone NOT NULL
);


--
-- Name: tds_filing_fvu_error_reports_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_filing_fvu_error_reports_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_filing_fvu_error_reports_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_filing_fvu_error_reports_id_seq OWNED BY public.tds_filing_fvu_error_reports.id;


--
-- Name: tds_filing_fvu_files; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_filing_fvu_files (
    id integer NOT NULL,
    company_id integer NOT NULL,
    filing_id character varying(64) NOT NULL,
    version_no integer NOT NULL,
    file_name character varying(255) NOT NULL,
    status character varying(32) NOT NULL,
    content_text text NOT NULL,
    payload json NOT NULL,
    generated_by character varying(120) NOT NULL,
    generated_at timestamp without time zone NOT NULL
);


--
-- Name: tds_filing_fvu_files_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_filing_fvu_files_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_filing_fvu_files_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_filing_fvu_files_id_seq OWNED BY public.tds_filing_fvu_files.id;


--
-- Name: tds_filing_import_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_filing_import_history (
    id integer NOT NULL,
    company_id integer NOT NULL,
    filing_id character varying(64) NOT NULL,
    entity_name character varying(64) NOT NULL,
    file_name character varying(255) NOT NULL,
    status character varying(32) NOT NULL,
    summary json NOT NULL,
    payload json NOT NULL,
    created_by character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: tds_filing_import_history_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_filing_import_history_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_filing_import_history_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_filing_import_history_id_seq OWNED BY public.tds_filing_import_history.id;


--
-- Name: tds_filing_investment_declarations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_filing_investment_declarations (
    id integer NOT NULL,
    company_id integer NOT NULL,
    filing_id character varying(64) NOT NULL,
    record_key character varying(128) NOT NULL,
    status character varying(32) NOT NULL,
    version_no integer NOT NULL,
    payload json NOT NULL,
    created_by character varying(120) NOT NULL,
    updated_by character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: tds_filing_investment_declarations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_filing_investment_declarations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_filing_investment_declarations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_filing_investment_declarations_id_seq OWNED BY public.tds_filing_investment_declarations.id;


--
-- Name: tds_filing_justification_reports; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_filing_justification_reports (
    id integer NOT NULL,
    company_id integer NOT NULL,
    filing_id character varying(64) NOT NULL,
    record_key character varying(128) NOT NULL,
    status character varying(32) NOT NULL,
    version_no integer NOT NULL,
    payload json NOT NULL,
    created_by character varying(120) NOT NULL,
    updated_by character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: tds_filing_justification_reports_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_filing_justification_reports_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_filing_justification_reports_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_filing_justification_reports_id_seq OWNED BY public.tds_filing_justification_reports.id;


--
-- Name: tds_filing_lower_deduction_certificates; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_filing_lower_deduction_certificates (
    id integer NOT NULL,
    company_id integer NOT NULL,
    filing_id character varying(64) NOT NULL,
    record_key character varying(128) NOT NULL,
    status character varying(32) NOT NULL,
    version_no integer NOT NULL,
    payload json NOT NULL,
    created_by character varying(120) NOT NULL,
    updated_by character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: tds_filing_lower_deduction_certificates_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_filing_lower_deduction_certificates_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_filing_lower_deduction_certificates_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_filing_lower_deduction_certificates_id_seq OWNED BY public.tds_filing_lower_deduction_certificates.id;


--
-- Name: tds_filing_report_snapshots; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_filing_report_snapshots (
    id integer NOT NULL,
    company_id integer NOT NULL,
    filing_id character varying(64) NOT NULL,
    report_type character varying(80) NOT NULL,
    filters json NOT NULL,
    payload json NOT NULL,
    version_no integer NOT NULL,
    created_by character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL
);


--
-- Name: tds_filing_report_snapshots_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_filing_report_snapshots_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_filing_report_snapshots_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_filing_report_snapshots_id_seq OWNED BY public.tds_filing_report_snapshots.id;


--
-- Name: tds_filing_return_files; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_filing_return_files (
    id integer NOT NULL,
    company_id integer NOT NULL,
    filing_id character varying(64) NOT NULL,
    form_type character varying(8) NOT NULL,
    return_kind character varying(24) NOT NULL,
    version_no integer NOT NULL,
    file_name character varying(255) NOT NULL,
    file_ext character varying(16) NOT NULL,
    content_text text NOT NULL,
    payload json NOT NULL,
    generated_by character varying(120) NOT NULL,
    generated_at timestamp without time zone NOT NULL
);


--
-- Name: tds_filing_return_files_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_filing_return_files_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_filing_return_files_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_filing_return_files_id_seq OWNED BY public.tds_filing_return_files.id;


--
-- Name: tds_filing_salary_details; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_filing_salary_details (
    id integer NOT NULL,
    company_id integer NOT NULL,
    filing_id character varying(64) NOT NULL,
    record_key character varying(128) NOT NULL,
    status character varying(32) NOT NULL,
    version_no integer NOT NULL,
    payload json NOT NULL,
    created_by character varying(120) NOT NULL,
    updated_by character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: tds_filing_salary_details_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_filing_salary_details_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_filing_salary_details_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_filing_salary_details_id_seq OWNED BY public.tds_filing_salary_details.id;


--
-- Name: tds_filing_setups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_filing_setups (
    id integer NOT NULL,
    company_id integer NOT NULL,
    filing_id character varying(64) NOT NULL,
    financial_year character varying(16) NOT NULL,
    quarter character varying(8) NOT NULL,
    form_type character varying(8) NOT NULL,
    return_type character varying(24) NOT NULL,
    filing_status character varying(40) NOT NULL,
    token_number character varying(64) NOT NULL,
    previous_token_number character varying(64) NOT NULL,
    correction_sequence integer NOT NULL,
    is_active boolean NOT NULL,
    payload json NOT NULL,
    created_by character varying(120) NOT NULL,
    updated_by character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: tds_filing_setups_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_filing_setups_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_filing_setups_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_filing_setups_id_seq OWNED BY public.tds_filing_setups.id;


--
-- Name: tds_filing_status_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_filing_status_history (
    id integer NOT NULL,
    company_id integer NOT NULL,
    filing_id character varying(64) NOT NULL,
    from_status character varying(40) NOT NULL,
    to_status character varying(40) NOT NULL,
    notes text NOT NULL,
    actor character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL
);


--
-- Name: tds_filing_status_history_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_filing_status_history_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_filing_status_history_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_filing_status_history_id_seq OWNED BY public.tds_filing_status_history.id;


--
-- Name: tds_filing_tax_computations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_filing_tax_computations (
    id integer NOT NULL,
    company_id integer NOT NULL,
    filing_id character varying(64) NOT NULL,
    record_key character varying(128) NOT NULL,
    status character varying(32) NOT NULL,
    version_no integer NOT NULL,
    payload json NOT NULL,
    created_by character varying(120) NOT NULL,
    updated_by character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: tds_filing_tax_computations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_filing_tax_computations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_filing_tax_computations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_filing_tax_computations_id_seq OWNED BY public.tds_filing_tax_computations.id;


--
-- Name: tds_filing_validation_errors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_filing_validation_errors (
    id integer NOT NULL,
    company_id integer NOT NULL,
    filing_id character varying(64) NOT NULL,
    entity_name character varying(64) NOT NULL,
    row_key character varying(128) NOT NULL,
    field_name character varying(64) NOT NULL,
    error_code character varying(64) NOT NULL,
    severity character varying(16) NOT NULL,
    message text NOT NULL,
    details json NOT NULL,
    resolved boolean NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: tds_filing_validation_errors_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_filing_validation_errors_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_filing_validation_errors_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_filing_validation_errors_id_seq OWNED BY public.tds_filing_validation_errors.id;


--
-- Name: tds_filing_vendors; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_filing_vendors (
    id integer NOT NULL,
    company_id integer NOT NULL,
    filing_id character varying(64) NOT NULL,
    record_key character varying(128) NOT NULL,
    status character varying(32) NOT NULL,
    version_no integer NOT NULL,
    payload json NOT NULL,
    created_by character varying(120) NOT NULL,
    updated_by character varying(120) NOT NULL,
    created_at timestamp without time zone NOT NULL,
    updated_at timestamp without time zone NOT NULL
);


--
-- Name: tds_filing_vendors_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_filing_vendors_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_filing_vendors_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_filing_vendors_id_seq OWNED BY public.tds_filing_vendors.id;


--
-- Name: tds_form26as_row; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_form26as_row (
    id integer NOT NULL,
    company_id integer NOT NULL,
    upload_batch_id integer NOT NULL,
    pan character varying(20) NOT NULL,
    tan character varying(20) NOT NULL,
    deductor_name character varying(255),
    section character varying(20) NOT NULL,
    amount_paid numeric(15,2) NOT NULL,
    tds_deducted numeric(15,2) NOT NULL,
    tds_deposited numeric(15,2),
    credit_date timestamp with time zone,
    period_key character varying(20) NOT NULL,
    raw_row json,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: tds_form26as_row_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_form26as_row_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_form26as_row_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_form26as_row_id_seq OWNED BY public.tds_form26as_row.id;


--
-- Name: tds_lower_deduction_certificate; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_lower_deduction_certificate (
    id integer NOT NULL,
    company_id integer NOT NULL,
    upload_batch_id integer NOT NULL,
    pan character varying(20) NOT NULL,
    section character varying(20),
    rate_percent numeric(7,4) NOT NULL,
    certificate_no character varying(120),
    effective_from timestamp with time zone,
    effective_to timestamp with time zone,
    raw_row json,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: tds_lower_deduction_certificate_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_lower_deduction_certificate_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_lower_deduction_certificate_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_lower_deduction_certificate_id_seq OWNED BY public.tds_lower_deduction_certificate.id;


--
-- Name: tds_nature_of_transaction; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_nature_of_transaction (
    id integer NOT NULL,
    company_id integer NOT NULL,
    name character varying(255) NOT NULL,
    description text,
    section character varying(20),
    rate_percent numeric(7,4),
    threshold_amount numeric(15,2),
    is_active boolean,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: tds_nature_of_transaction_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_nature_of_transaction_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_nature_of_transaction_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_nature_of_transaction_id_seq OWNED BY public.tds_nature_of_transaction.id;


--
-- Name: tds_payable_ledger; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_payable_ledger (
    id integer NOT NULL,
    company_id integer NOT NULL,
    upload_batch_id integer NOT NULL,
    voucher_no character varying(120),
    vendor_name character varying(255),
    pan character varying(20),
    section character varying(20) NOT NULL,
    amount_paid numeric(15,2) NOT NULL,
    tds_payable numeric(15,2) NOT NULL,
    txn_date timestamp with time zone,
    period_key character varying(20) NOT NULL,
    raw_row json,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: tds_payable_ledger_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_payable_ledger_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_payable_ledger_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_payable_ledger_id_seq OWNED BY public.tds_payable_ledger.id;


--
-- Name: tds_person_master; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_person_master (
    id integer NOT NULL,
    company_id integer NOT NULL,
    name character varying(255) NOT NULL,
    is_system boolean,
    is_active boolean,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: tds_person_master_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_person_master_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_person_master_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_person_master_id_seq OWNED BY public.tds_person_master.id;


--
-- Name: tds_portal_payment_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_portal_payment_history (
    id integer NOT NULL,
    company_id integer NOT NULL,
    financial_year character varying(10) NOT NULL,
    source_key character varying(120) NOT NULL,
    cin character varying(120),
    bank_reference_number character varying(120),
    assessment_year character varying(10),
    payment_type character varying(120),
    amount numeric(15,2),
    payment_date_time timestamp with time zone,
    payment_date_time_text character varying(255),
    action_available boolean,
    raw_row json,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: tds_portal_payment_history_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_portal_payment_history_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_portal_payment_history_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_portal_payment_history_id_seq OWNED BY public.tds_portal_payment_history.id;


--
-- Name: tds_reconciliation_result; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_reconciliation_result (
    id integer NOT NULL,
    run_id integer NOT NULL,
    books_id integer,
    form26as_id integer,
    status character varying(40) NOT NULL,
    amount_diff numeric(15,2),
    reason text,
    resolved boolean,
    resolved_by_id integer,
    resolved_at timestamp with time zone,
    comment text,
    follow_up_required boolean,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: tds_reconciliation_result_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_reconciliation_result_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_reconciliation_result_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_reconciliation_result_id_seq OWNED BY public.tds_reconciliation_result.id;


--
-- Name: tds_reconciliation_run; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_reconciliation_run (
    id integer NOT NULL,
    company_id integer NOT NULL,
    created_by_id integer NOT NULL,
    status character varying(30) NOT NULL,
    tolerance_paise integer NOT NULL,
    from_date timestamp with time zone,
    to_date timestamp with time zone,
    stats json,
    error_message text,
    created_at timestamp with time zone DEFAULT now(),
    started_at timestamp with time zone,
    finished_at timestamp with time zone
);


--
-- Name: tds_reconciliation_run_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_reconciliation_run_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_reconciliation_run_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_reconciliation_run_id_seq OWNED BY public.tds_reconciliation_run.id;


--
-- Name: tds_traces_conso_row; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_traces_conso_row (
    id integer NOT NULL,
    company_id integer NOT NULL,
    upload_batch_id integer NOT NULL,
    pan character varying(20) NOT NULL,
    tan character varying(20) NOT NULL,
    deductor_name character varying(255),
    section character varying(20) NOT NULL,
    amount_paid numeric(15,2) NOT NULL,
    tds_deducted numeric(15,2) NOT NULL,
    challan_no character varying(100),
    bsr_code character varying(50),
    challan_date timestamp with time zone,
    credit_date timestamp with time zone,
    period_key character varying(20) NOT NULL,
    raw_row json,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: tds_traces_conso_row_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_traces_conso_row_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_traces_conso_row_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_traces_conso_row_id_seq OWNED BY public.tds_traces_conso_row.id;


--
-- Name: tds_traces_conversion; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_traces_conversion (
    id integer NOT NULL,
    company_id integer NOT NULL,
    saved_by_user_id integer,
    source_file_name character varying(255),
    financial_year character varying(10) NOT NULL,
    assessment_year character varying(10) NOT NULL,
    quarter character varying(10) NOT NULL,
    return_type character varying(20) NOT NULL,
    parsed_data json NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: tds_traces_conversion_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_traces_conversion_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_traces_conversion_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_traces_conversion_id_seq OWNED BY public.tds_traces_conversion.id;


--
-- Name: tds_upload_batch; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tds_upload_batch (
    id integer NOT NULL,
    company_id integer NOT NULL,
    user_id integer NOT NULL,
    source_type character varying(40) NOT NULL,
    filename character varying(255) NOT NULL,
    status character varying(30) NOT NULL,
    rows_total integer NOT NULL,
    rows_inserted integer NOT NULL,
    error_message text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: tds_upload_batch_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tds_upload_batch_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tds_upload_batch_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tds_upload_batch_id_seq OWNED BY public.tds_upload_batch.id;


--
-- Name: team_activity_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_activity_logs (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    company_id integer,
    project_id integer,
    task_id integer,
    client_id integer,
    user_id integer,
    feature_key character varying(80),
    action character varying(80) NOT NULL,
    module character varying(80),
    detail text,
    description text,
    metadata_json json NOT NULL,
    actor_name character varying(255),
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: team_activity_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.team_activity_logs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: team_activity_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.team_activity_logs_id_seq OWNED BY public.team_activity_logs.id;


--
-- Name: team_approval_audit_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_approval_audit_logs (
    id integer NOT NULL,
    approval_id integer NOT NULL,
    action character varying(80) NOT NULL,
    old_status character varying(40),
    new_status character varying(40),
    performed_by integer,
    comments text,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: team_approval_audit_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.team_approval_audit_logs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: team_approval_audit_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.team_approval_audit_logs_id_seq OWNED BY public.team_approval_audit_logs.id;


--
-- Name: team_approvals; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_approvals (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    company_id integer,
    task_id integer,
    project_id integer,
    client_id integer,
    requester_id integer,
    approver_id integer,
    approval_type character varying(80),
    status character varying(40) NOT NULL,
    reason text,
    rejection_reason text,
    review_notes text,
    reviewed_by integer,
    reviewed_at timestamp with time zone,
    escalation_deadline timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: team_approvals_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.team_approvals_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: team_approvals_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.team_approvals_id_seq OWNED BY public.team_approvals.id;


--
-- Name: team_attachments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_attachments (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    company_id integer,
    entity_type character varying(80) NOT NULL,
    entity_id integer NOT NULL,
    original_file_name character varying(255) NOT NULL,
    stored_file_name character varying(255) NOT NULL,
    file_path text NOT NULL,
    mime_type character varying(120),
    file_size bigint,
    uploaded_by integer,
    description text,
    created_at timestamp with time zone DEFAULT now(),
    deleted_at timestamp with time zone
);


--
-- Name: team_attachments_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.team_attachments_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: team_attachments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.team_attachments_id_seq OWNED BY public.team_attachments.id;


--
-- Name: team_chat_messages; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_chat_messages (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    company_id integer,
    client_id integer,
    thread_id integer,
    sender_id integer,
    author_name character varying(255) NOT NULL,
    message text NOT NULL,
    content text,
    mentions json NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    deleted_at timestamp with time zone
);


--
-- Name: team_chat_messages_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.team_chat_messages_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: team_chat_messages_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.team_chat_messages_id_seq OWNED BY public.team_chat_messages.id;


--
-- Name: team_chat_thread_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_chat_thread_members (
    id integer NOT NULL,
    thread_id integer NOT NULL,
    user_id integer NOT NULL,
    role character varying(40) NOT NULL,
    last_read_message_id integer,
    joined_at timestamp with time zone DEFAULT now()
);


--
-- Name: team_chat_thread_members_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.team_chat_thread_members_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: team_chat_thread_members_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.team_chat_thread_members_id_seq OWNED BY public.team_chat_thread_members.id;


--
-- Name: team_chat_threads; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_chat_threads (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    company_id integer,
    thread_type character varying(40) NOT NULL,
    name character varying(255),
    created_by integer,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: team_chat_threads_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.team_chat_threads_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: team_chat_threads_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.team_chat_threads_id_seq OWNED BY public.team_chat_threads.id;


--
-- Name: team_checklist_assignments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_checklist_assignments (
    id integer NOT NULL,
    checklist_item_id integer NOT NULL,
    user_id integer NOT NULL,
    assignment_role character varying(40) NOT NULL,
    assigned_from date,
    assigned_to date,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: team_checklist_assignments_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.team_checklist_assignments_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: team_checklist_assignments_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.team_checklist_assignments_id_seq OWNED BY public.team_checklist_assignments.id;


--
-- Name: team_checklist_holidays; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_checklist_holidays (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    company_id integer,
    client_id integer,
    holiday_date date NOT NULL,
    holiday_name character varying(255) NOT NULL,
    description text,
    is_weekend_exemption boolean NOT NULL,
    created_by integer,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: team_checklist_holidays_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.team_checklist_holidays_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: team_checklist_holidays_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.team_checklist_holidays_id_seq OWNED BY public.team_checklist_holidays.id;


--
-- Name: team_checklist_items; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_checklist_items (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    company_id integer,
    client_id integer,
    title character varying(255) NOT NULL,
    description text,
    category character varying(120),
    frequency character varying(40) NOT NULL,
    effective_from date,
    effective_to date,
    completion_rule character varying(40) NOT NULL,
    remarks_required boolean NOT NULL,
    schedule_options json NOT NULL,
    custom_fields json NOT NULL,
    status character varying(40) NOT NULL,
    created_by integer,
    updated_by integer,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    deleted_at timestamp with time zone
);


--
-- Name: team_checklist_items_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.team_checklist_items_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: team_checklist_items_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.team_checklist_items_id_seq OWNED BY public.team_checklist_items.id;


--
-- Name: team_checklist_occurrences; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_checklist_occurrences (
    id integer NOT NULL,
    checklist_item_id integer NOT NULL,
    client_id integer,
    occurrence_date date NOT NULL,
    period_start_date date,
    period_end_date date,
    status character varying(40) NOT NULL,
    confirmed_by integer,
    confirmed_at timestamp with time zone,
    remarks text,
    custom_field_values json NOT NULL,
    is_late_confirm boolean NOT NULL,
    late_confirm_reason text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: team_checklist_occurrences_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.team_checklist_occurrences_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: team_checklist_occurrences_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.team_checklist_occurrences_id_seq OWNED BY public.team_checklist_occurrences.id;


--
-- Name: team_clients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_clients (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    company_id integer,
    client_code character varying(80),
    client_name character varying(255) NOT NULL,
    legal_name character varying(255),
    gstin character varying(20),
    pan character varying(15),
    email character varying(255),
    phone character varying(40),
    billing_address text,
    shipping_address text,
    payment_terms character varying(255),
    client_group character varying(120),
    series_no integer,
    tags json NOT NULL,
    owner_user_id integer,
    status character varying(40) NOT NULL,
    notes text,
    created_by integer,
    updated_by integer,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    deleted_at timestamp with time zone
);


--
-- Name: team_clients_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.team_clients_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: team_clients_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.team_clients_id_seq OWNED BY public.team_clients.id;


--
-- Name: team_notifications; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_notifications (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    company_id integer,
    client_id integer,
    user_id integer,
    title character varying(255) NOT NULL,
    message text NOT NULL,
    category character varying(80) NOT NULL,
    type character varying(80),
    action_url character varying(255),
    is_read boolean NOT NULL,
    metadata_json json NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    read_at timestamp with time zone
);


--
-- Name: team_notifications_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.team_notifications_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: team_notifications_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.team_notifications_id_seq OWNED BY public.team_notifications.id;


--
-- Name: team_project_clients; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_project_clients (
    id integer NOT NULL,
    project_id integer NOT NULL,
    client_id integer NOT NULL,
    is_primary boolean NOT NULL,
    role character varying(80),
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: team_project_clients_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.team_project_clients_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: team_project_clients_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.team_project_clients_id_seq OWNED BY public.team_project_clients.id;


--
-- Name: team_project_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_project_members (
    id integer NOT NULL,
    project_id integer NOT NULL,
    user_id integer NOT NULL,
    role character varying(40) NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: team_project_members_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.team_project_members_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: team_project_members_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.team_project_members_id_seq OWNED BY public.team_project_members.id;


--
-- Name: team_project_settings; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_project_settings (
    id integer NOT NULL,
    project_id integer NOT NULL,
    admins_can_approve boolean NOT NULL,
    only_owner_approves boolean NOT NULL,
    members_can_create_tasks boolean NOT NULL,
    require_rejection_reason boolean NOT NULL,
    allow_multi_project_links boolean NOT NULL,
    auto_approve_owner_tasks boolean NOT NULL,
    auto_approve_admin_tasks boolean NOT NULL,
    approval_tagged_member_id integer,
    escalation_enabled boolean NOT NULL,
    escalation_hours integer,
    reminder_interval_hours integer,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: team_project_settings_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.team_project_settings_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: team_project_settings_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.team_project_settings_id_seq OWNED BY public.team_project_settings.id;


--
-- Name: team_projects; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_projects (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    company_id integer,
    client_id integer,
    primary_client_id integer,
    code character varying(80),
    project_code character varying(80),
    name character varying(255) NOT NULL,
    project_name character varying(255),
    description text,
    icon character varying(80),
    color character varying(40),
    status character varying(40) NOT NULL,
    priority character varying(40) NOT NULL,
    owner_user_id integer,
    start_date date,
    due_date date,
    target_date date,
    settings_json json NOT NULL,
    attachments_json json NOT NULL,
    created_by integer,
    updated_by integer,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    archived_at timestamp with time zone,
    deleted_at timestamp with time zone
);


--
-- Name: team_projects_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.team_projects_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: team_projects_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.team_projects_id_seq OWNED BY public.team_projects.id;


--
-- Name: team_recurring_exceptions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_recurring_exceptions (
    id integer NOT NULL,
    series_id integer NOT NULL,
    original_date date NOT NULL,
    exception_type character varying(40) NOT NULL,
    new_date date,
    reason text,
    created_by integer,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: team_recurring_exceptions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.team_recurring_exceptions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: team_recurring_exceptions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.team_recurring_exceptions_id_seq OWNED BY public.team_recurring_exceptions.id;


--
-- Name: team_recurring_series; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_recurring_series (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    company_id integer,
    project_id integer,
    client_id integer,
    title character varying(255) NOT NULL,
    description text,
    recurrence_rule json NOT NULL,
    start_date date,
    end_date date,
    timezone character varying(80),
    assignment_strategy character varying(40) NOT NULL,
    default_assignee_id integer,
    rotation_members json NOT NULL,
    task_template json NOT NULL,
    status character varying(40) NOT NULL,
    created_by integer,
    updated_by integer,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    deleted_at timestamp with time zone
);


--
-- Name: team_recurring_series_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.team_recurring_series_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: team_recurring_series_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.team_recurring_series_id_seq OWNED BY public.team_recurring_series.id;


--
-- Name: team_saved_views; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_saved_views (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    company_id integer,
    client_id integer,
    feature_key character varying(80),
    name character varying(255),
    filters_json json NOT NULL,
    created_by character varying(255),
    user_id integer,
    view_name character varying(255),
    module character varying(80),
    filters json NOT NULL,
    sorting json NOT NULL,
    "grouping" json NOT NULL,
    columns json NOT NULL,
    is_default boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: team_saved_views_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.team_saved_views_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: team_saved_views_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.team_saved_views_id_seq OWNED BY public.team_saved_views.id;


--
-- Name: team_share_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_share_links (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    company_id integer,
    client_id integer,
    feature_key character varying(80),
    label character varying(255),
    target_path character varying(255),
    token character varying(120) NOT NULL,
    status character varying(40) NOT NULL,
    slug character varying(120),
    name character varying(255),
    task_ids json NOT NULL,
    allowed_columns json NOT NULL,
    protection character varying(40) NOT NULL,
    password_hash character varying(255),
    expires_at timestamp with time zone,
    revoked_at timestamp with time zone,
    created_by character varying(255),
    view_count integer NOT NULL,
    last_accessed_at timestamp with time zone,
    unlock_attempts integer NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: team_share_links_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.team_share_links_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: team_share_links_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.team_share_links_id_seq OWNED BY public.team_share_links.id;


--
-- Name: team_task_collaborators; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_task_collaborators (
    id integer NOT NULL,
    task_id integer NOT NULL,
    user_id integer NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: team_task_collaborators_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.team_task_collaborators_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: team_task_collaborators_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.team_task_collaborators_id_seq OWNED BY public.team_task_collaborators.id;


--
-- Name: team_task_project_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_task_project_links (
    id integer NOT NULL,
    task_id integer NOT NULL,
    project_id integer NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: team_task_project_links_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.team_task_project_links_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: team_task_project_links_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.team_task_project_links_id_seq OWNED BY public.team_task_project_links.id;


--
-- Name: team_tasks; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.team_tasks (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    company_id integer,
    client_id integer,
    project_id integer,
    task_code character varying(80),
    title character varying(255) NOT NULL,
    name character varying(255),
    description text,
    assignee_id integer,
    stage character varying(40),
    status character varying(40) NOT NULL,
    priority character varying(40) NOT NULL,
    due_date date,
    target_date date,
    start_date date,
    completed_at timestamp with time zone,
    approved_at timestamp with time zone,
    category character varying(120),
    section character varying(120),
    estimated_hours double precision,
    actual_hours double precision,
    completion_percentage integer NOT NULL,
    tags json NOT NULL,
    external_id character varying(120),
    notes text,
    task_type character varying(40) NOT NULL,
    approval_status character varying(40) NOT NULL,
    recurrence_rule character varying(120),
    assignee_name character varying(255),
    attachments_json json NOT NULL,
    created_by integer,
    updated_by integer,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    archived_at timestamp with time zone,
    deleted_at timestamp with time zone
);


--
-- Name: team_tasks_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.team_tasks_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: team_tasks_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.team_tasks_id_seq OWNED BY public.team_tasks.id;


--
-- Name: tenant_groups; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tenant_groups (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    name character varying(255) NOT NULL,
    series_code character varying(80) NOT NULL,
    is_active boolean,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: tenant_groups_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.tenant_groups_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: tenant_groups_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.tenant_groups_id_seq OWNED BY public.tenant_groups.id;


--
-- Name: trace_accounts; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.trace_accounts (
    id integer NOT NULL,
    entity_id text NOT NULL,
    tan_number text NOT NULL,
    traces_username text,
    encrypted_password text,
    session_status text DEFAULT 'INACTIVE'::text NOT NULL,
    cookie_path text,
    last_login_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id integer,
    session_type text DEFAULT 'deductor'::text NOT NULL
);


--
-- Name: trace_accounts_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.trace_accounts_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: trace_accounts_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.trace_accounts_id_seq OWNED BY public.trace_accounts.id;


--
-- Name: trace_download_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.trace_download_requests (
    id integer NOT NULL,
    entity_id text NOT NULL,
    request_type text NOT NULL,
    fy text,
    quarter text,
    form_type text,
    status text DEFAULT 'queued'::text NOT NULL,
    request_reference text,
    created_by text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id integer,
    session_type text DEFAULT 'deductor'::text NOT NULL
);


--
-- Name: trace_download_requests_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.trace_download_requests_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: trace_download_requests_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.trace_download_requests_id_seq OWNED BY public.trace_download_requests.id;


--
-- Name: trace_downloads; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.trace_downloads (
    id integer NOT NULL,
    entity_id text NOT NULL,
    request_id integer,
    file_name text,
    file_path text,
    download_type text,
    status text,
    downloaded_at timestamp with time zone,
    request_date text,
    request_number text,
    financial_year text,
    form_type text,
    file_processed text,
    traces_status text,
    local_file_status text,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id integer,
    quarter text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    session_type text DEFAULT 'deductor'::text NOT NULL,
    assessment_year text,
    ack_no text,
    remarks text
);


--
-- Name: trace_downloads_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.trace_downloads_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: trace_downloads_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.trace_downloads_id_seq OWNED BY public.trace_downloads.id;


--
-- Name: trace_job_logs; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.trace_job_logs (
    id integer NOT NULL,
    entity_id text NOT NULL,
    job_type text NOT NULL,
    status text NOT NULL,
    log_message text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id integer
);


--
-- Name: trace_job_logs_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.trace_job_logs_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: trace_job_logs_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.trace_job_logs_id_seq OWNED BY public.trace_job_logs.id;


--
-- Name: trace_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.trace_sessions (
    id integer NOT NULL,
    entity_id text NOT NULL,
    session_path text,
    expires_at timestamp with time zone,
    is_active boolean DEFAULT true NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id integer,
    status text DEFAULT 'INACTIVE'::text NOT NULL,
    started_at timestamp with time zone,
    last_active_at timestamp with time zone,
    closed_at timestamp with time zone,
    session_type text DEFAULT 'deductor'::text NOT NULL
);


--
-- Name: trace_sessions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.trace_sessions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: trace_sessions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.trace_sessions_id_seq OWNED BY public.trace_sessions.id;


--
-- Name: trace_statement_status; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.trace_statement_status (
    id integer NOT NULL,
    entity_id text NOT NULL,
    token_number text,
    statement_type text,
    financial_year text,
    quarter text,
    form_type text,
    filing_date text,
    traces_status text,
    status_as_on_date text,
    remarks text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    user_id integer
);


--
-- Name: trace_statement_status_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.trace_statement_status_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: trace_statement_status_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.trace_statement_status_id_seq OWNED BY public.trace_statement_status.id;


--
-- Name: trace_statements; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.trace_statements (
    id integer NOT NULL,
    entity_id text NOT NULL,
    statement_type text,
    fy text,
    quarter text,
    file_path text,
    generated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: trace_statements_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.trace_statements_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: trace_statements_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.trace_statements_id_seq OWNED BY public.trace_statements.id;


--
-- Name: traces_download_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.traces_download_history (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    entity_id text NOT NULL,
    request_number text NOT NULL,
    file_name text,
    storage_path text,
    mime_type text,
    downloaded_at timestamp with time zone DEFAULT now() NOT NULL,
    downloaded_by integer,
    metadata jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    session_type text DEFAULT 'deductor'::text NOT NULL
);


--
-- Name: traces_fetched_data; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.traces_fetched_data (
    id integer NOT NULL,
    client_id integer NOT NULL,
    connector_credential_id integer NOT NULL,
    data_type character varying(120) NOT NULL,
    financial_year character varying(20),
    quarter character varying(20),
    payload_json text NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    login_type character varying(10) DEFAULT 'PAN'::character varying NOT NULL,
    fetched_by_user_id integer
);


--
-- Name: traces_fetched_data_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.traces_fetched_data_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: traces_fetched_data_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.traces_fetched_data_id_seq OWNED BY public.traces_fetched_data.id;


--
-- Name: traces_requested_downloads; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.traces_requested_downloads (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    entity_id text NOT NULL,
    request_number text NOT NULL,
    request_date text,
    financial_year text,
    quarter text,
    form_type text,
    file_processed text,
    status text,
    remarks text,
    traces_user_id text,
    raw_payload jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    session_type text DEFAULT 'deductor'::text NOT NULL,
    assessment_year text,
    ack_no text
);


--
-- Name: traces_statement_last3_rows; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.traces_statement_last3_rows (
    id uuid DEFAULT (md5(((random())::text || (clock_timestamp())::text)))::uuid NOT NULL,
    entity_id text NOT NULL,
    token_number text NOT NULL,
    statement_type text,
    financial_year text,
    quarter text,
    form_type text,
    date_of_filing text,
    status text,
    status_as_on_date text,
    remarks text,
    raw_payload jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: traces_statement_status; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.traces_statement_status (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    entity_id text NOT NULL,
    token_number text NOT NULL,
    statement_type text,
    financial_year text,
    quarter text,
    form_type text,
    date_of_filing text,
    status text,
    remarks text,
    raw_payload jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: traces_statement_status_rows; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.traces_statement_status_rows (
    id uuid DEFAULT (md5(((random())::text || (clock_timestamp())::text)))::uuid NOT NULL,
    entity_id text NOT NULL,
    token_number text NOT NULL,
    statement_type text,
    financial_year text,
    quarter text,
    form_type text,
    date_of_filing text,
    status text,
    status_as_on_date text,
    remarks text,
    raw_payload jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: traces_taxpayer_form26as_requests; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.traces_taxpayer_form26as_requests (
    id uuid DEFAULT (md5(((random())::text || (clock_timestamp())::text)))::uuid NOT NULL,
    entity_id text NOT NULL,
    session_type text DEFAULT 'taxpayer'::text NOT NULL,
    assessment_year text NOT NULL,
    view_type text NOT NULL,
    request_number text,
    message text,
    status text DEFAULT 'REQUEST_SUBMITTED'::text NOT NULL,
    raw_payload jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: traces_taxpayer_tax_credit_history; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.traces_taxpayer_tax_credit_history (
    id uuid DEFAULT (md5(((random())::text || (clock_timestamp())::text)))::uuid NOT NULL,
    entity_id text NOT NULL,
    pan_number text,
    assessment_year text NOT NULL,
    view_type text NOT NULL,
    file_name text,
    mime_type text,
    storage_path text,
    downloaded_at timestamp with time zone DEFAULT now() NOT NULL,
    downloaded_by integer,
    raw_payload jsonb,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: tracker_deposits; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tracker_deposits (
    id uuid NOT NULL,
    party_name text NOT NULL,
    address text NOT NULL,
    location text NOT NULL,
    agreement_date date NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    deposit numeric(18,2) DEFAULT 0 NOT NULL,
    rent_per_month numeric(18,2) DEFAULT 0 NOT NULL,
    increment_percent numeric(10,2) DEFAULT 0 NOT NULL,
    attachments jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: tracker_entities; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tracker_entities (
    id uuid NOT NULL,
    entity_name text NOT NULL,
    entity_code text,
    financial_year text,
    status text DEFAULT 'active'::text NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    license_id integer NOT NULL,
    created_by integer,
    platform_company_id integer
);


--
-- Name: tracker_fixed_asset_register; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tracker_fixed_asset_register (
    id uuid NOT NULL,
    party_name text NOT NULL,
    address text NOT NULL,
    location text NOT NULL,
    agreement_date date NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    deposit numeric(18,2) DEFAULT 0 NOT NULL,
    rent_per_month numeric(18,2) DEFAULT 0 NOT NULL,
    increment_percent numeric(10,2) DEFAULT 0 NOT NULL,
    attachments jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: tracker_insurance; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tracker_insurance (
    id uuid NOT NULL,
    party_name text NOT NULL,
    address text NOT NULL,
    location text NOT NULL,
    agreement_date date NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    deposit numeric(18,2) DEFAULT 0 NOT NULL,
    rent_per_month numeric(18,2) DEFAULT 0 NOT NULL,
    increment_percent numeric(10,2) DEFAULT 0 NOT NULL,
    attachments jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: tracker_investments; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tracker_investments (
    id uuid NOT NULL,
    party_name text NOT NULL,
    address text NOT NULL,
    location text NOT NULL,
    agreement_date date NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    deposit numeric(18,2) DEFAULT 0 NOT NULL,
    rent_per_month numeric(18,2) DEFAULT 0 NOT NULL,
    increment_percent numeric(10,2) DEFAULT 0 NOT NULL,
    attachments jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: tracker_loans; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tracker_loans (
    id uuid NOT NULL,
    party_name text NOT NULL,
    address text NOT NULL,
    location text NOT NULL,
    agreement_date date NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    deposit numeric(18,2) DEFAULT 0 NOT NULL,
    rent_per_month numeric(18,2) DEFAULT 0 NOT NULL,
    increment_percent numeric(10,2) DEFAULT 0 NOT NULL,
    attachments jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: tracker_module_records; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tracker_module_records (
    id uuid NOT NULL,
    module_key text NOT NULL,
    import_key text NOT NULL,
    start_date date,
    end_date date,
    amount numeric(18,2) DEFAULT 0 NOT NULL,
    data jsonb DEFAULT '{}'::jsonb NOT NULL,
    attachments jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    entity_id uuid,
    row_data jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: tracker_prepaid_expenses; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tracker_prepaid_expenses (
    id uuid NOT NULL,
    party_name text NOT NULL,
    address text NOT NULL,
    location text NOT NULL,
    agreement_date date NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    deposit numeric(18,2) DEFAULT 0 NOT NULL,
    rent_per_month numeric(18,2) DEFAULT 0 NOT NULL,
    increment_percent numeric(10,2) DEFAULT 0 NOT NULL,
    attachments jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: tracker_provisions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tracker_provisions (
    id uuid NOT NULL,
    party_name text NOT NULL,
    address text NOT NULL,
    location text NOT NULL,
    agreement_date date NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    deposit numeric(18,2) DEFAULT 0 NOT NULL,
    rent_per_month numeric(18,2) DEFAULT 0 NOT NULL,
    increment_percent numeric(10,2) DEFAULT 0 NOT NULL,
    attachments jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: tracker_rents; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tracker_rents (
    id uuid NOT NULL,
    party_name text NOT NULL,
    address text NOT NULL,
    location text NOT NULL,
    agreement_date date NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    deposit numeric(18,2) DEFAULT 0 NOT NULL,
    rent_per_month numeric(18,2) DEFAULT 0 NOT NULL,
    increment_percent numeric(10,2) DEFAULT 0 NOT NULL,
    attachments jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    entity_id uuid
);


--
-- Name: tracker_share_capital; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tracker_share_capital (
    id uuid NOT NULL,
    party_name text NOT NULL,
    address text NOT NULL,
    location text NOT NULL,
    agreement_date date NOT NULL,
    start_date date NOT NULL,
    end_date date NOT NULL,
    deposit numeric(18,2) DEFAULT 0 NOT NULL,
    rent_per_month numeric(18,2) DEFAULT 0 NOT NULL,
    increment_percent numeric(10,2) DEFAULT 0 NOT NULL,
    attachments jsonb DEFAULT '[]'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL
);


--
-- Name: tracker_upload_batches; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.tracker_upload_batches (
    id uuid NOT NULL,
    module_key text NOT NULL,
    file_name text DEFAULT ''::text NOT NULL,
    file_type text DEFAULT ''::text NOT NULL,
    file_size bigint DEFAULT 0 NOT NULL,
    module_name text DEFAULT ''::text NOT NULL,
    uploaded_by text DEFAULT ''::text NOT NULL,
    total_rows integer DEFAULT 0 NOT NULL,
    success_rows integer DEFAULT 0 NOT NULL,
    failed_rows integer DEFAULT 0 NOT NULL,
    duplicate_rows integer DEFAULT 0 NOT NULL,
    skipped_rows integer DEFAULT 0 NOT NULL,
    status text DEFAULT 'Completed'::text NOT NULL,
    error_summary text DEFAULT ''::text NOT NULL,
    validation_status text DEFAULT ''::text NOT NULL,
    source_rows jsonb DEFAULT '[]'::jsonb NOT NULL,
    failed_row_details jsonb DEFAULT '[]'::jsonb NOT NULL,
    result_summary jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    completed_at timestamp with time zone,
    entity_id uuid
);


--
-- Name: trial_balance_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.trial_balance_lines (
    id integer NOT NULL,
    trial_balance_id integer NOT NULL,
    ledger_name character varying(500) NOT NULL,
    ledger_id integer,
    group_name character varying(500),
    primary_group character varying(255),
    opening_debit numeric(18,2),
    opening_credit numeric(18,2),
    period_debit numeric(18,2),
    period_credit numeric(18,2),
    closing_debit numeric(18,2),
    closing_credit numeric(18,2),
    note_ref character varying(10),
    display_order integer
);


--
-- Name: trial_balance_lines_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.trial_balance_lines_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: trial_balance_lines_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.trial_balance_lines_id_seq OWNED BY public.trial_balance_lines.id;


--
-- Name: trial_balances; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.trial_balances (
    id integer NOT NULL,
    company_id integer NOT NULL,
    period_id integer,
    name character varying(255) NOT NULL,
    as_on_date date NOT NULL,
    from_date date NOT NULL,
    to_date date NOT NULL,
    version integer,
    status character varying(30),
    total_debit numeric(18,2),
    total_credit numeric(18,2),
    difference numeric(18,2),
    is_balanced boolean,
    generated_by character varying(100),
    notes text,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    financial_basis character varying(40) DEFAULT 'general_mis_fin'::character varying
);


--
-- Name: trial_balances_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.trial_balances_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: trial_balances_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.trial_balances_id_seq OWNED BY public.trial_balances.id;


--
-- Name: unit_master; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.unit_master (
    id integer NOT NULL,
    company_id integer NOT NULL,
    symbol character varying(50) NOT NULL,
    formal_name character varying(255),
    is_simple_unit boolean,
    extra json,
    last_synced_at timestamp with time zone
);


--
-- Name: unit_master_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.unit_master_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: unit_master_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.unit_master_id_seq OWNED BY public.unit_master.id;


--
-- Name: upload_validations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.upload_validations (
    id integer NOT NULL,
    upload_id integer NOT NULL,
    row_number integer,
    field_name character varying(100),
    field_value text,
    error_type character varying(50),
    error_message text,
    severity character varying(20) DEFAULT 'error'::character varying,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: upload_validations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.upload_validations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: upload_validations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.upload_validations_id_seq OWNED BY public.upload_validations.id;


--
-- Name: uploads; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.uploads (
    id integer NOT NULL,
    client_id integer NOT NULL,
    financial_year_id integer,
    user_id integer,
    file_name character varying(255) NOT NULL,
    file_type character varying(50),
    upload_type character varying(50) NOT NULL,
    status character varying(30) DEFAULT 'processing'::character varying,
    error_message text,
    records_processed integer DEFAULT 0,
    records_success integer DEFAULT 0,
    records_failed integer DEFAULT 0,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    original_filename character varying(255),
    stored_filename character varying(255),
    file_size integer,
    return_period character varying(20),
    is_overwrite boolean DEFAULT false
);


--
-- Name: uploads_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.uploads_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: uploads_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.uploads_id_seq OWNED BY public.uploads.id;


--
-- Name: user_allowed_access; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_allowed_access (
    id integer NOT NULL,
    user_id integer NOT NULL,
    allowed_access json NOT NULL,
    effective_access json NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: user_allowed_access_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_allowed_access_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: user_allowed_access_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.user_allowed_access_id_seq OWNED BY public.user_allowed_access.id;


--
-- Name: user_allowed_features; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_allowed_features (
    id integer NOT NULL,
    user_id integer NOT NULL,
    feature_key character varying(80) NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: user_allowed_features_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_allowed_features_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: user_allowed_features_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.user_allowed_features_id_seq OWNED BY public.user_allowed_features.id;


--
-- Name: user_permissions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_permissions (
    id integer NOT NULL,
    user_id integer NOT NULL,
    permission_id integer NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: user_permissions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_permissions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: user_permissions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.user_permissions_id_seq OWNED BY public.user_permissions.id;


--
-- Name: user_roles; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_roles (
    id integer NOT NULL,
    user_id integer NOT NULL,
    role_id integer NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: user_roles_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_roles_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: user_roles_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.user_roles_id_seq OWNED BY public.user_roles.id;


--
-- Name: user_sessions; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.user_sessions (
    id integer NOT NULL,
    user_id integer NOT NULL,
    token_hash character varying(128) NOT NULL,
    expires_at timestamp with time zone NOT NULL,
    revoked_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: user_sessions_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.user_sessions_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: user_sessions_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.user_sessions_id_seq OWNED BY public.user_sessions.id;


--
-- Name: users; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.users (
    id integer NOT NULL,
    email character varying(255) NOT NULL,
    password character varying(255),
    name character varying(255),
    google_id character varying(255),
    avatar character varying(500),
    phone character varying(20),
    is_verified boolean DEFAULT false,
    is_active boolean DEFAULT true,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: users_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.users_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: users_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.users_id_seq OWNED BY public.users.id;


--
-- Name: voucher_cost_allocations; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.voucher_cost_allocations (
    id integer NOT NULL,
    company_id integer NOT NULL,
    voucher_id integer NOT NULL,
    voucher_ledger_line_id integer,
    ledger_name character varying(500),
    cost_centre_name character varying(500) NOT NULL,
    category_name character varying(255),
    amount numeric(18,2) NOT NULL,
    is_debit boolean,
    source_path character varying(100),
    source_line_index integer,
    extraction_version character varying(32),
    source_hash character varying(64),
    extra json,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: voucher_cost_allocations_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.voucher_cost_allocations_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: voucher_cost_allocations_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.voucher_cost_allocations_id_seq OWNED BY public.voucher_cost_allocations.id;


--
-- Name: voucher_header; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.voucher_header (
    id integer NOT NULL,
    company_id integer NOT NULL,
    tally_guid character varying(255),
    voucher_number character varying(255),
    voucher_type character varying(255) NOT NULL,
    voucher_date date NOT NULL,
    effective_date date,
    party_name character varying(500),
    party_gstin character varying(20),
    place_of_supply character varying(100),
    reference_number character varying(255),
    reference_date date,
    narration text,
    amount numeric(18,2),
    is_cancelled boolean,
    is_optional boolean,
    irn character varying(100),
    irn_ack_number character varying(100),
    irn_ack_date timestamp with time zone,
    eway_bill_number character varying(50),
    eway_bill_date timestamp with time zone,
    eway_bill_valid_upto timestamp with time zone,
    vehicle_number character varying(50),
    transport_mode character varying(50),
    transporter_name character varying(255),
    transporter_id character varying(50),
    distance_km integer,
    bill_to_name character varying(500),
    bill_to_address text,
    ship_to_name character varying(500),
    ship_to_address text,
    entered_by character varying(255),
    altered_by character varying(255),
    extra json,
    raw_xml_id integer,
    sync_run_id integer,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now(),
    group_id integer,
    entity_id integer,
    branch_id integer,
    entity_gstin_id integer,
    entity_book_id integer,
    branch_assignment_method character varying(50),
    branch_assignment_confidence integer
);


--
-- Name: voucher_header_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.voucher_header_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: voucher_header_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.voucher_header_id_seq OWNED BY public.voucher_header.id;


--
-- Name: voucher_inventory_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.voucher_inventory_lines (
    id integer NOT NULL,
    voucher_id integer NOT NULL,
    item_name character varying(500) NOT NULL,
    quantity numeric(18,3),
    rate numeric(18,4),
    amount numeric(18,2),
    unit character varying(50),
    hsn_code character varying(20),
    sac_code character varying(20),
    discount numeric(18,2),
    godown character varying(255),
    batch_name character varying(255),
    tracking_number character varying(255),
    extra json
);


--
-- Name: voucher_inventory_lines_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.voucher_inventory_lines_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: voucher_inventory_lines_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.voucher_inventory_lines_id_seq OWNED BY public.voucher_inventory_lines.id;


--
-- Name: voucher_ledger_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.voucher_ledger_lines (
    id integer NOT NULL,
    voucher_id integer NOT NULL,
    ledger_name character varying(500) NOT NULL,
    amount numeric(18,2) NOT NULL,
    is_debit boolean,
    cost_centre character varying(255),
    cost_centre_status character varying(32),
    cost_centre_allocated_amount numeric(18,2),
    cost_centre_allocation_gap numeric(18,2),
    cost_centre_extraction_version character varying(32),
    cost_centre_source_hash character varying(64),
    bill_allocations json,
    bank_allocation json,
    extra json
);


--
-- Name: voucher_ledger_lines_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.voucher_ledger_lines_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: voucher_ledger_lines_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.voucher_ledger_lines_id_seq OWNED BY public.voucher_ledger_lines.id;


--
-- Name: voucher_tax_lines; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.voucher_tax_lines (
    id integer NOT NULL,
    voucher_id integer NOT NULL,
    tax_type character varying(50) NOT NULL,
    tax_rate numeric(5,2),
    taxable_amount numeric(18,2),
    tax_amount numeric(18,2),
    ledger_name character varying(500),
    extra json
);


--
-- Name: voucher_tax_lines_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.voucher_tax_lines_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: voucher_tax_lines_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.voucher_tax_lines_id_seq OWNED BY public.voucher_tax_lines.id;


--
-- Name: voucher_type_master; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.voucher_type_master (
    id integer NOT NULL,
    company_id integer NOT NULL,
    name character varying(255) NOT NULL,
    parent character varying(255),
    numbering_method character varying(100),
    is_active boolean,
    extra json,
    last_synced_at timestamp with time zone
);


--
-- Name: voucher_type_master_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.voucher_type_master_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: voucher_type_master_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.voucher_type_master_id_seq OWNED BY public.voucher_type_master.id;


--
-- Name: workspace_licenses; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_licenses (
    id integer NOT NULL,
    license_name character varying(255) NOT NULL,
    owner_username character varying(120),
    is_active boolean,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: workspace_licenses_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.workspace_licenses_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: workspace_licenses_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.workspace_licenses_id_seq OWNED BY public.workspace_licenses.id;


--
-- Name: workspace_members; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_members (
    id integer NOT NULL,
    workspace_id integer,
    user_id integer,
    role character varying(50) DEFAULT 'member'::character varying,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: workspace_members_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.workspace_members_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: workspace_members_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.workspace_members_id_seq OWNED BY public.workspace_members.id;


--
-- Name: workspace_user_access; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_user_access (
    id integer NOT NULL,
    user_id integer NOT NULL,
    workspace_id integer NOT NULL,
    is_active boolean NOT NULL,
    created_at timestamp with time zone DEFAULT now(),
    updated_at timestamp with time zone DEFAULT now()
);


--
-- Name: workspace_user_access_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.workspace_user_access_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: workspace_user_access_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.workspace_user_access_id_seq OWNED BY public.workspace_user_access.id;


--
-- Name: workspace_user_links; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspace_user_links (
    id integer NOT NULL,
    workspace_id integer NOT NULL,
    user_id integer NOT NULL,
    role character varying(40) NOT NULL,
    created_at timestamp with time zone DEFAULT now()
);


--
-- Name: workspace_user_links_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.workspace_user_links_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: workspace_user_links_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.workspace_user_links_id_seq OWNED BY public.workspace_user_links.id;


--
-- Name: workspaces; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workspaces (
    id integer NOT NULL,
    name character varying(255) NOT NULL,
    description text,
    owner_id integer,
    created_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP,
    updated_at timestamp without time zone DEFAULT CURRENT_TIMESTAMP
);


--
-- Name: workspaces_id_seq; Type: SEQUENCE; Schema: public; Owner: -
--

CREATE SEQUENCE public.workspaces_id_seq
    AS integer
    START WITH 1
    INCREMENT BY 1
    NO MINVALUE
    NO MAXVALUE
    CACHE 1;


--
-- Name: workspaces_id_seq; Type: SEQUENCE OWNED BY; Schema: public; Owner: -
--

ALTER SEQUENCE public.workspaces_id_seq OWNED BY public.workspaces.id;


--
-- Name: workstation_agent_state; Type: TABLE; Schema: public; Owner: -
--

CREATE TABLE public.workstation_agent_state (
    id smallint NOT NULL,
    version integer DEFAULT 1 NOT NULL,
    saved_at timestamp with time zone DEFAULT now() NOT NULL,
    data jsonb DEFAULT '{}'::jsonb NOT NULL
);


--
-- Name: adjustment_entries id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.adjustment_entries ALTER COLUMN id SET DEFAULT nextval('public.adjustment_entries_id_seq'::regclass);


--
-- Name: adjustment_lines id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.adjustment_lines ALTER COLUMN id SET DEFAULT nextval('public.adjustment_lines_id_seq'::regclass);


--
-- Name: adjustment_logs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.adjustment_logs ALTER COLUMN id SET DEFAULT nextval('public.adjustment_logs_id_seq'::regclass);


--
-- Name: admin_financial_years id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_financial_years ALTER COLUMN id SET DEFAULT nextval('public.admin_financial_years_id_seq'::regclass);


--
-- Name: audit_log id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_log ALTER COLUMN id SET DEFAULT nextval('public.audit_log_id_seq'::regclass);


--
-- Name: books_closure_adjustment_links id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_adjustment_links ALTER COLUMN id SET DEFAULT nextval('public.books_closure_adjustment_links_id_seq'::regclass);


--
-- Name: books_closure_bank_accounts id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_bank_accounts ALTER COLUMN id SET DEFAULT nextval('public.books_closure_bank_accounts_id_seq'::regclass);


--
-- Name: books_closure_bank_statement_lines id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_bank_statement_lines ALTER COLUMN id SET DEFAULT nextval('public.books_closure_bank_statement_lines_id_seq'::regclass);


--
-- Name: books_closure_bank_statements id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_bank_statements ALTER COLUMN id SET DEFAULT nextval('public.books_closure_bank_statements_id_seq'::regclass);


--
-- Name: books_closure_brs_matches id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_brs_matches ALTER COLUMN id SET DEFAULT nextval('public.books_closure_brs_matches_id_seq'::regclass);


--
-- Name: books_closure_evidence id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_evidence ALTER COLUMN id SET DEFAULT nextval('public.books_closure_evidence_id_seq'::regclass);


--
-- Name: books_closure_masters id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_masters ALTER COLUMN id SET DEFAULT nextval('public.books_closure_masters_id_seq'::regclass);


--
-- Name: books_closure_periods id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_periods ALTER COLUMN id SET DEFAULT nextval('public.books_closure_periods_id_seq'::regclass);


--
-- Name: books_closure_tasks id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_tasks ALTER COLUMN id SET DEFAULT nextval('public.books_closure_tasks_id_seq'::regclass);


--
-- Name: books_credit_notes id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_credit_notes ALTER COLUMN id SET DEFAULT nextval('public.books_credit_notes_id_seq'::regclass);


--
-- Name: books_import_audit_log id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_audit_log ALTER COLUMN id SET DEFAULT nextval('public.books_import_audit_log_id_seq'::regclass);


--
-- Name: books_import_batches id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_batches ALTER COLUMN id SET DEFAULT nextval('public.books_import_batches_id_seq'::regclass);


--
-- Name: books_import_missing_items id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_missing_items ALTER COLUMN id SET DEFAULT nextval('public.books_import_missing_items_id_seq'::regclass);


--
-- Name: books_import_staging_purchases id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_staging_purchases ALTER COLUMN id SET DEFAULT nextval('public.books_import_staging_purchases_id_seq'::regclass);


--
-- Name: books_import_staging_sales id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_staging_sales ALTER COLUMN id SET DEFAULT nextval('public.books_import_staging_sales_id_seq'::regclass);


--
-- Name: books_import_transfer_items id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_transfer_items ALTER COLUMN id SET DEFAULT nextval('public.books_import_transfer_items_id_seq'::regclass);


--
-- Name: books_import_update_snapshots id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_update_snapshots ALTER COLUMN id SET DEFAULT nextval('public.books_import_update_snapshots_id_seq'::regclass);


--
-- Name: books_purchases id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_purchases ALTER COLUMN id SET DEFAULT nextval('public.books_purchases_id_seq'::regclass);


--
-- Name: books_records id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_records ALTER COLUMN id SET DEFAULT nextval('public.books_records_id_seq'::regclass);


--
-- Name: books_sales id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_sales ALTER COLUMN id SET DEFAULT nextval('public.books_sales_id_seq'::regclass);


--
-- Name: books_sales_invoices id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_sales_invoices ALTER COLUMN id SET DEFAULT nextval('public.books_sales_invoices_id_seq'::regclass);


--
-- Name: branch_book_mappings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_book_mappings ALTER COLUMN id SET DEFAULT nextval('public.branch_book_mappings_id_seq'::regclass);


--
-- Name: branch_gstin_mappings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_gstin_mappings ALTER COLUMN id SET DEFAULT nextval('public.branch_gstin_mappings_id_seq'::regclass);


--
-- Name: browser_automation_agent_pairings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.browser_automation_agent_pairings ALTER COLUMN id SET DEFAULT nextval('public.browser_automation_agent_pairings_id_seq'::regclass);


--
-- Name: browser_automation_agents id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.browser_automation_agents ALTER COLUMN id SET DEFAULT nextval('public.browser_automation_agents_id_seq'::regclass);


--
-- Name: browser_automation_job_events id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.browser_automation_job_events ALTER COLUMN id SET DEFAULT nextval('public.browser_automation_job_events_id_seq'::regclass);


--
-- Name: browser_automation_jobs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.browser_automation_jobs ALTER COLUMN id SET DEFAULT nextval('public.browser_automation_jobs_id_seq'::regclass);


--
-- Name: builder_execution_logs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_execution_logs ALTER COLUMN id SET DEFAULT nextval('public.builder_execution_logs_id_seq'::regclass);


--
-- Name: builder_outputs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_outputs ALTER COLUMN id SET DEFAULT nextval('public.builder_outputs_id_seq'::regclass);


--
-- Name: builder_portals id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_portals ALTER COLUMN id SET DEFAULT nextval('public.builder_portals_id_seq'::regclass);


--
-- Name: builder_selectors id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_selectors ALTER COLUMN id SET DEFAULT nextval('public.builder_selectors_id_seq'::regclass);


--
-- Name: builder_sessions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_sessions ALTER COLUMN id SET DEFAULT nextval('public.builder_sessions_id_seq'::regclass);


--
-- Name: builder_workflow_runs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_workflow_runs ALTER COLUMN id SET DEFAULT nextval('public.builder_workflow_runs_id_seq'::regclass);


--
-- Name: builder_workflow_steps id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_workflow_steps ALTER COLUMN id SET DEFAULT nextval('public.builder_workflow_steps_id_seq'::regclass);


--
-- Name: builder_workflows id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_workflows ALTER COLUMN id SET DEFAULT nextval('public.builder_workflows_id_seq'::regclass);


--
-- Name: business_user_assignments id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.business_user_assignments ALTER COLUMN id SET DEFAULT nextval('public.business_user_assignments_id_seq'::regclass);


--
-- Name: cash_ledger id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cash_ledger ALTER COLUMN id SET DEFAULT nextval('public.cash_ledger_id_seq'::regclass);


--
-- Name: client_connector_credentials id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_connector_credentials ALTER COLUMN id SET DEFAULT nextval('public.client_connector_credentials_id_seq'::regclass);


--
-- Name: client_gstins id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_gstins ALTER COLUMN id SET DEFAULT nextval('public.client_gstins_id_seq'::regclass);


--
-- Name: clients id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.clients ALTER COLUMN id SET DEFAULT nextval('public.clients_id_seq'::regclass);


--
-- Name: companies id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.companies ALTER COLUMN id SET DEFAULT nextval('public.companies_id_seq'::regclass);


--
-- Name: compliance_period_verifications id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_period_verifications ALTER COLUMN id SET DEFAULT nextval('public.compliance_period_verifications_id_seq'::regclass);


--
-- Name: compliance_settings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_settings ALTER COLUMN id SET DEFAULT nextval('public.compliance_settings_id_seq'::regclass);


--
-- Name: compliance_status_overrides id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_status_overrides ALTER COLUMN id SET DEFAULT nextval('public.compliance_status_overrides_id_seq'::regclass);


--
-- Name: compliance_tds_audit_events id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tds_audit_events ALTER COLUMN id SET DEFAULT nextval('public.compliance_tds_audit_events_id_seq'::regclass);


--
-- Name: compliance_tds_commit_staging_rows id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tds_commit_staging_rows ALTER COLUMN id SET DEFAULT nextval('public.compliance_tds_commit_staging_rows_id_seq'::regclass);


--
-- Name: compliance_tds_exclusion_overrides id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tds_exclusion_overrides ALTER COLUMN id SET DEFAULT nextval('public.compliance_tds_exclusion_overrides_id_seq'::regclass);


--
-- Name: compliance_tds_exclusion_rules id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tds_exclusion_rules ALTER COLUMN id SET DEFAULT nextval('public.compliance_tds_exclusion_rules_id_seq'::regclass);


--
-- Name: compliance_tds_mismatch_alerts id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tds_mismatch_alerts ALTER COLUMN id SET DEFAULT nextval('public.compliance_tds_mismatch_alerts_id_seq'::regclass);


--
-- Name: compliance_tds_pan_verification_downloads id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tds_pan_verification_downloads ALTER COLUMN id SET DEFAULT nextval('public.compliance_tds_pan_verification_downloads_id_seq'::regclass);


--
-- Name: compliance_tds_pan_verification_tokens id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tds_pan_verification_tokens ALTER COLUMN id SET DEFAULT nextval('public.compliance_tds_pan_verification_tokens_id_seq'::regclass);


--
-- Name: compliance_tds_processing_batches id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tds_processing_batches ALTER COLUMN id SET DEFAULT nextval('public.compliance_tds_processing_batches_id_seq'::regclass);


--
-- Name: compliance_tds_records id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tds_records ALTER COLUMN id SET DEFAULT nextval('public.compliance_tds_records_id_seq'::regclass);


--
-- Name: compliance_tds_upload_error_logs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tds_upload_error_logs ALTER COLUMN id SET DEFAULT nextval('public.compliance_tds_upload_error_logs_id_seq'::regclass);


--
-- Name: compliance_tds_upload_logs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tds_upload_logs ALTER COLUMN id SET DEFAULT nextval('public.compliance_tds_upload_logs_id_seq'::regclass);


--
-- Name: compliance_tds_validation_issues id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tds_validation_issues ALTER COLUMN id SET DEFAULT nextval('public.compliance_tds_validation_issues_id_seq'::regclass);


--
-- Name: compliance_traces_conso_request_details id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_traces_conso_request_details ALTER COLUMN id SET DEFAULT nextval('public.compliance_traces_conso_request_details_id_seq'::regclass);


--
-- Name: compliance_traces_deductees id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_traces_deductees ALTER COLUMN id SET DEFAULT nextval('public.compliance_traces_deductees_id_seq'::regclass);


--
-- Name: compliance_traces_files id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_traces_files ALTER COLUMN id SET DEFAULT nextval('public.compliance_traces_files_id_seq'::regclass);


--
-- Name: connector_fetch_logs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.connector_fetch_logs ALTER COLUMN id SET DEFAULT nextval('public.connector_fetch_logs_id_seq'::regclass);


--
-- Name: cost_category_master id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cost_category_master ALTER COLUMN id SET DEFAULT nextval('public.cost_category_master_id_seq'::regclass);


--
-- Name: cost_centre_master id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cost_centre_master ALTER COLUMN id SET DEFAULT nextval('public.cost_centre_master_id_seq'::regclass);


--
-- Name: credit_ledger id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_ledger ALTER COLUMN id SET DEFAULT nextval('public.credit_ledger_id_seq'::regclass);


--
-- Name: daily_stock_movements id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.daily_stock_movements ALTER COLUMN id SET DEFAULT nextval('public.daily_stock_movements_id_seq'::regclass);


--
-- Name: debtor_aging_buckets id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_aging_buckets ALTER COLUMN id SET DEFAULT nextval('public.debtor_aging_buckets_id_seq'::regclass);


--
-- Name: debtor_customer_followup_state id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_customer_followup_state ALTER COLUMN id SET DEFAULT nextval('public.debtor_customer_followup_state_id_seq'::regclass);


--
-- Name: debtor_customers id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_customers ALTER COLUMN id SET DEFAULT nextval('public.debtor_customers_id_seq'::regclass);


--
-- Name: debtor_exclusion_rules id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_exclusion_rules ALTER COLUMN id SET DEFAULT nextval('public.debtor_exclusion_rules_id_seq'::regclass);


--
-- Name: debtor_followup_categories id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_followup_categories ALTER COLUMN id SET DEFAULT nextval('public.debtor_followup_categories_id_seq'::regclass);


--
-- Name: debtor_followup_history id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_followup_history ALTER COLUMN id SET DEFAULT nextval('public.debtor_followup_history_id_seq'::regclass);


--
-- Name: debtor_holidays id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_holidays ALTER COLUMN id SET DEFAULT nextval('public.debtor_holidays_id_seq'::regclass);


--
-- Name: debtor_sales_rep_mappings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_sales_rep_mappings ALTER COLUMN id SET DEFAULT nextval('public.debtor_sales_rep_mappings_id_seq'::regclass);


--
-- Name: debtor_sales_reps id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_sales_reps ALTER COLUMN id SET DEFAULT nextval('public.debtor_sales_reps_id_seq'::regclass);


--
-- Name: debtor_transactions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_transactions ALTER COLUMN id SET DEFAULT nextval('public.debtor_transactions_id_seq'::regclass);


--
-- Name: debtor_upload_batches id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_upload_batches ALTER COLUMN id SET DEFAULT nextval('public.debtor_upload_batches_id_seq'::regclass);


--
-- Name: disclosure_checklists id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.disclosure_checklists ALTER COLUMN id SET DEFAULT nextval('public.disclosure_checklists_id_seq'::regclass);


--
-- Name: disclosure_items id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.disclosure_items ALTER COLUMN id SET DEFAULT nextval('public.disclosure_items_id_seq'::regclass);


--
-- Name: documents id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents ALTER COLUMN id SET DEFAULT nextval('public.documents_id_seq'::regclass);


--
-- Name: downloaded_documents id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.downloaded_documents ALTER COLUMN id SET DEFAULT nextval('public.downloaded_documents_id_seq'::regclass);


--
-- Name: e_invoice_data id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.e_invoice_data ALTER COLUMN id SET DEFAULT nextval('public.e_invoice_data_id_seq'::regclass);


--
-- Name: einvoice_books_tags id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.einvoice_books_tags ALTER COLUMN id SET DEFAULT nextval('public.einvoice_books_tags_id_seq'::regclass);


--
-- Name: entity_books id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.entity_books ALTER COLUMN id SET DEFAULT nextval('public.entity_books_id_seq'::regclass);


--
-- Name: entity_branches id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.entity_branches ALTER COLUMN id SET DEFAULT nextval('public.entity_branches_id_seq'::regclass);


--
-- Name: entity_gstins id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.entity_gstins ALTER COLUMN id SET DEFAULT nextval('public.entity_gstins_id_seq'::regclass);


--
-- Name: external_connector_client_access id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_connector_client_access ALTER COLUMN id SET DEFAULT nextval('public.external_connector_client_access_id_seq'::regclass);


--
-- Name: external_connectors id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_connectors ALTER COLUMN id SET DEFAULT nextval('public.external_connectors_id_seq'::regclass);


--
-- Name: financial_annexures id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.financial_annexures ALTER COLUMN id SET DEFAULT nextval('public.financial_annexures_id_seq'::regclass);


--
-- Name: financial_line_items id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.financial_line_items ALTER COLUMN id SET DEFAULT nextval('public.financial_line_items_id_seq'::regclass);


--
-- Name: financial_notes id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.financial_notes ALTER COLUMN id SET DEFAULT nextval('public.financial_notes_id_seq'::regclass);


--
-- Name: financial_periods id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.financial_periods ALTER COLUMN id SET DEFAULT nextval('public.financial_periods_id_seq'::regclass);


--
-- Name: financial_years id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.financial_years ALTER COLUMN id SET DEFAULT nextval('public.financial_years_id_seq'::regclass);


--
-- Name: form_3cd_report_audit_log id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.form_3cd_report_audit_log ALTER COLUMN id SET DEFAULT nextval('public.form_3cd_report_audit_log_id_seq'::regclass);


--
-- Name: form_3cd_report_rows id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.form_3cd_report_rows ALTER COLUMN id SET DEFAULT nextval('public.form_3cd_report_rows_id_seq'::regclass);


--
-- Name: form_3cd_reports id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.form_3cd_reports ALTER COLUMN id SET DEFAULT nextval('public.form_3cd_reports_id_seq'::regclass);


--
-- Name: global_users id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.global_users ALTER COLUMN id SET DEFAULT nextval('public.global_users_id_seq'::regclass);


--
-- Name: godown_master id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.godown_master ALTER COLUMN id SET DEFAULT nextval('public.godown_master_id_seq'::regclass);


--
-- Name: group_master id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_master ALTER COLUMN id SET DEFAULT nextval('public.group_master_id_seq'::regclass);


--
-- Name: gst_activity_log id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_activity_log ALTER COLUMN id SET DEFAULT nextval('public.gst_activity_log_id_seq'::regclass);


--
-- Name: gst_client_compliance_profiles id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_client_compliance_profiles ALTER COLUMN id SET DEFAULT nextval('public.gst_client_compliance_profiles_id_seq'::regclass);


--
-- Name: gst_filing_summary id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_filing_summary ALTER COLUMN id SET DEFAULT nextval('public.gst_filing_summary_id_seq'::regclass);


--
-- Name: gst_month_close_events id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_month_close_events ALTER COLUMN id SET DEFAULT nextval('public.gst_month_close_events_id_seq'::regclass);


--
-- Name: gst_month_close_status id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_month_close_status ALTER COLUMN id SET DEFAULT nextval('public.gst_month_close_status_id_seq'::regclass);


--
-- Name: gst_pmt06_challans id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_pmt06_challans ALTER COLUMN id SET DEFAULT nextval('public.gst_pmt06_challans_id_seq'::regclass);


--
-- Name: gst_portal_download_files id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_portal_download_files ALTER COLUMN id SET DEFAULT nextval('public.gst_portal_download_files_id_seq'::regclass);


--
-- Name: gstr1_books_tags id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr1_books_tags ALTER COLUMN id SET DEFAULT nextval('public.gstr1_books_tags_id_seq'::regclass);


--
-- Name: gstr1_data id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr1_data ALTER COLUMN id SET DEFAULT nextval('public.gstr1_data_id_seq'::regclass);


--
-- Name: gstr2b_data id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr2b_data ALTER COLUMN id SET DEFAULT nextval('public.gstr2b_data_id_seq'::regclass);


--
-- Name: gstr2b_purchases_tags id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr2b_purchases_tags ALTER COLUMN id SET DEFAULT nextval('public.gstr2b_purchases_tags_id_seq'::regclass);


--
-- Name: gstr3b_data id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr3b_data ALTER COLUMN id SET DEFAULT nextval('public.gstr3b_data_id_seq'::regclass);


--
-- Name: ims_action_approval_requests id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ims_action_approval_requests ALTER COLUMN id SET DEFAULT nextval('public.ims_action_approval_requests_id_seq'::regclass);


--
-- Name: ims_action_history id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ims_action_history ALTER COLUMN id SET DEFAULT nextval('public.ims_action_history_id_seq'::regclass);


--
-- Name: ims_actions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ims_actions ALTER COLUMN id SET DEFAULT nextval('public.ims_actions_id_seq'::regclass);


--
-- Name: income_tax_epay_applicable_acts id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.income_tax_epay_applicable_acts ALTER COLUMN id SET DEFAULT nextval('public.income_tax_epay_applicable_acts_id_seq'::regclass);


--
-- Name: income_tax_epay_tax_rows id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.income_tax_epay_tax_rows ALTER COLUMN id SET DEFAULT nextval('public.income_tax_epay_tax_rows_id_seq'::regclass);


--
-- Name: income_tax_filed_form_details id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.income_tax_filed_form_details ALTER COLUMN id SET DEFAULT nextval('public.income_tax_filed_form_details_id_seq'::regclass);


--
-- Name: income_tax_filed_forms id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.income_tax_filed_forms ALTER COLUMN id SET DEFAULT nextval('public.income_tax_filed_forms_id_seq'::regclass);


--
-- Name: income_tax_form26as_options id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.income_tax_form26as_options ALTER COLUMN id SET DEFAULT nextval('public.income_tax_form26as_options_id_seq'::regclass);


--
-- Name: income_tax_saved_files id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.income_tax_saved_files ALTER COLUMN id SET DEFAULT nextval('public.income_tax_saved_files_id_seq'::regclass);


--
-- Name: kyc_contacts id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kyc_contacts ALTER COLUMN id SET DEFAULT nextval('public.kyc_contacts_id_seq'::regclass);


--
-- Name: kyc_parties id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kyc_parties ALTER COLUMN id SET DEFAULT nextval('public.kyc_parties_id_seq'::regclass);


--
-- Name: kyc_registrations id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kyc_registrations ALTER COLUMN id SET DEFAULT nextval('public.kyc_registrations_id_seq'::regclass);


--
-- Name: ledger_master id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ledger_master ALTER COLUMN id SET DEFAULT nextval('public.ledger_master_id_seq'::regclass);


--
-- Name: liability_ledger id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.liability_ledger ALTER COLUMN id SET DEFAULT nextval('public.liability_ledger_id_seq'::regclass);


--
-- Name: license_activity_logs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.license_activity_logs ALTER COLUMN id SET DEFAULT nextval('public.license_activity_logs_id_seq'::regclass);


--
-- Name: license_allowed_access id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.license_allowed_access ALTER COLUMN id SET DEFAULT nextval('public.license_allowed_access_id_seq'::regclass);


--
-- Name: license_user_links id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.license_user_links ALTER COLUMN id SET DEFAULT nextval('public.license_user_links_id_seq'::regclass);


--
-- Name: licenses id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.licenses ALTER COLUMN id SET DEFAULT nextval('public.licenses_id_seq'::regclass);


--
-- Name: lower_no_deduction id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lower_no_deduction ALTER COLUMN id SET DEFAULT nextval('public.lower_no_deduction_id_seq'::regclass);


--
-- Name: mapping_rules id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mapping_rules ALTER COLUMN id SET DEFAULT nextval('public.mapping_rules_id_seq'::regclass);


--
-- Name: mapping_templates id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mapping_templates ALTER COLUMN id SET DEFAULT nextval('public.mapping_templates_id_seq'::regclass);


--
-- Name: master_admin_otps id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.master_admin_otps ALTER COLUMN id SET DEFAULT nextval('public.master_admin_otps_id_seq'::regclass);


--
-- Name: master_admin_sessions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.master_admin_sessions ALTER COLUMN id SET DEFAULT nextval('public.master_admin_sessions_id_seq'::regclass);


--
-- Name: metalco_mis_category id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_category ALTER COLUMN id SET DEFAULT nextval('public.metalco_mis_category_id_seq'::regclass);


--
-- Name: metalco_mis_cost_centre id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_cost_centre ALTER COLUMN id SET DEFAULT nextval('public.metalco_mis_cost_centre_id_seq'::regclass);


--
-- Name: metalco_mis_cost_centre_mapping id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_cost_centre_mapping ALTER COLUMN id SET DEFAULT nextval('public.metalco_mis_cost_centre_mapping_id_seq'::regclass);


--
-- Name: metalco_mis_ledger id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_ledger ALTER COLUMN id SET DEFAULT nextval('public.metalco_mis_ledger_id_seq'::regclass);


--
-- Name: metalco_mis_ledger_mapping id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_ledger_mapping ALTER COLUMN id SET DEFAULT nextval('public.metalco_mis_ledger_mapping_id_seq'::regclass);


--
-- Name: metalco_mis_structure_item id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_structure_item ALTER COLUMN id SET DEFAULT nextval('public.metalco_mis_structure_item_id_seq'::regclass);


--
-- Name: metalco_mis_transaction id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_transaction ALTER COLUMN id SET DEFAULT nextval('public.metalco_mis_transaction_id_seq'::regclass);


--
-- Name: metalco_mis_voucher_type id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_voucher_type ALTER COLUMN id SET DEFAULT nextval('public.metalco_mis_voucher_type_id_seq'::regclass);


--
-- Name: metalco_mis_voucher_type_mapping id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_voucher_type_mapping ALTER COLUMN id SET DEFAULT nextval('public.metalco_mis_voucher_type_mapping_id_seq'::regclass);


--
-- Name: otp_codes id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.otp_codes ALTER COLUMN id SET DEFAULT nextval('public.otp_codes_id_seq'::regclass);


--
-- Name: payroll_approval_requests id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_approval_requests ALTER COLUMN id SET DEFAULT nextval('public.payroll_approval_requests_id_seq'::regclass);


--
-- Name: payroll_attendance_import_batches id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_attendance_import_batches ALTER COLUMN id SET DEFAULT nextval('public.payroll_attendance_import_batches_id_seq'::regclass);


--
-- Name: payroll_attendance_records id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_attendance_records ALTER COLUMN id SET DEFAULT nextval('public.payroll_attendance_records_id_seq'::regclass);


--
-- Name: payroll_comp_off_requests id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_comp_off_requests ALTER COLUMN id SET DEFAULT nextval('public.payroll_comp_off_requests_id_seq'::regclass);


--
-- Name: payroll_company_details id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_company_details ALTER COLUMN id SET DEFAULT nextval('public.payroll_company_details_id_seq'::regclass);


--
-- Name: payroll_employee_loans_advances id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_employee_loans_advances ALTER COLUMN id SET DEFAULT nextval('public.payroll_employee_loans_advances_id_seq'::regclass);


--
-- Name: payroll_employee_salary_assignments id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_employee_salary_assignments ALTER COLUMN id SET DEFAULT nextval('public.payroll_employee_salary_assignments_id_seq'::regclass);


--
-- Name: payroll_leave_applications id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_leave_applications ALTER COLUMN id SET DEFAULT nextval('public.payroll_leave_applications_id_seq'::regclass);


--
-- Name: payroll_leave_balances id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_leave_balances ALTER COLUMN id SET DEFAULT nextval('public.payroll_leave_balances_id_seq'::regclass);


--
-- Name: payroll_leave_ledger id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_leave_ledger ALTER COLUMN id SET DEFAULT nextval('public.payroll_leave_ledger_id_seq'::regclass);


--
-- Name: payroll_master_records id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_master_records ALTER COLUMN id SET DEFAULT nextval('public.payroll_master_records_id_seq'::regclass);


--
-- Name: payroll_missed_punch_requests id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_missed_punch_requests ALTER COLUMN id SET DEFAULT nextval('public.payroll_missed_punch_requests_id_seq'::regclass);


--
-- Name: payroll_monthly_processing id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_monthly_processing ALTER COLUMN id SET DEFAULT nextval('public.payroll_monthly_processing_id_seq'::regclass);


--
-- Name: payroll_notifications id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_notifications ALTER COLUMN id SET DEFAULT nextval('public.payroll_notifications_id_seq'::regclass);


--
-- Name: payroll_payment_records id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_payment_records ALTER COLUMN id SET DEFAULT nextval('public.payroll_payment_records_id_seq'::regclass);


--
-- Name: payroll_payout_batches id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_payout_batches ALTER COLUMN id SET DEFAULT nextval('public.payroll_payout_batches_id_seq'::regclass);


--
-- Name: payroll_payout_lines id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_payout_lines ALTER COLUMN id SET DEFAULT nextval('public.payroll_payout_lines_id_seq'::regclass);


--
-- Name: payroll_payout_settings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_payout_settings ALTER COLUMN id SET DEFAULT nextval('public.payroll_payout_settings_id_seq'::regclass);


--
-- Name: payroll_processing_audit_logs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_processing_audit_logs ALTER COLUMN id SET DEFAULT nextval('public.payroll_processing_audit_logs_id_seq'::regclass);


--
-- Name: payroll_reimbursements id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_reimbursements ALTER COLUMN id SET DEFAULT nextval('public.payroll_reimbursements_id_seq'::regclass);


--
-- Name: payroll_report_exports id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_report_exports ALTER COLUMN id SET DEFAULT nextval('public.payroll_report_exports_id_seq'::regclass);


--
-- Name: payroll_salary_advice_batches id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_salary_advice_batches ALTER COLUMN id SET DEFAULT nextval('public.payroll_salary_advice_batches_id_seq'::regclass);


--
-- Name: payroll_salary_advice_lines id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_salary_advice_lines ALTER COLUMN id SET DEFAULT nextval('public.payroll_salary_advice_lines_id_seq'::regclass);


--
-- Name: payroll_salary_components id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_salary_components ALTER COLUMN id SET DEFAULT nextval('public.payroll_salary_components_id_seq'::regclass);


--
-- Name: payroll_salary_import_logs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_salary_import_logs ALTER COLUMN id SET DEFAULT nextval('public.payroll_salary_import_logs_id_seq'::regclass);


--
-- Name: payroll_salary_statutory_rules id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_salary_statutory_rules ALTER COLUMN id SET DEFAULT nextval('public.payroll_salary_statutory_rules_id_seq'::regclass);


--
-- Name: payroll_salary_structures id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_salary_structures ALTER COLUMN id SET DEFAULT nextval('public.payroll_salary_structures_id_seq'::regclass);


--
-- Name: payroll_ticket_comments id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_ticket_comments ALTER COLUMN id SET DEFAULT nextval('public.payroll_ticket_comments_id_seq'::regclass);


--
-- Name: payroll_tickets id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_tickets ALTER COLUMN id SET DEFAULT nextval('public.payroll_tickets_id_seq'::regclass);


--
-- Name: payroll_vouchers id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_vouchers ALTER COLUMN id SET DEFAULT nextval('public.payroll_vouchers_id_seq'::regclass);


--
-- Name: payroll_wfh_requests id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_wfh_requests ALTER COLUMN id SET DEFAULT nextval('public.payroll_wfh_requests_id_seq'::regclass);


--
-- Name: period_locks id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.period_locks ALTER COLUMN id SET DEFAULT nextval('public.period_locks_id_seq'::regclass);


--
-- Name: permissions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.permissions ALTER COLUMN id SET DEFAULT nextval('public.permissions_id_seq'::regclass);


--
-- Name: raw_xml_store id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.raw_xml_store ALTER COLUMN id SET DEFAULT nextval('public.raw_xml_store_id_seq'::regclass);


--
-- Name: requested_download_rows_cache id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.requested_download_rows_cache ALTER COLUMN id SET DEFAULT nextval('public.requested_download_rows_cache_id_seq'::regclass);


--
-- Name: retail_mis_connector_snapshot id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_connector_snapshot ALTER COLUMN id SET DEFAULT nextval('public.retail_mis_connector_snapshot_id_seq'::regclass);


--
-- Name: retail_mis_cost_centre id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_cost_centre ALTER COLUMN id SET DEFAULT nextval('public.retail_mis_cost_centre_id_seq'::regclass);


--
-- Name: retail_mis_cost_centre_mapping id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_cost_centre_mapping ALTER COLUMN id SET DEFAULT nextval('public.retail_mis_cost_centre_mapping_id_seq'::regclass);


--
-- Name: retail_mis_import_audit id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_import_audit ALTER COLUMN id SET DEFAULT nextval('public.retail_mis_import_audit_id_seq'::regclass);


--
-- Name: retail_mis_ledger id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_ledger ALTER COLUMN id SET DEFAULT nextval('public.retail_mis_ledger_id_seq'::regclass);


--
-- Name: retail_mis_ledger_connector_snapshot id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_ledger_connector_snapshot ALTER COLUMN id SET DEFAULT nextval('public.retail_mis_ledger_connector_snapshot_id_seq'::regclass);


--
-- Name: retail_mis_ledger_mapping id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_ledger_mapping ALTER COLUMN id SET DEFAULT nextval('public.retail_mis_ledger_mapping_id_seq'::regclass);


--
-- Name: retail_mis_master id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_master ALTER COLUMN id SET DEFAULT nextval('public.retail_mis_master_id_seq'::regclass);


--
-- Name: retail_mis_structure_item id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_structure_item ALTER COLUMN id SET DEFAULT nextval('public.retail_mis_structure_item_id_seq'::regclass);


--
-- Name: retail_mis_structure_library_item id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_structure_library_item ALTER COLUMN id SET DEFAULT nextval('public.retail_mis_structure_library_item_id_seq'::regclass);


--
-- Name: retail_mis_structure_order_audit id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_structure_order_audit ALTER COLUMN id SET DEFAULT nextval('public.retail_mis_structure_order_audit_id_seq'::regclass);


--
-- Name: role_permissions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_permissions ALTER COLUMN id SET DEFAULT nextval('public.role_permissions_id_seq'::regclass);


--
-- Name: roles id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.roles ALTER COLUMN id SET DEFAULT nextval('public.roles_id_seq'::regclass);


--
-- Name: statement_status_rows_cache id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.statement_status_rows_cache ALTER COLUMN id SET DEFAULT nextval('public.statement_status_rows_cache_id_seq'::regclass);


--
-- Name: stock_item_master id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_item_master ALTER COLUMN id SET DEFAULT nextval('public.stock_item_master_id_seq'::regclass);


--
-- Name: stock_value_adjustment_allocations id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_value_adjustment_allocations ALTER COLUMN id SET DEFAULT nextval('public.stock_value_adjustment_allocations_id_seq'::regclass);


--
-- Name: stock_value_adjustment_tags id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_value_adjustment_tags ALTER COLUMN id SET DEFAULT nextval('public.stock_value_adjustment_tags_id_seq'::regclass);


--
-- Name: sync_agent_jobs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_agent_jobs ALTER COLUMN id SET DEFAULT nextval('public.sync_agent_jobs_id_seq'::regclass);


--
-- Name: sync_agent_registrations id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_agent_registrations ALTER COLUMN id SET DEFAULT nextval('public.sync_agent_registrations_id_seq'::regclass);


--
-- Name: sync_collector_pairings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_collector_pairings ALTER COLUMN id SET DEFAULT nextval('public.sync_collector_pairings_id_seq'::regclass);


--
-- Name: sync_offline_sources id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_offline_sources ALTER COLUMN id SET DEFAULT nextval('public.sync_offline_sources_id_seq'::regclass);


--
-- Name: sync_runs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_runs ALTER COLUMN id SET DEFAULT nextval('public.sync_runs_id_seq'::regclass);


--
-- Name: system_settings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.system_settings ALTER COLUMN id SET DEFAULT nextval('public.system_settings_id_seq'::regclass);


--
-- Name: tally_voucher_ledger_line_imports id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tally_voucher_ledger_line_imports ALTER COLUMN id SET DEFAULT nextval('public.tally_voucher_ledger_line_imports_id_seq'::regclass);


--
-- Name: tb_versions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tb_versions ALTER COLUMN id SET DEFAULT nextval('public.tb_versions_id_seq'::regclass);


--
-- Name: tds_applicability_master id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_applicability_master ALTER COLUMN id SET DEFAULT nextval('public.tds_applicability_master_id_seq'::regclass);


--
-- Name: tds_books_row id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_books_row ALTER COLUMN id SET DEFAULT nextval('public.tds_books_row_id_seq'::regclass);


--
-- Name: tds_challan id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_challan ALTER COLUMN id SET DEFAULT nextval('public.tds_challan_id_seq'::regclass);


--
-- Name: tds_deductor_detail id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_deductor_detail ALTER COLUMN id SET DEFAULT nextval('public.tds_deductor_detail_id_seq'::regclass);


--
-- Name: tds_filing_audit_logs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_audit_logs ALTER COLUMN id SET DEFAULT nextval('public.tds_filing_audit_logs_id_seq'::regclass);


--
-- Name: tds_filing_challan_allocations id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_challan_allocations ALTER COLUMN id SET DEFAULT nextval('public.tds_filing_challan_allocations_id_seq'::regclass);


--
-- Name: tds_filing_challans id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_challans ALTER COLUMN id SET DEFAULT nextval('public.tds_filing_challans_id_seq'::regclass);


--
-- Name: tds_filing_consolidated_files id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_consolidated_files ALTER COLUMN id SET DEFAULT nextval('public.tds_filing_consolidated_files_id_seq'::regclass);


--
-- Name: tds_filing_correction_returns id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_correction_returns ALTER COLUMN id SET DEFAULT nextval('public.tds_filing_correction_returns_id_seq'::regclass);


--
-- Name: tds_filing_correction_versions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_correction_versions ALTER COLUMN id SET DEFAULT nextval('public.tds_filing_correction_versions_id_seq'::regclass);


--
-- Name: tds_filing_deductee_transactions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_deductee_transactions ALTER COLUMN id SET DEFAULT nextval('public.tds_filing_deductee_transactions_id_seq'::regclass);


--
-- Name: tds_filing_deductors id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_deductors ALTER COLUMN id SET DEFAULT nextval('public.tds_filing_deductors_id_seq'::regclass);


--
-- Name: tds_filing_employees id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_employees ALTER COLUMN id SET DEFAULT nextval('public.tds_filing_employees_id_seq'::regclass);


--
-- Name: tds_filing_export_history id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_export_history ALTER COLUMN id SET DEFAULT nextval('public.tds_filing_export_history_id_seq'::regclass);


--
-- Name: tds_filing_form16_records id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_form16_records ALTER COLUMN id SET DEFAULT nextval('public.tds_filing_form16_records_id_seq'::regclass);


--
-- Name: tds_filing_form16a_records id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_form16a_records ALTER COLUMN id SET DEFAULT nextval('public.tds_filing_form16a_records_id_seq'::regclass);


--
-- Name: tds_filing_fvu_error_reports id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_fvu_error_reports ALTER COLUMN id SET DEFAULT nextval('public.tds_filing_fvu_error_reports_id_seq'::regclass);


--
-- Name: tds_filing_fvu_files id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_fvu_files ALTER COLUMN id SET DEFAULT nextval('public.tds_filing_fvu_files_id_seq'::regclass);


--
-- Name: tds_filing_import_history id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_import_history ALTER COLUMN id SET DEFAULT nextval('public.tds_filing_import_history_id_seq'::regclass);


--
-- Name: tds_filing_investment_declarations id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_investment_declarations ALTER COLUMN id SET DEFAULT nextval('public.tds_filing_investment_declarations_id_seq'::regclass);


--
-- Name: tds_filing_justification_reports id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_justification_reports ALTER COLUMN id SET DEFAULT nextval('public.tds_filing_justification_reports_id_seq'::regclass);


--
-- Name: tds_filing_lower_deduction_certificates id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_lower_deduction_certificates ALTER COLUMN id SET DEFAULT nextval('public.tds_filing_lower_deduction_certificates_id_seq'::regclass);


--
-- Name: tds_filing_report_snapshots id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_report_snapshots ALTER COLUMN id SET DEFAULT nextval('public.tds_filing_report_snapshots_id_seq'::regclass);


--
-- Name: tds_filing_return_files id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_return_files ALTER COLUMN id SET DEFAULT nextval('public.tds_filing_return_files_id_seq'::regclass);


--
-- Name: tds_filing_salary_details id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_salary_details ALTER COLUMN id SET DEFAULT nextval('public.tds_filing_salary_details_id_seq'::regclass);


--
-- Name: tds_filing_setups id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_setups ALTER COLUMN id SET DEFAULT nextval('public.tds_filing_setups_id_seq'::regclass);


--
-- Name: tds_filing_status_history id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_status_history ALTER COLUMN id SET DEFAULT nextval('public.tds_filing_status_history_id_seq'::regclass);


--
-- Name: tds_filing_tax_computations id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_tax_computations ALTER COLUMN id SET DEFAULT nextval('public.tds_filing_tax_computations_id_seq'::regclass);


--
-- Name: tds_filing_validation_errors id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_validation_errors ALTER COLUMN id SET DEFAULT nextval('public.tds_filing_validation_errors_id_seq'::regclass);


--
-- Name: tds_filing_vendors id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_vendors ALTER COLUMN id SET DEFAULT nextval('public.tds_filing_vendors_id_seq'::regclass);


--
-- Name: tds_form26as_row id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_form26as_row ALTER COLUMN id SET DEFAULT nextval('public.tds_form26as_row_id_seq'::regclass);


--
-- Name: tds_lower_deduction_certificate id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_lower_deduction_certificate ALTER COLUMN id SET DEFAULT nextval('public.tds_lower_deduction_certificate_id_seq'::regclass);


--
-- Name: tds_nature_of_transaction id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_nature_of_transaction ALTER COLUMN id SET DEFAULT nextval('public.tds_nature_of_transaction_id_seq'::regclass);


--
-- Name: tds_payable_ledger id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_payable_ledger ALTER COLUMN id SET DEFAULT nextval('public.tds_payable_ledger_id_seq'::regclass);


--
-- Name: tds_person_master id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_person_master ALTER COLUMN id SET DEFAULT nextval('public.tds_person_master_id_seq'::regclass);


--
-- Name: tds_portal_payment_history id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_portal_payment_history ALTER COLUMN id SET DEFAULT nextval('public.tds_portal_payment_history_id_seq'::regclass);


--
-- Name: tds_reconciliation_result id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_reconciliation_result ALTER COLUMN id SET DEFAULT nextval('public.tds_reconciliation_result_id_seq'::regclass);


--
-- Name: tds_reconciliation_run id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_reconciliation_run ALTER COLUMN id SET DEFAULT nextval('public.tds_reconciliation_run_id_seq'::regclass);


--
-- Name: tds_traces_conso_row id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_traces_conso_row ALTER COLUMN id SET DEFAULT nextval('public.tds_traces_conso_row_id_seq'::regclass);


--
-- Name: tds_traces_conversion id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_traces_conversion ALTER COLUMN id SET DEFAULT nextval('public.tds_traces_conversion_id_seq'::regclass);


--
-- Name: tds_upload_batch id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_upload_batch ALTER COLUMN id SET DEFAULT nextval('public.tds_upload_batch_id_seq'::regclass);


--
-- Name: team_activity_logs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_activity_logs ALTER COLUMN id SET DEFAULT nextval('public.team_activity_logs_id_seq'::regclass);


--
-- Name: team_approval_audit_logs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_approval_audit_logs ALTER COLUMN id SET DEFAULT nextval('public.team_approval_audit_logs_id_seq'::regclass);


--
-- Name: team_approvals id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_approvals ALTER COLUMN id SET DEFAULT nextval('public.team_approvals_id_seq'::regclass);


--
-- Name: team_attachments id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_attachments ALTER COLUMN id SET DEFAULT nextval('public.team_attachments_id_seq'::regclass);


--
-- Name: team_chat_messages id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_chat_messages ALTER COLUMN id SET DEFAULT nextval('public.team_chat_messages_id_seq'::regclass);


--
-- Name: team_chat_thread_members id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_chat_thread_members ALTER COLUMN id SET DEFAULT nextval('public.team_chat_thread_members_id_seq'::regclass);


--
-- Name: team_chat_threads id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_chat_threads ALTER COLUMN id SET DEFAULT nextval('public.team_chat_threads_id_seq'::regclass);


--
-- Name: team_checklist_assignments id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_checklist_assignments ALTER COLUMN id SET DEFAULT nextval('public.team_checklist_assignments_id_seq'::regclass);


--
-- Name: team_checklist_holidays id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_checklist_holidays ALTER COLUMN id SET DEFAULT nextval('public.team_checklist_holidays_id_seq'::regclass);


--
-- Name: team_checklist_items id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_checklist_items ALTER COLUMN id SET DEFAULT nextval('public.team_checklist_items_id_seq'::regclass);


--
-- Name: team_checklist_occurrences id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_checklist_occurrences ALTER COLUMN id SET DEFAULT nextval('public.team_checklist_occurrences_id_seq'::regclass);


--
-- Name: team_clients id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_clients ALTER COLUMN id SET DEFAULT nextval('public.team_clients_id_seq'::regclass);


--
-- Name: team_notifications id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_notifications ALTER COLUMN id SET DEFAULT nextval('public.team_notifications_id_seq'::regclass);


--
-- Name: team_project_clients id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_project_clients ALTER COLUMN id SET DEFAULT nextval('public.team_project_clients_id_seq'::regclass);


--
-- Name: team_project_members id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_project_members ALTER COLUMN id SET DEFAULT nextval('public.team_project_members_id_seq'::regclass);


--
-- Name: team_project_settings id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_project_settings ALTER COLUMN id SET DEFAULT nextval('public.team_project_settings_id_seq'::regclass);


--
-- Name: team_projects id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_projects ALTER COLUMN id SET DEFAULT nextval('public.team_projects_id_seq'::regclass);


--
-- Name: team_recurring_exceptions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_recurring_exceptions ALTER COLUMN id SET DEFAULT nextval('public.team_recurring_exceptions_id_seq'::regclass);


--
-- Name: team_recurring_series id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_recurring_series ALTER COLUMN id SET DEFAULT nextval('public.team_recurring_series_id_seq'::regclass);


--
-- Name: team_saved_views id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_saved_views ALTER COLUMN id SET DEFAULT nextval('public.team_saved_views_id_seq'::regclass);


--
-- Name: team_share_links id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_share_links ALTER COLUMN id SET DEFAULT nextval('public.team_share_links_id_seq'::regclass);


--
-- Name: team_task_collaborators id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_task_collaborators ALTER COLUMN id SET DEFAULT nextval('public.team_task_collaborators_id_seq'::regclass);


--
-- Name: team_task_project_links id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_task_project_links ALTER COLUMN id SET DEFAULT nextval('public.team_task_project_links_id_seq'::regclass);


--
-- Name: team_tasks id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_tasks ALTER COLUMN id SET DEFAULT nextval('public.team_tasks_id_seq'::regclass);


--
-- Name: tenant_groups id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenant_groups ALTER COLUMN id SET DEFAULT nextval('public.tenant_groups_id_seq'::regclass);


--
-- Name: trace_accounts id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trace_accounts ALTER COLUMN id SET DEFAULT nextval('public.trace_accounts_id_seq'::regclass);


--
-- Name: trace_download_requests id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trace_download_requests ALTER COLUMN id SET DEFAULT nextval('public.trace_download_requests_id_seq'::regclass);


--
-- Name: trace_downloads id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trace_downloads ALTER COLUMN id SET DEFAULT nextval('public.trace_downloads_id_seq'::regclass);


--
-- Name: trace_job_logs id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trace_job_logs ALTER COLUMN id SET DEFAULT nextval('public.trace_job_logs_id_seq'::regclass);


--
-- Name: trace_sessions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trace_sessions ALTER COLUMN id SET DEFAULT nextval('public.trace_sessions_id_seq'::regclass);


--
-- Name: trace_statement_status id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trace_statement_status ALTER COLUMN id SET DEFAULT nextval('public.trace_statement_status_id_seq'::regclass);


--
-- Name: trace_statements id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trace_statements ALTER COLUMN id SET DEFAULT nextval('public.trace_statements_id_seq'::regclass);


--
-- Name: traces_fetched_data id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.traces_fetched_data ALTER COLUMN id SET DEFAULT nextval('public.traces_fetched_data_id_seq'::regclass);


--
-- Name: trial_balance_lines id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trial_balance_lines ALTER COLUMN id SET DEFAULT nextval('public.trial_balance_lines_id_seq'::regclass);


--
-- Name: trial_balances id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trial_balances ALTER COLUMN id SET DEFAULT nextval('public.trial_balances_id_seq'::regclass);


--
-- Name: unit_master id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.unit_master ALTER COLUMN id SET DEFAULT nextval('public.unit_master_id_seq'::regclass);


--
-- Name: upload_validations id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.upload_validations ALTER COLUMN id SET DEFAULT nextval('public.upload_validations_id_seq'::regclass);


--
-- Name: uploads id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.uploads ALTER COLUMN id SET DEFAULT nextval('public.uploads_id_seq'::regclass);


--
-- Name: user_allowed_access id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_allowed_access ALTER COLUMN id SET DEFAULT nextval('public.user_allowed_access_id_seq'::regclass);


--
-- Name: user_allowed_features id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_allowed_features ALTER COLUMN id SET DEFAULT nextval('public.user_allowed_features_id_seq'::regclass);


--
-- Name: user_permissions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_permissions ALTER COLUMN id SET DEFAULT nextval('public.user_permissions_id_seq'::regclass);


--
-- Name: user_roles id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles ALTER COLUMN id SET DEFAULT nextval('public.user_roles_id_seq'::regclass);


--
-- Name: user_sessions id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_sessions ALTER COLUMN id SET DEFAULT nextval('public.user_sessions_id_seq'::regclass);


--
-- Name: users id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users ALTER COLUMN id SET DEFAULT nextval('public.users_id_seq'::regclass);


--
-- Name: voucher_cost_allocations id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_cost_allocations ALTER COLUMN id SET DEFAULT nextval('public.voucher_cost_allocations_id_seq'::regclass);


--
-- Name: voucher_header id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_header ALTER COLUMN id SET DEFAULT nextval('public.voucher_header_id_seq'::regclass);


--
-- Name: voucher_inventory_lines id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_inventory_lines ALTER COLUMN id SET DEFAULT nextval('public.voucher_inventory_lines_id_seq'::regclass);


--
-- Name: voucher_ledger_lines id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_ledger_lines ALTER COLUMN id SET DEFAULT nextval('public.voucher_ledger_lines_id_seq'::regclass);


--
-- Name: voucher_tax_lines id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_tax_lines ALTER COLUMN id SET DEFAULT nextval('public.voucher_tax_lines_id_seq'::regclass);


--
-- Name: voucher_type_master id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_type_master ALTER COLUMN id SET DEFAULT nextval('public.voucher_type_master_id_seq'::regclass);


--
-- Name: workspace_licenses id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_licenses ALTER COLUMN id SET DEFAULT nextval('public.workspace_licenses_id_seq'::regclass);


--
-- Name: workspace_members id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_members ALTER COLUMN id SET DEFAULT nextval('public.workspace_members_id_seq'::regclass);


--
-- Name: workspace_user_access id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_user_access ALTER COLUMN id SET DEFAULT nextval('public.workspace_user_access_id_seq'::regclass);


--
-- Name: workspace_user_links id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_user_links ALTER COLUMN id SET DEFAULT nextval('public.workspace_user_links_id_seq'::regclass);


--
-- Name: workspaces id; Type: DEFAULT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspaces ALTER COLUMN id SET DEFAULT nextval('public.workspaces_id_seq'::regclass);


--
-- Name: ApplicabilityMaster ApplicabilityMaster_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ApplicabilityMaster"
    ADD CONSTRAINT "ApplicabilityMaster_pkey" PRIMARY KEY (id);


--
-- Name: AuditLog AuditLog_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AuditLog"
    ADD CONSTRAINT "AuditLog_pkey" PRIMARY KEY (id);


--
-- Name: BooksTds BooksTds_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BooksTds"
    ADD CONSTRAINT "BooksTds_pkey" PRIMARY KEY (id);


--
-- Name: Challan Challan_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Challan"
    ADD CONSTRAINT "Challan_pkey" PRIMARY KEY (id);


--
-- Name: CompanyMembership CompanyMembership_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."CompanyMembership"
    ADD CONSTRAINT "CompanyMembership_pkey" PRIMARY KEY (id);


--
-- Name: Company Company_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Company"
    ADD CONSTRAINT "Company_pkey" PRIMARY KEY (id);


--
-- Name: DeductorDetail DeductorDetail_companyId_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DeductorDetail"
    ADD CONSTRAINT "DeductorDetail_companyId_key" UNIQUE ("companyId");


--
-- Name: DeductorDetail DeductorDetail_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DeductorDetail"
    ADD CONSTRAINT "DeductorDetail_pkey" PRIMARY KEY (id);


--
-- Name: Form26asTds Form26asTds_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Form26asTds"
    ADD CONSTRAINT "Form26asTds_pkey" PRIMARY KEY (id);


--
-- Name: LowerDeductionCertificate LowerDeductionCertificate_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."LowerDeductionCertificate"
    ADD CONSTRAINT "LowerDeductionCertificate_pkey" PRIMARY KEY (id);


--
-- Name: NatureOfTransaction NatureOfTransaction_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."NatureOfTransaction"
    ADD CONSTRAINT "NatureOfTransaction_pkey" PRIMARY KEY (id);


--
-- Name: PersonMaster PersonMaster_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PersonMaster"
    ADD CONSTRAINT "PersonMaster_pkey" PRIMARY KEY (id);


--
-- Name: PortalPaymentHistory PortalPaymentHistory_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PortalPaymentHistory"
    ADD CONSTRAINT "PortalPaymentHistory_pkey" PRIMARY KEY (id);


--
-- Name: ReconciliationResult ReconciliationResult_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ReconciliationResult"
    ADD CONSTRAINT "ReconciliationResult_pkey" PRIMARY KEY (id);


--
-- Name: ReconciliationRun ReconciliationRun_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ReconciliationRun"
    ADD CONSTRAINT "ReconciliationRun_pkey" PRIMARY KEY (id);


--
-- Name: TdsPayableLedger TdsPayableLedger_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TdsPayableLedger"
    ADD CONSTRAINT "TdsPayableLedger_pkey" PRIMARY KEY (id);


--
-- Name: TracesConsoTds TracesConsoTds_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TracesConsoTds"
    ADD CONSTRAINT "TracesConsoTds_pkey" PRIMARY KEY (id);


--
-- Name: TracesConversion TracesConversion_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TracesConversion"
    ADD CONSTRAINT "TracesConversion_pkey" PRIMARY KEY (id);


--
-- Name: UploadBatch UploadBatch_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UploadBatch"
    ADD CONSTRAINT "UploadBatch_pkey" PRIMARY KEY (id);


--
-- Name: UserInvitation UserInvitation_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserInvitation"
    ADD CONSTRAINT "UserInvitation_pkey" PRIMARY KEY (id);


--
-- Name: UserInvitation UserInvitation_token_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserInvitation"
    ADD CONSTRAINT "UserInvitation_token_key" UNIQUE (token);


--
-- Name: UserPreference UserPreference_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserPreference"
    ADD CONSTRAINT "UserPreference_pkey" PRIMARY KEY ("userId");


--
-- Name: User User_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."User"
    ADD CONSTRAINT "User_email_key" UNIQUE (email);


--
-- Name: User User_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."User"
    ADD CONSTRAINT "User_pkey" PRIMARY KEY (id);


--
-- Name: Workspace Workspace_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Workspace"
    ADD CONSTRAINT "Workspace_pkey" PRIMARY KEY (id);


--
-- Name: adjustment_entries adjustment_entries_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.adjustment_entries
    ADD CONSTRAINT adjustment_entries_pkey PRIMARY KEY (id);


--
-- Name: adjustment_lines adjustment_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.adjustment_lines
    ADD CONSTRAINT adjustment_lines_pkey PRIMARY KEY (id);


--
-- Name: adjustment_logs adjustment_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.adjustment_logs
    ADD CONSTRAINT adjustment_logs_pkey PRIMARY KEY (id);


--
-- Name: admin_financial_years admin_financial_years_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_financial_years
    ADD CONSTRAINT admin_financial_years_pkey PRIMARY KEY (id);


--
-- Name: audit_log audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_log
    ADD CONSTRAINT audit_log_pkey PRIMARY KEY (id);


--
-- Name: books_closure_adjustment_links books_closure_adjustment_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_adjustment_links
    ADD CONSTRAINT books_closure_adjustment_links_pkey PRIMARY KEY (id);


--
-- Name: books_closure_bank_accounts books_closure_bank_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_bank_accounts
    ADD CONSTRAINT books_closure_bank_accounts_pkey PRIMARY KEY (id);


--
-- Name: books_closure_bank_statement_lines books_closure_bank_statement_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_bank_statement_lines
    ADD CONSTRAINT books_closure_bank_statement_lines_pkey PRIMARY KEY (id);


--
-- Name: books_closure_bank_statements books_closure_bank_statements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_bank_statements
    ADD CONSTRAINT books_closure_bank_statements_pkey PRIMARY KEY (id);


--
-- Name: books_closure_brs_matches books_closure_brs_matches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_brs_matches
    ADD CONSTRAINT books_closure_brs_matches_pkey PRIMARY KEY (id);


--
-- Name: books_closure_evidence books_closure_evidence_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_evidence
    ADD CONSTRAINT books_closure_evidence_pkey PRIMARY KEY (id);


--
-- Name: books_closure_masters books_closure_masters_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_masters
    ADD CONSTRAINT books_closure_masters_pkey PRIMARY KEY (id);


--
-- Name: books_closure_periods books_closure_periods_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_periods
    ADD CONSTRAINT books_closure_periods_pkey PRIMARY KEY (id);


--
-- Name: books_closure_tasks books_closure_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_tasks
    ADD CONSTRAINT books_closure_tasks_pkey PRIMARY KEY (id);


--
-- Name: books_credit_notes books_credit_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_credit_notes
    ADD CONSTRAINT books_credit_notes_pkey PRIMARY KEY (id);


--
-- Name: books_import_audit_log books_import_audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_audit_log
    ADD CONSTRAINT books_import_audit_log_pkey PRIMARY KEY (id);


--
-- Name: books_import_batches books_import_batches_batch_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_batches
    ADD CONSTRAINT books_import_batches_batch_code_key UNIQUE (batch_code);


--
-- Name: books_import_batches books_import_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_batches
    ADD CONSTRAINT books_import_batches_pkey PRIMARY KEY (id);


--
-- Name: books_import_missing_items books_import_missing_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_missing_items
    ADD CONSTRAINT books_import_missing_items_pkey PRIMARY KEY (id);


--
-- Name: books_import_staging_purchases books_import_staging_purchases_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_staging_purchases
    ADD CONSTRAINT books_import_staging_purchases_pkey PRIMARY KEY (id);


--
-- Name: books_import_staging_sales books_import_staging_sales_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_staging_sales
    ADD CONSTRAINT books_import_staging_sales_pkey PRIMARY KEY (id);


--
-- Name: books_import_transfer_items books_import_transfer_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_transfer_items
    ADD CONSTRAINT books_import_transfer_items_pkey PRIMARY KEY (id);


--
-- Name: books_import_update_snapshots books_import_update_snapshots_batch_id_target_table_target__key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_update_snapshots
    ADD CONSTRAINT books_import_update_snapshots_batch_id_target_table_target__key UNIQUE (batch_id, target_table, target_record_id);


--
-- Name: books_import_update_snapshots books_import_update_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_update_snapshots
    ADD CONSTRAINT books_import_update_snapshots_pkey PRIMARY KEY (id);


--
-- Name: books_purchases books_purchases_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_purchases
    ADD CONSTRAINT books_purchases_pkey PRIMARY KEY (id);


--
-- Name: books_records books_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_records
    ADD CONSTRAINT books_records_pkey PRIMARY KEY (id);


--
-- Name: books_sales_invoices books_sales_invoices_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_sales_invoices
    ADD CONSTRAINT books_sales_invoices_pkey PRIMARY KEY (id);


--
-- Name: books_sales books_sales_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_sales
    ADD CONSTRAINT books_sales_pkey PRIMARY KEY (id);


--
-- Name: branch_book_mappings branch_book_mappings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_book_mappings
    ADD CONSTRAINT branch_book_mappings_pkey PRIMARY KEY (id);


--
-- Name: branch_gstin_mappings branch_gstin_mappings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_gstin_mappings
    ADD CONSTRAINT branch_gstin_mappings_pkey PRIMARY KEY (id);


--
-- Name: browser_automation_agent_pairings browser_automation_agent_pairings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.browser_automation_agent_pairings
    ADD CONSTRAINT browser_automation_agent_pairings_pkey PRIMARY KEY (id);


--
-- Name: browser_automation_agents browser_automation_agents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.browser_automation_agents
    ADD CONSTRAINT browser_automation_agents_pkey PRIMARY KEY (id);


--
-- Name: browser_automation_job_events browser_automation_job_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.browser_automation_job_events
    ADD CONSTRAINT browser_automation_job_events_pkey PRIMARY KEY (id);


--
-- Name: browser_automation_jobs browser_automation_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.browser_automation_jobs
    ADD CONSTRAINT browser_automation_jobs_pkey PRIMARY KEY (id);


--
-- Name: builder_execution_logs builder_execution_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_execution_logs
    ADD CONSTRAINT builder_execution_logs_pkey PRIMARY KEY (id);


--
-- Name: builder_outputs builder_outputs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_outputs
    ADD CONSTRAINT builder_outputs_pkey PRIMARY KEY (id);


--
-- Name: builder_portals builder_portals_license_id_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_portals
    ADD CONSTRAINT builder_portals_license_id_code_key UNIQUE (license_id, code);


--
-- Name: builder_portals builder_portals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_portals
    ADD CONSTRAINT builder_portals_pkey PRIMARY KEY (id);


--
-- Name: builder_selectors builder_selectors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_selectors
    ADD CONSTRAINT builder_selectors_pkey PRIMARY KEY (id);


--
-- Name: builder_selectors builder_selectors_portal_id_key_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_selectors
    ADD CONSTRAINT builder_selectors_portal_id_key_key UNIQUE (portal_id, key);


--
-- Name: builder_sessions builder_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_sessions
    ADD CONSTRAINT builder_sessions_pkey PRIMARY KEY (id);


--
-- Name: builder_workflow_runs builder_workflow_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_workflow_runs
    ADD CONSTRAINT builder_workflow_runs_pkey PRIMARY KEY (id);


--
-- Name: builder_workflow_steps builder_workflow_steps_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_workflow_steps
    ADD CONSTRAINT builder_workflow_steps_pkey PRIMARY KEY (id);


--
-- Name: builder_workflow_steps builder_workflow_steps_workflow_id_step_order_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_workflow_steps
    ADD CONSTRAINT builder_workflow_steps_workflow_id_step_order_key UNIQUE (workflow_id, step_order);


--
-- Name: builder_workflows builder_workflows_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_workflows
    ADD CONSTRAINT builder_workflows_pkey PRIMARY KEY (id);


--
-- Name: builder_workflows builder_workflows_portal_id_code_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_workflows
    ADD CONSTRAINT builder_workflows_portal_id_code_key UNIQUE (portal_id, code);


--
-- Name: business_user_assignments business_user_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.business_user_assignments
    ADD CONSTRAINT business_user_assignments_pkey PRIMARY KEY (id);


--
-- Name: cash_ledger cash_ledger_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cash_ledger
    ADD CONSTRAINT cash_ledger_pkey PRIMARY KEY (id);


--
-- Name: client_connector_credentials client_connector_credentials_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_connector_credentials
    ADD CONSTRAINT client_connector_credentials_pkey PRIMARY KEY (id);


--
-- Name: client_gstins client_gstins_client_id_gstin_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_gstins
    ADD CONSTRAINT client_gstins_client_id_gstin_key UNIQUE (client_id, gstin);


--
-- Name: client_gstins client_gstins_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_gstins
    ADD CONSTRAINT client_gstins_pkey PRIMARY KEY (id);


--
-- Name: clients clients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.clients
    ADD CONSTRAINT clients_pkey PRIMARY KEY (id);


--
-- Name: companies companies_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.companies
    ADD CONSTRAINT companies_pkey PRIMARY KEY (id);


--
-- Name: compliance_26as_state compliance_26as_state_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_26as_state
    ADD CONSTRAINT compliance_26as_state_pkey PRIMARY KEY (id);


--
-- Name: compliance_period_verifications compliance_period_verificatio_client_id_financial_year_id_r_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_period_verifications
    ADD CONSTRAINT compliance_period_verificatio_client_id_financial_year_id_r_key UNIQUE (client_id, financial_year_id, return_period);


--
-- Name: compliance_period_verifications compliance_period_verifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_period_verifications
    ADD CONSTRAINT compliance_period_verifications_pkey PRIMARY KEY (id);


--
-- Name: compliance_settings compliance_settings_client_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_settings
    ADD CONSTRAINT compliance_settings_client_id_key UNIQUE (client_id);


--
-- Name: compliance_settings compliance_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_settings
    ADD CONSTRAINT compliance_settings_pkey PRIMARY KEY (id);


--
-- Name: compliance_status_overrides compliance_status_overrides_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_status_overrides
    ADD CONSTRAINT compliance_status_overrides_pkey PRIMARY KEY (id);


--
-- Name: compliance_tds_audit_events compliance_tds_audit_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tds_audit_events
    ADD CONSTRAINT compliance_tds_audit_events_pkey PRIMARY KEY (id);


--
-- Name: compliance_tds_commit_staging_rows compliance_tds_commit_staging_rows_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tds_commit_staging_rows
    ADD CONSTRAINT compliance_tds_commit_staging_rows_pkey PRIMARY KEY (id);


--
-- Name: compliance_tds_exclusion_overrides compliance_tds_exclusion_overrides_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tds_exclusion_overrides
    ADD CONSTRAINT compliance_tds_exclusion_overrides_pkey PRIMARY KEY (id);


--
-- Name: compliance_tds_exclusion_rules compliance_tds_exclusion_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tds_exclusion_rules
    ADD CONSTRAINT compliance_tds_exclusion_rules_pkey PRIMARY KEY (id);


--
-- Name: compliance_tds_mismatch_alerts compliance_tds_mismatch_alerts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tds_mismatch_alerts
    ADD CONSTRAINT compliance_tds_mismatch_alerts_pkey PRIMARY KEY (id);


--
-- Name: compliance_tds_pan_verification_downloads compliance_tds_pan_verification_downloads_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tds_pan_verification_downloads
    ADD CONSTRAINT compliance_tds_pan_verification_downloads_pkey PRIMARY KEY (id);


--
-- Name: compliance_tds_pan_verification_tokens compliance_tds_pan_verification_tokens_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tds_pan_verification_tokens
    ADD CONSTRAINT compliance_tds_pan_verification_tokens_pkey PRIMARY KEY (id);


--
-- Name: compliance_tds_processing_batches compliance_tds_processing_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tds_processing_batches
    ADD CONSTRAINT compliance_tds_processing_batches_pkey PRIMARY KEY (id);


--
-- Name: compliance_tds_records compliance_tds_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tds_records
    ADD CONSTRAINT compliance_tds_records_pkey PRIMARY KEY (id);


--
-- Name: compliance_tds_upload_error_logs compliance_tds_upload_error_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tds_upload_error_logs
    ADD CONSTRAINT compliance_tds_upload_error_logs_pkey PRIMARY KEY (id);


--
-- Name: compliance_tds_upload_logs compliance_tds_upload_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tds_upload_logs
    ADD CONSTRAINT compliance_tds_upload_logs_pkey PRIMARY KEY (id);


--
-- Name: compliance_tds_validation_issues compliance_tds_validation_issues_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tds_validation_issues
    ADD CONSTRAINT compliance_tds_validation_issues_pkey PRIMARY KEY (id);


--
-- Name: compliance_traces_conso_request_details compliance_traces_conso_request_details_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_traces_conso_request_details
    ADD CONSTRAINT compliance_traces_conso_request_details_pkey PRIMARY KEY (id);


--
-- Name: compliance_traces_deductees compliance_traces_deductees_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_traces_deductees
    ADD CONSTRAINT compliance_traces_deductees_pkey PRIMARY KEY (id);


--
-- Name: compliance_traces_files compliance_traces_files_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_traces_files
    ADD CONSTRAINT compliance_traces_files_pkey PRIMARY KEY (id);


--
-- Name: connector_fetch_logs connector_fetch_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.connector_fetch_logs
    ADD CONSTRAINT connector_fetch_logs_pkey PRIMARY KEY (id);


--
-- Name: cost_category_master cost_category_master_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cost_category_master
    ADD CONSTRAINT cost_category_master_pkey PRIMARY KEY (id);


--
-- Name: cost_centre_master cost_centre_master_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cost_centre_master
    ADD CONSTRAINT cost_centre_master_pkey PRIMARY KEY (id);


--
-- Name: credit_ledger credit_ledger_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_ledger
    ADD CONSTRAINT credit_ledger_pkey PRIMARY KEY (id);


--
-- Name: daily_stock_movements daily_stock_movements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.daily_stock_movements
    ADD CONSTRAINT daily_stock_movements_pkey PRIMARY KEY (id);


--
-- Name: debtor_aging_buckets debtor_aging_buckets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_aging_buckets
    ADD CONSTRAINT debtor_aging_buckets_pkey PRIMARY KEY (id);


--
-- Name: debtor_customer_followup_state debtor_customer_followup_state_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_customer_followup_state
    ADD CONSTRAINT debtor_customer_followup_state_pkey PRIMARY KEY (id);


--
-- Name: debtor_customers debtor_customers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_customers
    ADD CONSTRAINT debtor_customers_pkey PRIMARY KEY (id);


--
-- Name: debtor_exclusion_rules debtor_exclusion_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_exclusion_rules
    ADD CONSTRAINT debtor_exclusion_rules_pkey PRIMARY KEY (id);


--
-- Name: debtor_followup_categories debtor_followup_categories_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_followup_categories
    ADD CONSTRAINT debtor_followup_categories_pkey PRIMARY KEY (id);


--
-- Name: debtor_followup_history debtor_followup_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_followup_history
    ADD CONSTRAINT debtor_followup_history_pkey PRIMARY KEY (id);


--
-- Name: debtor_holidays debtor_holidays_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_holidays
    ADD CONSTRAINT debtor_holidays_pkey PRIMARY KEY (id);


--
-- Name: debtor_sales_rep_mappings debtor_sales_rep_mappings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_sales_rep_mappings
    ADD CONSTRAINT debtor_sales_rep_mappings_pkey PRIMARY KEY (id);


--
-- Name: debtor_sales_reps debtor_sales_reps_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_sales_reps
    ADD CONSTRAINT debtor_sales_reps_pkey PRIMARY KEY (id);


--
-- Name: debtor_transactions debtor_transactions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_transactions
    ADD CONSTRAINT debtor_transactions_pkey PRIMARY KEY (id);


--
-- Name: debtor_upload_batches debtor_upload_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_upload_batches
    ADD CONSTRAINT debtor_upload_batches_pkey PRIMARY KEY (id);


--
-- Name: disclosure_checklists disclosure_checklists_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.disclosure_checklists
    ADD CONSTRAINT disclosure_checklists_pkey PRIMARY KEY (id);


--
-- Name: disclosure_items disclosure_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.disclosure_items
    ADD CONSTRAINT disclosure_items_pkey PRIMARY KEY (id);


--
-- Name: documents documents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_pkey PRIMARY KEY (id);


--
-- Name: downloaded_documents downloaded_documents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.downloaded_documents
    ADD CONSTRAINT downloaded_documents_pkey PRIMARY KEY (id);


--
-- Name: e_invoice_data e_invoice_data_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.e_invoice_data
    ADD CONSTRAINT e_invoice_data_pkey PRIMARY KEY (id);


--
-- Name: einvoice_books_tags einvoice_books_tags_einvoice_id_books_sales_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.einvoice_books_tags
    ADD CONSTRAINT einvoice_books_tags_einvoice_id_books_sales_id_key UNIQUE (einvoice_id, books_sales_id);


--
-- Name: einvoice_books_tags einvoice_books_tags_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.einvoice_books_tags
    ADD CONSTRAINT einvoice_books_tags_pkey PRIMARY KEY (id);


--
-- Name: entity_books entity_books_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.entity_books
    ADD CONSTRAINT entity_books_pkey PRIMARY KEY (id);


--
-- Name: entity_branches entity_branches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.entity_branches
    ADD CONSTRAINT entity_branches_pkey PRIMARY KEY (id);


--
-- Name: entity_gstins entity_gstins_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.entity_gstins
    ADD CONSTRAINT entity_gstins_pkey PRIMARY KEY (id);


--
-- Name: external_connector_client_access external_connector_client_access_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_connector_client_access
    ADD CONSTRAINT external_connector_client_access_pkey PRIMARY KEY (id);


--
-- Name: external_connectors external_connectors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_connectors
    ADD CONSTRAINT external_connectors_pkey PRIMARY KEY (id);


--
-- Name: financial_annexures financial_annexures_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.financial_annexures
    ADD CONSTRAINT financial_annexures_pkey PRIMARY KEY (id);


--
-- Name: financial_line_items financial_line_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.financial_line_items
    ADD CONSTRAINT financial_line_items_pkey PRIMARY KEY (id);


--
-- Name: financial_notes financial_notes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.financial_notes
    ADD CONSTRAINT financial_notes_pkey PRIMARY KEY (id);


--
-- Name: financial_periods financial_periods_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.financial_periods
    ADD CONSTRAINT financial_periods_pkey PRIMARY KEY (id);


--
-- Name: financial_years financial_years_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.financial_years
    ADD CONSTRAINT financial_years_pkey PRIMARY KEY (id);


--
-- Name: fixed_asset_class_master fixed_asset_class_master_entity_id_class_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fixed_asset_class_master
    ADD CONSTRAINT fixed_asset_class_master_entity_id_class_name_key UNIQUE (entity_id, class_name);


--
-- Name: fixed_asset_class_master fixed_asset_class_master_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fixed_asset_class_master
    ADD CONSTRAINT fixed_asset_class_master_pkey PRIMARY KEY (id);


--
-- Name: fixed_asset_cost_centre_master fixed_asset_cost_centre_master_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fixed_asset_cost_centre_master
    ADD CONSTRAINT fixed_asset_cost_centre_master_pkey PRIMARY KEY (id);


--
-- Name: fixed_asset_group_master fixed_asset_group_master_entity_id_class_id_group_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fixed_asset_group_master
    ADD CONSTRAINT fixed_asset_group_master_entity_id_class_id_group_name_key UNIQUE (entity_id, class_id, group_name);


--
-- Name: fixed_asset_group_master fixed_asset_group_master_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fixed_asset_group_master
    ADD CONSTRAINT fixed_asset_group_master_pkey PRIMARY KEY (id);


--
-- Name: fixed_asset_location_master fixed_asset_location_master_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fixed_asset_location_master
    ADD CONSTRAINT fixed_asset_location_master_pkey PRIMARY KEY (id);


--
-- Name: fixed_asset_useful_life_master fixed_asset_useful_life_master_entity_id_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fixed_asset_useful_life_master
    ADD CONSTRAINT fixed_asset_useful_life_master_entity_id_name_key UNIQUE (entity_id, name);


--
-- Name: fixed_asset_useful_life_master fixed_asset_useful_life_master_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fixed_asset_useful_life_master
    ADD CONSTRAINT fixed_asset_useful_life_master_pkey PRIMARY KEY (id);


--
-- Name: fixed_asset_vendor_master fixed_asset_vendor_master_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fixed_asset_vendor_master
    ADD CONSTRAINT fixed_asset_vendor_master_pkey PRIMARY KEY (id);


--
-- Name: fixed_assets fixed_assets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fixed_assets
    ADD CONSTRAINT fixed_assets_pkey PRIMARY KEY (id);


--
-- Name: form_3cd_report_audit_log form_3cd_report_audit_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.form_3cd_report_audit_log
    ADD CONSTRAINT form_3cd_report_audit_log_pkey PRIMARY KEY (id);


--
-- Name: form_3cd_report_rows form_3cd_report_rows_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.form_3cd_report_rows
    ADD CONSTRAINT form_3cd_report_rows_pkey PRIMARY KEY (id);


--
-- Name: form_3cd_reports form_3cd_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.form_3cd_reports
    ADD CONSTRAINT form_3cd_reports_pkey PRIMARY KEY (id);


--
-- Name: global_users global_users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.global_users
    ADD CONSTRAINT global_users_pkey PRIMARY KEY (id);


--
-- Name: godown_master godown_master_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.godown_master
    ADD CONSTRAINT godown_master_pkey PRIMARY KEY (id);


--
-- Name: group_master group_master_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_master
    ADD CONSTRAINT group_master_pkey PRIMARY KEY (id);


--
-- Name: gst_activity_log gst_activity_log_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_activity_log
    ADD CONSTRAINT gst_activity_log_pkey PRIMARY KEY (id);


--
-- Name: gst_client_compliance_profiles gst_client_compliance_profiles_client_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_client_compliance_profiles
    ADD CONSTRAINT gst_client_compliance_profiles_client_id_key UNIQUE (client_id);


--
-- Name: gst_client_compliance_profiles gst_client_compliance_profiles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_client_compliance_profiles
    ADD CONSTRAINT gst_client_compliance_profiles_pkey PRIMARY KEY (id);


--
-- Name: gst_filing_summary gst_filing_summary_client_id_financial_year_id_return_perio_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_filing_summary
    ADD CONSTRAINT gst_filing_summary_client_id_financial_year_id_return_perio_key UNIQUE (client_id, financial_year_id, return_period, return_type);


--
-- Name: gst_filing_summary gst_filing_summary_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_filing_summary
    ADD CONSTRAINT gst_filing_summary_pkey PRIMARY KEY (id);


--
-- Name: gst_month_close_events gst_month_close_events_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_month_close_events
    ADD CONSTRAINT gst_month_close_events_pkey PRIMARY KEY (id);


--
-- Name: gst_month_close_status gst_month_close_status_client_id_financial_year_id_return_p_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_month_close_status
    ADD CONSTRAINT gst_month_close_status_client_id_financial_year_id_return_p_key UNIQUE (client_id, financial_year_id, return_period);


--
-- Name: gst_month_close_status gst_month_close_status_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_month_close_status
    ADD CONSTRAINT gst_month_close_status_pkey PRIMARY KEY (id);


--
-- Name: gst_pmt06_challans gst_pmt06_challans_client_id_financial_year_id_return_perio_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_pmt06_challans
    ADD CONSTRAINT gst_pmt06_challans_client_id_financial_year_id_return_perio_key UNIQUE (client_id, financial_year_id, return_period);


--
-- Name: gst_pmt06_challans gst_pmt06_challans_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_pmt06_challans
    ADD CONSTRAINT gst_pmt06_challans_pkey PRIMARY KEY (id);


--
-- Name: gst_portal_download_files gst_portal_download_files_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_portal_download_files
    ADD CONSTRAINT gst_portal_download_files_pkey PRIMARY KEY (id);


--
-- Name: gstr1_books_tags gstr1_books_tags_gstr1_id_books_sales_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr1_books_tags
    ADD CONSTRAINT gstr1_books_tags_gstr1_id_books_sales_id_key UNIQUE (gstr1_id, books_sales_id);


--
-- Name: gstr1_books_tags gstr1_books_tags_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr1_books_tags
    ADD CONSTRAINT gstr1_books_tags_pkey PRIMARY KEY (id);


--
-- Name: gstr1_data gstr1_data_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr1_data
    ADD CONSTRAINT gstr1_data_pkey PRIMARY KEY (id);


--
-- Name: gstr2b_data gstr2b_data_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr2b_data
    ADD CONSTRAINT gstr2b_data_pkey PRIMARY KEY (id);


--
-- Name: gstr2b_purchases_tags gstr2b_purchases_tags_gstr2b_id_books_purchases_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr2b_purchases_tags
    ADD CONSTRAINT gstr2b_purchases_tags_gstr2b_id_books_purchases_id_key UNIQUE (gstr2b_id, books_purchases_id);


--
-- Name: gstr2b_purchases_tags gstr2b_purchases_tags_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr2b_purchases_tags
    ADD CONSTRAINT gstr2b_purchases_tags_pkey PRIMARY KEY (id);


--
-- Name: gstr3b_data gstr3b_data_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr3b_data
    ADD CONSTRAINT gstr3b_data_pkey PRIMARY KEY (id);


--
-- Name: ims_action_approval_requests ims_action_approval_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ims_action_approval_requests
    ADD CONSTRAINT ims_action_approval_requests_pkey PRIMARY KEY (id);


--
-- Name: ims_action_history ims_action_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ims_action_history
    ADD CONSTRAINT ims_action_history_pkey PRIMARY KEY (id);


--
-- Name: ims_actions ims_actions_client_id_financial_year_id_gstr2b_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ims_actions
    ADD CONSTRAINT ims_actions_client_id_financial_year_id_gstr2b_id_key UNIQUE (client_id, financial_year_id, gstr2b_id);


--
-- Name: ims_actions ims_actions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ims_actions
    ADD CONSTRAINT ims_actions_pkey PRIMARY KEY (id);


--
-- Name: income_tax_epay_applicable_acts income_tax_epay_applicable_acts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.income_tax_epay_applicable_acts
    ADD CONSTRAINT income_tax_epay_applicable_acts_pkey PRIMARY KEY (id);


--
-- Name: income_tax_epay_tax_rows income_tax_epay_tax_rows_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.income_tax_epay_tax_rows
    ADD CONSTRAINT income_tax_epay_tax_rows_pkey PRIMARY KEY (id);


--
-- Name: income_tax_filed_form_details income_tax_filed_form_details_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.income_tax_filed_form_details
    ADD CONSTRAINT income_tax_filed_form_details_pkey PRIMARY KEY (id);


--
-- Name: income_tax_filed_forms income_tax_filed_forms_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.income_tax_filed_forms
    ADD CONSTRAINT income_tax_filed_forms_pkey PRIMARY KEY (id);


--
-- Name: income_tax_form26as_options income_tax_form26as_options_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.income_tax_form26as_options
    ADD CONSTRAINT income_tax_form26as_options_pkey PRIMARY KEY (id);


--
-- Name: income_tax_saved_files income_tax_saved_files_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.income_tax_saved_files
    ADD CONSTRAINT income_tax_saved_files_pkey PRIMARY KEY (id);


--
-- Name: kyc_contacts kyc_contacts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kyc_contacts
    ADD CONSTRAINT kyc_contacts_pkey PRIMARY KEY (id);


--
-- Name: kyc_parties kyc_parties_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kyc_parties
    ADD CONSTRAINT kyc_parties_pkey PRIMARY KEY (id);


--
-- Name: kyc_registrations kyc_registrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kyc_registrations
    ADD CONSTRAINT kyc_registrations_pkey PRIMARY KEY (id);


--
-- Name: ledger_master ledger_master_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ledger_master
    ADD CONSTRAINT ledger_master_pkey PRIMARY KEY (id);


--
-- Name: liability_ledger liability_ledger_client_id_financial_year_id_tax_period_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.liability_ledger
    ADD CONSTRAINT liability_ledger_client_id_financial_year_id_tax_period_key UNIQUE (client_id, financial_year_id, tax_period);


--
-- Name: liability_ledger liability_ledger_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.liability_ledger
    ADD CONSTRAINT liability_ledger_pkey PRIMARY KEY (id);


--
-- Name: license_activity_logs license_activity_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.license_activity_logs
    ADD CONSTRAINT license_activity_logs_pkey PRIMARY KEY (id);


--
-- Name: license_allowed_access license_allowed_access_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.license_allowed_access
    ADD CONSTRAINT license_allowed_access_pkey PRIMARY KEY (id);


--
-- Name: license_user_links license_user_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.license_user_links
    ADD CONSTRAINT license_user_links_pkey PRIMARY KEY (id);


--
-- Name: licenses licenses_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.licenses
    ADD CONSTRAINT licenses_pkey PRIMARY KEY (id);


--
-- Name: lower_no_deduction lower_no_deduction_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lower_no_deduction
    ADD CONSTRAINT lower_no_deduction_pkey PRIMARY KEY (id);


--
-- Name: mapping_rules mapping_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mapping_rules
    ADD CONSTRAINT mapping_rules_pkey PRIMARY KEY (id);


--
-- Name: mapping_templates mapping_templates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mapping_templates
    ADD CONSTRAINT mapping_templates_pkey PRIMARY KEY (id);


--
-- Name: master_admin_otps master_admin_otps_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.master_admin_otps
    ADD CONSTRAINT master_admin_otps_pkey PRIMARY KEY (id);


--
-- Name: master_admin_sessions master_admin_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.master_admin_sessions
    ADD CONSTRAINT master_admin_sessions_pkey PRIMARY KEY (id);


--
-- Name: metalco_mis_category metalco_mis_category_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_category
    ADD CONSTRAINT metalco_mis_category_pkey PRIMARY KEY (id);


--
-- Name: metalco_mis_cost_centre_mapping metalco_mis_cost_centre_mapping_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_cost_centre_mapping
    ADD CONSTRAINT metalco_mis_cost_centre_mapping_pkey PRIMARY KEY (id);


--
-- Name: metalco_mis_cost_centre metalco_mis_cost_centre_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_cost_centre
    ADD CONSTRAINT metalco_mis_cost_centre_pkey PRIMARY KEY (id);


--
-- Name: metalco_mis_ledger_mapping metalco_mis_ledger_mapping_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_ledger_mapping
    ADD CONSTRAINT metalco_mis_ledger_mapping_pkey PRIMARY KEY (id);


--
-- Name: metalco_mis_ledger metalco_mis_ledger_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_ledger
    ADD CONSTRAINT metalco_mis_ledger_pkey PRIMARY KEY (id);


--
-- Name: metalco_mis_structure_item metalco_mis_structure_item_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_structure_item
    ADD CONSTRAINT metalco_mis_structure_item_pkey PRIMARY KEY (id);


--
-- Name: metalco_mis_transaction metalco_mis_transaction_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_transaction
    ADD CONSTRAINT metalco_mis_transaction_pkey PRIMARY KEY (id);


--
-- Name: metalco_mis_voucher_type_mapping metalco_mis_voucher_type_mapping_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_voucher_type_mapping
    ADD CONSTRAINT metalco_mis_voucher_type_mapping_pkey PRIMARY KEY (id);


--
-- Name: metalco_mis_voucher_type metalco_mis_voucher_type_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_voucher_type
    ADD CONSTRAINT metalco_mis_voucher_type_pkey PRIMARY KEY (id);


--
-- Name: otp_codes otp_codes_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.otp_codes
    ADD CONSTRAINT otp_codes_pkey PRIMARY KEY (id);


--
-- Name: payroll_approval_requests payroll_approval_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_approval_requests
    ADD CONSTRAINT payroll_approval_requests_pkey PRIMARY KEY (id);


--
-- Name: payroll_attendance_import_batches payroll_attendance_import_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_attendance_import_batches
    ADD CONSTRAINT payroll_attendance_import_batches_pkey PRIMARY KEY (id);


--
-- Name: payroll_attendance_records payroll_attendance_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_attendance_records
    ADD CONSTRAINT payroll_attendance_records_pkey PRIMARY KEY (id);


--
-- Name: payroll_comp_off_requests payroll_comp_off_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_comp_off_requests
    ADD CONSTRAINT payroll_comp_off_requests_pkey PRIMARY KEY (id);


--
-- Name: payroll_company_details payroll_company_details_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_company_details
    ADD CONSTRAINT payroll_company_details_pkey PRIMARY KEY (id);


--
-- Name: payroll_employee_loans_advances payroll_employee_loans_advances_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_employee_loans_advances
    ADD CONSTRAINT payroll_employee_loans_advances_pkey PRIMARY KEY (id);


--
-- Name: payroll_employee_salary_assignments payroll_employee_salary_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_employee_salary_assignments
    ADD CONSTRAINT payroll_employee_salary_assignments_pkey PRIMARY KEY (id);


--
-- Name: payroll_leave_applications payroll_leave_applications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_leave_applications
    ADD CONSTRAINT payroll_leave_applications_pkey PRIMARY KEY (id);


--
-- Name: payroll_leave_balances payroll_leave_balances_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_leave_balances
    ADD CONSTRAINT payroll_leave_balances_pkey PRIMARY KEY (id);


--
-- Name: payroll_leave_ledger payroll_leave_ledger_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_leave_ledger
    ADD CONSTRAINT payroll_leave_ledger_pkey PRIMARY KEY (id);


--
-- Name: payroll_master_records payroll_master_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_master_records
    ADD CONSTRAINT payroll_master_records_pkey PRIMARY KEY (id);


--
-- Name: payroll_missed_punch_requests payroll_missed_punch_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_missed_punch_requests
    ADD CONSTRAINT payroll_missed_punch_requests_pkey PRIMARY KEY (id);


--
-- Name: payroll_monthly_processing payroll_monthly_processing_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_monthly_processing
    ADD CONSTRAINT payroll_monthly_processing_pkey PRIMARY KEY (id);


--
-- Name: payroll_notifications payroll_notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_notifications
    ADD CONSTRAINT payroll_notifications_pkey PRIMARY KEY (id);


--
-- Name: payroll_payment_records payroll_payment_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_payment_records
    ADD CONSTRAINT payroll_payment_records_pkey PRIMARY KEY (id);


--
-- Name: payroll_payout_batches payroll_payout_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_payout_batches
    ADD CONSTRAINT payroll_payout_batches_pkey PRIMARY KEY (id);


--
-- Name: payroll_payout_lines payroll_payout_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_payout_lines
    ADD CONSTRAINT payroll_payout_lines_pkey PRIMARY KEY (id);


--
-- Name: payroll_payout_settings payroll_payout_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_payout_settings
    ADD CONSTRAINT payroll_payout_settings_pkey PRIMARY KEY (id);


--
-- Name: payroll_processing_audit_logs payroll_processing_audit_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_processing_audit_logs
    ADD CONSTRAINT payroll_processing_audit_logs_pkey PRIMARY KEY (id);


--
-- Name: payroll_reimbursements payroll_reimbursements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_reimbursements
    ADD CONSTRAINT payroll_reimbursements_pkey PRIMARY KEY (id);


--
-- Name: payroll_report_exports payroll_report_exports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_report_exports
    ADD CONSTRAINT payroll_report_exports_pkey PRIMARY KEY (id);


--
-- Name: payroll_salary_advice_batches payroll_salary_advice_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_salary_advice_batches
    ADD CONSTRAINT payroll_salary_advice_batches_pkey PRIMARY KEY (id);


--
-- Name: payroll_salary_advice_lines payroll_salary_advice_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_salary_advice_lines
    ADD CONSTRAINT payroll_salary_advice_lines_pkey PRIMARY KEY (id);


--
-- Name: payroll_salary_components payroll_salary_components_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_salary_components
    ADD CONSTRAINT payroll_salary_components_pkey PRIMARY KEY (id);


--
-- Name: payroll_salary_import_logs payroll_salary_import_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_salary_import_logs
    ADD CONSTRAINT payroll_salary_import_logs_pkey PRIMARY KEY (id);


--
-- Name: payroll_salary_statutory_rules payroll_salary_statutory_rules_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_salary_statutory_rules
    ADD CONSTRAINT payroll_salary_statutory_rules_pkey PRIMARY KEY (id);


--
-- Name: payroll_salary_structures payroll_salary_structures_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_salary_structures
    ADD CONSTRAINT payroll_salary_structures_pkey PRIMARY KEY (id);


--
-- Name: payroll_ticket_comments payroll_ticket_comments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_ticket_comments
    ADD CONSTRAINT payroll_ticket_comments_pkey PRIMARY KEY (id);


--
-- Name: payroll_tickets payroll_tickets_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_tickets
    ADD CONSTRAINT payroll_tickets_pkey PRIMARY KEY (id);


--
-- Name: payroll_vouchers payroll_vouchers_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_vouchers
    ADD CONSTRAINT payroll_vouchers_pkey PRIMARY KEY (id);


--
-- Name: payroll_wfh_requests payroll_wfh_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_wfh_requests
    ADD CONSTRAINT payroll_wfh_requests_pkey PRIMARY KEY (id);


--
-- Name: period_locks period_locks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.period_locks
    ADD CONSTRAINT period_locks_pkey PRIMARY KEY (id);


--
-- Name: permissions permissions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.permissions
    ADD CONSTRAINT permissions_pkey PRIMARY KEY (id);


--
-- Name: raw_xml_store raw_xml_store_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.raw_xml_store
    ADD CONSTRAINT raw_xml_store_pkey PRIMARY KEY (id);


--
-- Name: requested_download_rows_cache requested_download_rows_cache_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.requested_download_rows_cache
    ADD CONSTRAINT requested_download_rows_cache_pkey PRIMARY KEY (id);


--
-- Name: retail_mis_connector_snapshot retail_mis_connector_snapshot_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_connector_snapshot
    ADD CONSTRAINT retail_mis_connector_snapshot_pkey PRIMARY KEY (id);


--
-- Name: retail_mis_cost_centre_mapping retail_mis_cost_centre_mapping_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_cost_centre_mapping
    ADD CONSTRAINT retail_mis_cost_centre_mapping_pkey PRIMARY KEY (id);


--
-- Name: retail_mis_cost_centre retail_mis_cost_centre_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_cost_centre
    ADD CONSTRAINT retail_mis_cost_centre_pkey PRIMARY KEY (id);


--
-- Name: retail_mis_import_audit retail_mis_import_audit_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_import_audit
    ADD CONSTRAINT retail_mis_import_audit_pkey PRIMARY KEY (id);


--
-- Name: retail_mis_ledger_connector_snapshot retail_mis_ledger_connector_snapshot_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_ledger_connector_snapshot
    ADD CONSTRAINT retail_mis_ledger_connector_snapshot_pkey PRIMARY KEY (id);


--
-- Name: retail_mis_ledger_mapping retail_mis_ledger_mapping_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_ledger_mapping
    ADD CONSTRAINT retail_mis_ledger_mapping_pkey PRIMARY KEY (id);


--
-- Name: retail_mis_ledger retail_mis_ledger_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_ledger
    ADD CONSTRAINT retail_mis_ledger_pkey PRIMARY KEY (id);


--
-- Name: retail_mis_master retail_mis_master_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_master
    ADD CONSTRAINT retail_mis_master_pkey PRIMARY KEY (id);


--
-- Name: retail_mis_structure_item retail_mis_structure_item_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_structure_item
    ADD CONSTRAINT retail_mis_structure_item_pkey PRIMARY KEY (id);


--
-- Name: retail_mis_structure_library_item retail_mis_structure_library_item_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_structure_library_item
    ADD CONSTRAINT retail_mis_structure_library_item_pkey PRIMARY KEY (id);


--
-- Name: retail_mis_structure_order_audit retail_mis_structure_order_audit_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_structure_order_audit
    ADD CONSTRAINT retail_mis_structure_order_audit_pkey PRIMARY KEY (id);


--
-- Name: role_permissions role_permissions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_permissions
    ADD CONSTRAINT role_permissions_pkey PRIMARY KEY (id);


--
-- Name: roles roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.roles
    ADD CONSTRAINT roles_pkey PRIMARY KEY (id);


--
-- Name: schema_migrations schema_migrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.schema_migrations
    ADD CONSTRAINT schema_migrations_pkey PRIMARY KEY (id);


--
-- Name: statement_status_rows_cache statement_status_rows_cache_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.statement_status_rows_cache
    ADD CONSTRAINT statement_status_rows_cache_pkey PRIMARY KEY (id);


--
-- Name: stock_item_master stock_item_master_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_item_master
    ADD CONSTRAINT stock_item_master_pkey PRIMARY KEY (id);


--
-- Name: stock_value_adjustment_allocations stock_value_adjustment_allocations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_value_adjustment_allocations
    ADD CONSTRAINT stock_value_adjustment_allocations_pkey PRIMARY KEY (id);


--
-- Name: stock_value_adjustment_tags stock_value_adjustment_tags_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_value_adjustment_tags
    ADD CONSTRAINT stock_value_adjustment_tags_pkey PRIMARY KEY (id);


--
-- Name: sync_agent_jobs sync_agent_jobs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_agent_jobs
    ADD CONSTRAINT sync_agent_jobs_pkey PRIMARY KEY (id);


--
-- Name: sync_agent_registrations sync_agent_registrations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_agent_registrations
    ADD CONSTRAINT sync_agent_registrations_pkey PRIMARY KEY (id);


--
-- Name: sync_collector_pairings sync_collector_pairings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_collector_pairings
    ADD CONSTRAINT sync_collector_pairings_pkey PRIMARY KEY (id);


--
-- Name: sync_offline_sources sync_offline_sources_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_offline_sources
    ADD CONSTRAINT sync_offline_sources_pkey PRIMARY KEY (id);


--
-- Name: sync_runs sync_runs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_runs
    ADD CONSTRAINT sync_runs_pkey PRIMARY KEY (id);


--
-- Name: system_settings system_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.system_settings
    ADD CONSTRAINT system_settings_pkey PRIMARY KEY (id);


--
-- Name: tally_voucher_ledger_line_imports tally_voucher_ledger_line_imports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tally_voucher_ledger_line_imports
    ADD CONSTRAINT tally_voucher_ledger_line_imports_pkey PRIMARY KEY (id);


--
-- Name: tb_versions tb_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tb_versions
    ADD CONSTRAINT tb_versions_pkey PRIMARY KEY (id);


--
-- Name: tds_applicability_master tds_applicability_master_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_applicability_master
    ADD CONSTRAINT tds_applicability_master_pkey PRIMARY KEY (id);


--
-- Name: tds_books_row tds_books_row_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_books_row
    ADD CONSTRAINT tds_books_row_pkey PRIMARY KEY (id);


--
-- Name: tds_challan tds_challan_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_challan
    ADD CONSTRAINT tds_challan_pkey PRIMARY KEY (id);


--
-- Name: tds_deductor_detail tds_deductor_detail_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_deductor_detail
    ADD CONSTRAINT tds_deductor_detail_pkey PRIMARY KEY (id);


--
-- Name: tds_filing_audit_logs tds_filing_audit_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_audit_logs
    ADD CONSTRAINT tds_filing_audit_logs_pkey PRIMARY KEY (id);


--
-- Name: tds_filing_challan_allocations tds_filing_challan_allocations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_challan_allocations
    ADD CONSTRAINT tds_filing_challan_allocations_pkey PRIMARY KEY (id);


--
-- Name: tds_filing_challans tds_filing_challans_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_challans
    ADD CONSTRAINT tds_filing_challans_pkey PRIMARY KEY (id);


--
-- Name: tds_filing_consolidated_files tds_filing_consolidated_files_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_consolidated_files
    ADD CONSTRAINT tds_filing_consolidated_files_pkey PRIMARY KEY (id);


--
-- Name: tds_filing_correction_returns tds_filing_correction_returns_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_correction_returns
    ADD CONSTRAINT tds_filing_correction_returns_pkey PRIMARY KEY (id);


--
-- Name: tds_filing_correction_versions tds_filing_correction_versions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_correction_versions
    ADD CONSTRAINT tds_filing_correction_versions_pkey PRIMARY KEY (id);


--
-- Name: tds_filing_deductee_transactions tds_filing_deductee_transactions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_deductee_transactions
    ADD CONSTRAINT tds_filing_deductee_transactions_pkey PRIMARY KEY (id);


--
-- Name: tds_filing_deductors tds_filing_deductors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_deductors
    ADD CONSTRAINT tds_filing_deductors_pkey PRIMARY KEY (id);


--
-- Name: tds_filing_employees tds_filing_employees_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_employees
    ADD CONSTRAINT tds_filing_employees_pkey PRIMARY KEY (id);


--
-- Name: tds_filing_export_history tds_filing_export_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_export_history
    ADD CONSTRAINT tds_filing_export_history_pkey PRIMARY KEY (id);


--
-- Name: tds_filing_form16_records tds_filing_form16_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_form16_records
    ADD CONSTRAINT tds_filing_form16_records_pkey PRIMARY KEY (id);


--
-- Name: tds_filing_form16a_records tds_filing_form16a_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_form16a_records
    ADD CONSTRAINT tds_filing_form16a_records_pkey PRIMARY KEY (id);


--
-- Name: tds_filing_fvu_error_reports tds_filing_fvu_error_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_fvu_error_reports
    ADD CONSTRAINT tds_filing_fvu_error_reports_pkey PRIMARY KEY (id);


--
-- Name: tds_filing_fvu_files tds_filing_fvu_files_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_fvu_files
    ADD CONSTRAINT tds_filing_fvu_files_pkey PRIMARY KEY (id);


--
-- Name: tds_filing_import_history tds_filing_import_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_import_history
    ADD CONSTRAINT tds_filing_import_history_pkey PRIMARY KEY (id);


--
-- Name: tds_filing_investment_declarations tds_filing_investment_declarations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_investment_declarations
    ADD CONSTRAINT tds_filing_investment_declarations_pkey PRIMARY KEY (id);


--
-- Name: tds_filing_justification_reports tds_filing_justification_reports_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_justification_reports
    ADD CONSTRAINT tds_filing_justification_reports_pkey PRIMARY KEY (id);


--
-- Name: tds_filing_lower_deduction_certificates tds_filing_lower_deduction_certificates_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_lower_deduction_certificates
    ADD CONSTRAINT tds_filing_lower_deduction_certificates_pkey PRIMARY KEY (id);


--
-- Name: tds_filing_report_snapshots tds_filing_report_snapshots_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_report_snapshots
    ADD CONSTRAINT tds_filing_report_snapshots_pkey PRIMARY KEY (id);


--
-- Name: tds_filing_return_files tds_filing_return_files_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_return_files
    ADD CONSTRAINT tds_filing_return_files_pkey PRIMARY KEY (id);


--
-- Name: tds_filing_salary_details tds_filing_salary_details_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_salary_details
    ADD CONSTRAINT tds_filing_salary_details_pkey PRIMARY KEY (id);


--
-- Name: tds_filing_setups tds_filing_setups_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_setups
    ADD CONSTRAINT tds_filing_setups_pkey PRIMARY KEY (id);


--
-- Name: tds_filing_status_history tds_filing_status_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_status_history
    ADD CONSTRAINT tds_filing_status_history_pkey PRIMARY KEY (id);


--
-- Name: tds_filing_tax_computations tds_filing_tax_computations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_tax_computations
    ADD CONSTRAINT tds_filing_tax_computations_pkey PRIMARY KEY (id);


--
-- Name: tds_filing_validation_errors tds_filing_validation_errors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_validation_errors
    ADD CONSTRAINT tds_filing_validation_errors_pkey PRIMARY KEY (id);


--
-- Name: tds_filing_vendors tds_filing_vendors_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_vendors
    ADD CONSTRAINT tds_filing_vendors_pkey PRIMARY KEY (id);


--
-- Name: tds_form26as_row tds_form26as_row_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_form26as_row
    ADD CONSTRAINT tds_form26as_row_pkey PRIMARY KEY (id);


--
-- Name: tds_lower_deduction_certificate tds_lower_deduction_certificate_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_lower_deduction_certificate
    ADD CONSTRAINT tds_lower_deduction_certificate_pkey PRIMARY KEY (id);


--
-- Name: tds_nature_of_transaction tds_nature_of_transaction_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_nature_of_transaction
    ADD CONSTRAINT tds_nature_of_transaction_pkey PRIMARY KEY (id);


--
-- Name: tds_payable_ledger tds_payable_ledger_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_payable_ledger
    ADD CONSTRAINT tds_payable_ledger_pkey PRIMARY KEY (id);


--
-- Name: tds_person_master tds_person_master_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_person_master
    ADD CONSTRAINT tds_person_master_pkey PRIMARY KEY (id);


--
-- Name: tds_portal_payment_history tds_portal_payment_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_portal_payment_history
    ADD CONSTRAINT tds_portal_payment_history_pkey PRIMARY KEY (id);


--
-- Name: tds_reconciliation_result tds_reconciliation_result_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_reconciliation_result
    ADD CONSTRAINT tds_reconciliation_result_pkey PRIMARY KEY (id);


--
-- Name: tds_reconciliation_run tds_reconciliation_run_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_reconciliation_run
    ADD CONSTRAINT tds_reconciliation_run_pkey PRIMARY KEY (id);


--
-- Name: tds_traces_conso_row tds_traces_conso_row_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_traces_conso_row
    ADD CONSTRAINT tds_traces_conso_row_pkey PRIMARY KEY (id);


--
-- Name: tds_traces_conversion tds_traces_conversion_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_traces_conversion
    ADD CONSTRAINT tds_traces_conversion_pkey PRIMARY KEY (id);


--
-- Name: tds_upload_batch tds_upload_batch_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_upload_batch
    ADD CONSTRAINT tds_upload_batch_pkey PRIMARY KEY (id);


--
-- Name: team_activity_logs team_activity_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_activity_logs
    ADD CONSTRAINT team_activity_logs_pkey PRIMARY KEY (id);


--
-- Name: team_approval_audit_logs team_approval_audit_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_approval_audit_logs
    ADD CONSTRAINT team_approval_audit_logs_pkey PRIMARY KEY (id);


--
-- Name: team_approvals team_approvals_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_approvals
    ADD CONSTRAINT team_approvals_pkey PRIMARY KEY (id);


--
-- Name: team_attachments team_attachments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_attachments
    ADD CONSTRAINT team_attachments_pkey PRIMARY KEY (id);


--
-- Name: team_chat_messages team_chat_messages_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_chat_messages
    ADD CONSTRAINT team_chat_messages_pkey PRIMARY KEY (id);


--
-- Name: team_chat_thread_members team_chat_thread_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_chat_thread_members
    ADD CONSTRAINT team_chat_thread_members_pkey PRIMARY KEY (id);


--
-- Name: team_chat_threads team_chat_threads_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_chat_threads
    ADD CONSTRAINT team_chat_threads_pkey PRIMARY KEY (id);


--
-- Name: team_checklist_assignments team_checklist_assignments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_checklist_assignments
    ADD CONSTRAINT team_checklist_assignments_pkey PRIMARY KEY (id);


--
-- Name: team_checklist_holidays team_checklist_holidays_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_checklist_holidays
    ADD CONSTRAINT team_checklist_holidays_pkey PRIMARY KEY (id);


--
-- Name: team_checklist_items team_checklist_items_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_checklist_items
    ADD CONSTRAINT team_checklist_items_pkey PRIMARY KEY (id);


--
-- Name: team_checklist_occurrences team_checklist_occurrences_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_checklist_occurrences
    ADD CONSTRAINT team_checklist_occurrences_pkey PRIMARY KEY (id);


--
-- Name: team_clients team_clients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_clients
    ADD CONSTRAINT team_clients_pkey PRIMARY KEY (id);


--
-- Name: team_notifications team_notifications_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_notifications
    ADD CONSTRAINT team_notifications_pkey PRIMARY KEY (id);


--
-- Name: team_project_clients team_project_clients_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_project_clients
    ADD CONSTRAINT team_project_clients_pkey PRIMARY KEY (id);


--
-- Name: team_project_members team_project_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_project_members
    ADD CONSTRAINT team_project_members_pkey PRIMARY KEY (id);


--
-- Name: team_project_settings team_project_settings_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_project_settings
    ADD CONSTRAINT team_project_settings_pkey PRIMARY KEY (id);


--
-- Name: team_projects team_projects_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_projects
    ADD CONSTRAINT team_projects_pkey PRIMARY KEY (id);


--
-- Name: team_recurring_exceptions team_recurring_exceptions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_recurring_exceptions
    ADD CONSTRAINT team_recurring_exceptions_pkey PRIMARY KEY (id);


--
-- Name: team_recurring_series team_recurring_series_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_recurring_series
    ADD CONSTRAINT team_recurring_series_pkey PRIMARY KEY (id);


--
-- Name: team_saved_views team_saved_views_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_saved_views
    ADD CONSTRAINT team_saved_views_pkey PRIMARY KEY (id);


--
-- Name: team_share_links team_share_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_share_links
    ADD CONSTRAINT team_share_links_pkey PRIMARY KEY (id);


--
-- Name: team_task_collaborators team_task_collaborators_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_task_collaborators
    ADD CONSTRAINT team_task_collaborators_pkey PRIMARY KEY (id);


--
-- Name: team_task_project_links team_task_project_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_task_project_links
    ADD CONSTRAINT team_task_project_links_pkey PRIMARY KEY (id);


--
-- Name: team_tasks team_tasks_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_tasks
    ADD CONSTRAINT team_tasks_pkey PRIMARY KEY (id);


--
-- Name: tenant_groups tenant_groups_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenant_groups
    ADD CONSTRAINT tenant_groups_pkey PRIMARY KEY (id);


--
-- Name: trace_accounts trace_accounts_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trace_accounts
    ADD CONSTRAINT trace_accounts_pkey PRIMARY KEY (id);


--
-- Name: trace_download_requests trace_download_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trace_download_requests
    ADD CONSTRAINT trace_download_requests_pkey PRIMARY KEY (id);


--
-- Name: trace_downloads trace_downloads_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trace_downloads
    ADD CONSTRAINT trace_downloads_pkey PRIMARY KEY (id);


--
-- Name: trace_job_logs trace_job_logs_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trace_job_logs
    ADD CONSTRAINT trace_job_logs_pkey PRIMARY KEY (id);


--
-- Name: trace_sessions trace_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trace_sessions
    ADD CONSTRAINT trace_sessions_pkey PRIMARY KEY (id);


--
-- Name: trace_statement_status trace_statement_status_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trace_statement_status
    ADD CONSTRAINT trace_statement_status_pkey PRIMARY KEY (id);


--
-- Name: trace_statements trace_statements_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trace_statements
    ADD CONSTRAINT trace_statements_pkey PRIMARY KEY (id);


--
-- Name: traces_download_history traces_download_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.traces_download_history
    ADD CONSTRAINT traces_download_history_pkey PRIMARY KEY (id);


--
-- Name: traces_fetched_data traces_fetched_data_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.traces_fetched_data
    ADD CONSTRAINT traces_fetched_data_pkey PRIMARY KEY (id);


--
-- Name: traces_requested_downloads traces_requested_downloads_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.traces_requested_downloads
    ADD CONSTRAINT traces_requested_downloads_pkey PRIMARY KEY (id);


--
-- Name: traces_statement_last3_rows traces_statement_last3_rows_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.traces_statement_last3_rows
    ADD CONSTRAINT traces_statement_last3_rows_pkey PRIMARY KEY (id);


--
-- Name: traces_statement_status traces_statement_status_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.traces_statement_status
    ADD CONSTRAINT traces_statement_status_pkey PRIMARY KEY (id);


--
-- Name: traces_statement_status_rows traces_statement_status_rows_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.traces_statement_status_rows
    ADD CONSTRAINT traces_statement_status_rows_pkey PRIMARY KEY (id);


--
-- Name: traces_taxpayer_form26as_requests traces_taxpayer_form26as_requests_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.traces_taxpayer_form26as_requests
    ADD CONSTRAINT traces_taxpayer_form26as_requests_pkey PRIMARY KEY (id);


--
-- Name: traces_taxpayer_tax_credit_history traces_taxpayer_tax_credit_history_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.traces_taxpayer_tax_credit_history
    ADD CONSTRAINT traces_taxpayer_tax_credit_history_pkey PRIMARY KEY (id);


--
-- Name: tracker_deposits tracker_deposits_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tracker_deposits
    ADD CONSTRAINT tracker_deposits_pkey PRIMARY KEY (id);


--
-- Name: tracker_entities tracker_entities_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tracker_entities
    ADD CONSTRAINT tracker_entities_pkey PRIMARY KEY (id);


--
-- Name: tracker_fixed_asset_register tracker_fixed_asset_register_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tracker_fixed_asset_register
    ADD CONSTRAINT tracker_fixed_asset_register_pkey PRIMARY KEY (id);


--
-- Name: tracker_insurance tracker_insurance_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tracker_insurance
    ADD CONSTRAINT tracker_insurance_pkey PRIMARY KEY (id);


--
-- Name: tracker_investments tracker_investments_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tracker_investments
    ADD CONSTRAINT tracker_investments_pkey PRIMARY KEY (id);


--
-- Name: tracker_loans tracker_loans_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tracker_loans
    ADD CONSTRAINT tracker_loans_pkey PRIMARY KEY (id);


--
-- Name: tracker_module_records tracker_module_records_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tracker_module_records
    ADD CONSTRAINT tracker_module_records_pkey PRIMARY KEY (id);


--
-- Name: tracker_prepaid_expenses tracker_prepaid_expenses_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tracker_prepaid_expenses
    ADD CONSTRAINT tracker_prepaid_expenses_pkey PRIMARY KEY (id);


--
-- Name: tracker_provisions tracker_provisions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tracker_provisions
    ADD CONSTRAINT tracker_provisions_pkey PRIMARY KEY (id);


--
-- Name: tracker_rents tracker_rents_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tracker_rents
    ADD CONSTRAINT tracker_rents_pkey PRIMARY KEY (id);


--
-- Name: tracker_share_capital tracker_share_capital_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tracker_share_capital
    ADD CONSTRAINT tracker_share_capital_pkey PRIMARY KEY (id);


--
-- Name: tracker_upload_batches tracker_upload_batches_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tracker_upload_batches
    ADD CONSTRAINT tracker_upload_batches_pkey PRIMARY KEY (id);


--
-- Name: trial_balance_lines trial_balance_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trial_balance_lines
    ADD CONSTRAINT trial_balance_lines_pkey PRIMARY KEY (id);


--
-- Name: trial_balances trial_balances_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trial_balances
    ADD CONSTRAINT trial_balances_pkey PRIMARY KEY (id);


--
-- Name: unit_master unit_master_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.unit_master
    ADD CONSTRAINT unit_master_pkey PRIMARY KEY (id);


--
-- Name: upload_validations upload_validations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.upload_validations
    ADD CONSTRAINT upload_validations_pkey PRIMARY KEY (id);


--
-- Name: uploads uploads_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.uploads
    ADD CONSTRAINT uploads_pkey PRIMARY KEY (id);


--
-- Name: books_closure_periods uq_books_closure_period_scope; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_periods
    ADD CONSTRAINT uq_books_closure_period_scope UNIQUE (company_id, entity_book_id, period_year, period_month);


--
-- Name: books_closure_tasks uq_books_closure_task_period_item; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_tasks
    ADD CONSTRAINT uq_books_closure_task_period_item UNIQUE (closure_period_id, item_key);


--
-- Name: business_user_assignments uq_business_assignment_owner_email; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.business_user_assignments
    ADD CONSTRAINT uq_business_assignment_owner_email UNIQUE (admin_user_id, assigned_email);


--
-- Name: debtor_aging_buckets uq_debtor_aging_buckets_workspace_display_order; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_aging_buckets
    ADD CONSTRAINT uq_debtor_aging_buckets_workspace_display_order UNIQUE (workspace_id, display_order);


--
-- Name: debtor_aging_buckets uq_debtor_aging_buckets_workspace_name; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_aging_buckets
    ADD CONSTRAINT uq_debtor_aging_buckets_workspace_name UNIQUE (workspace_id, bucket_name);


--
-- Name: debtor_customers uq_debtor_customers_workspace_code; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_customers
    ADD CONSTRAINT uq_debtor_customers_workspace_code UNIQUE (workspace_id, customer_code);


--
-- Name: debtor_followup_categories uq_debtor_followup_categories_workspace_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_followup_categories
    ADD CONSTRAINT uq_debtor_followup_categories_workspace_key UNIQUE (workspace_id, category_key);


--
-- Name: debtor_customer_followup_state uq_debtor_followup_state_workspace_customer; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_customer_followup_state
    ADD CONSTRAINT uq_debtor_followup_state_workspace_customer UNIQUE (workspace_id, customer_id);


--
-- Name: debtor_holidays uq_debtor_holidays_workspace_date; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_holidays
    ADD CONSTRAINT uq_debtor_holidays_workspace_date UNIQUE (workspace_id, holiday_date);


--
-- Name: debtor_sales_rep_mappings uq_debtor_sales_rep_map_unique; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_sales_rep_mappings
    ADD CONSTRAINT uq_debtor_sales_rep_map_unique UNIQUE (workspace_id, customer_id, sales_rep_id, effective_from);


--
-- Name: debtor_sales_reps uq_debtor_sales_reps_workspace_email; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_sales_reps
    ADD CONSTRAINT uq_debtor_sales_reps_workspace_email UNIQUE (workspace_id, email);


--
-- Name: form_3cd_reports uq_form_3cd_report_entity_fy_clause; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.form_3cd_reports
    ADD CONSTRAINT uq_form_3cd_report_entity_fy_clause UNIQUE (entity_id, financial_year, clause_no);


--
-- Name: form_3cd_report_rows uq_form_3cd_report_rows_scope; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.form_3cd_report_rows
    ADD CONSTRAINT uq_form_3cd_report_rows_scope UNIQUE (report_id, subsection, row_order);


--
-- Name: kyc_registrations uq_kyc_registration_entity_type_number; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kyc_registrations
    ADD CONSTRAINT uq_kyc_registration_entity_type_number UNIQUE (entity_id, registration_type, registration_number);


--
-- Name: license_allowed_access uq_license_allowed_access; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.license_allowed_access
    ADD CONSTRAINT uq_license_allowed_access UNIQUE (license_id);


--
-- Name: license_user_links uq_license_user; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.license_user_links
    ADD CONSTRAINT uq_license_user UNIQUE (license_id, user_id);


--
-- Name: lower_no_deduction uq_lower_no_deduction_entity_pan_fy_cert; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.lower_no_deduction
    ADD CONSTRAINT uq_lower_no_deduction_entity_pan_fy_cert UNIQUE (entity_id, pan, financial_year, certificate_number);


--
-- Name: metalco_mis_category uq_metalco_mis_category_company_stmt_main_sub; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_category
    ADD CONSTRAINT uq_metalco_mis_category_company_stmt_main_sub UNIQUE (company_id, statement_type, main_category, sub_category);


--
-- Name: metalco_mis_cost_centre uq_metalco_mis_cost_centre_company_name; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_cost_centre
    ADD CONSTRAINT uq_metalco_mis_cost_centre_company_name UNIQUE (company_id, name);


--
-- Name: metalco_mis_cost_centre_mapping uq_metalco_mis_cost_centre_mapping_company_name; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_cost_centre_mapping
    ADD CONSTRAINT uq_metalco_mis_cost_centre_mapping_company_name UNIQUE (company_id, cost_centre_name);


--
-- Name: metalco_mis_ledger uq_metalco_mis_ledger_company_name; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_ledger
    ADD CONSTRAINT uq_metalco_mis_ledger_company_name UNIQUE (company_id, name);


--
-- Name: metalco_mis_ledger_mapping uq_metalco_mis_ledger_mapping_company_name; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_ledger_mapping
    ADD CONSTRAINT uq_metalco_mis_ledger_mapping_company_name UNIQUE (company_id, ledger_name);


--
-- Name: metalco_mis_structure_item uq_metalco_mis_structure_company_identifier; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_structure_item
    ADD CONSTRAINT uq_metalco_mis_structure_company_identifier UNIQUE (company_id, identifier);


--
-- Name: metalco_mis_transaction uq_metalco_mis_txn_company_source; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_transaction
    ADD CONSTRAINT uq_metalco_mis_txn_company_source UNIQUE (company_id, source_voucher_id, source_line_id);


--
-- Name: metalco_mis_voucher_type_mapping uq_metalco_mis_voucher_type_mapping_company_name; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_voucher_type_mapping
    ADD CONSTRAINT uq_metalco_mis_voucher_type_mapping_company_name UNIQUE (company_id, voucher_type_name);


--
-- Name: metalco_mis_voucher_type uq_metalco_mis_vtype_company_name; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_voucher_type
    ADD CONSTRAINT uq_metalco_mis_vtype_company_name UNIQUE (company_id, name);


--
-- Name: compliance_tds_pan_verification_downloads uq_pan_verification_download_entity_token; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tds_pan_verification_downloads
    ADD CONSTRAINT uq_pan_verification_download_entity_token UNIQUE (entity_id, token_number);


--
-- Name: compliance_tds_pan_verification_tokens uq_pan_verification_token_entity_token; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_tds_pan_verification_tokens
    ADD CONSTRAINT uq_pan_verification_token_entity_token UNIQUE (entity_id, token_number);


--
-- Name: retail_mis_cost_centre uq_retail_mis_cost_centre_company_name; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_cost_centre
    ADD CONSTRAINT uq_retail_mis_cost_centre_company_name UNIQUE (company_id, name);


--
-- Name: retail_mis_ledger uq_retail_mis_ledger_company_name; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_ledger
    ADD CONSTRAINT uq_retail_mis_ledger_company_name UNIQUE (company_id, name);


--
-- Name: retail_mis_ledger_mapping uq_retail_mis_ledger_mapping_company_ledger; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_ledger_mapping
    ADD CONSTRAINT uq_retail_mis_ledger_mapping_company_ledger UNIQUE (company_id, ledger_name);


--
-- Name: retail_mis_ledger_connector_snapshot uq_retail_mis_ledger_snapshot_company_name; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_ledger_connector_snapshot
    ADD CONSTRAINT uq_retail_mis_ledger_snapshot_company_name UNIQUE (company_id, name);


--
-- Name: retail_mis_cost_centre_mapping uq_retail_mis_mapping_company_cost_centre; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_cost_centre_mapping
    ADD CONSTRAINT uq_retail_mis_mapping_company_cost_centre UNIQUE (company_id, cost_centre_name);


--
-- Name: retail_mis_master uq_retail_mis_master_company_store_code; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_master
    ADD CONSTRAINT uq_retail_mis_master_company_store_code UNIQUE (company_id, store_code);


--
-- Name: retail_mis_connector_snapshot uq_retail_mis_snapshot_company_name; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_connector_snapshot
    ADD CONSTRAINT uq_retail_mis_snapshot_company_name UNIQUE (company_id, name);


--
-- Name: retail_mis_structure_item uq_retail_mis_structure_company_identifier; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_structure_item
    ADD CONSTRAINT uq_retail_mis_structure_company_identifier UNIQUE (company_id, identifier);


--
-- Name: role_permissions uq_role_permissions_role_permission; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_permissions
    ADD CONSTRAINT uq_role_permissions_role_permission UNIQUE (role_id, permission_id);


--
-- Name: system_settings uq_system_settings_workspace_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.system_settings
    ADD CONSTRAINT uq_system_settings_workspace_key UNIQUE (workspace_id, key);


--
-- Name: tds_filing_challan_allocations uq_tds_challan_allocations_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_challan_allocations
    ADD CONSTRAINT uq_tds_challan_allocations_key UNIQUE (company_id, filing_id, record_key);


--
-- Name: tds_filing_challans uq_tds_challans_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_challans
    ADD CONSTRAINT uq_tds_challans_key UNIQUE (company_id, filing_id, record_key);


--
-- Name: tds_filing_correction_returns uq_tds_correction_sequence; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_correction_returns
    ADD CONSTRAINT uq_tds_correction_sequence UNIQUE (company_id, filing_id, correction_sequence);


--
-- Name: tds_filing_correction_versions uq_tds_correction_versions; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_correction_versions
    ADD CONSTRAINT uq_tds_correction_versions UNIQUE (company_id, filing_id, correction_id, version_no);


--
-- Name: tds_filing_deductee_transactions uq_tds_deductee_transactions_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_deductee_transactions
    ADD CONSTRAINT uq_tds_deductee_transactions_key UNIQUE (company_id, filing_id, record_key);


--
-- Name: tds_filing_deductors uq_tds_deductors_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_deductors
    ADD CONSTRAINT uq_tds_deductors_key UNIQUE (company_id, filing_id, record_key);


--
-- Name: tds_filing_employees uq_tds_employees_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_employees
    ADD CONSTRAINT uq_tds_employees_key UNIQUE (company_id, filing_id, record_key);


--
-- Name: tds_filing_setups uq_tds_filing_setups_company_filing; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_setups
    ADD CONSTRAINT uq_tds_filing_setups_company_filing UNIQUE (company_id, filing_id);


--
-- Name: tds_filing_fvu_files uq_tds_fvu_files_version; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_fvu_files
    ADD CONSTRAINT uq_tds_fvu_files_version UNIQUE (company_id, filing_id, version_no);


--
-- Name: tds_filing_investment_declarations uq_tds_investment_declarations_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_investment_declarations
    ADD CONSTRAINT uq_tds_investment_declarations_key UNIQUE (company_id, filing_id, record_key);


--
-- Name: tds_filing_lower_deduction_certificates uq_tds_lower_deduction_certificates_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_lower_deduction_certificates
    ADD CONSTRAINT uq_tds_lower_deduction_certificates_key UNIQUE (company_id, filing_id, record_key);


--
-- Name: tds_filing_return_files uq_tds_return_files_version; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_return_files
    ADD CONSTRAINT uq_tds_return_files_version UNIQUE (company_id, filing_id, version_no);


--
-- Name: tds_filing_salary_details uq_tds_salary_details_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_salary_details
    ADD CONSTRAINT uq_tds_salary_details_key UNIQUE (company_id, filing_id, record_key);


--
-- Name: tds_filing_tax_computations uq_tds_tax_computations_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_tax_computations
    ADD CONSTRAINT uq_tds_tax_computations_key UNIQUE (company_id, filing_id, record_key);


--
-- Name: tds_filing_vendors uq_tds_vendors_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_filing_vendors
    ADD CONSTRAINT uq_tds_vendors_key UNIQUE (company_id, filing_id, record_key);


--
-- Name: user_allowed_access uq_user_allowed_access; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_allowed_access
    ADD CONSTRAINT uq_user_allowed_access UNIQUE (user_id);


--
-- Name: user_allowed_features uq_user_feature; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_allowed_features
    ADD CONSTRAINT uq_user_feature UNIQUE (user_id, feature_key);


--
-- Name: user_permissions uq_user_permissions_user_permission; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_permissions
    ADD CONSTRAINT uq_user_permissions_user_permission UNIQUE (user_id, permission_id);


--
-- Name: user_roles uq_user_roles_user_role; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT uq_user_roles_user_role UNIQUE (user_id, role_id);


--
-- Name: workspace_user_links uq_workspace_user; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_user_links
    ADD CONSTRAINT uq_workspace_user UNIQUE (workspace_id, user_id);


--
-- Name: workspace_user_access uq_workspace_user_access_user_workspace; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_user_access
    ADD CONSTRAINT uq_workspace_user_access_user_workspace UNIQUE (user_id, workspace_id);


--
-- Name: user_allowed_access user_allowed_access_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_allowed_access
    ADD CONSTRAINT user_allowed_access_pkey PRIMARY KEY (id);


--
-- Name: user_allowed_features user_allowed_features_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_allowed_features
    ADD CONSTRAINT user_allowed_features_pkey PRIMARY KEY (id);


--
-- Name: user_permissions user_permissions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_permissions
    ADD CONSTRAINT user_permissions_pkey PRIMARY KEY (id);


--
-- Name: user_roles user_roles_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_pkey PRIMARY KEY (id);


--
-- Name: user_sessions user_sessions_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_sessions
    ADD CONSTRAINT user_sessions_pkey PRIMARY KEY (id);


--
-- Name: users users_email_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_email_key UNIQUE (email);


--
-- Name: users users_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.users
    ADD CONSTRAINT users_pkey PRIMARY KEY (id);


--
-- Name: client_connector_credentials ux_client_connector_credential; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_connector_credentials
    ADD CONSTRAINT ux_client_connector_credential UNIQUE (client_id, connector_id);


--
-- Name: external_connector_client_access ux_external_connector_client_access; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_connector_client_access
    ADD CONSTRAINT ux_external_connector_client_access UNIQUE (user_id, client_id);


--
-- Name: voucher_cost_allocations voucher_cost_allocations_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_cost_allocations
    ADD CONSTRAINT voucher_cost_allocations_pkey PRIMARY KEY (id);


--
-- Name: voucher_header voucher_header_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_header
    ADD CONSTRAINT voucher_header_pkey PRIMARY KEY (id);


--
-- Name: voucher_inventory_lines voucher_inventory_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_inventory_lines
    ADD CONSTRAINT voucher_inventory_lines_pkey PRIMARY KEY (id);


--
-- Name: voucher_ledger_lines voucher_ledger_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_ledger_lines
    ADD CONSTRAINT voucher_ledger_lines_pkey PRIMARY KEY (id);


--
-- Name: voucher_tax_lines voucher_tax_lines_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_tax_lines
    ADD CONSTRAINT voucher_tax_lines_pkey PRIMARY KEY (id);


--
-- Name: voucher_type_master voucher_type_master_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_type_master
    ADD CONSTRAINT voucher_type_master_pkey PRIMARY KEY (id);


--
-- Name: workspace_licenses workspace_licenses_license_name_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_licenses
    ADD CONSTRAINT workspace_licenses_license_name_key UNIQUE (license_name);


--
-- Name: workspace_licenses workspace_licenses_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_licenses
    ADD CONSTRAINT workspace_licenses_pkey PRIMARY KEY (id);


--
-- Name: workspace_members workspace_members_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_members
    ADD CONSTRAINT workspace_members_pkey PRIMARY KEY (id);


--
-- Name: workspace_members workspace_members_workspace_id_user_id_key; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_members
    ADD CONSTRAINT workspace_members_workspace_id_user_id_key UNIQUE (workspace_id, user_id);


--
-- Name: workspace_user_access workspace_user_access_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_user_access
    ADD CONSTRAINT workspace_user_access_pkey PRIMARY KEY (id);


--
-- Name: workspace_user_links workspace_user_links_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_user_links
    ADD CONSTRAINT workspace_user_links_pkey PRIMARY KEY (id);


--
-- Name: workspaces workspaces_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspaces
    ADD CONSTRAINT workspaces_pkey PRIMARY KEY (id);


--
-- Name: workstation_agent_state workstation_agent_state_pkey; Type: CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workstation_agent_state
    ADD CONSTRAINT workstation_agent_state_pkey PRIMARY KEY (id);


--
-- Name: BooksTds_companyId_periodKey_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BooksTds_companyId_periodKey_idx" ON public."BooksTds" USING btree ("companyId", "periodKey");


--
-- Name: BooksTds_companyId_tan_pan_section_periodKey_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "BooksTds_companyId_tan_pan_section_periodKey_idx" ON public."BooksTds" USING btree ("companyId", tan, pan, section, "periodKey");


--
-- Name: CompanyMembership_userId_workspaceId_companyId_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "CompanyMembership_userId_workspaceId_companyId_key" ON public."CompanyMembership" USING btree ("userId", "workspaceId", "companyId");


--
-- Name: CompanyMembership_workspaceId_companyId_role_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "CompanyMembership_workspaceId_companyId_role_idx" ON public."CompanyMembership" USING btree ("workspaceId", "companyId", role);


--
-- Name: Company_workspaceId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Company_workspaceId_idx" ON public."Company" USING btree ("workspaceId");


--
-- Name: Company_workspaceId_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Company_workspaceId_name_key" ON public."Company" USING btree ("workspaceId", name);


--
-- Name: DeductorDetail_companyId_personMasterId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DeductorDetail_companyId_personMasterId_idx" ON public."DeductorDetail" USING btree ("companyId", "personMasterId");


--
-- Name: DeductorDetail_companyId_tan_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "DeductorDetail_companyId_tan_idx" ON public."DeductorDetail" USING btree ("companyId", tan);


--
-- Name: Form26asTds_companyId_tan_pan_section_periodKey_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "Form26asTds_companyId_tan_pan_section_periodKey_idx" ON public."Form26asTds" USING btree ("companyId", tan, pan, section, "periodKey");


--
-- Name: NatureOfTransaction_userId_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "NatureOfTransaction_userId_idx" ON public."NatureOfTransaction" USING btree ("userId");


--
-- Name: NatureOfTransaction_userId_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "NatureOfTransaction_userId_name_key" ON public."NatureOfTransaction" USING btree ("userId", name);


--
-- Name: PersonMaster_companyId_isSystem_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PersonMaster_companyId_isSystem_idx" ON public."PersonMaster" USING btree ("companyId", "isSystem");


--
-- Name: PersonMaster_companyId_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "PersonMaster_companyId_name_key" ON public."PersonMaster" USING btree ("companyId", name);


--
-- Name: PortalPaymentHistory_companyId_financialYear_paymentDateTime_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "PortalPaymentHistory_companyId_financialYear_paymentDateTime_id" ON public."PortalPaymentHistory" USING btree ("companyId", "financialYear", "paymentDateTime");


--
-- Name: PortalPaymentHistory_companyId_financialYear_sourceKey_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "PortalPaymentHistory_companyId_financialYear_sourceKey_key" ON public."PortalPaymentHistory" USING btree ("companyId", "financialYear", "sourceKey");


--
-- Name: UploadBatch_companyId_sourceType_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "UploadBatch_companyId_sourceType_createdAt_idx" ON public."UploadBatch" USING btree ("companyId", "sourceType", "createdAt");


--
-- Name: UserInvitation_status_createdAt_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "UserInvitation_status_createdAt_idx" ON public."UserInvitation" USING btree (status, "createdAt");


--
-- Name: UserInvitation_workspaceId_companyId_email_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX "UserInvitation_workspaceId_companyId_email_idx" ON public."UserInvitation" USING btree ("workspaceId", "companyId", email);


--
-- Name: Workspace_name_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX "Workspace_name_key" ON public."Workspace" USING btree (name);


--
-- Name: idx_audit_log_batch; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_audit_log_batch ON public.books_import_audit_log USING btree (batch_id, created_at DESC);


--
-- Name: idx_audit_log_client_workspace; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_audit_log_client_workspace ON public.books_import_audit_log USING btree (client_id, workspace_id, created_at DESC);


--
-- Name: idx_books_import_transfer_batch; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_books_import_transfer_batch ON public.books_import_transfer_items USING btree (batch_id, classification_status, decision);


--
-- Name: idx_books_import_transfer_voucher; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_books_import_transfer_voucher ON public.books_import_transfer_items USING btree (batch_id, voucher_id);


--
-- Name: idx_books_import_update_snapshots_batch; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_books_import_update_snapshots_batch ON public.books_import_update_snapshots USING btree (batch_id, created_at DESC);


--
-- Name: idx_books_import_update_snapshots_target; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_books_import_update_snapshots_target ON public.books_import_update_snapshots USING btree (target_table, target_record_id);


--
-- Name: idx_books_purchases_client_fy_period; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_books_purchases_client_fy_period ON public.books_purchases USING btree (client_id, financial_year_id, return_period);


--
-- Name: idx_books_purchases_date_filter; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_books_purchases_date_filter ON public.books_purchases USING btree (COALESCE(book_voucher_date, invoice_date), return_period);


--
-- Name: idx_books_sales_client_fy_period; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_books_sales_client_fy_period ON public.books_sales USING btree (client_id, financial_year_id, return_period);


--
-- Name: idx_books_sales_date_filter; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_books_sales_date_filter ON public.books_sales USING btree (COALESCE(book_date, invoice_date), return_period);


--
-- Name: idx_books_sales_ignored_scope; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_books_sales_ignored_scope ON public.books_sales USING btree (client_id, financial_year_id, is_ignored);


--
-- Name: idx_builder_execution_logs_run; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_builder_execution_logs_run ON public.builder_execution_logs USING btree (run_id, created_at);


--
-- Name: idx_builder_outputs_run; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_builder_outputs_run ON public.builder_outputs USING btree (run_id, created_at);


--
-- Name: idx_builder_portals_license; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_builder_portals_license ON public.builder_portals USING btree (license_id);


--
-- Name: idx_builder_selectors_portal; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_builder_selectors_portal ON public.builder_selectors USING btree (portal_id);


--
-- Name: idx_builder_sessions_lookup; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_builder_sessions_lookup ON public.builder_sessions USING btree (license_id, status, last_activity_at DESC);


--
-- Name: idx_builder_workflow_runs_lookup; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_builder_workflow_runs_lookup ON public.builder_workflow_runs USING btree (license_id, workflow_id, created_at DESC);


--
-- Name: idx_builder_workflow_steps_workflow; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_builder_workflow_steps_workflow ON public.builder_workflow_steps USING btree (workflow_id, step_order);


--
-- Name: idx_builder_workflows_portal; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_builder_workflows_portal ON public.builder_workflows USING btree (portal_id);


--
-- Name: idx_cash_ledger_client_fy; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_cash_ledger_client_fy ON public.cash_ledger USING btree (client_id, financial_year_id);


--
-- Name: idx_cash_ledger_client_fy_date_sr; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_cash_ledger_client_fy_date_sr ON public.cash_ledger USING btree (client_id, financial_year_id, date_of_deposit, sr_no);


--
-- Name: idx_cash_ledger_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_cash_ledger_date ON public.cash_ledger USING btree (date_of_deposit);


--
-- Name: idx_clients_workspace; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_clients_workspace ON public.clients USING btree (workspace_id);


--
-- Name: idx_compliance_override_pending; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_compliance_override_pending ON public.compliance_status_overrides USING btree (client_id, financial_year_id, approval_status) WHERE (((approval_status)::text = 'PENDING'::text) AND (is_active = true));


--
-- Name: idx_compliance_override_scope; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_compliance_override_scope ON public.compliance_status_overrides USING btree (client_id, financial_year_id, return_period, module_key, approval_status, is_active, requested_at DESC);


--
-- Name: idx_compliance_period_verifications_scope; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_compliance_period_verifications_scope ON public.compliance_period_verifications USING btree (client_id, financial_year_id, return_period);


--
-- Name: idx_credit_ledger_client_fy; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_credit_ledger_client_fy ON public.credit_ledger USING btree (client_id, financial_year_id);


--
-- Name: idx_credit_ledger_client_fy_date_sr; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_credit_ledger_client_fy_date_sr ON public.credit_ledger USING btree (client_id, financial_year_id, date, sr_no);


--
-- Name: idx_credit_ledger_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_credit_ledger_date ON public.credit_ledger USING btree (date);


--
-- Name: idx_einvoice_books_client_fy; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_einvoice_books_client_fy ON public.einvoice_books_tags USING btree (client_id, financial_year_id);


--
-- Name: idx_einvoice_books_einvoice; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_einvoice_books_einvoice ON public.einvoice_books_tags USING btree (einvoice_id);


--
-- Name: idx_einvoice_books_sales; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_einvoice_books_sales ON public.einvoice_books_tags USING btree (books_sales_id);


--
-- Name: idx_einvoice_client_fy_period; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_einvoice_client_fy_period ON public.e_invoice_data USING btree (client_id, financial_year_id, return_period);


--
-- Name: idx_einvoice_date_filter; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_einvoice_date_filter ON public.e_invoice_data USING btree (invoice_date, return_period);


--
-- Name: idx_financial_years_client; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_financial_years_client ON public.financial_years USING btree (client_id);


--
-- Name: idx_fixed_asset_class_master_entity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_fixed_asset_class_master_entity ON public.fixed_asset_class_master USING btree (entity_id);


--
-- Name: idx_fixed_asset_group_master_entity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_fixed_asset_group_master_entity ON public.fixed_asset_group_master USING btree (entity_id);


--
-- Name: idx_fixed_asset_useful_life_master_entity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_fixed_asset_useful_life_master_entity ON public.fixed_asset_useful_life_master USING btree (entity_id);


--
-- Name: idx_fixed_assets_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_fixed_assets_entity_id ON public.fixed_assets USING btree (entity_id);


--
-- Name: idx_gst_activity_scope; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gst_activity_scope ON public.gst_activity_log USING btree (client_id, financial_year_id, module_key, created_at DESC);


--
-- Name: idx_gst_activity_severity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gst_activity_severity ON public.gst_activity_log USING btree (client_id, severity, created_at DESC);


--
-- Name: idx_gst_filing_summary_scope; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gst_filing_summary_scope ON public.gst_filing_summary USING btree (client_id, financial_year_id, return_period, return_type);


--
-- Name: idx_gst_filing_summary_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gst_filing_summary_status ON public.gst_filing_summary USING btree (client_id, financial_year_id, return_type, filing_status);


--
-- Name: idx_gst_filing_summary_synced; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gst_filing_summary_synced ON public.gst_filing_summary USING btree (client_id, financial_year_id, synced_at DESC);


--
-- Name: idx_gst_month_close_events_scope; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gst_month_close_events_scope ON public.gst_month_close_events USING btree (client_id, financial_year_id, return_period, created_at DESC);


--
-- Name: idx_gst_month_close_scope; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gst_month_close_scope ON public.gst_month_close_status USING btree (client_id, financial_year_id, return_period);


--
-- Name: idx_gst_pmt06_scope; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gst_pmt06_scope ON public.gst_pmt06_challans USING btree (client_id, financial_year_id, return_period);


--
-- Name: idx_gst_portal_download_files_gstin; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gst_portal_download_files_gstin ON public.gst_portal_download_files USING btree (client_id, gstin, downloaded_at DESC);


--
-- Name: idx_gst_portal_download_files_run; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gst_portal_download_files_run ON public.gst_portal_download_files USING btree (source_run_id, downloaded_at DESC);


--
-- Name: idx_gst_portal_download_files_scope; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gst_portal_download_files_scope ON public.gst_portal_download_files USING btree (client_id, return_type, financial_year, return_period, downloaded_at DESC);


--
-- Name: idx_gstr1_books_books_fp; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gstr1_books_books_fp ON public.gstr1_books_tags USING btree (client_id, books_fingerprint);


--
-- Name: idx_gstr1_books_client_fy; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gstr1_books_client_fy ON public.gstr1_books_tags USING btree (client_id, financial_year_id);


--
-- Name: idx_gstr1_books_gstr1; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gstr1_books_gstr1 ON public.gstr1_books_tags USING btree (gstr1_id);


--
-- Name: idx_gstr1_books_gstr1_fp; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gstr1_books_gstr1_fp ON public.gstr1_books_tags USING btree (client_id, gstr1_fingerprint);


--
-- Name: idx_gstr1_books_sales; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gstr1_books_sales ON public.gstr1_books_tags USING btree (books_sales_id);


--
-- Name: idx_gstr1_client_fy_period; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gstr1_client_fy_period ON public.gstr1_data USING btree (client_id, financial_year_id, return_period);


--
-- Name: idx_gstr1_period_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gstr1_period_date ON public.gstr1_data USING btree (return_period);


--
-- Name: idx_gstr2b_client_fy_period; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gstr2b_client_fy_period ON public.gstr2b_data USING btree (client_id, financial_year_id, return_period);


--
-- Name: idx_gstr2b_period_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gstr2b_period_date ON public.gstr2b_data USING btree (return_period);


--
-- Name: idx_gstr2b_purchases_books; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gstr2b_purchases_books ON public.gstr2b_purchases_tags USING btree (books_purchases_id);


--
-- Name: idx_gstr2b_purchases_client_fy; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gstr2b_purchases_client_fy ON public.gstr2b_purchases_tags USING btree (client_id, financial_year_id);


--
-- Name: idx_gstr2b_purchases_gstr2b; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gstr2b_purchases_gstr2b ON public.gstr2b_purchases_tags USING btree (gstr2b_id);


--
-- Name: idx_gstr3b_client_fy_period; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gstr3b_client_fy_period ON public.gstr3b_data USING btree (client_id, financial_year_id, return_period);


--
-- Name: idx_gstr3b_client_gstin_period; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_gstr3b_client_gstin_period ON public.gstr3b_data USING btree (client_id, gstin_id, financial_year_id, return_period);


--
-- Name: idx_import_batches_batch_code; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_import_batches_batch_code ON public.books_import_batches USING btree (batch_code);


--
-- Name: idx_import_batches_client; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_import_batches_client ON public.books_import_batches USING btree (client_id, status, created_at DESC);


--
-- Name: idx_ims_action_history_record; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ims_action_history_record ON public.ims_action_history USING btree (gstr2b_id, acted_at DESC);


--
-- Name: idx_ims_action_history_scope; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ims_action_history_scope ON public.ims_action_history USING btree (client_id, financial_year_id, acted_at DESC);


--
-- Name: idx_ims_action_history_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ims_action_history_status ON public.ims_action_history USING btree (new_action_status, acted_at DESC);


--
-- Name: idx_ims_actions_gstr2b_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ims_actions_gstr2b_id ON public.ims_actions USING btree (gstr2b_id);


--
-- Name: idx_ims_actions_scope; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ims_actions_scope ON public.ims_actions USING btree (client_id, financial_year_id);


--
-- Name: idx_ims_actions_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ims_actions_status ON public.ims_actions USING btree (action_status);


--
-- Name: idx_ims_approval_requested_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ims_approval_requested_by ON public.ims_action_approval_requests USING btree (requested_by, requested_at DESC);


--
-- Name: idx_ims_approval_scope; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_ims_approval_scope ON public.ims_action_approval_requests USING btree (client_id, financial_year_id, approval_status, requested_at DESC);


--
-- Name: idx_liability_ledger_client_fy; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_liability_ledger_client_fy ON public.liability_ledger USING btree (client_id, financial_year_id);


--
-- Name: idx_liability_ledger_client_fy_period; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_liability_ledger_client_fy_period ON public.liability_ledger USING btree (client_id, financial_year_id, tax_period);


--
-- Name: idx_liability_ledger_period; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_liability_ledger_period ON public.liability_ledger USING btree (tax_period);


--
-- Name: idx_missing_items_batch; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_missing_items_batch ON public.books_import_missing_items USING btree (batch_id, module);


--
-- Name: idx_staging_purchases_batch; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_staging_purchases_batch ON public.books_import_staging_purchases USING btree (batch_id, match_category);


--
-- Name: idx_staging_purchases_invoice; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_staging_purchases_invoice ON public.books_import_staging_purchases USING btree (batch_id, invoice_number, supplier_gstin);


--
-- Name: idx_staging_sales_batch; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_staging_sales_batch ON public.books_import_staging_sales USING btree (batch_id, match_category);


--
-- Name: idx_staging_sales_invoice; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_staging_sales_invoice ON public.books_import_staging_sales USING btree (batch_id, invoice_number, customer_gstin);


--
-- Name: idx_tracker_entities_license_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tracker_entities_license_id ON public.tracker_entities USING btree (license_id);


--
-- Name: idx_tracker_entities_license_platform_company; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_tracker_entities_license_platform_company ON public.tracker_entities USING btree (license_id, platform_company_id) WHERE (platform_company_id IS NOT NULL);


--
-- Name: idx_tracker_entities_license_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tracker_entities_license_status ON public.tracker_entities USING btree (license_id, status);


--
-- Name: idx_tracker_entities_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tracker_entities_status ON public.tracker_entities USING btree (status);


--
-- Name: idx_tracker_module_records_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tracker_module_records_entity_id ON public.tracker_module_records USING btree (entity_id);


--
-- Name: idx_tracker_module_records_entity_module; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tracker_module_records_entity_module ON public.tracker_module_records USING btree (entity_id, module_key);


--
-- Name: idx_tracker_module_records_entity_module_import_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX idx_tracker_module_records_entity_module_import_key ON public.tracker_module_records USING btree (entity_id, module_key, import_key);


--
-- Name: idx_tracker_module_records_module_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tracker_module_records_module_key ON public.tracker_module_records USING btree (module_key);


--
-- Name: idx_tracker_rents_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tracker_rents_entity_id ON public.tracker_rents USING btree (entity_id);


--
-- Name: idx_tracker_rents_party_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tracker_rents_party_name ON public.tracker_rents USING btree (lower(party_name));


--
-- Name: idx_tracker_upload_batches_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tracker_upload_batches_entity_id ON public.tracker_upload_batches USING btree (entity_id);


--
-- Name: idx_tracker_upload_batches_module_key_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_tracker_upload_batches_module_key_created_at ON public.tracker_upload_batches USING btree (module_key, created_at DESC);


--
-- Name: idx_upload_validations_upload; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_upload_validations_upload ON public.upload_validations USING btree (upload_id);


--
-- Name: idx_uploads_client_fy; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_uploads_client_fy ON public.uploads USING btree (client_id, financial_year_id);


--
-- Name: idx_workspace_members_user; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_workspace_members_user ON public.workspace_members USING btree (user_id, workspace_id);


--
-- Name: idx_workstation_agent_state_saved_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX idx_workstation_agent_state_saved_at ON public.workstation_agent_state USING btree (saved_at);


--
-- Name: ix_adj_company_basis_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_adj_company_basis_date ON public.adjustment_entries USING btree (company_id, financial_basis, entry_date);


--
-- Name: ix_adj_company_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_adj_company_date ON public.adjustment_entries USING btree (company_id, entry_date);


--
-- Name: ix_adjustment_entries_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_adjustment_entries_company_id ON public.adjustment_entries USING btree (company_id);


--
-- Name: ix_adjustment_entries_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_adjustment_entries_id ON public.adjustment_entries USING btree (id);


--
-- Name: ix_adjustment_entries_period_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_adjustment_entries_period_id ON public.adjustment_entries USING btree (period_id);


--
-- Name: ix_adjustment_lines_adjustment_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_adjustment_lines_adjustment_id ON public.adjustment_lines USING btree (adjustment_id);


--
-- Name: ix_adjustment_lines_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_adjustment_lines_id ON public.adjustment_lines USING btree (id);


--
-- Name: ix_adjustment_logs_adjustment_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_adjustment_logs_adjustment_id ON public.adjustment_logs USING btree (adjustment_id);


--
-- Name: ix_adjustment_logs_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_adjustment_logs_id ON public.adjustment_logs USING btree (id);


--
-- Name: ix_admin_financial_years_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_admin_financial_years_id ON public.admin_financial_years USING btree (id);


--
-- Name: ix_admin_financial_years_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_admin_financial_years_workspace_id ON public.admin_financial_years USING btree (workspace_id);


--
-- Name: ix_audit_log_action; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_audit_log_action ON public.audit_log USING btree (action);


--
-- Name: ix_audit_log_branch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_audit_log_branch_id ON public.audit_log USING btree (branch_id);


--
-- Name: ix_audit_log_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_audit_log_company_id ON public.audit_log USING btree (company_id);


--
-- Name: ix_audit_log_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_audit_log_created_at ON public.audit_log USING btree (created_at);


--
-- Name: ix_audit_log_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_audit_log_id ON public.audit_log USING btree (id);


--
-- Name: ix_audit_log_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_audit_log_user_id ON public.audit_log USING btree (user_id);


--
-- Name: ix_audit_log_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_audit_log_workspace_id ON public.audit_log USING btree (workspace_id);


--
-- Name: ix_bcba_company_book; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_bcba_company_book ON public.books_closure_bank_accounts USING btree (company_id, entity_book_id);


--
-- Name: ix_bcbs_company_period; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_bcbs_company_period ON public.books_closure_bank_statements USING btree (company_id, period_year, period_month);


--
-- Name: ix_bcm_company_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_bcm_company_type ON public.books_closure_masters USING btree (company_id, master_type);


--
-- Name: ix_bcp_company_book_period; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_bcp_company_book_period ON public.books_closure_periods USING btree (company_id, entity_book_id, period_year, period_month);


--
-- Name: ix_bcsl_statement_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_bcsl_statement_status ON public.books_closure_bank_statement_lines USING btree (statement_id, match_status);


--
-- Name: ix_bct_period_area; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_bct_period_area ON public.books_closure_tasks USING btree (closure_period_id, area_key);


--
-- Name: ix_books_closure_adjustment_links_adjustment_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_adjustment_links_adjustment_id ON public.books_closure_adjustment_links USING btree (adjustment_id);


--
-- Name: ix_books_closure_adjustment_links_closure_period_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_adjustment_links_closure_period_id ON public.books_closure_adjustment_links USING btree (closure_period_id);


--
-- Name: ix_books_closure_adjustment_links_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_adjustment_links_company_id ON public.books_closure_adjustment_links USING btree (company_id);


--
-- Name: ix_books_closure_adjustment_links_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_adjustment_links_id ON public.books_closure_adjustment_links USING btree (id);


--
-- Name: ix_books_closure_adjustment_links_task_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_adjustment_links_task_id ON public.books_closure_adjustment_links USING btree (task_id);


--
-- Name: ix_books_closure_bank_accounts_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_bank_accounts_company_id ON public.books_closure_bank_accounts USING btree (company_id);


--
-- Name: ix_books_closure_bank_accounts_entity_book_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_bank_accounts_entity_book_id ON public.books_closure_bank_accounts USING btree (entity_book_id);


--
-- Name: ix_books_closure_bank_accounts_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_bank_accounts_id ON public.books_closure_bank_accounts USING btree (id);


--
-- Name: ix_books_closure_bank_accounts_is_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_bank_accounts_is_active ON public.books_closure_bank_accounts USING btree (is_active);


--
-- Name: ix_books_closure_bank_accounts_ledger_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_bank_accounts_ledger_id ON public.books_closure_bank_accounts USING btree (ledger_id);


--
-- Name: ix_books_closure_bank_accounts_ledger_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_bank_accounts_ledger_name ON public.books_closure_bank_accounts USING btree (ledger_name);


--
-- Name: ix_books_closure_bank_statement_lines_amount; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_bank_statement_lines_amount ON public.books_closure_bank_statement_lines USING btree (amount);


--
-- Name: ix_books_closure_bank_statement_lines_cheque_number; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_bank_statement_lines_cheque_number ON public.books_closure_bank_statement_lines USING btree (cheque_number);


--
-- Name: ix_books_closure_bank_statement_lines_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_bank_statement_lines_company_id ON public.books_closure_bank_statement_lines USING btree (company_id);


--
-- Name: ix_books_closure_bank_statement_lines_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_bank_statement_lines_id ON public.books_closure_bank_statement_lines USING btree (id);


--
-- Name: ix_books_closure_bank_statement_lines_match_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_bank_statement_lines_match_status ON public.books_closure_bank_statement_lines USING btree (match_status);


--
-- Name: ix_books_closure_bank_statement_lines_reference; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_bank_statement_lines_reference ON public.books_closure_bank_statement_lines USING btree (reference);


--
-- Name: ix_books_closure_bank_statement_lines_statement_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_bank_statement_lines_statement_id ON public.books_closure_bank_statement_lines USING btree (statement_id);


--
-- Name: ix_books_closure_bank_statement_lines_transaction_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_bank_statement_lines_transaction_date ON public.books_closure_bank_statement_lines USING btree (transaction_date);


--
-- Name: ix_books_closure_bank_statements_bank_account_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_bank_statements_bank_account_id ON public.books_closure_bank_statements USING btree (bank_account_id);


--
-- Name: ix_books_closure_bank_statements_closure_period_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_bank_statements_closure_period_id ON public.books_closure_bank_statements USING btree (closure_period_id);


--
-- Name: ix_books_closure_bank_statements_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_bank_statements_company_id ON public.books_closure_bank_statements USING btree (company_id);


--
-- Name: ix_books_closure_bank_statements_entity_book_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_bank_statements_entity_book_id ON public.books_closure_bank_statements USING btree (entity_book_id);


--
-- Name: ix_books_closure_bank_statements_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_bank_statements_id ON public.books_closure_bank_statements USING btree (id);


--
-- Name: ix_books_closure_bank_statements_period_month; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_bank_statements_period_month ON public.books_closure_bank_statements USING btree (period_month);


--
-- Name: ix_books_closure_bank_statements_period_year; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_bank_statements_period_year ON public.books_closure_bank_statements USING btree (period_year);


--
-- Name: ix_books_closure_bank_statements_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_bank_statements_status ON public.books_closure_bank_statements USING btree (status);


--
-- Name: ix_books_closure_brs_matches_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_brs_matches_id ON public.books_closure_brs_matches USING btree (id);


--
-- Name: ix_books_closure_brs_matches_match_group_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_brs_matches_match_group_key ON public.books_closure_brs_matches USING btree (match_group_key);


--
-- Name: ix_books_closure_brs_matches_statement_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_brs_matches_statement_id ON public.books_closure_brs_matches USING btree (statement_id);


--
-- Name: ix_books_closure_brs_matches_statement_line_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_brs_matches_statement_line_id ON public.books_closure_brs_matches USING btree (statement_line_id);


--
-- Name: ix_books_closure_brs_matches_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_brs_matches_status ON public.books_closure_brs_matches USING btree (status);


--
-- Name: ix_books_closure_brs_matches_voucher_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_brs_matches_voucher_id ON public.books_closure_brs_matches USING btree (voucher_id);


--
-- Name: ix_books_closure_brs_matches_voucher_ledger_line_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_brs_matches_voucher_ledger_line_id ON public.books_closure_brs_matches USING btree (voucher_ledger_line_id);


--
-- Name: ix_books_closure_evidence_closure_period_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_evidence_closure_period_id ON public.books_closure_evidence USING btree (closure_period_id);


--
-- Name: ix_books_closure_evidence_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_evidence_company_id ON public.books_closure_evidence USING btree (company_id);


--
-- Name: ix_books_closure_evidence_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_evidence_id ON public.books_closure_evidence USING btree (id);


--
-- Name: ix_books_closure_evidence_task_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_evidence_task_id ON public.books_closure_evidence USING btree (task_id);


--
-- Name: ix_books_closure_masters_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_masters_company_id ON public.books_closure_masters USING btree (company_id);


--
-- Name: ix_books_closure_masters_entity_book_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_masters_entity_book_id ON public.books_closure_masters USING btree (entity_book_id);


--
-- Name: ix_books_closure_masters_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_masters_id ON public.books_closure_masters USING btree (id);


--
-- Name: ix_books_closure_masters_is_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_masters_is_active ON public.books_closure_masters USING btree (is_active);


--
-- Name: ix_books_closure_masters_master_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_masters_master_type ON public.books_closure_masters USING btree (master_type);


--
-- Name: ix_books_closure_periods_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_periods_company_id ON public.books_closure_periods USING btree (company_id);


--
-- Name: ix_books_closure_periods_entity_book_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_periods_entity_book_id ON public.books_closure_periods USING btree (entity_book_id);


--
-- Name: ix_books_closure_periods_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_periods_id ON public.books_closure_periods USING btree (id);


--
-- Name: ix_books_closure_periods_period_month; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_periods_period_month ON public.books_closure_periods USING btree (period_month);


--
-- Name: ix_books_closure_periods_period_quarter; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_periods_period_quarter ON public.books_closure_periods USING btree (period_quarter);


--
-- Name: ix_books_closure_periods_period_year; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_periods_period_year ON public.books_closure_periods USING btree (period_year);


--
-- Name: ix_books_closure_periods_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_periods_status ON public.books_closure_periods USING btree (status);


--
-- Name: ix_books_closure_tasks_area_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_tasks_area_key ON public.books_closure_tasks USING btree (area_key);


--
-- Name: ix_books_closure_tasks_closure_period_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_tasks_closure_period_id ON public.books_closure_tasks USING btree (closure_period_id);


--
-- Name: ix_books_closure_tasks_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_tasks_company_id ON public.books_closure_tasks USING btree (company_id);


--
-- Name: ix_books_closure_tasks_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_tasks_id ON public.books_closure_tasks USING btree (id);


--
-- Name: ix_books_closure_tasks_item_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_tasks_item_key ON public.books_closure_tasks USING btree (item_key);


--
-- Name: ix_books_closure_tasks_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_closure_tasks_status ON public.books_closure_tasks USING btree (status);


--
-- Name: ix_books_credit_notes_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_credit_notes_company_id ON public.books_credit_notes USING btree (company_id);


--
-- Name: ix_books_credit_notes_created_by_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_credit_notes_created_by_user_id ON public.books_credit_notes USING btree (created_by_user_id);


--
-- Name: ix_books_credit_notes_credit_note_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_credit_notes_credit_note_date ON public.books_credit_notes USING btree (credit_note_date);


--
-- Name: ix_books_credit_notes_credit_note_number; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_credit_notes_credit_note_number ON public.books_credit_notes USING btree (credit_note_number);


--
-- Name: ix_books_credit_notes_customer_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_credit_notes_customer_name ON public.books_credit_notes USING btree (customer_name);


--
-- Name: ix_books_credit_notes_entity_book_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_credit_notes_entity_book_id ON public.books_credit_notes USING btree (entity_book_id);


--
-- Name: ix_books_credit_notes_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_credit_notes_id ON public.books_credit_notes USING btree (id);


--
-- Name: ix_books_credit_notes_original_invoice_number; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_credit_notes_original_invoice_number ON public.books_credit_notes USING btree (original_invoice_number);


--
-- Name: ix_books_credit_notes_scope_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_credit_notes_scope_date ON public.books_credit_notes USING btree (workspace_id, company_id, entity_book_id, credit_note_date);


--
-- Name: ix_books_credit_notes_scope_number; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_credit_notes_scope_number ON public.books_credit_notes USING btree (workspace_id, company_id, entity_book_id, credit_note_number);


--
-- Name: ix_books_credit_notes_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_credit_notes_workspace_id ON public.books_credit_notes USING btree (workspace_id);


--
-- Name: ix_books_records_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_records_client_id ON public.books_records USING btree (client_id);


--
-- Name: ix_books_records_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_records_company_id ON public.books_records USING btree (company_id);


--
-- Name: ix_books_records_created_by_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_records_created_by_user_id ON public.books_records USING btree (created_by_user_id);


--
-- Name: ix_books_records_entity_book_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_records_entity_book_id ON public.books_records USING btree (entity_book_id);


--
-- Name: ix_books_records_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_records_id ON public.books_records USING btree (id);


--
-- Name: ix_books_records_record_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_records_record_date ON public.books_records USING btree (record_date);


--
-- Name: ix_books_records_record_number; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_records_record_number ON public.books_records USING btree (record_number);


--
-- Name: ix_books_records_record_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_records_record_type ON public.books_records USING btree (record_type);


--
-- Name: ix_books_records_scope_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_records_scope_type ON public.books_records USING btree (workspace_id, company_id, entity_book_id, record_type);


--
-- Name: ix_books_records_scope_type_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_records_scope_type_date ON public.books_records USING btree (workspace_id, company_id, entity_book_id, record_type, record_date);


--
-- Name: ix_books_records_scope_type_number; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_records_scope_type_number ON public.books_records USING btree (workspace_id, company_id, entity_book_id, record_type, record_number);


--
-- Name: ix_books_records_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_records_workspace_id ON public.books_records USING btree (workspace_id);


--
-- Name: ix_books_sales_invoices_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_sales_invoices_company_id ON public.books_sales_invoices USING btree (company_id);


--
-- Name: ix_books_sales_invoices_created_by_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_sales_invoices_created_by_user_id ON public.books_sales_invoices USING btree (created_by_user_id);


--
-- Name: ix_books_sales_invoices_customer_gstin; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_sales_invoices_customer_gstin ON public.books_sales_invoices USING btree (customer_gstin);


--
-- Name: ix_books_sales_invoices_customer_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_sales_invoices_customer_name ON public.books_sales_invoices USING btree (customer_name);


--
-- Name: ix_books_sales_invoices_entity_book_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_sales_invoices_entity_book_id ON public.books_sales_invoices USING btree (entity_book_id);


--
-- Name: ix_books_sales_invoices_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_sales_invoices_id ON public.books_sales_invoices USING btree (id);


--
-- Name: ix_books_sales_invoices_invoice_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_sales_invoices_invoice_date ON public.books_sales_invoices USING btree (invoice_date);


--
-- Name: ix_books_sales_invoices_invoice_number; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_sales_invoices_invoice_number ON public.books_sales_invoices USING btree (invoice_number);


--
-- Name: ix_books_sales_invoices_payment_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_sales_invoices_payment_status ON public.books_sales_invoices USING btree (payment_status);


--
-- Name: ix_books_sales_invoices_scope_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_sales_invoices_scope_date ON public.books_sales_invoices USING btree (workspace_id, company_id, entity_book_id, invoice_date);


--
-- Name: ix_books_sales_invoices_scope_number; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_sales_invoices_scope_number ON public.books_sales_invoices USING btree (workspace_id, company_id, entity_book_id, invoice_number);


--
-- Name: ix_books_sales_invoices_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_books_sales_invoices_workspace_id ON public.books_sales_invoices USING btree (workspace_id);


--
-- Name: ix_branch_book_mappings_book_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_branch_book_mappings_book_id ON public.branch_book_mappings USING btree (book_id);


--
-- Name: ix_branch_book_mappings_branch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_branch_book_mappings_branch_id ON public.branch_book_mappings USING btree (branch_id);


--
-- Name: ix_branch_book_mappings_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_branch_book_mappings_entity_id ON public.branch_book_mappings USING btree (entity_id);


--
-- Name: ix_branch_book_mappings_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_branch_book_mappings_id ON public.branch_book_mappings USING btree (id);


--
-- Name: ix_branch_gstin_mappings_branch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_branch_gstin_mappings_branch_id ON public.branch_gstin_mappings USING btree (branch_id);


--
-- Name: ix_branch_gstin_mappings_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_branch_gstin_mappings_entity_id ON public.branch_gstin_mappings USING btree (entity_id);


--
-- Name: ix_branch_gstin_mappings_gstin_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_branch_gstin_mappings_gstin_id ON public.branch_gstin_mappings USING btree (gstin_id);


--
-- Name: ix_branch_gstin_mappings_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_branch_gstin_mappings_id ON public.branch_gstin_mappings USING btree (id);


--
-- Name: ix_browser_automation_agent_pairings_agent_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_browser_automation_agent_pairings_agent_id ON public.browser_automation_agent_pairings USING btree (agent_id);


--
-- Name: ix_browser_automation_agent_pairings_completed_by_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_browser_automation_agent_pairings_completed_by_user_id ON public.browser_automation_agent_pairings USING btree (completed_by_user_id);


--
-- Name: ix_browser_automation_agent_pairings_expires_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_browser_automation_agent_pairings_expires_at ON public.browser_automation_agent_pairings USING btree (expires_at);


--
-- Name: ix_browser_automation_agent_pairings_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_browser_automation_agent_pairings_id ON public.browser_automation_agent_pairings USING btree (id);


--
-- Name: ix_browser_automation_agent_pairings_pair_code; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ix_browser_automation_agent_pairings_pair_code ON public.browser_automation_agent_pairings USING btree (pair_code);


--
-- Name: ix_browser_automation_agent_pairings_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_browser_automation_agent_pairings_status ON public.browser_automation_agent_pairings USING btree (status);


--
-- Name: ix_browser_automation_agent_pairings_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_browser_automation_agent_pairings_workspace_id ON public.browser_automation_agent_pairings USING btree (workspace_id);


--
-- Name: ix_browser_automation_agents_agent_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ix_browser_automation_agents_agent_id ON public.browser_automation_agents USING btree (agent_id);


--
-- Name: ix_browser_automation_agents_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_browser_automation_agents_id ON public.browser_automation_agents USING btree (id);


--
-- Name: ix_browser_automation_agents_paired_by_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_browser_automation_agents_paired_by_user_id ON public.browser_automation_agents USING btree (paired_by_user_id);


--
-- Name: ix_browser_automation_agents_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_browser_automation_agents_status ON public.browser_automation_agents USING btree (status);


--
-- Name: ix_browser_automation_agents_token_hash; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_browser_automation_agents_token_hash ON public.browser_automation_agents USING btree (token_hash);


--
-- Name: ix_browser_automation_agents_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_browser_automation_agents_workspace_id ON public.browser_automation_agents USING btree (workspace_id);


--
-- Name: ix_browser_automation_job_events_agent_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_browser_automation_job_events_agent_id ON public.browser_automation_job_events USING btree (agent_id);


--
-- Name: ix_browser_automation_job_events_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_browser_automation_job_events_created_at ON public.browser_automation_job_events USING btree (created_at);


--
-- Name: ix_browser_automation_job_events_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_browser_automation_job_events_id ON public.browser_automation_job_events USING btree (id);


--
-- Name: ix_browser_automation_job_events_job_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_browser_automation_job_events_job_id ON public.browser_automation_job_events USING btree (job_id);


--
-- Name: ix_browser_automation_job_events_state; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_browser_automation_job_events_state ON public.browser_automation_job_events USING btree (state);


--
-- Name: ix_browser_automation_jobs_action; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_browser_automation_jobs_action ON public.browser_automation_jobs USING btree (action);


--
-- Name: ix_browser_automation_jobs_assigned_agent_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_browser_automation_jobs_assigned_agent_id ON public.browser_automation_jobs USING btree (assigned_agent_id);


--
-- Name: ix_browser_automation_jobs_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_browser_automation_jobs_created_at ON public.browser_automation_jobs USING btree (created_at);


--
-- Name: ix_browser_automation_jobs_created_by_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_browser_automation_jobs_created_by_user_id ON public.browser_automation_jobs USING btree (created_by_user_id);


--
-- Name: ix_browser_automation_jobs_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_browser_automation_jobs_entity_id ON public.browser_automation_jobs USING btree (entity_id);


--
-- Name: ix_browser_automation_jobs_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_browser_automation_jobs_id ON public.browser_automation_jobs USING btree (id);


--
-- Name: ix_browser_automation_jobs_module; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_browser_automation_jobs_module ON public.browser_automation_jobs USING btree (module);


--
-- Name: ix_browser_automation_jobs_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_browser_automation_jobs_status ON public.browser_automation_jobs USING btree (status);


--
-- Name: ix_browser_automation_jobs_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_browser_automation_jobs_workspace_id ON public.browser_automation_jobs USING btree (workspace_id);


--
-- Name: ix_business_user_assignments_assigned_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_business_user_assignments_assigned_user_id ON public.business_user_assignments USING btree (assigned_user_id);


--
-- Name: ix_business_user_assignments_email_ci; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_business_user_assignments_email_ci ON public.business_user_assignments USING btree (lower((assigned_email)::text));


--
-- Name: ix_business_user_assignments_license_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_business_user_assignments_license_id ON public.business_user_assignments USING btree (license_id);


--
-- Name: ix_business_user_assignments_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_business_user_assignments_status ON public.business_user_assignments USING btree (status);


--
-- Name: ix_business_user_assignments_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_business_user_assignments_workspace_id ON public.business_user_assignments USING btree (workspace_id);


--
-- Name: ix_client_connector_credentials_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_client_connector_credentials_client_id ON public.client_connector_credentials USING btree (client_id);


--
-- Name: ix_client_connector_credentials_connector_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_client_connector_credentials_connector_id ON public.client_connector_credentials USING btree (connector_id);


--
-- Name: ix_client_connector_credentials_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_client_connector_credentials_id ON public.client_connector_credentials USING btree (id);


--
-- Name: ix_companies_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_companies_id ON public.companies USING btree (id);


--
-- Name: ix_compliance_tds_audit_events_actor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_audit_events_actor ON public.compliance_tds_audit_events USING btree (actor);


--
-- Name: ix_compliance_tds_audit_events_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_audit_events_company_id ON public.compliance_tds_audit_events USING btree (company_id);


--
-- Name: ix_compliance_tds_audit_events_entity_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_audit_events_entity_key ON public.compliance_tds_audit_events USING btree (entity_key);


--
-- Name: ix_compliance_tds_audit_events_entity_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_audit_events_entity_type ON public.compliance_tds_audit_events USING btree (entity_type);


--
-- Name: ix_compliance_tds_audit_events_event_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_audit_events_event_type ON public.compliance_tds_audit_events USING btree (event_type);


--
-- Name: ix_compliance_tds_audit_events_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_audit_events_id ON public.compliance_tds_audit_events USING btree (id);


--
-- Name: ix_compliance_tds_audit_events_module; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_audit_events_module ON public.compliance_tds_audit_events USING btree (module);


--
-- Name: ix_compliance_tds_audit_events_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_audit_events_status ON public.compliance_tds_audit_events USING btree (status);


--
-- Name: ix_compliance_tds_commit_staging_rows_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_commit_staging_rows_company_id ON public.compliance_tds_commit_staging_rows USING btree (company_id);


--
-- Name: ix_compliance_tds_commit_staging_rows_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_commit_staging_rows_id ON public.compliance_tds_commit_staging_rows USING btree (id);


--
-- Name: ix_compliance_tds_commit_staging_rows_ingestion_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_commit_staging_rows_ingestion_type ON public.compliance_tds_commit_staging_rows USING btree (ingestion_type);


--
-- Name: ix_compliance_tds_commit_staging_rows_job_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_commit_staging_rows_job_id ON public.compliance_tds_commit_staging_rows USING btree (job_id);


--
-- Name: ix_compliance_tds_commit_staging_rows_row_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_commit_staging_rows_row_status ON public.compliance_tds_commit_staging_rows USING btree (row_status);


--
-- Name: ix_compliance_tds_commit_staging_rows_upload_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_commit_staging_rows_upload_id ON public.compliance_tds_commit_staging_rows USING btree (upload_id);


--
-- Name: ix_compliance_tds_exclusion_overrides_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_exclusion_overrides_company_id ON public.compliance_tds_exclusion_overrides USING btree (company_id);


--
-- Name: ix_compliance_tds_exclusion_overrides_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_exclusion_overrides_id ON public.compliance_tds_exclusion_overrides USING btree (id);


--
-- Name: ix_compliance_tds_exclusion_overrides_record_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_exclusion_overrides_record_key ON public.compliance_tds_exclusion_overrides USING btree (record_key);


--
-- Name: ix_compliance_tds_exclusion_rules_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_exclusion_rules_company_id ON public.compliance_tds_exclusion_rules USING btree (company_id);


--
-- Name: ix_compliance_tds_exclusion_rules_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_exclusion_rules_id ON public.compliance_tds_exclusion_rules USING btree (id);


--
-- Name: ix_compliance_tds_exclusion_rules_ledger_keyword; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_exclusion_rules_ledger_keyword ON public.compliance_tds_exclusion_rules USING btree (ledger_keyword);


--
-- Name: ix_compliance_tds_exclusion_rules_rule_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_exclusion_rules_rule_key ON public.compliance_tds_exclusion_rules USING btree (rule_key);


--
-- Name: ix_compliance_tds_mismatch_alerts_alert_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_mismatch_alerts_alert_type ON public.compliance_tds_mismatch_alerts USING btree (alert_type);


--
-- Name: ix_compliance_tds_mismatch_alerts_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_mismatch_alerts_company_id ON public.compliance_tds_mismatch_alerts USING btree (company_id);


--
-- Name: ix_compliance_tds_mismatch_alerts_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_mismatch_alerts_id ON public.compliance_tds_mismatch_alerts USING btree (id);


--
-- Name: ix_compliance_tds_mismatch_alerts_pan; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_mismatch_alerts_pan ON public.compliance_tds_mismatch_alerts USING btree (pan);


--
-- Name: ix_compliance_tds_mismatch_alerts_record_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_mismatch_alerts_record_key ON public.compliance_tds_mismatch_alerts USING btree (record_key);


--
-- Name: ix_compliance_tds_mismatch_alerts_section; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_mismatch_alerts_section ON public.compliance_tds_mismatch_alerts USING btree (section);


--
-- Name: ix_compliance_tds_mismatch_alerts_severity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_mismatch_alerts_severity ON public.compliance_tds_mismatch_alerts USING btree (severity);


--
-- Name: ix_compliance_tds_mismatch_alerts_source_module; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_mismatch_alerts_source_module ON public.compliance_tds_mismatch_alerts USING btree (source_module);


--
-- Name: ix_compliance_tds_mismatch_alerts_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_mismatch_alerts_status ON public.compliance_tds_mismatch_alerts USING btree (status);


--
-- Name: ix_compliance_tds_mismatch_alerts_vendor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_mismatch_alerts_vendor ON public.compliance_tds_mismatch_alerts USING btree (vendor);


--
-- Name: ix_compliance_tds_pan_verification_downloads_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_pan_verification_downloads_entity_id ON public.compliance_tds_pan_verification_downloads USING btree (entity_id);


--
-- Name: ix_compliance_tds_pan_verification_downloads_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_pan_verification_downloads_id ON public.compliance_tds_pan_verification_downloads USING btree (id);


--
-- Name: ix_compliance_tds_pan_verification_downloads_token_number; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_pan_verification_downloads_token_number ON public.compliance_tds_pan_verification_downloads USING btree (token_number);


--
-- Name: ix_compliance_tds_pan_verification_tokens_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_pan_verification_tokens_entity_id ON public.compliance_tds_pan_verification_tokens USING btree (entity_id);


--
-- Name: ix_compliance_tds_pan_verification_tokens_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_pan_verification_tokens_id ON public.compliance_tds_pan_verification_tokens USING btree (id);


--
-- Name: ix_compliance_tds_pan_verification_tokens_token_number; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_pan_verification_tokens_token_number ON public.compliance_tds_pan_verification_tokens USING btree (token_number);


--
-- Name: ix_compliance_tds_processing_batches_batch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_processing_batches_batch_id ON public.compliance_tds_processing_batches USING btree (batch_id);


--
-- Name: ix_compliance_tds_processing_batches_batch_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_processing_batches_batch_type ON public.compliance_tds_processing_batches USING btree (batch_type);


--
-- Name: ix_compliance_tds_processing_batches_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_processing_batches_company_id ON public.compliance_tds_processing_batches USING btree (company_id);


--
-- Name: ix_compliance_tds_processing_batches_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_processing_batches_id ON public.compliance_tds_processing_batches USING btree (id);


--
-- Name: ix_compliance_tds_processing_batches_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_processing_batches_status ON public.compliance_tds_processing_batches USING btree (status);


--
-- Name: ix_compliance_tds_records_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_records_company_id ON public.compliance_tds_records USING btree (company_id);


--
-- Name: ix_compliance_tds_records_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_records_id ON public.compliance_tds_records USING btree (id);


--
-- Name: ix_compliance_tds_records_record_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_records_record_key ON public.compliance_tds_records USING btree (record_key);


--
-- Name: ix_compliance_tds_records_record_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_records_record_type ON public.compliance_tds_records USING btree (record_type);


--
-- Name: ix_compliance_tds_upload_error_logs_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_upload_error_logs_company_id ON public.compliance_tds_upload_error_logs USING btree (company_id);


--
-- Name: ix_compliance_tds_upload_error_logs_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_upload_error_logs_id ON public.compliance_tds_upload_error_logs USING btree (id);


--
-- Name: ix_compliance_tds_upload_error_logs_ingestion_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_upload_error_logs_ingestion_type ON public.compliance_tds_upload_error_logs USING btree (ingestion_type);


--
-- Name: ix_compliance_tds_upload_error_logs_upload_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_upload_error_logs_upload_id ON public.compliance_tds_upload_error_logs USING btree (upload_id);


--
-- Name: ix_compliance_tds_upload_logs_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_upload_logs_company_id ON public.compliance_tds_upload_logs USING btree (company_id);


--
-- Name: ix_compliance_tds_upload_logs_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_upload_logs_id ON public.compliance_tds_upload_logs USING btree (id);


--
-- Name: ix_compliance_tds_upload_logs_ingestion_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_upload_logs_ingestion_type ON public.compliance_tds_upload_logs USING btree (ingestion_type);


--
-- Name: ix_compliance_tds_upload_logs_upload_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_upload_logs_upload_id ON public.compliance_tds_upload_logs USING btree (upload_id);


--
-- Name: ix_compliance_tds_validation_issues_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_validation_issues_company_id ON public.compliance_tds_validation_issues USING btree (company_id);


--
-- Name: ix_compliance_tds_validation_issues_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_validation_issues_id ON public.compliance_tds_validation_issues USING btree (id);


--
-- Name: ix_compliance_tds_validation_issues_issue_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_validation_issues_issue_type ON public.compliance_tds_validation_issues USING btree (issue_type);


--
-- Name: ix_compliance_tds_validation_issues_module; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_validation_issues_module ON public.compliance_tds_validation_issues USING btree (module);


--
-- Name: ix_compliance_tds_validation_issues_pan; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_validation_issues_pan ON public.compliance_tds_validation_issues USING btree (pan);


--
-- Name: ix_compliance_tds_validation_issues_record_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_validation_issues_record_key ON public.compliance_tds_validation_issues USING btree (record_key);


--
-- Name: ix_compliance_tds_validation_issues_section; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_validation_issues_section ON public.compliance_tds_validation_issues USING btree (section);


--
-- Name: ix_compliance_tds_validation_issues_stage; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_validation_issues_stage ON public.compliance_tds_validation_issues USING btree (stage);


--
-- Name: ix_compliance_tds_validation_issues_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_validation_issues_status ON public.compliance_tds_validation_issues USING btree (status);


--
-- Name: ix_compliance_tds_validation_issues_validation_run_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_validation_issues_validation_run_id ON public.compliance_tds_validation_issues USING btree (validation_run_id);


--
-- Name: ix_compliance_tds_validation_issues_vendor; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_tds_validation_issues_vendor ON public.compliance_tds_validation_issues USING btree (vendor);


--
-- Name: ix_compliance_traces_conso_request_details_bsr_code; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_conso_request_details_bsr_code ON public.compliance_traces_conso_request_details USING btree (bsr_code);


--
-- Name: ix_compliance_traces_conso_request_details_cd_record_number; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_conso_request_details_cd_record_number ON public.compliance_traces_conso_request_details USING btree (cd_record_number);


--
-- Name: ix_compliance_traces_conso_request_details_challan_serial_no; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_conso_request_details_challan_serial_no ON public.compliance_traces_conso_request_details USING btree (challan_serial_no);


--
-- Name: ix_compliance_traces_conso_request_details_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_conso_request_details_company_id ON public.compliance_traces_conso_request_details USING btree (company_id);


--
-- Name: ix_compliance_traces_conso_request_details_financial_year; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_conso_request_details_financial_year ON public.compliance_traces_conso_request_details USING btree (financial_year);


--
-- Name: ix_compliance_traces_conso_request_details_form_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_conso_request_details_form_type ON public.compliance_traces_conso_request_details USING btree (form_type);


--
-- Name: ix_compliance_traces_conso_request_details_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_conso_request_details_id ON public.compliance_traces_conso_request_details USING btree (id);


--
-- Name: ix_compliance_traces_conso_request_details_quarter; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_conso_request_details_quarter ON public.compliance_traces_conso_request_details USING btree (quarter);


--
-- Name: ix_compliance_traces_conso_request_details_source_mode; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_conso_request_details_source_mode ON public.compliance_traces_conso_request_details USING btree (source_mode);


--
-- Name: ix_compliance_traces_conso_request_details_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_conso_request_details_status ON public.compliance_traces_conso_request_details USING btree (status);


--
-- Name: ix_compliance_traces_conso_request_details_tax_deposit_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_conso_request_details_tax_deposit_date ON public.compliance_traces_conso_request_details USING btree (tax_deposit_date);


--
-- Name: ix_compliance_traces_conso_request_details_token_number; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_conso_request_details_token_number ON public.compliance_traces_conso_request_details USING btree (token_number);


--
-- Name: ix_compliance_traces_deductees_challan_no; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_deductees_challan_no ON public.compliance_traces_deductees USING btree (challan_no);


--
-- Name: ix_compliance_traces_deductees_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_deductees_client_id ON public.compliance_traces_deductees USING btree (client_id);


--
-- Name: ix_compliance_traces_deductees_financial_year; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_deductees_financial_year ON public.compliance_traces_deductees USING btree (financial_year);


--
-- Name: ix_compliance_traces_deductees_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_deductees_id ON public.compliance_traces_deductees USING btree (id);


--
-- Name: ix_compliance_traces_deductees_pan; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_deductees_pan ON public.compliance_traces_deductees USING btree (pan);


--
-- Name: ix_compliance_traces_deductees_quarter; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_deductees_quarter ON public.compliance_traces_deductees USING btree (quarter);


--
-- Name: ix_compliance_traces_deductees_return_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_deductees_return_type ON public.compliance_traces_deductees USING btree (return_type);


--
-- Name: ix_compliance_traces_deductees_tan; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_deductees_tan ON public.compliance_traces_deductees USING btree (tan);


--
-- Name: ix_compliance_traces_deductees_traces_file_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_deductees_traces_file_id ON public.compliance_traces_deductees USING btree (traces_file_id);


--
-- Name: ix_compliance_traces_files_assessment_year; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_files_assessment_year ON public.compliance_traces_files USING btree (assessment_year);


--
-- Name: ix_compliance_traces_files_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_files_client_id ON public.compliance_traces_files USING btree (client_id);


--
-- Name: ix_compliance_traces_files_financial_year; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_files_financial_year ON public.compliance_traces_files USING btree (financial_year);


--
-- Name: ix_compliance_traces_files_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_files_id ON public.compliance_traces_files USING btree (id);


--
-- Name: ix_compliance_traces_files_quarter; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_files_quarter ON public.compliance_traces_files USING btree (quarter);


--
-- Name: ix_compliance_traces_files_return_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_files_return_type ON public.compliance_traces_files USING btree (return_type);


--
-- Name: ix_compliance_traces_files_tan; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_compliance_traces_files_tan ON public.compliance_traces_files USING btree (tan);


--
-- Name: ix_connector_fetch_logs_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_connector_fetch_logs_client_id ON public.connector_fetch_logs USING btree (client_id);


--
-- Name: ix_connector_fetch_logs_connector_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_connector_fetch_logs_connector_id ON public.connector_fetch_logs USING btree (connector_id);


--
-- Name: ix_connector_fetch_logs_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_connector_fetch_logs_id ON public.connector_fetch_logs USING btree (id);


--
-- Name: ix_cost_alloc_company_cost_centre; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_cost_alloc_company_cost_centre ON public.voucher_cost_allocations USING btree (company_id, cost_centre_name);


--
-- Name: ix_cost_alloc_company_voucher; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_cost_alloc_company_voucher ON public.voucher_cost_allocations USING btree (company_id, voucher_id);


--
-- Name: ix_cost_category_company_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_cost_category_company_name ON public.cost_category_master USING btree (company_id, name);


--
-- Name: ix_cost_category_master_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_cost_category_master_company_id ON public.cost_category_master USING btree (company_id);


--
-- Name: ix_cost_category_master_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_cost_category_master_id ON public.cost_category_master USING btree (id);


--
-- Name: ix_cost_centre_company_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_cost_centre_company_name ON public.cost_centre_master USING btree (company_id, name);


--
-- Name: ix_cost_centre_master_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_cost_centre_master_company_id ON public.cost_centre_master USING btree (company_id);


--
-- Name: ix_cost_centre_master_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_cost_centre_master_id ON public.cost_centre_master USING btree (id);


--
-- Name: ix_daily_stock_movements_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_daily_stock_movements_company_id ON public.daily_stock_movements USING btree (company_id);


--
-- Name: ix_daily_stock_movements_godown; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_daily_stock_movements_godown ON public.daily_stock_movements USING btree (godown);


--
-- Name: ix_daily_stock_movements_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_daily_stock_movements_id ON public.daily_stock_movements USING btree (id);


--
-- Name: ix_daily_stock_movements_item_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_daily_stock_movements_item_name ON public.daily_stock_movements USING btree (item_name);


--
-- Name: ix_daily_stock_movements_movement_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_daily_stock_movements_movement_date ON public.daily_stock_movements USING btree (movement_date);


--
-- Name: ix_debtor_aging_buckets_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_aging_buckets_id ON public.debtor_aging_buckets USING btree (id);


--
-- Name: ix_debtor_aging_buckets_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_aging_buckets_workspace_id ON public.debtor_aging_buckets USING btree (workspace_id);


--
-- Name: ix_debtor_customer_followup_state_customer_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_customer_followup_state_customer_id ON public.debtor_customer_followup_state USING btree (customer_id);


--
-- Name: ix_debtor_customer_followup_state_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_customer_followup_state_id ON public.debtor_customer_followup_state USING btree (id);


--
-- Name: ix_debtor_customer_followup_state_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_customer_followup_state_workspace_id ON public.debtor_customer_followup_state USING btree (workspace_id);


--
-- Name: ix_debtor_customers_assigned_sales_rep_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_customers_assigned_sales_rep_id ON public.debtor_customers USING btree (assigned_sales_rep_id);


--
-- Name: ix_debtor_customers_customer_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_customers_customer_name ON public.debtor_customers USING btree (customer_name);


--
-- Name: ix_debtor_customers_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_customers_id ON public.debtor_customers USING btree (id);


--
-- Name: ix_debtor_customers_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_customers_status ON public.debtor_customers USING btree (status);


--
-- Name: ix_debtor_customers_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_customers_workspace_id ON public.debtor_customers USING btree (workspace_id);


--
-- Name: ix_debtor_exclusion_rules_customer_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_exclusion_rules_customer_id ON public.debtor_exclusion_rules USING btree (customer_id);


--
-- Name: ix_debtor_exclusion_rules_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_exclusion_rules_id ON public.debtor_exclusion_rules USING btree (id);


--
-- Name: ix_debtor_exclusion_rules_is_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_exclusion_rules_is_active ON public.debtor_exclusion_rules USING btree (is_active);


--
-- Name: ix_debtor_exclusion_rules_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_exclusion_rules_workspace_id ON public.debtor_exclusion_rules USING btree (workspace_id);


--
-- Name: ix_debtor_followup_categories_category_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_followup_categories_category_key ON public.debtor_followup_categories USING btree (category_key);


--
-- Name: ix_debtor_followup_categories_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_followup_categories_id ON public.debtor_followup_categories USING btree (id);


--
-- Name: ix_debtor_followup_categories_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_followup_categories_status ON public.debtor_followup_categories USING btree (status);


--
-- Name: ix_debtor_followup_categories_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_followup_categories_workspace_id ON public.debtor_followup_categories USING btree (workspace_id);


--
-- Name: ix_debtor_followup_history_customer_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_followup_history_customer_id ON public.debtor_followup_history USING btree (customer_id);


--
-- Name: ix_debtor_followup_history_followup_category_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_followup_history_followup_category_id ON public.debtor_followup_history USING btree (followup_category_id);


--
-- Name: ix_debtor_followup_history_followup_date_time; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_followup_history_followup_date_time ON public.debtor_followup_history USING btree (followup_date_time);


--
-- Name: ix_debtor_followup_history_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_followup_history_id ON public.debtor_followup_history USING btree (id);


--
-- Name: ix_debtor_followup_history_next_followup_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_followup_history_next_followup_date ON public.debtor_followup_history USING btree (next_followup_date);


--
-- Name: ix_debtor_followup_history_source; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_followup_history_source ON public.debtor_followup_history USING btree (source);


--
-- Name: ix_debtor_followup_history_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_followup_history_workspace_id ON public.debtor_followup_history USING btree (workspace_id);


--
-- Name: ix_debtor_holidays_holiday_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_holidays_holiday_date ON public.debtor_holidays USING btree (holiday_date);


--
-- Name: ix_debtor_holidays_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_holidays_id ON public.debtor_holidays USING btree (id);


--
-- Name: ix_debtor_holidays_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_holidays_workspace_id ON public.debtor_holidays USING btree (workspace_id);


--
-- Name: ix_debtor_sales_rep_mappings_customer_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_sales_rep_mappings_customer_id ON public.debtor_sales_rep_mappings USING btree (customer_id);


--
-- Name: ix_debtor_sales_rep_mappings_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_sales_rep_mappings_id ON public.debtor_sales_rep_mappings USING btree (id);


--
-- Name: ix_debtor_sales_rep_mappings_sales_rep_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_sales_rep_mappings_sales_rep_id ON public.debtor_sales_rep_mappings USING btree (sales_rep_id);


--
-- Name: ix_debtor_sales_rep_mappings_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_sales_rep_mappings_workspace_id ON public.debtor_sales_rep_mappings USING btree (workspace_id);


--
-- Name: ix_debtor_sales_reps_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_sales_reps_id ON public.debtor_sales_reps USING btree (id);


--
-- Name: ix_debtor_sales_reps_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_sales_reps_status ON public.debtor_sales_reps USING btree (status);


--
-- Name: ix_debtor_sales_reps_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_sales_reps_workspace_id ON public.debtor_sales_reps USING btree (workspace_id);


--
-- Name: ix_debtor_transactions_aging_bucket_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_transactions_aging_bucket_id ON public.debtor_transactions USING btree (aging_bucket_id);


--
-- Name: ix_debtor_transactions_assigned_sales_rep_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_transactions_assigned_sales_rep_id ON public.debtor_transactions USING btree (assigned_sales_rep_id);


--
-- Name: ix_debtor_transactions_change_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_transactions_change_status ON public.debtor_transactions USING btree (change_status);


--
-- Name: ix_debtor_transactions_customer_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_transactions_customer_id ON public.debtor_transactions USING btree (customer_id);


--
-- Name: ix_debtor_transactions_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_transactions_id ON public.debtor_transactions USING btree (id);


--
-- Name: ix_debtor_transactions_invoice_no; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_transactions_invoice_no ON public.debtor_transactions USING btree (invoice_no);


--
-- Name: ix_debtor_transactions_source_upload_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_transactions_source_upload_id ON public.debtor_transactions USING btree (source_upload_id);


--
-- Name: ix_debtor_transactions_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_transactions_status ON public.debtor_transactions USING btree (status);


--
-- Name: ix_debtor_transactions_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_transactions_workspace_id ON public.debtor_transactions USING btree (workspace_id);


--
-- Name: ix_debtor_upload_batches_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_upload_batches_id ON public.debtor_upload_batches USING btree (id);


--
-- Name: ix_debtor_upload_batches_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_upload_batches_status ON public.debtor_upload_batches USING btree (status);


--
-- Name: ix_debtor_upload_batches_upload_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_upload_batches_upload_date ON public.debtor_upload_batches USING btree (upload_date);


--
-- Name: ix_debtor_upload_batches_upload_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_upload_batches_upload_type ON public.debtor_upload_batches USING btree (upload_type);


--
-- Name: ix_debtor_upload_batches_uploaded_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_upload_batches_uploaded_by ON public.debtor_upload_batches USING btree (uploaded_by);


--
-- Name: ix_debtor_upload_batches_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_debtor_upload_batches_workspace_id ON public.debtor_upload_batches USING btree (workspace_id);


--
-- Name: ix_di_checklist_section; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_di_checklist_section ON public.disclosure_items USING btree (checklist_id, section);


--
-- Name: ix_disclosure_checklists_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_disclosure_checklists_company_id ON public.disclosure_checklists USING btree (company_id);


--
-- Name: ix_disclosure_checklists_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_disclosure_checklists_id ON public.disclosure_checklists USING btree (id);


--
-- Name: ix_disclosure_checklists_period_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_disclosure_checklists_period_id ON public.disclosure_checklists USING btree (period_id);


--
-- Name: ix_disclosure_company_basis; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_disclosure_company_basis ON public.disclosure_checklists USING btree (company_id, financial_basis);


--
-- Name: ix_disclosure_items_checklist_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_disclosure_items_checklist_id ON public.disclosure_items USING btree (checklist_id);


--
-- Name: ix_disclosure_items_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_disclosure_items_id ON public.disclosure_items USING btree (id);


--
-- Name: ix_doc_category; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_doc_category ON public.documents USING btree (company_id, category);


--
-- Name: ix_doc_company_entity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_doc_company_entity ON public.documents USING btree (company_id, entity_type, entity_id);


--
-- Name: ix_documents_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_documents_company_id ON public.documents USING btree (company_id);


--
-- Name: ix_documents_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_documents_id ON public.documents USING btree (id);


--
-- Name: ix_documents_workflow_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_documents_workflow_status ON public.documents USING btree (workflow_status);


--
-- Name: ix_downloaded_documents_downloaded_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_downloaded_documents_downloaded_at ON public.downloaded_documents USING btree (downloaded_at DESC);


--
-- Name: ix_downloaded_documents_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_downloaded_documents_entity_id ON public.downloaded_documents USING btree (entity_id);


--
-- Name: ix_downloaded_documents_filters; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_downloaded_documents_filters ON public.downloaded_documents USING btree (entity_id, financial_year, quarter, form_type, status);


--
-- Name: ix_downloaded_documents_request_number; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_downloaded_documents_request_number ON public.downloaded_documents USING btree (request_number);


--
-- Name: ix_downloaded_documents_user_entity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_downloaded_documents_user_entity ON public.downloaded_documents USING btree (user_id, entity_id);


--
-- Name: ix_downloaded_documents_user_entity_session; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_downloaded_documents_user_entity_session ON public.downloaded_documents USING btree (user_id, entity_id, session_type);


--
-- Name: ix_dsm_company_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_dsm_company_date ON public.daily_stock_movements USING btree (company_id, movement_date);


--
-- Name: ix_dsm_company_item_godown; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_dsm_company_item_godown ON public.daily_stock_movements USING btree (company_id, item_name, godown);


--
-- Name: ix_entity_books_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_entity_books_entity_id ON public.entity_books USING btree (entity_id);


--
-- Name: ix_entity_books_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_entity_books_id ON public.entity_books USING btree (id);


--
-- Name: ix_entity_branches_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_entity_branches_entity_id ON public.entity_branches USING btree (entity_id);


--
-- Name: ix_entity_branches_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_entity_branches_id ON public.entity_branches USING btree (id);


--
-- Name: ix_entity_gstins_book_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_entity_gstins_book_id ON public.entity_gstins USING btree (book_id);


--
-- Name: ix_entity_gstins_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_entity_gstins_entity_id ON public.entity_gstins USING btree (entity_id);


--
-- Name: ix_entity_gstins_gstin_ci; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_entity_gstins_gstin_ci ON public.entity_gstins USING btree (lower((gstin)::text));


--
-- Name: ix_entity_gstins_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_entity_gstins_id ON public.entity_gstins USING btree (id);


--
-- Name: ix_entity_gstins_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_entity_gstins_workspace_id ON public.entity_gstins USING btree (workspace_id);


--
-- Name: ix_external_connector_client_access_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_external_connector_client_access_client_id ON public.external_connector_client_access USING btree (client_id);


--
-- Name: ix_external_connector_client_access_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_external_connector_client_access_id ON public.external_connector_client_access USING btree (id);


--
-- Name: ix_external_connector_client_access_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_external_connector_client_access_user_id ON public.external_connector_client_access USING btree (user_id);


--
-- Name: ix_external_connectors_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_external_connectors_id ON public.external_connectors USING btree (id);


--
-- Name: ix_external_connectors_slug; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ix_external_connectors_slug ON public.external_connectors USING btree (slug);


--
-- Name: ix_financial_annexures_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_financial_annexures_id ON public.financial_annexures USING btree (id);


--
-- Name: ix_financial_annexures_period_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_financial_annexures_period_id ON public.financial_annexures USING btree (period_id);


--
-- Name: ix_financial_line_items_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_financial_line_items_id ON public.financial_line_items USING btree (id);


--
-- Name: ix_financial_line_items_period_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_financial_line_items_period_id ON public.financial_line_items USING btree (period_id);


--
-- Name: ix_financial_line_items_statement; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_financial_line_items_statement ON public.financial_line_items USING btree (statement);


--
-- Name: ix_financial_notes_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_financial_notes_id ON public.financial_notes USING btree (id);


--
-- Name: ix_financial_notes_period_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_financial_notes_period_id ON public.financial_notes USING btree (period_id);


--
-- Name: ix_financial_periods_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_financial_periods_company_id ON public.financial_periods USING btree (company_id);


--
-- Name: ix_financial_periods_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_financial_periods_id ON public.financial_periods USING btree (id);


--
-- Name: ix_financial_periods_previous_period_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_financial_periods_previous_period_id ON public.financial_periods USING btree (previous_period_id);


--
-- Name: ix_fli_period_stmt; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_fli_period_stmt ON public.financial_line_items USING btree (period_id, statement);


--
-- Name: ix_fn_period_num; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_fn_period_num ON public.financial_notes USING btree (period_id, note_number);


--
-- Name: ix_form_3cd_report_audit_log_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_form_3cd_report_audit_log_id ON public.form_3cd_report_audit_log USING btree (id);


--
-- Name: ix_form_3cd_report_audit_log_report_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_form_3cd_report_audit_log_report_id ON public.form_3cd_report_audit_log USING btree (report_id);


--
-- Name: ix_form_3cd_report_audit_report_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_form_3cd_report_audit_report_id ON public.form_3cd_report_audit_log USING btree (report_id);


--
-- Name: ix_form_3cd_report_rows_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_form_3cd_report_rows_id ON public.form_3cd_report_rows USING btree (id);


--
-- Name: ix_form_3cd_report_rows_report_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_form_3cd_report_rows_report_id ON public.form_3cd_report_rows USING btree (report_id);


--
-- Name: ix_form_3cd_report_rows_report_subsection; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_form_3cd_report_rows_report_subsection ON public.form_3cd_report_rows USING btree (report_id, subsection);


--
-- Name: ix_form_3cd_report_rows_subsection; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_form_3cd_report_rows_subsection ON public.form_3cd_report_rows USING btree (subsection);


--
-- Name: ix_form_3cd_reports_clause_no; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_form_3cd_reports_clause_no ON public.form_3cd_reports USING btree (clause_no);


--
-- Name: ix_form_3cd_reports_entity_fy; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_form_3cd_reports_entity_fy ON public.form_3cd_reports USING btree (entity_id, financial_year);


--
-- Name: ix_form_3cd_reports_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_form_3cd_reports_entity_id ON public.form_3cd_reports USING btree (entity_id);


--
-- Name: ix_form_3cd_reports_financial_year; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_form_3cd_reports_financial_year ON public.form_3cd_reports USING btree (financial_year);


--
-- Name: ix_form_3cd_reports_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_form_3cd_reports_id ON public.form_3cd_reports USING btree (id);


--
-- Name: ix_form_3cd_reports_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_form_3cd_reports_status ON public.form_3cd_reports USING btree (status);


--
-- Name: ix_fp_company_basis_dates; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_fp_company_basis_dates ON public.financial_periods USING btree (company_id, financial_basis, start_date, end_date);


--
-- Name: ix_fp_company_dates; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_fp_company_dates ON public.financial_periods USING btree (company_id, start_date, end_date);


--
-- Name: ix_global_users_email; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ix_global_users_email ON public.global_users USING btree (email);


--
-- Name: ix_global_users_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_global_users_id ON public.global_users USING btree (id);


--
-- Name: ix_global_users_username; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ix_global_users_username ON public.global_users USING btree (username);


--
-- Name: ix_godown_company_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_godown_company_name ON public.godown_master USING btree (company_id, name);


--
-- Name: ix_godown_master_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_godown_master_company_id ON public.godown_master USING btree (company_id);


--
-- Name: ix_godown_master_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_godown_master_id ON public.godown_master USING btree (id);


--
-- Name: ix_group_company_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_group_company_name ON public.group_master USING btree (company_id, name);


--
-- Name: ix_group_master_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_group_master_company_id ON public.group_master USING btree (company_id);


--
-- Name: ix_group_master_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_group_master_id ON public.group_master USING btree (id);


--
-- Name: ix_income_tax_epay_applicable_acts_scope_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_income_tax_epay_applicable_acts_scope_order ON public.income_tax_epay_applicable_acts USING btree (user_id, entity_id, workflow_type, portal_order);


--
-- Name: ix_income_tax_epay_tax_rows_file_scope; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_income_tax_epay_tax_rows_file_scope ON public.income_tax_epay_tax_rows USING btree (user_id, entity_id, workflow_type, file_id);


--
-- Name: ix_income_tax_epay_tax_rows_saved_on; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_income_tax_epay_tax_rows_saved_on ON public.income_tax_epay_tax_rows USING btree (saved_on_date DESC NULLS LAST, updated_at DESC);


--
-- Name: ix_income_tax_epay_tax_rows_scope_tab; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_income_tax_epay_tax_rows_scope_tab ON public.income_tax_epay_tax_rows USING btree (user_id, entity_id, workflow_type, tab_key);


--
-- Name: ix_income_tax_filed_form_details_ack; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_income_tax_filed_form_details_ack ON public.income_tax_filed_form_details USING btree (user_id, entity_id, workflow_type, acknowledgement_no);


--
-- Name: ix_income_tax_filed_form_details_scope; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_income_tax_filed_form_details_scope ON public.income_tax_filed_form_details USING btree (user_id, entity_id, workflow_type, filed_form_id);


--
-- Name: ix_income_tax_filed_forms_scope_act; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_income_tax_filed_forms_scope_act ON public.income_tax_filed_forms USING btree (user_id, entity_id, workflow_type, applicable_form_act_key);


--
-- Name: ix_income_tax_filed_forms_sync; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_income_tax_filed_forms_sync ON public.income_tax_filed_forms USING btree (user_id, entity_id, workflow_type, last_synced_at DESC);


--
-- Name: ix_income_tax_form26as_options_scope_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_income_tax_form26as_options_scope_updated ON public.income_tax_form26as_options USING btree (user_id, entity_id, workflow_type, updated_at DESC);


--
-- Name: ix_income_tax_saved_files_file_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_income_tax_saved_files_file_id ON public.income_tax_saved_files USING btree (file_id);


--
-- Name: ix_income_tax_saved_files_scope_assessment; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_income_tax_saved_files_scope_assessment ON public.income_tax_saved_files USING btree (user_id, entity_id, workflow_type, assessment_year, portal_card_index);


--
-- Name: ix_income_tax_saved_files_scope_downloaded; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_income_tax_saved_files_scope_downloaded ON public.income_tax_saved_files USING btree (user_id, entity_id, workflow_type, downloaded_at DESC NULLS LAST, updated_at DESC);


--
-- Name: ix_kyc_contacts_contact_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_kyc_contacts_contact_type ON public.kyc_contacts USING btree (contact_type);


--
-- Name: ix_kyc_contacts_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_kyc_contacts_entity_id ON public.kyc_contacts USING btree (entity_id);


--
-- Name: ix_kyc_contacts_entity_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_kyc_contacts_entity_type ON public.kyc_contacts USING btree (entity_id, contact_type);


--
-- Name: ix_kyc_contacts_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_kyc_contacts_id ON public.kyc_contacts USING btree (id);


--
-- Name: ix_kyc_contacts_linked_party_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_kyc_contacts_linked_party_id ON public.kyc_contacts USING btree (linked_party_id);


--
-- Name: ix_kyc_contacts_linked_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_kyc_contacts_linked_user_id ON public.kyc_contacts USING btree (linked_user_id);


--
-- Name: ix_kyc_contacts_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_kyc_contacts_workspace_id ON public.kyc_contacts USING btree (workspace_id);


--
-- Name: ix_kyc_parties_entity_gstin; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_kyc_parties_entity_gstin ON public.kyc_parties USING btree (entity_id, gstin);


--
-- Name: ix_kyc_parties_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_kyc_parties_entity_id ON public.kyc_parties USING btree (entity_id);


--
-- Name: ix_kyc_parties_entity_pan; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_kyc_parties_entity_pan ON public.kyc_parties USING btree (entity_id, pan);


--
-- Name: ix_kyc_parties_entity_type_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_kyc_parties_entity_type_status ON public.kyc_parties USING btree (entity_id, party_type, is_active);


--
-- Name: ix_kyc_parties_gstin; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_kyc_parties_gstin ON public.kyc_parties USING btree (gstin);


--
-- Name: ix_kyc_parties_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_kyc_parties_id ON public.kyc_parties USING btree (id);


--
-- Name: ix_kyc_parties_pan; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_kyc_parties_pan ON public.kyc_parties USING btree (pan);


--
-- Name: ix_kyc_parties_party_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_kyc_parties_party_type ON public.kyc_parties USING btree (party_type);


--
-- Name: ix_kyc_parties_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_kyc_parties_workspace_id ON public.kyc_parties USING btree (workspace_id);


--
-- Name: ix_kyc_registrations_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_kyc_registrations_entity_id ON public.kyc_registrations USING btree (entity_id);


--
-- Name: ix_kyc_registrations_entity_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_kyc_registrations_entity_type ON public.kyc_registrations USING btree (entity_id, registration_type);


--
-- Name: ix_kyc_registrations_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_kyc_registrations_id ON public.kyc_registrations USING btree (id);


--
-- Name: ix_kyc_registrations_registration_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_kyc_registrations_registration_type ON public.kyc_registrations USING btree (registration_type);


--
-- Name: ix_kyc_registrations_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_kyc_registrations_workspace_id ON public.kyc_registrations USING btree (workspace_id);


--
-- Name: ix_ledger_company_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_ledger_company_name ON public.ledger_master USING btree (company_id, name);


--
-- Name: ix_ledger_master_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_ledger_master_company_id ON public.ledger_master USING btree (company_id);


--
-- Name: ix_ledger_master_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_ledger_master_id ON public.ledger_master USING btree (id);


--
-- Name: ix_ledger_master_tally_guid; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_ledger_master_tally_guid ON public.ledger_master USING btree (tally_guid);


--
-- Name: ix_license_activity_logs_license_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_license_activity_logs_license_id ON public.license_activity_logs USING btree (license_id);


--
-- Name: ix_license_allowed_access_license_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_license_allowed_access_license_id ON public.license_allowed_access USING btree (license_id);


--
-- Name: ix_license_user_links_license_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_license_user_links_license_id ON public.license_user_links USING btree (license_id);


--
-- Name: ix_license_user_links_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_license_user_links_user_id ON public.license_user_links USING btree (user_id);


--
-- Name: ix_licenses_license_key; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ix_licenses_license_key ON public.licenses USING btree (license_key);


--
-- Name: ix_licenses_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_licenses_status ON public.licenses USING btree (status);


--
-- Name: ix_licenses_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_licenses_user_id ON public.licenses USING btree (user_id);


--
-- Name: ix_licenses_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_licenses_workspace_id ON public.licenses USING btree (workspace_id);


--
-- Name: ix_lower_no_deduction_deductee_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_lower_no_deduction_deductee_id ON public.lower_no_deduction USING btree (deductee_id);


--
-- Name: ix_lower_no_deduction_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_lower_no_deduction_entity_id ON public.lower_no_deduction USING btree (entity_id);


--
-- Name: ix_lower_no_deduction_entity_pan_fy; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_lower_no_deduction_entity_pan_fy ON public.lower_no_deduction USING btree (entity_id, pan, financial_year);


--
-- Name: ix_lower_no_deduction_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_lower_no_deduction_id ON public.lower_no_deduction USING btree (id);


--
-- Name: ix_mapping_rules_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_mapping_rules_id ON public.mapping_rules USING btree (id);


--
-- Name: ix_mapping_rules_template_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_mapping_rules_template_id ON public.mapping_rules USING btree (template_id);


--
-- Name: ix_mapping_templates_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_mapping_templates_company_id ON public.mapping_templates USING btree (company_id);


--
-- Name: ix_mapping_templates_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_mapping_templates_id ON public.mapping_templates USING btree (id);


--
-- Name: ix_master_admin_otps_email; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_master_admin_otps_email ON public.master_admin_otps USING btree (email);


--
-- Name: ix_master_admin_sessions_expires_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_master_admin_sessions_expires_at ON public.master_admin_sessions USING btree (expires_at);


--
-- Name: ix_master_admin_sessions_token_hash; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ix_master_admin_sessions_token_hash ON public.master_admin_sessions USING btree (token_hash);


--
-- Name: ix_master_admin_sessions_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_master_admin_sessions_user_id ON public.master_admin_sessions USING btree (user_id);


--
-- Name: ix_metalco_mis_category_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_category_company_id ON public.metalco_mis_category USING btree (company_id);


--
-- Name: ix_metalco_mis_category_company_stmt; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_category_company_stmt ON public.metalco_mis_category USING btree (company_id, statement_type);


--
-- Name: ix_metalco_mis_category_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_category_id ON public.metalco_mis_category USING btree (id);


--
-- Name: ix_metalco_mis_cc_map_company_identifier; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_cc_map_company_identifier ON public.metalco_mis_cost_centre_mapping USING btree (company_id, identifier);


--
-- Name: ix_metalco_mis_cost_centre_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_cost_centre_company_id ON public.metalco_mis_cost_centre USING btree (company_id);


--
-- Name: ix_metalco_mis_cost_centre_company_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_cost_centre_company_name ON public.metalco_mis_cost_centre USING btree (company_id, name);


--
-- Name: ix_metalco_mis_cost_centre_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_cost_centre_id ON public.metalco_mis_cost_centre USING btree (id);


--
-- Name: ix_metalco_mis_cost_centre_mapping_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_cost_centre_mapping_company_id ON public.metalco_mis_cost_centre_mapping USING btree (company_id);


--
-- Name: ix_metalco_mis_cost_centre_mapping_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_cost_centre_mapping_id ON public.metalco_mis_cost_centre_mapping USING btree (id);


--
-- Name: ix_metalco_mis_ledger_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_ledger_company_id ON public.metalco_mis_ledger USING btree (company_id);


--
-- Name: ix_metalco_mis_ledger_company_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_ledger_company_name ON public.metalco_mis_ledger USING btree (company_id, name);


--
-- Name: ix_metalco_mis_ledger_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_ledger_id ON public.metalco_mis_ledger USING btree (id);


--
-- Name: ix_metalco_mis_ledger_map_company_identifier; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_ledger_map_company_identifier ON public.metalco_mis_ledger_mapping USING btree (company_id, identifier);


--
-- Name: ix_metalco_mis_ledger_mapping_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_ledger_mapping_company_id ON public.metalco_mis_ledger_mapping USING btree (company_id);


--
-- Name: ix_metalco_mis_ledger_mapping_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_ledger_mapping_id ON public.metalco_mis_ledger_mapping USING btree (id);


--
-- Name: ix_metalco_mis_structure_company_stmt; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_structure_company_stmt ON public.metalco_mis_structure_item USING btree (company_id, statement_type);


--
-- Name: ix_metalco_mis_structure_item_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_structure_item_company_id ON public.metalco_mis_structure_item USING btree (company_id);


--
-- Name: ix_metalco_mis_structure_item_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_structure_item_id ON public.metalco_mis_structure_item USING btree (id);


--
-- Name: ix_metalco_mis_transaction_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_transaction_company_id ON public.metalco_mis_transaction USING btree (company_id);


--
-- Name: ix_metalco_mis_transaction_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_transaction_id ON public.metalco_mis_transaction USING btree (id);


--
-- Name: ix_metalco_mis_transaction_source_line_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_transaction_source_line_id ON public.metalco_mis_transaction USING btree (source_line_id);


--
-- Name: ix_metalco_mis_transaction_source_voucher_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_transaction_source_voucher_id ON public.metalco_mis_transaction USING btree (source_voucher_id);


--
-- Name: ix_metalco_mis_transaction_voucher_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_transaction_voucher_date ON public.metalco_mis_transaction USING btree (voucher_date);


--
-- Name: ix_metalco_mis_txn_company_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_txn_company_date ON public.metalco_mis_transaction USING btree (company_id, voucher_date);


--
-- Name: ix_metalco_mis_txn_company_ledger; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_txn_company_ledger ON public.metalco_mis_transaction USING btree (company_id, ledger_name);


--
-- Name: ix_metalco_mis_txn_company_vtype; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_txn_company_vtype ON public.metalco_mis_transaction USING btree (company_id, voucher_type);


--
-- Name: ix_metalco_mis_voucher_type_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_voucher_type_company_id ON public.metalco_mis_voucher_type USING btree (company_id);


--
-- Name: ix_metalco_mis_voucher_type_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_voucher_type_id ON public.metalco_mis_voucher_type USING btree (id);


--
-- Name: ix_metalco_mis_voucher_type_mapping_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_voucher_type_mapping_company_id ON public.metalco_mis_voucher_type_mapping USING btree (company_id);


--
-- Name: ix_metalco_mis_voucher_type_mapping_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_voucher_type_mapping_id ON public.metalco_mis_voucher_type_mapping USING btree (id);


--
-- Name: ix_metalco_mis_vtype_company_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_vtype_company_name ON public.metalco_mis_voucher_type USING btree (company_id, name);


--
-- Name: ix_metalco_mis_vtype_map_company_identifier; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_metalco_mis_vtype_map_company_identifier ON public.metalco_mis_voucher_type_mapping USING btree (company_id, identifier);


--
-- Name: ix_mr_template_source; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_mr_template_source ON public.mapping_rules USING btree (template_id, source_type, source_value);


--
-- Name: ix_pan_verification_download_entity_last_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_pan_verification_download_entity_last_updated ON public.compliance_tds_pan_verification_downloads USING btree (entity_id, last_updated_at);


--
-- Name: ix_pan_verification_download_entity_token; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_pan_verification_download_entity_token ON public.compliance_tds_pan_verification_downloads USING btree (entity_id, token_number);


--
-- Name: ix_pan_verification_token_entity_last_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_pan_verification_token_entity_last_updated ON public.compliance_tds_pan_verification_tokens USING btree (entity_id, last_updated_at);


--
-- Name: ix_pan_verification_token_entity_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_pan_verification_token_entity_status ON public.compliance_tds_pan_verification_tokens USING btree (entity_id, status);


--
-- Name: ix_payroll_approval_requests_entity_month; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_approval_requests_entity_month ON public.payroll_approval_requests USING btree (entity_id, payroll_month) WHERE (deleted_at IS NULL);


--
-- Name: ix_payroll_approval_requests_entity_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_approval_requests_entity_status ON public.payroll_approval_requests USING btree (entity_id, status) WHERE (deleted_at IS NULL);


--
-- Name: ix_payroll_attendance_import_batches_entity_month; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_attendance_import_batches_entity_month ON public.payroll_attendance_import_batches USING btree (entity_id, payroll_month) WHERE (deleted_at IS NULL);


--
-- Name: ix_payroll_attendance_records_entity_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_attendance_records_entity_date ON public.payroll_attendance_records USING btree (entity_id, attendance_date) WHERE (deleted_at IS NULL);


--
-- Name: ix_payroll_attendance_records_entity_month; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_attendance_records_entity_month ON public.payroll_attendance_records USING btree (entity_id, payroll_month) WHERE (deleted_at IS NULL);


--
-- Name: ix_payroll_attendance_records_entity_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_attendance_records_entity_status ON public.payroll_attendance_records USING btree (entity_id, status) WHERE (deleted_at IS NULL);


--
-- Name: ix_payroll_comp_off_requests_entity_month; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_comp_off_requests_entity_month ON public.payroll_comp_off_requests USING btree (entity_id, payroll_month) WHERE (deleted_at IS NULL);


--
-- Name: ix_payroll_comp_off_requests_entity_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_comp_off_requests_entity_status ON public.payroll_comp_off_requests USING btree (entity_id, status) WHERE (deleted_at IS NULL);


--
-- Name: ix_payroll_company_details_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ix_payroll_company_details_entity_id ON public.payroll_company_details USING btree (entity_id);


--
-- Name: ix_payroll_company_details_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_company_details_id ON public.payroll_company_details USING btree (id);


--
-- Name: ix_payroll_employee_loans_advances_entity_month; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_employee_loans_advances_entity_month ON public.payroll_employee_loans_advances USING btree (entity_id, payroll_month) WHERE (deleted_at IS NULL);


--
-- Name: ix_payroll_employee_loans_advances_entity_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_employee_loans_advances_entity_status ON public.payroll_employee_loans_advances USING btree (entity_id, status) WHERE (deleted_at IS NULL);


--
-- Name: ix_payroll_employee_salary_assignments_employee; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_employee_salary_assignments_employee ON public.payroll_employee_salary_assignments USING btree (entity_id, employee_id) WHERE (deleted_at IS NULL);


--
-- Name: ix_payroll_employee_salary_assignments_entity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_employee_salary_assignments_entity ON public.payroll_employee_salary_assignments USING btree (entity_id, status) WHERE (deleted_at IS NULL);


--
-- Name: ix_payroll_leave_applications_entity_month; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_leave_applications_entity_month ON public.payroll_leave_applications USING btree (entity_id, payroll_month) WHERE (deleted_at IS NULL);


--
-- Name: ix_payroll_leave_applications_entity_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_leave_applications_entity_status ON public.payroll_leave_applications USING btree (entity_id, status) WHERE (deleted_at IS NULL);


--
-- Name: ix_payroll_leave_balances_entity_employee; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_leave_balances_entity_employee ON public.payroll_leave_balances USING btree (entity_id, employee_id, balance_year);


--
-- Name: ix_payroll_leave_ledger_entity_employee; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_leave_ledger_entity_employee ON public.payroll_leave_ledger USING btree (entity_id, employee_id, transaction_date);


--
-- Name: ix_payroll_leave_ledger_reference; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_leave_ledger_reference ON public.payroll_leave_ledger USING btree (reference_type, reference_id);


--
-- Name: ix_payroll_master_records_entity_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_master_records_entity_type ON public.payroll_master_records USING btree (entity_id, master_type) WHERE (deleted_at IS NULL);


--
-- Name: ix_payroll_missed_punch_requests_entity_month; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_missed_punch_requests_entity_month ON public.payroll_missed_punch_requests USING btree (entity_id, payroll_month) WHERE (deleted_at IS NULL);


--
-- Name: ix_payroll_missed_punch_requests_entity_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_missed_punch_requests_entity_status ON public.payroll_missed_punch_requests USING btree (entity_id, status) WHERE (deleted_at IS NULL);


--
-- Name: ix_payroll_monthly_processing_entity_month; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_monthly_processing_entity_month ON public.payroll_monthly_processing USING btree (entity_id, payroll_month);


--
-- Name: ix_payroll_monthly_processing_payment_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_monthly_processing_payment_status ON public.payroll_monthly_processing USING btree (entity_id, payment_status, payroll_month);


--
-- Name: ix_payroll_notifications_entity_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_notifications_entity_status ON public.payroll_notifications USING btree (entity_id, status) WHERE (deleted_at IS NULL);


--
-- Name: ix_payroll_payment_records_entity_month; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_payment_records_entity_month ON public.payroll_payment_records USING btree (entity_id, payroll_month);


--
-- Name: ix_payroll_payout_batches_entity_month; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_payout_batches_entity_month ON public.payroll_payout_batches USING btree (entity_id, payroll_month) WHERE (deleted_at IS NULL);


--
-- Name: ix_payroll_payout_lines_batch; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_payout_lines_batch ON public.payroll_payout_lines USING btree (payout_batch_id);


--
-- Name: ix_payroll_payout_settings_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ix_payroll_payout_settings_entity_id ON public.payroll_payout_settings USING btree (entity_id);


--
-- Name: ix_payroll_payout_settings_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_payout_settings_id ON public.payroll_payout_settings USING btree (id);


--
-- Name: ix_payroll_processing_audit_logs_entity_month; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_processing_audit_logs_entity_month ON public.payroll_processing_audit_logs USING btree (entity_id, payroll_month, created_at DESC);


--
-- Name: ix_payroll_reimbursements_entity_month; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_reimbursements_entity_month ON public.payroll_reimbursements USING btree (entity_id, payroll_month) WHERE (deleted_at IS NULL);


--
-- Name: ix_payroll_reimbursements_entity_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_reimbursements_entity_status ON public.payroll_reimbursements USING btree (entity_id, status) WHERE (deleted_at IS NULL);


--
-- Name: ix_payroll_salary_advice_batches_entity_month; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_salary_advice_batches_entity_month ON public.payroll_salary_advice_batches USING btree (entity_id, payroll_month) WHERE (deleted_at IS NULL);


--
-- Name: ix_payroll_salary_advice_lines_batch; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_salary_advice_lines_batch ON public.payroll_salary_advice_lines USING btree (batch_id);


--
-- Name: ix_payroll_salary_components_structure; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_salary_components_structure ON public.payroll_salary_components USING btree (salary_structure_id);


--
-- Name: ix_payroll_salary_import_logs_entity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_salary_import_logs_entity ON public.payroll_salary_import_logs USING btree (entity_id, created_at DESC);


--
-- Name: ix_payroll_salary_statutory_rules_entity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_salary_statutory_rules_entity ON public.payroll_salary_statutory_rules USING btree (entity_id);


--
-- Name: ix_payroll_salary_structures_entity; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_salary_structures_entity ON public.payroll_salary_structures USING btree (entity_id) WHERE (deleted_at IS NULL);


--
-- Name: ix_payroll_ticket_comments_ticket; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_ticket_comments_ticket ON public.payroll_ticket_comments USING btree (ticket_id);


--
-- Name: ix_payroll_tickets_entity_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_tickets_entity_status ON public.payroll_tickets USING btree (entity_id, status) WHERE (deleted_at IS NULL);


--
-- Name: ix_payroll_vouchers_entity_month; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_vouchers_entity_month ON public.payroll_vouchers USING btree (entity_id, payroll_month) WHERE (deleted_at IS NULL);


--
-- Name: ix_payroll_vouchers_entity_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_vouchers_entity_status ON public.payroll_vouchers USING btree (entity_id, status) WHERE (deleted_at IS NULL);


--
-- Name: ix_payroll_wfh_requests_entity_month; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_wfh_requests_entity_month ON public.payroll_wfh_requests USING btree (entity_id, payroll_month) WHERE (deleted_at IS NULL);


--
-- Name: ix_payroll_wfh_requests_entity_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_payroll_wfh_requests_entity_status ON public.payroll_wfh_requests USING btree (entity_id, status) WHERE (deleted_at IS NULL);


--
-- Name: ix_period_locks_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_period_locks_company_id ON public.period_locks USING btree (company_id);


--
-- Name: ix_period_locks_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_period_locks_id ON public.period_locks USING btree (id);


--
-- Name: ix_permissions_action; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_permissions_action ON public.permissions USING btree (action);


--
-- Name: ix_permissions_code; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ix_permissions_code ON public.permissions USING btree (code);


--
-- Name: ix_permissions_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_permissions_id ON public.permissions USING btree (id);


--
-- Name: ix_permissions_module; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_permissions_module ON public.permissions USING btree (module);


--
-- Name: ix_pl_company_basis_period; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ix_pl_company_basis_period ON public.period_locks USING btree (company_id, financial_basis, period_year, period_month);


--
-- Name: ix_raw_xml_store_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_raw_xml_store_company_id ON public.raw_xml_store USING btree (company_id);


--
-- Name: ix_raw_xml_store_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_raw_xml_store_id ON public.raw_xml_store USING btree (id);


--
-- Name: ix_raw_xml_store_sync_run_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_raw_xml_store_sync_run_id ON public.raw_xml_store USING btree (sync_run_id);


--
-- Name: ix_req_cache_entity_fetched_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_req_cache_entity_fetched_at ON public.requested_download_rows_cache USING btree (entity_id, fetched_at DESC);


--
-- Name: ix_req_cache_entity_session_fetched_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_req_cache_entity_session_fetched_at ON public.requested_download_rows_cache USING btree (entity_id, session_type, fetched_at DESC);


--
-- Name: ix_req_cache_filters; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_req_cache_filters ON public.requested_download_rows_cache USING btree (entity_id, financial_year, quarter, form_type, status);


--
-- Name: ix_req_cache_session_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_req_cache_session_type ON public.requested_download_rows_cache USING btree (session_type);


--
-- Name: ix_retail_mis_connector_snapshot_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_connector_snapshot_company_id ON public.retail_mis_connector_snapshot USING btree (company_id);


--
-- Name: ix_retail_mis_connector_snapshot_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_connector_snapshot_id ON public.retail_mis_connector_snapshot USING btree (id);


--
-- Name: ix_retail_mis_cost_centre_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_cost_centre_company_id ON public.retail_mis_cost_centre USING btree (company_id);


--
-- Name: ix_retail_mis_cost_centre_company_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_cost_centre_company_name ON public.retail_mis_cost_centre USING btree (company_id, name);


--
-- Name: ix_retail_mis_cost_centre_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_cost_centre_id ON public.retail_mis_cost_centre USING btree (id);


--
-- Name: ix_retail_mis_cost_centre_mapping_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_cost_centre_mapping_company_id ON public.retail_mis_cost_centre_mapping USING btree (company_id);


--
-- Name: ix_retail_mis_cost_centre_mapping_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_cost_centre_mapping_id ON public.retail_mis_cost_centre_mapping USING btree (id);


--
-- Name: ix_retail_mis_cost_centre_mapping_master_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_cost_centre_mapping_master_id ON public.retail_mis_cost_centre_mapping USING btree (master_id);


--
-- Name: ix_retail_mis_import_audit_company_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_import_audit_company_created ON public.retail_mis_import_audit USING btree (company_id, created_at);


--
-- Name: ix_retail_mis_import_audit_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_import_audit_company_id ON public.retail_mis_import_audit USING btree (company_id);


--
-- Name: ix_retail_mis_import_audit_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_import_audit_id ON public.retail_mis_import_audit USING btree (id);


--
-- Name: ix_retail_mis_ledger_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_ledger_company_id ON public.retail_mis_ledger USING btree (company_id);


--
-- Name: ix_retail_mis_ledger_company_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_ledger_company_name ON public.retail_mis_ledger USING btree (company_id, name);


--
-- Name: ix_retail_mis_ledger_connector_snapshot_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_ledger_connector_snapshot_company_id ON public.retail_mis_ledger_connector_snapshot USING btree (company_id);


--
-- Name: ix_retail_mis_ledger_connector_snapshot_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_ledger_connector_snapshot_id ON public.retail_mis_ledger_connector_snapshot USING btree (id);


--
-- Name: ix_retail_mis_ledger_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_ledger_id ON public.retail_mis_ledger USING btree (id);


--
-- Name: ix_retail_mis_ledger_mapping_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_ledger_mapping_company_id ON public.retail_mis_ledger_mapping USING btree (company_id);


--
-- Name: ix_retail_mis_ledger_mapping_company_identifier; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_ledger_mapping_company_identifier ON public.retail_mis_ledger_mapping USING btree (company_id, identifier);


--
-- Name: ix_retail_mis_ledger_mapping_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_ledger_mapping_id ON public.retail_mis_ledger_mapping USING btree (id);


--
-- Name: ix_retail_mis_ledger_snapshot_company_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_ledger_snapshot_company_name ON public.retail_mis_ledger_connector_snapshot USING btree (company_id, name);


--
-- Name: ix_retail_mis_library_company_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_library_company_active ON public.retail_mis_structure_library_item USING btree (company_id, is_active);


--
-- Name: ix_retail_mis_library_company_statement; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_library_company_statement ON public.retail_mis_structure_library_item USING btree (company_id, statement_type);


--
-- Name: ix_retail_mis_library_company_stmt_order; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_library_company_stmt_order ON public.retail_mis_structure_library_item USING btree (company_id, statement_type, display_order);


--
-- Name: ix_retail_mis_mapping_company_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_mapping_company_name ON public.retail_mis_cost_centre_mapping USING btree (company_id, cost_centre_name);


--
-- Name: ix_retail_mis_master_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_master_company_id ON public.retail_mis_master USING btree (company_id);


--
-- Name: ix_retail_mis_master_company_store_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_master_company_store_name ON public.retail_mis_master USING btree (company_id, store_name);


--
-- Name: ix_retail_mis_master_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_master_id ON public.retail_mis_master USING btree (id);


--
-- Name: ix_retail_mis_order_audit_company_stmt_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_order_audit_company_stmt_created ON public.retail_mis_structure_order_audit USING btree (company_id, statement_type, created_at);


--
-- Name: ix_retail_mis_snapshot_company_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_snapshot_company_name ON public.retail_mis_connector_snapshot USING btree (company_id, name);


--
-- Name: ix_retail_mis_structure_company_statement; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_structure_company_statement ON public.retail_mis_structure_item USING btree (company_id, statement_type);


--
-- Name: ix_retail_mis_structure_item_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_structure_item_company_id ON public.retail_mis_structure_item USING btree (company_id);


--
-- Name: ix_retail_mis_structure_item_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_structure_item_id ON public.retail_mis_structure_item USING btree (id);


--
-- Name: ix_retail_mis_structure_library_item_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_structure_library_item_company_id ON public.retail_mis_structure_library_item USING btree (company_id);


--
-- Name: ix_retail_mis_structure_library_item_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_structure_library_item_id ON public.retail_mis_structure_library_item USING btree (id);


--
-- Name: ix_retail_mis_structure_order_audit_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_structure_order_audit_company_id ON public.retail_mis_structure_order_audit USING btree (company_id);


--
-- Name: ix_retail_mis_structure_order_audit_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_retail_mis_structure_order_audit_id ON public.retail_mis_structure_order_audit USING btree (id);


--
-- Name: ix_role_permissions_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_role_permissions_id ON public.role_permissions USING btree (id);


--
-- Name: ix_role_permissions_permission_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_role_permissions_permission_id ON public.role_permissions USING btree (permission_id);


--
-- Name: ix_role_permissions_role_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_role_permissions_role_id ON public.role_permissions USING btree (role_id);


--
-- Name: ix_roles_code; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ix_roles_code ON public.roles USING btree (code);


--
-- Name: ix_roles_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_roles_id ON public.roles USING btree (id);


--
-- Name: ix_stmt_cache_entity_fetched_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_stmt_cache_entity_fetched_at ON public.statement_status_rows_cache USING btree (entity_id, fetched_at DESC);


--
-- Name: ix_stmt_cache_filters; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_stmt_cache_filters ON public.statement_status_rows_cache USING btree (entity_id, financial_year, quarter, form_type, status);


--
-- Name: ix_stock_company_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_stock_company_name ON public.stock_item_master USING btree (company_id, name);


--
-- Name: ix_stock_item_master_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_stock_item_master_company_id ON public.stock_item_master USING btree (company_id);


--
-- Name: ix_stock_item_master_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_stock_item_master_id ON public.stock_item_master USING btree (id);


--
-- Name: ix_stock_item_master_tally_guid; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_stock_item_master_tally_guid ON public.stock_item_master USING btree (tally_guid);


--
-- Name: ix_stock_value_adjustment_allocations_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_stock_value_adjustment_allocations_company_id ON public.stock_value_adjustment_allocations USING btree (company_id);


--
-- Name: ix_stock_value_adjustment_allocations_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_stock_value_adjustment_allocations_id ON public.stock_value_adjustment_allocations USING btree (id);


--
-- Name: ix_stock_value_adjustment_allocations_source_signature_hash; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_stock_value_adjustment_allocations_source_signature_hash ON public.stock_value_adjustment_allocations USING btree (source_signature_hash);


--
-- Name: ix_stock_value_adjustment_allocations_target_signature_hash; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_stock_value_adjustment_allocations_target_signature_hash ON public.stock_value_adjustment_allocations USING btree (target_signature_hash);


--
-- Name: ix_stock_value_adjustment_tags_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_stock_value_adjustment_tags_company_id ON public.stock_value_adjustment_tags USING btree (company_id);


--
-- Name: ix_stock_value_adjustment_tags_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_stock_value_adjustment_tags_id ON public.stock_value_adjustment_tags USING btree (id);


--
-- Name: ix_stock_value_adjustment_tags_source_signature_hash; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_stock_value_adjustment_tags_source_signature_hash ON public.stock_value_adjustment_tags USING btree (source_signature_hash);


--
-- Name: ix_sva_company_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sva_company_active ON public.stock_value_adjustment_allocations USING btree (company_id, is_active);


--
-- Name: ix_sva_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sva_company_id ON public.stock_value_adjustment_allocations USING btree (company_id);


--
-- Name: ix_sva_company_mode_active_source; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sva_company_mode_active_source ON public.stock_value_adjustment_allocations USING btree (company_id, mode, is_active, source_signature_hash);


--
-- Name: ix_sva_company_source_target_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sva_company_source_target_active ON public.stock_value_adjustment_allocations USING btree (company_id, source_signature_hash, target_signature_hash, is_active);


--
-- Name: ix_sva_source_hash; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sva_source_hash ON public.stock_value_adjustment_allocations USING btree (source_signature_hash);


--
-- Name: ix_sva_tag_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sva_tag_id ON public.stock_value_adjustment_allocations USING btree (tag_id);


--
-- Name: ix_sva_target_hash; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sva_target_hash ON public.stock_value_adjustment_allocations USING btree (target_signature_hash);


--
-- Name: ix_svat_company_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_svat_company_active ON public.stock_value_adjustment_tags USING btree (company_id, is_active);


--
-- Name: ix_svat_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_svat_company_id ON public.stock_value_adjustment_tags USING btree (company_id);


--
-- Name: ix_svat_company_mode_active_source; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_svat_company_mode_active_source ON public.stock_value_adjustment_tags USING btree (company_id, mode, is_active, source_signature_hash);


--
-- Name: ix_svat_company_source_active; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_svat_company_source_active ON public.stock_value_adjustment_tags USING btree (company_id, source_signature_hash, is_active);


--
-- Name: ix_svat_source_hash; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_svat_source_hash ON public.stock_value_adjustment_tags USING btree (source_signature_hash);


--
-- Name: ix_sync_agent_jobs_agent_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sync_agent_jobs_agent_id ON public.sync_agent_jobs USING btree (agent_id);


--
-- Name: ix_sync_agent_jobs_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sync_agent_jobs_company_id ON public.sync_agent_jobs USING btree (company_id);


--
-- Name: ix_sync_agent_jobs_entity_book_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sync_agent_jobs_entity_book_id ON public.sync_agent_jobs USING btree (entity_book_id);


--
-- Name: ix_sync_agent_jobs_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sync_agent_jobs_id ON public.sync_agent_jobs USING btree (id);


--
-- Name: ix_sync_agent_jobs_requested_by_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sync_agent_jobs_requested_by_user_id ON public.sync_agent_jobs USING btree (requested_by_user_id);


--
-- Name: ix_sync_agent_jobs_sync_run_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sync_agent_jobs_sync_run_id ON public.sync_agent_jobs USING btree (sync_run_id);


--
-- Name: ix_sync_agent_jobs_target_agent_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sync_agent_jobs_target_agent_id ON public.sync_agent_jobs USING btree (target_agent_id);


--
-- Name: ix_sync_agent_registrations_agent_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ix_sync_agent_registrations_agent_id ON public.sync_agent_registrations USING btree (agent_id);


--
-- Name: ix_sync_agent_registrations_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sync_agent_registrations_company_id ON public.sync_agent_registrations USING btree (company_id);


--
-- Name: ix_sync_agent_registrations_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sync_agent_registrations_id ON public.sync_agent_registrations USING btree (id);


--
-- Name: ix_sync_agent_registrations_paired_by_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sync_agent_registrations_paired_by_user_id ON public.sync_agent_registrations USING btree (paired_by_user_id);


--
-- Name: ix_sync_agent_registrations_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sync_agent_registrations_status ON public.sync_agent_registrations USING btree (status);


--
-- Name: ix_sync_agent_registrations_token_hash; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ix_sync_agent_registrations_token_hash ON public.sync_agent_registrations USING btree (token_hash);


--
-- Name: ix_sync_agent_registrations_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sync_agent_registrations_workspace_id ON public.sync_agent_registrations USING btree (workspace_id);


--
-- Name: ix_sync_collector_pairings_agent_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sync_collector_pairings_agent_id ON public.sync_collector_pairings USING btree (agent_id);


--
-- Name: ix_sync_collector_pairings_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sync_collector_pairings_company_id ON public.sync_collector_pairings USING btree (company_id);


--
-- Name: ix_sync_collector_pairings_completed_by_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sync_collector_pairings_completed_by_user_id ON public.sync_collector_pairings USING btree (completed_by_user_id);


--
-- Name: ix_sync_collector_pairings_expires_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sync_collector_pairings_expires_at ON public.sync_collector_pairings USING btree (expires_at);


--
-- Name: ix_sync_collector_pairings_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sync_collector_pairings_id ON public.sync_collector_pairings USING btree (id);


--
-- Name: ix_sync_collector_pairings_pair_code; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ix_sync_collector_pairings_pair_code ON public.sync_collector_pairings USING btree (pair_code);


--
-- Name: ix_sync_collector_pairings_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sync_collector_pairings_status ON public.sync_collector_pairings USING btree (status);


--
-- Name: ix_sync_collector_pairings_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sync_collector_pairings_workspace_id ON public.sync_collector_pairings USING btree (workspace_id);


--
-- Name: ix_sync_offline_sources_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sync_offline_sources_company_id ON public.sync_offline_sources USING btree (company_id);


--
-- Name: ix_sync_offline_sources_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sync_offline_sources_id ON public.sync_offline_sources USING btree (id);


--
-- Name: ix_sync_runs_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sync_runs_company_id ON public.sync_runs USING btree (company_id);


--
-- Name: ix_sync_runs_entity_book_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sync_runs_entity_book_id ON public.sync_runs USING btree (entity_book_id);


--
-- Name: ix_sync_runs_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sync_runs_id ON public.sync_runs USING btree (id);


--
-- Name: ix_sync_runs_offline_source_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_sync_runs_offline_source_id ON public.sync_runs USING btree (offline_source_id);


--
-- Name: ix_system_settings_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_system_settings_id ON public.system_settings USING btree (id);


--
-- Name: ix_system_settings_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_system_settings_key ON public.system_settings USING btree (key);


--
-- Name: ix_system_settings_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_system_settings_workspace_id ON public.system_settings USING btree (workspace_id);


--
-- Name: ix_tally_import_company_period; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tally_import_company_period ON public.tally_voucher_ledger_line_imports USING btree (company_id, import_from_date, import_to_date);


--
-- Name: ix_tally_import_company_voucher; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tally_import_company_voucher ON public.tally_voucher_ledger_line_imports USING btree (company_id, voucher_date, voucher_type, voucher_no);


--
-- Name: ix_tally_voucher_ledger_line_imports_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tally_voucher_ledger_line_imports_company_id ON public.tally_voucher_ledger_line_imports USING btree (company_id);


--
-- Name: ix_tally_voucher_ledger_line_imports_guid; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tally_voucher_ledger_line_imports_guid ON public.tally_voucher_ledger_line_imports USING btree (guid);


--
-- Name: ix_tally_voucher_ledger_line_imports_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tally_voucher_ledger_line_imports_id ON public.tally_voucher_ledger_line_imports USING btree (id);


--
-- Name: ix_tally_voucher_ledger_line_imports_import_from_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tally_voucher_ledger_line_imports_import_from_date ON public.tally_voucher_ledger_line_imports USING btree (import_from_date);


--
-- Name: ix_tally_voucher_ledger_line_imports_import_to_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tally_voucher_ledger_line_imports_import_to_date ON public.tally_voucher_ledger_line_imports USING btree (import_to_date);


--
-- Name: ix_tally_voucher_ledger_line_imports_ledger_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tally_voucher_ledger_line_imports_ledger_name ON public.tally_voucher_ledger_line_imports USING btree (ledger_name);


--
-- Name: ix_tally_voucher_ledger_line_imports_master_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tally_voucher_ledger_line_imports_master_id ON public.tally_voucher_ledger_line_imports USING btree (master_id);


--
-- Name: ix_tally_voucher_ledger_line_imports_voucher_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tally_voucher_ledger_line_imports_voucher_date ON public.tally_voucher_ledger_line_imports USING btree (voucher_date);


--
-- Name: ix_tally_voucher_ledger_line_imports_voucher_no; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tally_voucher_ledger_line_imports_voucher_no ON public.tally_voucher_ledger_line_imports USING btree (voucher_no);


--
-- Name: ix_tally_voucher_ledger_line_imports_voucher_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tally_voucher_ledger_line_imports_voucher_type ON public.tally_voucher_ledger_line_imports USING btree (voucher_type);


--
-- Name: ix_tax_credit_history_entity_assessment_year; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tax_credit_history_entity_assessment_year ON public.traces_taxpayer_tax_credit_history USING btree (entity_id, assessment_year);


--
-- Name: ix_tax_credit_history_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tax_credit_history_entity_id ON public.traces_taxpayer_tax_credit_history USING btree (entity_id);


--
-- Name: ix_tax_credit_history_entity_pan; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tax_credit_history_entity_pan ON public.traces_taxpayer_tax_credit_history USING btree (entity_id, pan_number);


--
-- Name: ix_taxpayer_form26as_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_taxpayer_form26as_entity_id ON public.traces_taxpayer_form26as_requests USING btree (entity_id);


--
-- Name: ix_taxpayer_form26as_entity_year; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_taxpayer_form26as_entity_year ON public.traces_taxpayer_form26as_requests USING btree (entity_id, assessment_year);


--
-- Name: ix_tb_company_basis_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tb_company_basis_date ON public.trial_balances USING btree (company_id, financial_basis, as_on_date);


--
-- Name: ix_tb_company_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tb_company_date ON public.trial_balances USING btree (company_id, as_on_date);


--
-- Name: ix_tb_versions_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tb_versions_id ON public.tb_versions USING btree (id);


--
-- Name: ix_tb_versions_trial_balance_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tb_versions_trial_balance_id ON public.tb_versions USING btree (trial_balance_id);


--
-- Name: ix_tbl_tb_ledger; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tbl_tb_ledger ON public.trial_balance_lines USING btree (trial_balance_id, ledger_name);


--
-- Name: ix_tds_applicability_master_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_applicability_master_company_id ON public.tds_applicability_master USING btree (company_id);


--
-- Name: ix_tds_applicability_master_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_applicability_master_id ON public.tds_applicability_master USING btree (id);


--
-- Name: ix_tds_applicability_master_section; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_applicability_master_section ON public.tds_applicability_master USING btree (section);


--
-- Name: ix_tds_applicability_master_upload_batch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_applicability_master_upload_batch_id ON public.tds_applicability_master USING btree (upload_batch_id);


--
-- Name: ix_tds_books_row_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_books_row_company_id ON public.tds_books_row USING btree (company_id);


--
-- Name: ix_tds_books_row_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_books_row_id ON public.tds_books_row USING btree (id);


--
-- Name: ix_tds_books_row_pan; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_books_row_pan ON public.tds_books_row USING btree (pan);


--
-- Name: ix_tds_books_row_period_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_books_row_period_key ON public.tds_books_row USING btree (period_key);


--
-- Name: ix_tds_books_row_section; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_books_row_section ON public.tds_books_row USING btree (section);


--
-- Name: ix_tds_books_row_tan; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_books_row_tan ON public.tds_books_row USING btree (tan);


--
-- Name: ix_tds_books_row_txn_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_books_row_txn_date ON public.tds_books_row USING btree (txn_date);


--
-- Name: ix_tds_books_row_upload_batch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_books_row_upload_batch_id ON public.tds_books_row USING btree (upload_batch_id);


--
-- Name: ix_tds_challan_challan_no; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_challan_challan_no ON public.tds_challan USING btree (challan_no);


--
-- Name: ix_tds_challan_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_challan_company_id ON public.tds_challan USING btree (company_id);


--
-- Name: ix_tds_challan_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_challan_id ON public.tds_challan USING btree (id);


--
-- Name: ix_tds_challan_period_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_challan_period_key ON public.tds_challan USING btree (period_key);


--
-- Name: ix_tds_challan_section; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_challan_section ON public.tds_challan USING btree (section);


--
-- Name: ix_tds_challan_upload_batch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_challan_upload_batch_id ON public.tds_challan USING btree (upload_batch_id);


--
-- Name: ix_tds_commit_staging_company_type_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_commit_staging_company_type_status ON public.compliance_tds_commit_staging_rows USING btree (company_id, ingestion_type, row_status);


--
-- Name: ix_tds_commit_staging_job_id_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_commit_staging_job_id_id ON public.compliance_tds_commit_staging_rows USING btree (job_id, id);


--
-- Name: ix_tds_consolidated_files_company_filing; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_consolidated_files_company_filing ON public.tds_filing_consolidated_files USING btree (company_id, filing_id);


--
-- Name: ix_tds_correction_returns_company_filing; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_correction_returns_company_filing ON public.tds_filing_correction_returns USING btree (company_id, filing_id);


--
-- Name: ix_tds_correction_versions_company_filing; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_correction_versions_company_filing ON public.tds_filing_correction_versions USING btree (company_id, filing_id);


--
-- Name: ix_tds_deductor_detail_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ix_tds_deductor_detail_company_id ON public.tds_deductor_detail USING btree (company_id);


--
-- Name: ix_tds_deductor_detail_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_deductor_detail_id ON public.tds_deductor_detail USING btree (id);


--
-- Name: ix_tds_export_history_company_filing; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_export_history_company_filing ON public.tds_filing_export_history USING btree (company_id, filing_id);


--
-- Name: ix_tds_filing_audit_company_filing; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_audit_company_filing ON public.tds_filing_audit_logs USING btree (company_id, filing_id);


--
-- Name: ix_tds_filing_audit_logs_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_audit_logs_company_id ON public.tds_filing_audit_logs USING btree (company_id);


--
-- Name: ix_tds_filing_audit_logs_filing_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_audit_logs_filing_id ON public.tds_filing_audit_logs USING btree (filing_id);


--
-- Name: ix_tds_filing_audit_logs_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_audit_logs_id ON public.tds_filing_audit_logs USING btree (id);


--
-- Name: ix_tds_filing_challan_allocations_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_challan_allocations_company_id ON public.tds_filing_challan_allocations USING btree (company_id);


--
-- Name: ix_tds_filing_challan_allocations_filing_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_challan_allocations_filing_id ON public.tds_filing_challan_allocations USING btree (filing_id);


--
-- Name: ix_tds_filing_challan_allocations_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_challan_allocations_id ON public.tds_filing_challan_allocations USING btree (id);


--
-- Name: ix_tds_filing_challan_allocations_record_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_challan_allocations_record_key ON public.tds_filing_challan_allocations USING btree (record_key);


--
-- Name: ix_tds_filing_challans_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_challans_company_id ON public.tds_filing_challans USING btree (company_id);


--
-- Name: ix_tds_filing_challans_filing_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_challans_filing_id ON public.tds_filing_challans USING btree (filing_id);


--
-- Name: ix_tds_filing_challans_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_challans_id ON public.tds_filing_challans USING btree (id);


--
-- Name: ix_tds_filing_challans_record_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_challans_record_key ON public.tds_filing_challans USING btree (record_key);


--
-- Name: ix_tds_filing_consolidated_files_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_consolidated_files_company_id ON public.tds_filing_consolidated_files USING btree (company_id);


--
-- Name: ix_tds_filing_consolidated_files_filing_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_consolidated_files_filing_id ON public.tds_filing_consolidated_files USING btree (filing_id);


--
-- Name: ix_tds_filing_consolidated_files_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_consolidated_files_id ON public.tds_filing_consolidated_files USING btree (id);


--
-- Name: ix_tds_filing_consolidated_files_record_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_consolidated_files_record_key ON public.tds_filing_consolidated_files USING btree (record_key);


--
-- Name: ix_tds_filing_correction_returns_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_correction_returns_company_id ON public.tds_filing_correction_returns USING btree (company_id);


--
-- Name: ix_tds_filing_correction_returns_correction_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_correction_returns_correction_id ON public.tds_filing_correction_returns USING btree (correction_id);


--
-- Name: ix_tds_filing_correction_returns_filing_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_correction_returns_filing_id ON public.tds_filing_correction_returns USING btree (filing_id);


--
-- Name: ix_tds_filing_correction_returns_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_correction_returns_id ON public.tds_filing_correction_returns USING btree (id);


--
-- Name: ix_tds_filing_correction_versions_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_correction_versions_company_id ON public.tds_filing_correction_versions USING btree (company_id);


--
-- Name: ix_tds_filing_correction_versions_correction_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_correction_versions_correction_id ON public.tds_filing_correction_versions USING btree (correction_id);


--
-- Name: ix_tds_filing_correction_versions_filing_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_correction_versions_filing_id ON public.tds_filing_correction_versions USING btree (filing_id);


--
-- Name: ix_tds_filing_correction_versions_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_correction_versions_id ON public.tds_filing_correction_versions USING btree (id);


--
-- Name: ix_tds_filing_deductee_transactions_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_deductee_transactions_company_id ON public.tds_filing_deductee_transactions USING btree (company_id);


--
-- Name: ix_tds_filing_deductee_transactions_filing_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_deductee_transactions_filing_id ON public.tds_filing_deductee_transactions USING btree (filing_id);


--
-- Name: ix_tds_filing_deductee_transactions_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_deductee_transactions_id ON public.tds_filing_deductee_transactions USING btree (id);


--
-- Name: ix_tds_filing_deductee_transactions_record_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_deductee_transactions_record_key ON public.tds_filing_deductee_transactions USING btree (record_key);


--
-- Name: ix_tds_filing_deductors_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_deductors_company_id ON public.tds_filing_deductors USING btree (company_id);


--
-- Name: ix_tds_filing_deductors_filing_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_deductors_filing_id ON public.tds_filing_deductors USING btree (filing_id);


--
-- Name: ix_tds_filing_deductors_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_deductors_id ON public.tds_filing_deductors USING btree (id);


--
-- Name: ix_tds_filing_deductors_record_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_deductors_record_key ON public.tds_filing_deductors USING btree (record_key);


--
-- Name: ix_tds_filing_employees_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_employees_company_id ON public.tds_filing_employees USING btree (company_id);


--
-- Name: ix_tds_filing_employees_filing_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_employees_filing_id ON public.tds_filing_employees USING btree (filing_id);


--
-- Name: ix_tds_filing_employees_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_employees_id ON public.tds_filing_employees USING btree (id);


--
-- Name: ix_tds_filing_employees_record_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_employees_record_key ON public.tds_filing_employees USING btree (record_key);


--
-- Name: ix_tds_filing_export_history_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_export_history_company_id ON public.tds_filing_export_history USING btree (company_id);


--
-- Name: ix_tds_filing_export_history_entity_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_export_history_entity_name ON public.tds_filing_export_history USING btree (entity_name);


--
-- Name: ix_tds_filing_export_history_filing_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_export_history_filing_id ON public.tds_filing_export_history USING btree (filing_id);


--
-- Name: ix_tds_filing_export_history_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_export_history_id ON public.tds_filing_export_history USING btree (id);


--
-- Name: ix_tds_filing_form16_records_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_form16_records_company_id ON public.tds_filing_form16_records USING btree (company_id);


--
-- Name: ix_tds_filing_form16_records_filing_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_form16_records_filing_id ON public.tds_filing_form16_records USING btree (filing_id);


--
-- Name: ix_tds_filing_form16_records_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_form16_records_id ON public.tds_filing_form16_records USING btree (id);


--
-- Name: ix_tds_filing_form16_records_record_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_form16_records_record_key ON public.tds_filing_form16_records USING btree (record_key);


--
-- Name: ix_tds_filing_form16a_records_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_form16a_records_company_id ON public.tds_filing_form16a_records USING btree (company_id);


--
-- Name: ix_tds_filing_form16a_records_filing_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_form16a_records_filing_id ON public.tds_filing_form16a_records USING btree (filing_id);


--
-- Name: ix_tds_filing_form16a_records_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_form16a_records_id ON public.tds_filing_form16a_records USING btree (id);


--
-- Name: ix_tds_filing_form16a_records_record_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_form16a_records_record_key ON public.tds_filing_form16a_records USING btree (record_key);


--
-- Name: ix_tds_filing_fvu_error_reports_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_fvu_error_reports_company_id ON public.tds_filing_fvu_error_reports USING btree (company_id);


--
-- Name: ix_tds_filing_fvu_error_reports_filing_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_fvu_error_reports_filing_id ON public.tds_filing_fvu_error_reports USING btree (filing_id);


--
-- Name: ix_tds_filing_fvu_error_reports_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_fvu_error_reports_id ON public.tds_filing_fvu_error_reports USING btree (id);


--
-- Name: ix_tds_filing_fvu_files_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_fvu_files_company_id ON public.tds_filing_fvu_files USING btree (company_id);


--
-- Name: ix_tds_filing_fvu_files_filing_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_fvu_files_filing_id ON public.tds_filing_fvu_files USING btree (filing_id);


--
-- Name: ix_tds_filing_fvu_files_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_fvu_files_id ON public.tds_filing_fvu_files USING btree (id);


--
-- Name: ix_tds_filing_import_history_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_import_history_company_id ON public.tds_filing_import_history USING btree (company_id);


--
-- Name: ix_tds_filing_import_history_entity_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_import_history_entity_name ON public.tds_filing_import_history USING btree (entity_name);


--
-- Name: ix_tds_filing_import_history_filing_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_import_history_filing_id ON public.tds_filing_import_history USING btree (filing_id);


--
-- Name: ix_tds_filing_import_history_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_import_history_id ON public.tds_filing_import_history USING btree (id);


--
-- Name: ix_tds_filing_investment_declarations_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_investment_declarations_company_id ON public.tds_filing_investment_declarations USING btree (company_id);


--
-- Name: ix_tds_filing_investment_declarations_filing_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_investment_declarations_filing_id ON public.tds_filing_investment_declarations USING btree (filing_id);


--
-- Name: ix_tds_filing_investment_declarations_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_investment_declarations_id ON public.tds_filing_investment_declarations USING btree (id);


--
-- Name: ix_tds_filing_investment_declarations_record_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_investment_declarations_record_key ON public.tds_filing_investment_declarations USING btree (record_key);


--
-- Name: ix_tds_filing_justification_reports_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_justification_reports_company_id ON public.tds_filing_justification_reports USING btree (company_id);


--
-- Name: ix_tds_filing_justification_reports_filing_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_justification_reports_filing_id ON public.tds_filing_justification_reports USING btree (filing_id);


--
-- Name: ix_tds_filing_justification_reports_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_justification_reports_id ON public.tds_filing_justification_reports USING btree (id);


--
-- Name: ix_tds_filing_justification_reports_record_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_justification_reports_record_key ON public.tds_filing_justification_reports USING btree (record_key);


--
-- Name: ix_tds_filing_lower_deduction_certificates_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_lower_deduction_certificates_company_id ON public.tds_filing_lower_deduction_certificates USING btree (company_id);


--
-- Name: ix_tds_filing_lower_deduction_certificates_filing_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_lower_deduction_certificates_filing_id ON public.tds_filing_lower_deduction_certificates USING btree (filing_id);


--
-- Name: ix_tds_filing_lower_deduction_certificates_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_lower_deduction_certificates_id ON public.tds_filing_lower_deduction_certificates USING btree (id);


--
-- Name: ix_tds_filing_lower_deduction_certificates_record_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_lower_deduction_certificates_record_key ON public.tds_filing_lower_deduction_certificates USING btree (record_key);


--
-- Name: ix_tds_filing_report_snapshots_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_report_snapshots_company_id ON public.tds_filing_report_snapshots USING btree (company_id);


--
-- Name: ix_tds_filing_report_snapshots_filing_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_report_snapshots_filing_id ON public.tds_filing_report_snapshots USING btree (filing_id);


--
-- Name: ix_tds_filing_report_snapshots_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_report_snapshots_id ON public.tds_filing_report_snapshots USING btree (id);


--
-- Name: ix_tds_filing_report_snapshots_report_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_report_snapshots_report_type ON public.tds_filing_report_snapshots USING btree (report_type);


--
-- Name: ix_tds_filing_return_files_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_return_files_company_id ON public.tds_filing_return_files USING btree (company_id);


--
-- Name: ix_tds_filing_return_files_filing_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_return_files_filing_id ON public.tds_filing_return_files USING btree (filing_id);


--
-- Name: ix_tds_filing_return_files_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_return_files_id ON public.tds_filing_return_files USING btree (id);


--
-- Name: ix_tds_filing_salary_details_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_salary_details_company_id ON public.tds_filing_salary_details USING btree (company_id);


--
-- Name: ix_tds_filing_salary_details_filing_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_salary_details_filing_id ON public.tds_filing_salary_details USING btree (filing_id);


--
-- Name: ix_tds_filing_salary_details_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_salary_details_id ON public.tds_filing_salary_details USING btree (id);


--
-- Name: ix_tds_filing_salary_details_record_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_salary_details_record_key ON public.tds_filing_salary_details USING btree (record_key);


--
-- Name: ix_tds_filing_setups_company_form_q; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_setups_company_form_q ON public.tds_filing_setups USING btree (company_id, form_type, quarter);


--
-- Name: ix_tds_filing_setups_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_setups_company_id ON public.tds_filing_setups USING btree (company_id);


--
-- Name: ix_tds_filing_setups_filing_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_setups_filing_id ON public.tds_filing_setups USING btree (filing_id);


--
-- Name: ix_tds_filing_setups_filing_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_setups_filing_status ON public.tds_filing_setups USING btree (filing_status);


--
-- Name: ix_tds_filing_setups_financial_year; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_setups_financial_year ON public.tds_filing_setups USING btree (financial_year);


--
-- Name: ix_tds_filing_setups_form_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_setups_form_type ON public.tds_filing_setups USING btree (form_type);


--
-- Name: ix_tds_filing_setups_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_setups_id ON public.tds_filing_setups USING btree (id);


--
-- Name: ix_tds_filing_setups_quarter; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_setups_quarter ON public.tds_filing_setups USING btree (quarter);


--
-- Name: ix_tds_filing_status_history_company_filing; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_status_history_company_filing ON public.tds_filing_status_history USING btree (company_id, filing_id);


--
-- Name: ix_tds_filing_status_history_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_status_history_company_id ON public.tds_filing_status_history USING btree (company_id);


--
-- Name: ix_tds_filing_status_history_filing_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_status_history_filing_id ON public.tds_filing_status_history USING btree (filing_id);


--
-- Name: ix_tds_filing_status_history_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_status_history_id ON public.tds_filing_status_history USING btree (id);


--
-- Name: ix_tds_filing_tax_computations_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_tax_computations_company_id ON public.tds_filing_tax_computations USING btree (company_id);


--
-- Name: ix_tds_filing_tax_computations_filing_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_tax_computations_filing_id ON public.tds_filing_tax_computations USING btree (filing_id);


--
-- Name: ix_tds_filing_tax_computations_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_tax_computations_id ON public.tds_filing_tax_computations USING btree (id);


--
-- Name: ix_tds_filing_tax_computations_record_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_tax_computations_record_key ON public.tds_filing_tax_computations USING btree (record_key);


--
-- Name: ix_tds_filing_validation_errors_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_validation_errors_company_id ON public.tds_filing_validation_errors USING btree (company_id);


--
-- Name: ix_tds_filing_validation_errors_entity_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_validation_errors_entity_name ON public.tds_filing_validation_errors USING btree (entity_name);


--
-- Name: ix_tds_filing_validation_errors_filing_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_validation_errors_filing_id ON public.tds_filing_validation_errors USING btree (filing_id);


--
-- Name: ix_tds_filing_validation_errors_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_validation_errors_id ON public.tds_filing_validation_errors USING btree (id);


--
-- Name: ix_tds_filing_vendors_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_vendors_company_id ON public.tds_filing_vendors USING btree (company_id);


--
-- Name: ix_tds_filing_vendors_filing_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_vendors_filing_id ON public.tds_filing_vendors USING btree (filing_id);


--
-- Name: ix_tds_filing_vendors_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_vendors_id ON public.tds_filing_vendors USING btree (id);


--
-- Name: ix_tds_filing_vendors_record_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_filing_vendors_record_key ON public.tds_filing_vendors USING btree (record_key);


--
-- Name: ix_tds_form26as_row_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_form26as_row_company_id ON public.tds_form26as_row USING btree (company_id);


--
-- Name: ix_tds_form26as_row_credit_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_form26as_row_credit_date ON public.tds_form26as_row USING btree (credit_date);


--
-- Name: ix_tds_form26as_row_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_form26as_row_id ON public.tds_form26as_row USING btree (id);


--
-- Name: ix_tds_form26as_row_pan; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_form26as_row_pan ON public.tds_form26as_row USING btree (pan);


--
-- Name: ix_tds_form26as_row_period_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_form26as_row_period_key ON public.tds_form26as_row USING btree (period_key);


--
-- Name: ix_tds_form26as_row_section; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_form26as_row_section ON public.tds_form26as_row USING btree (section);


--
-- Name: ix_tds_form26as_row_tan; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_form26as_row_tan ON public.tds_form26as_row USING btree (tan);


--
-- Name: ix_tds_form26as_row_upload_batch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_form26as_row_upload_batch_id ON public.tds_form26as_row USING btree (upload_batch_id);


--
-- Name: ix_tds_fvu_errors_company_filing; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_fvu_errors_company_filing ON public.tds_filing_fvu_error_reports USING btree (company_id, filing_id);


--
-- Name: ix_tds_fvu_files_company_filing; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_fvu_files_company_filing ON public.tds_filing_fvu_files USING btree (company_id, filing_id);


--
-- Name: ix_tds_import_history_company_filing; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_import_history_company_filing ON public.tds_filing_import_history USING btree (company_id, filing_id);


--
-- Name: ix_tds_justification_reports_company_filing; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_justification_reports_company_filing ON public.tds_filing_justification_reports USING btree (company_id, filing_id);


--
-- Name: ix_tds_lower_deduction_certificate_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_lower_deduction_certificate_company_id ON public.tds_lower_deduction_certificate USING btree (company_id);


--
-- Name: ix_tds_lower_deduction_certificate_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_lower_deduction_certificate_id ON public.tds_lower_deduction_certificate USING btree (id);


--
-- Name: ix_tds_lower_deduction_certificate_pan; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_lower_deduction_certificate_pan ON public.tds_lower_deduction_certificate USING btree (pan);


--
-- Name: ix_tds_lower_deduction_certificate_section; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_lower_deduction_certificate_section ON public.tds_lower_deduction_certificate USING btree (section);


--
-- Name: ix_tds_lower_deduction_certificate_upload_batch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_lower_deduction_certificate_upload_batch_id ON public.tds_lower_deduction_certificate USING btree (upload_batch_id);


--
-- Name: ix_tds_nature_of_transaction_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_nature_of_transaction_company_id ON public.tds_nature_of_transaction USING btree (company_id);


--
-- Name: ix_tds_nature_of_transaction_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_nature_of_transaction_id ON public.tds_nature_of_transaction USING btree (id);


--
-- Name: ix_tds_payable_ledger_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_payable_ledger_company_id ON public.tds_payable_ledger USING btree (company_id);


--
-- Name: ix_tds_payable_ledger_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_payable_ledger_id ON public.tds_payable_ledger USING btree (id);


--
-- Name: ix_tds_payable_ledger_pan; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_payable_ledger_pan ON public.tds_payable_ledger USING btree (pan);


--
-- Name: ix_tds_payable_ledger_period_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_payable_ledger_period_key ON public.tds_payable_ledger USING btree (period_key);


--
-- Name: ix_tds_payable_ledger_section; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_payable_ledger_section ON public.tds_payable_ledger USING btree (section);


--
-- Name: ix_tds_payable_ledger_txn_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_payable_ledger_txn_date ON public.tds_payable_ledger USING btree (txn_date);


--
-- Name: ix_tds_payable_ledger_upload_batch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_payable_ledger_upload_batch_id ON public.tds_payable_ledger USING btree (upload_batch_id);


--
-- Name: ix_tds_payable_ledger_vendor_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_payable_ledger_vendor_name ON public.tds_payable_ledger USING btree (vendor_name);


--
-- Name: ix_tds_payable_ledger_voucher_no; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_payable_ledger_voucher_no ON public.tds_payable_ledger USING btree (voucher_no);


--
-- Name: ix_tds_person_master_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_person_master_company_id ON public.tds_person_master USING btree (company_id);


--
-- Name: ix_tds_person_master_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_person_master_id ON public.tds_person_master USING btree (id);


--
-- Name: ix_tds_portal_payment_history_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_portal_payment_history_company_id ON public.tds_portal_payment_history USING btree (company_id);


--
-- Name: ix_tds_portal_payment_history_financial_year; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_portal_payment_history_financial_year ON public.tds_portal_payment_history USING btree (financial_year);


--
-- Name: ix_tds_portal_payment_history_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_portal_payment_history_id ON public.tds_portal_payment_history USING btree (id);


--
-- Name: ix_tds_reconciliation_result_books_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_reconciliation_result_books_id ON public.tds_reconciliation_result USING btree (books_id);


--
-- Name: ix_tds_reconciliation_result_form26as_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_reconciliation_result_form26as_id ON public.tds_reconciliation_result USING btree (form26as_id);


--
-- Name: ix_tds_reconciliation_result_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_reconciliation_result_id ON public.tds_reconciliation_result USING btree (id);


--
-- Name: ix_tds_reconciliation_result_resolved; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_reconciliation_result_resolved ON public.tds_reconciliation_result USING btree (resolved);


--
-- Name: ix_tds_reconciliation_result_run_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_reconciliation_result_run_id ON public.tds_reconciliation_result USING btree (run_id);


--
-- Name: ix_tds_reconciliation_result_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_reconciliation_result_status ON public.tds_reconciliation_result USING btree (status);


--
-- Name: ix_tds_reconciliation_run_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_reconciliation_run_company_id ON public.tds_reconciliation_run USING btree (company_id);


--
-- Name: ix_tds_reconciliation_run_created_by_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_reconciliation_run_created_by_id ON public.tds_reconciliation_run USING btree (created_by_id);


--
-- Name: ix_tds_reconciliation_run_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_reconciliation_run_id ON public.tds_reconciliation_run USING btree (id);


--
-- Name: ix_tds_reconciliation_run_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_reconciliation_run_status ON public.tds_reconciliation_run USING btree (status);


--
-- Name: ix_tds_records_company_type_id_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_records_company_type_id_updated ON public.compliance_tds_records USING btree (company_id, record_type, id DESC, updated_at DESC);


--
-- Name: ix_tds_records_company_type_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_records_company_type_key ON public.compliance_tds_records USING btree (company_id, record_type, record_key);


--
-- Name: ix_tds_records_company_type_record_key_not_deleted; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_records_company_type_record_key_not_deleted ON public.compliance_tds_records USING btree (company_id, record_type, record_key) WHERE ((status)::text <> 'deleted'::text);


--
-- Name: ix_tds_records_company_type_status_updated_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_records_company_type_status_updated_id ON public.compliance_tds_records USING btree (company_id, record_type, status, updated_at, id);


--
-- Name: ix_tds_records_company_type_updated_not_deleted; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_records_company_type_updated_not_deleted ON public.compliance_tds_records USING btree (company_id, record_type, updated_at DESC, id DESC) WHERE ((status)::text <> 'deleted'::text);


--
-- Name: ix_tds_report_snapshots_company_filing; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_report_snapshots_company_filing ON public.tds_filing_report_snapshots USING btree (company_id, filing_id);


--
-- Name: ix_tds_return_files_company_filing; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_return_files_company_filing ON public.tds_filing_return_files USING btree (company_id, filing_id);


--
-- Name: ix_tds_traces_conso_row_challan_no; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_traces_conso_row_challan_no ON public.tds_traces_conso_row USING btree (challan_no);


--
-- Name: ix_tds_traces_conso_row_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_traces_conso_row_company_id ON public.tds_traces_conso_row USING btree (company_id);


--
-- Name: ix_tds_traces_conso_row_credit_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_traces_conso_row_credit_date ON public.tds_traces_conso_row USING btree (credit_date);


--
-- Name: ix_tds_traces_conso_row_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_traces_conso_row_id ON public.tds_traces_conso_row USING btree (id);


--
-- Name: ix_tds_traces_conso_row_pan; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_traces_conso_row_pan ON public.tds_traces_conso_row USING btree (pan);


--
-- Name: ix_tds_traces_conso_row_period_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_traces_conso_row_period_key ON public.tds_traces_conso_row USING btree (period_key);


--
-- Name: ix_tds_traces_conso_row_section; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_traces_conso_row_section ON public.tds_traces_conso_row USING btree (section);


--
-- Name: ix_tds_traces_conso_row_tan; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_traces_conso_row_tan ON public.tds_traces_conso_row USING btree (tan);


--
-- Name: ix_tds_traces_conso_row_upload_batch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_traces_conso_row_upload_batch_id ON public.tds_traces_conso_row USING btree (upload_batch_id);


--
-- Name: ix_tds_traces_conversion_assessment_year; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_traces_conversion_assessment_year ON public.tds_traces_conversion USING btree (assessment_year);


--
-- Name: ix_tds_traces_conversion_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_traces_conversion_company_id ON public.tds_traces_conversion USING btree (company_id);


--
-- Name: ix_tds_traces_conversion_financial_year; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_traces_conversion_financial_year ON public.tds_traces_conversion USING btree (financial_year);


--
-- Name: ix_tds_traces_conversion_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_traces_conversion_id ON public.tds_traces_conversion USING btree (id);


--
-- Name: ix_tds_traces_conversion_quarter; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_traces_conversion_quarter ON public.tds_traces_conversion USING btree (quarter);


--
-- Name: ix_tds_traces_conversion_return_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_traces_conversion_return_type ON public.tds_traces_conversion USING btree (return_type);


--
-- Name: ix_tds_traces_conversion_saved_by_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_traces_conversion_saved_by_user_id ON public.tds_traces_conversion USING btree (saved_by_user_id);


--
-- Name: ix_tds_upload_batch_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_upload_batch_company_id ON public.tds_upload_batch USING btree (company_id);


--
-- Name: ix_tds_upload_batch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_upload_batch_id ON public.tds_upload_batch USING btree (id);


--
-- Name: ix_tds_upload_batch_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_upload_batch_user_id ON public.tds_upload_batch USING btree (user_id);


--
-- Name: ix_tds_validation_errors_company_filing; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tds_validation_errors_company_filing ON public.tds_filing_validation_errors USING btree (company_id, filing_id);


--
-- Name: ix_team_activity_logs_action; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_activity_logs_action ON public.team_activity_logs USING btree (action);


--
-- Name: ix_team_activity_logs_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_activity_logs_client_id ON public.team_activity_logs USING btree (client_id);


--
-- Name: ix_team_activity_logs_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_activity_logs_company_id ON public.team_activity_logs USING btree (company_id);


--
-- Name: ix_team_activity_logs_feature_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_activity_logs_feature_key ON public.team_activity_logs USING btree (feature_key);


--
-- Name: ix_team_activity_logs_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_activity_logs_id ON public.team_activity_logs USING btree (id);


--
-- Name: ix_team_activity_logs_module; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_activity_logs_module ON public.team_activity_logs USING btree (module);


--
-- Name: ix_team_activity_logs_project_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_activity_logs_project_id ON public.team_activity_logs USING btree (project_id);


--
-- Name: ix_team_activity_logs_task_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_activity_logs_task_id ON public.team_activity_logs USING btree (task_id);


--
-- Name: ix_team_activity_logs_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_activity_logs_user_id ON public.team_activity_logs USING btree (user_id);


--
-- Name: ix_team_activity_logs_workspace_client_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_activity_logs_workspace_client_created ON public.team_activity_logs USING btree (workspace_id, client_id, created_at DESC);


--
-- Name: ix_team_activity_logs_workspace_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_activity_logs_workspace_created ON public.team_activity_logs USING btree (workspace_id, created_at DESC);


--
-- Name: ix_team_activity_logs_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_activity_logs_workspace_id ON public.team_activity_logs USING btree (workspace_id);


--
-- Name: ix_team_activity_logs_workspace_module_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_activity_logs_workspace_module_created ON public.team_activity_logs USING btree (workspace_id, module, created_at DESC);


--
-- Name: ix_team_approval_audit_logs_action; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_approval_audit_logs_action ON public.team_approval_audit_logs USING btree (action);


--
-- Name: ix_team_approval_audit_logs_approval_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_approval_audit_logs_approval_id ON public.team_approval_audit_logs USING btree (approval_id);


--
-- Name: ix_team_approval_audit_logs_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_approval_audit_logs_id ON public.team_approval_audit_logs USING btree (id);


--
-- Name: ix_team_approval_audit_logs_performed_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_approval_audit_logs_performed_by ON public.team_approval_audit_logs USING btree (performed_by);


--
-- Name: ix_team_approvals_approver_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_approvals_approver_id ON public.team_approvals USING btree (approver_id);


--
-- Name: ix_team_approvals_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_approvals_client_id ON public.team_approvals USING btree (client_id);


--
-- Name: ix_team_approvals_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_approvals_company_id ON public.team_approvals USING btree (company_id);


--
-- Name: ix_team_approvals_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_approvals_id ON public.team_approvals USING btree (id);


--
-- Name: ix_team_approvals_project_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_approvals_project_id ON public.team_approvals USING btree (project_id);


--
-- Name: ix_team_approvals_requester_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_approvals_requester_id ON public.team_approvals USING btree (requester_id);


--
-- Name: ix_team_approvals_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_approvals_status ON public.team_approvals USING btree (status);


--
-- Name: ix_team_approvals_task_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_approvals_task_id ON public.team_approvals USING btree (task_id);


--
-- Name: ix_team_approvals_workspace_approver_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_approvals_workspace_approver_updated ON public.team_approvals USING btree (workspace_id, approver_id, updated_at DESC);


--
-- Name: ix_team_approvals_workspace_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_approvals_workspace_created_at ON public.team_approvals USING btree (workspace_id, created_at DESC);


--
-- Name: ix_team_approvals_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_approvals_workspace_id ON public.team_approvals USING btree (workspace_id);


--
-- Name: ix_team_approvals_workspace_project_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_approvals_workspace_project_updated ON public.team_approvals USING btree (workspace_id, project_id, updated_at DESC);


--
-- Name: ix_team_approvals_workspace_status_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_approvals_workspace_status_updated ON public.team_approvals USING btree (workspace_id, status, updated_at DESC);


--
-- Name: ix_team_attachments_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_attachments_company_id ON public.team_attachments USING btree (company_id);


--
-- Name: ix_team_attachments_deleted_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_attachments_deleted_at ON public.team_attachments USING btree (deleted_at);


--
-- Name: ix_team_attachments_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_attachments_entity_id ON public.team_attachments USING btree (entity_id);


--
-- Name: ix_team_attachments_entity_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_attachments_entity_type ON public.team_attachments USING btree (entity_type);


--
-- Name: ix_team_attachments_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_attachments_id ON public.team_attachments USING btree (id);


--
-- Name: ix_team_attachments_uploaded_by; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_attachments_uploaded_by ON public.team_attachments USING btree (uploaded_by);


--
-- Name: ix_team_attachments_workspace_entity_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_attachments_workspace_entity_created ON public.team_attachments USING btree (workspace_id, entity_type, entity_id, created_at DESC);


--
-- Name: ix_team_attachments_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_attachments_workspace_id ON public.team_attachments USING btree (workspace_id);


--
-- Name: ix_team_chat_messages_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_chat_messages_client_id ON public.team_chat_messages USING btree (client_id);


--
-- Name: ix_team_chat_messages_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_chat_messages_company_id ON public.team_chat_messages USING btree (company_id);


--
-- Name: ix_team_chat_messages_deleted_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_chat_messages_deleted_at ON public.team_chat_messages USING btree (deleted_at);


--
-- Name: ix_team_chat_messages_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_chat_messages_id ON public.team_chat_messages USING btree (id);


--
-- Name: ix_team_chat_messages_sender_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_chat_messages_sender_id ON public.team_chat_messages USING btree (sender_id);


--
-- Name: ix_team_chat_messages_thread_created_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_chat_messages_thread_created_id ON public.team_chat_messages USING btree (thread_id, created_at DESC, id DESC);


--
-- Name: ix_team_chat_messages_thread_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_chat_messages_thread_id ON public.team_chat_messages USING btree (thread_id);


--
-- Name: ix_team_chat_messages_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_chat_messages_workspace_id ON public.team_chat_messages USING btree (workspace_id);


--
-- Name: ix_team_chat_messages_workspace_thread_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_chat_messages_workspace_thread_created ON public.team_chat_messages USING btree (workspace_id, thread_id, created_at DESC);


--
-- Name: ix_team_chat_thread_members_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_chat_thread_members_id ON public.team_chat_thread_members USING btree (id);


--
-- Name: ix_team_chat_thread_members_thread_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_chat_thread_members_thread_id ON public.team_chat_thread_members USING btree (thread_id);


--
-- Name: ix_team_chat_thread_members_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_chat_thread_members_user_id ON public.team_chat_thread_members USING btree (user_id);


--
-- Name: ix_team_chat_thread_members_user_thread; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_chat_thread_members_user_thread ON public.team_chat_thread_members USING btree (user_id, thread_id);


--
-- Name: ix_team_chat_threads_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_chat_threads_company_id ON public.team_chat_threads USING btree (company_id);


--
-- Name: ix_team_chat_threads_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_chat_threads_id ON public.team_chat_threads USING btree (id);


--
-- Name: ix_team_chat_threads_thread_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_chat_threads_thread_type ON public.team_chat_threads USING btree (thread_type);


--
-- Name: ix_team_chat_threads_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_chat_threads_workspace_id ON public.team_chat_threads USING btree (workspace_id);


--
-- Name: ix_team_chat_threads_workspace_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_chat_threads_workspace_updated ON public.team_chat_threads USING btree (workspace_id, updated_at DESC);


--
-- Name: ix_team_checklist_assignments_checklist_item_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_checklist_assignments_checklist_item_id ON public.team_checklist_assignments USING btree (checklist_item_id);


--
-- Name: ix_team_checklist_assignments_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_checklist_assignments_id ON public.team_checklist_assignments USING btree (id);


--
-- Name: ix_team_checklist_assignments_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_checklist_assignments_user_id ON public.team_checklist_assignments USING btree (user_id);


--
-- Name: ix_team_checklist_holidays_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_checklist_holidays_client_id ON public.team_checklist_holidays USING btree (client_id);


--
-- Name: ix_team_checklist_holidays_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_checklist_holidays_company_id ON public.team_checklist_holidays USING btree (company_id);


--
-- Name: ix_team_checklist_holidays_holiday_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_checklist_holidays_holiday_date ON public.team_checklist_holidays USING btree (holiday_date);


--
-- Name: ix_team_checklist_holidays_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_checklist_holidays_id ON public.team_checklist_holidays USING btree (id);


--
-- Name: ix_team_checklist_holidays_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_checklist_holidays_workspace_id ON public.team_checklist_holidays USING btree (workspace_id);


--
-- Name: ix_team_checklist_items_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_checklist_items_client_id ON public.team_checklist_items USING btree (client_id);


--
-- Name: ix_team_checklist_items_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_checklist_items_company_id ON public.team_checklist_items USING btree (company_id);


--
-- Name: ix_team_checklist_items_deleted_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_checklist_items_deleted_at ON public.team_checklist_items USING btree (deleted_at);


--
-- Name: ix_team_checklist_items_frequency; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_checklist_items_frequency ON public.team_checklist_items USING btree (frequency);


--
-- Name: ix_team_checklist_items_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_checklist_items_id ON public.team_checklist_items USING btree (id);


--
-- Name: ix_team_checklist_items_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_checklist_items_status ON public.team_checklist_items USING btree (status);


--
-- Name: ix_team_checklist_items_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_checklist_items_workspace_id ON public.team_checklist_items USING btree (workspace_id);


--
-- Name: ix_team_checklist_occurrences_checklist_item_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_checklist_occurrences_checklist_item_id ON public.team_checklist_occurrences USING btree (checklist_item_id);


--
-- Name: ix_team_checklist_occurrences_client_date_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_checklist_occurrences_client_date_status ON public.team_checklist_occurrences USING btree (client_id, occurrence_date, status);


--
-- Name: ix_team_checklist_occurrences_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_checklist_occurrences_client_id ON public.team_checklist_occurrences USING btree (client_id);


--
-- Name: ix_team_checklist_occurrences_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_checklist_occurrences_id ON public.team_checklist_occurrences USING btree (id);


--
-- Name: ix_team_checklist_occurrences_item_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_checklist_occurrences_item_date ON public.team_checklist_occurrences USING btree (checklist_item_id, occurrence_date);


--
-- Name: ix_team_checklist_occurrences_occurrence_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_checklist_occurrences_occurrence_date ON public.team_checklist_occurrences USING btree (occurrence_date);


--
-- Name: ix_team_checklist_occurrences_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_checklist_occurrences_status ON public.team_checklist_occurrences USING btree (status);


--
-- Name: ix_team_clients_client_code; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_clients_client_code ON public.team_clients USING btree (client_code);


--
-- Name: ix_team_clients_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_clients_company_id ON public.team_clients USING btree (company_id);


--
-- Name: ix_team_clients_deleted_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_clients_deleted_at ON public.team_clients USING btree (deleted_at);


--
-- Name: ix_team_clients_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_clients_id ON public.team_clients USING btree (id);


--
-- Name: ix_team_clients_owner_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_clients_owner_user_id ON public.team_clients USING btree (owner_user_id);


--
-- Name: ix_team_clients_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_clients_status ON public.team_clients USING btree (status);


--
-- Name: ix_team_clients_workspace_deleted_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_clients_workspace_deleted_updated ON public.team_clients USING btree (workspace_id, deleted_at, updated_at DESC);


--
-- Name: ix_team_clients_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_clients_workspace_id ON public.team_clients USING btree (workspace_id);


--
-- Name: ix_team_clients_workspace_status_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_clients_workspace_status_updated ON public.team_clients USING btree (workspace_id, status, updated_at DESC);


--
-- Name: ix_team_notifications_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_notifications_client_id ON public.team_notifications USING btree (client_id);


--
-- Name: ix_team_notifications_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_notifications_company_id ON public.team_notifications USING btree (company_id);


--
-- Name: ix_team_notifications_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_notifications_id ON public.team_notifications USING btree (id);


--
-- Name: ix_team_notifications_is_read; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_notifications_is_read ON public.team_notifications USING btree (is_read);


--
-- Name: ix_team_notifications_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_notifications_type ON public.team_notifications USING btree (type);


--
-- Name: ix_team_notifications_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_notifications_user_id ON public.team_notifications USING btree (user_id);


--
-- Name: ix_team_notifications_workspace_client_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_notifications_workspace_client_created ON public.team_notifications USING btree (workspace_id, client_id, created_at DESC);


--
-- Name: ix_team_notifications_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_notifications_workspace_id ON public.team_notifications USING btree (workspace_id);


--
-- Name: ix_team_notifications_workspace_user_read_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_notifications_workspace_user_read_created ON public.team_notifications USING btree (workspace_id, user_id, is_read, created_at DESC);


--
-- Name: ix_team_project_clients_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_project_clients_client_id ON public.team_project_clients USING btree (client_id);


--
-- Name: ix_team_project_clients_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_project_clients_id ON public.team_project_clients USING btree (id);


--
-- Name: ix_team_project_clients_is_primary; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_project_clients_is_primary ON public.team_project_clients USING btree (is_primary);


--
-- Name: ix_team_project_clients_project_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_project_clients_project_id ON public.team_project_clients USING btree (project_id);


--
-- Name: ix_team_project_members_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_project_members_id ON public.team_project_members USING btree (id);


--
-- Name: ix_team_project_members_project_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_project_members_project_id ON public.team_project_members USING btree (project_id);


--
-- Name: ix_team_project_members_role; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_project_members_role ON public.team_project_members USING btree (role);


--
-- Name: ix_team_project_members_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_project_members_user_id ON public.team_project_members USING btree (user_id);


--
-- Name: ix_team_project_settings_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_project_settings_id ON public.team_project_settings USING btree (id);


--
-- Name: ix_team_project_settings_project_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_project_settings_project_id ON public.team_project_settings USING btree (project_id);


--
-- Name: ix_team_projects_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_projects_client_id ON public.team_projects USING btree (client_id);


--
-- Name: ix_team_projects_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_projects_company_id ON public.team_projects USING btree (company_id);


--
-- Name: ix_team_projects_deleted_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_projects_deleted_at ON public.team_projects USING btree (deleted_at);


--
-- Name: ix_team_projects_due_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_projects_due_date ON public.team_projects USING btree (due_date);


--
-- Name: ix_team_projects_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_projects_id ON public.team_projects USING btree (id);


--
-- Name: ix_team_projects_owner_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_projects_owner_user_id ON public.team_projects USING btree (owner_user_id);


--
-- Name: ix_team_projects_primary_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_projects_primary_client_id ON public.team_projects USING btree (primary_client_id);


--
-- Name: ix_team_projects_project_code; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_projects_project_code ON public.team_projects USING btree (project_code);


--
-- Name: ix_team_projects_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_projects_status ON public.team_projects USING btree (status);


--
-- Name: ix_team_projects_target_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_projects_target_date ON public.team_projects USING btree (target_date);


--
-- Name: ix_team_projects_workspace_client_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_projects_workspace_client_updated ON public.team_projects USING btree (workspace_id, client_id, updated_at DESC);


--
-- Name: ix_team_projects_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_projects_workspace_id ON public.team_projects USING btree (workspace_id);


--
-- Name: ix_team_projects_workspace_owner_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_projects_workspace_owner_updated ON public.team_projects USING btree (workspace_id, owner_user_id, updated_at DESC);


--
-- Name: ix_team_projects_workspace_status_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_projects_workspace_status_updated ON public.team_projects USING btree (workspace_id, status, updated_at DESC);


--
-- Name: ix_team_recurring_exceptions_exception_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_recurring_exceptions_exception_type ON public.team_recurring_exceptions USING btree (exception_type);


--
-- Name: ix_team_recurring_exceptions_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_recurring_exceptions_id ON public.team_recurring_exceptions USING btree (id);


--
-- Name: ix_team_recurring_exceptions_new_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_recurring_exceptions_new_date ON public.team_recurring_exceptions USING btree (new_date);


--
-- Name: ix_team_recurring_exceptions_original_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_recurring_exceptions_original_date ON public.team_recurring_exceptions USING btree (original_date);


--
-- Name: ix_team_recurring_exceptions_series_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_recurring_exceptions_series_id ON public.team_recurring_exceptions USING btree (series_id);


--
-- Name: ix_team_recurring_series_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_recurring_series_client_id ON public.team_recurring_series USING btree (client_id);


--
-- Name: ix_team_recurring_series_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_recurring_series_company_id ON public.team_recurring_series USING btree (company_id);


--
-- Name: ix_team_recurring_series_default_assignee_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_recurring_series_default_assignee_id ON public.team_recurring_series USING btree (default_assignee_id);


--
-- Name: ix_team_recurring_series_deleted_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_recurring_series_deleted_at ON public.team_recurring_series USING btree (deleted_at);


--
-- Name: ix_team_recurring_series_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_recurring_series_id ON public.team_recurring_series USING btree (id);


--
-- Name: ix_team_recurring_series_project_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_recurring_series_project_id ON public.team_recurring_series USING btree (project_id);


--
-- Name: ix_team_recurring_series_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_recurring_series_status ON public.team_recurring_series USING btree (status);


--
-- Name: ix_team_recurring_series_workspace_client_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_recurring_series_workspace_client_updated ON public.team_recurring_series USING btree (workspace_id, client_id, updated_at DESC);


--
-- Name: ix_team_recurring_series_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_recurring_series_workspace_id ON public.team_recurring_series USING btree (workspace_id);


--
-- Name: ix_team_recurring_series_workspace_status_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_recurring_series_workspace_status_updated ON public.team_recurring_series USING btree (workspace_id, status, updated_at DESC);


--
-- Name: ix_team_saved_views_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_saved_views_client_id ON public.team_saved_views USING btree (client_id);


--
-- Name: ix_team_saved_views_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_saved_views_company_id ON public.team_saved_views USING btree (company_id);


--
-- Name: ix_team_saved_views_feature_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_saved_views_feature_key ON public.team_saved_views USING btree (feature_key);


--
-- Name: ix_team_saved_views_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_saved_views_id ON public.team_saved_views USING btree (id);


--
-- Name: ix_team_saved_views_is_default; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_saved_views_is_default ON public.team_saved_views USING btree (is_default);


--
-- Name: ix_team_saved_views_module; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_saved_views_module ON public.team_saved_views USING btree (module);


--
-- Name: ix_team_saved_views_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_saved_views_user_id ON public.team_saved_views USING btree (user_id);


--
-- Name: ix_team_saved_views_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_saved_views_workspace_id ON public.team_saved_views USING btree (workspace_id);


--
-- Name: ix_team_share_links_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_share_links_client_id ON public.team_share_links USING btree (client_id);


--
-- Name: ix_team_share_links_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_share_links_company_id ON public.team_share_links USING btree (company_id);


--
-- Name: ix_team_share_links_feature_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_share_links_feature_key ON public.team_share_links USING btree (feature_key);


--
-- Name: ix_team_share_links_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_share_links_id ON public.team_share_links USING btree (id);


--
-- Name: ix_team_share_links_slug; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_share_links_slug ON public.team_share_links USING btree (slug);


--
-- Name: ix_team_share_links_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_share_links_status ON public.team_share_links USING btree (status);


--
-- Name: ix_team_share_links_token; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ix_team_share_links_token ON public.team_share_links USING btree (token);


--
-- Name: ix_team_share_links_workspace_client_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_share_links_workspace_client_created ON public.team_share_links USING btree (workspace_id, client_id, created_at DESC);


--
-- Name: ix_team_share_links_workspace_created_by_created; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_share_links_workspace_created_by_created ON public.team_share_links USING btree (workspace_id, created_by, created_at DESC);


--
-- Name: ix_team_share_links_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_share_links_workspace_id ON public.team_share_links USING btree (workspace_id);


--
-- Name: ix_team_task_collaborators_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_task_collaborators_id ON public.team_task_collaborators USING btree (id);


--
-- Name: ix_team_task_collaborators_task_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_task_collaborators_task_id ON public.team_task_collaborators USING btree (task_id);


--
-- Name: ix_team_task_collaborators_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_task_collaborators_user_id ON public.team_task_collaborators USING btree (user_id);


--
-- Name: ix_team_task_project_links_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_task_project_links_id ON public.team_task_project_links USING btree (id);


--
-- Name: ix_team_task_project_links_project_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_task_project_links_project_id ON public.team_task_project_links USING btree (project_id);


--
-- Name: ix_team_task_project_links_task_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_task_project_links_task_id ON public.team_task_project_links USING btree (task_id);


--
-- Name: ix_team_tasks_assignee_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_tasks_assignee_id ON public.team_tasks USING btree (assignee_id);


--
-- Name: ix_team_tasks_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_tasks_client_id ON public.team_tasks USING btree (client_id);


--
-- Name: ix_team_tasks_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_tasks_company_id ON public.team_tasks USING btree (company_id);


--
-- Name: ix_team_tasks_deleted_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_tasks_deleted_at ON public.team_tasks USING btree (deleted_at);


--
-- Name: ix_team_tasks_due_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_tasks_due_date ON public.team_tasks USING btree (due_date);


--
-- Name: ix_team_tasks_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_tasks_id ON public.team_tasks USING btree (id);


--
-- Name: ix_team_tasks_priority; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_tasks_priority ON public.team_tasks USING btree (priority);


--
-- Name: ix_team_tasks_project_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_tasks_project_id ON public.team_tasks USING btree (project_id);


--
-- Name: ix_team_tasks_stage; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_tasks_stage ON public.team_tasks USING btree (stage);


--
-- Name: ix_team_tasks_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_tasks_status ON public.team_tasks USING btree (status);


--
-- Name: ix_team_tasks_target_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_tasks_target_date ON public.team_tasks USING btree (target_date);


--
-- Name: ix_team_tasks_task_code; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_tasks_task_code ON public.team_tasks USING btree (task_code);


--
-- Name: ix_team_tasks_workspace_assignee_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_tasks_workspace_assignee_updated ON public.team_tasks USING btree (workspace_id, assignee_id, updated_at DESC);


--
-- Name: ix_team_tasks_workspace_client_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_tasks_workspace_client_updated ON public.team_tasks USING btree (workspace_id, client_id, updated_at DESC);


--
-- Name: ix_team_tasks_workspace_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_tasks_workspace_created_at ON public.team_tasks USING btree (workspace_id, created_at DESC);


--
-- Name: ix_team_tasks_workspace_due_date_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_tasks_workspace_due_date_id ON public.team_tasks USING btree (workspace_id, due_date, id);


--
-- Name: ix_team_tasks_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_tasks_workspace_id ON public.team_tasks USING btree (workspace_id);


--
-- Name: ix_team_tasks_workspace_priority_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_tasks_workspace_priority_updated ON public.team_tasks USING btree (workspace_id, priority, updated_at DESC);


--
-- Name: ix_team_tasks_workspace_project_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_tasks_workspace_project_updated ON public.team_tasks USING btree (workspace_id, project_id, updated_at DESC);


--
-- Name: ix_team_tasks_workspace_stage_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_tasks_workspace_stage_updated ON public.team_tasks USING btree (workspace_id, stage, updated_at DESC);


--
-- Name: ix_team_tasks_workspace_status_due; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_tasks_workspace_status_due ON public.team_tasks USING btree (workspace_id, status, due_date);


--
-- Name: ix_team_tasks_workspace_target_date_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_team_tasks_workspace_target_date_id ON public.team_tasks USING btree (workspace_id, target_date, id);


--
-- Name: ix_tenant_groups_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tenant_groups_id ON public.tenant_groups USING btree (id);


--
-- Name: ix_tenant_groups_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_tenant_groups_workspace_id ON public.tenant_groups USING btree (workspace_id);


--
-- Name: ix_trace_downloads_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_trace_downloads_created_at ON public.trace_downloads USING btree (created_at);


--
-- Name: ix_trace_downloads_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_trace_downloads_entity_id ON public.trace_downloads USING btree (entity_id);


--
-- Name: ix_trace_downloads_entity_session; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_trace_downloads_entity_session ON public.trace_downloads USING btree (entity_id, session_type);


--
-- Name: ix_trace_downloads_entity_updated_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_trace_downloads_entity_updated_at ON public.trace_downloads USING btree (entity_id, updated_at DESC);


--
-- Name: ix_trace_downloads_filters; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_trace_downloads_filters ON public.trace_downloads USING btree (entity_id, financial_year, quarter, form_type, status);


--
-- Name: ix_trace_downloads_request_number; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_trace_downloads_request_number ON public.trace_downloads USING btree (request_number);


--
-- Name: ix_trace_downloads_session_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_trace_downloads_session_type ON public.trace_downloads USING btree (session_type);


--
-- Name: ix_trace_statement_status_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_trace_statement_status_created_at ON public.trace_statement_status USING btree (created_at);


--
-- Name: ix_trace_statement_status_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_trace_statement_status_entity_id ON public.trace_statement_status USING btree (entity_id);


--
-- Name: ix_trace_statement_status_entity_updated_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_trace_statement_status_entity_updated_at ON public.trace_statement_status USING btree (entity_id, updated_at DESC);


--
-- Name: ix_trace_statement_status_filters; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_trace_statement_status_filters ON public.trace_statement_status USING btree (entity_id, financial_year, quarter, form_type, traces_status);


--
-- Name: ix_trace_statement_status_token_number; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_trace_statement_status_token_number ON public.trace_statement_status USING btree (token_number);


--
-- Name: ix_traces_conso_req_company_scope; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_traces_conso_req_company_scope ON public.compliance_traces_conso_request_details USING btree (company_id, financial_year, quarter, form_type);


--
-- Name: ix_traces_conso_req_company_updated; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_traces_conso_req_company_updated ON public.compliance_traces_conso_request_details USING btree (company_id, updated_at, id);


--
-- Name: ix_traces_download_history_downloaded_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_traces_download_history_downloaded_at ON public.traces_download_history USING btree (downloaded_at DESC);


--
-- Name: ix_traces_download_history_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_traces_download_history_entity_id ON public.traces_download_history USING btree (entity_id);


--
-- Name: ix_traces_download_history_entity_session; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_traces_download_history_entity_session ON public.traces_download_history USING btree (entity_id, session_type);


--
-- Name: ix_traces_download_history_request_number; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_traces_download_history_request_number ON public.traces_download_history USING btree (request_number);


--
-- Name: ix_traces_fetched_data_client_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_traces_fetched_data_client_id ON public.traces_fetched_data USING btree (client_id);


--
-- Name: ix_traces_fetched_data_connector_credential_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_traces_fetched_data_connector_credential_id ON public.traces_fetched_data USING btree (connector_credential_id);


--
-- Name: ix_traces_fetched_data_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_traces_fetched_data_id ON public.traces_fetched_data USING btree (id);


--
-- Name: ix_traces_requested_downloads_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_traces_requested_downloads_created_at ON public.traces_requested_downloads USING btree (created_at);


--
-- Name: ix_traces_requested_downloads_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_traces_requested_downloads_entity_id ON public.traces_requested_downloads USING btree (entity_id);


--
-- Name: ix_traces_requested_downloads_entity_session; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_traces_requested_downloads_entity_session ON public.traces_requested_downloads USING btree (entity_id, session_type);


--
-- Name: ix_traces_requested_downloads_filters; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_traces_requested_downloads_filters ON public.traces_requested_downloads USING btree (entity_id, financial_year, quarter, form_type, status);


--
-- Name: ix_traces_requested_downloads_request_number; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_traces_requested_downloads_request_number ON public.traces_requested_downloads USING btree (request_number);


--
-- Name: ix_traces_requested_downloads_session_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_traces_requested_downloads_session_type ON public.traces_requested_downloads USING btree (session_type);


--
-- Name: ix_traces_statement_last3_rows_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_traces_statement_last3_rows_created_at ON public.traces_statement_last3_rows USING btree (created_at);


--
-- Name: ix_traces_statement_last3_rows_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_traces_statement_last3_rows_entity_id ON public.traces_statement_last3_rows USING btree (entity_id);


--
-- Name: ix_traces_statement_last3_rows_filters; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_traces_statement_last3_rows_filters ON public.traces_statement_last3_rows USING btree (entity_id, financial_year, quarter, form_type, status);


--
-- Name: ix_traces_statement_last3_rows_token_number; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_traces_statement_last3_rows_token_number ON public.traces_statement_last3_rows USING btree (token_number);


--
-- Name: ix_traces_statement_status_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_traces_statement_status_created_at ON public.traces_statement_status USING btree (created_at);


--
-- Name: ix_traces_statement_status_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_traces_statement_status_entity_id ON public.traces_statement_status USING btree (entity_id);


--
-- Name: ix_traces_statement_status_filters; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_traces_statement_status_filters ON public.traces_statement_status USING btree (entity_id, financial_year, quarter, form_type, status);


--
-- Name: ix_traces_statement_status_rows_created_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_traces_statement_status_rows_created_at ON public.traces_statement_status_rows USING btree (created_at);


--
-- Name: ix_traces_statement_status_rows_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_traces_statement_status_rows_entity_id ON public.traces_statement_status_rows USING btree (entity_id);


--
-- Name: ix_traces_statement_status_rows_filters; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_traces_statement_status_rows_filters ON public.traces_statement_status_rows USING btree (entity_id, financial_year, quarter, form_type, status);


--
-- Name: ix_traces_statement_status_rows_token_number; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_traces_statement_status_rows_token_number ON public.traces_statement_status_rows USING btree (token_number);


--
-- Name: ix_traces_statement_status_token_number; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_traces_statement_status_token_number ON public.traces_statement_status USING btree (token_number);


--
-- Name: ix_trial_balance_lines_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_trial_balance_lines_id ON public.trial_balance_lines USING btree (id);


--
-- Name: ix_trial_balance_lines_trial_balance_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_trial_balance_lines_trial_balance_id ON public.trial_balance_lines USING btree (trial_balance_id);


--
-- Name: ix_trial_balances_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_trial_balances_company_id ON public.trial_balances USING btree (company_id);


--
-- Name: ix_trial_balances_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_trial_balances_id ON public.trial_balances USING btree (id);


--
-- Name: ix_trial_balances_period_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_trial_balances_period_id ON public.trial_balances USING btree (period_id);


--
-- Name: ix_unit_company_symbol; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_unit_company_symbol ON public.unit_master USING btree (company_id, symbol);


--
-- Name: ix_unit_master_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_unit_master_company_id ON public.unit_master USING btree (company_id);


--
-- Name: ix_unit_master_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_unit_master_id ON public.unit_master USING btree (id);


--
-- Name: ix_user_allowed_access_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_user_allowed_access_user_id ON public.user_allowed_access USING btree (user_id);


--
-- Name: ix_user_allowed_features_feature_key; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_user_allowed_features_feature_key ON public.user_allowed_features USING btree (feature_key);


--
-- Name: ix_user_allowed_features_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_user_allowed_features_user_id ON public.user_allowed_features USING btree (user_id);


--
-- Name: ix_user_permissions_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_user_permissions_id ON public.user_permissions USING btree (id);


--
-- Name: ix_user_permissions_permission_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_user_permissions_permission_id ON public.user_permissions USING btree (permission_id);


--
-- Name: ix_user_permissions_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_user_permissions_user_id ON public.user_permissions USING btree (user_id);


--
-- Name: ix_user_roles_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_user_roles_id ON public.user_roles USING btree (id);


--
-- Name: ix_user_roles_role_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_user_roles_role_id ON public.user_roles USING btree (role_id);


--
-- Name: ix_user_roles_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_user_roles_user_id ON public.user_roles USING btree (user_id);


--
-- Name: ix_user_sessions_expires_at; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_user_sessions_expires_at ON public.user_sessions USING btree (expires_at);


--
-- Name: ix_user_sessions_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_user_sessions_id ON public.user_sessions USING btree (id);


--
-- Name: ix_user_sessions_token_hash; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ix_user_sessions_token_hash ON public.user_sessions USING btree (token_hash);


--
-- Name: ix_user_sessions_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_user_sessions_user_id ON public.user_sessions USING btree (user_id);


--
-- Name: ix_vinv_godown_lower; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_vinv_godown_lower ON public.voucher_inventory_lines USING btree (lower((godown)::text));


--
-- Name: ix_vinv_item_godown; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_vinv_item_godown ON public.voucher_inventory_lines USING btree (item_name, godown);


--
-- Name: ix_vinv_item_name_lower; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_vinv_item_name_lower ON public.voucher_inventory_lines USING btree (lower((item_name)::text));


--
-- Name: ix_vinv_voucher_item_godown; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_vinv_voucher_item_godown ON public.voucher_inventory_lines USING btree (voucher_id, item_name, godown);


--
-- Name: ix_voucher_company_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_company_date ON public.voucher_header USING btree (company_id, voucher_date);


--
-- Name: ix_voucher_company_date_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_company_date_id ON public.voucher_header USING btree (company_id, voucher_date, id);


--
-- Name: ix_voucher_company_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_company_type ON public.voucher_header USING btree (company_id, voucher_type);


--
-- Name: ix_voucher_cost_allocations_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_cost_allocations_company_id ON public.voucher_cost_allocations USING btree (company_id);


--
-- Name: ix_voucher_cost_allocations_cost_centre_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_cost_allocations_cost_centre_name ON public.voucher_cost_allocations USING btree (cost_centre_name);


--
-- Name: ix_voucher_cost_allocations_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_cost_allocations_id ON public.voucher_cost_allocations USING btree (id);


--
-- Name: ix_voucher_cost_allocations_voucher_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_cost_allocations_voucher_id ON public.voucher_cost_allocations USING btree (voucher_id);


--
-- Name: ix_voucher_cost_allocations_voucher_ledger_line_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_cost_allocations_voucher_ledger_line_id ON public.voucher_cost_allocations USING btree (voucher_ledger_line_id);


--
-- Name: ix_voucher_header_branch_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_header_branch_id ON public.voucher_header USING btree (branch_id);


--
-- Name: ix_voucher_header_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_header_company_id ON public.voucher_header USING btree (company_id);


--
-- Name: ix_voucher_header_entity_book_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_header_entity_book_id ON public.voucher_header USING btree (entity_book_id);


--
-- Name: ix_voucher_header_entity_gstin_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_header_entity_gstin_id ON public.voucher_header USING btree (entity_gstin_id);


--
-- Name: ix_voucher_header_entity_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_header_entity_id ON public.voucher_header USING btree (entity_id);


--
-- Name: ix_voucher_header_group_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_header_group_id ON public.voucher_header USING btree (group_id);


--
-- Name: ix_voucher_header_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_header_id ON public.voucher_header USING btree (id);


--
-- Name: ix_voucher_header_party_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_header_party_name ON public.voucher_header USING btree (party_name);


--
-- Name: ix_voucher_header_tally_guid; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_header_tally_guid ON public.voucher_header USING btree (tally_guid);


--
-- Name: ix_voucher_header_voucher_date; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_header_voucher_date ON public.voucher_header USING btree (voucher_date);


--
-- Name: ix_voucher_header_voucher_number; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_header_voucher_number ON public.voucher_header USING btree (voucher_number);


--
-- Name: ix_voucher_header_voucher_type; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_header_voucher_type ON public.voucher_header USING btree (voucher_type);


--
-- Name: ix_voucher_inventory_lines_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_inventory_lines_id ON public.voucher_inventory_lines USING btree (id);


--
-- Name: ix_voucher_inventory_lines_voucher_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_inventory_lines_voucher_id ON public.voucher_inventory_lines USING btree (voucher_id);


--
-- Name: ix_voucher_ledger_lines_cost_centre_status; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_ledger_lines_cost_centre_status ON public.voucher_ledger_lines USING btree (cost_centre_status);


--
-- Name: ix_voucher_ledger_lines_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_ledger_lines_id ON public.voucher_ledger_lines USING btree (id);


--
-- Name: ix_voucher_ledger_lines_voucher_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_ledger_lines_voucher_id ON public.voucher_ledger_lines USING btree (voucher_id);


--
-- Name: ix_voucher_tax_lines_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_tax_lines_id ON public.voucher_tax_lines USING btree (id);


--
-- Name: ix_voucher_tax_lines_voucher_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_tax_lines_voucher_id ON public.voucher_tax_lines USING btree (voucher_id);


--
-- Name: ix_voucher_type_company_name; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_type_company_name ON public.voucher_type_master USING btree (company_id, name);


--
-- Name: ix_voucher_type_master_company_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_type_master_company_id ON public.voucher_type_master USING btree (company_id);


--
-- Name: ix_voucher_type_master_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_voucher_type_master_id ON public.voucher_type_master USING btree (id);


--
-- Name: ix_workspace_licenses_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_workspace_licenses_id ON public.workspace_licenses USING btree (id);


--
-- Name: ix_workspace_user_access_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_workspace_user_access_id ON public.workspace_user_access USING btree (id);


--
-- Name: ix_workspace_user_access_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_workspace_user_access_user_id ON public.workspace_user_access USING btree (user_id);


--
-- Name: ix_workspace_user_access_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_workspace_user_access_workspace_id ON public.workspace_user_access USING btree (workspace_id);


--
-- Name: ix_workspace_user_links_user_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_workspace_user_links_user_id ON public.workspace_user_links USING btree (user_id);


--
-- Name: ix_workspace_user_links_workspace_id; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX ix_workspace_user_links_workspace_id ON public.workspace_user_links USING btree (workspace_id);


--
-- Name: tracker_deposits_lower_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tracker_deposits_lower_idx ON public.tracker_deposits USING btree (lower(party_name));


--
-- Name: tracker_fixed_asset_register_lower_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tracker_fixed_asset_register_lower_idx ON public.tracker_fixed_asset_register USING btree (lower(party_name));


--
-- Name: tracker_insurance_lower_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tracker_insurance_lower_idx ON public.tracker_insurance USING btree (lower(party_name));


--
-- Name: tracker_investments_lower_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tracker_investments_lower_idx ON public.tracker_investments USING btree (lower(party_name));


--
-- Name: tracker_loans_lower_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tracker_loans_lower_idx ON public.tracker_loans USING btree (lower(party_name));


--
-- Name: tracker_prepaid_expenses_lower_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tracker_prepaid_expenses_lower_idx ON public.tracker_prepaid_expenses USING btree (lower(party_name));


--
-- Name: tracker_provisions_lower_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tracker_provisions_lower_idx ON public.tracker_provisions USING btree (lower(party_name));


--
-- Name: tracker_share_capital_lower_idx; Type: INDEX; Schema: public; Owner: -
--

CREATE INDEX tracker_share_capital_lower_idx ON public.tracker_share_capital USING btree (lower(party_name));


--
-- Name: uniq_books_purchases_import_fingerprint; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uniq_books_purchases_import_fingerprint ON public.books_purchases USING btree (client_id, financial_year_id, return_period, fingerprint) WHERE (fingerprint IS NOT NULL);


--
-- Name: uniq_books_sales_import_fingerprint; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uniq_books_sales_import_fingerprint ON public.books_sales USING btree (client_id, financial_year_id, return_period, fingerprint) WHERE (fingerprint IS NOT NULL);


--
-- Name: uniq_einvoice_import_fingerprint; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uniq_einvoice_import_fingerprint ON public.e_invoice_data USING btree (client_id, financial_year_id, return_period, fingerprint) WHERE (fingerprint IS NOT NULL);


--
-- Name: uniq_gst_portal_download_files_scope_hash; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uniq_gst_portal_download_files_scope_hash ON public.gst_portal_download_files USING btree (client_id, gstin, financial_year, return_type, return_period, file_name, sha256);


--
-- Name: uniq_gstr1_import_fingerprint; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uniq_gstr1_import_fingerprint ON public.gstr1_data USING btree (client_id, financial_year_id, return_period, fingerprint) WHERE (fingerprint IS NOT NULL);


--
-- Name: uniq_gstr2b_import_fingerprint; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uniq_gstr2b_import_fingerprint ON public.gstr2b_data USING btree (client_id, financial_year_id, return_period, fingerprint) WHERE (fingerprint IS NOT NULL);


--
-- Name: uniq_gstr3b_client_period_gstin_id; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uniq_gstr3b_client_period_gstin_id ON public.gstr3b_data USING btree (client_id, return_period, gstin_id) WHERE (gstin_id IS NOT NULL);


--
-- Name: uniq_gstr3b_client_period_gstin_text; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX uniq_gstr3b_client_period_gstin_text ON public.gstr3b_data USING btree (client_id, return_period, upper((gstin)::text)) WHERE ((gstin_id IS NULL) AND (gstin IS NOT NULL));


--
-- Name: ux_admin_financial_years_workspace_fy_year_ci; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_admin_financial_years_workspace_fy_year_ci ON public.admin_financial_years USING btree (workspace_id, lower((fy_year)::text));


--
-- Name: ux_branch_book_mappings_branch_active; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_branch_book_mappings_branch_active ON public.branch_book_mappings USING btree (branch_id) WHERE ((is_active = true) AND (effective_to IS NULL));


--
-- Name: ux_branch_gstin_mappings_branch_active; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_branch_gstin_mappings_branch_active ON public.branch_gstin_mappings USING btree (branch_id) WHERE ((is_active = true) AND (effective_to IS NULL));


--
-- Name: ux_downloaded_documents_user_entity_session_request_file; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_downloaded_documents_user_entity_session_request_file ON public.downloaded_documents USING btree (user_id, entity_id, session_type, request_number, stored_file_name);


--
-- Name: ux_dsm_company_date_item_godown; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_dsm_company_date_item_godown ON public.daily_stock_movements USING btree (company_id, movement_date, item_name, godown);


--
-- Name: ux_entity_books_entity_book_name_ci; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_entity_books_entity_book_name_ci ON public.entity_books USING btree (entity_id, lower((book_name)::text));


--
-- Name: ux_entity_books_entity_name_ci; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_entity_books_entity_name_ci ON public.entity_books USING btree (entity_id, lower((book_name)::text));


--
-- Name: ux_entity_branches_entity_code_ci; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_entity_branches_entity_code_ci ON public.entity_branches USING btree (entity_id, lower((branch_code)::text)) WHERE (branch_code IS NOT NULL);


--
-- Name: ux_entity_branches_entity_name_ci; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_entity_branches_entity_name_ci ON public.entity_branches USING btree (entity_id, lower((branch_name)::text));


--
-- Name: ux_entity_gstins_workspace_gstin_ci; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_entity_gstins_workspace_gstin_ci ON public.entity_gstins USING btree (workspace_id, lower((gstin)::text)) WHERE (workspace_id IS NOT NULL);


--
-- Name: ux_fixed_asset_cost_centre_master_entity_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_fixed_asset_cost_centre_master_entity_name ON public.fixed_asset_cost_centre_master USING btree (entity_id, lower(cost_centre_name));


--
-- Name: ux_fixed_asset_location_master_entity_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_fixed_asset_location_master_entity_name ON public.fixed_asset_location_master USING btree (entity_id, lower(location_name));


--
-- Name: ux_fixed_asset_vendor_master_entity_code; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_fixed_asset_vendor_master_entity_code ON public.fixed_asset_vendor_master USING btree (entity_id, lower(vendor_code));


--
-- Name: ux_fixed_asset_vendor_master_entity_name; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_fixed_asset_vendor_master_entity_name ON public.fixed_asset_vendor_master USING btree (entity_id, lower(vendor_name));


--
-- Name: ux_global_users_email_ci; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_global_users_email_ci ON public.global_users USING btree (lower((email)::text));


--
-- Name: ux_global_users_username_ci; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_global_users_username_ci ON public.global_users USING btree (lower((username)::text));


--
-- Name: ux_income_tax_epay_applicable_acts_scope_act; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_income_tax_epay_applicable_acts_scope_act ON public.income_tax_epay_applicable_acts USING btree (user_id, entity_id, workflow_type, applicable_act_key);


--
-- Name: ux_income_tax_epay_tax_rows_scope_row; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_income_tax_epay_tax_rows_scope_row ON public.income_tax_epay_tax_rows USING btree (user_id, entity_id, workflow_type, applicable_act_key, tab_key, row_uid);


--
-- Name: ux_income_tax_filed_form_details_scope_uid; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_income_tax_filed_form_details_scope_uid ON public.income_tax_filed_form_details USING btree (user_id, entity_id, workflow_type, filed_form_id, row_uid);


--
-- Name: ux_income_tax_filed_forms_scope_uid; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_income_tax_filed_forms_scope_uid ON public.income_tax_filed_forms USING btree (user_id, entity_id, workflow_type, applicable_form_act_key, row_uid);


--
-- Name: ux_income_tax_form26as_options_scope; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_income_tax_form26as_options_scope ON public.income_tax_form26as_options USING btree (user_id, entity_id, workflow_type);


--
-- Name: ux_income_tax_saved_files_return_uid_doc; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_income_tax_saved_files_return_uid_doc ON public.income_tax_saved_files USING btree (user_id, entity_id, workflow_type, return_record_uid, document_type) WHERE ((return_record_uid IS NOT NULL) AND (document_type IS NOT NULL));


--
-- Name: ux_income_tax_saved_files_scope_file; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_income_tax_saved_files_scope_file ON public.income_tax_saved_files USING btree (user_id, entity_id, workflow_type, file_id);


--
-- Name: ux_payroll_employee_salary_assignments_active_month; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_payroll_employee_salary_assignments_active_month ON public.payroll_employee_salary_assignments USING btree (entity_id, employee_id, payroll_start_month) WHERE (((status)::text = 'active'::text) AND (deleted_at IS NULL));


--
-- Name: ux_payroll_leave_balances_entity_employee_type_year; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_payroll_leave_balances_entity_employee_type_year ON public.payroll_leave_balances USING btree (entity_id, employee_id, lower((leave_type_code)::text), balance_year) WHERE (leave_type_code IS NOT NULL);


--
-- Name: ux_payroll_master_records_entity_type_code; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_payroll_master_records_entity_type_code ON public.payroll_master_records USING btree (entity_id, master_type, lower((record_code)::text)) WHERE ((deleted_at IS NULL) AND (record_code IS NOT NULL));


--
-- Name: ux_payroll_monthly_processing_entity_employee_month; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_payroll_monthly_processing_entity_employee_month ON public.payroll_monthly_processing USING btree (entity_id, employee_id, payroll_month);


--
-- Name: ux_payroll_salary_components_structure_code; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_payroll_salary_components_structure_code ON public.payroll_salary_components USING btree (salary_structure_id, lower((component_code)::text)) WHERE (component_code IS NOT NULL);


--
-- Name: ux_payroll_salary_statutory_rules_structure; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_payroll_salary_statutory_rules_structure ON public.payroll_salary_statutory_rules USING btree (salary_structure_id);


--
-- Name: ux_payroll_salary_structures_default_category; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_payroll_salary_structures_default_category ON public.payroll_salary_structures USING btree (entity_id, employee_category) WHERE ((is_default = true) AND (is_active = true) AND (deleted_at IS NULL) AND (employee_category IS NOT NULL));


--
-- Name: ux_payroll_salary_structures_entity_code; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_payroll_salary_structures_entity_code ON public.payroll_salary_structures USING btree (entity_id, lower((structure_code)::text)) WHERE ((deleted_at IS NULL) AND (structure_code IS NOT NULL));


--
-- Name: ux_req_cache_user_entity_session_reqno; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_req_cache_user_entity_session_reqno ON public.requested_download_rows_cache USING btree (user_id, entity_id, session_type, request_number) WHERE (request_number IS NOT NULL);


--
-- Name: ux_stmt_cache_user_entity_token; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_stmt_cache_user_entity_token ON public.statement_status_rows_cache USING btree (user_id, entity_id, token_number) WHERE (token_number IS NOT NULL);


--
-- Name: ux_taxpayer_form26as_entity_year_type_req; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_taxpayer_form26as_entity_year_type_req ON public.traces_taxpayer_form26as_requests USING btree (entity_id, assessment_year, view_type, request_number);


--
-- Name: ux_tenant_groups_workspace_name_ci; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_tenant_groups_workspace_name_ci ON public.tenant_groups USING btree (workspace_id, lower((name)::text));


--
-- Name: ux_tenant_groups_workspace_series_ci; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_tenant_groups_workspace_series_ci ON public.tenant_groups USING btree (workspace_id, lower((series_code)::text));


--
-- Name: ux_trace_downloads_entity_session_request_number; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_trace_downloads_entity_session_request_number ON public.trace_downloads USING btree (entity_id, session_type, request_number) WHERE (request_number IS NOT NULL);


--
-- Name: ux_trace_statement_status_entity_token; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_trace_statement_status_entity_token ON public.trace_statement_status USING btree (entity_id, token_number) WHERE (token_number IS NOT NULL);


--
-- Name: ux_traces_download_history_entity_session_request; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_traces_download_history_entity_session_request ON public.traces_download_history USING btree (entity_id, session_type, request_number);


--
-- Name: ux_traces_requested_downloads_entity_session_request; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_traces_requested_downloads_entity_session_request ON public.traces_requested_downloads USING btree (entity_id, session_type, request_number);


--
-- Name: ux_traces_statement_last3_rows_entity_token; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_traces_statement_last3_rows_entity_token ON public.traces_statement_last3_rows USING btree (entity_id, token_number);


--
-- Name: ux_traces_statement_status_entity_token; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_traces_statement_status_entity_token ON public.traces_statement_status USING btree (entity_id, token_number);


--
-- Name: ux_traces_statement_status_rows_entity_token; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_traces_statement_status_rows_entity_token ON public.traces_statement_status_rows USING btree (entity_id, token_number);


--
-- Name: ux_workspace_licenses_name_ci; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_workspace_licenses_name_ci ON public.workspace_licenses USING btree (lower((license_name)::text));


--
-- Name: ux_workspace_user_access_user_workspace; Type: INDEX; Schema: public; Owner: -
--

CREATE UNIQUE INDEX ux_workspace_user_access_user_workspace ON public.workspace_user_access USING btree (user_id, workspace_id);


--
-- Name: ApplicabilityMaster ApplicabilityMaster_companyId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ApplicabilityMaster"
    ADD CONSTRAINT "ApplicabilityMaster_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES public."Company"(id) ON DELETE CASCADE;


--
-- Name: ApplicabilityMaster ApplicabilityMaster_uploadBatchId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ApplicabilityMaster"
    ADD CONSTRAINT "ApplicabilityMaster_uploadBatchId_fkey" FOREIGN KEY ("uploadBatchId") REFERENCES public."UploadBatch"(id) ON DELETE CASCADE;


--
-- Name: AuditLog AuditLog_companyId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AuditLog"
    ADD CONSTRAINT "AuditLog_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES public."Company"(id) ON DELETE CASCADE;


--
-- Name: AuditLog AuditLog_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."AuditLog"
    ADD CONSTRAINT "AuditLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON DELETE SET NULL;


--
-- Name: BooksTds BooksTds_companyId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BooksTds"
    ADD CONSTRAINT "BooksTds_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES public."Company"(id) ON DELETE CASCADE;


--
-- Name: BooksTds BooksTds_uploadBatchId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."BooksTds"
    ADD CONSTRAINT "BooksTds_uploadBatchId_fkey" FOREIGN KEY ("uploadBatchId") REFERENCES public."UploadBatch"(id) ON DELETE CASCADE;


--
-- Name: Challan Challan_companyId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Challan"
    ADD CONSTRAINT "Challan_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES public."Company"(id) ON DELETE CASCADE;


--
-- Name: Challan Challan_uploadBatchId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Challan"
    ADD CONSTRAINT "Challan_uploadBatchId_fkey" FOREIGN KEY ("uploadBatchId") REFERENCES public."UploadBatch"(id) ON DELETE CASCADE;


--
-- Name: CompanyMembership CompanyMembership_companyId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."CompanyMembership"
    ADD CONSTRAINT "CompanyMembership_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES public."Company"(id) ON DELETE CASCADE;


--
-- Name: CompanyMembership CompanyMembership_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."CompanyMembership"
    ADD CONSTRAINT "CompanyMembership_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON DELETE CASCADE;


--
-- Name: CompanyMembership CompanyMembership_workspaceId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."CompanyMembership"
    ADD CONSTRAINT "CompanyMembership_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES public."Workspace"(id) ON DELETE CASCADE;


--
-- Name: Company Company_workspaceId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Company"
    ADD CONSTRAINT "Company_workspaceId_fkey" FOREIGN KEY ("workspaceId") REFERENCES public."Workspace"(id) ON DELETE CASCADE;


--
-- Name: DeductorDetail DeductorDetail_companyId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DeductorDetail"
    ADD CONSTRAINT "DeductorDetail_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES public."Company"(id) ON DELETE CASCADE;


--
-- Name: DeductorDetail DeductorDetail_personMasterId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."DeductorDetail"
    ADD CONSTRAINT "DeductorDetail_personMasterId_fkey" FOREIGN KEY ("personMasterId") REFERENCES public."PersonMaster"(id) ON DELETE RESTRICT;


--
-- Name: Form26asTds Form26asTds_companyId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Form26asTds"
    ADD CONSTRAINT "Form26asTds_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES public."Company"(id) ON DELETE CASCADE;


--
-- Name: Form26asTds Form26asTds_uploadBatchId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."Form26asTds"
    ADD CONSTRAINT "Form26asTds_uploadBatchId_fkey" FOREIGN KEY ("uploadBatchId") REFERENCES public."UploadBatch"(id) ON DELETE CASCADE;


--
-- Name: LowerDeductionCertificate LowerDeductionCertificate_companyId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."LowerDeductionCertificate"
    ADD CONSTRAINT "LowerDeductionCertificate_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES public."Company"(id) ON DELETE CASCADE;


--
-- Name: LowerDeductionCertificate LowerDeductionCertificate_uploadBatchId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."LowerDeductionCertificate"
    ADD CONSTRAINT "LowerDeductionCertificate_uploadBatchId_fkey" FOREIGN KEY ("uploadBatchId") REFERENCES public."UploadBatch"(id) ON DELETE CASCADE;


--
-- Name: PersonMaster PersonMaster_companyId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PersonMaster"
    ADD CONSTRAINT "PersonMaster_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES public."Company"(id) ON DELETE CASCADE;


--
-- Name: PortalPaymentHistory PortalPaymentHistory_companyId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."PortalPaymentHistory"
    ADD CONSTRAINT "PortalPaymentHistory_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES public."Company"(id) ON DELETE CASCADE;


--
-- Name: ReconciliationResult ReconciliationResult_booksId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ReconciliationResult"
    ADD CONSTRAINT "ReconciliationResult_booksId_fkey" FOREIGN KEY ("booksId") REFERENCES public."BooksTds"(id) ON DELETE SET NULL;


--
-- Name: ReconciliationResult ReconciliationResult_form26asId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ReconciliationResult"
    ADD CONSTRAINT "ReconciliationResult_form26asId_fkey" FOREIGN KEY ("form26asId") REFERENCES public."Form26asTds"(id) ON DELETE SET NULL;


--
-- Name: ReconciliationResult ReconciliationResult_resolvedById_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ReconciliationResult"
    ADD CONSTRAINT "ReconciliationResult_resolvedById_fkey" FOREIGN KEY ("resolvedById") REFERENCES public."User"(id) ON DELETE SET NULL;


--
-- Name: ReconciliationResult ReconciliationResult_runId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ReconciliationResult"
    ADD CONSTRAINT "ReconciliationResult_runId_fkey" FOREIGN KEY ("runId") REFERENCES public."ReconciliationRun"(id) ON DELETE CASCADE;


--
-- Name: ReconciliationRun ReconciliationRun_companyId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ReconciliationRun"
    ADD CONSTRAINT "ReconciliationRun_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES public."Company"(id) ON DELETE CASCADE;


--
-- Name: ReconciliationRun ReconciliationRun_createdById_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."ReconciliationRun"
    ADD CONSTRAINT "ReconciliationRun_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES public."User"(id) ON DELETE RESTRICT;


--
-- Name: TdsPayableLedger TdsPayableLedger_companyId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TdsPayableLedger"
    ADD CONSTRAINT "TdsPayableLedger_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES public."Company"(id) ON DELETE CASCADE;


--
-- Name: TdsPayableLedger TdsPayableLedger_uploadBatchId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TdsPayableLedger"
    ADD CONSTRAINT "TdsPayableLedger_uploadBatchId_fkey" FOREIGN KEY ("uploadBatchId") REFERENCES public."UploadBatch"(id) ON DELETE CASCADE;


--
-- Name: TracesConsoTds TracesConsoTds_companyId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TracesConsoTds"
    ADD CONSTRAINT "TracesConsoTds_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES public."Company"(id) ON DELETE CASCADE;


--
-- Name: TracesConsoTds TracesConsoTds_uploadBatchId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TracesConsoTds"
    ADD CONSTRAINT "TracesConsoTds_uploadBatchId_fkey" FOREIGN KEY ("uploadBatchId") REFERENCES public."UploadBatch"(id) ON DELETE CASCADE;


--
-- Name: TracesConversion TracesConversion_companyId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TracesConversion"
    ADD CONSTRAINT "TracesConversion_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES public."Company"(id) ON DELETE CASCADE;


--
-- Name: TracesConversion TracesConversion_savedByUserId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."TracesConversion"
    ADD CONSTRAINT "TracesConversion_savedByUserId_fkey" FOREIGN KEY ("savedByUserId") REFERENCES public."User"(id) ON DELETE SET NULL;


--
-- Name: UploadBatch UploadBatch_companyId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UploadBatch"
    ADD CONSTRAINT "UploadBatch_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES public."Company"(id) ON DELETE CASCADE;


--
-- Name: UploadBatch UploadBatch_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UploadBatch"
    ADD CONSTRAINT "UploadBatch_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON DELETE CASCADE;


--
-- Name: UserPreference UserPreference_userId_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public."UserPreference"
    ADD CONSTRAINT "UserPreference_userId_fkey" FOREIGN KEY ("userId") REFERENCES public."User"(id) ON DELETE CASCADE;


--
-- Name: adjustment_entries adjustment_entries_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.adjustment_entries
    ADD CONSTRAINT adjustment_entries_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: adjustment_entries adjustment_entries_period_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.adjustment_entries
    ADD CONSTRAINT adjustment_entries_period_id_fkey FOREIGN KEY (period_id) REFERENCES public.financial_periods(id) ON DELETE CASCADE;


--
-- Name: adjustment_lines adjustment_lines_adjustment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.adjustment_lines
    ADD CONSTRAINT adjustment_lines_adjustment_id_fkey FOREIGN KEY (adjustment_id) REFERENCES public.adjustment_entries(id) ON DELETE CASCADE;


--
-- Name: adjustment_lines adjustment_lines_ledger_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.adjustment_lines
    ADD CONSTRAINT adjustment_lines_ledger_id_fkey FOREIGN KEY (ledger_id) REFERENCES public.ledger_master(id) ON DELETE SET NULL;


--
-- Name: adjustment_logs adjustment_logs_adjustment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.adjustment_logs
    ADD CONSTRAINT adjustment_logs_adjustment_id_fkey FOREIGN KEY (adjustment_id) REFERENCES public.adjustment_entries(id) ON DELETE CASCADE;


--
-- Name: admin_financial_years admin_financial_years_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.admin_financial_years
    ADD CONSTRAINT admin_financial_years_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: audit_log audit_log_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_log
    ADD CONSTRAINT audit_log_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.entity_branches(id) ON DELETE SET NULL;


--
-- Name: audit_log audit_log_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_log
    ADD CONSTRAINT audit_log_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: audit_log audit_log_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.audit_log
    ADD CONSTRAINT audit_log_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE SET NULL;


--
-- Name: books_closure_adjustment_links books_closure_adjustment_links_adjustment_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_adjustment_links
    ADD CONSTRAINT books_closure_adjustment_links_adjustment_id_fkey FOREIGN KEY (adjustment_id) REFERENCES public.adjustment_entries(id) ON DELETE CASCADE;


--
-- Name: books_closure_adjustment_links books_closure_adjustment_links_closure_period_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_adjustment_links
    ADD CONSTRAINT books_closure_adjustment_links_closure_period_id_fkey FOREIGN KEY (closure_period_id) REFERENCES public.books_closure_periods(id) ON DELETE CASCADE;


--
-- Name: books_closure_adjustment_links books_closure_adjustment_links_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_adjustment_links
    ADD CONSTRAINT books_closure_adjustment_links_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: books_closure_adjustment_links books_closure_adjustment_links_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_adjustment_links
    ADD CONSTRAINT books_closure_adjustment_links_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.books_closure_tasks(id) ON DELETE SET NULL;


--
-- Name: books_closure_bank_accounts books_closure_bank_accounts_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_bank_accounts
    ADD CONSTRAINT books_closure_bank_accounts_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: books_closure_bank_accounts books_closure_bank_accounts_entity_book_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_bank_accounts
    ADD CONSTRAINT books_closure_bank_accounts_entity_book_id_fkey FOREIGN KEY (entity_book_id) REFERENCES public.entity_books(id) ON DELETE SET NULL;


--
-- Name: books_closure_bank_accounts books_closure_bank_accounts_ledger_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_bank_accounts
    ADD CONSTRAINT books_closure_bank_accounts_ledger_id_fkey FOREIGN KEY (ledger_id) REFERENCES public.ledger_master(id) ON DELETE SET NULL;


--
-- Name: books_closure_bank_statement_lines books_closure_bank_statement_lines_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_bank_statement_lines
    ADD CONSTRAINT books_closure_bank_statement_lines_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: books_closure_bank_statement_lines books_closure_bank_statement_lines_statement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_bank_statement_lines
    ADD CONSTRAINT books_closure_bank_statement_lines_statement_id_fkey FOREIGN KEY (statement_id) REFERENCES public.books_closure_bank_statements(id) ON DELETE CASCADE;


--
-- Name: books_closure_bank_statements books_closure_bank_statements_bank_account_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_bank_statements
    ADD CONSTRAINT books_closure_bank_statements_bank_account_id_fkey FOREIGN KEY (bank_account_id) REFERENCES public.books_closure_bank_accounts(id) ON DELETE CASCADE;


--
-- Name: books_closure_bank_statements books_closure_bank_statements_closure_period_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_bank_statements
    ADD CONSTRAINT books_closure_bank_statements_closure_period_id_fkey FOREIGN KEY (closure_period_id) REFERENCES public.books_closure_periods(id) ON DELETE SET NULL;


--
-- Name: books_closure_bank_statements books_closure_bank_statements_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_bank_statements
    ADD CONSTRAINT books_closure_bank_statements_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: books_closure_bank_statements books_closure_bank_statements_entity_book_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_bank_statements
    ADD CONSTRAINT books_closure_bank_statements_entity_book_id_fkey FOREIGN KEY (entity_book_id) REFERENCES public.entity_books(id) ON DELETE SET NULL;


--
-- Name: books_closure_brs_matches books_closure_brs_matches_statement_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_brs_matches
    ADD CONSTRAINT books_closure_brs_matches_statement_id_fkey FOREIGN KEY (statement_id) REFERENCES public.books_closure_bank_statements(id) ON DELETE CASCADE;


--
-- Name: books_closure_brs_matches books_closure_brs_matches_statement_line_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_brs_matches
    ADD CONSTRAINT books_closure_brs_matches_statement_line_id_fkey FOREIGN KEY (statement_line_id) REFERENCES public.books_closure_bank_statement_lines(id) ON DELETE CASCADE;


--
-- Name: books_closure_brs_matches books_closure_brs_matches_voucher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_brs_matches
    ADD CONSTRAINT books_closure_brs_matches_voucher_id_fkey FOREIGN KEY (voucher_id) REFERENCES public.voucher_header(id) ON DELETE SET NULL;


--
-- Name: books_closure_brs_matches books_closure_brs_matches_voucher_ledger_line_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_brs_matches
    ADD CONSTRAINT books_closure_brs_matches_voucher_ledger_line_id_fkey FOREIGN KEY (voucher_ledger_line_id) REFERENCES public.voucher_ledger_lines(id) ON DELETE SET NULL;


--
-- Name: books_closure_evidence books_closure_evidence_closure_period_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_evidence
    ADD CONSTRAINT books_closure_evidence_closure_period_id_fkey FOREIGN KEY (closure_period_id) REFERENCES public.books_closure_periods(id) ON DELETE CASCADE;


--
-- Name: books_closure_evidence books_closure_evidence_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_evidence
    ADD CONSTRAINT books_closure_evidence_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: books_closure_evidence books_closure_evidence_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_evidence
    ADD CONSTRAINT books_closure_evidence_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.books_closure_tasks(id) ON DELETE CASCADE;


--
-- Name: books_closure_masters books_closure_masters_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_masters
    ADD CONSTRAINT books_closure_masters_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: books_closure_masters books_closure_masters_entity_book_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_masters
    ADD CONSTRAINT books_closure_masters_entity_book_id_fkey FOREIGN KEY (entity_book_id) REFERENCES public.entity_books(id) ON DELETE SET NULL;


--
-- Name: books_closure_periods books_closure_periods_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_periods
    ADD CONSTRAINT books_closure_periods_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: books_closure_periods books_closure_periods_entity_book_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_periods
    ADD CONSTRAINT books_closure_periods_entity_book_id_fkey FOREIGN KEY (entity_book_id) REFERENCES public.entity_books(id) ON DELETE SET NULL;


--
-- Name: books_closure_tasks books_closure_tasks_closure_period_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_tasks
    ADD CONSTRAINT books_closure_tasks_closure_period_id_fkey FOREIGN KEY (closure_period_id) REFERENCES public.books_closure_periods(id) ON DELETE CASCADE;


--
-- Name: books_closure_tasks books_closure_tasks_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_closure_tasks
    ADD CONSTRAINT books_closure_tasks_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: books_credit_notes books_credit_notes_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_credit_notes
    ADD CONSTRAINT books_credit_notes_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: books_credit_notes books_credit_notes_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_credit_notes
    ADD CONSTRAINT books_credit_notes_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: books_credit_notes books_credit_notes_entity_book_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_credit_notes
    ADD CONSTRAINT books_credit_notes_entity_book_id_fkey FOREIGN KEY (entity_book_id) REFERENCES public.entity_books(id) ON DELETE SET NULL;


--
-- Name: books_credit_notes books_credit_notes_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_credit_notes
    ADD CONSTRAINT books_credit_notes_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE SET NULL;


--
-- Name: books_import_audit_log books_import_audit_log_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_audit_log
    ADD CONSTRAINT books_import_audit_log_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.books_import_batches(id) ON DELETE CASCADE;


--
-- Name: books_import_audit_log books_import_audit_log_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_audit_log
    ADD CONSTRAINT books_import_audit_log_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE SET NULL;


--
-- Name: books_import_audit_log books_import_audit_log_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_audit_log
    ADD CONSTRAINT books_import_audit_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: books_import_audit_log books_import_audit_log_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_audit_log
    ADD CONSTRAINT books_import_audit_log_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE SET NULL;


--
-- Name: books_import_batches books_import_batches_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_batches
    ADD CONSTRAINT books_import_batches_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: books_import_batches books_import_batches_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_batches
    ADD CONSTRAINT books_import_batches_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id);


--
-- Name: books_import_batches books_import_batches_gstin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_batches
    ADD CONSTRAINT books_import_batches_gstin_id_fkey FOREIGN KEY (gstin_id) REFERENCES public.client_gstins(id);


--
-- Name: books_import_batches books_import_batches_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_batches
    ADD CONSTRAINT books_import_batches_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: books_import_missing_items books_import_missing_items_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_missing_items
    ADD CONSTRAINT books_import_missing_items_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.books_import_batches(id) ON DELETE CASCADE;


--
-- Name: books_import_missing_items books_import_missing_items_decision_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_missing_items
    ADD CONSTRAINT books_import_missing_items_decision_by_fkey FOREIGN KEY (decision_by) REFERENCES public.users(id);


--
-- Name: books_import_staging_purchases books_import_staging_purchases_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_staging_purchases
    ADD CONSTRAINT books_import_staging_purchases_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.books_import_batches(id) ON DELETE CASCADE;


--
-- Name: books_import_staging_purchases books_import_staging_purchases_decision_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_staging_purchases
    ADD CONSTRAINT books_import_staging_purchases_decision_by_fkey FOREIGN KEY (decision_by) REFERENCES public.users(id);


--
-- Name: books_import_staging_purchases books_import_staging_purchases_matched_existing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_staging_purchases
    ADD CONSTRAINT books_import_staging_purchases_matched_existing_id_fkey FOREIGN KEY (matched_existing_id) REFERENCES public.books_purchases(id);


--
-- Name: books_import_staging_sales books_import_staging_sales_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_staging_sales
    ADD CONSTRAINT books_import_staging_sales_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.books_import_batches(id) ON DELETE CASCADE;


--
-- Name: books_import_staging_sales books_import_staging_sales_decision_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_staging_sales
    ADD CONSTRAINT books_import_staging_sales_decision_by_fkey FOREIGN KEY (decision_by) REFERENCES public.users(id);


--
-- Name: books_import_staging_sales books_import_staging_sales_matched_existing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_staging_sales
    ADD CONSTRAINT books_import_staging_sales_matched_existing_id_fkey FOREIGN KEY (matched_existing_id) REFERENCES public.books_sales(id);


--
-- Name: books_import_transfer_items books_import_transfer_items_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_transfer_items
    ADD CONSTRAINT books_import_transfer_items_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.books_import_batches(id) ON DELETE CASCADE;


--
-- Name: books_import_transfer_items books_import_transfer_items_decision_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_transfer_items
    ADD CONSTRAINT books_import_transfer_items_decision_by_fkey FOREIGN KEY (decision_by) REFERENCES public.users(id);


--
-- Name: books_import_update_snapshots books_import_update_snapshots_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_import_update_snapshots
    ADD CONSTRAINT books_import_update_snapshots_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.books_import_batches(id) ON DELETE CASCADE;


--
-- Name: books_purchases books_purchases_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_purchases
    ADD CONSTRAINT books_purchases_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: books_purchases books_purchases_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_purchases
    ADD CONSTRAINT books_purchases_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id);


--
-- Name: books_purchases books_purchases_gstin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_purchases
    ADD CONSTRAINT books_purchases_gstin_id_fkey FOREIGN KEY (gstin_id) REFERENCES public.client_gstins(id);


--
-- Name: books_records books_records_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_records
    ADD CONSTRAINT books_records_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: books_records books_records_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_records
    ADD CONSTRAINT books_records_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: books_records books_records_entity_book_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_records
    ADD CONSTRAINT books_records_entity_book_id_fkey FOREIGN KEY (entity_book_id) REFERENCES public.entity_books(id) ON DELETE SET NULL;


--
-- Name: books_records books_records_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_records
    ADD CONSTRAINT books_records_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE SET NULL;


--
-- Name: books_sales books_sales_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_sales
    ADD CONSTRAINT books_sales_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: books_sales books_sales_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_sales
    ADD CONSTRAINT books_sales_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id);


--
-- Name: books_sales books_sales_gstin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_sales
    ADD CONSTRAINT books_sales_gstin_id_fkey FOREIGN KEY (gstin_id) REFERENCES public.client_gstins(id);


--
-- Name: books_sales books_sales_ignored_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_sales
    ADD CONSTRAINT books_sales_ignored_by_fkey FOREIGN KEY (ignored_by) REFERENCES public.users(id);


--
-- Name: books_sales_invoices books_sales_invoices_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_sales_invoices
    ADD CONSTRAINT books_sales_invoices_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: books_sales_invoices books_sales_invoices_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_sales_invoices
    ADD CONSTRAINT books_sales_invoices_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: books_sales_invoices books_sales_invoices_entity_book_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_sales_invoices
    ADD CONSTRAINT books_sales_invoices_entity_book_id_fkey FOREIGN KEY (entity_book_id) REFERENCES public.entity_books(id) ON DELETE SET NULL;


--
-- Name: books_sales_invoices books_sales_invoices_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.books_sales_invoices
    ADD CONSTRAINT books_sales_invoices_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE SET NULL;


--
-- Name: branch_book_mappings branch_book_mappings_book_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_book_mappings
    ADD CONSTRAINT branch_book_mappings_book_id_fkey FOREIGN KEY (book_id) REFERENCES public.entity_books(id) ON DELETE CASCADE;


--
-- Name: branch_book_mappings branch_book_mappings_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_book_mappings
    ADD CONSTRAINT branch_book_mappings_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.entity_branches(id) ON DELETE CASCADE;


--
-- Name: branch_book_mappings branch_book_mappings_entity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_book_mappings
    ADD CONSTRAINT branch_book_mappings_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: branch_gstin_mappings branch_gstin_mappings_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_gstin_mappings
    ADD CONSTRAINT branch_gstin_mappings_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.entity_branches(id) ON DELETE CASCADE;


--
-- Name: branch_gstin_mappings branch_gstin_mappings_entity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_gstin_mappings
    ADD CONSTRAINT branch_gstin_mappings_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: branch_gstin_mappings branch_gstin_mappings_gstin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.branch_gstin_mappings
    ADD CONSTRAINT branch_gstin_mappings_gstin_id_fkey FOREIGN KEY (gstin_id) REFERENCES public.entity_gstins(id) ON DELETE CASCADE;


--
-- Name: browser_automation_agent_pairings browser_automation_agent_pairings_completed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.browser_automation_agent_pairings
    ADD CONSTRAINT browser_automation_agent_pairings_completed_by_user_id_fkey FOREIGN KEY (completed_by_user_id) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: browser_automation_agent_pairings browser_automation_agent_pairings_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.browser_automation_agent_pairings
    ADD CONSTRAINT browser_automation_agent_pairings_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE SET NULL;


--
-- Name: browser_automation_agents browser_automation_agents_paired_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.browser_automation_agents
    ADD CONSTRAINT browser_automation_agents_paired_by_user_id_fkey FOREIGN KEY (paired_by_user_id) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: browser_automation_agents browser_automation_agents_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.browser_automation_agents
    ADD CONSTRAINT browser_automation_agents_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE SET NULL;


--
-- Name: browser_automation_job_events browser_automation_job_events_job_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.browser_automation_job_events
    ADD CONSTRAINT browser_automation_job_events_job_id_fkey FOREIGN KEY (job_id) REFERENCES public.browser_automation_jobs(id) ON DELETE CASCADE;


--
-- Name: browser_automation_jobs browser_automation_jobs_created_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.browser_automation_jobs
    ADD CONSTRAINT browser_automation_jobs_created_by_user_id_fkey FOREIGN KEY (created_by_user_id) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: browser_automation_jobs browser_automation_jobs_entity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.browser_automation_jobs
    ADD CONSTRAINT browser_automation_jobs_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: browser_automation_jobs browser_automation_jobs_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.browser_automation_jobs
    ADD CONSTRAINT browser_automation_jobs_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE SET NULL;


--
-- Name: builder_execution_logs builder_execution_logs_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_execution_logs
    ADD CONSTRAINT builder_execution_logs_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.builder_workflow_runs(id) ON DELETE CASCADE;


--
-- Name: builder_execution_logs builder_execution_logs_step_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_execution_logs
    ADD CONSTRAINT builder_execution_logs_step_id_fkey FOREIGN KEY (step_id) REFERENCES public.builder_workflow_steps(id) ON DELETE SET NULL;


--
-- Name: builder_outputs builder_outputs_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_outputs
    ADD CONSTRAINT builder_outputs_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.builder_workflow_runs(id) ON DELETE CASCADE;


--
-- Name: builder_outputs builder_outputs_step_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_outputs
    ADD CONSTRAINT builder_outputs_step_id_fkey FOREIGN KEY (step_id) REFERENCES public.builder_workflow_steps(id) ON DELETE SET NULL;


--
-- Name: builder_selectors builder_selectors_portal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_selectors
    ADD CONSTRAINT builder_selectors_portal_id_fkey FOREIGN KEY (portal_id) REFERENCES public.builder_portals(id) ON DELETE CASCADE;


--
-- Name: builder_sessions builder_sessions_portal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_sessions
    ADD CONSTRAINT builder_sessions_portal_id_fkey FOREIGN KEY (portal_id) REFERENCES public.builder_portals(id) ON DELETE CASCADE;


--
-- Name: builder_workflow_runs builder_workflow_runs_portal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_workflow_runs
    ADD CONSTRAINT builder_workflow_runs_portal_id_fkey FOREIGN KEY (portal_id) REFERENCES public.builder_portals(id) ON DELETE CASCADE;


--
-- Name: builder_workflow_runs builder_workflow_runs_workflow_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_workflow_runs
    ADD CONSTRAINT builder_workflow_runs_workflow_id_fkey FOREIGN KEY (workflow_id) REFERENCES public.builder_workflows(id) ON DELETE CASCADE;


--
-- Name: builder_workflow_steps builder_workflow_steps_selector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_workflow_steps
    ADD CONSTRAINT builder_workflow_steps_selector_id_fkey FOREIGN KEY (selector_id) REFERENCES public.builder_selectors(id) ON DELETE SET NULL;


--
-- Name: builder_workflow_steps builder_workflow_steps_workflow_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_workflow_steps
    ADD CONSTRAINT builder_workflow_steps_workflow_id_fkey FOREIGN KEY (workflow_id) REFERENCES public.builder_workflows(id) ON DELETE CASCADE;


--
-- Name: builder_workflows builder_workflows_portal_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.builder_workflows
    ADD CONSTRAINT builder_workflows_portal_id_fkey FOREIGN KEY (portal_id) REFERENCES public.builder_portals(id) ON DELETE CASCADE;


--
-- Name: business_user_assignments business_user_assignments_admin_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.business_user_assignments
    ADD CONSTRAINT business_user_assignments_admin_user_id_fkey FOREIGN KEY (admin_user_id) REFERENCES public.global_users(id) ON DELETE CASCADE;


--
-- Name: business_user_assignments business_user_assignments_assigned_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.business_user_assignments
    ADD CONSTRAINT business_user_assignments_assigned_user_id_fkey FOREIGN KEY (assigned_user_id) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: business_user_assignments business_user_assignments_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.business_user_assignments
    ADD CONSTRAINT business_user_assignments_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: business_user_assignments business_user_assignments_license_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.business_user_assignments
    ADD CONSTRAINT business_user_assignments_license_id_fkey FOREIGN KEY (license_id) REFERENCES public.licenses(id) ON DELETE CASCADE;


--
-- Name: business_user_assignments business_user_assignments_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.business_user_assignments
    ADD CONSTRAINT business_user_assignments_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: cash_ledger cash_ledger_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cash_ledger
    ADD CONSTRAINT cash_ledger_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: cash_ledger cash_ledger_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cash_ledger
    ADD CONSTRAINT cash_ledger_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id) ON DELETE CASCADE;


--
-- Name: cash_ledger cash_ledger_upload_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cash_ledger
    ADD CONSTRAINT cash_ledger_upload_id_fkey FOREIGN KEY (upload_id) REFERENCES public.uploads(id) ON DELETE SET NULL;


--
-- Name: client_connector_credentials client_connector_credentials_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_connector_credentials
    ADD CONSTRAINT client_connector_credentials_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: client_connector_credentials client_connector_credentials_connector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_connector_credentials
    ADD CONSTRAINT client_connector_credentials_connector_id_fkey FOREIGN KEY (connector_id) REFERENCES public.external_connectors(id) ON DELETE CASCADE;


--
-- Name: client_gstins client_gstins_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.client_gstins
    ADD CONSTRAINT client_gstins_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: clients clients_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.clients
    ADD CONSTRAINT clients_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;


--
-- Name: companies companies_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.companies
    ADD CONSTRAINT companies_group_id_fkey FOREIGN KEY (group_id) REFERENCES public.tenant_groups(id) ON DELETE SET NULL;


--
-- Name: companies companies_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.companies
    ADD CONSTRAINT companies_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE RESTRICT;


--
-- Name: compliance_period_verifications compliance_period_verifications_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_period_verifications
    ADD CONSTRAINT compliance_period_verifications_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: compliance_period_verifications compliance_period_verifications_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_period_verifications
    ADD CONSTRAINT compliance_period_verifications_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id) ON DELETE CASCADE;


--
-- Name: compliance_period_verifications compliance_period_verifications_unverified_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_period_verifications
    ADD CONSTRAINT compliance_period_verifications_unverified_by_fkey FOREIGN KEY (unverified_by) REFERENCES public.users(id);


--
-- Name: compliance_period_verifications compliance_period_verifications_verified_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_period_verifications
    ADD CONSTRAINT compliance_period_verifications_verified_by_fkey FOREIGN KEY (verified_by) REFERENCES public.users(id);


--
-- Name: compliance_settings compliance_settings_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_settings
    ADD CONSTRAINT compliance_settings_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: compliance_status_overrides compliance_status_overrides_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_status_overrides
    ADD CONSTRAINT compliance_status_overrides_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: compliance_status_overrides compliance_status_overrides_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_status_overrides
    ADD CONSTRAINT compliance_status_overrides_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id) ON DELETE CASCADE;


--
-- Name: compliance_status_overrides compliance_status_overrides_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_status_overrides
    ADD CONSTRAINT compliance_status_overrides_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id);


--
-- Name: compliance_status_overrides compliance_status_overrides_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.compliance_status_overrides
    ADD CONSTRAINT compliance_status_overrides_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id);


--
-- Name: connector_fetch_logs connector_fetch_logs_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.connector_fetch_logs
    ADD CONSTRAINT connector_fetch_logs_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: connector_fetch_logs connector_fetch_logs_connector_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.connector_fetch_logs
    ADD CONSTRAINT connector_fetch_logs_connector_id_fkey FOREIGN KEY (connector_id) REFERENCES public.external_connectors(id) ON DELETE CASCADE;


--
-- Name: cost_category_master cost_category_master_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cost_category_master
    ADD CONSTRAINT cost_category_master_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: cost_centre_master cost_centre_master_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.cost_centre_master
    ADD CONSTRAINT cost_centre_master_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: credit_ledger credit_ledger_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_ledger
    ADD CONSTRAINT credit_ledger_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: credit_ledger credit_ledger_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_ledger
    ADD CONSTRAINT credit_ledger_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id) ON DELETE CASCADE;


--
-- Name: credit_ledger credit_ledger_upload_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.credit_ledger
    ADD CONSTRAINT credit_ledger_upload_id_fkey FOREIGN KEY (upload_id) REFERENCES public.uploads(id) ON DELETE SET NULL;


--
-- Name: daily_stock_movements daily_stock_movements_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.daily_stock_movements
    ADD CONSTRAINT daily_stock_movements_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: debtor_aging_buckets debtor_aging_buckets_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_aging_buckets
    ADD CONSTRAINT debtor_aging_buckets_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: debtor_customer_followup_state debtor_customer_followup_state_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_customer_followup_state
    ADD CONSTRAINT debtor_customer_followup_state_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.debtor_customers(id) ON DELETE CASCADE;


--
-- Name: debtor_customer_followup_state debtor_customer_followup_state_last_followup_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_customer_followup_state
    ADD CONSTRAINT debtor_customer_followup_state_last_followup_category_id_fkey FOREIGN KEY (last_followup_category_id) REFERENCES public.debtor_followup_categories(id) ON DELETE SET NULL;


--
-- Name: debtor_customer_followup_state debtor_customer_followup_state_last_followup_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_customer_followup_state
    ADD CONSTRAINT debtor_customer_followup_state_last_followup_id_fkey FOREIGN KEY (last_followup_id) REFERENCES public.debtor_followup_history(id) ON DELETE SET NULL;


--
-- Name: debtor_customer_followup_state debtor_customer_followup_state_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_customer_followup_state
    ADD CONSTRAINT debtor_customer_followup_state_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: debtor_customers debtor_customers_assigned_sales_rep_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_customers
    ADD CONSTRAINT debtor_customers_assigned_sales_rep_id_fkey FOREIGN KEY (assigned_sales_rep_id) REFERENCES public.debtor_sales_reps(id) ON DELETE SET NULL;


--
-- Name: debtor_customers debtor_customers_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_customers
    ADD CONSTRAINT debtor_customers_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: debtor_exclusion_rules debtor_exclusion_rules_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_exclusion_rules
    ADD CONSTRAINT debtor_exclusion_rules_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.debtor_customers(id) ON DELETE SET NULL;


--
-- Name: debtor_exclusion_rules debtor_exclusion_rules_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_exclusion_rules
    ADD CONSTRAINT debtor_exclusion_rules_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: debtor_followup_categories debtor_followup_categories_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_followup_categories
    ADD CONSTRAINT debtor_followup_categories_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: debtor_followup_history debtor_followup_history_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_followup_history
    ADD CONSTRAINT debtor_followup_history_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: debtor_followup_history debtor_followup_history_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_followup_history
    ADD CONSTRAINT debtor_followup_history_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.debtor_customers(id) ON DELETE CASCADE;


--
-- Name: debtor_followup_history debtor_followup_history_followup_category_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_followup_history
    ADD CONSTRAINT debtor_followup_history_followup_category_id_fkey FOREIGN KEY (followup_category_id) REFERENCES public.debtor_followup_categories(id) ON DELETE SET NULL;


--
-- Name: debtor_followup_history debtor_followup_history_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_followup_history
    ADD CONSTRAINT debtor_followup_history_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: debtor_holidays debtor_holidays_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_holidays
    ADD CONSTRAINT debtor_holidays_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: debtor_sales_rep_mappings debtor_sales_rep_mappings_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_sales_rep_mappings
    ADD CONSTRAINT debtor_sales_rep_mappings_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.debtor_customers(id) ON DELETE CASCADE;


--
-- Name: debtor_sales_rep_mappings debtor_sales_rep_mappings_sales_rep_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_sales_rep_mappings
    ADD CONSTRAINT debtor_sales_rep_mappings_sales_rep_id_fkey FOREIGN KEY (sales_rep_id) REFERENCES public.debtor_sales_reps(id) ON DELETE CASCADE;


--
-- Name: debtor_sales_rep_mappings debtor_sales_rep_mappings_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_sales_rep_mappings
    ADD CONSTRAINT debtor_sales_rep_mappings_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: debtor_sales_reps debtor_sales_reps_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_sales_reps
    ADD CONSTRAINT debtor_sales_reps_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: debtor_transactions debtor_transactions_aging_bucket_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_transactions
    ADD CONSTRAINT debtor_transactions_aging_bucket_id_fkey FOREIGN KEY (aging_bucket_id) REFERENCES public.debtor_aging_buckets(id) ON DELETE SET NULL;


--
-- Name: debtor_transactions debtor_transactions_assigned_sales_rep_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_transactions
    ADD CONSTRAINT debtor_transactions_assigned_sales_rep_id_fkey FOREIGN KEY (assigned_sales_rep_id) REFERENCES public.debtor_sales_reps(id) ON DELETE SET NULL;


--
-- Name: debtor_transactions debtor_transactions_customer_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_transactions
    ADD CONSTRAINT debtor_transactions_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES public.debtor_customers(id) ON DELETE CASCADE;


--
-- Name: debtor_transactions debtor_transactions_source_upload_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_transactions
    ADD CONSTRAINT debtor_transactions_source_upload_id_fkey FOREIGN KEY (source_upload_id) REFERENCES public.debtor_upload_batches(id) ON DELETE CASCADE;


--
-- Name: debtor_transactions debtor_transactions_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_transactions
    ADD CONSTRAINT debtor_transactions_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: debtor_upload_batches debtor_upload_batches_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_upload_batches
    ADD CONSTRAINT debtor_upload_batches_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: debtor_upload_batches debtor_upload_batches_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.debtor_upload_batches
    ADD CONSTRAINT debtor_upload_batches_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: disclosure_checklists disclosure_checklists_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.disclosure_checklists
    ADD CONSTRAINT disclosure_checklists_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: disclosure_checklists disclosure_checklists_period_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.disclosure_checklists
    ADD CONSTRAINT disclosure_checklists_period_id_fkey FOREIGN KEY (period_id) REFERENCES public.financial_periods(id) ON DELETE CASCADE;


--
-- Name: disclosure_items disclosure_items_checklist_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.disclosure_items
    ADD CONSTRAINT disclosure_items_checklist_id_fkey FOREIGN KEY (checklist_id) REFERENCES public.disclosure_checklists(id) ON DELETE CASCADE;


--
-- Name: disclosure_items disclosure_items_linked_note_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.disclosure_items
    ADD CONSTRAINT disclosure_items_linked_note_id_fkey FOREIGN KEY (linked_note_id) REFERENCES public.financial_notes(id) ON DELETE SET NULL;


--
-- Name: documents documents_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.documents
    ADD CONSTRAINT documents_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: e_invoice_data e_invoice_data_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.e_invoice_data
    ADD CONSTRAINT e_invoice_data_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: e_invoice_data e_invoice_data_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.e_invoice_data
    ADD CONSTRAINT e_invoice_data_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id);


--
-- Name: e_invoice_data e_invoice_data_gstin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.e_invoice_data
    ADD CONSTRAINT e_invoice_data_gstin_id_fkey FOREIGN KEY (gstin_id) REFERENCES public.client_gstins(id);


--
-- Name: einvoice_books_tags einvoice_books_tags_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.einvoice_books_tags
    ADD CONSTRAINT einvoice_books_tags_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id);


--
-- Name: einvoice_books_tags einvoice_books_tags_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.einvoice_books_tags
    ADD CONSTRAINT einvoice_books_tags_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id);


--
-- Name: einvoice_books_tags einvoice_books_tags_tagged_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.einvoice_books_tags
    ADD CONSTRAINT einvoice_books_tags_tagged_by_fkey FOREIGN KEY (tagged_by) REFERENCES public.users(id);


--
-- Name: einvoice_books_tags einvoice_books_tags_untagged_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.einvoice_books_tags
    ADD CONSTRAINT einvoice_books_tags_untagged_by_fkey FOREIGN KEY (untagged_by) REFERENCES public.users(id);


--
-- Name: entity_books entity_books_entity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.entity_books
    ADD CONSTRAINT entity_books_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: entity_branches entity_branches_entity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.entity_branches
    ADD CONSTRAINT entity_branches_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: entity_gstins entity_gstins_book_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.entity_gstins
    ADD CONSTRAINT entity_gstins_book_id_fkey FOREIGN KEY (book_id) REFERENCES public.entity_books(id) ON DELETE SET NULL;


--
-- Name: entity_gstins entity_gstins_entity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.entity_gstins
    ADD CONSTRAINT entity_gstins_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: entity_gstins entity_gstins_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.entity_gstins
    ADD CONSTRAINT entity_gstins_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: external_connector_client_access external_connector_client_access_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_connector_client_access
    ADD CONSTRAINT external_connector_client_access_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: external_connector_client_access external_connector_client_access_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.external_connector_client_access
    ADD CONSTRAINT external_connector_client_access_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.global_users(id) ON DELETE CASCADE;


--
-- Name: financial_annexures financial_annexures_note_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.financial_annexures
    ADD CONSTRAINT financial_annexures_note_id_fkey FOREIGN KEY (note_id) REFERENCES public.financial_notes(id) ON DELETE SET NULL;


--
-- Name: financial_annexures financial_annexures_period_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.financial_annexures
    ADD CONSTRAINT financial_annexures_period_id_fkey FOREIGN KEY (period_id) REFERENCES public.financial_periods(id) ON DELETE CASCADE;


--
-- Name: financial_line_items financial_line_items_parent_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.financial_line_items
    ADD CONSTRAINT financial_line_items_parent_id_fkey FOREIGN KEY (parent_id) REFERENCES public.financial_line_items(id) ON DELETE SET NULL;


--
-- Name: financial_line_items financial_line_items_period_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.financial_line_items
    ADD CONSTRAINT financial_line_items_period_id_fkey FOREIGN KEY (period_id) REFERENCES public.financial_periods(id) ON DELETE CASCADE;


--
-- Name: financial_notes financial_notes_period_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.financial_notes
    ADD CONSTRAINT financial_notes_period_id_fkey FOREIGN KEY (period_id) REFERENCES public.financial_periods(id) ON DELETE CASCADE;


--
-- Name: financial_periods financial_periods_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.financial_periods
    ADD CONSTRAINT financial_periods_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: financial_periods financial_periods_previous_period_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.financial_periods
    ADD CONSTRAINT financial_periods_previous_period_id_fkey FOREIGN KEY (previous_period_id) REFERENCES public.financial_periods(id) ON DELETE SET NULL;


--
-- Name: financial_years financial_years_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.financial_years
    ADD CONSTRAINT financial_years_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: fixed_asset_class_master fixed_asset_class_master_entity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fixed_asset_class_master
    ADD CONSTRAINT fixed_asset_class_master_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.tracker_entities(id) ON DELETE CASCADE;


--
-- Name: fixed_asset_cost_centre_master fixed_asset_cost_centre_master_entity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fixed_asset_cost_centre_master
    ADD CONSTRAINT fixed_asset_cost_centre_master_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.tracker_entities(id) ON DELETE CASCADE;


--
-- Name: fixed_asset_group_master fixed_asset_group_master_class_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fixed_asset_group_master
    ADD CONSTRAINT fixed_asset_group_master_class_id_fkey FOREIGN KEY (class_id) REFERENCES public.fixed_asset_class_master(id) ON DELETE CASCADE;


--
-- Name: fixed_asset_group_master fixed_asset_group_master_entity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fixed_asset_group_master
    ADD CONSTRAINT fixed_asset_group_master_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.tracker_entities(id) ON DELETE CASCADE;


--
-- Name: fixed_asset_location_master fixed_asset_location_master_entity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fixed_asset_location_master
    ADD CONSTRAINT fixed_asset_location_master_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.tracker_entities(id) ON DELETE CASCADE;


--
-- Name: fixed_asset_useful_life_master fixed_asset_useful_life_master_entity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fixed_asset_useful_life_master
    ADD CONSTRAINT fixed_asset_useful_life_master_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.tracker_entities(id) ON DELETE CASCADE;


--
-- Name: fixed_asset_vendor_master fixed_asset_vendor_master_entity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fixed_asset_vendor_master
    ADD CONSTRAINT fixed_asset_vendor_master_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.tracker_entities(id) ON DELETE CASCADE;


--
-- Name: fixed_assets fixed_assets_entity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.fixed_assets
    ADD CONSTRAINT fixed_assets_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.tracker_entities(id);


--
-- Name: tracker_entities fk_tracker_entities_created_by_user; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tracker_entities
    ADD CONSTRAINT fk_tracker_entities_created_by_user FOREIGN KEY (created_by) REFERENCES public.global_users(id);


--
-- Name: tracker_entities fk_tracker_entities_license_id_workspace; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tracker_entities
    ADD CONSTRAINT fk_tracker_entities_license_id_workspace FOREIGN KEY (license_id) REFERENCES public.workspace_licenses(id);


--
-- Name: tracker_entities fk_tracker_entities_platform_company; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tracker_entities
    ADD CONSTRAINT fk_tracker_entities_platform_company FOREIGN KEY (platform_company_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: godown_master godown_master_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.godown_master
    ADD CONSTRAINT godown_master_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: group_master group_master_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.group_master
    ADD CONSTRAINT group_master_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: gst_activity_log gst_activity_log_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_activity_log
    ADD CONSTRAINT gst_activity_log_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: gst_activity_log gst_activity_log_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_activity_log
    ADD CONSTRAINT gst_activity_log_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: gst_activity_log gst_activity_log_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_activity_log
    ADD CONSTRAINT gst_activity_log_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id) ON DELETE SET NULL;


--
-- Name: gst_client_compliance_profiles gst_client_compliance_profiles_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_client_compliance_profiles
    ADD CONSTRAINT gst_client_compliance_profiles_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: gst_client_compliance_profiles gst_client_compliance_profiles_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_client_compliance_profiles
    ADD CONSTRAINT gst_client_compliance_profiles_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: gst_client_compliance_profiles gst_client_compliance_profiles_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_client_compliance_profiles
    ADD CONSTRAINT gst_client_compliance_profiles_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id);


--
-- Name: gst_filing_summary gst_filing_summary_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_filing_summary
    ADD CONSTRAINT gst_filing_summary_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: gst_filing_summary gst_filing_summary_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_filing_summary
    ADD CONSTRAINT gst_filing_summary_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: gst_filing_summary gst_filing_summary_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_filing_summary
    ADD CONSTRAINT gst_filing_summary_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id) ON DELETE CASCADE;


--
-- Name: gst_month_close_events gst_month_close_events_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_month_close_events
    ADD CONSTRAINT gst_month_close_events_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: gst_month_close_events gst_month_close_events_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_month_close_events
    ADD CONSTRAINT gst_month_close_events_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: gst_month_close_events gst_month_close_events_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_month_close_events
    ADD CONSTRAINT gst_month_close_events_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id) ON DELETE SET NULL;


--
-- Name: gst_month_close_status gst_month_close_status_approved_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_month_close_status
    ADD CONSTRAINT gst_month_close_status_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.users(id);


--
-- Name: gst_month_close_status gst_month_close_status_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_month_close_status
    ADD CONSTRAINT gst_month_close_status_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: gst_month_close_status gst_month_close_status_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_month_close_status
    ADD CONSTRAINT gst_month_close_status_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id) ON DELETE CASCADE;


--
-- Name: gst_month_close_status gst_month_close_status_frozen_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_month_close_status
    ADD CONSTRAINT gst_month_close_status_frozen_by_fkey FOREIGN KEY (frozen_by) REFERENCES public.users(id);


--
-- Name: gst_month_close_status gst_month_close_status_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_month_close_status
    ADD CONSTRAINT gst_month_close_status_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id);


--
-- Name: gst_pmt06_challans gst_pmt06_challans_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_pmt06_challans
    ADD CONSTRAINT gst_pmt06_challans_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: gst_pmt06_challans gst_pmt06_challans_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_pmt06_challans
    ADD CONSTRAINT gst_pmt06_challans_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.users(id);


--
-- Name: gst_pmt06_challans gst_pmt06_challans_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_pmt06_challans
    ADD CONSTRAINT gst_pmt06_challans_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id) ON DELETE CASCADE;


--
-- Name: gst_pmt06_challans gst_pmt06_challans_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_pmt06_challans
    ADD CONSTRAINT gst_pmt06_challans_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.users(id);


--
-- Name: gst_portal_download_files gst_portal_download_files_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gst_portal_download_files
    ADD CONSTRAINT gst_portal_download_files_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: gstr1_books_tags gstr1_books_tags_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr1_books_tags
    ADD CONSTRAINT gstr1_books_tags_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: gstr1_books_tags gstr1_books_tags_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr1_books_tags
    ADD CONSTRAINT gstr1_books_tags_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id) ON DELETE CASCADE;


--
-- Name: gstr1_books_tags gstr1_books_tags_tagged_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr1_books_tags
    ADD CONSTRAINT gstr1_books_tags_tagged_by_fkey FOREIGN KEY (tagged_by) REFERENCES public.users(id);


--
-- Name: gstr1_books_tags gstr1_books_tags_untagged_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr1_books_tags
    ADD CONSTRAINT gstr1_books_tags_untagged_by_fkey FOREIGN KEY (untagged_by) REFERENCES public.users(id);


--
-- Name: gstr1_data gstr1_data_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr1_data
    ADD CONSTRAINT gstr1_data_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: gstr1_data gstr1_data_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr1_data
    ADD CONSTRAINT gstr1_data_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id);


--
-- Name: gstr1_data gstr1_data_gstin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr1_data
    ADD CONSTRAINT gstr1_data_gstin_id_fkey FOREIGN KEY (gstin_id) REFERENCES public.client_gstins(id);


--
-- Name: gstr2b_data gstr2b_data_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr2b_data
    ADD CONSTRAINT gstr2b_data_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: gstr2b_data gstr2b_data_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr2b_data
    ADD CONSTRAINT gstr2b_data_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id);


--
-- Name: gstr2b_data gstr2b_data_gstin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr2b_data
    ADD CONSTRAINT gstr2b_data_gstin_id_fkey FOREIGN KEY (gstin_id) REFERENCES public.client_gstins(id);


--
-- Name: gstr2b_purchases_tags gstr2b_purchases_tags_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr2b_purchases_tags
    ADD CONSTRAINT gstr2b_purchases_tags_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: gstr2b_purchases_tags gstr2b_purchases_tags_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr2b_purchases_tags
    ADD CONSTRAINT gstr2b_purchases_tags_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id) ON DELETE CASCADE;


--
-- Name: gstr2b_purchases_tags gstr2b_purchases_tags_tagged_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr2b_purchases_tags
    ADD CONSTRAINT gstr2b_purchases_tags_tagged_by_fkey FOREIGN KEY (tagged_by) REFERENCES public.users(id);


--
-- Name: gstr2b_purchases_tags gstr2b_purchases_tags_untagged_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr2b_purchases_tags
    ADD CONSTRAINT gstr2b_purchases_tags_untagged_by_fkey FOREIGN KEY (untagged_by) REFERENCES public.users(id);


--
-- Name: gstr3b_data gstr3b_data_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr3b_data
    ADD CONSTRAINT gstr3b_data_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: gstr3b_data gstr3b_data_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr3b_data
    ADD CONSTRAINT gstr3b_data_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id);


--
-- Name: gstr3b_data gstr3b_data_gstin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.gstr3b_data
    ADD CONSTRAINT gstr3b_data_gstin_id_fkey FOREIGN KEY (gstin_id) REFERENCES public.client_gstins(id);


--
-- Name: ims_action_approval_requests ims_action_approval_requests_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ims_action_approval_requests
    ADD CONSTRAINT ims_action_approval_requests_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: ims_action_approval_requests ims_action_approval_requests_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ims_action_approval_requests
    ADD CONSTRAINT ims_action_approval_requests_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id) ON DELETE CASCADE;


--
-- Name: ims_action_approval_requests ims_action_approval_requests_requested_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ims_action_approval_requests
    ADD CONSTRAINT ims_action_approval_requests_requested_by_fkey FOREIGN KEY (requested_by) REFERENCES public.users(id);


--
-- Name: ims_action_approval_requests ims_action_approval_requests_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ims_action_approval_requests
    ADD CONSTRAINT ims_action_approval_requests_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.users(id);


--
-- Name: ims_action_history ims_action_history_acted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ims_action_history
    ADD CONSTRAINT ims_action_history_acted_by_fkey FOREIGN KEY (acted_by) REFERENCES public.users(id);


--
-- Name: ims_action_history ims_action_history_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ims_action_history
    ADD CONSTRAINT ims_action_history_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: ims_action_history ims_action_history_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ims_action_history
    ADD CONSTRAINT ims_action_history_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id) ON DELETE SET NULL;


--
-- Name: ims_action_history ims_action_history_gstr2b_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ims_action_history
    ADD CONSTRAINT ims_action_history_gstr2b_id_fkey FOREIGN KEY (gstr2b_id) REFERENCES public.gstr2b_data(id) ON DELETE CASCADE;


--
-- Name: ims_actions ims_actions_acted_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ims_actions
    ADD CONSTRAINT ims_actions_acted_by_fkey FOREIGN KEY (acted_by) REFERENCES public.users(id);


--
-- Name: ims_actions ims_actions_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ims_actions
    ADD CONSTRAINT ims_actions_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: ims_actions ims_actions_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ims_actions
    ADD CONSTRAINT ims_actions_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id) ON DELETE CASCADE;


--
-- Name: ims_actions ims_actions_gstr2b_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ims_actions
    ADD CONSTRAINT ims_actions_gstr2b_id_fkey FOREIGN KEY (gstr2b_id) REFERENCES public.gstr2b_data(id) ON DELETE CASCADE;


--
-- Name: kyc_contacts kyc_contacts_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kyc_contacts
    ADD CONSTRAINT kyc_contacts_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: kyc_contacts kyc_contacts_entity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kyc_contacts
    ADD CONSTRAINT kyc_contacts_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: kyc_contacts kyc_contacts_linked_party_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kyc_contacts
    ADD CONSTRAINT kyc_contacts_linked_party_id_fkey FOREIGN KEY (linked_party_id) REFERENCES public.kyc_parties(id) ON DELETE SET NULL;


--
-- Name: kyc_contacts kyc_contacts_linked_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kyc_contacts
    ADD CONSTRAINT kyc_contacts_linked_user_id_fkey FOREIGN KEY (linked_user_id) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: kyc_contacts kyc_contacts_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kyc_contacts
    ADD CONSTRAINT kyc_contacts_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: kyc_contacts kyc_contacts_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kyc_contacts
    ADD CONSTRAINT kyc_contacts_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: kyc_parties kyc_parties_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kyc_parties
    ADD CONSTRAINT kyc_parties_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: kyc_parties kyc_parties_entity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kyc_parties
    ADD CONSTRAINT kyc_parties_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: kyc_parties kyc_parties_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kyc_parties
    ADD CONSTRAINT kyc_parties_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: kyc_parties kyc_parties_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kyc_parties
    ADD CONSTRAINT kyc_parties_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: kyc_registrations kyc_registrations_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kyc_registrations
    ADD CONSTRAINT kyc_registrations_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: kyc_registrations kyc_registrations_entity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kyc_registrations
    ADD CONSTRAINT kyc_registrations_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: kyc_registrations kyc_registrations_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kyc_registrations
    ADD CONSTRAINT kyc_registrations_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: kyc_registrations kyc_registrations_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.kyc_registrations
    ADD CONSTRAINT kyc_registrations_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: ledger_master ledger_master_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.ledger_master
    ADD CONSTRAINT ledger_master_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: liability_ledger liability_ledger_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.liability_ledger
    ADD CONSTRAINT liability_ledger_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id) ON DELETE CASCADE;


--
-- Name: liability_ledger liability_ledger_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.liability_ledger
    ADD CONSTRAINT liability_ledger_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id) ON DELETE CASCADE;


--
-- Name: liability_ledger liability_ledger_upload_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.liability_ledger
    ADD CONSTRAINT liability_ledger_upload_id_fkey FOREIGN KEY (upload_id) REFERENCES public.uploads(id) ON DELETE SET NULL;


--
-- Name: license_activity_logs license_activity_logs_license_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.license_activity_logs
    ADD CONSTRAINT license_activity_logs_license_id_fkey FOREIGN KEY (license_id) REFERENCES public.licenses(id) ON DELETE CASCADE;


--
-- Name: license_allowed_access license_allowed_access_license_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.license_allowed_access
    ADD CONSTRAINT license_allowed_access_license_id_fkey FOREIGN KEY (license_id) REFERENCES public.licenses(id) ON DELETE CASCADE;


--
-- Name: license_user_links license_user_links_license_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.license_user_links
    ADD CONSTRAINT license_user_links_license_id_fkey FOREIGN KEY (license_id) REFERENCES public.licenses(id) ON DELETE CASCADE;


--
-- Name: license_user_links license_user_links_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.license_user_links
    ADD CONSTRAINT license_user_links_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.global_users(id) ON DELETE CASCADE;


--
-- Name: licenses licenses_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.licenses
    ADD CONSTRAINT licenses_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.global_users(id) ON DELETE RESTRICT;


--
-- Name: licenses licenses_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.licenses
    ADD CONSTRAINT licenses_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE RESTRICT;


--
-- Name: mapping_rules mapping_rules_template_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mapping_rules
    ADD CONSTRAINT mapping_rules_template_id_fkey FOREIGN KEY (template_id) REFERENCES public.mapping_templates(id) ON DELETE CASCADE;


--
-- Name: mapping_templates mapping_templates_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.mapping_templates
    ADD CONSTRAINT mapping_templates_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: master_admin_sessions master_admin_sessions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.master_admin_sessions
    ADD CONSTRAINT master_admin_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.global_users(id) ON DELETE CASCADE;


--
-- Name: metalco_mis_category metalco_mis_category_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_category
    ADD CONSTRAINT metalco_mis_category_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: metalco_mis_cost_centre metalco_mis_cost_centre_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_cost_centre
    ADD CONSTRAINT metalco_mis_cost_centre_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: metalco_mis_cost_centre_mapping metalco_mis_cost_centre_mapping_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_cost_centre_mapping
    ADD CONSTRAINT metalco_mis_cost_centre_mapping_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: metalco_mis_ledger metalco_mis_ledger_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_ledger
    ADD CONSTRAINT metalco_mis_ledger_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: metalco_mis_ledger_mapping metalco_mis_ledger_mapping_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_ledger_mapping
    ADD CONSTRAINT metalco_mis_ledger_mapping_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: metalco_mis_structure_item metalco_mis_structure_item_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_structure_item
    ADD CONSTRAINT metalco_mis_structure_item_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: metalco_mis_transaction metalco_mis_transaction_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_transaction
    ADD CONSTRAINT metalco_mis_transaction_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: metalco_mis_voucher_type metalco_mis_voucher_type_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_voucher_type
    ADD CONSTRAINT metalco_mis_voucher_type_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: metalco_mis_voucher_type_mapping metalco_mis_voucher_type_mapping_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.metalco_mis_voucher_type_mapping
    ADD CONSTRAINT metalco_mis_voucher_type_mapping_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: otp_codes otp_codes_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.otp_codes
    ADD CONSTRAINT otp_codes_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: payroll_employee_salary_assignments payroll_employee_salary_assignments_salary_structure_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_employee_salary_assignments
    ADD CONSTRAINT payroll_employee_salary_assignments_salary_structure_id_fkey FOREIGN KEY (salary_structure_id) REFERENCES public.payroll_salary_structures(id) ON DELETE SET NULL;


--
-- Name: payroll_monthly_processing payroll_monthly_processing_salary_structure_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_monthly_processing
    ADD CONSTRAINT payroll_monthly_processing_salary_structure_id_fkey FOREIGN KEY (salary_structure_id) REFERENCES public.payroll_salary_structures(id) ON DELETE SET NULL;


--
-- Name: payroll_payment_records payroll_payment_records_payout_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_payment_records
    ADD CONSTRAINT payroll_payment_records_payout_batch_id_fkey FOREIGN KEY (payout_batch_id) REFERENCES public.payroll_payout_batches(id) ON DELETE SET NULL;


--
-- Name: payroll_payment_records payroll_payment_records_payout_line_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_payment_records
    ADD CONSTRAINT payroll_payment_records_payout_line_id_fkey FOREIGN KEY (payout_line_id) REFERENCES public.payroll_payout_lines(id) ON DELETE SET NULL;


--
-- Name: payroll_payout_batches payroll_payout_batches_salary_advice_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_payout_batches
    ADD CONSTRAINT payroll_payout_batches_salary_advice_batch_id_fkey FOREIGN KEY (salary_advice_batch_id) REFERENCES public.payroll_salary_advice_batches(id) ON DELETE SET NULL;


--
-- Name: payroll_payout_lines payroll_payout_lines_payout_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_payout_lines
    ADD CONSTRAINT payroll_payout_lines_payout_batch_id_fkey FOREIGN KEY (payout_batch_id) REFERENCES public.payroll_payout_batches(id) ON DELETE CASCADE;


--
-- Name: payroll_payout_lines payroll_payout_lines_salary_advice_line_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_payout_lines
    ADD CONSTRAINT payroll_payout_lines_salary_advice_line_id_fkey FOREIGN KEY (salary_advice_line_id) REFERENCES public.payroll_salary_advice_lines(id) ON DELETE SET NULL;


--
-- Name: payroll_processing_audit_logs payroll_processing_audit_logs_monthly_processing_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_processing_audit_logs
    ADD CONSTRAINT payroll_processing_audit_logs_monthly_processing_id_fkey FOREIGN KEY (monthly_processing_id) REFERENCES public.payroll_monthly_processing(id) ON DELETE SET NULL;


--
-- Name: payroll_salary_advice_lines payroll_salary_advice_lines_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_salary_advice_lines
    ADD CONSTRAINT payroll_salary_advice_lines_batch_id_fkey FOREIGN KEY (batch_id) REFERENCES public.payroll_salary_advice_batches(id) ON DELETE CASCADE;


--
-- Name: payroll_salary_components payroll_salary_components_salary_structure_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_salary_components
    ADD CONSTRAINT payroll_salary_components_salary_structure_id_fkey FOREIGN KEY (salary_structure_id) REFERENCES public.payroll_salary_structures(id) ON DELETE CASCADE;


--
-- Name: payroll_salary_import_logs payroll_salary_import_logs_salary_structure_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_salary_import_logs
    ADD CONSTRAINT payroll_salary_import_logs_salary_structure_id_fkey FOREIGN KEY (salary_structure_id) REFERENCES public.payroll_salary_structures(id) ON DELETE SET NULL;


--
-- Name: payroll_salary_statutory_rules payroll_salary_statutory_rules_salary_structure_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_salary_statutory_rules
    ADD CONSTRAINT payroll_salary_statutory_rules_salary_structure_id_fkey FOREIGN KEY (salary_structure_id) REFERENCES public.payroll_salary_structures(id) ON DELETE CASCADE;


--
-- Name: payroll_ticket_comments payroll_ticket_comments_ticket_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.payroll_ticket_comments
    ADD CONSTRAINT payroll_ticket_comments_ticket_id_fkey FOREIGN KEY (ticket_id) REFERENCES public.payroll_tickets(id) ON DELETE CASCADE;


--
-- Name: period_locks period_locks_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.period_locks
    ADD CONSTRAINT period_locks_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: raw_xml_store raw_xml_store_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.raw_xml_store
    ADD CONSTRAINT raw_xml_store_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: raw_xml_store raw_xml_store_sync_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.raw_xml_store
    ADD CONSTRAINT raw_xml_store_sync_run_id_fkey FOREIGN KEY (sync_run_id) REFERENCES public.sync_runs(id) ON DELETE SET NULL;


--
-- Name: retail_mis_connector_snapshot retail_mis_connector_snapshot_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_connector_snapshot
    ADD CONSTRAINT retail_mis_connector_snapshot_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: retail_mis_cost_centre retail_mis_cost_centre_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_cost_centre
    ADD CONSTRAINT retail_mis_cost_centre_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: retail_mis_cost_centre_mapping retail_mis_cost_centre_mapping_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_cost_centre_mapping
    ADD CONSTRAINT retail_mis_cost_centre_mapping_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: retail_mis_cost_centre_mapping retail_mis_cost_centre_mapping_master_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_cost_centre_mapping
    ADD CONSTRAINT retail_mis_cost_centre_mapping_master_id_fkey FOREIGN KEY (master_id) REFERENCES public.retail_mis_master(id) ON DELETE SET NULL;


--
-- Name: retail_mis_import_audit retail_mis_import_audit_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_import_audit
    ADD CONSTRAINT retail_mis_import_audit_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: retail_mis_import_audit retail_mis_import_audit_triggered_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_import_audit
    ADD CONSTRAINT retail_mis_import_audit_triggered_by_user_id_fkey FOREIGN KEY (triggered_by_user_id) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: retail_mis_ledger retail_mis_ledger_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_ledger
    ADD CONSTRAINT retail_mis_ledger_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: retail_mis_ledger_connector_snapshot retail_mis_ledger_connector_snapshot_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_ledger_connector_snapshot
    ADD CONSTRAINT retail_mis_ledger_connector_snapshot_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: retail_mis_ledger_mapping retail_mis_ledger_mapping_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_ledger_mapping
    ADD CONSTRAINT retail_mis_ledger_mapping_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: retail_mis_master retail_mis_master_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_master
    ADD CONSTRAINT retail_mis_master_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: retail_mis_structure_item retail_mis_structure_item_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_structure_item
    ADD CONSTRAINT retail_mis_structure_item_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: retail_mis_structure_library_item retail_mis_structure_library_item_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_structure_library_item
    ADD CONSTRAINT retail_mis_structure_library_item_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: retail_mis_structure_order_audit retail_mis_structure_order_audit_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_structure_order_audit
    ADD CONSTRAINT retail_mis_structure_order_audit_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: retail_mis_structure_order_audit retail_mis_structure_order_audit_triggered_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.retail_mis_structure_order_audit
    ADD CONSTRAINT retail_mis_structure_order_audit_triggered_by_user_id_fkey FOREIGN KEY (triggered_by_user_id) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: role_permissions role_permissions_permission_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_permissions
    ADD CONSTRAINT role_permissions_permission_id_fkey FOREIGN KEY (permission_id) REFERENCES public.permissions(id) ON DELETE CASCADE;


--
-- Name: role_permissions role_permissions_role_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.role_permissions
    ADD CONSTRAINT role_permissions_role_id_fkey FOREIGN KEY (role_id) REFERENCES public.roles(id) ON DELETE CASCADE;


--
-- Name: stock_item_master stock_item_master_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_item_master
    ADD CONSTRAINT stock_item_master_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: stock_value_adjustment_allocations stock_value_adjustment_allocations_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_value_adjustment_allocations
    ADD CONSTRAINT stock_value_adjustment_allocations_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: stock_value_adjustment_allocations stock_value_adjustment_allocations_tag_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_value_adjustment_allocations
    ADD CONSTRAINT stock_value_adjustment_allocations_tag_id_fkey FOREIGN KEY (tag_id) REFERENCES public.stock_value_adjustment_tags(id) ON DELETE SET NULL;


--
-- Name: stock_value_adjustment_tags stock_value_adjustment_tags_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.stock_value_adjustment_tags
    ADD CONSTRAINT stock_value_adjustment_tags_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: sync_agent_jobs sync_agent_jobs_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_agent_jobs
    ADD CONSTRAINT sync_agent_jobs_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: sync_agent_jobs sync_agent_jobs_entity_book_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_agent_jobs
    ADD CONSTRAINT sync_agent_jobs_entity_book_id_fkey FOREIGN KEY (entity_book_id) REFERENCES public.entity_books(id) ON DELETE SET NULL;


--
-- Name: sync_agent_jobs sync_agent_jobs_requested_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_agent_jobs
    ADD CONSTRAINT sync_agent_jobs_requested_by_user_id_fkey FOREIGN KEY (requested_by_user_id) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: sync_agent_jobs sync_agent_jobs_sync_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_agent_jobs
    ADD CONSTRAINT sync_agent_jobs_sync_run_id_fkey FOREIGN KEY (sync_run_id) REFERENCES public.sync_runs(id) ON DELETE CASCADE;


--
-- Name: sync_agent_registrations sync_agent_registrations_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_agent_registrations
    ADD CONSTRAINT sync_agent_registrations_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: sync_agent_registrations sync_agent_registrations_paired_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_agent_registrations
    ADD CONSTRAINT sync_agent_registrations_paired_by_user_id_fkey FOREIGN KEY (paired_by_user_id) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: sync_agent_registrations sync_agent_registrations_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_agent_registrations
    ADD CONSTRAINT sync_agent_registrations_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE SET NULL;


--
-- Name: sync_collector_pairings sync_collector_pairings_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_collector_pairings
    ADD CONSTRAINT sync_collector_pairings_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: sync_collector_pairings sync_collector_pairings_completed_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_collector_pairings
    ADD CONSTRAINT sync_collector_pairings_completed_by_user_id_fkey FOREIGN KEY (completed_by_user_id) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: sync_collector_pairings sync_collector_pairings_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_collector_pairings
    ADD CONSTRAINT sync_collector_pairings_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE SET NULL;


--
-- Name: sync_offline_sources sync_offline_sources_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_offline_sources
    ADD CONSTRAINT sync_offline_sources_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: sync_runs sync_runs_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_runs
    ADD CONSTRAINT sync_runs_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: sync_runs sync_runs_entity_book_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_runs
    ADD CONSTRAINT sync_runs_entity_book_id_fkey FOREIGN KEY (entity_book_id) REFERENCES public.entity_books(id) ON DELETE SET NULL;


--
-- Name: sync_runs sync_runs_offline_source_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.sync_runs
    ADD CONSTRAINT sync_runs_offline_source_id_fkey FOREIGN KEY (offline_source_id) REFERENCES public.sync_offline_sources(id) ON DELETE SET NULL;


--
-- Name: tally_voucher_ledger_line_imports tally_voucher_ledger_line_imports_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tally_voucher_ledger_line_imports
    ADD CONSTRAINT tally_voucher_ledger_line_imports_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: tb_versions tb_versions_trial_balance_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tb_versions
    ADD CONSTRAINT tb_versions_trial_balance_id_fkey FOREIGN KEY (trial_balance_id) REFERENCES public.trial_balances(id) ON DELETE CASCADE;


--
-- Name: tds_applicability_master tds_applicability_master_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_applicability_master
    ADD CONSTRAINT tds_applicability_master_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: tds_applicability_master tds_applicability_master_upload_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_applicability_master
    ADD CONSTRAINT tds_applicability_master_upload_batch_id_fkey FOREIGN KEY (upload_batch_id) REFERENCES public.tds_upload_batch(id) ON DELETE CASCADE;


--
-- Name: tds_books_row tds_books_row_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_books_row
    ADD CONSTRAINT tds_books_row_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: tds_books_row tds_books_row_upload_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_books_row
    ADD CONSTRAINT tds_books_row_upload_batch_id_fkey FOREIGN KEY (upload_batch_id) REFERENCES public.tds_upload_batch(id) ON DELETE CASCADE;


--
-- Name: tds_challan tds_challan_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_challan
    ADD CONSTRAINT tds_challan_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: tds_challan tds_challan_upload_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_challan
    ADD CONSTRAINT tds_challan_upload_batch_id_fkey FOREIGN KEY (upload_batch_id) REFERENCES public.tds_upload_batch(id) ON DELETE CASCADE;


--
-- Name: tds_deductor_detail tds_deductor_detail_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_deductor_detail
    ADD CONSTRAINT tds_deductor_detail_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: tds_deductor_detail tds_deductor_detail_person_master_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_deductor_detail
    ADD CONSTRAINT tds_deductor_detail_person_master_id_fkey FOREIGN KEY (person_master_id) REFERENCES public.tds_person_master(id) ON DELETE RESTRICT;


--
-- Name: tds_form26as_row tds_form26as_row_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_form26as_row
    ADD CONSTRAINT tds_form26as_row_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: tds_form26as_row tds_form26as_row_upload_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_form26as_row
    ADD CONSTRAINT tds_form26as_row_upload_batch_id_fkey FOREIGN KEY (upload_batch_id) REFERENCES public.tds_upload_batch(id) ON DELETE CASCADE;


--
-- Name: tds_lower_deduction_certificate tds_lower_deduction_certificate_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_lower_deduction_certificate
    ADD CONSTRAINT tds_lower_deduction_certificate_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: tds_lower_deduction_certificate tds_lower_deduction_certificate_upload_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_lower_deduction_certificate
    ADD CONSTRAINT tds_lower_deduction_certificate_upload_batch_id_fkey FOREIGN KEY (upload_batch_id) REFERENCES public.tds_upload_batch(id) ON DELETE CASCADE;


--
-- Name: tds_nature_of_transaction tds_nature_of_transaction_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_nature_of_transaction
    ADD CONSTRAINT tds_nature_of_transaction_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: tds_payable_ledger tds_payable_ledger_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_payable_ledger
    ADD CONSTRAINT tds_payable_ledger_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: tds_payable_ledger tds_payable_ledger_upload_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_payable_ledger
    ADD CONSTRAINT tds_payable_ledger_upload_batch_id_fkey FOREIGN KEY (upload_batch_id) REFERENCES public.tds_upload_batch(id) ON DELETE CASCADE;


--
-- Name: tds_person_master tds_person_master_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_person_master
    ADD CONSTRAINT tds_person_master_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: tds_portal_payment_history tds_portal_payment_history_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_portal_payment_history
    ADD CONSTRAINT tds_portal_payment_history_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: tds_reconciliation_result tds_reconciliation_result_resolved_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_reconciliation_result
    ADD CONSTRAINT tds_reconciliation_result_resolved_by_id_fkey FOREIGN KEY (resolved_by_id) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: tds_reconciliation_result tds_reconciliation_result_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_reconciliation_result
    ADD CONSTRAINT tds_reconciliation_result_run_id_fkey FOREIGN KEY (run_id) REFERENCES public.tds_reconciliation_run(id) ON DELETE CASCADE;


--
-- Name: tds_reconciliation_run tds_reconciliation_run_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_reconciliation_run
    ADD CONSTRAINT tds_reconciliation_run_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: tds_reconciliation_run tds_reconciliation_run_created_by_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_reconciliation_run
    ADD CONSTRAINT tds_reconciliation_run_created_by_id_fkey FOREIGN KEY (created_by_id) REFERENCES public.global_users(id) ON DELETE RESTRICT;


--
-- Name: tds_traces_conso_row tds_traces_conso_row_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_traces_conso_row
    ADD CONSTRAINT tds_traces_conso_row_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: tds_traces_conso_row tds_traces_conso_row_upload_batch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_traces_conso_row
    ADD CONSTRAINT tds_traces_conso_row_upload_batch_id_fkey FOREIGN KEY (upload_batch_id) REFERENCES public.tds_upload_batch(id) ON DELETE CASCADE;


--
-- Name: tds_traces_conversion tds_traces_conversion_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_traces_conversion
    ADD CONSTRAINT tds_traces_conversion_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: tds_traces_conversion tds_traces_conversion_saved_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_traces_conversion
    ADD CONSTRAINT tds_traces_conversion_saved_by_user_id_fkey FOREIGN KEY (saved_by_user_id) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: tds_upload_batch tds_upload_batch_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_upload_batch
    ADD CONSTRAINT tds_upload_batch_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: tds_upload_batch tds_upload_batch_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tds_upload_batch
    ADD CONSTRAINT tds_upload_batch_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.global_users(id) ON DELETE CASCADE;


--
-- Name: team_activity_logs team_activity_logs_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_activity_logs
    ADD CONSTRAINT team_activity_logs_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: team_activity_logs team_activity_logs_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_activity_logs
    ADD CONSTRAINT team_activity_logs_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: team_activity_logs team_activity_logs_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_activity_logs
    ADD CONSTRAINT team_activity_logs_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.team_projects(id) ON DELETE SET NULL;


--
-- Name: team_activity_logs team_activity_logs_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_activity_logs
    ADD CONSTRAINT team_activity_logs_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.team_tasks(id) ON DELETE SET NULL;


--
-- Name: team_activity_logs team_activity_logs_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_activity_logs
    ADD CONSTRAINT team_activity_logs_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_activity_logs team_activity_logs_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_activity_logs
    ADD CONSTRAINT team_activity_logs_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: team_approval_audit_logs team_approval_audit_logs_approval_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_approval_audit_logs
    ADD CONSTRAINT team_approval_audit_logs_approval_id_fkey FOREIGN KEY (approval_id) REFERENCES public.team_approvals(id) ON DELETE CASCADE;


--
-- Name: team_approval_audit_logs team_approval_audit_logs_performed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_approval_audit_logs
    ADD CONSTRAINT team_approval_audit_logs_performed_by_fkey FOREIGN KEY (performed_by) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_approvals team_approvals_approver_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_approvals
    ADD CONSTRAINT team_approvals_approver_id_fkey FOREIGN KEY (approver_id) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_approvals team_approvals_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_approvals
    ADD CONSTRAINT team_approvals_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.team_clients(id) ON DELETE SET NULL;


--
-- Name: team_approvals team_approvals_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_approvals
    ADD CONSTRAINT team_approvals_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: team_approvals team_approvals_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_approvals
    ADD CONSTRAINT team_approvals_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.team_projects(id) ON DELETE SET NULL;


--
-- Name: team_approvals team_approvals_requester_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_approvals
    ADD CONSTRAINT team_approvals_requester_id_fkey FOREIGN KEY (requester_id) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_approvals team_approvals_reviewed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_approvals
    ADD CONSTRAINT team_approvals_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_approvals team_approvals_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_approvals
    ADD CONSTRAINT team_approvals_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.team_tasks(id) ON DELETE SET NULL;


--
-- Name: team_approvals team_approvals_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_approvals
    ADD CONSTRAINT team_approvals_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: team_attachments team_attachments_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_attachments
    ADD CONSTRAINT team_attachments_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: team_attachments team_attachments_uploaded_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_attachments
    ADD CONSTRAINT team_attachments_uploaded_by_fkey FOREIGN KEY (uploaded_by) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_attachments team_attachments_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_attachments
    ADD CONSTRAINT team_attachments_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: team_chat_messages team_chat_messages_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_chat_messages
    ADD CONSTRAINT team_chat_messages_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: team_chat_messages team_chat_messages_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_chat_messages
    ADD CONSTRAINT team_chat_messages_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: team_chat_messages team_chat_messages_sender_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_chat_messages
    ADD CONSTRAINT team_chat_messages_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_chat_messages team_chat_messages_thread_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_chat_messages
    ADD CONSTRAINT team_chat_messages_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES public.team_chat_threads(id) ON DELETE SET NULL;


--
-- Name: team_chat_messages team_chat_messages_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_chat_messages
    ADD CONSTRAINT team_chat_messages_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: team_chat_thread_members team_chat_thread_members_last_read_message_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_chat_thread_members
    ADD CONSTRAINT team_chat_thread_members_last_read_message_id_fkey FOREIGN KEY (last_read_message_id) REFERENCES public.team_chat_messages(id) ON DELETE SET NULL;


--
-- Name: team_chat_thread_members team_chat_thread_members_thread_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_chat_thread_members
    ADD CONSTRAINT team_chat_thread_members_thread_id_fkey FOREIGN KEY (thread_id) REFERENCES public.team_chat_threads(id) ON DELETE CASCADE;


--
-- Name: team_chat_thread_members team_chat_thread_members_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_chat_thread_members
    ADD CONSTRAINT team_chat_thread_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.global_users(id) ON DELETE CASCADE;


--
-- Name: team_chat_threads team_chat_threads_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_chat_threads
    ADD CONSTRAINT team_chat_threads_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: team_chat_threads team_chat_threads_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_chat_threads
    ADD CONSTRAINT team_chat_threads_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_chat_threads team_chat_threads_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_chat_threads
    ADD CONSTRAINT team_chat_threads_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: team_checklist_assignments team_checklist_assignments_checklist_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_checklist_assignments
    ADD CONSTRAINT team_checklist_assignments_checklist_item_id_fkey FOREIGN KEY (checklist_item_id) REFERENCES public.team_checklist_items(id) ON DELETE CASCADE;


--
-- Name: team_checklist_assignments team_checklist_assignments_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_checklist_assignments
    ADD CONSTRAINT team_checklist_assignments_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.global_users(id) ON DELETE CASCADE;


--
-- Name: team_checklist_holidays team_checklist_holidays_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_checklist_holidays
    ADD CONSTRAINT team_checklist_holidays_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.team_clients(id) ON DELETE SET NULL;


--
-- Name: team_checklist_holidays team_checklist_holidays_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_checklist_holidays
    ADD CONSTRAINT team_checklist_holidays_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: team_checklist_holidays team_checklist_holidays_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_checklist_holidays
    ADD CONSTRAINT team_checklist_holidays_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_checklist_holidays team_checklist_holidays_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_checklist_holidays
    ADD CONSTRAINT team_checklist_holidays_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: team_checklist_items team_checklist_items_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_checklist_items
    ADD CONSTRAINT team_checklist_items_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.team_clients(id) ON DELETE SET NULL;


--
-- Name: team_checklist_items team_checklist_items_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_checklist_items
    ADD CONSTRAINT team_checklist_items_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: team_checklist_items team_checklist_items_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_checklist_items
    ADD CONSTRAINT team_checklist_items_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_checklist_items team_checklist_items_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_checklist_items
    ADD CONSTRAINT team_checklist_items_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_checklist_items team_checklist_items_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_checklist_items
    ADD CONSTRAINT team_checklist_items_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: team_checklist_occurrences team_checklist_occurrences_checklist_item_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_checklist_occurrences
    ADD CONSTRAINT team_checklist_occurrences_checklist_item_id_fkey FOREIGN KEY (checklist_item_id) REFERENCES public.team_checklist_items(id) ON DELETE CASCADE;


--
-- Name: team_checklist_occurrences team_checklist_occurrences_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_checklist_occurrences
    ADD CONSTRAINT team_checklist_occurrences_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.team_clients(id) ON DELETE SET NULL;


--
-- Name: team_checklist_occurrences team_checklist_occurrences_confirmed_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_checklist_occurrences
    ADD CONSTRAINT team_checklist_occurrences_confirmed_by_fkey FOREIGN KEY (confirmed_by) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_clients team_clients_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_clients
    ADD CONSTRAINT team_clients_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: team_clients team_clients_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_clients
    ADD CONSTRAINT team_clients_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_clients team_clients_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_clients
    ADD CONSTRAINT team_clients_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_clients team_clients_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_clients
    ADD CONSTRAINT team_clients_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_clients team_clients_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_clients
    ADD CONSTRAINT team_clients_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: team_notifications team_notifications_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_notifications
    ADD CONSTRAINT team_notifications_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: team_notifications team_notifications_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_notifications
    ADD CONSTRAINT team_notifications_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: team_notifications team_notifications_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_notifications
    ADD CONSTRAINT team_notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_notifications team_notifications_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_notifications
    ADD CONSTRAINT team_notifications_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: team_project_clients team_project_clients_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_project_clients
    ADD CONSTRAINT team_project_clients_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.team_clients(id) ON DELETE CASCADE;


--
-- Name: team_project_clients team_project_clients_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_project_clients
    ADD CONSTRAINT team_project_clients_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.team_projects(id) ON DELETE CASCADE;


--
-- Name: team_project_members team_project_members_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_project_members
    ADD CONSTRAINT team_project_members_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.team_projects(id) ON DELETE CASCADE;


--
-- Name: team_project_members team_project_members_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_project_members
    ADD CONSTRAINT team_project_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.global_users(id) ON DELETE CASCADE;


--
-- Name: team_project_settings team_project_settings_approval_tagged_member_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_project_settings
    ADD CONSTRAINT team_project_settings_approval_tagged_member_id_fkey FOREIGN KEY (approval_tagged_member_id) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_project_settings team_project_settings_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_project_settings
    ADD CONSTRAINT team_project_settings_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.team_projects(id) ON DELETE CASCADE;


--
-- Name: team_projects team_projects_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_projects
    ADD CONSTRAINT team_projects_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: team_projects team_projects_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_projects
    ADD CONSTRAINT team_projects_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: team_projects team_projects_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_projects
    ADD CONSTRAINT team_projects_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_projects team_projects_owner_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_projects
    ADD CONSTRAINT team_projects_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_projects team_projects_primary_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_projects
    ADD CONSTRAINT team_projects_primary_client_id_fkey FOREIGN KEY (primary_client_id) REFERENCES public.team_clients(id) ON DELETE SET NULL;


--
-- Name: team_projects team_projects_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_projects
    ADD CONSTRAINT team_projects_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_projects team_projects_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_projects
    ADD CONSTRAINT team_projects_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: team_recurring_exceptions team_recurring_exceptions_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_recurring_exceptions
    ADD CONSTRAINT team_recurring_exceptions_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_recurring_exceptions team_recurring_exceptions_series_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_recurring_exceptions
    ADD CONSTRAINT team_recurring_exceptions_series_id_fkey FOREIGN KEY (series_id) REFERENCES public.team_recurring_series(id) ON DELETE CASCADE;


--
-- Name: team_recurring_series team_recurring_series_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_recurring_series
    ADD CONSTRAINT team_recurring_series_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.team_clients(id) ON DELETE SET NULL;


--
-- Name: team_recurring_series team_recurring_series_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_recurring_series
    ADD CONSTRAINT team_recurring_series_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: team_recurring_series team_recurring_series_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_recurring_series
    ADD CONSTRAINT team_recurring_series_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_recurring_series team_recurring_series_default_assignee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_recurring_series
    ADD CONSTRAINT team_recurring_series_default_assignee_id_fkey FOREIGN KEY (default_assignee_id) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_recurring_series team_recurring_series_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_recurring_series
    ADD CONSTRAINT team_recurring_series_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.team_projects(id) ON DELETE SET NULL;


--
-- Name: team_recurring_series team_recurring_series_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_recurring_series
    ADD CONSTRAINT team_recurring_series_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_recurring_series team_recurring_series_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_recurring_series
    ADD CONSTRAINT team_recurring_series_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: team_saved_views team_saved_views_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_saved_views
    ADD CONSTRAINT team_saved_views_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: team_saved_views team_saved_views_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_saved_views
    ADD CONSTRAINT team_saved_views_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: team_saved_views team_saved_views_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_saved_views
    ADD CONSTRAINT team_saved_views_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_saved_views team_saved_views_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_saved_views
    ADD CONSTRAINT team_saved_views_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: team_share_links team_share_links_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_share_links
    ADD CONSTRAINT team_share_links_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: team_share_links team_share_links_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_share_links
    ADD CONSTRAINT team_share_links_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: team_share_links team_share_links_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_share_links
    ADD CONSTRAINT team_share_links_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: team_task_collaborators team_task_collaborators_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_task_collaborators
    ADD CONSTRAINT team_task_collaborators_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.team_tasks(id) ON DELETE CASCADE;


--
-- Name: team_task_collaborators team_task_collaborators_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_task_collaborators
    ADD CONSTRAINT team_task_collaborators_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.global_users(id) ON DELETE CASCADE;


--
-- Name: team_task_project_links team_task_project_links_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_task_project_links
    ADD CONSTRAINT team_task_project_links_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.team_projects(id) ON DELETE CASCADE;


--
-- Name: team_task_project_links team_task_project_links_task_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_task_project_links
    ADD CONSTRAINT team_task_project_links_task_id_fkey FOREIGN KEY (task_id) REFERENCES public.team_tasks(id) ON DELETE CASCADE;


--
-- Name: team_tasks team_tasks_assignee_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_tasks
    ADD CONSTRAINT team_tasks_assignee_id_fkey FOREIGN KEY (assignee_id) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_tasks team_tasks_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_tasks
    ADD CONSTRAINT team_tasks_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: team_tasks team_tasks_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_tasks
    ADD CONSTRAINT team_tasks_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: team_tasks team_tasks_created_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_tasks
    ADD CONSTRAINT team_tasks_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_tasks team_tasks_project_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_tasks
    ADD CONSTRAINT team_tasks_project_id_fkey FOREIGN KEY (project_id) REFERENCES public.team_projects(id) ON DELETE SET NULL;


--
-- Name: team_tasks team_tasks_updated_by_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_tasks
    ADD CONSTRAINT team_tasks_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: team_tasks team_tasks_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.team_tasks
    ADD CONSTRAINT team_tasks_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: tenant_groups tenant_groups_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tenant_groups
    ADD CONSTRAINT tenant_groups_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: trace_downloads trace_downloads_request_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trace_downloads
    ADD CONSTRAINT trace_downloads_request_id_fkey FOREIGN KEY (request_id) REFERENCES public.trace_download_requests(id) ON DELETE SET NULL;


--
-- Name: traces_fetched_data traces_fetched_data_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.traces_fetched_data
    ADD CONSTRAINT traces_fetched_data_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: traces_fetched_data traces_fetched_data_connector_credential_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.traces_fetched_data
    ADD CONSTRAINT traces_fetched_data_connector_credential_id_fkey FOREIGN KEY (connector_credential_id) REFERENCES public.client_connector_credentials(id) ON DELETE CASCADE;


--
-- Name: traces_fetched_data traces_fetched_data_fetched_by_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.traces_fetched_data
    ADD CONSTRAINT traces_fetched_data_fetched_by_user_id_fkey FOREIGN KEY (fetched_by_user_id) REFERENCES public.global_users(id) ON DELETE SET NULL;


--
-- Name: tracker_module_records tracker_module_records_entity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tracker_module_records
    ADD CONSTRAINT tracker_module_records_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.tracker_entities(id);


--
-- Name: tracker_rents tracker_rents_entity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tracker_rents
    ADD CONSTRAINT tracker_rents_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.tracker_entities(id);


--
-- Name: tracker_upload_batches tracker_upload_batches_entity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.tracker_upload_batches
    ADD CONSTRAINT tracker_upload_batches_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.tracker_entities(id);


--
-- Name: trial_balance_lines trial_balance_lines_ledger_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trial_balance_lines
    ADD CONSTRAINT trial_balance_lines_ledger_id_fkey FOREIGN KEY (ledger_id) REFERENCES public.ledger_master(id) ON DELETE SET NULL;


--
-- Name: trial_balance_lines trial_balance_lines_trial_balance_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trial_balance_lines
    ADD CONSTRAINT trial_balance_lines_trial_balance_id_fkey FOREIGN KEY (trial_balance_id) REFERENCES public.trial_balances(id) ON DELETE CASCADE;


--
-- Name: trial_balances trial_balances_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trial_balances
    ADD CONSTRAINT trial_balances_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: trial_balances trial_balances_period_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.trial_balances
    ADD CONSTRAINT trial_balances_period_id_fkey FOREIGN KEY (period_id) REFERENCES public.financial_periods(id) ON DELETE CASCADE;


--
-- Name: unit_master unit_master_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.unit_master
    ADD CONSTRAINT unit_master_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: upload_validations upload_validations_upload_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.upload_validations
    ADD CONSTRAINT upload_validations_upload_id_fkey FOREIGN KEY (upload_id) REFERENCES public.uploads(id) ON DELETE CASCADE;


--
-- Name: uploads uploads_client_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.uploads
    ADD CONSTRAINT uploads_client_id_fkey FOREIGN KEY (client_id) REFERENCES public.clients(id);


--
-- Name: uploads uploads_financial_year_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.uploads
    ADD CONSTRAINT uploads_financial_year_id_fkey FOREIGN KEY (financial_year_id) REFERENCES public.financial_years(id);


--
-- Name: uploads uploads_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.uploads
    ADD CONSTRAINT uploads_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id);


--
-- Name: user_allowed_access user_allowed_access_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_allowed_access
    ADD CONSTRAINT user_allowed_access_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.global_users(id) ON DELETE CASCADE;


--
-- Name: user_allowed_features user_allowed_features_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_allowed_features
    ADD CONSTRAINT user_allowed_features_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.global_users(id) ON DELETE CASCADE;


--
-- Name: user_permissions user_permissions_permission_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_permissions
    ADD CONSTRAINT user_permissions_permission_id_fkey FOREIGN KEY (permission_id) REFERENCES public.permissions(id) ON DELETE CASCADE;


--
-- Name: user_permissions user_permissions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_permissions
    ADD CONSTRAINT user_permissions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.global_users(id) ON DELETE CASCADE;


--
-- Name: user_roles user_roles_role_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_role_id_fkey FOREIGN KEY (role_id) REFERENCES public.roles(id) ON DELETE CASCADE;


--
-- Name: user_roles user_roles_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_roles
    ADD CONSTRAINT user_roles_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.global_users(id) ON DELETE CASCADE;


--
-- Name: user_sessions user_sessions_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.user_sessions
    ADD CONSTRAINT user_sessions_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.global_users(id) ON DELETE CASCADE;


--
-- Name: voucher_cost_allocations voucher_cost_allocations_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_cost_allocations
    ADD CONSTRAINT voucher_cost_allocations_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: voucher_cost_allocations voucher_cost_allocations_voucher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_cost_allocations
    ADD CONSTRAINT voucher_cost_allocations_voucher_id_fkey FOREIGN KEY (voucher_id) REFERENCES public.voucher_header(id) ON DELETE CASCADE;


--
-- Name: voucher_cost_allocations voucher_cost_allocations_voucher_ledger_line_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_cost_allocations
    ADD CONSTRAINT voucher_cost_allocations_voucher_ledger_line_id_fkey FOREIGN KEY (voucher_ledger_line_id) REFERENCES public.voucher_ledger_lines(id) ON DELETE CASCADE;


--
-- Name: voucher_header voucher_header_branch_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_header
    ADD CONSTRAINT voucher_header_branch_id_fkey FOREIGN KEY (branch_id) REFERENCES public.entity_branches(id) ON DELETE SET NULL;


--
-- Name: voucher_header voucher_header_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_header
    ADD CONSTRAINT voucher_header_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: voucher_header voucher_header_entity_book_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_header
    ADD CONSTRAINT voucher_header_entity_book_id_fkey FOREIGN KEY (entity_book_id) REFERENCES public.entity_books(id) ON DELETE SET NULL;


--
-- Name: voucher_header voucher_header_entity_gstin_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_header
    ADD CONSTRAINT voucher_header_entity_gstin_id_fkey FOREIGN KEY (entity_gstin_id) REFERENCES public.entity_gstins(id) ON DELETE SET NULL;


--
-- Name: voucher_header voucher_header_entity_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_header
    ADD CONSTRAINT voucher_header_entity_id_fkey FOREIGN KEY (entity_id) REFERENCES public.companies(id) ON DELETE SET NULL;


--
-- Name: voucher_header voucher_header_group_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_header
    ADD CONSTRAINT voucher_header_group_id_fkey FOREIGN KEY (group_id) REFERENCES public.tenant_groups(id) ON DELETE SET NULL;


--
-- Name: voucher_header voucher_header_raw_xml_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_header
    ADD CONSTRAINT voucher_header_raw_xml_id_fkey FOREIGN KEY (raw_xml_id) REFERENCES public.raw_xml_store(id) ON DELETE SET NULL;


--
-- Name: voucher_header voucher_header_sync_run_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_header
    ADD CONSTRAINT voucher_header_sync_run_id_fkey FOREIGN KEY (sync_run_id) REFERENCES public.sync_runs(id) ON DELETE SET NULL;


--
-- Name: voucher_inventory_lines voucher_inventory_lines_voucher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_inventory_lines
    ADD CONSTRAINT voucher_inventory_lines_voucher_id_fkey FOREIGN KEY (voucher_id) REFERENCES public.voucher_header(id) ON DELETE CASCADE;


--
-- Name: voucher_ledger_lines voucher_ledger_lines_voucher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_ledger_lines
    ADD CONSTRAINT voucher_ledger_lines_voucher_id_fkey FOREIGN KEY (voucher_id) REFERENCES public.voucher_header(id) ON DELETE CASCADE;


--
-- Name: voucher_tax_lines voucher_tax_lines_voucher_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_tax_lines
    ADD CONSTRAINT voucher_tax_lines_voucher_id_fkey FOREIGN KEY (voucher_id) REFERENCES public.voucher_header(id) ON DELETE CASCADE;


--
-- Name: voucher_type_master voucher_type_master_company_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.voucher_type_master
    ADD CONSTRAINT voucher_type_master_company_id_fkey FOREIGN KEY (company_id) REFERENCES public.companies(id) ON DELETE CASCADE;


--
-- Name: workspace_members workspace_members_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_members
    ADD CONSTRAINT workspace_members_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- Name: workspace_members workspace_members_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_members
    ADD CONSTRAINT workspace_members_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspaces(id) ON DELETE CASCADE;


--
-- Name: workspace_user_access workspace_user_access_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_user_access
    ADD CONSTRAINT workspace_user_access_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.global_users(id) ON DELETE CASCADE;


--
-- Name: workspace_user_access workspace_user_access_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_user_access
    ADD CONSTRAINT workspace_user_access_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: workspace_user_links workspace_user_links_user_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_user_links
    ADD CONSTRAINT workspace_user_links_user_id_fkey FOREIGN KEY (user_id) REFERENCES public.global_users(id) ON DELETE CASCADE;


--
-- Name: workspace_user_links workspace_user_links_workspace_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspace_user_links
    ADD CONSTRAINT workspace_user_links_workspace_id_fkey FOREIGN KEY (workspace_id) REFERENCES public.workspace_licenses(id) ON DELETE CASCADE;


--
-- Name: workspaces workspaces_owner_id_fkey; Type: FK CONSTRAINT; Schema: public; Owner: -
--

ALTER TABLE ONLY public.workspaces
    ADD CONSTRAINT workspaces_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.users(id) ON DELETE CASCADE;


--
-- PostgreSQL database dump complete
--



