/* ============================================================
   staff.html — staff dashboard logic (Appwrite)
   ============================================================ */

let PROFILE = null;
let CURRENT_SCORES = {}; // student_auth_id -> score document
let ENTRY_STUDENTS = []; // students currently shown in the entry sheet, for PDF export + report links
let CLASSES_CACHE = []; // class documents matching this staff member's own assignments only

/* ---------- Tabs ---------- */
function setActiveTab(tab) {
  document.querySelectorAll(".tab-section").forEach((el) => el.classList.add("hidden"));
  document.getElementById(`tab-${tab}`).classList.remove("hidden");

  document.querySelectorAll(".nav-btn").forEach((btn) => btn.classList.toggle("active", btn.dataset.tab === tab));

  const titles = {
    overview: ["Overview", "Your classes and tools for today"],
    scores: ["Enter Scores", "Record scores for your assigned classes"],
    students: ["Add Student", "Add students to a class you're assigned to"],
    messages: ["Message Class", "Reach a class you're assigned to"],
    attendance: ["Attendance", "Daily register for your classes"],
    timetable: ["Timetable", "Weekly timetables for your classes"],
  };
  document.getElementById("page-title").textContent = titles[tab][0];
  document.getElementById("page-subtitle").textContent = titles[tab][1];

  if (tab === "scores") loadEntrySheet();
  if (tab === "attendance" && typeof initStaffAttendance === "function") initStaffAttendance();
  if (tab === "timetable" && typeof initStaffTimetable === "function") initStaffTimetable();
  if (tab === "students") loadStudents(document.getElementById("student-search")?.value || "");

  requestAnimationFrame(refreshNavIndicators);
}

document.querySelectorAll("#sidebar-nav .nav-btn").forEach((btn) => {
  btn.addEventListener("click", () => navigateToTab(btn.dataset.tab));
});

document.getElementById("logout-btn").addEventListener("click", () => confirmLogout("index.html"));
document.getElementById("logout-btn-mobile").addEventListener("click", () => confirmLogout("index.html"));

document.getElementById("download-id-btn").addEventListener("click", () => {
  if (!PROFILE) return;
  downloadStaffIdCardFor(PROFILE);
});

function renderProfile(profile) {
  document.getElementById("p-name").textContent = profile.full_name;
  document.getElementById("p-position").textContent = profile.position || "Staff";
  document.getElementById("p-id").textContent = profile.school_id;

  const photoWrap = document.getElementById("p-photo-wrap");
  const photoUrl = profile.photo ? pb.files.getURL(profile, profile.photo) : "";
  photoWrap.innerHTML = photoUrl
    ? `<img src="${photoUrl}" alt="${escapeHtml(profile.full_name || "")}" class="w-full h-full object-cover cursor-zoom-in" data-photo-view="${escapeHtml(photoUrl)}" data-photo-name="${escapeHtml(profile.full_name || "")}" />`
    : `<div class="w-full h-full grid place-items-center font-display font-bold text-white text-lg" style="background:${avatarColor(profile.$id || profile.full_name || "?")}">${escapeHtml(initials(profile.full_name || "?"))}</div>`;

  document.getElementById("p-classes").innerHTML = (profile.classes || []).map((c) => `<span class="pill pill-green">${c}</span>`).join("") || `<p class="text-sm text-ink/40">None assigned yet.</p>`;
  document.getElementById("p-subjects").innerHTML = (profile.subjects || []).map((s) => `<span class="pill pill-green">${s}</span>`).join("") || `<p class="text-sm text-ink/40">None assigned yet.</p>`;

  const classOpts = (profile.classes || []).map((c) => `<option>${c}</option>`).join("");
  const subjectOpts = (profile.subjects || []).map((s) => `<option>${s}</option>`).join("");
  document.getElementById("e-class").innerHTML = classOpts || `<option value="">No class assigned</option>`;
  document.getElementById("e-subject").innerHTML = subjectOpts || `<option value="">No subject assigned</option>`;

  // Messaging targets a whole class, not a specific arm (the messages
  // collection has no arm field) — so dedupe "JSS1 (A)" / "JSS1 (B)" down
  // to one "JSS1" option. A message to JSS1 reaches all its arms, even if
  // you're only assigned to teach one of them.
  const uniqueClassNames = [...new Set((profile.classes || []).map((c) => parseClassAssignment(c).className))];
  document.getElementById("m-class").innerHTML = uniqueClassNames.map((c) => `<option>${c}</option>`).join("") || `<option value="">No class assigned</option>`;
}

async function loadEntrySheet() {
  const rawClass = document.getElementById("e-class").value;
  const subject = document.getElementById("e-subject").value;
  const term = document.getElementById("e-term").value;
  const table = document.getElementById("entry-table");

  if (!rawClass || !subject) {
    table.innerHTML = `<tr><td colspan="7" class="py-6 text-center text-ink/40 text-sm">Pick a class and subject to begin.</td></tr>`;
    return;
  }

  const { className, arm } = parseClassAssignment(rawClass);

  table.innerHTML = `<tr><td colspan="7" class="py-4"><div class="skeleton h-6 rounded-lg"></div></td></tr>`;

  try {
    // Only students in this class (and this specific arm, if the staff
    // member is assigned to one) who actually offer this subject —
    // Query.contains maps to Appwrite's array "contains" filter.
    const studentFilters = [
      Query.equal("class_name", className),
      Query.contains("subjects", subject),
      Query.orderAsc("full_name"),
      Query.limit(200),
    ];
    if (arm) studentFilters.splice(1, 0, Query.equal("arm", arm));

    const { documents: students } = await databases.listDocuments(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.students, studentFilters);

    const { documents: scores } = await databases.listDocuments(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.scores, [
      Query.equal("class_name", className),
      Query.equal("subject", subject),
      Query.equal("term", term),
      Query.limit(200),
    ]);

    CURRENT_SCORES = {};
    scores.forEach((s) => (CURRENT_SCORES[s.student_auth_id] = s));

    ENTRY_STUDENTS = students;

    if (!students || students.length === 0) {
      table.innerHTML = `<tr><td colspan="7" class="py-6 text-center text-ink/40 text-sm">No students in this class offer this subject yet.</td></tr>`;
      return;
    }

    table.innerHTML = students.map((st) => {
      // Profile documents use documentId == the student's Appwrite user id.
      const existing = CURRENT_SCORES[st.$id];
      return `
        <tr class="border-b border-ink/5" data-auth-id="${st.$id}" data-student-id="${st.school_id}" data-student-name="${st.full_name}">
          <td class="py-2 pr-3">${st.full_name}</td>
          <td class="py-2 pr-3"><input type="number" min="0" max="100" class="ca1-input w-16 px-2 py-1 rounded-lg border border-ink/10 outline-none focus:border-forest-600" value="${existing?.ca1 ?? ""}" /></td>
          <td class="py-2 pr-3"><input type="number" min="0" max="100" class="ca2-input w-16 px-2 py-1 rounded-lg border border-ink/10 outline-none focus:border-forest-600" value="${existing?.ca2 ?? ""}" /></td>
          <td class="py-2 pr-3"><input type="number" min="0" max="100" class="exam-input w-16 px-2 py-1 rounded-lg border border-ink/10 outline-none focus:border-forest-600" value="${existing?.exam ?? ""}" /></td>
          <td class="py-2 pr-3 total-cell font-semibold">${existing?.total ?? "—"}</td>
          <td class="py-2 pr-3 grade-cell">${existing?.grade ? `<span class="pill pill-green">${existing.grade}</span>` : "—"}</td>
          <td class="py-2 pr-3"><button type="button" class="text-forest-700 hover:underline text-xs font-medium" onclick="downloadEntryStudentReport('${st.$id}')">Report</button></td>
        </tr>
      `;
    }).join("");

    table.querySelectorAll("input").forEach((input) => {
      input.addEventListener("input", (e) => {
        const row = e.target.closest("tr");
        const ca1 = parseFloat(row.querySelector(".ca1-input").value) || 0;
        const ca2 = parseFloat(row.querySelector(".ca2-input").value) || 0;
        const exam = parseFloat(row.querySelector(".exam-input").value) || 0;
        const total = ca1 + ca2 + exam;
        row.querySelector(".total-cell").textContent = total;
        row.querySelector(".grade-cell").innerHTML = `<span class="pill pill-green">${computeGrade(total)}</span>`;
      });
    });
  } catch (err) {
    console.error(err);
    ENTRY_STUDENTS = [];
    table.innerHTML = `<tr><td colspan="7" class="py-6 text-center text-red-600 text-sm">Couldn't load the class list.</td></tr>`;
  }
}

["e-class", "e-subject", "e-term"].forEach((id) => document.getElementById(id).addEventListener("change", loadEntrySheet));

/* ---------- PDF downloads ---------- */

/** Exports the entry sheet exactly as currently on screen (whatever
 * scores have been typed but not yet saved are NOT included — this
 * reads from CURRENT_SCORES, the last saved data, same as the page
 * itself shows on load). */
document.getElementById("entry-pdf-btn")?.addEventListener("click", () => {
  const rawClass = document.getElementById("e-class").value;
  const subject = document.getElementById("e-subject").value;
  const term = document.getElementById("e-term").value;
  if (!rawClass || !subject) {
    toast("Pick a class and subject first.", "error");
    return;
  }
  const rows = ENTRY_STUDENTS.map((st) => {
    const sc = CURRENT_SCORES[st.$id];
    return {
      student_name: st.full_name,
      ca1: sc?.ca1, ca2: sc?.ca2, exam: sc?.exam, total: sc?.total, grade: sc?.grade, position: sc?.position,
    };
  });
  downloadScoresPdf(rows, { className: rawClass, subject, term });
});

/** Every score on record for one student (any subject/term the
 * staff member's session can see — the "scores" collection grants
 * read("team:staff") collection-wide, same as it does for admin),
 * so a teacher can hand a student their full report without needing
 * to be the one who taught every subject on it. */
async function downloadEntryStudentReport(studentId) {
  const student = ENTRY_STUDENTS.find((s) => s.$id === studentId);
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

document.getElementById("save-scores-btn").addEventListener("click", async () => {
  const btn = document.getElementById("save-scores-btn");
  const rawClass = document.getElementById("e-class").value;
  const subject = document.getElementById("e-subject").value;
  const term = document.getElementById("e-term").value;
  if (!rawClass || !subject) return;

  const { className } = parseClassAssignment(rawClass);

  btn.disabled = true;
  btn.textContent = "Saving...";

  try {
    const rows = [...document.querySelectorAll("#entry-table tr[data-auth-id]")];
    const results = rows.map((row) => {
      const authId = row.dataset.authId;
      const studentId = row.dataset.studentId;
      const studentName = row.dataset.studentName;
      const ca1 = parseFloat(row.querySelector(".ca1-input").value) || 0;
      const ca2 = parseFloat(row.querySelector(".ca2-input").value) || 0;
      const exam = parseFloat(row.querySelector(".exam-input").value) || 0;
      const total = ca1 + ca2 + exam;
      return { authId, studentId, studentName, ca1, ca2, exam, total, grade: computeGrade(total) };
    });

    // Rank -> position (1 = highest total)
    const sorted = [...results].sort((a, b) => b.total - a.total);
    const positionMap = {};
    sorted.forEach((r, i) => (positionMap[r.authId] = i + 1));

    // Unlike Appwrite, this can be written directly from the browser
    // with no server-side function: the "scores" collection's API
    // rule (student_auth_id = @request.auth.id, or staff/admin) lets
    // a student read their own row without any per-document
    // permission grant, and staff already have collection-level
    // create/update rights. So this is just an update-if-exists /
    // create-otherwise loop, same shape save-scores used to do
    // server-side — just running here instead.
    const scoreRows = results.map((r) => ({ ...r, position: positionMap[r.authId] }));

    // Look up existing rows by student_auth_id + subject + term only —
    // NOT class_name. The "scores" collection's unique index is on
    // (student_auth_id, subject, term), with no class_name column, so
    // filtering the existing-check by class_name too can miss a row
    // that already exists under a different class_name (e.g. the
    // student was moved to a new class/arm since it was last saved).
    // When that happens this loop falls through to createDocument()
    // and PocketBase rejects it with a 400 for violating the unique
    // index — which is the "Couldn't save scores" error. Querying on
    // just subject+term matches what the index actually enforces, so
    // an existing row is always found and updated (into the current
    // class_name) instead of a duplicate being attempted.
    const { documents: existingScores } = await databases.listDocuments(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.scores, [
      Query.equal("subject", subject),
      Query.equal("term", term),
      Query.limit(500),
    ]);
    const existingByAuthId = {};
    existingScores.forEach((doc) => (existingByAuthId[doc.student_auth_id] = doc));

    for (const r of scoreRows) {
      const data = {
        student_auth_id: r.authId,
        student_id: r.studentId || "",
        student_name: r.studentName || "",
        class_name: className,
        subject,
        term,
        ca1: r.ca1,
        ca2: r.ca2,
        exam: r.exam,
        total: r.total,
        grade: r.grade,
        position: r.position,
      };
      const existing = existingByAuthId[r.authId];
      if (existing) {
        await databases.updateDocument(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.scores, existing.$id, data);
      } else {
        await databases.createDocument(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.scores, ID.unique(), data);
      }
    }

    toast("Scores saved and positions updated.");
    await loadEntrySheet();
  } catch (err) {
    console.error(err);
    toast("Couldn't save scores. See console for details.", "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Save scores";
  }
});

/* ---------- Add Student ----------
   Staff can add students, but only to a class they're themselves
   assigned to — enforced here for a clean UI (dropdowns only ever
   show their own classes/arms) AND again server-side in the
   create-account Function, which is the actual security boundary. */

/** Fetches the full classes collection (readable by any signed-in
 * user) and keeps only the ones this staff member is assigned to. */
async function loadAssignedClasses() {
  try {
    const { documents } = await databases.listDocuments(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.classes, [Query.limit(200)]);
    const assignedNames = new Set((PROFILE.classes || []).map((c) => parseClassAssignment(c).className));
    CLASSES_CACHE = documents.filter((c) => assignedNames.has(c.name));
  } catch (err) {
    console.error(err);
    CLASSES_CACHE = [];
  }
  populateStudentClassOptions();
}

/** Which arms of this class the staff member is actually assigned to
 * (a class with no arms at all is assigned as a whole). */
function assignedArmsForClass(cls) {
  if (!cls.arms || cls.arms.length === 0) return [];
  const assigned = PROFILE.classes || [];
  return cls.arms.filter((a) => assigned.includes(formatClassAssignment(cls.name, a)));
}

function populateStudentClassOptions() {
  const sel = document.getElementById("s-class");
  sel.innerHTML = CLASSES_CACHE.length
    ? CLASSES_CACHE.map((c) => `<option value="${c.$id}">${escapeHtml(c.name)}</option>`).join("")
    : `<option value="">No classes assigned</option>`;
  updateStudentArmDeptOptions();
}

function updateStudentArmDeptOptions() {
  const classId = document.getElementById("s-class").value;
  const cls = CLASSES_CACHE.find((c) => c.$id === classId);
  const armSel = document.getElementById("s-arm");
  const deptSel = document.getElementById("s-department");
  const arms = cls ? assignedArmsForClass(cls) : [];
  armSel.innerHTML = `<option value="">—</option>` + arms.map((a) => `<option>${escapeHtml(a)}</option>`).join("");
  deptSel.innerHTML = `<option value="">—</option>` + (cls?.departments || []).map((d) => `<option>${escapeHtml(d)}</option>`).join("");
}
document.getElementById("s-class")?.addEventListener("change", updateStudentArmDeptOptions);

async function loadStudents(searchTerm = "") {
  let rows;
  try {
    const res = await databases.listDocuments(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.students, [Query.orderDesc("$createdAt"), Query.limit(100)]);
    rows = res.documents;
  } catch (err) {
    console.error(err);
    return;
  }

  const assigned = new Set(PROFILE.classes || []);
  rows = rows.filter((r) => assigned.has(formatClassAssignment(r.class_name, r.arm)));

  if (searchTerm) {
    const t = searchTerm.toLowerCase();
    rows = rows.filter((r) => r.full_name.toLowerCase().includes(t) || r.school_id.toLowerCase().includes(t));
  }

  document.getElementById("students-table").innerHTML = rows.map((r) => `
    <tr class="border-b border-ink/5">
      <td class="py-2.5 pr-3">${escapeHtml(r.full_name)}</td>
      <td class="py-2.5 pr-3 font-idmono text-xs">${escapeHtml(r.school_id)}</td>
      <td class="py-2.5 pr-3">${escapeHtml(r.class_name || "—")}</td>
      <td class="py-2.5 pr-3">${escapeHtml(r.arm || "—")}</td>
    </tr>
  `).join("") || `<tr><td colspan="4" class="py-4 text-ink/40 text-sm">No students in your classes yet.</td></tr>`;
}

document.getElementById("student-search")?.addEventListener("input", (e) => loadStudents(e.target.value));

document.getElementById("student-form").addEventListener("submit", async (e) => {
  e.preventDefault();

  const classId = document.getElementById("s-class").value;
  const cls = CLASSES_CACHE.find((c) => c.$id === classId);
  if (!cls) {
    toast("You don't have a class to add a student to. Ask an admin to assign you one first.", "error");
    return;
  }

  const btn = e.target.querySelector("button");
  btn.disabled = true;
  btn.textContent = "Creating...";

  try {
    const fullName = document.getElementById("s-name").value.trim();
    const arm = document.getElementById("s-arm").value;
    const department = document.getElementById("s-department").value;
    const guardianName = document.getElementById("s-guardian-name").value.trim();
    const guardianPhone = document.getElementById("s-guardian-phone").value.trim();
    const guardianEmail = document.getElementById("s-guardian-email").value.trim();

    const { schoolId, userId, qrSecret } = await createAccount("student", {
      fullName,
      classId,
      className: cls.name,
      arm,
      department,
      subjects: cls.subjects || [],
      guardianName,
      guardianPhone,
      guardianEmail,
    });

    let idCard = null;
    document.getElementById("modal-name").textContent = fullName;
    document.getElementById("modal-meta").textContent = `${cls.name}${arm ? " · Arm " + arm : ""}`;
    document.getElementById("modal-id").textContent = schoolId;
    document.getElementById("modal-photo-wrap").innerHTML = `<div class="w-full h-full grid place-items-center font-display font-bold text-white text-lg" style="background:${avatarColor(fullName)}">${escapeHtml(initials(fullName))}</div>`;
    idCard = {
      org: (typeof POCKETBASE_CONFIG !== "undefined" && POCKETBASE_CONFIG.schoolName) || "School",
      cardLabel: "Student ID Card",
      name: fullName,
      subtitle: `${cls.name}${arm ? " · Arm " + arm : ""}`,
      idLabel: "Student ID",
      idValue: schoolId,
      photoUrl: "",
      initialsText: initials(fullName),
      avatarBg: avatarColor(fullName),
      qrPayload: qrSecret ? JSON.stringify({ id: userId, secret: qrSecret }) : "",
    };
    document.getElementById("modal-download-id").onclick = () => printIdCard(idCard);
    document.getElementById("id-modal").classList.remove("hidden");
    document.getElementById("id-modal").classList.add("flex");

    e.target.reset();
    updateStudentArmDeptOptions();
    await loadStudents();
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

    // CLASSES_CACHE here is already filtered to this teacher's own
    // assigned classes (see loadClasses()), and the create-account
    // route re-checks that server-side too — so a row naming a class
    // outside their assignment fails safely either way.
    const results = await bulkCreateAccounts("student", rows, (row) => {
      const fullName = (row.full_name || "").trim();
      if (!fullName) throw new Error("Missing full_name.");
      const className = (row.class || "").trim();
      const cls = CLASSES_CACHE.find((c) => c.name.toLowerCase() === className.toLowerCase());
      if (!cls) throw new Error(`Class "${className}" not found among your assigned classes.`);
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

document.getElementById("modal-close")?.addEventListener("click", () => {
  document.getElementById("id-modal").classList.add("hidden");
  document.getElementById("id-modal").classList.remove("flex");
});

document.getElementById("message-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const target = document.getElementById("m-class").value;
  const content = document.getElementById("m-content").value.trim();
  if (!target || !content) return;

  try {
    await databases.createDocument(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.messages, ID.unique(), {
      scope: "class",
      target,
      content,
      from_name: PROFILE.full_name,
    });
    toast("Message sent to " + target);
    e.target.reset();
  } catch (err) {
    console.error(err);
    toast("Couldn't send message.", "error");
  }
});

(async function init() {
  const session = await requireSession("staff");
  if (!session) return;
  PROFILE = session.profile;
  renderProfile(PROFILE);
  {
    const t = currentTermInfo();
    const set = (id, v) => { const el = document.getElementById(id); if (el) el.textContent = v; };
    const parts = (PROFILE.full_name || "").split(/\s+/).filter(Boolean);
    set("top-term", `${t.term} · ${t.session}`);
    set("stf-greeting", greeting());
    set("stf-name", parts[0] || "there");
    set("stf-date", new Date().toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long" }));
    set("sp-name", PROFILE.full_name || "—");
    set("sp-meta", `${PROFILE.position || "Staff"} · ${PROFILE.school_id || ""}`);
    const sp = document.getElementById("sp-avatar");
    if (sp) {
      const url = PROFILE.photo ? pb.files.getURL(PROFILE, PROFILE.photo) : "";
      sp.innerHTML = url ? `<img src="${url}" alt="" />` : escapeHtml(initials(PROFILE.full_name || "?"));
      if (!url) sp.style.background = avatarColor(PROFILE.$id || PROFILE.full_name || "?");
    }
    document.querySelectorAll("[data-goto]").forEach((b) => b.addEventListener("click", () => navigateToTab(b.dataset.goto)));
  }
  await loadAssignedClasses();
  initTabRouter("overview");

  // Live updates: if an admin changes this staff member's assigned
  // classes/subjects (or position/name) while this dashboard is
  // open, reflect it immediately instead of waiting for next login.
  subscribeToDocument(POCKETBASE_CONFIG.collections.staff, PROFILE.$id, (event) => {
    if (event.events.some((e) => e.endsWith(".delete"))) {
      toast("Your account was removed by the school.", "error");
      setTimeout(() => logout("index.html"), 1500);
      return;
    }
    PROFILE = { ...PROFILE, ...event.payload };
    renderProfile(PROFILE);
    loadAssignedClasses(); // rebuild the Add Student class/arm options against the new assignment
    const activeScoresTab = !document.getElementById("tab-scores").classList.contains("hidden");
    if (activeScoresTab) loadEntrySheet(); // options depend on the class/subject lists just rebuilt above
    toast("Your assigned classes/subjects were just updated.", "info");
  });
})();
