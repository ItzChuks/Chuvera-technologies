/* ============================================================
   staff-ops.js — staff.html: attendance register, class
   timetables, today's lessons and upcoming events.
   ============================================================ */

function staffClassList() {
  const list = (PROFILE?.classes || []).map(parseClassAssignment).map((c) => ({ className: c.className, arm: c.arm || "" }));
  const seen = new Set();
  return list.filter((c) => { const k = c.className + "|" + c.arm; if (seen.has(k)) return false; seen.add(k); return true; });
}

function initStaffAttendance() {
  const root = document.getElementById("tab-attendance");
  if (root.dataset.ready) return;
  root.dataset.ready = "1";
  mountAttendance("tab-attendance", { getClasses: async () => staffClassList() });
}

async function initStaffTimetable() {
  const sel = document.getElementById("stt-class");
  if (!sel.dataset.ready) {
    sel.dataset.ready = "1";
    const list = staffClassList();
    sel.innerHTML = list.map((c, i) => `<option value="${i}">${escapeHtml(c.className)}${c.arm ? " " + escapeHtml(c.arm) : ""}</option>`).join("") || `<option value="">No classes assigned</option>`;
    sel.addEventListener("change", initStaffTimetable);
  }
  const c = staffClassList()[Number(sel.value)];
  const box = document.getElementById("stt-grid");
  if (!c) { box.innerHTML = `<div class="empty">${iconSvg("calendar")}You haven't been assigned a class yet.</div>`; return; }
  const t = currentTermInfo();
  box.innerHTML = `<div class="skeleton h-40 rounded-xl"></div>`;
  try {
    const tt = await findTimetable(c.className, c.arm, t.term, t.session);
    box.innerHTML = `<p class="card-title mb-3">${escapeHtml(c.className)}${c.arm ? " " + escapeHtml(c.arm) : ""} · ${t.term} ${t.session}</p>` + timetableGridHtml(tt);
  } catch (err) { box.innerHTML = `<div class="empty">${escapeHtml(err.message)}</div>`; }
}

async function loadStaffOverviewExtras() {
  const ev = document.getElementById("stf-events");
  if (ev) ev.innerHTML = eventsListHtml(await loadUpcomingEvents({ audience: "staff", limit: 5 }));
  const box = document.getElementById("stf-today");
  if (!box) return;
  const day = todayKey();
  if (!DAYS.includes(day)) { box.innerHTML = `<div class="empty">${iconSvg("sparkle")}No lessons today.</div>`; return; }
  const t = currentTermInfo();
  const mySubjects = PROFILE?.subjects || [];
  const lessons = [];
  try {
    for (const c of staffClassList()) {
      const tt = await findTimetable(c.className, c.arm, t.term, t.session);
      todayLessons(tt).forEach((l) => {
        if (l.subject && (!mySubjects.length || mySubjects.includes(l.subject))) lessons.push({ ...l, cls: `${c.className}${c.arm ? " " + c.arm : ""}` });
      });
    }
  } catch (_) {}
  lessons.sort((a, b) => a.start.localeCompare(b.start));
  box.innerHTML = lessons.length ? `<ol class="space-y-1.5">${lessons.map((l) => `<li class="flex items-center gap-3 p-2.5 rounded-xl border ${l.now ? "border-forest-600 bg-mint-50" : "border-ink/10"}"><span class="w-24 text-[12px] text-ink/50 tabular shrink-0">${l.start}–${l.end}</span><span class="w-2.5 h-2.5 rounded-full shrink-0" style="background:${subjectColor(l.subject)}"></span><span class="font-medium text-sm flex-1">${escapeHtml(l.subject)}</span><span class="pill pill-gray">${escapeHtml(l.cls)}</span>${l.now ? `<span class="pill pill-ok">Now</span>` : ""}</li>`).join("")}</ol>`
    : `<div class="empty">${iconSvg("calendar")}No lessons found for you today. Timetables are published by the admin.</div>`;
}

(function waitForProfile() {
  const iv = setInterval(() => {
    if (typeof PROFILE !== "undefined" && PROFILE) { clearInterval(iv); loadStaffOverviewExtras(); }
  }, 250);
  setTimeout(() => clearInterval(iv), 30000);
})();
