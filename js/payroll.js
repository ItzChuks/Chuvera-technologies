/* ============================================================
   payroll.js — Payroll tab on admin.html.
   1) Pay details per staff member (payroll_profiles)
   2) Monthly run: preview -> post (server recomputes + posts to GL)
   3) History: payslips PDF, bank schedule CSV, reverse

   payLine() mirrors backend/pb_hooks/lib/ops.js so the preview
   matches what the server posts. PAYE uses the Nigeria Tax Act 2025
   bands (effective Jan 2026): first ₦800k 0%, next ₦2.2m 15%,
   next ₦9m 18%, next ₦13m 21%, next ₦25m 23%, above ₦50m 25%.
   Deductions: 8% employee pension, 2.5% NHF (optional), rent relief
   (20% of annual rent, max ₦500k). Treat it as a good estimate and
   override PAYE where your tax adviser says otherwise.
   ============================================================ */

const PAYE_BANDS_JS = [[800000, 0], [2200000, 0.15], [9000000, 0.18], [13000000, 0.21], [25000000, 0.23], [Infinity, 0.25]];
const MIN_WAGE_MONTHLY_JS = 70000;
const PAY = { staff: [], profiles: [], runs: [], overrides: {}, exclude: new Set(), view: "run" };

function annualTaxJs(chargeable) {
  let left = Math.max(0, chargeable), tax = 0;
  for (const [band, rate] of PAYE_BANDS_JS) { if (left <= 0) break; const s = Math.min(left, band); tax += s * rate; left -= s; }
  return tax;
}
function payLineJs(p, override) {
  const r2 = (n) => Math.round(n * 100) / 100;
  const basic = +p.basic || 0, housing = +p.housing || 0, transport = +p.transport || 0, other = +p.other_allowance || 0;
  const gross = basic + housing + transport + other;
  const base = basic + housing + transport;
  const pension = p.pension ? base * 0.08 : 0;
  const employer = p.pension ? base * 0.1 : 0;
  const nhf = p.nhf ? basic * 0.025 : 0;
  const rentRelief = Math.min((+p.annual_rent || 0) * 0.2, 500000);
  let paye = gross <= MIN_WAGE_MONTHLY_JS ? 0 : annualTaxJs(gross * 12 - pension * 12 - nhf * 12 - rentRelief) / 12;
  if (override !== undefined && override !== "") paye = +override || 0;
  const otherDed = +p.other_deduction || 0;
  return { gross: r2(gross), pension: r2(pension), employer_pension: r2(employer), nhf: r2(nhf), paye: r2(paye), other_deduction: r2(otherDed), net: r2(gross - pension - nhf - paye - otherDed) };
}

async function initPayrollTab() {
  const root = document.getElementById("tab-payroll");
  if (!root.dataset.ready) {
    root.dataset.ready = "1";
    const now = new Date();
    const m = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`;
    root.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div class="seg" id="pay-seg"><button type="button" data-v="run" class="on">Run payroll</button><button type="button" data-v="profiles">Staff pay details</button><button type="button" data-v="history">History</button></div>
        <div class="flex flex-wrap gap-2 items-end" id="pay-run-controls">
          <div class="field"><label>Month</label><input type="month" id="pay-month" class="inp !w-auto" value="${m}" /></div>
          <div class="field"><label>Pay from</label><select id="pay-from" class="sel !w-auto"></select></div>
          <button type="button" id="pay-post" class="btn btn-primary">${iconSvg("check")} Post payroll</button>
        </div>
      </div>
      <div class="stat-grid mb-6" id="pay-stats"></div>
      <div class="bg-white rounded-2xl border p-5" id="pay-body"><div class="skeleton h-40 rounded-xl"></div></div>
      <p class="text-xs text-ink/45 mt-3">PAYE follows the Nigeria Tax Act 2025 bands with 8% pension, optional 2.5% NHF and rent relief (20% of rent, up to ₦500k). It's an estimate — type a figure in the PAYE box to override it for anyone.</p>`;
    root.querySelectorAll("#pay-seg button").forEach((b) => b.addEventListener("click", () => {
      PAY.view = b.dataset.v;
      root.querySelectorAll("#pay-seg button").forEach((x) => x.classList.toggle("on", x === b));
      document.getElementById("pay-run-controls").classList.toggle("hidden", PAY.view !== "run");
      renderPayroll();
    }));
    document.getElementById("pay-post").addEventListener("click", (e) => withBusy(e.currentTarget, postPayroll));
    root.addEventListener("input", (e) => {
      if (e.target.dataset.payOverride !== undefined) { PAY.overrides[e.target.dataset.payOverride] = e.target.value; renderPayStats(); updateRunRow(e.target.dataset.payOverride); }
    });
    root.addEventListener("change", (e) => {
      const ex = e.target.dataset.payInclude;
      if (ex) { e.target.checked ? PAY.exclude.delete(ex) : PAY.exclude.add(ex); renderPayStats(); }
    });
    root.addEventListener("click", async (e) => {
      const sv = e.target.closest("[data-pay-save]");
      if (sv) return withBusy(sv, () => saveProfile(sv.dataset.paySave));
      const slips = e.target.closest("[data-pay-slips]");
      if (slips) return payslipsPdf(PAY.runs.find((r) => r.id === slips.dataset.paySlips));
      const bank = e.target.closest("[data-pay-bank]");
      if (bank) return bankScheduleCsv(PAY.runs.find((r) => r.id === bank.dataset.payBank));
      const rv = e.target.closest("[data-pay-reverse]");
      if (rv) {
        const run = PAY.runs.find((r) => r.id === rv.dataset.payReverse);
        if (!(await confirmModal({ title: `Reverse payroll for ${run.month}?`, message: "Posts a reversing entry in the ledger. You can then run that month again.", confirmLabel: "Reverse", danger: true }))) return;
        try { await pbPost("/api/custom/payroll/reverse", { runId: run.id }); toast("Payroll reversed."); FIN.loaded = false; await loadPayroll(); } catch (err) { toast(err.message, "error"); }
      }
    });
  }
  await loadPayroll();
}

async function loadPayroll() {
  try {
    const [staff, profiles, runs] = await Promise.all([
      pbAll("staff", { sort: "full_name", fields: "id,full_name,school_id,position" }),
      pbAll("payroll_profiles"),
      pbAll("payroll_runs", { sort: "-month,-created" }),
      loadFinanceData(),
    ]);
    PAY.staff = staff; PAY.profiles = profiles; PAY.runs = runs;
    document.getElementById("pay-from").innerHTML = FIN.accounts.filter((a) => a.is_active && (/^10/.test(a.code) || a.code === "2100")).map((a) => `<option value="${a.code}" ${a.code === "1010" ? "selected" : ""}>${a.code} · ${escapeHtml(a.name)}</option>`).join("");
    renderPayroll();
  } catch (err) {
    document.getElementById("pay-body").innerHTML = financeSetupHint(err);
  }
}

function profileFor(staffId) {
  return PAY.profiles.find((p) => p.staff_id === staffId);
}

function runLines() {
  return PAY.profiles.filter((p) => p.active && !PAY.exclude.has(p.staff_id)).map((p) => ({ p, l: payLineJs(p, PAY.overrides[p.staff_id]) })).filter((x) => x.l.gross > 0);
}

function renderPayStats() {
  const lines = runLines();
  const sum = (k) => lines.reduce((s, x) => s + x.l[k], 0);
  document.getElementById("pay-stats").innerHTML = `
    <div class="stat"><p class="stat-label">${iconSvg("users")} Staff paid</p><p class="stat-value">${lines.length}</p></div>
    <div class="stat"><p class="stat-label">${iconSvg("wallet")} Gross pay</p><p class="stat-value">${naira(sum("gross"), { compact: true })}</p></div>
    <div class="stat"><p class="stat-label">${iconSvg("scale")} PAYE</p><p class="stat-value">${naira(sum("paye"), { compact: true })}</p></div>
    <div class="stat"><p class="stat-label">${iconSvg("shield")} Pension (8% + 10%)</p><p class="stat-value">${naira(sum("pension") + sum("employer_pension"), { compact: true })}</p></div>
    <div class="stat accent"><p class="stat-label">${iconSvg("bank")} Net to pay</p><p class="stat-value">${naira(sum("net"), { compact: true })}</p></div>`;
}

function updateRunRow(staffId) {
  const p = profileFor(staffId);
  const row = document.querySelector(`[data-run-row="${staffId}"]`);
  if (!p || !row) return;
  const l = payLineJs(p, PAY.overrides[staffId]);
  row.querySelector(".pr-net").textContent = naira(l.net);
}

function renderPayroll() {
  renderPayStats();
  const body = document.getElementById("pay-body");
  if (PAY.view === "profiles") {
    body.innerHTML = PAY.staff.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Staff</th><th>Type</th><th class="num">Basic</th><th class="num">Housing</th><th class="num">Transport</th><th class="num">Other allow.</th><th class="num">Annual rent</th><th class="num">Other deduct.</th><th>Pension</th><th>NHF</th><th>Bank details</th><th>Active</th><th></th></tr></thead><tbody>${PAY.staff.map((s) => {
      const p = profileFor(s.id) || {};
      const n = (k) => `<input type="number" min="0" class="inp !py-1 !px-1.5 !text-xs !w-24 text-right" data-pf="${s.id}:${k}" value="${p[k] || ""}" placeholder="0" />`;
      return `<tr><td><div class="font-medium">${escapeHtml(s.full_name)}</div><div class="text-[11px] text-ink/45">${escapeHtml(s.position || "")} · ${escapeHtml(s.school_id || "")}</div></td>
        <td><select class="sel !py-1 !px-1.5 !text-xs !w-auto" data-pf="${s.id}:category"><option value="teaching" ${p.category !== "non_teaching" ? "selected" : ""}>Teaching</option><option value="non_teaching" ${p.category === "non_teaching" ? "selected" : ""}>Non-teaching</option></select></td>
        <td class="num">${n("basic")}</td><td class="num">${n("housing")}</td><td class="num">${n("transport")}</td><td class="num">${n("other_allowance")}</td><td class="num">${n("annual_rent")}</td><td class="num">${n("other_deduction")}</td>
        <td><input type="checkbox" data-pf="${s.id}:pension" ${p.id ? (p.pension ? "checked" : "") : "checked"} /></td>
        <td><input type="checkbox" data-pf="${s.id}:nhf" ${p.nhf ? "checked" : ""} /></td>
        <td><input class="inp !py-1 !px-1.5 !text-xs !w-28 mb-1" data-pf="${s.id}:bank_name" value="${escapeHtml(p.bank_name || "")}" placeholder="Bank" /><input class="inp !py-1 !px-1.5 !text-xs !w-28" data-pf="${s.id}:account_number" value="${escapeHtml(p.account_number || "")}" placeholder="Account no." /></td>
        <td><input type="checkbox" data-pf="${s.id}:active" ${p.id ? (p.active ? "checked" : "") : "checked"} /></td>
        <td><button type="button" class="btn ${p.id ? "btn-ghost" : "btn-primary"} btn-sm" data-pay-save="${s.id}">${p.id ? "Save" : "Add"}</button></td></tr>`;
    }).join("")}</tbody></table></div><p class="text-xs text-ink/45 mt-3">Other deductions (staff loans, advances) are credited to 1210 Staff Advances. Pension is 8% employee + 10% employer on basic + housing + transport.</p>`
      : `<div class="empty">${iconSvg("briefcase")}Add staff first under People → Staff.</div>`;
    return;
  }
  if (PAY.view === "history") {
    body.innerHTML = PAY.runs.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Month</th><th class="num">Staff</th><th class="num">Gross</th><th class="num">PAYE</th><th class="num">Pension</th><th class="num">Net paid</th><th>Status</th><th class="num"></th></tr></thead><tbody>${PAY.runs.map((r) => `
      <tr class="${r.status === "reversed" ? "opacity-55" : ""}"><td class="font-medium">${new Date(r.month + "-15").toLocaleDateString("en-GB", { month: "long", year: "numeric" })}</td><td class="num">${(r.lines || []).length}</td><td class="num">${naira(r.total_gross)}</td><td class="num">${naira(r.total_paye)}</td><td class="num">${naira(r.total_pension + r.total_employer_pension)}</td><td class="num font-semibold">${naira(r.total_net)}</td>
      <td><span class="pill ${r.status === "posted" ? "pill-ok" : "pill-gray"}">${r.status}</span></td>
      <td class="num whitespace-nowrap"><button type="button" class="btn btn-ghost btn-sm" data-pay-slips="${r.id}">${iconSvg("download")} Payslips</button><button type="button" class="btn btn-ghost btn-sm ml-1" data-pay-bank="${r.id}">Bank schedule</button>${r.status === "posted" ? `<button type="button" class="btn btn-danger btn-sm ml-1" data-pay-reverse="${r.id}">Reverse</button>` : ""}</td></tr>`).join("")}</tbody></table></div>`
      : `<div class="empty">${iconSvg("receipt")}No payroll posted yet.</div>`;
    return;
  }
  const lines = PAY.profiles.filter((p) => p.active).map((p) => ({ p, l: payLineJs(p, PAY.overrides[p.staff_id]) })).filter((x) => x.l.gross > 0);
  const month = document.getElementById("pay-month").value;
  const posted = PAY.runs.find((r) => r.month === month && r.status === "posted");
  body.innerHTML = (posted ? `<div class="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-sm mb-4">Payroll for this month is already posted (${naira(posted.total_net)} net). See History for payslips, or reverse it there to run again.</div>` : "") +
    (lines.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th></th><th>Staff</th><th class="num">Gross</th><th class="num">Pension 8%</th><th class="num">NHF</th><th class="num">PAYE</th><th class="num">Other</th><th class="num">Net pay</th></tr></thead><tbody>${lines.map(({ p, l }) => `
      <tr data-run-row="${p.staff_id}"><td><input type="checkbox" data-pay-include="${p.staff_id}" ${PAY.exclude.has(p.staff_id) ? "" : "checked"} /></td>
      <td><div class="font-medium">${escapeHtml(p.staff_name)}</div><div class="text-[11px] text-ink/45">${p.category === "teaching" ? "Teaching" : "Non-teaching"}</div></td>
      <td class="num">${naira(l.gross)}</td><td class="num">${naira(l.pension)}</td><td class="num">${naira(l.nhf)}</td>
      <td class="num"><input type="number" min="0" step="0.01" class="inp !py-1 !px-1.5 !text-xs !w-28 text-right" data-pay-override="${p.staff_id}" placeholder="${l.paye.toFixed(2)}" value="${PAY.overrides[p.staff_id] ?? ""}" /></td>
      <td class="num">${naira(l.other_deduction)}</td><td class="num font-semibold pr-net">${naira(l.net)}</td></tr>`).join("")}</tbody></table></div>`
    : `<div class="empty">${iconSvg("briefcase")}No pay details yet. Open <b>Staff pay details</b> and enter salaries first.</div>`);
  document.getElementById("pay-month").onchange = renderPayroll;
}

async function saveProfile(staffId) {
  const s = PAY.staff.find((x) => x.id === staffId);
  const get = (k) => document.querySelector(`[data-pf="${staffId}:${k}"]`);
  const data = { staff_id: staffId, staff_name: s.full_name, school_id: s.school_id, category: get("category").value };
  ["basic", "housing", "transport", "other_allowance", "annual_rent", "other_deduction"].forEach((k) => (data[k] = Number(get(k).value) || 0));
  ["pension", "nhf", "active"].forEach((k) => (data[k] = get(k).checked));
  ["bank_name", "account_number"].forEach((k) => (data[k] = get(k).value.trim()));
  const p = profileFor(staffId);
  try {
    if (p) Object.assign(p, await pb.collection("payroll_profiles").update(p.id, data));
    else PAY.profiles.push(await pb.collection("payroll_profiles").create(data));
    toast(`Saved pay details for ${s.full_name}.`);
    renderPayroll();
  } catch (err) { toast(pbErrorDetail(err), "error"); }
}

async function postPayroll() {
  const month = document.getElementById("pay-month").value;
  const lines = runLines();
  if (!lines.length) return toast("Nobody to pay — add staff pay details first.", "error");
  const net = lines.reduce((s, x) => s + x.l.net, 0);
  if (!(await confirmModal({ title: `Post payroll for ${month}?`, message: `${lines.length} staff · ${naira(net)} net from ${document.getElementById("pay-from").selectedOptions[0]?.text}. Salaries, PAYE, pension and NHF are posted to the general ledger.`, confirmLabel: "Post payroll" }))) return;
  const overrides = {};
  Object.entries(PAY.overrides).forEach(([k, v]) => { if (v !== "") overrides[k] = Number(v); });
  try {
    const r = await pbPost("/api/custom/payroll/post", { month, paidFrom: document.getElementById("pay-from").value, exclude: [...PAY.exclude], payeOverrides: overrides });
    toast(`Payroll posted — ${r.staff} staff, ${naira(r.net)} net.`);
    FIN.loaded = false;
    PAY.overrides = {};
    await loadPayroll();
    if (await confirmModal({ title: "Download payslips?", confirmLabel: "Download" })) payslipsPdf(PAY.runs.find((x) => x.id === r.id));
  } catch (err) { toast(err.message, "error"); }
}

function payslipsPdf(run) {
  if (!run) return;
  try {
    const doc = newPdfDoc();
    const label = new Date(run.month + "-15").toLocaleDateString("en-GB", { month: "long", year: "numeric" });
    (run.lines || []).forEach((l, i) => {
      if (i) doc.addPage();
      let y = pdfHeader(doc, `Payslip — ${label}`, `${l.staff_name} · ${l.school_id || ""}`);
      doc.autoTable({
        ...PDF_TABLE_STYLE, startY: y + 4,
        head: [["Earnings", "Amount", "Deductions", "Amount"]],
        body: [
          ["Basic salary", pdfMoney(l.basic), "PAYE", pdfMoney(l.paye)],
          ["Housing", pdfMoney(l.housing), "Pension (8%)", pdfMoney(l.pension)],
          ["Transport", pdfMoney(l.transport), "NHF", pdfMoney(l.nhf)],
          ["Other allowances", pdfMoney(l.other_allowance), "Other deductions", pdfMoney(l.other_deduction)],
        ],
        foot: [["Gross pay", pdfMoney(l.gross), "Net pay", pdfMoney(l.net)]],
        columnStyles: { 1: { halign: "right" }, 3: { halign: "right" } },
        footStyles: { fillColor: [240, 244, 241], textColor: 20, fontStyle: "bold" },
      });
      const fy = doc.lastAutoTable.finalY + 20;
      doc.setFontSize(9); doc.setTextColor(110);
      doc.text(`Employer pension contribution (10%): ${pdfMoney(l.employer_pension)}`, PDF_MARGIN, fy);
      if (l.account_number) doc.text(`Paid to: ${l.bank_name || ""} ${l.account_number}`, PDF_MARGIN, fy + 14);
      pdfFooter(doc);
    });
    savePdf(doc, `payslips-${run.month}.pdf`);
  } catch (err) { toast(err.message, "error"); }
}

function bankScheduleCsv(run) {
  if (!run) return;
  const esc = (v) => { const x = String(v ?? ""); return /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x; };
  const csv = [["Staff", "Staff ID", "Bank", "Account number", "Net pay"], ...(run.lines || []).map((l) => [l.staff_name, l.school_id, l.bank_name, l.account_number, l.net.toFixed(2)])].map((r) => r.map(esc).join(",")).join("\n");
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv" }));
  a.download = `bank-schedule-${run.month}.csv`;
  a.click();
}
