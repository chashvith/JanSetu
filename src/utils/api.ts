import type { Comment, Report } from '../App';
import type { Language } from '../components/translations';

type ApiComment = Omit<Comment, 'timestamp'> & { timestamp: string };
type ApiReport = Omit<Report, 'timestamp' | 'comments'> & {
  timestamp: string;
  comments: ApiComment[];
};

export interface AuthUser {
  id: string;
  displayName: string;
  email: string;
  role: 'citizen' | 'staff' | 'admin';
  department: 'GBA' | 'BSWML' | 'BESCOM' | 'BWSSB' | 'SWD' | null;
}

interface AuthResponse {
  accessToken: string;
  refreshToken?: string;
  user: AuthUser;
}

export interface VerificationNotice {
  email: string;
  message: string;
}

export type RegistrationResult =
  | { kind: 'authenticated'; user: AuthUser }
  | { kind: 'verification'; notice: VerificationNotice };

export interface UserPreferences {
  district: string;
  area: string;
  coordinates: { lat: number; lng: number };
  language: Language;
  isOnline: boolean;
}

export interface AdminReportPage {
  items: Report[];
  page: number;
  pageSize: number;
  total: number;
}

export interface AdminReportEvent {
  id: string;
  reportId: string;
  actorId: string;
  action: string;
  oldStatus: string | null;
  newStatus: string | null;
  note: string | null;
  createdAt: string;
}

export interface AdminReportDetail {
  report: Report;
  events: AdminReportEvent[];
}

export interface AdminStats {
  openCount: number;
  resolvedCount: number;
  averageResolutionHours: number | null;
  byArea: Record<string, number>;
  byType: Record<string, number>;
  slaBreaches: number;
}

export interface StaffMember {
  id: string;
  displayName: string;
  email: string;
  department: 'GBA' | 'BSWML' | 'BESCOM' | 'BWSSB' | 'SWD';
}

export interface ImageDuplicateCandidate {
  reportId: string;
  title: string;
  imageUrl: string;
  ward: string;
  status: Report['status'];
  distanceMeters: number;
  similarityScore: number;
  matchMethod: 'ai_embedding' | 'perceptual_hash';
}

export interface ImageDuplicateCheckResult {
  candidates: ImageDuplicateCandidate[];
  aiModelAvailable: boolean;
  aiModelNotice: string | null;
  photoWarnings: Array<'blurry' | 'possibly_irrelevant'>;
  photoRelevanceAvailable: boolean;
}

export interface ReportMediaUploadResult {
  url: string;
  imageEmbeddingIndexed: boolean;
  imageEmbeddingMessage: string | null;
}

export interface ReportUpdateInput {
  title: string;
  description: string;
  type: string;
  severity: number;
  ward: string;
  street: string;
  coordinates: { lat: number; lng: number };
}

const SESSION_TOKEN_KEY = 'jansetu-session-token';
const SESSION_REFRESH_TOKEN_KEY = 'jansetu-refresh-token';
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');

function apiUrl(path: string): string {
  return `${API_BASE_URL}${path}`;
}

async function getErrorMessage(response: Response, fallback: string): Promise<string> {
  const body = await response.text();
  if (!body.trim()) return `${fallback} (${response.status})`;

  try {
    const parsed: unknown = JSON.parse(body);
    if (
      typeof parsed === 'object' &&
      parsed !== null &&
      'detail' in parsed &&
      typeof parsed.detail === 'string'
    ) {
      return parsed.detail;
    }
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
  }

  return body.trim().slice(0, 500);
}

function saveAuthSession(response: AuthResponse): void {
  localStorage.setItem(SESSION_TOKEN_KEY, response.accessToken);
  if (response.refreshToken) {
    localStorage.setItem(SESSION_REFRESH_TOKEN_KEY, response.refreshToken);
  }
}

async function refreshSession(): Promise<boolean> {
  const refreshToken = localStorage.getItem(SESSION_REFRESH_TOKEN_KEY);
  if (!refreshToken) return false;
  const response = await fetch(apiUrl('/auth/refresh'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ refreshToken }),
  });
  if (!response.ok) return false;
  const session = await response.json() as AuthResponse;
  if (typeof session.accessToken !== 'string' || !session.accessToken) {
    throw new Error('Supabase Auth returned an invalid refresh response');
  }
  saveAuthSession(session);
  return true;
}

async function request<T>(
  path: string,
  init?: RequestInit,
  allowRefresh = true,
): Promise<T> {
  const token = localStorage.getItem(SESSION_TOKEN_KEY);
  const response = await fetch(apiUrl(path), {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init?.headers,
    },
  });

  if (
    response.status === 401 &&
    allowRefresh &&
    token &&
    !['/auth/login', '/auth/register', '/auth/refresh'].includes(path)
  ) {
    if (await refreshSession()) {
      return request<T>(path, init, false);
    }
  }

  if (!response.ok) {
    if (response.status === 401 && !['/auth/login', '/auth/register'].includes(path)) {
      localStorage.removeItem(SESSION_TOKEN_KEY);
      localStorage.removeItem(SESSION_REFRESH_TOKEN_KEY);
      window.dispatchEvent(new Event('jansetu:session-expired'));
    }
    const detail = await getErrorMessage(response, 'Request failed');
    throw new Error(detail);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return response.json() as Promise<T>;
}

async function authenticate(body: object): Promise<AuthUser> {
  const response = await request<AuthResponse>('/auth/login', {
    method: 'POST',
    body: JSON.stringify(body),
  });
  saveAuthSession(response);
  return response.user;
}

export async function registerUser(
  input: { displayName: string; email: string; password: string },
): Promise<RegistrationResult> {
  const response = await request<AuthResponse | VerificationNotice>('/auth/register', {
    method: 'POST',
    body: JSON.stringify(input),
  });
  if ('accessToken' in response) {
    saveAuthSession(response);
    return { kind: 'authenticated', user: response.user };
  }
  return { kind: 'verification', notice: response };
}

export async function loginUser(input: { email: string; password: string }): Promise<AuthUser> {
  return authenticate(input);
}

export async function verifyEmail(token: string): Promise<AuthUser> {
  const response = await request<AuthResponse>('/auth/verify-email', {
    method: 'POST',
    body: JSON.stringify({ token }),
  });
  saveAuthSession(response);
  return response.user;
}

export async function resendVerificationEmail(email: string): Promise<VerificationNotice> {
  return request<VerificationNotice>('/auth/resend-verification', {
    method: 'POST',
    body: JSON.stringify({ email }),
  });
}

export async function getCurrentUser(): Promise<AuthUser | null> {
  if (!localStorage.getItem(SESSION_TOKEN_KEY)) {
    return null;
  }
  return request<AuthUser>('/auth/me');
}

export function acceptSupabaseAccessToken(token: string, refreshToken?: string): void {
  localStorage.setItem(SESSION_TOKEN_KEY, token);
  if (refreshToken) localStorage.setItem(SESSION_REFRESH_TOKEN_KEY, refreshToken);
}

export async function getUserPreferences(): Promise<UserPreferences | null> {
  return request<UserPreferences | null>('/auth/preferences');
}

export async function saveUserPreferences(
  preferences: UserPreferences,
): Promise<UserPreferences> {
  return request<UserPreferences>('/auth/preferences', {
    method: 'POST',
    body: JSON.stringify(preferences),
  });
}

export async function logoutUser(): Promise<void> {
  try {
    await request<void>('/auth/logout', { method: 'POST' });
  } finally {
    localStorage.removeItem(SESSION_TOKEN_KEY);
    localStorage.removeItem(SESSION_REFRESH_TOKEN_KEY);
  }
}

function deserializeReport(report: ApiReport): Report {
  return {
    ...report,
    timestamp: new Date(report.timestamp),
    comments: report.comments.map(comment => ({
      ...comment,
      timestamp: new Date(comment.timestamp),
    })),
  };
}

export async function listReports(): Promise<Report[]> {
  const reports = await request<ApiReport[]>('/reports');
  return reports.map(deserializeReport);
}

export async function createReport(
  report: Omit<Report, 'id' | 'timestamp' | 'upvotes' | 'comments' | 'distance' | 'hasUserUpvoted'>,
): Promise<Report> {
  const created = await request<ApiReport>('/reports', {
    method: 'POST',
    body: JSON.stringify(report),
  });
  return deserializeReport(created);
}

export async function updateMyReport(
  reportId: string,
  update: ReportUpdateInput,
): Promise<Report> {
  const updated = await request<ApiReport>(
    `/reports/${encodeURIComponent(reportId)}`,
    {
      method: 'PATCH',
      body: JSON.stringify(update),
    },
  );
  return deserializeReport(updated);
}

export async function deleteMyReport(reportId: string): Promise<void> {
  return request<void>(`/reports/${encodeURIComponent(reportId)}`, {
    method: 'DELETE',
  });
}

export async function uploadReportMedia(file: File): Promise<ReportMediaUploadResult> {
  const formData = new FormData();
  formData.append('file', file);
  const token = localStorage.getItem(SESSION_TOKEN_KEY);

  const response = await fetch(apiUrl('/media'), {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: formData,
  });
  if (!response.ok) {
    const detail = await getErrorMessage(response, 'Upload failed');
    throw new Error(detail);
  }

  return response.json() as Promise<ReportMediaUploadResult>;
}

export async function findImageDuplicateCandidates(
  file: File,
  issueType: string,
  coordinates: { lat: number; lng: number },
  signal?: AbortSignal,
): Promise<ImageDuplicateCheckResult> {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('type', issueType);
  formData.append('latitude', String(coordinates.lat));
  formData.append('longitude', String(coordinates.lng));

  const token = localStorage.getItem(SESSION_TOKEN_KEY);
  const response = await fetch(apiUrl('/reports/image-duplicates'), {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: formData,
    signal,
  });
  if (!response.ok) {
    const detail = await getErrorMessage(response, 'Image matching failed');
    throw new Error(detail);
  }

  return response.json() as Promise<ImageDuplicateCheckResult>;
}

export async function toggleReportUpvote(reportId: string): Promise<Report> {
  const updated = await request<ApiReport>(`/reports/${encodeURIComponent(reportId)}/upvote`, {
    method: 'PATCH',
  });
  return deserializeReport(updated);
}

export async function addReportComment(reportId: string, text: string): Promise<Report> {
  const updated = await request<ApiReport>(`/reports/${encodeURIComponent(reportId)}/comments`, {
    method: 'POST',
    body: JSON.stringify({ text }),
  });
  return deserializeReport(updated);
}

export async function listAdminReports(filters: {
  status?: string;
  type?: string;
  area?: string;
  priority?: string;
  search?: string;
  sort?: 'newest' | 'upvotes';
  page?: number;
  pageSize?: number;
}): Promise<AdminReportPage> {
  const params = new URLSearchParams();
  Object.entries(filters).forEach(([key, value]) => {
    if (value !== undefined && value !== '') {
      params.set(key === 'pageSize' ? 'page_size' : key, String(value));
    }
  });
  const page = await request<Omit<AdminReportPage, 'items'> & { items: ApiReport[] }>(
    `/admin/reports?${params.toString()}`,
  );
  return { ...page, items: page.items.map(deserializeReport) };
}

export async function getAdminReport(reportId: string): Promise<AdminReportDetail> {
  const result = await request<{
    report: ApiReport;
    events: AdminReportEvent[];
  }>(`/admin/reports/${encodeURIComponent(reportId)}`);
  return { ...result, report: deserializeReport(result.report) };
}

export async function updateAdminReportStatus(
  reportId: string,
  status: 'pending' | 'acknowledged' | 'in_progress' | 'resolved',
  note?: string,
): Promise<Report> {
  const updated = await request<ApiReport>(
    `/admin/reports/${encodeURIComponent(reportId)}/status`,
    {
      method: 'PATCH',
      body: JSON.stringify({ status, note }),
    },
  );
  return deserializeReport(updated);
}

export async function updateAdminReportTriage(
  reportId: string,
  severity: number,
  urgency: 'high' | 'medium' | 'low',
): Promise<Report> {
  const updated = await request<ApiReport>(
    `/admin/reports/${encodeURIComponent(reportId)}/triage`,
    {
      method: 'PATCH',
      body: JSON.stringify({ severity, urgency }),
    },
  );
  return deserializeReport(updated);
}

export async function resolveAdminReport(
  reportId: string,
  file: File,
  note: string,
): Promise<Report> {
  const formData = new FormData();
  formData.append('file', file);
  formData.append('note', note);
  const token = localStorage.getItem(SESSION_TOKEN_KEY);
  const response = await fetch(apiUrl(`/admin/reports/${encodeURIComponent(reportId)}/resolution`), {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: formData,
  });
  if (!response.ok) {
    const detail = await getErrorMessage(response, 'Upload failed');
    throw new Error(detail);
  }
  return deserializeReport(await response.json() as ApiReport);
}

export async function assignAdminReport(
  reportId: string,
  assignedTo: string | null,
): Promise<Report> {
  const updated = await request<ApiReport>(
    `/admin/reports/${encodeURIComponent(reportId)}/assign`,
    {
      method: 'PATCH',
      body: JSON.stringify({ assignedTo }),
    },
  );
  return deserializeReport(updated);
}

export function getAdminStats(): Promise<AdminStats> {
  return request<AdminStats>('/admin/stats');
}

export function listStaff(): Promise<StaffMember[]> {
  return request<StaffMember[]>('/admin/staff');
}
