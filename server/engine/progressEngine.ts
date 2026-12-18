import {
  DimensionDelta,
  InterviewSession,
  ProgressComparison,
} from '../../shared/types.ts';

function normalizeName(name: string): string {
  return name.trim().toLowerCase();
}

export function computeProgressComparison(
  currentSession: InterviewSession,
  allSessions: InterviewSession[]
): ProgressComparison {
  if (!currentSession.report) {
    return {
      attemptNumber: 1,
      dimensionDeltas: [],
    };
  }

  const ownerId = currentSession.ownerId;
  const targetName = normalizeName(currentSession.candidateName);
  const priorCompleted = allSessions
    .filter(
      (s) =>
        s.id !== currentSession.id &&
        s.status === 'completed' &&
        Boolean(s.report) &&
        s.roleId === currentSession.roleId &&
        (ownerId
          ? s.ownerId === ownerId
          : !s.ownerId && normalizeName(s.candidateName) === targetName) &&
        s.createdAt <= currentSession.createdAt
    )
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  if (priorCompleted.length === 0) {
    return {
      attemptNumber: 1,
      dimensionDeltas: currentSession.report.dimensions.map((d) => ({
        key: d.key,
        label: d.label,
        current: d.score,
        previous: d.score,
        delta: 0,
      })),
    };
  }

  const baselineSession = priorCompleted[0];
  const previousSession = priorCompleted[priorCompleted.length - 1];

  const currentReport = currentSession.report;
  const prevReport = previousSession.report!;
  const baseReport = baselineSession.report!;

  const prevDimMap = new Map(prevReport.dimensions.map((d) => [d.key, d.score]));

  const dimensionDeltas: DimensionDelta[] = currentReport.dimensions.map((d) => {
    const previous = prevDimMap.get(d.key) ?? d.score;
    return {
      key: d.key,
      label: d.label,
      current: d.score,
      previous,
      delta: d.score - previous,
    };
  });

  return {
    attemptNumber: priorCompleted.length + 1,
    previousSessionId: previousSession.id,
    previousScore: prevReport.overallScore,
    scoreDeltaFromPrevious: currentReport.overallScore - prevReport.overallScore,
    baselineScore: baseReport.overallScore,
    scoreDeltaFromBaseline: currentReport.overallScore - baseReport.overallScore,
    dimensionDeltas,
  };
}
