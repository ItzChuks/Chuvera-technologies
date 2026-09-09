/* ---------- Question editor: math + diagrams ----------
   Shared by the admin and staff CBT builders (identical markup/behavior
   in both admin.html and staff.html), and by the student test-taking
   view for rendering what teachers built.

   Math: teachers wrap math in $...$ (inline) or $$...$$ (block), e.g.
   "$\frac{1}{2}$" or "$x^2 + 5x = 0$". KaTeX renders it wherever
   renderMathIn() is called on a container.

   Diagrams: a question can carry one diagram, either drawn on a small
   canvas (freehand + line/rect/circle tools) or uploaded as an image.
   Either way it's stored as a base64 data URL directly on the question
   object (question.diagram), so no extra file storage/collection is
   needed — it travels with the test's existing `questions` JSON field. */

/** Runs KaTeX auto-render over a container. Safe no-op if KaTeX hasn't
 * loaded (e.g. offline) — plain text just won't get the math styling. */
function renderMathIn(el) {
  if (!el || !window.renderMathInElement) return;
  try {
    window.renderMathInElement(el, {
      delimiters: [
        { left: "$$", right: "$$", display: true },
        { left: "$", right: "$", display: false },
      ],
      throwOnError: false,
    });
  } catch (err) {
    // Malformed LaTeX while typing shouldn't break the page.
  }
}

function readFileAsDataUrl(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
  });
}

/* ---------- Builder: one question block ---------- */

/** Builds a fully-wired question block (text + math preview + diagram +
 * 4 options) for the CBT builder. Pass an existing `question` object
 * ({q, options, correct, diagram}) to pre-fill it (used for CSV rows
 * and editing). Returns the wrapper <div> — caller appends it. */
function buildQuestionBlock(qIndex, question) {
  const wrap = document.createElement("div");
  wrap.className = "border border-ink/10 rounded-xl p-3.5 cbt-question-block";
  wrap.dataset.qIndex = qIndex;
  wrap.innerHTML = `
    <div class="flex items-start justify-between gap-2 mb-2">
      <textarea rows="2" placeholder="Question text — wrap math in $...$, e.g. $\\frac{1}{2}$" class="cbt-q-text flex-1 px-3 py-2 rounded-lg border border-ink/10 outline-none focus:border-forest-600 text-sm"></textarea>
      <button type="button" class="cbt-remove-q text-red-600 text-xs font-medium hover:underline shrink-0 mt-2">Remove</button>
    </div>

    <div class="flex items-center gap-3 mb-2 flex-wrap text-xs">
      <button type="button" class="cbt-diagram-draw font-medium text-forest-700 hover:underline">🎨 Draw diagram</button>
      <label class="font-medium text-forest-700 hover:underline cursor-pointer">
        📁 Upload image
        <input type="file" accept="image/*" class="cbt-diagram-upload hidden" />
      </label>
      <button type="button" class="cbt-diagram-remove hidden font-medium text-red-600 hover:underline">✕ Remove diagram</button>
      <input type="hidden" class="cbt-diagram-data" value="" />
    </div>
    <img class="cbt-diagram-thumb hidden rounded-lg border border-ink/10 mb-3 max-h-32" alt="Question diagram" />

    <div class="cbt-q-preview hidden bg-forest-50 border border-forest-600/15 rounded-lg p-3 mb-3 text-sm"></div>

    <div class="space-y-1.5">
      ${[0, 1, 2, 3].map((i) => `
        <label class="flex items-center gap-2 text-sm">
          <input type="radio" name="cbt-correct-${qIndex}" value="${i}" class="cbt-correct-radio" ${i === 0 ? "checked" : ""} />
          <input type="text" placeholder="Option ${i + 1} — math ok, e.g. $x^2$" class="cbt-option flex-1 px-3 py-1.5 rounded-lg border border-ink/10 outline-none focus:border-forest-600 text-sm" />
        </label>
      `).join("")}
    </div>
  `;

  wrap.querySelector(".cbt-remove-q").addEventListener("click", () => wrap.remove());

  const previewEl = wrap.querySelector(".cbt-q-preview");
  const updatePreview = () => {
    const qText = wrap.querySelector(".cbt-q-text").value.trim();
    const opts = [...wrap.querySelectorAll(".cbt-option")].map((i) => i.value.trim());
    if (!qText && !opts.some(Boolean)) { previewEl.classList.add("hidden"); return; }
    previewEl.classList.remove("hidden");
    previewEl.innerHTML =
      `<p class="text-[10px] uppercase tracking-wide text-ink/40 font-medium mb-1.5">Preview</p>` +
      `<p class="font-medium mb-1.5">${qText ? escapeHtml(qText) : "<em class='text-ink/30'>Question text</em>"}</p>` +
      `<div class="space-y-1 text-ink/70">${opts.map((o, i) => o ? `<p>${String.fromCharCode(65 + i)}. ${escapeHtml(o)}</p>` : "").join("")}</div>`;
    renderMathIn(previewEl);
  };
  wrap.querySelector(".cbt-q-text").addEventListener("input", updatePreview);
  wrap.querySelectorAll(".cbt-option").forEach((inp) => inp.addEventListener("input", updatePreview));

  wrap.querySelector(".cbt-diagram-draw").addEventListener("click", () => {
    openDiagramEditor({
      initialDataUrl: wrap.querySelector(".cbt-diagram-data").value || null,
      onSave: (dataUrl) => setQuestionDiagram(wrap, dataUrl),
    });
  });

  wrap.querySelector(".cbt-diagram-upload").addEventListener("change", async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      toast("Please choose an image file.", "error");
      e.target.value = "";
      return;
    }
    if (file.size > 2 * 1024 * 1024) {
      toast("That image is over 2MB — please use a smaller one.", "error");
      e.target.value = "";
      return;
    }
    try {
      const dataUrl = await readFileAsDataUrl(file);
      setQuestionDiagram(wrap, dataUrl);
    } catch {
      toast("Couldn't read that image.", "error");
    } finally {
      e.target.value = "";
    }
  });

  wrap.querySelector(".cbt-diagram-remove").addEventListener("click", () => setQuestionDiagram(wrap, null));

  if (question) fillQuestionBlockValues(wrap, question);
  updatePreview();
  return wrap;
}

function setQuestionDiagram(wrap, dataUrl) {
  wrap.querySelector(".cbt-diagram-data").value = dataUrl || "";
  const thumb = wrap.querySelector(".cbt-diagram-thumb");
  const removeBtn = wrap.querySelector(".cbt-diagram-remove");
  if (dataUrl) {
    thumb.src = dataUrl;
    thumb.classList.remove("hidden");
    removeBtn.classList.remove("hidden");
  } else {
    thumb.removeAttribute("src");
    thumb.classList.add("hidden");
    removeBtn.classList.add("hidden");
  }
}

/** Fills a freshly built block with a question's saved/CSV values. */
function fillQuestionBlockValues(wrap, question) {
  wrap.querySelector(".cbt-q-text").value = question.q || "";
  const optionInputs = [...wrap.querySelectorAll(".cbt-option")];
  (question.options || []).forEach((opt, i) => { if (optionInputs[i]) optionInputs[i].value = opt; });
  const radio = wrap.querySelector(`.cbt-correct-radio[value="${question.correct}"]`);
  if (radio) radio.checked = true;
  if (question.diagram) setQuestionDiagram(wrap, question.diagram);
}

/** Reads one block back out into a plain question object for saving. */
function getQuestionBlockData(block) {
  const text = block.querySelector(".cbt-q-text").value.trim();
  const options = [...block.querySelectorAll(".cbt-option")].map((inp) => inp.value.trim());
  const correct = Number(block.querySelector(".cbt-correct-radio:checked")?.value ?? -1);
  const diagram = block.querySelector(".cbt-diagram-data")?.value || "";
  return { text, options, correct, diagram };
}

/* ---------- Diagram drawing modal ---------- */

/** Opens a small drawing tool (pen, line, rectangle, circle, eraser,
 * undo, clear) over a canvas. Calls onSave(dataUrl) when the teacher
 * clicks Insert; does nothing on cancel/close. */
function openDiagramEditor({ initialDataUrl, onSave }) {
  const overlay = document.createElement("div");
  overlay.className = "fixed inset-0 z-[999] bg-black/50 flex items-center justify-center p-4";
  overlay.innerHTML = `
    <div class="bg-white rounded-2xl shadow-xl w-full max-w-xl p-5">
      <div class="flex items-center justify-between mb-3">
        <h3 class="font-display font-bold">Draw diagram</h3>
        <button type="button" class="diagram-close text-ink/40 hover:text-ink text-lg leading-none">✕</button>
      </div>
      <div class="flex flex-wrap items-center gap-2 mb-3 text-xs">
        <div class="flex items-center gap-1 bg-ink/5 rounded-lg p-1">
          <button type="button" data-tool="pen" class="diagram-tool px-2 py-1.5 rounded-md">✏️ Pen</button>
          <button type="button" data-tool="line" class="diagram-tool px-2 py-1.5 rounded-md">／ Line</button>
          <button type="button" data-tool="rect" class="diagram-tool px-2 py-1.5 rounded-md">▭ Rect</button>
          <button type="button" data-tool="circle" class="diagram-tool px-2 py-1.5 rounded-md">◯ Circle</button>
          <button type="button" data-tool="arc" class="diagram-tool px-2 py-1.5 rounded-md" title="Click-drag from the arc's center; how far you drag sets the radius, and swinging the drag around sets how much of the arc is drawn">⌒ Arc</button>
          <button type="button" data-tool="eraser" class="diagram-tool px-2 py-1.5 rounded-md">🧹 Eraser</button>
        </div>
        <input type="color" class="diagram-color w-8 h-8 rounded cursor-pointer border border-ink/10" value="#1f2937" title="Color" />
        <input type="range" class="diagram-width" min="1" max="16" value="3" title="Line width" />
        <button type="button" class="diagram-undo px-2 py-1.5 rounded-md hover:bg-ink/5 font-medium">↩ Undo</button>
        <button type="button" class="diagram-clear px-2 py-1.5 rounded-md hover:bg-ink/5 font-medium">Clear</button>
      </div>
      <canvas class="diagram-canvas w-full border border-ink/10 rounded-lg bg-white touch-none cursor-crosshair" width="600" height="380"></canvas>
      <div class="flex justify-end gap-2 mt-4">
        <button type="button" class="diagram-cancel px-4 py-2 rounded-lg text-sm font-medium text-ink/60 hover:bg-ink/5">Cancel</button>
        <button type="button" class="diagram-insert px-4 py-2 rounded-lg text-sm font-medium bg-forest-800 text-white">Insert diagram</button>
      </div>
    </div>
  `;
  document.body.appendChild(overlay);

  const canvas = overlay.querySelector(".diagram-canvas");
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  let tool = "pen";
  let color = overlay.querySelector(".diagram-color").value;
  let lineWidth = Number(overlay.querySelector(".diagram-width").value);
  let drawing = false;
  let startX = 0;
  let startY = 0;
  let snapshot = null;
  const undoStack = [];

  function setActiveTool(t) {
    tool = t;
    overlay.querySelectorAll(".diagram-tool").forEach((b) => {
      const active = b.dataset.tool === t;
      b.classList.toggle("bg-forest-800", active);
      b.classList.toggle("text-white", active);
    });
  }
  setActiveTool("pen");
  overlay.querySelectorAll(".diagram-tool").forEach((btn) => btn.addEventListener("click", () => setActiveTool(btn.dataset.tool)));
  overlay.querySelector(".diagram-color").addEventListener("input", (e) => (color = e.target.value));
  overlay.querySelector(".diagram-width").addEventListener("input", (e) => (lineWidth = Number(e.target.value)));

  function pushUndo() {
    undoStack.push(canvas.toDataURL());
    if (undoStack.length > 20) undoStack.shift();
  }

  function pos(e) {
    const rect = canvas.getBoundingClientRect();
    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    return { x: (e.clientX - rect.left) * scaleX, y: (e.clientY - rect.top) * scaleY };
  }

  canvas.addEventListener("pointerdown", (e) => {
    drawing = true;
    canvas.setPointerCapture(e.pointerId);
    pushUndo();
    const p = pos(e);
    startX = p.x;
    startY = p.y;
    ctx.lineJoin = "round";
    ctx.lineCap = "round";
    if (tool === "pen" || tool === "eraser") {
      ctx.beginPath();
      ctx.moveTo(p.x, p.y);
    } else {
      snapshot = ctx.getImageData(0, 0, canvas.width, canvas.height);
    }
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!drawing) return;
    const p = pos(e);
    if (tool === "pen") {
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    } else if (tool === "eraser") {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = lineWidth * 3;
      ctx.lineTo(p.x, p.y);
      ctx.stroke();
    } else {
      ctx.putImageData(snapshot, 0, 0);
      ctx.strokeStyle = color;
      ctx.lineWidth = lineWidth;
      ctx.beginPath();
      if (tool === "line") {
        ctx.moveTo(startX, startY);
        ctx.lineTo(p.x, p.y);
      } else if (tool === "rect") {
        ctx.strokeRect(startX, startY, p.x - startX, p.y - startY);
      } else if (tool === "circle") {
        const r = Math.hypot(p.x - startX, p.y - startY);
        ctx.arc(startX, startY, r, 0, Math.PI * 2);
      } else if (tool === "arc") {
        // Center is where the drag started; radius comes from drag
        // distance and the sweep end angle comes from drag direction,
        // so swinging the pointer around the center draws more or
        // less of the circle (start angle is fixed pointing straight
        // up, like the 12 o'clock position on a clock face).
        const r = Math.hypot(p.x - startX, p.y - startY);
        const endAngle = Math.atan2(p.y - startY, p.x - startX);
        ctx.arc(startX, startY, r, -Math.PI / 2, endAngle);
      }
      ctx.stroke();
    }
  });

  ["pointerup", "pointercancel", "pointerleave"].forEach((ev) =>
    canvas.addEventListener(ev, () => { drawing = false; })
  );

  overlay.querySelector(".diagram-undo").addEventListener("click", () => {
    const last = undoStack.pop();
    if (!last) return;
    const img = new Image();
    img.onload = () => ctx.drawImage(img, 0, 0);
    img.src = last;
  });

  overlay.querySelector(".diagram-clear").addEventListener("click", () => {
    pushUndo();
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  });

  if (initialDataUrl) {
    const img = new Image();
    img.onload = () => ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    img.src = initialDataUrl;
  }

  function close() { overlay.remove(); }
  overlay.querySelector(".diagram-close").addEventListener("click", close);
  overlay.querySelector(".diagram-cancel").addEventListener("click", close);
  overlay.addEventListener("click", (e) => { if (e.target === overlay) close(); });

  overlay.querySelector(".diagram-insert").addEventListener("click", () => {
    onSave(canvas.toDataURL("image/png"));
    close();
  });
}

/* ---------- Student-facing rendering ---------- */

/** Builds the HTML for one question in the "taking a test" view —
 * diagram (if any) + math-rendered text + options. Caller must call
 * renderMathIn() on the parent container after inserting this HTML. */
function renderCbtQuestionForTaking(q, qi) {
  return `
    <div class="cbt-take-question">
      <p class="font-medium mb-2">${qi + 1}. ${escapeHtml(q.q)}</p>
      ${q.diagram ? `<img src="${q.diagram}" class="max-h-64 rounded-lg border border-ink/10 mb-3" alt="Question diagram" />` : ""}
      <div class="space-y-1.5">
        ${q.options.map((opt, oi) => `
          <label class="flex items-center gap-2 text-sm px-3 py-2 rounded-lg border border-ink/10 hover:border-forest-600/40 cursor-pointer">
            <input type="radio" name="cbt-answer-${qi}" value="${oi}" />
            <span>${escapeHtml(opt)}</span>
          </label>
        `).join("")}
      </div>
    </div>
  `;
}
