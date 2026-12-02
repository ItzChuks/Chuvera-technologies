# Chuvera Technologies

School portal for students, staff and admins: ID-card login with QR check, scores and report cards, CBT exams, library, notices, and a finance module (school fees + general ledger).

```text
chuvera-technologies/
├── index.html, auth.html, admin-auth.html     ← public pages        ┐
├── student.html, staff.html, admin.html       ← the portals         │ Frontend
├── parent-auth.html, parent.html              ← parent portal       │
├── cbt*.html                                  ← CBT exam pages      │ (Vercel)
├── css/portal.css                             ← shared design layer │
├── js/                                        ← page logic          ┘
└── backend/                                   ← PocketBase          ┐
    ├── Dockerfile, railway.json, docker-entrypoint.sh               │ Backend
    ├── pb_migrations/   collections + rules (run on every boot)      │ (Railway)
    ├── pb_hooks/        server routes (accounts, QR, finance, chat)  │
    └── tools/setup-script/  old manual setup script (reference)     ┘
```

## Deploying after this change

The backend used to be its own repo (`pocketbase-railway-template`). It now lives in `backend/`, so you point your **existing** Railway service at this repo instead.

### Railway (backend)

Edit the existing PocketBase service. Don't create a new one: your data lives on that service's volume.

1. **Settings → Source:** disconnect the old template repo and connect this repo.
2. **Settings → Root Directory:** `/backend`
3. **Settings → Config-as-code path:** `/backend/railway.json`. Railway doesn't look inside the root directory for this file, so it needs the full path.
4. **Watch paths:** `/backend/**` (already set in `railway.json`). Frontend-only commits won't redeploy the backend.
5. Check the volume is still mounted at `/pb/pb_data`, then deploy.

On boot, the new migration `1786500000_created_finance.js` creates the finance collections and seeds the chart of accounts. It is safe to re-run: it skips anything that already exists.

### Vercel (frontend)

No settings change is needed. The site is still served from the repo root. `.vercelignore` stops the `backend/` folder from being published.

## Railway variables (for the new integrations)

Add these on Railway → your PocketBase service → **Variables**, then redeploy. Everything else works without them; these just switch on online payment and SMS.

| Variable | What it's for |
|---|---|
| `PAYSTACK_SECRET_KEY` | `sk_test_…` while testing, `sk_live_…` when live. Turns on **Pay online** for students and parents. |
| `PUBLIC_SITE_URL` | Your Vercel URL, e.g. `https://chuvera-technologies.vercel.app` (Paystack sends payers back here). |
| `SCHOOL_PAYMENTS_EMAIL` | Optional. Email used for the Paystack receipt when a student has no guardian email. |
| `TERMII_API_KEY` | From your Termii dashboard. Turns on SMS/WhatsApp alerts. |
| `TERMII_SENDER_ID` | Your approved Termii sender ID (e.g. `Chuvera`). |
| `TERMII_CHANNEL` | Optional. `dnd` (default, reaches DND numbers) or `generic`. |

**Paystack webhook:** in the Paystack dashboard set the webhook URL to
`https://<your-pocketbase>.up.railway.app/api/custom/paystack/webhook`.
The server never trusts the webhook body; it re-checks every reference with Paystack before crediting fees, and the same payment can never be recorded twice. Paystack's charges are posted automatically to *5610 Payment Gateway Charges*.

## School operations

| Feature | Who | Where |
|---|---|---|
| **Attendance** | Staff (their classes), admin (all) | Daily register with Present/Absent/Late/Excused, optional text to parents of absentees, term report with % and CSV. Attendance % shows on student/parent dashboards and report-card PDFs. |
| **Timetable** | Admin builds; everyone views | Lessons per week per subject, lock cells, **Shuffle** (spreads subjects across the week and avoids clashes for teachers who teach more than one class), PDF. Students and parents see "Today's classes". |
| **Parent portal** | Parents | `parent-auth.html` → phone number + 8-character access code. One login covers all their children. Results, attendance, timetable, fees + Pay online, notices, calendar. Admin → **Parents** → *Create logins from student records* sets everyone up in one click and prints access slips. |
| **School calendar** | Admin edits; everyone views | Month view, audience (everyone/students/staff/parents), shows on every dashboard. |
| **Payroll** | Admin | Pay details per staff member, monthly run with PAYE (Nigeria Tax Act 2025 bands), 8% + 10% pension, optional NHF, rent relief, PAYE override. Posts salaries/PAYE/pension/NHF to the ledger. Payslip PDFs, bank schedule CSV, reverse. |
| **SMS & WhatsApp** | Admin | Fee reminders to debtors' parents, absentees today, results ready, a class, or everyone. Placeholders like `{parent}` `{student}` `{balance}`. Every message is logged. |
| **Budget vs actual** | Admin | General Ledger → *Budget vs actual*. Budget per income/expense account for a period, compared live with the ledger, with variance and "spending ahead of the calendar" warnings. |

PAYE is an estimate based on the published NTA 2025 bands (first ₦800k 0%, then 15/18/21/23/25%). Confirm with your tax adviser and use the PAYE override where needed.

## Finance module

| Piece | Where |
|---|---|
| Collections | `gl_accounts`, `gl_journal_entries`, `fee_schedules`, `fee_invoices`, `fee_payments` |
| Server routes | `backend/pb_hooks/finance.pb.js` (+ `lib/ledger.js`) |
| Admin UI | **School Fees** and **General Ledger** tabs: `js/fees-admin.js`, `js/ledger.js` |
| Student UI | **School Fees** tab: `js/student-fees.js` |
| PDFs | invoices, receipts, reports: `js/finance-pdf.js` |

How the books stay correct:

- **Double entry, checked on the server.** Every entry has to balance to the kobo before PocketBase saves it. Clients can't write journal, invoice or payment records directly; those collections have `null` create and update rules.
- **Fees post automatically.** Billing a student posts Dr *1200 School Fees Receivable* and Cr the income account (Tuition, Bus, Lunch…). A payment posts Dr *Cash/Bank* and Cr *1200*. Each document and its ledger entry are saved in one transaction.
- **No edits or deletes.** A mistake gets a reversing entry, and the original stays in the books marked *reversed*. Voiding an invoice or reversing a payment does this for you.
- **Reports:** journal, chart of accounts with balances, per-account ledger with running balance, trial balance, income statement and balance sheet. Each one works for any period and exports to PDF or CSV.
- **Year end:** there are no closing entries yet. The balance sheet shows profit to date as *Accumulated surplus (not yet closed)*.

Starting out: post your opening balances once, from **General Ledger → Journal entry → Type: Opening balance** (for example Dr Bank, Dr Furniture, Cr Proprietor's Capital).

## Local development

```bash
cd backend
# download PocketBase 0.39.1 for your OS from github.com/pocketbase/pocketbase/releases
./pocketbase serve --hooksDir=pb_hooks --migrationsDir=pb_migrations
```

Then point `js/pocketbase-config.js` → `url` at `http://127.0.0.1:8090` and open the site with any static server (for example VS Code Live Server).
