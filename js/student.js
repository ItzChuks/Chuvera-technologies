/* ============================================================
   student.html — student dashboard logic (Appwrite)
   ============================================================ */

let PROFILE = null;
let CURRENT_REPORT_SCORES = [];
let MESSAGES_CACHE = [];
let SCHOOL_MATERIALS_CACHE = [];
let LIBRARY_SCOPE = "all"; // "all" | "school" | "digital"
let LIBRARY_LOADED = false;
let LIBRARY_SESSION = null; // { query, results, googleStart, olPage, hasMoreGoogle, hasMoreOpenLibrary, loadingMore } — current digital-library search + pagination state
let LIBRARY_BOOK_MAP = new Map(); // book-key -> book object, for the currently rendered grid (used by the reader modal)

// Optional: create a free key at https://console.cloud.google.com/apis/credentials
// (enable "Books API" on the project first) and paste it here to raise the
// Google Books rate limit — the unauthenticated quota is shared across every
// visitor on the same network and runs out fast on a school connection.
const GOOGLE_BOOKS_API_KEY = "AIzaSyCkWcE4qdTXhhOX_eLOI8sasBAuixiAvno";
const LIBRARY_PAGE_SIZE = 20;
const DIGITAL_LIBRARY_CACHE = new Map(); // query -> full LIBRARY_SESSION snapshot, so returning to a repeat search this session resumes instantly instead of re-fetching from page 1

/* ---------- Small motion helpers ---------- */

/** Animates a number counting up from its current displayed value to
 * `target`, then gives it a little "pop" once it lands. Falls back to
 * an instant set for anyone with prefers-reduced-motion on. */
function animateCount(el, target, duration = 700) {
  if (!el) return;
  const prefersReduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  target = Number(target) || 0;
  if (prefersReduced || target === 0) {
    el.textContent = target;
    return;
  }
  const start = Number(el.textContent) || 0;
  if (start === target) return;
  const startTime = performance.now();
  function tick(now) {
    const progress = Math.min(1, (now - startTime) / duration);
    const eased = 1 - Math.pow(1 - progress, 3); // ease-out-cubic
    el.textContent = Math.round(start + (target - start) * eased);
    if (progress < 1) {
      requestAnimationFrame(tick);
    } else {
      el.textContent = target;
      el.classList.remove("count-pop");
      // Force reflow so the pop animation can replay on repeat calls.
      void el.offsetWidth;
      el.classList.add("count-pop");
    }
  }
  requestAnimationFrame(tick);
}

/* ---------- Tabs ---------- */
function setActiveTab(tab) {
  document.querySelectorAll(".tab-section").forEach((el) => el.classList.add("hidden"));
  document.getElementById(`tab-${tab}`).classList.remove("hidden");

  document.querySelectorAll(".nav-btn").forEach((btn) => btn.classList.toggle("active", btn.dataset.tab === tab));
  document.querySelectorAll(".bnav-btn").forEach((btn) => btn.classList.toggle("on", btn.dataset.tab === tab));

  const titles = {
    overview: ["Dashboard", "Your school day at a glance"],
    fees: ["School Fees", "Your bills, payments and receipts"],
    timetable: ["Timetable", "Your week and your attendance"],
    subjects: ["My Subjects", "What you're offsetting this session"],
    "report-card": ["Report Card", "Scores by term and session"],
    analytics: ["My Progress", "How you're trending across the session"],
    library: ["Library", "School materials and the free digital library"],
    messages: ["Notices", "From your school, your class and your teachers"],
  };
  document.getElementById("page-title").textContent = titles[tab][0];
  document.getElementById("page-subtitle").textContent = titles[tab][1];

  if (tab === "report-card") loadScores();
  if (tab === "analytics") loadMyProgress();
  if (tab === "messages") loadMessages();
  if (tab === "fees" && typeof loadStudentFees === "function") loadStudentFees();
  if (tab === "timetable" && typeof loadStudentTimetableTab === "function") loadStudentTimetableTab();
  if (tab === "library" && !LIBRARY_LOADED) {
    LIBRARY_LOADED = true;
    loadSchoolMaterials();
    searchDigitalLibrary("education");
  }

  requestAnimationFrame(refreshNavIndicators);
}

document.querySelectorAll("#sidebar-nav .nav-btn").forEach((btn) => {
  btn.addEventListener("click", () => navigateToTab(btn.dataset.tab));
});

document.querySelectorAll(".bnav-btn, [data-goto]").forEach((btn) => {
  btn.addEventListener("click", () => navigateToTab(btn.dataset.tab || btn.dataset.goto));
});
document.getElementById("bnav-more")?.addEventListener("click", () => setSidebarOpen(true));
document.getElementById("quick-career")?.addEventListener("click", () => document.getElementById("career-chat-fab")?.click());

document.getElementById("logout-btn").addEventListener("click", () => confirmLogout("index.html"));
document.getElementById("logout-btn-mobile").addEventListener("click", () => confirmLogout("index.html"));

document.getElementById("download-id-btn").addEventListener("click", () => {
  if (!PROFILE) return;
  downloadStudentIdCardFor(PROFILE);
});

function renderProfile(profile) {
  document.getElementById("p-name").textContent = profile.full_name;
  document.getElementById("p-meta").textContent = `${profile.class_name || ""}${profile.arm ? " · Arm " + profile.arm : ""}${profile.department ? " · " + profile.department : ""}`;
  document.getElementById("p-id").textContent = profile.school_id;
  document.getElementById("p-guardian").textContent = profile.guardian_name || "—";

  const photoWrap = document.getElementById("p-photo-wrap");
  const photoUrl = profile.photo ? pb.files.getURL(profile, profile.photo) : "";
  photoWrap.innerHTML = photoUrl
    ? `<img src="${photoUrl}" alt="${escapeHtml(profile.full_name || "")}" class="w-full h-full object-cover cursor-zoom-in" data-photo-view="${escapeHtml(photoUrl)}" data-photo-name="${escapeHtml(profile.full_name || "")}" />`
    : `<div class="w-full h-full grid place-items-center font-display font-bold text-white text-lg" style="background:${avatarColor(profile.$id || profile.full_name || "?")}">${escapeHtml(initials(profile.full_name || "?"))}</div>`;

  animateCount(document.getElementById("p-subject-count"), (profile.subjects || []).length);

  // Sidebar profile chip + dashboard hero + report-sheet header
  const classLine = `${profile.class_name || "No class yet"}${profile.arm ? " " + profile.arm : ""}`;
  const sp = document.getElementById("sp-avatar");
  if (sp) {
    sp.innerHTML = photoUrl ? `<img src="${photoUrl}" alt="" />` : escapeHtml(initials(profile.full_name || "?"));
    if (!photoUrl) sp.style.background = avatarColor(profile.$id || profile.full_name || "?");
  }
  const setText = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  setText("sp-name", profile.full_name || "—");
  setText("sp-meta", `${classLine} · ${profile.school_id || ""}`);
  setText("hero-firstname", (profile.full_name || "").split(/\s+/)[0] || "there");
  setText("hero-greeting", greeting());
  setText("hero-date", new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }));
  const t = currentTermInfo();
  setText("hero-term", `${classLine} · ${t.term}`);
  setText("top-term", `${t.term} · ${t.session}`);
  setText("rs-name", profile.full_name || "—");
  setText("rs-id", profile.school_id || "—");
  setText("rs-class", classLine);

  const SUBJECT_COLORS = ["#2451c9", "#157a4a", "#b54708", "#6d3fc0", "#0e7490", "#b42318", "#9a6a12", "#be185d", "#4d7c0f", "#1d4ed8"];
  const subjects = profile.subjects || [];
  const subjectsEl = document.getElementById("p-subjects");
  subjectsEl.innerHTML = subjects.length
    ? subjects.map((s, i) => {
        const color = SUBJECT_COLORS[i % SUBJECT_COLORS.length];
        const abbr = s.replace(/[^A-Za-z ]/g, "").split(/\s+/).filter(Boolean).map((w) => w[0]).join("").slice(0, 2).toUpperCase() || s.slice(0, 2).toUpperCase();
        return `
        <div class="subject-card" style="--i:${i};--sc:${color}">
          <div class="flex items-start justify-between">
            <span class="sc-badge">${escapeHtml(abbr)}</span>
            <span class="font-idmono text-[11px] text-ink/30">${String(i + 1).padStart(2, "0")}</span>
          </div>
          <p class="sc-name">${escapeHtml(s)}</p>
          <p class="sc-meta">${escapeHtml(classLine)}</p>
        </div>`;
      }).join("")
    : `<div class="empty col-span-full">${iconSvg("book")}No subjects assigned yet — your class teacher will add them.</div>`;
}

function gradeClass(grade) {
  const g = String(grade || "").trim().charAt(0).toUpperCase();
  return g ? `grade-${g}` : "pill-gray";
}

async function loadScores() {
  const term = document.getElementById("term-select").value;
  const table = document.getElementById("scores-table");
  const cacheKey = `scores_${term}`;
  table.innerHTML = `<tr><td colspan="7" class="py-4"><div class="skeleton h-6 rounded-lg"></div></td></tr>`;

  let data;
  try {
    const res = await databases.listDocuments(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.scores, [
      Query.equal("student_auth_id", PROFILE.$id),
      Query.equal("term", term),
      Query.limit(50),
    ]);
    data = res.documents;
    cacheSet(cacheKey, data);
  } catch (err) {
    console.error(err);
    if (isNetworkError(err)) {
      const cached = cacheGet(cacheKey);
      if (cached) {
        showOfflineBanner(true);
        renderScoresTable(cached.data, cached.cachedAt);
        return;
      }
    }
    CURRENT_REPORT_SCORES = [];
    table.innerHTML = `<tr><td colspan="7" class="py-6 text-center text-red-600 text-sm">Couldn't load scores.</td></tr>`;
    return;
  }

  renderScoresTable(data, null);
}

function renderScoresTable(data, cachedAt) {
  const term = document.getElementById("term-select").value;
  const table = document.getElementById("scores-table");
  CURRENT_REPORT_SCORES = data;

  if (data.length === 0) {
    table.innerHTML = `<tr><td colspan="7" class="py-8 text-center text-ink/40 text-sm">No scores published for ${term} yet.</td></tr>`;
    document.getElementById("report-remarks").classList.add("hidden");
    updateReportSummary([], term);
    return;
  }

  const cacheNote = cachedAt ? `<tr><td colspan="7" class="pb-2 text-xs text-amber-700">Showing scores saved ${cacheAgeLabel(cachedAt)} — reconnect to refresh.</td></tr>` : "";

  table.innerHTML = cacheNote + data.map((r) => `
      <tr>
        <td class="font-medium">${escapeHtml(r.subject || "")}</td>
        <td class="num">${r.ca1 ?? "—"}</td>
        <td class="num">${r.ca2 ?? "—"}</td>
        <td class="num">${r.exam ?? "—"}</td>
        <td class="num font-semibold">${r.total ?? "—"}</td>
        <td><span class="pill ${gradeClass(r.grade)}">${escapeHtml(String(r.grade ?? "—"))}</span></td>
        <td class="num">${r.position ?? "—"}</td>
      </tr>
    `).join("");
  updateReportSummary(data, term);

  const remarkDoc = data.find((r) => r.teacher_remark || r.admin_remark);
  const remarksEl = document.getElementById("report-remarks");
  if (remarkDoc) {
    remarksEl.classList.remove("hidden");
    remarksEl.innerHTML = `
        <div><p class="text-ink/50 mb-1">Teacher's remark</p><p class="font-medium">${remarkDoc.teacher_remark || "—"}</p></div>
        <div><p class="text-ink/50 mb-1">Admin's remark</p><p class="font-medium">${remarkDoc.admin_remark || "—"}</p></div>
      `;
  } else {
    remarksEl.classList.add("hidden");
  }
}

/** Fills the report-sheet header, the dashboard "Recent results"
 * card and the hero's term-average tile from the loaded scores. */
function updateReportSummary(data, term) {
  const session = document.getElementById("session-input").value.trim() || currentTermInfo().session;
  const setText = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
  setText("rs-term", term);
  setText("rs-session", session);
  const totals = data.map((r) => Number(r.total)).filter((n) => !isNaN(n));
  const avg = totals.length ? (totals.reduce((a, b) => a + b, 0) / totals.length).toFixed(1) : "—";
  setText("rs-avg", avg);
  setText("ov-average", avg);
  setText("ov-results-sub", term);

  const box = document.getElementById("ov-results");
  if (!box) return;
  if (!data.length) {
    box.innerHTML = `<div class="empty">${iconSvg("award")}No results for ${escapeHtml(term)} yet.</div>`;
    return;
  }
  box.innerHTML = [...data]
    .sort((a, b) => (Number(b.total) || 0) - (Number(a.total) || 0))
    .slice(0, 5)
    .map((r) => {
      const pct = Math.max(0, Math.min(100, Number(r.total) || 0));
      return `
        <div>
          <div class="flex items-center justify-between text-sm mb-1.5">
            <span class="font-medium truncate pr-3">${escapeHtml(r.subject || "")}</span>
            <span class="flex items-center gap-2 shrink-0"><b class="tabular">${r.total ?? "—"}</b><span class="pill ${gradeClass(r.grade)}">${escapeHtml(String(r.grade ?? ""))}</span></span>
          </div>
          <div class="bar"><i style="width:${pct}%"></i></div>
        </div>`;
    })
    .join("");
}

document.getElementById("term-select").addEventListener("change", loadScores);
document.getElementById("session-input").addEventListener("change", loadScores);

/* ---------- My Progress (analytics) ---------- */
const TERM_ORDER = ["First Term", "Second Term", "Third Term"];
let myTrendChart = null;

/** Every score this student has across all terms, charted as one
 * line per subject — lets them see if a subject is improving or slipping. */
async function loadMyProgress() {
  const emptyEl = document.getElementById("progress-empty");
  const contentEl = document.getElementById("progress-content");
  const cacheKey = "progress_all";

  let data;
  let cachedAt = null;
  try {
    const res = await databases.listDocuments(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.scores, [
      Query.equal("student_auth_id", PROFILE.$id),
      Query.limit(200),
    ]);
    data = res.documents;
    cacheSet(cacheKey, data);
  } catch (err) {
    console.error(err);
    if (isNetworkError(err)) {
      const cached = cacheGet(cacheKey);
      if (cached) {
        showOfflineBanner(true);
        data = cached.data;
        cachedAt = cached.cachedAt;
      }
    }
    if (!data) return;
  }

  if (data.length === 0) {
    emptyEl.classList.remove("hidden");
    contentEl.classList.add("hidden");
    return;
  }
  emptyEl.classList.add("hidden");
  contentEl.classList.remove("hidden");

  const subjects = [...new Set(data.map((r) => r.subject))].sort();
  const palette = ["#b56b1c", "#c9a227", "#d97a3c", "#d99a44", "#8a4a0f", "#b3392c"];
  const datasets = subjects.map((subject, i) => ({
    label: subject,
    data: TERM_ORDER.map((term) => {
      const row = data.find((r) => r.subject === subject && r.term === term);
      return row ? Number(row.total) || 0 : null;
    }),
    borderColor: palette[i % palette.length],
    backgroundColor: palette[i % palette.length],
    spanGaps: true,
    tension: 0.3,
  }));

  const canvas = document.getElementById("chart-my-trend");
  if (myTrendChart) myTrendChart.destroy();
  myTrendChart = new Chart(canvas.getContext("2d"), {
    type: "line",
    data: { labels: TERM_ORDER, datasets },
    options: {
      responsive: true, maintainAspectRatio: false,
      scales: { y: { beginAtZero: true, max: 100 } },
    },
  });

  // Compare the latest term the student has scores for against the one before it
  const termsWithData = TERM_ORDER.filter((t) => data.some((r) => r.term === t));
  const latestTerm = termsWithData[termsWithData.length - 1];
  const latestAvgRows = data.filter((r) => r.term === latestTerm);
  const latestAvg = (latestAvgRows.reduce((sum, r) => sum + (Number(r.total) || 0), 0) / latestAvgRows.length).toFixed(1);

  let trendLabel = "First term on record";
  if (termsWithData.length > 1) {
    const prevTerm = termsWithData[termsWithData.length - 2];
    const prevRows = data.filter((r) => r.term === prevTerm);
    const prevAvg = prevRows.reduce((sum, r) => sum + (Number(r.total) || 0), 0) / prevRows.length;
    const diff = latestAvg - prevAvg;
    trendLabel = diff > 0.5 ? `Up ${diff.toFixed(1)} pts vs ${prevTerm}` : diff < -0.5 ? `Down ${Math.abs(diff).toFixed(1)} pts vs ${prevTerm}` : `Steady vs ${prevTerm}`;
  }

  const bestSubjectRow = data.reduce((best, r) => ((Number(r.total) || 0) > (Number(best?.total) || -1) ? r : best), null);

  document.getElementById("progress-stats").innerHTML = `
    <div class="stat"><p class="stat-label">${latestTerm} average</p><p class="stat-value">${latestAvg}</p></div>
    <div class="stat"><p class="stat-label">Trend</p><p class="stat-value !text-base !mt-2">${trendLabel}</p></div>
    <div class="stat"><p class="stat-label">Best subject</p><p class="stat-value !text-base !mt-2">${bestSubjectRow ? escapeHtml(bestSubjectRow.subject) : "—"}</p></div>
    ${cachedAt ? `<div class="col-span-full text-xs text-amber-700">Showing progress saved ${cacheAgeLabel(cachedAt)} — reconnect to refresh.</div>` : ""}
  `;
}

document.getElementById("report-pdf-btn")?.addEventListener("click", () => {
  const term = document.getElementById("term-select").value;
  const session = document.getElementById("session-input").value.trim();
  downloadReportCardPdf(PROFILE, CURRENT_REPORT_SCORES, { term, session, attendance: typeof STUDENT_ATTENDANCE !== "undefined" ? attendanceSummary(STUDENT_ATTENDANCE) : null });
});

const MESSAGE_TRUNCATE_LENGTH = 140;
const MESSAGE_SCOPE_LABELS = { school: "School-wide", class: "Class", student: "For you" };

function truncateMessage(content) {
  if (content.length <= MESSAGE_TRUNCATE_LENGTH) return content;
  return content.slice(0, MESSAGE_TRUNCATE_LENGTH).trimEnd() + "…";
}

/* ---------- Unread tracking (client-side — messages carries no
   per-student "read" field, so "read" state lives in this browser's
   localStorage, keyed to the signed-in student, the same way
   offline.js caches other data locally). Capped so it can't grow
   forever on an account that's been active for years. */
const MESSAGE_READ_CAP = 500;

function readMessageIdsKey() {
  return `chuvera_read_msgs_${PROFILE.$id}`;
}

function getReadMessageIds() {
  try {
    const raw = localStorage.getItem(readMessageIdsKey());
    return new Set(raw ? JSON.parse(raw) : []);
  } catch {
    return new Set();
  }
}

function markMessageRead(id) {
  const ids = getReadMessageIds();
  if (ids.has(id)) return;
  ids.add(id);
  let arr = Array.from(ids);
  if (arr.length > MESSAGE_READ_CAP) arr = arr.slice(arr.length - MESSAGE_READ_CAP);
  localStorage.setItem(readMessageIdsKey(), JSON.stringify(arr));
  updateUnreadUI(MESSAGES_CACHE);
}

/** Recomputes the unread count from MESSAGES_CACHE and reflects it in
 * the sidebar badge, the Overview stat, and the Messages tab summary
 * line — call this any time the cache or the read-set changes. */
function updateUnreadUI(all) {
  const readIds = getReadMessageIds();
  const unreadCount = all.filter((m) => !readIds.has(m.id)).length;

  animateCount(document.getElementById("p-message-count"), unreadCount);

  const badge = document.getElementById("messages-unread-badge");
  if (unreadCount > 0) {
    badge.textContent = unreadCount > 99 ? "99+" : String(unreadCount);
    badge.classList.remove("hidden");
  } else {
    badge.classList.add("hidden");
  }

  const summary = document.getElementById("messages-unread-summary");
  if (summary) summary.textContent = unreadCount > 0 ? `${unreadCount} unread` : "You're all caught up";
}

async function loadMessages() {
  const list = document.getElementById("messages-list");
  try {
    const col = POCKETBASE_CONFIG.collections.messages;
    const [schoolWide, classWide, personal] = await Promise.all([
      databases.listDocuments(POCKETBASE_CONFIG.databaseId, col, [Query.equal("scope", "school"), Query.orderDesc("$createdAt"), Query.limit(20)]),
      databases.listDocuments(POCKETBASE_CONFIG.databaseId, col, [Query.equal("scope", "class"), Query.equal("target", PROFILE.class_name || ""), Query.orderDesc("$createdAt"), Query.limit(20)]),
      databases.listDocuments(POCKETBASE_CONFIG.databaseId, col, [Query.equal("scope", "student"), Query.equal("target", PROFILE.school_id), Query.orderDesc("$createdAt"), Query.limit(20)]),
    ]);

    const all = [
      ...schoolWide.documents,
      ...classWide.documents,
      ...personal.documents,
    ].sort((a, b) => new Date(b.$createdAt) - new Date(a.$createdAt));

    MESSAGES_CACHE = all;
    renderMessagesList(all);
    renderOverviewNotices(all);
    updateUnreadUI(all);
  } catch (err) {
    console.error(err);
    list.innerHTML = `<p class="text-sm text-red-600">Couldn't load messages.</p>`;
  }
}

/** Renders MESSAGES_CACHE into #messages-list. Split out from
 * loadMessages() so opening the detail modal (which only changes
 * local read-state) can refresh the list's unread styling instantly
 * without an extra round-trip to the server. */
function renderMessagesList(all) {
  const list = document.getElementById("messages-list");
  const readIds = getReadMessageIds();

  list.innerHTML = all.map((m, i) => {
    const unread = !readIds.has(m.id);
    const sender = m.from_name || (m.scope === "school" ? "School administration" : m.scope === "class" ? "Class teacher" : "Your teacher");
    return `
      <div class="msg-card${unread ? " unread" : ""} border border-ink/10 rounded-xl p-4 stagger-item" style="--i:${i}" data-msg-index="${i}">
        <div class="flex items-center justify-between mb-1 gap-2">
          <span class="pill ${m.scope === "student" ? "pill-green" : "pill-gray"}">${MESSAGE_SCOPE_LABELS[m.scope] || m.scope}</span>
          <span class="text-xs text-ink/40 shrink-0">${new Date(m.$createdAt).toLocaleDateString()}</span>
        </div>
        <p class="msg-sender text-sm font-semibold text-ink/70 mb-0.5 flex items-center gap-1.5">
          ${unread ? `<span class="msg-dot" aria-hidden="true"></span>` : ""}${escapeHtml(sender)}
        </p>
        <p class="text-sm text-ink/70">${escapeHtml(truncateMessage(m.content))}</p>
      </div>
    `;
  }).join("") || `<p class="text-sm text-ink/40">No messages yet.</p>`;
}

function renderOverviewNotices(all) {
  const box = document.getElementById("ov-notices");
  if (!box) return;
  const readIds = getReadMessageIds();
  if (!all.length) {
    box.innerHTML = `<div class="empty">${iconSvg("bell")}No notices yet.</div>`;
    return;
  }
  box.innerHTML = all.slice(0, 4).map((m, i) => {
    const unread = !readIds.has(m.id);
    const sender = m.from_name || (m.scope === "school" ? "School administration" : m.scope === "class" ? "Class teacher" : "Your teacher");
    return `
      <button type="button" class="w-full text-left flex gap-3 p-3 rounded-xl border border-ink/10 hover:border-forest-600/40 transition" data-ov-msg="${i}">
        <span class="w-9 h-9 rounded-lg grid place-items-center shrink-0 ${m.scope === "student" ? "bg-mint-100 text-forest-700" : "bg-ink/5 text-ink/50"}">${iconSvg(m.scope === "student" ? "user" : m.scope === "class" ? "users" : "bell")}</span>
        <span class="min-w-0 flex-1">
          <span class="flex items-center justify-between gap-2"><span class="text-sm font-semibold truncate">${unread ? '<span class="inline-block w-2 h-2 rounded-full bg-red-500 mr-1.5 align-middle"></span>' : ""}${escapeHtml(sender)}</span><span class="text-[11px] text-ink/40 shrink-0">${new Date(m.$createdAt).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}</span></span>
          <span class="block text-[13px] text-ink/60 truncate">${escapeHtml(m.content || "")}</span>
        </span>
      </button>`;
  }).join("");
}

document.getElementById("ov-notices")?.addEventListener("click", (e) => {
  const b = e.target.closest("[data-ov-msg]");
  if (!b) return;
  const msg = MESSAGES_CACHE[Number(b.dataset.ovMsg)];
  if (msg) openMessageModal(msg);
});

document.getElementById("messages-list").addEventListener("click", (e) => {
  const card = e.target.closest("[data-msg-index]");
  if (!card) return;
  const msg = MESSAGES_CACHE[Number(card.dataset.msgIndex)];
  if (!msg) return;
  openMessageModal(msg);
});

/** Opens the message in a larger modal view and marks it read. */
function openMessageModal(msg) {
  const sender = msg.from_name || (msg.scope === "school" ? "School administration" : msg.scope === "class" ? "Class teacher" : "Your teacher");
  document.getElementById("message-modal-scope").textContent = MESSAGE_SCOPE_LABELS[msg.scope] || msg.scope;
  document.getElementById("message-modal-scope").className = `pill mb-2 inline-flex ${msg.scope === "student" ? "pill-green" : "pill-gray"}`;
  document.getElementById("message-modal-sender").textContent = sender;
  document.getElementById("message-modal-date").textContent = new Date(msg.$createdAt).toLocaleString();
  document.getElementById("message-modal-content").textContent = msg.content;

  const modal = document.getElementById("message-modal");
  modal.classList.remove("hidden");
  modal.classList.add("flex");

  markMessageRead(msg.id);
  // Re-render (from the in-memory cache, no network call) so the
  // dot/highlight for this message clears immediately.
  renderMessagesList(MESSAGES_CACHE);
  renderOverviewNotices(MESSAGES_CACHE);
}

function closeMessageModal() {
  const modal = document.getElementById("message-modal");
  modal.classList.add("hidden");
  modal.classList.remove("flex");
}
document.getElementById("message-modal-close").addEventListener("click", closeMessageModal);
document.getElementById("message-modal").addEventListener("click", (e) => {
  if (e.target.id === "message-modal") closeMessageModal();
});

/* ---------- Library ---------- */

/** Toggles which section(s) are visible based on the chosen scope. */
function applyLibraryScope() {
  document.getElementById("lib-school-section").classList.toggle("hidden", LIBRARY_SCOPE === "digital");
  document.getElementById("lib-digital-section").classList.toggle("hidden", LIBRARY_SCOPE === "school");
}

document.querySelectorAll(".lib-scope-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    LIBRARY_SCOPE = btn.dataset.scope;
    document.querySelectorAll(".lib-scope-btn").forEach((b) => b.classList.toggle("active", b === btn));
    applyLibraryScope();
  });
});

/** School-uploaded materials (from the admin's Library tab). Only
 * shows materials that are either open to every class, or match this
 * student's own class — mirrors how class-scoped messages work. */
async function loadSchoolMaterials(searchTerm = "") {
  const list = document.getElementById("lib-school-list");
  const cacheKey = "materials";
  list.innerHTML = `<div class="skeleton h-20 rounded-xl sm:col-span-2"></div>`;

  try {
    const { documents } = await databases.listDocuments(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.materials, [Query.orderDesc("$createdAt"), Query.limit(100)]);
    SCHOOL_MATERIALS_CACHE = documents.filter((m) => !m.class_name || m.class_name === PROFILE.class_name);
    cacheSet(cacheKey, SCHOOL_MATERIALS_CACHE);
    renderSchoolMaterials(searchTerm);
  } catch (err) {
    console.error(err);
    if (isNetworkError(err)) {
      const cached = cacheGet(cacheKey);
      if (cached) {
        showOfflineBanner(true);
        SCHOOL_MATERIALS_CACHE = cached.data;
        renderSchoolMaterials(searchTerm, cached.cachedAt);
        return;
      }
    }
    list.innerHTML = `<p class="text-sm text-red-600 sm:col-span-2">Couldn't load school materials.</p>`;
  }
}

function renderSchoolMaterials(searchTerm = "", cachedAt = null) {
  const list = document.getElementById("lib-school-list");
  let rows = SCHOOL_MATERIALS_CACHE;
  if (searchTerm) {
    const t = searchTerm.toLowerCase();
    rows = rows.filter((m) =>
      m.title.toLowerCase().includes(t) ||
      (m.subject || "").toLowerCase().includes(t) ||
      (m.description || "").toLowerCase().includes(t)
    );
  }

  const cacheNote = cachedAt ? `<p class="text-xs text-amber-700 sm:col-span-2 mb-1">Showing materials saved ${cacheAgeLabel(cachedAt)} — opening a file still needs a connection.</p>` : "";

  list.innerHTML = cacheNote + (rows.map((m) => `
    <a href="${materialFileUrl(m)}" target="_blank" rel="noopener" class="lift border border-ink/10 rounded-xl p-4 block hover:border-forest-600">
      <div class="flex items-center justify-between mb-1">
        <span class="pill pill-green">${escapeHtml(m.subject || "General")}</span>
        <span class="text-xs text-ink/40">${escapeHtml(m.class_name || "All classes")}</span>
      </div>
      <p class="font-display font-semibold mt-1">${escapeHtml(m.title)}</p>
      ${m.description ? `<p class="text-sm text-ink/60 mt-1 line-clamp-2">${escapeHtml(m.description)}</p>` : ""}
      <p class="text-xs text-forest-700 font-medium mt-2">Open →</p>
    </a>
  `).join("") || `<p class="text-sm text-ink/40 sm:col-span-2">${searchTerm ? "No school materials match your search." : "No school materials uploaded yet."}</p>`);
}

/** Free educational-books search via the Google Books API — no key
 * required for public searches (just a lower daily quota), and it
 * reliably supports CORS for client-side fetch() calls. Each result
 * also carries a Google Books volume id so it can be opened with the
 * Embedded Viewer instead of leaving the site. Paginated with
 * startIndex so the caller can keep asking for the next page as the
 * student scrolls. https://developers.google.com/books/docs/v1/using */
async function fetchGoogleBooksPage(query, startIndex) {
  const keyParam = GOOGLE_BOOKS_API_KEY ? `&key=${GOOGLE_BOOKS_API_KEY}` : "";
  const url = `https://www.googleapis.com/books/v1/volumes?q=${encodeURIComponent(query)}&startIndex=${startIndex}&maxResults=${LIBRARY_PAGE_SIZE}&printType=books${keyParam}`;

  const retryableStatuses = new Set([429, 500, 502, 503, 504]);
  let res = await fetch(url);
  let attempt = 0;
  while (retryableStatuses.has(res.status) && attempt < 2) {
    attempt++;
    // Backs off a bit longer each retry (1.2s, then 2.4s) — covers both
    // a bursty rate limit (429) and Google's backend having a brief
    // hiccup (5xx), without making students wait too long.
    await new Promise((r) => setTimeout(r, 1200 * attempt));
    res = await fetch(url);
  }
  if (!res.ok) throw new Error(`Google Books returned ${res.status}`);
  const data = await res.json();
  const items = data.items || [];
  const totalItems = data.totalItems || 0;

  const books = items.map((b) => {
    const info = b.volumeInfo || {};
    const rawCover = info.imageLinks?.thumbnail || info.imageLinks?.smallThumbnail || "";
    // Google sometimes returns http:// cover URLs, which get silently
    // blocked as mixed content on an https:// site — force https.
    const cover = rawCover ? rawCover.replace(/^http:\/\//, "https://") : null;
    const author = (info.authors || []).slice(0, 2).join(", ") || "Unknown author";
    const link = info.infoLink || info.previewLink || `https://books.google.com/books?id=${b.id}`;
    const year = info.publishedDate ? info.publishedDate.slice(0, 4) : "";
    return {
      source: "Google Books",
      sourcePill: "pill-gray",
      title: info.title || "Untitled",
      author, year, cover, link,
      readerType: "google",
      googleVolumeId: b.id,
    };
  });

  return { books, hasMore: startIndex + items.length < totalItems && items.length > 0 };
}

/** Educational books via the Open Library Search API — a free,
 * keyless catalog of 40M+ books maintained by the Internet Archive.
 * When a result has a scanned full text on archive.org (its "ia" id),
 * that text can be read right inside the reader modal below instead
 * of sending the student to another site. Paginated with `page` so
 * the caller can keep asking for more as the student scrolls.
 * https://openlibrary.org/dev/docs/api/search */
async function fetchOpenLibraryPage(query, page) {
  const fields = "key,title,author_name,first_publish_year,cover_i,ia";
  const url = `https://openlibrary.org/search.json?q=${encodeURIComponent(query)}&limit=${LIBRARY_PAGE_SIZE}&page=${page}&fields=${fields}`;

  const res = await fetch(url);
  if (!res.ok) throw new Error(`Open Library returned ${res.status}`);
  const data = await res.json();
  const docs = data.docs || [];
  const numFound = data.numFound || 0;

  const books = docs.map((d) => {
    const author = (d.author_name || []).slice(0, 2).join(", ") || "Unknown author";
    const iaId = Array.isArray(d.ia) && d.ia.length ? d.ia[0] : null;
    return {
      source: "Open Library",
      sourcePill: "pill-purple",
      title: d.title || "Untitled",
      author,
      year: d.first_publish_year || "",
      cover: d.cover_i ? `https://covers.openlibrary.org/b/id/${d.cover_i}-M.jpg` : null,
      link: d.key ? `https://openlibrary.org${d.key}` : "https://openlibrary.org",
      readerType: iaId ? "archive" : "external",
      iaId,
    };
  });

  return { books, hasMore: page * LIBRARY_PAGE_SIZE < numFound && docs.length > 0 };
}

/** Starts a fresh digital-library search: resets pagination, shows a
 * skeleton grid, and loads the first page from both sources. Repeat
 * searches this session resume from the cached, already-loaded pages
 * instead of re-fetching from the start. */
async function searchDigitalLibrary(query) {
  const list = document.getElementById("lib-digital-list");
  const cacheKey = query.toLowerCase().trim();

  document.getElementById("lib-digital-end").classList.add("hidden");

  if (DIGITAL_LIBRARY_CACHE.has(cacheKey)) {
    LIBRARY_SESSION = DIGITAL_LIBRARY_CACHE.get(cacheKey);
    LIBRARY_BOOK_MAP.clear();
    renderDigitalLibraryFull();
    return;
  }

  list.innerHTML = Array.from({ length: 6 }).map(() => `
    <div class="book-skeleton">
      <div class="skeleton sk-cover"></div>
      <div class="flex-1">
        <div class="skeleton sk-line w-1/3"></div>
        <div class="skeleton sk-line w-full"></div>
        <div class="skeleton sk-line w-2/3"></div>
      </div>
    </div>
  `).join("");
  document.getElementById("lib-digital-count").textContent = "";

  LIBRARY_SESSION = {
    query: cacheKey,
    results: [],
    googleStart: 0,
    olPage: 1,
    hasMoreGoogle: true,
    hasMoreOpenLibrary: true,
    loadingMore: false,
  };
  LIBRARY_BOOK_MAP.clear();

  await loadMoreDigitalLibrary({ isFirstLoad: true });
  DIGITAL_LIBRARY_CACHE.set(cacheKey, LIBRARY_SESSION);
}

/** Fetches the next page from whichever source(s) still have more
 * results, appends them to the grid, and updates the pagination
 * cursors. Called on first load and again every time the scroll
 * sentinel comes into view. */
async function loadMoreDigitalLibrary({ isFirstLoad = false } = {}) {
  const session = LIBRARY_SESSION;
  if (!session || session.loadingMore) return;
  if (!session.hasMoreGoogle && !session.hasMoreOpenLibrary) return;

  const list = document.getElementById("lib-digital-list");
  const searchBtn = document.getElementById("lib-search-btn");
  const loadMoreEl = document.getElementById("lib-digital-loadmore");

  session.loadingMore = true;
  if (isFirstLoad) searchBtn.classList.add("lib-searching");
  else { loadMoreEl.classList.remove("hidden"); loadMoreEl.classList.add("flex"); }

  const [googleRes, olRes] = await Promise.all([
    session.hasMoreGoogle
      ? fetchGoogleBooksPage(session.query, session.googleStart).catch((err) => ({ error: err }))
      : Promise.resolve({ books: [], hasMore: false }),
    session.hasMoreOpenLibrary
      ? fetchOpenLibraryPage(session.query, session.olPage).catch((err) => ({ error: err }))
      : Promise.resolve({ books: [], hasMore: false }),
  ]);

  if (googleRes.error) { session.hasMoreGoogle = false; console.error("Google Books search failed:", googleRes.error); }
  else { session.hasMoreGoogle = googleRes.hasMore; session.googleStart += LIBRARY_PAGE_SIZE; }

  if (olRes.error) { session.hasMoreOpenLibrary = false; console.error("Open Library search failed:", olRes.error); }
  else { session.hasMoreOpenLibrary = olRes.hasMore; session.olPage += 1; }

  session.loadingMore = false;
  if (isFirstLoad) searchBtn.classList.remove("lib-searching");
  loadMoreEl.classList.remove("flex");
  loadMoreEl.classList.add("hidden");

  if (googleRes.error && olRes.error) {
    if (isFirstLoad) list.innerHTML = `<p class="text-sm text-red-600 sm:col-span-2">Couldn't reach the digital library right now. Try again in a moment.</p>`;
    return;
  }

  // Interleave so the grid mixes sources instead of showing all of one
  // provider's results before the other's.
  const googleBooks = googleRes.books || [];
  const olBooks = olRes.books || [];
  const merged = [];
  const max = Math.max(googleBooks.length, olBooks.length);
  for (let i = 0; i < max; i++) {
    if (googleBooks[i]) merged.push(googleBooks[i]);
    if (olBooks[i]) merged.push(olBooks[i]);
  }

  const startIndex = session.results.length;
  session.results.push(...merged);

  if (isFirstLoad && !session.results.length) {
    list.innerHTML = `<p class="text-sm text-ink/40 sm:col-span-2">No results for "${escapeHtml(session.query)}".</p>`;
  } else {
    if (isFirstLoad) list.innerHTML = "";
    appendBooksToGrid(merged, startIndex);
  }

  document.getElementById("lib-digital-count").textContent =
    `${session.results.length} result${session.results.length === 1 ? "" : "s"}`;
  document.getElementById("lib-digital-end").classList.toggle(
    "hidden",
    !(session.results.length && !session.hasMoreGoogle && !session.hasMoreOpenLibrary)
  );
}

/** Builds a book card. Cards are buttons (not links) — clicking one
 * opens the in-site reader modal instead of navigating away. */
function bookCardHtml(b, key, i) {
  return `
    <button type="button" data-book-key="${key}" class="lift book-card stagger-item border border-ink/10 rounded-xl p-4 flex gap-3 text-left w-full bg-white" style="--i:${i % 8}">
      <div class="book-cover-wrap w-14 h-20 shrink-0">
        ${b.cover
          ? `<img src="${b.cover}" alt="" class="book-cover w-14 h-20 object-cover rounded-md border border-ink/10" loading="lazy" onerror="this.closest('.book-cover-wrap').innerHTML='<div class=&quot;w-14 h-20 rounded-md bg-mint-100 grid place-items-center text-forest-700 text-xs font-semibold&quot;>No cover</div>'" />`
          : `<div class="w-14 h-20 rounded-md bg-mint-100 grid place-items-center text-forest-700 text-xs font-semibold">No cover</div>`}
      </div>
      <div class="min-w-0">
        <span class="pill ${b.sourcePill}">${escapeHtml(b.source)}</span>
        <p class="font-display font-semibold mt-1 truncate">${escapeHtml(b.title)}</p>
        <p class="text-sm text-ink/60">${escapeHtml(b.author)}${b.year ? " · " + escapeHtml(String(b.year)) : ""}</p>
        <p class="text-xs text-forest-700 font-medium mt-2">${b.readerType === "external" ? "Details →" : "Read now →"}</p>
      </div>
    </button>
  `;
}

/** Appends newly-fetched books to the end of the grid (used by
 * infinite scroll) without touching what's already rendered. */
function appendBooksToGrid(books, startIndex) {
  const list = document.getElementById("lib-digital-list");
  const html = books.map((b, i) => {
    const key = `b${startIndex + i}`;
    LIBRARY_BOOK_MAP.set(key, b);
    return bookCardHtml(b, key, startIndex + i);
  }).join("");
  list.insertAdjacentHTML("beforeend", html);
}

/** Re-renders the entire grid from LIBRARY_SESSION.results — used
 * when restoring a cached search from earlier this session. */
function renderDigitalLibraryFull() {
  const list = document.getElementById("lib-digital-list");
  const session = LIBRARY_SESSION;
  if (!session.results.length) {
    list.innerHTML = `<p class="text-sm text-ink/40 sm:col-span-2">No results for "${escapeHtml(session.query)}".</p>`;
  } else {
    list.innerHTML = session.results.map((b, i) => {
      const key = `b${i}`;
      LIBRARY_BOOK_MAP.set(key, b);
      return bookCardHtml(b, key, i);
    }).join("");
  }
  document.getElementById("lib-digital-count").textContent =
    session.results.length ? `${session.results.length} result${session.results.length === 1 ? "" : "s"}` : "";
  document.getElementById("lib-digital-end").classList.toggle(
    "hidden",
    !(session.results.length && !session.hasMoreGoogle && !session.hasMoreOpenLibrary)
  );
}

document.getElementById("lib-digital-list").addEventListener("click", (e) => {
  const card = e.target.closest("[data-book-key]");
  if (!card) return;
  const book = LIBRARY_BOOK_MAP.get(card.dataset.bookKey);
  if (book) openBookReader(book);
});

// Infinite scroll: fetch the next page once the sentinel below the
// grid comes near the viewport. Works whether the whole page scrolls
// or the tab content scrolls — root: null tracks the viewport.
const libraryScrollObserver = new IntersectionObserver((entries) => {
  if (entries[0].isIntersecting) loadMoreDigitalLibrary({ isFirstLoad: false });
}, { rootMargin: "600px" });
libraryScrollObserver.observe(document.getElementById("lib-digital-sentinel"));


/* ---------- In-site book reader ---------- */

let GOOGLE_VIEWER_SCRIPT_LOADING = null; // Promise, shared across calls so the script tag is only injected once

function loadGoogleBooksScript() {
  if (window.google?.books) return Promise.resolve();
  if (GOOGLE_VIEWER_SCRIPT_LOADING) return GOOGLE_VIEWER_SCRIPT_LOADING;
  GOOGLE_VIEWER_SCRIPT_LOADING = new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://www.google.com/books/jsapi.js";
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Google Books viewer script failed to load"));
    document.body.appendChild(script);
  });
  return GOOGLE_VIEWER_SCRIPT_LOADING;
}

/** Renders the Google Books Embedded Viewer (a preview, not always
 * the full book) directly inside our own reader modal — the official
 * embed API, so nothing leaves Chuvera. */
async function renderGoogleViewer(volumeId, bodyEl) {
  try {
    await loadGoogleBooksScript();
    google.books.load();
    google.books.setOnLoadCallback(() => {
      if (!document.body.contains(bodyEl)) return; // modal was closed before this fired
      bodyEl.innerHTML = `<div id="google-viewer-canvas" class="w-full h-full"></div>`;
      const viewer = new google.books.DefaultViewer(document.getElementById("google-viewer-canvas"));
      viewer.load(
        volumeId,
        () => { bodyEl.innerHTML = readerFallbackHtml("Google Books", `https://books.google.com/books?id=${volumeId}`, "No preview is available for this book."); }
      );
    });
  } catch (err) {
    console.error(err);
    bodyEl.innerHTML = readerFallbackHtml("Google Books", `https://books.google.com/books?id=${volumeId}`, "Couldn't load the preview right now.");
  }
}

function readerFallbackHtml(sourceName, link, message) {
  return `
    <div class="h-full grid place-items-center text-center p-6">
      <div>
        <p class="text-sm text-ink/60 mb-3">${escapeHtml(message)}</p>
        <a href="${link}" target="_blank" rel="noopener" class="text-forest-700 font-semibold text-sm">Open on ${escapeHtml(sourceName)} →</a>
      </div>
    </div>`;
}

function openBookReader(book) {
  const modal = document.getElementById("book-reader-modal");
  const body = document.getElementById("reader-body");

  document.getElementById("reader-title").textContent = book.title;
  document.getElementById("reader-meta").textContent = `${book.author}${book.year ? " · " + book.year : ""} · ${book.source}`;

  modal.classList.remove("hidden");
  modal.classList.add("flex");
  document.body.style.overflow = "hidden";

  if (book.readerType === "archive" && book.iaId) {
    body.innerHTML = `
      <div class="absolute inset-0 grid place-items-center"><div class="reader-loading-spin"></div></div>
      <iframe src="https://archive.org/embed/${encodeURIComponent(book.iaId)}" title="${escapeHtml(book.title)}" class="w-full h-full border-0 relative" allowfullscreen onload="this.previousElementSibling.remove()"></iframe>
    `;
  } else if (book.readerType === "google" && book.googleVolumeId) {
    body.innerHTML = `<div class="absolute inset-0 grid place-items-center"><div class="reader-loading-spin"></div></div>`;
    renderGoogleViewer(book.googleVolumeId, body);
  } else {
    body.innerHTML = readerFallbackHtml(book.source, book.link, `A reader isn't available inside Chuvera for this one — it opens on ${book.source} instead.`);
  }
}

function closeBookReader() {
  const modal = document.getElementById("book-reader-modal");
  modal.classList.add("hidden");
  modal.classList.remove("flex");
  document.getElementById("reader-body").innerHTML = "";
  document.body.style.overflow = "";
}

document.getElementById("reader-close").addEventListener("click", closeBookReader);
document.getElementById("book-reader-modal").addEventListener("click", (e) => {
  if (e.target.id === "book-reader-modal") closeBookReader();
});
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && !document.getElementById("book-reader-modal").classList.contains("hidden")) closeBookReader();
});

function runLibrarySearch() {
  const q = document.getElementById("lib-search-input").value.trim();
  if (LIBRARY_SCOPE !== "digital") renderSchoolMaterials(q);
  if (LIBRARY_SCOPE !== "school") searchDigitalLibrary(q || "education");
}

document.getElementById("lib-search-btn").addEventListener("click", runLibrarySearch);
document.getElementById("lib-search-input").addEventListener("keydown", (e) => {
  if (e.key === "Enter") {
    e.preventDefault();
    runLibrarySearch();
  }
});
document.getElementById("lib-search-input").addEventListener("input", debounce(() => {
  if (LIBRARY_SCOPE !== "digital") renderSchoolMaterials(document.getElementById("lib-search-input").value.trim());
}, 300));

/** Gentle 3D tilt on the ID badge as the pointer moves over it — a
 * small tactile touch that makes the "physical card" feel handled. */
function enableBadgeTilt() {
  const badge = document.querySelector("#tab-overview .id-badge");
  if (!badge || window.matchMedia("(prefers-reduced-motion: reduce)").matches || !window.matchMedia("(hover: hover)").matches) return;
  badge.addEventListener("mousemove", (e) => {
    const rect = badge.getBoundingClientRect();
    const x = (e.clientX - rect.left) / rect.width - 0.5;
    const y = (e.clientY - rect.top) / rect.height - 0.5;
    badge.style.transform = `perspective(800px) rotateX(${(-y * 8).toFixed(2)}deg) rotateY(${(x * 8).toFixed(2)}deg)`;
  });
  badge.addEventListener("mouseleave", () => {
    badge.style.transform = "perspective(800px) rotateX(0deg) rotateY(0deg)";
  });
}

(async function init() {
  const session = await requireSession("student");
  if (!session) return;
  // Merge the Appwrite user id onto the profile so downstream code
  // (loadScores, message filters) can use PROFILE.$id as the
  // student's identity — the profile document's own $id is already
  // the same value (see functions/create-account), but this keeps
  // the field name explicit at call sites.
  PROFILE = { ...session.profile, $id: session.profile.$id };
  renderProfile(PROFILE);
  const cur = currentTermInfo();
  document.getElementById("term-select").value = cur.term;
  if (!document.getElementById("session-input").value) document.getElementById("session-input").value = cur.session;
  initTabRouter("overview");
  enableBadgeTilt();
  await Promise.all([loadScores(), loadMessages(), typeof loadStudentFees === "function" ? loadStudentFees() : null]);

  // Live updates: if an admin edits this student's class, arm,
  // department, or subjects (or a class-wide edit cascades a subject
  // onto them) while this dashboard is open, reflect it immediately
  // instead of waiting for the next login/refresh.
  subscribeToDocument(POCKETBASE_CONFIG.collections.students, PROFILE.$id, (event) => {
    if (event.events.some((e) => e.endsWith(".delete"))) {
      toast("Your account was removed by the school.", "error");
      setTimeout(() => logout("index.html"), 1500);
      return;
    }
    PROFILE = { ...PROFILE, ...event.payload };
    renderProfile(PROFILE);
    const activeMessagesTab = !document.getElementById("tab-messages").classList.contains("hidden");
    if (activeMessagesTab) loadMessages(); // class-scoped messages depend on class_name
    toast("Your class/subject info was just updated.", "info");
  });

  // Live notifier: a new school/class/personal message shows up as an
  // unread badge (and a toast, if it's actually addressed to this
  // student) without needing a manual refresh.
  subscribeToCollection(POCKETBASE_CONFIG.collections.messages, (event) => {
    if (!event.action || !event.action.startsWith("create")) return;
    const m = normalizeRecord(event.record);
    const relevant =
      m.scope === "school" ||
      (m.scope === "class" && m.target === (PROFILE.class_name || "")) ||
      (m.scope === "student" && m.target === PROFILE.school_id);
    if (!relevant) return;

    const activeMessagesTab = !document.getElementById("tab-messages").classList.contains("hidden");
    if (activeMessagesTab) {
      loadMessages();
    } else {
      MESSAGES_CACHE = [m, ...MESSAGES_CACHE];
      updateUnreadUI(MESSAGES_CACHE);
    }
    toast("New message from " + (m.from_name || "your school") + ".", "info");
  });
})();