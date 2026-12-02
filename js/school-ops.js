/* ============================================================
   school-ops.js — shared by admin, staff, student and parent pages:
   attendance summaries, timetable rendering + shuffle, and the
   school calendar widgets. Load after portal.js.
   ============================================================ */

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri"];
const DAY_NAMES = { Mon: "Monday", Tue: "Tuesday", Wed: "Wednesday", Thu: "Thursday", Fri: "Friday" };

/* ---------------- Attendance ---------------- */
function attendanceSummary(rows) {
  const s = { present: 0, absent: 0, late: 0, excused: 0, total: 0, pct: 0 };
  rows.forEach((r) => { if (s[r.status] !== undefined) s[r.status]++; });
  s.total = s.present + s.absent + s.late; // excused days don't count against the student
  s.pct = s.total ? Math.round(((s.present + s.late) / s.total) * 100) : 0;
  return s;
}

/** Date range for the current term (used for attendance %). */
function currentTermRange(d = new Date()) {
  const m = d.getMonth();
  const y = d.getFullYear();
  if (m >= 8) return { from: `${y}-09-01`, to: `${y}-12-31` };
  if (m <= 3) return { from: `${y}-01-01`, to: `${y}-04-30` };
  return { from: `${y}-05-01`, to: `${y}-08-31` };
}

async function loadAttendanceFor(studentId, range = currentTermRange()) {
  return pbAll("attendance", {
    filter: pb.filter("student_auth_id = {:s} && date >= {:f} && date <= {:t}", { s: studentId, f: range.from, t: range.to }),
    sort: "-date",
  });
}

const ATT_PILL = { present: "pill-ok", absent: "pill-bad", late: "pill-warn", excused: "pill-gray" };

/* ---------------- Timetable ---------------- */
const DEFAULT_PERIODS = [
  { label: "Period 1", start: "08:00", end: "08:40", kind: "lesson" },
  { label: "Period 2", start: "08:40", end: "09:20", kind: "lesson" },
  { label: "Period 3", start: "09:20", end: "10:00", kind: "lesson" },
  { label: "Short break", start: "10:00", end: "10:20", kind: "break" },
  { label: "Period 4", start: "10:20", end: "11:00", kind: "lesson" },
  { label: "Period 5", start: "11:00", end: "11:40", kind: "lesson" },
  { label: "Period 6", start: "11:40", end: "12:20", kind: "lesson" },
  { label: "Lunch", start: "12:20", end: "13:00", kind: "break" },
  { label: "Period 7", start: "13:00", end: "13:40", kind: "lesson" },
  { label: "Period 8", start: "13:40", end: "14:20", kind: "lesson" },
];

function subjectColor(name) {
  const palette = ["#2451c9", "#157a4a", "#b54708", "#6d3fc0", "#0e7490", "#b42318", "#9a6a12", "#be185d", "#4d7c0f", "#1d4ed8", "#7c2d12", "#0f766e"];
  let h = 0;
  for (const ch of String(name || "")) h = (h * 31 + ch.charCodeAt(0)) >>> 0;
  return palette[h % palette.length];
}

async function findTimetable(className, arm, term, session) {
  const opts = (a) => ({ filter: pb.filter("class_name = {:c} && arm = {:a} && term = {:t} && session = {:s}", { c: className, a: a || "", t: term, s: session }) });
  let list = await pbAll("timetables", opts(arm));
  if (!list.length && arm) list = await pbAll("timetables", opts("")); // fall back to a whole-class timetable
  return list[0] || null;
}

function todayKey(d = new Date()) {
  return ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"][d.getDay()];
}

/** Read-only weekly grid (students, parents, staff). */
function timetableGridHtml(tt, { highlightToday = true } = {}) {
  if (!tt) return `<div class="empty">${iconSvg("calendar")}No timetable has been published for this class yet.</div>`;
  const periods = tt.periods && tt.periods.length ? tt.periods : DEFAULT_PERIODS;
  const grid = tt.grid || {};
  const today = todayKey();
  let lessonIdx = -1;
  const rows = periods.map((p) => {
    if (p.kind === "break") {
      return `<tr><td class="whitespace-nowrap text-[11.5px] text-ink/45">${escapeHtml(p.start)}–${escapeHtml(p.end)}</td><td colspan="${DAYS.length}" class="text-center text-[11.5px] uppercase tracking-widest text-ink/40 !bg-[#faf9f6]">${escapeHtml(p.label)}</td></tr>`;
    }
    lessonIdx++;
    const li = lessonIdx;
    return `<tr><td class="whitespace-nowrap"><div class="text-[12px] font-semibold">${escapeHtml(p.label)}</div><div class="text-[11px] text-ink/45">${escapeHtml(p.start)}–${escapeHtml(p.end)}</div></td>${DAYS.map((d) => {
      const subj = (grid[d] || [])[li];
      const on = highlightToday && d === today;
      return `<td class="${on ? "!bg-mint-50" : ""}">${subj ? `<span class="inline-flex items-center gap-1.5 text-[12.5px] font-medium"><span class="w-2 h-2 rounded-full shrink-0" style="background:${subjectColor(subj)}"></span>${escapeHtml(subj)}</span>` : `<span class="text-ink/25">—</span>`}</td>`;
    }).join("")}</tr>`;
  }).join("");
  return `<div class="tbl-wrap"><table class="tbl"><thead><tr><th>Time</th>${DAYS.map((d) => `<th class="${highlightToday && d === today ? "!text-forest-700" : ""}">${DAY_NAMES[d]}</th>`).join("")}</tr></thead><tbody>${rows}</tbody></table></div>`;
}

/** Today's lessons as [{ label, start, end, subject, now }] */
function todayLessons(tt, d = new Date()) {
  if (!tt) return [];
  const key = todayKey(d);
  if (!DAYS.includes(key)) return [];
  const periods = tt.periods && tt.periods.length ? tt.periods : DEFAULT_PERIODS;
  const hm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
  const out = [];
  let li = -1;
  periods.forEach((p) => {
    if (p.kind === "break") { out.push({ ...p, subject: null, now: hm >= p.start && hm < p.end }); return; }
    li++;
    out.push({ ...p, subject: ((tt.grid || {})[key] || [])[li] || null, now: hm >= p.start && hm < p.end });
  });
  return out;
}

function todayLessonsHtml(tt) {
  const key = todayKey();
  if (!DAYS.includes(key)) return `<div class="empty">${iconSvg("sparkle")}No classes today — enjoy the weekend!</div>`;
  if (!tt) return `<div class="empty">${iconSvg("calendar")}Your timetable hasn't been published yet.</div>`;
  const list = todayLessons(tt).filter((l) => l.subject || l.kind === "break");
  if (!list.length) return `<div class="empty">${iconSvg("calendar")}Nothing scheduled today.</div>`;
  return `<ol class="space-y-1.5">${list.map((l) => l.kind === "break"
    ? `<li class="flex items-center gap-3 text-[11.5px] text-ink/40 uppercase tracking-widest pl-1"><span class="w-24 normal-case tracking-normal">${l.start}–${l.end}</span>${escapeHtml(l.label)}</li>`
    : `<li class="flex items-center gap-3 p-2.5 rounded-xl border ${l.now ? "border-forest-600 bg-mint-50" : "border-ink/10"}"><span class="w-24 text-[12px] text-ink/50 tabular shrink-0">${l.start}–${l.end}</span><span class="w-2.5 h-2.5 rounded-full shrink-0" style="background:${subjectColor(l.subject)}"></span><span class="font-medium text-sm flex-1">${escapeHtml(l.subject)}</span>${l.now ? `<span class="pill pill-ok">Now</span>` : ""}</li>`).join("")}</ol>`;
}

/**
 * Shuffle: fill every unlocked lesson slot so each subject gets its
 * weekly count, spreading a subject across different days, avoiding
 * back-to-back repeats, and (when `busy` is given) avoiding periods
 * where that subject's teacher is already teaching another class.
 *
 * periods  timetable periods (breaks are skipped)
 * weekly   { subject: lessonsPerWeek }
 * current  existing grid { Mon: [...] }
 * locked   { "Mon:2": true } — cells to keep as they are
 * busy     { "Mon:2": Set(subjects whose teacher is busy then) }
 */
function shuffleTimetable(periods, weekly, current = {}, locked = {}, busy = {}) {
  const nLessons = periods.filter((p) => p.kind !== "break").length;
  let best = null;
  let bestScore = Infinity;
  for (let attempt = 0; attempt < 300; attempt++) {
    const grid = {};
    DAYS.forEach((d) => (grid[d] = Array.from({ length: nLessons }, (_, i) => (locked[`${d}:${i}`] ? (current[d] || [])[i] || null : null))));
    const need = { ...weekly };
    DAYS.forEach((d) => grid[d].forEach((s) => { if (s && need[s]) need[s]--; }));
    const bag = [];
    Object.entries(need).forEach(([s, n]) => { for (let i = 0; i < n; i++) bag.push(s); });
    for (let i = bag.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [bag[i], bag[j]] = [bag[j], bag[i]]; }
    // Most-constrained first: subjects with more lessons placed earlier.
    bag.sort((a, b) => (weekly[b] || 0) - (weekly[a] || 0) + (Math.random() - 0.5) * 0.5);
    const free = [];
    DAYS.forEach((d) => grid[d].forEach((s, i) => { if (!s && !locked[`${d}:${i}`]) free.push([d, i]); }));
    let score = 0;
    for (const subj of bag) {
      let pick = -1;
      let pickCost = Infinity;
      free.forEach(([d, i], idx) => {
        if (grid[d][i]) return;
        const sameDay = grid[d].filter((x) => x === subj).length;
        const adjacent = grid[d][i - 1] === subj || grid[d][i + 1] === subj;
        const clash = busy[`${d}:${i}`] && busy[`${d}:${i}`].has(subj);
        const cost = sameDay * 10 + (adjacent ? 4 : 0) + (clash ? 50 : 0) + Math.random();
        if (cost < pickCost) { pickCost = cost; pick = idx; }
      });
      if (pick < 0) { score += 100; continue; }
      const [d, i] = free[pick];
      grid[d][i] = subj;
      score += Math.floor(pickCost);
    }
    if (score < bestScore) { bestScore = score; best = grid; }
    if (score === 0) break;
  }
  return { grid: best, score: bestScore };
}

/** Sensible default lessons/week when a class has no counts yet. */
function defaultWeekly(subjects, totalSlots) {
  const w = {};
  if (!subjects.length) return w;
  const core = (s) => /math|english/i.test(s);
  let left = totalSlots;
  subjects.forEach((s) => { w[s] = core(s) ? 5 : 0; left -= w[s]; });
  const others = subjects.filter((s) => !core(s));
  if (others.length) {
    const each = Math.max(1, Math.floor(left / others.length));
    others.forEach((s) => (w[s] = Math.min(each, 4)));
  }
  return w;
}

/* ---------------- Calendar ---------------- */
const EVENT_STYLE = {
  academic: ["#e8eefc", "#2451c9"], exam: ["#fdecec", "#b42318"], holiday: ["#e6f4ec", "#157a4a"],
  meeting: ["#f1e9fb", "#6d3fc0"], sports: ["#fdf2e0", "#9a6a12"], cultural: ["#e2f5f1", "#157a6b"], other: ["#f1f2f4", "#52525b"],
};

async function loadUpcomingEvents({ audience = "", days = 60, limit = 6 } = {}) {
  const today = todayIso();
  const until = new Date(Date.now() + days * 86400000).toISOString().slice(0, 10);
  let filter = pb.filter("(end_date >= {:t} || start_date >= {:t}) && start_date <= {:u}", { t: today, u: until });
  if (audience) filter += pb.filter(" && (audience = 'all' || audience = {:a})", { a: audience });
  try {
    const items = await pbAll("events", { filter, sort: "start_date" });
    return items.slice(0, limit);
  } catch (err) {
    console.warn("events unavailable", err);
    return [];
  }
}

function eventDateLabel(ev) {
  const s = fmtDate(ev.start_date);
  return ev.end_date && ev.end_date !== ev.start_date ? `${s} – ${fmtDate(ev.end_date)}` : s;
}

function eventsListHtml(events, { empty = "Nothing on the calendar for the next few weeks." } = {}) {
  if (!events.length) return `<div class="empty">${iconSvg("calendar")}${escapeHtml(empty)}</div>`;
  return `<div class="space-y-2">${events.map((ev) => {
    const d = new Date(ev.start_date + "T12:00:00");
    const [bg, fg] = EVENT_STYLE[ev.category] || EVENT_STYLE.other;
    return `<div class="flex gap-3 items-center p-2.5 rounded-xl border border-ink/10">
      <div class="w-11 h-11 rounded-xl grid place-items-center shrink-0 text-center leading-none" style="background:${bg};color:${fg}">
        <div><div class="text-[10px] font-bold uppercase">${d.toLocaleDateString("en-GB", { month: "short" })}</div><div class="font-display font-bold text-base">${d.getDate()}</div></div>
      </div>
      <div class="min-w-0 flex-1">
        <p class="font-semibold text-sm truncate">${escapeHtml(ev.title)}</p>
        <p class="text-[11.5px] text-ink/50 truncate">${eventDateLabel(ev)}${ev.description ? " · " + escapeHtml(ev.description) : ""}</p>
      </div>
      <span class="pill capitalize shrink-0" style="background:${bg};color:${fg}">${escapeHtml(ev.category)}</span>
    </div>`;
  }).join("")}</div>`;
}

/* ---------------- Paystack (student + parent) ---------------- */
/** Opens a small "how much?" dialog, then sends the payer to Paystack. */
function startOnlinePayment(inv, returnPage) {
  let dlg = document.getElementById("dlg-paynow");
  if (!dlg) {
    document.body.insertAdjacentHTML("beforeend", `
      <div class="dlg-backdrop" id="dlg-paynow"><div class="dlg !max-w-md">
        <div class="dlg-head"><div><p class="card-title">Pay school fees online</p><p class="card-sub">Card, bank transfer or USSD — secured by Paystack.</p></div><button type="button" class="text-ink/40 hover:text-ink text-xl" data-paynow-close>✕</button></div>
        <div class="dlg-body space-y-3">
          <div id="paynow-summary" class="rounded-xl bg-mint-50 border border-ink/10 p-3 text-sm"></div>
          <div class="field"><label for="paynow-amount">Amount to pay (₦)</label><input type="number" id="paynow-amount" class="inp" min="100" step="0.01" /></div>
          <p class="text-xs text-ink/50">You can pay part now and the rest later. Your receipt appears here as soon as the payment goes through.</p>
        </div>
        <div class="dlg-foot"><button type="button" class="btn btn-ghost" data-paynow-close>Cancel</button><button type="button" id="paynow-go" class="btn btn-primary">${iconSvg("card")} Continue to Paystack</button></div>
      </div></div>`);
    dlg = document.getElementById("dlg-paynow");
    dlg.addEventListener("click", (e) => { if (e.target === dlg || e.target.closest("[data-paynow-close]")) dlg.classList.remove("open"); });
  }
  document.getElementById("paynow-summary").innerHTML = `<div class="flex justify-between gap-3"><div><p class="font-semibold">${escapeHtml(inv.student_name)}</p><p class="text-xs text-ink/50">${escapeHtml(inv.invoice_no)} · ${escapeHtml(inv.term || "")} ${escapeHtml(inv.session || "")}</p></div><div class="text-right"><p class="text-xs text-ink/50">Balance</p><p class="font-display font-bold">${naira(inv.balance)}</p></div></div>`;
  const amt = document.getElementById("paynow-amount");
  amt.value = Number(inv.balance).toFixed(2);
  amt.max = inv.balance;
  const go = document.getElementById("paynow-go");
  go.onclick = async () => {
    const amount = Number(amt.value);
    if (!(amount >= 100)) return toast("The minimum online payment is ₦100.", "error");
    if (amount > Number(inv.balance)) return toast("That's more than the balance.", "error");
    go.disabled = true;
    go.textContent = "Connecting…";
    try {
      const res = await pbPost("/api/custom/paystack/init", { invoiceId: inv.id, amount, returnPage });
      window.location.href = res.url;
    } catch (err) {
      toast(err.message, "error");
      go.disabled = false;
      go.innerHTML = `${iconSvg("card")} Continue to Paystack`;
    }
  };
  dlg.classList.add("open");
}

/** On return from Paystack (?ref=…&reference=…) confirm the payment. */
async function handlePaystackReturn(onDone) {
  const url = new URL(window.location.href);
  const ref = url.searchParams.get("ref") || url.searchParams.get("reference");
  if (!ref) return;
  ["ref", "reference", "trxref"].forEach((k) => url.searchParams.delete(k));
  window.history.replaceState(window.history.state, "", url);
  toast("Confirming your payment…", "info");
  for (let i = 0; i < 5; i++) {
    try {
      const r = await pbPost("/api/custom/paystack/verify", { reference: ref });
      if (r.status === "success") { toast(`Payment received — receipt ${r.receiptNo || "issued"}. Thank you!`); onDone && onDone(); return; }
      if (r.status === "failed") { toast("The payment didn't go through. No money was taken for this bill.", "error"); onDone && onDone(); return; }
    } catch (err) { console.warn(err); }
    await new Promise((res) => setTimeout(res, 2500));
  }
  toast("We're still waiting for Paystack to confirm. Your receipt will appear here shortly.", "info");
}
