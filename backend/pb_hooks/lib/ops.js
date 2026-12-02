/* ============================================================
   Helpers for pb_hooks/ops.pb.js — SMS/WhatsApp (Termii), payroll
   maths (Nigeria Tax Act 2025 PAYE bands) and Paystack settlement.
   Loaded with require() inside each route, like lib/ledger.js.

   Environment variables (Railway → service → Variables):
     TERMII_API_KEY      Termii API key
     TERMII_SENDER_ID    approved sender ID (e.g. "Chuvera")
     TERMII_CHANNEL      "dnd" (default, best delivery for alerts) or "generic"
     TERMII_BASE_URL     default https://api.ng.termii.com
     PAYSTACK_SECRET_KEY sk_live_… / sk_test_…
     PUBLIC_SITE_URL     e.g. https://chuvera-technologies.vercel.app
     SCHOOL_PAYMENTS_EMAIL  fallback email for Paystack receipts
   ============================================================ */

function env(name, fallback) {
  const v = $os.getenv(name);
  return v ? String(v) : fallback || "";
}

/* ---------------- Termii ---------------- */
function termiiConfigured() {
  return !!(env("TERMII_API_KEY") && env("TERMII_SENDER_ID"));
}

/** Sends one message. Returns { ok, response }. Never throws. */
function termiiSend(channel, to, message) {
  const key = env("TERMII_API_KEY");
  const from = env("TERMII_SENDER_ID");
  if (!key || !from) return { ok: false, response: "Termii is not configured (TERMII_API_KEY / TERMII_SENDER_ID)." };
  const base = env("TERMII_BASE_URL", "https://api.ng.termii.com").replace(/\/$/, "");
  const body = {
    api_key: key,
    to: to,
    from: from,
    sms: message,
    type: "plain",
    channel: channel === "whatsapp" ? "whatsapp" : env("TERMII_CHANNEL", "dnd"),
  };
  try {
    const res = $http.send({
      url: base + "/api/sms/send",
      method: "POST",
      body: JSON.stringify(body),
      headers: { "Content-Type": "application/json" },
      timeout: 20,
    });
    const ok = res.statusCode >= 200 && res.statusCode < 300 && !(res.json && res.json.code && res.json.code !== "ok");
    return { ok: ok, response: JSON.stringify(res.json || {}).slice(0, 500) };
  } catch (err) {
    return { ok: false, response: String(err).slice(0, 500) };
  }
}

/** Log + send. Returns true when sent. */
function notify(app, opts) {
  const res = opts.phone ? termiiSend(opts.channel, opts.phone, opts.message) : { ok: false, response: "No phone number" };
  try {
    const rec = new Record(app.findCollectionByNameOrId("notifications_log"));
    rec.set("channel", opts.channel === "whatsapp" ? "whatsapp" : "sms");
    rec.set("purpose", String(opts.purpose || "custom").slice(0, 60));
    rec.set("recipient", opts.phone || "");
    rec.set("recipient_name", String(opts.name || "").slice(0, 120));
    rec.set("message", String(opts.message || "").slice(0, 1000));
    rec.set("status", !opts.phone ? "skipped" : res.ok ? "sent" : "failed");
    rec.set("provider_response", res.response);
    rec.set("sent_by_name", opts.sentBy || "");
    app.save(rec);
  } catch (_) {}
  return res.ok;
}

/* ---------------- Payroll ---------------- */
// Nigeria Tax Act 2025 (effective 1 Jan 2026), annual chargeable income.
const PAYE_BANDS = [
  [800000, 0],
  [2200000, 0.15],
  [9000000, 0.18],
  [13000000, 0.21],
  [25000000, 0.23],
  [Infinity, 0.25],
];
const MIN_WAGE_MONTHLY = 70000; // national minimum wage earners are exempt

function r2(n) { return Math.round((Number(n) || 0) * 100) / 100; }

function annualTax(chargeable) {
  let left = Math.max(0, chargeable);
  let tax = 0;
  for (let i = 0; i < PAYE_BANDS.length && left > 0; i++) {
    const slice = Math.min(left, PAYE_BANDS[i][0]);
    tax += slice * PAYE_BANDS[i][1];
    left -= slice;
  }
  return tax;
}

/** profile -> one month's payslip line. Mirrors js/payroll.js. */
function payLine(p) {
  const basic = Number(p.basic) || 0;
  const housing = Number(p.housing) || 0;
  const transport = Number(p.transport) || 0;
  const other = Number(p.other_allowance) || 0;
  const gross = basic + housing + transport + other;
  const pensionBase = basic + housing + transport;
  const pension = p.pension ? pensionBase * 0.08 : 0;
  const employerPension = p.pension ? pensionBase * 0.1 : 0;
  const nhf = p.nhf ? basic * 0.025 : 0;
  const rentRelief = Math.min((Number(p.annual_rent) || 0) * 0.2, 500000);
  const chargeable = gross * 12 - pension * 12 - nhf * 12 - rentRelief;
  let paye = gross <= MIN_WAGE_MONTHLY ? 0 : annualTax(chargeable) / 12;
  if (p.paye_override !== undefined && p.paye_override !== null && p.paye_override !== "") paye = Number(p.paye_override) || 0;
  const otherDed = Number(p.other_deduction) || 0;
  const net = gross - pension - nhf - paye - otherDed;
  return {
    staff_id: p.staff_id, staff_name: p.staff_name, school_id: p.school_id, category: p.category,
    basic: r2(basic), housing: r2(housing), transport: r2(transport), other_allowance: r2(other),
    gross: r2(gross), pension: r2(pension), employer_pension: r2(employerPension), nhf: r2(nhf),
    paye: r2(paye), other_deduction: r2(otherDed), net: r2(net),
    bank_name: p.bank_name || "", account_number: p.account_number || "", account_name: p.account_name || "",
  };
}

/* ---------------- Paystack ---------------- */
function paystackConfigured() { return !!env("PAYSTACK_SECRET_KEY"); }

function paystackCall(method, path, body) {
  const res = $http.send({
    url: env("PAYSTACK_API_BASE", "https://api.paystack.co").replace(/\/$/, "") + path,
    method: method,
    body: body ? JSON.stringify(body) : "",
    headers: { Authorization: "Bearer " + env("PAYSTACK_SECRET_KEY"), "Content-Type": "application/json" },
    timeout: 30,
  });
  return { status: res.statusCode, json: res.json || {} };
}

/**
 * Ask Paystack about a reference and, if it succeeded for the amount we
 * expected, record the fee payment once. Safe to call repeatedly (from
 * the callback page AND the webhook): an already-settled reference is
 * returned unchanged. Returns { status, receiptNo }.
 */
function settlePaystack(app, reference) {
  const L = require(`${__hooks}/lib/ledger.js`);
  let op;
  try {
    op = app.findFirstRecordByFilter("online_payments", "reference = {:r}", { r: String(reference) });
  } catch (_) {
    throw new Error("Unknown payment reference.");
  }
  if (op.get("status") === "success") return { status: "success", receiptNo: op.get("receipt_no") };

  const v = paystackCall("GET", "/transaction/verify/" + encodeURIComponent(reference));
  const d = (v.json && v.json.data) || {};
  if (!v.json.status || d.status !== "success") {
    if (d.status && d.status !== "ongoing" && d.status !== "pending" && d.status !== "abandoned") {
      op.set("status", "failed");
      op.set("gateway_response", String(d.gateway_response || d.status || "").slice(0, 200));
      app.save(op);
    }
    return { status: d.status === "failed" ? "failed" : "pending" };
  }
  const expectedK = L.toKobo(op.get("amount"));
  if (Number(d.amount) !== expectedK || String(d.currency || "NGN") !== "NGN") {
    op.set("status", "failed");
    op.set("gateway_response", "Amount mismatch: paid " + d.amount + " kobo, expected " + expectedK);
    app.save(op);
    return { status: "failed" };
  }

  let receiptNo = "";
  app.runInTransaction((tx) => {
    const fresh = tx.findRecordById("online_payments", op.id);
    if (fresh.get("status") === "success") { receiptNo = fresh.get("receipt_no"); return; }
    const inv = tx.findRecordById("fee_invoices", fresh.get("invoice_id"));
    // If the bill was reduced/paid meanwhile, never fail a real payment:
    // record what fits and leave any excess visible in the note.
    const balK = L.toKobo(inv.get("balance"));
    const amtK = Math.min(expectedK, balK);
    let pay = null;
    if (amtK > 0) {
      pay = L.recordFeePayment(tx, {
        invoiceId: inv.id, amountK: amtK, method: "online", deposit: "1020",
        reference: "Paystack " + reference, paidOn: d.paid_at || new Date().toISOString(),
        receivedByName: "Paystack", createdBy: "",
      });
    }
    const feeK = Number(d.fees) || 0;
    if (feeK > 0) {
      L.postEntry(tx, {
        date: d.paid_at, memo: "Paystack charges — " + reference, reference: reference, source: "expense",
        lines: [{ account_code: "5610", debit: L.fromKobo(feeK) }, { account_code: "1020", credit: L.fromKobo(feeK) }],
        createdByName: "Paystack",
      });
    }
    fresh.set("status", "success");
    fresh.set("payment_id", pay ? pay.id : "");
    fresh.set("receipt_no", pay ? pay.get("receipt_no") : "");
    fresh.set("gateway_response", (String(d.gateway_response || "Successful") + (amtK < expectedK ? " · overpaid by ₦" + L.fromKobo(expectedK - amtK) + " — refund or credit manually" : "")).slice(0, 200));
    tx.save(fresh);
    receiptNo = fresh.get("receipt_no");
  });
  return { status: "success", receiptNo: receiptNo };
}

module.exports = {
  env: env,
  termiiConfigured: termiiConfigured,
  termiiSend: termiiSend,
  notify: notify,
  payLine: payLine,
  annualTax: annualTax,
  paystackConfigured: paystackConfigured,
  paystackCall: paystackCall,
  settlePaystack: settlePaystack,
};
