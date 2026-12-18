import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import express, { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import { DomainError, InterviewEngine } from './engine/interviewEngine.ts';
import { createLLMProvider, LLMProvider } from './llm/provider.ts';
import { LLMSettingsService } from './llm/settings.ts';
import {
  isLoopbackRequest,
  isValidAdminRequest,
  requireAdminAccess,
} from './middleware/auth.ts';
import { createFeedbackRouter } from './routes/feedback.ts';
import { createRolesRouter } from './routes/roles.ts';
import { createSessionsRouter } from './routes/sessions.ts';
import { createSettingsRouter } from './routes/settings.ts';
import { JsonFileSessionStore, SessionRepository } from './storage/fileStore.ts';

export function defaultSettingsPath(): string {
  return path.resolve(process.cwd(), 'data', 'llm-settings.json');
}

export function createApp(
  repo: SessionRepository = new JsonFileSessionStore(),
  llmProvider: LLMProvider | null = createLLMProvider(),
  settingsService?: LLMSettingsService,
  options?: { adminToken?: string }
) {
  const app = express();
  const settings = settingsService ?? new LLMSettingsService(defaultSettingsPath());
  const adminToken = options?.adminToken ?? (process.env.ADMIN_TOKEN?.trim() || undefined);
  let activeProvider: LLMProvider | null = llmProvider ?? settings.getProvider();
  const engine = new InterviewEngine(repo, activeProvider);

  app.use(express.json({ limit: '1mb' }));

  app.get('/api/health', (req, res) => {
    const publicSettings = settings.toPublic();
    const isAdmin = isValidAdminRequest(req, adminToken);
    res.json({
      ok: true,
      mode: activeProvider ? activeProvider.mode : 'offline-rule',
      model: activeProvider?.modelName ?? null,
      settingsAdminOnly: Boolean(adminToken) || !isLoopbackRequest(req),
      ...(isAdmin
        ? {
            baseUrl: activeProvider?.baseUrl ?? null,
            settingsSource: publicSettings.source,
            hasApiKey: publicSettings.hasKey,
          }
        : {}),
    });
  });

  app.use('/api/roles', createRolesRouter());
  app.use('/api/sessions', createSessionsRouter(engine, adminToken));
  app.use('/api', createFeedbackRouter(engine, adminToken));
  app.use(
    '/api/settings',
    requireAdminAccess(adminToken),
    createSettingsRouter(settings, () => {
      activeProvider = settings.getProvider();
      engine.setLLMProvider(activeProvider);
    })
  );

  // Production static serving when dist/client exists
  const clientDistDir = path.resolve(process.cwd(), 'dist', 'client');
  if (fs.existsSync(clientDistDir)) {
    app.use(express.static(clientDistDir));
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) {
        next();
        return;
      }
      res.sendFile(path.join(clientDistDir, 'index.html'));
    });
  }

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ZodError) {
      res.status(400).json({
        error: err.issues[0]?.message || '请求参数格式有误',
        issues: err.issues,
      });
      return;
    }
    if (err instanceof DomainError) {
      res.status(err.statusCode).json({ error: err.message });
      return;
    }
    console.error('[Server Error]', err);
    res.status(500).json({ error: '服务器内部错误，请稍后重试' });
  });

  return app;
}

const isEntryPoint =
  Boolean(process.argv[1]) &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;

if (isEntryPoint) {
  const port = Number(process.env.PORT || 3001);
  const settings = new LLMSettingsService(defaultSettingsPath());
  await settings.load();
  const provider = settings.getProvider() ?? createLLMProvider();
  const app = createApp(new JsonFileSessionStore(), provider, settings);
  app.listen(port, () => {
    console.log(
      `[AI Mock Interviewer] API listening on http://localhost:${port} (mode=${
        provider ? `llm:${provider.modelName}` : 'offline-rule'
      }${provider ? ` @ ${provider.baseUrl ?? ''}` : ''})`
    );
  });
}
