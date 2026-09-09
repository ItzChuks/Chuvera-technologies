/* ============================================================
   cbt-student.html — standalone "Tests" page for students
   ============================================================ */

let PROFILE = null;
let CBT_ATTEMPTS_CACHE = [];
let CBT_CURRENT_TEST = null;
let CBT_ANSWERS = []; // CBT_ANSWERS[qi] = chosen option index, or null/undefined if unanswered
let CBT_QINDEX = 0; // which question is currently on screen
let cbtTimerInterval = null;
let cbtSecondsLeft = 0;

document.getElementById("logout-btn").addEventListener("click", () => confirmLogout("index.html"));

/** A short, cheerful confetti burst for results worth celebrating. */
function launchConfetti() {
  const prefersReduced = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (prefersReduced) return;
  const layer = document.getElementById("confetti-layer");
  if (!layer) return;
  const colors = ["#b56b1c", "#e0c08a", "#c9a227", "#d99a44", "#ffffff"];
  const pieceCount = 60;
  for (let i = 0; i < pieceCount; i++) {
    const piece = document.createElement("span");
    piece.className = "confetti-piece";
    piece.style.left = Math.random() * 100 + "vw";
    piece.style.background = colors[i % colors.length];
    piece.style.animationDuration = 2.2 + Math.random() * 1.4 + "s";
    piece.style.animationDelay = Math.random() * 0.4 + "s";
    piece.style.transform = `rotate(${Math.random() * 360}deg)`;
    layer.appendChild(piece);
    setTimeout(() => piece.remove(), 4200);
  }
}

function showCbtListView() {
  clearInterval(cbtTimerInterval);
  document.getElementById("cbt-list-view").classList.remove("hidden");
  document.getElementById("cbt-take-view").classList.add("hidden");
  document.getElementById("cbt-result-view").classList.add("hidden");
}

async function loadCbtList() {
  const availableEl = document.getElementById("cbt-available-list");
  const completedEl = document.getElementById("cbt-completed-list");
  const cacheKey = "cbt_list";
  availableEl.innerHTML = `<div class="skeleton h-10 rounded-lg"></div>`;
  completedEl.innerHTML = "";

  let tests, attempts, cachedAt = null;
  try {
    const [testsRes, attemptsRes] = await Promise.all([
      databases.listDocuments(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.cbtTests, [
        Query.equal("class_name", PROFILE.class_name || ""),
        Query.equal("published", true),
        Query.limit(100),
      ]),
      databases.listDocuments(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.cbtAttempts, [
        Query.equal("student_auth_id", PROFILE.$id),
        Query.limit(200),
      ]),
    ]);
    // A test with no arm set targets the whole class (visible to
    // everyone in it); a test with an arm set only reaches students
    // in that specific arm. Filtered here rather than in the query
    // since it's an OR condition (no arm OR matches mine).
    tests = testsRes.documents.filter((t) => !t.arm || t.arm === PROFILE.arm);
    attempts = attemptsRes.documents;
    cacheSet(cacheKey, { tests, attempts });
  } catch (err) {
    console.error(err);
    if (isNetworkError(err)) {
      const cached = cacheGet(cacheKey);
      if (cached) {
        showOfflineBanner(true);
        tests = cached.data.tests;
        attempts = cached.data.attempts;
        cachedAt = cached.cachedAt;
      }
    }
    if (!tests) {
      availableEl.innerHTML = `<p class="text-sm text-red-600">Couldn't load tests.</p>`;
      return;
    }
  }

  CBT_ATTEMPTS_CACHE = attempts;
  const attemptedTestIds = new Set(CBT_ATTEMPTS_CACHE.map((a) => a.test_id));
  const mySubjects = PROFILE.subjects || [];

  const eligibleTests = tests.filter((t) => mySubjects.includes(t.subject));
  const availableTests = eligibleTests.filter((t) => !attemptedTestIds.has(t.$id));

  // Starting a test needs to reach the server both to fetch the
  // questions fresh and to save the graded attempt afterward — so
  // while offline (or showing a stale cached list), the button is
  // disabled rather than letting someone start a test they can't submit.
  const offline = cachedAt !== null || !navigator.onLine;
  const cacheNote = cachedAt ? `<p class="text-xs text-amber-700 mb-1">Showing tests saved ${cacheAgeLabel(cachedAt)} — reconnect to start one.</p>` : "";

  availableEl.innerHTML = cacheNote + (availableTests.map((t, i) => {
    const qCount = (() => { try { return JSON.parse(t.questions).length; } catch { return 0; } })();
    return `
      <div class="border border-ink/10 rounded-xl p-4 flex items-center justify-between gap-3 flex-wrap stagger-item" style="--i:${i}">
        <div>
          <p class="font-display font-semibold">${escapeHtml(t.title)}</p>
          <p class="text-xs text-ink/50 mt-1">${escapeHtml(t.subject)} · ${escapeHtml(t.term)} · ${qCount} question${qCount === 1 ? "" : "s"} · ${t.duration_minutes} min</p>
        </div>
        <button type="button" ${offline ? "disabled" : ""} class="bg-forest-800 text-white text-sm font-medium px-4 py-2 rounded-lg lift disabled:opacity-40 disabled:cursor-not-allowed" onclick="startCbtTest('${t.$id}')">Start</button>
      </div>
    `;
  }).join("") || `<p class="text-sm text-ink/40">No tests available right now.</p>`);

  const completedRows = CBT_ATTEMPTS_CACHE
    .map((a) => ({ attempt: a, test: eligibleTests.find((t) => t.$id === a.test_id) }))
    .filter((r) => r.test);

  completedEl.innerHTML = completedRows.map(({ attempt, test }, i) => `
    <div class="border border-ink/10 rounded-xl p-4 flex items-center justify-between gap-3 flex-wrap stagger-item" style="--i:${i}">
      <div>
        <p class="font-display font-semibold">${escapeHtml(test.title)}</p>
        <p class="text-xs text-ink/50 mt-1">${escapeHtml(test.subject)} · ${escapeHtml(test.term)} · submitted ${new Date(attempt.$createdAt).toLocaleDateString()}</p>
      </div>
      <span class="pill pill-green">${attempt.score}/${attempt.total_questions}</span>
    </div>
  `).join("") || `<p class="text-sm text-ink/40">You haven't completed any tests yet.</p>`;
}

async function startCbtTest(testId) {
  let test;
  try {
    test = await databases.getDocument(POCKETBASE_CONFIG.databaseId, POCKETBASE_CONFIG.collections.cbtTests, testId);
  } catch (err) {
    console.error(err);
    toast("Couldn't load this test.", "error");
    return;
  }

  let questions;
  try {
    questions = JSON.parse(test.questions);
  } catch {
    toast("This test's questions couldn't be read.", "error");
    return;
  }

  CBT_CURRENT_TEST = { ...test, parsedQuestions: questions };
  CBT_ANSWERS = questions.map(() => null);
  CBT_QINDEX = 0;

  document.getElementById("cbt-list-view").classList.add("hidden");
  document.getElementById("cbt-result-view").classList.add("hidden");
  document.getElementById("cbt-take-view").classList.remove("hidden");
  document.getElementById("cbt-take-title").textContent = test.title;

  renderQuestionDots();
  renderCurrentQuestion();

  cbtSecondsLeft = (test.duration_minutes || 20) * 60;
  updateCbtTimerDisplay();
  clearInterval(cbtTimerInterval);
  cbtTimerInterval = setInterval(() => {
    cbtSecondsLeft--;
    updateCbtTimerDisplay();
    if (cbtSecondsLeft <= 0) {
      clearInterval(cbtTimerInterval);
      toast("Time's up — submitting your answers.", "info");
      submitCbtTest();
    }
  }, 1000);
}

/** Small numbered dots above the question — answered ones fill in as
 * you go, and clicking any dot jumps straight to that question (so
 * "go back and check" isn't limited to one step at a time). */
function renderQuestionDots() {
  const questions = CBT_CURRENT_TEST.parsedQuestions;
  const dotsEl = document.getElementById("cbt-question-dots");
  dotsEl.innerHTML = questions.map((_, i) => `
    <button type="button" class="cbt-dot w-7 h-7 rounded-full text-xs font-medium border transition" data-qi="${i}">${i + 1}</button>
  `).join("");
  dotsEl.querySelectorAll(".cbt-dot").forEach((dot) => {
    dot.addEventListener("click", () => goToQuestion(Number(dot.dataset.qi)));
  });
  updateQuestionDots();
}

function updateQuestionDots() {
  document.querySelectorAll(".cbt-dot").forEach((dot) => {
    const i = Number(dot.dataset.qi);
    const answered = CBT_ANSWERS[i] !== null && CBT_ANSWERS[i] !== undefined;
    const current = i === CBT_QINDEX;
    dot.className = "cbt-dot w-7 h-7 rounded-full text-xs font-medium border transition " + (
      current
        ? "bg-forest-800 text-white border-forest-800"
        : answered
          ? "bg-mint-100 text-forest-700 border-forest-600/30"
          : "bg-white text-ink/50 border-ink/10 hover:border-forest-600/40"
    );
  });
}

function updateAnsweredLabel() {
  const total = CBT_CURRENT_TEST.parsedQuestions.length;
  const answered = CBT_ANSWERS.filter((a) => a !== null && a !== undefined).length;
  document.getElementById("cbt-answered-label").textContent = `${answered} of ${total} answered`;
}

/** Renders exactly one question — the one at CBT_QINDEX — restoring
 * whatever answer was already picked for it, and saving new picks to
 * CBT_ANSWERS immediately so nothing is lost when navigating away. */
function renderCurrentQuestion() {
  const questions = CBT_CURRENT_TEST.parsedQuestions;
  const qi = CBT_QINDEX;
  const q = questions[qi];

  const questionsEl = document.getElementById("cbt-take-questions");
  questionsEl.innerHTML = renderCbtQuestionForTaking(q, qi);
  renderMathIn(questionsEl); // draws fractions/equations written as $...$

  const savedAnswer = CBT_ANSWERS[qi];
  if (savedAnswer !== null && savedAnswer !== undefined) {
    const radio = questionsEl.querySelector(`input[name="cbt-answer-${qi}"][value="${savedAnswer}"]`);
    if (radio) radio.checked = true;
  }

  questionsEl.querySelectorAll(`input[name="cbt-answer-${qi}"]`).forEach((radio) => {
    radio.addEventListener("change", () => {
      CBT_ANSWERS[qi] = Number(radio.value);
      updateQuestionDots();
      updateAnsweredLabel();
    });
  });

  document.getElementById("cbt-progress-label").textContent = `Question ${qi + 1} of ${questions.length}`;
  document.getElementById("cbt-progress-bar").style.width = `${((qi + 1) / questions.length) * 100}%`;
  document.getElementById("cbt-prev-btn").disabled = qi === 0;

  const isLast = qi === questions.length - 1;
  document.getElementById("cbt-next-btn").classList.toggle("hidden", isLast);
  document.getElementById("cbt-submit-btn").classList.toggle("hidden", !isLast);

  updateQuestionDots();
  updateAnsweredLabel();
}

function goToQuestion(i) {
  const total = CBT_CURRENT_TEST.parsedQuestions.length;
  CBT_QINDEX = Math.max(0, Math.min(total - 1, i));
  renderCurrentQuestion();
}

document.getElementById("cbt-prev-btn").addEventListener("click", () => goToQuestion(CBT_QINDEX - 1));
document.getElementById("cbt-next-btn").addEventListener("click", () => goToQuestion(CBT_QINDEX + 1));

function updateCbtTimerDisplay() {
  const m = Math.max(0, Math.floor(cbtSecondsLeft / 60));
  const s = Math.max(0, cbtSecondsLeft % 60);
  document.getElementById("cbt-timer").textContent = `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

async function submitCbtTest() {
  if (!CBT_CURRENT_TEST) return;
  clearInterval(cbtTimerInterval);

  const btn = document.getElementById("cbt-submit-btn");
  btn.disabled = true;
  btn.textContent = "Submitting...";

  const questions = CBT_CURRENT_TEST.parsedQuestions;
  const answers = CBT_ANSWERS;
  const score = answers.reduce((sum, a, i) => sum + (a === questions[i].correct ? 1 : 0), 0);

  try {
    await databases.createDocument(
      POCKETBASE_CONFIG.databaseId,
      POCKETBASE_CONFIG.collections.cbtAttempts,
      ID.unique(),
      {
        test_id: CBT_CURRENT_TEST.$id,
        student_auth_id: PROFILE.$id,
        student_name: PROFILE.full_name,
        class_name: PROFILE.class_name || "",
        subject: CBT_CURRENT_TEST.subject,
        term: CBT_CURRENT_TEST.term,
        answers: JSON.stringify(answers),
        score,
        total_questions: questions.length,
      },
      [Permission.read(Role.user(PROFILE.$id))]
    );

    const pct = Math.round((score / questions.length) * 100);
    document.getElementById("cbt-take-view").classList.add("hidden");
    document.getElementById("cbt-result-view").classList.remove("hidden");
    document.getElementById("cbt-result-score").textContent = `${score}/${questions.length}`;
    document.getElementById("cbt-result-pct").textContent = `${pct}%`;
    if (pct >= 70) launchConfetti();
  } catch (err) {
    console.error(err);
    toast(err.message || "Couldn't submit the test. You can try again.", "error");
  } finally {
    btn.disabled = false;
    btn.textContent = "Submit test";
  }
}

document.getElementById("cbt-submit-btn").addEventListener("click", async () => {
  const total = CBT_CURRENT_TEST?.parsedQuestions.length || 0;
  const answered = CBT_ANSWERS.filter((a) => a !== null && a !== undefined).length;
  const ok = await confirmModal({
    title: "Submit your answers?",
    message: answered < total
      ? `You've answered ${answered} of ${total} questions. You can't retake this test afterward.`
      : "You can't retake this test afterward.",
    confirmLabel: "Submit test",
  });
  if (ok) submitCbtTest();
});

document.getElementById("cbt-result-back").addEventListener("click", () => {
  CBT_CURRENT_TEST = null;
  showCbtListView();
  loadCbtList();
});

/* ---------- Boot ---------- */
(async function init() {
  const session = await requireSession("student");
  if (!session) return;
  PROFILE = { ...session.profile, $id: session.profile.$id };
  showCbtListView();
  await loadCbtList();
})();
