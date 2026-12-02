/* ============================================================
   admin.html — admin dashboard logic (Appwrite)
   ============================================================ */

let ADMIN_PROFILE = null;
let CLASSES_CACHE = [];
let STUDENTS_CACHE = [];
let STAFF_CACHE = [];
let SCORES_CACHE = [];
let MATERIALS_CACHE = [];
// Account-creation helpers (createAccount, deleteAccount, the
// cooldown/rate-limit tracking) now live in utils.js, shared with
// staff.js so staff can add students too — see functions/create-account.

function splitCsv(value) {
  return value.split(",").map((s) => s.trim()).filter(Boolean);
}

/* ---------- Tabs ---------- */
function setActiveTab(tab) {
  document.querySelectorAll(".tab-section").forEach((el) => el.classList.add("hidden"));
  document.getElementById(`tab-${tab}`).classList.remove("hidden");

  document.querySelectorAll(".nav-btn").forEach((btn) => btn.classList.toggle("active", btn.dataset.tab === tab));

  const titles = {
    overview: ["Overview", "A quick look at the whole school"],
    classes: ["Classes & Subjects", "Set up your school's structure"],
    students: ["Students", "Add students and issue login IDs"],
    staff: ["Staff", "Add staff and issue login IDs"],
    scores: ["Scores", "Review scores entered by staff"],
    analytics: ["Analytics", "Class performance and student trends at a glance"],
    library: ["Library", "Upload materials for the student Digital Library"],
    messages: ["Messages", "Reach students by class or individually"],
    security: ["Security", "Device alerts from QR sign-ins"],
    fees: ["School Fees", "Bill students, record payments, chase debtors"],
    ledger: ["General Ledger", "Double-entry books, statements and reports"],
    attendance: ["Attendance", "Daily registers and attendance reports"],
    timetable: ["Timetable", "Build, shuffle and publish class timetables"],
    calendar: ["School Calendar", "Terms, exams, holidays and meetings"],
    parents: ["Parents", "Parent portal logins and access codes"],
    payroll: ["Payroll", "Salaries, PAYE, pension and payslips"],
    alerts: ["SMS & WhatsApp", "Text parents about fees, absences and results"],
  };
  document.getElementById("page-title").textContent = titles[tab][0];
  document.getElementById("page-subtitle").textContent = titles[tab][1];

  if (tab === "scores") loadScores();
  if (tab === "analytics") { loadAnalytics(); populateAnalyticsStudents(); }
  if (tab === "library") loadMaterials();
  if (tab === "security") loadDeviceAlerts();
  if (tab === "fees" && typeof loadFeesTab === "function") loadFeesTab();
  if (tab === "ledger" && typeof loadLedgerTab === "function") loadLedgerTab();
  if (tab === "overview" && typeof loadFinanceOverview === "function") loadFinanceOverview();
  if (tab === "overview" && typeof loadOverviewEvents === "function") loadOverviewEvents();
  if (tab === "attendance") initAdminAttendance();
  if (tab === "timetable") (CLASSES_CACHE.length ? Promise.resolve() : loadClasses()).then(initTimetableTab);
  if (tab === "calendar") initCalendarTab();
  if (tab === "parents") initParentsTab();
  if (tab === "payroll") initPayrollTab();
  if (tab === "alerts") initAlertsTab();

  requestAnimationFrame(refreshNavIndicators);
}

document.querySelectorAll("#sidebar-nav .nav-btn").forEach((btn) => {
  btn.addEventListener("click", () => navigateToTab(btn.dataset.tab));
});

document.querySelectorAll("[data-goto]").forEach((btn) => btn.addEventListener("click", () => navigateToTab(btn.dataset.goto)));

document.getElementById("logout-btn").addEventListener("click", () => confirmLogout("admin-auth.html"));
document.getElementById("logout-btn-mobile").addEventListener("click", () => confirmLogout("admin-auth.html"));

/* ---------- PDF downloads ---------- */
document.getElementById("classes-pdf-btn")?.addEventListener("click", () => downloadClassesPdf(CLASSES_CACHE));

document.getElementById("students-pdf-btn")?.addEventListener("click", () => {
  const term = document.getElementById("student-search").value;
  let rows = STUDENTS_CACHE;
  if (term) {
    const t = term.toLowerCase();
    rows = rows.filter((r) => r.full_name.toLowerCase().includes(t) || r.school_id.toLowerCase().includes(t));
  }
  downloadStudentsListPdf(rows, { subtitle: term ? `Filtered by "${term}" · ${rows.length} student${rows.length === 1 ? "" : "s"}` : "" });
});

document.getElementById("staff-pdf-btn")?.addEventListener("click", () => {
  const term = document.getElementById("staff-search")?.value || "";
  let rows = STAFF_CACHE;
  if (term) {
    const t = term.toLowerCase();
    rows = rows.filter((r) => r.full_name.toLowerCase().includes(t) || r.school_id.toLowerCase().includes(t) || (r.position || "").toLowerCase().includes(t));
  }
  downloadStaffListPdf(rows);
});

document.getElementById("scores-pdf-btn")?.addEventListener("click", () => {
  const classId = document.getElementById("sc-class").value;
  const className = CLASSES_CACHE.find((c) => c.$id === classId)?.name || "";
  const subject = document.getElementById("sc-subject").value;
  const term = document.getElementById("sc-term").value;
  const searchTerm = document.getElementById("sc-search")?.value || "";

  let rows = SCORES_CACHE;
  if (searchTerm) {
    const t = searchTerm.toLowerCase();
    rows = rows.filter((r) => (r.student_name || "").toLowerCase().includes(t) || (r.student_id || "").toLowerCase().includes(t));
  }
  downloadScoresPdf(rows, { className, subject, term });
});

/** Every score on record for one student, across every subject and
 * term — used for the "Report" link on each row of the Students
 * table so admin can hand a student/guardian their full report
 * without needing to first pick a term in the Scores tab. */
async function downloadStudentReport(studentId) {
  const student = STUDENTS_CACHE.find((s) => s.$id === studentId);
  if (!student) return;
  try {
    const { documents: scores } = await databases.listDocuments(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.scores, [
      Query.equal("student_auth_id", studentId),
      Query.limit(200),
    ]);
    downloadFullReportCardPdf(student, scores);
  } catch (err) {
    console.error(err);
    toast("Couldn't build that student's report. See console for details.", "error");
  }
}

// createAccount() / deleteAccount() now live in utils.js (shared with staff.js).

/* ---------- Overview stats ---------- */
async function loadStats() {
  try {
    const dbId = POCKETBASE_CONFIG.databaseId;
    const [students, staffList, classes] = await Promise.all([
      databases.listDocuments(dbId, POCKETBASE_CONFIG.collections.students, [Query.limit(1)]),
      databases.listDocuments(dbId, POCKETBASE_CONFIG.collections.staff, [Query.limit(1)]),
      databases.listDocuments(dbId, POCKETBASE_CONFIG.collections.classes, [Query.limit(1)]),
    ]);
    document.getElementById("stat-students").textContent = students.total ?? 0;
    document.getElementById("stat-staff").textContent = staffList.total ?? 0;
    document.getElementById("stat-classes").textContent = classes.total ?? 0;
  } catch (err) {
    console.error(err);
  }
}

/* ---------- Shared edit modal ---------- */
let EDIT_CONTEXT = null; // { type: 'class' | 'student' | 'staff', id }

function openEditModal(type, title, bodyHtml, ctx) {
  document.getElementById("edit-modal-title").textContent = title;
  document.getElementById("edit-form-body").innerHTML = bodyHtml;
  EDIT_CONTEXT = { type, ...ctx };
  document.getElementById("edit-modal").classList.remove("hidden");
  document.getElementById("edit-modal").classList.add("flex");
}

function closeEditModal() {
  document.getElementById("edit-modal").classList.add("hidden");
  document.getElementById("edit-modal").classList.remove("flex");
  document.getElementById("edit-form-body").innerHTML = "";
  EDIT_CONTEXT = null;
}

document.getElementById("edit-modal-close").addEventListener("click", closeEditModal);
document.getElementById("edit-modal-cancel").addEventListener("click", closeEditModal);

/* ---------- Shared "view profile" modal ----------
   Read-only profile view for a student or staff member: a dark
   header banner with their photo + key details, then a couple of
   info cards underneath. Opened by clicking a name or the View
   button in the students/staff tables. */
function openViewModal(bodyHtml) {
  document.getElementById("view-modal-content").innerHTML = bodyHtml;
  document.getElementById("view-modal").classList.remove("hidden");
  document.getElementById("view-modal").classList.add("flex");
}

function closeViewModal() {
  document.getElementById("view-modal").classList.add("hidden");
  document.getElementById("view-modal").classList.remove("flex");
  document.getElementById("view-modal-content").innerHTML = "";
}

document.getElementById("view-modal-close").addEventListener("click", closeViewModal);
document.getElementById("view-back-btn").addEventListener("click", closeViewModal);
document.getElementById("view-modal").addEventListener("click", (e) => {
  if (e.target.id === "view-modal") closeViewModal();
});

/** Small labeled value used inside the info cards below. */
function viewField(label, value) {
  return `
    <div>
      <p class="text-xs font-medium text-ink/40 uppercase tracking-wide mb-1">${label}</p>
      <p class="text-sm text-ink">${value || "—"}</p>
    </div>
  `;
}

function viewHeaderHtml(record, { subtitle, metaLine, idCardOnclick }) {
  const joined = record.$createdAt
    ? new Date(record.$createdAt).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })
    : "—";
  return `
    <div class="relative rounded-2xl p-6 text-white overflow-hidden mb-6" style="background: linear-gradient(160deg, var(--forest-900) 0%, var(--forest-700) 55%, var(--forest-600) 100%);">
      <span class="pill pill-green absolute top-5 right-5" style="background:rgba(255,255,255,0.14); color:#fff;">● Active</span>
      <div class="flex items-center gap-4">
        ${avatarHtml(record, { size: 88, rounded: "rounded-2xl" })}
        <div>
          <h3 class="font-display font-bold text-xl leading-tight">${escapeHtml(record.full_name)}</h3>
          <p class="text-white/60 text-sm font-idmono mt-0.5">${escapeHtml(subtitle)}</p>
        </div>
      </div>
      <div class="flex flex-wrap items-center gap-x-5 gap-y-1.5 mt-4 text-sm text-white/70">
        ${metaLine}
        <span>📅 Joined ${joined}</span>
        <button type="button" onclick="${idCardOnclick}" class="ml-auto inline-flex items-center gap-1.5 bg-white/15 hover:bg-white/25 text-white text-xs font-semibold px-3 py-1.5 rounded-lg transition-colors">🪪 Download ID card</button>
      </div>
    </div>
  `;
}

function viewCardHtml(title, iconLabel, innerHtml) {
  return `
    <div class="bg-white rounded-2xl border border-ink/10 p-5">
      <h4 class="font-display font-bold text-sm mb-4 flex items-center gap-2">${iconLabel} ${title}</h4>
      <div class="grid grid-cols-2 gap-x-4 gap-y-4">${innerHtml}</div>
    </div>
  `;
}

function chipListHtml(items) {
  if (!items || items.length === 0) return `<p class="text-sm text-ink/40">None assigned yet.</p>`;
  return `<div class="flex flex-wrap gap-2">${items.map((i) => `<span class="pill pill-gray">${escapeHtml(i)}</span>`).join("")}</div>`;
}

function studentViewHtml(s) {
  const header = viewHeaderHtml(s, {
    subtitle: s.school_id,
    metaLine: `<span>🏫 ${escapeHtml(s.class_name || "—")}${s.arm ? " " + escapeHtml(s.arm) : ""}</span>`,
    idCardOnclick: `downloadStudentIdCardFor(STUDENTS_CACHE.find(x => x.$id === '${s.$id}'))`,
  });
  const personalInfo = viewCardHtml("Personal Info", "🧑", `
    ${viewField("Full name", escapeHtml(s.full_name))}
    ${viewField("School ID", `<span class="font-idmono">${escapeHtml(s.school_id)}</span>`)}
    ${viewField("Class", escapeHtml(s.class_name || "—"))}
    ${viewField("Arm", escapeHtml(s.arm || "—"))}
    ${viewField("Department", escapeHtml(s.department || "—"))}
  `);
  const guardianInfo = `
    <div class="bg-white rounded-2xl border border-ink/10 p-5">
      <h4 class="font-display font-bold text-sm mb-4 flex items-center gap-2">👪 Guardian &amp; Subjects</h4>
      <div class="grid grid-cols-2 gap-x-4 gap-y-4 mb-4">
        ${viewField("Guardian name", escapeHtml(s.guardian_name || "—"))}
        ${viewField("Guardian phone", escapeHtml(s.guardian_phone || "—"))}
        ${viewField("Guardian email", escapeHtml(s.guardian_email || "—"))}
      </div>
      <p class="text-xs font-medium text-ink/40 uppercase tracking-wide mb-2">Subjects</p>
      ${chipListHtml(s.subjects || [])}
    </div>
  `;
  return `${header}<div class="grid sm:grid-cols-2 gap-5">${personalInfo}${guardianInfo}</div>`;
}

function staffViewHtml(st) {
  const header = viewHeaderHtml(st, {
    subtitle: st.school_id,
    metaLine: `<span>💼 ${escapeHtml(st.position || "Staff")}</span>`,
    idCardOnclick: `downloadStaffIdCardFor(STAFF_CACHE.find(x => x.$id === '${st.$id}'))`,
  });
  const personalInfo = viewCardHtml("Personal Info", "🧑", `
    ${viewField("Full name", escapeHtml(st.full_name))}
    ${viewField("School ID", `<span class="font-idmono">${escapeHtml(st.school_id)}</span>`)}
    ${viewField("Position", escapeHtml(st.position || "—"))}
  `);
  const assignments = `
    <div class="bg-white rounded-2xl border border-ink/10 p-5">
      <h4 class="font-display font-bold text-sm mb-4 flex items-center gap-2">📚 Assignments</h4>
      <p class="text-xs font-medium text-ink/40 uppercase tracking-wide mb-2">Assigned classes</p>
      ${chipListHtml(st.classes || [])}
      <p class="text-xs font-medium text-ink/40 uppercase tracking-wide mb-2 mt-4">Assigned subjects</p>
      ${chipListHtml(st.subjects || [])}
    </div>
  `;
  return `${header}<div class="grid sm:grid-cols-2 gap-5">${personalInfo}${assignments}</div>`;
}

function viewStudent(id) {
  const s = STUDENTS_CACHE.find((x) => x.$id === id);
  if (!s) return;
  openViewModal(studentViewHtml(s));
}

function viewStaff(id) {
  const st = STAFF_CACHE.find((x) => x.$id === id);
  if (!st) return;
  openViewModal(staffViewHtml(st));
}

document.getElementById("edit-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  if (!EDIT_CONTEXT) return;
  const btn = e.target.querySelector("button[type=submit]");
  btn.disabled = true;
  btn.textContent = "Saving...";
  try {
    if (EDIT_CONTEXT.type === "class") await saveClassEdit(EDIT_CONTEXT.id);
    else if (EDIT_CONTEXT.type === "student") await saveStudentEdit(EDIT_CONTEXT.id);
    else if (EDIT_CONTEXT.type === "staff") await saveStaffEdit(EDIT_CONTEXT.id);
    else if (EDIT_CONTEXT.type === "score") await saveScoreEdit(EDIT_CONTEXT.id);
    closeEditModal();
  } catch (err) {
    console.error(err);
    toast(err.message || "Could not save changes.", "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Save changes";
  }
});

function attachPillToggle(selector) {
  document.querySelectorAll(selector).forEach((cb) => {
    cb.addEventListener("change", () => {
      cb.closest("label").classList.toggle("pill-green", cb.checked);
      cb.closest("label").classList.toggle("pill-gray", !cb.checked);
    });
  });
}

/* ---------- Classes ---------- */
async function loadClasses() {
  let data;
  try {
    const res = await databases.listDocuments(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.classes, [Query.orderAsc("name"), Query.limit(200)]);
    data = res.documents;
  } catch (err) {
    console.error(err);
    return;
  }
  CLASSES_CACHE = data;

  const list = document.getElementById("classes-list");
  list.innerHTML = CLASSES_CACHE.map((c) => `
    <div class="border border-ink/10 rounded-xl p-4">
      <div class="flex items-start justify-between gap-3">
        <div>
          <p class="font-display font-semibold">${escapeHtml(c.name)}</p>
          <p class="text-xs text-ink/50 mt-1">Arms: ${(c.arms || []).map(escapeHtml).join(", ") || "—"}</p>
          <p class="text-xs text-ink/50">Departments: ${(c.departments || []).map(escapeHtml).join(", ") || "—"}</p>
          <p class="text-xs text-ink/50">Subjects: ${(c.subjects || []).map(escapeHtml).join(", ") || "—"}</p>
        </div>
        <div class="flex flex-col items-end gap-1.5 shrink-0 text-xs font-medium">
          <button type="button" class="text-forest-700 hover:underline" onclick="editClass('${c.$id}')">Edit</button>
          <button type="button" class="text-forest-700 hover:underline" onclick="syncClassSubjects('${c.$id}')">Sync subjects</button>
          <button type="button" class="text-red-600 hover:underline" onclick="deleteClass('${c.$id}')">Delete</button>
        </div>
      </div>
    </div>
  `).join("") || `<p class="text-sm text-ink/40">No classes yet — add your first one.</p>`;

  const classOptions = CLASSES_CACHE.map((c) => `<option value="${c.$id}">${escapeHtml(c.name)}</option>`).join("");
  document.getElementById("s-class").innerHTML = classOptions;
  document.getElementById("sc-class").innerHTML = `<option value="">All classes</option>` + classOptions;
  const anClassSel = document.getElementById("an-class");
  if (anClassSel) anClassSel.innerHTML = `<option value="">All classes</option>` + classOptions;
  const libClassSel = document.getElementById("lib-class");
  if (libClassSel) libClassSel.innerHTML = `<option value="">All classes</option>` + CLASSES_CACHE.map((c) => `<option value="${escapeHtml(c.name)}">${escapeHtml(c.name)}</option>`).join("");
  populateArmSelect("sc-arm", document.getElementById("sc-class").value);
  populateArmSelect("an-arm", document.getElementById("an-class").value);

  updateArmDeptOptions();
  updateSubjectOptions();
  renderStaffAssignmentOptions();
}

/** Builds the checkbox-pill list for a set of classes/arms, marking
 * `assigned` values as pre-checked. Shared by the Add Staff form
 * (assigned = []) and the Edit Staff modal (assigned = their current
 * classes/subjects) so both stay in sync with real class data — this
 * used to be free-text, which let typos/formatting drift out of sync
 * with real data and silently broke the staff "Enter Scores" screen. */
function renderClassAssignmentOptionsHtml(assigned, checkClass) {
  if (CLASSES_CACHE.length === 0) {
    return `<p class="text-sm text-ink/40">Add a class first (Classes &amp; Subjects tab).</p>`;
  }
  return CLASSES_CACHE.map((c) => {
    const options = c.arms && c.arms.length ? c.arms.map((a) => formatClassAssignment(c.name, a)) : [c.name];
    return options.map((value) => `
      <label class="pill ${assigned.includes(value) ? "pill-green" : "pill-gray"} cursor-pointer select-none">
        <input type="checkbox" value="${escapeHtml(value)}" class="${checkClass}" style="accent-color:#2b5646" ${assigned.includes(value) ? "checked" : ""} />
        ${escapeHtml(value)}
      </label>
    `).join("");
  }).join("");
}

function renderSubjectAssignmentOptionsHtml(assigned, checkClass) {
  const allSubjects = new Set();
  CLASSES_CACHE.forEach((c) => (c.subjects || []).forEach((s) => allSubjects.add(s)));
  return [...allSubjects].map((s) => `
    <label class="pill ${assigned.includes(s) ? "pill-green" : "pill-gray"} cursor-pointer select-none">
      <input type="checkbox" value="${escapeHtml(s)}" class="${checkClass}" style="accent-color:#2b5646" ${assigned.includes(s) ? "checked" : ""} />
      ${escapeHtml(s)}
    </label>
  `).join("") || `<p class="text-sm text-ink/40">No subjects added to any class yet.</p>`;
}

function renderStaffAssignmentOptions() {
  document.getElementById("st-classes").innerHTML = renderClassAssignmentOptionsHtml([], "st-class-check");
  document.getElementById("st-subjects").innerHTML = renderSubjectAssignmentOptionsHtml([], "st-subject-check");
  attachPillToggle(".st-class-check, .st-subject-check");
}

/** Refills an "All arms" dropdown to match whichever class is picked
 * in a paired class select — used by the Scores and Analytics filters
 * so admin can narrow a report down to one arm, not just the whole class. */
function populateArmSelect(selectId, classId) {
  const sel = document.getElementById(selectId);
  if (!sel) return;
  const current = sel.value;
  const cls = CLASSES_CACHE.find((c) => c.$id === classId);
  const arms = cls?.arms || [];
  sel.innerHTML = `<option value="">All arms</option>` + arms.map((a) => `<option ${a === current ? "selected" : ""}>${escapeHtml(a)}</option>`).join("");
}

function updateArmDeptOptions() {
  const classId = document.getElementById("s-class").value;
  const cls = CLASSES_CACHE.find((c) => c.$id === classId);
  const armSel = document.getElementById("s-arm");
  const deptSel = document.getElementById("s-department");
  armSel.innerHTML = `<option value="">—</option>` + (cls?.arms || []).map((a) => `<option>${escapeHtml(a)}</option>`).join("");
  deptSel.innerHTML = `<option value="">—</option>` + (cls?.departments || []).map((d) => `<option>${escapeHtml(d)}</option>`).join("");
}
document.getElementById("s-class")?.addEventListener("change", updateArmDeptOptions);

function updateSubjectOptions() {
  const allSubjects = new Set();
  CLASSES_CACHE.forEach((c) => (c.subjects || []).forEach((s) => allSubjects.add(s)));
  document.getElementById("sc-subject").innerHTML = `<option value="">All subjects</option>` + [...allSubjects].map((s) => `<option>${escapeHtml(s)}</option>`).join("");
}

document.getElementById("class-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const name = document.getElementById("class-name").value.trim();
  const arms = splitCsv(document.getElementById("class-arms").value);
  const departments = splitCsv(document.getElementById("class-departments").value);
  const subjects = splitCsv(document.getElementById("class-subjects").value);

  try {
    await databases.createDocument(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.classes, ID.unique(), { name, arms, departments, subjects });
    toast(`${name} added.`);
    e.target.reset();
    await loadClasses();
    await loadStats();
  } catch (err) {
    console.error(err);
    toast("Couldn't add class. See console for details.", "error");
  }
});

document.getElementById("classes-csv-template")?.addEventListener("click", () => {
  downloadCsvTemplate("classes-template.csv", ["name", "arms", "departments", "subjects"], [
    ["JSS1", "A;B", "", "Mathematics;English;Basic Science"],
    ["SS2", "A;B;C", "Science;Art;Commercial", "Mathematics;English;Biology;Chemistry"],
  ]);
});

document.getElementById("classes-csv-upload")?.addEventListener("click", async () => {
  const fileInput = document.getElementById("classes-csv-file");
  const file = fileInput.files?.[0];
  if (!file) { toast("Choose a CSV file first.", "error"); return; }

  const btn = document.getElementById("classes-csv-upload");
  const statusEl = document.getElementById("classes-csv-status");
  const resultsEl = document.getElementById("classes-csv-results");
  btn.disabled = true;
  btn.textContent = "Uploading...";
  statusEl.classList.remove("hidden");
  statusEl.className = "text-xs mt-2";
  statusEl.textContent = "Reading CSV...";
  resultsEl.innerHTML = "";

  try {
    const text = await readFileAsText(file);
    const rows = parseCsvFile(text);
    if (rows.length === 0) {
      statusEl.className = "text-xs mt-2 text-red-600";
      statusEl.textContent = "No rows found in that file.";
      return;
    }

    const results = [];
    for (let i = 0; i < rows.length; i++) {
      const row = rows[i];
      const rowNumber = i + 2;
      const name = (row.name || "").trim();
      statusEl.textContent = `Adding ${i + 1} of ${rows.length}...`;
      if (!name) {
        results.push({ rowNumber, name: "", status: "error", error: "Missing class name." });
        continue;
      }
      try {
        await databases.createDocument(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.classes, ID.unique(), {
          name,
          arms: splitSemicolonList(row.arms),
          departments: splitSemicolonList(row.departments),
          subjects: splitSemicolonList(row.subjects),
        });
        results.push({ rowNumber, name, status: "ok" });
      } catch (err) {
        console.error(err);
        results.push({ rowNumber, name, status: "error", error: err.message || "Couldn't add class." });
      }
    }

    resultsEl.innerHTML = renderBulkResultsHtml(results);
    statusEl.classList.add("hidden");
    fileInput.value = "";
    await loadClasses();
    await loadStats();
    toast("Bulk class upload finished.");
  } catch (err) {
    console.error(err);
    statusEl.className = "text-xs mt-2 text-red-600";
    statusEl.textContent = "Couldn't read that file.";
  } finally {
    btn.disabled = false;
    btn.textContent = "Upload CSV";
  }
});

function classEditBodyHtml(cls) {
  return `
    <div>
      <label class="block text-sm font-medium text-ink/70 mb-1.5">Class name</label>
      <input id="ef-class-name" required value="${escapeHtml(cls.name)}" class="w-full px-3.5 py-2.5 rounded-lg border border-ink/10 outline-none focus:border-forest-600" />
    </div>
    <div>
      <label class="block text-sm font-medium text-ink/70 mb-1.5">Arms (comma-separated)</label>
      <input id="ef-class-arms" value="${escapeHtml((cls.arms || []).join(", "))}" class="w-full px-3.5 py-2.5 rounded-lg border border-ink/10 outline-none focus:border-forest-600" />
    </div>
    <div>
      <label class="block text-sm font-medium text-ink/70 mb-1.5">Departments (comma-separated)</label>
      <input id="ef-class-departments" value="${escapeHtml((cls.departments || []).join(", "))}" class="w-full px-3.5 py-2.5 rounded-lg border border-ink/10 outline-none focus:border-forest-600" />
    </div>
    <div>
      <label class="block text-sm font-medium text-ink/70 mb-1.5">Subjects (comma-separated)</label>
      <input id="ef-class-subjects" value="${escapeHtml((cls.subjects || []).join(", "))}" class="w-full px-3.5 py-2.5 rounded-lg border border-ink/10 outline-none focus:border-forest-600" />
    </div>
    <p class="text-xs text-ink/50">Removing an arm or subject here also clears/removes it from students and staff already assigned to it. Renaming the class updates every student, staff, and score record that references it.</p>
  `;
}

function editClass(id) {
  const cls = CLASSES_CACHE.find((c) => c.$id === id);
  if (!cls) return;
  openEditModal("class", `Edit ${cls.name}`, classEditBodyHtml(cls), { id });
}

async function saveClassEdit(id) {
  const oldCls = CLASSES_CACHE.find((c) => c.$id === id);
  const name = document.getElementById("ef-class-name").value.trim();
  const arms = splitCsv(document.getElementById("ef-class-arms").value);
  const departments = splitCsv(document.getElementById("ef-class-departments").value);
  const subjects = splitCsv(document.getElementById("ef-class-subjects").value);

  await databases.updateDocument(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.classes, id, { name, arms, departments, subjects });

  const nameChanged = oldCls.name !== name;
  const subjectsChanged = JSON.stringify(oldCls.subjects || []) !== JSON.stringify(subjects);
  const removedArms = (oldCls.arms || []).filter((a) => !arms.includes(a));
  const matchName = nameChanged ? name : oldCls.name;

  const cascadeErrors = [];
  if (nameChanged) {
    try { await cascadeClassRename(oldCls.name, name); }
    catch (err) { console.error(err); cascadeErrors.push("renaming existing student/staff/score records"); }
  }
  for (const arm of removedArms) {
    try { await cascadeArmRemoved(matchName, arm); }
    catch (err) { console.error(err); cascadeErrors.push(`clearing the removed arm "${arm}"`); }
  }
  if (subjectsChanged) {
    try { await cascadeClassSubjectsSync(matchName, subjects, oldCls.subjects || []); }
    catch (err) { console.error(err); cascadeErrors.push("syncing subjects to students/staff"); }
  }

  if (cascadeErrors.length > 0) {
    toast(`Class saved, but ${cascadeErrors.join(" and ")} failed — check the browser console and try the edit again.`, "error");
  } else {
    toast("Class updated.");
  }
  await Promise.all([loadClasses(), loadStudents(), loadStaff(), loadStats()]);
}

/** Manual escape hatch: re-pushes this class's current subject list
 * onto every student in it right now, regardless of whether the
 * subjects field technically changed since the class doc was last
 * saved. Useful if an earlier auto-sync silently failed (e.g. a
 * class-name mismatch, or a permissions/network hiccup) and simply
 * re-saving the class wouldn't retrigger it because nothing "changed"
 * from the class doc's point of view. Logs the matched-student count
 * to the console either way, so a 0 tells you the class name on the
 * student records doesn't exactly match this class's name. */
async function syncClassSubjects(id) {
  const cls = CLASSES_CACHE.find((c) => c.$id === id);
  if (!cls) return;
  try {
    await cascadeClassSubjectsSync(cls.name, cls.subjects || [], []);
    toast(`Subjects re-synced to every student in ${cls.name}.`);
    await loadStudents(document.getElementById("student-search").value);
  } catch (err) {
    console.error(err);
    toast("Sync failed — check the browser console for details.", "error");
  }
}

async function deleteClass(id) {
  const cls = CLASSES_CACHE.find((c) => c.$id === id);
  if (!cls) return;
  const ok = await confirmModal({
    title: `Delete "${cls.name}"?`,
    message: "Students in this class will have their class cleared, and staff assignments to it removed. This cannot be undone.",
    confirmLabel: "Delete class",
    danger: true,
  });
  if (!ok) return;

  try {
    const dbId = POCKETBASE_CONFIG.databaseId;

    const students = await databases.listDocuments(dbId, POCKETBASE_CONFIG.collections.students, [Query.equal("class_name", cls.name), Query.limit(200)]);
    await Promise.all(students.documents.map((s) =>
      databases.updateDocument(dbId, POCKETBASE_CONFIG.collections.students, s.$id, { class_id: "", class_name: "", arm: "", department: "" })
    ));

    const staffList = await databases.listDocuments(dbId, POCKETBASE_CONFIG.collections.staff, [Query.limit(200)]);
    await Promise.all(staffList.documents.map((st) => {
      const updated = (st.classes || []).filter((c) => parseClassAssignment(c).className !== cls.name);
      if (updated.length !== (st.classes || []).length) {
        return databases.updateDocument(dbId, POCKETBASE_CONFIG.collections.staff, st.$id, { classes: updated });
      }
      return Promise.resolve();
    }));

    await databases.deleteDocument(dbId, POCKETBASE_CONFIG.collections.classes, id);
    toast("Class deleted.");
    await Promise.all([loadClasses(), loadStudents(), loadStaff(), loadStats()]);
  } catch (err) {
    console.error(err);
    toast("Could not delete class. See console for details.", "error");
  }
}

/** When a class is renamed, every record that stores the class as a
 * plain string (students, staff assignments, scores, class-scoped
 * messages) needs to follow — otherwise those records silently point
 * at a class name that no longer exists. Best-effort: logs and
 * continues rather than leaving the class doc unsaved if one part
 * of the cascade fails. */
async function cascadeClassRename(oldName, newName) {
  const dbId = POCKETBASE_CONFIG.databaseId;
  const students = await databases.listDocuments(dbId, POCKETBASE_CONFIG.collections.students, [Query.equal("class_name", oldName), Query.limit(200)]);
  await Promise.all(students.documents.map((s) => databases.updateDocument(dbId, POCKETBASE_CONFIG.collections.students, s.$id, { class_name: newName })));

  const staffList = await databases.listDocuments(dbId, POCKETBASE_CONFIG.collections.staff, [Query.limit(200)]);
  await Promise.all(staffList.documents.map((st) => {
    const updated = (st.classes || []).map((c) => {
      const { className, arm } = parseClassAssignment(c);
      return className === oldName ? formatClassAssignment(newName, arm) : c;
    });
    if (JSON.stringify(updated) !== JSON.stringify(st.classes || [])) {
      return databases.updateDocument(dbId, POCKETBASE_CONFIG.collections.staff, st.$id, { classes: updated });
    }
    return Promise.resolve();
  }));

  const scores = await databases.listDocuments(dbId, POCKETBASE_CONFIG.collections.scores, [Query.equal("class_name", oldName), Query.limit(200)]);
  await Promise.all(scores.documents.map((sc) => databases.updateDocument(dbId, POCKETBASE_CONFIG.collections.scores, sc.$id, { class_name: newName })));

  const messages = await databases.listDocuments(dbId, POCKETBASE_CONFIG.collections.messages, [Query.equal("scope", "class"), Query.equal("target", oldName), Query.limit(200)]);
  await Promise.all(messages.documents.map((m) => databases.updateDocument(dbId, POCKETBASE_CONFIG.collections.messages, m.$id, { target: newName })));
}

/** Clears a removed arm off any student who had it, and drops the
 * matching "Class (Arm)" entry from any staff assignment list. */
async function cascadeArmRemoved(className, arm) {
  const dbId = POCKETBASE_CONFIG.databaseId;
  const students = await databases.listDocuments(dbId, POCKETBASE_CONFIG.collections.students, [Query.equal("class_name", className), Query.equal("arm", arm), Query.limit(200)]);
  await Promise.all(students.documents.map((s) => databases.updateDocument(dbId, POCKETBASE_CONFIG.collections.students, s.$id, { arm: "" })));

  const target = formatClassAssignment(className, arm);
  const staffList = await databases.listDocuments(dbId, POCKETBASE_CONFIG.collections.staff, [Query.limit(200)]);
  await Promise.all(staffList.documents.map((st) => {
    if ((st.classes || []).includes(target)) {
      return databases.updateDocument(dbId, POCKETBASE_CONFIG.collections.staff, st.$id, { classes: st.classes.filter((c) => c !== target) });
    }
    return Promise.resolve();
  }));
}

/** Every student in a class mirrors that class's subject list exactly
 * (this matches how subjects are set when a student is created or
 * edited) — so this does a full resync rather than only handling
 * removals, meaning a newly added subject becomes available to every
 * current student in the class immediately, not just to students
 * added afterwards. Subjects dropped from the class are also
 * unassigned from any staff member who taught them here, but only if
 * no other class still offers that subject (so e.g. a Mathematics
 * teacher for JSS2 doesn't lose Mathematics just because it was
 * removed from JSS1). Historical scores are left untouched either
 * way — this only affects what's currently offered/assigned. */
async function cascadeClassSubjectsSync(className, newSubjects, oldSubjects) {
  const dbId = POCKETBASE_CONFIG.databaseId;
  let students = await databases.listDocuments(dbId, POCKETBASE_CONFIG.collections.students, [Query.equal("class_name", className), Query.limit(200)]);

  // Fallback: an exact match found nobody, which almost always means
  // some students' class_name drifted from the class's current name
  // (leftover from a rename that didn't fully cascade, a stray space,
  // different casing, etc.) rather than the class genuinely being
  // empty. Scan everyone and match loosely, then heal the field back
  // to the canonical name so this doesn't keep happening.
  if (students.documents.length === 0) {
    const all = await databases.listDocuments(dbId, POCKETBASE_CONFIG.collections.students, [Query.limit(200)]);
    const target = className.trim().toLowerCase();
    const loose = all.documents.filter((s) => (s.class_name || "").trim().toLowerCase() === target && s.class_name !== className);
    if (loose.length > 0) {
      console.warn(`Subject sync: 0 exact matches for class_name === "${className}", but found ${loose.length} student(s) with a near-match class_name (e.g. "${loose[0].class_name}") — healing them to the exact name.`);
    }
    students = { documents: loose };
  }

  console.log(`Subject sync: updating ${students.documents.length} student(s) to class_name "${className}" with subjects [${newSubjects.join(", ")}].`);
  await Promise.all(students.documents.map((s) => databases.updateDocument(dbId, POCKETBASE_CONFIG.collections.students, s.$id, { class_name: className, subjects: newSubjects })));

  const removedSubjects = (oldSubjects || []).filter((s) => !newSubjects.includes(s));
  if (removedSubjects.length === 0) return;

  const { documents: allClasses } = await databases.listDocuments(dbId, POCKETBASE_CONFIG.collections.classes, [Query.limit(200)]);
  const stillOffered = new Set();
  allClasses.forEach((c) => (c.subjects || []).forEach((s) => stillOffered.add(s)));
  const trulyGone = removedSubjects.filter((s) => !stillOffered.has(s));
  if (trulyGone.length === 0) return;

  const staffList = await databases.listDocuments(dbId, POCKETBASE_CONFIG.collections.staff, [Query.limit(200)]);
  await Promise.all(staffList.documents.map((st) => {
    const updated = (st.subjects || []).filter((s) => !trulyGone.includes(s));
    if (updated.length !== (st.subjects || []).length) {
      return databases.updateDocument(dbId, POCKETBASE_CONFIG.collections.staff, st.$id, { subjects: updated });
    }
    return Promise.resolve();
  }));
}

/* ---------- Students ---------- */
async function loadStudents(searchTerm = "") {
  let rows;
  try {
    const res = await databases.listDocuments(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.students, [Query.orderDesc("$createdAt"), Query.limit(100)]);
    rows = res.documents;
  } catch (err) {
    console.error(err);
    return;
  }
  STUDENTS_CACHE = rows;

  if (searchTerm) {
    const t = searchTerm.toLowerCase();
    rows = rows.filter((r) => r.full_name.toLowerCase().includes(t) || r.school_id.toLowerCase().includes(t));
  }

  document.getElementById("students-table").innerHTML = rows.map((r) => `
    <tr class="border-b border-ink/5">
      <td class="py-2.5 pr-3">
        <button type="button" class="flex items-center gap-2.5 text-left hover:text-forest-700" onclick="viewStudent('${r.$id}')">
          ${avatarHtml(r, { size: 40 })}
          <span>${escapeHtml(r.full_name)}</span>
        </button>
      </td>
      <td class="py-2.5 pr-3 font-idmono text-xs">${escapeHtml(r.school_id)}</td>
      <td class="py-2.5 pr-3">${escapeHtml(r.class_name || "—")}</td>
      <td class="py-2.5 pr-3">${escapeHtml(r.arm || "—")}</td>
      <td class="py-2.5 pr-3">
        <div class="flex gap-3">
          <button type="button" class="inline-flex items-center gap-1 bg-forest-800 text-white text-xs font-semibold px-2.5 py-1.5 rounded-lg lift" onclick="viewStudent('${r.$id}')">View</button>
          <button type="button" class="text-forest-700 hover:underline" onclick="editStudent('${r.$id}')">Edit</button>
          <button type="button" class="text-forest-700 hover:underline" onclick="downloadStudentIdCardFor(STUDENTS_CACHE.find(x => x.$id === '${r.$id}'))">ID card</button>
          <button type="button" class="text-forest-700 hover:underline" onclick="downloadStudentReport('${r.$id}')">Report</button>
          <button type="button" class="text-red-600 hover:underline" onclick="deleteStudent('${r.$id}')">Delete</button>
        </div>
      </td>
    </tr>
  `).join("") || `<tr><td colspan="5" class="py-4 text-ink/40 text-sm">No students yet.</td></tr>`;
}

document.getElementById("student-search").addEventListener("input", (e) => loadStudents(e.target.value));

/** Populates and opens the post-create "here's their ID" modal —
 * shared by the student and staff creation flows. `photoFile` (if
 * chosen) is read locally via FileReader so the badge shows the
 * real photo immediately, without waiting on the upload/URL. Stores
 * a printable card descriptor on ID_MODAL_CARD so the "Download ID
 * card" button can hand it straight to printIdCard(). */
let ID_MODAL_CARD = null;
function showIdCreationModal({ name, meta, idValue, cardLabel, idLabel, photoFile, qrPayload }) {
  document.getElementById("modal-name").textContent = name;
  document.getElementById("modal-meta").textContent = meta;
  document.getElementById("modal-id").textContent = idValue;

  const photoWrap = document.getElementById("modal-photo-wrap");
  const fallbackBadge = `<div class="w-full h-full grid place-items-center font-display font-bold text-white text-lg" style="background:${avatarColor(name)}">${escapeHtml(initials(name))}</div>`;
  const buildCard = (photoUrl) => ({
    org: (typeof POCKETBASE_CONFIG !== "undefined" && POCKETBASE_CONFIG.schoolName) || "School",
    cardLabel, name, subtitle: meta, idLabel, idValue,
    photoUrl: photoUrl || "",
    initialsText: initials(name),
    avatarBg: avatarColor(name),
    qrPayload: qrPayload || "",
  });

  if (photoFile) {
    const reader = new FileReader();
    reader.onload = () => {
      photoWrap.innerHTML = `<img src="${reader.result}" class="w-full h-full object-cover" alt="${escapeHtml(name)}" />`;
      ID_MODAL_CARD = buildCard(reader.result);
    };
    reader.readAsDataURL(photoFile);
    ID_MODAL_CARD = buildCard(""); // ready immediately; upgraded to the real photo once the reader resolves
  } else {
    photoWrap.innerHTML = fallbackBadge;
    ID_MODAL_CARD = buildCard("");
  }

  document.getElementById("id-modal").classList.remove("hidden");
  document.getElementById("id-modal").classList.add("flex");
}
document.getElementById("modal-download-id").addEventListener("click", () => {
  if (ID_MODAL_CARD) printIdCard(ID_MODAL_CARD);
});

document.getElementById("student-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = e.target.querySelector("button");
  btn.disabled = true;
  btn.textContent = "Creating...";

  try {
    const fullName = document.getElementById("s-name").value.trim();
    const classId = document.getElementById("s-class").value;
    const cls = CLASSES_CACHE.find((c) => c.$id === classId);
    const arm = document.getElementById("s-arm").value;
    const department = document.getElementById("s-department").value;
    const guardianName = document.getElementById("s-guardian-name").value.trim();
    const guardianPhone = document.getElementById("s-guardian-phone").value.trim();
    const guardianEmail = document.getElementById("s-guardian-email").value.trim();

    const { schoolId, userId, qrSecret } = await createAccount("student", {
      fullName,
      classId,
      className: cls?.name || "",
      arm,
      department,
      subjects: cls?.subjects || [],
      guardianName,
      guardianPhone,
      guardianEmail,
    });

    const photoFile = document.getElementById("s-photo").files?.[0];
    if (photoFile) {
      try {
        await databases.updateDocument(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.students, userId, { photo: photoFile });
      } catch (photoErr) {
        console.error(photoErr);
        toast("Student added, but the photo couldn't be uploaded.", "error");
      }
    }

    showIdCreationModal({
      name: fullName,
      meta: `${cls?.name || ""}${arm ? " · Arm " + arm : ""}`,
      idValue: schoolId,
      cardLabel: "Student ID Card",
      idLabel: "Student ID",
      photoFile,
      qrPayload: qrSecret ? JSON.stringify({ id: userId, secret: qrSecret }) : "",
    });

    e.target.reset();
    document.getElementById("s-photo-preview").textContent = "No photo";
    updateArmDeptOptions();
    await loadStudents();
    await loadStats();
    toast("Student added.");
  } catch (err) {
    console.error(err);
    const message = isRateLimitError(err)
      ? "Too many account creations at once. Wait a moment and try again."
      : err.message === "Another account creation is already in progress. Wait for it to finish."
        ? err.message
        : err.message || "Couldn't add student. See console for details.";
    toast(message, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Add student & generate ID";
  }
});

document.getElementById("modal-close").addEventListener("click", () => {
  document.getElementById("id-modal").classList.add("hidden");
  document.getElementById("id-modal").classList.remove("flex");
});

document.getElementById("students-csv-template")?.addEventListener("click", () => {
  downloadCsvTemplate("students-template.csv", ["full_name", "class", "arm", "department", "guardian_name", "guardian_phone", "guardian_email"], [
    ["Amaka Obi", "JSS1", "A", "", "Mrs. Chidinma Obi", "08012345678", "chidinma.obi@example.com"],
    ["Tunde Bakare", "SS2", "B", "Science", "Mr. Femi Bakare", "08087654321", ""],
  ]);
});

document.getElementById("students-csv-upload")?.addEventListener("click", async () => {
  const fileInput = document.getElementById("students-csv-file");
  const file = fileInput.files?.[0];
  if (!file) { toast("Choose a CSV file first.", "error"); return; }

  const btn = document.getElementById("students-csv-upload");
  const statusEl = document.getElementById("students-csv-status");
  const resultsEl = document.getElementById("students-csv-results");
  btn.disabled = true;
  btn.textContent = "Uploading...";
  statusEl.classList.remove("hidden");
  statusEl.className = "text-xs mt-2";
  statusEl.textContent = "Reading CSV...";
  resultsEl.innerHTML = "";

  try {
    const text = await readFileAsText(file);
    const rows = parseCsvFile(text);
    if (rows.length === 0) {
      statusEl.className = "text-xs mt-2 text-red-600";
      statusEl.textContent = "No rows found in that file.";
      return;
    }

    const results = await bulkCreateAccounts("student", rows, (row) => {
      const fullName = (row.full_name || "").trim();
      if (!fullName) throw new Error("Missing full_name.");
      const className = (row.class || "").trim();
      const cls = CLASSES_CACHE.find((c) => c.name.toLowerCase() === className.toLowerCase());
      if (!cls) throw new Error(`Class "${className}" not found.`);
      return {
        fullName,
        classId: cls.$id,
        className: cls.name,
        arm: (row.arm || "").trim(),
        department: (row.department || "").trim(),
        subjects: cls.subjects || [],
        guardianName: (row.guardian_name || "").trim(),
        guardianPhone: (row.guardian_phone || "").trim(),
        guardianEmail: (row.guardian_email || "").trim(),
      };
    }, (done, total) => { statusEl.textContent = `Adding ${done} of ${total}...`; });

    resultsEl.innerHTML = renderBulkResultsHtml(results);
    statusEl.classList.add("hidden");
    fileInput.value = "";
    await loadStudents();
    await loadStats();
    toast("Bulk student upload finished.");
  } catch (err) {
    console.error(err);
    statusEl.className = "text-xs mt-2 text-red-600";
    statusEl.textContent = "Couldn't read that file.";
  } finally {
    btn.disabled = false;
    btn.textContent = "Upload CSV";
  }
});

/** Shared photo field for the Edit Student / Edit Staff modals: shows
 * the current avatar, a file input to replace it, and (only when a
 * photo already exists) a checkbox to remove it outright. */
function photoEditFieldHtml(record, inputId) {
  return `
    <div>
      <label class="block text-sm font-medium text-ink/70 mb-1.5">Photo</label>
      <div class="flex items-center gap-3">
        <div id="${inputId}-preview" class="w-14 h-14 rounded-lg overflow-hidden shrink-0">${avatarHtml(record, { size: 56 })}</div>
        <div class="flex-1 space-y-1.5">
          <input id="${inputId}" type="file" accept="image/png,image/jpeg,image/webp" class="w-full text-sm" />
          ${record.photo ? `<label class="flex items-center gap-1.5 text-xs text-ink/60 cursor-pointer"><input type="checkbox" id="${inputId}-remove" style="accent-color:#2b5646" /> Remove current photo</label>` : ""}
        </div>
      </div>
    </div>
  `;
}

function studentEditBodyHtml(s) {
  const classOptions = CLASSES_CACHE.map((c) => `<option value="${c.$id}" ${c.$id === s.class_id ? "selected" : ""}>${escapeHtml(c.name)}</option>`).join("");
  return `
    <div>
      <label class="block text-sm font-medium text-ink/70 mb-1.5">Full name</label>
      <input id="ef-s-name" required value="${escapeHtml(s.full_name)}" class="w-full px-3.5 py-2.5 rounded-lg border border-ink/10 outline-none focus:border-forest-600" />
    </div>
    ${photoEditFieldHtml(s, "ef-s-photo")}
    <div class="grid grid-cols-2 gap-3">
      <div>
        <label class="block text-sm font-medium text-ink/70 mb-1.5">Class</label>
        <select id="ef-s-class" class="w-full px-3.5 py-2.5 rounded-lg border border-ink/10 outline-none focus:border-forest-600">${classOptions}</select>
      </div>
      <div>
        <label class="block text-sm font-medium text-ink/70 mb-1.5">Arm</label>
        <select id="ef-s-arm" class="w-full px-3.5 py-2.5 rounded-lg border border-ink/10 outline-none focus:border-forest-600"></select>
      </div>
    </div>
    <div>
      <label class="block text-sm font-medium text-ink/70 mb-1.5">Department</label>
      <select id="ef-s-department" class="w-full px-3.5 py-2.5 rounded-lg border border-ink/10 outline-none focus:border-forest-600"></select>
    </div>
    <div>
      <label class="block text-sm font-medium text-ink/70 mb-1.5">Guardian name</label>
      <input id="ef-s-guardian-name" value="${escapeHtml(s.guardian_name || "")}" class="w-full px-3.5 py-2.5 rounded-lg border border-ink/10 outline-none focus:border-forest-600" />
    </div>
    <div class="grid grid-cols-2 gap-3">
      <div>
        <label class="block text-sm font-medium text-ink/70 mb-1.5">Guardian phone</label>
        <input id="ef-s-guardian-phone" value="${escapeHtml(s.guardian_phone || "")}" class="w-full px-3.5 py-2.5 rounded-lg border border-ink/10 outline-none focus:border-forest-600" />
      </div>
      <div>
        <label class="block text-sm font-medium text-ink/70 mb-1.5">Guardian email</label>
        <input id="ef-s-guardian-email" type="email" value="${escapeHtml(s.guardian_email || "")}" class="w-full px-3.5 py-2.5 rounded-lg border border-ink/10 outline-none focus:border-forest-600" />
      </div>
    </div>
  `;
}

function updateEditArmDeptOptions(selectedArm = "", selectedDept = "") {
  const classId = document.getElementById("ef-s-class").value;
  const cls = CLASSES_CACHE.find((c) => c.$id === classId);
  const armSel = document.getElementById("ef-s-arm");
  const deptSel = document.getElementById("ef-s-department");
  armSel.innerHTML = `<option value="">—</option>` + (cls?.arms || []).map((a) => `<option ${a === selectedArm ? "selected" : ""}>${escapeHtml(a)}</option>`).join("");
  deptSel.innerHTML = `<option value="">—</option>` + (cls?.departments || []).map((d) => `<option ${d === selectedDept ? "selected" : ""}>${escapeHtml(d)}</option>`).join("");
}

function editStudent(id) {
  const s = STUDENTS_CACHE.find((x) => x.$id === id);
  if (!s) return;
  openEditModal("student", `Edit ${s.full_name}`, studentEditBodyHtml(s), { id });
  document.getElementById("ef-s-class").addEventListener("change", () => updateEditArmDeptOptions());
  updateEditArmDeptOptions(s.arm, s.department);
  wirePhotoPreview("ef-s-photo", "ef-s-photo-preview");
}

async function saveStudentEdit(id) {
  const fullName = document.getElementById("ef-s-name").value.trim();
  const classId = document.getElementById("ef-s-class").value;
  const cls = CLASSES_CACHE.find((c) => c.$id === classId);
  const arm = document.getElementById("ef-s-arm").value;
  const department = document.getElementById("ef-s-department").value;
  const guardianName = document.getElementById("ef-s-guardian-name").value.trim();
  const guardianPhone = document.getElementById("ef-s-guardian-phone").value.trim();
  const guardianEmail = document.getElementById("ef-s-guardian-email").value.trim();

  const data = {
    full_name: fullName,
    class_id: classId,
    class_name: cls?.name || "",
    arm,
    department,
    subjects: cls?.subjects || [],
    guardian_name: guardianName,
    guardian_phone: guardianPhone,
    guardian_email: guardianEmail,
  };
  const photoFile = document.getElementById("ef-s-photo")?.files?.[0];
  const removePhoto = document.getElementById("ef-s-photo-remove")?.checked;
  if (photoFile) data.photo = photoFile;
  else if (removePhoto) data.photo = null;

  await databases.updateDocument(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.students, id, data);

  toast("Student updated.");
  await loadStudents(document.getElementById("student-search").value);
  await loadStats();
}

async function deleteStudent(id) {
  const s = STUDENTS_CACHE.find((x) => x.$id === id);
  if (!s) return;
  const ok = await confirmModal({
    title: `Delete ${s.full_name}?`,
    message: `This removes their login (${s.school_id}) and all their data. This cannot be undone.`,
    confirmLabel: "Delete student",
    danger: true,
  });
  if (!ok) return;

  try {
    await deleteAccount("student", id);
    toast("Student deleted.");
    await loadStudents(document.getElementById("student-search").value);
    await loadStats();
  } catch (err) {
    console.error(err);
    toast(err.message || "Could not delete student.", "error");
  }
}

/* ---------- Staff ---------- */
async function loadStaff(searchTerm = "") {
  let data;
  try {
    const res = await databases.listDocuments(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.staff, [Query.orderDesc("$createdAt"), Query.limit(100)]);
    data = res.documents;
  } catch (err) {
    console.error(err);
    return;
  }
  STAFF_CACHE = data;

  let rows = data;
  if (searchTerm) {
    const t = searchTerm.toLowerCase();
    rows = rows.filter((r) =>
      r.full_name.toLowerCase().includes(t) ||
      r.school_id.toLowerCase().includes(t) ||
      (r.position || "").toLowerCase().includes(t)
    );
  }

  document.getElementById("staff-table").innerHTML = rows.map((r) => `
    <tr class="border-b border-ink/5">
      <td class="py-2.5 pr-3">
        <button type="button" class="flex items-center gap-2.5 text-left hover:text-forest-700" onclick="viewStaff('${r.$id}')">
          ${avatarHtml(r, { size: 40 })}
          <span>${escapeHtml(r.full_name)}</span>
        </button>
      </td>
      <td class="py-2.5 pr-3 font-idmono text-xs">${escapeHtml(r.school_id)}</td>
      <td class="py-2.5 pr-3">${escapeHtml(r.position || "—")}</td>
      <td class="py-2.5 pr-3">${(r.classes || []).map(escapeHtml).join(", ") || "—"}</td>
      <td class="py-2.5 pr-3">
        <div class="flex gap-3">
          <button type="button" class="inline-flex items-center gap-1 bg-forest-800 text-white text-xs font-semibold px-2.5 py-1.5 rounded-lg lift" onclick="viewStaff('${r.$id}')">View</button>
          <button type="button" class="text-forest-700 hover:underline" onclick="editStaff('${r.$id}')">Edit</button>
          <button type="button" class="text-forest-700 hover:underline" onclick="downloadStaffIdCardFor(STAFF_CACHE.find(x => x.$id === '${r.$id}'))">ID card</button>
          <button type="button" class="text-red-600 hover:underline" onclick="deleteStaff('${r.$id}')">Delete</button>
        </div>
      </td>
    </tr>
  `).join("") || `<tr><td colspan="5" class="py-4 text-ink/40 text-sm">No staff match your search.</td></tr>`;
}

document.getElementById("staff-search")?.addEventListener("input", (e) => loadStaff(e.target.value));

document.getElementById("staff-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = e.target.querySelector("button");
  btn.disabled = true;
  btn.textContent = "Creating...";

  try {
    const fullName = document.getElementById("st-name").value.trim();
    const position = document.getElementById("st-position").value.trim();
    const classes = [...document.querySelectorAll(".st-class-check:checked")].map((cb) => cb.value);
    const subjects = [...document.querySelectorAll(".st-subject-check:checked")].map((cb) => cb.value);

    const { schoolId, userId, qrSecret } = await createAccount("staff", { fullName, position, classes, subjects });

    const photoFile = document.getElementById("st-photo").files?.[0];
    if (photoFile) {
      try {
        await databases.updateDocument(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.staff, userId, { photo: photoFile });
      } catch (photoErr) {
        console.error(photoErr);
        toast("Staff member added, but the photo couldn't be uploaded.", "error");
      }
    }

    showIdCreationModal({
      name: fullName,
      meta: position || "Staff",
      idValue: schoolId,
      cardLabel: "Staff ID Card",
      idLabel: "Staff ID",
      photoFile,
      qrPayload: qrSecret ? JSON.stringify({ id: userId, secret: qrSecret }) : "",
    });

    e.target.reset();
    document.getElementById("st-photo-preview").textContent = "No photo";
    document.querySelectorAll(".st-class-check, .st-subject-check").forEach((cb) => {
      cb.closest("label").classList.remove("pill-green");
      cb.closest("label").classList.add("pill-gray");
    });
    await loadStaff();
    await loadStats();
    toast("Staff member added.");
  } catch (err) {
    console.error(err);
    const message = isRateLimitError(err)
      ? "Too many account creations at once. Wait a moment and try again."
      : err.message === "Another account creation is already in progress. Wait for it to finish."
        ? err.message
        : err.message || "Couldn't add staff. See console for details.";
    toast(message, "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Add staff & generate ID";
  }
});

/** Every value a staff CSV row's "classes" column is allowed to use:
 * the bare class name for classes with no arms, or "ClassName (Arm)"
 * for classes that have them — same set the Add Staff pill-checkboxes
 * offer, just as plain strings for validation. */
function validStaffClassAssignments() {
  const set = new Set();
  CLASSES_CACHE.forEach((c) => {
    (c.arms && c.arms.length ? c.arms.map((a) => formatClassAssignment(c.name, a)) : [c.name]).forEach((v) => set.add(v.toLowerCase()));
  });
  return set;
}

function validStaffSubjects() {
  const set = new Set();
  CLASSES_CACHE.forEach((c) => (c.subjects || []).forEach((s) => set.add(s.toLowerCase())));
  return set;
}

document.getElementById("staff-csv-template")?.addEventListener("click", () => {
  downloadCsvTemplate("staff-template.csv", ["full_name", "position", "classes", "subjects"], [
    ["Ngozi Eze", "Class Teacher", "JSS1 (A)", "Mathematics;English"],
    ["Sam Okafor", "Subject Teacher", "SS2;SS3", "Biology"],
  ]);
});

document.getElementById("staff-csv-upload")?.addEventListener("click", async () => {
  const fileInput = document.getElementById("staff-csv-file");
  const file = fileInput.files?.[0];
  if (!file) { toast("Choose a CSV file first.", "error"); return; }

  const btn = document.getElementById("staff-csv-upload");
  const statusEl = document.getElementById("staff-csv-status");
  const resultsEl = document.getElementById("staff-csv-results");
  btn.disabled = true;
  btn.textContent = "Uploading...";
  statusEl.classList.remove("hidden");
  statusEl.className = "text-xs mt-2";
  statusEl.textContent = "Reading CSV...";
  resultsEl.innerHTML = "";

  try {
    const text = await readFileAsText(file);
    const rows = parseCsvFile(text);
    if (rows.length === 0) {
      statusEl.className = "text-xs mt-2 text-red-600";
      statusEl.textContent = "No rows found in that file.";
      return;
    }

    const validClasses = validStaffClassAssignments();
    const validSubjects = validStaffSubjects();

    const results = await bulkCreateAccounts("staff", rows, (row) => {
      const fullName = (row.full_name || "").trim();
      if (!fullName) throw new Error("Missing full_name.");
      const classes = splitSemicolonList(row.classes);
      const badClass = classes.find((c) => !validClasses.has(c.toLowerCase()));
      if (badClass) throw new Error(`Class "${badClass}" not recognized.`);
      const subjects = splitSemicolonList(row.subjects);
      const badSubject = subjects.find((s) => !validSubjects.has(s.toLowerCase()));
      if (badSubject) throw new Error(`Subject "${badSubject}" not recognized.`);
      return { fullName, position: (row.position || "").trim(), classes, subjects };
    }, (done, total) => { statusEl.textContent = `Adding ${done} of ${total}...`; });

    resultsEl.innerHTML = renderBulkResultsHtml(results);
    statusEl.classList.add("hidden");
    fileInput.value = "";
    await loadStaff();
    await loadStats();
    toast("Bulk staff upload finished.");
  } catch (err) {
    console.error(err);
    statusEl.className = "text-xs mt-2 text-red-600";
    statusEl.textContent = "Couldn't read that file.";
  } finally {
    btn.disabled = false;
    btn.textContent = "Upload CSV";
  }
});

function staffEditBodyHtml(st) {
  return `
    <div>
      <label class="block text-sm font-medium text-ink/70 mb-1.5">Full name</label>
      <input id="ef-st-name" required value="${escapeHtml(st.full_name)}" class="w-full px-3.5 py-2.5 rounded-lg border border-ink/10 outline-none focus:border-forest-600" />
    </div>
    ${photoEditFieldHtml(st, "ef-st-photo")}
    <div>
      <label class="block text-sm font-medium text-ink/70 mb-1.5">Position</label>
      <input id="ef-st-position" value="${escapeHtml(st.position || "")}" class="w-full px-3.5 py-2.5 rounded-lg border border-ink/10 outline-none focus:border-forest-600" />
    </div>
    <div>
      <label class="block text-sm font-medium text-ink/70 mb-1.5">Assigned classes</label>
      <div id="ef-st-classes" class="flex flex-wrap gap-2 p-3 rounded-lg border border-ink/10 min-h-[48px]">
        ${renderClassAssignmentOptionsHtml(st.classes || [], "ef-st-class-check")}
      </div>
    </div>
    <div>
      <label class="block text-sm font-medium text-ink/70 mb-1.5">Assigned subjects</label>
      <div id="ef-st-subjects" class="flex flex-wrap gap-2 p-3 rounded-lg border border-ink/10 min-h-[48px]">
        ${renderSubjectAssignmentOptionsHtml(st.subjects || [], "ef-st-subject-check")}
      </div>
    </div>
  `;
}

function editStaff(id) {
  const st = STAFF_CACHE.find((x) => x.$id === id);
  if (!st) return;
  openEditModal("staff", `Edit ${st.full_name}`, staffEditBodyHtml(st), { id });
  attachPillToggle(".ef-st-class-check, .ef-st-subject-check");
  wirePhotoPreview("ef-st-photo", "ef-st-photo-preview");
}

async function saveStaffEdit(id) {
  const fullName = document.getElementById("ef-st-name").value.trim();
  const position = document.getElementById("ef-st-position").value.trim();
  const classes = [...document.querySelectorAll(".ef-st-class-check:checked")].map((cb) => cb.value);
  const subjects = [...document.querySelectorAll(".ef-st-subject-check:checked")].map((cb) => cb.value);

  const data = { full_name: fullName, position, classes, subjects };
  const photoFile = document.getElementById("ef-st-photo")?.files?.[0];
  const removePhoto = document.getElementById("ef-st-photo-remove")?.checked;
  if (photoFile) data.photo = photoFile;
  else if (removePhoto) data.photo = null;

  await databases.updateDocument(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.staff, id, data);
  toast("Staff member updated.");
  await loadStaff(document.getElementById("staff-search")?.value || "");
  await loadStats();
}

async function deleteStaff(id) {
  const st = STAFF_CACHE.find((x) => x.$id === id);
  if (!st) return;
  const ok = await confirmModal({
    title: `Delete ${st.full_name}?`,
    message: `This removes their login (${st.school_id}) and staff access. This cannot be undone.`,
    confirmLabel: "Delete staff",
    danger: true,
  });
  if (!ok) return;

  try {
    await deleteAccount("staff", id);
    toast("Staff member deleted.");
    await loadStaff(document.getElementById("staff-search")?.value || "");
    await loadStats();
  } catch (err) {
    console.error(err);
    toast(err.message || "Could not delete staff member.", "error");
  }
}

/* ---------- Scores overview ---------- */
async function loadScores() {
  const classId = document.getElementById("sc-class").value;
  const className = CLASSES_CACHE.find((c) => c.$id === classId)?.name;
  const arm = document.getElementById("sc-arm")?.value || "";
  const subject = document.getElementById("sc-subject").value;
  const term = document.getElementById("sc-term").value;
  const searchTerm = document.getElementById("sc-search")?.value || "";

  const filters = [Query.equal("term", term), Query.orderAsc("position"), Query.limit(200)];
  if (className) filters.push(Query.equal("class_name", className));
  if (subject) filters.push(Query.equal("subject", subject));

  try {
    const { documents: data } = await databases.listDocuments(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.scores, filters);
    SCORES_CACHE = data;

    let rows = data;
    // Scores don't store an arm of their own — narrow by arm using each
    // score's linked student record instead (class_name alone can span
    // several arms).
    if (arm) {
      if (STUDENTS_CACHE.length === 0) await loadStudents();
      rows = rows.filter((r) => STUDENTS_CACHE.find((s) => s.$id === r.student_auth_id)?.arm === arm);
    }
    if (searchTerm) {
      const t = searchTerm.toLowerCase();
      rows = rows.filter((r) =>
        (r.student_name || "").toLowerCase().includes(t) ||
        (r.student_id || "").toLowerCase().includes(t)
      );
    }

    document.getElementById("scores-table").innerHTML = rows.map((r) => `
      <tr class="border-b border-ink/5">
        <td class="py-2.5 pr-3">${escapeHtml(r.student_name || r.student_id)}</td>
        <td class="py-2.5 pr-3">${r.ca1 ?? "—"}</td>
        <td class="py-2.5 pr-3">${r.ca2 ?? "—"}</td>
        <td class="py-2.5 pr-3">${r.exam ?? "—"}</td>
        <td class="py-2.5 pr-3 font-semibold">${r.total ?? "—"}</td>
        <td class="py-2.5 pr-3"><span class="pill pill-green">${escapeHtml(r.grade ?? "—")}</span></td>
        <td class="py-2.5 pr-3">${r.position ?? "—"}</td>
        <td class="py-2.5 pr-3">
          <div class="flex gap-3">
            <button type="button" class="text-forest-700 hover:underline" onclick="editScore('${r.$id}')">Edit</button>
            <button type="button" class="text-red-600 hover:underline" onclick="deleteScore('${r.$id}')">Delete</button>
          </div>
        </td>
      </tr>
    `).join("") || `<tr><td colspan="8" class="py-4 text-ink/40 text-sm">No scores match this filter.</td></tr>`;
  } catch (err) {
    console.error(err);
  }
}
document.getElementById("sc-class")?.addEventListener("change", () => {
  populateArmSelect("sc-arm", document.getElementById("sc-class").value);
  loadScores();
});
["sc-arm", "sc-subject", "sc-term"].forEach((id) => {
  document.getElementById(id).addEventListener("change", loadScores);
});
document.getElementById("sc-search")?.addEventListener("input", debounce(loadScores, 250));

/* ---------- Analytics ---------- */
const TERM_ORDER = ["First Term", "Second Term", "Third Term"];
const GRADE_COLORS = { A: "#3c7360", B: "#5c8f79", C: "#c9a227", D: "#d97a3c", E: "#c9622c", F: "#b3392c" };
/* ---------- Security / device alerts ---------- */
async function loadDeviceAlerts() {
  const tbody = document.getElementById("security-table");
  const emptyEl = document.getElementById("security-empty");
  try {
    const { documents } = await databases.listDocuments(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.deviceAlerts, [
      Query.orderDesc("$createdAt"),
      Query.limit(100),
    ]);
    if (!documents.length) {
      tbody.innerHTML = "";
      emptyEl.classList.remove("hidden");
      return;
    }
    emptyEl.classList.add("hidden");
    tbody.innerHTML = documents.map((a) => `
      <tr class="border-b border-ink/5">
        <td class="py-2 pr-3 text-ink/60">${new Date(a.$createdAt).toLocaleString()}</td>
        <td class="py-2 pr-3 font-medium">${escapeHtml(a.full_name || "—")}</td>
        <td class="py-2 pr-3 font-idmono">${escapeHtml(a.school_id || "—")}</td>
        <td class="py-2 pr-3 capitalize">${escapeHtml(a.role || "—")}</td>
      </tr>
    `).join("");
  } catch (err) {
    console.error(err);
    toast("Couldn't load device alerts.", "error");
  }
}

let analyticsCharts = {}; // keyed by canvas id, so we can destroy before redrawing

function renderChart(canvasId, config) {
  const canvas = document.getElementById(canvasId);
  if (!canvas) return;
  if (analyticsCharts[canvasId]) analyticsCharts[canvasId].destroy();
  analyticsCharts[canvasId] = new Chart(canvas.getContext("2d"), config);
}

/** Class performance: average score per subject + grade distribution,
 * for whichever class/term is selected (class blank = whole school). */
async function loadAnalytics() {
  const classId = document.getElementById("an-class").value;
  const className = CLASSES_CACHE.find((c) => c.$id === classId)?.name;
  const arm = document.getElementById("an-arm")?.value || "";
  const term = document.getElementById("an-term").value;

  const filters = [Query.equal("term", term), Query.limit(500)];
  if (className) filters.push(Query.equal("class_name", className));

  let data;
  try {
    const res = await databases.listDocuments(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.scores, filters);
    data = res.documents;
  } catch (err) {
    console.error(err);
    return;
  }

  if (arm) {
    if (STUDENTS_CACHE.length === 0) await loadStudents();
    data = data.filter((r) => STUDENTS_CACHE.find((s) => s.$id === r.student_auth_id)?.arm === arm);
  }

  const emptyEl = document.getElementById("an-empty");
  const contentEl = document.getElementById("an-content");
  if (data.length === 0) {
    emptyEl.classList.remove("hidden");
    contentEl.classList.add("hidden");
    document.getElementById("an-stats").innerHTML = "";
    return;
  }
  emptyEl.classList.add("hidden");
  contentEl.classList.remove("hidden");

  // Average total score per subject
  const bySubject = {};
  data.forEach((r) => {
    if (!bySubject[r.subject]) bySubject[r.subject] = [];
    bySubject[r.subject].push(Number(r.total) || 0);
  });
  const subjects = Object.keys(bySubject).sort();
  const subjectAverages = subjects.map((s) => bySubject[s].reduce((a, b) => a + b, 0) / bySubject[s].length);

  renderChart("chart-subject-avg", {
    type: "bar",
    data: {
      labels: subjects,
      datasets: [{ label: "Average score", data: subjectAverages, backgroundColor: "#3c7360", borderRadius: 6 }],
    },
    options: {
      responsive: true, maintainAspectRatio: false,
      scales: { y: { beginAtZero: true, max: 100 } },
      plugins: { legend: { display: false } },
    },
  });

  // Grade distribution across every score in this filter
  const gradeCounts = {};
  data.forEach((r) => {
    const g = r.grade || "—";
    gradeCounts[g] = (gradeCounts[g] || 0) + 1;
  });
  const grades = Object.keys(gradeCounts).sort();

  renderChart("chart-grade-dist", {
    type: "doughnut",
    data: {
      labels: grades,
      datasets: [{ data: grades.map((g) => gradeCounts[g]), backgroundColor: grades.map((g) => GRADE_COLORS[g] || "#8fab9c") }],
    },
    options: { responsive: true, maintainAspectRatio: false, plugins: { legend: { position: "bottom" } } },
  });

  // Quick stats strip
  const overallAvg = (data.reduce((sum, r) => sum + (Number(r.total) || 0), 0) / data.length).toFixed(1);
  const topSubject = subjects[subjectAverages.indexOf(Math.max(...subjectAverages))];
  const weakestSubject = subjects[subjectAverages.indexOf(Math.min(...subjectAverages))];
  document.getElementById("an-stats").innerHTML = `
    <div><p class="text-ink/50 mb-1">Overall average</p><p class="font-display font-bold text-lg">${overallAvg}</p></div>
    <div><p class="text-ink/50 mb-1">Strongest subject</p><p class="font-display font-bold text-lg">${escapeHtml(topSubject)}</p></div>
    <div><p class="text-ink/50 mb-1">Needs attention</p><p class="font-display font-bold text-lg">${escapeHtml(weakestSubject)}</p></div>
  `;
}

/** Fills the student picker for the trend chart (loads STUDENTS_CACHE
 * if the Students tab hasn't been visited yet this session). */
async function populateAnalyticsStudents() {
  if (STUDENTS_CACHE.length === 0) await loadStudents();
  const sel = document.getElementById("an-student");
  const current = sel.value;
  sel.innerHTML = `<option value="">Pick a student…</option>` + STUDENTS_CACHE
    .map((s) => `<option value="${s.$id}">${escapeHtml(s.full_name)} (${escapeHtml(s.school_id)})</option>`)
    .join("");
  sel.value = current;
}

/** One student's total score per subject, across all three terms —
 * shows whether they're trending up, flat, or down over the session. */
async function loadStudentTrend() {
  const studentId = document.getElementById("an-student").value;
  const emptyEl = document.getElementById("an-student-empty");
  const contentEl = document.getElementById("an-student-content");

  if (!studentId) {
    emptyEl.classList.remove("hidden");
    contentEl.classList.add("hidden");
    return;
  }

  let data;
  try {
    const res = await databases.listDocuments(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.scores, [
      Query.equal("student_auth_id", studentId),
      Query.limit(200),
    ]);
    data = res.documents;
  } catch (err) {
    console.error(err);
    return;
  }

  if (data.length === 0) {
    emptyEl.classList.remove("hidden");
    emptyEl.textContent = "No scores published for this student yet.";
    contentEl.classList.add("hidden");
    return;
  }
  emptyEl.classList.add("hidden");
  contentEl.classList.remove("hidden");

  const subjects = [...new Set(data.map((r) => r.subject))].sort();
  const palette = ["#3c7360", "#c9a227", "#d97a3c", "#5c8f79", "#8fab9c", "#b3392c"];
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

  renderChart("chart-student-trend", {
    type: "line",
    data: { labels: TERM_ORDER, datasets },
    options: {
      responsive: true, maintainAspectRatio: false,
      scales: { y: { beginAtZero: true, max: 100 } },
    },
  });
}

document.getElementById("an-class")?.addEventListener("change", () => {
  populateArmSelect("an-arm", document.getElementById("an-class").value);
  loadAnalytics();
});
["an-arm", "an-term"].forEach((id) => {
  document.getElementById(id)?.addEventListener("change", loadAnalytics);
});
document.getElementById("an-student")?.addEventListener("change", loadStudentTrend);

function scoreEditBodyHtml(sc) {
  return `
    <div>
      <p class="text-sm font-medium text-ink/70 mb-1">${escapeHtml(sc.student_name || sc.student_id)}</p>
      <p class="text-xs text-ink/40">${escapeHtml(sc.subject)} · ${escapeHtml(sc.term)}</p>
    </div>
    <div class="grid grid-cols-3 gap-3">
      <div>
        <label class="block text-sm font-medium text-ink/70 mb-1.5">CA1</label>
        <input id="ef-sc-ca1" type="number" min="0" max="100" value="${sc.ca1 ?? 0}" class="w-full px-3.5 py-2.5 rounded-lg border border-ink/10 outline-none focus:border-forest-600" />
      </div>
      <div>
        <label class="block text-sm font-medium text-ink/70 mb-1.5">CA2</label>
        <input id="ef-sc-ca2" type="number" min="0" max="100" value="${sc.ca2 ?? 0}" class="w-full px-3.5 py-2.5 rounded-lg border border-ink/10 outline-none focus:border-forest-600" />
      </div>
      <div>
        <label class="block text-sm font-medium text-ink/70 mb-1.5">Exam</label>
        <input id="ef-sc-exam" type="number" min="0" max="100" value="${sc.exam ?? 0}" class="w-full px-3.5 py-2.5 rounded-lg border border-ink/10 outline-none focus:border-forest-600" />
      </div>
    </div>
    <div>
      <label class="block text-sm font-medium text-ink/70 mb-1.5">Teacher's remark</label>
      <textarea id="ef-sc-teacher-remark" rows="2" class="w-full px-3.5 py-2.5 rounded-lg border border-ink/10 outline-none focus:border-forest-600">${escapeHtml(sc.teacher_remark || "")}</textarea>
    </div>
    <div>
      <label class="block text-sm font-medium text-ink/70 mb-1.5">Admin's remark</label>
      <textarea id="ef-sc-admin-remark" rows="2" class="w-full px-3.5 py-2.5 rounded-lg border border-ink/10 outline-none focus:border-forest-600">${escapeHtml(sc.admin_remark || "")}</textarea>
    </div>
    <p class="text-xs text-ink/50">Total and grade recalculate automatically from CA1 + CA2 + Exam. Positions for the rest of the class are not recalculated automatically — use the Staff Portal's Save Scores to refresh rankings after an edit like this.</p>
  `;
}

function editScore(id) {
  const sc = SCORES_CACHE.find((x) => x.$id === id);
  if (!sc) return;
  openEditModal("score", `Edit score — ${sc.student_name || sc.student_id}`, scoreEditBodyHtml(sc), { id });
}

async function saveScoreEdit(id) {
  const ca1 = parseFloat(document.getElementById("ef-sc-ca1").value) || 0;
  const ca2 = parseFloat(document.getElementById("ef-sc-ca2").value) || 0;
  const exam = parseFloat(document.getElementById("ef-sc-exam").value) || 0;
  const teacherRemark = document.getElementById("ef-sc-teacher-remark").value.trim();
  const adminRemark = document.getElementById("ef-sc-admin-remark").value.trim();
  const total = ca1 + ca2 + exam;
  const grade = computeGrade(total);

  await databases.updateDocument(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.scores, id, {
    ca1, ca2, exam, total, grade,
    teacher_remark: teacherRemark,
    admin_remark: adminRemark,
  });

  toast("Score updated.");
  await loadScores();
}

async function deleteScore(id) {
  const sc = SCORES_CACHE.find((x) => x.$id === id);
  if (!sc) return;
  const ok = await confirmModal({
    title: "Delete this score?",
    message: `The ${sc.subject} score for ${sc.student_name || sc.student_id} (${sc.term}) will be permanently removed. This cannot be undone.`,
    confirmLabel: "Delete score",
    danger: true,
  });
  if (!ok) return;

  try {
    await databases.deleteDocument(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.scores, id);
    toast("Score deleted.");
    await loadScores();
  } catch (err) {
    console.error(err);
    toast(err.message || "Could not delete score. Make sure the scores collection grants delete(\"team:admins\").", "error");
  }
}

/* ---------- Library (admin-uploaded materials) ---------- */
async function loadMaterials() {
  const searchTerm = document.getElementById("lib-search")?.value || "";
  let data;
  try {
    const res = await databases.listDocuments(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.materials, [Query.orderDesc("$createdAt"), Query.limit(100)]);
    data = res.documents;
  } catch (err) {
    console.error(err);
    document.getElementById("materials-list").innerHTML = `<p class="text-sm text-red-600">Couldn't load materials. Make sure the "materials" collection and storage bucket exist (see setup guide).</p>`;
    return;
  }
  MATERIALS_CACHE = data;

  let rows = data;
  if (searchTerm) {
    const t = searchTerm.toLowerCase();
    rows = rows.filter((m) =>
      m.title.toLowerCase().includes(t) ||
      (m.subject || "").toLowerCase().includes(t) ||
      (m.class_name || "").toLowerCase().includes(t)
    );
  }

  document.getElementById("materials-list").innerHTML = rows.map((m) => `
    <div class="border border-ink/10 rounded-xl p-4">
      <div class="flex items-start justify-between gap-3">
        <div>
          <p class="font-display font-semibold">${escapeHtml(m.title)}</p>
          <p class="text-xs text-ink/50 mt-1">${escapeHtml(m.subject || "No subject")}${m.class_name ? " · " + escapeHtml(m.class_name) : " · All classes"}</p>
          ${m.description ? `<p class="text-sm text-ink/70 mt-2">${escapeHtml(m.description)}</p>` : ""}
          <p class="text-xs text-ink/40 mt-2 font-idmono">${escapeHtml(m.file_name || "")}</p>
        </div>
        <div class="flex flex-col items-end gap-1.5 shrink-0 text-xs font-medium">
          <a href="${materialFileUrl(m)}" target="_blank" rel="noopener" class="text-forest-700 hover:underline">View</a>
          <button type="button" class="text-red-600 hover:underline" onclick="deleteMaterial('${m.$id}')">Delete</button>
        </div>
      </div>
    </div>
  `).join("") || `<p class="text-sm text-ink/40">No materials uploaded yet.</p>`;
}

document.getElementById("lib-search")?.addEventListener("input", debounce(loadMaterials, 250));

document.getElementById("material-form")?.addEventListener("submit", async (e) => {
  e.preventDefault();
  const btn = document.getElementById("material-submit-btn");
  const title = document.getElementById("lib-title").value.trim();
  const description = document.getElementById("lib-description").value.trim();
  const subject = document.getElementById("lib-subject").value.trim();
  const className = document.getElementById("lib-class").value;
  const fileInput = document.getElementById("lib-file");
  const file = fileInput.files[0];

  if (!file) {
    toast("Choose a file to upload.", "error");
    return;
  }

  btn.disabled = true;
  btn.textContent = "Uploading...";

  try {
    // PocketBase stores the file directly on the record via a "file"
    // field (no separate Storage bucket + two-step upload the way
    // Appwrite needed) — so this is a single create() call with a
    // FormData body instead of an upload followed by a document create.
    const form = new FormData();
    form.append("title", title);
    form.append("description", description);
    form.append("subject", subject);
    form.append("class_name", className);
    form.append("file_name", file.name);
    form.append("uploaded_by", "Admin");
    form.append("file", file);

    await pb.collection(POCKETBASE_CONFIG.collections.materials).create(form, { requestKey: null });

    toast("Material uploaded.");
    e.target.reset();
    await loadMaterials();
  } catch (err) {
    console.error(err);
    toast(err.message || "Couldn't upload material. See console for details.", "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Upload material";
  }
});

async function deleteMaterial(id) {
  const m = MATERIALS_CACHE.find((x) => x.$id === id);
  if (!m) return;
  const ok = await confirmModal({
    title: `Delete "${m.title}"?`,
    message: "This removes it from every student's Digital Library. This cannot be undone.",
    confirmLabel: "Delete material",
    danger: true,
  });
  if (!ok) return;

  try {
    // Deleting the record also removes its attached file — PocketBase
    // manages storage per-field, so there's no separate bucket file
    // to clean up the way Appwrite needed.
    await databases.deleteDocument(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.materials, id);
    toast("Material deleted.");
    await loadMaterials();
  } catch (err) {
    console.error(err);
    toast(err.message || "Could not delete material.", "error");
  }
}

/* ---------- Messages ---------- */
document.getElementById("m-scope").addEventListener("change", (e) => {
  document.getElementById("m-target-wrap").classList.toggle("hidden", e.target.value === "school");
});

async function loadMessages() {
  let data;
  try {
    const res = await databases.listDocuments(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.messages, [Query.orderDesc("$createdAt"), Query.limit(30)]);
    data = res.documents;
  } catch (err) {
    console.error(err);
    return;
  }

  document.getElementById("messages-list").innerHTML = data.map((m) => `
    <div class="border border-ink/10 rounded-xl p-4">
      <div class="flex items-center justify-between mb-1">
        <span class="pill pill-green">${escapeHtml(m.scope)}${m.target ? ": " + escapeHtml(m.target) : ""}</span>
        <span class="text-xs text-ink/40">${new Date(m.$createdAt).toLocaleDateString()}</span>
      </div>
      <p class="text-sm text-ink/80">${escapeHtml(m.content)}</p>
    </div>
  `).join("") || `<p class="text-sm text-ink/40">No messages sent yet.</p>`;
}

document.getElementById("message-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const scope = document.getElementById("m-scope").value;
  const target = document.getElementById("m-target").value.trim();
  const content = document.getElementById("m-content").value.trim();

  try {
    await databases.createDocument(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.messages, ID.unique(), {
      scope,
      target: scope === "school" ? "" : target,
      content,
      from_name: "Admin",
    });
    toast("Message sent.");
    e.target.reset();
    document.getElementById("m-target-wrap").classList.add("hidden");
    await loadMessages();
  } catch (err) {
    console.error(err);
    toast("Couldn't send message.", "error");
  }
});

/* ---------- Boot ---------- */
(async function init() {
  const session = await requireSession("admin");
  if (!session) return;
  ADMIN_PROFILE = session.profile;
  {
    const t = currentTermInfo();
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    set("top-term", `${t.term} · ${t.session}`);
    set("adm-greeting", greeting());
    const nameParts = (ADMIN_PROFILE.full_name || ADMIN_PROFILE.name || "Admin").split(/\s+/).filter(Boolean);
    const honorific = /^(mr|mrs|ms|miss|dr|prof|engr|chief|pastor|rev)\.?$/i;
    set("adm-name", (nameParts.length > 1 && honorific.test(nameParts[0]) ? nameParts.slice(0, 2).join(" ") : nameParts[0]) || "Admin");
    set("adm-hero-date", new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric" }));
  }
  initTabRouter("overview");
  await Promise.all([loadStats(), loadClasses(), loadStudents(), loadStaff(), loadMessages()]);

  // Live updates: if this admin has the console open in two tabs, or
  // another admin is editing at the same time, reflect changes to
  // classes/students/staff as soon as they happen rather than
  // requiring a manual refresh. Skips re-rendering the edit modal
  // itself so an in-progress edit isn't yanked out from under you.
  subscribeToCollection(POCKETBASE_CONFIG.collections.classes, () => {
    if (EDIT_CONTEXT?.type !== "class") loadClasses();
    loadStats();
  });
  subscribeToCollection(POCKETBASE_CONFIG.collections.students, () => {
    if (EDIT_CONTEXT?.type !== "student") loadStudents(document.getElementById("student-search").value);
    loadStats();
  });
  subscribeToCollection(POCKETBASE_CONFIG.collections.staff, () => {
    if (EDIT_CONTEXT?.type !== "staff") loadStaff(document.getElementById("staff-search")?.value || "");
    loadStats();
  });
  subscribeToCollection(POCKETBASE_CONFIG.collections.scores, () => {
    const scoresTabActive = !document.getElementById("tab-scores").classList.contains("hidden");
    if (scoresTabActive && EDIT_CONTEXT?.type !== "score") loadScores();
  });
  subscribeToCollection(POCKETBASE_CONFIG.collections.materials, () => {
    const libraryTabActive = !document.getElementById("tab-library").classList.contains("hidden");
    if (libraryTabActive) loadMaterials();
  });
})();
