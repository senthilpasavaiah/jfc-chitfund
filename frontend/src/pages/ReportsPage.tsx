import { useEffect, useMemo, useRef, useState } from 'react';
import client from '../api/client';
import type { Chit, ManagementSplit } from '../types';

type Period = 'monthly' | 'quarterly' | 'half-yearly' | 'yearly' | 'historical' | 'custom';
type ReportView = 'full' | 'income' | 'expenses' | 'chits' | 'collections';

interface IncomeExpenseRow {
  label: string;
  amount: number;
}

interface ChitSummaryRow {
  type: 'live' | 'historical';
  id: string;
  refNumber: string;
  status: string;
  valueLakh?: number | null;
  totalMonths?: number | null;
  monthsElapsed?: number | null;
  commissionIncome?: number;
  clubPayoutIncome?: number;
  income: number;
  expense: number | null;
  net: number;
  error?: string;
}

interface DrawResultRow {
  chitId: string;
  refNumber: string;
  monthIndex: number;
  monthLabel: string;
  date: string | null;
  drawerName: string;
  method: string;
}

interface PendingMemberRow {
  chitId: string;
  chitRef: string;
  memberId: string;
  memberName: string;
  mobileNumber?: string | null;
  monthIndex: number;
  monthLabel: string;
  dueDate: string | null;
  status: string;
  balance: number;
}

interface ReportData {
  period: string;
  range: { from: string | null; to: string | null };
  filters: {
    chitId: string | null;
    chitRef: string | null;
    view: ReportView;
    includePending: boolean;
  };
  cashFlow: {
    openingBalance: number;
    periodIncome: number;
    periodExpenses: number;
    netSurplus: number;
    closingBalance: number;
  } | null;
  paymentCollections: {
    expected: number;
    collected: number;
    pending: number;
    overdue: number;
    pendingCount: number;
    paidCount: number;
    byChit: { chitId: string; chitRef: string; expected: number; collected: number; pending: number; overdue: number }[];
    pendingMembers: PendingMemberRow[];
    pendingMembersTotalCount: number;
  };
  association: {
    income: { chitIncome: number; commissionIncome?: number; clubPayoutIncome?: number; otherIncome: number; total: number };
    expenses: { chitExpenses: number; operatingExpenses: number; byCategory?: { category: string; label: string; count: number; amount: number }[]; total: number };
    netProfit: number;
  };
  incomeBreakdown: IncomeExpenseRow[];
  expenseBreakdown: IncomeExpenseRow[];
  chitSummary: ChitSummaryRow[];
  chitTotals?: {
    commissionIncome: number;
    clubPayoutIncome: number;
    income: number;
    expense: number;
    net: number;
  };
  drawResults: DrawResultRow[];
  transactionDetails: {
    chits: { refNumber: string; entries: { date: string | null; type: 'income' | 'expense'; category: string; amount: number }[]; error?: string }[];
    otherIncome: { date: string | null; source: string; details: string; amount: number }[];
    operatingExpenses: { date: string | null; category: string; details: string; amount: number }[];
  };
  meta: {
    generatedAt?: string;
    activeMembersCount?: number;
    activeChitsCount?: number;
    totalChitsCount?: number;
    historicalRecordsIncluded: boolean;
    drawResultsCount?: number;
  };
}

const PERIOD_OPTIONS: { value: Period; label: string }[] = [
  { value: 'monthly', label: 'This Month' },
  { value: 'quarterly', label: 'Last 3 Months' },
  { value: 'half-yearly', label: 'Last 6 Months' },
  { value: 'yearly', label: 'Last 12 Months' },
  { value: 'custom', label: 'Custom Range' },
];

const VIEW_OPTIONS: { value: ReportView; label: string }[] = [
  { value: 'full', label: 'Full Meeting Report' },
  { value: 'income', label: 'Income' },
  { value: 'expenses', label: 'Expenses' },
  { value: 'chits', label: 'Chit-wise' },
  { value: 'collections', label: 'Collections' },
];

const VIEW_LABELS: Record<ReportView, string> = {
  full: 'Full Meeting Report',
  income: 'Income Only',
  expenses: 'Expenses Only',
  chits: 'Chit-wise Summary',
  collections: 'Collections Only',
};

function formatINR(amount: number) {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format(amount || 0);
}
function formatReportDate(value: string | null) {
  if (!value) return 'Undated';
  return new Date(value).toLocaleDateString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric' });
}
function formatGeneratedAt(value?: string) {
  const d = value ? new Date(value) : new Date();
  return d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}
function Metric({ label, value, highlight, tone }: { label: string; value: number; highlight?: boolean; tone?: 'success' | 'danger' }) {
  const toneClass = tone === 'success' ? 'text-success' : tone === 'danger' ? 'text-danger' : highlight ? 'text-navy' : '';
  return (
    <div>
      <div className="text-xs text-ink-muted">{label}</div>
      <div className={`font-tabular mt-0.5 ${highlight ? 'text-lg font-bold' : 'text-sm font-medium'} ${toneClass}`}>{formatINR(value)}</div>
    </div>
  );
}
function toISODate(d: Date) {
  return d.toISOString().slice(0, 10);
}
const PERIOD_MONTHS: Record<string, number> = { monthly: 1, quarterly: 3, 'half-yearly': 6, yearly: 12 };
function periodBound(period: Period | null, customFrom: string, customTo: string): { from: string | null; to: string | null } {
  if (!period || period === 'historical') return { from: null, to: null };
  if (period === 'custom') return { from: customFrom || null, to: customTo || null };
  const months = PERIOD_MONTHS[period];
  const to = new Date();
  const from = new Date();
  from.setMonth(from.getMonth() - months);
  return { from: toISODate(from), to: toISODate(to) };
}
function managementBound(management: 'previous' | 'new' | null, boundary: string, dayBeforeBoundary: string, today: string): { from: string | null; to: string | null } {
  if (management === 'previous') return { from: null, to: dayBeforeBoundary };
  if (management === 'new') return { from: boundary, to: today };
  return { from: null, to: null };
}
function intersectBounds(a: { from: string | null; to: string | null }, b: { from: string | null; to: string | null }) {
  const froms = [a.from, b.from].filter((v): v is string => !!v);
  const tos = [a.to, b.to].filter((v): v is string => !!v);
  return { from: froms.length ? froms.sort().pop()! : null, to: tos.length ? tos.sort()[0] : null };
}
function resolveRangeLabel(period: Period | null, from: string, to: string): string {
  const today = new Date();
  if (!period) return 'July 1, 2026 → Today';
  if (period === 'custom') {
    if (!from || !to) return 'Select a start and end date';
    return `${new Date(from).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })} → ${new Date(to).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`;
  }
  if (period === 'historical') return 'Every record since the club started';
  const months = { monthly: 1, quarterly: 3, 'half-yearly': 6, yearly: 12 }[period] || 1;
  const start = new Date(today);
  start.setMonth(start.getMonth() - months);
  return `${start.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })} → ${today.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}`;
}
function chitLabel(c: ChitSummaryRow) {
  return c.type === 'historical' ? `${c.refNumber} (${c.status})` : c.refNumber;
}
function chitProgress(c: ChitSummaryRow) {
  if (c.type === 'historical' || !c.totalMonths) return '—';
  return `${c.monthsElapsed ?? 0}/${c.totalMonths} mo`;
}

export default function ReportsPage() {
  const [management, setManagement] = useState<'previous' | 'new' | null>('new');
  const [period, setPeriod] = useState<Period | null>(null);
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [chitId, setChitId] = useState<string>('');
  const [view, setView] = useState<ReportView>('full');
  const [includePending, setIncludePending] = useState(false);
  const [chits, setChits] = useState<Chit[]>([]);
  const [report, setReport] = useState<ReportData | null>(null);
  const [reportError, setReportError] = useState<string | null>(null);
  const [letterheadFailed, setLetterheadFailed] = useState(false);
  const [loading, setLoading] = useState(false);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [mgmt, setMgmt] = useState<ManagementSplit | null>(null);
  const [appliedCustomRange, setAppliedCustomRange] = useState<{ from: string; to: string } | null>(null);
  const [lastQueryParams, setLastQueryParams] = useState<Record<string, string> | null>(null);
  const skipNextClearRef = useRef(false);

  const boundary = mgmt?.boundaryDate || '2026-07-01';
  const dayBeforeBoundary = useMemo(() => {
    const d = new Date(boundary);
    d.setDate(d.getDate() - 1);
    return toISODate(d);
  }, [boundary]);
  const today = useMemo(() => toISODate(new Date()), []);

  const customIncomplete = period === 'custom' && (!customFrom || !customTo);
  const canQuery = management !== 'previous' && (management !== null || period !== null) && !customIncomplete;

  let queryParams: Record<string, string> = {};
  if (canQuery) {
    if (management === null) {
      queryParams = period === 'custom' ? { from: customFrom, to: customTo } : { period: period as Period };
    } else {
      const eff = intersectBounds(
        periodBound(period, customFrom, customTo),
        managementBound(management, boundary, dayBeforeBoundary, today)
      );
      queryParams = { from: eff.from || '2000-01-01', to: eff.to || today };
    }
    if (chitId) queryParams.chitId = chitId;
    queryParams.view = view;
    queryParams.includePending = String(includePending);
  }

  function toggleManagement(value: 'previous' | 'new') {
    setManagement((cur) => (cur === value ? null : value));
    setReport(null);
    setLastQueryParams(null);
    setAppliedCustomRange(null);
  }
  function togglePeriod(value: Period) {
    setPeriod((cur) => (cur === value ? null : value));
    setReport(null);
    setLastQueryParams(null);
    setAppliedCustomRange(null);
  }
  const rangeLabel = useMemo(() => {
    if (period === 'custom' && !customFrom && !customTo && appliedCustomRange) {
      return resolveRangeLabel(period, appliedCustomRange.from, appliedCustomRange.to);
    }
    return resolveRangeLabel(period, customFrom, customTo);
  }, [period, customFrom, customTo, appliedCustomRange]);

  useEffect(() => {
    client.get('/chits').then((res) => setChits(res.data.data || [])).catch(() => setChits([]));
    client.get('/funds/management-split').then((res) => setMgmt(res.data.data)).catch(() => setMgmt(null));
  }, []);

  useEffect(() => {
    if (!canQuery) {
      if (skipNextClearRef.current) {
        skipNextClearRef.current = false;
        return;
      }
      setReport(null);
      setLastQueryParams(null);
      setReportError(null);
      return;
    }
    setLoading(true);
    setReportError(null);
    const paramsForThisFetch = queryParams;
    client.get('/reports', { params: paramsForThisFetch }).then((res) => {
      setReport(res.data.data);
      setLastQueryParams(paramsForThisFetch);
      if (period === 'custom' && customFrom && customTo) {
        setAppliedCustomRange({ from: customFrom, to: customTo });
        skipNextClearRef.current = true;
        setCustomFrom('');
        setCustomTo('');
      }
    }).catch((error: unknown) => {
      setReport(null);
      setLastQueryParams(null);
      const message = error instanceof Error ? error.message : 'Unknown error';
      setReportError(`Could not load the report. ${message}. Please retry; your records have not been changed.`);
    }).finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [management, period, customFrom, customTo, chitId, view, includePending]);

  async function handleDownload(format: 'csv' | 'xlsx' | 'pdf') {
    const baseParams = canQuery ? queryParams : lastQueryParams;
    if (!baseParams) return;
    const effectiveParams: Record<string, string> = {
      ...baseParams,
      view,
      includePending: String(includePending),
    };
    if (chitId) effectiveParams.chitId = chitId;
    else delete effectiveParams.chitId;

    setDownloading(format);
    try {
      const res = await client.get('/reports/export', {
        params: { ...effectiveParams, format },
        responseType: 'blob',
      });
      const blob = new Blob([res.data]);
      const url = window.URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      const chitTag = report?.filters?.chitRef ? `-${report.filters.chitRef}` : '';
      const filenameRange =
        period === 'custom'
          ? `${appliedCustomRange?.from || customFrom}_to_${appliedCustomRange?.to || customTo}`
          : period || 'filtered';
      a.download = `jfc-meeting-report-${view}${chitTag}-${filenameRange}.${format}`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } finally {
      setDownloading(null);
    }
  }

  const activeView: ReportView = report?.filters?.view || view;
  const showCashFlow = activeView === 'full' && !!report?.cashFlow;
  const showIncome = activeView === 'full' || activeView === 'income';
  const showExpenses = activeView === 'full' || activeView === 'expenses';
  const showChits = activeView === 'full' || activeView === 'chits';
  const showDraws = activeView === 'full' || activeView === 'chits';
  const showCollections = activeView === 'full' || activeView === 'collections';
  const showPending = !!(report?.filters?.includePending && (activeView === 'full' || activeView === 'collections'));
  const showTransactions = activeView === 'full' || activeView === 'income' || activeView === 'expenses' || activeView === 'chits';

  return (
    <div className="space-y-6">
      <p className="text-ink-muted text-sm">
        Meeting-ready financial reports with chit-wise income, expenses, cash balance, draw results, and pending collections — synced across Preview, PDF, Excel, and CSV.
      </p>

      {mgmt && (
        <div className="space-y-3">
          <div className="flex items-center gap-2 flex-wrap">
            <div className="overflow-x-auto max-w-full">
              <div className="flex rounded-lg border border-line overflow-hidden text-sm font-medium w-max">
                {([
                  { key: 'previous', label: 'Previous Management' },
                  { key: 'new', label: 'New Management' },
                ] as const).map((p) => (
                  <button
                    key={p.key}
                    onClick={() => toggleManagement(p.key)}
                    className={`px-4 py-2 transition-colors cursor-pointer ${management === p.key ? 'bg-navy text-white' : 'bg-white text-ink-muted hover:bg-paper'}`}
                  >
                    {p.label}
                  </button>
                ))}
              </div>
            </div>
            {management === 'previous' && <span className="text-xs text-ink-muted">Up to 30 Jun 2026 — frozen, read-only</span>}
            {management === 'new' && <span className="text-xs text-ink-muted pl-2">From July 1st 2026</span>}
          </div>

          {management === 'previous' && (
            <div className="ledger-card p-5">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <Metric label="Santha" value={mgmt.previousManagement.santha} />
                <Metric label="Donation" value={mgmt.previousManagement.donation} />
                <Metric label="Unclassified Contribution" value={mgmt.previousManagement.unclassifiedContribution} />
                <Metric label="Chit Profit" value={mgmt.previousManagement.chitProfit} />
                <Metric label="Expenses" value={mgmt.previousManagement.expenses} />
                <Metric label="Principal" value={mgmt.previousManagement.principal} />
                <Metric label="Profit (6% p.a.)" value={mgmt.previousManagement.profit} />
                <Metric label="Final Settlement (Handover)" value={mgmt.previousManagement.finalSettlement} highlight />
              </div>
            </div>
          )}

          {management === 'new' && (
            <div className="ledger-card p-5">
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                <Metric label="Opening Principal" value={mgmt.newManagement.openingBalance} />
                <Metric label="New Santha" value={mgmt.newManagement.santha} />
                <Metric label="New Donations" value={mgmt.newManagement.donations} />
                <Metric label="New Chit Income" value={mgmt.newManagement.chitIncome} />
                <Metric label="New Expenses" value={mgmt.newManagement.expenses} />
                <Metric label="Current Balance" value={mgmt.newManagement.currentBalance} highlight />
              </div>
            </div>
          )}
        </div>
      )}

      {management === 'previous' ? (
        <p className="text-ink-muted ledger-card p-5 text-center text-sm">
          Previous Management figures are shown above and are frozen, view-only records. Switch to New Management to filter by date range or chit.
        </p>
      ) : (
        <>
          <div className="ledger-card p-4 space-y-3">
            <div className="flex flex-wrap items-center gap-3">
              <div className="overflow-x-auto max-w-full">
                <div className="flex rounded-lg border border-line overflow-hidden text-sm font-medium w-max">
                  {PERIOD_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      onClick={() => togglePeriod(opt.value)}
                      className={`px-3 py-2 whitespace-nowrap cursor-pointer transition-colors ${period === opt.value ? 'bg-navy text-white' : 'bg-white text-ink-muted hover:bg-paper'}`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex gap-2 ml-auto">
                {(['csv', 'xlsx', 'pdf'] as const).map((fmt) => (
                  <button
                    key={fmt}
                    onClick={() => handleDownload(fmt)}
                    disabled={downloading === fmt || loading || !(canQuery || lastQueryParams)}
                    className="rounded-lg bg-gold text-navy px-3 py-2 text-xs font-medium cursor-pointer disabled:opacity-50 uppercase"
                  >
                    {downloading === fmt ? 'Preparing…' : `↓ ${fmt}`}
                  </button>
                ))}
              </div>
            </div>

            {period === 'custom' && (
              <div className="flex flex-wrap items-end gap-3 pt-1">
                <div>
                  <label className="block text-xs font-semibold text-ink-muted mb-1">From</label>
                  <input type="date" value={customFrom} max={customTo || undefined} onChange={(e) => setCustomFrom(e.target.value)} className="rounded-lg border border-line px-3 py-2 text-sm" />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-ink-muted mb-1">To</label>
                  <input type="date" value={customTo} min={customFrom || undefined} max={toISODate(new Date())} onChange={(e) => setCustomTo(e.target.value)} className="rounded-lg border border-line px-3 py-2 text-sm" />
                </div>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-3 pt-2 border-t border-line">
              <div className="flex items-center gap-2">
                <label htmlFor="report-chit-filter" className="text-xs font-semibold text-ink-muted">Chit:</label>
                <select
                  id="report-chit-filter"
                  value={chitId}
                  onChange={(e) => setChitId(e.target.value)}
                  className="rounded-lg border border-line bg-white px-3 py-1.5 text-sm min-w-44"
                >
                  <option value="">All Chits</option>
                  {chits.map((c) => (
                    <option key={c.id} value={c.id}>{c.refNumber} ({c.status})</option>
                  ))}
                </select>
              </div>

              <div className="overflow-x-auto max-w-full">
                <div className="flex rounded-lg border border-line overflow-hidden text-xs font-medium w-max">
                  {VIEW_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setView(opt.value)}
                      className={`px-3 py-1.5 whitespace-nowrap cursor-pointer transition-colors ${view === opt.value ? 'bg-navy text-white' : 'bg-white text-ink-muted hover:bg-paper'}`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <label className="inline-flex items-center gap-2 text-xs text-ink cursor-pointer ml-auto">
                <input
                  type="checkbox"
                  checked={includePending}
                  onChange={(e) => setIncludePending(e.target.checked)}
                  className="rounded border-line accent-navy"
                />
                <span>Include Member-wise Pending List</span>
              </label>
            </div>
          </div>

          {loading ? (
            <p className="text-ink-muted">Loading report…</p>
          ) : reportError ? (
            <section className="ledger-card p-4 space-y-2" role="alert">
              <p className="font-semibold text-red-700">Report could not be displayed</p>
              <p className="text-sm text-ink-muted">{reportError}</p>
              <button
                type="button"
                className="rounded-lg border border-line px-3 py-2 text-sm cursor-pointer"
                onClick={() => {
                  const params = lastQueryParams || queryParams;
                  setReportError(null);
                  setLoading(true);
                  client.get('/reports', { params })
                    .then((res) => { setReport(res.data.data); setLastQueryParams(params); })
                    .catch((error: unknown) => {
                      const message = error instanceof Error ? error.message : 'Unknown error';
                      setReportError(`Could not load the report. ${message}. Please retry.`);
                    })
                    .finally(() => setLoading(false));
                }}
              >
                Retry report
              </button>
            </section>
          ) : report ? (
            <>
              {/* On-screen A4 letterhead preview mirroring the filtered PDF export */}
              <section className="ledger-card p-3 sm:p-5 space-y-2">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <div className="text-sm font-semibold text-ink">Report preview on JFC letterhead</div>
                  <span className="text-xs text-ink-muted">Scroll inside preview to inspect all sections</span>
                </div>
                <div className="mx-auto relative w-full max-w-[760px] aspect-[210/297] overflow-hidden border border-line bg-white shadow-sm">
                  {!letterheadFailed ? (
                    <img
                      src="https://raw.githubusercontent.com/senthilpasavaiah/jfc-chitfund/15dc1fa39894ed877568a5738e60d19853e7ac44/backend/assets/letterhead.png"
                      alt="Jolly Friends Club official report letterhead"
                      className="absolute inset-0 h-full w-full object-fill"
                      onError={() => setLetterheadFailed(true)}
                    />
                  ) : (
                    <div className="absolute inset-0 bg-white" aria-hidden="true" />
                  )}
                  <div className="absolute inset-x-[7%] top-[10%] bottom-[7%] overflow-y-auto pr-1 text-[#193250] space-y-3">
                    <div className="text-center border-b border-[#B8863E] pb-2">
                      <h2 className="text-sm sm:text-lg font-bold tracking-wide">COMMITTEE MEETING FINANCIAL REPORT</h2>
                      <p className="text-[8px] sm:text-[10px] mt-0.5 text-[#444]">
                        Period: {report.range.from ? formatReportDate(report.range.from) : 'All records'} — {report.range.to ? formatReportDate(report.range.to) : 'Today'}
                        {' · '}View: {VIEW_LABELS[activeView]}
                        {' · '}Chit: {report.filters?.chitRef || 'All Chits'}
                      </p>
                      <p className="text-[7px] sm:text-[9px] text-[#666]">
                        Generated: {formatGeneratedAt(report.meta?.generatedAt)} IST
                        {' · '}Active Members: {report.meta?.activeMembersCount ?? 0}
                        {' · '}Active Chits: {report.meta?.activeChitsCount ?? 0}
                      </p>
                    </div>

                    {showCashFlow && report.cashFlow && (
                      <div className="grid grid-cols-4 gap-1.5 bg-[#F3F5F8] border border-[#D8DCE3] rounded p-2 text-center">
                        <div><div className="text-[7px] sm:text-[9px] uppercase text-[#555]">Opening</div><div className="font-bold text-[9px] sm:text-xs">{formatINR(report.cashFlow.openingBalance)}</div></div>
                        <div><div className="text-[7px] sm:text-[9px] uppercase text-[#555]">+ Income</div><div className="font-bold text-[9px] sm:text-xs text-success">{formatINR(report.cashFlow.periodIncome)}</div></div>
                        <div><div className="text-[7px] sm:text-[9px] uppercase text-[#555]">− Expenses</div><div className="font-bold text-[9px] sm:text-xs text-danger">{formatINR(report.cashFlow.periodExpenses)}</div></div>
                        <div><div className="text-[7px] sm:text-[9px] uppercase text-[#555]">Closing</div><div className="font-bold text-[9px] sm:text-xs">{formatINR(report.cashFlow.closingBalance)}</div></div>
                      </div>
                    )}

                    {(showIncome || showExpenses) && (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        {showIncome && (
                          <div>
                            <h3 className="font-bold text-[9px] sm:text-[11px] border-b border-[#D8DCE3] pb-0.5 mb-1">Income Breakdown</h3>
                            <table className="w-full text-[8px] sm:text-[10px]">
                              <tbody>
                                {report.incomeBreakdown.map((row) => <tr key={row.label}><td className="py-0.5 pr-2">{row.label}</td><td className="py-0.5 text-right whitespace-nowrap">{formatINR(row.amount)}</td></tr>)}
                                <tr className="border-t border-[#D8DCE3] font-bold"><td className="py-1">Total Income</td><td className="py-1 text-right">{formatINR(report.association.income.total)}</td></tr>
                              </tbody>
                            </table>
                          </div>
                        )}
                        {showExpenses && (
                          <div>
                            <h3 className="font-bold text-[9px] sm:text-[11px] border-b border-[#D8DCE3] pb-0.5 mb-1">Expense Breakdown</h3>
                            <table className="w-full text-[8px] sm:text-[10px]">
                              <tbody>
                                {report.expenseBreakdown.map((row) => <tr key={row.label}><td className="py-0.5 pr-2">{row.label}</td><td className="py-0.5 text-right whitespace-nowrap">{formatINR(row.amount)}</td></tr>)}
                                <tr className="border-t border-[#D8DCE3] font-bold"><td className="py-1">Total Expenses</td><td className="py-1 text-right">{formatINR(report.association.expenses.total)}</td></tr>
                              </tbody>
                            </table>
                          </div>
                        )}
                      </div>
                    )}

                    {showChits && (
                      <div>
                        <h3 className="font-bold text-[9px] sm:text-[11px] border-b border-[#D8DCE3] pb-0.5 mb-1">Chit-wise Breakdown</h3>
                        <table className="w-full text-[7px] sm:text-[9.5px]">
                          <thead className="bg-[#193250] text-white">
                            <tr>
                              <th className="text-left px-1.5 py-1">Chit</th>
                              <th className="text-left px-1 py-1">Mo</th>
                              <th className="text-right px-1 py-1">Comm.</th>
                              <th className="text-right px-1 py-1">Payout</th>
                              <th className="text-right px-1 py-1">Exp.</th>
                              <th className="text-right px-1.5 py-1">Net</th>
                            </tr>
                          </thead>
                          <tbody>
                            {report.chitSummary.map((c) => (
                              <tr key={`${c.type}-${c.id}`} className="border-b border-[#D8DCE3]">
                                <td className="px-1.5 py-0.5">{chitLabel(c)}</td>
                                <td className="px-1 py-0.5">{chitProgress(c)}</td>
                                <td className="px-1 py-0.5 text-right">{formatINR(c.commissionIncome ?? 0)}</td>
                                <td className="px-1 py-0.5 text-right">{formatINR(c.clubPayoutIncome ?? 0)}</td>
                                <td className="px-1 py-0.5 text-right">{c.expense === null ? '—' : formatINR(c.expense)}</td>
                                <td className="px-1.5 py-0.5 text-right">{formatINR(c.net)}</td>
                              </tr>
                            ))}
                            {report.chitTotals && (
                              <tr className="bg-[#EDEFF3] font-bold">
                                <td className="px-1.5 py-1">TOTAL</td>
                                <td />
                                <td className="px-1 py-1 text-right">{formatINR(report.chitTotals.commissionIncome)}</td>
                                <td className="px-1 py-1 text-right">{formatINR(report.chitTotals.clubPayoutIncome)}</td>
                                <td className="px-1 py-1 text-right">{formatINR(report.chitTotals.expense)}</td>
                                <td className="px-1.5 py-1 text-right">{formatINR(report.chitTotals.net)}</td>
                              </tr>
                            )}
                          </tbody>
                        </table>
                      </div>
                    )}

                    {showDraws && report.drawResults?.length > 0 && (
                      <div>
                        <h3 className="font-bold text-[9px] sm:text-[11px] border-b border-[#D8DCE3] pb-0.5 mb-1">Draw Results</h3>
                        <table className="w-full text-[7px] sm:text-[9px]">
                          <tbody>
                            {report.drawResults.slice(0, 8).map((d, i) => (
                              <tr key={`${d.chitId}-${d.monthIndex}-${i}`} className="border-b border-[#EFEFEF]">
                                <td className="py-0.5 pr-1">{d.refNumber}</td>
                                <td className="py-0.5 pr-1">{d.monthLabel}</td>
                                <td className="py-0.5 pr-1 font-medium">{d.drawerName}</td>
                                <td className="py-0.5 text-right text-[#666]">{d.method}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                        {report.drawResults.length > 8 && (
                          <p className="text-[7px] sm:text-[8.5px] text-[#666] mt-0.5">+{report.drawResults.length - 8} more in full tables &amp; PDF/Excel export.</p>
                        )}
                      </div>
                    )}

                    {showCollections && (
                      <div className="bg-[#F3F5F8] border border-[#D8DCE3] rounded p-2">
                        <div className="text-[8px] sm:text-[10px] font-bold mb-1">Payment Collection Summary</div>
                        <div className="grid grid-cols-4 gap-1 text-[7px] sm:text-[9.5px] text-center">
                          <div>Expected<div className="font-bold">{formatINR(report.paymentCollections.expected)}</div></div>
                          <div>Collected<div className="font-bold text-success">{formatINR(report.paymentCollections.collected)}</div></div>
                          <div>Pending<div className="font-bold">{formatINR(report.paymentCollections.pending)}</div></div>
                          <div>Overdue<div className="font-bold text-danger">{formatINR(report.paymentCollections.overdue)}</div></div>
                        </div>
                      </div>
                    )}

                    <div className="grid grid-cols-3 gap-3 pt-6 pb-1 text-center text-[7px] sm:text-[9px] font-semibold">
                      <div className="border-t border-[#666] pt-1">Prepared By<div className="font-normal text-[#666]">(Treasurer / Accountant)</div></div>
                      <div className="border-t border-[#666] pt-1">Reviewed By<div className="font-normal text-[#666]">(Secretary)</div></div>
                      <div className="border-t border-[#666] pt-1">Approved By<div className="font-normal text-[#666]">(President)</div></div>
                    </div>
                  </div>
                </div>
                <p className="text-xs text-ink-muted">Preview mirrors the downloaded PDF letterhead report. PDF, Excel, and CSV downloads apply the exact same Chit, View, and Pending List filters.</p>
              </section>

              {/* Cash Balance Reconciliation Strip */}
              {showCashFlow && report.cashFlow && (
                <section className="ledger-card p-5">
                  <div className="text-xs uppercase tracking-wide text-ink-muted mb-3">Cash Balance Reconciliation (Meeting Opening → Closing)</div>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                    <Metric label="Opening Balance" value={report.cashFlow.openingBalance} />
                    <Metric label="Add: Period Income" value={report.cashFlow.periodIncome} tone="success" />
                    <Metric label="Less: Period Expenses" value={report.cashFlow.periodExpenses} tone="danger" />
                    <Metric label="Closing Balance (In Hand)" value={report.cashFlow.closingBalance} highlight />
                  </div>
                </section>
              )}

              {/* Headline Cards */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {showIncome && (
                  <div className="ledger-card p-5">
                    <div className="text-xs uppercase tracking-wide text-ink-muted">{report.filters?.chitRef ? `${report.filters.chitRef} Income` : 'Association Income'}</div>
                    <div className="font-tabular text-2xl mt-1.5 text-gold bg-navy inline-block px-2 rounded">{formatINR(report.association.income.total)}</div>
                  </div>
                )}
                {showExpenses && (
                  <div className="ledger-card p-5">
                    <div className="text-xs uppercase tracking-wide text-ink-muted">{report.filters?.chitRef ? `${report.filters.chitRef} Expenses` : 'Association Expenses'}</div>
                    <div className="font-tabular text-2xl mt-1.5">{formatINR(report.association.expenses.total)}</div>
                  </div>
                )}
                {showIncome && showExpenses && (
                  <div className="ledger-card p-5">
                    <div className="text-xs uppercase tracking-wide text-ink-muted">Net Profit / Surplus</div>
                    <div className={`font-tabular text-2xl mt-1.5 ${report.association.netProfit >= 0 ? 'text-success' : 'text-danger'}`}>
                      {formatINR(report.association.netProfit)}
                    </div>
                  </div>
                )}
              </div>

              {showIncome && (
                <div className="ledger-card overflow-hidden">
                  <div className="px-5 py-3 border-b border-line font-medium">Association Income — where the money came from</div>
                  <table className="w-full text-sm">
                    <tbody>
                      {report.incomeBreakdown.map((row) => (
                        <tr key={row.label} className="border-t border-line">
                          <td className="px-4 py-2.5">{row.label}</td>
                          <td className="px-4 py-2.5 text-right font-tabular">{formatINR(row.amount)}</td>
                        </tr>
                      ))}
                      <tr className="border-t border-line bg-paper font-semibold">
                        <td className="px-4 py-2.5">Total Income</td>
                        <td className="px-4 py-2.5 text-right font-tabular">{formatINR(report.association.income.total)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}

              {showExpenses && (
                <div className="ledger-card overflow-hidden">
                  <div className="px-5 py-3 border-b border-line font-medium">Association Expenses — where the money went</div>
                  <table className="w-full text-sm">
                    <tbody>
                      {report.expenseBreakdown.map((row) => (
                        <tr key={row.label} className="border-t border-line">
                          <td className="px-4 py-2.5">{row.label}</td>
                          <td className="px-4 py-2.5 text-right font-tabular">{formatINR(row.amount)}</td>
                        </tr>
                      ))}
                      <tr className="border-t border-line bg-paper font-semibold">
                        <td className="px-4 py-2.5">Total Expenses</td>
                        <td className="px-4 py-2.5 text-right font-tabular">{formatINR(report.association.expenses.total)}</td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              )}

              {showChits && (
                <div className="ledger-card overflow-hidden">
                  <div className="px-5 py-3 border-b border-line font-medium">Chit-wise Detailed Financial Summary</div>
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[760px] text-sm">
                      <thead className="bg-paper text-ink-muted text-xs uppercase tracking-wide">
                        <tr>
                          <th className="text-left px-4 py-2">Chit</th>
                          <th className="text-left px-3 py-2">Progress</th>
                          <th className="text-left px-3 py-2">Status</th>
                          <th className="text-right px-3 py-2">Commission</th>
                          <th className="text-right px-3 py-2">Club Payout</th>
                          <th className="text-right px-3 py-2">Total Income</th>
                          <th className="text-right px-3 py-2">Expenses</th>
                          <th className="text-right px-4 py-2">Net Result</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.chitSummary.length === 0 ? (
                          <tr><td colSpan={8} className="px-4 py-6 text-center text-ink-muted">No chit activity for this filter.</td></tr>
                        ) : (
                          <>
                            {report.chitSummary.map((c) => (
                              <tr key={`${c.type}-${c.id}`} className="border-t border-line">
                                <td className="px-4 py-2.5 font-medium">
                                  {chitLabel(c)}
                                  {c.error && <span className="ml-2 text-xs text-danger" title={c.error}>⚠ Data issue</span>}
                                </td>
                                <td className="px-3 py-2.5 text-ink-muted">{chitProgress(c)}</td>
                                <td className="px-3 py-2.5 capitalize">{c.status}</td>
                                <td className="px-3 py-2.5 text-right font-tabular">{formatINR(c.commissionIncome ?? 0)}</td>
                                <td className="px-3 py-2.5 text-right font-tabular">{formatINR(c.clubPayoutIncome ?? 0)}</td>
                                <td className="px-3 py-2.5 text-right font-tabular">{formatINR(c.income)}</td>
                                <td className="px-3 py-2.5 text-right font-tabular">{c.expense === null ? '—' : formatINR(c.expense)}</td>
                                <td className={`px-4 py-2.5 text-right font-tabular font-medium ${c.net >= 0 ? '' : 'text-danger'}`}>{formatINR(c.net)}</td>
                              </tr>
                            ))}
                            {report.chitTotals && (
                              <tr className="border-t border-line bg-paper font-semibold">
                                <td className="px-4 py-2.5" colSpan={3}>TOTAL</td>
                                <td className="px-3 py-2.5 text-right font-tabular">{formatINR(report.chitTotals.commissionIncome)}</td>
                                <td className="px-3 py-2.5 text-right font-tabular">{formatINR(report.chitTotals.clubPayoutIncome)}</td>
                                <td className="px-3 py-2.5 text-right font-tabular">{formatINR(report.chitTotals.income)}</td>
                                <td className="px-3 py-2.5 text-right font-tabular">{formatINR(report.chitTotals.expense)}</td>
                                <td className={`px-4 py-2.5 text-right font-tabular ${report.chitTotals.net >= 0 ? '' : 'text-danger'}`}>{formatINR(report.chitTotals.net)}</td>
                              </tr>
                            )}
                          </>
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {showDraws && (
                <div className="ledger-card overflow-hidden">
                  <div className="px-5 py-3 border-b border-line font-medium flex items-center justify-between">
                    <span>Draw Results</span>
                    <span className="text-xs text-ink-muted">{report.drawResults?.length || 0} draw(s)</span>
                  </div>
                  {!report.drawResults?.length ? (
                    <p className="px-4 py-4 text-sm text-ink-muted">No draw results in this period.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[600px] text-sm">
                        <thead className="bg-paper text-ink-muted text-xs uppercase tracking-wide">
                          <tr>
                            <th className="text-left px-4 py-2">Date</th>
                            <th className="text-left px-3 py-2">Chit</th>
                            <th className="text-left px-3 py-2">Month</th>
                            <th className="text-left px-3 py-2">Drawer</th>
                            <th className="text-left px-4 py-2">Method</th>
                          </tr>
                        </thead>
                        <tbody>
                          {report.drawResults.map((d, i) => (
                            <tr key={`${d.chitId}-${d.monthIndex}-${i}`} className="border-t border-line">
                              <td className="px-4 py-2.5 whitespace-nowrap">{formatReportDate(d.date)}</td>
                              <td className="px-3 py-2.5 font-medium">{d.refNumber}</td>
                              <td className="px-3 py-2.5">{d.monthLabel}</td>
                              <td className="px-3 py-2.5 font-medium">🏆 {d.drawerName}</td>
                              <td className="px-4 py-2.5 text-ink-muted">{d.method}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {showCollections && (
                <div className="ledger-card p-4">
                  <div className="flex items-center justify-between gap-3 mb-3 flex-wrap">
                    <div>
                      <div className="font-medium">Member Payment Collection Summary</div>
                      <p className="text-xs text-ink-muted mt-0.5">Collection tracking is shown separately from Association income/profit.</p>
                    </div>
                    <span className="text-xs text-ink-muted">{report.paymentCollections.paidCount} paid • {report.paymentCollections.pendingCount} pending</span>
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                    <Metric label="Expected" value={report.paymentCollections.expected} />
                    <Metric label="Collected" value={report.paymentCollections.collected} highlight tone="success" />
                    <Metric label="Pending" value={report.paymentCollections.pending} />
                    <Metric label="Overdue" value={report.paymentCollections.overdue} tone="danger" />
                  </div>
                  {report.paymentCollections.byChit.length > 0 && (
                    <div className="mt-4 overflow-x-auto">
                      <table className="w-full min-w-[680px] text-sm">
                        <thead className="bg-paper text-ink-muted text-xs uppercase tracking-wide">
                          <tr>
                            <th className="text-left px-3 py-2">Chit</th>
                            <th className="text-right px-3 py-2">Expected</th>
                            <th className="text-right px-3 py-2">Collected</th>
                            <th className="text-right px-3 py-2">Pending</th>
                            <th className="text-right px-3 py-2">Overdue</th>
                          </tr>
                        </thead>
                        <tbody>
                          {report.paymentCollections.byChit.map((c) => (
                            <tr key={c.chitId} className="border-t border-line">
                              <td className="px-3 py-2.5 font-medium">{c.chitRef}</td>
                              <td className="px-3 py-2.5 text-right font-tabular">{formatINR(c.expected)}</td>
                              <td className="px-3 py-2.5 text-right font-tabular text-success">{formatINR(c.collected)}</td>
                              <td className="px-3 py-2.5 text-right font-tabular">{formatINR(c.pending)}</td>
                              <td className="px-3 py-2.5 text-right font-tabular text-danger">{formatINR(c.overdue)}</td>
                            </tr>
                          ))}
                          <tr className="border-t border-line bg-paper font-semibold">
                            <td className="px-3 py-2.5">TOTAL</td>
                            <td className="px-3 py-2.5 text-right font-tabular">{formatINR(report.paymentCollections.expected)}</td>
                            <td className="px-3 py-2.5 text-right font-tabular text-success">{formatINR(report.paymentCollections.collected)}</td>
                            <td className="px-3 py-2.5 text-right font-tabular">{formatINR(report.paymentCollections.pending)}</td>
                            <td className="px-3 py-2.5 text-right font-tabular text-danger">{formatINR(report.paymentCollections.overdue)}</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {showPending && (
                <div className="ledger-card overflow-hidden">
                  <div className="px-5 py-3 border-b border-line font-medium flex items-center justify-between">
                    <span>Member-wise Pending / Overdue List</span>
                    <span className="text-xs text-ink-muted">{report.paymentCollections.pendingMembers.length} pending row(s)</span>
                  </div>
                  {report.paymentCollections.pendingMembers.length === 0 ? (
                    <p className="px-4 py-4 text-sm text-success">No pending or overdue member balances for this filter.</p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full min-w-[680px] text-sm">
                        <thead className="bg-paper text-ink-muted text-xs uppercase tracking-wide">
                          <tr>
                            <th className="text-left px-4 py-2">Chit</th>
                            <th className="text-left px-3 py-2">Month</th>
                            <th className="text-left px-3 py-2">Member</th>
                            <th className="text-left px-3 py-2">Mobile</th>
                            <th className="text-left px-3 py-2">Status</th>
                            <th className="text-right px-4 py-2">Balance</th>
                          </tr>
                        </thead>
                        <tbody>
                          {report.paymentCollections.pendingMembers.map((p, idx) => (
                            <tr key={`${p.chitId}-${p.memberId}-${p.monthIndex}-${idx}`} className="border-t border-line">
                              <td className="px-4 py-2 font-medium">{p.chitRef}</td>
                              <td className="px-3 py-2">{p.monthLabel}</td>
                              <td className="px-3 py-2">{p.memberName}</td>
                              <td className="px-3 py-2 text-ink-muted">{p.mobileNumber || '—'}</td>
                              <td className="px-3 py-2"><span className={`text-xs px-2 py-0.5 rounded-full ${p.status === 'OVERDUE' ? 'bg-danger/10 text-danger' : 'bg-gold/20 text-gold-dim'}`}>{p.status}</span></td>
                              <td className="px-4 py-2 text-right font-tabular font-medium">{formatINR(p.balance)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                </div>
              )}

              {showTransactions && (
                <DatedTransactionDetails details={report.transactionDetails} rangeLabel={rangeLabel} view={activeView} />
              )}
            </>
          ) : canQuery ? (
            <p className="text-danger">Could not load report.</p>
          ) : (
            <p className="text-ink-muted ledger-card p-5 text-center text-sm">
              Pick a Management period and/or a date range above to see the report.
            </p>
          )}
        </>
      )}
    </div>
  );
}

type DatedRow = { date: string | null; type: string; details: string; amount: number };
function DatedRows({ title, rows, totalLabel }: { title: string; rows: DatedRow[]; totalLabel: string }) {
  const total = rows.reduce((sum, r) => sum + Number(r.amount || 0), 0);
  return (
    <section className="ledger-card overflow-hidden">
      <div className="px-5 py-3 border-b border-line font-medium">{title}</div>
      {rows.length === 0 ? (
        <p className="px-4 py-3 text-sm text-ink-muted">No entries in this period.</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-paper text-ink-muted text-xs uppercase tracking-wide">
              <tr><th className="text-left px-4 py-2">Date</th><th className="text-left px-4 py-2">Type</th><th className="text-left px-4 py-2">Details</th><th className="text-right px-4 py-2">Amount</th></tr>
            </thead>
            <tbody>
              {rows.map((row, index) => (
                <tr key={index} className="border-t border-line">
                  <td className="px-4 py-2.5 whitespace-nowrap">{formatReportDate(row.date)}</td>
                  <td className="px-4 py-2.5 capitalize">{row.type}</td>
                  <td className="px-4 py-2.5">{row.details}</td>
                  <td className="px-4 py-2.5 text-right font-tabular">{formatINR(row.amount)}</td>
                </tr>
              ))}
              <tr className="border-t border-line bg-paper font-semibold">
                <td className="px-4 py-2.5" colSpan={3}>{totalLabel}</td>
                <td className="px-4 py-2.5 text-right font-tabular">{formatINR(total)}</td>
              </tr>
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function DatedTransactionDetails({ details, rangeLabel, view }: { details: ReportData['transactionDetails']; rangeLabel: string; view: ReportView }) {
  const showIncome = view === 'full' || view === 'income';
  const showExpenses = view === 'full' || view === 'expenses';
  return (
    <section className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold text-navy">Dated Transaction Details</h2>
        <p className="text-xs text-ink-muted mt-1">Individual entries included in the totals above, from {rangeLabel}.</p>
      </div>
      {details.chits.map((chit) => {
        const filtered = (chit.entries || []).filter((e) => {
          if (view === 'income') return e.type === 'income';
          if (view === 'expenses') return e.type === 'expense';
          return true;
        });
        if (!filtered.length && !chit.error) return null;
        return chit.error ? (
          <section key={chit.refNumber} className="ledger-card overflow-hidden">
            <div className="px-5 py-3 border-b border-line font-medium">{chit.refNumber}</div>
            <p className="px-4 py-3 text-sm text-danger">Could not load this chit’s dated entries.</p>
          </section>
        ) : (
          <DatedRows
            key={chit.refNumber}
            title={chit.refNumber}
            totalLabel={`${chit.refNumber} Subtotal`}
            rows={filtered.map((entry) => ({ date: entry.date, type: entry.type, details: entry.category, amount: entry.amount }))}
          />
        );
      })}
      {showIncome && (
        <DatedRows
          title="Other Income — Donations and Santha"
          totalLabel="Total Other Income"
          rows={details.otherIncome.map((r) => ({ date: r.date, type: r.source, details: r.details, amount: r.amount }))}
        />
      )}
      {showExpenses && (
        <DatedRows
          title="Office & Miscellaneous Expenses"
          totalLabel="Total Operating Expenses"
          rows={details.operatingExpenses.map((r) => ({ date: r.date, type: r.category, details: r.details, amount: r.amount }))}
        />
      )}
    </section>
  );
}
