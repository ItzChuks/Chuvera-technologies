/* ============================================================
   parent.js — parent.html. A guardian (auth collection
   "guardians") is linked to one or more students; API rules let
   them read only those children's records.
   ============================================================ */

let GUARDIAN = null;
let CHILDREN = [];
let CHILD = null;
const PD = { scores: [], attendance: [], invoices: [], payments: [], tt: null, messages: [], events: [] };

const PARENT_TITLES = {
  overview: ["Overview", "How your child is doing"],
  results: ["Results", "Scores and report cards"],
  attendance: ["Attendance", "Days present, late and absent this term"],
  timetable: ["Timetable", "Your child's school week"],
  fees: ["Fees & Payments", "Bills, receipts and online payment"],
  notices: ["Notices", "Messages from the school"],
  calendar: ["School Calendar", "Holidays, exams and meetings"],
};

function setActiveTab(tab) {
  if (!PARENT_TITLES[tab]) tab = "overview";
  document.querySelectorAll(".tab-section").forEach((el) => el.classList.add("hidden"));
  document.getElementById(`tab-${tab}`).classList.remove("hidden");
  document.querySelectorAll("#sidebar-nav .nav-btn").forEach((b) => b.classList.toggle("active", b.dataset.tab === tab));
  document.getElementById("page-title").textContent = PARENT_TITLES[tab][0];
  document.getElementById("page-subtitle").textContent = CHILD ? `${CHILD.full_name} · ${PARENT_TITLES[tab][1]}` : PARENT_TITLES[tab][1];
  requestAnimationFrame(refreshNavIndicators);
}

document.querySelectorAll("#sidebar-nav .nav-btn").forEach((b) => b.addEventListener("click", () => navigateToTab(b.dataset.tab)));
document.querySelectorAll("[data-goto]").forEach((b) => b.addEventListener("click", () => navigateToTab(b.dataset.goto)));
document.getElementById("logout-btn").addEventListener("click", () => confirmLogout("parent-auth.html"));

function gradeCls(g) { const c = String(g || "").charAt(0).toUpperCase(); return c ? `grade-${c}` : "pill-gray"; }
function childPhoto(s) { return s.photo ? pb.files.getURL(s, s.photo) : ""; }

function renderChildSwitch() {
  const box = document.getElementById("child-switch");
  box.innerHTML = CHILDREN.length > 1 ? CHILDREN.map((c) => {
    const url = childPhoto(c);
    return `<button type="button" class="child-chip ${c.id === CHILD.id ? "on" : ""}" data-child="${c.id}"><span class="cc-av" style="background:${avatarColor(c.id)}">${url ? `<img src="${url}" alt="" />` : escapeHtml(initials(c.full_name))}</span>${escapeHtml(c.full_name.split(" ")[0])}</button>`;
  }).join("") : "";
  box.querySelectorAll("[data-child]").forEach((b) => b.addEventListener("click", () => {
    CHILD = CHILDREN.find((c) => c.id === b.dataset.child);
    try { localStorage.setItem("chuvera_parent_child", CHILD.id); } catch (_) {}
    renderChildSwitch();
    loadChild();
  }));
}

async function loadChild() {
  if (!CHILD) return;
  const t = currentTermInfo();
  const range = currentTermRange();
  const f = (expr, params) => pb.filter(expr, params);
  document.getElementById("page-subtitle").textContent = `${CHILD.full_name} · ${PARENT_TITLES[new URL(location.href).searchParams.get("tab") || "overview"]?.[1] || ""}`;
  const [scores, attendance, invoices, payments, tt, school, cls, mine, events] = await Promise.all([
    pbAll("scores", { filter: f("student_auth_id = {:s}", { s: CHILD.id }) }).catch(() => []),
    pbAll("attendance", { filter: f("student_auth_id = {:s} && date >= {:f} && date <= {:t}", { s: CHILD.id, f: range.from, t: range.to }), sort: "-date" }).catch(() => []),
    pbAll("fee_invoices", { filter: f("student_auth_id = {:s}", { s: CHILD.id }), sort: "-created" }).catch(() => []),
    pbAll("fee_payments", { filter: f("student_auth_id = {:s}", { s: CHILD.id }), sort: "-paid_on" }).catch(() => []),
    findTimetable(CHILD.class_name || "", CHILD.arm || "", t.term, t.session).catch(() => null),
    pb.collection("messages").getList(1, 15, { filter: "scope = 'school'", sort: "-created", requestKey: null }).then((r) => r.items).catch(() => []),
    pb.collection("messages").getList(1, 15, { filter: f("scope = 'class' && target = {:c}", { c: CHILD.class_name || "" }), sort: "-created", requestKey: null }).then((r) => r.items).catch(() => []),
    pb.collection("messages").getList(1, 15, { filter: f("scope = 'student' && target = {:s}", { s: CHILD.school_id || "" }), sort: "-created", requestKey: null }).then((r) => r.items).catch(() => []),
    loadUpcomingEvents({ audience: "parents", days: 120, limit: 20 }),
  ]);
  Object.assign(PD, { scores, attendance, invoices, payments, tt, events, messages: [...school, ...cls, ...mine].sort((a, b) => b.created.localeCompare(a.created)) });
  renderOverview();
  renderResults();
  renderAttendance();
  renderTimetable();
  renderFees();
  renderNotices();
  document.getElementById("cal-list").innerHTML = eventsListHtml(PD.events);
  hydrateIcons();
}

function termScores(term) { return PD.scores.filter((s) => s.term === term); }
function avgOf(rows) { const n = rows.map((r) => Number(r.total)).filter((x) => !isNaN(x)); return n.length ? (n.reduce((a, b) => a + b, 0) / n.length).toFixed(1) : "—"; }
function latestTerm() { return ["Third Term", "Second Term", "First Term"].find((t) => termScores(t).length) || currentTermInfo().term; }

function renderOverview() {
  const set = (id, v) => (document.getElementById(id).textContent = v);
  const url = childPhoto(CHILD);
  const ph = document.getElementById("ov-photo");
  ph.innerHTML = url ? `<img src="${url}" alt="" class="w-full h-full object-cover" />` : escapeHtml(initials(CHILD.full_name));
  ph.style.background = url ? "" : avatarColor(CHILD.id);
  const gp = (GUARDIAN.full_name || "").split(/\s+/).filter(Boolean);
  const honor = /^(mr|mrs|ms|miss|dr|prof|engr|chief|pastor|rev|alhaji|alhaja)\.?$/i;
  set("ov-greet", `${greeting()}, ${gp.length > 1 && honor.test(gp[0]) ? `${gp[0]} ${gp[gp.length - 1]}` : gp[0] || "Parent"}`);
  set("ov-name", CHILD.full_name);
  set("ov-meta", `${CHILD.class_name || ""}${CHILD.arm ? " " + CHILD.arm : ""} · ${CHILD.school_id || ""}`);
  const lt = latestTerm();
  set("ov-avg", avgOf(termScores(lt)));
  const att = attendanceSummary(PD.attendance);
  set("ov-att", att.total ? `${att.pct}%` : "—");
  const bal = PD.invoices.filter((i) => i.status !== "void").reduce((s, i) => s + Number(i.balance || 0), 0);
  set("ov-bal", PD.invoices.length ? naira(bal, { compact: true }) : "—");
  const todayRec = PD.attendance.find((r) => r.date === todayIso());
  set("ov-today-status", todayRec ? todayRec.status.charAt(0).toUpperCase() + todayRec.status.slice(1) : DAYS.includes(todayKey()) ? "Not marked yet" : "No school");
  set("ov-today-sub", new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }));
  document.getElementById("ov-today").innerHTML = todayLessonsHtml(PD.tt);
  set("ov-res-sub", lt);
  const rows = termScores(lt).sort((a, b) => (Number(b.total) || 0) - (Number(a.total) || 0)).slice(0, 5);
  document.getElementById("ov-results").innerHTML = rows.length ? `<div class="space-y-3">${rows.map((r) => `<div><div class="flex justify-between text-sm mb-1.5"><span class="font-medium truncate pr-3">${escapeHtml(r.subject)}</span><span class="flex items-center gap-2"><b class="tabular">${r.total ?? "—"}</b><span class="pill ${gradeCls(r.grade)}">${escapeHtml(r.grade || "")}</span></span></div><div class="bar"><i style="width:${Math.min(100, Number(r.total) || 0)}%"></i></div></div>`).join("")}</div>` : `<div class="empty">${iconSvg("award")}No results published yet.</div>`;
  document.getElementById("ov-notices").innerHTML = noticesHtml(PD.messages.slice(0, 3));
  document.getElementById("ov-events").innerHTML = eventsListHtml(PD.events.slice(0, 4));
  document.getElementById("fees-due-badge").classList.toggle("hidden", !(bal > 0));
}

function renderResults() {
  const term = document.getElementById("res-term").value;
  const rows = termScores(term);
  const att = attendanceSummary(PD.attendance);
  document.getElementById("res-avg").textContent = avgOf(rows);
  document.getElementById("res-info").innerHTML = [
    ["Student", CHILD.full_name], ["Student ID", CHILD.school_id], ["Class", `${CHILD.class_name || ""}${CHILD.arm ? " " + CHILD.arm : ""}`], ["Term", term],
    ["Attendance (term)", att.total ? `${att.present + att.late}/${att.total} · ${att.pct}%` : "—"],
  ].map(([k, v]) => `<div><span>${k}</span><b>${escapeHtml(v || "—")}</b></div>`).join("");
  document.getElementById("res-body").innerHTML = rows.length ? rows.map((r) => `<tr><td class="font-medium">${escapeHtml(r.subject)}</td><td class="num">${r.ca1 ?? "—"}</td><td class="num">${r.ca2 ?? "—"}</td><td class="num">${r.exam ?? "—"}</td><td class="num font-semibold">${r.total ?? "—"}</td><td><span class="pill ${gradeCls(r.grade)}">${escapeHtml(r.grade || "—")}</span></td><td class="num">${r.position ?? "—"}</td></tr>`).join("") : `<tr><td colspan="7" class="text-center text-ink/40 py-8">No results for ${escapeHtml(term)} yet.</td></tr>`;
  const rem = rows.find((r) => r.teacher_remark || r.admin_remark);
  document.getElementById("res-remarks").innerHTML = rem ? `<div><p class="text-ink/50 mb-1">Teacher's remark</p><p class="font-medium">${escapeHtml(rem.teacher_remark || "—")}</p></div><div><p class="text-ink/50 mb-1">Principal's remark</p><p class="font-medium">${escapeHtml(rem.admin_remark || "—")}</p></div>` : "";
}
document.getElementById("res-term").addEventListener("change", renderResults);
document.getElementById("res-pdf").addEventListener("click", () => {
  const term = document.getElementById("res-term").value;
  try { downloadReportCardPdf(CHILD, termScores(term), { term, session: currentTermInfo().session, attendance: attendanceSummary(PD.attendance) }); } catch (err) { toast(err.message, "error"); }
});

function renderAttendance() {
  const s = attendanceSummary(PD.attendance);
  document.getElementById("att-stats").innerHTML = `
    <div class="stat accent"><p class="stat-label">${iconSvg("check")} Attendance</p><p class="stat-value">${s.total ? s.pct + "%" : "—"}</p><p class="stat-foot">${s.total} school days recorded</p></div>
    <div class="stat"><p class="stat-label">Present</p><p class="stat-value">${s.present}</p></div>
    <div class="stat"><p class="stat-label">Late</p><p class="stat-value">${s.late}</p></div>
    <div class="stat"><p class="stat-label">Absent</p><p class="stat-value ${s.absent ? "neg" : ""}">${s.absent}</p></div>`;
  document.getElementById("att-days").innerHTML = PD.attendance.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Date</th><th>Status</th><th>Note</th><th>Marked by</th></tr></thead><tbody>${PD.attendance.map((r) => `<tr><td>${new Date(r.date + "T12:00:00").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" })}</td><td><span class="pill ${ATT_PILL[r.status]} capitalize">${r.status}</span></td><td class="text-ink/60">${escapeHtml(r.note || "")}</td><td class="text-ink/50 text-[12px]">${escapeHtml(r.marked_by_name || "")}</td></tr>`).join("")}</tbody></table></div>` : `<div class="empty">${iconSvg("check")}The class register hasn't been taken yet this term.</div>`;
}

function renderTimetable() {
  const t = currentTermInfo();
  document.getElementById("tt-sub").textContent = `${CHILD.class_name || ""}${CHILD.arm ? " " + CHILD.arm : ""} · ${t.term} ${t.session}`;
  document.getElementById("tt-week").innerHTML = timetableGridHtml(PD.tt);
}

function renderFees() {
  const live = PD.invoices.filter((i) => i.status !== "void");
  const billed = live.reduce((s, i) => s + Number(i.amount || 0), 0);
  const paid = live.reduce((s, i) => s + Number(i.amount_paid || 0), 0);
  const bal = live.reduce((s, i) => s + Number(i.balance || 0), 0);
  const set = (id, v) => (document.getElementById(id).textContent = v);
  set("fee-stat-billed", naira(billed)); set("fee-stat-paid", naira(paid)); set("fee-stat-balance", naira(bal));
  set("fee-stat-paid-foot", billed ? `${Math.round((paid / billed) * 100)}% paid` : "Nothing billed yet");
  set("fee-stat-balance-foot", bal > 0 ? "Pay online or at the bursary" : "All paid up 🎉");
  document.getElementById("fee-invoices").innerHTML = PD.invoices.length ? PD.invoices.map((inv) => {
    const pct = inv.amount ? Math.min(100, Math.round((Number(inv.amount_paid) / Number(inv.amount)) * 100)) : 0;
    const pill = inv.status === "paid" ? "pill-ok" : inv.status === "partial" ? "pill-warn" : inv.status === "void" ? "pill-gray" : "pill-bad";
    return `<div class="inv-card ${inv.status === "void" ? "opacity-60" : ""}">
      <div class="flex items-start justify-between gap-3"><div><p class="font-semibold">${escapeHtml(`${inv.term || "Fees"} ${inv.session || ""}`)}</p><p class="text-xs text-ink/45 font-idmono">${escapeHtml(inv.invoice_no)} · Due ${fmtDate(inv.due_date)}</p></div><span class="pill ${pill} capitalize">${escapeHtml(inv.status)}</span></div>
      <ul class="mt-3 text-sm divide-y divide-ink/5">${(inv.items || []).map((it) => `<li class="flex justify-between py-1.5"><span class="text-ink/70">${escapeHtml(it.description)}</span><span class="tabular">${naira(it.amount)}</span></li>`).join("")}</ul>
      <div class="mt-3"><div class="bar"><i style="width:${pct}%"></i></div></div>
      <div class="flex flex-wrap items-center justify-between gap-2 mt-2.5 text-sm"><span class="text-ink/55">Paid <b class="text-ink">${naira(inv.amount_paid)}</b> of ${naira(inv.amount)}</span>
        <span class="flex items-center gap-2">${Number(inv.balance) > 0 && inv.status !== "void" ? `<button type="button" class="btn btn-primary btn-sm" data-pay="${inv.id}">${iconSvg("card")} Pay ${naira(inv.balance)}</button>` : ""}<button type="button" class="btn btn-ghost btn-sm" data-inv-pdf="${inv.id}">${iconSvg("download")}</button></span></div>
    </div>`;
  }).join("") : `<div class="empty">${iconSvg("receipt")}No bills yet.</div>`;
  document.getElementById("fee-payments").innerHTML = PD.payments.length ? PD.payments.map((p) => `
    <button type="button" data-rct="${p.id}" class="w-full flex items-center gap-3 p-3 rounded-xl border border-ink/10 hover:border-forest-600/40 text-left ${p.status === "reversed" ? "opacity-50" : ""}">
      <span class="w-9 h-9 rounded-lg grid place-items-center bg-mint-100 text-forest-700 shrink-0">${iconSvg("receipt")}</span>
      <span class="flex-1 min-w-0"><span class="block text-sm font-semibold">${naira(p.amount)}</span><span class="block text-xs text-ink/45 truncate">${fmtDate(p.paid_on)} · ${escapeHtml(String(p.method).replace("_", " "))} · ${escapeHtml(p.receipt_no)}</span></span>
      <span class="text-ink/35">${iconSvg("download")}</span></button>`).join("") : `<p class="text-sm text-ink/40">No payments yet.</p>`;
}

document.getElementById("tab-fees").addEventListener("click", (e) => {
  const p = e.target.closest("[data-pay]");
  if (p) return startOnlinePayment(PD.invoices.find((i) => i.id === p.dataset.pay), "parent.html");
  const d = e.target.closest("[data-inv-pdf]");
  if (d) { const inv = PD.invoices.find((i) => i.id === d.dataset.invPdf); return downloadInvoicePdf(inv, PD.payments.filter((x) => x.invoice_id === inv.id)); }
  const r = e.target.closest("[data-rct]");
  if (r) { const pay = PD.payments.find((x) => x.id === r.dataset.rct); downloadReceiptPdf(pay, PD.invoices.find((i) => i.id === pay.invoice_id)); }
});

function noticesHtml(list) {
  if (!list.length) return `<div class="empty">${iconSvg("bell")}No notices yet.</div>`;
  const label = { school: "School-wide", class: "Class", student: "About your child" };
  return `<div class="space-y-2.5">${list.map((m) => `<div class="p-3 rounded-xl border border-ink/10"><div class="flex items-center justify-between gap-2 mb-1"><span class="pill ${m.scope === "student" ? "pill-blue" : "pill-gray"}">${label[m.scope] || m.scope}</span><span class="text-[11px] text-ink/40">${fmtDate(m.created)}</span></div><p class="text-sm font-semibold">${escapeHtml(m.from_name || "School")}</p><p class="text-sm text-ink/70 whitespace-pre-wrap">${escapeHtml(m.content || "")}</p></div>`).join("")}</div>`;
}
function renderNotices() { document.getElementById("notices-list").innerHTML = noticesHtml(PD.messages); }

(async function init() {
  if (!pb.authStore.isValid || pb.authStore.record?.collectionName !== "guardians") return location.replace("parent-auth.html");
  try {
    GUARDIAN = await pb.collection("guardians").getOne(pb.authStore.record.id, { expand: "students", requestKey: null });
  } catch (err) {
    if (err.status === 0) { toast("You're offline — reconnect to see the latest.", "error"); return; }
    pb.authStore.clear();
    return location.replace("parent-auth.html");
  }
  CHILDREN = (GUARDIAN.expand?.students || []).sort((a, b) => a.full_name.localeCompare(b.full_name));
  document.getElementById("sp-name").textContent = GUARDIAN.full_name || "Parent";
  document.getElementById("sp-meta").textContent = `${fmtPhone(GUARDIAN.phone)} · ${CHILDREN.length} child${CHILDREN.length === 1 ? "" : "ren"}`;
  document.getElementById("sp-avatar").textContent = initials(GUARDIAN.full_name || "P");
  if (!CHILDREN.length) {
    document.getElementById("no-children").classList.remove("hidden");
    document.querySelectorAll(".tab-section").forEach((s) => s.classList.add("hidden"));
    return;
  }
  let saved = null;
  try { saved = localStorage.getItem("chuvera_parent_child"); } catch (_) {}
  CHILD = CHILDREN.find((c) => c.id === saved) || CHILDREN[0];
  document.getElementById("res-term").value = currentTermInfo().term;
  renderChildSwitch();
  initTabRouter("overview");
  await loadChild();
  handlePaystackReturn(() => loadChild());
})();
