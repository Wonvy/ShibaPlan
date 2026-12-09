import { RecurrenceFrequency, TaskItem, TaskRecurrence } from "../types";
import { uid } from "./storage";

const MS_PER_DAY = 24 * 60 * 60 * 1000;

const WEEKDAY_LABELS_ZH = ["日", "一", "二", "三", "四", "五", "六"];
const WEEKDAY_LABELS_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const ICS_BYDAY = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];

/** Display order Mon..Sun (1..6, 0) */
export const WEEKDAY_ORDER = [1, 2, 3, 4, 5, 6, 0] as const;

export function parseLocalDateKey(dateStr?: string): Date | null {
  if (!dateStr) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]) - 1;
  const d = Number(m[3]);
  const dt = new Date(y, mo, d);
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getFullYear() !== y ||
    dt.getMonth() !== mo ||
    dt.getDate() !== d
  ) {
    return null;
  }
  return dt;
}

export function formatLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

export function getTodayDateKey(): string {
  return formatLocalDateKey(new Date());
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

function daysInMonth(year: number, monthIndex: number): number {
  return new Date(year, monthIndex + 1, 0).getDate();
}

function addMonthsClamped(date: Date, months: number, anchorDay: number): Date {
  const totalMonths = date.getFullYear() * 12 + date.getMonth() + months;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12;
  const clampedDay = Math.min(anchorDay, daysInMonth(targetYear, targetMonth));
  return new Date(targetYear, targetMonth, clampedDay);
}

function addYearsClamped(
  date: Date,
  years: number,
  anchorMonth: number,
  anchorDay: number
): Date {
  const targetYear = date.getFullYear() + years;
  const clampedDay = Math.min(anchorDay, daysInMonth(targetYear, anchorMonth));
  return new Date(targetYear, anchorMonth, clampedDay);
}

function diffCalendarDays(a: Date, b: Date): number {
  const utcA = Date.UTC(a.getFullYear(), a.getMonth(), a.getDate());
  const utcB = Date.UTC(b.getFullYear(), b.getMonth(), b.getDate());
  return Math.round((utcA - utcB) / MS_PER_DAY);
}

/** Monday-start of the calendar week containing `date` */
function getWeekStartMonday(date: Date): Date {
  const offset = (date.getDay() + 6) % 7;
  return addDays(date, -offset);
}

export function normalizeRecurrence(
  rec?: TaskRecurrence | null
): TaskRecurrence | undefined {
  if (!rec) return undefined;
  const validFreq: RecurrenceFrequency[] = [
    "daily",
    "weekdays",
    "weekly",
    "monthly",
    "yearly",
  ];
  if (!validFreq.includes(rec.frequency)) return undefined;

  const interval =
    rec.frequency === "weekdays"
      ? 1
      : Math.max(1, Math.min(99, Math.floor(rec.interval || 1)));

  let weekdays: number[] | undefined;
  if (rec.frequency === "weekly" && Array.isArray(rec.weekdays)) {
    const cleaned = Array.from(
      new Set(
        rec.weekdays.filter(
          (d) => typeof d === "number" && Number.isInteger(d) && d >= 0 && d <= 6
        )
      )
    );
    if (cleaned.length > 0) {
      cleaned.sort(
        (a, b) =>
          WEEKDAY_ORDER.indexOf(a as (typeof WEEKDAY_ORDER)[number]) -
          WEEKDAY_ORDER.indexOf(b as (typeof WEEKDAY_ORDER)[number])
      );
      weekdays = cleaned;
    }
  }

  const endDate =
    rec.endDate && parseLocalDateKey(rec.endDate) ? rec.endDate.trim() : undefined;

  return {
    frequency: rec.frequency,
    ...(interval > 1 ? { interval } : {}),
    ...(weekdays ? { weekdays } : {}),
    ...(endDate ? { endDate } : {}),
  };
}

/**
 * Checks whether `candidateKey` (YYYY-MM-DD) is a valid occurrence of a task
 * anchored at `anchorKey` with `recurrence`.
 * Only matches dates `>= anchorKey` and `<= recurrence.endDate` (if set).
 */
export function matchesRecurrenceOnDate(
  anchorKey: string,
  recurrence: TaskRecurrence,
  candidateKey: string
): boolean {
  if (candidateKey < anchorKey) return false;
  if (recurrence.endDate && candidateKey > recurrence.endDate) return false;

  const anchor = parseLocalDateKey(anchorKey);
  const candidate = parseLocalDateKey(candidateKey);
  if (!anchor || !candidate) return false;

  const interval = Math.max(1, Math.floor(recurrence.interval || 1));

  switch (recurrence.frequency) {
    case "daily": {
      const diff = diffCalendarDays(candidate, anchor);
      return diff >= 0 && diff % interval === 0;
    }
    case "weekdays": {
      const dow = candidate.getDay();
      return dow >= 1 && dow <= 5;
    }
    case "weekly": {
      const targetDays =
        recurrence.weekdays && recurrence.weekdays.length > 0
          ? recurrence.weekdays
          : [anchor.getDay()];
      if (!targetDays.includes(candidate.getDay())) return false;
      const anchorMon = getWeekStartMonday(anchor);
      const candMon = getWeekStartMonday(candidate);
      const diffWeeks = Math.round(diffCalendarDays(candMon, anchorMon) / 7);
      return diffWeeks >= 0 && diffWeeks % interval === 0;
    }
    case "monthly": {
      const monthDiff =
        (candidate.getFullYear() - anchor.getFullYear()) * 12 +
        (candidate.getMonth() - anchor.getMonth());
      if (monthDiff < 0 || monthDiff % interval !== 0) return false;
      const expectedDay = Math.min(
        anchor.getDate(),
        daysInMonth(candidate.getFullYear(), candidate.getMonth())
      );
      return candidate.getDate() === expectedDay;
    }
    case "yearly": {
      const yearDiff = candidate.getFullYear() - anchor.getFullYear();
      if (yearDiff < 0 || yearDiff % interval !== 0) return false;
      if (candidate.getMonth() !== anchor.getMonth()) return false;
      const expectedDay = Math.min(
        anchor.getDate(),
        daysInMonth(candidate.getFullYear(), anchor.getMonth())
      );
      return candidate.getDate() === expectedDay;
    }
  }
}

/**
 * Computes the next occurrence date strictly after `max(currentDueDate, minAfterDate)`
 * so completing an overdue task jumps cleanly to the next upcoming cycle rather than
 * forcing the user to click through missed days.
 * Returns `null` if the recurrence has passed its `endDate`.
 */
export function getNextRecurrenceDate(
  currentDueDate: string,
  recurrence: TaskRecurrence,
  todayKey: string = getTodayDateKey()
): string | null {
  const anchor = parseLocalDateKey(currentDueDate);
  if (!anchor) return null;

  const minAfterStr = currentDueDate >= todayKey ? currentDueDate : todayKey;
  const minAfter = parseLocalDateKey(minAfterStr) ?? anchor;
  const interval = Math.max(1, Math.floor(recurrence.interval || 1));

  let candidate: Date;

  switch (recurrence.frequency) {
    case "daily": {
      if (interval === 1) {
        candidate = addDays(minAfter, 1);
      } else {
        const diff = diffCalendarDays(minAfter, anchor);
        const nextStep = Math.floor(Math.max(0, diff) / interval) + 1;
        candidate = addDays(anchor, nextStep * interval);
      }
      break;
    }
    case "weekdays": {
      let cur = addDays(minAfter, 1);
      while (cur.getDay() === 0 || cur.getDay() === 6) {
        cur = addDays(cur, 1);
      }
      candidate = cur;
      break;
    }
    case "weekly": {
      const targetDays =
        recurrence.weekdays && recurrence.weekdays.length > 0
          ? recurrence.weekdays
          : [anchor.getDay()];
      const anchorMon = getWeekStartMonday(anchor);
      let cur = addDays(minAfter, 1);
      // Bounded scan (at most interval * 7 + 14 days, safe cap 800 days)
      const maxDays = Math.max(21, interval * 7 + 14);
      let found: Date | null = null;
      for (let i = 0; i < maxDays; i++) {
        const candMon = getWeekStartMonday(cur);
        const diffWeeks = Math.round(diffCalendarDays(candMon, anchorMon) / 7);
        if (
          diffWeeks >= 0 &&
          diffWeeks % interval === 0 &&
          targetDays.includes(cur.getDay())
        ) {
          found = cur;
          break;
        }
        cur = addDays(cur, 1);
      }
      if (!found) return null;
      candidate = found;
      break;
    }
    case "monthly": {
      const anchorDay = anchor.getDate();
      let step = 1;
      const monthDiff =
        (minAfter.getFullYear() - anchor.getFullYear()) * 12 +
        (minAfter.getMonth() - anchor.getMonth());
      if (monthDiff > 0) {
        step = Math.max(1, Math.floor(monthDiff / interval));
      }
      candidate = addMonthsClamped(anchor, step * interval, anchorDay);
      while (formatLocalDateKey(candidate) <= minAfterStr) {
        step += 1;
        candidate = addMonthsClamped(anchor, step * interval, anchorDay);
      }
      break;
    }
    case "yearly": {
      const anchorMonth = anchor.getMonth();
      const anchorDay = anchor.getDate();
      let step = 1;
      const yearDiff = minAfter.getFullYear() - anchor.getFullYear();
      if (yearDiff > 0) {
        step = Math.max(1, Math.floor(yearDiff / interval));
      }
      candidate = addYearsClamped(
        anchor,
        step * interval,
        anchorMonth,
        anchorDay
      );
      while (formatLocalDateKey(candidate) <= minAfterStr) {
        step += 1;
        candidate = addYearsClamped(
          anchor,
          step * interval,
          anchorMonth,
          anchorDay
        );
      }
      break;
    }
  }

  const nextKey = formatLocalDateKey(candidate);
  if (recurrence.endDate && nextKey > recurrence.endDate) {
    return null;
  }
  return nextKey;
}

/**
 * Whether an active task occurs on a specific date `dateKey`
 * (either directly via `dueDate === dateKey`, or via its recurrence rule on or after `dueDate`).
 */
export function doesTaskOccurOnDate(task: TaskItem, dateKey: string): boolean {
  if (!task.dueDate) return false;
  if (task.dueDate === dateKey) return true;
  if (!task.recurrence || task.status === "done") return false;
  return matchesRecurrenceOnDate(task.dueDate, task.recurrence, dateKey);
}

/**
 * Whether an active recurring task has any occurrence within [startKey, endKey] (inclusive).
 */
export function hasRecurrenceInRange(
  task: TaskItem,
  startKey: string,
  endKey: string
): boolean {
  if (!task.dueDate || !task.recurrence || task.status === "done") return false;
  const start = parseLocalDateKey(startKey);
  const end = parseLocalDateKey(endKey);
  if (!start || !end) return false;
  let cur = start;
  for (let i = 0; i < 64; i++) {
    const k = formatLocalDateKey(cur);
    if (k > endKey) break;
    if (matchesRecurrenceOnDate(task.dueDate, task.recurrence, k)) return true;
    cur = addDays(cur, 1);
  }
  return false;
}

/**
 * Concise, human-readable label for badges and tooltips.
 */
export function formatRecurrenceLabel(
  recurrence?: TaskRecurrence,
  locale = "zh-CN"
): string {
  if (!recurrence) return "";
  const isEn = locale.toLowerCase().startsWith("en");
  const interval = Math.max(1, Math.floor(recurrence.interval || 1));

  if (isEn) {
    switch (recurrence.frequency) {
      case "daily":
        return interval === 1 ? "Daily" : `Every ${interval}d`;
      case "weekdays":
        return "Weekdays";
      case "weekly": {
        const days =
          recurrence.weekdays && recurrence.weekdays.length > 0
            ? recurrence.weekdays.map((d) => WEEKDAY_LABELS_EN[d]).join(", ")
            : "";
        if (interval === 1) {
          return days ? `Weekly · ${days}` : "Weekly";
        }
        return days ? `Every ${interval}w · ${days}` : `Every ${interval}w`;
      }
      case "monthly":
        return interval === 1 ? "Monthly" : `Every ${interval}mo`;
      case "yearly":
        return interval === 1 ? "Yearly" : `Every ${interval}y`;
    }
  }

  switch (recurrence.frequency) {
    case "daily":
      return interval === 1 ? "每天" : `每${interval}天`;
    case "weekdays":
      return "工作日";
    case "weekly": {
      const days =
        recurrence.weekdays && recurrence.weekdays.length > 0
          ? recurrence.weekdays.map((d) => WEEKDAY_LABELS_ZH[d]).join("、")
          : "";
      if (interval === 1) {
        return days ? `每周${days}` : "每周";
      }
      return days ? `每${interval}周(${days})` : `每${interval}周`;
    }
    case "monthly":
      return interval === 1 ? "每月" : `每${interval}月`;
    case "yearly":
      return interval === 1 ? "每年" : `每${interval}年`;
  }
}

/**
 * Converts a TaskRecurrence to an RFC 5545 RRULE value (without the `RRULE:` prefix).
 */
export function toIcsRrule(
  recurrence?: TaskRecurrence,
  isTimed = false
): string | undefined {
  if (!recurrence) return undefined;
  const interval = Math.max(1, Math.floor(recurrence.interval || 1));
  const parts: string[] = [];

  switch (recurrence.frequency) {
    case "daily":
      parts.push("FREQ=DAILY");
      if (interval > 1) parts.push(`INTERVAL=${interval}`);
      break;
    case "weekdays":
      parts.push("FREQ=WEEKLY");
      parts.push("BYDAY=MO,TU,WE,TH,FR");
      break;
    case "weekly":
      parts.push("FREQ=WEEKLY");
      if (interval > 1) parts.push(`INTERVAL=${interval}`);
      if (recurrence.weekdays && recurrence.weekdays.length > 0) {
        const byday = recurrence.weekdays
          .filter((d) => d >= 0 && d <= 6)
          .map((d) => ICS_BYDAY[d])
          .join(",");
        if (byday) parts.push(`BYDAY=${byday}`);
      }
      break;
    case "monthly":
      parts.push("FREQ=MONTHLY");
      if (interval > 1) parts.push(`INTERVAL=${interval}`);
      break;
    case "yearly":
      parts.push("FREQ=YEARLY");
      if (interval > 1) parts.push(`INTERVAL=${interval}`);
      break;
  }

  if (recurrence.endDate && /^\d{4}-\d{2}-\d{2}$/.test(recurrence.endDate)) {
    const compact = recurrence.endDate.replace(/-/g, "");
    parts.push(isTimed ? `UNTIL=${compact}T235959Z` : `UNTIL=${compact}`);
  }

  return parts.join(";");
}

export interface ToggleTaskDoneOptions {
  addedMinutes?: number;
  nowIso?: string;
  todayKey?: string;
}

export interface ToggleTaskDoneResult {
  tasks: TaskItem[];
  /** Present when a recurring task completed the current cycle and rolled forward */
  advancedTo?: string;
  /** True when a recurring task reached its endDate and completed permanently */
  finishedSeries?: boolean;
}

/**
 * Unified task completion handler used by KanbanBoard, Focus Timer, and CalendarView.
 * - Normal tasks toggle between `todo` and `done`.
 * - Active recurring tasks record a completed snapshot in history (without recurrence)
 *   and roll the recurring card forward to its next scheduled occurrence date.
 */
export function applyTaskToggleDone(
  tasks: TaskItem[],
  taskId: string,
  options: ToggleTaskDoneOptions = {}
): ToggleTaskDoneResult {
  const target = tasks.find((t) => t.id === taskId);
  if (!target) return { tasks };

  const addedMinutes = options.addedMinutes ?? 0;
  const nowIso = options.nowIso ?? new Date().toISOString();
  const todayKey = options.todayKey ?? getTodayDateKey();
  const markingDone = target.status !== "done";

  if (markingDone && target.recurrence) {
    const baseDue = target.dueDate || todayKey;
    const nextDue = getNextRecurrenceDate(baseDue, target.recurrence, todayKey);

    if (nextDue) {
      const completedSnapshot: TaskItem = {
        ...target,
        id: uid("task"),
        status: "done",
        dueDate: baseDue,
        actualMinutes: target.actualMinutes + addedMinutes,
        completedAt: nowIso,
        recurrence: undefined,
        recurrenceParentId: target.id,
        syncToCalendar: false,
        externalCalendarUid: undefined,
      };

      const rolledTask: TaskItem = {
        ...target,
        status: "todo",
        dueDate: nextDue,
        actualMinutes: 0,
        completedAt: undefined,
        completedCount: (target.completedCount ?? 0) + 1,
      };

      const updated = tasks.map((t) => (t.id === taskId ? rolledTask : t));
      return {
        tasks: [...updated, completedSnapshot],
        advancedTo: nextDue,
      };
    }

    // Reached endDate: finalize the recurring task as done
    return {
      tasks: tasks.map((t) =>
        t.id === taskId
          ? {
              ...t,
              status: "done" as const,
              actualMinutes: t.actualMinutes + addedMinutes,
              completedAt: nowIso,
              completedCount: (t.completedCount ?? 0) + 1,
            }
          : t
      ),
      finishedSeries: true,
    };
  }

  return {
    tasks: tasks.map((t) =>
      t.id === taskId
        ? {
            ...t,
            status: markingDone ? ("done" as const) : ("todo" as const),
            actualMinutes: t.actualMinutes + addedMinutes,
            completedAt: markingDone ? nowIso : undefined,
          }
        : t
    ),
  };
}
