import { RoleProfile, RoleSummary } from '../../shared/types.ts';
import { infosecSocOpsRole } from './infosec-soc-ops.ts';
import { infosecPentestRole } from './infosec-pentest.ts';
import { infosecComplianceRole } from './infosec-compliance.ts';

export const DEFAULT_ROLE_ID = infosecPentestRole.id;

export const ROLE_PROFILES: RoleProfile[] = [
  infosecPentestRole,
  infosecSocOpsRole,
  infosecComplianceRole,
];

const ROLE_MAP = new Map<string, RoleProfile>(
  ROLE_PROFILES.map((role) => [role.id, role])
);

export function getRoleById(roleId?: string): RoleProfile {
  if (roleId && ROLE_MAP.has(roleId)) {
    return ROLE_MAP.get(roleId)!;
  }
  return infosecPentestRole;
}

export function hasRole(roleId: string): boolean {
  return ROLE_MAP.has(roleId);
}

export function listRoleSummaries(): RoleSummary[] {
  return ROLE_PROFILES.map((role) => ({
    id: role.id,
    name: role.name,
    major: role.major,
    badge: role.badge,
    isDefault: role.isDefault,
    summary: role.summary,
    interviewerPersona: role.interviewerPersona,
    dimensions: role.dimensions,
    stages: role.questions.map((q) => ({
      index: q.index,
      stage: q.stage,
      focusHint: q.intent,
    })),
    followUpCount: role.questions.reduce((acc, q) => acc + q.followUps.length, 0),
    hasReverseRound: role.reverseQuestion.categories.length > 0,
  }));
}
