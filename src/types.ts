export type RoleType = "design" | "dev" | "eval";

export type EffortSize = "S" | "M" | "L";

export type TaskStatus = "todo" | "in_progress" | "done";

export type TaskPriorityColor = "urgent" | "important" | "normal";

export type RecurrenceFrequency =
  | "daily"
  | "weekdays"
  | "weekly"
  | "monthly"
  | "yearly";

export interface TaskRecurrence {
  frequency: RecurrenceFrequency;
  /** Repeat every N units (default 1, e.g. every 2 weeks) */
  interval?: number;
  /** For weekly: days of week (0 = Sun, 1 = Mon, ..., 6 = Sat) */
  weekdays?: number[];
  /** Optional inclusive end date (YYYY-MM-DD) */
  endDate?: string;
}

export interface TaskAttachment {
  path: string;
  name: string;
  is_dir: boolean;
}

export interface ColumnDisplayOptions {
  showEffort?: boolean;
  showDate?: boolean;
  showNotes?: boolean;
  showImage?: boolean;
  minimal?: boolean;
  showWeekTab?: boolean;
}

export interface ColumnGroup {
  id: string;
  title: string;
  collapsed?: boolean;
}

export interface BoardColumn {
  id: string;
  title: string;
  color: string;
  kind?: "normal" | "schedule";
  pinned?: boolean;
  width?: number;
  gapAfter?: number;
  collapsed?: boolean;
  collapsedHeight?: number;
  x?: number;
  y?: number;
  display?: ColumnDisplayOptions;
  groups?: ColumnGroup[];
}

export interface ProjectItem {
  id: string;
  name: string;
  color: string;
  description?: string;
}

export interface TaskItem {
  id: string;
  title: string;
  notes?: string;
  columnId: string;
  groupId?: string;
  role?: RoleType;
  projectId?: string;
  importance: 1 | 2 | 3;
  priorityColor?: TaskPriorityColor;
  effort: EffortSize;
  estimatedMinutes: number;
  actualMinutes: number;
  status: TaskStatus;
  dueDate?: string; // YYYY-MM-DD
  startTime?: string; // HH:mm
  endTime?: string; // HH:mm
  recurrence?: TaskRecurrence;
  /** Original recurring task id on auto-generated completed history entries */
  recurrenceParentId?: string;
  /** Number of cycles completed for a recurring task */
  completedCount?: number;
  syncToCalendar?: boolean; // true=force sync, false=force exclude, undefined=follow rule
  externalCalendarUid?: string; // CalDAV UID when imported from external calendar (iCloud/etc.)
  imagePreview?: string;
  imagePath?: string;
  folderPath?: string;
  filePath?: string;
  attachments?: TaskAttachment[];
  cachedFiles?: { name: string; path: string; is_dir: boolean }[];
  createdAt: string;
  completedAt?: string;
  sourceIdeaId?: string;
}

export type WeatherKind =
  | "clear"
  | "cloudy"
  | "rain"
  | "snow"
  | "fog"
  | "storm";

export interface IdeaWeather {
  kind: WeatherKind;
  tempC?: number;
  label?: string;
}

export interface IdeaItem {
  id: string;
  content: string;
  tag?: string;
  lane?: number;
  role?: RoleType;
  projectId?: string;
  imagePreview?: string;
  imagePath?: string;
  exportedMdPath?: string;
  convertedTaskId?: string;
  weather?: IdeaWeather;
  createdAt: string;
}

export interface TrashedIdeaItem extends IdeaItem {
  deletedAt: string;
  reason: "deleted" | "used";
}

export interface MemoFolder {
  id: string;
  name: string;
  collapsed?: boolean;
  createdAt: string;
}

export type MemoEditorMode = "edit" | "split" | "preview" | "outline" | "mindmap";
export type MindMapLayout = "right" | "both" | "down";
export type MindMapStyle = "mubu" | "card" | "minimal";

export interface MindMapImageSource {
  originType: "web" | "file" | "clipboard";
  url?: string;
  pageUrl?: string;
  title?: string;
  fileName?: string;
  capturedAt?: string;
}

export interface MindMapCanvasImage {
  id: string;
  src: string;
  alt?: string;
  x: number;
  y: number;
  width: number;
  aspectRatio?: number; // naturalWidth / naturalHeight
  zIndex?: number;
  source?: MindMapImageSource;
  flipX?: boolean;
  flipY?: boolean;
  grayscale?: boolean;
}

export type MindMapGroupColor =
  | "blue"
  | "emerald"
  | "amber"
  | "violet"
  | "rose"
  | "slate";

export interface MindMapGroup {
  id: string;
  title: string;
  x: number;
  y: number;
  width: number;
  height: number;
  color?: MindMapGroupColor;
  zIndex?: number;
}

export type MindMapAnchor = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export type MindMapEndpointKind = "node" | "image";

export interface MindMapConnection {
  id: string;
  fromKind: MindMapEndpointKind;
  fromId: string;
  fromAnchor: MindMapAnchor;
  toKind: MindMapEndpointKind;
  toId: string;
  toAnchor: MindMapAnchor;
  c1Offset?: { x: number; y: number };
  c2Offset?: { x: number; y: number };
  label?: string;
  color?: string;
  dashed?: boolean;
  arrowEnd?: boolean;
  arrowStart?: boolean;
}

export interface MemoItem {
  id: string;
  title: string;
  tag: string;
  folderId?: string;
  expiresAt?: string; // YYYY-MM-DD
  renewDays?: number; // e.g. 30 | 90 | 365
  syncToCalendar?: boolean; // true=force sync, false=force exclude, undefined=follow rule
  dailyDate?: string; // YYYY-MM-DD (for daily notes)
  pinned?: boolean;
  editorMode?: MemoEditorMode;
  mindmapLayout?: MindMapLayout;
  mindmapStyle?: MindMapStyle;
  mindmapCanvasImages?: MindMapCanvasImage[];
  mindmapConnections?: MindMapConnection[];
  mindmapNodeOffsets?: Record<string, { dx: number; dy: number }>;
  mindmapGroups?: MindMapGroup[];
  content: string;
  createdAt: string;
  updatedAt: string;
}

export interface TrashedMemoItem extends MemoItem {
  deletedAt: string;
}

export interface FocusLog {
  id: string;
  taskId: string;
  taskTitle: string;
  minutes: number;
  startedAt: string;
  endedAt: string;
}

import type { CustomLocalePack } from "./lib/i18n";

export type ThemeMode = "dark" | "light" | "paper";

export interface AIProviderProfile {
  baseUrl: string;
  apiKey: string;
  model: string;
}

export interface AIConfig {
  providerId?: string;
  baseUrl: string;
  apiKey: string;
  model: string;
  profiles?: Record<string, AIProviderProfile>;
}

export interface ProjectArchiveDir {
  id: string;
  path: string;
  label?: string;
  enabled?: boolean;
}

export type ProjectDateMode = "name_first" | "files_first" | "name_only";

export type InfoSourceKind =
  | "script"
  | "command"
  | "http"
  | "push"
  | "container"
  | "control"
  | "web";

export type InfoWebDisplayMode = "bookmark" | "embed";

export type InfoWebDeviceMode = "auto" | "mobile" | "tablet" | "desktop";

export type InfoControlType = "switch" | "icon";

export type InfoControlActionKind = "none" | "script" | "command" | "url" | "path";

export type InfoScriptLang =
  | "python"
  | "powershell"
  | "node"
  | "batch"
  | "bash"
  | "json";

export type InfoScheduleMode = "manual" | "interval" | "cron";

export type InfoLayoutMode = "free" | "grid" | "compact";

export type InfoCardStatus = "ok" | "info" | "warn" | "error";

export type InfoDisplayView =
  | "auto"
  | "metrics"
  | "list"
  | "kv"
  | "table"
  | "markdown"
  | "text";

export interface InfoWidgetLayout {
  x: number;
  y: number;
  w: number;
  h: number;
  minW?: number;
  minH?: number;
  px?: number;
  py?: number;
  pw?: number;
  ph?: number;
}

export interface InfoWidgetSchedule {
  mode: InfoScheduleMode;
  intervalSeconds?: number;
  cron?: string;
  runOnStartup?: boolean;
  paused?: boolean;
}

export interface InfoWidgetSource {
  kind: InfoSourceKind;
  scriptPath?: string;
  inlineCode?: string;
  scriptLang?: InfoScriptLang;
  interpreter?: string;
  command?: string;
  args?: string[];
  cwd?: string;
  useShell?: boolean;
  url?: string;
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  headers?: Record<string, string>;
  body?: string;
  jsonPath?: string;
  env?: Record<string, string>;
  params?: Record<string, string>;
  timeoutSec?: number;
  pushKey?: string;
  pushToken?: string;
  staleAfterMinutes?: number;
  // Atomic control widget fields (when kind === "control")
  controlType?: InfoControlType;
  controlState?: boolean;
  controlIcon?: string;
  controlLabel?: string;
  controlLabelPosition?: "bottom" | "right";
  controlActionKind?: InfoControlActionKind;
  controlTarget?: string;
  // Website widget fields (when kind === "web")
  webFavicon?: string;
  webDisplayMode?: InfoWebDisplayMode;
  webDeviceMode?: InfoWebDeviceMode;
}

export interface InfoPushServerConfig {
  enabled: boolean;
  port: number;
  allowLan?: boolean;
  autoCreate?: boolean;
}

export interface InfoWidgetAppearance {
  accentColor?: string;
  hideHeader?: boolean;
  compactPadding?: boolean;
  displayView?: InfoDisplayView;
  collapsed?: boolean;
}

export interface InfoWidget {
  id: string;
  boardId: string;
  parentId?: string;
  title: string;
  description?: string;
  source: InfoWidgetSource;
  schedule: InfoWidgetSchedule;
  layout: InfoWidgetLayout;
  appearance?: InfoWidgetAppearance;
  createdAt: string;
  updatedAt: string;
}

export interface InfoBoard {
  id: string;
  name: string;
  layoutMode?: InfoLayoutMode;
  showGrid?: boolean;
  locked?: boolean;
  snapEnabled?: boolean;
  preventOverlap?: boolean;
  cols?: number;
  rowHeight?: number;
}

export type CalendarSyncProvider = "icloud" | "custom";

export type CalendarSyncCompletedBehavior = "mark_done" | "remove" | "keep";

export interface CalendarSyncHistoryEntry {
  syncedAt: string;
  ok: boolean;
  summary: string;
  error?: string;
}

export interface CalendarSyncConfig {
  enabled: boolean;
  provider: CalendarSyncProvider;
  serverUrl: string;
  username: string;
  password: string;
  calendarUrl: string;
  calendarName: string;
  autoSync: boolean;
  bidirectional: boolean; // Pull new/edited/deleted events from CalDAV back into ShibaPlan
  importColumnId: string; // Target column for events created externally on iCloud/iPhone
  pullIntervalMinutes: number; // Periodic background pull interval (0 = manual/focus only)
  reminderMinutes: number; // -1 = disabled, 0 = at time, >0 = minutes before
  allDayReminderHour: number; // -1 = disabled, 0..23 = hour on the day
  completedBehavior: CalendarSyncCompletedBehavior;
  autoSyncColumnIds: string[];
  autoSyncProjectIds: string[];
  autoSyncExpiringMemos: boolean;
  lastSyncAt?: string;
  lastSyncSummary?: string;
  lastSyncError?: string;
  syncHistory?: CalendarSyncHistoryEntry[];
}

export interface AppSettings {
  customDataDir: string;
  shortcutLabel: string;
  locale: string;
  customLocales: CustomLocalePack[];
  theme: ThemeMode;
  paperGrain?: boolean;
  riverAtmosphere?: boolean;
  accentColor?: string;
  enterToSave: boolean;
  columnGap?: number;
  kanbanMinimalMode?: boolean;
  kanbanAutoStack?: boolean;
  kanbanMaxRows?: 2 | 3;
  kanbanStackHeightMode?: "equal" | "auto";
  scheduleColumnInitialized?: boolean;
  ai?: AIConfig;
  projectArchiveDirs?: ProjectArchiveDir[];
  projectDateMode?: ProjectDateMode;
  starredProjects?: string[];
  infoPush?: InfoPushServerConfig;
  calendarSync?: CalendarSyncConfig;
}

export interface WorkspaceData {
  columns: BoardColumn[];
  projects: ProjectItem[];
  tasks: TaskItem[];
  ideas: IdeaItem[];
  trashedIdeas: TrashedIdeaItem[];
  memos: MemoItem[];
  trashedMemos?: TrashedMemoItem[];
  memoFolders: MemoFolder[];
  focusLogs: FocusLog[];
  infoBoards?: InfoBoard[];
  infoWidgets?: InfoWidget[];
  settings: AppSettings;
}

export const COLUMN_COLORS = [
  "#a78bfa", // violet
  "#38bdf8", // sky
  "#34d399", // emerald
  "#f59e0b", // amber
  "#fb7185", // rose
  "#94a3b8", // slate
];

export const EFFORT_MINUTES: Record<EffortSize, number> = {
  S: 30,
  M: 90,
  L: 180,
};
