import { Router } from 'express';
import { SubmitFeedbackInputSchema } from '../../shared/types.ts';
import { InterviewEngine } from '../engine/interviewEngine.ts';
import { getAccessContext, requireSessionAccess } from '../middleware/auth.ts';

function csvCell(value: string | number | boolean | null): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  if (/[",\n\r]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export function createFeedbackRouter(engine: InterviewEngine, adminToken?: string): Router {
  const router = Router();
  const guard = requireSessionAccess(adminToken);

  router.post('/sessions/:id/feedback', guard, async (req, res, next) => {
    try {
      const input = SubmitFeedbackInputSchema.parse(req.body);
      const session = await engine.submitFeedback(
        String(req.params.id),
        input,
        getAccessContext(res)
      );
      res.json({ session });
    } catch (err) {
      next(err);
    }
  });

  router.get('/analytics/export', guard, async (req, res, next) => {
    try {
      const access = getAccessContext(res);
      const wantsAll = req.query.scope === 'all' && access.isAdmin;
      const ownerFilter =
        wantsAll || (access.isAdmin && !access.ownerId) ? undefined : access.ownerId;
      const summary = await engine.getAnalyticsSummary(
        ownerFilter ? { ownerId: ownerFilter } : undefined
      );
      const format = req.query.format === 'csv' ? 'csv' : 'json';

      if (format === 'csv') {
        const headers = [
          '会话ID',
          '同学昵称',
          '岗位ID',
          '岗位名称',
          '状态',
          '同岗第几轮',
          '总分',
          '较上轮提分',
          '是否达标(>=70)',
          '准确度打分(1-5)',
          '帮助度打分(1-5)',
          '内测反馈建议',
          '创建时间',
          '完成时间',
        ];
        const rows = summary.sessions.map((s) =>
          [
            s.id,
            s.candidateName,
            s.roleId,
            s.roleName,
            s.status,
            s.attemptNumber,
            s.overallScore,
            s.scoreDeltaFromPrevious,
            s.passed === null ? '' : s.passed ? '是' : '否',
            s.accuracyRating,
            s.helpfulnessRating,
            s.feedbackComment,
            s.createdAt,
            s.completedAt,
          ]
            .map(csvCell)
            .join(',')
        );
        const csvContent = '\uFEFF' + [headers.join(','), ...rows].join('\r\n');
        res.setHeader('Content-Type', 'text/csv; charset=utf-8');
        res.setHeader(
          'Content-Disposition',
          'attachment; filename="ai-mock-interview-pilot.csv"'
        );
        res.send(csvContent);
        return;
      }

      res.setHeader('Content-Type', 'application/json; charset=utf-8');
      res.json(summary);
    } catch (err) {
      next(err);
    }
  });

  return router;
}
