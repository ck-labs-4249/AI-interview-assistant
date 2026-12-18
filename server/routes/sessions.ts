import crypto from 'node:crypto';
import { Router } from 'express';
import {
  CreateSessionInputSchema,
  SubmitAnswerInputSchema,
} from '../../shared/types.ts';
import { InterviewEngine } from '../engine/interviewEngine.ts';
import {
  getAccessContext,
  hashOwnerToken,
  requireSessionAccess,
} from '../middleware/auth.ts';

export function createSessionsRouter(engine: InterviewEngine, adminToken?: string): Router {
  const router = Router();
  router.use(requireSessionAccess(adminToken));

  router.get('/', async (req, res, next) => {
    try {
      const access = getAccessContext(res);
      const candidateName =
        typeof req.query.candidateName === 'string'
          ? req.query.candidateName
          : undefined;
      const roleId =
        typeof req.query.roleId === 'string' ? req.query.roleId : undefined;
      const wantsAll = req.query.scope === 'all' && access.isAdmin;

      if (!wantsAll && !access.ownerId) {
        res.json({ sessions: [] });
        return;
      }

      const sessions = await engine.listSessionSummaries({
        candidateName,
        roleId,
        ...(!wantsAll && access.ownerId ? { ownerId: access.ownerId } : {}),
      });
      res.json({ sessions });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', async (req, res, next) => {
    try {
      const access = getAccessContext(res);
      const ownerId = access.ownerId ?? hashOwnerToken(crypto.randomUUID());
      const input = CreateSessionInputSchema.parse(req.body);
      const result = await engine.startSession(
        input.candidateName,
        input.roleId,
        {
          text: input.resumeText,
          sourceName: input.resumeSourceName,
        },
        ownerId
      );
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', async (req, res, next) => {
    try {
      const result = await engine.getSessionDetail(
        req.params.id,
        getAccessContext(res)
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  router.post('/:id/answer', async (req, res, next) => {
    try {
      const input = SubmitAnswerInputSchema.parse(req.body);
      const result = await engine.submitAnswer(
        req.params.id,
        input.answerText,
        input.durationSec,
        input.facialMetrics,
        getAccessContext(res)
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
