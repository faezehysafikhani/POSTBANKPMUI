import type { ProjectActivity } from '../../types';
import { BackendDependency, BackendLevel } from '../backend/planning';
import { patchActivity, setPredecessor, type WorkingCopy } from './scheduleWorkingCopy';

const LEVEL: Record<string, number> = { Low: BackendLevel.Low, Medium: BackendLevel.Medium, High: BackendLevel.High };

/** The activity fields the schedule table and the details dialog can change (progress is reported through its own path). */
export const EDITABLE_FIELDS: (keyof ProjectActivity)[] = [
  'name', 'duration', 'weight', 'assignedToId', 'approver1Id', 'cost', 'manHour', 'importance', 'complexity', 'isMilestone', 'parentId',
  'prerequisiteId', 'prerequisiteType', 'lag',
];

/**
 * One edit made on a screen row (a ProjectActivity) laid on the working copy. Nothing is sent. The typed weight is the one stored only
 * when the project weighs by hand; with any other weighting the weight shown is worked out and is not an input.
 */
export function applyUiEdit(copy: WorkingCopy, id: string, field: keyof ProjectActivity, value: unknown, manualWeighting: boolean): WorkingCopy {
  switch (field) {
    case 'name': return patchActivity(copy, id, { name: String(value ?? '') });
    case 'duration': return patchActivity(copy, id, { durationDays: Math.max(0, Math.round(Number(value) || 0)) });
    case 'weight': return manualWeighting ? patchActivity(copy, id, { weight: Math.min(100, Math.max(0, Number(value) || 0)) }) : copy;
    case 'assignedToId': return patchActivity(copy, id, { responsibleUserId: value ? String(value) : null });
    case 'approver1Id': return patchActivity(copy, id, { approverUserId: value ? String(value) : null });
    case 'cost': return patchActivity(copy, id, { cost: Math.max(0, Number(value) || 0) });
    case 'manHour': return patchActivity(copy, id, { manHours: Math.max(0, Number(value) || 0) });
    case 'importance': return patchActivity(copy, id, { importance: LEVEL[String(value)] ?? BackendLevel.Medium });
    case 'complexity': return patchActivity(copy, id, { complexity: LEVEL[String(value)] ?? BackendLevel.Medium });
    case 'isMilestone': return patchActivity(copy, id, { isMilestone: !!value, ...(value ? { durationDays: 0 } : {}) });
    case 'parentId': return patchActivity(copy, id, { parentActivityId: value ? String(value) : null });
    case 'prerequisiteId': {
      const current = copy.dependencies.find((d) => d.successorActivityId === id);
      return setPredecessor(copy, id, value ? String(value) : null, current?.type ?? 0, current?.lagDays ?? 0);
    }
    case 'prerequisiteType': {
      const current = copy.dependencies.find((d) => d.successorActivityId === id);
      return current ? setPredecessor(copy, id, current.predecessorActivityId, BackendDependency[(value as keyof typeof BackendDependency) ?? 'FS'] ?? 0, current.lagDays) : copy;
    }
    case 'lag': {
      const current = copy.dependencies.find((d) => d.successorActivityId === id);
      return current ? setPredecessor(copy, id, current.predecessorActivityId, current.type, Math.round(Number(value) || 0)) : copy;
    }
    default: return copy;
  }
}
