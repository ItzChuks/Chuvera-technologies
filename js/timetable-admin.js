/* ============================================================
   timetable-admin.js — Timetable tab on admin.html.
   Build a weekly timetable per class/arm/term/session, set lessons
   per week, lock cells you want fixed, and Shuffle to fill the rest.
   Shuffle avoids a subject twice in a day where it can, avoids
   back-to-back repeats, and avoids periods where the subject's
   teacher (from Staff → assigned classes/subjects) is already
   teaching another class in a saved timetable.
   ============================================================ */

const TT = { rec: null, periods: [], grid: {}, weekly: {}, locked: {}, subjects: [], staff: [], others: [] };

function ttLessonCount() { return TT.periods.filter((p) => p.kind !== "break").length; }

function ttClassOptions() {
  const out = [];
  (CLASSES_CACHE || []).forEach((c) => {
    out.push({ className: c.name, arm: "", subjects: c.subjects || [] });
    (c.arms || []).forEach((a) => out.push({ className: c.name, arm: a, subjects: c.subjects || [] }));
  });
  return out;
}

function initTimetableTab() {
  const root = document.getElementById("tab-timetable");
  if (root.dataset.ready) return loadTimetableEditor();
  root.dataset.ready = "1";
  const t = currentTermInfo();
  root.innerHTML = `
    <div class="flex flex-wrap items-end justify-between gap-3 mb-5">
      <div class="flex flex-wrap gap-2 items-end">
        <div class="field"><label>Class</label><select id="tt-class" class="sel !w-auto"></select></div>
        <div class="field"><label>Term</label><select id="tt-term" class="sel !w-auto"><option>First Term</option><option>Second Term</option><option>Third Term</option></select></div>
        <div class="field"><label>Session</label><input id="tt-session" class="inp !w-28" /></div>
      </div>
      <div class="flex flex-wrap gap-2">
        <button type="button" id="tt-clear" class="btn btn-ghost">${iconSvg("undo")} Clear unlocked</button>
        <button type="button" id="tt-shuffle" class="btn btn-ghost">${iconSvg("refresh")} Shuffle</button>
        <button type="button" id="tt-pdf" class="btn btn-ghost">${iconSvg("download")} PDF</button>
        <button type="button" id="tt-save" class="btn btn-primary">${iconSvg("check")} Save timetable</button>
      </div>
    </div>
    <div class="grid 2xl:grid-cols-[1fr_300px] gap-6">
      <div class="bg-white rounded-2xl border p-5 min-w-0">
        <div class="card-head"><div><p class="card-title" id="tt-title">Timetable</p><p class="card-sub">Pick a subject for any period, or click 🔓 to lock it before shuffling.</p></div><span id="tt-status" class="pill pill-gray">Not saved</span></div>
        <div id="tt-grid"></div>
      </div>
      <div class="grid md:grid-cols-2 2xl:grid-cols-1 gap-6 items-start">
        <div class="bg-white rounded-2xl border p-5">
          <div class="card-head !mb-3"><div><p class="card-title">Lessons per week</p><p class="card-sub" id="tt-slots">—</p></div></div>
          <div id="tt-weekly" class="space-y-1.5"></div>
        </div>
        <details class="bg-white rounded-2xl border p-5">
          <summary class="card-title cursor-pointer">School day &amp; periods</summary>
          <div id="tt-periods" class="space-y-1.5 mt-3"></div>
          <div class="flex gap-2 mt-3"><button type="button" id="tt-add-period" class="btn btn-ghost btn-sm">${iconSvg("plus")} Period</button><button type="button" id="tt-add-break" class="btn btn-ghost btn-sm">${iconSvg("plus")} Break</button><button type="button" id="tt-reset-periods" class="btn btn-ghost btn-sm">Reset</button></div>
        </details>
      </div>
    </div>`;
  document.getElementById("tt-class").innerHTML = ttClassOptions().map((c, i) => `<option value="${i}">${escapeHtml(c.className)}${c.arm ? " " + escapeHtml(c.arm) : " (whole class)"}</option>`).join("") || `<option value="">Add classes first</option>`;
  document.getElementById("tt-term").value = t.term;
  document.getElementById("tt-session").value = t.session;
  ["tt-class", "tt-term"].forEach((id) => document.getElementById(id).addEventListener("change", loadTimetableEditor));
  document.getElementById("tt-session").addEventListener("change", loadTimetableEditor);
  document.getElementById("tt-shuffle").addEventListener("click", ttShuffle);
  document.getElementById("tt-clear").addEventListener("click", () => {
    DAYS.forEach((d) => (TT.grid[d] || []).forEach((_, i) => { if (!TT.locked[`${d}:${i}`]) TT.grid[d][i] = null; }));
    ttDirty(); renderTtGrid();
  });
  document.getElementById("tt-save").addEventListener("click", ttSave);
  document.getElementById("tt-pdf").addEventListener("click", ttPdf);
  document.getElementById("tt-add-period").addEventListener("click", () => { const last = TT.periods[TT.periods.length - 1]; TT.periods.push({ label: `Period ${ttLessonCount() + 1}`, start: last?.end || "08:00", end: addMinutes(last?.end || "08:00", 40), kind: "lesson" }); ttReshape(); });
  document.getElementById("tt-add-break").addEventListener("click", () => { const last = TT.periods[TT.periods.length - 1]; TT.periods.push({ label: "Break", start: last?.end || "10:00", end: addMinutes(last?.end || "10:00", 20), kind: "break" }); ttReshape(); });
  document.getElementById("tt-reset-periods").addEventListener("click", () => { TT.periods = JSON.parse(JSON.stringify(DEFAULT_PERIODS)); ttReshape(); });

  root.addEventListener("change", (e) => {
    const cell = e.target.dataset.ttCell;
    if (cell) { const [d, i] = cell.split(":"); TT.grid[d][Number(i)] = e.target.value || null; ttDirty(); renderTtWeekly(); renderTtGrid(); return; }
    const wk = e.target.dataset.ttWeekly;
    if (wk) { TT.weekly[wk] = Math.max(0, Number(e.target.value) || 0); ttDirty(); renderTtWeekly(); return; }
    const pf = e.target.dataset.ttPeriod;
    if (pf) { const [i, k] = pf.split(":"); TT.periods[Number(i)][k] = e.target.value; ttReshape(); }
  });
  root.addEventListener("click", (e) => {
    const lk = e.target.closest("[data-tt-lock]");
    if (lk) { const k = lk.dataset.ttLock; TT.locked[k] ? delete TT.locked[k] : (TT.locked[k] = true); renderTtGrid(); return; }
    const rm = e.target.closest("[data-tt-rm-period]");
    if (rm) { TT.periods.splice(Number(rm.dataset.ttRmPeriod), 1); ttReshape(); }
  });
  loadTimetableEditor();
}

function addMinutes(hm, mins) {
  const [h, m] = String(hm).split(":").map(Number);
  const t = h * 60 + m + mins;
  return `${String(Math.floor(t / 60) % 24).padStart(2, "0")}:${String(t % 60).padStart(2, "0")}`;
}

function ttDirty() { const s = document.getElementById("tt-status"); s.className = "pill pill-warn"; s.textContent = "Unsaved changes"; }

function ttCurrent() { return ttClassOptions()[Number(document.getElementById("tt-class").value)]; }

async function loadTimetableEditor() {
  const c = ttCurrent();
  if (!c) { document.getElementById("tt-grid").innerHTML = `<div class="empty">${iconSvg("layers")}Create a class under Classes &amp; Subjects first.</div>`; return; }
  const term = document.getElementById("tt-term").value;
  const session = document.getElementById("tt-session").value.trim();
  document.getElementById("tt-title").textContent = `${c.className}${c.arm ? " " + c.arm : ""} · ${term} ${session}`;
  document.getElementById("tt-grid").innerHTML = `<div class="skeleton h-48 rounded-xl"></div>`;
  try {
    const exact = await pbAll("timetables", { filter: pb.filter("class_name = {:c} && arm = {:a} && term = {:t} && session = {:s}", { c: c.className, a: c.arm, t: term, s: session }) });
    const [staff, others] = await Promise.all([
      pbAll("staff", { fields: "id,full_name,classes,subjects" }),
      pbAll("timetables", { filter: pb.filter("term = {:t} && session = {:s}", { t: term, s: session }) }),
    ]);
    TT.staff = staff;
    TT.others = others.filter((o) => !(o.class_name === c.className && (o.arm || "") === c.arm));
    TT.rec = exact[0] || null;
    TT.subjects = c.subjects.slice();
    TT.periods = TT.rec?.periods?.length ? TT.rec.periods : JSON.parse(JSON.stringify(DEFAULT_PERIODS));
    TT.grid = TT.rec?.grid || {};
    TT.locked = {};
    TT.weekly = TT.rec?.weekly && Object.keys(TT.rec.weekly).length ? { ...TT.rec.weekly } : defaultWeekly(TT.subjects, ttLessonCount() * DAYS.length);
    TT.subjects.forEach((s) => { if (TT.weekly[s] === undefined) TT.weekly[s] = 0; });
    ttReshape(false);
    const st = document.getElementById("tt-status");
    st.className = `pill ${TT.rec ? "pill-ok" : "pill-gray"}`;
    st.textContent = TT.rec ? `Saved ${fmtDate(TT.rec.updated)}` : "Not saved";
  } catch (err) {
    console.error(err);
    document.getElementById("tt-grid").innerHTML = financeSetupHint ? financeSetupHint(err) : escapeHtml(err.message);
  }
}

function ttReshape(markDirty = true) {
  const n = ttLessonCount();
  DAYS.forEach((d) => { const row = (TT.grid[d] || []).slice(0, n); while (row.length < n) row.push(null); TT.grid[d] = row; });
  if (markDirty) ttDirty();
  renderTtPeriods();
  renderTtWeekly();
  renderTtGrid();
}

function renderTtPeriods() {
  document.getElementById("tt-periods").innerHTML = TT.periods.map((p, i) => `
    <div class="grid grid-cols-[1fr_74px_74px_22px] gap-1.5 items-center">
      <input class="inp !py-1 !text-xs ${p.kind === "break" ? "!bg-[#faf9f6] italic" : ""}" data-tt-period="${i}:label" value="${escapeHtml(p.label)}" />
      <input type="time" class="inp !py-1 !px-1.5 !text-xs" data-tt-period="${i}:start" value="${escapeHtml(p.start)}" />
      <input type="time" class="inp !py-1 !px-1.5 !text-xs" data-tt-period="${i}:end" value="${escapeHtml(p.end)}" />
      <button type="button" class="text-ink/35 hover:text-red-600" data-tt-rm-period="${i}">✕</button>
    </div>`).join("");
}

function renderTtWeekly() {
  const slots = ttLessonCount() * DAYS.length;
  const total = Object.values(TT.weekly).reduce((s, n) => s + (Number(n) || 0), 0);
  const placed = {};
  DAYS.forEach((d) => (TT.grid[d] || []).forEach((s) => { if (s) placed[s] = (placed[s] || 0) + 1; }));
  document.getElementById("tt-slots").innerHTML = `${total} of ${slots} periods planned${total > slots ? ` · <b class="text-red-700">${total - slots} too many</b>` : total < slots ? ` · ${slots - total} free` : ""}`;
  document.getElementById("tt-weekly").innerHTML = TT.subjects.length ? TT.subjects.map((s) => `
    <div class="flex items-center gap-2 text-sm">
      <span class="w-2.5 h-2.5 rounded-full shrink-0" style="background:${subjectColor(s)}"></span>
      <span class="flex-1 truncate">${escapeHtml(s)}</span>
      <span class="text-[11px] tabular ${(placed[s] || 0) === TT.weekly[s] ? "text-emerald-700" : "text-ink/40"}">${placed[s] || 0} placed</span>
      <input type="number" min="0" max="15" class="inp !w-14 !py-1 !text-xs text-center" data-tt-weekly="${escapeHtml(s)}" value="${TT.weekly[s] || 0}" />
    </div>`).join("") : `<p class="text-sm text-ink/45">This class has no subjects yet — add them under Classes &amp; Subjects.</p>`;
}

function renderTtGrid() {
  const today = todayKey();
  let li = -1;
  const opts = (sel) => `<option value="">—</option>` + TT.subjects.map((s) => `<option ${s === sel ? "selected" : ""}>${escapeHtml(s)}</option>`).join("");
  const rows = TT.periods.map((p) => {
    if (p.kind === "break") return `<tr><td class="text-[11px] text-ink/45 whitespace-nowrap">${escapeHtml(p.start)}–${escapeHtml(p.end)}</td><td colspan="5" class="text-center text-[11px] uppercase tracking-widest text-ink/40 !bg-[#faf9f6]">${escapeHtml(p.label)}</td></tr>`;
    li++;
    const i = li;
    return `<tr><td class="whitespace-nowrap"><div class="text-[12px] font-semibold">${escapeHtml(p.label)}</div><div class="text-[11px] text-ink/45">${escapeHtml(p.start)}–${escapeHtml(p.end)}</div></td>${DAYS.map((d) => {
      const s = TT.grid[d][i];
      const k = `${d}:${i}`;
      const locked = !!TT.locked[k];
      return `<td class="!p-1.5 ${d === today ? "!bg-mint-50" : ""}"><div class="flex items-center gap-1 rounded-lg pl-1.5 ${locked ? "ring-2 ring-amber-400 bg-amber-50" : ""}">
        <span class="w-2 h-2 rounded-full shrink-0" style="background:${s ? subjectColor(s) : "transparent"}"></span>
        <select class="sel !py-1 !px-1 !text-[12px] !border-0 !bg-transparent min-w-[6.5rem]" data-tt-cell="${k}">${opts(s)}</select>
        <button type="button" data-tt-lock="${k}" class="text-[12px] opacity-60 hover:opacity-100" title="${locked ? "Unlock" : "Lock"}">${locked ? "🔒" : "🔓"}</button></div></td>`;
    }).join("")}</tr>`;
  }).join("");
  document.getElementById("tt-grid").innerHTML = `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Period</th>${DAYS.map((d) => `<th>${DAY_NAMES[d]}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

/** Which staff member teaches `subject` to this class/arm? */
function ttTeacherOf(className, arm, subject) {
  const key1 = arm ? `${className} (${arm})` : className;
  const t = TT.staff.find((s) => (s.subjects || []).includes(subject) && ((s.classes || []).includes(key1) || (s.classes || []).includes(className)));
  return t ? t.id : null;
}

function ttBusyMap() {
  const c = ttCurrent();
  const busy = {};
  TT.others.forEach((o) => {
    let li = -1;
    (o.periods && o.periods.length ? o.periods : DEFAULT_PERIODS).forEach((p) => {
      if (p.kind === "break") return;
      li++;
      DAYS.forEach((d) => {
        const subj = ((o.grid || {})[d] || [])[li];
        if (!subj) return;
        const teacher = ttTeacherOf(o.class_name, o.arm, subj);
        if (!teacher) return;
        TT.subjects.forEach((mine) => {
          if (ttTeacherOf(c.className, c.arm, mine) === teacher) (busy[`${d}:${li}`] = busy[`${d}:${li}`] || new Set()).add(mine);
        });
      });
    });
  });
  return busy;
}

function ttShuffle() {
  const weekly = {};
  Object.entries(TT.weekly).forEach(([s, n]) => { if (n > 0 && TT.subjects.includes(s)) weekly[s] = n; });
  if (!Object.keys(weekly).length) return toast("Set lessons per week first.", "error");
  const { grid, score } = shuffleTimetable(TT.periods, weekly, TT.grid, TT.locked, ttBusyMap());
  TT.grid = grid;
  ttDirty();
  renderTtWeekly();
  renderTtGrid();
  toast(score === 0 ? "Shuffled — no clashes." : score >= 50 ? "Shuffled, but some teacher clashes or overflow couldn't be avoided. Check the highlighted counts." : "Shuffled. A few subjects appear twice in a day — tweak if you like.", score >= 50 ? "error" : "success");
}

async function ttSave(e) {
  const c = ttCurrent();
  if (!c) return;
  const data = {
    class_name: c.className, arm: c.arm,
    term: document.getElementById("tt-term").value,
    session: document.getElementById("tt-session").value.trim(),
    periods: TT.periods, grid: TT.grid, weekly: TT.weekly,
  };
  if (!/^\d{4}\/\d{4}$/.test(data.session)) return toast("Session should look like 2026/2027.", "error");
  const btn = e.currentTarget;
  btn.disabled = true;
  try {
    TT.rec = TT.rec ? await pb.collection("timetables").update(TT.rec.id, data) : await pb.collection("timetables").create(data);
    const st = document.getElementById("tt-status");
    st.className = "pill pill-ok";
    st.textContent = "Saved just now";
    toast("Timetable saved — students and parents can see it now.");
  } catch (err) {
    toast(pbErrorDetail(err), "error");
  } finally {
    btn.disabled = false;
  }
}

function ttPdf() {
  const c = ttCurrent();
  if (!c) return;
  let li = -1;
  const body = TT.periods.map((p) => {
    if (p.kind === "break") { const r = [`${p.start}–${p.end}`, p.label.toUpperCase(), "", "", "", ""]; r._style = "group"; return r; }
    li++;
    const i = li;
    return [`${p.label}\n${p.start}–${p.end}`, ...DAYS.map((d) => TT.grid[d][i] || "")];
  });
  try {
    downloadFinanceReportPdf(`Timetable — ${c.className}${c.arm ? " " + c.arm : ""}`, `${document.getElementById("tt-term").value} ${document.getElementById("tt-session").value}`, ["Period", ...DAYS.map((d) => DAY_NAMES[d])], body, null);
  } catch (err) { toast(err.message, "error"); }
}
