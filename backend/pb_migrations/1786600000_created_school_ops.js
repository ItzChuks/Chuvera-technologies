/// <reference path="../pb_data/types.d.ts" />
/* ============================================================
   School operations: parent portal, attendance, timetables,
   calendar, payroll, budgets, SMS/WhatsApp log, Paystack payments.

   guardians          auth collection — parents sign in with their
                      phone number + an access code from the school
   attendance         one row per student per day (written only via
                      /api/custom/attendance/save)
   timetables         one row per class/arm/term/session
   events             school calendar
   payroll_profiles   pay details per staff member
   payroll_runs       monthly payroll (posted via /api/custom/payroll/post)
   budgets            budget lines per period, compared with the ledger
   notifications_log  every SMS/WhatsApp the system sends
   online_payments    Paystack transactions (pending -> success)

   Also widens the read rules on students, scores, fee_invoices,
   fee_payments and attendance so a guardian can read records for
   the children linked to their login — and nobody else's.
   Every step is skipped if already applied.
   ============================================================ */
migrate((app) => {
  const ADMIN = "@request.auth.collectionName = 'admins'";
  const STAFF = "@request.auth.collectionName = 'staff'";
  const ANY = "@request.auth.id != ''";
  const GUARD = (field) => "(@request.auth.collectionName = 'guardians' && @request.auth.students.id ?= " + field + ")";

  function exists(name) { try { app.findCollectionByNameOrId(name); return true; } catch (e) { return false; } }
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

  const students = app.findCollectionByNameOrId("students");

  /* ---------- guardians (auth) ---------- */
  if (!exists("guardians")) {
    const g = new Collection({
      type: "auth",
      name: "guardians",
      listRule: ADMIN + " || id = @request.auth.id",
      viewRule: ADMIN + " || id = @request.auth.id",
      createRule: null,
      updateRule: ADMIN,
      deleteRule: ADMIN,
      authRule: "",
      passwordAuth: { enabled: true, identityFields: ["email"] },
      fields: [
        text("full_name"),
        text("phone", true),
        text("relationship"),
        { name: "students", type: "relation", required: false, collectionId: students.id, maxSelect: 50, minSelect: 0, cascadeDelete: false },
        text("last_login_at"),
      ].concat(stamps()),
      indexes: ["CREATE UNIQUE INDEX idx_guardians_phone ON guardians (phone)"],
    });
    app.save(g);
  }

  /* ---------- attendance ---------- */
  make({
    name: "attendance",
    listRule: ADMIN + " || " + STAFF + " || student_auth_id = @request.auth.id || " + GUARD("student_auth_id"),
    viewRule: ADMIN + " || " + STAFF + " || student_auth_id = @request.auth.id || " + GUARD("student_auth_id"),
    createRule: null, updateRule: null, deleteRule: ADMIN,
    fields: [
      text("date", true), // YYYY-MM-DD (text so equality filters are exact)
      text("student_auth_id", true),
      text("student_id"),
      text("student_name"),
      text("class_name"),
      text("arm"),
      select("status", ["present", "absent", "late", "excused"], true),
      text("note"),
      text("term"),
      text("session"),
      text("marked_by_name"),
    ].concat(stamps()),
    indexes: [
      "CREATE UNIQUE INDEX idx_att_student_day ON attendance (student_auth_id, date)",
      "CREATE INDEX idx_att_class_day ON attendance (class_name, date)",
    ],
  });

  /* ---------- timetables ---------- */
  make({
    name: "timetables",
    listRule: ANY, viewRule: ANY, createRule: ADMIN, updateRule: ADMIN, deleteRule: ADMIN,
    fields: [
      text("class_name", true),
      text("arm"),
      text("term"),
      text("session"),
      json("periods"),   // [{ label, start, end, kind: "lesson"|"break" }]
      json("grid"),      // { Mon: ["Mathematics", null, ...], Tue: [...] }
      json("weekly"),    // { "Mathematics": 5, ... } lessons per week used by shuffle
    ].concat(stamps()),
    indexes: ["CREATE UNIQUE INDEX idx_tt_unique ON timetables (class_name, arm, term, session)"],
  });

  /* ---------- events ---------- */
  make({
    name: "events",
    listRule: ANY, viewRule: ANY, createRule: ADMIN, updateRule: ADMIN, deleteRule: ADMIN,
    fields: [
      text("title", true),
      text("description"),
      text("start_date", true), // YYYY-MM-DD
      text("end_date"),
      select("category", ["academic", "exam", "holiday", "meeting", "sports", "cultural", "other"], true),
      select("audience", ["all", "students", "staff", "parents"], true),
      text("class_name"),
    ].concat(stamps()),
    indexes: ["CREATE INDEX idx_events_start ON events (start_date)"],
  });

  /* ---------- payroll ---------- */
  make({
    name: "payroll_profiles",
    listRule: ADMIN, viewRule: ADMIN + " || staff_id = @request.auth.id", createRule: ADMIN, updateRule: ADMIN, deleteRule: ADMIN,
    fields: [
      text("staff_id", true),
      text("staff_name"),
      text("school_id"),
      select("category", ["teaching", "non_teaching"], true),
      num("basic"), num("housing"), num("transport"), num("other_allowance"),
      num("annual_rent"), num("other_deduction"),
      bool("pension"), bool("nhf"), bool("active"),
      text("bank_name"), text("account_number"), text("account_name"),
    ].concat(stamps()),
    indexes: ["CREATE UNIQUE INDEX idx_payprof_staff ON payroll_profiles (staff_id)"],
  });
  make({
    name: "payroll_runs",
    listRule: ADMIN, viewRule: ADMIN, createRule: null, updateRule: null, deleteRule: null,
    fields: [
      text("month", true), // YYYY-MM
      json("lines"),
      num("total_gross"), num("total_paye"), num("total_pension"), num("total_employer_pension"),
      num("total_nhf"), num("total_other"), num("total_net"),
      text("paid_from"),
      select("status", ["posted", "reversed"], true),
      text("journal_entry_id"),
      text("posted_by_name"),
    ].concat(stamps()),
    indexes: ["CREATE INDEX idx_payrun_month ON payroll_runs (month)"],
  });

  /* ---------- budgets ---------- */
  make({
    name: "budgets",
    listRule: ADMIN, viewRule: ADMIN, createRule: ADMIN, updateRule: ADMIN, deleteRule: ADMIN,
    fields: [
      text("name", true),
      text("period_from", true),
      text("period_to", true),
      json("lines"), // [{ account_code, amount }]
    ].concat(stamps()),
  });

  /* ---------- notifications_log ---------- */
  make({
    name: "notifications_log",
    listRule: ADMIN, viewRule: ADMIN, createRule: null, updateRule: null, deleteRule: ADMIN,
    fields: [
      select("channel", ["sms", "whatsapp"], true),
      text("purpose"),
      text("recipient"),
      text("recipient_name"),
      text("message"),
      select("status", ["sent", "failed", "skipped"], true),
      text("provider_response"),
      text("sent_by_name"),
    ].concat(stamps()),
  });

  /* ---------- online_payments ---------- */
  make({
    name: "online_payments",
    listRule: ADMIN + " || student_auth_id = @request.auth.id || " + GUARD("student_auth_id"),
    viewRule: ADMIN + " || student_auth_id = @request.auth.id || " + GUARD("student_auth_id"),
    createRule: null, updateRule: null, deleteRule: null,
    fields: [
      text("reference", true),
      text("invoice_id", true),
      text("invoice_no"),
      text("student_auth_id", true),
      text("student_name"),
      num("amount"),
      select("status", ["pending", "success", "failed"], true),
      text("payment_id"),
      text("receipt_no"),
      text("gateway_response"),
      text("initiated_by"),
    ].concat(stamps()),
    indexes: ["CREATE UNIQUE INDEX idx_onlinepay_ref ON online_payments (reference)"],
  });

  /* ---------- let guardians read their children's records ---------- */
  function widen(name, field) {
    try {
      const c = app.findCollectionByNameOrId(name);
      ["listRule", "viewRule"].forEach((k) => {
        const cur = c[k];
        if (cur === null || cur === undefined || String(cur).indexOf("guardians") >= 0) return;
        c[k] = cur ? "(" + cur + ") || " + GUARD(field) : GUARD(field);
      });
      app.save(c);
    } catch (e) {}
  }
  widen("students", "id");
  widen("scores", "student_auth_id");
  widen("fee_invoices", "student_auth_id");
  widen("fee_payments", "student_auth_id");

  /* ---------- extra ledger accounts ---------- */
  try {
    const acc = app.findCollectionByNameOrId("gl_accounts");
    [
      ["5030", "Employer Pension Contribution", "expense", "Staff Costs"],
      ["2220", "NHF Payable", "liability", "Current Liabilities"],
      ["5610", "Payment Gateway Charges", "expense", "Operations"],
    ].forEach((row) => {
      try { app.findFirstRecordByFilter("gl_accounts", "code = {:c}", { c: row[0] }); return; } catch (_) {}
      const r = new Record(acc);
      r.set("code", row[0]); r.set("name", row[1]); r.set("type", row[2]); r.set("category", row[3]);
      r.set("is_system", true); r.set("is_active", true);
      app.save(r);
    });
  } catch (e) {}
}, (app) => {
  ["online_payments", "notifications_log", "budgets", "payroll_runs", "payroll_profiles", "events", "timetables", "attendance", "guardians"].forEach((n) => {
    try { app.delete(app.findCollectionByNameOrId(n)); } catch (e) {}
  });
});
