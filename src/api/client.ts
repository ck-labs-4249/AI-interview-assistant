import type {
  FacialMetricsSnapshot,
  InterviewSession,
  PublicQuestion,
  RoleProfile,
  RoleSummary,
  SubmitFeedbackInput,
} from '../../shared/types.ts';

export interface HealthResponse {
  ok: boolean;
  mode: 'llm' | 'offline-rule';
  model: string | null;
  baseUrl?: string | null;
  settingsSource?: 'saved' | 'env' | 'none';
  hasApiKey?: boolean;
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

async function request<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: {
      'Content-Type': 'application/json',
      ...(init?.headers ?? {}),
    },
    ...init,
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error((data as { error?: string }).error || `请求失败（${res.status}）`);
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
  }): Promise<{ sessions: InterviewSession[] }> {
    const query = new URLSearchParams();
    if (params?.candidateName) query.set('candidateName', params.candidateName);
    if (params?.roleId) query.set('roleId', params.roleId);
    const qs = query.toString();
    return request<{ sessions: InterviewSession[] }>(
      `/api/sessions${qs ? `?${qs}` : ''}`
    );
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
