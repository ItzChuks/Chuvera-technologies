/* ============================================================
   attendance.js — daily class register + attendance report.
   Used by admin.html (any class) and staff.html (assigned classes).
   Saves through /api/custom/attendance/save, which re-checks the
   caller is allowed to mark that class.

   mountAttendance("tab-attendance", { getClasses: async () => [{ className, arm }] })
   ============================================================ */

const ATT = { classes: [], students: [], marks: {}, view: "register" };

function mountAttendance(rootId, { getClasses }) {
  const root = document.getElementById(rootId);
  root.innerHTML = `
    <div class="flex flex-wrap items-center justify-between gap-3 mb-5">
      <div class="seg" id="att-seg"><button type="button" data-v="register" class="on">Daily register</button><button type="button" data-v="report">Report</button></div>
      <div class="flex flex-wrap gap-2 items-end">
        <div class="field"><label for="att-class">Class</label><select id="att-class" class="sel !w-auto"></select></div>
        <div class="field" id="att-date-wrap"><label for="att-date">Date</label><input type="date" id="att-date" class="inp !w-auto" /></div>
        <div class="field hidden" id="att-from-wrap"><label for="att-from">From</label><input type="date" id="att-from" class="inp !w-auto" /></div>
        <div class="field hidden" id="att-to-wrap"><label for="att-to">To</label><input type="date" id="att-to" class="inp !w-auto" /></div>
      </div>
    </div>
    <div id="att-register" class="bg-white rounded-2xl border p-5">
      <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div class="flex flex-wrap gap-2 text-sm" id="att-counts"></div>
        <div class="flex flex-wrap gap-2 items-center">
          <button type="button" id="att-all-present" class="btn btn-ghost btn-sm">${iconSvg("check")} Mark all present</button>
        </div>
      </div>
      <div id="att-list"><div class="skeleton h-24 rounded-xl"></div></div>
      <div class="flex flex-wrap items-center justify-between gap-3 mt-5 pt-4 border-t border-ink/10">
        <label class="flex items-center gap-2 text-sm text-ink/70"><input type="checkbox" id="att-notify" /> Text parents of absent students
          <select id="att-channel" class="sel !w-auto !py-1 !text-xs"><option value="sms">SMS</option><option value="whatsapp">WhatsApp</option></select></label>
        <button type="button" id="att-save" class="btn btn-primary">${iconSvg("check")} Save register</button>
      </div>
      <p class="text-xs text-ink/40 mt-2" id="att-saved-note"></p>
    </div>
    <div id="att-report" class="hidden bg-white rounded-2xl border p-5">
      <div class="flex flex-wrap items-center justify-between gap-3 mb-4">
        <p class="text-sm text-ink/55" id="att-report-sub"></p>
        <button type="button" id="att-csv" class="btn btn-ghost btn-sm">${iconSvg("download")} CSV</button>
      </div>
      <div id="att-report-body"></div>
    </div>`;

  const $ = (id) => document.getElementById(id);
  const range = currentTermRange();
  $("att-date").value = todayIso();
  $("att-date").max = todayIso();
  $("att-from").value = range.from;
  $("att-to").value = todayIso();

  (async () => {
    ATT.classes = await getClasses();
    $("att-class").innerHTML = ATT.classes.length
      ? ATT.classes.map((c, i) => `<option value="${i}">${escapeHtml(c.className)}${c.arm ? " " + escapeHtml(c.arm) : ""}</option>`).join("")
      : `<option value="">No classes</option>`;
    refresh();
  })();

  function cur() { return ATT.classes[Number($("att-class").value)]; }

  async function loadStudents() {
    const c = cur();
    if (!c) return [];
    let filter = pb.filter("class_name = {:c}", { c: c.className });
    if (c.arm) filter += pb.filter(" && arm = {:a}", { a: c.arm });
    return pbAll("students", { filter, sort: "full_name", fields: "id,full_name,school_id,class_name,arm,photo,guardian_phone,collectionId" });
  }

  async function refresh() {
    if (ATT.view === "register") return loadRegister();
    return loadReport();
  }

  async function loadRegister() {
    const c = cur();
    if (!c) { $("att-list").innerHTML = `<div class="empty">${iconSvg("users")}No class to show.</div>`; return; }
    $("att-list").innerHTML = `<div class="skeleton h-24 rounded-xl"></div>`;
    try {
      const date = $("att-date").value;
      ATT.students = await loadStudents();
      let filter = pb.filter("date = {:d} && class_name = {:c}", { d: date, c: c.className });
      if (c.arm) filter += pb.filter(" && arm = {:a}", { a: c.arm });
      const existing = await pbAll("attendance", { filter });
      ATT.marks = {};
      existing.forEach((r) => (ATT.marks[r.student_auth_id] = { status: r.status, note: r.note || "" }));
      $("att-saved-note").textContent = existing.length ? `Register already taken for this day by ${existing[0].marked_by_name || "staff"} — saving again updates it.` : "Not taken yet for this day.";
      ATT.students.forEach((s) => { if (!ATT.marks[s.id]) ATT.marks[s.id] = { status: "present", note: "" }; });
      renderRegister();
    } catch (err) {
      console.error(err);
      $("att-list").innerHTML = `<div class="empty">${iconSvg("users")}Couldn't load the register: ${escapeHtml(err.message || "")}</div>`;
    }
  }

  function renderRegister() {
    if (!ATT.students.length) { $("att-list").innerHTML = `<div class="empty">${iconSvg("users")}No students in this class yet.</div>`; renderCounts(); return; }
    const btn = (id, st, label, cls) => `<button type="button" data-att="${id}" data-st="${st}" class="w-9 h-9 rounded-lg text-xs font-bold border transition ${ATT.marks[id].status === st ? cls : "border-ink/10 text-ink/45 hover:border-ink/30"}" title="${st}">${label}</button>`;
    $("att-list").innerHTML = `<div class="divide-y divide-ink/5">${ATT.students.map((s, i) => `
      <div class="flex flex-wrap items-center gap-3 py-2.5">
        <span class="w-6 text-xs text-ink/35 tabular">${i + 1}</span>
        ${avatarHtml(s, { size: 36, rounded: "rounded-lg", clickable: false })}
        <div class="min-w-0 flex-1"><p class="font-medium text-sm truncate">${escapeHtml(s.full_name)}</p><p class="text-[11px] text-ink/45 font-idmono">${escapeHtml(s.school_id || "")}</p></div>
        <div class="flex gap-1.5">
          ${btn(s.id, "present", "P", "bg-emerald-600 border-emerald-600 text-white")}
          ${btn(s.id, "absent", "A", "bg-red-600 border-red-600 text-white")}
          ${btn(s.id, "late", "L", "bg-amber-500 border-amber-500 text-white")}
          ${btn(s.id, "excused", "E", "bg-slate-500 border-slate-500 text-white")}
        </div>
        <input class="inp !w-40 !py-1.5 !text-xs max-sm:!w-full" placeholder="Note (optional)" data-att-note="${s.id}" value="${escapeHtml(ATT.marks[s.id].note)}" />
      </div>`).join("")}</div>`;
    renderCounts();
  }

  function renderCounts() {
    const s = attendanceSummary(Object.values(ATT.marks));
    $("att-counts").innerHTML = `<span class="pill pill-ok">Present ${s.present}</span><span class="pill pill-bad">Absent ${s.absent}</span><span class="pill pill-warn">Late ${s.late}</span><span class="pill pill-gray">Excused ${s.excused}</span>`;
  }

  root.addEventListener("click", (e) => {
    const b = e.target.closest("[data-att]");
    if (b) { ATT.marks[b.dataset.att].status = b.dataset.st; renderRegister(); }
  });
  root.addEventListener("input", (e) => {
    const n = e.target.dataset?.attNote;
    if (n && ATT.marks[n]) ATT.marks[n].note = e.target.value;
  });
  $("att-all-present").addEventListener("click", () => { Object.values(ATT.marks).forEach((m) => (m.status = "present")); renderRegister(); });
  $("att-class").addEventListener("change", refresh);
  $("att-date").addEventListener("change", refresh);
  $("att-from").addEventListener("change", refresh);
  $("att-to").addEventListener("change", refresh);
  root.querySelectorAll("#att-seg button").forEach((b) => b.addEventListener("click", () => {
    ATT.view = b.dataset.v;
    root.querySelectorAll("#att-seg button").forEach((x) => x.classList.toggle("on", x === b));
    $("att-register").classList.toggle("hidden", ATT.view !== "register");
    $("att-report").classList.toggle("hidden", ATT.view !== "report");
    $("att-date-wrap").classList.toggle("hidden", ATT.view !== "register");
    $("att-from-wrap").classList.toggle("hidden", ATT.view !== "report");
    $("att-to-wrap").classList.toggle("hidden", ATT.view !== "report");
    refresh();
  }));

  $("att-save").addEventListener("click", async (e) => {
    const c = cur();
    if (!c || !ATT.students.length) return;
    const btnEl = e.currentTarget;
    btnEl.disabled = true;
    try {
      const t = currentTermInfo(new Date($("att-date").value + "T12:00:00"));
      const res = await pbPost("/api/custom/attendance/save", {
        date: $("att-date").value, className: c.className, arm: c.arm || "", term: t.term, session: t.session,
        notify: $("att-notify").checked, channel: $("att-channel").value,
        records: ATT.students.map((s) => ({ studentId: s.id, status: ATT.marks[s.id].status, note: ATT.marks[s.id].note })),
      });
      toast(`Register saved — ${res.saved} students${res.absent ? `, ${res.absent} absent` : ""}${$("att-notify").checked ? `, ${res.notified} parent${res.notified === 1 ? "" : "s"} texted` : ""}.`);
      $("att-saved-note").textContent = `Saved ${new Date().toLocaleTimeString()}.`;
    } catch (err) {
      toast(err.message, "error");
    } finally {
      btnEl.disabled = false;
    }
  });

  let REPORT_ROWS = [];
  async function loadReport() {
    const c = cur();
    if (!c) return;
    $("att-report-body").innerHTML = `<div class="skeleton h-24 rounded-xl"></div>`;
    try {
      const from = $("att-from").value;
      const to = $("att-to").value;
      const [students, rows] = await Promise.all([
        loadStudents(),
        pbAll("attendance", { filter: pb.filter("class_name = {:c} && date >= {:f} && date <= {:t}", { c: c.className, f: from, t: to }) + (c.arm ? pb.filter(" && arm = {:a}", { a: c.arm }) : "") }),
      ]);
      const days = new Set(rows.map((r) => r.date)).size;
      $("att-report-sub").textContent = `${days} school day${days === 1 ? "" : "s"} recorded between ${fmtDate(from)} and ${fmtDate(to)}.`;
      REPORT_ROWS = students.map((s) => ({ s, sum: attendanceSummary(rows.filter((r) => r.student_auth_id === s.id)) }))
        .sort((a, b) => a.sum.pct - b.sum.pct);
      $("att-report-body").innerHTML = REPORT_ROWS.length ? `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Student</th><th class="num">Present</th><th class="num">Late</th><th class="num">Absent</th><th class="num">Excused</th><th style="width:28%">Attendance</th></tr></thead><tbody>${REPORT_ROWS.map(({ s, sum }) => `
        <tr><td><div class="font-medium">${escapeHtml(s.full_name)}</div><div class="text-[11px] text-ink/45 font-idmono">${escapeHtml(s.school_id || "")}</div></td>
        <td class="num">${sum.present}</td><td class="num">${sum.late}</td><td class="num ${sum.absent ? "text-red-700 font-semibold" : ""}">${sum.absent}</td><td class="num">${sum.excused}</td>
        <td>${sum.total ? `<div class="flex items-center gap-2"><div class="bar flex-1"><i style="width:${sum.pct}%;${sum.pct < 75 ? "background:#b42318" : ""}"></i></div><b class="tabular text-sm w-10 text-right ${sum.pct < 75 ? "text-red-700" : ""}">${sum.pct}%</b></div>` : `<span class="text-ink/35 text-xs">No records</span>`}</td></tr>`).join("")}</tbody></table></div>
        <p class="text-xs text-ink/45 mt-3">Students under 75% are highlighted. Excused days don't count against attendance.</p>` : `<div class="empty">${iconSvg("users")}No students in this class.</div>`;
    } catch (err) {
      $("att-report-body").innerHTML = `<div class="empty">${escapeHtml(err.message || "Couldn't load report")}</div>`;
    }
  }
  $("att-csv").addEventListener("click", () => {
    const c = cur();
    const rows = REPORT_ROWS.map(({ s, sum }) => [s.full_name, s.school_id, sum.present, sum.late, sum.absent, sum.excused, sum.total, sum.pct]);
    const esc = (v) => { const x = String(v ?? ""); return /[",\n]/.test(x) ? `"${x.replace(/"/g, '""')}"` : x; };
    const csv = [["Student", "ID", "Present", "Late", "Absent", "Excused", "Days", "%"], ...rows].map((r) => r.map(esc).join(",")).join("\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob(["﻿" + csv], { type: "text/csv" }));
    a.download = `attendance-${(c?.className || "class").replace(/\s+/g, "-")}${c?.arm ? "-" + c.arm : ""}.csv`;
    a.click();
  });
}
