/// <reference path="../pb_data/types.d.ts" />
/* ============================================================
   Finance module — general ledger + school fees.

   gl_accounts         chart of accounts (seeded below)
   gl_journal_entries  double-entry journal; each row holds its
                       balanced lines as JSON. Written ONLY by the
                       /api/custom/gl/* and /api/custom/fees/* routes
                       (pb_hooks/finance.pb.js), which check that
                       debits = credits before saving. Nobody can
                       create/edit/delete entries through the client
                       API — mistakes are fixed by a reversing entry,
                       the way real books are kept.
   fee_schedules       reusable fee templates (per class / term)
   fee_invoices        a bill to one student (posts Dr Receivable,
                       Cr income)
   fee_payments        money received against an invoice (posts Dr
                       Cash/Bank, Cr Receivable)

   Every create below is skipped if the collection already exists,
   so re-running on an existing Railway volume is safe.
   ============================================================ */
migrate((app) => {
  const ADMIN = "@request.auth.collectionName = 'admins'";
  const ADMIN_OR_OWNER = ADMIN + " || student_auth_id = @request.auth.id";

  function exists(name) {
    try { app.findCollectionByNameOrId(name); return true; } catch (e) { return false; }
  }
  function text(name, required) { return { name: name, type: "text", required: !!required, max: 0, min: 0 }; }
  function num(name) { return { name: name, type: "number", required: false }; }
  function json(name) { return { name: name, type: "json", required: false, maxSize: 2000000 }; }
  function date(name, required) { return { name: name, type: "date", required: !!required }; }
  function bool(name) { return { name: name, type: "bool", required: false }; }
  function select(name, values, required) { return { name: name, type: "select", required: !!required, maxSelect: 1, values: values }; }
  function stamps() {
    return [
      { name: "created", type: "autodate", onCreate: true, onUpdate: false },
      { name: "updated", type: "autodate", onCreate: true, onUpdate: true },
    ];
  }
  function make(def) {
    if (exists(def.name)) return null;
    const c = new Collection(Object.assign({ type: "base", system: false }, def));
    app.save(c);
    return c;
  }

  /* ---------- gl_accounts ---------- */
  const accounts = make({
    name: "gl_accounts",
    listRule: ADMIN, viewRule: ADMIN, createRule: ADMIN, updateRule: ADMIN, deleteRule: null,
    fields: [
      text("code", true),
      text("name", true),
      select("type", ["asset", "liability", "equity", "income", "expense"], true),
      text("category"),
      text("description"),
      bool("is_active"),
      bool("is_system"),
    ].concat(stamps()),
    indexes: ["CREATE UNIQUE INDEX idx_gl_accounts_code ON gl_accounts (code)"],
  });

  /* ---------- gl_journal_entries ---------- */
  make({
    name: "gl_journal_entries",
    listRule: ADMIN, viewRule: ADMIN, createRule: null, updateRule: null, deleteRule: null,
    fields: [
      text("entry_no", true),
      date("date", true),
      text("memo"),
      text("reference"),
      select("source", ["manual", "expense", "income", "opening", "fee_invoice", "fee_payment", "reversal"], true),
      select("status", ["posted", "reversed"], true),
      json("lines"),
      text("account_codes"),
      num("total"),
      text("created_by"),
      text("created_by_name"),
      text("reversal_of"),
      text("reversed_by"),
      text("related_id"),
    ].concat(stamps()),
    indexes: [
      "CREATE UNIQUE INDEX idx_gl_je_no ON gl_journal_entries (entry_no)",
      "CREATE INDEX idx_gl_je_date ON gl_journal_entries (date)",
    ],
  });

  /* ---------- fee_schedules ---------- */
  make({
    name: "fee_schedules",
    listRule: ADMIN, viewRule: ADMIN, createRule: ADMIN, updateRule: ADMIN, deleteRule: ADMIN,
    fields: [
      text("name", true),
      text("class_name"),
      text("term"),
      text("session"),
      json("items"),
      num("total"),
    ].concat(stamps()),
  });

  /* ---------- fee_invoices ---------- */
  make({
    name: "fee_invoices",
    listRule: ADMIN_OR_OWNER, viewRule: ADMIN_OR_OWNER, createRule: null, updateRule: null, deleteRule: null,
    fields: [
      text("invoice_no", true),
      text("student_auth_id", true),
      text("student_name"),
      text("school_id"),
      text("class_name"),
      text("arm"),
      text("term"),
      text("session"),
      json("items"),
      num("amount"),
      num("amount_paid"),
      num("balance"),
      select("status", ["unpaid", "partial", "paid", "void"], true),
      date("due_date"),
      text("journal_entry_id"),
      text("note"),
    ].concat(stamps()),
    indexes: [
      "CREATE UNIQUE INDEX idx_fee_inv_no ON fee_invoices (invoice_no)",
      "CREATE INDEX idx_fee_inv_student ON fee_invoices (student_auth_id)",
    ],
  });

  /* ---------- fee_payments ---------- */
  make({
    name: "fee_payments",
    listRule: ADMIN_OR_OWNER, viewRule: ADMIN_OR_OWNER, createRule: null, updateRule: null, deleteRule: null,
    fields: [
      text("receipt_no", true),
      text("invoice_id", true),
      text("invoice_no"),
      text("student_auth_id", true),
      text("student_name"),
      text("school_id"),
      text("class_name"),
      num("amount"),
      select("method", ["cash", "bank_transfer", "pos", "online", "cheque"], true),
      text("deposit_account"),
      text("reference"),
      date("paid_on", true),
      select("status", ["posted", "reversed"], true),
      text("journal_entry_id"),
      text("received_by_name"),
    ].concat(stamps()),
    indexes: [
      "CREATE UNIQUE INDEX idx_fee_pay_no ON fee_payments (receipt_no)",
      "CREATE INDEX idx_fee_pay_invoice ON fee_payments (invoice_id)",
    ],
  });

  /* ---------- Seed a chart of accounts suited to a Nigerian private school ---------- */
  if (accounts) {
    const seed = [
      // code, name, type, category, system
      ["1000", "Cash on Hand", "asset", "Current Assets", true],
      ["1010", "Bank — Main Account", "asset", "Current Assets", true],
      ["1020", "Bank — POS & Online Collections", "asset", "Current Assets", true],
      ["1200", "School Fees Receivable", "asset", "Current Assets", true],
      ["1210", "Staff Advances", "asset", "Current Assets", false],
      ["1300", "Prepaid Expenses", "asset", "Current Assets", false],
      ["1400", "Inventory — Uniforms & Books", "asset", "Current Assets", false],
      ["1500", "Furniture & Equipment", "asset", "Fixed Assets", false],
      ["1510", "Buildings", "asset", "Fixed Assets", false],
      ["1520", "School Buses & Vehicles", "asset", "Fixed Assets", false],
      ["1530", "Computers & ICT Equipment", "asset", "Fixed Assets", false],
      ["1590", "Accumulated Depreciation", "asset", "Fixed Assets", false],
      ["2000", "Accounts Payable", "liability", "Current Liabilities", false],
      ["2100", "Salaries Payable", "liability", "Current Liabilities", false],
      ["2200", "PAYE Payable", "liability", "Current Liabilities", false],
      ["2210", "Pension Payable", "liability", "Current Liabilities", false],
      ["2300", "Fees Received in Advance", "liability", "Current Liabilities", true],
      ["2400", "Loans Payable", "liability", "Long-term Liabilities", false],
      ["3000", "Proprietor's Capital", "equity", "Equity", true],
      ["3100", "Retained Earnings", "equity", "Equity", true],
      ["3200", "Proprietor's Drawings", "equity", "Equity", false],
      ["4000", "Tuition Fees", "income", "Fee Income", true],
      ["4010", "Admission & Registration Fees", "income", "Fee Income", false],
      ["4020", "Examination Fees", "income", "Fee Income", false],
      ["4030", "Uniform & Book Sales", "income", "Other Income", false],
      ["4040", "School Bus / Transport Fees", "income", "Fee Income", false],
      ["4050", "Development & PTA Levy", "income", "Fee Income", false],
      ["4060", "Feeding / Lunch Fees", "income", "Fee Income", false],
      ["4070", "Extra-curricular & Excursion Fees", "income", "Fee Income", false],
      ["4090", "Other Income", "income", "Other Income", false],
      ["5000", "Teaching Staff Salaries", "expense", "Staff Costs", false],
      ["5010", "Non-teaching Staff Salaries", "expense", "Staff Costs", false],
      ["5020", "Staff Training & Welfare", "expense", "Staff Costs", false],
      ["5100", "Rent", "expense", "Premises", false],
      ["5110", "Electricity", "expense", "Premises", false],
      ["5120", "Diesel & Generator Maintenance", "expense", "Premises", false],
      ["5130", "Water & Sanitation", "expense", "Premises", false],
      ["5140", "Security Services", "expense", "Premises", false],
      ["5200", "Teaching & Lab Materials", "expense", "Academic", false],
      ["5210", "Printing & Stationery", "expense", "Academic", false],
      ["5220", "External Exams (WAEC/NECO/BECE)", "expense", "Academic", false],
      ["5300", "Repairs & Maintenance", "expense", "Operations", false],
      ["5400", "Transport & Fuel", "expense", "Operations", false],
      ["5500", "Internet, Software & Hosting", "expense", "Operations", false],
      ["5600", "Bank Charges", "expense", "Operations", false],
      ["5700", "Depreciation", "expense", "Operations", false],
      ["5800", "Taxes, Levies & Permits", "expense", "Operations", false],
      ["5900", "Miscellaneous Expenses", "expense", "Operations", false],
    ];
    const col = app.findCollectionByNameOrId("gl_accounts");
    seed.forEach(function (row) {
      const r = new Record(col);
      r.set("code", row[0]);
      r.set("name", row[1]);
      r.set("type", row[2]);
      r.set("category", row[3]);
      r.set("is_system", row[4]);
      r.set("is_active", true);
      app.save(r);
    });
  }
}, (app) => {
  ["fee_payments", "fee_invoices", "fee_schedules", "gl_journal_entries", "gl_accounts"].forEach(function (name) {
    try { app.delete(app.findCollectionByNameOrId(name)); } catch (e) {}
  });
});
