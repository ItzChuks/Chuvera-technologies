/* ============================================================
   admin-ops.js — admin tabs: Attendance, Timetable (see
   timetable-admin.js), Calendar, Parents, SMS & WhatsApp alerts,
   plus the overview's "Upcoming" card.
   ============================================================ */

/* ================= Attendance ================= */
function initAdminAttendance() {
  const root = document.getElementById("tab-attendance");
  if (root.dataset.ready) return;
  root.dataset.ready = "1";
  mountAttendance("tab-attendance", {
    getClasses: async () => {
      if (!CLASSES_CACHE.length) await loadClasses();
      const out = [];
      CLASSES_CACHE.forEach((c) => {
        if (c.arms && c.arms.length) c.arms.forEach((a) => out.push({ className: c.name, arm: a }));
        else out.push({ className: c.name, arm: "" });
      });
      return out;
    },
  });
}

/* ================= Calendar ================= */
let CAL = { events: [], month: new Date(new Date().getFullYear(), new Date().getMonth(), 1), editing: null };

async function initCalendarTab() {
  const root = document.getElementById("tab-calendar");
  if (!root.dataset.ready) {
    root.dataset.ready = "1";
    root.innerHTML = `
      <div class="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div class="flex items-center gap-2">
          <button type="button" class="btn btn-ghost btn-sm" id="cal-prev">‹</button>
          <p class="font-display font-bold text-lg w-48 text-center" id="cal-title">—</p>
          <button type="button" class="btn btn-ghost btn-sm" id="cal-next">›</button>
          <button type="button" class="btn btn-ghost btn-sm" id="cal-today">Today</button>
        </div>
        <button type="button" class="btn btn-primary" id="cal-new">${iconSvg("plus")} Add event</button>
      </div>
      <div class="grid xl:grid-cols-[1fr_320px] gap-6">
        <div class="bg-white rounded-2xl border p-4 overflow-x-auto"><div id="cal-grid" class="min-w-[640px]"></div></div>
        <div class="bg-white rounded-2xl border p-5"><p class="card-title mb-3">Coming up</p><div id="cal-upcoming"></div></div>
      </div>`;
    document.getElementById("cal-prev").onclick = () => { CAL.month = new Date(CAL.month.getFullYear(), CAL.month.getMonth() - 1, 1); renderCalendar(); };
    document.getElementById("cal-next").onclick = () => { CAL.month = new Date(CAL.month.getFullYear(), CAL.month.getMonth() + 1, 1); renderCalendar(); };
    document.getElementById("cal-today").onclick = () => { CAL.month = new Date(new Date().getFullYear(), new Date().getMonth(), 1); renderCalendar(); };
    document.getElementById("cal-new").onclick = () => openEventDialog(null);
    root.addEventListener("click", (e) => {
      const ev = e.target.closest("[data-ev]");
      if (ev) return openEventDialog(CAL.events.find((x) => x.id === ev.dataset.ev));
      const day = e.target.closest("[data-day]");
      if (day) openEventDialog(null, day.dataset.day);
    });
  }
  try {
    CAL.events = await pbAll("events", { sort: "start_date" });
  } catch (err) {
    document.getElementById("cal-grid").innerHTML = financeSetupHint(err);
    return;
  }
  renderCalendar();
}

function renderCalendar() {
  const m = CAL.month;
  document.getElementById("cal-title").textContent = m.toLocaleDateString("en-GB", { month: "long", year: "numeric" });
  const first = new Date(m.getFullYear(), m.getMonth(), 1);
  const start = new Date(first);
  start.setDate(first.getDate() - ((first.getDay() + 6) % 7)); // Monday-first
  const today = todayIso();
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  let cells = "";
  for (let i = 0; i < 42; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    const key = iso(d);
    const evs = CAL.events.filter((ev) => key >= ev.start_date && key <= (ev.end_date || ev.start_date));
    const inMonth = d.getMonth() === m.getMonth();
    const weekend = d.getDay() === 0 || d.getDay() === 6;
    cells += `<div data-day="${key}" class="min-h-[92px] border-t border-l border-ink/10 p-1.5 cursor-pointer hover:bg-mint-50 ${inMonth ? "" : "opacity-40"} ${weekend ? "bg-[#faf9f6]" : ""}">
      <div class="text-[11.5px] font-semibold mb-1 ${key === today ? "inline-grid place-items-center w-6 h-6 rounded-full bg-forest-900 text-white" : "text-ink/55"}">${d.getDate()}</div>
      ${evs.slice(0, 3).map((ev) => { const [bg, fg] = EVENT_STYLE[ev.category] || EVENT_STYLE.other; return `<div data-ev="${ev.id}" class="text-[11px] font-medium truncate rounded px-1.5 py-0.5 mb-0.5" style="background:${bg};color:${fg}">${escapeHtml(ev.title)}</div>`; }).join("")}
      ${evs.length > 3 ? `<div class="text-[10.5px] text-ink/45">+${evs.length - 3} more</div>` : ""}
    </div>`;
  }
  document.getElementById("cal-grid").innerHTML = `<div class="grid grid-cols-7 text-[11px] font-semibold uppercase tracking-wide text-ink/45 mb-1">${["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d) => `<div class="px-1.5">${d}</div>`).join("")}</div><div class="grid grid-cols-7 border-r border-b border-ink/10 rounded-lg overflow-hidden">${cells}</div>`;
  const up = CAL.events.filter((ev) => (ev.end_date || ev.start_date) >= today).slice(0, 8);
  document.getElementById("cal-upcoming").innerHTML = eventsListHtml(up);
}

function openEventDialog(ev, day) {
  CAL.editing = ev || null;
  const $ = (id) => document.getElementById(id);
  $("ev-title-h").textContent = ev ? "Edit event" : "Add event";
  $("ev-title").value = ev?.title || "";
  $("ev-desc").value = ev?.description || "";
  $("ev-start").value = ev?.start_date || day || todayIso();
  $("ev-end").value = ev?.end_date || "";
  $("ev-category").value = ev?.category || "academic";
  $("ev-audience").value = ev?.audience || "all";
  $("ev-delete").classList.toggle("hidden", !ev);
  $("ev-notify-wrap").classList.toggle("hidden", !!ev);
  $("ev-notify").checked = false;
  openDlg("dlg-event");
  setTimeout(() => $("ev-title").focus(), 50);
}

document.getElementById("ev-save")?.addEventListener("click", (e) => withBusy(e.currentTarget, async () => {
  const $ = (id) => document.getElementById(id);
  const data = {
    title: $("ev-title").value.trim(), description: $("ev-desc").value.trim(),
    start_date: $("ev-start").value, end_date: $("ev-end").value || "",
    category: $("ev-category").value, audience: $("ev-audience").value,
  };
  if (!data.title || !data.start_date) return toast("Add a title and a date.", "error");
  if (data.end_date && data.end_date < data.start_date) return toast("End date is before the start date.", "error");
  try {
    if (CAL.editing) await pb.collection("events").update(CAL.editing.id, data);
    else await pb.collection("events").create(data);
    if (!CAL.editing && $("ev-notify").checked) {
      await pb.collection("messages").create({ scope: "school", target: "", content: `📅 ${data.title} — ${eventDateLabel(data)}${data.description ? ". " + data.description : ""}`, from_name: ADMIN_PROFILE?.full_name || "School administration" });
    }
    toast("Event saved.");
    closeDlg("dlg-event");
    initCalendarTab();
    loadOverviewEvents();
  } catch (err) { toast(pbErrorDetail(err), "error"); }
}));
document.getElementById("ev-delete")?.addEventListener("click", async () => {
  if (!CAL.editing) return;
  if (!(await confirmModal({ title: "Delete this event?", confirmLabel: "Delete", danger: true }))) return;
  await pb.collection("events").delete(CAL.editing.id);
  closeDlg("dlg-event");
  initCalendarTab();
  loadOverviewEvents();
});

async function loadOverviewEvents() {
  const box = document.getElementById("ov-events");
  if (!box) return;
  box.innerHTML = eventsListHtml(await loadUpcomingEvents({ limit: 5 }));
}

/* ================= Parents ================= */
let PARENTS = { list: [], students: [], lastCodes: [] };

async function initParentsTab() {
  const root = document.getElementById("tab-parents");
  if (!root.dataset.ready) {
    root.dataset.ready = "1";
    root.innerHTML = `
      <div class="grid lg:grid-cols-[1fr_340px] gap-6 items-start">
        <div class="bg-white rounded-2xl border p-5 min-w-0">
          <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div><p class="card-title">Parent logins</p><p class="card-sub">Parents sign in at <b>parent-auth.html</b> with their phone number and access code.</p></div>
            <input id="par-search" class="inp !w-56" placeholder="Search name, phone or child…" />
          </div>
          <div id="par-list"><div class="skeleton h-24 rounded-xl"></div></div>
        </div>
        <div class="space-y-6">
          <div class="bg-white rounded-2xl border p-5">
            <p class="card-title">Quick start</p>
            <p class="card-sub mb-4">Creates a login for every guardian phone already on your student records. Brothers and sisters with the same guardian phone share one login.</p>
            <button type="button" id="par-bulk" class="btn btn-primary w-full">${iconSvg("users")} Create logins from student records</button>
          </div>
          <div class="bg-white rounded-2xl border p-5">
            <p class="card-title mb-3">Add or link a parent</p>
            <div class="space-y-3">
              <div class="field"><label>Phone number</label><input id="par-phone" class="inp" placeholder="0803 123 4567" /></div>
              <div class="field"><label>Name</label><input id="par-name" class="inp" placeholder="Mrs. Okafor" /></div>
              <div class="field"><label>Relationship</label><select id="par-rel" class="sel"><option>Parent</option><option>Mother</option><option>Father</option><option>Guardian</option><option>Sponsor</option></select></div>
              <div class="field"><label>Children</label><input id="par-child-search" class="inp" placeholder="Search students…" /><div id="par-child-list" class="max-h-44 overflow-y-auto border border-ink/10 rounded-xl mt-1.5 divide-y divide-ink/5 text-sm"></div></div>
              <button type="button" id="par-save" class="btn btn-primary w-full">Save parent</button>
            </div>
          </div>
        </div>
      </div>`;
    document.getElementById("par-search").addEventListener("input", debounce(renderParents, 200));
    document.getElementById("par-child-search").addEventListener("input", debounce(renderParentChildPicker, 150));
    document.getElementById("par-bulk").addEventListener("click", (e) => withBusy(e.currentTarget, parentsBulk));
    document.getElementById("par-save").addEventListener("click", (e) => withBusy(e.currentTarget, parentsSave));
    root.addEventListener("click", async (e) => {
      const rs = e.target.closest("[data-par-reset]");
      if (rs) {
        const g = PARENTS.list.find((x) => x.id === rs.dataset.parReset);
        if (!(await confirmModal({ title: "Issue a new access code?", message: `The old code for ${g.phone} stops working immediately.`, confirmLabel: "New code" }))) return;
        try { const r = await pbPost("/api/custom/guardian/reset-code", { guardianId: g.id }); showParentCodes([{ phone: r.phone, name: g.full_name, code: r.code, children: childNames(g) }]); } catch (err) { toast(err.message, "error"); }
        return;
      }
      const un = e.target.closest("[data-par-unlink]");
      if (un) {
        const [gid, sid] = un.dataset.parUnlink.split(":");
        const g = PARENTS.list.find((x) => x.id === gid);
        await pb.collection("guardians").update(gid, { students: (g.students || []).filter((x) => x !== sid) });
        return loadParents();
      }
      const del = e.target.closest("[data-par-del]");
      if (del && (await confirmModal({ title: "Remove this parent login?", message: "Their children's records are not affected.", confirmLabel: "Remove", danger: true }))) {
        await pb.collection("guardians").delete(del.dataset.parDel);
        loadParents();
      }
      if (e.target.closest("#par-codes-pdf")) parentSlipsPdf();
      if (e.target.closest("#par-codes-csv")) {
        const esc = (v) => { const x = String(v ?? ""); return /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x; };
        const csv = [["Parent", "Phone", "Access code", "Children"], ...PARENTS.lastCodes.map((c) => [c.name, c.phone, c.code, (c.children || []).join("; ")])].map((r) => r.map(esc).join(",")).join("\n");
        const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv" })); a.download = "parent-access-codes.csv"; a.click();
      }
    });
  }
  loadParents();
}

const PAR_PICKED = new Set();
async function loadParents() {
  try {
    const [list, students] = await Promise.all([
      pbAll("guardians", { sort: "full_name", expand: "students" }),
      pbAll("students", { sort: "full_name", fields: "id,full_name,school_id,class_name,arm,guardian_phone,guardian_name" }),
    ]);
    PARENTS.list = list;
    PARENTS.students = students;
    renderParents();
    renderParentChildPicker();
  } catch (err) {
    document.getElementById("par-list").innerHTML = financeSetupHint(err);
  }
}

function childNames(g) { return (g.expand?.students || []).map((s) => `${s.full_name} (${s.class_name || ""})`); }

function renderParents() {
  const q = document.getElementById("par-search").value.trim().toLowerCase();
  const list = PARENTS.list.filter((g) => !q || `${g.full_name} ${g.phone} ${childNames(g).join(" ")}`.toLowerCase().includes(q));
  const withPhones = PARENTS.students.filter((s) => s.guardian_phone).length;
  const linked = new Set(PARENTS.list.flatMap((g) => g.students || [])).size;
  document.getElementById("par-list").innerHTML = `
    <div class="flex flex-wrap gap-2 mb-3 text-xs"><span class="pill pill-blue">${PARENTS.list.length} parent logins</span><span class="pill pill-ok">${linked} of ${PARENTS.students.length} students linked</span>${withPhones < PARENTS.students.length ? `<span class="pill pill-warn">${PARENTS.students.length - withPhones} students have no guardian phone</span>` : ""}</div>
    <div id="par-codes"></div>
    ${list.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Parent</th><th>Phone</th><th>Children</th><th>Last seen</th><th class="num"></th></tr></thead><tbody>${list.map((g) => `
      <tr><td><div class="font-medium">${escapeHtml(g.full_name || "—")}</div><div class="text-[11px] text-ink/45">${escapeHtml(g.relationship || "")}</div></td>
      <td class="font-idmono text-[12.5px] whitespace-nowrap">${escapeHtml(fmtPhone(g.phone))}</td>
      <td class="!whitespace-normal">${(g.expand?.students || []).map((s) => `<span class="pill pill-gray mr-1 mb-1">${escapeHtml(s.full_name)} · ${escapeHtml(s.class_name || "")}<button type="button" class="ml-1 text-ink/40 hover:text-red-600" data-par-unlink="${g.id}:${s.id}" title="Unlink">✕</button></span>`).join("") || `<span class="text-ink/40 text-xs">None</span>`}</td>
      <td class="text-[12px] text-ink/55">${g.last_login_at ? fmtDate(g.last_login_at) : "Never"}</td>
      <td class="num whitespace-nowrap"><button type="button" class="btn btn-ghost btn-sm" data-par-reset="${g.id}">New code</button><button type="button" class="btn btn-danger btn-sm ml-1" data-par-del="${g.id}">Remove</button></td></tr>`).join("")}</tbody></table></div>`
    : `<div class="empty">${iconSvg("users")}No parent logins yet. Use <b>Create logins from student records</b> to set everyone up in one go.</div>`}`;
  if (PARENTS.lastCodes.length) showParentCodes(PARENTS.lastCodes, false);
}

function renderParentChildPicker() {
  const q = document.getElementById("par-child-search").value.trim().toLowerCase();
  const list = PARENTS.students.filter((s) => !q || `${s.full_name} ${s.school_id} ${s.class_name}`.toLowerCase().includes(q)).slice(0, 100);
  document.getElementById("par-child-list").innerHTML = list.map((s) => `<label class="flex items-center gap-2 px-3 py-1.5 cursor-pointer hover:bg-mint-50"><input type="checkbox" data-pick-child="${s.id}" ${PAR_PICKED.has(s.id) ? "checked" : ""} /><span class="flex-1 truncate">${escapeHtml(s.full_name)}</span><span class="text-[11px] text-ink/45">${escapeHtml(s.class_name || "")}</span></label>`).join("") || `<p class="p-3 text-ink/40">No students.</p>`;
  document.querySelectorAll("[data-pick-child]").forEach((cb) => cb.addEventListener("change", () => {
    cb.checked ? PAR_PICKED.add(cb.dataset.pickChild) : PAR_PICKED.delete(cb.dataset.pickChild);
    const first = PARENTS.students.find((s) => s.id === cb.dataset.pickChild);
    if (cb.checked && first && !document.getElementById("par-phone").value && first.guardian_phone) {
      document.getElementById("par-phone").value = first.guardian_phone;
      document.getElementById("par-name").value = first.guardian_name || "";
    }
  }));
}

async function parentsSave() {
  const phone = document.getElementById("par-phone").value.trim();
  if (!phone) return toast("Enter the parent's phone number.", "error");
  if (!PAR_PICKED.size) return toast("Tick at least one child.", "error");
  try {
    const r = await pbPost("/api/custom/guardian/upsert", { phone, fullName: document.getElementById("par-name").value.trim(), relationship: document.getElementById("par-rel").value, studentIds: [...PAR_PICKED] });
    PAR_PICKED.clear();
    ["par-phone", "par-name", "par-child-search"].forEach((id) => (document.getElementById(id).value = ""));
    await loadParents();
    if (r.code) {
      const g = PARENTS.list.find((x) => x.id === r.id);
      showParentCodes([{ phone: r.phone, name: g?.full_name, code: r.code, children: g ? childNames(g) : [] }]);
    } else toast("Children linked to the existing parent login.");
  } catch (err) { toast(err.message, "error"); }
}

async function parentsBulk() {
  if (!(await confirmModal({ title: "Create parent logins?", message: "One login per guardian phone number on your student records. Existing logins are kept and new children are linked to them.", confirmLabel: "Create logins" }))) return;
  try {
    const r = await pbPost("/api/custom/guardian/from-students", {});
    await loadParents();
    if (r.created.length) showParentCodes(r.created);
    toast(`${r.created.length} new parent login${r.created.length === 1 ? "" : "s"}${r.linked ? `, ${r.linked} children linked to existing logins` : ""}${r.skipped ? `, ${r.skipped} invalid phone numbers skipped` : ""}.`);
  } catch (err) { toast(err.message, "error"); }
}

function showParentCodes(codes, remember = true) {
  if (remember) PARENTS.lastCodes = codes;
  const box = document.getElementById("par-codes");
  if (!box) return;
  box.innerHTML = `<div class="rounded-xl border-2 border-dashed border-amber-300 bg-amber-50 p-4 mb-4">
    <div class="flex flex-wrap items-center justify-between gap-2 mb-2"><p class="font-semibold text-sm">New access codes — print or save these now. They aren't shown again.</p>
    <div class="flex gap-2"><button type="button" id="par-codes-pdf" class="btn btn-primary btn-sm">${iconSvg("download")} Print slips</button><button type="button" id="par-codes-csv" class="btn btn-ghost btn-sm">CSV</button></div></div>
    <div class="max-h-48 overflow-y-auto text-sm divide-y divide-amber-200">${codes.map((c) => `<div class="flex flex-wrap gap-x-4 py-1.5"><span class="font-idmono">${escapeHtml(fmtPhone(c.phone))}</span><b class="font-idmono tracking-widest">${escapeHtml(c.code)}</b><span class="text-ink/60">${escapeHtml(c.name || "")}</span><span class="text-ink/45 text-xs">${escapeHtml((c.children || []).join(", "))}</span></div>`).join("")}</div></div>`;
}

function parentSlipsPdf() {
  try {
    const doc = newPdfDoc();
    const W = doc.internal.pageSize.getWidth();
    const site = location.origin + location.pathname.replace(/[^/]*$/, "") + "parent-auth.html";
    const school = POCKETBASE_CONFIG.schoolName || "School";
    PARENTS.lastCodes.forEach((c, i) => {
      if (i && i % 4 === 0) doc.addPage();
      const y = 40 + (i % 4) * 190;
      doc.setDrawColor(180); doc.setLineDashPattern([3, 3], 0); doc.roundedRect(40, y, W - 80, 170, 8, 8); doc.setLineDashPattern([], 0);
      doc.setFont("helvetica", "bold"); doc.setFontSize(13); doc.setTextColor(...PDF_BRAND_GREEN); doc.text(`${school} — Parent Portal`, 58, y + 28);
      doc.setFont("helvetica", "normal"); doc.setFontSize(10); doc.setTextColor(60);
      doc.text(`Dear ${c.name || "Parent"}, you can now follow your child's results, attendance, fees and notices online.`, 58, y + 48, { maxWidth: W - 120 });
      doc.text(`Children: ${(c.children || []).join(", ")}`, 58, y + 74, { maxWidth: W - 120 });
      doc.setFontSize(9); doc.setTextColor(120); doc.text("SIGN IN AT", 58, y + 104); doc.text("PHONE NUMBER", 58, y + 134); doc.text("ACCESS CODE", 300, y + 134);
      doc.setFont("helvetica", "bold"); doc.setFontSize(11); doc.setTextColor(20); doc.text(site, 58, y + 118);
      doc.setFontSize(14); doc.text(fmtPhone(c.phone), 58, y + 152); doc.text(c.code, 300, y + 152);
    });
    savePdf(doc, "parent-access-slips.pdf");
  } catch (err) { toast(err.message, "error"); }
}

/* ================= SMS & WhatsApp alerts ================= */
let ALERTS = { integrations: null, students: [], invoices: [], audience: "debtors" };
const ALERT_TEMPLATES = {
  debtors: "Dear {parent}, this is a reminder that {student}'s school fees balance is {balance} ({term}). Kindly pay at the bursary or online via the parent portal. Thank you.",
  class: "Dear {parent}, ",
  all: "Dear {parent}, ",
  absent: "Dear {parent}, {student} ({class}) is marked ABSENT from school today. Please contact the school if this is unexpected.",
  results: "Dear {parent}, {student}'s {term} results are now available. Log in to the parent portal to view and download the report card.",
};

async function initAlertsTab() {
  const root = document.getElementById("tab-alerts");
  if (!root.dataset.ready) {
    root.dataset.ready = "1";
    root.innerHTML = `
      <div id="al-status" class="mb-5"></div>
      <div class="grid lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] gap-6 items-start">
        <div class="bg-white rounded-2xl border p-5 space-y-4 min-w-0">
          <p class="card-title">Send an alert to parents</p>
          <div class="grid sm:grid-cols-2 gap-3">
            <div class="field"><label>Channel</label><select id="al-channel" class="sel"><option value="sms">SMS</option><option value="whatsapp">WhatsApp</option></select></div>
            <div class="field"><label>Who</label><select id="al-audience" class="sel">
              <option value="debtors">Parents of students owing fees</option>
              <option value="absent">Parents of students absent today</option>
              <option value="results">Parents of a class — results ready</option>
              <option value="class">Parents of a class</option>
              <option value="all">All parents</option></select></div>
            <div class="field hidden" id="al-class-wrap"><label>Class</label><select id="al-class" class="sel"></select></div>
            <div class="field hidden" id="al-min-wrap"><label>Minimum balance (₦)</label><input type="number" id="al-min" class="inp" value="1000" /></div>
          </div>
          <div class="field"><label>Message</label><textarea id="al-msg" class="txt" rows="4"></textarea>
            <p class="text-[11.5px] text-ink/45">Placeholders: {parent} {student} {class} {balance} {term} {school} · <span id="al-chars">0</span> characters (one SMS page is 160)</p></div>
          <div id="al-preview" class="rounded-xl bg-mint-50 border border-ink/10 p-3 text-sm"></div>
          <div class="flex items-center justify-between gap-3"><span class="text-sm text-ink/60" id="al-count">—</span><button type="button" id="al-send" class="btn btn-primary">${iconSvg("message")} Send</button></div>
        </div>
        <div class="bg-white rounded-2xl border p-5 min-w-0">
          <div class="card-head"><div><p class="card-title">Recent messages</p><p class="card-sub">Last 100 sent by the system</p></div><button type="button" id="al-refresh" class="btn btn-ghost btn-sm">${iconSvg("refresh")}</button></div>
          <div id="al-log"></div>
        </div>
      </div>`;
    const $ = (id) => document.getElementById(id);
    $("al-audience").addEventListener("change", () => { $("al-msg").value = ALERT_TEMPLATES[$("al-audience").value]; alertsAudienceUi(); alertsPreview(); });
    ["al-class", "al-min", "al-channel"].forEach((id) => $(id).addEventListener("change", alertsPreview));
    $("al-msg").addEventListener("input", debounce(alertsPreview, 200));
    $("al-send").addEventListener("click", (e) => withBusy(e.currentTarget, alertsSend));
    $("al-refresh").addEventListener("click", alertsLog);
    $("al-msg").value = ALERT_TEMPLATES.debtors;
  }
  try {
    ALERTS.integrations = await fetch(`${POCKETBASE_CONFIG.url}/api/custom/integrations`, { headers: { Authorization: pb.authStore.token } }).then((r) => r.json());
  } catch (_) { ALERTS.integrations = {}; }
  const ok = ALERTS.integrations.termii;
  document.getElementById("al-status").innerHTML = ok
    ? `<div class="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-sm flex items-center gap-2">${iconSvg("check")} SMS is connected through Termii (sender <b>${escapeHtml(ALERTS.integrations.termiiSender || "")}</b>). Each message costs Termii credit.</div>`
    : `<div class="rounded-xl bg-amber-50 border border-amber-200 p-3 text-sm">SMS isn't connected yet. Create a Termii account, register a sender ID, then add <b>TERMII_API_KEY</b> and <b>TERMII_SENDER_ID</b> to your PocketBase service's variables on Railway. You can still preview messages here.</div>`;
  try {
    const [students, invoices] = await Promise.all([
      pbAll("students", { fields: "id,full_name,class_name,arm,guardian_name,guardian_phone,school_id", sort: "full_name" }),
      pbAll("fee_invoices", { filter: "status != 'void' && balance > 0" }),
    ]);
    ALERTS.students = students;
    ALERTS.invoices = invoices;
    const classes = [...new Set(students.map((s) => s.class_name).filter(Boolean))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    document.getElementById("al-class").innerHTML = classes.map((c) => `<option>${escapeHtml(c)}</option>`).join("");
  } catch (err) { console.warn(err); }
  alertsAudienceUi();
  alertsPreview();
  alertsLog();
}

function alertsAudienceUi() {
  const a = document.getElementById("al-audience").value;
  document.getElementById("al-class-wrap").classList.toggle("hidden", !(a === "class" || a === "results"));
  document.getElementById("al-min-wrap").classList.toggle("hidden", a !== "debtors");
}

async function alertsRecipients() {
  const a = document.getElementById("al-audience").value;
  const t = currentTermInfo();
  const school = POCKETBASE_CONFIG.schoolName || "the school";
  const fill = (s, extra = {}) => document.getElementById("al-msg").value
    .replace(/\{parent\}/g, s.guardian_name || "Parent").replace(/\{student\}/g, s.full_name).replace(/\{class\}/g, `${s.class_name || ""}${s.arm ? " " + s.arm : ""}`)
    .replace(/\{term\}/g, extra.term || `${t.term} ${t.session}`).replace(/\{balance\}/g, extra.balance || "").replace(/\{school\}/g, school);
  let list = [];
  if (a === "debtors") {
    const min = Number(document.getElementById("al-min").value) || 0;
    const owed = {};
    ALERTS.invoices.forEach((i) => { owed[i.student_auth_id] = (owed[i.student_auth_id] || 0) + Number(i.balance); });
    list = ALERTS.students.filter((s) => (owed[s.id] || 0) >= min).map((s) => ({ s, extra: { balance: naira(owed[s.id]).replace("₦", "NGN ") } }));
  } else if (a === "absent") {
    const rows = await pbAll("attendance", { filter: pb.filter("date = {:d} && status = 'absent'", { d: todayIso() }) });
    const ids = new Set(rows.map((r) => r.student_auth_id));
    list = ALERTS.students.filter((s) => ids.has(s.id)).map((s) => ({ s }));
  } else if (a === "class" || a === "results") {
    const c = document.getElementById("al-class").value;
    list = ALERTS.students.filter((s) => s.class_name === c).map((s) => ({ s }));
  } else {
    list = ALERTS.students.map((s) => ({ s }));
  }
  return list.map(({ s, extra }) => ({ phone: s.guardian_phone || "", name: s.guardian_name || s.full_name, message: fill(s, extra || {}) }));
}

async function alertsPreview() {
  const msg = document.getElementById("al-msg").value;
  document.getElementById("al-chars").textContent = msg.length;
  const r = await alertsRecipients();
  const withPhone = r.filter((x) => x.phone);
  document.getElementById("al-count").textContent = `${withPhone.length} recipient${withPhone.length === 1 ? "" : "s"}${r.length > withPhone.length ? ` · ${r.length - withPhone.length} without a guardian phone` : ""}`;
  document.getElementById("al-preview").innerHTML = withPhone.length
    ? `<p class="text-[11px] uppercase tracking-wide text-ink/45 mb-1">Preview — ${escapeHtml(withPhone[0].phone)}</p><p class="whitespace-pre-wrap">${escapeHtml(withPhone[0].message)}</p>`
    : `<p class="text-ink/45">Nobody matches this audience right now.</p>`;
}

async function alertsSend() {
  const r = (await alertsRecipients()).filter((x) => x.phone);
  if (!r.length) return toast("No recipients with a phone number.", "error");
  if (!(await confirmModal({ title: `Send to ${r.length} parent${r.length === 1 ? "" : "s"}?`, message: `Via ${document.getElementById("al-channel").value.toUpperCase()}. This uses Termii credit.`, confirmLabel: "Send now" }))) return;
  let sent = 0, failed = 0, skipped = 0;
  for (let i = 0; i < r.length; i += 200) {
    try {
      const res = await pbPost("/api/custom/notify/send", { channel: document.getElementById("al-channel").value, purpose: document.getElementById("al-audience").value, recipients: r.slice(i, i + 200) });
      sent += res.sent; failed += res.failed; skipped += res.skipped;
    } catch (err) { return toast(err.message, "error"); }
  }
  toast(`Sent ${sent}${failed ? `, ${failed} failed` : ""}${skipped ? `, ${skipped} skipped` : ""}.`, failed ? "error" : "success");
  alertsLog();
}

async function alertsLog() {
  try {
    const res = await pb.collection("notifications_log").getList(1, 100, { sort: "-created", requestKey: null });
    document.getElementById("al-log").innerHTML = res.items.length ? `<div class="space-y-2 max-h-[560px] overflow-y-auto">${res.items.map((n) => `
      <div class="p-2.5 rounded-xl border border-ink/10 text-sm">
        <div class="flex items-center justify-between gap-2"><span class="font-medium truncate">${escapeHtml(n.recipient_name || n.recipient || "—")}</span><span class="pill ${n.status === "sent" ? "pill-ok" : n.status === "failed" ? "pill-bad" : "pill-gray"}">${n.status}</span></div>
        <p class="text-[12px] text-ink/60 truncate">${escapeHtml(n.message)}</p>
        <p class="text-[11px] text-ink/40">${n.channel.toUpperCase()} · ${escapeHtml(n.purpose || "")} · ${new Date(n.created.replace(" ", "T")).toLocaleString()}</p>
      </div>`).join("")}</div>` : `<div class="empty">${iconSvg("message")}Nothing sent yet.</div>`;
  } catch (err) {
    document.getElementById("al-log").innerHTML = financeSetupHint(err);
  }
}
