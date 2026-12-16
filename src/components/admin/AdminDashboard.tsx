import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowDownUp,
  BarChart3,
  Building2,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  ClipboardList,
  ImagePlus,
  Languages,
  LoaderCircle,
  LogOut,
  MapPin,
  MessageSquare,
  Search,
  Shield,
  Users,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { toast } from 'sonner';
import type { Report } from '../../App';
import type {
  AdminReportDetail,
  AdminStats,
  AuthUser,
  StaffMember,
} from '../../utils/api';
import {
  assignAdminReport,
  getAdminReport,
  getAdminStats,
  listAdminReports,
  listStaff,
  resolveAdminReport,
  updateAdminReportStatus,
  updateAdminReportTriage,
} from '../../utils/api';
import { BRAND } from '../../brand';
import { AdminMap } from './AdminMap';
import {
  formatTemplate,
  Language,
  languageOptions,
  LOCALE_BY_LANGUAGE,
  translations,
  TranslationStrings,
  translateIssueType,
  translatePriority,
  translateStatus,
} from '../translations';

interface AdminDashboardProps {
  authUser: AuthUser;
  onSignOut: () => Promise<void>;
  language?: Language;
  onLanguageChange?: (language: Language) => void;
}

type AdminPage = 'queue' | 'stats' | 'staff';

const chartColors = ['#5b3fd9', '#ff6a3d', '#2b8bd9', '#12a37f', '#f5b301'];
const statuses = ['pending', 'acknowledged', 'in_progress', 'resolved'] as const;

function getActionLabel(action: string, t: TranslationStrings): string {
  switch (action) {
    case 'pending':
    case 'acknowledged':
    case 'in_progress':
    case 'resolved':
      return translateStatus(action, t, true);
    default:
      return action.replace('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase());
  }
}

function StatusBadge({ status, t }: { status: Report['status']; t: TranslationStrings }) {
  const styles: Record<Report['status'], string> = {
    pending: 'bg-rose-50 text-rose-700 ring-rose-200',
    acknowledged: 'bg-sky-50 text-sky-700 ring-sky-200',
    in_progress: 'bg-amber-50 text-amber-800 ring-amber-200',
    resolved: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  };
  return (
    <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${styles[status]}`}>
      {translateStatus(status, t, true)}
    </span>
  );
}

function ErrorState({ message, onRetry, t }: { message: string; onRetry: () => void; t: TranslationStrings }) {
  return (
    <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800" role="alert">
      <p className="font-semibold">{t.adminLoadError}</p>
      <p className="mt-1">{message}</p>
      <button onClick={onRetry} className="mt-3 rounded-lg bg-white px-3 py-1.5 font-semibold ring-1 ring-rose-200">
        {t.adminTryAgain}
      </button>
    </div>
  );
}

export function AdminDashboard({
  authUser,
  onSignOut,
  language = 'english',
  onLanguageChange,
}: AdminDashboardProps) {
  const t = translations[language];
  const locale = LOCALE_BY_LANGUAGE[language];
  const location = useLocation();
  const navigate = useNavigate();
  const page: AdminPage = location.pathname.endsWith('/stats')
    ? 'stats'
    : location.pathname.endsWith('/staff') && authUser.role === 'admin'
      ? 'staff'
      : 'queue';
  const [selectedReportId, setSelectedReportId] = useState<string | null>(null);

  const navClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-semibold transition ${
      isActive ? 'bg-white/15 text-white' : 'text-white/65 hover:bg-white/10 hover:text-white'
    }`;

  return (
    <div className="admin-dashboard min-h-screen bg-[#f7f6fb] text-[#211b38]">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-64 flex-col bg-[#211747] px-4 py-6 text-white lg:flex">
        <Link to="/" className="mb-9 flex items-center gap-3 px-2">
          <img src={BRAND.logo} alt="" className="h-10 w-10 rounded-xl" />
          <div>
            <p className="font-extrabold tracking-tight">{BRAND.name}</p>
            <p className="text-xs text-white/55">{t.adminCivicOps}</p>
          </div>
        </Link>
        <p className="px-3 pb-2 text-[10px] font-bold uppercase tracking-[.18em] text-white/40">{t.adminWorkspace}</p>
        <nav className="space-y-1">
          <NavLink to="/admin" end className={navClass}>
            <ClipboardList className="h-4 w-4" /> {t.adminReportQueue}
          </NavLink>
          <NavLink to="/admin/stats" className={navClass}>
            <BarChart3 className="h-4 w-4" /> {t.insights}
          </NavLink>
          {authUser.role === 'admin' && (
            <NavLink to="/admin/staff" className={navClass}>
              <Users className="h-4 w-4" /> {t.adminStaffAssignment}
            </NavLink>
          )}
        </nav>
        <div className="mt-auto rounded-2xl border border-white/10 bg-white/5 p-3">
          <div className="flex items-center gap-2">
            <div className="flex h-9 w-9 items-center justify-center rounded-full bg-[#ff6a3d]">
              <Shield className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold">{authUser.displayName}</p>
              <p className="text-xs capitalize text-white/55">
                {authUser.role}{authUser.department ? ` · ${authUser.department}` : ''}
              </p>
            </div>
          </div>
          <button
            onClick={() => void onSignOut()}
            className="mt-4 flex w-full items-center gap-2 rounded-lg px-2 py-2 text-xs text-white/65 hover:bg-white/10 hover:text-white"
          >
            <LogOut className="h-4 w-4" /> {t.signOut}
          </button>
        </div>
      </aside>

      <main className="min-h-screen lg:ml-64">
        <header className="flex min-h-[76px] items-center justify-between border-b border-[#e9e6f0] bg-white px-5 sm:px-8">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[.15em] text-[#827c96]">{t.adminOperations} / {BRAND.name}</p>
            <h1 className="mt-0.5 text-xl font-extrabold">{page === 'queue' ? t.adminReportQueue : page === 'stats' ? t.adminServiceInsights : t.adminStaffDirectory}</h1>
          </div>
          <div className="flex items-center gap-3">
            {onLanguageChange && (
              <label className="flex items-center gap-1.5 rounded-xl border border-[#e9e6f0] px-2.5 py-2 text-xs font-semibold text-[#68627c]">
                <Languages className="h-3.5 w-3.5" aria-hidden="true" />
                <select
                  aria-label={t.language}
                  value={language}
                  onChange={event => onLanguageChange(event.target.value as Language)}
                  className="bg-transparent text-[#211b38] outline-none"
                >
                  {languageOptions.map(option => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <span className="hidden text-sm font-medium text-[#68627c] sm:block">
              {authUser.department ?? t.adminAllDepts}
            </span>
            <Link to="/" className="rounded-xl border border-[#e9e6f0] px-3 py-2 text-sm font-semibold hover:bg-[#f7f6fb]">
              {t.adminCitizenApp}
            </Link>
          </div>
        </header>

        <div className="p-4 sm:p-8">
          {page === 'queue' && (
            <QueuePage onSelectReport={setSelectedReportId} t={t} locale={locale} />
          )}
          {page === 'stats' && <StatsPage t={t} />}
          {page === 'staff' && authUser.role === 'admin' && <StaffPage t={t} />}
        </div>
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-20 flex border-t border-[#e9e6f0] bg-white p-2 lg:hidden">
        <NavLink to="/admin" end className={navClass}>
          <ClipboardList className="h-4 w-4" /><span className="sr-only">{t.adminReportQueue}</span>
        </NavLink>
        <NavLink to="/admin/stats" className={navClass}>
          <BarChart3 className="h-4 w-4" /><span className="sr-only">{t.insights}</span>
        </NavLink>
        {authUser.role === 'admin' && (
          <NavLink to="/admin/staff" className={navClass}>
            <Users className="h-4 w-4" /><span className="sr-only">{t.adminStaffAssignment}</span>
          </NavLink>
        )}
        <button onClick={() => navigate('/')} className="ml-auto rounded-xl px-3 text-xs font-semibold text-[#6b6785]">
          {t.adminExit}
        </button>
      </nav>

      {selectedReportId && (
        <ReportDrawer
          reportId={selectedReportId}
          canAssign={authUser.role === 'admin'}
          onClose={() => setSelectedReportId(null)}
          t={t}
          locale={locale}
        />
      )}
    </div>
  );
}

function QueuePage({ onSelectReport, t, locale }: { onSelectReport: (reportId: string) => void; t: TranslationStrings; locale: string }) {
  const [status, setStatus] = useState('');
  const [type, setType] = useState('');
  const [area, setArea] = useState('');
  const [priority, setPriority] = useState('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<'newest' | 'upvotes'>('newest');
  const [page, setPage] = useState(1);
  const [reloadId, setReloadId] = useState(0);
  const [reports, setReports] = useState<Report[]>([]);
  const [total, setTotal] = useState(0);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const pageSize = 12;

  const loadReports = useCallback(async () => {
    setIsLoading(true);
    setError('');
    try {
      const result = await listAdminReports({
        status, type, area, priority, search, sort, page, pageSize,
      });
      setReports(result.items);
      setTotal(result.total);
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : t.pleaseTryAgain);
    } finally {
      setIsLoading(false);
    }
  }, [status, type, area, priority, search, sort, page, reloadId, t.pleaseTryAgain]);

  useEffect(() => { void loadReports(); }, [loadReports]);
  useEffect(() => { setPage(1); }, [status, type, area, priority, search, sort]);

  return (
    <section>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-extrabold">{t.adminIncomingReports}</h2>
          <p className="mt-1 text-sm text-[#77718a]">{t.adminIncomingSubtitle}</p>
        </div>
        <div className="rounded-xl bg-white px-4 py-2 text-sm font-semibold shadow-sm ring-1 ring-[#eeeaf5]">
          {total} {total === 1 ? t.adminReportSingular : t.reportsCount}
        </div>
      </div>

      <div className="mb-4 grid gap-2 rounded-2xl border border-[#eeeaf5] bg-white p-3 shadow-sm sm:grid-cols-2 lg:grid-cols-6">
        <label className="relative sm:col-span-2">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#928ca4]" />
          <input value={search} onChange={event => setSearch(event.target.value)} placeholder={t.adminSearchPlaceholder} className="h-10 w-full rounded-xl border border-[#eeeaf5] pl-9 pr-3 text-sm outline-none focus:border-[#5b3fd9]" />
        </label>
        <select value={status} onChange={event => setStatus(event.target.value)} className="h-10 rounded-xl border border-[#eeeaf5] bg-white px-3 text-sm">
          <option value="">{t.adminAllStatuses}</option>
          {statuses.map(value => <option key={value} value={value}>{translateStatus(value, t, true)}</option>)}
        </select>
        <select value={type} onChange={event => setType(event.target.value)} className="h-10 rounded-xl border border-[#eeeaf5] bg-white px-3 text-sm">
          <option value="">{t.adminAllTypes}</option>
          {['road', 'garbage', 'streetlight', 'water', 'drainage', 'other'].map(value => <option key={value} value={value}>{translateIssueType(value, t)}</option>)}
        </select>
        <input value={area} onChange={event => setArea(event.target.value)} placeholder={t.adminAreaPlaceholder} className="h-10 rounded-xl border border-[#eeeaf5] px-3 text-sm outline-none focus:border-[#5b3fd9]" />
        <div className="flex gap-2">
          <select value={priority} onChange={event => setPriority(event.target.value)} className="h-10 min-w-0 flex-1 rounded-xl border border-[#eeeaf5] bg-white px-2 text-sm">
            <option value="">{t.adminPriorityPlaceholder}</option>
            {['high', 'medium', 'low'].map(value => <option key={value} value={value}>{translatePriority(value, t)}</option>)}
          </select>
          <button onClick={() => setSort(current => current === 'newest' ? 'upvotes' : 'newest')} className="inline-flex h-10 items-center gap-1 rounded-xl border border-[#eeeaf5] px-2 text-xs font-semibold text-[#5b3fd9]" title={sort === 'newest' ? t.adminLatest : t.adminVotes}>
            <ArrowDownUp className="h-4 w-4" /> {sort === 'newest' ? t.adminLatest : t.adminVotes}
          </button>
        </div>
      </div>

      {error && <ErrorState message={error} onRetry={() => setReloadId(value => value + 1)} t={t} />}
      {!error && (
        <div className="overflow-hidden rounded-2xl border border-[#eeeaf5] bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-sm">
              <thead className="bg-[#faf9fc] text-xs uppercase tracking-wide text-[#837d94]">
                <tr>
                  <th className="px-5 py-3">{t.adminColReport}</th><th className="px-4 py-3">{t.adminColArea}</th>
                  <th className="px-4 py-3">{t.adminColPriority}</th><th className="px-4 py-3">{t.adminColStatus}</th>
                  <th className="px-4 py-3">{t.adminColUpvotes}</th><th className="px-4 py-3">{t.adminColReported}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f0edf5]">
                {isLoading ? (
                  <tr><td colSpan={6} className="px-5 py-16 text-center text-[#827c96]"><LoaderCircle className="mx-auto mb-2 h-5 w-5 animate-spin" />{t.adminLoadingReports}</td></tr>
                ) : reports.map(report => (
                  <tr key={report.id} onClick={() => onSelectReport(report.id)} className="cursor-pointer hover:bg-[#fbfaff]">
                    <td className="px-5 py-4">
                      <div className="flex items-center gap-3">
                        <img src={report.imageUrl} alt="" className="h-11 w-11 rounded-xl object-cover" />
                        <div className="min-w-0">
                          <p className="max-w-[360px] truncate font-bold">{report.title}</p>
                          <p className="mt-0.5 text-xs text-[#827c96]">{translateIssueType(report.type, t)} · #{report.id.slice(-6)}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-4 text-[#68627c]"><span className="flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{report.ward}</span></td>
                    <td className="px-4 py-4"><span className="flex items-center gap-2 text-[#68627c]"><span className={`h-2.5 w-2.5 rounded-full ${report.priority === 'high' ? 'bg-rose-500' : report.priority === 'medium' ? 'bg-amber-400' : 'bg-emerald-500'}`} />{report.priority ? translatePriority(report.priority, t) : '—'}</span></td>
                    <td className="px-4 py-4"><StatusBadge status={report.status} t={t} /></td>
                    <td className="px-4 py-4 font-semibold">{report.upvotes}</td>
                    <td className="px-4 py-4 text-xs text-[#827c96]">{report.timestamp.toLocaleDateString(locale)}</td>
                  </tr>
                ))}
                {!isLoading && reports.length === 0 && (
                  <tr><td colSpan={6} className="px-5 py-16 text-center"><ClipboardList className="mx-auto mb-2 h-8 w-8 text-[#b8b2c7]" /><p className="font-semibold">{t.adminNoReportsFound}</p><p className="mt-1 text-sm text-[#827c96]">{t.adminTryClearingFilters}</p></td></tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between border-t border-[#f0edf5] px-5 py-3 text-sm">
            <span className="text-[#827c96]">{formatTemplate(t.adminPageOf, { page, total: Math.max(1, Math.ceil(total / pageSize)) })}</span>
            <div className="flex gap-2">
              <button disabled={page <= 1 || isLoading} onClick={() => setPage(current => current - 1)} className="rounded-lg border border-[#eeeaf5] p-2 disabled:opacity-40"><ChevronLeft className="h-4 w-4" /></button>
              <button disabled={page >= Math.ceil(total / pageSize) || isLoading} onClick={() => setPage(current => current + 1)} className="rounded-lg border border-[#eeeaf5] p-2 disabled:opacity-40"><ChevronRight className="h-4 w-4" /></button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function ReportDrawer({
  reportId,
  canAssign,
  onClose,
  t,
  locale,
}: {
  reportId: string;
  canAssign: boolean;
  onClose: () => void;
  t: TranslationStrings;
  locale: string;
}) {
  const [detail, setDetail] = useState<AdminReportDetail | null>(null);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [status, setStatus] = useState<Report['status']>('pending');
  const [note, setNote] = useState('');
  const [afterNote, setAfterNote] = useState('');
  const [afterPhoto, setAfterPhoto] = useState<File | null>(null);
  const [severity, setSeverity] = useState(5);
  const [urgency, setUrgency] = useState<'high' | 'medium' | 'low'>('medium');
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [isSaving, setIsSaving] = useState(false);

  const loadDetail = useCallback(async () => {
    setIsLoading(true);
    setError('');
    try {
      const data = await getAdminReport(reportId);
      setDetail(data);
      setStatus(data.report.status);
      setSeverity(data.report.severity);
      setUrgency(data.report.priority ?? data.report.urgency ?? 'medium');
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : t.pleaseTryAgain);
    } finally {
      setIsLoading(false);
    }
  }, [reportId, t.pleaseTryAgain]);

  useEffect(() => { void loadDetail(); }, [loadDetail]);
  useEffect(() => {
    if (!canAssign) return;
    listStaff().then(setStaff).catch(error => {
      toast.error(t.adminStaffLoadError, { description: error instanceof Error ? error.message : t.pleaseTryAgain });
    });
  }, [canAssign, t.adminStaffLoadError, t.pleaseTryAgain]);

  const saveStatus = async () => {
    setIsSaving(true);
    try {
      await updateAdminReportStatus(reportId, status, note.trim() || undefined);
      toast.success(t.adminStatusUpdated);
      setNote('');
      await loadDetail();
    } catch (requestError) {
      toast.error(t.adminStatusUpdateError, { description: requestError instanceof Error ? requestError.message : t.pleaseTryAgain });
    } finally {
      setIsSaving(false);
    }
  };

  const saveTriage = async () => {
    setIsSaving(true);
    try {
      await updateAdminReportTriage(reportId, severity, urgency);
      toast.success(t.adminTriageOverridden);
      await loadDetail();
    } catch (requestError) {
      toast.error(t.adminTriageOverrideError, {
        description: requestError instanceof Error ? requestError.message : t.pleaseTryAgain,
      });
    } finally {
      setIsSaving(false);
    }
  };

  const submitResolution = async () => {
    if (!afterPhoto || !afterNote.trim()) return;
    setIsSaving(true);
    try {
      await resolveAdminReport(reportId, afterPhoto, afterNote.trim());
      toast.success(t.adminReportResolved);
      setAfterPhoto(null);
      setAfterNote('');
      await loadDetail();
    } catch (requestError) {
      toast.error(t.adminResolveError, { description: requestError instanceof Error ? requestError.message : t.pleaseTryAgain });
    } finally {
      setIsSaving(false);
    }
  };

  const changeAssignment = async (assignedTo: string) => {
    try {
      await assignAdminReport(reportId, assignedTo || null);
      toast.success(assignedTo ? t.adminReportAssigned : t.adminReportUnassigned);
      await loadDetail();
    } catch (requestError) {
      toast.error(t.adminAssignError, { description: requestError instanceof Error ? requestError.message : t.pleaseTryAgain });
    }
  };

  const report = detail?.report;

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-[#1a1430]/35" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <aside className="flex h-full w-full max-w-2xl flex-col bg-[#fbfaff] shadow-2xl">
        <header className="flex items-center justify-between border-b border-[#e9e6f0] bg-white px-5 py-4">
          <div><p className="text-xs font-semibold uppercase tracking-wide text-[#827c96]">{t.adminReportDetail}</p><h2 className="mt-0.5 max-w-[500px] truncate font-extrabold">{report?.title ?? t.adminLoadingReport}</h2></div>
          <button onClick={onClose} className="rounded-lg p-2 hover:bg-[#f3f1fa]" aria-label={t.cancel}><X className="h-5 w-5" /></button>
        </header>
        {isLoading && <div className="grid flex-1 place-items-center text-[#827c96]"><LoaderCircle className="h-6 w-6 animate-spin" /></div>}
        {!isLoading && error && <div className="m-5"><ErrorState message={error} onRetry={() => void loadDetail()} t={t} /></div>}
        {!isLoading && !error && report && (
          <div className="flex-1 space-y-5 overflow-y-auto p-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="overflow-hidden rounded-xl bg-white ring-1 ring-[#eeeaf5]">
                <img src={report.imageUrl} alt={report.title} className="h-48 w-full object-cover" />
                <p className="p-2 text-xs font-semibold text-[#68627c]">{t.adminReportedPhoto}</p>
              </div>
              {report.resolutionImageUrl ? (
                <div className="overflow-hidden rounded-xl bg-white ring-1 ring-[#eeeaf5]">
                  <img src={report.resolutionImageUrl} alt={t.completedRepair} className="h-48 w-full object-cover" />
                  <p className="p-2 text-xs font-semibold text-emerald-700">{t.afterPhoto}</p>
                </div>
              ) : (
                <div className="flex h-56 items-center justify-center rounded-xl border border-dashed border-[#d9d3e6] text-sm text-[#938da5]">{t.adminNoCompletionPhoto}</div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2"><StatusBadge status={report.status} t={t} /><span className="text-sm text-[#77718a]">{translateIssueType(report.type, t)} · {report.ward}, {report.street}</span></div>
            <p className="text-sm leading-6 text-[#625c75]">{report.description}</p>
            {report.resolutionNote && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm"><p className="font-bold text-emerald-800">{t.adminResolutionNote}</p><p className="mt-1 text-emerald-900">{report.resolutionNote}</p></div>}
            <section className="rounded-xl border border-[#e7e1f5] bg-white p-4">
              <div className="mb-3 flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h3 className="flex items-center gap-2 font-bold"><AlertTriangle className="h-4 w-4 text-[#5b3fd9]" />{t.adminSmarterTriage}</h3>
                  <p className="mt-1 text-xs text-[#827c96]">{t.adminAiRecommendation}</p>
                </div>
                {report.triageOverridden && (
                  <span className="rounded-full bg-violet-50 px-2.5 py-1 text-xs font-bold text-[#5b3fd9] ring-1 ring-violet-100">{t.adminStaffOverride}</span>
                )}
              </div>
              <div className="mb-3 rounded-lg bg-[#f8f6fd] p-3 text-sm">
                <p className="font-semibold">
                  {formatTemplate(t.adminRecommendedSummary, {
                    severity: report.recommendedSeverity ?? report.severity,
                    urgency: translatePriority(report.recommendedUrgency ?? report.priority ?? 'medium', t),
                  })}
                </p>
                {report.triageReason && <p className="mt-1 text-xs leading-5 text-[#68627c]">{report.triageReason}</p>}
              </div>
              <div className="grid gap-3 sm:grid-cols-[1fr_1fr_auto]">
                <label className="text-xs font-bold text-[#68627c]">
                  {t.severity}
                  <select value={severity} onChange={event => setSeverity(Number(event.target.value))} className="mt-1 h-10 w-full rounded-lg border border-[#eeeaf5] bg-white px-3 text-sm">
                    {Array.from({ length: 10 }, (_, index) => index + 1).map(value => <option key={value} value={value}>{value}/10</option>)}
                  </select>
                </label>
                <label className="text-xs font-bold text-[#68627c]">
                  {t.adminUrgency}
                  <select value={urgency} onChange={event => setUrgency(event.target.value as 'high' | 'medium' | 'low')} className="mt-1 h-10 w-full rounded-lg border border-[#eeeaf5] bg-white px-3 text-sm">
                    <option value="high">{t.priorityHigh}</option>
                    <option value="medium">{t.priorityMedium}</option>
                    <option value="low">{t.priorityLow}</option>
                  </select>
                </label>
                <button
                  disabled={isSaving || (severity === report.severity && urgency === (report.priority ?? report.urgency))}
                  onClick={() => void saveTriage()}
                  className="mt-5 h-10 rounded-lg bg-[#5b3fd9] px-4 text-sm font-bold text-white disabled:opacity-50"
                >
                  {isSaving ? t.saving : t.adminOverride}
                </button>
              </div>
            </section>
            <AdminMap report={report} />

            {canAssign && (
              <label className="block rounded-xl border border-[#eeeaf5] bg-white p-4 text-sm">
                <span className="mb-2 flex items-center gap-2 font-bold"><Users className="h-4 w-4 text-[#5b3fd9]" />{t.adminAssignStaff}</span>
                <select value={report.assignedTo ?? ''} onChange={event => void changeAssignment(event.target.value)} className="h-10 w-full rounded-lg border border-[#eeeaf5] bg-white px-3">
                  <option value="">{t.unassigned}</option>
                  {staff.filter(member => member.department === departmentForType(report.type)).map(member => <option key={member.id} value={member.id}>{member.displayName} · {member.department}</option>)}
                </select>
              </label>
            )}

            <section className="rounded-xl border border-[#eeeaf5] bg-white p-4">
              <h3 className="mb-3 font-bold">{t.adminUpdateStatus}</h3>
              <div className="flex flex-col gap-2 sm:flex-row">
                <select value={status} onChange={event => setStatus(event.target.value as Report['status'])} className="h-10 flex-1 rounded-lg border border-[#eeeaf5] bg-white px-3 text-sm">
                  {statuses.map(value => <option key={value} value={value}>{translateStatus(value, t, true)}</option>)}
                </select>
                <button disabled={isSaving || status === report.status && !note.trim()} onClick={() => void saveStatus()} className="rounded-lg bg-[#5b3fd9] px-4 text-sm font-bold text-white disabled:opacity-50">
                  {isSaving ? t.saving : t.adminSaveUpdate}
                </button>
              </div>
              <textarea value={note} onChange={event => setNote(event.target.value)} rows={2} placeholder={t.adminTimelineNotePlaceholder} className="mt-3 w-full rounded-lg border border-[#eeeaf5] p-3 text-sm outline-none focus:border-[#5b3fd9]" />
            </section>

            {report.status !== 'resolved' && (
              <section className="rounded-xl border border-orange-200 bg-orange-50/60 p-4">
                <h3 className="mb-3 flex items-center gap-2 font-bold"><CheckCircle2 className="h-4 w-4 text-[#ff6a3d]" />{t.adminResolveReport}</h3>
                <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-orange-300 bg-white px-3 py-2 text-sm font-semibold">
                  <ImagePlus className="h-4 w-4 text-[#ff6a3d]" />
                  {afterPhoto ? afterPhoto.name : t.adminUploadAfterPhoto}
                  <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={event => setAfterPhoto(event.target.files?.[0] ?? null)} />
                </label>
                <textarea value={afterNote} onChange={event => setAfterNote(event.target.value)} rows={2} placeholder={t.adminDescribeRepairPlaceholder} className="mt-3 w-full rounded-lg border border-orange-200 bg-white p-3 text-sm outline-none focus:border-[#ff6a3d]" />
                <button disabled={isSaving || !afterPhoto || !afterNote.trim()} onClick={() => void submitResolution()} className="mt-3 w-full rounded-lg bg-[#ff6a3d] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">
                  {isSaving ? t.adminUploading : t.adminUploadAndResolve}
                </button>
              </section>
            )}

            <section className="rounded-xl border border-[#eeeaf5] bg-white p-4">
              <h3 className="mb-3 flex items-center gap-2 font-bold"><MessageSquare className="h-4 w-4 text-[#5b3fd9]" />{t.comments} ({report.comments.length})</h3>
              {report.comments.length === 0 ? <p className="text-sm text-[#827c96]">{t.adminNoCommentsYet}</p> : (
                <div className="space-y-3">{report.comments.map(comment => <div key={comment.id} className="border-l-2 border-[#e8e2fa] pl-3"><p className="text-sm font-semibold">{comment.author}</p><p className="text-sm text-[#68627c]">{comment.text}</p></div>)}</div>
              )}
            </section>

            <section className="rounded-xl border border-[#eeeaf5] bg-white p-4">
              <h3 className="mb-3 font-bold">{t.adminStatusTimeline}</h3>
              {detail?.events.length ? (
                <ol className="space-y-4">{detail.events.map(event => <li key={event.id} className="relative border-l border-[#ddd5f1] pl-4"><span className="absolute -left-1 top-1 h-2 w-2 rounded-full bg-[#5b3fd9]" /><p className="text-sm font-semibold">{event.action === 'status_changed' ? `${getActionLabel(event.oldStatus ?? '', t)} → ${getActionLabel(event.newStatus ?? '', t)}` : getActionLabel(event.action, t)}</p>{event.note && <p className="mt-0.5 text-sm text-[#68627c]">{event.note}</p>}<time className="text-xs text-[#938da5]">{new Date(event.createdAt).toLocaleString(locale)}</time></li>)}</ol>
              ) : <p className="text-sm text-[#827c96]">{t.adminNoStaffUpdates}</p>}
            </section>
          </div>
        )}
      </aside>
    </div>
  );
}

function departmentForType(type: string): string {
  return ({ garbage: 'BSWML', streetlight: 'BESCOM', water: 'BWSSB', drainage: 'SWD' } as Record<string, string>)[type] ?? 'GBA';
}

function StatsPage({ t }: { t: TranslationStrings }) {
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const load = useCallback(async () => {
    setIsLoading(true);
    setError('');
    try { setStats(await getAdminStats()); }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : t.pleaseTryAgain); }
    finally { setIsLoading(false); }
  }, [reload, t.pleaseTryAgain]);
  useEffect(() => { void load(); }, [load]);

  const areaData = useMemo(() => Object.entries(stats?.byArea ?? {}).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 8), [stats]);
  const typeData = useMemo(() => Object.entries(stats?.byType ?? {}).map(([name, value]) => ({ name: translateIssueType(name, t), value })), [stats, t]);
  const resolutionData = stats?.averageResolutionHours === null || stats?.averageResolutionHours === undefined
    ? [] : [{ name: t.adminAvgResolution, hours: Number(stats.averageResolutionHours.toFixed(1)) }];

  if (error) return <ErrorState message={error} onRetry={() => setReload(value => value + 1)} t={t} />;
  if (isLoading || !stats) return <div className="grid min-h-64 place-items-center text-[#827c96]"><LoaderCircle className="h-6 w-6 animate-spin" /></div>;

  return (
    <section>
      <div className="mb-6"><h2 className="text-2xl font-extrabold">{t.adminServicePerformance}</h2><p className="mt-1 text-sm text-[#77718a]">{t.adminServicePerformanceSub}</p></div>
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label={t.adminOpenReports} value={stats.openCount} icon={<ClipboardList className="h-5 w-5" />} accent="violet" />
        <StatCard label={t.resolvedReports} value={stats.resolvedCount} icon={<CheckCircle2 className="h-5 w-5" />} accent="green" />
        <StatCard label={t.adminAvgResolution} value={stats.averageResolutionHours === null ? '—' : `${stats.averageResolutionHours.toFixed(1)} ${t.hours}`} icon={<BarChart3 className="h-5 w-5" />} accent="orange" />
        <StatCard label={t.adminOpenOver5Days} value={stats.slaBreaches} icon={<AlertTriangle className="h-5 w-5" />} accent="red" />
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        <ChartCard title={t.adminReportsByArea}>
          {areaData.length ? <ResponsiveContainer width="100%" height={280}><BarChart data={areaData} margin={{ left: -18, right: 12, bottom: 30 }}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="name" angle={-20} textAnchor="end" interval={0} height={55} tick={{ fontSize: 11 }} /><YAxis allowDecimals={false} tick={{ fontSize: 11 }} /><Tooltip /><Bar dataKey="count" fill="#5b3fd9" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer> : <ChartEmpty message={t.adminNoChartData} />}
        </ChartCard>
        <ChartCard title={t.adminReportsByType}>
          {typeData.length ? <ResponsiveContainer width="100%" height={280}><PieChart><Pie data={typeData} dataKey="value" nameKey="name" innerRadius={62} outerRadius={100} paddingAngle={3} label>{typeData.map((item, index) => <Cell key={item.name} fill={chartColors[index % chartColors.length]} />)}</Pie><Tooltip /></PieChart></ResponsiveContainer> : <ChartEmpty message={t.adminNoChartData} />}
        </ChartCard>
        <ChartCard title={t.averageResolutionTime}>
          {resolutionData.length ? <ResponsiveContainer width="100%" height={230}><BarChart data={resolutionData} margin={{ top: 15, right: 20, bottom: 5, left: -8 }}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="name" /><YAxis unit="h" /><Tooltip formatter={value => [`${value} ${t.hours}`, t.adminResolutionTimeLabel]} /><Bar dataKey="hours" fill="#ff6a3d" radius={[7, 7, 0, 0]} barSize={70} /></BarChart></ResponsiveContainer> : <ChartEmpty message={t.adminResolutionEmpty} />}
        </ChartCard>
        <div className="rounded-2xl border border-[#eeeaf5] bg-white p-5 shadow-sm">
          <h3 className="font-bold">{t.adminDeptOverview}</h3>
          <p className="mt-1 text-sm text-[#827c96]">{t.adminDeptOverviewSub}</p>
          <div className="mt-4 space-y-3">{typeData.length ? typeData.sort((a, b) => b.value - a.value).map((item, index) => <div key={item.name} className="flex items-center justify-between rounded-xl bg-[#faf9fc] px-3 py-2.5"><span className="flex items-center gap-2 text-sm font-semibold"><span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: chartColors[index % chartColors.length] }} />{item.name}</span><span className="text-sm font-bold">{item.value}</span></div>) : <ChartEmpty message={t.adminNoChartData} />}</div>
        </div>
      </div>
    </section>
  );
}

function StatCard({ label, value, icon, accent }: { label: string; value: string | number; icon: React.ReactNode; accent: string }) {
  const accentClasses: Record<string, string> = { violet: 'bg-violet-50 text-violet-700', green: 'bg-emerald-50 text-emerald-700', orange: 'bg-orange-50 text-orange-700', red: 'bg-rose-50 text-rose-700' };
  return <div className="rounded-2xl border border-[#eeeaf5] bg-white p-5 shadow-sm"><div className="flex items-center justify-between"><span className="text-sm font-semibold text-[#77718a]">{label}</span><span className={`rounded-xl p-2 ${accentClasses[accent]}`}>{icon}</span></div><p className="mt-3 text-3xl font-extrabold">{value}</p></div>;
}

function ChartCard({ title, children }: { title: string; children: React.ReactNode }) {
  return <div className="rounded-2xl border border-[#eeeaf5] bg-white p-5 shadow-sm"><h3 className="mb-3 font-bold">{title}</h3>{children}</div>;
}

function ChartEmpty({ message }: { message: string }) {
  return <div className="grid h-56 place-items-center text-sm text-[#938da5]">{message}</div>;
}

function StaffPage({ t }: { t: TranslationStrings }) {
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const load = useCallback(async () => {
    setIsLoading(true); setError('');
    try { setStaff(await listStaff()); }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : t.pleaseTryAgain); }
    finally { setIsLoading(false); }
  }, [reload, t.pleaseTryAgain]);
  useEffect(() => { void load(); }, [load]);
  return (
    <section>
      <div className="mb-6"><h2 className="text-2xl font-extrabold">{t.adminStaffDirectory}</h2><p className="mt-1 text-sm text-[#77718a]">{t.adminStaffSub}</p></div>
      {error && <ErrorState message={error} onRetry={() => setReload(value => value + 1)} t={t} />}
      {!error && isLoading && <div className="grid min-h-48 place-items-center text-[#827c96]"><LoaderCircle className="h-6 w-6 animate-spin" /></div>}
      {!error && !isLoading && staff.length === 0 && <div className="rounded-2xl border border-dashed border-[#d9d3e6] bg-white p-12 text-center"><Users className="mx-auto mb-2 h-8 w-8 text-[#b8b2c7]" /><p className="font-bold">{t.adminNoStaffProfiles}</p><p className="mt-1 text-sm text-[#827c96]">{t.adminNoStaffHint}</p></div>}
      {!error && !isLoading && staff.length > 0 && <div className="overflow-hidden rounded-2xl border border-[#eeeaf5] bg-white shadow-sm"><table className="w-full text-left text-sm"><thead className="bg-[#faf9fc] text-xs uppercase tracking-wide text-[#837d94]"><tr><th className="px-5 py-3">{t.adminStaffMember}</th><th className="px-5 py-3">{t.adminDepartment}</th></tr></thead><tbody className="divide-y divide-[#f0edf5]">{staff.map(member => <tr key={member.id}><td className="px-5 py-4"><p className="font-bold">{member.displayName}</p><p className="text-xs text-[#827c96]">{member.email}</p></td><td className="px-5 py-4"><span className="inline-flex items-center gap-2 rounded-full bg-violet-50 px-3 py-1.5 font-semibold text-violet-800"><Building2 className="h-3.5 w-3.5" />{member.department}</span></td></tr>)}</tbody></table></div>}
    </section>
  );
}
