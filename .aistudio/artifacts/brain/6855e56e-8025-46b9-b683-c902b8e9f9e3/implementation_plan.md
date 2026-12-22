# AIC RAISE — Centralized Oracle Cloud Database & Admin Excel Export Suite

This upgrade transitions the AIC RAISE Facility Booking platform from per-browser local storage to centralized Oracle Cloud Database persistence accessed exclusively through authenticated backend APIs, while adding a role-restricted **Export Reports** suite on the Admin Dashboard and Reports page to generate seven formatted Excel (`.xlsx`) workbooks from live database records.

## User Review & Critical Decisions

> [!IMPORTANT]
> All architectural preferences below were confirmed during clarification and govern this upgrade. No existing Oracle credentials are assumed to exist yet; database secrets will be supplied strictly through environment variables when you are ready to connect.

- **Confirmed Decision 1 — Oracle Connectivity**: Connect from Node backend routes using `oracledb` in pure JavaScript Thin Mode supporting both one-way TLS connection strings and Mutual TLS (mTLS) PEM wallets, requiring zero Oracle Instant Client binaries on serverless or Node runtimes.
- **Confirmed Decision 2 — Environment Isolation**: Keep **Testing** and **Deployment** modes completely isolated inside Oracle Database via explicit environment partitioning (`TESTING` vs `DEPLOYMENT`) with independent seeded demo records.
- **Confirmed Decision 3 — Pre-Configuration Fallback**: Keep the existing browser preview fallback gracefully active whenever Oracle environment variables are absent, switching automatically to centralized Oracle persistence as soon as server database credentials are configured.
- **Confirmed Decision 4 — Admin Export Entry Points**: Add a dedicated **Export Reports** section directly on the Admin Dashboard alongside the full Reports workspace, featuring **Last 7 Days**, **Last 30 Days**, and **Custom Date Range** filters for all seven downloadable `.xlsx` workbooks.

---

## 1. Overview & Core Concept

- **What It Does**:
  1. **Phase 1 (Centralized Oracle Persistence)**: Moves tenant registrations, company profiles, email verification status, facility definitions, bookings, cancellation requests, admin approvals, notification/email logs, audit trails, and hashed OTP verification records into Oracle Cloud Database behind secure server APIs.
  2. **Phase 2 (Admin Excel Export Suite)**: Equips authorized administrators to download seven structured, readable `.xlsx` business and security audit reports generated from real Oracle records, filtered by date presets or custom date ranges, with zero exposure of sensitive credentials.
- **Target Audience & Context**:
  - **Administrators & Facility Coordinators** reviewing startup onboarding requests, managing booking approvals/cancellations, monitoring OTP security events, and sharing management reports.
  - **Incubatee & Startup Tenants** registering company accounts, verifying email addresses via OTP, reserving spaces, tracking live session countdowns, and requesting cancellations across devices.
- **Key Value**: Eliminates single-browser data silos, enforces server-side security and role-based access control (RBAC) across every state transition, and turns operational database records into one-click executive Excel workbooks without breaking existing countdowns, QR tickets, Sentri AI, or Google Drive/Sheets workflows.

---

## 2. User Experience & Visual Design

### Key User Flows

1. **Tenant Onboarding, OTP Verification & Cross-Device Access**:
   - Startups register via the **Create Tenant Account** flow with company type, contact details, and password.
   - The backend stores the tenant registration request as `Pending Approval` in Oracle along with a `scrypt`-salted password hash and persists a hashed OTP verification record (never plaintext digits) with expiry and attempt tracking.
   - Once approved by an administrator, the tenant signs in from any browser or device, receiving an HMAC-signed Bearer session token backed by centralized Oracle booking and notification records.
2. **Admin Export Reports Workflow (Dashboard + Reports Page)**:
   - On the **Admin Dashboard** (and mirrored in the **Reports** view), administrators see a dedicated **Export Reports** section preserving the existing AIC RAISE layout.
   - At the top of the section sits a unified date filter toolbar offering quick segmented presets (**All Dates**, **Last 7 Days**, **Last 30 Days**, **Custom Date Range**) plus `From` and `To` date inputs.
   - Below the filter bar, each of the seven Excel reports renders as an actionable flat card showing report title, one-line scope summary, live record count for the active date range, and a single-line **Export .xlsx** action button:
     1. **All Tenant Details**
     2. **Verified Tenants**
     3. **Pending Tenant Registrations**
     4. **Booking History**
     5. **Cancellation Requests**
     6. **OTP Verification Audit Report**
     7. **Complete Business Report** (multi-sheet consolidated executive workbook)
   - Clicking **Export .xlsx** triggers an authenticated server request, validates the admin role, builds the formatted `.xlsx` workbook, downloads the `.xlsx` file, records an audit log entry (`REPORT_EXPORT`), and displays clear completion feedback.

### Visual Identity & Theme

- **Aesthetic Direction**: Structured enterprise governance — preserving AIC RAISE's crisp institutional clarity with single-elevation surfaces, clean tabular alignment, and zero visual clutter.
- **Color Palette & Mood**: Preserves the existing light and dark Tailwind CSS tokens (`--background`, slate structural surfaces, neutral `1px` borders, crisp white / dark slate `#0F172A` canvases) paired with AIC RAISE brand accents concentrated strictly on primary download CTAs and active segmented filter buttons. Critical states (Pending, Verified, Rejected, Expired) always pair color with explicit text labels.
- **Typography & Hierarchy**: Continues the configured font pairing (`Plus Jakarta Sans` headings/display, `DM Sans` body prose, `JetBrains Mono` with `tabular-nums` for dates, IDs, counts, and timestamps).
- **Component Styling & Layout**: Single-elevation bordered panels (`1px` subtle border, no nested card-within-card stacks, no decorative pulsing dots or thick accent stripes), single-line `whitespace-nowrap` action buttons, and clean compact summary tables where appropriate.
- **Interactive Feedback & States**:
  - *Loading*: Per-button downloading spinner state preventing duplicate requests while `.xlsx` generation completes.
  - *Empty / Zero-Match*: Informative message when a custom date range yields zero matching rows, while still allowing header-only structured export if desired or guiding filter adjustment.
  - *Error Recovery*: Inline recoverable alerts if a session expires, an unauthorized role attempts export, or Oracle is temporarily unreachable.

---

## 3. Key Product Decisions & Trade-Offs

- **Decision 1: `oracledb` Thin Mode (TLS & mTLS Wallet) Over Thick Mode or ORDS**
  - *Chosen Approach*: Pure JavaScript `oracledb` Thin Mode supporting standard TLS connection strings and optional base64/PEM mTLS wallet configuration.
  - *Why*: Eliminates native Oracle Instant Client binaries, making deployment reliable on both Node servers and Vercel serverless functions while supporting strict Autonomous Database mTLS security.
  - *Alternatives Considered*: Oracle Thick Mode (incompatible with compact serverless bundles) and ORDS REST APIs (adds extra REST mapping overhead on Oracle Cloud).

- **Decision 2: Isolated `TESTING` and `DEPLOYMENT` Datasets Inside Oracle**
  - *Chosen Approach*: Partition every persisted business table by an environment scope key (`ENV_MODE`), cleanly separating seeded `TESTING` sandbox records from `DEPLOYMENT` production data while allowing administrators to switch or inspect each workspace safely.
  - *Why*: Prevents test bookings, trial registrations, or demo resets from ever contaminating live facility operations.
  - *Alternatives Considered*: Single shared table set (risks mixing test and live client bookings).

- **Decision 3: Graceful Local Preview Fallback Before Oracle Secrets Are Set**
  - *Chosen Approach*: A runtime storage selector checks whether Oracle environment variables are configured on the server. When unconfigured, existing local browser preview storage remains operational while displaying clear administrative guidance that Oracle Cloud storage is awaiting environment configuration.
  - *Why*: Guarantees zero regressions during UI iteration, local previews, or staging before Oracle credentials are supplied.
  - *Alternatives Considered*: Hard-blocking the app on startup without database credentials (would break immediate previews).

- **Decision 4: Server-Generated `.xlsx` Workbooks for All Seven Reports**
  - *Chosen Approach*: Generate the seven `.xlsx` files on the backend directly from queried Oracle database rows (applying column headers, column widths, number/date formatting, and strict field allowlists), then stream the `.xlsx` binary back to the authenticated admin client—while retaining existing CSV export, QR tickets, and optional Google Drive backup workflows.
  - *Why*: Ensures sensitive fields (password hashes, OTP hashes, internal tokens) never leave the server and guarantees uniform formatting across browsers.
  - *Alternatives Considered*: Sending raw database dumps to the browser for client-side filtering (unnecessarily exposes full datasets to client memory).

---

## 4. Technical Architecture & Data Strategy *(Technical Reference)*

### Architecture & Component Diagram

```text
┌────────────────────────────────────────────────────────────────────────────┐
│                        AIC RAISE React Client (SPA)                        │
│                                                                            │
│  ┌──────────────────────┐  ┌──────────────────────┐  ┌──────────────────┐  │
│  │ Tenant Portal        │  │ Admin Dashboard      │  │ Existing Modules │  │
│  │ • Registration & OTP │  │ • Export Reports Card│  │ • Sentri AI      │  │
│  │ • Booking Countdown  │  │ • Date Presets Bar   │  │ • QR Tickets     │  │
│  │ • Cancel Requests    │  │ • Approvals & Audits │  │ • Drive / Sheets │  │
│  └──────────┬───────────┘  └──────────┬───────────┘  └────────┬─────────┘  │
└─────────────┼─────────────────────────┼───────────────────────┼────────────┘
              │ Signed Bearer Token + HTTPS JSON / Binary Stream│
              ▼                         ▼                       ▼
┌────────────────────────────────────────────────────────────────────────────┐
│              Backend API Layer (Express Server & Vercel Routes)            │
│                                                                            │
│  ┌────────────────────┐  ┌──────────────────────┐  ┌────────────────────┐  │
│  │ Auth & RBAC Guard  │  │ Domain Data APIs     │  │ Report Export API  │  │
│  │ • Bearer Verify    │  │ • Registrations/Auth │  │ • 7 Report Builders│  │
│  │ • Admin/Tenant Role│  │ • Bookings & Cancels │  │ • Date Filtering   │  │
│  │ • Password & OTP   │  │ • OTP & Notify Logs  │  │ • Audit Logging    │  │
│  └──────────┬─────────┘  └──────────┬───────────┘  └──────────┬─────────┘  │
│             └───────────────────────┼─────────────────────────┘            │
│                                     ▼                                      │
│                    ┌────────────────────────────────┐                      │
│                    │ Storage Adapter & Pool Manager │                      │
│                    └──────┬───────────────────┬─────┘                      │
└───────────────────────────┼───────────────────┼────────────────────────────┘
                            │                   │
       (Oracle Env Present) ▼                   ▼ (Env Absent: Preview Fallback)
┌──────────────────────────────────┐   ┌─────────────────────────────────────┐
│       Oracle Cloud Database      │   │     Local Storage Fallback Mode     │
│ • Partitioned: TESTING/DEPLOYMENT│   │ • Zero-downtime preview continuity  │
│ • TLS / mTLS PEM Wallet Pool     │   │ • Existing demo seed preserved      │
└──────────────────────────────────┘   └─────────────────────────────────────┘
```

### Oracle Data Model & State

All operational entities share an `ENV_MODE` discriminator (`TESTING` or `DEPLOYMENT`) and use parameterized SQL bind variables (`:param`) across every query:

- **Tenants & Registration Requests**: Company/startup name, normalized email, contact person, company type, terms consent timestamp, account approval status (`Pending Approval`, `Approved`, `Rejected`, `Suspended`), email verification status, `scrypt` password hash, reviewer admin ID, decision reason, and timestamps.
- **OTP Verification Records**: Request ID, target email, purpose (`REGISTRATION`, `EMAIL_VERIFICATION`, `PASSWORD_RESET`), **HMAC-SHA256 hashed OTP value** (plaintext OTP is never stored), expiry timestamp, verification status (`PENDING`, `VERIFIED`, `EXPIRED`, `FAILED`), attempt counter, and verification timestamp.
- **Facilities**: Facility ID, name, space type, capacity, amenities, hourly rules, and active/maintenance status.
- **Bookings**: Booking ID, facility reference, tenant reference, company snapshot, booking date, start/end slot timestamps, purpose, booking status (`CONFIRMED`, `CANCELLED`), and creation metadata.
- **Cancellation Requests**: Request ID, linked booking ID, tenant ID, reason, request status (`Pending Approval`, `Approved`, `Rejected`), reviewed admin ID, admin note, and decision timestamps. Rejected requests keep the linked booking `CONFIRMED`.
- **Notification & Email Logs**: Notification ID, recipient email/tenant ID, event type, delivery provider (`Resend` / `SMTP`), status, subject summary, and timestamp (never logging OTP digits or private links).
- **Admin Audit Logs**: Log ID, actor email/role, action category (including `REPORT_EXPORT`, `TENANT_APPROVAL`, `CANCELLATION_DECISION`, `OTP_AUDIT`), target entity ID, non-sensitive summary details, and timestamp.

### The Seven Excel (`.xlsx`) Reports Specification

Every exported report applies bold freeze-pane column headers, auto-sized readable column widths, consistent ISO/local readable timestamps, and explicit column allowlists guaranteeing **passwords, password hashes, raw OTP codes, OTP hashes, API keys, wallet secrets, and session tokens are never exported**:

1. **All Tenant Details**: Company ID, Company Name, Official Email, Contact Person, Company Type, Approval Status, Email Verified (`Yes`/`No`), Registration Date, Approved/Reviewed Date.
2. **Verified Tenants**: Filtered to approved & email-verified tenants with company profile, verification timestamp, and active booking totals.
3. **Pending Tenant Registrations**: Pending approval queue with submission date, contact details, email verification status, and waiting duration (supports date range filtering).
4. **Booking History**: Booking ID, Company Name, Contact Email, Space/Facility, Booking Date, Start Time, End Time, Booking Status, Cancellation Status, Created At (filtered by booking date range).
5. **Cancellation Requests**: Request ID, Booking ID, Company Name, Facility, Booking Slot, Cancellation Reason, Request Status, Reviewed By, Reviewed At, Admin Remarks (filtered by request date range).
6. **OTP Verification Audit Report**: Audit ID, Masked/Target Email, Purpose, Verification Status (`PENDING` / `VERIFIED` / `EXPIRED` / `FAILED`), Attempt Count, Issued At, Expires At, Verified At (strictly omitting raw or hashed OTP values; restricted strictly to authenticated Admins).
7. **Complete Business Report**: Multi-tab consolidated `.xlsx` workbook combining KPI Summary, Verified & Pending Tenants, Bookings, Cancellation Requests, Notification Delivery Summary, and Admin Audit Log within the selected date window.

### Interactive Component & State Mapping

- **Unified Date Filter Toolbar**: Selecting **Last 7 Days** or **Last 30 Days** calculates inclusive `startDate` / `endDate` bounds immediately; switching to **Custom Date Range** unlocks manual date inputs with validation (`startDate <= endDate`).
- **Dashboard & Reports Export Actions**: Clicking any report card calls the authenticated export endpoint with `{ reportType, envMode, startDate, endDate }`. The UI displays an active download state, saves the returned `.xlsx` stream via browser blob download, and refreshes the recent audit feed so the `REPORT_EXPORT` record is visible right away.
- **Database Synced Mutations**: Tenant signup, OTP generation/verification, admin registration approvals, bookings, and cancellation requests execute optimistic loading locks on buttons, call backend APIs that commit Oracle transactions, and re-fetch updated views without page reloads.

### Security, RBAC & Operational Safeguards

- **Credential & Environment Isolation**: Oracle connection settings (user, password, TLS connection string, optional mTLS wallet PEM/password), HMAC signing secret, and email keys are read strictly from server-side environment variables with clean placeholders in `.env.example`—never exposed in frontend bundles or client JavaScript.
- **Role-Based Access Control (RBAC)**: Every database mutation and report export verifies a valid signed Bearer session server-side; tenant sessions are scoped strictly to their own company's bookings, notifications, and cancellation requests, while all seven Excel exports and approval queues require an authenticated Administrator role.
- **Cryptographic Protection & Data Hygiene**: Passwords use salted `scrypt` hashing; OTP verification rows store only keyed hashes with strict expiration windows and attempt limits; SQL statements use Oracle bind variables (`:1`, `:2`, named binds) rather than string concatenation; and every Excel download appends a tamper-evident admin export record to the audit log.
- **Preserved Integrations & Deployment Readiness**: Retains full compatibility with Sentri AI, existing countdown dashboards, QR ticket exports, Google Workspace Drive/Sheets sync, Vercel serverless function limits (using consolidated route dispatchers), and Node `tsx`/Express execution.
