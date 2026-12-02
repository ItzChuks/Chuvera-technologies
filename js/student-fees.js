/* ============================================================
   student-fees.js — the "School Fees" tab on student.html.
   Read-only: a student can list their own fee_invoices and
   fee_payments (API rule: student_auth_id = @request.auth.id).
   Everything is written by the bursar from the admin portal.
   ============================================================ */

let STUDENT_INVOICES = [];
let STUDENT_PAYMENTS = [];

async function loadStudentFees() {
  if (!PROFILE) return;
  const invBox = document.getElementById("fee-invoices");
  const payBox = document.getElementById("fee-payments");
  try {
    const filter = pb.filter("student_auth_id = {:id}", { id: PROFILE.$id });
    const [invs, pays] = await Promise.all([
      pbAll("fee_invoices", { filter, sort: "-created" }),
      pbAll("fee_payments", { filter, sort: "-paid_on" }),
    ]);
    STUDENT_INVOICES = invs;
    STUDENT_PAYMENTS = pays;
    cacheSet("fees_student", { invs, pays });
  } catch (err) {
    console.error(err);
    const cached = isNetworkError(err) ? cacheGet("fees_student") : null;
    if (cached) {
      STUDENT_INVOICES = cached.data.invs;
      STUDENT_PAYMENTS = cached.data.pays;
      showOfflineBanner(true);
    } else {
      // Finance collections not deployed yet, or no access — keep the tab calm.
      if (invBox) invBox.innerHTML = `<div class="empty">${iconSvg("wallet")}Fee records aren't available right now.</div>`;
      if (payBox) payBox.innerHTML = "";
      const ov = document.getElementById("ov-fee-balance");
      if (ov) ov.textContent = "—";
      return;
    }
  }
  renderStudentFees();
}

function renderStudentFees() {
  const active = STUDENT_INVOICES.filter((i) => i.status !== "void");
  const billed = active.reduce((s, i) => s + (Number(i.amount) || 0), 0);
  const paid = active.reduce((s, i) => s + (Number(i.amount_paid) || 0), 0);
  const balance = active.reduce((s, i) => s + (Number(i.balance) || 0), 0);
  const setText = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };

  setText("fee-stat-billed", naira(billed));
  setText("fee-stat-paid", naira(paid));
  setText("fee-stat-balance", naira(balance));
  setText("fee-stat-paid-foot", billed ? `${Math.round((paid / billed) * 100)}% of everything billed` : "Nothing billed yet");
  const open = active.filter((i) => Number(i.balance) > 0);
  setText("fee-stat-balance-foot", open.length ? `Across ${open.length} bill${open.length === 1 ? "" : "s"}` : "You're fully paid up 🎉");
  setText("ov-fee-balance", active.length ? naira(balance, { compact: true }) : "—");
  document.getElementById("fees-due-badge")?.classList.toggle("hidden", !(balance > 0));

  const invBox = document.getElementById("fee-invoices");
  if (invBox) {
    invBox.innerHTML = STUDENT_INVOICES.length
      ? STUDENT_INVOICES.map((inv) => {
          const pct = inv.amount ? Math.min(100, Math.round((Number(inv.amount_paid) / Number(inv.amount)) * 100)) : 0;
          const pill = inv.status === "paid" ? "pill-ok" : inv.status === "partial" ? "pill-warn" : inv.status === "void" ? "pill-gray" : "pill-bad";
          const items = Array.isArray(inv.items) ? inv.items : [];
          return `
          <div class="inv-card ${inv.status === "void" ? "opacity-60" : ""}">
            <div class="flex items-start justify-between gap-3">
              <div class="min-w-0">
                <p class="font-semibold">${escapeHtml(`${inv.term || "Fees"} ${inv.session || ""}`.trim())}</p>
                <p class="text-xs text-ink/45 font-idmono mt-0.5">${escapeHtml(inv.invoice_no)} · Due ${fmtDate(inv.due_date)}</p>
              </div>
              <span class="pill ${pill} capitalize">${escapeHtml(inv.status)}</span>
            </div>
            <ul class="mt-3 text-sm divide-y divide-ink/5">
              ${items.map((it) => `<li class="flex justify-between py-1.5"><span class="text-ink/70">${escapeHtml(it.description)}</span><span class="tabular">${naira(it.amount)}</span></li>`).join("")}
            </ul>
            <div class="mt-3"><div class="bar"><i style="width:${pct}%"></i></div></div>
            <div class="flex items-center justify-between mt-2.5 text-sm flex-wrap gap-2">
              <span class="text-ink/55">Paid <b class="text-ink tabular">${naira(inv.amount_paid)}</b> of ${naira(inv.amount)}</span>
              <span class="flex items-center gap-2">
                ${Number(inv.balance) > 0 ? `<span class="font-semibold text-red-700 tabular">${naira(inv.balance)} left</span>` : ""}
                ${Number(inv.balance) > 0 && inv.status !== "void" ? `<button type="button" class="btn btn-primary btn-sm" data-inv-pay="${inv.id}">${iconSvg("card")} Pay online</button>` : ""}
                <button type="button" class="btn btn-ghost btn-sm" data-inv-pdf="${inv.id}">${iconSvg("download")} PDF</button>
              </span>
            </div>
          </div>`;
        }).join("")
      : `<div class="empty">${iconSvg("receipt")}No bills yet. When the school bills you for a term, it'll show up here.</div>`;
  }

  const payBox = document.getElementById("fee-payments");
  if (payBox) {
    payBox.innerHTML = STUDENT_PAYMENTS.length
      ? STUDENT_PAYMENTS.map((p) => `
        <button type="button" data-rct-pdf="${p.id}" class="w-full flex items-center gap-3 p-3 rounded-xl border border-ink/10 hover:border-forest-600/40 transition text-left ${p.status === "reversed" ? "opacity-50" : ""}">
          <span class="w-9 h-9 rounded-lg grid place-items-center bg-mint-100 text-forest-700 shrink-0">${iconSvg("receipt")}</span>
          <span class="min-w-0 flex-1">
            <span class="block text-sm font-semibold tabular">${naira(p.amount)}${p.status === "reversed" ? ' <span class="pill pill-gray ml-1">Reversed</span>' : ""}</span>
            <span class="block text-xs text-ink/45 truncate">${fmtDate(p.paid_on)} · ${escapeHtml(String(p.method).replace("_", " "))} · ${escapeHtml(p.receipt_no)}</span>
          </span>
          <span class="text-ink/35">${iconSvg("download")}</span>
        </button>`).join("")
      : `<p class="text-sm text-ink/40">No payments recorded yet.</p>`;
  }
}

document.addEventListener("click", (e) => {
  const payBtn = e.target.closest("[data-inv-pay]");
  if (payBtn) {
    const inv = STUDENT_INVOICES.find((i) => i.id === payBtn.dataset.invPay);
    if (inv && typeof startOnlinePayment === "function") startOnlinePayment(inv, "student.html");
    return;
  }
  const invBtn = e.target.closest("[data-inv-pdf]");
  if (invBtn) {
    const inv = STUDENT_INVOICES.find((i) => i.id === invBtn.dataset.invPdf);
    if (inv) downloadInvoicePdf(inv, STUDENT_PAYMENTS.filter((p) => p.invoice_id === inv.id));
    return;
  }
  const rctBtn = e.target.closest("[data-rct-pdf]");
  if (rctBtn) {
    const pay = STUDENT_PAYMENTS.find((p) => p.id === rctBtn.dataset.rctPdf);
    if (pay) downloadReceiptPdf(pay, STUDENT_INVOICES.find((i) => i.id === pay.invoice_id));
  }
});
