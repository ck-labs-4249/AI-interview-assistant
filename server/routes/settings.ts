import { Router } from 'express';
import { ZodError } from 'zod';
import { createProviderFromSettings } from '../llm/provider.ts';
import {
  LLMSettingsInputSchema,
  LLMSettingsService,
  PROVIDER_PRESETS,
} from '../llm/settings.ts';

function isKeylessEndpoint(baseUrl: string): boolean {
  return /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?\//i.test(baseUrl);
}

export function createSettingsRouter(
  service: LLMSettingsService,
  onProviderChange: () => void
): Router {
  const router = Router();

  const badRequest = (res: import('express').Response, err: unknown): boolean => {
    if (err instanceof ZodError) {
      res.status(400).json({ error: err.issues[0]?.message ?? '配置格式有误' });
      return true;
    }
    return false;
  };

  router.get('/', (_req, res) => {
    res.json(service.toPublic());
  });

  router.get('/presets', (_req, res) => {
    res.json({ presets: PROVIDER_PRESETS });
  });

  /** 保存配置：key 留空表示沿用已保存的 key（只改模型时不用重复粘贴）。 */
  router.put('/', async (req, res, next) => {
    try {
      const parsed = LLMSettingsInputSchema.parse(req.body ?? {});
      const current = service.toPublic();
      const keepKey = !parsed.apiKey && current.hasKey;
      const updated = await service.update(parsed, keepKey);
      onProviderChange();
      res.json(updated);
    } catch (err) {
      if (badRequest(res, err)) return;
      next(err);
    }
  });

  router.delete('/', async (_req, res, next) => {
    try {
      const updated = await service.clear();
      onProviderChange();
      res.json(updated);
    } catch (err) {
      next(err);
    }
  });

  /** 测试连接：只探测，不落盘。 */
  router.post('/test', async (req, res, next) => {
    try {
      const parsed = LLMSettingsInputSchema.parse(req.body ?? {});
      const current = service.toPublic();
      const reuseStored =
        !parsed.apiKey &&
        current.hasKey &&
        parsed.baseUrl === current.baseUrl &&
        parsed.model === current.model;

      if (reuseStored) {
        const existing = service.getProvider();
        if (existing?.probe) {
          res.json(await existing.probe());
          return;
        }
      }

      if (!parsed.apiKey && !isKeylessEndpoint(parsed.baseUrl)) {
        res.json({
          ok: false,
          latencyMs: 0,
          message: '还没填 API Key：粘贴后再点测试（本地 Ollama 之类的免密地址可留空）',
        });
        return;
      }

      const probeOnly = createProviderFromSettings({
        apiKey: parsed.apiKey || 'local-no-key',
        baseUrl: parsed.baseUrl,
        model: parsed.model,
      });
      res.json(await probeOnly.probe());
    } catch (err) {
      if (badRequest(res, err)) return;
      next(err);
    }
  });

  /** 拉模型列表；不同服务商支持不一，失败返回空数组，不阻断保存。 */
  router.post('/models', async (req, res, next) => {
    try {
      const parsed = LLMSettingsInputSchema.parse(req.body ?? {});
      const current = service.toPublic();
      const provider = createProviderFromSettings({
        apiKey: parsed.apiKey || (current.hasKey ? '' : 'local-no-key'),
        baseUrl: parsed.baseUrl,
        model: parsed.model,
      });
      const models = provider.listModels ? await provider.listModels() : [];
      res.json({ models });
    } catch (err) {
      if (badRequest(res, err)) return;
      next(err);
    }
  });

  return router;
}
