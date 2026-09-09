/* ============================================================
   cbt.html — standalone CBT page for admin (PocketBase)
   Same feature staff already have, opened up to admin too so the
   school office can build/publish/retire tests across ANY class —
   not just ones a particular teacher is assigned to. Unlike the
   staff version (which only lists tests it created), this lists
   every test in the school, and shows who each one was built by.
   ============================================================ */

let ADMIN_PROFILE = null;
let CLASSES_CACHE = [];
let STAFF_CACHE = [];
let CBT_TESTS_CACHE = [];
let cbtQuestionCount = 0;

document.getElementById("logout-btn").addEventListener("click", () => confirmLogout("admin-auth.html"));

/** Lightweight class list just for the builder's dropdowns — the full
 * loadClasses() on the main dashboard also rebuilds several other
 * dashboard-only pickers that don't exist on this page. */
async function loadClassesForCbt() {
  try {
    const res = await databases.listDocuments(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.classes, [Query.orderAsc("name"), Query.limit(200)]);
    CLASSES_CACHE = res.documents;
  } catch (err) {
    console.error(err);
  }
  populateCbtDropdowns();
}

/** Likewise, just enough of the staff list to label "who built this". */
async function loadStaffForCbt() {
  try {
    const res = await databases.listDocuments(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.staff, [Query.limit(200)]);
    STAFF_CACHE = res.documents;
  } catch (err) {
    console.error(err);
  }
}

function populateCbtDropdowns() {
  const uniqueClassNames = [...new Set(CLASSES_CACHE.map((c) => c.name))];
  const allSubjects = new Set();
  CLASSES_CACHE.forEach((c) => (c.subjects || []).forEach((s) => allSubjects.add(s)));
  document.getElementById("cbt-class").innerHTML = uniqueClassNames.map((c) => `<option>${escapeHtml(c)}</option>`).join("") || `<option value="">No classes yet</option>`;
  document.getElementById("cbt-subject").innerHTML = [...allSubjects].map((s) => `<option>${escapeHtml(s)}</option>`).join("") || `<option value="">No subjects yet</option>`;
  updateCbtArmOptions();
}

/** Refills the Arm dropdown for whichever class is currently picked.
 * Blank/"All arms" is always first and means the test targets the
 * whole class, same as before this option existed. */
function updateCbtArmOptions() {
  const className = document.getElementById("cbt-class").value;
  const cls = CLASSES_CACHE.find((c) => c.name === className);
  const arms = cls?.arms || [];
  const armSel = document.getElementById("cbt-arm");
  armSel.innerHTML = `<option value="">All arms</option>` + arms.map((a) => `<option>${escapeHtml(a)}</option>`).join("");
}
document.getElementById("cbt-class")?.addEventListener("change", updateCbtArmOptions);

/** Builds a question block via the shared editor (js/question-editor.js),
 * which handles math (LaTeX/KaTeX) and diagrams (draw or upload). */
function addCbtQuestionBlock(question) {
  const qIndex = cbtQuestionCount++;
  const wrap = buildQuestionBlock(qIndex, question);
  document.getElementById("cbt-questions").appendChild(wrap);
  renderMathIn(wrap);
  return wrap;
}

document.getElementById("cbt-add-question").addEventListener("click", () => addCbtQuestionBlock());
addCbtQuestionBlock(); // start every new form with one question ready to fill in

document.getElementById("cbt-csv-template")?.addEventListener("click", () => {
  downloadCsvTemplate("cbt-questions-template.csv", ["question", "option1", "option2", "option3", "option4", "correct"], [
    ["What is the capital of Nigeria?", "Lagos", "Abuja", "Kano", "Ibadan", "2"],
    ["2 + 2 = ?", "3", "4", "5", "6", "B"],
  ]);
});

document.getElementById("cbt-csv-file")?.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const statusEl = document.getElementById("cbt-csv-status");
  statusEl.classList.remove("hidden");
  statusEl.textContent = "Reading CSV...";

  try {
    const text = await readFileAsText(file);
    const { questions, errors } = parseCbtQuestionsCsv(text);

    if (questions.length === 0) {
      statusEl.className = "text-xs mb-3 text-red-600";
      statusEl.textContent = errors.length ? `Couldn't load any questions: ${errors[0]}` : "No rows found in that file.";
      return;
    }

    questions.forEach((q) => addCbtQuestionBlock(q));

    statusEl.className = errors.length ? "text-xs mb-3 text-amber-700" : "text-xs mb-3 text-forest-700";
    statusEl.textContent = `${questions.length} question(s) loaded below — review, then Save test.` + (errors.length ? ` ${errors.length} row(s) skipped: ${errors.join(" ")}` : "");
  } catch (err) {
    console.error(err);
    statusEl.className = "text-xs mb-3 text-red-600";
    statusEl.textContent = "Couldn't read that file.";
  } finally {
    e.target.value = "";
  }
});

document.getElementById("cbt-form").addEventListener("submit", async (e) => {
  e.preventDefault();

  const blocks = [...document.querySelectorAll(".cbt-question-block")];
  if (blocks.length === 0) {
    toast("Add at least one question.", "error");
    return;
  }

  const questions = [];
  for (const block of blocks) {
    const { text, options, correct, diagram } = getQuestionBlockData(block);
    if (!text || options.some((o) => !o) || correct < 0) {
      toast("Every question needs text, 4 options, and a marked correct answer.", "error");
      return;
    }
    questions.push({ q: text, options, correct, diagram: diagram || undefined });
  }

  const btn = e.target.querySelector("button[type=submit]");
  btn.disabled = true;
  btn.textContent = "Saving...";

  try {
    await databases.createDocument(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.cbtTests, ID.unique(), {
      title: document.getElementById("cbt-title").value.trim(),
      class_name: document.getElementById("cbt-class").value,
      arm: document.getElementById("cbt-arm").value || "",
      subject: document.getElementById("cbt-subject").value,
      term: document.getElementById("cbt-term").value,
      duration_minutes: Number(document.getElementById("cbt-duration").value) || 20,
      questions: JSON.stringify(questions),
      published: false,
      created_by: ADMIN_PROFILE.$id,
    });

    toast("Test saved as a draft.");
    e.target.reset();
    populateCbtDropdowns();
    document.getElementById("cbt-questions").innerHTML = "";
    cbtQuestionCount = 0;
    addCbtQuestionBlock();
    loadCbtTests();
  } catch (err) {
    console.error(err);
    toast(pbErrorDetail(err) || "Couldn't save the test.", "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Save test";
  }
});

/** Best-effort "who built this" label: checks the staff cache first,
 * then falls back to "You" for tests admin itself created. */
function cbtCreatorLabel(createdById) {
  if (createdById === ADMIN_PROFILE?.$id) return "You";
  const staffMember = STAFF_CACHE.find((s) => s.$id === createdById);
  return staffMember ? staffMember.full_name : "Staff";
}

async function loadCbtTests() {
  const list = document.getElementById("cbt-list");
  try {
    const { documents } = await databases.listDocuments(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.cbtTests, [
      Query.orderDesc("$createdAt"),
      Query.limit(100),
    ]);
    CBT_TESTS_CACHE = documents;
  } catch (err) {
    console.error(err);
    list.innerHTML = `<p class="text-sm text-red-600">Couldn't load tests.</p>`;
    return;
  }

  if (CBT_TESTS_CACHE.length === 0) {
    list.innerHTML = `<p class="text-sm text-ink/40">No tests yet — build one on the left, or wait for staff to publish theirs.</p>`;
    return;
  }

  list.innerHTML = CBT_TESTS_CACHE.map((t) => {
    const qCount = (() => { try { return JSON.parse(t.questions).length; } catch { return 0; } })();
    return `
      <div class="border border-ink/10 rounded-xl p-4">
        <div class="flex items-start justify-between gap-3">
          <div>
            <p class="font-display font-semibold">${escapeHtml(t.title)}</p>
            <p class="text-xs text-ink/50 mt-1">${escapeHtml(t.class_name)}${t.arm ? " (" + escapeHtml(t.arm) + ")" : ""} · ${escapeHtml(t.subject)} · ${escapeHtml(t.term)} · ${qCount} question${qCount === 1 ? "" : "s"} · ${t.duration_minutes} min · By ${escapeHtml(cbtCreatorLabel(t.created_by))}</p>
          </div>
          <span class="pill ${t.published ? "pill-green" : "pill-gray"} shrink-0">${t.published ? "Published" : "Draft"}</span>
        </div>
        <div class="flex gap-3 mt-3 text-xs font-medium">
          <button type="button" class="text-forest-700 hover:underline" onclick="toggleCbtPublish('${t.$id}')">${t.published ? "Unpublish" : "Publish"}</button>
          <button type="button" class="text-forest-700 hover:underline" onclick="viewCbtResults('${t.$id}')">View results</button>
          <button type="button" class="text-red-600 hover:underline" onclick="deleteCbtTest('${t.$id}')">Delete</button>
        </div>
      </div>
    `;
  }).join("");
}

async function toggleCbtPublish(testId) {
  const test = CBT_TESTS_CACHE.find((t) => t.$id === testId);
  if (!test) return;
  try {
    await databases.updateDocument(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.cbtTests, testId, { published: !test.published });
    toast(test.published ? "Test unpublished." : "Test published — students can now take it.");
    loadCbtTests();
  } catch (err) {
    console.error(err);
    toast(err.message || "Couldn't update the test.", "error");
  }
}

async function deleteCbtTest(testId) {
  const ok = await confirmModal({
    title: "Delete this test?",
    message: "Existing student attempts stay on record, but the test itself will be gone.",
    confirmLabel: "Delete test",
    danger: true,
  });
  if (!ok) return;
  try {
    await databases.deleteDocument(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.cbtTests, testId);
    toast("Test deleted.");
    loadCbtTests();
  } catch (err) {
    console.error(err);
    toast(err.message || "Couldn't delete the test.", "error");
  }
}

async function viewCbtResults(testId) {
  const test = CBT_TESTS_CACHE.find((t) => t.$id === testId);
  if (!test) return;

  const panel = document.getElementById("cbt-results-panel");
  panel.classList.remove("hidden");
  document.getElementById("cbt-results-title").textContent = `Results — ${test.title}`;
  document.getElementById("cbt-results-table").innerHTML = `<tr><td colspan="3" class="py-4"><div class="skeleton h-6 rounded-lg"></div></td></tr>`;

  try {
    const { documents: attempts } = await databases.listDocuments(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.cbtAttempts, [
      Query.equal("test_id", testId),
      Query.orderDesc("$createdAt"),
      Query.limit(200),
    ]);

    if (attempts.length === 0) {
      document.getElementById("cbt-results-stats").innerHTML = "";
      document.getElementById("cbt-results-table").innerHTML = `<tr><td colspan="3" class="py-6 text-center text-ink/40 text-sm">No submissions yet.</td></tr>`;
      return;
    }

    const avg = (attempts.reduce((sum, a) => sum + (a.score / (a.total_questions || 1)) * 100, 0) / attempts.length).toFixed(0);
    const highest = Math.max(...attempts.map((a) => (a.score / (a.total_questions || 1)) * 100)).toFixed(0);
    document.getElementById("cbt-results-stats").innerHTML = `
      <div><p class="text-ink/50 mb-1">Submissions</p><p class="font-display font-bold text-lg">${attempts.length}</p></div>
      <div><p class="text-ink/50 mb-1">Class average</p><p class="font-display font-bold text-lg">${avg}%</p></div>
      <div><p class="text-ink/50 mb-1">Highest</p><p class="font-display font-bold text-lg">${highest}%</p></div>
    `;

    document.getElementById("cbt-results-table").innerHTML = attempts.map((a) => `
      <tr class="border-b border-ink/5">
        <td class="py-2 pr-3">${escapeHtml(a.student_name || a.student_auth_id)}</td>
        <td class="py-2 pr-3 font-semibold">${a.score}/${a.total_questions}</td>
        <td class="py-2 pr-3 text-ink/50">${new Date(a.$createdAt).toLocaleString()}</td>
      </tr>
    `).join("");
  } catch (err) {
    console.error(err);
    document.getElementById("cbt-results-table").innerHTML = `<tr><td colspan="3" class="py-6 text-center text-red-600 text-sm">Couldn't load results.</td></tr>`;
  }
}

document.getElementById("cbt-results-close").addEventListener("click", () => {
  document.getElementById("cbt-results-panel").classList.add("hidden");
});

/* ---------- Boot ---------- */
(async function init() {
  const session = await requireSession("admin");
  if (!session) return;
  ADMIN_PROFILE = session.profile;
  await Promise.all([loadClassesForCbt(), loadStaffForCbt()]);
  loadCbtTests();
})();
