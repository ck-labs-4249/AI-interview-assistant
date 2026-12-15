import { Router } from 'express';
import {
  CreateSessionInputSchema,
  SubmitAnswerInputSchema,
} from '../../shared/types.ts';
import { InterviewEngine } from '../engine/interviewEngine.ts';

export function createSessionsRouter(engine: InterviewEngine): Router {
  const router = Router();

  router.get('/', async (req, res, next) => {
    try {
      const candidateName =
        typeof req.query.candidateName === 'string'
          ? req.query.candidateName
          : undefined;
      const roleId =
        typeof req.query.roleId === 'string' ? req.query.roleId : undefined;
      const sessions = await engine.listSessions({ candidateName, roleId });
      res.json({ sessions });
    } catch (err) {
      next(err);
    }
  });

  router.post('/', async (req, res, next) => {
    try {
      const input = CreateSessionInputSchema.parse(req.body);
      const result = await engine.startSession(input.candidateName, input.roleId, {
        text: input.resumeText,
        sourceName: input.resumeSourceName,
      });
      res.status(201).json(result);
    } catch (err) {
      next(err);
    }
  });

  router.get('/:id', async (req, res, next) => {
    try {
      const result = await engine.getSessionDetail(req.params.id);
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
        input.facialMetrics
      );
      res.json(result);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
