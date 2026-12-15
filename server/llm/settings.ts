import fs from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { createProviderFromSettings, LLMProvider } from './provider.ts';

/** 常见服务商预设：学生多数只会复制 key，不该被 baseUrl 卡住。 */
export interface ProviderPreset {
  id: string;
  label: string;
  baseUrl: string;
  defaultModel: string;
  hint: string;
  needsKey: boolean;
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'deepseek',
    label: 'DeepSeek（便宜、中文好）',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    hint: '国内直连，价格低，适合内测跑量。',
    needsKey: true,
  },
  {
    id: 'dashscope',
    label: '阿里云百炼 / 通义千问',
    baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    defaultModel: 'qwen-plus',
    hint: '百炼控制台创建 API Key，使用兼容模式地址。',
    needsKey: true,
  },
  {
    id: 'zhipu',
    label: '智谱 GLM',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    defaultModel: 'glm-4-flash',
    hint: 'glm-4-flash 有免费额度，适合先试通。',
    needsKey: true,
  },
  {
    id: 'moonshot',
    label: 'Moonshot / Kimi',
    baseUrl: 'https://api.moonshot.cn/v1',
    defaultModel: 'moonshot-v1-8k',
    hint: '长文本友好，适合放 5 题完整作答记录。',
    needsKey: true,
  },
  {
    id: 'siliconflow',
    label: 'SiliconFlow 硅基流动',
    baseUrl: 'https://api.siliconflow.cn/v1',
    defaultModel: 'Qwen/Qwen2.5-7B-Instruct',
    hint: '聚合多家开源模型，可按量付费。',
    needsKey: true,
  },
  {
    id: 'openai',
    label: 'OpenAI',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    hint: '需要可访问的国际网络。',
    needsKey: true,
  },
  {
    id: 'ollama',
    label: '本地 Ollama（完全离线）',
    baseUrl: 'http://localhost:11434/v1',
    defaultModel: 'qwen2.5:7b',
    hint: '本机跑模型，不产生费用；需要先 ollama pull。',
    needsKey: false,
  },
  {
    id: 'custom',
    label: '自定义（任意 OpenAI 兼容地址）',
    baseUrl: '',
    defaultModel: '',
    hint: '填完整到 /v1 的地址，例如 https://xxx/v1。',
    needsKey: true,
  },
];

export const LLMSettingsInputSchema = z.object({
  apiKey: z.string().trim().max(400).default(''),
  baseUrl: z
    .string()
    .trim()
    .min(1, '请填写接口地址')
    .max(300)
    .refine((v) => /^https?:\/\//i.test(v), '接口地址需要以 http(s):// 开头'),
  model: z.string().trim().min(1, '请填写模型名').max(120),
});
export type LLMSettingsInput = z.infer<typeof LLMSettingsInputSchema>;

export interface LLMSettings extends LLMSettingsInput {
  updatedAt: string;
}

export type SettingsSource = 'saved' | 'env' | 'none';

/** 只回传掩码，永远不把完整 key 发回浏览器。 */
export function maskApiKey(key: string): string {
  const trimmed = key.trim();
  if (!trimmed) return '';
  if (trimmed.length <= 8) return '••••••••';
  return `${trimmed.slice(0, 3)}••••••••${trimmed.slice(-4)}`;
}

export interface PublicLLMSettings {
  mode: 'llm' | 'offline-rule';
  source: SettingsSource;
  hasKey: boolean;
  maskedKey: string;
  baseUrl: string;
  model: string;
  updatedAt: string | null;
  presets: ProviderPreset[];
}

export class LLMSettingsService {
  private readonly filePath: string;
  private settings: LLMSettings | null = null;
  private provider: LLMProvider | null = null;
  private readonly env: NodeJS.ProcessEnv;

  constructor(filePath: string, env: NodeJS.ProcessEnv = process.env) {
    this.filePath = filePath;
    this.env = env;
  }

  /** 启动时调用：优先读本地保存的配置，没有则回落到环境变量。 */
  async load(): Promise<void> {
    const fromFile = await this.readFile();
    if (fromFile) {
      this.settings = fromFile;
      this.provider = createLLMProviderFrom(fromFile);
      return;
    }
    const fromEnv = this.readEnv();
    this.settings = fromEnv;
    this.provider = fromEnv ? createLLMProviderFrom(fromEnv) : null;
  }

  getProvider(): LLMProvider | null {
    return this.provider;
  }

  private readEnv(): LLMSettings | null {
    const apiKey = this.env.LLM_API_KEY?.trim() ?? '';
    if (!apiKey) return null;
    return {
      apiKey,
      baseUrl: this.env.LLM_BASE_URL?.trim() || 'https://api.deepseek.com/v1',
      model: this.env.LLM_MODEL?.trim() || 'deepseek-chat',
      updatedAt: new Date(0).toISOString(),
    };
  }

  private async readFile(): Promise<LLMSettings | null> {
    try {
      const raw = await fs.readFile(this.filePath, 'utf-8');
      if (!raw.trim()) return null;
      const parsed = JSON.parse(raw) as unknown;
      const validated = LLMSettingsInputSchema.extend({
        updatedAt: z.string().optional(),
      }).parse(parsed);
      return {
        ...validated,
        updatedAt: validated.updatedAt ?? new Date().toISOString(),
      };
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return null;
      console.warn('[LLMSettings] 本地配置读取失败，回落到环境变量：', (err as Error).message);
      return null;
    }
  }

  private async writeFile(settings: LLMSettings): Promise<void> {
    await fs.mkdir(path.dirname(this.filePath), { recursive: true });
    const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(tmp, JSON.stringify(settings, null, 2), 'utf-8');
    await fs.rename(tmp, this.filePath);
  }

  source(): SettingsSource {
    if (!this.settings) return 'none';
    return this.settings.updatedAt === new Date(0).toISOString() ? 'env' : 'saved';
  }

  toPublic(): PublicLLMSettings {
    const current = this.settings;
    return {
      mode: this.provider ? 'llm' : 'offline-rule',
      source: this.source(),
      hasKey: Boolean(current?.apiKey),
      maskedKey: current ? maskApiKey(current.apiKey) : '',
      baseUrl: current?.baseUrl ?? PROVIDER_PRESETS[0].baseUrl,
      model: current?.model ?? PROVIDER_PRESETS[0].defaultModel,
      updatedAt:
        current && current.updatedAt !== new Date(0).toISOString() ? current.updatedAt : null,
      presets: PROVIDER_PRESETS,
    };
  }

  /**
   * 保存配置并立刻换掉运行时 provider。
   * apiKey 传空字符串且 keepKey=true 时，沿用已保存的 key（方便只改模型名）。
   */
  async update(input: LLMSettingsInput, keepKey = false): Promise<PublicLLMSettings> {
    const previousKey = this.settings?.apiKey ?? this.env.LLM_API_KEY ?? '';
    const nextKey = input.apiKey || (keepKey ? previousKey : '');

    if (!nextKey && !isKeylessEndpoint(input.baseUrl)) {
      throw new Error('请填写 API Key（本地 Ollama 之类的免密地址可以留空）');
    }

    this.settings = {
      apiKey: nextKey,
      baseUrl: input.baseUrl,
      model: input.model,
      updatedAt: new Date().toISOString(),
    };
    this.provider = createLLMProviderFrom(this.settings);
    await this.writeFile(this.settings);
    return this.toPublic();
  }

  async clear(): Promise<PublicLLMSettings> {
    this.settings = null;
    this.provider = null;
    try {
      await fs.unlink(this.filePath);
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException)?.code !== 'ENOENT') throw err;
    }
    const fromEnv = this.readEnv();
    if (fromEnv) {
      this.settings = fromEnv;
      this.provider = createLLMProviderFrom(fromEnv);
    }
    return this.toPublic();
  }
}

function isKeylessEndpoint(baseUrl: string): boolean {
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(baseUrl);
}

export function createLLMProviderFrom(settings: LLMSettingsInput): LLMProvider | null {
  if (!settings.apiKey && !isKeylessEndpoint(settings.baseUrl)) {
    return null;
  }
  return createProviderFromSettings({
    apiKey: settings.apiKey || 'local-no-key',
    baseUrl: settings.baseUrl,
    model: settings.model,
  });
}
