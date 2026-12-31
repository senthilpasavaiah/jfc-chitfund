const { query } = require('../config/db');
const chitService = require('./chit.service');
const fundService = require('./fund.service');
const expenseService = require('./expense.service');
const paymentService = require('./payment.service');

const PERIOD_MONTHS = {
  monthly: 1,
  quarterly: 3,
  'half-yearly': 6,
  yearly: 12,
};

const VALID_VIEWS = ['full', 'income', 'expenses', 'chits', 'collections'];

function resolveRange({ period, from, to }) {
  if (from && to) {
    const start = new Date(from);
    const end = new Date(to);
    // Date-picker values are calendar dates, not timestamps. Use an exclusive
    // next-day boundary so the whole selected "To" date is included, regardless
    // of the transaction's time of day or server timezone.
    let toExclusive = null;
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(to))) {
      toExclusive = new Date(`${to}T00:00:00.000Z`);
      toExclusive.setUTCDate(toExclusive.getUTCDate() + 1);
    }
    return { from: start, to: end, toExclusive };
  }
  if (period === 'historical' || !period) return { from: null, to: null, toExclusive: null };

  const months = PERIOD_MONTHS[period];
  if (!months) throw new Error(`Unknown period: ${period}`);

  const to_ = new Date();
  const from_ = new Date();
  from_.setMonth(from_.getMonth() - months);
  return { from: from_, to: to_, toExclusive: null };
}

/** True when `date` falls within `range`. An unbounded range (all-time) always matches. */
function inRange(date, range) {
  if (!range.from || !range.to) return true;
  if (!date) return false;
  const d = new Date(date);
  return d >= range.from && (range.toExclusive ? d < range.toExclusive : d <= range.to);
}

function round2(n) {
  return Math.round((Number(n) + Number.EPSILON) * 100) / 100;
}

function monthDateFor(startDate, monthIndex) {
  if (!startDate) return null;
  const d = new Date(startDate);
  d.setMonth(d.getMonth() + Number(monthIndex));
  return d;
}

function monthLabelFor(startDate, monthIndex) {
  const d = monthDateFor(startDate, monthIndex);
  if (!d) return `Month ${Number(monthIndex) + 1}`;
  return d.toLocaleDateString('en-IN', { month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata' });
}

function normalizeBoolean(value) {
  return value === true || value === 'true' || value === '1';
}

function categorizeExpenseLabel(category) {
  const upper = String(category || 'OTHER').toUpperCase();
  if (upper === 'OFFICE') return 'Office Expenses';
  if (upper === 'MISCELLANEOUS') return 'Miscellaneous Expenses';
  return `${upper.charAt(0)}${upper.slice(1).toLowerCase()} Expenses`;
}

async function computeOpeningBalance(range) {
  let baseHandover = 0;
  try {
    const handoverResult = await query(
      `SELECT amount FROM management_handover ORDER BY handover_date ASC LIMIT 1`
    );
    baseHandover = Number(handoverResult.rows[0]?.amount || 0);
  } catch {
    return null;
  }

  const boundaryStr = fundService.NEW_MANAGEMENT_START_DATE;
  const boundaryDate = new Date(boundaryStr);
  if (!range.from || range.from <= boundaryDate) {
    return round2(baseHandover);
  }

  // Sum all New Management activity strictly between boundaryDate and range.from
  const [donationsRes, santhaRes, chitIncRes, chitExpRes, opExpRes] = await Promise.all([
    query(`SELECT COALESCE(SUM(amount), 0)::float AS total FROM donations WHERE donated_at >= $1 AND donated_at < $2`, [boundaryStr, range.from]),
    query(`SELECT COALESCE(SUM(amount), 0)::float AS total FROM santha_entries WHERE entry_date >= $1 AND entry_date < $2`, [boundaryStr, range.from]),
    query(`SELECT COALESCE(SUM(amount), 0)::float AS total FROM chit_auto_ledger WHERE type = 'income' AND entry_date >= $1 AND entry_date < $2`, [boundaryStr, range.from]),
    query(`SELECT COALESCE(SUM(amount), 0)::float AS total FROM chit_auto_ledger WHERE type = 'expense' AND entry_date >= $1 AND entry_date < $2`, [boundaryStr, range.from]),
    query(`SELECT COALESCE(SUM(amount), 0)::float AS total FROM expenses WHERE spent_at >= $1 AND spent_at < $2`, [boundaryStr, range.from]),
  ]);

  const priorIncome = donationsRes.rows[0].total + santhaRes.rows[0].total + chitIncRes.rows[0].total;
  const priorExpenses = chitExpRes.rows[0].total + opExpRes.rows[0].total;
  return round2(baseHandover + priorIncome - priorExpenses);
}

/**
 * Builds the meeting-ready Association financial report.
 * Supports optional filters:
 *  - period / from / to: date window
 *  - chitId: restrict report to a single chit
 *  - view: 'full' | 'income' | 'expenses' | 'chits' | 'collections'
 *  - includePending: include member-wise pending/overdue list
 */
async function buildReport({ period, from, to, chitId = null, view = 'full', includePending = false }) {
  const range = resolveRange({ period, from, to });
  const isAllTime = !range.from || !range.to;
  const normalizedView = VALID_VIEWS.includes(view) ? view : 'full';
  const showPendingMembers = normalizeBoolean(includePending);
  const selectedChitId = chitId || null;

  const [allChits, memberCountRes] = await Promise.all([
    chitService.list({}),
    query(`SELECT COUNT(*)::int AS active_members FROM members WHERE status != 'INACTIVE'`),
  ]);

  const selectedChit = selectedChitId ? allChits.find((c) => c.id === selectedChitId) || null : null;

  const paymentCollections = await paymentService.collectionSummary({
    from: range.from ? range.from.toISOString().slice(0, 10) : null,
    to: (range.to || new Date()).toISOString().slice(0, 10),
    chitId: selectedChitId,
  });

  // --- Live chits: reuse each chit's own auto-booked ledger (chit.service). ---
  const candidateChits = selectedChitId
    ? allChits.filter((c) => c.id === selectedChitId)
    : allChits;
  const applicableChits = range.to
    ? candidateChits.filter((c) => !c.startDate || (range.toExclusive ? new Date(c.startDate) < range.toExclusive : new Date(c.startDate) <= range.to))
    : candidateChits;

  const chitRows = await Promise.all(
    applicableChits.map(async (c) => {
      try {
        const ledger = await chitService.getLedger(c.id);
        const entries = ledger.entries.filter((e) => inRange(e.entry_date, range));
        const commissionIncome = entries
          .filter((e) => e.type === 'income' && String(e.category).toLowerCase().includes('commission'))
          .reduce((s, e) => s + Number(e.amount), 0);
        const clubPayoutIncome = entries
          .filter((e) => e.type === 'income' && String(e.category).toLowerCase().includes('payout'))
          .reduce((s, e) => s + Number(e.amount), 0);
        const income = entries.filter((e) => e.type === 'income').reduce((s, e) => s + Number(e.amount), 0);
        const expense = entries.filter((e) => e.type === 'expense').reduce((s, e) => s + Number(e.amount), 0);
        return {
          type: 'live',
          id: c.id,
          refNumber: c.refNumber,
          status: c.status,
          valueLakh: c.valueLakh,
          totalMonths: c.totalMonths,
          monthsElapsed: c.monthsElapsed,
          commissionIncome: round2(commissionIncome),
          clubPayoutIncome: round2(clubPayoutIncome),
          income: round2(income),
          expense: round2(expense),
          net: round2(income - expense),
          entries: entries.map((e) => ({ date: e.entry_date, type: e.type, category: e.category, amount: round2(Number(e.amount)) })),
        };
      } catch (err) {
        return {
          type: 'live',
          id: c.id,
          refNumber: c.refNumber,
          status: c.status,
          valueLakh: c.valueLakh,
          totalMonths: c.totalMonths,
          monthsElapsed: c.monthsElapsed,
          commissionIncome: 0,
          clubPayoutIncome: 0,
          income: 0,
          expense: 0,
          net: 0,
          entries: [],
          error: err.message,
        };
      }
    })
  );

  const liveChitCommission = chitRows.reduce((s, c) => s + c.commissionIncome, 0);
  const liveChitPayout = chitRows.reduce((s, c) => s + c.clubPayoutIncome, 0);
  const liveChitIncome = chitRows.reduce((s, c) => s + c.income, 0);
  const liveChitExpense = chitRows.reduce((s, c) => s + c.expense, 0);

  // --- Drawer results within the selected date range (and optional chit filter). ---
  const drawParams = [];
  let drawWhere = `(cmd.drawn_by_member_id IS NOT NULL OR cmd.month_index = $1)`;
  drawParams.push(chitService.CLUB_SLOT_INDEX);
  if (selectedChitId) {
    drawParams.push(selectedChitId);
    drawWhere += ` AND cmd.chit_id = $${drawParams.length}`;
  }
  const { rows: rawDraws } = await query(
    `SELECT cmd.chit_id, cmd.month_index, cmd.drawn_by_member_id, cmd.shuffled,
            c.ref_number, c.start_date, m.name AS drawer_name
     FROM chit_month_data cmd
     JOIN chits c ON c.id = cmd.chit_id
     LEFT JOIN members m ON m.id = cmd.drawn_by_member_id
     WHERE ${drawWhere}
     ORDER BY c.ref_number ASC, cmd.month_index ASC`,
    drawParams
  );
  const drawResults = rawDraws
    .map((row) => {
      const monthDate = monthDateFor(row.start_date, row.month_index);
      const isClub = Number(row.month_index) === chitService.CLUB_SLOT_INDEX;
      return {
        chitId: row.chit_id,
        refNumber: row.ref_number,
        monthIndex: Number(row.month_index),
        monthLabel: monthLabelFor(row.start_date, row.month_index),
        date: monthDate ? monthDate.toISOString() : null,
        drawerName: isClub ? chitService.CLUB_NAME : row.drawer_name || 'Unassigned',
        method: isClub ? 'Club Slot' : row.shuffled ? 'Shuffle' : 'Manual',
      };
    })
    .filter((row) => inRange(row.date, range))
    .sort((a, b) => new Date(a.date || 0) - new Date(b.date || 0) || String(a.refNumber).localeCompare(String(b.refNumber)));

  // --- Historical (pre-app) chit rounds (only in All-Chits mode). ---
  const includeHistoricalChitProfit =
    !selectedChitId && (isAllTime || (range.to && new Date(range.to) < new Date(fundService.NEW_MANAGEMENT_START_DATE)));
  const historyRows = includeHistoricalChitProfit ? await fundService.listChitProfitHistory() : [];
  const historicalChitIncome = historyRows.reduce((s, r) => s + Number(r.profit_amount), 0);
  const historicalChitRows = historyRows.map((r) => ({
    type: 'historical',
    id: r.id,
    refNumber: r.label,
    status: r.fiscal_year_label,
    valueLakh: null,
    totalMonths: null,
    monthsElapsed: null,
    commissionIncome: 0,
    clubPayoutIncome: 0,
    income: round2(Number(r.profit_amount)),
    expense: null,
    net: round2(Number(r.profit_amount)),
  }));

  // --- Association-wide Other Income & Operating Expenses (excluded when filtered to a single chit). ---
  let donationRows = [];
  let santhaRows = [];
  let expenseRows = [];
  if (!selectedChitId) {
    const [dRows, sRows, eRows] = await Promise.all([
      fundService.listDonations(),
      fundService.listSantha(),
      expenseService.list({ from: range.from, to: range.to, toExclusive: range.toExclusive }),
    ]);
    donationRows = dRows.filter((d) => inRange(d.donated_at, range));
    santhaRows = sRows.filter((s) => inRange(s.entry_date, range));
    expenseRows = eRows;
  }

  const donationTotal = donationRows.reduce((s, d) => s + Number(d.amount), 0);
  const santhaTotal = santhaRows.reduce((s, r) => s + Number(r.amount), 0);
  const otherIncome = donationTotal + santhaTotal;
  const operatingExpenses = expenseRows.reduce((s, e) => s + Number(e.amount), 0);

  const opExpenseCategoryMap = new Map();
  for (const e of expenseRows) {
    const cat = String(e.category || 'OTHER').toUpperCase();
    const cur = opExpenseCategoryMap.get(cat) || { category: cat, label: categorizeExpenseLabel(cat), count: 0, amount: 0 };
    cur.count += 1;
    cur.amount += Number(e.amount);
    opExpenseCategoryMap.set(cat, cur);
  }
  const operatingExpenseByCategory = Array.from(opExpenseCategoryMap.values())
    .map((item) => ({ ...item, amount: round2(item.amount) }))
    .sort((a, b) => a.category.localeCompare(b.category));

  const datedDonations = donationRows.map((d) => ({
    date: d.donated_at,
    source: 'Donation',
    details: d.member_name || 'Donation',
    amount: round2(Number(d.amount)),
  }));
  const datedSantha = santhaRows.map((s) => ({
    date: s.entry_date,
    source: 'Santha Collection',
    details: [s.member_name, s.round_label].filter(Boolean).join(' · ') || 'Santha Collection',
    amount: round2(Number(s.amount)),
  }));

  const chitIncome = liveChitIncome + historicalChitIncome;
  const totalIncome = chitIncome + otherIncome;
  const totalExpenses = liveChitExpense + operatingExpenses;
  const netProfit = totalIncome - totalExpenses;

  const openingBalance = selectedChitId ? null : await computeOpeningBalance(range);
  const closingBalance = openingBalance === null ? null : round2(openingBalance + totalIncome - totalExpenses);

  const chitSummary = [...chitRows.map(({ entries, ...row }) => row), ...historicalChitRows];
  const chitTotals = {
    commissionIncome: round2(liveChitCommission),
    clubPayoutIncome: round2(liveChitPayout),
    income: round2(chitIncome),
    expense: round2(liveChitExpense),
    net: round2(chitIncome - liveChitExpense),
  };

  const incomeBreakdown = [
    { label: 'Chit Commission Income', amount: round2(liveChitCommission) },
    { label: 'Club Month-2 Payout Income', amount: round2(liveChitPayout) },
    ...(liveChitIncome - liveChitCommission - liveChitPayout !== 0
      ? [{ label: 'Other Chit Income', amount: round2(liveChitIncome - liveChitCommission - liveChitPayout) }]
      : []),
    ...(includeHistoricalChitProfit && historicalChitIncome !== 0
      ? [{ label: 'Historical Chit Profit (pre-app records)', amount: round2(historicalChitIncome) }]
      : []),
    ...(!selectedChitId ? [{ label: 'Donations', amount: round2(donationTotal) }] : []),
    ...(!selectedChitId ? [{ label: 'Santha Collections', amount: round2(santhaTotal) }] : []),
  ].filter((row) => row.amount !== 0 || row.label === 'Chit Commission Income');

  const expenseBreakdown = [
    { label: "Club's Contribution to Chits (as a participant)", amount: round2(liveChitExpense) },
    ...(!selectedChitId
      ? operatingExpenseByCategory.length > 0
        ? operatingExpenseByCategory.map((c) => ({ label: `${c.label} (${c.count})`, amount: c.amount }))
        : [{ label: 'Office & Miscellaneous Expenses', amount: 0 }]
      : []),
  ];

  const activeChitsCount = allChits.filter((c) => c.status === 'ongoing').length;

  return {
    period: period || (isAllTime ? 'historical' : 'custom'),
    range: { from: range.from, to: range.to },
    filters: {
      chitId: selectedChitId,
      chitRef: selectedChit ? selectedChit.refNumber : null,
      view: normalizedView,
      includePending: showPendingMembers,
    },

    cashFlow: openingBalance === null
      ? null
      : {
          openingBalance,
          periodIncome: round2(totalIncome),
          periodExpenses: round2(totalExpenses),
          netSurplus: round2(netProfit),
          closingBalance,
        },

    paymentCollections: {
      expected: round2(paymentCollections.expected),
      collected: round2(paymentCollections.collected),
      pending: round2(paymentCollections.pending),
      overdue: round2(paymentCollections.overdue),
      pendingCount: paymentCollections.pendingCount,
      paidCount: paymentCollections.paidCount,
      byChit: paymentCollections.byChit.map((row) => ({
        ...row,
        expected: round2(row.expected),
        collected: round2(row.collected),
        pending: round2(row.pending),
        overdue: round2(row.overdue),
      })),
      pendingMembers: showPendingMembers
        ? paymentCollections.pendingMembers.map((row) => ({ ...row, balance: round2(row.balance) }))
        : [],
      pendingMembersTotalCount: paymentCollections.pendingMembers.length,
    },

    association: {
      income: {
        chitIncome: round2(chitIncome),
        commissionIncome: round2(liveChitCommission),
        clubPayoutIncome: round2(liveChitPayout),
        otherIncome: round2(otherIncome),
        total: round2(totalIncome),
      },
      expenses: {
        chitExpenses: round2(liveChitExpense),
        operatingExpenses: round2(operatingExpenses),
        byCategory: operatingExpenseByCategory,
        total: round2(totalExpenses),
      },
      netProfit: round2(netProfit),
    },

    incomeBreakdown,
    expenseBreakdown,
    chitSummary,
    chitTotals,
    drawResults,

    transactionDetails: {
      chits: chitRows
        .filter((c) => c.entries?.length || c.error)
        .map((c) => ({ refNumber: c.refNumber, entries: c.entries || [], error: c.error })),
      otherIncome: [...datedDonations, ...datedSantha].sort((a, b) => new Date(a.date) - new Date(b.date)),
      operatingExpenses: expenseRows
        .map((e) => ({ date: e.spent_at, category: e.category, details: e.description || e.category, amount: round2(Number(e.amount)) }))
        .sort((a, b) => new Date(a.date) - new Date(b.date)),
    },

    meta: {
      generatedAt: new Date().toISOString(),
      activeMembersCount: memberCountRes.rows[0]?.active_members || 0,
      activeChitsCount,
      totalChitsCount: allChits.length,
      historicalRecordsIncluded: includeHistoricalChitProfit,
      liveChitsReporting: chitRows.length,
      donationEntries: donationRows.length,
      santhaEntries: santhaRows.length,
      expenseEntries: expenseRows.length,
      drawResultsCount: drawResults.length,
    },
  };
}

module.exports = { buildReport };
