import { z } from 'zod';
import {
  AnswerTurn,
  EvidenceReport,
  EvidenceReportSchema,
  QuestionBlueprint,
  RoleProfile,
} from '../../shared/types.ts';
import { deriveReadinessLevel } from '../engine/ruleScorer.ts';
import { buildScoringPrompt, buildTransitionPrompt } from './prompts.ts';

export interface ProbeResult {
  ok: boolean;
  latencyMs: number;
  message: string;
  sample?: string;
}

export interface LLMProvider {
  readonly mode: 'llm' | 'offline-rule';
  readonly modelName?: string;
  readonly baseUrl?: string;
  generateTransition(
    role: RoleProfile,
    previousTurn: AnswerTurn,
    nextQuestion: QuestionBlueprint
  ): Promise<string | null>;
  scoreInterview(
    role: RoleProfile,
    turns: AnswerTurn[]
  ): Promise<EvidenceReport | null>;
  /** 配置页"测试连接"用：发一个最小请求确认鉴权与地址都通 */
  probe?(): Promise<ProbeResult>;
  /** 配置页"拉取模型列表"用：失败时返回空数组，不阻塞保存 */
  listModels?(): Promise<string[]>;
}

const RawLLMReportSchema = EvidenceReportSchema.omit({
  generatedAt: true,
  scoringMode: true,
});

export class OpenAICompatibleProvider implements LLMProvider {
  readonly mode = 'llm' as const;
  readonly modelName: string;
  readonly baseUrl: string;
  private readonly apiKey: string;

  constructor(config: { apiKey: string; baseUrl: string; model: string }) {
    this.apiKey = config.apiKey;
    this.baseUrl = config.baseUrl.replace(/\/+$/, '');
    this.modelName = config.model;
  }

  private headers(): Record<string, string> {
    return {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${this.apiKey}`,
    };
  }

  async probe(): Promise<ProbeResult> {
    const startedAt = Date.now();
    try {
      const res = await fetch(`${this.baseUrl}/chat/completions`, {
        method: 'POST',
        headers: this.headers(),
        body: JSON.stringify({
          model: this.modelName,
          max_tokens: 8,
          temperature: 0,
          messages: [{ role: 'user', content: '回复两个字：可用' }],
        }),
        signal: AbortSignal.timeout(15000),
      });
      const latencyMs = Date.now() - startedAt;

      if (!res.ok) {
        const text = await res.text().catch(() => '');
        const detail = text.slice(0, 180);
        const hint =
          res.status === 401 || res.status === 403
            ? 'API Key 无效或没有该模型权限'
            : res.status === 404
            ? '接口地址或模型名不存在（注意地址要带 /v1）'
            : res.status === 429
            ? '触发限流或余额不足'
            : '服务端返回异常';
        return {
          ok: false,
          latencyMs,
          message: `${hint}（HTTP ${res.status}）${detail ? `：${detail}` : ''}`,
        };
      }

      const data = (await res.json()) as {
        choices?: Array<{ message?: { content?: string } }>;
      };
      const sample = data.choices?.[0]?.message?.content?.trim().slice(0, 40) ?? '';
      return {
        ok: true,
        latencyMs,
        message: `连接成功，模型 ${this.modelName} 返回正常`,
        sample,
      };
    } catch (err) {
      const latencyMs = Date.now() - startedAt;
      const name = (err as Error)?.name;
      const message =
        name === 'TimeoutError' || name === 'AbortError'
          ? '请求超时：地址不可达或被网络拦截'
          : `请求失败：${(err as Error).message}`;
      return { ok: false, latencyMs, message };
    }
  }

  async listModels(): Promise<string[]> {
    try {
      const res = await fetch(`${this.baseUrl}/models`, {
        method: 'GET',
        headers: this.headers(),
        signal: AbortSignal.timeout(10000),
      });
      if (!res.ok) return [];
      const data = (await res.json()) as {
        data?: Array<{ id?: string }>;
        models?: Array<{ name?: string }>;
      };
      const ids = [
        ...(data.data ?? []).map((m) => m.id),
        ...(data.models ?? []).map((m) => m.name),
      ].filter((v): v is string => Boolean(v));
      return Array.from(new Set(ids)).slice(0, 80);
    } catch {
      return [];
    }
  }

  private async chatCompletion(
    system: string,
    user: string,
    jsonMode: boolean,
    timeoutMs = 30000
  ): Promise<string> {
    const body: Record<string, unknown> = {
      model: this.modelName,
      temperature: jsonMode ? 0.2 : 0.5,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
    };

    if (jsonMode) {
      body.response_format = { type: 'json_object' };
    }

    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`LLM API HTTP ${res.status}: ${text.slice(0, 200)}`);
    }

    const data = (await res.json()) as {
      choices?: Array<{ message?: { content?: string } }>;
    };
    const content = data.choices?.[0]?.message?.content?.trim();
    if (!content) {
      throw new Error('LLM API returned empty content');
    }
    return content;
  }

  async generateTransition(
    role: RoleProfile,
    previousTurn: AnswerTurn,
    nextQuestion: QuestionBlueprint
  ): Promise<string | null> {
    try {
      const { system, user } = buildTransitionPrompt(role, previousTurn, nextQuestion);
      // 过渡话术属于"锦上添花"，绝不允许阻塞候选人提交；3 秒拿不到就走离线模板
      return await this.chatCompletion(system, user, false, 3000);
    } catch (err) {
      console.warn('[LLMProvider] transition fallback:', (err as Error).message);
      return null;
    }
  }

  async scoreInterview(
    role: RoleProfile,
    turns: AnswerTurn[]
  ): Promise<EvidenceReport | null> {
    try {
      const { system, user } = buildScoringPrompt(role, turns);
      const raw = await this.chatCompletion(system, user, true);
      const cleaned = raw
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/```$/i, '')
        .trim();
      const parsedJson = JSON.parse(cleaned);
      const validated = RawLLMReportSchema.parse(parsedJson);
      const dimByKey = new Map(validated.dimensions.map((d) => [d.key, d]));
      const normalizedDimensions = role.dimensions.map((def) => {
        const returned = dimByKey.get(def.key);
        const rawScore = returned?.score ?? 0;
        const score = Math.max(0, Math.min(def.maxScore, Math.round(rawScore)));
        return {
          key: def.key,
          label: def.label,
          score,
          maxScore: def.maxScore,
          comment: returned?.comment || '暂无该维度评语。',
        };
      });
      const overallScore = Math.max(
        0,
        Math.min(100, normalizedDimensions.reduce((sum, d) => sum + d.score, 0))
      );
      return {
        ...validated,
        dimensions: normalizedDimensions,
        overallScore,
        readinessLevel: deriveReadinessLevel(overallScore),
        generatedAt: new Date().toISOString(),
        scoringMode: 'llm',
      };
    } catch (err) {
      if (err instanceof z.ZodError) {
        console.warn('[LLMProvider] scoring schema mismatch, falling back to offline scorer:', err.issues);
      } else {
        console.warn('[LLMProvider] scoring fallback:', (err as Error).message);
      }
      return null;
    }
  }
}

export function createLLMProvider(env: NodeJS.ProcessEnv = process.env): LLMProvider | null {
  const apiKey = env.LLM_API_KEY?.trim();
  if (!apiKey) {
    return null;
  }
  const baseUrl = env.LLM_BASE_URL?.trim() || 'https://api.deepseek.com/v1';
  const model = env.LLM_MODEL?.trim() || 'deepseek-chat';
  return new OpenAICompatibleProvider({ apiKey, baseUrl, model });
}

/** 用界面里保存的配置直接构建 provider（不经过 process.env）。 */
export function createProviderFromSettings(settings: {
  apiKey: string;
  baseUrl: string;
  model: string;
}): OpenAICompatibleProvider {
  return new OpenAICompatibleProvider(settings);
}
