<div align="center">

# WhatsApp Community Membership Registration & Verification Portal

**A modern, responsive, bilingual (English 🇬🇧 & বাংলা 🇧🇩), dual-theme (Light & Dark) community membership registration and admin verification system.**

[![Platform](https://img.shields.io/badge/Platform-Google%20Apps%20Script-4285F4?style=flat-square&logo=google&logoColor=white)](https://script.google.com/)
[![Database](https://img.shields.io/badge/Database-Google%20Sheets-34A853?style=flat-square&logo=googlesheets&logoColor=white)](https://sheets.google.com/)
[![Storage](https://img.shields.io/badge/Storage-Google%20Drive%20(Private)-FFBA00?style=flat-square&logo=googledrive&logoColor=black)](https://drive.google.com/)
[![Languages](https://img.shields.io/badge/Languages-English%20%7C%20%E0%A6%AC%E0%A6%BE%E0%A6%82%E0%A6%B2%E0%A6%BE-059669?style=flat-square)](#)
[![Theme](https://img.shields.io/badge/Theme-Light%20%26%20Dark-0F172A?style=flat-square)](#)

**Developed & Managed by SOJIB ROY**

</div>

---

## Overview

This project is a full-stack **Google Apps Script Web App** designed to replace basic forms with an enterprise-grade community membership registration and verification portal. Applicants get a guided multi-step experience with live validation and status tracking, while administrators get a secure, authenticated dashboard to review applications and private verification documents.

## Key Features

- **Modern Multi-Step UI/UX**: Responsive layout for Mobile, Tablet, and Desktop with live completion progress indicator and smooth step transitions.
- **Full Bilingual Support (`English 🇬🇧` / `বাংলা 🇧🇩`)**: Every label, dropdown option, placeholder, validation error, privacy policy, and admin screen updates dynamically.
- **Light & Dark Themes**: Complete theme adaptation across inputs, dropdowns, modals, tables, and cards with `localStorage` persistence.
- **Comprehensive 6-Section Registration**:
  - **Section A**: Personal Information (with live Bangladesh `+880` & international E.164 WhatsApp validation + duplicate prevention)
  - **Section B**: Address Information (with *Same as Present Address* sync)
  - **Section C**: Dynamic Educational Background (add/remove multiple qualifications from SSC to PhD)
  - **Section D**: Professional Information
  - **Section E**: Secure Document Verification (Profile Photo, NID/Passport, Educational Certificate, Student/Professional ID — JPG/JPEG/PNG/PDF with size & magic-byte validation)
  - **Section F & Consent**: Motivation, interactive interest tags, referral, mandatory consent checkbox, and Privacy Policy & Data Deletion modal
- **Public Status Lookup**: Applicants can verify their application status (`Pending` / `Approved` / `Rejected`) using their Registration ID (`WCM-YYYY-XXXXXX`) + registered WhatsApp number.
- **Authenticated Admin Dashboard**:
  - Salted SHA-256 server-side authentication with 5-attempt brute-force lockout and `CacheService` session tokens (zero credentials in frontend code)
  - KPI summary cards, instant search, and filters by Education Level, Professional Status, and Approval Status
  - Secure in-app document previewer via authenticated server proxy (never exposes public Drive URLs)
  - Approve / Reject / Pending decision workflow with Admin Notes, Audit Logging, CSV export, and permanent record deletion

---

## Project Structure

```text
.
├── gas/
│   ├── appsscript.json   # Google Apps Script manifest (V8 runtime, Asia/Dhaka, OAuth scopes)
│   ├── Config.gs         # Central configuration, 42-column sheet schema, Script Property keys
│   ├── Setup.gs          # One-click portal setup, Drive/Sheets initializer, passcode manager
│   ├── Validation.gs     # Server-side validation, BD/E.164 phone normalization, magic-byte checks
│   ├── Auth.gs           # Salted SHA-256 admin auth, brute-force lockout, CacheService sessions
│   ├── Storage.gs        # LockService atomic Sheets CRUD, private Drive storage, CSV export
│   ├── Code.gs           # Web App router (doGet) and google.script.run RPC endpoints
│   ├── Index.html        # Semantic HTML5 multi-step registration portal & admin dashboard
│   ├── Styles.html       # Responsive Light/Dark CSS3 design system
│   ├── I18n.html         # Complete English & Bengali dictionary
│   └── App.html          # Client-side controller, progress bar, uploads, admin dashboard UI
├── tests/
│   └── verify_portal.js  # Automated Node.js verification suite
├── .gitignore
└── README.md
```

---

## Quick Start & Deployment

### 1. Create a Google Apps Script Project
1. Open [script.google.com](https://script.google.com/) and create a **New project**.
2. Go to **Project Settings** and enable **Show "appsscript.json" manifest file in editor**.
3. Replace `appsscript.json` with the contents of [`gas/appsscript.json`](gas/appsscript.json).

### 2. Add Backend & Frontend Files
Create each file in the Apps Script editor *(omit `.gs` and `.html` extensions when naming inside the GAS editor)*:

| Type | Name in GAS Editor | Source File |
| :--- | :--- | :--- |
| Script (`.gs`) | `Code`, `Config`, `Setup`, `Validation`, `Auth`, `Storage` | `gas/*.gs` |
| HTML (`.html`) | `Index`, `Styles`, `I18n`, `App` | `gas/*.html` |

> **CLI Alternative (`clasp`)**: You can also push `gas/` directly using `@google/clasp` (`clasp push`).

### 3. Initialize Google Sheets & Private Google Drive
1. Open `Setup.gs` in the Apps Script editor.
2. Select **`initializePortal`** and click **Run** (authorize permissions when prompted).
3. Check the **Execution Log** for:
   - Auto-created **Google Spreadsheet URL & ID** (`Registrations` and `AuditLogs` tabs)
   - Auto-created **Private Google Drive Folder URL & ID** (`PRIVATE / NONE` access)
   - **Generated Initial Admin Passcode** (save this securely)

To set or rotate your own admin passcode (minimum 8 characters), run a temporary helper in `Setup.gs` and delete it afterward:
```javascript
function rotatePass() {
  setAdminPasscode('YourStrongPasscode#2026');
}
```
*(Optional)* Allow Google Workspace SSO for specific admin emails with `setAdminEmails('admin@example.com')`.

### 4. Deploy as Web App
1. Click **Deploy → New deployment** → select **Web app**.
2. Set **Execute as:** `Me` and **Who has access:** `Anyone`.
3. Click **Deploy** and copy the Web App URL:
   - **Registration Form**: `https://script.google.com/macros/s/<DEPLOYMENT_ID>/exec`
   - **Admin Dashboard**: `https://script.google.com/macros/s/<DEPLOYMENT_ID>/exec?view=admin`

---

## Local Verification Tests

Run the automated Node.js verification suite (no external dependencies required):

```bash
node tests/verify_portal.js
```

It verifies phone normalization (BD & E.164), magic-byte file signature checks, payload validation, spreadsheet formula-injection neutralization, salted SHA-256 admin auth + lockout, 100% English/Bengali i18n key parity, JS syntax, and security invariants.

---

## Security Architecture

- **No Frontend Secrets**: Passcodes, hashes, salts, and admin emails are never embedded in `.html` files; all secrets live in `PropertiesService.getScriptProperties()`.
- **Private Drive Proxy**: Uploaded files are stored in restricted subfolders (`DriveApp.Access.PRIVATE, DriveApp.Permission.NONE`) and served only to authenticated admins via `adminGetDocument` after verifying record ownership.
- **Concurrency & Duplication Guard**: `LockService.getScriptLock()` prevents race conditions on duplicate WhatsApp number checks.
- **Injection Protection**: Plain-text formatting (`@`) and leading formula character neutralization protect both Google Sheets writes and CSV exports; HTML output is escaped client-side.

---

<div align="center">

**Developed & Managed by SOJIB ROY**

</div>
