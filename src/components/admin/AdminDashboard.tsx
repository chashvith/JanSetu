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
} from '../../utils/api';
import { BRAND } from '../../brand';
import { AdminMap } from './AdminMap';

interface AdminDashboardProps {
  authUser: AuthUser;
  onSignOut: () => Promise<void>;
}

type AdminPage = 'queue' | 'stats' | 'staff';

const chartColors = ['#5b3fd9', '#ff6a3d', '#2b8bd9', '#12a37f', '#f5b301'];
const statuses = ['pending', 'acknowledged', 'in_progress', 'resolved'] as const;

function getStatusLabel(status: string): string {
  return status.replace('_', ' ').replace(/\b\w/g, letter => letter.toUpperCase());
}

function StatusBadge({ status }: { status: Report['status'] }) {
  const styles: Record<Report['status'], string> = {
    pending: 'bg-rose-50 text-rose-700 ring-rose-200',
    acknowledged: 'bg-sky-50 text-sky-700 ring-sky-200',
    in_progress: 'bg-amber-50 text-amber-800 ring-amber-200',
    resolved: 'bg-emerald-50 text-emerald-700 ring-emerald-200',
  };
  return (
    <span className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ring-1 ring-inset ${styles[status]}`}>
      {getStatusLabel(status)}
    </span>
  );
}

function ErrorState({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <div className="rounded-2xl border border-rose-200 bg-rose-50 p-5 text-sm text-rose-800" role="alert">
      <p className="font-semibold">We couldn’t load this view.</p>
      <p className="mt-1">{message}</p>
      <button onClick={onRetry} className="mt-3 rounded-lg bg-white px-3 py-1.5 font-semibold ring-1 ring-rose-200">
        Try again
      </button>
    </div>
  );
}

export function AdminDashboard({ authUser, onSignOut }: AdminDashboardProps) {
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
            <p className="text-xs text-white/55">Civic operations</p>
          </div>
        </Link>
        <p className="px-3 pb-2 text-[10px] font-bold uppercase tracking-[.18em] text-white/40">Workspace</p>
        <nav className="space-y-1">
          <NavLink to="/admin" end className={navClass}>
            <ClipboardList className="h-4 w-4" /> Report queue
          </NavLink>
          <NavLink to="/admin/stats" className={navClass}>
            <BarChart3 className="h-4 w-4" /> Insights
          </NavLink>
          {authUser.role === 'admin' && (
            <NavLink to="/admin/staff" className={navClass}>
              <Users className="h-4 w-4" /> Staff & assignment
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
            <LogOut className="h-4 w-4" /> Sign out
          </button>
        </div>
      </aside>

      <main className="min-h-screen lg:ml-64">
        <header className="flex min-h-[76px] items-center justify-between border-b border-[#e9e6f0] bg-white px-5 sm:px-8">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[.15em] text-[#827c96]">Operations / {BRAND.name}</p>
            <h1 className="mt-0.5 text-xl font-extrabold">{page === 'queue' ? 'Report queue' : page === 'stats' ? 'Service insights' : 'Staff directory'}</h1>
          </div>
          <div className="flex items-center gap-3">
            <span className="hidden text-sm font-medium text-[#68627c] sm:block">
              {authUser.department ?? 'All departments'}
            </span>
            <Link to="/" className="rounded-xl border border-[#e9e6f0] px-3 py-2 text-sm font-semibold hover:bg-[#f7f6fb]">
              Citizen app
            </Link>
          </div>
        </header>

        <div className="p-4 sm:p-8">
          {page === 'queue' && (
            <QueuePage onSelectReport={setSelectedReportId} />
          )}
          {page === 'stats' && <StatsPage />}
          {page === 'staff' && authUser.role === 'admin' && <StaffPage />}
        </div>
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-20 flex border-t border-[#e9e6f0] bg-white p-2 lg:hidden">
        <NavLink to="/admin" end className={navClass}>
          <ClipboardList className="h-4 w-4" /><span className="sr-only">Queue</span>
        </NavLink>
        <NavLink to="/admin/stats" className={navClass}>
          <BarChart3 className="h-4 w-4" /><span className="sr-only">Insights</span>
        </NavLink>
        {authUser.role === 'admin' && (
          <NavLink to="/admin/staff" className={navClass}>
            <Users className="h-4 w-4" /><span className="sr-only">Staff</span>
          </NavLink>
        )}
        <button onClick={() => navigate('/')} className="ml-auto rounded-xl px-3 text-xs font-semibold text-[#6b6785]">
          Exit
        </button>
      </nav>

      {selectedReportId && (
        <ReportDrawer
          reportId={selectedReportId}
          canAssign={authUser.role === 'admin'}
          onClose={() => setSelectedReportId(null)}
        />
      )}
    </div>
  );
}

function QueuePage({ onSelectReport }: { onSelectReport: (reportId: string) => void }) {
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
      setError(requestError instanceof Error ? requestError.message : 'Please try again.');
    } finally {
      setIsLoading(false);
    }
  }, [status, type, area, priority, search, sort, page, reloadId]);

  useEffect(() => { void loadReports(); }, [loadReports]);
  useEffect(() => { setPage(1); }, [status, type, area, priority, search, sort]);

  return (
    <section>
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h2 className="text-2xl font-extrabold">Incoming reports</h2>
          <p className="mt-1 text-sm text-[#77718a]">Review, prioritize, and keep residents informed.</p>
        </div>
        <div className="rounded-xl bg-white px-4 py-2 text-sm font-semibold shadow-sm ring-1 ring-[#eeeaf5]">
          {total} {total === 1 ? 'report' : 'reports'}
        </div>
      </div>

      <div className="mb-4 grid gap-2 rounded-2xl border border-[#eeeaf5] bg-white p-3 shadow-sm sm:grid-cols-2 lg:grid-cols-6">
        <label className="relative sm:col-span-2">
          <Search className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#928ca4]" />
          <input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search reports..." className="h-10 w-full rounded-xl border border-[#eeeaf5] pl-9 pr-3 text-sm outline-none focus:border-[#5b3fd9]" />
        </label>
        <select value={status} onChange={event => setStatus(event.target.value)} className="h-10 rounded-xl border border-[#eeeaf5] bg-white px-3 text-sm">
          <option value="">All statuses</option>
          {statuses.map(value => <option key={value} value={value}>{getStatusLabel(value)}</option>)}
        </select>
        <select value={type} onChange={event => setType(event.target.value)} className="h-10 rounded-xl border border-[#eeeaf5] bg-white px-3 text-sm">
          <option value="">All types</option>
          {['road', 'garbage', 'streetlight', 'water', 'drainage', 'other'].map(value => <option key={value} value={value}>{getStatusLabel(value)}</option>)}
        </select>
        <input value={area} onChange={event => setArea(event.target.value)} placeholder="Area" className="h-10 rounded-xl border border-[#eeeaf5] px-3 text-sm outline-none focus:border-[#5b3fd9]" />
        <div className="flex gap-2">
          <select value={priority} onChange={event => setPriority(event.target.value)} className="h-10 min-w-0 flex-1 rounded-xl border border-[#eeeaf5] bg-white px-2 text-sm">
            <option value="">Priority</option>
            {['high', 'medium', 'low'].map(value => <option key={value} value={value}>{getStatusLabel(value)}</option>)}
          </select>
          <button onClick={() => setSort(current => current === 'newest' ? 'upvotes' : 'newest')} className="inline-flex h-10 items-center gap-1 rounded-xl border border-[#eeeaf5] px-2 text-xs font-semibold text-[#5b3fd9]" title="Toggle sorting">
            <ArrowDownUp className="h-4 w-4" /> {sort === 'newest' ? 'Latest' : 'Votes'}
          </button>
        </div>
      </div>

      {error && <ErrorState message={error} onRetry={() => setReloadId(value => value + 1)} />}
      {!error && (
        <div className="overflow-hidden rounded-2xl border border-[#eeeaf5] bg-white shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full min-w-[780px] text-left text-sm">
              <thead className="bg-[#faf9fc] text-xs uppercase tracking-wide text-[#837d94]">
                <tr>
                  <th className="px-5 py-3">Report</th><th className="px-4 py-3">Area</th>
                  <th className="px-4 py-3">Priority</th><th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3">Upvotes</th><th className="px-4 py-3">Reported</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f0edf5]">
                {isLoading ? (
                  <tr><td colSpan={6} className="px-5 py-16 text-center text-[#827c96]"><LoaderCircle className="mx-auto mb-2 h-5 w-5 animate-spin" />Loading reports…</td></tr>
                ) : reports.map(report => (
                  <tr key={report.id} onClick={() => onSelectReport(report.id)} className="cursor-pointer hover:bg-[#fbfaff]">
                    <td className="px-5 py-4">
                      <div className="flex items-center gap-3">
                        <img src={report.imageUrl} alt="" className="h-11 w-11 rounded-xl object-cover" />
                        <div className="min-w-0">
                          <p className="max-w-[360px] truncate font-bold">{report.title}</p>
                          <p className="mt-0.5 text-xs capitalize text-[#827c96]">{report.type} · #{report.id.slice(-6)}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-4 text-[#68627c]"><span className="flex items-center gap-1"><MapPin className="h-3.5 w-3.5" />{report.ward}</span></td>
                    <td className="px-4 py-4"><span className="flex items-center gap-2 capitalize text-[#68627c]"><span className={`h-2.5 w-2.5 rounded-full ${report.priority === 'high' ? 'bg-rose-500' : report.priority === 'medium' ? 'bg-amber-400' : 'bg-emerald-500'}`} />{report.priority ?? '—'}</span></td>
                    <td className="px-4 py-4"><StatusBadge status={report.status} /></td>
                    <td className="px-4 py-4 font-semibold">{report.upvotes}</td>
                    <td className="px-4 py-4 text-xs text-[#827c96]">{report.timestamp.toLocaleDateString()}</td>
                  </tr>
                ))}
                {!isLoading && reports.length === 0 && (
                  <tr><td colSpan={6} className="px-5 py-16 text-center"><ClipboardList className="mx-auto mb-2 h-8 w-8 text-[#b8b2c7]" /><p className="font-semibold">No reports found</p><p className="mt-1 text-sm text-[#827c96]">Try changing or clearing the filters.</p></td></tr>
                )}
              </tbody>
            </table>
          </div>
          <div className="flex items-center justify-between border-t border-[#f0edf5] px-5 py-3 text-sm">
            <span className="text-[#827c96]">Page {page} of {Math.max(1, Math.ceil(total / pageSize))}</span>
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
}: {
  reportId: string;
  canAssign: boolean;
  onClose: () => void;
}) {
  const [detail, setDetail] = useState<AdminReportDetail | null>(null);
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [status, setStatus] = useState<Report['status']>('pending');
  const [note, setNote] = useState('');
  const [afterNote, setAfterNote] = useState('');
  const [afterPhoto, setAfterPhoto] = useState<File | null>(null);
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
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : 'Please try again.');
    } finally {
      setIsLoading(false);
    }
  }, [reportId]);

  useEffect(() => { void loadDetail(); }, [loadDetail]);
  useEffect(() => {
    if (!canAssign) return;
    listStaff().then(setStaff).catch(error => {
      toast.error('Could not load the staff list.', { description: error instanceof Error ? error.message : 'Please try again.' });
    });
  }, [canAssign]);

  const saveStatus = async () => {
    setIsSaving(true);
    try {
      await updateAdminReportStatus(reportId, status, note.trim() || undefined);
      toast.success('Report status updated.');
      setNote('');
      await loadDetail();
    } catch (requestError) {
      toast.error('Could not update report status.', { description: requestError instanceof Error ? requestError.message : 'Please try again.' });
    } finally {
      setIsSaving(false);
    }
  };

  const submitResolution = async () => {
    if (!afterPhoto || !afterNote.trim()) return;
    setIsSaving(true);
    try {
      await resolveAdminReport(reportId, afterPhoto, afterNote.trim());
      toast.success('Report marked resolved.');
      setAfterPhoto(null);
      setAfterNote('');
      await loadDetail();
    } catch (requestError) {
      toast.error('Could not resolve report.', { description: requestError instanceof Error ? requestError.message : 'Please try again.' });
    } finally {
      setIsSaving(false);
    }
  };

  const changeAssignment = async (assignedTo: string) => {
    try {
      await assignAdminReport(reportId, assignedTo || null);
      toast.success(assignedTo ? 'Report assigned.' : 'Report unassigned.');
      await loadDetail();
    } catch (requestError) {
      toast.error('Could not change assignment.', { description: requestError instanceof Error ? requestError.message : 'Please try again.' });
    }
  };

  const report = detail?.report;

  return (
    <div className="fixed inset-0 z-40 flex justify-end bg-[#1a1430]/35" onMouseDown={event => { if (event.target === event.currentTarget) onClose(); }}>
      <aside className="flex h-full w-full max-w-2xl flex-col bg-[#fbfaff] shadow-2xl">
        <header className="flex items-center justify-between border-b border-[#e9e6f0] bg-white px-5 py-4">
          <div><p className="text-xs font-semibold uppercase tracking-wide text-[#827c96]">Report detail</p><h2 className="mt-0.5 max-w-[500px] truncate font-extrabold">{report?.title ?? 'Loading report'}</h2></div>
          <button onClick={onClose} className="rounded-lg p-2 hover:bg-[#f3f1fa]" aria-label="Close details"><X className="h-5 w-5" /></button>
        </header>
        {isLoading && <div className="grid flex-1 place-items-center text-[#827c96]"><LoaderCircle className="h-6 w-6 animate-spin" /></div>}
        {!isLoading && error && <div className="m-5"><ErrorState message={error} onRetry={() => void loadDetail()} /></div>}
        {!isLoading && !error && report && (
          <div className="flex-1 space-y-5 overflow-y-auto p-5">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="overflow-hidden rounded-xl bg-white ring-1 ring-[#eeeaf5]">
                <img src={report.imageUrl} alt={report.title} className="h-48 w-full object-cover" />
                <p className="p-2 text-xs font-semibold text-[#68627c]">Reported photo</p>
              </div>
              {report.resolutionImageUrl ? (
                <div className="overflow-hidden rounded-xl bg-white ring-1 ring-[#eeeaf5]">
                  <img src={report.resolutionImageUrl} alt="Completed work" className="h-48 w-full object-cover" />
                  <p className="p-2 text-xs font-semibold text-emerald-700">After photo</p>
                </div>
              ) : (
                <div className="flex h-56 items-center justify-center rounded-xl border border-dashed border-[#d9d3e6] text-sm text-[#938da5]">No completion photo yet</div>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2"><StatusBadge status={report.status} /><span className="text-sm text-[#77718a]">{report.type} · {report.ward}, {report.street}</span></div>
            <p className="text-sm leading-6 text-[#625c75]">{report.description}</p>
            {report.resolutionNote && <div className="rounded-xl border border-emerald-200 bg-emerald-50 p-3 text-sm"><p className="font-bold text-emerald-800">Resolution note</p><p className="mt-1 text-emerald-900">{report.resolutionNote}</p></div>}
            <AdminMap report={report} />

            {canAssign && (
              <label className="block rounded-xl border border-[#eeeaf5] bg-white p-4 text-sm">
                <span className="mb-2 flex items-center gap-2 font-bold"><Users className="h-4 w-4 text-[#5b3fd9]" />Assign staff</span>
                <select value={report.assignedTo ?? ''} onChange={event => void changeAssignment(event.target.value)} className="h-10 w-full rounded-lg border border-[#eeeaf5] bg-white px-3">
                  <option value="">Unassigned</option>
                  {staff.filter(member => member.department === departmentForType(report.type)).map(member => <option key={member.id} value={member.id}>{member.displayName} · {member.department}</option>)}
                </select>
              </label>
            )}

            <section className="rounded-xl border border-[#eeeaf5] bg-white p-4">
              <h3 className="mb-3 font-bold">Update status</h3>
              <div className="flex flex-col gap-2 sm:flex-row">
                <select value={status} onChange={event => setStatus(event.target.value as Report['status'])} className="h-10 flex-1 rounded-lg border border-[#eeeaf5] bg-white px-3 text-sm">
                  {statuses.map(value => <option key={value} value={value}>{getStatusLabel(value)}</option>)}
                </select>
                <button disabled={isSaving || status === report.status && !note.trim()} onClick={() => void saveStatus()} className="rounded-lg bg-[#5b3fd9] px-4 text-sm font-bold text-white disabled:opacity-50">
                  {isSaving ? 'Saving…' : 'Save update'}
                </button>
              </div>
              <textarea value={note} onChange={event => setNote(event.target.value)} rows={2} placeholder="Add a note for the status timeline…" className="mt-3 w-full rounded-lg border border-[#eeeaf5] p-3 text-sm outline-none focus:border-[#5b3fd9]" />
            </section>

            {report.status !== 'resolved' && (
              <section className="rounded-xl border border-orange-200 bg-orange-50/60 p-4">
                <h3 className="mb-3 flex items-center gap-2 font-bold"><CheckCircle2 className="h-4 w-4 text-[#ff6a3d]" />Resolve report</h3>
                <label className="flex cursor-pointer items-center gap-2 rounded-lg border border-dashed border-orange-300 bg-white px-3 py-2 text-sm font-semibold">
                  <ImagePlus className="h-4 w-4 text-[#ff6a3d]" />
                  {afterPhoto ? afterPhoto.name : 'Upload after photo'}
                  <input type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" onChange={event => setAfterPhoto(event.target.files?.[0] ?? null)} />
                </label>
                <textarea value={afterNote} onChange={event => setAfterNote(event.target.value)} rows={2} placeholder="Describe the completed repair…" className="mt-3 w-full rounded-lg border border-orange-200 bg-white p-3 text-sm outline-none focus:border-[#ff6a3d]" />
                <button disabled={isSaving || !afterPhoto || !afterNote.trim()} onClick={() => void submitResolution()} className="mt-3 w-full rounded-lg bg-[#ff6a3d] px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">
                  {isSaving ? 'Uploading…' : 'Upload photo & mark resolved'}
                </button>
              </section>
            )}

            <section className="rounded-xl border border-[#eeeaf5] bg-white p-4">
              <h3 className="mb-3 flex items-center gap-2 font-bold"><MessageSquare className="h-4 w-4 text-[#5b3fd9]" />Comments ({report.comments.length})</h3>
              {report.comments.length === 0 ? <p className="text-sm text-[#827c96]">No comments yet.</p> : (
                <div className="space-y-3">{report.comments.map(comment => <div key={comment.id} className="border-l-2 border-[#e8e2fa] pl-3"><p className="text-sm font-semibold">{comment.author}</p><p className="text-sm text-[#68627c]">{comment.text}</p></div>)}</div>
              )}
            </section>

            <section className="rounded-xl border border-[#eeeaf5] bg-white p-4">
              <h3 className="mb-3 font-bold">Status timeline</h3>
              {detail?.events.length ? (
                <ol className="space-y-4">{detail.events.map(event => <li key={event.id} className="relative border-l border-[#ddd5f1] pl-4"><span className="absolute -left-1 top-1 h-2 w-2 rounded-full bg-[#5b3fd9]" /><p className="text-sm font-semibold">{event.action === 'status_changed' ? `${getStatusLabel(event.oldStatus ?? '')} → ${getStatusLabel(event.newStatus ?? '')}` : getStatusLabel(event.action)}</p>{event.note && <p className="mt-0.5 text-sm text-[#68627c]">{event.note}</p>}<time className="text-xs text-[#938da5]">{new Date(event.createdAt).toLocaleString()}</time></li>)}</ol>
              ) : <p className="text-sm text-[#827c96]">No staff updates yet.</p>}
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

function StatsPage() {
  const [stats, setStats] = useState<AdminStats | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const load = useCallback(async () => {
    setIsLoading(true);
    setError('');
    try { setStats(await getAdminStats()); }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : 'Please try again.'); }
    finally { setIsLoading(false); }
  }, [reload]);
  useEffect(() => { void load(); }, [load]);

  const areaData = useMemo(() => Object.entries(stats?.byArea ?? {}).map(([name, count]) => ({ name, count })).sort((a, b) => b.count - a.count).slice(0, 8), [stats]);
  const typeData = useMemo(() => Object.entries(stats?.byType ?? {}).map(([name, value]) => ({ name: getStatusLabel(name), value })), [stats]);
  const resolutionData = stats?.averageResolutionHours === null || stats?.averageResolutionHours === undefined
    ? [] : [{ name: 'Average resolution', hours: Number(stats.averageResolutionHours.toFixed(1)) }];

  if (error) return <ErrorState message={error} onRetry={() => setReload(value => value + 1)} />;
  if (isLoading || !stats) return <div className="grid min-h-64 place-items-center text-[#827c96]"><LoaderCircle className="h-6 w-6 animate-spin" /></div>;

  return (
    <section>
      <div className="mb-6"><h2 className="text-2xl font-extrabold">Service performance</h2><p className="mt-1 text-sm text-[#77718a]">A live view of reports and resolution times.</p></div>
      <div className="mb-6 grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard label="Open reports" value={stats.openCount} icon={<ClipboardList className="h-5 w-5" />} accent="violet" />
        <StatCard label="Resolved reports" value={stats.resolvedCount} icon={<CheckCircle2 className="h-5 w-5" />} accent="green" />
        <StatCard label="Avg. resolution" value={stats.averageResolutionHours === null ? '—' : `${stats.averageResolutionHours.toFixed(1)}h`} icon={<BarChart3 className="h-5 w-5" />} accent="orange" />
        <StatCard label="SLA breaches · 5 days" value={stats.slaBreaches} icon={<AlertTriangle className="h-5 w-5" />} accent="red" />
      </div>
      <div className="grid gap-5 xl:grid-cols-2">
        <ChartCard title="Reports by area">
          {areaData.length ? <ResponsiveContainer width="100%" height={280}><BarChart data={areaData} margin={{ left: -18, right: 12, bottom: 30 }}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="name" angle={-20} textAnchor="end" interval={0} height={55} tick={{ fontSize: 11 }} /><YAxis allowDecimals={false} tick={{ fontSize: 11 }} /><Tooltip /><Bar dataKey="count" fill="#5b3fd9" radius={[6, 6, 0, 0]} /></BarChart></ResponsiveContainer> : <ChartEmpty />}
        </ChartCard>
        <ChartCard title="Reports by issue type">
          {typeData.length ? <ResponsiveContainer width="100%" height={280}><PieChart><Pie data={typeData} dataKey="value" nameKey="name" innerRadius={62} outerRadius={100} paddingAngle={3} label>{typeData.map((item, index) => <Cell key={item.name} fill={chartColors[index % chartColors.length]} />)}</Pie><Tooltip /></PieChart></ResponsiveContainer> : <ChartEmpty />}
        </ChartCard>
        <ChartCard title="Average resolution time">
          {resolutionData.length ? <ResponsiveContainer width="100%" height={230}><BarChart data={resolutionData} margin={{ top: 15, right: 20, bottom: 5, left: -8 }}><CartesianGrid strokeDasharray="3 3" vertical={false} /><XAxis dataKey="name" /><YAxis unit="h" /><Tooltip formatter={value => [`${value} hours`, 'Resolution time']} /><Bar dataKey="hours" fill="#ff6a3d" radius={[7, 7, 0, 0]} barSize={70} /></BarChart></ResponsiveContainer> : <ChartEmpty message="Resolution data will appear when reports are resolved." />}
        </ChartCard>
        <div className="rounded-2xl border border-[#eeeaf5] bg-white p-5 shadow-sm">
          <h3 className="font-bold">Department overview</h3>
          <p className="mt-1 text-sm text-[#827c96]">Most frequent issue categories in your queue.</p>
          <div className="mt-4 space-y-3">{typeData.length ? typeData.sort((a, b) => b.value - a.value).map((item, index) => <div key={item.name} className="flex items-center justify-between rounded-xl bg-[#faf9fc] px-3 py-2.5"><span className="flex items-center gap-2 text-sm font-semibold"><span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: chartColors[index % chartColors.length] }} />{item.name}</span><span className="text-sm font-bold">{item.value}</span></div>) : <ChartEmpty />}</div>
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

function ChartEmpty({ message = 'No data to display yet.' }: { message?: string }) {
  return <div className="grid h-56 place-items-center text-sm text-[#938da5]">{message}</div>;
}

function StaffPage() {
  const [staff, setStaff] = useState<StaffMember[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const load = useCallback(async () => {
    setIsLoading(true); setError('');
    try { setStaff(await listStaff()); }
    catch (requestError) { setError(requestError instanceof Error ? requestError.message : 'Please try again.'); }
    finally { setIsLoading(false); }
  }, [reload]);
  useEffect(() => { void load(); }, [load]);
  return (
    <section>
      <div className="mb-6"><h2 className="text-2xl font-extrabold">Staff directory</h2><p className="mt-1 text-sm text-[#77718a]">Assign incoming reports to the right department.</p></div>
      {error && <ErrorState message={error} onRetry={() => setReload(value => value + 1)} />}
      {!error && isLoading && <div className="grid min-h-48 place-items-center text-[#827c96]"><LoaderCircle className="h-6 w-6 animate-spin" /></div>}
      {!error && !isLoading && staff.length === 0 && <div className="rounded-2xl border border-dashed border-[#d9d3e6] bg-white p-12 text-center"><Users className="mx-auto mb-2 h-8 w-8 text-[#b8b2c7]" /><p className="font-bold">No staff profiles yet</p><p className="mt-1 text-sm text-[#827c96]">Promote an account and choose its department in the profiles table.</p></div>}
      {!error && !isLoading && staff.length > 0 && <div className="overflow-hidden rounded-2xl border border-[#eeeaf5] bg-white shadow-sm"><table className="w-full text-left text-sm"><thead className="bg-[#faf9fc] text-xs uppercase tracking-wide text-[#837d94]"><tr><th className="px-5 py-3">Staff member</th><th className="px-5 py-3">Department</th></tr></thead><tbody className="divide-y divide-[#f0edf5]">{staff.map(member => <tr key={member.id}><td className="px-5 py-4"><p className="font-bold">{member.displayName}</p><p className="text-xs text-[#827c96]">{member.email}</p></td><td className="px-5 py-4"><span className="inline-flex items-center gap-2 rounded-full bg-violet-50 px-3 py-1.5 font-semibold text-violet-800"><Building2 className="h-3.5 w-3.5" />{member.department}</span></td></tr>)}</tbody></table></div>}
    </section>
  );
}
