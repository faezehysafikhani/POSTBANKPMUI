/**
 * The schedule tab's working copy.
 *
 * Every structural edit of the project schedule (add / remove an activity, name, duration, weight, responsible, approver, dependencies,
 * parent, order ...) is made on a copy held in the browser; nothing is sent until the user presses the schedule tab's save button. This
 * module is pure (no React, no requests): it keeps the plan as it was read from the server (`base`), applies edits to the working lists,
 * recalculates the plan with the same formulas as the server (see scheduleCalculator.ts) and builds the ONE change set that is sent on
 * save. A value changed and then set back to what it was is not a change; an activity added and removed again is never sent; an
 * activity added gets a temporary id (`tmp-...`) that the server replaces on save.
 */
import type {
  BackendSchedule, BackendActivity, BackendDependencyLink, BackendPlan, SaveScheduleChangesBody, ScheduleActivityChange, ScheduleDependencyChange
} from '../backend/planning';
import { computeSchedule, todayUtcIso, type CalcActivity } from './scheduleCalculator';

export const TEMP_PREFIX = 'tmp-';
export const isTempId = (id: string | null | undefined): boolean => !!id && id.startsWith(TEMP_PREFIX);

export interface WorkingCopy {
  /** The plan as the server last sent it (unchanged by edits). */
  base: BackendPlan;
  activities: BackendActivity[];
  dependencies: BackendDependencyLink[];
}

export function createWorkingCopy(plan: BackendPlan): WorkingCopy {
  return { base: plan, activities: plan.activities.map((a) => ({ ...a })), dependencies: plan.dependencies.map((d) => ({ ...d })) };
}

let tempCounter = 0;
export const newTempId = (): string => `${TEMP_PREFIX}${Date.now().toString(36)}-${(tempCounter++).toString(36)}`;

// ------------------------------------------------------------------------------------------------ edits (each returns a new copy)

export function patchActivity(copy: WorkingCopy, id: string, patch: Partial<BackendActivity>): WorkingCopy {
  if (!copy.activities.some((a) => a.id === id)) return copy;
  return { ...copy, activities: copy.activities.map((a) => (a.id === id ? { ...a, ...patch } : a)) };
}

export function addActivity(copy: WorkingCopy, parentId: string | null, name: string, id: string = newTempId()): WorkingCopy {
  const position = copy.activities.reduce((m, a) => Math.max(m, a.position ?? 0), 0) + 1;
  const created: BackendActivity = {
    id, projectId: copy.base.projectId, parentActivityId: parentId, name, description: null, responsibleUserId: null, approverUserId: null,
    startDate: null, endDate: null, durationDays: 1, manHours: 0, weight: 0, plannedProgress: 0, actualProgress: 0, approvalStatus: 0,
    isMilestone: false, cost: null, importance: 1, complexity: 1, position,
  };
  return { ...copy, activities: [...copy.activities, created] };
}

/** Removes the activity with everything under it, and the links that touch any of them. */
export function removeActivity(copy: WorkingCopy, id: string): WorkingCopy {
  const gone = new Set<string>([id]);
  for (let grew = true; grew;) {
    grew = false;
    for (const a of copy.activities) {
      if (a.parentActivityId && gone.has(a.parentActivityId) && !gone.has(a.id)) {
        gone.add(a.id);
        grew = true;
      }
    }
  }
  return {
    ...copy,
    activities: copy.activities.filter((a) => !gone.has(a.id)),
    dependencies: copy.dependencies.filter((d) => !gone.has(d.predecessorActivityId) && !gone.has(d.successorActivityId)),
  };
}

/** The (single) predecessor of an activity; null removes it. */
export function setPredecessor(copy: WorkingCopy, successorId: string, predecessorId: string | null, type: number, lagDays: number): WorkingCopy {
  const others = copy.dependencies.filter((d) => d.successorActivityId !== successorId);
  if (!predecessorId) return { ...copy, dependencies: others };
  const existing = copy.dependencies.find((d) => d.successorActivityId === successorId && d.predecessorActivityId === predecessorId);
  const link: BackendDependencyLink = { id: existing?.id ?? newTempId(), predecessorActivityId: predecessorId, successorActivityId: successorId, type, lagDays };
  return { ...copy, dependencies: [...others, link] };
}

// ------------------------------------------------------------------------------------------------ the plan, recalculated

export type Recalculated = { plan: BackendPlan; error: null } | { plan: BackendPlan; error: string };

const toCalc = (a: BackendActivity): CalcActivity => ({
  id: a.id, parentActivityId: a.parentActivityId, name: a.name, isMilestone: a.isMilestone, durationDays: a.durationDays,
  startDate: a.startDate, endDate: a.endDate, weight: a.weight, plannedProgress: a.plannedProgress, actualProgress: a.actualProgress,
  cost: a.cost, manHours: a.manHours, complexity: a.complexity, position: a.position ?? 0,
});

/**
 * The working copy as a full plan, its schedule calculated here. When the copy cannot be calculated (a loop in the links, say) the
 * last good schedule is kept and `error` says why - the edit stays in the copy and the user can correct it before saving.
 */
export function recalculate(copy: WorkingCopy, today: string = todayUtcIso()): Recalculated {
  const base = copy.base;
  const result = computeSchedule(copy.activities.map(toCalc), copy.dependencies, base.settings, {
    projectStart: base.projectStartDate ?? null,
    today,
    calendar: { from: base.workingDaysFrom ?? null, mask: base.workingDays ?? null },
    rollUpSummaryWeights: base.rollUpSummaryWeights === true,
    weightsTotalNot100: base.schedule.weightsTotalNot100 ?? null,
  });
  const plan = { ...base, activities: copy.activities, dependencies: copy.dependencies };
  if (result.ok === false) return { plan: { ...plan, schedule: base.schedule }, error: (result as { error: string }).error };
  return { plan: { ...plan, schedule: { ...(result as { schedule: BackendSchedule }).schedule, projectId: base.projectId } }, error: null };
}

// ------------------------------------------------------------------------------------------------ the change set

/** The activity fields a change set carries, with how each is read from an activity. */
const FIELDS: [string, (a: BackendActivity) => unknown][] = [
  ['name', (a) => a.name],
  ['description', (a) => a.description ?? null],
  ['parentId', (a) => a.parentActivityId ?? null],
  ['responsibleUserId', (a) => a.responsibleUserId ?? null],
  ['approverUserId', (a) => a.approverUserId ?? null],
  ['durationDays', (a) => a.durationDays ?? null],
  ['manHours', (a) => a.manHours ?? null],
  ['weight', (a) => a.weight],
  ['isMilestone', (a) => !!a.isMilestone],
  ['cost', (a) => a.cost ?? null],
  ['importance', (a) => a.importance],
  ['complexity', (a) => a.complexity],
  ['position', (a) => a.position ?? 0],
];

const sameLinks = (a: BackendDependencyLink[], b: BackendDependencyLink[]): boolean =>
  a.length === b.length && a.every((l) => b.some((m) => m.predecessorActivityId === l.predecessorActivityId && m.type === l.type && m.lagDays === l.lagDays));

export interface ChangeCounts { added: number; changed: number; removed: number }

export interface ChangeSet {
  body: SaveScheduleChangesBody;
  counts: ChangeCounts;
}

/** What differs between the plan as read and the working copy; null when nothing does (the save then sends nothing). */
export function buildChangeSet(copy: WorkingCopy): ChangeSet | null {
  const baseById = new Map(copy.base.activities.map((a) => [a.id, a]));
  const workingIds = new Set(copy.activities.map((a) => a.id));

  const activities: ScheduleActivityChange[] = [];
  let added = 0;
  let changed = 0;
  for (const a of copy.activities) {
    const original = baseById.get(a.id);
    if (!original) {
      added++;
      activities.push({ id: null, clientId: a.id, fields: Object.fromEntries(FIELDS.map(([name, read]) => [name, read(a)])) });
      continue;
    }
    const fields: Record<string, unknown> = {};
    for (const [name, read] of FIELDS) {
      const now = read(a);
      if (now !== read(original)) fields[name] = now;
    }
    if (Object.keys(fields).length > 0) activities.push({ id: a.id, clientId: null, fields });
  }

  const deleted = copy.base.activities.filter((a) => !workingIds.has(a.id)).map((a) => a.id);
  const deletedSet = new Set(deleted);

  const dependencies: ScheduleDependencyChange[] = [];
  const dependencyTouched = new Set<string>();
  for (const a of copy.activities) {
    const before = copy.base.dependencies.filter((d) => d.successorActivityId === a.id && !deletedSet.has(d.predecessorActivityId));
    const now = copy.dependencies.filter((d) => d.successorActivityId === a.id);
    if (sameLinks(before, now)) continue;
    const link = now[0];
    dependencies.push({ successorId: a.id, predecessorId: link?.predecessorActivityId ?? null, type: link?.type ?? 0, lagDays: link?.lagDays ?? 0 });
    dependencyTouched.add(a.id);
  }

  // Counted like the server: an activity is "changed" once however many of its fields (or its link) differ.
  const changedIds = new Set<string>(activities.filter((c) => c.id).map((c) => c.id as string));
  for (const id of dependencyTouched) if (baseById.has(id)) changedIds.add(id);
  changed = changedIds.size;

  if (added === 0 && changed === 0 && deleted.length === 0) return null;
  return {
    body: { projectId: copy.base.projectId, baseVersion: copy.base.version ?? '', activities, deletedActivityIds: deleted, dependencies },
    counts: { added, changed, removed: deleted.length },
  };
}

export const isDirty = (copy: WorkingCopy): boolean => buildChangeSet(copy) !== null;

// ------------------------------------------------------------------------------------------------ restoring a refused proposal

const FIELD_TO_ACTIVITY: Record<string, keyof BackendActivity> = {
  name: 'name', description: 'description', parentId: 'parentActivityId', responsibleUserId: 'responsibleUserId', approverUserId: 'approverUserId',
  durationDays: 'durationDays', manHours: 'manHours', weight: 'weight', isMilestone: 'isMilestone', cost: 'cost', importance: 'importance',
  complexity: 'complexity', position: 'position',
};

/**
 * Lays a saved change set (a refused proposal read back from the server) over a fresh copy, so it can be corrected and sent again.
 * New activities get fresh temporary ids; whatever no longer fits the current plan (an activity that has since gone) is skipped.
 */
export function applyChangeSet(
  copy: WorkingCopy,
  changes: { activities?: ScheduleActivityChange[]; deletedActivityIds?: string[]; dependencies?: ScheduleDependencyChange[] },
): WorkingCopy {
  const idOf = new Map<string, string>();
  let next = copy;
  const resolve = (ref: string | null | undefined): string | null => (ref ? idOf.get(ref) ?? ref : null);
  const known = (id: string) => next.activities.some((a) => a.id === id);

  for (const change of changes.activities ?? []) {
    if (!change.id && change.clientId) {
      const id = newTempId();
      idOf.set(change.clientId, id);
      next = addActivity(next, null, String(change.fields?.name ?? ''), id);
    } else if (change.id) {
      idOf.set(change.id, change.id);
    }
  }
  for (const change of changes.activities ?? []) {
    const id = change.id ?? (change.clientId ? idOf.get(change.clientId) : undefined);
    if (!id || !known(id)) continue;
    const patch: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(change.fields ?? {})) {
      const target = FIELD_TO_ACTIVITY[field];
      if (!target) continue;
      patch[target] = field === 'parentId' ? resolve(value as string | null) : value;
    }
    next = patchActivity(next, id, patch as Partial<BackendActivity>);
  }
  for (const id of changes.deletedActivityIds ?? []) if (known(id)) next = removeActivity(next, id);
  for (const link of changes.dependencies ?? []) {
    const successor = resolve(link.successorId);
    const predecessor = resolve(link.predecessorId);
    if (successor && known(successor) && (predecessor === null || known(predecessor))) next = setPredecessor(next, successor, predecessor, link.type, link.lagDays);
  }
  return next;
}

/**
 * New progress figures (a report was approved, someone corrected actual progress) go into BOTH the plan as read and the working copy
 * without touching any structural edit: progress is not part of what a schedule save sends.
 */
export function mergeProgress(copy: WorkingCopy, fresh: BackendPlan): WorkingCopy {
  const progress = new Map(fresh.activities.map((a) => [a.id, a]));
  const apply = (a: BackendActivity): BackendActivity => {
    const f = progress.get(a.id);
    return f ? { ...a, actualProgress: f.actualProgress, plannedProgress: f.plannedProgress } : a;
  };
  return { base: { ...copy.base, pending: fresh.pending, lastUnapplied: fresh.lastUnapplied, activities: copy.base.activities.map(apply) }, activities: copy.activities.map(apply), dependencies: copy.dependencies };
}
