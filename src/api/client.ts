import type {
  FacialMetricsSnapshot,
  InterviewSession,
  PublicQuestion,
  RoleProfile,
  RoleSummary,
  SessionSummary,
  SubmitFeedbackInput,
} from '../../shared/types.ts';

export interface HealthResponse {
  ok: boolean;
  mode: 'llm' | 'offline-rule';
  model: string | null;
  baseUrl?: string | null;
  settingsSource?: 'saved' | 'env' | 'none';
  hasApiKey?: boolean;
  settingsAdminOnly?: boolean;
}

export interface ProviderPreset {
  id: string;
  label: string;
  baseUrl: string;
  defaultModel: string;
  hint: string;
  needsKey: boolean;
}

export interface LLMSettingsPublic {
  mode: 'llm' | 'offline-rule';
  source: 'saved' | 'env' | 'none';
  hasKey: boolean;
  maskedKey: string;
  baseUrl: string;
  model: string;
  updatedAt: string | null;
  presets: ProviderPreset[];
}

export interface ProbeResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  sample?: string;
}

export interface SettingsDraft {
  apiKey: string;
  baseUrl: string;
  model: string;
}

export interface RolesResponse {
  defaultRoleId: string;
  roles: RoleSummary[];
}

export interface SessionDetailResponse {
  session: InterviewSession;
  role: RoleProfile;
  currentQuestion?: PublicQuestion;
}

const OWNER_TOKEN_KEY = 'ai_mock_owner_token';
const ADMIN_TOKEN_KEY = 'ai_mock_admin_token';

function generateRandomToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `tok_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 14)}`;
}

export function getOrCreateOwnerToken(): string {
  if (typeof window === 'undefined') return 'server_side_fallback_token';
  const existing = window.localStorage.getItem(OWNER_TOKEN_KEY);
  if (existing && /^[A-Za-z0-9_-]{16,128}$/.test(existing)) {
    return existing;
  }
  const fresh = generateRandomToken();
  window.localStorage.setItem(OWNER_TOKEN_KEY, fresh);
  return fresh;
}

export function getAdminToken(): string {
  if (typeof window === 'undefined') return '';
  return window.sessionStorage.getItem(ADMIN_TOKEN_KEY) ?? '';
}

export function setAdminToken(token: string): void {
  if (typeof window === 'undefined') return;
  const trimmed = token.trim();
  if (trimmed) {
    window.sessionStorage.setItem(ADMIN_TOKEN_KEY, trimmed);
  } else {
    window.sessionStorage.removeItem(ADMIN_TOKEN_KEY);
  }
}

export class ApiError extends Error {
  readonly status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
  }
}

function buildAuthHeaders(): Record<string, string> {
  const headers: Record<string, string> = {
    'X-Client-Token': getOrCreateOwnerToken(),
  };
  const adminToken = getAdminToken();
  if (adminToken) {
    headers['X-Admin-Token'] = adminToken;
  }
  return headers;
}

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    ...init,
    headers: {
      'Content-Type': 'application/json',
      ...buildAuthHeaders(),
      ...(init?.headers ?? {}),
    },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new ApiError(
      (data as { error?: string }).error || `请求失败（${res.status}）`,
      res.status
    );
  }
  return data as T;
}

export const api = {
  getHealth(): Promise<HealthResponse> {
    return request<HealthResponse>('/api/health');
  },

  getRoles(): Promise<RolesResponse> {
    return request<RolesResponse>('/api/roles');
  },

  getSettings(): Promise<LLMSettingsPublic> {
    return request<LLMSettingsPublic>('/api/settings');
  },

  saveSettings(draft: SettingsDraft): Promise<LLMSettingsPublic> {
    return request<LLMSettingsPublic>('/api/settings', {
      method: 'PUT',
      body: JSON.stringify(draft),
    });
  },

  testSettings(draft: SettingsDraft): Promise<ProbeResult> {
    return request<ProbeResult>('/api/settings/test', {
      method: 'POST',
      body: JSON.stringify(draft),
    });
  },

  listModels(draft: SettingsDraft): Promise<{ models: string[] }> {
    return request<{ models: string[] }>('/api/settings/models', {
      method: 'POST',
      body: JSON.stringify(draft),
    });
  },

  clearSettings(): Promise<LLMSettingsPublic> {
    return request<LLMSettingsPublic>('/api/settings', { method: 'DELETE' });
  },

  createSession(
    candidateName: string,
    roleId: string,
    resume?: { text?: string; sourceName?: string }
  ): Promise<SessionDetailResponse> {
    return request<SessionDetailResponse>('/api/sessions', {
      method: 'POST',
      body: JSON.stringify({
        candidateName,
        roleId,
        ...(resume?.text ? { resumeText: resume.text } : {}),
        ...(resume?.sourceName ? { resumeSourceName: resume.sourceName } : {}),
      }),
    });
  },

  listSessions(params?: {
    candidateName?: string;
    roleId?: string;
  }): Promise<{ sessions: SessionSummary[] }> {
    const query = new URLSearchParams();
    if (params?.candidateName) query.set('candidateName', params.candidateName);
    if (params?.roleId) query.set('roleId', params.roleId);
    const qs = query.toString();
    return request<{ sessions: SessionSummary[] }>(
      `/api/sessions${qs ? `?${qs}` : ''}`
    );
  },

  async exportAnalytics(format: 'csv' | 'json'): Promise<void> {
    const res = await fetch(`/api/analytics/export?format=${format}`, {
      headers: buildAuthHeaders(),
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new ApiError(
        (data as { error?: string }).error || `导出失败（${res.status}）`,
        res.status
      );
    }
    const blob = await res.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download =
      format === 'csv'
        ? 'ai-mock-interview-pilot.csv'
        : 'ai-mock-interview-pilot.json';
    document.body.appendChild(anchor);
    anchor.click();
    anchor.remove();
    URL.revokeObjectURL(url);
  },

  getSession(sessionId: string): Promise<SessionDetailResponse> {
    return request<SessionDetailResponse>(`/api/sessions/${encodeURIComponent(sessionId)}`);
  },

  submitAnswer(
    sessionId: string,
    answerText: string,
    durationSec: number,
    facialMetrics?: FacialMetricsSnapshot
  ): Promise<SessionDetailResponse> {
    return request<SessionDetailResponse>(
      `/api/sessions/${encodeURIComponent(sessionId)}/answer`,
      {
        method: 'POST',
        body: JSON.stringify({
          answerText,
          durationSec,
          ...(facialMetrics ? { facialMetrics } : {}),
        }),
      }
    );
  },

  submitFeedback(
    sessionId: string,
    feedback: SubmitFeedbackInput
  ): Promise<{ session: InterviewSession }> {
    return request<{ session: InterviewSession }>(
      `/api/sessions/${encodeURIComponent(sessionId)}/feedback`,
      {
        method: 'POST',
        body: JSON.stringify(feedback),
      }
    );
  },
};
