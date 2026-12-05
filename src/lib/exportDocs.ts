import * as XLSX from 'xlsx';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatINR, formatShortDate, getNowISTLabel } from '../shared/finance';
import { PAYMENT_MODE_LABELS, TX_TYPE_LABELS } from '../shared/i18n';
import type {
  ClientBill,
  Company,
  Site,
  Worker,
  WorkerKhataSummary,
  WorkerTransaction,
} from '../shared/types';

function cleanFilename(name: string): string {
  return name.toLowerCase().replace(/[^a-z0-9-_]+/g, '-').replace(/-+/g, '-');
}

function pdfINR(amount: number): string {
  // jsPDF built-in Helvetica does not render ₹ glyph reliably; use Rs. for crisp A4 PDFs
  const formatted = formatINR(amount).replace('₹', 'Rs. ');
  return formatted;
}

function drawCompanyHeader(doc: jsPDF, company: Company, title: string, subtitle: string): number {
  const width = doc.internal.pageSize.getWidth();
  doc.setFillColor(8, 20, 38); // Deep Navy #081426
  doc.rect(0, 0, width, 34, 'F');
  doc.setFillColor(212, 175, 87); // Metallic Gold #D4AF57
  doc.rect(0, 34, width, 1.5, 'F');

  doc.setTextColor(212, 175, 87);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.text(company.name.toUpperCase(), 14, 13);

  doc.setTextColor(220, 230, 242);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.text(`${company.address}, ${company.city}, ${company.state}`, 14, 20);
  doc.text(
    `Phone: ${company.phone}  |  Email: ${company.email}${company.gstin ? `  |  GSTIN: ${company.gstin}` : ''}`,
    14,
    26
  );

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.text(title, width - 14, 14, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(180, 198, 220);
  doc.text(subtitle, width - 14, 21, { align: 'right' });
  doc.text(`Generated (IST): ${getNowISTLabel()}`, width - 14, 27, { align: 'right' });

  doc.setTextColor(20, 30, 48);
  return 44;
}

function sanitizeExcelCell(val: string | number): string | number {
  if (typeof val !== 'string') return val;
  if (/^[=+@\t\r]/.test(val) || /^-[A-Za-z=(+]/.test(val)) {
    return `'${val}`;
  }
  return val;
}

export function exportRowsToExcel(
  filename: string,
  sheetName: string,
  rows: Array<Record<string, string | number>>
): void {
  const safeRows = rows.map((row) => {
    const clean: Record<string, string | number> = {};
    for (const [k, v] of Object.entries(row)) {
      clean[k] = sanitizeExcelCell(v);
    }
    return clean;
  });
  const ws = XLSX.utils.json_to_sheet(
    safeRows.length > 0 ? safeRows : [{ Info: 'No records matching filters' }]
  );
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, sheetName.slice(0, 31));
  XLSX.writeFile(wb, `${cleanFilename(filename)}.xlsx`);
}

export function exportTableToPDF(params: {
  company: Company;
  filename: string;
  title: string;
  subtitle: string;
  headers: string[];
  rows: Array<Array<string | number>>;
  summaryLines?: Array<{ label: string; value: string }>;
  orientation?: 'portrait' | 'landscape';
}): void {
  const doc = new jsPDF({ orientation: params.orientation ?? 'portrait', unit: 'mm', format: 'a4' });
  let y = drawCompanyHeader(doc, params.company, params.title, params.subtitle);

  if (params.summaryLines && params.summaryLines.length > 0) {
    doc.setFontSize(9);
    doc.setFillColor(244, 246, 250);
    doc.rect(14, y - 4, doc.internal.pageSize.getWidth() - 28, 12, 'F');
    const colW = (doc.internal.pageSize.getWidth() - 28) / Math.min(4, params.summaryLines.length);
    params.summaryLines.slice(0, 4).forEach((item, idx) => {
      const x = 16 + idx * colW;
      doc.setTextColor(90, 105, 125);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.text(item.label, x, y);
      doc.setTextColor(8, 20, 38);
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.text(item.value.replace(/₹/g, 'Rs. '), x, y + 5);
    });
    y += 14;
  }

  autoTable(doc, {
    startY: y,
    head: [params.headers],
    body: params.rows.map((r) => r.map((cell) => String(cell).replace(/₹/g, 'Rs. '))),
    styles: { fontSize: 8, cellPadding: 2.5, textColor: [20, 32, 50] },
    headStyles: { fillColor: [17, 36, 59], textColor: [212, 175, 87], fontStyle: 'bold' },
    alternateRowStyles: { fillColor: [248, 249, 252] },
    margin: { left: 14, right: 14 },
  });

  doc.save(`${cleanFilename(params.filename)}.pdf`);
}

export function exportSalarySlipPDF(params: {
  company: Company;
  worker: Worker;
  khata: WorkerKhataSummary;
  transactions: WorkerTransaction[];
  periodLabel: string;
}): void {
  const { company, worker, khata, transactions, periodLabel } = params;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  let y = drawCompanyHeader(doc, company, 'WORKER SALARY SLIP', `Period: ${periodLabel}`);

  doc.setFontSize(10);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(8, 20, 38);
  doc.text(`${worker.fullName} (${worker.workerCode})`, 14, y);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(70, 85, 105);
  doc.text(`Father's Name: ${worker.fatherName || '-'}  |  Mobile: ${worker.mobile}`, 14, y + 5.5);
  doc.text(`Current Site: ${khata.siteName}  |  Daily Wage: ${pdfINR(worker.dailyWage)}`, 14, y + 11);
  doc.text(
    `Payment Profile: ${worker.hasBankAccount ? worker.bankDetails || 'Bank Account on file' : 'No Bank Account (Cash / UPI)'}${worker.upiId ? ` · UPI: ${worker.upiId}` : ''}`,
    14,
    y + 16.5
  );

  y += 24;

  autoTable(doc, {
    startY: y,
    head: [['Salary Component', 'Details', 'Amount (INR)']],
    body: [
      ['Present Days (P)', `${khata.presentDays} full days`, ''],
      ['Half Days (H)', `${khata.halfDays} half days (0.5 each)`, ''],
      ['Absent Days (A)', `${khata.absentDays} days`, ''],
      ['Total Attendance Earned', `${khata.totalAttendanceDays} effective days`, pdfINR(khata.attendanceEarned)],
      ['Approved Extra Earnings', 'Overtime / bonus', pdfINR(khata.extraEarnings)],
      ['Gross Total Earned', '', pdfINR(khata.totalEarned)],
      ['Approved Adjustments', '', pdfINR(khata.adjustments)],
      ['Less: Advances Paid', '', `- ${pdfINR(khata.totalAdvance)}`],
      ['Less: Salary Payments Made', '', `- ${pdfINR(khata.totalPaid)}`],
      ['Less: Deductions', '', `- ${pdfINR(khata.deductions)}`],
      ['NET PAYABLE BALANCE', '', pdfINR(khata.remainingBalance)],
    ],
    styles: { fontSize: 8.5, cellPadding: 3 },
    headStyles: { fillColor: [17, 36, 59], textColor: [212, 175, 87] },
    columnStyles: { 2: { halign: 'right', fontStyle: 'bold' } },
    margin: { left: 14, right: 14 },
  });

  const afterMain = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 90;

  if (khata.siteBreakdown.length > 0) {
    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(8, 20, 38);
    doc.text('Site-wise Historical Breakdown', 14, afterMain + 10);
    autoTable(doc, {
      startY: afterMain + 13,
      head: [['Site', 'P', 'H', 'A', 'Total Days', 'Earned', 'Advance', 'Paid']],
      body: khata.siteBreakdown.map((b) => [
        b.siteName,
        b.presentDays,
        b.halfDays,
        b.absentDays,
        b.totalDays,
        pdfINR(b.earned),
        pdfINR(b.advances),
        pdfINR(b.paid),
      ]),
      styles: { fontSize: 8, cellPadding: 2.3 },
      headStyles: { fillColor: [25, 50, 80], textColor: [255, 255, 255] },
      margin: { left: 14, right: 14 },
    });
  }

  const afterSite = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? afterMain + 35;

  if (transactions.length > 0 && afterSite < 230) {
    doc.setFontSize(9.5);
    doc.setFont('helvetica', 'bold');
    doc.text('Ledger Transactions', 14, afterSite + 10);
    autoTable(doc, {
      startY: afterSite + 13,
      head: [['Receipt', 'Date', 'Type', 'Mode', 'Remarks', 'Amount']],
      body: transactions.slice(0, 15).map((t) => [
        t.receiptNo,
        formatShortDate(t.date),
        TX_TYPE_LABELS[t.type].en,
        PAYMENT_MODE_LABELS[t.paymentMode].en,
        t.remarks || '-',
        pdfINR(t.amount),
      ]),
      styles: { fontSize: 7.5, cellPadding: 2 },
      headStyles: { fillColor: [25, 50, 80], textColor: [255, 255, 255] },
      margin: { left: 14, right: 14 },
    });
  }

  const sigY = 272;
  doc.setDrawColor(160, 175, 195);
  doc.line(14, sigY, 75, sigY);
  doc.line(135, sigY, 196, sigY);
  doc.setFontSize(8);
  doc.setTextColor(90, 105, 125);
  doc.text('Worker Signature / Thumb Impression', 14, sigY + 5);
  doc.text(`Authorized Signatory · ${company.name}`, 196, sigY + 5, { align: 'right' });

  doc.save(`salary-slip-${cleanFilename(worker.fullName)}-${cleanFilename(periodLabel)}.pdf`);
}

export function exportPaymentReceiptPDF(params: {
  company: Company;
  worker: Worker;
  site?: Site;
  tx: WorkerTransaction;
}): void {
  const { company, worker, site, tx } = params;
  const doc = new jsPDF({ unit: 'mm', format: 'a5', orientation: 'landscape' });
  const y = drawCompanyHeader(doc, company, 'PAYMENT RECEIPT', `No: ${tx.receiptNo}`);

  autoTable(doc, {
    startY: y + 2,
    body: [
      ['Receipt Number', tx.receiptNo, 'Date (IST)', formatShortDate(tx.date)],
      ['Worker Name', `${worker.fullName} (${worker.workerCode})`, 'Mobile', worker.mobile],
      ['Site', site?.name ?? '-', 'Transaction Type', TX_TYPE_LABELS[tx.type].en],
      ['Payment Mode', PAYMENT_MODE_LABELS[tx.paymentMode].en, 'Reference / UTR', tx.reference || 'N/A'],
      ['Amount Paid', pdfINR(tx.amount), 'Remarks', tx.remarks || '-'],
    ],
    theme: 'grid',
    styles: { fontSize: 9, cellPadding: 3.5 },
    columnStyles: {
      0: { fontStyle: 'bold', fillColor: [244, 246, 250] },
      2: { fontStyle: 'bold', fillColor: [244, 246, 250] },
    },
    margin: { left: 14, right: 14 },
  });

  const sigY = 128;
  doc.setDrawColor(150, 165, 185);
  doc.line(14, sigY, 70, sigY);
  doc.line(140, sigY, 196, sigY);
  doc.setFontSize(8);
  doc.text('Receiver Signature', 14, sigY + 5);
  doc.text('Issued By · Sai Durga Home Painting', 196, sigY + 5, { align: 'right' });

  doc.save(`receipt-${cleanFilename(tx.receiptNo)}.pdf`);
}

export function exportClientBillPDF(params: {
  company: Company;
  bill: ClientBill;
  site?: Site;
}): void {
  const { company, bill, site } = params;
  const doc = new jsPDF({ unit: 'mm', format: 'a4' });
  const y = drawCompanyHeader(doc, company, 'CLIENT RA BILL / INVOICE', `Bill No: ${bill.billNumber}`);

  doc.setFontSize(9.5);
  doc.setFont('helvetica', 'bold');
  doc.text(`Bill To: ${bill.clientName}`, 14, y + 2);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(70, 85, 105);
  doc.text(`Project Site: ${site?.name ?? '-'} (${site?.location ?? ''})`, 14, y + 8);
  doc.text(
    `Bill Date: ${formatShortDate(bill.billDate)}  |  Due Date: ${formatShortDate(bill.dueDate)}  |  Status: ${bill.status.toUpperCase()}`,
    14,
    y + 14
  );

  autoTable(doc, {
    startY: y + 22,
    head: [['Work Description', 'Area (Sq.ft)', 'Rate / Sq.ft', 'Gross Amount']],
    body: [
      [
        bill.workDescription,
        bill.sqft.toLocaleString('en-IN'),
        `Rs. ${bill.rate.toFixed(2)}`,
        pdfINR(bill.grossAmount),
      ],
    ],
    styles: { fontSize: 9, cellPadding: 4 },
    headStyles: { fillColor: [17, 36, 59], textColor: [212, 175, 87] },
    columnStyles: { 1: { halign: 'right' }, 2: { halign: 'right' }, 3: { halign: 'right', fontStyle: 'bold' } },
    margin: { left: 14, right: 14 },
  });

  const afterWork = (doc as unknown as { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? y + 60;

  autoTable(doc, {
    startY: afterWork + 8,
    body: [
      ['Previous Outstanding', pdfINR(bill.previousOutstanding)],
      ['Gross Current Bill Amount', pdfINR(bill.grossAmount)],
      [`Less: Retention / Hold (${bill.holdPercentage}%)`, `- ${pdfINR(bill.holdAmount)}`],
      ['Less: Advance Received', `- ${pdfINR(bill.advanceReceived)}`],
      ['Less: Payments Received', `- ${pdfINR(bill.paymentReceived)}`],
      ['FINAL NET BALANCE PAYABLE', pdfINR(bill.finalBalance)],
    ],
    theme: 'striped',
    styles: { fontSize: 9.5, cellPadding: 3.5 },
    columnStyles: {
      0: { fontStyle: 'bold' },
      1: { halign: 'right', fontStyle: 'bold' },
    },
    margin: { left: 95, right: 14 },
  });

  doc.setFontSize(8);
  doc.setTextColor(100, 115, 135);
  doc.text('Note: Retention/hold amount is payable upon defect liability completion. All calculations in INR.', 14, 248);

  doc.line(14, 270, 72, 270);
  doc.line(138, 270, 196, 270);
  doc.text('Client Representative', 14, 275);
  doc.text(`For ${company.name}`, 196, 275, { align: 'right' });

  doc.save(`bill-${cleanFilename(bill.billNumber)}.pdf`);
}

export function buildWhatsAppHref(text: string, phone?: string): string {
  const digits = (phone ?? '').replace(/\D/g, '');
  const formattedPhone = digits.length === 10 ? `91${digits}` : digits;
  const encoded = encodeURIComponent(text);
  return formattedPhone ? `https://wa.me/${formattedPhone}?text=${encoded}` : `https://wa.me/?text=${encoded}`;
}
