/// <reference path="../pb_data/types.d.ts" />
/* ============================================================
   finance.pb.js — General Ledger + School Fees routes.

   All writes to gl_journal_entries, fee_invoices and fee_payments go
   through these routes (their collection create/update rules are
   null), so every entry is checked for balance server-side and the
   fees sub-ledger can never drift from the general ledger.

   Every route: admin-only, wrapped in a DB transaction (all-or-
   nothing), and helpers come from lib/ledger.js via require().

   POST /api/custom/gl/journal          post a manual/expense/income entry
   POST /api/custom/gl/reverse          reverse a manual entry
   POST /api/custom/fees/invoice        bill one or many students
   POST /api/custom/fees/void-invoice   void an unpaid invoice
   POST /api/custom/fees/payment        record a payment on an invoice
   POST /api/custom/fees/reverse-payment undo a mistaken payment
   ============================================================ */

routerAdd("POST", "/api/custom/gl/journal", (e) => {
  const L = require(`${__hooks}/lib/ledger.js`);
  try {
    if (!L.isAdmin(e)) return e.json(403, { error: "Only admins can post to the ledger." });
    const body = e.requestInfo().body || {};
    const allowed = ["manual", "expense", "income", "opening"];
    const source = allowed.indexOf(body.source) >= 0 ? body.source : "manual";
    let saved = null;
    e.app.runInTransaction((tx) => {
      saved = L.postEntry(tx, {
        date: body.date,
        memo: body.memo,
        reference: body.reference,
        source: source,
        lines: body.lines,
        createdBy: e.auth.id,
        createdByName: L.adminName(e),
      });
    });
    return e.json(200, { id: saved.id, entryNo: saved.get("entry_no") });
  } catch (err) {
    return e.json(400, { error: String(err && err.message ? err.message : err) });
  }
}, $apis.requireAuth());

routerAdd("POST", "/api/custom/gl/reverse", (e) => {
  const L = require(`${__hooks}/lib/ledger.js`);
  try {
    if (!L.isAdmin(e)) return e.json(403, { error: "Only admins can reverse entries." });
    const body = e.requestInfo().body || {};
    let rev = null;
    e.app.runInTransaction((tx) => {
      const orig = tx.findRecordById("gl_journal_entries", String(body.entryId || ""));
      const src = orig.get("source");
      if (src === "fee_invoice") throw new Error("This entry belongs to a fee invoice — void the invoice from the Fees tab instead.");
      if (src === "fee_payment") throw new Error("This entry belongs to a fee payment — reverse the payment from the Fees tab instead.");
      if (src === "reversal") throw new Error("A reversal can't itself be reversed. Post a new entry instead.");
      rev = L.reverseEntry(tx, orig.id, {
        date: body.date,
        reason: String(body.reason || "").slice(0, 200),
        createdBy: e.auth.id,
        createdByName: L.adminName(e),
      });
    });
    return e.json(200, { id: rev.id, entryNo: rev.get("entry_no") });
  } catch (err) {
    return e.json(400, { error: String(err && err.message ? err.message : err) });
  }
}, $apis.requireAuth());

routerAdd("POST", "/api/custom/fees/invoice", (e) => {
  const L = require(`${__hooks}/lib/ledger.js`);
  try {
    if (!L.isAdmin(e)) return e.json(403, { error: "Only admins can raise invoices." });
    const body = e.requestInfo().body || {};
    const studentIds = Array.isArray(body.studentIds) ? body.studentIds : [];
    const items = Array.isArray(body.items) ? body.items : [];
    const term = String(body.term || "").trim();
    const session = String(body.session || "").trim();
    const skipExisting = body.skipExisting !== false;
    if (!studentIds.length) throw new Error("Pick at least one student.");
    if (studentIds.length > 1000) throw new Error("Bill at most 1,000 students at a time.");
    if (!items.length) throw new Error("Add at least one fee item.");

    // Validate items once.
    let totalK = 0;
    const cleanItems = [];
    const byAccount = {};
    items.forEach((it, i) => {
      const k = L.toKobo(it.amount);
      const code = String(it.account_code || "4000").trim();
      if (!it.description || !String(it.description).trim()) throw new Error("Item " + (i + 1) + ": add a description.");
      if (isNaN(k) || k <= 0) throw new Error("Item " + (i + 1) + ": amount must be more than zero.");
      const acc = L.findAccount(e.app, code);
      if (!acc || acc.get("type") !== "income") throw new Error("Item " + (i + 1) + ": " + code + " isn't an income account.");
      totalK += k;
      byAccount[code] = (byAccount[code] || 0) + k;
      cleanItems.push({ description: String(it.description).trim().slice(0, 120), amount: L.fromKobo(k), account_code: code });
    });

    const created = [];
    const skipped = [];
    e.app.runInTransaction((tx) => {
      const invCol = tx.findCollectionByNameOrId("fee_invoices");
      studentIds.forEach((sid) => {
        let st;
        try { st = tx.findRecordById("students", String(sid)); } catch (_) { skipped.push({ id: sid, reason: "Student not found" }); return; }
        if (skipExisting && term && session) {
          const dup = tx.findRecordsByFilter(
            "fee_invoices",
            "student_auth_id = {:s} && term = {:t} && session = {:y} && status != 'void'",
            "", 1, 0, { s: st.id, t: term, y: session }
          );
          if (dup.length) { skipped.push({ id: sid, name: st.get("full_name"), reason: "Already billed for " + term + " " + session }); return; }
        }
        const inv = new Record(invCol);
        inv.set("invoice_no", L.nextNumber(tx, "fee_invoices", "invoice_no", "INV-"));
        inv.set("student_auth_id", st.id);
        inv.set("student_name", st.get("full_name"));
        inv.set("school_id", st.get("school_id"));
        inv.set("class_name", st.get("class_name"));
        inv.set("arm", st.get("arm"));
        inv.set("term", term);
        inv.set("session", session);
        inv.set("items", cleanItems);
        inv.set("amount", L.fromKobo(totalK));
        inv.set("amount_paid", 0);
        inv.set("balance", L.fromKobo(totalK));
        inv.set("status", "unpaid");
        if (body.dueDate) inv.set("due_date", L.normDate(body.dueDate));
        inv.set("note", String(body.note || "").slice(0, 300));
        tx.save(inv);

        const lines = [{ account_code: "1200", debit: L.fromKobo(totalK), credit: 0, description: st.get("full_name") + " (" + st.get("school_id") + ")" }];
        Object.keys(byAccount).forEach((code) => lines.push({ account_code: code, debit: 0, credit: L.fromKobo(byAccount[code]), description: inv.get("invoice_no") }));
        const je = L.postEntry(tx, {
          date: body.invoiceDate || new Date().toISOString(),
          memo: "Fees billed — " + st.get("full_name") + (term ? " · " + term : "") + (session ? " " + session : ""),
          reference: inv.get("invoice_no"),
          source: "fee_invoice",
          lines: lines,
          createdBy: e.auth.id,
          createdByName: L.adminName(e),
          relatedId: inv.id,
        });
        inv.set("journal_entry_id", je.id);
        tx.save(inv);
        created.push({ id: inv.id, invoiceNo: inv.get("invoice_no"), name: st.get("full_name") });
      });
    });
    return e.json(200, { created: created, skipped: skipped });
  } catch (err) {
    return e.json(400, { error: String(err && err.message ? err.message : err) });
  }
}, $apis.requireAuth());

routerAdd("POST", "/api/custom/fees/void-invoice", (e) => {
  const L = require(`${__hooks}/lib/ledger.js`);
  try {
    if (!L.isAdmin(e)) return e.json(403, { error: "Only admins can void invoices." });
    const body = e.requestInfo().body || {};
    e.app.runInTransaction((tx) => {
      const inv = tx.findRecordById("fee_invoices", String(body.invoiceId || ""));
      if (inv.get("status") === "void") throw new Error("Invoice is already void.");
      if (Number(inv.get("amount_paid")) > 0) throw new Error("This invoice has payments. Reverse those payments first.");
      const jeId = inv.get("journal_entry_id");
      if (jeId) L.reverseEntry(tx, jeId, { reason: "Invoice " + inv.get("invoice_no") + " voided" + (body.reason ? ": " + body.reason : ""), createdBy: e.auth.id, createdByName: L.adminName(e) });
      inv.set("status", "void");
      inv.set("balance", 0);
      inv.set("note", (inv.get("note") ? inv.get("note") + " · " : "") + "Voided" + (body.reason ? ": " + String(body.reason).slice(0, 150) : ""));
      tx.save(inv);
    });
    return e.json(200, { ok: true });
  } catch (err) {
    return e.json(400, { error: String(err && err.message ? err.message : err) });
  }
}, $apis.requireAuth());

routerAdd("POST", "/api/custom/fees/payment", (e) => {
  const L = require(`${__hooks}/lib/ledger.js`);
  try {
    if (!L.isAdmin(e)) return e.json(403, { error: "Only admins can record payments." });
    const body = e.requestInfo().body || {};
    const methods = { cash: "1000", bank_transfer: "1010", cheque: "1010", pos: "1020", online: "1020" };
    const method = methods[body.method] ? body.method : "cash";
    const deposit = String(body.depositAccount || methods[method]);
    const amtK = L.toKobo(body.amount);
    if (isNaN(amtK) || amtK <= 0) throw new Error("Enter an amount greater than zero.");
    const depAcc = L.findAccount(e.app, deposit);
    if (!depAcc || depAcc.get("type") !== "asset") throw new Error("Deposit account must be a cash/bank (asset) account.");

    let pay = null;
    e.app.runInTransaction((tx) => {
      pay = L.recordFeePayment(tx, {
        invoiceId: body.invoiceId,
        amountK: amtK,
        method: method,
        deposit: deposit,
        reference: body.reference,
        paidOn: body.paidOn,
        receivedByName: L.adminName(e),
        createdBy: e.auth.id,
      });
    });
    return e.json(200, { id: pay.id, receiptNo: pay.get("receipt_no") });
  } catch (err) {
    return e.json(400, { error: String(err && err.message ? err.message : err) });
  }
}, $apis.requireAuth());

routerAdd("POST", "/api/custom/fees/reverse-payment", (e) => {
  const L = require(`${__hooks}/lib/ledger.js`);
  try {
    if (!L.isAdmin(e)) return e.json(403, { error: "Only admins can reverse payments." });
    const body = e.requestInfo().body || {};
    e.app.runInTransaction((tx) => {
      const pay = tx.findRecordById("fee_payments", String(body.paymentId || ""));
      if (pay.get("status") === "reversed") throw new Error("Payment is already reversed.");
      if (pay.get("journal_entry_id")) {
        L.reverseEntry(tx, pay.get("journal_entry_id"), { reason: "Payment " + pay.get("receipt_no") + " reversed" + (body.reason ? ": " + body.reason : ""), createdBy: e.auth.id, createdByName: L.adminName(e) });
      }
      pay.set("status", "reversed");
      tx.save(pay);
      const inv = tx.findRecordById("fee_invoices", pay.get("invoice_id"));
      const paidK = Math.max(0, L.toKobo(inv.get("amount_paid")) - L.toKobo(pay.get("amount")));
      const bal = L.toKobo(inv.get("amount")) - paidK;
      inv.set("amount_paid", L.fromKobo(paidK));
      inv.set("balance", L.fromKobo(bal));
      inv.set("status", paidK === 0 ? "unpaid" : bal <= 0 ? "paid" : "partial");
      tx.save(inv);
    });
    return e.json(200, { ok: true });
  } catch (err) {
    return e.json(400, { error: String(err && err.message ? err.message : err) });
  }
}, $apis.requireAuth());
