/**
 * The project schedule, calculated in the browser.
 *
 * A line-by-line port of the backend's `ScheduleCalculator`, `WorkingDayAxis`, `ActivityWeighting`, `PlannedProgressCurve` and the
 * `ScheduleService` pass that weighs and numbers the result (WBS codes, rolled-up weight/cost/man-hours). It exists so that edits made in
 * the schedule tab - which live only in the browser until the user presses save - show their consequences (dates, float, critical
 * path, weights, planned/actual progress of every parent and of the project root) immediately and with the SAME formulas the server
 * uses. It invents no formula of its own. The server remains the authority: it recomputes from the stored plan on save.
 *
 * Time model (see the C# summary): everything runs on the working-day axis; a leaf occupies [S, S+d); dependencies become inequalities on
 * S; the forward pass takes the largest bound, the backward pass gives late dates and float. Dates are handled as whole day numbers
 * (days since 1970-01-01, UTC) so no time zone can move a date. Decimal arithmetic of the backend is reproduced with ordinary numbers
 * and the same "round half to even at 2 places" rule.
 */
import type { BackendActivity, BackendDependencyLink, BackendSchedule, BackendScheduledActivity, BackendWaterfallSettings } from '../backend/planning';

const MAX_DURATION_DAYS = 36_500;
const MAX_INDEX = 30_000;
const MAX_SCAN_DAYS = 200_000;
const DAY_MS = 86_400_000;

// Backend enum numbers (kept local so this file stays free of runtime imports).
const FS = 0;
const SS = 1;
const FF = 2;
const MANUAL = 0;
const TIME = 1;
const COST = 2;
const COMPLEXITY = 3;
const STORED = 0;
const ZERO_HUNDRED = 2;

// ------------------------------------------------------------------------------------------------ dates

export function parseDay(iso: string): number {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number);
  return Math.floor(Date.UTC(y, m - 1, d) / DAY_MS);
}

export function formatDay(day: number): string {
  return new Date(day * DAY_MS).toISOString().slice(0, 10);
}

export function todayUtcIso(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

/** Math.Round(value, 2) of the backend (decimal, half to even). */
export function round2(value: number): number {
  const scaled = value * 100;
  const floor = Math.floor(scaled);
  const diff = scaled - floor;
  let rounded: number;
  if (Math.abs(diff - 0.5) < 1e-9) {
    rounded = floor % 2 === 0 ? floor : floor + 1;
  } else {
    rounded = Math.round(scaled);
  }
  return rounded / 100;
}

/** Math.Round(value) of the backend (decimal, half to even). */
export function round0(value: number): number {
  const floor = Math.floor(value);
  const diff = value - floor;
  if (Math.abs(diff - 0.5) < 1e-9) return floor % 2 === 0 ? floor : floor + 1;
  return Math.round(value);
}

// ------------------------------------------------------------------------------------------------ calendar and axis

export interface WorkCalendar {
  /** First day of the mask (ISO), or null when every day is a working day. */
  from: string | null;
  /** One character per day from `from`: '1' working, '0' not. */
  mask: string | null;
}

export const ALL_DAYS: WorkCalendar = { from: null, mask: null };

function calendarFn(calendar: WorkCalendar): (day: number) => boolean {
  if (!calendar.mask || !calendar.from) return () => true;
  const from = parseDay(calendar.from);
  const mask = calendar.mask;
  // A day outside the mask the server sent (before its first day, or past the end) counts as a working day.
  return (day) => {
    const i = day - from;
    return i < 0 || i >= mask.length ? true : mask.charCodeAt(i) === 49;
  };
}

class WorkingDayAxis {
  readonly days: number[] = [];
  private cursor: number;
  private scanned = 0;

  constructor(private readonly isWorking: (day: number) => boolean, readonly baseDate: number) {
    this.cursor = baseDate;
    this.ensureCount(1);
  }

  dateAt(index: number): number {
    index = Math.max(index, 0);
    this.ensureCount(index + 1);
    return this.days[index];
  }

  indexOf(date: number): number {
    if (date <= this.days[0]) return 0;
    while (this.days[this.days.length - 1] < date) this.ensureCount(this.days.length + 1);
    let low = 0;
    let high = this.days.length - 1;
    while (low < high) {
      const middle = (low + high) >> 1;
      if (this.days[middle] < date) low = middle + 1;
      else high = middle;
    }
    return low;
  }

  workingDaysThrough(date: number): number {
    return date < this.days[0] ? 0 : this.indexOf(date) + (this.isWorking(date) ? 1 : 0);
  }

  workingDaysBetween(start: number, end: number): number {
    if (end < start) return 0;
    return Math.max(this.workingDaysThrough(end) - this.indexOf(start), 0);
  }

  private ensureCount(count: number): void {
    if (count > MAX_INDEX) throw new ScheduleError('The schedule extends beyond the supported range.');
    while (this.days.length < count) {
      if (this.scanned++ > MAX_SCAN_DAYS) throw new ScheduleError('The work calendar has no working days.');
      if (this.isWorking(this.cursor)) {
        this.days.push(this.cursor);
        this.scanned = 0;
      }
      this.cursor += 1;
    }
  }
}

export class ScheduleError extends Error {}

// ------------------------------------------------------------------------------------------------ inputs and outputs

/** What the calculation reads of an activity (a subset of the stored activity). */
export interface CalcActivity {
  id: string;
  parentActivityId: string | null;
  name: string;
  isMilestone: boolean;
  durationDays: number | null;
  startDate: string | null;
  endDate: string | null;
  weight: number;
  plannedProgress: number;
  actualProgress: number;
  cost: number | null;
  manHours: number | null;
  /** 0 low, 1 medium, 2 high. */
  complexity: number;
  /** Sibling order: Position, then the order the list is in (the server sends it by position, creation, name). */
  position: number;
}

export type CalcLink = Pick<BackendDependencyLink, 'predecessorActivityId' | 'successorActivityId' | 'type' | 'lagDays'>;
export type CalcSettings = Pick<BackendWaterfallSettings, 'weighting' | 'timeFactor' | 'costFactor' | 'complexityFactor' | 'plannedProgress'>;

export interface CalcContext {
  /** The project's own start date (ISO) or null. */
  projectStart: string | null;
  /** Today, UTC (ISO). */
  today: string;
  calendar: WorkCalendar;
  /** The server option "a group's weight is the sum of its children's". */
  rollUpSummaryWeights: boolean;
  /** Carried over from the server's plan: only meaningful for a project already sent or approved. */
  weightsTotalNot100?: number | null;
}

export type CalcResult = { ok: true; schedule: BackendSchedule } | { ok: false; error: string };

interface Scheduled {
  id: string;
  parentId: string | null;
  name: string;
  isSummary: boolean;
  isMilestone: boolean;
  start: number;
  finish: number;
  durationDays: number;
  lateStart: number;
  lateFinish: number;
  totalFloat: number;
  isCritical: boolean;
  planned: number;
  actual: number;
  startIndex: number;
  finishIndex: number;
  usedDefaultDuration: boolean;
  weight: number;
  freeFloat: number;
}

interface Input {
  id: string;
  parentId: string | null;
  name: string;
  isMilestone: boolean;
  durationDays: number | null;
  startDate: number | null;
  endDate: number | null;
  weight: number;
  planned: number;
  actual: number;
}

interface Link {
  pred: string;
  succ: string;
  type: number;
  lag: number;
}

interface FirstPassResult {
  projectStart: number;
  projectFinish: number;
  projectDuration: number;
  activities: Scheduled[];
  criticalPath: string[];
  planned: number;
  actual: number;
  axis: WorkingDayAxis;
}

// ------------------------------------------------------------------------------------------------ the calculator

/** Progress of a group of siblings: by stated weights when any is given, else by duration, else equally. */
export function rollup(items: { weight: number; duration: number; planned: number; actual: number }[]): { planned: number; actual: number } {
  if (items.length === 0) return { planned: 0, actual: 0 };
  const totalWeight = items.reduce((s, i) => s + i.weight, 0);
  const totalDuration = items.reduce((s, i) => s + i.duration, 0);
  const weightOf = totalWeight > 0 ? (i: (typeof items)[number]) => i.weight : totalDuration > 0 ? (i: (typeof items)[number]) => i.duration : () => 1;
  const total = items.reduce((s, i) => s + weightOf(i), 0);
  return {
    planned: round2(items.reduce((s, i) => s + weightOf(i) * i.planned, 0) / total),
    actual: round2(items.reduce((s, i) => s + weightOf(i) * i.actual, 0) / total),
  };
}

function effectiveParents(activities: Input[], byId: Map<string, Input>): Map<string, string | null> {
  const parentOf = new Map<string, string | null>();
  for (const a of activities) {
    parentOf.set(a.id, a.parentId && a.parentId !== a.id && byId.has(a.parentId) ? a.parentId : null);
  }
  for (const a of activities) {
    const seen = new Set<string>([a.id]);
    for (let cursor = parentOf.get(a.id) ?? null; cursor !== null; cursor = parentOf.get(cursor) ?? null) {
      if (cursor === a.id) {
        parentOf.set(a.id, null);
        break;
      }
      if (seen.has(cursor)) break;
      seen.add(cursor);
    }
  }
  return parentOf;
}

function depthOf(id: string, parentOf: Map<string, string | null>): number {
  let depth = 0;
  for (let cursor = parentOf.get(id) ?? null; cursor !== null; cursor = parentOf.get(cursor) ?? null) depth++;
  return depth;
}

function topologicalOrder(nodes: string[], links: Link[]): string[] | null {
  const known = new Set(nodes);
  const incoming = new Map<string, number>(nodes.map((n) => [n, 0]));
  const outgoing = new Map<string, string[]>(nodes.map((n) => [n, []]));
  for (const l of links) {
    if (!known.has(l.pred) || !known.has(l.succ)) continue;
    outgoing.get(l.pred)!.push(l.succ);
    incoming.set(l.succ, incoming.get(l.succ)! + 1);
  }
  const ready = nodes.filter((n) => incoming.get(n) === 0);
  const order: string[] = [];
  for (let head = 0; head < ready.length; head++) {
    const node = ready[head];
    order.push(node);
    for (const next of outgoing.get(node)!) {
      const left = incoming.get(next)! - 1;
      incoming.set(next, left);
      if (left === 0) ready.push(next);
    }
  }
  return order.length === nodes.length ? order : null;
}

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
  const map = new Map<string, T[]>();
  for (const item of items) {
    const k = key(item);
    const list = map.get(k);
    if (list) list.push(item);
    else map.set(k, [item]);
  }
  return map;
}

function compute(activities: Input[], links: Link[], isWorking: (d: number) => boolean, projectStart: number | null, today: number): FirstPassResult {
  if (activities.some((a) => (a.durationDays ?? 0) > MAX_DURATION_DAYS)) {
    throw new ScheduleError(`An activity's duration cannot exceed ${MAX_DURATION_DAYS} days.`);
  }

  const byId = new Map(activities.map((a) => [a.id, a]));
  const parentOf = effectiveParents(activities, byId);
  const childrenOf = groupBy(activities.filter((a) => parentOf.get(a.id) !== null), (a) => parentOf.get(a.id)!);
  const leaves = activities.filter((a) => !childrenOf.has(a.id));

  const dates: number[] = [];
  for (const a of activities) {
    if (a.startDate !== null) dates.push(a.startDate);
    if (a.endDate !== null) dates.push(a.endDate);
  }
  if (projectStart !== null) dates.push(projectStart);
  const baseDate = dates.length > 0 ? dates.reduce((m, d) => (d < m ? d : m), dates[0]) : today;
  const axis = new WorkingDayAxis(isWorking, baseDate);
  const projectStartIndex = axis.indexOf(projectStart ?? baseDate);

  const duration = new Map<string, number>();
  const defaulted = new Set<string>();
  for (const leaf of leaves) {
    if (leaf.isMilestone) duration.set(leaf.id, 0);
    else if (leaf.durationDays !== null) duration.set(leaf.id, Math.max(leaf.durationDays, 0));
    else if (leaf.startDate !== null && leaf.endDate !== null) duration.set(leaf.id, Math.max(axis.workingDaysBetween(leaf.startDate, leaf.endDate), 1));
    else {
      duration.set(leaf.id, 1);
      defaulted.add(leaf.id);
    }
  }

  const leafIds = new Set(leaves.map((l) => l.id));
  const usable = links.filter((l) => l.pred !== l.succ && leafIds.has(l.pred) && leafIds.has(l.succ));
  const order = topologicalOrder(leaves.map((l) => l.id), usable);
  if (order === null) throw new ScheduleError('The dependencies contain a circular reference.');

  const incoming = groupBy(usable, (l) => l.succ);
  const outgoing = groupBy(usable, (l) => l.pred);

  // forward pass
  const start = new Map<string, number>();
  const finish = new Map<string, number>();
  for (const id of order) {
    const activity = byId.get(id)!;
    const length = duration.get(id)!;
    let s: number;
    const inbound = incoming.get(id);
    if (!inbound) {
      const anchor = activity.startDate !== null ? axis.indexOf(activity.startDate) : projectStartIndex;
      s = activity.isMilestone ? anchor + 1 : anchor;
    } else {
      s = Math.max(...inbound.map((l) => {
        switch (l.type) {
          case FS: return finish.get(l.pred)! + l.lag;
          case SS: return start.get(l.pred)! + l.lag;
          case FF: return finish.get(l.pred)! + l.lag - length;
          default: return start.get(l.pred)! + l.lag - length;
        }
      }));
      s = Math.max(s, activity.isMilestone ? 1 : 0);
    }
    start.set(id, s);
    finish.set(id, s + length);
  }

  const projectFinishIndex = leaves.length === 0 ? 0 : Math.max(...leaves.map((l) => finish.get(l.id)!));

  // backward pass
  const lateStart = new Map<string, number>();
  const lateFinish = new Map<string, number>();
  for (const id of [...order].reverse()) {
    const length = duration.get(id)!;
    let lf = projectFinishIndex;
    for (const l of outgoing.get(id) ?? []) {
      const j = l.succ;
      switch (l.type) {
        case FS: lf = Math.min(lf, lateStart.get(j)! - l.lag); break;
        case SS: lf = Math.min(lf, lateStart.get(j)! - l.lag + length); break;
        case FF: lf = Math.min(lf, lateFinish.get(j)! - l.lag); break;
        default: lf = Math.min(lf, lateFinish.get(j)! - l.lag + length); break;
      }
    }
    lateFinish.set(id, lf);
    lateStart.set(id, lf - length);
  }

  const freeFloatOf = (id: string): number => {
    const outbound = outgoing.get(id);
    if (!outbound || outbound.length === 0) return Math.max(lateStart.get(id)! - start.get(id)!, 0);
    return Math.max(Math.min(...outbound.map((l) => {
      switch (l.type) {
        case FS: return start.get(l.succ)! - (finish.get(id)! + l.lag);
        case SS: return start.get(l.succ)! - (start.get(id)! + l.lag);
        case FF: return finish.get(l.succ)! - (finish.get(id)! + l.lag);
        default: return finish.get(l.succ)! - (start.get(id)! + l.lag);
      }
    })), 0);
  };

  // results per leaf
  const scheduled = new Map<string, Scheduled>();
  for (const leaf of leaves) {
    const id = leaf.id;
    const length = duration.get(id)!;
    const floatDays = Math.max(lateStart.get(id)! - start.get(id)!, 0);
    const dateOfStart = (index: number) => (leaf.isMilestone ? axis.dateAt(index - 1) : axis.dateAt(index));
    const dateOfFinish = (index: number) => axis.dateAt(index - 1);
    scheduled.set(id, {
      id, parentId: parentOf.get(id) ?? null, name: leaf.name, isSummary: false, isMilestone: leaf.isMilestone,
      start: dateOfStart(start.get(id)!),
      finish: leaf.isMilestone ? dateOfStart(start.get(id)!) : dateOfFinish(finish.get(id)!),
      durationDays: length,
      lateStart: dateOfStart(Math.max(lateStart.get(id)!, leaf.isMilestone ? 1 : 0)),
      lateFinish: leaf.isMilestone ? dateOfStart(Math.max(lateStart.get(id)!, 1)) : dateOfFinish(lateFinish.get(id)!),
      totalFloat: floatDays, isCritical: floatDays === 0,
      planned: leaf.planned, actual: leaf.actual,
      startIndex: start.get(id)!, finishIndex: finish.get(id)!, usedDefaultDuration: defaulted.has(id), weight: leaf.weight,
      freeFloat: freeFloatOf(id),
    });
  }

  // summaries, deepest first, and the progress roll-up
  const leafDuration = new Map(duration);
  const depth = new Map(activities.map((a) => [a.id, depthOf(a.id, parentOf)]));
  const nodes = activities.filter((a) => childrenOf.has(a.id)).sort((a, b) => depth.get(b.id)! - depth.get(a.id)!);
  for (const node of nodes) {
    const kids = childrenOf.get(node.id)!;
    const children = kids.map((k) => scheduled.get(k.id)!);
    const { planned, actual } = rollup(kids.map((k) => ({
      weight: k.weight, duration: leafDuration.get(k.id)!, planned: scheduled.get(k.id)!.planned, actual: scheduled.get(k.id)!.actual,
    })));
    leafDuration.set(node.id, kids.reduce((s, k) => s + leafDuration.get(k.id)!, 0));
    const first = Math.min(...children.map((c) => c.start));
    const last = Math.max(...children.map((c) => c.finish));
    scheduled.set(node.id, {
      id: node.id, parentId: parentOf.get(node.id) ?? null, name: node.name, isSummary: true, isMilestone: false,
      start: first, finish: last, durationDays: axis.workingDaysBetween(first, last),
      lateStart: Math.min(...children.map((c) => c.lateStart)), lateFinish: Math.max(...children.map((c) => c.lateFinish)),
      totalFloat: Math.min(...children.map((c) => c.totalFloat)), isCritical: children.some((c) => c.isCritical),
      planned, actual,
      startIndex: Math.min(...children.map((c) => c.startIndex)), finishIndex: Math.max(...children.map((c) => c.finishIndex)),
      usedDefaultDuration: false, weight: node.weight, freeFloat: Math.min(...children.map((c) => c.freeFloat)),
    });
  }

  const ordered = [...scheduled.values()].sort((a, b) => a.startIndex - b.startIndex || (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const criticalPath = ordered.filter((a) => !a.isSummary && a.isCritical).map((a) => a.id);

  const topLevel = activities.filter((a) => parentOf.get(a.id) === null);
  const project = rollup(topLevel.map((a) => ({
    weight: a.weight, duration: leafDuration.get(a.id)!, planned: scheduled.get(a.id)!.planned, actual: scheduled.get(a.id)!.actual,
  })));

  const projectBegin = ordered.length > 0 ? Math.min(...ordered.map((a) => a.start)) : axis.dateAt(projectStartIndex);
  const projectEnd = ordered.length > 0 ? Math.max(...ordered.map((a) => a.finish)) : projectBegin;
  return {
    projectStart: projectBegin, projectFinish: projectEnd, projectDuration: axis.workingDaysBetween(projectBegin, projectEnd),
    activities: ordered, criticalPath, planned: project.planned, actual: project.actual, axis,
  };
}

/** ActivityWeighting.Compute: each leaf's percent share by time, cost, complexity or a blend. */
function weigh(
  leaves: { id: string; duration: number; cost: number; complexity: number }[],
  mode: number, timeFactor: number, costFactor: number, complexityFactor: number,
): Map<string, number> {
  const result = new Map(leaves.map((l) => [l.id, 0]));
  if (mode === MANUAL || leaves.length === 0) return result;
  const score = (level: number) => (level === 0 ? 1 : level === 2 ? 3 : 2);
  const totalDuration = leaves.reduce((s, l) => s + l.duration, 0);
  const totalCost = leaves.reduce((s, l) => s + l.cost, 0);
  const totalScore = leaves.reduce((s, l) => s + score(l.complexity), 0);
  const share = (value: number, total: number) => (total > 0 ? (value / total) * 100 : 0);
  for (const leaf of leaves) {
    const time = share(leaf.duration, totalDuration);
    const cost = share(leaf.cost, totalCost);
    const complexity = share(score(leaf.complexity), totalScore);
    result.set(leaf.id, mode === TIME ? time : mode === COST ? cost : mode === COMPLEXITY ? complexity
      : (time * timeFactor + cost * costFactor + complexity * complexityFactor) / 100);
  }
  return result;
}

/** PlannedProgressCurve.AllAt: planned progress of every activity once `today` is over. */
function plannedAt(result: FirstPassResult, mode: number, today: number): { all: Map<string, number>; project: number } {
  const byId = new Map(result.activities.map((a) => [a.id, a]));
  const childrenOf = groupBy(result.activities.filter((a) => a.parentId !== null), (a) => a.parentId!);
  const topLevel = result.activities.filter((a) => a.parentId === null).map((a) => a.id);
  const leafDuration = new Map<string, number>();
  const leafDurationOf = (id: string): number => {
    const known = leafDuration.get(id);
    if (known !== undefined) return known;
    const kids = childrenOf.get(id);
    const total = kids ? kids.reduce((s, k) => s + leafDurationOf(k.id), 0) : byId.get(id)!.durationDays;
    leafDuration.set(id, total);
    return total;
  };
  for (const a of result.activities) leafDurationOf(a.id);

  const completed = result.axis.workingDaysThrough(today);
  const of = (id: string): number => {
    const kids = childrenOf.get(id);
    if (kids) return group(kids.map((k) => k.id));
    const leaf = byId.get(id)!;
    if (leaf.isMilestone || leaf.durationDays === 0) return completed >= leaf.startIndex ? 100 : 0;
    if (mode === ZERO_HUNDRED) return completed >= leaf.finishIndex ? 100 : 0;
    const fraction = (completed - leaf.startIndex) / leaf.durationDays;
    return Math.min(Math.max(fraction, 0), 1) * 100;
  };
  const group = (ids: string[]): number =>
    rollup(ids.map((id) => ({ weight: byId.get(id)!.weight, duration: leafDuration.get(id)!, planned: of(id), actual: 0 }))).planned;

  return { all: new Map(result.activities.map((a) => [a.id, of(a.id)])), project: group(topLevel) };
}

/** Calculates the whole plan's schedule, as the backend's `ScheduleDto` (WBS codes, levels, rolled-up weight/cost/man-hours included). */
export function computeSchedule(
  activities: CalcActivity[], links: CalcLink[], settings: CalcSettings, context: CalcContext,
): CalcResult {
  try {
    return { ok: true, schedule: computeOrThrow(activities, links, settings, context) };
  } catch (error) {
    if (error instanceof ScheduleError) return { ok: false, error: error.message };
    throw error;
  }
}

function computeOrThrow(activities: CalcActivity[], links: CalcLink[], settings: CalcSettings, context: CalcContext): BackendSchedule {
  const isWorking = calendarFn(context.calendar);
  const today = parseDay(context.today);
  const projectStart = context.projectStart ? parseDay(context.projectStart) : null;
  const entity = new Map(activities.map((a) => [a.id, a]));
  const toInput = (a: CalcActivity): Input => ({
    id: a.id, parentId: a.parentActivityId, name: a.name, isMilestone: a.isMilestone, durationDays: a.durationDays,
    startDate: a.startDate ? parseDay(a.startDate) : null, endDate: a.endDate ? parseDay(a.endDate) : null,
    weight: a.weight, planned: a.plannedProgress, actual: a.actualProgress,
  });
  let inputs = activities.map(toInput);
  const calcLinks: Link[] = links.map((l) => ({ pred: l.predecessorActivityId, succ: l.successorActivityId, type: l.type, lag: l.lagDays }));

  let result = compute(inputs, calcLinks, isWorking, projectStart, today);

  // How the project weighs its activities (and whether groups count for what is inside them): from the durations the first pass found.
  if (context.rollUpSummaryWeights || settings.weighting !== MANUAL) {
    const scheduled = new Map(result.activities.map((a) => [a.id, a]));
    const leaves = result.activities.filter((a) => !a.isSummary);
    const weights = new Map<string, number>();
    if (settings.weighting === MANUAL) {
      for (const leaf of leaves) weights.set(leaf.id, entity.get(leaf.id)!.weight);
    } else {
      const computed = weigh(
        leaves.map((l) => ({ id: l.id, duration: l.durationDays, cost: entity.get(l.id)!.cost ?? 0, complexity: entity.get(l.id)!.complexity })),
        settings.weighting, settings.timeFactor, settings.costFactor, settings.complexityFactor);
      for (const [id, weight] of computed) weights.set(id, weight);
    }
    const children = groupBy(result.activities.filter((a) => a.parentId !== null), (a) => a.parentId!);
    const weightOf = (id: string): number => {
      const known = weights.get(id);
      if (known !== undefined) return known;
      const kids = children.get(id);
      const sum = kids ? kids.reduce((s, k) => s + weightOf(k.id), 0) : 0;
      weights.set(id, sum);
      return sum;
    };
    void scheduled;
    inputs = inputs.map((i) => ({ ...i, weight: weightOf(i.id) }));
    result = compute(inputs, calcLinks, isWorking, projectStart, today);
  }

  if (settings.plannedProgress !== STORED) {
    const curve = plannedAt(result, settings.plannedProgress, today);
    result = {
      ...result,
      activities: result.activities.map((a) => ({ ...a, planned: round2(curve.all.get(a.id)!) })),
      planned: round2(curve.project),
    };
  }

  const warnings = result.activities
    .filter((a) => a.usedDefaultDuration)
    .map((a) => `'${a.name}' has no duration or dates; one day is assumed.`);

  return toSchedule(result, activities, entity, settings, context, warnings);
}

function toSchedule(
  result: FirstPassResult, activities: CalcActivity[], entity: Map<string, CalcActivity>, _settings: CalcSettings,
  context: CalcContext, warnings: string[],
): BackendSchedule {
  const scheduled = new Map(result.activities.map((a) => [a.id, a]));
  const childrenOf = groupBy(result.activities.filter((a) => a.parentId !== null), (a) => a.parentId!);
  // WBS codes follow the order activities were placed in (position, then the list's own order), not the order they start in.
  const listIndex = new Map(activities.map((a, i) => [a.id, i]));
  const ordered = (ids: string[]) =>
    [...ids].sort((a, b) =>
      entity.get(a)!.position - entity.get(b)!.position
      || listIndex.get(a)! - listIndex.get(b)!
      || (scheduled.get(a)!.name < scheduled.get(b)!.name ? -1 : scheduled.get(a)!.name > scheduled.get(b)!.name ? 1 : 0));

  const wbs = new Map<string, { code: string; level: number }>();
  const number = (ids: string[], prefix: string, level: number) => {
    let index = 1;
    for (const id of ordered(ids)) {
      const code = prefix.length === 0 ? `${index}` : `${prefix}.${index}`;
      wbs.set(id, { code, level });
      const kids = childrenOf.get(id);
      if (kids) number(kids.map((k) => k.id), code, level + 1);
      index++;
    }
  };
  number(result.activities.filter((a) => a.parentId === null).map((a) => a.id), '', 1);

  const rolled = new Map<string, { weight: number; cost: number; manHours: number }>();
  const roll = (id: string): { weight: number; cost: number; manHours: number } => {
    const known = rolled.get(id);
    if (known) return known;
    const kids = childrenOf.get(id);
    let value: { weight: number; cost: number; manHours: number };
    if (kids) {
      const parts = kids.map((k) => roll(k.id));
      value = { weight: parts.reduce((s, p) => s + p.weight, 0), cost: parts.reduce((s, p) => s + p.cost, 0), manHours: parts.reduce((s, p) => s + p.manHours, 0) };
    } else {
      const e = entity.get(id);
      value = { weight: scheduled.get(id)!.weight, cost: e?.cost ?? 0, manHours: e?.manHours ?? 0 };
    }
    rolled.set(id, value);
    return value;
  };

  const map = (a: Scheduled): BackendScheduledActivity => {
    const { weight, cost, manHours } = roll(a.id);
    const w = wbs.get(a.id) ?? { code: '', level: 1 };
    return {
      id: a.id, parentActivityId: a.parentId, name: a.name, isSummary: a.isSummary, isMilestone: a.isMilestone,
      start: formatDay(a.start), finish: formatDay(a.finish), durationDays: a.durationDays,
      lateStart: formatDay(a.lateStart), lateFinish: formatDay(a.lateFinish), totalFloatDays: a.totalFloat, freeFloatDays: a.freeFloat,
      isCritical: a.isCritical, plannedProgress: a.planned, actualProgress: a.actual,
      wbsCode: w.code, level: w.level, weight, cost, manHours,
    };
  };

  return {
    projectId: '',
    projectStart: formatDay(result.projectStart),
    projectFinish: formatDay(result.projectFinish),
    projectDurationDays: result.projectDuration,
    plannedProgress: result.planned,
    actualProgress: result.actual,
    criticalPath: result.criticalPath,
    activities: result.activities.map(map),
    warnings,
    weightsTotalNot100: context.weightsTotalNot100 ?? null,
  };
}
