const ExcelJS = require('exceljs');
const PDFDocument = require('pdfkit');
const path = require('path');

// The prepared club letterhead - see docs/LETTERHEAD_TEMPLATE_SPEC.md for
// the exact page/safe-area spec this was built to (A4, 300 DPI,
// 2480x3508px). Drawn as a full-page background on every page of the PDF
// export; report content is confined to the same safe area the spec
// defines so it never overlaps the header or footer artwork.
const LETTERHEAD_PATH = path.join(__dirname, '..', '..', 'assets', 'letterhead.png');

// A4 in points, and the safe-area margins, converted from mm (1mm = 2.83465pt).
const MM_TO_PT = 2.83465;
const PAGE_MARGINS = {
  top: 28.4 * MM_TO_PT,
  bottom: 20 * MM_TO_PT,
  left: 15 * MM_TO_PT,
  right: 15 * MM_TO_PT,
};

const VIEW_LABELS = {
  full: 'Full Meeting Report',
  income: 'Income Only',
  expenses: 'Expenses Only',
  chits: 'Chit-wise Summary',
  collections: 'Collections Only',
};

function formatINR(amount) {
  return `Rs. ${Number(amount || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 })}`;
}

function chitLabel(c) {
  return c.type === 'historical' ? `${c.refNumber} (${c.status})` : c.refNumber;
}

function chitProgress(c) {
  if (c.type === 'historical' || !c.totalMonths) return '\u2014';
  return `${c.monthsElapsed ?? 0}/${c.totalMonths} mo`;
}

function dateLabel(value) {
  if (!value) return 'Undated';
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? String(value)
    : date.toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' });
}

function generatedAtLabel(report) {
  const raw = report.meta?.generatedAt || new Date().toISOString();
  const d = new Date(raw);
  return Number.isNaN(d.getTime())
    ? String(raw)
    : d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function csvCell(value) {
  const text = value === null || value === undefined ? '' : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

function periodLabel(report) {
  if (report.period === 'historical') return 'All-time';
  if (report.range?.from && report.range?.to) {
    const from = new Date(report.range.from).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
    const to = new Date(report.range.to).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
    return `${from} to ${to}`;
  }
  return report.period;
}

function viewSections(report) {
  const v = report.filters?.view || 'full';
  return {
    view: v,
    viewLabel: VIEW_LABELS[v] || VIEW_LABELS.full,
    showCashFlow: v === 'full' && !!report.cashFlow,
    showIncome: v === 'full' || v === 'income',
    showExpenses: v === 'full' || v === 'expenses',
    showChits: v === 'full' || v === 'chits',
    showDraws: v === 'full' || v === 'chits',
    showCollections: v === 'full' || v === 'collections',
    showPending: !!(report.filters?.includePending && (v === 'full' || v === 'collections')),
    showTransactions: v === 'full' || v === 'income' || v === 'expenses' || v === 'chits',
  };
}

function toCSV(report) {
  const s = viewSections(report);
  const lines = [];
  lines.push('Jolly Friends Club - Committee Meeting Financial Report');
  lines.push(`Period,${csvCell(periodLabel(report))}`);
  lines.push(`View,${csvCell(s.viewLabel)}`);
  lines.push(`Chit Filter,${csvCell(report.filters?.chitRef || 'All Chits')}`);
  lines.push(`Generated At (IST),${csvCell(generatedAtLabel(report))}`);
  if (report.meta) {
    lines.push(`Active Members,${report.meta.activeMembersCount ?? ''}`);
    lines.push(`Active Chits,${report.meta.activeChitsCount ?? ''}`);
  }
  lines.push('');

  if (s.showCashFlow) {
    lines.push('Opening & Closing Cash Balance');
    lines.push('Metric,Amount');
    lines.push(`Opening Balance,${report.cashFlow.openingBalance}`);
    lines.push(`Add: Period Income,${report.cashFlow.periodIncome}`);
    lines.push(`Less: Period Expenses,${report.cashFlow.periodExpenses}`);
    lines.push(`Net Surplus,${report.cashFlow.netSurplus}`);
    lines.push(`Closing Balance (In Hand),${report.cashFlow.closingBalance}`);
    lines.push('');
  }

  if (s.showIncome) {
    lines.push('Association Income');
    lines.push('Source,Amount');
    for (const row of report.incomeBreakdown) {
      lines.push(`${csvCell(row.label)},${row.amount}`);
    }
    lines.push(`Total Income,${report.association.income.total}`);
    lines.push('');
  }

  if (s.showExpenses) {
    lines.push('Association Expenses');
    lines.push('Source,Amount');
    for (const row of report.expenseBreakdown) {
      lines.push(`${csvCell(row.label)},${row.amount}`);
    }
    lines.push(`Total Expenses,${report.association.expenses.total}`);
    lines.push('');
  }

  if (s.showIncome && s.showExpenses) {
    lines.push('Net Profit / Surplus');
    lines.push(`Net,${report.association.netProfit}`);
    lines.push('');
  }

  if (s.showChits) {
    lines.push('Chit-wise Detailed Financial Summary');
    lines.push('Chit,Progress,Status,Commission,Club Payout,Total Income,Expenses,Net Result');
    for (const c of report.chitSummary) {
      lines.push([
        csvCell(chitLabel(c)),
        csvCell(chitProgress(c)),
        csvCell(c.status),
        c.commissionIncome ?? 0,
        c.clubPayoutIncome ?? 0,
        c.income,
        c.expense ?? '',
        c.net,
      ].join(','));
    }
    if (report.chitTotals) {
      lines.push([
        'TOTAL', '', '',
        report.chitTotals.commissionIncome,
        report.chitTotals.clubPayoutIncome,
        report.chitTotals.income,
        report.chitTotals.expense,
        report.chitTotals.net,
      ].join(','));
    }
    lines.push('');
  }

  if (s.showDraws && report.drawResults?.length) {
    lines.push('Draw Results');
    lines.push('Date,Chit,Month,Drawer,Method');
    for (const d of report.drawResults) {
      lines.push([csvCell(dateLabel(d.date)), csvCell(d.refNumber), csvCell(d.monthLabel), csvCell(d.drawerName), csvCell(d.method)].join(','));
    }
    lines.push('');
  }

  if (s.showCollections) {
    lines.push('Member Payment Collection Summary');
    lines.push('Metric,Amount');
    lines.push(`Expected,${report.paymentCollections.expected}`);
    lines.push(`Collected,${report.paymentCollections.collected}`);
    lines.push(`Pending,${report.paymentCollections.pending}`);
    lines.push(`Overdue,${report.paymentCollections.overdue}`);
    lines.push(`Paid Installments,${report.paymentCollections.paidCount ?? 0}`);
    lines.push(`Pending Installments,${report.paymentCollections.pendingCount}`);
    lines.push('');

    lines.push('Payment Collection by Chit');
    lines.push('Chit,Expected,Collected,Pending,Overdue');
    for (const c of report.paymentCollections.byChit) {
      lines.push(`${csvCell(c.chitRef)},${c.expected},${c.collected},${c.pending},${c.overdue}`);
    }
    lines.push(`TOTAL,${report.paymentCollections.expected},${report.paymentCollections.collected},${report.paymentCollections.pending},${report.paymentCollections.overdue}`);
    lines.push('');
  }

  if (s.showPending && report.paymentCollections.pendingMembers?.length) {
    lines.push('Member-wise Pending / Overdue List');
    lines.push('Chit,Month,Member,Mobile,Status,Balance');
    for (const p of report.paymentCollections.pendingMembers) {
      lines.push([csvCell(p.chitRef), csvCell(p.monthLabel), csvCell(p.memberName), csvCell(p.mobileNumber), csvCell(p.status), p.balance].join(','));
    }
    lines.push('');
  }

  if (s.showTransactions && report.transactionDetails) {
    const details = report.transactionDetails;
    if (s.showChits || s.showIncome || s.showExpenses) {
      lines.push('Dated Transaction Details — Chits');
      lines.push('Chit,Date,Type,Details,Amount');
      for (const chit of details.chits || []) {
        for (const e of chit.entries || []) {
          if (s.view === 'income' && e.type !== 'income') continue;
          if (s.view === 'expenses' && e.type !== 'expense') continue;
          lines.push([csvCell(chit.refNumber), csvCell(dateLabel(e.date)), csvCell(e.type), csvCell(e.category), e.amount].join(','));
        }
      }
      lines.push('');
    }
    if (s.showIncome && details.otherIncome?.length) {
      lines.push('Other Income — Donations and Santha');
      lines.push('Date,Source,Details,Amount');
      for (const r of details.otherIncome) {
        lines.push([csvCell(dateLabel(r.date)), csvCell(r.source), csvCell(r.details), r.amount].join(','));
      }
      lines.push('');
    }
    if (s.showExpenses && details.operatingExpenses?.length) {
      lines.push('Office & Miscellaneous Expenses');
      lines.push('Date,Category,Details,Amount');
      for (const r of details.operatingExpenses) {
        lines.push([csvCell(dateLabel(r.date)), csvCell(r.category), csvCell(r.details), r.amount].join(','));
      }
      lines.push('');
    }
  }

  lines.push('Sign-off');
  lines.push('Prepared By (Treasurer),,Reviewed By (Secretary),,Approved By (President)');
  return lines.join('\n');
}

async function toExcel(report) {
  const s = viewSections(report);
  const workbook = new ExcelJS.Workbook();
  workbook.creator = 'JFC Chit Fund System';
  workbook.created = new Date();

  const summarySheet = workbook.addWorksheet('Summary');
  summarySheet.columns = [{ header: 'Metric', key: 'metric', width: 42 }, { header: 'Value', key: 'value', width: 24 }];
  const summaryRows = [
    { metric: 'Period', value: periodLabel(report) },
    { metric: 'Report View', value: s.viewLabel },
    { metric: 'Chit Filter', value: report.filters?.chitRef || 'All Chits' },
    { metric: 'Generated At (IST)', value: generatedAtLabel(report) },
  ];
  if (report.meta) {
    summaryRows.push({ metric: 'Active Members', value: report.meta.activeMembersCount ?? '' });
    summaryRows.push({ metric: 'Active Chits', value: report.meta.activeChitsCount ?? '' });
  }
  if (s.showCashFlow) {
    summaryRows.push(
      { metric: '', value: '' },
      { metric: 'CASH BALANCE RECONCILIATION', value: '' },
      { metric: 'Opening Balance', value: report.cashFlow.openingBalance },
      { metric: 'Add: Period Income', value: report.cashFlow.periodIncome },
      { metric: 'Less: Period Expenses', value: report.cashFlow.periodExpenses },
      { metric: 'Closing Balance (In Hand)', value: report.cashFlow.closingBalance },
    );
  }
  if (s.showIncome) {
    summaryRows.push(
      { metric: '', value: '' },
      { metric: 'ASSOCIATION INCOME', value: '' },
      ...report.incomeBreakdown.map((r) => ({ metric: r.label, value: r.amount })),
      { metric: 'Total Income', value: report.association.income.total },
    );
  }
  if (s.showExpenses) {
    summaryRows.push(
      { metric: '', value: '' },
      { metric: 'ASSOCIATION EXPENSES', value: '' },
      ...report.expenseBreakdown.map((r) => ({ metric: r.label, value: r.amount })),
      { metric: 'Total Expenses', value: report.association.expenses.total },
    );
  }
  if (s.showIncome && s.showExpenses) {
    summaryRows.push(
      { metric: '', value: '' },
      { metric: 'Net Profit / Surplus', value: report.association.netProfit },
    );
  }
  if (s.showCollections) {
    summaryRows.push(
      { metric: '', value: '' },
      { metric: 'MEMBER PAYMENT COLLECTION', value: '' },
      { metric: 'Expected', value: report.paymentCollections.expected },
      { metric: 'Collected', value: report.paymentCollections.collected },
      { metric: 'Pending', value: report.paymentCollections.pending },
      { metric: 'Overdue', value: report.paymentCollections.overdue },
      { metric: 'Paid Installments', value: report.paymentCollections.paidCount ?? 0 },
      { metric: 'Pending Installments', value: report.paymentCollections.pendingCount },
    );
  }
  summarySheet.addRows(summaryRows);
  summarySheet.getRow(1).font = { bold: true };

  if (s.showChits) {
    const chitSheet = workbook.addWorksheet('Chit-wise Breakdown');
    chitSheet.columns = [
      { header: 'Chit', key: 'chit', width: 26 },
      { header: 'Progress', key: 'progress', width: 12 },
      { header: 'Status', key: 'status', width: 13 },
      { header: 'Commission', key: 'commission', width: 15 },
      { header: 'Club Payout', key: 'payout', width: 15 },
      { header: 'Total Income', key: 'income', width: 15 },
      { header: 'Expenses', key: 'expense', width: 15 },
      { header: 'Net Result', key: 'net', width: 15 },
    ];
    chitSheet.addRows(report.chitSummary.map((c) => ({
      chit: chitLabel(c),
      progress: chitProgress(c),
      status: c.status,
      commission: c.commissionIncome ?? 0,
      payout: c.clubPayoutIncome ?? 0,
      income: c.income,
      expense: c.expense ?? '',
      net: c.net,
    })));
    if (report.chitTotals) {
      const totalRow = chitSheet.addRow({
        chit: 'TOTAL',
        progress: '',
        status: '',
        commission: report.chitTotals.commissionIncome,
        payout: report.chitTotals.clubPayoutIncome,
        income: report.chitTotals.income,
        expense: report.chitTotals.expense,
        net: report.chitTotals.net,
      });
      totalRow.font = { bold: true };
    }
    chitSheet.getRow(1).font = { bold: true };
  }

  if (s.showDraws) {
    const drawSheet = workbook.addWorksheet('Draw Results');
    drawSheet.columns = [
      { header: 'Date', key: 'date', width: 16 },
      { header: 'Chit', key: 'chit', width: 18 },
      { header: 'Month', key: 'month', width: 14 },
      { header: 'Drawer', key: 'drawer', width: 28 },
      { header: 'Method', key: 'method', width: 14 },
    ];
    drawSheet.addRows((report.drawResults || []).map((d) => ({
      date: dateLabel(d.date),
      chit: d.refNumber,
      month: d.monthLabel,
      drawer: d.drawerName,
      method: d.method,
    })));
    drawSheet.getRow(1).font = { bold: true };
  }

  if (s.showCollections) {
    const paymentSheet = workbook.addWorksheet('Payment Collection');
    paymentSheet.columns = [
      { header: 'Chit', key: 'chit', width: 22 },
      { header: 'Expected', key: 'expected', width: 16 },
      { header: 'Collected', key: 'collected', width: 16 },
      { header: 'Pending', key: 'pending', width: 16 },
      { header: 'Overdue', key: 'overdue', width: 16 },
    ];
    paymentSheet.addRows(report.paymentCollections.byChit.map((c) => ({
      chit: c.chitRef,
      expected: c.expected,
      collected: c.collected,
      pending: c.pending,
      overdue: c.overdue,
    })));
    const totalRow = paymentSheet.addRow({
      chit: 'TOTAL',
      expected: report.paymentCollections.expected,
      collected: report.paymentCollections.collected,
      pending: report.paymentCollections.pending,
      overdue: report.paymentCollections.overdue,
    });
    totalRow.font = { bold: true };
    paymentSheet.getRow(1).font = { bold: true };
  }

  if (s.showPending && report.paymentCollections.pendingMembers?.length) {
    const pendingSheet = workbook.addWorksheet('Pending Members');
    pendingSheet.columns = [
      { header: 'Chit', key: 'chit', width: 18 },
      { header: 'Month', key: 'month', width: 14 },
      { header: 'Member', key: 'member', width: 26 },
      { header: 'Mobile', key: 'mobile', width: 16 },
      { header: 'Status', key: 'status', width: 13 },
      { header: 'Balance', key: 'balance', width: 14 },
    ];
    pendingSheet.addRows(report.paymentCollections.pendingMembers.map((p) => ({
      chit: p.chitRef,
      month: p.monthLabel,
      member: p.memberName,
      mobile: p.mobileNumber || '',
      status: p.status,
      balance: p.balance,
    })));
    pendingSheet.getRow(1).font = { bold: true };
  }

  if (s.showTransactions && report.transactionDetails) {
    const txSheet = workbook.addWorksheet('Transactions');
    txSheet.columns = [
      { header: 'Section', key: 'section', width: 22 },
      { header: 'Date', key: 'date', width: 15 },
      { header: 'Type / Category', key: 'type', width: 18 },
      { header: 'Details', key: 'details', width: 34 },
      { header: 'Amount', key: 'amount', width: 15 },
    ];
    const details = report.transactionDetails;
    for (const chit of details.chits || []) {
      for (const e of chit.entries || []) {
        if (s.view === 'income' && e.type !== 'income') continue;
        if (s.view === 'expenses' && e.type !== 'expense') continue;
        txSheet.addRow({ section: chit.refNumber, date: dateLabel(e.date), type: e.type, details: e.category, amount: e.amount });
      }
    }
    if (s.showIncome) {
      for (const r of details.otherIncome || []) {
        txSheet.addRow({ section: 'Other Income', date: dateLabel(r.date), type: r.source, details: r.details, amount: r.amount });
      }
    }
    if (s.showExpenses) {
      for (const r of details.operatingExpenses || []) {
        txSheet.addRow({ section: 'Operating Expense', date: dateLabel(r.date), type: r.category, details: r.details, amount: r.amount });
      }
    }
    txSheet.getRow(1).font = { bold: true };
  }

  return workbook.xlsx.writeBuffer();
}

function toPDF(report) {
  const s = viewSections(report);
  const NAVY_HEX = '#193250';
  const ZEBRA_HEX = '#F3F5F8';
  const BORDER_HEX = '#D8DCE3';
  const TOTAL_BG_HEX = '#EDEFF3';
  const CELL_PAD_Y = 12;

  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: 'A4', margins: PAGE_MARGINS });
    const chunks = [];
    doc.on('data', (chunk) => chunks.push(chunk));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);

    function drawLetterhead() {
      doc.image(LETTERHEAD_PATH, 0, 0, { width: doc.page.width, height: doc.page.height });
    }
    doc.on('pageAdded', drawLetterhead);
    drawLetterhead();

    const contentW = doc.page.width - PAGE_MARGINS.left - PAGE_MARGINS.right;

    function ensureSpace(needed, onBreak) {
      const bottom = doc.page.height - PAGE_MARGINS.bottom;
      if (doc.y + needed > bottom) {
        doc.addPage();
        doc.y = PAGE_MARGINS.top;
        if (onBreak) onBreak();
        return true;
      }
      return false;
    }

    function inkHeight(text, opts = {}) {
      const lineH = doc.currentLineHeight(true);
      const capH = (doc._font.ascender / 1000) * doc._fontSize;
      const lines = Math.max(1, Math.round(doc.heightOfString(String(text), opts) / lineH));
      return (lines - 1) * lineH + capH;
    }

    function centerY(text, bandY, bandH, opts = {}) {
      return bandY + (bandH - inkHeight(text, opts)) / 2;
    }

    function bandHeight(minH, pad, cells) {
      return Math.max(minH, ...cells.map(({ text, opts }) => inkHeight(text, opts) + pad));
    }

    function drawTableHeaderRow(cols, minRowH, fontSize = 9) {
      const x0 = PAGE_MARGINS.left;
      const y = doc.y;
      doc.font('Helvetica-Bold').fontSize(fontSize);
      const rowH = bandHeight(minRowH, CELL_PAD_Y, cols.map((col) => ({ text: col.label, opts: { width: col.width - 12 } })));
      doc.rect(x0, y, contentW, rowH).fill(NAVY_HEX);
      let cx = x0;
      doc.fillColor('#FFFFFF');
      cols.forEach((col) => {
        const opts = { width: col.width - 12, align: col.align || 'left' };
        doc.text(col.label, cx + 6, centerY(col.label, y, rowH, opts), opts);
        cx += col.width;
      });
      doc.y = y + rowH;
      return rowH;
    }

    function drawDataRow(cols, values, { zebra, bold, bg, textColor } = {}, minRowH, fontSize = 9) {
      const x0 = PAGE_MARGINS.left;
      const y = doc.y;
      doc.font(bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize);
      const rowH = bandHeight(minRowH, CELL_PAD_Y, cols.map((col, i) => ({ text: String(values[i]), opts: { width: col.width - 12 } })));
      const fillColor = bg || (zebra ? ZEBRA_HEX : null);
      if (fillColor) doc.rect(x0, y, contentW, rowH).fill(fillColor);
      let cx = x0;
      doc.fillColor(textColor || '#1A1A1A');
      cols.forEach((col, i) => {
        const text = String(values[i]);
        const opts = { width: col.width - 12, align: col.align || 'left' };
        doc.text(text, cx + 6, centerY(text, y, rowH, opts), opts);
        cx += col.width;
      });
      doc.moveTo(x0, y + rowH).lineTo(x0 + contentW, y + rowH).lineWidth(0.5).strokeColor(BORDER_HEX).stroke();
      doc.y = y + rowH;
      return rowH;
    }

    function drawTable({ columns, rows, rowH = 20, headerRowH = 22, fontSize = 9 }) {
      const cols = columns.map((c) => ({ ...c, width: c.width * contentW }));
      doc.font('Helvetica-Bold').fontSize(fontSize);
      const measuredHeaderH = bandHeight(headerRowH, CELL_PAD_Y, cols.map((col) => ({ text: col.label, opts: { width: col.width - 12 } })));
      ensureSpace(measuredHeaderH);
      drawTableHeaderRow(cols, headerRowH, fontSize);
      rows.forEach((row, i) => {
        doc.font(row.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize);
        const measuredRowH = bandHeight(rowH, CELL_PAD_Y, cols.map((col, ci) => ({ text: String(row.values[ci]), opts: { width: col.width - 12 } })));
        ensureSpace(measuredRowH, () => drawTableHeaderRow(cols, headerRowH, fontSize));
        drawDataRow(cols, row.values, { zebra: !row.bold && i % 2 === 1, bold: row.bold, bg: row.bg, textColor: row.textColor }, rowH, fontSize);
      });
    }

    function addSectionHeading(title) {
      ensureSpace(38);
      doc.moveDown(0.7);
      doc.font('Helvetica-Bold').fontSize(11).fillColor(NAVY_HEX).text(title, PAGE_MARGINS.left, doc.y);
      doc.moveDown(0.35);
    }

    function drawHighlightBar(label, valueText) {
      const labelOpts = { width: contentW * 0.6 - 12, align: 'left' };
      const valueOpts = { width: contentW - 12, align: 'right' };
      doc.font('Helvetica-Bold').fontSize(10.5);
      const labelInk = inkHeight(label, labelOpts);
      doc.fontSize(11.5);
      const valueInk = inkHeight(valueText, valueOpts);
      const barH = Math.max(labelInk, valueInk) + CELL_PAD_Y + 4;
      ensureSpace(barH);
      const barY = doc.y;
      doc.rect(PAGE_MARGINS.left, barY, contentW, barH).fill(NAVY_HEX);
      doc.font('Helvetica-Bold').fontSize(10.5).fillColor('#FFFFFF')
        .text(label, PAGE_MARGINS.left + 12, centerY(label, barY, barH, labelOpts), labelOpts);
      doc.font('Helvetica-Bold').fontSize(11.5).fillColor('#F0C674')
        .text(valueText, PAGE_MARGINS.left, centerY(valueText, barY, barH, valueOpts), valueOpts);
      doc.y = barY + barH;
    }

    // Meeting Report Metadata Header
    doc.font('Helvetica-Bold').fontSize(13).fillColor(NAVY_HEX)
      .text('COMMITTEE MEETING FINANCIAL REPORT', PAGE_MARGINS.left, doc.y, { width: contentW, align: 'center' });
    doc.moveDown(0.25);
    doc.font('Helvetica').fontSize(8.8).fillColor('#444444')
      .text(
        `Period: ${periodLabel(report)}   |   View: ${s.viewLabel}   |   Chit: ${report.filters?.chitRef || 'All Chits'}`,
        PAGE_MARGINS.left,
        doc.y,
        { width: contentW, align: 'center' }
      );
    doc.font('Helvetica').fontSize(8.2).fillColor('#666666')
      .text(
        `Generated: ${generatedAtLabel(report)} IST   |   Active Members: ${report.meta?.activeMembersCount ?? 0}   |   Active Chits: ${report.meta?.activeChitsCount ?? 0}`,
        PAGE_MARGINS.left,
        doc.y,
        { width: contentW, align: 'center' }
      );
    doc.moveDown(0.6);

    if (s.showCashFlow) {
      addSectionHeading('Cash Balance Reconciliation');
      drawTable({
        columns: [{ label: 'Particulars', width: 0.7, align: 'left' }, { label: 'Amount', width: 0.3, align: 'right' }],
        rows: [
          { values: ['Opening Balance (start of period)', formatINR(report.cashFlow.openingBalance)] },
          { values: ['Add: Period Income', formatINR(report.cashFlow.periodIncome)] },
          { values: ['Less: Period Expenses', formatINR(report.cashFlow.periodExpenses)] },
          { values: ['Net Surplus / (Deficit)', formatINR(report.cashFlow.netSurplus)] },
        ],
      });
      drawHighlightBar('Closing Balance (Cash in Hand)', formatINR(report.cashFlow.closingBalance));
      doc.moveDown(0.3);
    }

    if (s.showIncome || s.showExpenses) {
      addSectionHeading(s.showIncome && s.showExpenses ? 'Association Income & Expenses' : s.showIncome ? 'Association Income Breakdown' : 'Association Expense Breakdown');
      const rows = [];
      if (s.showIncome) {
        rows.push(...report.incomeBreakdown.map((r) => ({ values: [r.label, formatINR(r.amount)] })));
        rows.push({ values: ['Total Income', formatINR(report.association.income.total)], bold: true, bg: TOTAL_BG_HEX });
      }
      if (s.showExpenses) {
        rows.push(...report.expenseBreakdown.map((r) => ({ values: [r.label, formatINR(r.amount)] })));
        rows.push({ values: ['Total Expenses', formatINR(report.association.expenses.total)], bold: true, bg: TOTAL_BG_HEX });
      }
      drawTable({
        columns: [{ label: 'Description', width: 0.7, align: 'left' }, { label: 'Amount', width: 0.3, align: 'right' }],
        rows,
      });
      if (s.showIncome && s.showExpenses) {
        doc.moveDown(0.4);
        drawHighlightBar('Net Profit / Surplus (Period)', formatINR(report.association.netProfit));
      }
    }

    if (s.showChits) {
      addSectionHeading('Chit-wise Detailed Financial Summary');
      const chitRows = report.chitSummary.map((c) => ({
        values: [
          chitLabel(c),
          chitProgress(c),
          formatINR(c.commissionIncome ?? 0),
          formatINR(c.clubPayoutIncome ?? 0),
          c.expense === null ? '\u2014' : formatINR(c.expense),
          formatINR(c.net),
        ],
      }));
      if (report.chitTotals) {
        chitRows.push({
          bold: true,
          bg: TOTAL_BG_HEX,
          values: [
            'TOTAL',
            '',
            formatINR(report.chitTotals.commissionIncome),
            formatINR(report.chitTotals.clubPayoutIncome),
            formatINR(report.chitTotals.expense),
            formatINR(report.chitTotals.net),
          ],
        });
      }
      drawTable({
        fontSize: 8.2,
        columns: [
          { label: 'Chit', width: 0.24, align: 'left' },
          { label: 'Progress', width: 0.12, align: 'left' },
          { label: 'Commission', width: 0.16, align: 'right' },
          { label: 'Club Payout', width: 0.16, align: 'right' },
          { label: 'Expenses', width: 0.16, align: 'right' },
          { label: 'Net', width: 0.16, align: 'right' },
        ],
        rows: chitRows.length ? chitRows : [{ values: ['No chit activity for this period.', '', '', '', '', ''] }],
      });
    }

    if (s.showDraws) {
      addSectionHeading('Draw Results (Selected Period)');
      const drawRows = (report.drawResults || []).map((d) => ({
        values: [dateLabel(d.date), d.refNumber, d.monthLabel, d.drawerName, d.method],
      }));
      drawTable({
        fontSize: 8.5,
        columns: [
          { label: 'Date', width: 0.18, align: 'left' },
          { label: 'Chit', width: 0.19, align: 'left' },
          { label: 'Month', width: 0.15, align: 'left' },
          { label: 'Drawer', width: 0.33, align: 'left' },
          { label: 'Method', width: 0.15, align: 'left' },
        ],
        rows: drawRows.length ? drawRows : [{ values: ['No draw results in this period.', '', '', '', ''] }],
      });
    }

    if (s.showCollections) {
      addSectionHeading('Member Payment Collection Summary');
      const colRows = report.paymentCollections.byChit.map((c) => ({
        values: [c.chitRef, formatINR(c.expected), formatINR(c.collected), formatINR(c.pending), formatINR(c.overdue)],
      }));
      colRows.push({
        bold: true,
        bg: TOTAL_BG_HEX,
        values: [
          'TOTAL',
          formatINR(report.paymentCollections.expected),
          formatINR(report.paymentCollections.collected),
          formatINR(report.paymentCollections.pending),
          formatINR(report.paymentCollections.overdue),
        ],
      });
      drawTable({
        fontSize: 8.5,
        columns: [
          { label: 'Chit', width: 0.28, align: 'left' },
          { label: 'Expected', width: 0.18, align: 'right' },
          { label: 'Collected', width: 0.18, align: 'right' },
          { label: 'Pending', width: 0.18, align: 'right' },
          { label: 'Overdue', width: 0.18, align: 'right' },
        ],
        rows: colRows,
      });
    }

    if (s.showPending && report.paymentCollections.pendingMembers?.length) {
      addSectionHeading('Member-wise Pending / Overdue List');
      drawTable({
        fontSize: 8,
        columns: [
          { label: 'Chit', width: 0.18, align: 'left' },
          { label: 'Month', width: 0.14, align: 'left' },
          { label: 'Member', width: 0.3, align: 'left' },
          { label: 'Status', width: 0.16, align: 'left' },
          { label: 'Balance', width: 0.22, align: 'right' },
        ],
        rows: report.paymentCollections.pendingMembers.map((p) => ({
          values: [p.chitRef, p.monthLabel, p.memberName, p.status, formatINR(p.balance)],
        })),
      });
    }

    if (s.showTransactions) {
      const details = report.transactionDetails || { chits: [], otherIncome: [], operatingExpenses: [] };
      const detailColumns = [
        { label: 'Date', width: 0.2, align: 'left' },
        { label: 'Type', width: 0.2, align: 'left' },
        { label: 'Details', width: 0.4, align: 'left' },
        { label: 'Amount', width: 0.2, align: 'right' },
      ];
      addSectionHeading('Dated Transaction Details');
      for (const chit of details.chits || []) {
        const filteredEntries = (chit.entries || []).filter((e) => {
          if (s.view === 'income') return e.type === 'income';
          if (s.view === 'expenses') return e.type === 'expense';
          return true;
        });
        if (!filteredEntries.length && !chit.error) continue;
        ensureSpace(36);
        doc.font('Helvetica-Bold').fontSize(9.5).fillColor(NAVY_HEX).text(chit.refNumber, PAGE_MARGINS.left, doc.y);
        doc.moveDown(0.2);
        if (chit.error) {
          doc.font('Helvetica').fontSize(8.5).fillColor('#8A3333').text('Dated entries could not be loaded for this chit.', PAGE_MARGINS.left, doc.y);
          doc.moveDown(0.4);
          continue;
        }
        const total = filteredEntries.reduce((sum, e) => sum + Number(e.amount || 0), 0);
        drawTable({
          fontSize: 8.3,
          columns: detailColumns,
          rows: [
            ...filteredEntries.map((e) => ({ values: [dateLabel(e.date), e.type, e.category, formatINR(e.amount)] })),
            { values: ['', '', 'Subtotal', formatINR(total)], bold: true, bg: TOTAL_BG_HEX },
          ],
          rowH: 19,
          headerRowH: 20,
        });
        doc.moveDown(0.35);
      }

      if (s.showIncome && details.otherIncome?.length) {
        addSectionHeading('Other Income — Donations and Santha');
        const total = details.otherIncome.reduce((sum, r) => sum + Number(r.amount || 0), 0);
        drawTable({
          fontSize: 8.3,
          columns: detailColumns,
          rows: [
            ...details.otherIncome.map((r) => ({ values: [dateLabel(r.date), r.source, r.details, formatINR(r.amount)] })),
            { values: ['', '', 'Total Other Income', formatINR(total)], bold: true, bg: TOTAL_BG_HEX },
          ],
          rowH: 19,
          headerRowH: 20,
        });
      }

      if (s.showExpenses && details.operatingExpenses?.length) {
        addSectionHeading('Office & Miscellaneous Expenses');
        const total = details.operatingExpenses.reduce((sum, r) => sum + Number(r.amount || 0), 0);
        drawTable({
          fontSize: 8.3,
          columns: detailColumns,
          rows: [
            ...details.operatingExpenses.map((r) => ({ values: [dateLabel(r.date), r.category, r.details, formatINR(r.amount)] })),
            { values: ['', '', 'Total Operating Expenses', formatINR(total)], bold: true, bg: TOTAL_BG_HEX },
          ],
          rowH: 19,
          headerRowH: 20,
        });
      }
    }

    // Meeting Sign-off block
    ensureSpace(85);
    doc.moveDown(1.8);
    const sigY = doc.y;
    const colW = contentW / 3;
    const roles = ['Prepared By\n(Treasurer / Accountant)', 'Reviewed By\n(Secretary)', 'Approved By\n(President)'];
    roles.forEach((role, idx) => {
      const x = PAGE_MARGINS.left + idx * colW;
      doc.moveTo(x + 10, sigY + 26).lineTo(x + colW - 10, sigY + 26).lineWidth(0.7).strokeColor('#666666').stroke();
      doc.font('Helvetica-Bold').fontSize(8).fillColor(NAVY_HEX)
        .text(role, x + 6, sigY + 32, { width: colW - 12, align: 'center' });
    });

    doc.end();
  });
}

module.exports = { toCSV, toExcel, toPDF };
