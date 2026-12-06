import type { Project } from '../types';
import type { BackendCharterRevision } from './backend/projects';

/** The latest proposed version that still says something to the person: waiting, refused or failed, or one just approved through the workflow. */
export const latestCharterNotice = (revisions: ReadonlyArray<BackendCharterRevision>): BackendCharterRevision | null => {
  const latest = revisions[0];
  if (!latest) return null;
  if (latest.status === 'Pending' || latest.status === 'Rejected' || latest.status === 'Failed') return latest;
  return latest.status === 'Applied' && latest.usedWorkflow ? latest : null;
};

/** What a proposed version holds, as the charter form's own fields (to correct a refused version and send it again). */
export const projectFieldsOfProposed = (proposed: Record<string, string | number | null>, unitPathById: Map<string, string>): Partial<Project> => {
  const text = (value: unknown) => (value === null || value === undefined ? '' : String(value));
  const unit = proposed.organizationUnitId ? unitPathById.get(String(proposed.organizationUnitId)) ?? '' : '';
  return {
    name: text(proposed.name),
    code: text(proposed.code),
    projectManagerId: proposed.managerUserId ? String(proposed.managerUserId) : undefined,
    ownerId: proposed.ownerUserId ? String(proposed.ownerUserId) : undefined,
    owningUnit: unit,
    calendarId: text(proposed.workCalendarId),
    startDate: text(proposed.startDate),
    endDate: text(proposed.endDate),
    cost: proposed.cost === null || proposed.cost === undefined ? undefined : Number(proposed.cost),
    goal: text(proposed.goal),
    requirements: text(proposed.requirements),
    // The form has one box for constraints and assumptions (the backend keeps the first as sent and no second one).
    constraintsAndAssumptions: [proposed.constraints, proposed.assumptions].filter(Boolean).join('\n'),
    description: text(proposed.description)
  } as Partial<Project>;
};
