/* ============================================================
   finance-pdf.js — PDFs for the finance module: fee invoices,
   payment receipts and ledger reports. Built on pdf-utils.js
   (pdfHeader / pdfFooter / savePdf / PDF_TABLE_STYLE), so load it
   after that file. jsPDF's built-in fonts have no "₦" glyph, so
   amounts print as "NGN 1,234.00".
   ============================================================ */

function pdfMoney(n) {
  const v = Number(n) || 0;
  const s = Math.abs(v).toLocaleString("en-NG", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${v < 0 ? "-" : ""}NGN ${s}`;
}

function pdfDate(v) {
  if (!v) return "";
  const d = new Date(String(v).replace(" ", "T"));
  return isNaN(d) ? "" : d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

function pdfKeyValues(doc, y, pairs) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const colW = (pageWidth - PDF_MARGIN * 2) / 2;
  doc.setFontSize(9.5);
  pairs.forEach((p, i) => {
    const x = PDF_MARGIN + (i % 2) * colW;
    const yy = y + Math.floor(i / 2) * 30;
    doc.setFont("helvetica", "normal");
    doc.setTextColor(...PDF_BRAND_GRAY);
    doc.text(String(p[0]).toUpperCase(), x, yy);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(20, 20, 20);
    doc.text(String(p[1] || "—"), x, yy + 13);
  });
  return y + Math.ceil(pairs.length / 2) * 30 + 6;
}

function downloadInvoicePdf(inv, payments = []) {
  const doc = newPdfDoc();
  let y = pdfHeader(doc, `Fee Invoice ${inv.invoice_no}`, `${inv.term || ""} ${inv.session || ""}`.trim());
  y = pdfKeyValues(doc, y + 4, [
    ["Student", inv.student_name],
    ["Student ID", inv.school_id],
    ["Class", `${inv.class_name || ""}${inv.arm ? " " + inv.arm : ""}`],
    ["Due date", pdfDate(inv.due_date) || "On resumption"],
    ["Status", String(inv.status || "").toUpperCase()],
    ["Issued", pdfDate(inv.created)],
  ]);
  const items = Array.isArray(inv.items) ? inv.items : [];
  doc.autoTable({
    ...PDF_TABLE_STYLE,
    startY: y,
    head: [["#", "Description", "Amount"]],
    body: items.map((it, i) => [i + 1, it.description, pdfMoney(it.amount)]),
    foot: [
      ["", "Total", pdfMoney(inv.amount)],
      ["", "Paid", pdfMoney(inv.amount_paid)],
      ["", "Balance due", pdfMoney(inv.balance)],
    ],
    columnStyles: { 0: { cellWidth: 30 }, 2: { halign: "right" } },
    footStyles: { fillColor: [245, 245, 240], textColor: 20, fontStyle: "bold" },
  });
  const posted = payments.filter((p) => p.status !== "reversed");
  if (posted.length) {
    doc.autoTable({
      ...PDF_TABLE_STYLE,
      startY: doc.lastAutoTable.finalY + 18,
      head: [["Receipt", "Date", "Method", "Amount"]],
      body: posted.map((p) => [p.receipt_no, pdfDate(p.paid_on), String(p.method || "").replace("_", " "), pdfMoney(p.amount)]),
      columnStyles: { 3: { halign: "right" } },
    });
  }
  if (inv.note) {
    doc.setFontSize(9);
    doc.setTextColor(...PDF_BRAND_GRAY);
    doc.text(`Note: ${inv.note}`, PDF_MARGIN, doc.lastAutoTable.finalY + 22, { maxWidth: 500 });
  }
  pdfFooter(doc);
  savePdf(doc, `${inv.invoice_no}-${pdfSafeName(inv.student_name || "")}.pdf`);
}

function downloadReceiptPdf(pay, inv) {
  const doc = newPdfDoc();
  let y = pdfHeader(doc, `Payment Receipt ${pay.receipt_no}`, "Official receipt for school fees");
  y = pdfKeyValues(doc, y + 4, [
    ["Received from", pay.student_name],
    ["Student ID", pay.school_id],
    ["Class", pay.class_name],
    ["Date paid", pdfDate(pay.paid_on)],
    ["Method", String(pay.method || "").replace("_", " ")],
    ["Reference", pay.reference || "—"],
    ["For invoice", `${pay.invoice_no}${inv ? ` (${inv.term || ""} ${inv.session || ""})` : ""}`],
    ["Received by", pay.received_by_name || "Bursary"],
  ]);
  doc.setFillColor(240, 244, 241);
  doc.roundedRect(PDF_MARGIN, y + 4, doc.internal.pageSize.getWidth() - PDF_MARGIN * 2, 56, 6, 6, "F");
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9.5);
  doc.setTextColor(...PDF_BRAND_GRAY);
  doc.text("AMOUNT RECEIVED", PDF_MARGIN + 16, y + 26);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(20);
  doc.setTextColor(...PDF_BRAND_GREEN);
  doc.text(pdfMoney(pay.amount), PDF_MARGIN + 16, y + 48);
  if (inv) {
    doc.setFontSize(10);
    doc.setTextColor(20, 20, 20);
    doc.text(`Balance after this payment: ${pdfMoney(inv.balance)}`, doc.internal.pageSize.getWidth() - PDF_MARGIN - 16, y + 48, { align: "right" });
  }
  if (pay.status === "reversed") {
    doc.setFontSize(48);
    doc.setTextColor(200, 40, 40);
    doc.text("REVERSED", 150, 420, { angle: 30 });
  }
  pdfFooter(doc);
  savePdf(doc, `${pay.receipt_no}-${pdfSafeName(pay.student_name || "")}.pdf`);
}

/** Generic report: head = ["Code","Account",...], body rows, optional foot rows. */
function downloadFinanceReportPdf(title, subtitle, head, body, foot, { rightCols = [] } = {}) {
  const doc = newPdfDoc();
  const y = pdfHeader(doc, title, subtitle);
  const columnStyles = {};
  rightCols.forEach((c) => (columnStyles[c] = { halign: "right" }));
  doc.autoTable({
    ...PDF_TABLE_STYLE,
    startY: y,
    head: [head],
    body,
    foot: foot && foot.length ? foot : undefined,
    columnStyles,
    footStyles: { fillColor: [245, 245, 240], textColor: 20, fontStyle: "bold" },
    didParseCell: (data) => {
      const raw = data.row.raw;
      if (raw && raw._style === "group") { data.cell.styles.fontStyle = "bold"; data.cell.styles.textColor = PDF_BRAND_GREEN; }
      if (raw && raw._style === "total") { data.cell.styles.fontStyle = "bold"; }
    },
  });
  pdfFooter(doc);
  savePdf(doc, `${pdfSafeName(title)}.pdf`);
}
