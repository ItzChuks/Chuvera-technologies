/* ============================================================
   fees-admin.js — School Fees tab on admin.html.
   Invoices + payments are created ONLY through
   /api/custom/fees/* (pb_hooks/finance.pb.js), which posts the
   matching general-ledger entry in the same transaction. Fee
   schedules are plain admin-editable templates.
   ============================================================ */

const FEES = { invoices: [], payments: [], schedules: [], students: [], loaded: false };
let FEE_VIEW = "invoices";
let PAY_INVOICE = null;
let BILL_TARGET = "class";
const BILL_PICKED = new Set();

async function loadFeesData(force = false) {
  if (FEES.loaded && !force) return;
  const [invoices, payments, schedules, students] = await Promise.all([
    pbAll("fee_invoices", { sort: "-created" }),
    pbAll("fee_payments", { sort: "-paid_on,-created" }),
    pbAll("fee_schedules", { sort: "name" }),
    pbAll("students", { sort: "full_name", fields: "id,full_name,school_id,class_name,arm" }),
  ]);
  Object.assign(FEES, { invoices, payments, schedules, students, loaded: true });
}

async function loadFeesTab(force = false) {
  const t = currentTermInfo();
  const sess = document.getElementById("fee-f-session");
  if (!sess.dataset.init) {
    sess.dataset.init = "1";
    sess.value = t.session;
    document.getElementById("fee-f-term").value = t.term;
  }
  if (!FEES.loaded || force) document.getElementById("fee-invoices-body").innerHTML = `<tr><td colspan="9"><div class="skeleton h-10 rounded-lg"></div></td></tr>`;
  try {
    await loadFeesData(force);
  } catch (err) {
    console.error(err);
    document.getElementById("fee-invoices-body").innerHTML = `<tr><td colspan="9">${financeSetupHint(err)}</td></tr>`;
    return;
  }
  populateFeeClassFilters();
  renderFees();
}

function populateFeeClassFilters() {
  const classes = [...new Set([...(CLASSES_CACHE || []).map((c) => c.name), ...FEES.students.map((s) => s.class_name).filter(Boolean)])].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
  const sel = document.getElementById("fee-f-class");
  const cur = sel.value;
  sel.innerHTML = `<option value="">All classes</option>` + classes.map((c) => `<option ${c === cur ? "selected" : ""}>${escapeHtml(c)}</option>`).join("");
  const opts = classes.map((c) => `<option>${escapeHtml(c)}</option>`).join("");
  document.getElementById("bill-class").innerHTML = opts;
  document.getElementById("sched-class").innerHTML = `<option value="">Any class</option>` + opts;
}

function feeFilters() {
  return {
    term: document.getElementById("fee-f-term").value,
    session: document.getElementById("fee-f-session").value.trim(),
    cls: document.getElementById("fee-f-class").value,
    status: document.getElementById("fee-f-status").value,
    q: document.getElementById("fee-search").value.trim().toLowerCase(),
  };
}

function filteredInvoices() {
  const f = feeFilters();
  return FEES.invoices.filter((i) =>
    (!f.term || i.term === f.term) &&
    (!f.session || i.session === f.session) &&
    (!f.cls || i.class_name === f.cls) &&
    (!f.status || i.status === f.status) &&
    (!f.q || `${i.student_name} ${i.school_id} ${i.invoice_no}`.toLowerCase().includes(f.q)));
}

function filteredPayments() {
  const f = feeFilters();
  const invIds = new Set(FEES.invoices.filter((i) => (!f.term || i.term === f.term) && (!f.session || i.session === f.session)).map((i) => i.id));
  return FEES.payments.filter((p) =>
    invIds.has(p.invoice_id) &&
    (!f.cls || p.class_name === f.cls) &&
    (!f.q || `${p.student_name} ${p.school_id} ${p.receipt_no} ${p.invoice_no} ${p.reference}`.toLowerCase().includes(f.q)));
}

const STATUS_PILL = { paid: "pill-ok", partial: "pill-warn", unpaid: "pill-bad", void: "pill-gray" };
const STATUS_LABEL = { paid: "Paid", partial: "Part-paid", unpaid: "Unpaid", void: "Void" };

function renderFees() {
  const inv = filteredInvoices();
  const live = inv.filter((i) => i.status !== "void");
  const billed = live.reduce((s, i) => s + (Number(i.amount) || 0), 0);
  const paid = live.reduce((s, i) => s + (Number(i.amount_paid) || 0), 0);
  const bal = live.reduce((s, i) => s + (Number(i.balance) || 0), 0);
  const today = todayIso();
  const overdue = live.filter((i) => Number(i.balance) > 0 && i.due_date && String(i.due_date).slice(0, 10) < today);
  const set = (id, v) => (document.getElementById(id).textContent = v);
  set("fee-s-billed", naira(billed, { compact: true }));
  set("fee-s-count", `${live.length} invoice${live.length === 1 ? "" : "s"}`);
  set("fee-s-paid", naira(paid, { compact: true }));
  set("fee-s-rate", billed ? `${Math.round((paid / billed) * 100)}% collection rate` : "—");
  set("fee-s-balance", naira(bal, { compact: true }));
  const debtors = new Set(live.filter((i) => Number(i.balance) > 0).map((i) => i.student_auth_id)).size;
  set("fee-s-debtors", `${debtors} student${debtors === 1 ? "" : "s"} owing`);
  set("fee-s-overdue", naira(overdue.reduce((s, i) => s + Number(i.balance), 0), { compact: true }));

  document.getElementById("fee-invoices-wrap").classList.toggle("hidden", FEE_VIEW !== "invoices");
  document.getElementById("fee-payments-wrap").classList.toggle("hidden", FEE_VIEW !== "payments");

  document.getElementById("fee-invoices-body").innerHTML = inv.length ? inv.map((i) => {
    const late = Number(i.balance) > 0 && i.due_date && String(i.due_date).slice(0, 10) < today && i.status !== "void";
    return `<tr class="${i.status === "void" ? "opacity-55" : ""}">
      <td class="font-idmono text-[12.5px] whitespace-nowrap">${escapeHtml(i.invoice_no)}</td>
      <td><div class="font-medium">${escapeHtml(i.student_name)}</div><div class="text-[11.5px] text-ink/45 font-idmono">${escapeHtml(i.school_id || "")}</div></td>
      <td class="whitespace-nowrap">${escapeHtml(`${i.class_name || ""}${i.arm ? " " + i.arm : ""}`)}</td>
      <td class="whitespace-nowrap text-[12.5px]">${escapeHtml(i.term || "")}<div class="text-ink/45">${escapeHtml(i.session || "")}</div></td>
      <td class="num">${naira(i.amount)}</td>
      <td class="num">${naira(i.amount_paid)}</td>
      <td class="num font-semibold ${Number(i.balance) > 0 ? "text-red-700" : ""}">${naira(i.balance)}</td>
      <td><span class="pill ${STATUS_PILL[i.status]}">${STATUS_LABEL[i.status]}</span>${late ? `<div class="text-[11px] text-red-600 mt-0.5">Overdue</div>` : ""}</td>
      <td class="num whitespace-nowrap">
        ${i.status !== "void" && Number(i.balance) > 0 ? `<button type="button" class="btn btn-primary btn-sm" data-fee-pay="${i.id}">Pay</button>` : ""}
        <button type="button" class="btn btn-ghost btn-sm" data-fee-pdf="${i.id}" title="Download invoice">${iconSvg("download")}</button>
        ${i.status !== "void" && !Number(i.amount_paid) ? `<button type="button" class="btn btn-danger btn-sm" data-fee-void="${i.id}" title="Void invoice">Void</button>` : ""}
      </td></tr>`;
  }).join("") : `<tr><td colspan="9"><div class="empty">${iconSvg("receipt")}No invoices match these filters. Click <b>Bill students</b> to raise this term's fees.</div></td></tr>`;

  const pays = filteredPayments();
  document.getElementById("fee-payments-body").innerHTML = pays.length ? pays.map((p) => `
    <tr class="${p.status === "reversed" ? "opacity-55" : ""}">
      <td class="font-idmono text-[12.5px]">${escapeHtml(p.receipt_no)}</td>
      <td class="whitespace-nowrap">${fmtDate(p.paid_on)}</td>
      <td><div class="font-medium">${escapeHtml(p.student_name)}</div><div class="text-[11.5px] text-ink/45">${escapeHtml(p.class_name || "")}</div></td>
      <td class="font-idmono text-[12.5px]">${escapeHtml(p.invoice_no)}</td>
      <td class="capitalize">${escapeHtml(String(p.method).replace("_", " "))}${p.reference ? `<div class="text-[11.5px] text-ink/45 normal-case">${escapeHtml(p.reference)}</div>` : ""}</td>
      <td class="num font-semibold">${naira(p.amount)}</td>
      <td>${p.status === "reversed" ? `<span class="pill pill-gray">Reversed</span>` : `<span class="pill pill-ok">Posted</span>`}</td>
      <td class="num whitespace-nowrap">
        <button type="button" class="btn btn-ghost btn-sm" data-rcpt-pdf="${p.id}">${iconSvg("receipt")} Receipt</button>
        ${p.status !== "reversed" ? `<button type="button" class="btn btn-danger btn-sm" data-pay-reverse="${p.id}">Reverse</button>` : ""}
      </td></tr>`).join("") : `<tr><td colspan="8"><div class="empty">${iconSvg("wallet")}No payments match these filters.</div></td></tr>`;
}

/* ---------- Table actions ---------- */
document.getElementById("tab-fees")?.addEventListener("click", async (e) => {
  const pay = e.target.closest("[data-fee-pay]");
  if (pay) return openPaymentDialog(FEES.invoices.find((i) => i.id === pay.dataset.feePay));
  const pdf = e.target.closest("[data-fee-pdf]");
  if (pdf) {
    const inv = FEES.invoices.find((i) => i.id === pdf.dataset.feePdf);
    try { downloadInvoicePdf(inv, FEES.payments.filter((p) => p.invoice_id === inv.id)); } catch (err) { toast(err.message, "error"); }
    return;
  }
  const rc = e.target.closest("[data-rcpt-pdf]");
  if (rc) {
    const p = FEES.payments.find((x) => x.id === rc.dataset.rcptPdf);
    try { downloadReceiptPdf(p, FEES.invoices.find((i) => i.id === p.invoice_id)); } catch (err) { toast(err.message, "error"); }
    return;
  }
  const vd = e.target.closest("[data-fee-void]");
  if (vd) {
    const inv = FEES.invoices.find((i) => i.id === vd.dataset.feeVoid);
    const ok = await confirmModal({ title: `Void ${inv.invoice_no}?`, message: `${inv.student_name} will no longer owe ${naira(inv.amount)} for this bill. The ledger entry is reversed automatically.`, confirmLabel: "Void invoice", danger: true });
    if (!ok) return;
    try { await pbPost("/api/custom/fees/void-invoice", { invoiceId: inv.id }); toast("Invoice voided."); await afterFeeChange(); } catch (err) { toast(err.message, "error"); }
    return;
  }
  const rv = e.target.closest("[data-pay-reverse]");
  if (rv) {
    const p = FEES.payments.find((x) => x.id === rv.dataset.payReverse);
    const ok = await confirmModal({ title: `Reverse ${p.receipt_no}?`, message: `Use this for a bounced transfer or a payment recorded by mistake. ${naira(p.amount)} goes back onto ${p.student_name}'s balance and the ledger entry is reversed.`, confirmLabel: "Reverse payment", danger: true });
    if (!ok) return;
    try { await pbPost("/api/custom/fees/reverse-payment", { paymentId: p.id }); toast("Payment reversed."); await afterFeeChange(); } catch (err) { toast(err.message, "error"); }
  }
});

async function afterFeeChange() {
  await loadFeesData(true);
  renderFees();
  if (typeof refreshFinanceViews === "function") { FIN.loaded = false; }
  if (!document.getElementById("tab-overview").classList.contains("hidden")) loadFinanceOverview();
}

document.querySelectorAll("#fee-view-seg button").forEach((b) => b.addEventListener("click", () => {
  FEE_VIEW = b.dataset.view;
  document.querySelectorAll("#fee-view-seg button").forEach((x) => x.classList.toggle("on", x === b));
  renderFees();
}));
["fee-f-term", "fee-f-class", "fee-f-status"].forEach((id) => document.getElementById(id)?.addEventListener("change", renderFees));
document.getElementById("fee-f-session")?.addEventListener("input", debounce(renderFees, 300));
document.getElementById("fee-search")?.addEventListener("input", debounce(renderFees, 200));

document.getElementById("fee-export")?.addEventListener("click", () => {
  if (FEE_VIEW === "invoices") {
    csvDownload("fee-invoices.csv", ["Invoice", "Student", "Student ID", "Class", "Arm", "Term", "Session", "Amount", "Paid", "Balance", "Status", "Due"],
      filteredInvoices().map((i) => [i.invoice_no, i.student_name, i.school_id, i.class_name, i.arm, i.term, i.session, i.amount, i.amount_paid, i.balance, i.status, String(i.due_date || "").slice(0, 10)]));
  } else {
    csvDownload("fee-payments.csv", ["Receipt", "Date", "Student", "Student ID", "Class", "Invoice", "Method", "Reference", "Amount", "Status"],
      filteredPayments().map((p) => [p.receipt_no, String(p.paid_on).slice(0, 10), p.student_name, p.school_id, p.class_name, p.invoice_no, p.method, p.reference, p.amount, p.status]));
  }
});
document.getElementById("fee-export-debtors")?.addEventListener("click", () => {
  const map = {};
  filteredInvoices().filter((i) => i.status !== "void" && Number(i.balance) > 0).forEach((i) => {
    const k = i.student_auth_id;
    map[k] = map[k] || { name: i.student_name, id: i.school_id, cls: `${i.class_name || ""} ${i.arm || ""}`.trim(), owed: 0, n: 0 };
    map[k].owed += Number(i.balance); map[k].n++;
  });
  const rows = Object.values(map).sort((a, b) => b.owed - a.owed);
  if (!rows.length) return toast("No debtors for these filters 🎉");
  // Guardian phone for follow-up calls, from the full student list where available
  csvDownload("fee-debtors.csv", ["Student", "Student ID", "Class", "Open invoices", "Amount owed"], rows.map((r) => [r.name, r.id, r.cls, r.n, r.owed.toFixed(2)]));
});

/* ---------- Record payment ---------- */
function openPaymentDialog(inv) {
  PAY_INVOICE = inv || null;
  const pickWrap = document.getElementById("pay-invoice-pick-wrap");
  pickWrap.classList.toggle("hidden", !!inv);
  document.getElementById("pay-invoice-search").value = "";
  document.getElementById("pay-invoice-list").innerHTML = FEES.invoices
    .filter((i) => i.status !== "void" && Number(i.balance) > 0)
    .map((i) => `<option value="${escapeHtml(i.invoice_no)} — ${escapeHtml(i.student_name)} (${escapeHtml(i.school_id || "")}) · owes ${naira(i.balance)}">`).join("");
  document.getElementById("pay-date").value = todayIso();
  document.getElementById("pay-ref").value = "";
  document.getElementById("pay-method").value = "bank_transfer";
  fillPayAccounts();
  showPayInvoice();
  openDlg("dlg-pay");
}

function fillPayAccounts() {
  const defaults = { cash: "1000", bank_transfer: "1010", cheque: "1010", pos: "1020", online: "1020" };
  const method = document.getElementById("pay-method").value;
  const accs = (FIN.loaded ? FIN.accounts : []).filter((a) => a.type === "asset" && /^10/.test(a.code) && a.is_active);
  const list = accs.length ? accs : [{ code: "1000", name: "Cash on Hand" }, { code: "1010", name: "Bank — Main Account" }, { code: "1020", name: "Bank — POS & Online Collections" }];
  document.getElementById("pay-account").innerHTML = list.map((a) => `<option value="${a.code}" ${a.code === defaults[method] ? "selected" : ""}>${a.code} · ${escapeHtml(a.name)}</option>`).join("");
}

function showPayInvoice() {
  const box = document.getElementById("pay-invoice-summary");
  if (!PAY_INVOICE) { box.classList.add("hidden"); document.getElementById("pay-amount").value = ""; return; }
  const i = PAY_INVOICE;
  box.classList.remove("hidden");
  box.innerHTML = `<div class="flex justify-between gap-3"><div><p class="font-semibold">${escapeHtml(i.student_name)}</p><p class="text-xs text-ink/50">${escapeHtml(i.invoice_no)} · ${escapeHtml(i.class_name || "")} · ${escapeHtml(i.term || "")} ${escapeHtml(i.session || "")}</p></div><div class="text-right"><p class="text-xs text-ink/50">Balance</p><p class="font-display font-bold text-red-700">${naira(i.balance)}</p></div></div>`;
  document.getElementById("pay-amount").value = Number(i.balance).toFixed(2);
  document.getElementById("pay-sub").textContent = `Paid so far: ${naira(i.amount_paid)} of ${naira(i.amount)}`;
}

document.getElementById("pay-invoice-search")?.addEventListener("input", (e) => {
  const no = e.target.value.split(" — ")[0].trim();
  PAY_INVOICE = FEES.invoices.find((i) => i.invoice_no === no) || null;
  showPayInvoice();
});
document.getElementById("pay-method")?.addEventListener("change", fillPayAccounts);
document.getElementById("pay-submit")?.addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
  if (!PAY_INVOICE) return toast("Pick an invoice first.", "error");
  const amount = Number(document.getElementById("pay-amount").value);
  if (!(amount > 0)) return toast("Enter the amount received.", "error");
  try {
    const res = await pbPost("/api/custom/fees/payment", {
      invoiceId: PAY_INVOICE.id,
      amount,
      method: document.getElementById("pay-method").value,
      depositAccount: document.getElementById("pay-account").value,
      reference: document.getElementById("pay-ref").value.trim(),
      paidOn: document.getElementById("pay-date").value,
    });
    toast(`Payment recorded — ${res.receiptNo}.`);
    closeDlg("dlg-pay");
    await afterFeeChange();
    const p = FEES.payments.find((x) => x.id === res.id);
    if (p && (await confirmModal({ title: "Print receipt?", message: `Download receipt ${res.receiptNo} for ${p.student_name}?`, confirmLabel: "Download" }))) {
      downloadReceiptPdf(p, FEES.invoices.find((i) => i.id === p.invoice_id));
    }
  } catch (err) {
    toast(err.message, "error");
  }
}));

/* ---------- Bill students ---------- */
function itemRowHtml(it = {}) {
  const incomeOpts = (FIN.loaded ? FIN.accounts.filter((a) => a.type === "income" && a.is_active) : [{ code: "4000", name: "Tuition Fees" }])
    .map((a) => `<option value="${a.code}" ${a.code === (it.account_code || "4000") ? "selected" : ""}>${a.code} · ${escapeHtml(a.name)}</option>`).join("");
  return `<div class="grid grid-cols-[1fr_200px_130px_28px] gap-2 items-center fee-item max-sm:grid-cols-2">
    <input class="inp fi-desc" placeholder="e.g. Tuition" value="${escapeHtml(it.description || "")}" />
    <select class="sel fi-acc">${incomeOpts}</select>
    <input class="inp fi-amt text-right" type="number" min="0" step="0.01" placeholder="0.00" value="${it.amount || ""}" />
    <button type="button" class="text-ink/35 hover:text-red-600 text-lg fi-del" aria-label="Remove">✕</button>
  </div>`;
}
function readItems(containerId) {
  return [...document.querySelectorAll(`#${containerId} .fee-item`)].map((r) => ({
    description: r.querySelector(".fi-desc").value.trim(),
    account_code: r.querySelector(".fi-acc").value,
    amount: Number(r.querySelector(".fi-amt").value) || 0,
  })).filter((i) => i.description || i.amount);
}
function itemsTotal(containerId) { return readItems(containerId).reduce((s, i) => s + i.amount, 0); }

function billTargets() {
  if (BILL_TARGET === "pick") return [...BILL_PICKED];
  const cls = document.getElementById("bill-class").value;
  const arm = document.getElementById("bill-arm").value;
  return FEES.students.filter((s) => s.class_name === cls && (!arm || s.arm === arm)).map((s) => s.id);
}
function updateBillSummary() {
  const n = billTargets().length;
  const per = itemsTotal("bill-items");
  document.getElementById("bill-total").textContent = naira(per);
  document.getElementById("bill-count").textContent = `${n} student${n === 1 ? "" : "s"} selected · total to bill ${naira(per * n)}`;
}
function fillBillArms() {
  const cls = document.getElementById("bill-class").value;
  const arms = [...new Set(FEES.students.filter((s) => s.class_name === cls).map((s) => s.arm).filter(Boolean))].sort();
  document.getElementById("bill-arm").innerHTML = `<option value="">All arms</option>` + arms.map((a) => `<option>${escapeHtml(a)}</option>`).join("");
}
function renderBillPick() {
  const q = document.getElementById("bill-pick-search").value.trim().toLowerCase();
  const list = FEES.students.filter((s) => !q || `${s.full_name} ${s.school_id} ${s.class_name}`.toLowerCase().includes(q)).slice(0, 300);
  document.getElementById("bill-pick-list").innerHTML = list.map((s) => `<label class="flex items-center gap-3 px-3 py-2 hover:bg-mint-50 cursor-pointer"><input type="checkbox" data-pick="${s.id}" ${BILL_PICKED.has(s.id) ? "checked" : ""} /><span class="flex-1">${escapeHtml(s.full_name)}</span><span class="text-xs text-ink/45">${escapeHtml(`${s.class_name || ""} ${s.arm || ""}`)}</span><span class="text-xs font-idmono text-ink/40">${escapeHtml(s.school_id || "")}</span></label>`).join("") || `<p class="p-3 text-ink/40">No students found.</p>`;
}

async function openBillDialog() {
  try { await Promise.all([loadFeesData(), loadFinanceData()]); } catch (err) { return toast(err.message, "error"); }
  populateFeeClassFilters();
  const t = currentTermInfo();
  document.getElementById("bill-term").value = t.term;
  document.getElementById("bill-session").value = t.session;
  document.getElementById("bill-date").value = todayIso();
  document.getElementById("bill-due").value = "";
  document.getElementById("bill-note").value = "";
  document.getElementById("bill-schedule").innerHTML = `<option value="">Load from a fee schedule…</option>` + FEES.schedules.map((s) => `<option value="${s.id}">${escapeHtml(s.name)} · ${naira(s.total)}</option>`).join("");
  document.getElementById("bill-items").innerHTML = itemRowHtml({ description: "Tuition", account_code: "4000" });
  BILL_PICKED.clear();
  fillBillArms();
  renderBillPick();
  updateBillSummary();
  openDlg("dlg-bill");
}

document.getElementById("fee-bill-btn")?.addEventListener("click", openBillDialog);
document.querySelector('[data-action="bill"]')?.addEventListener("click", openBillDialog);
document.querySelector('[data-action="payment"]')?.addEventListener("click", async () => {
  try { await Promise.all([loadFeesData(), loadFinanceData()]); } catch (err) { return toast(err.message, "error"); }
  openPaymentDialog(null);
});
document.querySelectorAll("#bill-target-seg button").forEach((b) => b.addEventListener("click", () => {
  BILL_TARGET = b.dataset.target;
  document.querySelectorAll("#bill-target-seg button").forEach((x) => x.classList.toggle("on", x === b));
  document.getElementById("bill-target-class").classList.toggle("hidden", BILL_TARGET !== "class");
  document.getElementById("bill-target-pick").classList.toggle("hidden", BILL_TARGET !== "pick");
  updateBillSummary();
}));
document.getElementById("bill-class")?.addEventListener("change", () => {
  fillBillArms();
  updateBillSummary();
  // Auto-suggest a matching schedule for that class + term
  const cls = document.getElementById("bill-class").value;
  const term = document.getElementById("bill-term").value;
  const match = FEES.schedules.find((s) => s.class_name === cls && (!s.term || s.term === term));
  if (match && !readItems("bill-items").some((i) => i.amount)) { document.getElementById("bill-schedule").value = match.id; loadScheduleIntoBill(match.id); }
});
document.getElementById("bill-arm")?.addEventListener("change", updateBillSummary);
document.getElementById("bill-pick-search")?.addEventListener("input", debounce(renderBillPick, 150));
document.getElementById("bill-pick-list")?.addEventListener("change", (e) => {
  const id = e.target.dataset.pick;
  if (!id) return;
  e.target.checked ? BILL_PICKED.add(id) : BILL_PICKED.delete(id);
  updateBillSummary();
});
document.getElementById("bill-add-item")?.addEventListener("click", () => { document.getElementById("bill-items").insertAdjacentHTML("beforeend", itemRowHtml()); updateBillSummary(); });
document.getElementById("bill-items")?.addEventListener("input", updateBillSummary);
document.getElementById("bill-items")?.addEventListener("click", (e) => { if (e.target.closest(".fi-del")) { e.target.closest(".fee-item").remove(); updateBillSummary(); } });
function loadScheduleIntoBill(id) {
  const s = FEES.schedules.find((x) => x.id === id);
  if (!s) return;
  document.getElementById("bill-items").innerHTML = (s.items || []).map(itemRowHtml).join("") || itemRowHtml();
  updateBillSummary();
}
document.getElementById("bill-schedule")?.addEventListener("change", (e) => loadScheduleIntoBill(e.target.value));

document.getElementById("bill-submit")?.addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
  const studentIds = billTargets();
  const items = readItems("bill-items");
  if (!studentIds.length) return toast("No students selected.", "error");
  if (!items.length || items.some((i) => !i.description || !(i.amount > 0))) return toast("Every item needs a description and an amount.", "error");
  const term = document.getElementById("bill-term").value;
  const session = document.getElementById("bill-session").value.trim();
  if (!/^\d{4}\/\d{4}$/.test(session)) return toast("Session should look like 2026/2027.", "error");
  const total = items.reduce((s, i) => s + i.amount, 0) * studentIds.length;
  const ok = await confirmModal({ title: `Bill ${studentIds.length} student${studentIds.length === 1 ? "" : "s"}?`, message: `${naira(total)} in total for ${term} ${session}. Each invoice is posted to the general ledger.`, confirmLabel: "Create invoices" });
  if (!ok) return;
  try {
    const res = await pbPost("/api/custom/fees/invoice", {
      studentIds, items, term, session,
      dueDate: document.getElementById("bill-due").value || undefined,
      invoiceDate: document.getElementById("bill-date").value,
      note: document.getElementById("bill-note").value.trim(),
      skipExisting: document.getElementById("bill-skip").checked,
    });
    closeDlg("dlg-bill");
    const msg = `Created ${res.created.length} invoice${res.created.length === 1 ? "" : "s"}` + (res.skipped.length ? ` · skipped ${res.skipped.length} (already billed)` : "");
    toast(msg);
    await afterFeeChange();
  } catch (err) {
    toast(err.message, "error");
  }
}));

/* ---------- Fee schedules ---------- */
function renderScheduleList() {
  document.getElementById("sched-list").innerHTML = FEES.schedules.length ? FEES.schedules.map((s) => `
    <div class="flex items-center gap-2 p-3 rounded-xl border border-ink/10">
      <button type="button" class="flex-1 text-left" data-sched-edit="${s.id}"><p class="font-semibold text-sm">${escapeHtml(s.name)}</p><p class="text-xs text-ink/50">${escapeHtml([s.class_name, s.term, s.session].filter(Boolean).join(" · ") || "Any class")} · ${naira(s.total)}</p></button>
      <button type="button" class="text-ink/35 hover:text-red-600" data-sched-del="${s.id}" aria-label="Delete">✕</button>
    </div>`).join("") : `<p class="text-sm text-ink/40">No schedules yet. Create one on the right.</p>`;
}
function editSchedule(s) {
  document.getElementById("sched-id").value = s?.id || "";
  document.getElementById("sched-name").value = s?.name || "";
  document.getElementById("sched-class").value = s?.class_name || "";
  document.getElementById("sched-term").value = s?.term || "";
  document.getElementById("sched-session").value = s?.session || "";
  document.getElementById("sched-items").innerHTML = (s?.items?.length ? s.items : [{ description: "Tuition", account_code: "4000" }]).map(itemRowHtml).join("");
  document.getElementById("sched-total").textContent = naira(itemsTotal("sched-items"));
}
document.getElementById("fee-schedules-btn")?.addEventListener("click", async () => {
  try { await Promise.all([loadFeesData(), loadFinanceData()]); } catch (err) { return toast(err.message, "error"); }
  populateFeeClassFilters();
  renderScheduleList();
  editSchedule(null);
  openDlg("dlg-schedules");
});
document.getElementById("sched-new")?.addEventListener("click", () => editSchedule(null));
document.getElementById("sched-add-item")?.addEventListener("click", () => document.getElementById("sched-items").insertAdjacentHTML("beforeend", itemRowHtml()));
document.getElementById("sched-items")?.addEventListener("input", () => (document.getElementById("sched-total").textContent = naira(itemsTotal("sched-items"))));
document.getElementById("sched-items")?.addEventListener("click", (e) => { if (e.target.closest(".fi-del")) { e.target.closest(".fee-item").remove(); document.getElementById("sched-total").textContent = naira(itemsTotal("sched-items")); } });
document.getElementById("sched-list")?.addEventListener("click", async (e) => {
  const ed = e.target.closest("[data-sched-edit]");
  if (ed) return editSchedule(FEES.schedules.find((s) => s.id === ed.dataset.schedEdit));
  const del = e.target.closest("[data-sched-del]");
  if (del && (await confirmModal({ title: "Delete schedule?", message: "Invoices already raised from it are not affected.", confirmLabel: "Delete", danger: true }))) {
    await pb.collection("fee_schedules").delete(del.dataset.schedDel);
    FEES.schedules = await pbAll("fee_schedules", { sort: "name" });
    renderScheduleList();
    editSchedule(null);
  }
});
document.getElementById("sched-save")?.addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
  const items = readItems("sched-items");
  const data = {
    name: document.getElementById("sched-name").value.trim(),
    class_name: document.getElementById("sched-class").value,
    term: document.getElementById("sched-term").value,
    session: document.getElementById("sched-session").value.trim(),
    items,
    total: items.reduce((s, i) => s + i.amount, 0),
  };
  if (!data.name) return toast("Name the schedule.", "error");
  if (!items.length || items.some((i) => !i.description || !(i.amount > 0))) return toast("Every item needs a description and an amount.", "error");
  const id = document.getElementById("sched-id").value;
  try {
    if (id) await pb.collection("fee_schedules").update(id, data);
    else await pb.collection("fee_schedules").create(data);
    FEES.schedules = await pbAll("fee_schedules", { sort: "name" });
    renderScheduleList();
    toast("Schedule saved.");
  } catch (err) {
    toast(pbErrorDetail(err), "error");
  }
}));
