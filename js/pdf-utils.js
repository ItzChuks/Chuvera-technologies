/* ============================================================
   PDF EXPORT UTILITIES
   Shared by admin.html, staff.html and student.html for every
   "Download PDF" button: student/staff lists, the classes &
   subjects list, scores/subject reports, and individual report
   cards.

   Built on jsPDF + jspdf-autotable, loaded via CDN just before
   this file on each page (see the <script> tags near the bottom
   of admin.html / staff.html / student.html). Nothing here talks
   to Appwrite directly — callers gather the data (from their own
   cache or a fresh query) and pass plain objects/arrays in, which
   keeps this file reusable across all three dashboards.
   ============================================================ */

const PDF_BRAND_GREEN = [43, 86, 70]; // matches the site's forest-800
const PDF_BRAND_GRAY = [110, 110, 110];
const PDF_MARGIN = 40;

function pdfLibsReady() {
  return typeof window.jspdf !== "undefined" && typeof window.jspdf.jsPDF === "function";
}

function newPdfDoc() {
  if (!pdfLibsReady()) {
    throw new Error("PDF library didn't load. Check your connection and try again.");
  }
  const { jsPDF } = window.jspdf;
  return new jsPDF({ unit: "pt", format: "a4" });
}

/** Draws the shared letterhead (school name, doc title, subtitle,
 * generated-on stamp, rule line) and returns the y-coordinate
 * content should start at. */
function pdfHeader(doc, title, subtitle) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const schoolName = (typeof POCKETBASE_CONFIG !== "undefined" && POCKETBASE_CONFIG.schoolName) || "School";

  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.setTextColor(...PDF_BRAND_GREEN);
  doc.text(schoolName, PDF_MARGIN, 46);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...PDF_BRAND_GRAY);
  doc.text(`Generated ${new Date().toLocaleString()}`, pageWidth - PDF_MARGIN, 46, { align: "right" });

  doc.setFont("helvetica", "bold");
  doc.setFontSize(12.5);
  doc.setTextColor(20, 20, 20);
  doc.text(title, PDF_MARGIN, 70);

  let y = 88;
  if (subtitle) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(...PDF_BRAND_GRAY);
    doc.text(subtitle, PDF_MARGIN, 86);
    y = 98;
  }

  doc.setDrawColor(...PDF_BRAND_GREEN);
  doc.setLineWidth(1);
  doc.line(PDF_MARGIN, y, pageWidth - PDF_MARGIN, y);

  return y + 20;
}

/** Stamps "<School> · Page X of Y" at the bottom of every page.
 * Call once, right before doc.save(), so the total page count is
 * already final. */
function pdfFooter(doc) {
  const schoolName = (typeof POCKETBASE_CONFIG !== "undefined" && POCKETBASE_CONFIG.schoolName) || "School";
  const pageCount = doc.internal.getNumberOfPages();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...PDF_BRAND_GRAY);
    doc.text(`${schoolName} · Page ${i} of ${pageCount}`, pageWidth / 2, pageHeight - 24, { align: "center" });
  }
}

function savePdf(doc, filename) {
  pdfFooter(doc);
  doc.save(filename);
}

/** Turns arbitrary text into a safe PDF filename fragment. */
function pdfSafeName(str) {
  return String(str || "").trim().replace(/[^a-z0-9]+/gi, "-").replace(/^-+|-+$/g, "").toLowerCase() || "file";
}

const PDF_TABLE_STYLE = {
  styles: { fontSize: 8.5, cellPadding: 5.5, textColor: [30, 30, 30] },
  headStyles: { fillColor: PDF_BRAND_GREEN, textColor: 255, fontStyle: "bold" },
  alternateRowStyles: { fillColor: [244, 248, 246] },
  margin: { left: PDF_MARGIN, right: PDF_MARGIN },
};

/* ---------- Students list ---------- */
function downloadStudentsListPdf(students, { subtitle = "" } = {}) {
  if (typeof toast === "function" && (!students || students.length === 0)) {
    toast("No students to export.", "error");
    return;
  }
  const doc = newPdfDoc();
  const count = students.length;
  const startY = pdfHeader(doc, "Student List", subtitle || `${count} student${count === 1 ? "" : "s"}`);

  doc.autoTable({
    startY,
    ...PDF_TABLE_STYLE,
    head: [["Name", "School ID", "Class", "Arm", "Department", "Guardian", "Guardian phone"]],
    body: students.map((s) => [
      s.full_name || "—",
      s.school_id || "—",
      s.class_name || "—",
      s.arm || "—",
      s.department || "—",
      s.guardian_name || "—",
      s.guardian_phone || "—",
    ]),
  });

  savePdf(doc, `students-list-${pdfSafeName(new Date().toISOString().slice(0, 10))}.pdf`);
}

/* ---------- Staff list ---------- */
function downloadStaffListPdf(staffList) {
  if (typeof toast === "function" && (!staffList || staffList.length === 0)) {
    toast("No staff to export.", "error");
    return;
  }
  const doc = newPdfDoc();
  const count = staffList.length;
  const startY = pdfHeader(doc, "Staff List", `${count} staff member${count === 1 ? "" : "s"}`);

  doc.autoTable({
    startY,
    ...PDF_TABLE_STYLE,
    head: [["Name", "School ID", "Position", "Classes", "Subjects"]],
    body: staffList.map((s) => [
      s.full_name || "—",
      s.school_id || "—",
      s.position || "—",
      (s.classes || []).join(", ") || "—",
      (s.subjects || []).join(", ") || "—",
    ]),
  });

  savePdf(doc, `staff-list-${pdfSafeName(new Date().toISOString().slice(0, 10))}.pdf`);
}

/* ---------- Classes & subjects ---------- */
function downloadClassesPdf(classes) {
  if (typeof toast === "function" && (!classes || classes.length === 0)) {
    toast("No classes to export.", "error");
    return;
  }
  const doc = newPdfDoc();
  const count = classes.length;
  const startY = pdfHeader(doc, "Classes & Subjects", `${count} class${count === 1 ? "" : "es"}`);

  doc.autoTable({
    startY,
    ...PDF_TABLE_STYLE,
    head: [["Class", "Arms", "Departments", "Subjects"]],
    body: classes.map((c) => [
      c.name || "—",
      (c.arms || []).join(", ") || "—",
      (c.departments || []).join(", ") || "—",
      (c.subjects || []).join(", ") || "—",
    ]),
  });

  savePdf(doc, `classes-subjects.pdf`);
}

/* ---------- Scores / subject report (admin Scores tab, staff entry sheet) ---------- */
function downloadScoresPdf(scores, { className = "", subject = "", term = "" } = {}) {
  if (typeof toast === "function" && (!scores || scores.length === 0)) {
    toast("No scores to export.", "error");
    return;
  }
  const doc = newPdfDoc();
  const subtitle = [className, subject, term].filter(Boolean).join(" · ") || `${scores.length} record(s)`;
  const startY = pdfHeader(doc, "Scores Report", subtitle);

  doc.autoTable({
    startY,
    ...PDF_TABLE_STYLE,
    head: [["Student", "CA1", "CA2", "Exam", "Total", "Grade", "Position"]],
    body: scores.map((r) => [
      r.student_name || r.student_id || "—",
      r.ca1 ?? "—",
      r.ca2 ?? "—",
      r.exam ?? "—",
      r.total ?? "—",
      r.grade ?? "—",
      r.position ?? "—",
    ]),
  });

  savePdf(doc, `scores-${pdfSafeName([className, subject, term].filter(Boolean).join("-")) || "report"}.pdf`);
}

/* ---------- Individual report card ---------- */

/** One term's worth of scores + remarks, laid out as a labelled
 * block: subject table, total/average line, then teacher's and
 * admin's remarks (taken from whichever score row has them). Used
 * both for a single-term report card and as one section of a
 * multi-term one. Returns the y-coordinate after everything drawn. */
function drawReportTermSection(doc, y, termLabel, termScores) {
  const pageWidth = doc.internal.pageSize.getWidth();

  doc.setFont("helvetica", "bold");
  doc.setFontSize(10.5);
  doc.setTextColor(...PDF_BRAND_GREEN);
  doc.text(termLabel, PDF_MARGIN, y);
  y += 14;

  if (!termScores || termScores.length === 0) {
    doc.setFont("helvetica", "italic");
    doc.setFontSize(9.5);
    doc.setTextColor(...PDF_BRAND_GRAY);
    doc.text("No scores published for this term yet.", PDF_MARGIN, y);
    return y + 20;
  }

  doc.autoTable({
    startY: y,
    ...PDF_TABLE_STYLE,
    styles: { ...PDF_TABLE_STYLE.styles, fontSize: 9 },
    head: [["Subject", "CA1", "CA2", "Exam", "Total", "Grade", "Position"]],
    body: termScores.map((r) => [
      r.subject || "—",
      r.ca1 ?? "—",
      r.ca2 ?? "—",
      r.exam ?? "—",
      r.total ?? "—",
      r.grade ?? "—",
      r.position ?? "—",
    ]),
  });

  y = doc.lastAutoTable.finalY + 18;

  const totalScore = termScores.reduce((sum, r) => sum + (Number(r.total) || 0), 0);
  const average = (totalScore / termScores.length).toFixed(1);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(9.5);
  doc.setTextColor(20, 20, 20);
  doc.text(`Total: ${totalScore}     Average: ${average}`, PDF_MARGIN, y);
  y += 18;

  const remarkDoc = termScores.find((r) => r.teacher_remark || r.admin_remark);
  if (remarkDoc && (remarkDoc.teacher_remark || remarkDoc.admin_remark)) {
    const wrapWidth = pageWidth - PDF_MARGIN * 2;

    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(...PDF_BRAND_GRAY);
    doc.text("Teacher's remark:", PDF_MARGIN, y);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(20, 20, 20);
    const teacherLines = doc.splitTextToSize(remarkDoc.teacher_remark || "—", wrapWidth - 110);
    doc.text(teacherLines, PDF_MARGIN + 110, y);
    y += Math.max(12, teacherLines.length * 12) + 8;

    doc.setFont("helvetica", "bold");
    doc.setFontSize(9);
    doc.setTextColor(...PDF_BRAND_GRAY);
    doc.text("Admin's remark:", PDF_MARGIN, y);
    doc.setFont("helvetica", "normal");
    doc.setTextColor(20, 20, 20);
    const adminLines = doc.splitTextToSize(remarkDoc.admin_remark || "—", wrapWidth - 110);
    doc.text(adminLines, PDF_MARGIN + 110, y);
    y += Math.max(12, adminLines.length * 12) + 14;
  } else {
    y += 8;
  }

  return y;
}

/** Draws the student identity block (name, ID, class/arm/dept)
 * shared by both report-card variants below. */
function drawReportCardIdentity(doc, y, profile) {
  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(20, 20, 20);
  doc.text(profile.full_name || "—", PDF_MARGIN, y);
  y += 16;

  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...PDF_BRAND_GRAY);
  const metaLine = [
    `ID: ${profile.school_id || "—"}`,
    `Class: ${profile.class_name || "—"}${profile.arm ? " (" + profile.arm + ")" : ""}`,
    profile.department ? `Dept: ${profile.department}` : null,
  ].filter(Boolean).join("   ·   ");
  doc.text(metaLine, PDF_MARGIN, y);
  return y + 22;
}

/** Single-term report card — used by the student's own "Download
 * PDF" button (their currently selected term) and by admin/staff
 * downloading one specific term for one student. */
function downloadReportCardPdf(profile, scores, { term = "", session = "", attendance = null } = {}) {
  const doc = newPdfDoc();
  let y = pdfHeader(doc, "Student Report Card", [term, session].filter(Boolean).join(" · "));
  y = drawReportCardIdentity(doc, y, profile);
  if (attendance && attendance.total) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(9.5);
    doc.setTextColor(...PDF_BRAND_GRAY);
    doc.text(`Attendance: present ${attendance.present + attendance.late} of ${attendance.total} school days (${attendance.pct}%)${attendance.late ? ` · late ${attendance.late}` : ""}${attendance.absent ? ` · absent ${attendance.absent}` : ""}`, PDF_MARGIN, y - 6);
    y += 12;
  }
  drawReportTermSection(doc, y, term || "Scores", scores);

  savePdf(doc, `report-card-${pdfSafeName(profile.school_id || profile.full_name)}-${pdfSafeName(term || "term")}.pdf`);
}

/** Full/cumulative report card — every term that has at least one
 * score on record for this student, each as its own section on the
 * same document. This is what admin's and staff's per-student
 * "Report" download produces, since they aren't tied to whichever
 * term happens to be selected in a dropdown. `allScores` is the
 * student's complete scores list (any term), unfiltered. */
function downloadFullReportCardPdf(profile, allScores, { session = "" } = {}) {
  const doc = newPdfDoc();
  let y = pdfHeader(doc, "Student Report Card", session || "All terms on record");
  y = drawReportCardIdentity(doc, y, profile);

  const byTerm = new Map();
  (allScores || []).forEach((r) => {
    const key = r.term || "Unspecified term";
    if (!byTerm.has(key)) byTerm.set(key, []);
    byTerm.get(key).push(r);
  });

  const termOrder = ["First Term", "Second Term", "Third Term"];
  const terms = [...byTerm.keys()].sort((a, b) => {
    const ai = termOrder.indexOf(a), bi = termOrder.indexOf(b);
    if (ai === -1 && bi === -1) return a.localeCompare(b);
    if (ai === -1) return 1;
    if (bi === -1) return -1;
    return ai - bi;
  });

  if (terms.length === 0) {
    doc.setFont("helvetica", "italic");
    doc.setFontSize(9.5);
    doc.setTextColor(...PDF_BRAND_GRAY);
    doc.text("No scores published for this student yet.", PDF_MARGIN, y + 6);
  } else {
    const pageHeight = doc.internal.pageSize.getHeight();
    terms.forEach((termLabel, i) => {
      if (i > 0 && y > pageHeight - 160) {
        doc.addPage();
        y = 50;
      }
      y = drawReportTermSection(doc, y, termLabel, byTerm.get(termLabel));
    });
  }

  savePdf(doc, `report-card-${pdfSafeName(profile.school_id || profile.full_name)}-full.pdf`);
}

/* ============================================================
   ID CARD — PRINT / DOWNLOAD
   Opens a dedicated print window sized to a real ID card
   (CR80 standard, 85.6mm x 54mm — the size of a bank card) with
   the person's actual photo embedded as a normal <img>, so this
   never has to touch canvas/toDataURL and never runs into
   cross-origin pixel-read issues the way a canvas export would.
   The user hits Print (or the browser's own dialog) and can
   "Save as PDF" from there — that's the "download for print out"
   path for every ID card in the app (admin view, and both the
   student and staff dashboards).
   ============================================================ */

const ID_CARD_GREEN_900 = "#0e1f19";
const ID_CARD_GREEN_700 = "#2b5646";
const ID_CARD_GREEN_600 = "#3c7360";

// Card color follows the *role on the card*, not whichever portal is
// doing the printing — a student's ID is always amber and a staff
// member's is always blue, whether it's printed from the student's
// own dashboard, the staff dashboard, or the admin table. Mirrors
// the accent colors set for student.html/staff.html in their own
// tailwind.config + :root blocks.
const ID_CARD_THEMES = {
  green: { 900: ID_CARD_GREEN_900, 700: ID_CARD_GREEN_700, 600: ID_CARD_GREEN_600 },
  blue: { 900: "#0b1e33", 700: "#1f4e78", 600: "#2f6ea0" },
  amber: { 900: "#2b1704", 700: "#8a4a0f", 600: "#b56b1c" },
};

/** Builds the full standalone HTML document for the print window.
 * `card`: { org, cardLabel, name, subtitle, idLabel, idValue,
 *           photoUrl, initialsText, avatarBg, theme } */
function idCardDocumentHtml(card) {
  const theme = ID_CARD_THEMES[card.theme] || ID_CARD_THEMES.green;
  const photoBlock = card.photoUrl
    ? `<img class="photo" src="${card.photoUrl}" alt="${escapeHtml(card.name)}" />`
    : `<div class="photo photo-fallback" style="background:${card.avatarBg || theme[600]}">${escapeHtml(card.initialsText || "")}</div>`;

  // Back-of-card QR block. Only rendered when the caller supplied
  // a pre-rendered qrDataUrl (a data:image/png;base64,... string —
  // see printIdCard below, which generates this in the main page
  // using the already-loaded qrcode library, rather than asking
  // this print popup to load a CDN script itself). Older records
  // without a qr_secret yet just get a front-only card, unchanged.
  const backCardBlock = card.qrDataUrl
    ? `
  <div class="card-page">
    <div class="card card-back">
      <p class="org back-org">${escapeHtml(card.org)}<br/>Scan to verify identity</p>
      <div class="qr-wrap"><img class="qr-img" src="${card.qrDataUrl}" alt="QR code" /></div>
      <p class="back-hint">Used once at login, after your name &amp; ID, to confirm this is your own card.</p>
    </div>
  </div>`
    : "";

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>${escapeHtml(card.name)} — ${escapeHtml(card.idLabel)}</title>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link href="https://fonts.googleapis.com/css2?family=Sora:wght@600;700;800&family=Inter:wght@400;500;600&family=IBM+Plex+Mono:wght@500;600&display=swap" rel="stylesheet">
<style>
  * {
    box-sizing: border-box; margin: 0; padding: 0;
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
    color-adjust: exact !important;
  }
  @page { size: 85.6mm 54mm; margin: 0; }
  html, body { background: #e8e6df; }
  body {
    font-family: 'Inter', sans-serif;
    min-height: 100vh;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 14px;
    padding: 24px 12px;
  }
  .card {
    position: relative;
    width: 85.6mm;
    height: 54mm;
    border-radius: 3.2mm;
    overflow: hidden;
    color: #fff;
    background: linear-gradient(160deg, ${theme[900]} 0%, ${theme[700]} 55%, ${theme[600]} 100%);
    padding: 4.2mm 4.6mm 3.6mm;
    box-shadow: 0 10px 30px rgba(15,30,25,0.35);
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  .card::before, .card::after {
    -webkit-print-color-adjust: exact !important;
    print-color-adjust: exact !important;
  }
  .card::before {
    content: "";
    position: absolute;
    top: 3mm; left: 50%; transform: translateX(-50%);
    width: 13mm; height: 2.4mm; border-radius: 999px;
    background: rgba(255,255,255,0.25);
  }
  .card::after {
    content: "";
    position: absolute;
    right: -8mm; bottom: -8mm;
    width: 34mm; height: 34mm; border-radius: 999px;
    border: 5mm solid rgba(255,255,255,0.06);
  }
  .top-row { display: flex; justify-content: space-between; align-items: flex-start; margin-top: 2.2mm; }
  .org { font-family: 'IBM Plex Mono', monospace; font-size: 6.4pt; letter-spacing: 0.08em; text-transform: uppercase; color: rgba(255,255,255,0.65); max-width: 44mm; line-height: 1.35; }
  .photo, .photo-fallback {
    width: 15mm; height: 15mm;
    border-radius: 2.4mm;
    object-fit: cover;
    border: 0.6mm solid rgba(255,255,255,0.9);
    box-shadow: 0 2mm 4mm rgba(0,0,0,0.25);
    flex-shrink: 0;
  }
  .photo-fallback { display: flex; align-items: center; justify-content: center; font-family: 'Sora', sans-serif; font-weight: 800; font-size: 12pt; }
  .name { font-family: 'Sora', sans-serif; font-weight: 800; font-size: 12.5pt; margin-top: 3.2mm; line-height: 1.15; }
  .subtitle { font-size: 7.6pt; color: rgba(255,255,255,0.72); margin-top: 1mm; }
  .bottom-row { position: absolute; left: 4.6mm; right: 4.6mm; bottom: 3.4mm; display: flex; justify-content: space-between; align-items: flex-end; }
  .id-label { font-size: 6pt; letter-spacing: 0.08em; text-transform: uppercase; color: rgba(255,255,255,0.5); margin-bottom: 0.8mm; }
  .id-value { font-family: 'IBM Plex Mono', monospace; font-weight: 600; font-size: 11pt; letter-spacing: 0.06em; }
  .barcode { position: absolute; left: 0; right: 0; bottom: 0; height: 2.6mm; background-image: repeating-linear-gradient(90deg, rgba(255,255,255,0.55) 0 0.5mm, transparent 0.5mm 1.2mm, rgba(255,255,255,0.3) 1.2mm 1.6mm, transparent 1.6mm 2.6mm); opacity: 0.85; }

  /* Back of card — QR only, same physical CR80 size as the front */
  .card-back { display: flex; flex-direction: column; align-items: center; justify-content: center; text-align: center; gap: 2.4mm; padding: 3mm; }
  .back-org { position: static; max-width: none; text-align: center; }
  .qr-wrap { background: #fff; border-radius: 1.6mm; padding: 1.6mm; line-height: 0; }
  .qr-wrap canvas, .qr-wrap .qr-img { display: block; width: 22mm; height: 22mm; }
  .back-hint { font-size: 5.6pt; color: rgba(255,255,255,0.6); max-width: 62mm; line-height: 1.3; }

  .card-page:not(:last-of-type) { margin-bottom: 4px; }
  @media print {
    .card-page { page-break-after: always; }
    .card-page:last-of-type { page-break-after: auto; }
  }

  .toolbar { display: flex; gap: 10px; }
  .toolbar button {
    font-family: 'Inter', sans-serif;
    font-weight: 600;
    font-size: 13px;
    padding: 10px 18px;
    border-radius: 10px;
    border: none;
    cursor: pointer;
  }
  .btn-print { background: ${theme[700]}; color: #fff; }
  .hint { font-size: 12px; color: #52524a; text-align: center; max-width: 320px; }

  @media print {
    body { padding: 0; background: #fff; min-height: 0; }
    .toolbar, .hint { display: none !important; }
    .card { box-shadow: none; }
  }
</style>
</head>
<body>
  <div class="card-page">
    <div class="card">
      <div class="top-row">
        <p class="org">${escapeHtml(card.org)}<br/>${escapeHtml(card.cardLabel)}</p>
        ${photoBlock}
      </div>
      <p class="name">${escapeHtml(card.name)}</p>
      <p class="subtitle">${escapeHtml(card.subtitle || "")}</p>
      <div class="bottom-row">
        <div>
          <p class="id-label">${escapeHtml(card.idLabel)}</p>
          <p class="id-value">${escapeHtml(card.idValue || "—")}</p>
        </div>
      </div>
      <div class="barcode"></div>
    </div>
  </div>
  ${backCardBlock}
  <div class="toolbar">
    <button type="button" class="btn-print" onclick="window.print()">🖨 Print / Save as PDF</button>
  </div>
  <p class="hint">Choose "Save as PDF" in the print dialog to download this ID card for printing.${card.qrDataUrl ? " Page 2 is the back — print both sides." : ""}</p>
  <script>
    (function () {
      var photoImg = document.querySelector("img.photo");
      var qrImg = document.querySelector("img.qr-img");
      var photoDone = false;
      var qrDone = !qrImg;

      function maybeGo() { if (photoDone && qrDone) setTimeout(function () { window.print(); }, 200); }

      function waitFor(el, onDone) {
        if (!el || el.complete) { onDone(); return; }
        el.addEventListener("load", onDone);
        el.addEventListener("error", onDone);
        setTimeout(onDone, 1500); // fallback in case neither event fires
      }

      waitFor(photoImg, function () { photoDone = true; maybeGo(); });
      if (qrImg) waitFor(qrImg, function () { qrDone = true; maybeGo(); });

      maybeGo();
    })();
  </script>
</body>
</html>`;
}

/** Opens the print window for an arbitrary card descriptor (see
 * idCardDocumentHtml for the shape). Shared by the three helpers
 * below — call one of those instead of this directly.
 *
 * If card.qrPayload is set, this renders the QR to a PNG data URL
 * right here in the main page (where the qrcode library is already
 * loaded and known to work) before opening the print window, and
 * hands the popup a plain <img>. The popup never has to load its
 * own script — that's what was leaving the QR square blank before. */
async function printIdCard(card) {
  let qrDataUrl = "";
  if (card.qrPayload) {
    try {
      if (typeof QRCode === "undefined") {
        throw new Error("QRCode library isn't loaded on this page — check the <script> tag for cdn.jsdelivr.net/npm/qrcodejs in this page's <head>.");
      }
      const holder = document.createElement("div");
      holder.style.cssText = "position:fixed;left:-9999px;top:-9999px;";
      document.body.appendChild(holder);
      // eslint-disable-next-line no-new -- constructor renders synchronously into `holder`
      new QRCode(holder, { text: card.qrPayload, width: 440, height: 440, colorDark: "#000000", colorLight: "#ffffff", correctLevel: QRCode.CorrectLevel.M });
      const canvasEl = holder.querySelector("canvas");
      qrDataUrl = canvasEl ? canvasEl.toDataURL("image/png") : "";
      holder.remove();
      if (!qrDataUrl) throw new Error("QRCode rendered no canvas — this browser may not support the canvas element.");
    } catch (err) {
      console.error("QR generation failed:", err);
    }
  }

  const win = window.open("", "_blank", "width=480,height=640");
  if (!win) {
    toast("Your browser blocked the print window — allow pop-ups for this site and try again.", "error");
    return;
  }
  win.document.open();
  win.document.write(idCardDocumentHtml({ ...card, qrDataUrl }));
  win.document.close();
}

/** Builds a card descriptor from a student/staff record + a photo
 * URL resolved by the caller (pb.files.getURL isn't available in
 * every context this file is used from, so it's passed in). */
function idCardFromRecord(record, { cardLabel, idLabel, subtitle, photoUrl, theme }) {
  const name = record.full_name || "—";
  const recordId = record.$id || record.id;
  // Only records created after the QR-login migration have a
  // qr_secret — older ones just print a front-only card until
  // they're re-saved.
  const qrPayload = record.qr_secret ? JSON.stringify({ id: recordId, secret: record.qr_secret }) : "";
  return {
    org: (typeof POCKETBASE_CONFIG !== "undefined" && POCKETBASE_CONFIG.schoolName) || "School",
    cardLabel,
    name,
    subtitle,
    idLabel,
    idValue: record.school_id || "—",
    photoUrl: photoUrl || "",
    initialsText: initials(name),
    avatarBg: avatarColor(record.$id || name),
    qrPayload,
    theme,
  };
}

/** Admin/staff-table entry point: student record + its class name. */
async function downloadStudentIdCardFor(record) {
  const recordId = record.$id || record.id;
  if (!record.qr_secret) {
    try {
      const { qrSecret } = await ensureQrSecret("student", recordId);
      record.qr_secret = qrSecret;
    } catch (err) {
      console.error(err);
      if (typeof toast === "function") toast("Couldn't generate a QR code — printing the card without one.", "error");
    }
  }
  const photoUrl = record.photo ? pb.files.getURL(record, record.photo) : "";
  const subtitle = `${record.class_name || ""}${record.arm ? " · Arm " + record.arm : ""}`;
  printIdCard(idCardFromRecord(record, { cardLabel: "Student ID Card", idLabel: "Student ID", subtitle, photoUrl, theme: "amber" }));
}

/** Admin/staff-table entry point: staff record. */
async function downloadStaffIdCardFor(record) {
  const recordId = record.$id || record.id;
  if (!record.qr_secret) {
    try {
      const { qrSecret } = await ensureQrSecret("staff", recordId);
      record.qr_secret = qrSecret;
    } catch (err) {
      console.error(err);
      if (typeof toast === "function") toast("Couldn't generate a QR code — printing the card without one.", "error");
    }
  }
  const photoUrl = record.photo ? pb.files.getURL(record, record.photo) : "";
  printIdCard(idCardFromRecord(record, { cardLabel: "Staff ID Card", idLabel: "Staff ID", subtitle: record.position || "Staff", photoUrl, theme: "blue" }));
}
