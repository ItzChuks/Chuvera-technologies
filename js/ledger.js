/* ============================================================
   ledger.js — General Ledger tab + the finance half of the admin
   Overview. Reads gl_accounts / gl_journal_entries (admin-only API
   rules) and posts through /api/custom/gl/* (pb_hooks/finance.pb.js),
   which re-checks that every entry balances before saving.

   Balances are computed in the browser from the journal: fine for a
   school's volume (thousands of entries/year). Every report uses the
   same balancesBetween() so the trial balance, statements and
   account ledgers can never disagree with each other.
   ============================================================ */

const FIN = { accounts: [], entries: [], budgets: [], loaded: false, loading: null };
let GL_BUDGET_ID = "";
let GL_VIEW = "journal";
let GL_EXPANDED = new Set();
let ovFinanceChart = null;

const ACCOUNT_TYPES = ["asset", "liability", "equity", "income", "expense"];
const TYPE_LABEL = { asset: "Assets", liability: "Liabilities", equity: "Equity", income: "Income", expense: "Expenses" };
const SOURCE_LABEL = { manual: "Manual", expense: "Expense", income: "Income", opening: "Opening", fee_invoice: "Fee invoice", fee_payment: "Fee payment", reversal: "Reversal" };
const SOURCE_PILL = { manual: "pill-gray", expense: "pill-bad", income: "pill-ok", opening: "pill-purple", fee_invoice: "pill-blue", fee_payment: "pill-teal", reversal: "pill-amber" };

const isDebitNormal = (type) => type === "asset" || type === "expense";
const dayOf = (v) => String(v || "").slice(0, 10);
const r2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

async function loadFinanceData(force = false) {
  if (FIN.loaded && !force) return FIN;
  if (FIN.loading && !force) return FIN.loading;
  FIN.loading = (async () => {
    const [accounts, entries] = await Promise.all([
      pbAll("gl_accounts", { sort: "code" }),
      pbAll("gl_journal_entries", { sort: "date,entry_no" }),
    ]);
    entries.forEach((e) => { if (!Array.isArray(e.lines)) e.lines = []; });
    try { FIN.budgets = await pbAll("budgets", { sort: "-period_from" }); } catch (_) { FIN.budgets = []; }
    FIN.accounts = accounts;
    FIN.entries = entries;
    FIN.loaded = true;
    FIN.loading = null;
    return FIN;
  })();
  try {
    return await FIN.loading;
  } catch (err) {
    FIN.loading = null;
    throw err;
  }
}

function accountByCode(code) {
  return FIN.accounts.find((a) => a.code === code);
}

/** { code: { dr, cr, balance } } for entries dated within [from, to]
 * (inclusive; either bound may be empty = open-ended). */
function balancesBetween(from, to) {
  const out = {};
  FIN.accounts.forEach((a) => (out[a.code] = { dr: 0, cr: 0, balance: 0 }));
  for (const e of FIN.entries) {
    const d = dayOf(e.date);
    if (from && d < from) continue;
    if (to && d > to) continue;
    for (const l of e.lines) {
      const b = out[l.account_code] || (out[l.account_code] = { dr: 0, cr: 0, balance: 0 });
      b.dr += Number(l.debit) || 0;
      b.cr += Number(l.credit) || 0;
    }
  }
  for (const code of Object.keys(out)) {
    const a = accountByCode(code);
    const b = out[code];
    b.dr = r2(b.dr);
    b.cr = r2(b.cr);
    b.balance = r2(a && !isDebitNormal(a.type) ? b.cr - b.dr : b.dr - b.cr);
  }
  return out;
}

function sumType(bal, type) {
  return r2(FIN.accounts.filter((a) => a.type === type).reduce((s, a) => s + (bal[a.code]?.balance || 0), 0));
}

function cashAccounts() {
  return FIN.accounts.filter((a) => a.type === "asset" && /^10/.test(a.code));
}

/* ---------- Period presets ---------- */
function termStartDate(d = new Date()) {
  const m = d.getMonth();
  const y = d.getFullYear();
  if (m >= 8) return `${y}-09-01`;
  if (m <= 3) return `${y}-01-01`;
  return `${y}-05-01`;
}
function sessionStartDate(d = new Date()) {
  const y = d.getMonth() >= 8 ? d.getFullYear() : d.getFullYear() - 1;
  return `${y}-09-01`;
}

function glRange() {
  return { from: document.getElementById("gl-from").value, to: document.getElementById("gl-to").value || todayIso() };
}

function setGlPreset(preset) {
  document.querySelectorAll("#gl-preset button").forEach((b) => b.classList.toggle("on", b.dataset.preset === preset));
  document.getElementById("gl-from").value = preset === "term" ? termStartDate() : preset === "session" ? sessionStartDate() : "";
  document.getElementById("gl-to").value = todayIso();
}

/* ============================================================
   LEDGER TAB
   ============================================================ */
async function loadLedgerTab(force = false) {
  const view = document.getElementById("gl-view");
  if (!document.getElementById("gl-to").value) setGlPreset("session");
  if (!FIN.loaded || force) view.innerHTML = `<div class="skeleton h-40 rounded-xl"></div>`;
  try {
    await loadFinanceData(force);
  } catch (err) {
    console.error(err);
    view.innerHTML = financeSetupHint(err);
    return;
  }
  populateAccountSelects();
  renderLedger();
}

function financeSetupHint(err) {
  const missing = err && (err.status === 404 || /not found|missing collection/i.test(err.message || ""));
  return `<div class="empty">${iconSvg("ledger")}${missing
    ? "The finance module isn't on your server yet. Redeploy the backend on Railway so the new migrations run, then refresh."
    : `Couldn't load the ledger: ${escapeHtml(err?.message || "unknown error")}`}</div>`;
}

function renderLedgerStats() {
  const { from, to } = glRange();
  const period = balancesBetween(from, to);
  const asAt = balancesBetween("", to);
  const income = sumType(period, "income");
  const expense = sumType(period, "expense");
  const cash = r2(cashAccounts().reduce((s, a) => s + (asAt[a.code]?.balance || 0), 0));
  const set = (id, v) => (document.getElementById(id).textContent = v);
  set("gl-s-income", naira(income));
  set("gl-s-expense", naira(expense));
  const net = r2(income - expense);
  set("gl-s-net", net < 0 ? `(${naira(-net)})` : naira(net));
  document.getElementById("gl-s-net").classList.toggle("neg", net < 0);
  set("gl-s-cash", naira(cash));
  set("gl-s-period", from ? `${fmtDate(from)} – ${fmtDate(to)}` : `All time to ${fmtDate(to)}`);
  set("gl-s-asat", `As at ${fmtDate(to)}`);
}

function renderLedger() {
  if (!FIN.loaded) return;
  renderLedgerStats();
  const v = GL_VIEW;
  const show = (id, on) => document.getElementById(id).classList.toggle("hidden", !on);
  show("gl-from-wrap", v !== "tb" && v !== "bs" && v !== "accounts" && v !== "budget");
  document.getElementById("gl-to").parentElement.classList.toggle("hidden", v === "budget");
  document.getElementById("gl-preset").classList.toggle("hidden", v === "budget");
  show("gl-source-wrap", v === "journal");
  show("gl-search-wrap", v === "journal" || v === "accounts");
  show("gl-account-wrap", v === "gl");
  document.getElementById("gl-to-label").textContent = v === "tb" || v === "bs" || v === "accounts" ? "As at" : "To";
  const fn = { budget: renderBudget, journal: renderJournal, accounts: renderAccounts, gl: renderAccountLedger, tb: renderTrialBalance, pl: renderIncomeStatement, bs: renderBalanceSheet }[v];
  document.getElementById("gl-view").innerHTML = fn();
  hydrateIcons(document.getElementById("gl-view"));
}

/* ---------- Journal ---------- */
function journalRows() {
  const { from, to } = glRange();
  const src = document.getElementById("gl-source").value;
  const q = document.getElementById("gl-search").value.trim().toLowerCase();
  return FIN.entries
    .filter((e) => {
      const d = dayOf(e.date);
      if (from && d < from) return false;
      if (to && d > to) return false;
      if (src && e.source !== src) return false;
      if (q && !`${e.entry_no} ${e.memo} ${e.reference} ${e.lines.map((l) => l.account_name).join(" ")}`.toLowerCase().includes(q)) return false;
      return true;
    })
    .sort((a, b) => (dayOf(b.date) + b.entry_no).localeCompare(dayOf(a.date) + a.entry_no));
}

function renderJournal() {
  const rows = journalRows();
  if (!rows.length) return `<div class="empty">${iconSvg("ledger")}No journal entries in this period.</div>`;
  const reversible = (e) => e.status === "posted" && ["manual", "expense", "income", "opening"].includes(e.source);
  return `<div class="tbl-wrap"><table class="tbl">
    <thead><tr><th style="width:28px"></th><th>Entry</th><th>Date</th><th>Memo</th><th>Type</th><th class="num">Amount</th><th>Status</th><th class="num"></th></tr></thead>
    <tbody>${rows.map((e) => {
      const open = GL_EXPANDED.has(e.id);
      return `
      <tr class="cursor-pointer" data-je-toggle="${e.id}">
        <td class="text-ink/40">${open ? "▾" : "▸"}</td>
        <td class="font-idmono text-[12.5px] whitespace-nowrap">${escapeHtml(e.entry_no)}</td>
        <td class="whitespace-nowrap">${fmtDate(e.date)}</td>
        <td><div class="font-medium">${escapeHtml(e.memo || "—")}</div>${e.reference ? `<div class="text-[11.5px] text-ink/45">Ref: ${escapeHtml(e.reference)}</div>` : ""}</td>
        <td><span class="pill ${SOURCE_PILL[e.source] || "pill-gray"}">${SOURCE_LABEL[e.source] || e.source}</span></td>
        <td class="num font-semibold">${naira(e.total)}</td>
        <td>${e.status === "reversed" ? `<span class="pill pill-gray">Reversed</span>` : `<span class="pill pill-ok">Posted</span>`}</td>
        <td class="num">${reversible(e) ? `<button type="button" class="btn btn-ghost btn-sm" data-je-reverse="${e.id}">${iconSvg("undo")} Reverse</button>` : ""}</td>
      </tr>
      ${open ? `<tr><td></td><td colspan="7" class="!bg-[#fbfaf7]">
        <table class="w-full text-[13px]"><thead><tr class="text-ink/45 text-left"><th class="py-1 pr-3 font-medium">Account</th><th class="py-1 pr-3 font-medium">Description</th><th class="py-1 pr-3 font-medium text-right">Debit</th><th class="py-1 font-medium text-right">Credit</th></tr></thead>
        <tbody>${e.lines.map((l) => `<tr><td class="py-1 pr-3 ${l.credit ? "pl-6" : ""}"><span class="font-idmono text-ink/50">${escapeHtml(l.account_code)}</span> ${escapeHtml(l.account_name || accountByCode(l.account_code)?.name || "")}</td><td class="py-1 pr-3 text-ink/55">${escapeHtml(l.description || "")}</td><td class="py-1 pr-3 text-right tabular">${l.debit ? naira(l.debit) : ""}</td><td class="py-1 text-right tabular">${l.credit ? naira(l.credit) : ""}</td></tr>`).join("")}</tbody></table>
        <p class="text-[11.5px] text-ink/40 mt-1.5">Posted by ${escapeHtml(e.created_by_name || "system")} · ${fmtDate(e.created)}</p>
      </td></tr>` : ""}`;
    }).join("")}</tbody></table></div>
    <p class="text-xs text-ink/40 mt-3">${rows.length} entr${rows.length === 1 ? "y" : "ies"}. Click a row to see its lines.</p>`;
}

/* ---------- Chart of accounts ---------- */
function renderAccounts() {
  const { to } = glRange();
  const bal = balancesBetween("", to);
  const q = document.getElementById("gl-search").value.trim().toLowerCase();
  const groups = ACCOUNT_TYPES.map((type) => {
    const accs = FIN.accounts.filter((a) => a.type === type && (!q || `${a.code} ${a.name} ${a.category}`.toLowerCase().includes(q)));
    if (!accs.length) return "";
    return `<tr class="stmt-group"><td colspan="5">${TYPE_LABEL[type]}</td><td class="num">${naira(sumType(bal, type))}</td></tr>` +
      accs.map((a) => `<tr class="${a.is_active ? "" : "opacity-50"}">
        <td class="font-idmono">${escapeHtml(a.code)}</td>
        <td class="font-medium">${escapeHtml(a.name)}${a.is_system ? ` <span class="text-[10.5px] text-ink/40">· system</span>` : ""}</td>
        <td><span class="acct-type acct-${a.type}">${a.type}</span></td>
        <td class="text-ink/55">${escapeHtml(a.category || "")}</td>
        <td>${a.is_active ? "" : `<span class="pill pill-gray">Inactive</span>`}</td>
        <td class="num">
          <span class="tabular mr-2 ${(bal[a.code]?.balance || 0) < 0 ? "neg" : ""}">${naira(bal[a.code]?.balance || 0)}</span>
          <button type="button" class="btn btn-ghost btn-sm" data-acc-ledger="${escapeHtml(a.code)}">Ledger</button>
          <button type="button" class="btn btn-ghost btn-sm" data-acc-edit="${a.id}">Edit</button>
        </td></tr>`).join("");
  }).join("");
  return `<div class="flex justify-end mb-3"><button type="button" class="btn btn-primary btn-sm" id="acc-new-btn">${iconSvg("plus")} New account</button></div>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Code</th><th>Account</th><th>Type</th><th>Category</th><th></th><th class="num">Balance as at ${fmtDate(to)}</th></tr></thead><tbody>${groups}</tbody></table></div>`;
}

/* ---------- Account ledger (running balance) ---------- */
function renderAccountLedger() {
  const code = document.getElementById("gl-account").value;
  const acc = accountByCode(code);
  if (!acc) return `<div class="empty">${iconSvg("ledger")}Pick an account above.</div>`;
  const { from, to } = glRange();
  const debitNormal = isDebitNormal(acc.type);
  let opening = 0;
  if (from) {
    const prevDay = new Date(new Date(from).getTime() - 86400000).toISOString().slice(0, 10);
    opening = balancesBetween("", prevDay)[code]?.balance || 0;
  }
  let run = opening;
  let tDr = 0;
  let tCr = 0;
  const rows = [];
  FIN.entries
    .filter((e) => { const d = dayOf(e.date); return (!from || d >= from) && (!to || d <= to); })
    .forEach((e) => e.lines.filter((l) => l.account_code === code).forEach((l) => {
      const dr = Number(l.debit) || 0;
      const cr = Number(l.credit) || 0;
      tDr += dr; tCr += cr;
      run = r2(run + (debitNormal ? dr - cr : cr - dr));
      rows.push({ e, l, dr, cr, run });
    }));
  window.__glLedgerRows = { acc, opening, rows, closing: run, tDr: r2(tDr), tCr: r2(tCr) };
  return `<div class="flex flex-wrap items-center justify-between gap-2 mb-3">
      <div><p class="font-display font-bold">${escapeHtml(acc.code)} · ${escapeHtml(acc.name)}</p><p class="text-xs text-ink/50">${TYPE_LABEL[acc.type]} · normal ${debitNormal ? "debit" : "credit"} balance</p></div>
      <span class="acct-type acct-${acc.type}">${acc.type}</span>
    </div>
    <div class="tbl-wrap"><table class="tbl">
    <thead><tr><th>Date</th><th>Entry</th><th>Memo</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Balance</th></tr></thead>
    <tbody>
      <tr class="text-ink/60"><td>${from ? fmtDate(from) : "—"}</td><td colspan="4"><i>Opening balance</i></td><td class="num font-semibold">${naira(opening)}</td></tr>
      ${rows.map((r) => `<tr><td class="whitespace-nowrap">${fmtDate(r.e.date)}</td><td class="font-idmono text-[12.5px]">${escapeHtml(r.e.entry_no)}</td><td>${escapeHtml(r.e.memo || "")}${r.l.description ? `<div class="text-[11.5px] text-ink/45">${escapeHtml(r.l.description)}</div>` : ""}</td><td class="num">${r.dr ? naira(r.dr) : ""}</td><td class="num">${r.cr ? naira(r.cr) : ""}</td><td class="num ${r.run < 0 ? "neg" : ""}">${naira(r.run)}</td></tr>`).join("") || `<tr><td colspan="6" class="text-center text-ink/40 py-6">No movement in this period.</td></tr>`}
    </tbody>
    <tfoot><tr><td colspan="3">Totals / closing balance</td><td class="num">${naira(tDr)}</td><td class="num">${naira(tCr)}</td><td class="num">${naira(run)}</td></tr></tfoot>
    </table></div>`;
}

/* ---------- Trial balance ---------- */
function trialBalanceRows() {
  const { to } = glRange();
  const bal = balancesBetween("", to);
  const rows = FIN.accounts
    .map((a) => {
      const net = r2((bal[a.code]?.dr || 0) - (bal[a.code]?.cr || 0));
      return { a, dr: net > 0 ? net : 0, cr: net < 0 ? -net : 0 };
    })
    .filter((r) => r.dr || r.cr);
  const tDr = r2(rows.reduce((s, r) => s + r.dr, 0));
  const tCr = r2(rows.reduce((s, r) => s + r.cr, 0));
  return { rows, tDr, tCr, to };
}

function renderTrialBalance() {
  const { rows, tDr, tCr, to } = trialBalanceRows();
  if (!rows.length) return `<div class="empty">${iconSvg("scale")}Nothing posted up to ${fmtDate(to)}.</div>`;
  const ok = Math.abs(tDr - tCr) < 0.005;
  return `<div class="flex items-center justify-between mb-3"><p class="font-display font-bold">Trial balance as at ${fmtDate(to)}</p><span class="pill ${ok ? "pill-ok" : "pill-bad"}">${ok ? "✓ Balanced" : `Out by ${naira(Math.abs(tDr - tCr))}`}</span></div>
    <div class="tbl-wrap"><table class="tbl"><thead><tr><th>Code</th><th>Account</th><th>Type</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead>
    <tbody>${rows.map((r) => `<tr><td class="font-idmono">${escapeHtml(r.a.code)}</td><td>${escapeHtml(r.a.name)}</td><td><span class="acct-type acct-${r.a.type}">${r.a.type}</span></td><td class="num">${r.dr ? naira(r.dr) : ""}</td><td class="num">${r.cr ? naira(r.cr) : ""}</td></tr>`).join("")}</tbody>
    <tfoot><tr><td colspan="3">Totals</td><td class="num">${naira(tDr)}</td><td class="num">${naira(tCr)}</td></tr></tfoot></table></div>`;
}

/* ---------- Statements ---------- */
function groupedByCategory(bal, type) {
  const cats = {};
  FIN.accounts.filter((a) => a.type === type).forEach((a) => {
    const v = bal[a.code]?.balance || 0;
    if (!v) return;
    const c = a.category || TYPE_LABEL[type];
    (cats[c] = cats[c] || []).push({ a, v });
  });
  return cats;
}

function statementSection(title, cats, total) {
  const body = Object.entries(cats).map(([cat, items]) => `
    <tr class="stmt-row"><td colspan="2" class="text-ink/55 text-[12px] uppercase tracking-wide pt-3">${escapeHtml(cat)}</td></tr>
    ${items.map((i) => `<tr class="stmt-row"><td class="pl-6">${escapeHtml(i.a.name)} <span class="text-ink/35 font-idmono text-[11px]">${escapeHtml(i.a.code)}</span></td><td class="num ${i.v < 0 ? "neg" : ""}">${i.v < 0 ? `(${naira(-i.v)})` : naira(i.v)}</td></tr>`).join("")}`).join("");
  return `<tr class="stmt-group"><td colspan="2">${title}</td></tr>${body || `<tr class="stmt-row"><td colspan="2" class="text-ink/40 pl-6">None</td></tr>`}
    <tr class="stmt-total"><td>Total ${title.toLowerCase()}</td><td class="num">${naira(total)}</td></tr>`;
}

function renderIncomeStatement() {
  const { from, to } = glRange();
  const bal = balancesBetween(from, to);
  const inc = sumType(bal, "income");
  const exp = sumType(bal, "expense");
  const net = r2(inc - exp);
  return `<div class="max-w-3xl mx-auto">
    <div class="text-center mb-4"><p class="font-display font-bold text-lg">Income statement</p><p class="text-sm text-ink/50">${from ? `${fmtDate(from)} to ${fmtDate(to)}` : `Up to ${fmtDate(to)}`}</p></div>
    <table class="tbl"><tbody>
      ${statementSection("Income", groupedByCategory(bal, "income"), inc)}
      ${statementSection("Expenses", groupedByCategory(bal, "expense"), exp)}
      <tr class="stmt-grand"><td>${net >= 0 ? "Surplus for the period" : "Deficit for the period"}</td><td class="num ${net < 0 ? "neg" : ""}">${net < 0 ? `(${naira(-net)})` : naira(net)}</td></tr>
    </tbody></table>
    ${inc ? `<p class="text-xs text-ink/45 mt-3">Expenses are ${Math.round((exp / inc) * 100)}% of income for this period.</p>` : ""}
  </div>`;
}

function renderBalanceSheet() {
  const { to } = glRange();
  const bal = balancesBetween("", to);
  const assets = sumType(bal, "asset");
  const liab = sumType(bal, "liability");
  const equityBooked = sumType(bal, "equity");
  const surplus = r2(sumType(bal, "income") - sumType(bal, "expense"));
  const equity = r2(equityBooked + surplus);
  const ok = Math.abs(assets - (liab + equity)) < 0.005;
  const eqCats = groupedByCategory(bal, "equity");
  if (surplus) (eqCats["Equity"] = eqCats["Equity"] || []).push({ a: { name: "Accumulated surplus (not yet closed)", code: "" }, v: surplus });
  return `<div class="max-w-3xl mx-auto">
    <div class="text-center mb-4"><p class="font-display font-bold text-lg">Balance sheet</p><p class="text-sm text-ink/50">As at ${fmtDate(to)}</p><span class="pill ${ok ? "pill-ok" : "pill-bad"} mt-2">${ok ? "✓ Assets = Liabilities + Equity" : "Doesn't balance — check opening balances"}</span></div>
    <table class="tbl"><tbody>
      ${statementSection("Assets", groupedByCategory(bal, "asset"), assets)}
      ${statementSection("Liabilities", groupedByCategory(bal, "liability"), liab)}
      ${statementSection("Equity", eqCats, equity)}
      <tr class="stmt-grand"><td>Total liabilities &amp; equity</td><td class="num">${naira(r2(liab + equity))}</td></tr>
    </tbody></table>
  </div>`;
}

/* ---------- Budget vs actual ---------- */
function budgetRows(b) {
  const bal = balancesBetween(b.period_from, b.period_to);
  const lines = (b.lines || []).filter((l) => Number(l.amount));
  return lines.map((l) => {
    const a = accountByCode(l.account_code);
    const actual = bal[l.account_code]?.balance || 0;
    const budget = Number(l.amount) || 0;
    const isInc = a?.type === "income";
    const variance = r2(isInc ? actual - budget : budget - actual); // + = good
    return { a, code: l.account_code, budget, actual, variance, pct: budget ? Math.round((actual / budget) * 100) : 0, isInc };
  }).sort((x, y) => (x.isInc === y.isInc ? x.code.localeCompare(y.code) : x.isInc ? -1 : 1));
}

function renderBudget() {
  if (!FIN.budgets.length) return `<div class="empty">${iconSvg("scale")}No budgets yet. Set one for the term to track spending against plan.<div class="mt-3"><button type="button" class="btn btn-primary btn-sm" data-budget-new>${iconSvg("plus")} New budget</button></div></div>`;
  if (!FIN.budgets.find((b) => b.id === GL_BUDGET_ID)) GL_BUDGET_ID = FIN.budgets[0].id;
  const b = FIN.budgets.find((x) => x.id === GL_BUDGET_ID);
  const rows = budgetRows(b);
  const today = todayIso();
  const elapsed = (() => {
    const s = new Date(b.period_from), e = new Date(b.period_to), t = new Date(Math.min(Date.now(), e.getTime()));
    return e > s ? Math.max(0, Math.min(100, Math.round(((t - s) / (e - s)) * 100))) : 100;
  })();
  const tot = (inc, k) => r2(rows.filter((r) => r.isInc === inc).reduce((s, r) => s + r[k], 0));
  const section = (inc) => {
    const list = rows.filter((r) => r.isInc === inc);
    if (!list.length) return "";
    return `<tr class="stmt-group"><td colspan="5">${inc ? "Income" : "Expenses"}</td></tr>` + list.map((r) => {
      const over = !r.isInc && r.actual > r.budget;
      const barColor = r.isInc ? "" : r.pct > 100 ? "background:#b42318" : r.pct > elapsed + 10 ? "background:#d97706" : "";
      return `<tr><td><span class="font-idmono text-ink/45 text-[12px]">${escapeHtml(r.code)}</span> ${escapeHtml(r.a?.name || "")}</td><td class="num">${naira(r.budget)}</td><td class="num">${naira(r.actual)}</td>
        <td class="num ${r.variance < 0 ? "neg font-semibold" : "text-emerald-700"}">${r.variance < 0 ? `(${naira(-r.variance)})` : naira(r.variance)}</td>
        <td><div class="flex items-center gap-2"><div class="bar flex-1"><i style="width:${Math.min(100, r.pct)}%;${barColor}"></i></div><span class="tabular text-xs w-10 text-right ${over ? "neg font-semibold" : ""}">${r.pct}%</span></div></td></tr>`;
    }).join("") + `<tr class="stmt-total"><td>Total ${inc ? "income" : "expenses"}</td><td class="num">${naira(tot(inc, "budget"))}</td><td class="num">${naira(tot(inc, "actual"))}</td><td class="num ${tot(inc, "variance") < 0 ? "neg" : ""}">${tot(inc, "variance") < 0 ? `(${naira(-tot(inc, "variance"))})` : naira(tot(inc, "variance"))}</td><td></td></tr>`;
  };
  return `<div class="flex flex-wrap items-center justify-between gap-3 mb-4">
      <div class="flex flex-wrap items-center gap-2"><select class="sel !w-auto" id="gl-budget-pick">${FIN.budgets.map((x) => `<option value="${x.id}" ${x.id === b.id ? "selected" : ""}>${escapeHtml(x.name)}</option>`).join("")}</select>
      <span class="text-sm text-ink/55">${fmtDate(b.period_from)} – ${fmtDate(b.period_to)} · ${elapsed}% of the period gone</span></div>
      <div class="flex gap-2"><button type="button" class="btn btn-ghost btn-sm" data-budget-edit="${b.id}">Edit</button><button type="button" class="btn btn-ghost btn-sm" data-budget-new>${iconSvg("plus")} New budget</button></div>
    </div>
    ${rows.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Account</th><th class="num">Budget</th><th class="num">Actual</th><th class="num">Variance</th><th style="width:24%">Used</th></tr></thead><tbody>${section(true)}${section(false)}
      <tr class="stmt-grand"><td>Net surplus</td><td class="num">${naira(tot(true, "budget") - tot(false, "budget"))}</td><td class="num">${naira(tot(true, "actual") - tot(false, "actual"))}</td><td class="num"></td><td></td></tr></tbody></table></div>
      <p class="text-xs text-ink/45 mt-3">Orange: spending is running ahead of the calendar. Red: over budget. Variance in brackets is unfavourable.</p>` : `<div class="empty">This budget has no amounts yet. Click Edit.</div>`}`;
}

function openBudgetDialog(b) {
  const $ = (id) => document.getElementById(id);
  const r = currentTermRange();
  $("bud-id").value = b?.id || "";
  $("bud-name").value = b?.name || `${currentTermInfo().term} ${currentTermInfo().session} budget`;
  $("bud-from").value = b?.period_from || r.from;
  $("bud-to").value = b?.period_to || r.to;
  const amounts = {};
  (b?.lines || []).forEach((l) => (amounts[l.account_code] = l.amount));
  $("bud-lines").innerHTML = ["income", "expense"].map((t) => `<p class="eyebrow mt-3 mb-1.5">${TYPE_LABEL[t]}</p>` + FIN.accounts.filter((a) => a.type === t && a.is_active).map((a) => `
    <div class="flex items-center gap-2 py-1"><span class="font-idmono text-[12px] text-ink/45 w-12">${escapeHtml(a.code)}</span><span class="flex-1 text-sm truncate">${escapeHtml(a.name)}</span>
    <input type="number" min="0" step="1000" class="inp !w-36 !py-1 !text-sm text-right" data-bud="${escapeHtml(a.code)}" value="${amounts[a.code] || ""}" placeholder="0" /></div>`).join("")).join("");
  openDlg("dlg-budget");
}

/* ---------- Export ---------- */
function ledgerExportData() {
  const { from, to } = glRange();
  const period = from ? `${fmtDate(from)} – ${fmtDate(to)}` : `Up to ${fmtDate(to)}`;
  const m = (n) => r2(n).toFixed(2);
  if (GL_VIEW === "budget") {
    const b = FIN.budgets.find((x) => x.id === GL_BUDGET_ID);
    if (!b) return null;
    const rows = budgetRows(b);
    return { title: `Budget vs Actual — ${b.name}`, subtitle: `${fmtDate(b.period_from)} – ${fmtDate(b.period_to)}`, head: ["Account", "Budget", "Actual", "Variance", "% used"], body: rows.map((r) => [`${r.code} ${r.a?.name || ""}`, m(r.budget), m(r.actual), m(r.variance), `${r.pct}%`]), right: [1, 2, 3, 4] };
  }
  if (GL_VIEW === "journal") {
    const rows = [];
    journalRows().forEach((e) => e.lines.forEach((l) => rows.push([e.entry_no, dayOf(e.date), e.memo, e.reference, SOURCE_LABEL[e.source], e.status, l.account_code, l.account_name, m(l.debit), m(l.credit)])));
    return { title: "Journal", subtitle: period, head: ["Entry", "Date", "Memo", "Ref", "Type", "Status", "Code", "Account", "Debit", "Credit"], body: rows, right: [8, 9] };
  }
  if (GL_VIEW === "accounts") {
    const bal = balancesBetween("", to);
    return { title: "Chart of Accounts", subtitle: `Balances as at ${fmtDate(to)}`, head: ["Code", "Account", "Type", "Category", "Active", "Balance"], body: FIN.accounts.map((a) => [a.code, a.name, a.type, a.category || "", a.is_active ? "Yes" : "No", m(bal[a.code]?.balance || 0)]), right: [5] };
  }
  if (GL_VIEW === "gl") {
    renderAccountLedger();
    const d = window.__glLedgerRows;
    if (!d) return null;
    const body = [["", "", "Opening balance", "", "", m(d.opening)], ...d.rows.map((r) => [dayOf(r.e.date), r.e.entry_no, r.e.memo, r.dr ? m(r.dr) : "", r.cr ? m(r.cr) : "", m(r.run)])];
    return { title: `Ledger — ${d.acc.code} ${d.acc.name}`, subtitle: period, head: ["Date", "Entry", "Memo", "Debit", "Credit", "Balance"], body, foot: [["", "", "Totals / closing", m(d.tDr), m(d.tCr), m(d.closing)]], right: [3, 4, 5] };
  }
  if (GL_VIEW === "tb") {
    const t = trialBalanceRows();
    return { title: "Trial Balance", subtitle: `As at ${fmtDate(to)}`, head: ["Code", "Account", "Type", "Debit", "Credit"], body: t.rows.map((r) => [r.a.code, r.a.name, r.a.type, r.dr ? m(r.dr) : "", r.cr ? m(r.cr) : ""]), foot: [["", "Totals", "", m(t.tDr), m(t.tCr)]], right: [3, 4] };
  }
  const stmt = (types, bal, extra) => {
    const body = [];
    types.forEach(([type, label]) => {
      const g = [label.toUpperCase(), ""]; g._style = "group"; body.push(g);
      FIN.accounts.filter((a) => a.type === type && bal[a.code]?.balance).forEach((a) => body.push([`   ${a.code} ${a.name}`, m(bal[a.code].balance)]));
      if (type === "equity" && extra) body.push([`   Accumulated surplus (not yet closed)`, m(extra)]);
      const t = [`Total ${label.toLowerCase()}`, m(sumType(bal, type) + (type === "equity" && extra ? extra : 0))]; t._style = "total"; body.push(t);
    });
    return body;
  };
  if (GL_VIEW === "pl") {
    const bal = balancesBetween(from, to);
    const net = sumType(bal, "income") - sumType(bal, "expense");
    return { title: "Income Statement", subtitle: period, head: ["", "Amount"], body: stmt([["income", "Income"], ["expense", "Expenses"]], bal), foot: [[net >= 0 ? "Surplus for the period" : "Deficit for the period", m(net)]], right: [1] };
  }
  const bal = balancesBetween("", to);
  const surplus = sumType(bal, "income") - sumType(bal, "expense");
  return { title: "Balance Sheet", subtitle: `As at ${fmtDate(to)}`, head: ["", "Amount"], body: stmt([["asset", "Assets"], ["liability", "Liabilities"], ["equity", "Equity"]], bal, surplus), foot: [["Total liabilities & equity", m(sumType(bal, "liability") + sumType(bal, "equity") + surplus)]], right: [1] };
}

function csvDownload(filename, head, rows) {
  const esc = (v) => { const s = String(v ?? ""); return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  const csv = [head, ...rows].map((r) => r.map(esc).join(",")).join("\n");
  const blob = new Blob(["﻿" + csv], { type: "text/csv;charset=utf-8" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/* ---------- Account selects ---------- */
function accountOptions(filterFn, selected) {
  return FIN.accounts.filter((a) => a.is_active && (!filterFn || filterFn(a)))
    .map((a) => `<option value="${escapeHtml(a.code)}" ${a.code === selected ? "selected" : ""}>${escapeHtml(a.code)} · ${escapeHtml(a.name)}</option>`).join("");
}

function populateAccountSelects() {
  const glSel = document.getElementById("gl-account");
  const cur = glSel.value || "1010";
  glSel.innerHTML = ACCOUNT_TYPES.map((t) => `<optgroup label="${TYPE_LABEL[t]}">${FIN.accounts.filter((a) => a.type === t).map((a) => `<option value="${escapeHtml(a.code)}" ${a.code === cur ? "selected" : ""}>${escapeHtml(a.code)} · ${escapeHtml(a.name)}</option>`).join("")}</optgroup>`).join("");
  const cats = [...new Set(FIN.accounts.map((a) => a.category).filter(Boolean))];
  document.getElementById("acc-category-list").innerHTML = cats.map((c) => `<option value="${escapeHtml(c)}">`).join("");
}

/* ---------- Dialog helpers (shared with fees-admin.js) ---------- */
function openDlg(id) { document.getElementById(id).classList.add("open"); document.body.classList.add("overflow-hidden"); }
function closeDlg(id) { document.getElementById(id).classList.remove("open"); if (!document.querySelector(".dlg-backdrop.open")) document.body.classList.remove("overflow-hidden"); }
document.addEventListener("click", (e) => {
  const c = e.target.closest("[data-dlg-close]");
  if (c) closeDlg(c.closest(".dlg-backdrop").id);
  else if (e.target.classList?.contains("dlg-backdrop")) closeDlg(e.target.id);
});
document.addEventListener("keydown", (e) => { if (e.key === "Escape") document.querySelectorAll(".dlg-backdrop.open").forEach((d) => closeDlg(d.id)); });

async function withBusy(btn, fn) {
  const label = btn.innerHTML;
  btn.disabled = true;
  btn.innerHTML = "Working…";
  try { return await fn(); } finally { btn.disabled = false; btn.innerHTML = label; }
}

/* ---------- Journal entry dialog ---------- */
function jeLineHtml(line = {}) {
  return `<div class="je-line-grid je-line">
    <select class="sel je-acc"><option value="">Choose account…</option>${ACCOUNT_TYPES.map((t) => `<optgroup label="${TYPE_LABEL[t]}">${accountOptions((a) => a.type === t, line.account_code)}</optgroup>`).join("")}</select>
    <input class="inp je-desc" placeholder="Optional" value="${escapeHtml(line.description || "")}" />
    <input class="inp je-dr text-right" type="number" min="0" step="0.01" placeholder="0.00" value="${line.debit || ""}" />
    <input class="inp je-cr text-right" type="number" min="0" step="0.01" placeholder="0.00" value="${line.credit || ""}" />
    <button type="button" class="text-ink/35 hover:text-red-600 text-lg je-del" aria-label="Remove line">✕</button>
  </div>`;
}

function jeRecalc() {
  let dr = 0, cr = 0, filled = 0;
  document.querySelectorAll("#je-lines .je-line").forEach((row) => {
    const d = Number(row.querySelector(".je-dr").value) || 0;
    const c = Number(row.querySelector(".je-cr").value) || 0;
    dr += d; cr += c;
    if (row.querySelector(".je-acc").value && (d || c)) filled++;
  });
  dr = r2(dr); cr = r2(cr);
  document.getElementById("je-dr").textContent = naira(dr);
  document.getElementById("je-cr").textContent = naira(cr);
  const diff = r2(dr - cr);
  const pill = document.getElementById("je-diff");
  const ok = diff === 0 && dr > 0 && filled >= 2;
  pill.className = `pill ${ok ? "pill-ok" : diff === 0 ? "pill-gray" : "pill-bad"}`;
  pill.textContent = diff === 0 ? (dr > 0 ? "✓ Balanced" : "Empty") : `Out by ${naira(Math.abs(diff))}`;
  document.getElementById("je-submit").disabled = !ok;
}

async function openJournalDialog() {
  await loadFinanceData();
  document.getElementById("je-date").value = todayIso();
  document.getElementById("je-memo").value = "";
  document.getElementById("je-ref").value = "";
  document.getElementById("je-source").value = "manual";
  document.getElementById("je-lines").innerHTML = jeLineHtml() + jeLineHtml();
  jeRecalc();
  openDlg("dlg-je");
}

document.getElementById("je-add-line")?.addEventListener("click", () => {
  document.getElementById("je-lines").insertAdjacentHTML("beforeend", jeLineHtml());
  jeRecalc();
});
document.getElementById("je-lines")?.addEventListener("input", (e) => {
  // typing a debit clears the credit on the same line and vice-versa
  const row = e.target.closest(".je-line");
  if (row && e.target.classList.contains("je-dr") && e.target.value) row.querySelector(".je-cr").value = "";
  if (row && e.target.classList.contains("je-cr") && e.target.value) row.querySelector(".je-dr").value = "";
  jeRecalc();
});
document.getElementById("je-lines")?.addEventListener("change", jeRecalc);
document.getElementById("je-lines")?.addEventListener("click", (e) => {
  if (!e.target.closest(".je-del")) return;
  const rows = document.querySelectorAll("#je-lines .je-line");
  if (rows.length > 2) e.target.closest(".je-line").remove();
  jeRecalc();
});
document.getElementById("je-submit")?.addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
  const lines = [...document.querySelectorAll("#je-lines .je-line")].map((row) => ({
    account_code: row.querySelector(".je-acc").value,
    description: row.querySelector(".je-desc").value.trim(),
    debit: Number(row.querySelector(".je-dr").value) || 0,
    credit: Number(row.querySelector(".je-cr").value) || 0,
  })).filter((l) => l.account_code && (l.debit || l.credit));
  try {
    const res = await pbPost("/api/custom/gl/journal", {
      date: document.getElementById("je-date").value,
      memo: document.getElementById("je-memo").value.trim(),
      reference: document.getElementById("je-ref").value.trim(),
      source: document.getElementById("je-source").value,
      lines,
    });
    toast(`Posted ${res.entryNo}.`);
    closeDlg("dlg-je");
    await refreshFinanceViews();
  } catch (err) {
    toast(err.message, "error");
  }
}));

/* ---------- Quick income / expense ---------- */
let QUICK_MODE = "expense";
async function openQuickDialog(mode) {
  await loadFinanceData();
  QUICK_MODE = mode;
  const isExp = mode === "expense";
  document.getElementById("quick-title").textContent = isExp ? "Record expense" : "Record other income";
  document.getElementById("quick-sub").textContent = isExp ? "Dr expense account, Cr cash/bank." : "Dr cash/bank, Cr income account. (Use School Fees for fee payments.)";
  document.getElementById("quick-acc-label").textContent = isExp ? "Expense account" : "Income account";
  document.getElementById("quick-cash-label").textContent = isExp ? "Paid from" : "Received into";
  document.getElementById("quick-memo-label").textContent = isExp ? "Paid to / description" : "Received from / description";
  document.getElementById("quick-account").innerHTML = accountOptions((a) => a.type === (isExp ? "expense" : "income"), isExp ? "5900" : "4090");
  document.getElementById("quick-cash").innerHTML = accountOptions((a) => a.type === "asset" || (isExp && a.type === "liability"), isExp ? "1000" : "1010");
  document.getElementById("quick-date").value = todayIso();
  ["quick-amount", "quick-memo", "quick-ref"].forEach((id) => (document.getElementById(id).value = ""));
  openDlg("dlg-quick");
  setTimeout(() => document.getElementById("quick-amount").focus(), 50);
}
document.getElementById("quick-submit")?.addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
  const amt = Number(document.getElementById("quick-amount").value);
  if (!(amt > 0)) return toast("Enter an amount.", "error");
  const acc = document.getElementById("quick-account").value;
  const cash = document.getElementById("quick-cash").value;
  const memo = document.getElementById("quick-memo").value.trim();
  const isExp = QUICK_MODE === "expense";
  try {
    const res = await pbPost("/api/custom/gl/journal", {
      date: document.getElementById("quick-date").value,
      memo: memo || (isExp ? "Expense" : "Other income"),
      reference: document.getElementById("quick-ref").value.trim(),
      source: isExp ? "expense" : "income",
      lines: isExp
        ? [{ account_code: acc, debit: amt, description: memo }, { account_code: cash, credit: amt }]
        : [{ account_code: cash, debit: amt }, { account_code: acc, credit: amt, description: memo }],
    });
    toast(`Posted ${res.entryNo}.`);
    closeDlg("dlg-quick");
    await refreshFinanceViews();
  } catch (err) {
    toast(err.message, "error");
  }
}));

/* ---------- Account create/edit ---------- */
function openAccountDialog(acc) {
  document.getElementById("acc-title").textContent = acc ? `Edit ${acc.code}` : "New account";
  document.getElementById("acc-id").value = acc?.id || "";
  document.getElementById("acc-code").value = acc?.code || "";
  document.getElementById("acc-code").disabled = !!acc?.is_system;
  document.getElementById("acc-name").value = acc?.name || "";
  document.getElementById("acc-type").value = acc?.type || "expense";
  document.getElementById("acc-type").disabled = !!acc && FIN.entries.some((e) => e.lines.some((l) => l.account_code === acc.code));
  document.getElementById("acc-category").value = acc?.category || "";
  document.getElementById("acc-desc").value = acc?.description || "";
  document.getElementById("acc-active").checked = acc ? !!acc.is_active : true;
  openDlg("dlg-account");
}
document.getElementById("acc-submit")?.addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
  const id = document.getElementById("acc-id").value;
  const data = {
    code: document.getElementById("acc-code").value.trim(),
    name: document.getElementById("acc-name").value.trim(),
    type: document.getElementById("acc-type").value,
    category: document.getElementById("acc-category").value.trim(),
    description: document.getElementById("acc-desc").value.trim(),
    is_active: document.getElementById("acc-active").checked,
  };
  if (!/^\d{3,6}$/.test(data.code)) return toast("Account code should be 3–6 digits.", "error");
  if (!data.name) return toast("Give the account a name.", "error");
  try {
    if (id) await pb.collection("gl_accounts").update(id, data);
    else await pb.collection("gl_accounts").create({ ...data, is_system: false });
    toast("Account saved.");
    closeDlg("dlg-account");
    await refreshFinanceViews();
  } catch (err) {
    toast(err?.response?.data?.code?.message ? "That account code is already used." : pbErrorDetail ? pbErrorDetail(err) : err.message, "error");
  }
}));

async function refreshFinanceViews() {
  await loadFinanceData(true);
  if (!document.getElementById("tab-ledger").classList.contains("hidden")) { populateAccountSelects(); renderLedger(); }
  if (!document.getElementById("tab-overview").classList.contains("hidden")) loadFinanceOverview();
  if (!document.getElementById("tab-fees").classList.contains("hidden") && typeof loadFeesTab === "function") loadFeesTab(true);
}

document.getElementById("gl-view")?.addEventListener("change", (e) => {
  if (e.target.id === "gl-budget-pick") { GL_BUDGET_ID = e.target.value; renderLedger(); }
});
document.getElementById("bud-copy")?.addEventListener("click", () => {
  const from = document.getElementById("bud-from").value, to = document.getElementById("bud-to").value;
  if (!from || !to) return;
  const len = new Date(to) - new Date(from);
  const pTo = new Date(new Date(from).getTime() - 86400000);
  const pFrom = new Date(pTo.getTime() - len);
  const bal = balancesBetween(pFrom.toISOString().slice(0, 10), pTo.toISOString().slice(0, 10));
  let n = 0;
  document.querySelectorAll("[data-bud]").forEach((inp) => { const v = bal[inp.dataset.bud]?.balance || 0; if (v > 0) { inp.value = Math.round(v); n++; } });
  toast(n ? `Filled ${n} lines from ${fmtDate(pFrom)} – ${fmtDate(pTo)}.` : "No activity in the previous period to copy.");
});
document.getElementById("bud-save")?.addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
  const $ = (id) => document.getElementById(id);
  const data = {
    name: $("bud-name").value.trim(), period_from: $("bud-from").value, period_to: $("bud-to").value,
    lines: [...document.querySelectorAll("[data-bud]")].filter((i) => Number(i.value) > 0).map((i) => ({ account_code: i.dataset.bud, amount: Number(i.value) })),
  };
  if (!data.name || !data.period_from || !data.period_to) return toast("Name and dates are required.", "error");
  try {
    const id = $("bud-id").value;
    const rec = id ? await pb.collection("budgets").update(id, data) : await pb.collection("budgets").create(data);
    GL_BUDGET_ID = rec.id;
    closeDlg("dlg-budget");
    toast("Budget saved.");
    await refreshFinanceViews();
  } catch (err) { toast(pbErrorDetail(err), "error"); }
}));

/* ---------- Ledger events ---------- */
document.querySelectorAll("#gl-view-seg button").forEach((b) => b.addEventListener("click", () => {
  GL_VIEW = b.dataset.view;
  document.querySelectorAll("#gl-view-seg button").forEach((x) => x.classList.toggle("on", x === b));
  renderLedger();
}));
document.querySelectorAll("#gl-preset button").forEach((b) => b.addEventListener("click", () => { setGlPreset(b.dataset.preset); renderLedger(); }));
["gl-from", "gl-to", "gl-source", "gl-account"].forEach((id) => document.getElementById(id)?.addEventListener("change", () => {
  if (id === "gl-from" || id === "gl-to") document.querySelectorAll("#gl-preset button").forEach((x) => x.classList.remove("on"));
  renderLedger();
}));
document.getElementById("gl-search")?.addEventListener("input", debounce(renderLedger, 250));
document.getElementById("gl-journal-btn")?.addEventListener("click", openJournalDialog);
document.getElementById("gl-expense-btn")?.addEventListener("click", () => openQuickDialog("expense"));
document.getElementById("gl-income-btn")?.addEventListener("click", () => openQuickDialog("income"));
document.querySelector('[data-action="expense"]')?.addEventListener("click", () => openQuickDialog("expense"));

document.getElementById("gl-view")?.addEventListener("click", async (e) => {
  const rev = e.target.closest("[data-je-reverse]");
  if (rev) {
    e.stopPropagation();
    const entry = FIN.entries.find((x) => x.id === rev.dataset.jeReverse);
    const ok = await confirmModal({ title: `Reverse ${entry?.entry_no}?`, message: "This posts an equal and opposite entry dated today. The original stays in the books, marked reversed.", confirmLabel: "Reverse entry", danger: true });
    if (!ok) return;
    try {
      const res = await pbPost("/api/custom/gl/reverse", { entryId: rev.dataset.jeReverse, date: todayIso() });
      toast(`Reversed — posted ${res.entryNo}.`);
      await refreshFinanceViews();
    } catch (err) { toast(err.message, "error"); }
    return;
  }
  const tog = e.target.closest("[data-je-toggle]");
  if (tog) {
    const id = tog.dataset.jeToggle;
    GL_EXPANDED.has(id) ? GL_EXPANDED.delete(id) : GL_EXPANDED.add(id);
    renderLedger();
    return;
  }
  if (e.target.closest("#acc-new-btn")) return openAccountDialog(null);
  if (e.target.closest("[data-budget-new]")) return openBudgetDialog(null);
  const be = e.target.closest("[data-budget-edit]");
  if (be) return openBudgetDialog(FIN.budgets.find((x) => x.id === be.dataset.budgetEdit));
  const ed = e.target.closest("[data-acc-edit]");
  if (ed) return openAccountDialog(FIN.accounts.find((a) => a.id === ed.dataset.accEdit));
  const lg = e.target.closest("[data-acc-ledger]");
  if (lg) {
    document.getElementById("gl-account").value = lg.dataset.accLedger;
    document.querySelector('#gl-view-seg [data-view="gl"]').click();
  }
});

document.getElementById("gl-csv")?.addEventListener("click", () => {
  if (!FIN.loaded) return;
  const d = ledgerExportData();
  if (!d) return;
  csvDownload(`${pdfSafeName(d.title)}.csv`, d.head, [...d.body, ...(d.foot || [])]);
});
document.getElementById("gl-pdf")?.addEventListener("click", () => {
  if (!FIN.loaded) return;
  const d = ledgerExportData();
  if (!d) return;
  try { downloadFinanceReportPdf(d.title, d.subtitle, d.head, d.body, d.foot, { rightCols: d.right }); } catch (err) { toast(err.message, "error"); }
});

/* ============================================================
   OVERVIEW — finance tiles, chart, class collection, payments
   ============================================================ */
async function loadFinanceOverview() {
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  let invoices = [], payments = [];
  try {
    [invoices, payments] = await Promise.all([pbAll("fee_invoices", { sort: "-created" }), pbAll("fee_payments", { sort: "-paid_on,-created" }), loadFinanceData()]);
  } catch (err) {
    console.warn("Finance overview unavailable:", err);
    ["ov-collected", "ov-outstanding", "ov-cash"].forEach((id) => set(id, "—"));
    const box = document.getElementById("ov-byclass");
    if (box) box.innerHTML = financeSetupHint(err);
    const rp = document.getElementById("ov-recent-payments");
    if (rp) rp.innerHTML = "";
    return;
  }
  const t = currentTermInfo();
  const termStart = termStartDate();
  const posted = payments.filter((p) => p.status !== "reversed");
  const collected = posted.filter((p) => dayOf(p.paid_on) >= termStart).reduce((s, p) => s + (Number(p.amount) || 0), 0);
  const live = invoices.filter((i) => i.status !== "void");
  const outstanding = live.reduce((s, i) => s + (Number(i.balance) || 0), 0);
  const debtors = new Set(live.filter((i) => Number(i.balance) > 0).map((i) => i.student_auth_id)).size;
  set("ov-collected", naira(collected, { compact: true }));
  set("ov-collected-foot", `Since ${fmtDate(termStart)}`);
  set("ov-outstanding", naira(outstanding, { compact: true }));
  set("ov-outstanding-foot", debtors ? `${debtors} student${debtors === 1 ? "" : "s"} owing` : "Nobody owing");
  const asAt = balancesBetween("", todayIso());
  set("ov-cash", naira(cashAccounts().reduce((s, a) => s + (asAt[a.code]?.balance || 0), 0), { compact: true }));

  // By class (current term + session; falls back to all invoices)
  let termInv = live.filter((i) => i.term === t.term && i.session === t.session);
  set("ov-byclass-sub", termInv.length ? `${t.term} · ${t.session}` : "All invoices");
  if (!termInv.length) termInv = live;
  const byClass = {};
  termInv.forEach((i) => {
    const k = i.class_name || "Unassigned";
    byClass[k] = byClass[k] || { amount: 0, paid: 0 };
    byClass[k].amount += Number(i.amount) || 0;
    byClass[k].paid += Number(i.amount_paid) || 0;
  });
  const box = document.getElementById("ov-byclass");
  if (box) {
    const entries = Object.entries(byClass).sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
    box.innerHTML = entries.length ? entries.map(([k, v]) => {
      const pct = v.amount ? Math.round((v.paid / v.amount) * 100) : 0;
      return `<div><div class="flex justify-between text-sm mb-1.5"><span class="font-medium">${escapeHtml(k)}</span><span class="text-ink/55 tabular">${naira(v.paid, { compact: true })} / ${naira(v.amount, { compact: true })} · <b class="text-ink">${pct}%</b></span></div><div class="bar"><i style="width:${pct}%"></i></div></div>`;
    }).join("") : `<div class="empty">${iconSvg("receipt")}No invoices yet. Use “Bill a class” to raise this term's fees.</div>`;
  }

  // Recent payments
  const rp = document.getElementById("ov-recent-payments");
  if (rp) {
    rp.innerHTML = posted.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Date</th><th>Student</th><th>Class</th><th>Method</th><th>Receipt</th><th class="num">Amount</th></tr></thead><tbody>${posted.slice(0, 6).map((p) => `<tr><td class="whitespace-nowrap">${fmtDate(p.paid_on)}</td><td class="font-medium">${escapeHtml(p.student_name)}</td><td>${escapeHtml(p.class_name || "")}</td><td class="capitalize">${escapeHtml(String(p.method).replace("_", " "))}</td><td class="font-idmono text-[12.5px]">${escapeHtml(p.receipt_no)}</td><td class="num font-semibold">${naira(p.amount)}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">${iconSvg("wallet")}No payments recorded yet.</div>`;
  }

  // Income vs expense, last 6 months
  const months = [];
  const now = new Date();
  for (let i = 5; i >= 0; i--) {
    const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
    months.push({ key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`, label: d.toLocaleDateString("en-GB", { month: "short" }), inc: 0, exp: 0 });
  }
  FIN.entries.forEach((e) => {
    const m = months.find((x) => dayOf(e.date).startsWith(x.key));
    if (!m) return;
    e.lines.forEach((l) => {
      const a = accountByCode(l.account_code);
      if (!a) return;
      if (a.type === "income") m.inc += (Number(l.credit) || 0) - (Number(l.debit) || 0);
      if (a.type === "expense") m.exp += (Number(l.debit) || 0) - (Number(l.credit) || 0);
    });
  });
  const canvas = document.getElementById("ov-finance-chart");
  if (canvas && typeof Chart !== "undefined") {
    const css = getComputedStyle(document.documentElement);
    const c1 = css.getPropertyValue("--forest-600").trim() || "#3c7360";
    if (ovFinanceChart) ovFinanceChart.destroy();
    ovFinanceChart = new Chart(canvas.getContext("2d"), {
      type: "bar",
      data: { labels: months.map((m) => m.label), datasets: [
        { label: "Income", data: months.map((m) => r2(m.inc)), backgroundColor: c1, borderRadius: 6, maxBarThickness: 28 },
        { label: "Expenses", data: months.map((m) => r2(m.exp)), backgroundColor: "#e0a39b", borderRadius: 6, maxBarThickness: 28 },
      ] },
      options: {
        responsive: true, maintainAspectRatio: false,
        plugins: { legend: { position: "bottom", labels: { boxWidth: 10, boxHeight: 10, usePointStyle: true } }, tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label}: ${naira(ctx.parsed.y)}` } } },
        scales: { y: { beginAtZero: true, grid: { color: "rgba(0,0,0,0.05)" }, ticks: { callback: (v) => naira(v, { compact: true }) } }, x: { grid: { display: false } } },
      },
    });
  }
}
