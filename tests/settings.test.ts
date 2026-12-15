import fs from 'node:fs/promises';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { maskApiKey, LLMSettingsService } from '../server/llm/settings.ts';
import { OpenAICompatibleProvider } from '../server/llm/provider.ts';
import { createApp } from '../server/index.ts';
import { InMemorySessionStore } from '../server/storage/fileStore.ts';

async function tempSettingsPath(): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'aimi-settings-'));
  return path.join(dir, 'llm-settings.json');
}

function listen(app: ReturnType<typeof createApp>): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  return new Promise((resolve) => {
    const server = http.createServer(app);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise<void>((done) => {
            server.close(() => done());
          }),
      });
    });
  });
}

describe('API Key 掩码', () => {
  it('保留首尾用于辨认，中间全部打码', () => {
    expect(maskApiKey('sk-1234567890abcdef')).toBe('sk-••••••••cdef');
    expect(maskApiKey('short')).toBe('••••••••');
    expect(maskApiKey('   ')).toBe('');
  });
});

describe('LLMSettingsService', () => {
  it('没有配置时回落到离线规则引擎', async () => {
    const service = new LLMSettingsService(await tempSettingsPath(), {} as NodeJS.ProcessEnv);
    await service.load();
    const pub = service.toPublic();
    expect(pub.mode).toBe('offline-rule');
    expect(pub.source).toBe('none');
    expect(pub.hasKey).toBe(false);
    expect(pub.presets.length).toBeGreaterThanOrEqual(6);
    expect(pub.presets.some((p) => p.id === 'deepseek')).toBe(true);
  });

  it('没有本地文件时读 .env 兜底', async () => {
    const service = new LLMSettingsService(await tempSettingsPath(), {
      LLM_API_KEY: 'sk-env-key-123456',
      LLM_BASE_URL: 'https://api.deepseek.com/v1',
      LLM_MODEL: 'deepseek-chat',
    } as NodeJS.ProcessEnv);
    await service.load();
    const pub = service.toPublic();
    expect(pub.mode).toBe('llm');
    expect(pub.source).toBe('env');
    expect(pub.maskedKey).not.toContain('123456');
  });

  it('保存后热切换 provider，且清空后回到离线', async () => {
    const filePath = await tempSettingsPath();
    const service = new LLMSettingsService(filePath, {} as NodeJS.ProcessEnv);
    await service.load();

    const saved = await service.update({
      apiKey: 'sk-test-abcdefghijklmn',
      baseUrl: 'https://api.moonshot.cn/v1',
      model: 'moonshot-v1-8k',
    });
    expect(saved.mode).toBe('llm');
    expect(saved.source).toBe('saved');
    expect(saved.model).toBe('moonshot-v1-8k');
    expect(service.getProvider()?.modelName).toBe('moonshot-v1-8k');
    // 落盘里应是明文 key，但对外只回掩码
    const raw = JSON.parse(await fs.readFile(filePath, 'utf-8'));
    expect(raw.apiKey).toBe('sk-test-abcdefghijklmn');

    const cleared = await service.clear();
    expect(cleared.mode).toBe('offline-rule');
    expect(service.getProvider()).toBeNull();
  });

  it('只改模型时沿用已保存的 key', async () => {
    const service = new LLMSettingsService(await tempSettingsPath(), {} as NodeJS.ProcessEnv);
    await service.load();
    await service.update({
      apiKey: 'sk-keep-key-000000',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
    });

    const updated = await service.update(
      { apiKey: '', baseUrl: 'https://api.deepseek.com/v1', model: 'deepseek-reasoner' },
      true
    );
    expect(updated.mode).toBe('llm');
    expect(updated.model).toBe('deepseek-reasoner');
    expect(updated.hasKey).toBe(true);
  });
});

describe('/api/settings 路由', () => {
  it('读取、保存、热切 provider、清除全链路可用', async () => {
    const settings = new LLMSettingsService(await tempSettingsPath(), {} as NodeJS.ProcessEnv);
    await settings.load();
    const app = createApp(new InMemorySessionStore(), null, settings);
    const server = await listen(app);

    try {
      const initial = await (await fetch(`${server.baseUrl}/api/settings`)).json();
      expect(initial.mode).toBe('offline-rule');
      expect(Array.isArray(initial.presets)).toBe(true);

      const putRes = await fetch(`${server.baseUrl}/api/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apiKey: 'sk-route-key-abcdefg',
          baseUrl: 'https://api.deepseek.com/v1',
          model: 'deepseek-chat',
        }),
      });
      expect(putRes.status).toBe(200);
      const saved = await putRes.json();
      expect(saved.mode).toBe('llm');
      expect(saved.maskedKey).toBe('sk-••••••••defg');

      const health = await (await fetch(`${server.baseUrl}/api/health`)).json();
      expect(health.mode).toBe('llm');
      expect(health.model).toBe('deepseek-chat');
      expect(health.hasApiKey).toBe(true);

      // 非法地址应被拦下
      const badRes = await fetch(`${server.baseUrl}/api/settings`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: 'sk-x-12345678', baseUrl: 'not-a-url', model: 'm' }),
      });
      expect(badRes.status).toBe(400);

      const delRes = await fetch(`${server.baseUrl}/api/settings`, { method: 'DELETE' });
      const cleared = await delRes.json();
      expect(cleared.mode).toBe('offline-rule');
      const healthAfter = await (await fetch(`${server.baseUrl}/api/health`)).json();
      expect(healthAfter.mode).toBe('offline-rule');
    } finally {
      await server.close();
    }
  });
});

describe('连接测试（probe）', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('鉴权通过时返回 ok 与延迟', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({ choices: [{ message: { content: '可用' } }] }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        )
      )
    );
    const provider = new OpenAICompatibleProvider({
      apiKey: 'sk-ok',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
    });
    const result = await provider.probe!();
    expect(result.ok).toBe(true);
    expect(result.message).toContain('deepseek-chat');
    expect(result.sample).toBe('可用');
  });

  it('401 时给出"Key 无效"的中文提示而不是原始英文报错', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response('{"error":"invalid api key"}', { status: 401 }))
    );
    const provider = new OpenAICompatibleProvider({
      apiKey: 'sk-bad',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
    });
    const result = await provider.probe!();
    expect(result.ok).toBe(false);
    expect(result.message).toContain('API Key 无效');
    expect(result.message).toContain('401');
  });

  it('网络异常时返回可读失败原因', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('getaddrinfo ENOTFOUND api.deepseek.com');
      })
    );
    const provider = new OpenAICompatibleProvider({
      apiKey: 'sk-x',
      baseUrl: 'https://api.deepseek.com/v1',
      model: 'deepseek-chat',
    });
    const result = await provider.probe!();
    expect(result.ok).toBe(false);
    expect(result.message).toContain('请求失败');
  });
});
