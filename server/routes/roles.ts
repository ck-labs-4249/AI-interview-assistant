import { Router } from 'express';
import { DEFAULT_ROLE_ID, listRoleSummaries } from '../../config/roles/index.ts';

export function createRolesRouter(): Router {
  const router = Router();

  router.get('/', (_req, res) => {
    res.json({
      defaultRoleId: DEFAULT_ROLE_ID,
      roles: listRoleSummaries(),
    });
  });

  return router;
}
