/* ============================================================
   student-ops.js — student.html: today's classes, weekly
   timetable, attendance, upcoming events, Paystack return.
   ============================================================ */

let STUDENT_ATTENDANCE = [];
let STUDENT_TT = null;

async function loadStudentOps() {
  const t = currentTermInfo();
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set("ov-today-sub", new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }));
  const [tt, att, events] = await Promise.all([
    findTimetable(PROFILE.class_name || "", PROFILE.arm || "", t.term, t.session).catch(() => null),
    loadAttendanceFor(PROFILE.$id).catch(() => []),
    loadUpcomingEvents({ audience: "students", limit: 4 }),
  ]);
  STUDENT_TT = tt;
  STUDENT_ATTENDANCE = att;
  const box = document.getElementById("ov-today");
  if (box) box.innerHTML = todayLessonsHtml(tt);
  const ev = document.getElementById("ov-events");
  if (ev) ev.innerHTML = eventsListHtml(events);
  const sum = attendanceSummary(att);
  set("ov-attendance", sum.total ? `${sum.pct}%` : "—");
  set("rs-attendance", sum.total ? `${sum.present + sum.late}/${sum.total} days · ${sum.pct}%` : "—");
}

function loadStudentTimetableTab() {
  const t = currentTermInfo();
  const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  set("tt-sub", `${PROFILE.class_name || ""}${PROFILE.arm ? " " + PROFILE.arm : ""} · ${t.term} ${t.session}`);
  document.getElementById("tt-week").innerHTML = timetableGridHtml(STUDENT_TT);
  const sum = attendanceSummary(STUDENT_ATTENDANCE);
  set("att-sub", sum.total ? `${sum.pct}% · present ${sum.present}, late ${sum.late}, absent ${sum.absent}${sum.excused ? `, excused ${sum.excused}` : ""}` : "No attendance recorded yet this term");
  const recent = STUDENT_ATTENDANCE.slice(0, 30);
  document.getElementById("att-me").innerHTML = recent.length
    ? `<div class="flex flex-wrap gap-1.5">${recent.slice().reverse().map((r) => `<span title="${fmtDate(r.date)} — ${r.status}${r.note ? ": " + escapeHtml(r.note) : ""}" class="pill ${ATT_PILL[r.status]} !px-2">${new Date(r.date + "T12:00:00").toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span>`).join("")}</div><p class="text-xs text-ink/45 mt-3">Last ${recent.length} school days. Green present · amber late · red absent · grey excused.</p>`
    : `<div class="empty">${iconSvg("check")}Your class register hasn't been taken yet this term.</div>`;
}

(function waitForStudent() {
  const iv = setInterval(() => {
    if (typeof PROFILE !== "undefined" && PROFILE) {
      clearInterval(iv);
      loadStudentOps().then(() => {
        if (!document.getElementById("tab-timetable").classList.contains("hidden")) loadStudentTimetableTab();
      });
      handlePaystackReturn(() => loadStudentFees());
    }
  }, 250);
  setTimeout(() => clearInterval(iv), 30000);
})();
