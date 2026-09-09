/* ============================================================
   SHARED UTILITIES
   Loaded on every page, after pocketbase-config.js
   ============================================================ */

/** Toast notification (top-right), Tailwind-styled, no dependency. */
function toast(message, type = "success") {
  const colors = {
    success: "bg-forest-700 text-white",
    error: "bg-red-600 text-white",
    info: "bg-ink text-white",
  };
  const el = document.createElement("div");
  el.className = `fixed top-5 right-5 z-[999] px-4 py-3 rounded-xl shadow-lg text-sm font-medium ${colors[type] || colors.info} transition-all duration-300 translate-y-[-10px] opacity-0`;
  el.textContent = message;
  document.body.appendChild(el);
  requestAnimationFrame(() => {
    el.classList.remove("translate-y-[-10px]", "opacity-0");
  });
  setTimeout(() => {
    el.classList.add("opacity-0");
    setTimeout(() => el.remove(), 300);
  }, 3200);
}

/**
 * Redirect to the correct login page if there's no active session,
 * or if the session doesn't belong to the expected role.
 *
 * In the PocketBase version, "admin" / "student" / "staff" are each
 * their own auth collection, so the logged-in record already IS the
 * profile — there's no separate profile lookup by a shared user ID
 * the way Appwrite needed. We still call databases.getDocument()
 * (which does a real getOne() against that collection) purely as
 * the "does this session actually belong to this role" check: if
 * you're authenticated as a student and this page expects "staff",
 * the ID won't exist in the staff collection and this 404s, which
 * correctly bounces you to login.
 *
 * Returns { user, profile } on success (profile === user here, kept
 * as two keys only so call sites written for the Appwrite version
 * don't need touching).
 */
async function requireSession(expectedLabel) {
  const loginPage = expectedLabel === "admin" ? "admin-auth.html" : "auth.html";
  const sessionCacheKey = `session_${expectedLabel}`;

  let user;
  try {
    user = await account.get();
  } catch (err) {
    if (isNetworkError(err)) {
      const cached = cacheGet(sessionCacheKey);
      if (cached) {
        showOfflineBanner(true);
        return cached.data;
      }
    }
    window.location.href = loginPage;
    return null;
  }

  const collectionId =
    expectedLabel === "admin"
      ? POCKETBASE_CONFIG.collections.admins
      : expectedLabel === "student"
        ? POCKETBASE_CONFIG.collections.students
        : POCKETBASE_CONFIG.collections.staff;

  try {
    const profile = await databases.getDocument(POCKETBASE_CONFIG.url, collectionId, user.$id);
    const session = { user, profile };
    cacheSet(sessionCacheKey, session);
    return session;
  } catch (err) {
    if (isNetworkError(err)) {
      const cached = cacheGet(sessionCacheKey);
      if (cached) {
        showOfflineBanner(true);
        return cached.data;
      }
    }
    window.location.href = loginPage;
    return null;
  }
}

async function logout(redirectTo = "index.html") {
  try {
    await account.deleteSession("current");
  } catch (err) {
    console.error(err);
  } finally {
    window.location.href = redirectTo;
  }
}

/** Simple grade calculator — schools can tweak the bands + weighting. */
function computeGrade(total) {
  if (total >= 75) return "A1";
  if (total >= 70) return "B2";
  if (total >= 65) return "B3";
  if (total >= 60) return "C4";
  if (total >= 55) return "C5";
  if (total >= 50) return "C6";
  if (total >= 45) return "D7";
  if (total >= 40) return "E8";
  return "F9";
}

function initials(name) {
  return name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((n) => n[0].toUpperCase())
    .join("");
}

const AVATAR_COLORS = ["#c0392b", "#2b5646", "#1f5f8b", "#7d3c98", "#b9770e", "#117864", "#943126", "#1a5276"];
/** Deterministic pick from AVATAR_COLORS so the same person always
 * gets the same fallback badge color across renders. */
function avatarColor(seed) {
  let hash = 0;
  for (let i = 0; i < seed.length; i++) hash = seed.charCodeAt(i) + ((hash << 5) - hash);
  return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
}

/** Renders a student/staff avatar: their uploaded photo if they have
 * one, otherwise a colored initials badge in the same spirit — used
 * in both list rows and the edit modal header. Photos get a bold
 * white ring + shadow so they read as bigger, deliberate elements
 * rather than flat thumbnails, and are clickable to open a full-size
 * lightbox (see openPhotoLightbox below) via delegated data-photo-view
 * attributes, so this works even after the row is re-rendered. */
function avatarHtml(record, { size = 48, rounded = "rounded-xl", clickable = true } = {}) {
  const style = `width:${size}px;height:${size}px;font-size:${Math.round(size * 0.36)}px`;
  const ringStyle = "border:2.5px solid #ffffff;box-shadow:0 3px 10px rgba(15,30,25,0.28);";
  const thumbUrl = record.photo ? pb.files.getURL(record, record.photo, { thumb: "300x300" }) : "";
  const fullUrl = record.photo ? pb.files.getURL(record, record.photo) : "";
  const name = record.full_name || "";
  if (thumbUrl) {
    const clickAttrs = clickable
      ? ` data-photo-view="${escapeHtml(fullUrl)}" data-photo-name="${escapeHtml(name)}" role="button" tabindex="0" aria-label="View full-size photo of ${escapeHtml(name)}"`
      : "";
    return `<img src="${thumbUrl}" alt="${escapeHtml(name)}" class="${rounded} object-cover shrink-0 ${clickable ? "avatar-clickable" : ""}" style="${style};${ringStyle}"${clickAttrs} />`;
  }
  return `<div class="${rounded} grid place-items-center font-display font-bold text-white shrink-0" style="${style};${ringStyle}background:${avatarColor(record.$id || name || "?")}">${escapeHtml(initials(name || "?"))}</div>`;
}

/** Shared full-size photo lightbox: one modal per page (markup lives
 * near the other modals in admin.html / student.html / staff.html),
 * driven by delegated clicks on any element carrying data-photo-view
 * (avatarHtml sets these automatically). The dialog itself scrolls
 * (max-h + overflow-y-auto) so it never gets clipped on small screens. */
function openPhotoLightbox(url, name) {
  const modal = document.getElementById("photo-lightbox");
  if (!modal || !url) return;
  const img = document.getElementById("photo-lightbox-img");
  const label = document.getElementById("photo-lightbox-name");
  img.src = url;
  img.alt = name || "Photo";
  if (label) label.textContent = name || "";
  modal.classList.remove("hidden");
  modal.classList.add("flex");
}

function closePhotoLightbox() {
  const modal = document.getElementById("photo-lightbox");
  if (!modal) return;
  modal.classList.add("hidden");
  modal.classList.remove("flex");
  const img = document.getElementById("photo-lightbox-img");
  if (img) img.src = "";
}

document.addEventListener("click", (e) => {
  const trigger = e.target.closest("[data-photo-view]");
  if (trigger) {
    openPhotoLightbox(trigger.dataset.photoView, trigger.dataset.photoName || "");
    return;
  }
  if (e.target.id === "photo-lightbox" || e.target.closest("[data-photo-lightbox-close]")) {
    closePhotoLightbox();
  }
});
document.addEventListener("keydown", (e) => {
  const trigger = e.target.closest && e.target.closest("[data-photo-view]");
  if (trigger && (e.key === "Enter" || e.key === " ")) {
    e.preventDefault();
    openPhotoLightbox(trigger.dataset.photoView, trigger.dataset.photoName || "");
  }
  if (e.key === "Escape") closePhotoLightbox();
});

/** Wires a file input + preview box pair so picking an image shows an
 * instant local preview (used by both Add Student and Add Staff). */
function wirePhotoPreview(inputId, previewId) {
  const input = document.getElementById(inputId);
  const preview = document.getElementById(previewId);
  if (!input || !preview) return;
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    if (!file) {
      preview.textContent = "No photo";
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      preview.innerHTML = `<img src="${reader.result}" class="w-full h-full object-cover" alt="Preview" />`;
    };
    reader.readAsDataURL(file);
  });
}
wirePhotoPreview("s-photo", "s-photo-preview");
wirePhotoPreview("st-photo", "st-photo-preview");

/** True if an error looks like a rate limit / abuse-protection hit
 * (either from PocketBase itself, or from our own client-side
 * cooldown in createAccount() below). */
function isRateLimitError(error) {
  return Boolean(error && error.code === 429);
}

/** PocketBase's ClientResponseError carries the real reason on
 * err.response — either per-field validation messages (err.response.data,
 * e.g. { class_name: { message: "Cannot be blank." } }) or, when a
 * create/update/delete API rule blocks the request, just a generic
 * top-level message with an empty data object. This pulls out
 * whichever is actually useful instead of the generic
 * "Failed to create record." every ClientResponseError shows by
 * default, so the toast tells you what to actually fix. */
function pbErrorDetail(err) {
  const data = err?.response?.data || err?.data?.data || {};
  const fieldMsgs = Object.entries(data)
    .map(([field, info]) => `${field}: ${info?.message || info}`)
    .filter(Boolean);
  if (fieldMsgs.length) return fieldMsgs.join("; ");
  // No field-level detail — most often means an API rule (createRule/
  // updateRule/deleteRule) rejected the request rather than the data
  // itself being invalid, since PocketBase reports rule failures on
  // create the same way it reports validation failures: a generic 400.
  const base = err?.response?.message || err?.message || "";
  return base ? `${base} (if no field looks wrong, this is likely a permissions/API rule issue — check you're still signed in)` : "";
}

/* ============================================================
   Account creation/deletion — shared by admin.js (students +
   staff) and staff.js (students only; the custom route itself
   enforces that restriction server-side, see pb_hooks/main.pb.js).

   This can't be done straight from the browser: it needs to (1)
   create the PocketBase auth record in the students/staff
   collection with a generated unique school ID, and (2), for
   deletion, actually revoke the login rather than just editing
   profile fields. Both need "check every existing school_id" /
   "act on someone else's account" privileges the caller's own
   session shouldn't hold — so both go through a custom PocketBase
   route (pb_hooks/main.pb.js) that runs with superuser access,
   the same role Appwrite's create-account Function played.
   ============================================================ */

let authAccountCreationInProgress = false;
let authAccountCreationCooldownUntil = Number(localStorage.getItem("authAccountCreationCooldownUntil")) || 0;

function getAuthAccountCreationCooldownUntil() {
  const stored = Number(localStorage.getItem("authAccountCreationCooldownUntil")) || 0;
  authAccountCreationCooldownUntil = Math.max(authAccountCreationCooldownUntil, stored);
  return authAccountCreationCooldownUntil;
}

function setAuthAccountCreationCooldownUntil(timestamp) {
  authAccountCreationCooldownUntil = timestamp;
  localStorage.setItem("authAccountCreationCooldownUntil", String(timestamp));
}

function getAuthAccountCreationCooldownMs() {
  const until = getAuthAccountCreationCooldownUntil();
  return Math.max(0, until - Date.now());
}

function formatSeconds(ms) {
  return Math.ceil(ms / 1000);
}

/** Backfills a qr_secret for accounts created before QR login
 * existed. Returns { qrSecret }. Safe to call on a record that
 * already has one — the server just hands the existing value back. */
async function ensureQrSecret(role, recordId) {
  let result;
  try {
    result = await pb.send("/api/custom/ensure-qr", {
      method: "POST",
      body: { role, recordId },
    });
  } catch (err) {
    throw new Error(err?.response?.error || err?.data?.error || err?.message || "Couldn't generate a QR code for this account.");
  }
  if (result?.error) throw new Error(result.error);
  return result;
}

/** Create a new student/staff login account via the custom
 * create-account route. Returns { schoolId, userId }. */
async function createAccount(role, payload) {
  const cooldownMs = getAuthAccountCreationCooldownMs();
  if (cooldownMs > 0) {
    const err = new Error(`Rate limit active. Wait ${formatSeconds(cooldownMs)} seconds before creating another account.`);
    err.code = 429;
    throw err;
  }
  if (authAccountCreationInProgress) {
    throw new Error("Another account creation is already in progress. Wait for it to finish.");
  }

  authAccountCreationInProgress = true;
  try {
    let result;
    try {
      result = await pb.send("/api/custom/create-account", {
        method: "POST",
        body: { action: "create", role, ...payload },
      });
    } catch (err) {
      console.error("create-account raw error:", err); // full detail, always logged
      const detail = err?.response?.error || err?.data?.message || err?.message || "Account creation failed.";
      const e = new Error(detail);
      if (err?.status === 429) e.code = 429;
      throw e;
    }

    if (result?.error) {
      throw new Error(result.error);
    }

    return result; // { schoolId, userId }
  } finally {
    authAccountCreationInProgress = false;
  }
}

/** Fully deletes a student/staff account via the custom
 * delete-account route: profile record AND the underlying login,
 * so the school ID + name stop working as credentials entirely.
 * Only admins can do this (enforced server-side). */
async function deleteAccount(role, userId) {
  let result;
  try {
    result = await pb.send("/api/custom/delete-account", {
      method: "POST",
      body: { action: "delete", role, userId },
    });
  } catch (err) {
    throw new Error(err?.response?.error || err?.message || "Account deletion failed.");
  }

  if (result?.error) {
    throw new Error(result.error);
  }

  return result;
}

/* ============================================================
   CSV bulk-upload helpers — shared by the "Bulk upload via CSV"
   controls on the Classes/Students/Staff tabs (admin.js, and the
   Students tab in staff.js) and the CBT question-CSV importer
   (admin.js + staff.js). Everything here is plain client-side
   parsing; each caller still goes through the normal
   createAccount()/createDocument() calls (and their existing
   validation/permission rules) row by row, so bulk upload can
   never do anything a manual entry couldn't already do.
   ============================================================ */

/** Minimal CSV parser: handles quoted fields (with "" for a literal
 * quote, and commas/newlines inside quotes), both \n and \r\n line
 * endings, a leading BOM (Excel likes to add one), and blank lines.
 * Returns an array of row objects keyed by the header row, with each
 * header lowercased and spaces turned into underscores — so a
 * template column "Full Name" and a user's "full name" or
 * "full_name" all land on the same key. */
function parseCsvFile(text) {
  const rows = [];
  let row = [];
  let field = "";
  let inQuotes = false;
  const clean = String(text || "").replace(/^\uFEFF/, "");
  const pushField = () => { row.push(field); field = ""; };
  const pushRow = () => { rows.push(row); row = []; };

  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (inQuotes) {
      if (c === '"') {
        if (clean[i + 1] === '"') { field += '"'; i++; }
        else inQuotes = false;
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ",") {
      pushField();
    } else if (c === "\n") {
      pushField();
      pushRow();
    } else if (c === "\r") {
      // ignore — the matching \n (if any) handles the row break
    } else {
      field += c;
    }
  }
  if (field.length || row.length) { pushField(); pushRow(); }

  const nonEmpty = rows.filter((r) => r.some((v) => v.trim() !== ""));
  if (nonEmpty.length < 2) return [];

  const headers = nonEmpty[0].map((h) => h.trim().toLowerCase().replace(/\s+/g, "_"));
  return nonEmpty.slice(1).map((r) => {
    const obj = {};
    headers.forEach((h, idx) => { obj[h] = (r[idx] ?? "").trim(); });
    return obj;
  });
}

/** Splits a semicolon-separated CSV cell into a trimmed, non-empty
 * list — e.g. "A; B ;C" -> ["A","B","C"]. Templates use semicolons
 * (not commas) for multi-value columns like arms/subjects/classes so
 * a cell never needs quoting just because it holds a list. */
function splitSemicolonList(value) {
  return String(value || "").split(";").map((s) => s.trim()).filter(Boolean);
}

/** Triggers a browser download of a small CSV file — used for the
 * "Download template" links next to each bulk-upload control, so
 * whoever's filling it in (in Excel, Google Sheets, etc.) starts from
 * the exact column names the importer expects. */
function downloadCsvTemplate(filename, headers, sampleRows = []) {
  const escapeCsv = (v) => {
    const s = String(v ?? "");
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.join(","), ...sampleRows.map((r) => r.map(escapeCsv).join(","))];
  const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/** Reads a File (from a <input type="file">) as text via a Promise,
 * so callers can just `await` it instead of juggling FileReader
 * callbacks. */
function readFileAsText(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ""));
    reader.onerror = () => reject(reader.error || new Error("Couldn't read the file."));
    reader.readAsText(file);
  });
}

/** Sequentially creates several student/staff accounts from parsed
 * CSV rows. Runs one at a time with a short pause between each call
 * (createAccount() already refuses to run two at once, and the
 * underlying route is rate-limited) — a fast Promise.all() loop here
 * would just fail most of the rows. buildPayload(row) must return the
 * payload createAccount() expects, or throw an Error with a
 * human-readable message to mark that one row invalid without
 * stopping the rest of the batch. onProgress(done, total) fires after
 * every row so the caller can update a progress indicator. Returns
 * one result per row: { rowNumber, name, status: "ok"|"error",
 * schoolId?, error? } — rowNumber matches the spreadsheet's own
 * row numbers (header is row 1, so data starts at row 2). */
async function bulkCreateAccounts(role, rows, buildPayload, onProgress) {
  const results = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    const rowNumber = i + 2;
    const fallbackName = row.full_name || row.fullname || row.name || "";
    try {
      const payload = buildPayload(row);
      const { schoolId } = await createAccount(role, payload);
      results.push({ rowNumber, name: payload.fullName, schoolId, status: "ok" });
    } catch (err) {
      results.push({ rowNumber, name: fallbackName, status: "error", error: err.message || String(err) });
    }
    onProgress?.(i + 1, rows.length);
    if (i < rows.length - 1) await new Promise((r) => setTimeout(r, 500));
  }
  return results;
}

/** Renders the row-by-row outcome of a bulk CSV import (accounts or
 * plain documents) into a results panel, plus a one-line summary.
 * Shared by the classes/students/staff bulk uploaders. */
function renderBulkResultsHtml(results) {
  const ok = results.filter((r) => r.status === "ok").length;
  const failed = results.length - ok;
  const summary = `<p class="text-xs font-semibold ${failed ? "text-amber-700" : "text-forest-700"} mb-1.5">${ok} added${failed ? `, ${failed} failed` : ""} out of ${results.length}.</p>`;
  const rows = results.map((r) => `
    <div class="flex items-start justify-between gap-2 py-1 border-b border-ink/5 last:border-0">
      <span class="text-ink/70">Row ${r.rowNumber}${r.name ? ` · ${escapeHtml(r.name)}` : ""}</span>
      <span class="${r.status === "ok" ? "text-forest-700" : "text-red-600"} text-right shrink-0">${r.status === "ok" ? `Added${r.schoolId ? ` (${escapeHtml(r.schoolId)})` : ""}` : escapeHtml(r.error || "Failed")}</span>
    </div>
  `).join("");
  return summary + rows;
}

/** Parses a CBT question-bank CSV (columns: question, option1,
 * option2, option3, option4, correct) into the same { q, options,
 * correct } shape the question builder already saves to cbt_tests.
 * "correct" accepts 1-4 or A-D (case-insensitive) — whichever the
 * person filling in the sheet finds natural. Rows missing text, an
 * option, or a valid "correct" marker are skipped and reported back
 * (with their spreadsheet row number) rather than silently dropped,
 * so a typo in row 12 doesn't just vanish without explanation.
 * Returns { questions, errors }. */
function parseCbtQuestionsCsv(text) {
  const rows = parseCsvFile(text);
  const questions = [];
  const errors = [];
  const letterMap = { a: 0, b: 1, c: 2, d: 3 };

  rows.forEach((row, i) => {
    const rowNumber = i + 2;
    const q = (row.question || row.q || "").trim();
    const options = [row.option1, row.option2, row.option3, row.option4].map((o) => (o || "").trim());
    const correctRaw = (row.correct || row.answer || "").trim().toLowerCase();

    if (!q) { errors.push(`Row ${rowNumber}: missing question text.`); return; }
    if (options.some((o) => !o)) { errors.push(`Row ${rowNumber}: needs all 4 options.`); return; }

    let correct;
    if (correctRaw in letterMap) correct = letterMap[correctRaw];
    else if (/^[1-4]$/.test(correctRaw)) correct = Number(correctRaw) - 1;
    else { errors.push(`Row ${rowNumber}: "correct" must be 1-4 or A-D.`); return; }

    questions.push({ q, options, correct });
  });

  return { questions, errors };
}

/**
 * Staff "classes" assignments are stored as strings like "JSS1 (A)" when
 * a class has arms, or plain "JSS1" when it doesn't. These two helpers
 * build/parse that format consistently everywhere it's used (the Add
 * Staff checkboxes, score entry filtering, and class-wide messaging) so
 * a staff member assigned to specific arms only sees/affects students in
 * those arms, not the whole class.
 */
function formatClassAssignment(className, arm) {
  return arm ? `${className} (${arm})` : className;
}

function parseClassAssignment(value) {
  const match = /^(.*) \(([^)]+)\)$/.exec(value || "");
  return match ? { className: match[1], arm: match[2] } : { className: value || "", arm: null };
}

/** Escapes text before it's dropped into innerHTML/attribute strings,
 * so names, class names, subjects etc. containing &, <, >, quotes,
 * etc. can never break markup or inject scripts. Use this any time
 * user-entered data is interpolated into a template string. */
function escapeHtml(str) {
  return String(str ?? "").replace(/[&<>"']/g, (c) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
  }[c]));
}

/** Builds a public "view" URL for a material's uploaded file.
 * Unlike Appwrite (separate Storage bucket + file_id), PocketBase
 * stores the file directly on the record via a "file" field, so the
 * URL only needs the record's collection, id, and stored filename —
 * pb.files.getURL() builds that for us. Takes the whole material
 * record (needs both its id and its file field). */
function materialFileUrl(material) {
  return pb.files.getURL(material, material.file);
}

/** Collapses rapid-fire calls (e.g. several Realtime events firing in
 * quick succession during a cascade update) into one trailing call. */
function debounce(fn, wait = 400) {
  let timer;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
}

/* ============================================================
   Section "page" router — shared by admin.html, staff.html and
   student.html. Each dashboard defines its own setActiveTab(tab)
   that shows/hides the right .tab-section; this layer pushes every
   tab switch onto browser history as its own entry (?tab=name), so
   the browser's back/forward arrows step through sections the same
   way they'd step through separate pages.
   ============================================================ */

/** Switches to `tab` (via the page's own setActiveTab) and records
 * it in history. Pass replace=true for the very first load, so
 * arriving on the dashboard doesn't add an extra history entry. */
function navigateToTab(tab, replace = false) {
  const url = new URL(window.location.href);
  url.searchParams.set("tab", tab);
  const state = { tab };
  if (replace) window.history.replaceState(state, "", url);
  else window.history.pushState(state, "", url);
  setActiveTab(tab);
}

/** Call once on page load. Wires up back/forward navigation and
 * opens whichever tab the URL (or a fresh load) points to. */
function initTabRouter(defaultTab) {
  window.addEventListener("popstate", (e) => {
    const tab = (e.state && e.state.tab) || new URL(window.location.href).searchParams.get("tab") || defaultTab;
    setActiveTab(tab);
  });
  const startTab = new URL(window.location.href).searchParams.get("tab") || defaultTab;
  navigateToTab(startTab, true);
}

/* ---------- Sliding nav indicator ----------
   A pill that glides behind whichever nav-btn is currently
   .active, instead of the active state just jumping between items. */
function updateNavIndicator(navId, indicatorId) {
  const nav = document.getElementById(navId);
  const indicator = document.getElementById(indicatorId);
  if (!nav || !indicator) return;
  const activeBtn = nav.querySelector(".active");
  if (!activeBtn) {
    indicator.style.opacity = "0";
    return;
  }
  const navRect = nav.getBoundingClientRect();
  const btnRect = activeBtn.getBoundingClientRect();
  indicator.style.opacity = "1";
  indicator.style.width = `${btnRect.width}px`;
  indicator.style.height = `${btnRect.height}px`;
  indicator.style.transform = `translate(${btnRect.left - navRect.left + nav.scrollLeft}px, ${btnRect.top - navRect.top}px)`;
}

function refreshNavIndicators() {
  updateNavIndicator("sidebar-nav", "sidebar-indicator");
}

window.addEventListener("resize", debounce(refreshNavIndicators, 120));

/* ---------- Mobile sidebar drawer (hamburger nav) ----------
   On small screens the sidebar itself becomes a slide-in drawer,
   toggled by the hamburger button in the topbar. Desktop keeps the
   sidebar as a static column (see the lg: classes on #app-sidebar),
   so this only ever runs its course below the lg breakpoint. */
function setSidebarOpen(open) {
  const sidebar = document.getElementById("app-sidebar");
  const backdrop = document.getElementById("sidebar-backdrop");
  const openBtn = document.getElementById("sidebar-open-btn");
  if (!sidebar) return;
  sidebar.classList.toggle("-translate-x-full", !open);
  if (backdrop) {
    backdrop.classList.toggle("opacity-0", !open);
    backdrop.classList.toggle("pointer-events-none", !open);
  }
  if (openBtn) openBtn.setAttribute("aria-expanded", String(open));
  document.body.classList.toggle("overflow-hidden", open);
}

function initSidebarDrawer() {
  document.getElementById("sidebar-open-btn")?.addEventListener("click", () => setSidebarOpen(true));
  document.getElementById("sidebar-close-btn")?.addEventListener("click", () => setSidebarOpen(false));
  document.getElementById("sidebar-backdrop")?.addEventListener("click", () => setSidebarOpen(false));
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") setSidebarOpen(false);
  });
  // Choosing a section on mobile should close the drawer, the same
  // way tapping a link closes a mobile nav on a "real" multi-page site
  document.querySelectorAll("#sidebar-nav .nav-btn").forEach((btn) => {
    btn.addEventListener("click", () => {
      if (window.innerWidth < 1024) setSidebarOpen(false);
    });
  });
  window.addEventListener(
    "resize",
    debounce(() => {
      if (window.innerWidth >= 1024) setSidebarOpen(false);
    }, 150)
  );
}

document.addEventListener("DOMContentLoaded", initSidebarDrawer);

/* ---------- In-app modal system ----------
   Replaces window.confirm()/alert() with a real, on-brand popup that
   matches the rest of the site instead of the browser's native
   dialog box. confirmModal() resolves true/false depending on which
   button was clicked (false if dismissed any other way — backdrop
   click or Escape). */
function confirmModal({ title = "Are you sure?", message = "", confirmLabel = "Confirm", cancelLabel = "Cancel", danger = false } = {}) {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "fixed inset-0 z-[1000] bg-black/50 flex items-center justify-center p-4";
    overlay.innerHTML = `
      <div class="bg-white rounded-2xl shadow-xl w-full max-w-sm p-6" role="alertdialog" aria-modal="true">
        <h3 class="font-display font-bold text-lg mb-2">${escapeHtml(title)}</h3>
        <p class="text-sm text-ink/60 mb-6">${escapeHtml(message)}</p>
        <div class="flex justify-end gap-2">
          <button type="button" class="modal-cancel px-4 py-2 rounded-lg text-sm font-medium text-ink/60 hover:bg-ink/5">${escapeHtml(cancelLabel)}</button>
          <button type="button" class="modal-confirm px-4 py-2 rounded-lg text-sm font-medium text-white ${danger ? "bg-red-600 hover:bg-red-700" : "bg-forest-800 hover:bg-forest-700"}">${escapeHtml(confirmLabel)}</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);

    function close(result) {
      overlay.remove();
      document.removeEventListener("keydown", onKeydown);
      resolve(result);
    }
    function onKeydown(e) {
      if (e.key === "Escape") close(false);
    }
    document.addEventListener("keydown", onKeydown);
    overlay.querySelector(".modal-cancel").addEventListener("click", () => close(false));
    overlay.querySelector(".modal-confirm").addEventListener("click", () => close(true));
    overlay.addEventListener("click", (e) => { if (e.target === overlay) close(false); });
    overlay.querySelector(".modal-confirm").focus();
  });
}

/** Same on-brand popup, for a plain heads-up with just an OK button —
 * the in-app replacement for window.alert(). */
function alertModal({ title = "Notice", message = "" } = {}) {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "fixed inset-0 z-[1000] bg-black/50 flex items-center justify-center p-4";
    overlay.innerHTML = `
      <div class="bg-white rounded-2xl shadow-xl w-full max-w-sm p-6" role="alertdialog" aria-modal="true">
        <h3 class="font-display font-bold text-lg mb-2">${escapeHtml(title)}</h3>
        <p class="text-sm text-ink/60 mb-6">${escapeHtml(message)}</p>
        <div class="flex justify-end">
          <button type="button" class="modal-ok px-4 py-2 rounded-lg text-sm font-medium bg-forest-800 text-white hover:bg-forest-700">OK</button>
        </div>
      </div>
    `;
    document.body.appendChild(overlay);
    function close() {
      overlay.remove();
      document.removeEventListener("keydown", onKeydown);
      resolve();
    }
    function onKeydown(e) {
      if (e.key === "Escape" || e.key === "Enter") close();
    }
    document.addEventListener("keydown", onKeydown);
    overlay.querySelector(".modal-ok").addEventListener("click", close);
    overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });
  });
}

/** Sign-out handler shared by every dashboard's logout button(s) —
 * shows an in-app confirmation instead of logging out immediately. */
async function confirmLogout(redirectTo) {
  const ok = await confirmModal({
    title: "Sign out?",
    message: "You'll need to log in again to get back to your dashboard.",
    confirmLabel: "Sign out",
    cancelLabel: "Stay signed in",
  });
  if (ok) logout(redirectTo);
}
