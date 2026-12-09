import {
  BoardColumn,
  CalendarSyncConfig,
  COLUMN_COLORS,
  EFFORT_MINUTES,
  MemoItem,
  ProjectItem,
  TaskItem,
  WorkspaceData,
} from "../types";
import { createDefaultCalendarSyncConfig, isTauriRuntime, uid } from "./storage";
import { toIcsRrule } from "./recurrence";

export const DEFAULT_ICLOUD_CALDAV_URL = "https://caldav.icloud.com";

export interface CalDavCalendarInfo {
  url: string;
  displayName: string;
  color?: string | null;
  supportsVevent: boolean;
}

export interface CalDavDiscoveryResult {
  principalUrl: string;
  calendarHomeUrl: string;
  calendars: CalDavCalendarInfo[];
}

export interface CalendarSyncEventInput {
  uid: string;
  summary: string;
  description?: string;
  dueDate: string; // YYYY-MM-DD
  startTime?: string; // HH:mm
  durationMinutes?: number;
  reminderMinutes?: number;
  allDayReminderHour?: number;
  category?: string;
  completed: boolean;
  sourceKind: "task" | "memo";
  rrule?: string;
}

export interface PulledCalendarEvent {
  uid: string;
  action: "upsert" | "deleted";
  summary: string;
  description?: string | null;
  dueDate: string;
  startTime?: string | null;
  durationMinutes?: number | null;
  href: string;
  etag?: string | null;
}

export interface CalDavSyncResult {
  ok: boolean;
  createdOrUpdated: number;
  deleted: number;
  unchanged: number;
  pulledUpserted: number;
  pulledDeleted: number;
  failed: number;
  errors: string[];
  pulledEvents: PulledCalendarEvent[];
  syncedAt: string;
}

export function getCalendarSyncConfig(
  workspace: WorkspaceData
): CalendarSyncConfig {
  return workspace.settings.calendarSync ?? createDefaultCalendarSyncConfig();
}

export function isCalendarSyncConfigured(config: CalendarSyncConfig): boolean {
  return Boolean(
    config.enabled &&
      config.serverUrl.trim() &&
      config.username.trim() &&
      config.password &&
      config.calendarUrl.trim()
  );
}

/**
 * Determine whether a task is selected for calendar sync (regardless of completedBehavior).
 * Explicit task.syncToCalendar (true/false) overrides automatic rule filters.
 */
export function isTaskSelectedForCalendar(
  task: TaskItem,
  config: CalendarSyncConfig
): boolean {
  if (!task.dueDate) return false;
  if (task.syncToCalendar === true) return true;
  if (task.syncToCalendar === false) return false;
  if (config.autoSyncColumnIds.includes(task.columnId)) return true;
  if (task.projectId && config.autoSyncProjectIds.includes(task.projectId)) {
    return true;
  }
  return false;
}

/**
 * Determine whether a task will actively be pushed to system calendar (respecting completedBehavior).
 */
export function isTaskActivelySynced(
  task: TaskItem,
  config: CalendarSyncConfig
): boolean {
  if (!isTaskSelectedForCalendar(task, config)) return false;
  if (task.status === "done" && config.completedBehavior === "remove") {
    return false;
  }
  return true;
}

export function isMemoSelectedForCalendar(
  memo: MemoItem,
  config: CalendarSyncConfig
): boolean {
  if (!memo.expiresAt) return false;
  if (memo.syncToCalendar === true) return true;
  if (memo.syncToCalendar === false) return false;
  return Boolean(config.autoSyncExpiringMemos);
}

export function computeDurationFromTimes(
  startTime?: string,
  endTime?: string
): number | undefined {
  if (!startTime || !endTime) return undefined;
  const sm = /^(\d{1,2}):(\d{2})/.exec(startTime.trim());
  const em = /^(\d{1,2}):(\d{2})/.exec(endTime.trim());
  if (!sm || !em) return undefined;
  const startTotal = Number(sm[1]) * 60 + Number(sm[2]);
  const endTotal = Number(em[1]) * 60 + Number(em[2]);
  const diff = endTotal - startTotal;
  if (diff >= 15 && diff <= 24 * 60) return diff;
  return undefined;
}

export function computeEndTimeFromDuration(
  startTime?: string,
  durationMinutes?: number | null
): string | undefined {
  if (!startTime || !durationMinutes || durationMinutes <= 0) return undefined;
  const sm = /^(\d{1,2}):(\d{2})/.exec(startTime.trim());
  if (!sm) return undefined;
  const startTotal = Number(sm[1]) * 60 + Number(sm[2]);
  const endTotal = startTotal + Math.round(durationMinutes);
  if (endTotal >= 24 * 60) return undefined;
  const hh = String(Math.floor(endTotal / 60)).padStart(2, "0");
  const mm = String(endTotal % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

export function formatTaskTimeRange(
  startTime?: string,
  endTime?: string
): string {
  if (!startTime) return "";
  return endTime ? `${startTime}–${endTime}` : startTime;
}

export function buildTaskCalendarEvent(
  task: TaskItem,
  config: CalendarSyncConfig,
  columnMap: Map<string, BoardColumn>,
  projectMap: Map<string, ProjectItem>
): CalendarSyncEventInput | null {
  if (!task.dueDate) return null;
  const col = columnMap.get(task.columnId);
  const project = task.projectId ? projectMap.get(task.projectId) : undefined;
  const isDone = task.status === "done";
  const prefix =
    isDone && config.completedBehavior === "mark_done" ? "✓ " : "";

  const descLines: string[] = [];
  if (project?.name) descLines.push(`项目：${project.name}`);
  if (col?.title) descLines.push(`分组：${col.title}`);
  if (task.notes?.trim()) {
    if (descLines.length > 0) descLines.push("");
    descLines.push(task.notes.trim());
  }
  descLines.push("");
  descLines.push("来自 ShibaPlan");

  const explicitDuration = computeDurationFromTimes(
    task.startTime,
    task.endTime
  );

  return {
    uid: task.externalCalendarUid || `shibaplan-task-${task.id}`,
    summary: `${prefix}${task.title}`,
    description: descLines.join("\n"),
    dueDate: task.dueDate,
    startTime: task.startTime || undefined,
    durationMinutes:
      explicitDuration ??
      (task.estimatedMinutes && task.estimatedMinutes > 0
        ? task.estimatedMinutes
        : 60),
    reminderMinutes: config.reminderMinutes,
    allDayReminderHour: config.allDayReminderHour,
    category: project?.name || col?.title || "ShibaPlan",
    completed: isDone,
    sourceKind: "task",
    rrule: toIcsRrule(task.recurrence, Boolean(task.startTime)),
  };
}

export function buildMemoCalendarEvent(
  memo: MemoItem,
  config: CalendarSyncConfig
): CalendarSyncEventInput | null {
  if (!memo.expiresAt) return null;
  const title = memo.title?.trim() || "未命名备忘";
  const tagPrefix = memo.tag?.trim() ? `[${memo.tag.trim()}] ` : "";
  const descLines: string[] = [];
  if (memo.tag?.trim()) descLines.push(`分类：${memo.tag.trim()}`);
  if (memo.renewDays) descLines.push(`续期周期：每 ${memo.renewDays} 天`);
  const snippet = memo.content?.trim().slice(0, 300);
  if (snippet) {
    if (descLines.length > 0) descLines.push("");
    descLines.push(snippet);
  }
  descLines.push("");
  descLines.push("来自 ShibaPlan 到期备忘");

  return {
    uid: `shibaplan-memo-${memo.id}`,
    summary: `[到期] ${tagPrefix}${title}`,
    description: descLines.join("\n"),
    dueDate: memo.expiresAt,
    reminderMinutes: config.reminderMinutes,
    allDayReminderHour: config.allDayReminderHour,
    category: memo.tag?.trim() || "ShibaPlan 到期提醒",
    completed: false,
    sourceKind: "memo",
  };
}

export function collectCalendarSyncEvents(
  workspace: WorkspaceData
): CalendarSyncEventInput[] {
  const config = getCalendarSyncConfig(workspace);
  const columnMap = new Map<string, BoardColumn>();
  workspace.columns.forEach((c) => columnMap.set(c.id, c));
  const projectMap = new Map<string, ProjectItem>();
  workspace.projects.forEach((p) => projectMap.set(p.id, p));

  const events: CalendarSyncEventInput[] = [];

  for (const task of workspace.tasks) {
    if (!isTaskActivelySynced(task, config)) continue;
    const ev = buildTaskCalendarEvent(task, config, columnMap, projectMap);
    if (ev) events.push(ev);
  }

  for (const memo of workspace.memos ?? []) {
    if (!isMemoSelectedForCalendar(memo, config)) continue;
    const ev = buildMemoCalendarEvent(memo, config);
    if (ev) events.push(ev);
  }

  // Deterministic order for stable change fingerprinting
  events.sort((a, b) => a.uid.localeCompare(b.uid));
  return events;
}

export function computeCalendarSyncFingerprint(
  config: CalendarSyncConfig,
  events: CalendarSyncEventInput[]
): string {
  return JSON.stringify({
    calendarUrl: config.calendarUrl.trim(),
    events,
  });
}

// ---------------------------------------------------------------------------
// Frontend RFC 5545 .ics builder (for single/batch export & mobile browser)
// ---------------------------------------------------------------------------

function escapeIcsText(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r/g, "")
    .replace(/\n/g, "\\n");
}

function foldIcsLine(line: string): string {
  const encoder = new TextEncoder();
  if (encoder.encode(line).length <= 75) return line;
  let result = "";
  let currentBytes = 0;
  for (const ch of line) {
    const chBytes = encoder.encode(ch).length;
    if (currentBytes + chBytes > 75) {
      result += "\r\n ";
      currentBytes = 1;
    }
    result += ch;
    currentBytes += chBytes;
  }
  return result;
}

function formatUtcStamp(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}` +
    `T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`
  );
}

function addOneDayDateKey(dateKey: string): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const dt = new Date(Date.UTC(y, (m || 1) - 1, (d || 1) + 1));
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${dt.getUTCFullYear()}${pad(dt.getUTCMonth() + 1)}${pad(dt.getUTCDate())}`;
}

export function buildIcsCalendarDocument(
  events: CalendarSyncEventInput[],
  calendarName = "ShibaPlan"
): string {
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//ShibaPlan//CalendarSync 1.0//EN",
    "CALSCALE:GREGORIAN",
    `X-WR-CALNAME:${escapeIcsText(calendarName)}`,
  ];
  const dtstamp = formatUtcStamp(new Date());

  for (const ev of events) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(ev.dueDate)) continue;
    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${escapeIcsText(ev.uid)}`);
    lines.push(`DTSTAMP:${dtstamp}`);
    lines.push(`SUMMARY:${escapeIcsText(ev.summary)}`);

    let hasTimed = false;
    if (ev.startTime && /^\d{1,2}:\d{2}/.test(ev.startTime.trim())) {
      const [y, m, d] = ev.dueDate.split("-").map(Number);
      const [hh, mm] = ev.startTime.trim().split(":").map(Number);
      const startLocal = new Date(y, m - 1, d, hh || 0, mm || 0, 0);
      if (!Number.isNaN(startLocal.getTime())) {
        const durMins = Math.min(
          24 * 60,
          Math.max(15, ev.durationMinutes || 60)
        );
        const endLocal = new Date(startLocal.getTime() + durMins * 60 * 1000);
        lines.push(`DTSTART:${formatUtcStamp(startLocal)}`);
        lines.push(`DTEND:${formatUtcStamp(endLocal)}`);
        hasTimed = true;
      }
    }

    if (!hasTimed) {
      const compact = ev.dueDate.replace(/-/g, "");
      lines.push(`DTSTART;VALUE=DATE:${compact}`);
      lines.push(`DTEND;VALUE=DATE:${addOneDayDateKey(ev.dueDate)}`);
    }

    if (ev.rrule?.trim()) {
      lines.push(`RRULE:${ev.rrule.trim()}`);
    }

    if (ev.description?.trim()) {
      lines.push(`DESCRIPTION:${escapeIcsText(ev.description.trim())}`);
    }
    if (ev.category?.trim()) {
      lines.push(`CATEGORIES:${escapeIcsText(ev.category.trim())}`);
    }
    lines.push("STATUS:CONFIRMED");

    if (hasTimed && typeof ev.reminderMinutes === "number" && ev.reminderMinutes >= 0) {
      lines.push("BEGIN:VALARM");
      lines.push("ACTION:DISPLAY");
      lines.push(
        ev.reminderMinutes === 0
          ? "TRIGGER:PT0M"
          : `TRIGGER:-PT${ev.reminderMinutes}M`
      );
      lines.push(`DESCRIPTION:${escapeIcsText(ev.summary)}`);
      lines.push("END:VALARM");
    } else if (
      !hasTimed &&
      typeof ev.allDayReminderHour === "number" &&
      ev.allDayReminderHour >= 0 &&
      ev.allDayReminderHour <= 23
    ) {
      lines.push("BEGIN:VALARM");
      lines.push("ACTION:DISPLAY");
      lines.push(`TRIGGER:PT${ev.allDayReminderHour}H`);
      lines.push(`DESCRIPTION:${escapeIcsText(ev.summary)}`);
      lines.push("END:VALARM");
    }

    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");
  return lines.map(foldIcsLine).join("\r\n") + "\r\n";
}

// ---------------------------------------------------------------------------
// Tauri IPC wrappers & ICS export helper
// ---------------------------------------------------------------------------

export async function listCalDavCalendars(
  serverUrl: string,
  username: string,
  password: string
): Promise<CalDavDiscoveryResult> {
  if (!isTauriRuntime()) {
    throw new Error("请在 ShibaPlan 桌面端配置 CalDAV 同步");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return await invoke<CalDavDiscoveryResult>("caldav_list_calendars", {
    serverUrl,
    username,
    password,
  });
}

export async function createCalDavCalendar(params: {
  serverUrl: string;
  username: string;
  password: string;
  calendarHomeUrl?: string;
  name: string;
  color?: string;
}): Promise<CalDavCalendarInfo> {
  if (!isTauriRuntime()) {
    throw new Error("请在 ShibaPlan 桌面端创建日历");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return await invoke<CalDavCalendarInfo>("caldav_create_calendar", {
    serverUrl: params.serverUrl,
    username: params.username,
    password: params.password,
    calendarHomeUrl: params.calendarHomeUrl ?? null,
    name: params.name,
    color: params.color ?? null,
  });
}

export async function syncCalDavEvents(params: {
  username: string;
  password: string;
  calendarUrl: string;
  events: CalendarSyncEventInput[];
  forceFull?: boolean;
  bidirectional?: boolean;
  customDataDir?: string;
}): Promise<CalDavSyncResult> {
  if (!isTauriRuntime()) {
    throw new Error("CalDAV 同步仅在桌面端运行");
  }
  const { invoke } = await import("@tauri-apps/api/core");
  return await invoke<CalDavSyncResult>("caldav_sync_events", {
    username: params.username,
    password: params.password,
    calendarUrl: params.calendarUrl,
    events: params.events,
    forceFull: Boolean(params.forceFull),
    bidirectional: params.bidirectional ?? true,
    customDir: params.customDataDir?.trim() || null,
  });
}

function cleanPulledDescription(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const lines = raw
    .replace(/\r\n/g, "\n")
    .split("\n")
    .filter(
      (line) =>
        line.trim() !== "来自 ShibaPlan" &&
        line.trim() !== "来自 ShibaPlan 到期备忘" &&
        !line.trim().startsWith("项目：") &&
        !line.trim().startsWith("分组：")
    );
  const joined = lines.join("\n").trim();
  return joined || undefined;
}

function resolveImportColumn(
  workspace: WorkspaceData,
  config: CalendarSyncConfig
): { columnId: string; columns: BoardColumn[] } {
  if (
    config.importColumnId &&
    workspace.columns.some((c) => c.id === config.importColumnId)
  ) {
    return { columnId: config.importColumnId, columns: workspace.columns };
  }
  const scheduleCol = workspace.columns.find((c) => c.kind === "schedule");
  if (scheduleCol) {
    return { columnId: scheduleCol.id, columns: workspace.columns };
  }
  if (workspace.columns.length > 0) {
    return { columnId: workspace.columns[0].id, columns: workspace.columns };
  }
  const autoCol: BoardColumn = {
    id: uid("col"),
    title: "日程",
    color: COLUMN_COLORS[0],
    kind: "schedule",
  };
  return { columnId: autoCol.id, columns: [autoCol] };
}

export function applyPulledCalendarEvents(
  workspace: WorkspaceData,
  pulledEvents: PulledCalendarEvent[],
  config: CalendarSyncConfig
): WorkspaceData {
  if (!pulledEvents || pulledEvents.length === 0) return workspace;

  let nextColumns = workspace.columns;
  let nextTasks = [...workspace.tasks];
  let nextMemos = [...(workspace.memos ?? [])];
  let changed = false;

  for (const ev of pulledEvents) {
    const taskIdx = nextTasks.findIndex(
      (t) =>
        t.externalCalendarUid === ev.uid || `shibaplan-task-${t.id}` === ev.uid
    );
    const memoIdx =
      taskIdx === -1
        ? nextMemos.findIndex((m) => `shibaplan-memo-${m.id}` === ev.uid)
        : -1;

    if (ev.action === "deleted") {
      if (taskIdx !== -1) {
        const target = nextTasks[taskIdx];
        if (target.externalCalendarUid) {
          // Imported from external calendar -> remove when deleted externally
          nextTasks.splice(taskIdx, 1);
        } else {
          // Created in ShibaPlan -> safely unlink from calendar without deleting task
          nextTasks[taskIdx] = { ...target, syncToCalendar: false };
        }
        changed = true;
      } else if (memoIdx !== -1) {
        nextMemos[memoIdx] = { ...nextMemos[memoIdx], syncToCalendar: false };
        changed = true;
      }
      continue;
    }

    // action === "upsert"
    const cleanTitle = ev.summary.replace(/^✓\s*/, "").trim() || "无标题日程";
    const cleanNotes = cleanPulledDescription(ev.description);

    const pulledEndTime = computeEndTimeFromDuration(
      ev.startTime || undefined,
      ev.durationMinutes
    );

    if (taskIdx !== -1) {
      const target = nextTasks[taskIdx];
      nextTasks[taskIdx] = {
        ...target,
        title: cleanTitle,
        dueDate: ev.dueDate,
        startTime: ev.startTime || undefined,
        endTime: ev.startTime ? pulledEndTime : undefined,
        estimatedMinutes:
          typeof ev.durationMinutes === "number" && ev.durationMinutes > 0
            ? ev.durationMinutes
            : target.estimatedMinutes,
        notes: cleanNotes !== undefined ? cleanNotes : target.notes,
        syncToCalendar: true,
      };
      changed = true;
    } else if (memoIdx !== -1) {
      nextMemos[memoIdx] = {
        ...nextMemos[memoIdx],
        expiresAt: ev.dueDate,
        updatedAt: new Date().toISOString(),
      };
      changed = true;
    } else {
      // Brand new event created on iPhone / Mac / iCloud Web
      const resolved = resolveImportColumn(
        { ...workspace, columns: nextColumns },
        config
      );
      nextColumns = resolved.columns;
      const newTask: TaskItem = {
        id: uid("task"),
        title: cleanTitle,
        notes: cleanNotes,
        columnId: resolved.columnId,
        importance: 2,
        effort: "S",
        estimatedMinutes:
          typeof ev.durationMinutes === "number" && ev.durationMinutes > 0
            ? ev.durationMinutes
            : EFFORT_MINUTES.S,
        actualMinutes: 0,
        status: "todo",
        dueDate: ev.dueDate,
        startTime: ev.startTime || undefined,
        endTime: ev.startTime ? pulledEndTime : undefined,
        syncToCalendar: true,
        externalCalendarUid: ev.uid,
        createdAt: new Date().toISOString(),
      };
      nextTasks = [newTask, ...nextTasks];
      changed = true;
    }
  }

  if (!changed) return workspace;
  return {
    ...workspace,
    columns: nextColumns,
    tasks: nextTasks,
    memos: nextMemos,
  };
}

export function formatSyncResultSummary(res: CalDavSyncResult): string {
  const parts: string[] = [];
  if (res.createdOrUpdated > 0) parts.push(`推送 ${res.createdOrUpdated}`);
  if (res.pulledUpserted > 0) parts.push(`拉取 ${res.pulledUpserted}`);
  if (res.deleted > 0) parts.push(`移除 ${res.deleted}`);
  if (res.pulledDeleted > 0) parts.push(`远端删 ${res.pulledDeleted}`);
  if (res.unchanged > 0) parts.push(`无变化 ${res.unchanged}`);
  if (res.failed > 0) parts.push(`失败 ${res.failed}`);
  return parts.length > 0 ? parts.join(" · ") : "已同步（无变化）";
}

export async function exportEventsToIcs(params: {
  events: CalendarSyncEventInput[];
  filename: string;
  calendarName?: string;
  openAfter?: boolean;
  customDataDir?: string;
}): Promise<string> {
  const icsContent = buildIcsCalendarDocument(
    params.events,
    params.calendarName || "ShibaPlan"
  );
  if (isTauriRuntime()) {
    const { invoke } = await import("@tauri-apps/api/core");
    return await invoke<string>("export_calendar_ics", {
      icsContent,
      filename: params.filename,
      openAfter: params.openAfter ?? true,
      customDir: params.customDataDir?.trim() || null,
    });
  }

  // Web / LAN mobile browser fallback: trigger direct .ics download (iOS Safari opens Apple Calendar import)
  const blob = new Blob([icsContent], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = params.filename.endsWith(".ics")
    ? params.filename
    : `${params.filename}.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
  return a.download;
}
