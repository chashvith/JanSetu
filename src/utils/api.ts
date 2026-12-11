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
}

interface AuthResponse {
  accessToken: string;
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

const SESSION_TOKEN_KEY = 'jansetu-session-token';
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '/api').replace(/\/+$/, '');

function apiUrl(path: string): string {
  return `${API_BASE_URL}${path}`;
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const token = localStorage.getItem(SESSION_TOKEN_KEY);
  const response = await fetch(apiUrl(path), {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...init?.headers,
    },
  });

  if (!response.ok) {
    if (response.status === 401 && !['/auth/login', '/auth/register'].includes(path)) {
      localStorage.removeItem(SESSION_TOKEN_KEY);
      window.dispatchEvent(new Event('jansetu:session-expired'));
    }
    const body = await response.json() as { detail?: unknown };
    const detail = typeof body.detail === 'string' ? body.detail : `Request failed (${response.status})`;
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
  localStorage.setItem(SESSION_TOKEN_KEY, response.accessToken);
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
    localStorage.setItem(SESSION_TOKEN_KEY, response.accessToken);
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
  localStorage.setItem(SESSION_TOKEN_KEY, response.accessToken);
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

export async function uploadReportMedia(file: File): Promise<string> {
  const formData = new FormData();
  formData.append('file', file);
  const token = localStorage.getItem(SESSION_TOKEN_KEY);

  const response = await fetch(apiUrl('/media'), {
    method: 'POST',
    headers: token ? { Authorization: `Bearer ${token}` } : {},
    body: formData,
  });
  if (!response.ok) {
    const body = await response.json() as { detail?: unknown };
    const detail = typeof body.detail === 'string' ? body.detail : `Upload failed (${response.status})`;
    throw new Error(detail);
  }

  const result = await response.json() as { url: string };
  return result.url;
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
