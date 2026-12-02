/// <reference path="../pb_data/types.d.ts" />
/* ============================================================
   ops.pb.js — attendance, parent logins, payroll, SMS/WhatsApp
   alerts and Paystack. Helpers: lib/ledger.js, lib/ops.js.

   POST /api/custom/attendance/save        staff (own classes) / admin
   POST /api/custom/guardian/upsert        admin
   POST /api/custom/guardian/from-students admin — bulk create parent logins
   POST /api/custom/guardian/reset-code    admin
   POST /api/custom/payroll/post           admin
   POST /api/custom/payroll/reverse        admin
   GET  /api/custom/integrations           admin — what's configured
   POST /api/custom/notify/send            admin
   POST /api/custom/paystack/init          student / guardian / admin
   POST /api/custom/paystack/verify        any signed-in user
   POST /api/custom/paystack/webhook       Paystack (no auth; re-verified server-side)
   ============================================================ */

/* ---------------- Attendance ---------------- */
routerAdd("POST", "/api/custom/attendance/save", (e) => {
  const O = require(`${__hooks}/lib/ops.js`);
  const L = require(`${__hooks}/lib/ledger.js`);
  try {
    const role = e.auth ? e.auth.collection().name : "";
    if (role !== "admins" && role !== "staff") return e.json(403, { error: "Only staff and admins can take attendance." });
    const body = e.requestInfo().body || {};
    const date = String(body.date || "").slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("Pick a valid date.");
    if (date > new Date().toISOString().slice(0, 10)) throw new Error("You can't mark attendance for a future date.");
    const className = String(body.className || "").trim();
    const arm = String(body.arm || "").trim();
    if (!className) throw new Error("Pick a class.");
    if (role === "staff") {
      const assigned = L.arr(e.auth, "classes");
      const ok = assigned.indexOf(className) >= 0 || (arm && assigned.indexOf(className + " (" + arm + ")") >= 0);
      if (!ok) return e.json(403, { error: "You can only take attendance for classes assigned to you." });
    }
    const records = Array.isArray(body.records) ? body.records : [];
    if (!records.length) throw new Error("No students to save.");
    const allowed = { present: 1, absent: 1, late: 1, excused: 1 };
    const who = e.auth.get("full_name") || e.auth.get("email") || "";
    const absentees = [];
    let saved = 0;
    e.app.runInTransaction((tx) => {
      const col = tx.findCollectionByNameOrId("attendance");
      records.forEach((r) => {
        const status = allowed[r.status] ? r.status : "present";
        let st;
        try { st = tx.findRecordById("students", String(r.studentId)); } catch (_) { return; }
        if (st.get("class_name") !== className || (arm && st.get("arm") !== arm)) return;
        let rec;
        try { rec = tx.findFirstRecordByFilter("attendance", "student_auth_id = {:s} && date = {:d}", { s: st.id, d: date }); }
        catch (_) { rec = new Record(col); }
        rec.set("date", date);
        rec.set("student_auth_id", st.id);
        rec.set("student_id", st.get("school_id"));
        rec.set("student_name", st.get("full_name"));
        rec.set("class_name", st.get("class_name"));
        rec.set("arm", st.get("arm"));
        rec.set("status", status);
        rec.set("note", String(r.note || "").slice(0, 200));
        rec.set("term", String(body.term || ""));
        rec.set("session", String(body.session || ""));
        rec.set("marked_by_name", who);
        tx.save(rec);
        saved++;
        if (status === "absent") absentees.push(st);
      });
    });
    let notified = 0;
    if (body.notify && absentees.length) {
      const channel = body.channel === "whatsapp" ? "whatsapp" : "sms";
      const nice = new Date(date + "T12:00:00Z").toDateString();
      absentees.forEach((st) => {
        const phone = L.normPhone(st.get("guardian_phone"));
        const msg = "Dear Parent, " + st.get("full_name") + " (" + st.get("class_name") + ") was marked ABSENT from school on " + nice + ". Please contact the school if this is unexpected.";
        if (O.notify(e.app, { channel: channel, phone: phone, name: st.get("guardian_name") || st.get("full_name"), message: msg, purpose: "absence", sentBy: who })) notified++;
      });
    }
    return e.json(200, { saved: saved, absent: absentees.length, notified: notified });
  } catch (err) {
    return e.json(400, { error: String(err && err.message ? err.message : err) });
  }
}, $apis.requireAuth());

/* ---------------- Parent logins ---------------- */
routerAdd("POST", "/api/custom/guardian/upsert", (e) => {
  const L = require(`${__hooks}/lib/ledger.js`);
  try {
    if (!L.isAdmin(e)) return e.json(403, { error: "Admins only." });
    const body = e.requestInfo().body || {};
    const phone = L.normPhone(body.phone);
    if (phone.length < 12) throw new Error("Enter a valid phone number.");
    const ids = (Array.isArray(body.studentIds) ? body.studentIds : []).map(String);
    function code() {
      const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
      let s = "";
      for (let i = 0; i < 8; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
      return s;
    }
    let out = null;
    e.app.runInTransaction((tx) => {
      ids.forEach((id) => tx.findRecordById("students", id)); // throws if any is unknown
      let g = null;
      try { g = tx.findFirstRecordByFilter("guardians", "phone = {:p}", { p: phone }); } catch (_) {}
      let newCode = "";
      if (!g) {
        g = new Record(tx.findCollectionByNameOrId("guardians"));
        g.set("phone", phone);
        g.set("email", phone + "@guardians.chuvera.local");
        g.set("emailVisibility", false);
        g.set("verified", true);
        newCode = code();
        g.setPassword(newCode);
      } else if (body.resetCode) {
        newCode = code();
        g.setPassword(newCode);
      }
      if (body.fullName) g.set("full_name", String(body.fullName).trim().slice(0, 120));
      if (body.relationship) g.set("relationship", String(body.relationship).slice(0, 40));
      const current = L.arr(g, "students");
      const merged = body.replaceStudents ? ids : current.concat(ids.filter((id) => current.indexOf(id) < 0));
      g.set("students", merged);
      tx.save(g);
      out = { id: g.id, phone: phone, code: newCode, students: merged.length };
    });
    return e.json(200, out);
  } catch (err) {
    return e.json(400, { error: String(err && err.message ? err.message : err) });
  }
}, $apis.requireAuth());

routerAdd("POST", "/api/custom/guardian/from-students", (e) => {
  const L = require(`${__hooks}/lib/ledger.js`);
  try {
    if (!L.isAdmin(e)) return e.json(403, { error: "Admins only." });
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    const created = [];
    let linked = 0;
    let skipped = 0;
    e.app.runInTransaction((tx) => {
      const students = tx.findRecordsByFilter("students", "guardian_phone != ''", "full_name", 5000, 0);
      const col = tx.findCollectionByNameOrId("guardians");
      const byPhone = {};
      students.forEach((st) => {
        const phone = L.normPhone(st.get("guardian_phone"));
        if (phone.length < 12) { skipped++; return; }
        (byPhone[phone] = byPhone[phone] || []).push(st);
      });
      Object.keys(byPhone).forEach((phone) => {
        const kids = byPhone[phone];
        let g = null;
        try { g = tx.findFirstRecordByFilter("guardians", "phone = {:p}", { p: phone }); } catch (_) {}
        if (!g) {
          let c = "";
          for (let i = 0; i < 8; i++) c += chars.charAt(Math.floor(Math.random() * chars.length));
          g = new Record(col);
          g.set("phone", phone);
          g.set("email", phone + "@guardians.chuvera.local");
          g.set("emailVisibility", false);
          g.set("verified", true);
          g.set("full_name", kids[0].get("guardian_name") || "");
          g.setPassword(c);
          g.set("students", kids.map((k) => k.id));
          tx.save(g);
          created.push({ phone: phone, name: g.get("full_name"), code: c, children: kids.map((k) => k.get("full_name") + " (" + (k.get("class_name") || "") + ")") });
        } else {
          const cur = L.arr(g, "students");
          const add = kids.map((k) => k.id).filter((id) => cur.indexOf(id) < 0);
          if (add.length) { g.set("students", cur.concat(add)); tx.save(g); linked += add.length; }
        }
      });
    });
    return e.json(200, { created: created, linked: linked, skipped: skipped });
  } catch (err) {
    return e.json(400, { error: String(err && err.message ? err.message : err) });
  }
}, $apis.requireAuth());

routerAdd("POST", "/api/custom/guardian/reset-code", (e) => {
  const L = require(`${__hooks}/lib/ledger.js`);
  try {
    if (!L.isAdmin(e)) return e.json(403, { error: "Admins only." });
    const body = e.requestInfo().body || {};
    const g = e.app.findRecordById("guardians", String(body.guardianId || ""));
    const chars = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    let c = "";
    for (let i = 0; i < 8; i++) c += chars.charAt(Math.floor(Math.random() * chars.length));
    g.setPassword(c);
    e.app.save(g);
    return e.json(200, { code: c, phone: g.get("phone") });
  } catch (err) {
    return e.json(400, { error: String(err && err.message ? err.message : err) });
  }
}, $apis.requireAuth());

/* ---------------- Payroll ---------------- */
routerAdd("POST", "/api/custom/payroll/post", (e) => {
  const L = require(`${__hooks}/lib/ledger.js`);
  const O = require(`${__hooks}/lib/ops.js`);
  try {
    if (!L.isAdmin(e)) return e.json(403, { error: "Admins only." });
    const body = e.requestInfo().body || {};
    const month = String(body.month || "");
    if (!/^\d{4}-\d{2}$/.test(month)) throw new Error("Pick a month.");
    const paidFrom = String(body.paidFrom || "1010");
    const acc = L.findAccount(e.app, paidFrom);
    if (!acc || (acc.get("type") !== "asset" && acc.get("type") !== "liability")) throw new Error("Pay from a bank/cash account (or 2100 Salaries Payable).");
    const exclude = Array.isArray(body.exclude) ? body.exclude.map(String) : [];
    const overrides = body.payeOverrides || {};
    let run = null;
    e.app.runInTransaction((tx) => {
      const dup = tx.findRecordsByFilter("payroll_runs", "month = {:m} && status = 'posted'", "", 1, 0, { m: month });
      if (dup.length) throw new Error("Payroll for " + month + " is already posted. Reverse it first to re-run.");
      const profiles = tx.findRecordsByFilter("payroll_profiles", "active = true", "staff_name", 2000, 0);
      const lines = [];
      profiles.forEach((p) => {
        if (exclude.indexOf(p.get("staff_id")) >= 0) return;
        const obj = {};
        ["staff_id", "staff_name", "school_id", "category", "basic", "housing", "transport", "other_allowance", "annual_rent", "other_deduction", "pension", "nhf", "bank_name", "account_number", "account_name"].forEach((k) => (obj[k] = p.get(k)));
        if (overrides[obj.staff_id] !== undefined && overrides[obj.staff_id] !== "") obj.paye_override = overrides[obj.staff_id];
        const line = O.payLine(obj);
        if (line.gross > 0) lines.push(line);
      });
      if (!lines.length) throw new Error("No active staff with pay set up. Add pay details first.");
      const sum = (k, f) => lines.filter(f || (() => true)).reduce((s, l) => s + (Number(l[k]) || 0), 0);
      const r2 = (n) => Math.round(n * 100) / 100;
      const T = {
        teach: r2(sum("gross", (l) => l.category === "teaching")),
        non: r2(sum("gross", (l) => l.category !== "teaching")),
        gross: r2(sum("gross")), paye: r2(sum("paye")), pension: r2(sum("pension")),
        employer: r2(sum("employer_pension")), nhf: r2(sum("nhf")), other: r2(sum("other_deduction")), net: r2(sum("net")),
      };
      const label = new Date(month + "-15T12:00:00Z").toLocaleDateString("en-GB", { month: "long", year: "numeric" });
      const jl = [];
      if (T.teach) jl.push({ account_code: "5000", debit: T.teach, description: "Teaching staff gross pay" });
      if (T.non) jl.push({ account_code: "5010", debit: T.non, description: "Non-teaching staff gross pay" });
      if (T.employer) jl.push({ account_code: "5030", debit: T.employer, description: "Employer pension 10%" });
      if (T.paye) jl.push({ account_code: "2200", credit: T.paye, description: "PAYE withheld" });
      if (T.pension + T.employer) jl.push({ account_code: "2210", credit: r2(T.pension + T.employer), description: "Pension (8% + 10%)" });
      if (T.nhf) jl.push({ account_code: "2220", credit: T.nhf, description: "NHF 2.5%" });
      if (T.other) jl.push({ account_code: "1210", credit: T.other, description: "Advances/loans recovered" });
      if (T.net > 0) jl.push({ account_code: paidFrom, credit: T.net, description: "Net salaries" });
      const lastDay = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).toISOString().slice(0, 10);
      const je = L.postEntry(tx, {
        date: body.payDate || lastDay, memo: "Payroll — " + label + " (" + lines.length + " staff)", reference: "PAY-" + month,
        source: "manual", lines: jl, createdBy: e.auth.id, createdByName: L.adminName(e),
      });
      run = new Record(tx.findCollectionByNameOrId("payroll_runs"));
      run.set("month", month);
      run.set("lines", lines);
      run.set("total_gross", T.gross); run.set("total_paye", T.paye); run.set("total_pension", T.pension);
      run.set("total_employer_pension", T.employer); run.set("total_nhf", T.nhf); run.set("total_other", T.other); run.set("total_net", T.net);
      run.set("paid_from", paidFrom);
      run.set("status", "posted");
      run.set("journal_entry_id", je.id);
      run.set("posted_by_name", L.adminName(e));
      tx.save(run);
      je.set("related_id", run.id);
      tx.save(je);
    });
    return e.json(200, { id: run.id, net: run.get("total_net"), staff: L.readJson(run, "lines", []).length });
  } catch (err) {
    return e.json(400, { error: String(err && err.message ? err.message : err) });
  }
}, $apis.requireAuth());

routerAdd("POST", "/api/custom/payroll/reverse", (e) => {
  const L = require(`${__hooks}/lib/ledger.js`);
  try {
    if (!L.isAdmin(e)) return e.json(403, { error: "Admins only." });
    const body = e.requestInfo().body || {};
    e.app.runInTransaction((tx) => {
      const run = tx.findRecordById("payroll_runs", String(body.runId || ""));
      if (run.get("status") === "reversed") throw new Error("Already reversed.");
      L.reverseEntry(tx, run.get("journal_entry_id"), { reason: "Payroll " + run.get("month") + " reversed", createdBy: e.auth.id, createdByName: L.adminName(e) });
      run.set("status", "reversed");
      tx.save(run);
    });
    return e.json(200, { ok: true });
  } catch (err) {
    return e.json(400, { error: String(err && err.message ? err.message : err) });
  }
}, $apis.requireAuth());

/* ---------------- Integrations + alerts ---------------- */
routerAdd("GET", "/api/custom/integrations", (e) => {
  const O = require(`${__hooks}/lib/ops.js`);
  const L = require(`${__hooks}/lib/ledger.js`);
  if (!L.isAdmin(e)) return e.json(403, { error: "Admins only." });
  return e.json(200, {
    termii: O.termiiConfigured(),
    termiiSender: O.env("TERMII_SENDER_ID"),
    paystack: O.paystackConfigured(),
    paystackMode: O.env("PAYSTACK_SECRET_KEY").indexOf("sk_live") === 0 ? "live" : O.paystackConfigured() ? "test" : "",
    siteUrl: O.env("PUBLIC_SITE_URL"),
  });
}, $apis.requireAuth());

routerAdd("POST", "/api/custom/notify/send", (e) => {
  const O = require(`${__hooks}/lib/ops.js`);
  const L = require(`${__hooks}/lib/ledger.js`);
  try {
    if (!L.isAdmin(e)) return e.json(403, { error: "Admins only." });
    if (!O.termiiConfigured()) throw new Error("SMS isn't set up yet. Add TERMII_API_KEY and TERMII_SENDER_ID on Railway.");
    const body = e.requestInfo().body || {};
    const channel = body.channel === "whatsapp" ? "whatsapp" : "sms";
    const list = Array.isArray(body.recipients) ? body.recipients.slice(0, 500) : [];
    if (!list.length) throw new Error("No recipients.");
    let sent = 0, failed = 0, skipped = 0;
    const seen = {};
    list.forEach((r) => {
      const phone = L.normPhone(r.phone);
      const msg = String(r.message || "").trim().slice(0, 918);
      if (!msg) { skipped++; return; }
      const key = phone + "|" + msg;
      if (seen[key]) { skipped++; return; }
      seen[key] = 1;
      if (phone.length < 12) { O.notify(e.app, { channel: channel, phone: "", name: r.name, message: msg, purpose: body.purpose, sentBy: L.adminName(e) }); skipped++; return; }
      if (O.notify(e.app, { channel: channel, phone: phone, name: r.name, message: msg, purpose: body.purpose, sentBy: L.adminName(e) })) sent++; else failed++;
    });
    return e.json(200, { sent: sent, failed: failed, skipped: skipped });
  } catch (err) {
    return e.json(400, { error: String(err && err.message ? err.message : err) });
  }
}, $apis.requireAuth());

/* ---------------- Paystack ---------------- */
routerAdd("POST", "/api/custom/paystack/init", (e) => {
  const O = require(`${__hooks}/lib/ops.js`);
  const L = require(`${__hooks}/lib/ledger.js`);
  try {
    if (!O.paystackConfigured()) throw new Error("Online payment isn't switched on yet. Please pay at the bursary.");
    const body = e.requestInfo().body || {};
    const inv = e.app.findRecordById("fee_invoices", String(body.invoiceId || ""));
    const role = e.auth.collection().name;
    const sid = inv.get("student_auth_id");
    let allowed = role === "admins" || (role === "students" && e.auth.id === sid);
    if (role === "guardians") allowed = L.arr(e.auth, "students").indexOf(sid) >= 0;
    if (!allowed) return e.json(403, { error: "You can't pay this invoice." });
    if (inv.get("status") === "void") throw new Error("This bill was cancelled.");
    const balK = L.toKobo(inv.get("balance"));
    const amtK = body.amount ? L.toKobo(body.amount) : balK;
    if (!(amtK >= 10000)) throw new Error("The minimum online payment is ₦100.");
    if (amtK > balK) throw new Error("That's more than the balance (₦" + L.fromKobo(balK).toFixed(2) + ").");

    const page = body.returnPage === "parent.html" ? "parent.html" : "student.html";
    const site = O.env("PUBLIC_SITE_URL").replace(/\/$/, "");
    if (!site) throw new Error("PUBLIC_SITE_URL isn't set on the server.");
    const student = e.app.findRecordById("students", sid);
    const email = student.get("guardian_email") || O.env("SCHOOL_PAYMENTS_EMAIL") || (String(student.get("school_id")).toLowerCase() + "@chuvera.school");
    const reference = "CHV-" + inv.get("invoice_no") + "-" + Date.now().toString(36).toUpperCase();

    const op = new Record(e.app.findCollectionByNameOrId("online_payments"));
    op.set("reference", reference);
    op.set("invoice_id", inv.id);
    op.set("invoice_no", inv.get("invoice_no"));
    op.set("student_auth_id", sid);
    op.set("student_name", inv.get("student_name"));
    op.set("amount", L.fromKobo(amtK));
    op.set("status", "pending");
    op.set("initiated_by", role + ":" + e.auth.id);
    e.app.save(op);

    const res = O.paystackCall("POST", "/transaction/initialize", {
      email: email,
      amount: amtK,
      currency: "NGN",
      reference: reference,
      callback_url: site + "/" + page + "?tab=fees&ref=" + encodeURIComponent(reference),
      metadata: {
        invoice_id: inv.id, invoice_no: inv.get("invoice_no"), student_id: student.get("school_id"),
        custom_fields: [
          { display_name: "Student", variable_name: "student", value: inv.get("student_name") },
          { display_name: "Invoice", variable_name: "invoice", value: inv.get("invoice_no") },
        ],
      },
    });
    if (!res.json.status || !res.json.data || !res.json.data.authorization_url) {
      op.set("status", "failed");
      op.set("gateway_response", String(res.json.message || "Initialize failed").slice(0, 200));
      e.app.save(op);
      throw new Error("Paystack: " + (res.json.message || "couldn't start the payment"));
    }
    return e.json(200, { url: res.json.data.authorization_url, reference: reference });
  } catch (err) {
    return e.json(400, { error: String(err && err.message ? err.message : err) });
  }
}, $apis.requireAuth());

routerAdd("POST", "/api/custom/paystack/verify", (e) => {
  const O = require(`${__hooks}/lib/ops.js`);
  try {
    const body = e.requestInfo().body || {};
    const op = e.app.findFirstRecordByFilter("online_payments", "reference = {:r}", { r: String(body.reference || "") });
    const role = e.auth.collection().name;
    const sid = op.get("student_auth_id");
    const allowed = role === "admins" || (role === "students" && e.auth.id === sid) || (role === "guardians" && require(`${__hooks}/lib/ledger.js`).arr(e.auth, "students").indexOf(sid) >= 0);
    if (!allowed) return e.json(403, { error: "Not your payment." });
    return e.json(200, O.settlePaystack(e.app, op.get("reference")));
  } catch (err) {
    return e.json(400, { error: String(err && err.message ? err.message : err) });
  }
}, $apis.requireAuth());

// Paystack → us. We don't trust the payload: we take its reference and
// ask Paystack's verify API directly, so a forged call can't credit fees.
routerAdd("POST", "/api/custom/paystack/webhook", (e) => {
  const O = require(`${__hooks}/lib/ops.js`);
  try {
    const body = e.requestInfo().body || {};
    const ref = body && body.data && body.data.reference;
    if (body.event === "charge.success" && ref) {
      try { O.settlePaystack(e.app, String(ref)); } catch (_) {}
    }
  } catch (_) {}
  return e.json(200, { received: true });
});

// Remember when a parent last signed in (shown on the admin Parents tab).
onRecordAuthRequest((e) => {
  try {
    e.record.set("last_login_at", new Date().toISOString());
    e.app.saveNoValidate(e.record);
  } catch (_) {}
  return e.next();
}, "guardians");
