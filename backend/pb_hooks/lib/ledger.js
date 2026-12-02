/* ============================================================
   Shared helpers for pb_hooks/finance.pb.js.
   Loaded with require(`${__hooks}/lib/ledger.js`) INSIDE each route
   handler (PocketBase's JSVM doesn't share top-level bindings across
   handlers, but require() inside a handler is the supported way to
   reuse code).

   Money is validated in kobo (integer) so 0.1 + 0.2 style float
   drift can never let an unbalanced entry through, then stored in
   naira with 2 decimals.
   ============================================================ */

function toKobo(v) {
  const n = Number(v);
  if (!isFinite(n)) return NaN;
  return Math.round(n * 100);
}

function fromKobo(k) {
  return Math.round(k) / 100;
}

function isAdmin(e) {
  return !!e.auth && e.auth.collection().name === "admins";
}

function adminName(e) {
  if (!e.auth) return "";
  return e.auth.get("full_name") || e.auth.get("name") || e.auth.get("email") || "Admin";
}

/** "2026-12-02" -> "2026-12-02 12:00:00.000Z" (midday UTC so the
 * calendar date never shifts when shown in a local timezone). */
function normDate(v) {
  const s = String(v || "").trim();
  const m = s.match(/^(\d{4}-\d{2}-\d{2})/);
  if (m) return m[1] + " 12:00:00.000Z";
  const d = new Date();
  return d.toISOString().slice(0, 10) + " 12:00:00.000Z";
}

/** Next zero-padded document number, e.g. JE-000124. Sorted by the
 * number field itself (zero-padded, so text sort = numeric sort). */
function nextNumber(app, collection, field, prefix) {
  let n = 0;
  try {
    const recs = app.findRecordsByFilter(collection, field + " != ''", "-" + field, 1, 0);
    if (recs.length) {
      const m = String(recs[0].get(field)).match(/(\d+)$/);
      if (m) n = parseInt(m[1], 10);
    }
  } catch (_) {}
  return prefix + String(n + 1).padStart(6, "0");
}

function findAccount(app, code) {
  try {
    return app.findFirstRecordByFilter("gl_accounts", "code = {:c}", { c: String(code) });
  } catch (_) {
    return null;
  }
}

/**
 * Validate + save one balanced journal entry. Throws an Error with a
 * human-readable message on any problem (caller is inside a
 * transaction, so a throw rolls everything back).
 *
 * lines: [{ account_code, debit, credit, description }]
 */
function postEntry(app, opts) {
  const raw = Array.isArray(opts.lines) ? opts.lines : [];
  if (raw.length < 2) throw new Error("A journal entry needs at least two lines.");

  let dr = 0;
  let cr = 0;
  const clean = [];
  const codes = {};
  for (let i = 0; i < raw.length; i++) {
    const l = raw[i] || {};
    const code = String(l.account_code || "").trim();
    const d = toKobo(l.debit || 0);
    const c = toKobo(l.credit || 0);
    if (!code) throw new Error("Line " + (i + 1) + ": choose an account.");
    if (isNaN(d) || isNaN(c) || d < 0 || c < 0) throw new Error("Line " + (i + 1) + ": amounts must be positive numbers.");
    if ((d > 0) === (c > 0)) throw new Error("Line " + (i + 1) + ": enter either a debit or a credit, not both (and not neither).");
    const acc = findAccount(app, code);
    if (!acc) throw new Error("Line " + (i + 1) + ": account " + code + " doesn't exist.");
    if (!acc.get("is_active") && !opts.allowInactive) throw new Error("Line " + (i + 1) + ": account " + code + " is inactive.");
    dr += d;
    cr += c;
    codes[code] = true;
    clean.push({
      account_code: code,
      account_name: acc.get("name"),
      account_type: acc.get("type"),
      debit: fromKobo(d),
      credit: fromKobo(c),
      description: String(l.description || "").slice(0, 300),
    });
  }
  if (dr !== cr) {
    throw new Error("Entry doesn't balance: debits ₦" + fromKobo(dr).toFixed(2) + " vs credits ₦" + fromKobo(cr).toFixed(2) + ".");
  }
  if (dr === 0) throw new Error("Entry total can't be zero.");

  const col = app.findCollectionByNameOrId("gl_journal_entries");
  const rec = new Record(col);
  rec.set("entry_no", nextNumber(app, "gl_journal_entries", "entry_no", "JE-"));
  rec.set("date", normDate(opts.date));
  rec.set("memo", String(opts.memo || "").slice(0, 500));
  rec.set("reference", String(opts.reference || "").slice(0, 120));
  rec.set("source", opts.source || "manual");
  rec.set("status", "posted");
  rec.set("lines", clean);
  rec.set("account_codes", "," + Object.keys(codes).join(",") + ",");
  rec.set("total", fromKobo(dr));
  rec.set("created_by", opts.createdBy || "");
  rec.set("created_by_name", opts.createdByName || "");
  rec.set("reversal_of", opts.reversalOf || "");
  rec.set("related_id", opts.relatedId || "");
  app.save(rec);
  return rec;
}

/** Post the mirror image of an entry and mark the original reversed. */
function reverseEntry(app, entryId, opts) {
  const orig = app.findRecordById("gl_journal_entries", entryId);
  if (orig.get("status") === "reversed") throw new Error("Entry " + orig.get("entry_no") + " is already reversed.");
  const lines = readJson(orig, "lines", []).map(function (l) {
    return { account_code: l.account_code, debit: l.credit, credit: l.debit, description: l.description };
  });
  const rev = postEntry(app, {
    date: opts.date || new Date().toISOString(),
    memo: "Reversal of " + orig.get("entry_no") + (opts.reason ? " — " + opts.reason : ""),
    reference: orig.get("reference"),
    source: "reversal",
    lines: lines,
    createdBy: opts.createdBy,
    createdByName: opts.createdByName,
    reversalOf: orig.id,
    allowInactive: true,
    relatedId: orig.get("related_id"),
  });
  orig.set("status", "reversed");
  orig.set("reversed_by", rev.id);
  app.save(orig);
  return rev;
}

/** JSON fields read in the JSVM come back as types.JSONRaw (bytes);
 * getString() gives the JSON text, which we parse into plain JS. */
function readJson(rec, field, fallback) {
  try {
    const s = rec.getString(field);
    if (!s) return fallback;
    const v = JSON.parse(s);
    return v === null ? fallback : v;
  } catch (_) {
    return fallback;
  }
}

/**
 * Record a payment against an invoice + post Dr deposit / Cr 1200, and
 * update the invoice. Shared by the bursar route and Paystack.
 * opts: { invoiceId, amountK, method, deposit, reference, paidOn,
 *         receivedByName, createdBy }
 */
function recordFeePayment(app, opts) {
  const inv = app.findRecordById("fee_invoices", String(opts.invoiceId || ""));
  if (inv.get("status") === "void") throw new Error("Can't pay a void invoice.");
  const amtK = opts.amountK;
  if (!(amtK > 0)) throw new Error("Enter an amount greater than zero.");
  const balK = toKobo(inv.get("balance"));
  if (amtK > balK) throw new Error("Amount is more than the outstanding balance (₦" + fromKobo(balK).toFixed(2) + ").");
  const depAcc = findAccount(app, opts.deposit);
  if (!depAcc || depAcc.get("type") !== "asset") throw new Error("Deposit account must be a cash/bank (asset) account.");

  const pay = new Record(app.findCollectionByNameOrId("fee_payments"));
  pay.set("receipt_no", nextNumber(app, "fee_payments", "receipt_no", "RCT-"));
  pay.set("invoice_id", inv.id);
  pay.set("invoice_no", inv.get("invoice_no"));
  pay.set("student_auth_id", inv.get("student_auth_id"));
  pay.set("student_name", inv.get("student_name"));
  pay.set("school_id", inv.get("school_id"));
  pay.set("class_name", inv.get("class_name"));
  pay.set("amount", fromKobo(amtK));
  pay.set("method", opts.method);
  pay.set("deposit_account", String(opts.deposit));
  pay.set("reference", String(opts.reference || "").slice(0, 120));
  pay.set("paid_on", normDate(opts.paidOn));
  pay.set("status", "posted");
  pay.set("received_by_name", opts.receivedByName || "");
  app.save(pay);

  const je = postEntry(app, {
    date: opts.paidOn,
    memo: "Fees received — " + inv.get("student_name") + " (" + inv.get("invoice_no") + ")",
    reference: pay.get("receipt_no"),
    source: "fee_payment",
    lines: [
      { account_code: String(opts.deposit), debit: fromKobo(amtK), credit: 0, description: String(opts.method).replace("_", " ") + (opts.reference ? " · " + opts.reference : "") },
      { account_code: "1200", debit: 0, credit: fromKobo(amtK), description: inv.get("student_name") },
    ],
    createdBy: opts.createdBy || "",
    createdByName: opts.receivedByName || "",
    relatedId: pay.id,
  });
  pay.set("journal_entry_id", je.id);
  app.save(pay);

  const paidK = toKobo(inv.get("amount_paid")) + amtK;
  const newBal = toKobo(inv.get("amount")) - paidK;
  inv.set("amount_paid", fromKobo(paidK));
  inv.set("balance", fromKobo(newBal));
  inv.set("status", newBal <= 0 ? "paid" : "partial");
  app.save(inv);
  return pay;
}

/** "0803 123 4567" / "+2348031234567" / "8031234567" -> "2348031234567" */
function normPhone(v) {
  let p = String(v || "").replace(/[^0-9]/g, "");
  if (!p) return "";
  if (p.indexOf("234") === 0) return p;
  if (p.charAt(0) === "0") return "234" + p.slice(1);
  if (p.length === 10) return "234" + p;
  return p;
}

/** Any multi-value field (JSON array or relation/select slice) -> plain JS array of strings. */
function arr(rec, field) {
  try {
    const raw = rec.getString(field);
    if (raw && raw.charAt(0) === "[") return JSON.parse(raw).map(String);
  } catch (_) {}
  try {
    const v = JSON.parse(JSON.stringify(rec.get(field)));
    if (Array.isArray(v)) return v.map(String);
    if (typeof v === "string" && v) return [v];
  } catch (_) {}
  return [];
}

module.exports = {
  arr: arr,
  recordFeePayment: recordFeePayment,
  normPhone: normPhone,
  toKobo: toKobo,
  fromKobo: fromKobo,
  isAdmin: isAdmin,
  adminName: adminName,
  normDate: normDate,
  nextNumber: nextNumber,
  findAccount: findAccount,
  postEntry: postEntry,
  reverseEntry: reverseEntry,
  readJson: readJson,
};
