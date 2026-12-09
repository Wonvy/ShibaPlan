import React, { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  BookOpen,
  Calendar as CalendarIcon,
  CalendarCheck2,
  CalendarOff,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  Cloud,
  Download,
  Loader2,
  Pencil,
  Plus,
  Repeat,
  RotateCcw,
  Settings2,
  ShieldAlert,
  Star,
  Trash2,
} from "lucide-react";
import {
  BoardColumn,
  COLUMN_COLORS,
  EFFORT_MINUTES,
  MemoItem,
  ProjectItem,
  RecurrenceFrequency,
  TaskItem,
  TaskRecurrence,
  WorkspaceData,
} from "../types";
import {
  WEEKDAY_ORDER,
  applyTaskToggleDone,
  formatRecurrenceLabel,
  matchesRecurrenceOnDate,
  normalizeRecurrence,
  parseLocalDateKey,
} from "../lib/recurrence";
import {
  buildMemoCalendarEvent,
  buildTaskCalendarEvent,
  exportEventsToIcs,
  formatTaskTimeRange,
  getCalendarSyncConfig,
  isMemoSelectedForCalendar,
  isTaskSelectedForCalendar,
} from "../lib/calendarSync";
import {
  formatExpiryLabel,
  getDaysUntilExpiry,
  getExpiryBadgeClass,
  getExpiryUrgency,
} from "../lib/memo";
import { savePastedImage, uid } from "../lib/storage";
import { useI18n } from "../lib/i18n";
import { Button } from "./ui/button";
import { ColumnSelect } from "./ui/column-select";
import { DatePicker, TimePicker } from "./ui/date-time-picker";
import { Input } from "./ui/input";
import { Separator } from "./ui/separator";
import { Textarea } from "./ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "./ui/dialog";

interface CalendarViewProps {
  workspace: WorkspaceData;
  onUpdate: (next: WorkspaceData) => void;
  onOpenMemo?: (memoId: string) => void;
  calendarSyncConfigured?: boolean;
  calendarSyncedCount?: number;
  calendarSyncing?: boolean;
  onSyncCalendarNow?: () => void;
  onOpenCalendarSyncSettings?: () => void;
  onNotify?: (msg: string) => void;
}

const WEEKDAYS = ["一", "二", "三", "四", "五", "六", "日"];

function formatDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

interface CalendarTaskEntry {
  task: TaskItem;
  isProjected: boolean;
}

const QUICK_CAL_REPEAT_CYCLE: ("none" | RecurrenceFrequency)[] = [
  "none",
  "daily",
  "weekdays",
  "weekly",
  "monthly",
  "yearly",
];

const CAL_WEEKDAY_ZH: Record<number, string> = {
  1: "一",
  2: "二",
  3: "三",
  4: "四",
  5: "五",
  6: "六",
  0: "日",
};

const CAL_WEEKDAY_EN: Record<number, string> = {
  1: "Mo",
  2: "Tu",
  3: "We",
  4: "Th",
  5: "Fr",
  6: "Sa",
  0: "Su",
};

export const CalendarView: React.FC<CalendarViewProps> = ({
  workspace,
  onUpdate,
  onOpenMemo,
  calendarSyncConfigured = false,
  calendarSyncedCount = 0,
  calendarSyncing = false,
  onSyncCalendarNow,
  onOpenCalendarSyncSettings,
  onNotify,
}) => {
  const { t, locale } = useI18n();
  const isEn = locale.toLowerCase().startsWith("en");
  const weekdays = useMemo(() => t("calendar.weekdays").split(","), [t]);
  const todayKey = useMemo(() => formatDateKey(new Date()), []);
  const [cursor, setCursor] = useState(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), 1);
  });

  // Hover preview & Drag-over state
  const [hoveredDate, setHoveredDate] = useState<string | null>(null);
  const [hoveredTaskId, setHoveredTaskId] = useState<string | null>(null);
  const [dragOverDate, setDragOverDate] = useState<string | null>(null);
  const [hoverPos, setHoverPos] = useState<{ x: number; y: number }>({
    x: 0,
    y: 0,
  });

  // Task context menu, edit & delete state
  const [taskContextMenu, setTaskContextMenu] = useState<{
    taskId: string;
    x: number;
    y: number;
  } | null>(null);
  const [editingTask, setEditingTask] = useState<TaskItem | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editColumnId, setEditColumnId] = useState("");
  const [editDueDate, setEditDueDate] = useState("");
  const [editStartTime, setEditStartTime] = useState("");
  const [editEndTime, setEditEndTime] = useState("");
  const [editRecFreq, setEditRecFreq] = useState<"none" | RecurrenceFrequency>("none");
  const [editRecInterval, setEditRecInterval] = useState(1);
  const [editRecWeekdays, setEditRecWeekdays] = useState<number[]>([]);
  const [editRecEndDate, setEditRecEndDate] = useState("");
  const [confirmDeleteTask, setConfirmDeleteTask] = useState<TaskItem | null>(
    null
  );

  // Selected date modal for quick add / manage
  const [selectedDate, setSelectedDate] = useState<string | null>(null);
  const [quickTitle, setQuickTitle] = useState("");
  const [quickTime, setQuickTime] = useState("");
  const [quickRepeat, setQuickRepeat] = useState<"none" | RecurrenceFrequency>("none");
  const [quickSyncCalendar, setQuickSyncCalendar] = useState(false);
  const [onlySynced, setOnlySynced] = useState(false);
  const [quickColId, setQuickColId] = useState(
    workspace.columns[0]?.id ?? ""
  );

  const calSyncConfig = useMemo(
    () => getCalendarSyncConfig(workspace),
    [workspace]
  );

  const projectMap = useMemo(() => {
    const map = new Map<string, ProjectItem>();
    workspace.projects.forEach((p) => map.set(p.id, p));
    return map;
  }, [workspace.projects]);

  // Hover-to-paste on any calendar date cell
  useEffect(() => {
    const onWindowPaste = async (e: ClipboardEvent) => {
      if (!hoveredDate || selectedDate || workspace.columns.length === 0) {
        return;
      }
      const active = document.activeElement;
      if (
        active &&
        (active.tagName === "INPUT" ||
          active.tagName === "TEXTAREA" ||
          (active as HTMLElement).isContentEditable)
      ) {
        return;
      }

      const colId = quickColId || workspace.columns[0]?.id;
      if (!colId) return;

      const items = e.clipboardData?.items;
      if (!items) return;

      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith("image/")) {
          const file = items[i].getAsFile();
          if (!file) continue;
          e.preventDefault();
          const ext = items[i].type.split("/")[1] || "png";
          const reader = new FileReader();
          reader.onload = async () => {
            if (typeof reader.result !== "string") return;
            const savedPath = await savePastedImage(
              reader.result,
              ext,
              workspace.settings.customDataDir
            );
            const newTask: TaskItem = {
              id: uid("task"),
              title: "截图任务",
              columnId: colId,
              dueDate: hoveredDate,
              importance: 2,
              effort: "S",
              estimatedMinutes: EFFORT_MINUTES.S,
              actualMinutes: 0,
              status: "todo",
              imagePreview: reader.result,
              imagePath: savedPath || undefined,
              createdAt: new Date().toISOString(),
            };
            onUpdate({
              ...workspace,
              tasks: [newTask, ...workspace.tasks],
            });
            setSelectedDate(hoveredDate);
          };
          reader.readAsDataURL(file);
          return;
        }
      }

      const text = e.clipboardData?.getData("text/plain")?.trim();
      if (!text) return;
      e.preventDefault();

      const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
      const newTask: TaskItem = {
        id: uid("task"),
        title: (lines[0] ?? text).slice(0, 80),
        notes: lines.length > 1 ? text : undefined,
        columnId: colId,
        dueDate: hoveredDate,
        importance: 2,
        effort: "S",
        estimatedMinutes: EFFORT_MINUTES.S,
        actualMinutes: 0,
        status: "todo",
        createdAt: new Date().toISOString(),
      };
      onUpdate({
        ...workspace,
        tasks: [newTask, ...workspace.tasks],
      });
      setSelectedDate(hoveredDate);
    };

    window.addEventListener("paste", onWindowPaste);
    return () => window.removeEventListener("paste", onWindowPaste);
  }, [hoveredDate, selectedDate, quickColId, workspace, onUpdate]);

  const columnMap = useMemo(() => {
    const map = new Map<string, BoardColumn>();
    workspace.columns.forEach((c) => map.set(c.id, c));
    return map;
  }, [workspace.columns]);

  const calendarDays = useMemo(() => {
    const year = cursor.getFullYear();
    const month = cursor.getMonth();
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);

    // Monday-first offset (0 = Mon ... 6 = Sun)
    const startOffset = (firstDay.getDay() + 6) % 7;
    const days: { date: Date; key: string; inMonth: boolean }[] = [];

    for (let i = startOffset - 1; i >= 0; i--) {
      const d = new Date(year, month, -i);
      days.push({ date: d, key: formatDateKey(d), inMonth: false });
    }

    for (let dNum = 1; dNum <= lastDay.getDate(); dNum++) {
      const d = new Date(year, month, dNum);
      days.push({ date: d, key: formatDateKey(d), inMonth: true });
    }

    while (days.length % 7 !== 0 || days.length < 35) {
      const nextIdx = days.length - startOffset - lastDay.getDate() + 1;
      const d = new Date(year, month + 1, nextIdx);
      days.push({ date: d, key: formatDateKey(d), inMonth: false });
    }

    return days;
  }, [cursor]);

  const tasksByDate = useMemo(() => {
    const map = new Map<string, CalendarTaskEntry[]>();
    const addEntry = (dateKey: string, entry: CalendarTaskEntry) => {
      const list = map.get(dateKey) ?? [];
      list.push(entry);
      map.set(dateKey, list);
    };

    workspace.tasks.forEach((task) => {
      if (!task.dueDate) return;
      if (onlySynced && !isTaskSelectedForCalendar(task, calSyncConfig)) return;
      addEntry(task.dueDate, { task, isProjected: false });

      if (task.recurrence && task.status !== "done") {
        for (const day of calendarDays) {
          if (day.key <= task.dueDate) continue;
          if (matchesRecurrenceOnDate(task.dueDate, task.recurrence, day.key)) {
            addEntry(day.key, { task, isProjected: true });
          }
        }
      }
    });

    // Sort each day's tasks by startTime, then actual before projected, then importance
    map.forEach((list) => {
      list.sort((a, b) => {
        if (a.task.startTime && b.task.startTime) {
          return a.task.startTime.localeCompare(b.task.startTime);
        }
        if (a.task.startTime) return -1;
        if (b.task.startTime) return 1;
        if (a.isProjected !== b.isProjected) return a.isProjected ? 1 : -1;
        return b.task.importance - a.task.importance;
      });
    });
    return map;
  }, [workspace.tasks, onlySynced, calSyncConfig, calendarDays]);

  const memosByDate = useMemo(() => {
    const map = new Map<string, MemoItem[]>();
    (workspace.memos ?? []).forEach((memo) => {
      if (!memo.expiresAt) return;
      if (onlySynced && !isMemoSelectedForCalendar(memo, calSyncConfig)) return;
      const list = map.get(memo.expiresAt) ?? [];
      list.push(memo);
      map.set(memo.expiresAt, list);
    });
    return map;
  }, [workspace.memos, onlySynced, calSyncConfig]);

  const dailyNotesByDate = useMemo(() => {
    const map = new Map<string, MemoItem[]>();
    (workspace.memos ?? []).forEach((memo) => {
      if (!memo.dailyDate) return;
      const list = map.get(memo.dailyDate) ?? [];
      list.push(memo);
      map.set(memo.dailyDate, list);
    });
    return map;
  }, [workspace.memos]);

  const unscheduledCount = useMemo(
    () => workspace.tasks.filter((t) => !t.dueDate && t.status !== "done").length,
    [workspace.tasks]
  );

  const wheelCooldownRef = useRef(0);

  const shiftMonth = (delta: number) => {
    setHoveredDate(null);
    setHoveredTaskId(null);
    setTaskContextMenu(null);
    setCursor((prev) => new Date(prev.getFullYear(), prev.getMonth() + delta, 1));
  };

  const handleCalendarWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (selectedDate || e.ctrlKey || e.metaKey) return;
    const dominant =
      Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (Math.abs(dominant) < 12) return;

    const now = Date.now();
    if (now < wheelCooldownRef.current) return;
    wheelCooldownRef.current = now + 220;
    shiftMonth(dominant > 0 ? 1 : -1);
  };

  const jumpToday = () => {
    const now = new Date();
    setCursor(new Date(now.getFullYear(), now.getMonth(), 1));
  };

  const handleCellMouseEnter = (
    dateKey: string,
    e: React.MouseEvent<HTMLDivElement>
  ) => {
    setHoveredDate(dateKey);
    const rect = e.currentTarget.getBoundingClientRect();
    const tooltipW = 280;
    const tooltipH = 220;
    let x = rect.right + 10;
    if (x + tooltipW > window.innerWidth - 16) {
      x = Math.max(16, rect.left - tooltipW - 10);
    }
    let y = rect.top;
    if (y + tooltipH > window.innerHeight - 20) {
      y = Math.max(56, window.innerHeight - tooltipH - 20);
    }
    setHoverPos({ x, y });
  };

  const handleQuickAddOnDate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDate || !quickTitle.trim()) return;
    const colId = quickColId || workspace.columns[0]?.id;
    if (!colId) return;

    const newTask: TaskItem = {
      id: uid("task"),
      title: quickTitle.trim(),
      columnId: colId,
      dueDate: selectedDate,
      startTime: quickTime || undefined,
      recurrence:
        quickRepeat !== "none" ? { frequency: quickRepeat } : undefined,
      syncToCalendar: quickSyncCalendar ? true : undefined,
      importance: 2,
      effort: "S",
      estimatedMinutes: EFFORT_MINUTES.S,
      actualMinutes: 0,
      status: "todo",
      createdAt: new Date().toISOString(),
    };
    onUpdate({
      ...workspace,
      tasks: [newTask, ...workspace.tasks],
    });
    setQuickTitle("");
    setQuickTime("");
    setQuickRepeat("none");
    setQuickSyncCalendar(false);
  };

  const handleDropOnDate = (e: React.DragEvent, dateKey: string) => {
    e.preventDefault();
    setDragOverDate(null);

    // 1. Idea card dragged from bottom IdeaRiver
    const ideaId = e.dataTransfer.getData("application/x-shibaplan-idea");
    if (ideaId) {
      const idea = workspace.ideas.find((i) => i.id === ideaId);
      if (!idea) return;

      const now = new Date().toISOString();
      let nextColumns = workspace.columns;
      let colId = workspace.columns[0]?.id;
      if (!colId) {
        const autoCol: BoardColumn = {
          id: uid("col"),
          title: t("nav.calendar"),
          color: COLUMN_COLORS[0],
        };
        nextColumns = [autoCol];
        colId = autoCol.id;
      }

      const lines = idea.content
        .split(/\r?\n/)
        .filter((l) => l.trim().length > 0);
      const newTask: TaskItem = {
        id: uid("task"),
        title: (lines[0] ?? idea.content).slice(0, 80) || t("kanban.screenshotTask"),
        notes: lines.length > 1 ? idea.content : undefined,
        columnId: colId,
        dueDate: dateKey,
        importance: 2,
        effort: "S",
        estimatedMinutes: EFFORT_MINUTES.S,
        actualMinutes: 0,
        status: "todo",
        imagePreview: idea.imagePreview,
        imagePath: idea.imagePath,
        createdAt: now,
        sourceIdeaId: idea.id,
      };

      onUpdate({
        ...workspace,
        columns: nextColumns,
        tasks: [newTask, ...workspace.tasks],
        ideas: workspace.ideas.filter((i) => i.id !== idea.id),
        trashedIdeas: [
          {
            ...idea,
            convertedTaskId: newTask.id,
            deletedAt: now,
            reason: "used",
          },
          ...workspace.trashedIdeas,
        ],
      });
      return;
    }

    // 2. Existing task pill dragged between dates to reschedule
    const calTaskId = e.dataTransfer.getData("application/x-shibaplan-cal-task");
    if (calTaskId) {
      onUpdate({
        ...workspace,
        tasks: workspace.tasks.map((task) =>
          task.id === calTaskId ? { ...task, dueDate: dateKey } : task
        ),
      });
    }
  };

  const toggleDone = (taskId: string) => {
    const target = workspace.tasks.find((t) => t.id === taskId);
    const res = applyTaskToggleDone(workspace.tasks, taskId);
    onUpdate({
      ...workspace,
      tasks: res.tasks,
    });
    if (target && res.advancedTo) {
      onNotify?.(
        t("recurrence.completedNext", {
          title: target.title,
          date: res.advancedTo,
        })
      );
    } else if (target && res.finishedSeries) {
      onNotify?.(t("recurrence.completedSeries", { title: target.title }));
    }
  };

  const toggleStar = (taskId: string) => {
    onUpdate({
      ...workspace,
      tasks: workspace.tasks.map((t) =>
        t.id === taskId
          ? { ...t, importance: t.importance === 3 ? 2 : 3 }
          : t
      ),
    });
  };

  const unscheduleTask = (task: TaskItem) => {
    onUpdate({
      ...workspace,
      tasks: workspace.tasks.map((t) =>
        t.id === task.id
          ? {
              ...t,
              dueDate: undefined,
              startTime: undefined,
              endTime: undefined,
              recurrence: undefined,
            }
          : t
      ),
    });
    onNotify?.(`已将「${task.title}」移出日历（保留在看板中）`);
  };

  const deleteTask = (taskId: string) => {
    const target = workspace.tasks.find((t) => t.id === taskId);
    onUpdate({
      ...workspace,
      tasks: workspace.tasks.filter((t) => t.id !== taskId),
    });
    if (target) {
      onNotify?.(`已删除任务：${target.title}`);
    }
  };

  const openEditTask = (task: TaskItem) => {
    setEditingTask(task);
    setEditTitle(task.title);
    setEditNotes(task.notes ?? "");
    setEditColumnId(task.columnId);
    setEditDueDate(task.dueDate ?? "");
    setEditStartTime(task.startTime ?? "");
    setEditEndTime(task.endTime ?? "");
    setEditRecFreq(task.recurrence?.frequency ?? "none");
    setEditRecInterval(task.recurrence?.interval ?? 1);
    setEditRecWeekdays(task.recurrence?.weekdays ?? []);
    setEditRecEndDate(task.recurrence?.endDate ?? "");
  };

  const handleSaveEditTask = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTask || !editTitle.trim()) return;
    const nextRecurrence: TaskRecurrence | undefined =
      editRecFreq === "none"
        ? undefined
        : normalizeRecurrence({
            frequency: editRecFreq,
            interval: editRecFreq === "weekdays" ? 1 : editRecInterval,
            weekdays:
              editRecFreq === "weekly" && editRecWeekdays.length > 0
                ? editRecWeekdays
                : undefined,
            endDate: editRecEndDate || undefined,
          });
    const effectiveDueDate =
      editDueDate || (nextRecurrence ? todayKey : undefined);
    onUpdate({
      ...workspace,
      tasks: workspace.tasks.map((t) =>
        t.id === editingTask.id
          ? {
              ...t,
              title: editTitle.trim(),
              notes: editNotes.trim() ? editNotes : undefined,
              columnId: editColumnId || t.columnId,
              dueDate: effectiveDueDate,
              startTime: editStartTime || undefined,
              endTime: editEndTime || undefined,
              recurrence: effectiveDueDate ? nextRecurrence : undefined,
            }
          : t
      ),
    });
    setEditingTask(null);
  };

  const openTaskContextMenu = (e: React.MouseEvent, task: TaskItem) => {
    e.preventDefault();
    e.stopPropagation();
    setHoveredDate(null);
    setHoveredTaskId(null);
    const menuW = 216;
    const menuH = 296;
    const x = Math.min(e.clientX, window.innerWidth - menuW - 12);
    const y = Math.min(e.clientY, window.innerHeight - menuH - 12);
    setTaskContextMenu({ taskId: task.id, x: Math.max(8, x), y: Math.max(8, y) });
  };

  useEffect(() => {
    if (!taskContextMenu) return;
    const close = () => setTaskContextMenu(null);
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("click", close);
    window.addEventListener("keydown", onKeyDown);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", onKeyDown);
    };
  }, [taskContextMenu]);

  const contextMenuTask = useMemo(
    () =>
      taskContextMenu
        ? workspace.tasks.find((item) => item.id === taskContextMenu.taskId) ??
          null
        : null,
    [taskContextMenu, workspace.tasks]
  );

  const toggleTaskCalendarSync = (task: TaskItem) => {
    const currentlySelected = isTaskSelectedForCalendar(task, calSyncConfig);
    const nextFlag = !currentlySelected;
    onUpdate({
      ...workspace,
      tasks: workspace.tasks.map((item) =>
        item.id === task.id ? { ...item, syncToCalendar: nextFlag } : item
      ),
    });
    onNotify?.(
      nextFlag
        ? calendarSyncConfigured
          ? `已加入系统日历同步：${task.title}`
          : `已标记同步：${task.title}（前往「日历同步」配置 iCloud 即可自动推送）`
        : `已取消同步到系统日历：${task.title}`
    );
  };

  const toggleMemoCalendarSync = (memo: MemoItem) => {
    const currentlySelected = isMemoSelectedForCalendar(memo, calSyncConfig);
    const nextFlag = !currentlySelected;
    onUpdate({
      ...workspace,
      memos: workspace.memos.map((item) =>
        item.id === memo.id ? { ...item, syncToCalendar: nextFlag } : item
      ),
    });
    onNotify?.(
      nextFlag
        ? `已加入系统日历同步：${memo.title || "未命名笔记"}`
        : `已取消同步到系统日历：${memo.title || "未命名笔记"}`
    );
  };

  const handleExportSingleTaskIcs = async (task: TaskItem) => {
    const ev = buildTaskCalendarEvent(task, calSyncConfig, columnMap, projectMap);
    if (!ev) return;
    try {
      await exportEventsToIcs({
        events: [ev],
        filename: `${task.dueDate}-${task.title.slice(0, 24)}.ics`,
        calendarName: calSyncConfig.calendarName || "ShibaPlan",
        openAfter: true,
        customDataDir: workspace.settings.customDataDir,
      });
      onNotify?.(`已导出「${task.title}」到系统日历 (.ics)`);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : "导出 .ics 失败");
    }
  };

  const handleExportSingleMemoIcs = async (memo: MemoItem) => {
    const ev = buildMemoCalendarEvent(memo, calSyncConfig);
    if (!ev) return;
    try {
      await exportEventsToIcs({
        events: [ev],
        filename: `${memo.expiresAt}-${(memo.title || "memo").slice(0, 24)}.ics`,
        calendarName: calSyncConfig.calendarName || "ShibaPlan",
        openAfter: true,
        customDataDir: workspace.settings.customDataDir,
      });
      onNotify?.(`已导出「${memo.title || "到期备忘"}」到系统日历 (.ics)`);
    } catch (err) {
      onNotify?.(err instanceof Error ? err.message : "导出 .ics 失败");
    }
  };

  const hoveredTasks = hoveredDate ? tasksByDate.get(hoveredDate) ?? [] : [];
  const hoveredMemos = hoveredDate ? memosByDate.get(hoveredDate) ?? [] : [];
  const hoveredDailyNotes = hoveredDate
    ? dailyNotesByDate.get(hoveredDate) ?? []
    : [];
  const selectedTasks = selectedDate ? tasksByDate.get(selectedDate) ?? [] : [];
  const selectedMemos = selectedDate ? memosByDate.get(selectedDate) ?? [] : [];
  const selectedDailyNotes = selectedDate
    ? dailyNotesByDate.get(selectedDate) ?? []
    : [];

  return (
    <div
      onWheel={handleCalendarWheel}
      className="flex h-full flex-col overflow-hidden"
    >
      {/* Unified Linear View Sub-Toolbar */}
      <div className="flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-background px-3 sm:px-5">
        <div className="flex items-center gap-2">
          <h2 className="text-[13.5px] font-semibold tracking-[-0.01em] text-foreground tabular-nums">
            {t("calendar.yearMonth", {
              year: cursor.getFullYear(),
              month: cursor.getMonth() + 1,
            })}
          </h2>
        </div>

        <div className="flex items-center gap-2">
          {/* Filter: Only Show Calendar-Synced Items */}
          <button
            type="button"
            onClick={() => setOnlySynced((v) => !v)}
            className={`flex h-7 items-center gap-1.5 rounded-md border px-2 text-xs transition-colors ${
              onlySynced
                ? "border-primary/45 bg-primary/15 text-primary font-medium"
                : "border-border bg-surface text-muted-foreground hover:bg-accent hover:text-foreground"
            }`}
            title={
              onlySynced
                ? "当前仅显示已勾选同步到系统日历的日程（点击恢复全部）"
                : "仅看已同步到系统日历的日程"
            }
          >
            <CalendarCheck2 className="h-3.5 w-3.5" />
            <span className="hidden md:inline">仅看已同步</span>
          </button>

          {/* System Calendar Sync Quick Control */}
          <div className="flex items-center rounded-md border border-border bg-surface p-0.5">
            {calendarSyncConfigured ? (
              <>
                <button
                  type="button"
                  disabled={calendarSyncing}
                  onClick={() => onSyncCalendarNow?.()}
                  className="flex h-6 items-center gap-1.5 rounded-[4px] px-2 text-xs font-medium text-foreground transition-colors hover:bg-accent disabled:opacity-60"
                  title={
                    calSyncConfig.lastSyncSummary
                      ? `点击立即同步至「${calSyncConfig.calendarName || "iCloud"}」\n上次：${calSyncConfig.lastSyncSummary}`
                      : `点击立即同步至「${calSyncConfig.calendarName || "iCloud"}」`
                  }
                >
                  {calendarSyncing ? (
                    <Loader2 className="h-3 w-3 animate-spin text-primary" />
                  ) : (
                    <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                  )}
                  <span className="hidden sm:inline">
                    {calendarSyncing ? "同步中" : "同步日历"}
                  </span>
                  <span className="font-mono text-[11px] text-muted-foreground">
                    {calendarSyncedCount}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => onOpenCalendarSyncSettings?.()}
                  className="flex h-6 w-6 items-center justify-center rounded-[4px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  title="日历同步设置（iCloud / CalDAV）"
                >
                  <Settings2 className="h-3.5 w-3.5" />
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => onOpenCalendarSyncSettings?.()}
                className="flex h-6 items-center gap-1.5 rounded-[4px] px-2 text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                title="配置 iCloud / CalDAV 同步到 iPhone / Mac / Windows 系统日历"
              >
                <Cloud className="h-3.5 w-3.5 text-primary" />
                <span className="hidden sm:inline">同步到系统日历</span>
                {calendarSyncedCount > 0 && (
                  <span className="font-mono text-[11px] text-primary">
                    {calendarSyncedCount}
                  </span>
                )}
              </button>
            )}
          </div>

          <div className="flex items-center rounded-md border border-border bg-surface p-0.5">
            <button
              onClick={() => shiftMonth(-1)}
              className="flex h-6 w-6 items-center justify-center rounded-[4px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              title={t("calendar.prevMonth")}
            >
              <ChevronLeft className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={jumpToday}
              className="h-6 rounded-[4px] px-2.5 text-xs font-medium text-foreground transition-colors hover:bg-accent"
            >
              {t("common.today")}
            </button>
            <button
              onClick={() => shiftMonth(1)}
              className="flex h-6 w-6 items-center justify-center rounded-[4px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              title={t("calendar.nextMonth")}
            >
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      <div className="flex flex-1 flex-col overflow-hidden px-3 sm:px-5 py-3">

      {/* Weekday Header */}
      <div className="mb-1.5 grid grid-cols-7 gap-1 sm:gap-1.5 shrink-0">
        {weekdays.map((day) => (
          <div
            key={day}
            className="px-1 text-center text-[11px] font-medium uppercase tracking-wider text-muted-foreground"
          >
            {t("calendar.weekdayPrefix")}
            {day}
          </div>
        ))}
      </div>

      {/* Month Grid */}
      <div className="grid flex-1 grid-cols-7 gap-1 sm:gap-1.5 overflow-y-auto">
        {calendarDays.map(({ date, key, inMonth }) => {
          const dayTasks = tasksByDate.get(key) ?? [];
          const dayMemos = memosByDate.get(key) ?? [];
          const dayDailyNotes = dailyNotesByDate.get(key) ?? [];
          const isToday = key === todayKey;
          const pendingDayCount = dayTasks.filter(
            (entry) => entry.task.status !== "done"
          ).length;
          const totalDayCount = pendingDayCount + dayMemos.length;
          const visibleMemos = dayMemos.slice(0, 3);
          const visibleTasks = dayTasks.slice(
            0,
            Math.max(0, 3 - visibleMemos.length)
          );
          const overflowCount =
            dayMemos.length +
            dayTasks.length -
            (visibleMemos.length + visibleTasks.length);

          const isDropTarget = dragOverDate === key;

          return (
            <div
              key={key}
              onMouseEnter={(e) => handleCellMouseEnter(key, e)}
              onMouseLeave={() => {
                setHoveredDate(null);
                setHoveredTaskId(null);
              }}
              onDragOver={(e) => {
                e.preventDefault();
                setDragOverDate(key);
              }}
              onDragLeave={() => {
                if (dragOverDate === key) setDragOverDate(null);
              }}
              onDrop={(e) => handleDropOnDate(e, key)}
              onClick={() => {
                setSelectedDate(key);
                if (!quickColId && workspace.columns.length > 0) {
                  setQuickColId(workspace.columns[0].id);
                }
              }}
              className={`group flex min-h-[58px] sm:min-h-[82px] cursor-pointer flex-col rounded-md border p-1.5 sm:p-2 transition-colors duration-150 ${
                isDropTarget
                  ? "border-primary/60 bg-primary/[0.08]"
                  : isToday
                  ? "border-primary/45 bg-primary/[0.05]"
                  : inMonth
                  ? "border-border/75 bg-card hover:border-foreground/15 hover:bg-surface-elevated"
                  : "border-border/40 bg-surface/50 opacity-45 hover:opacity-75"
              }`}
            >
              <div className="flex items-center justify-between">
                <span
                  className={`flex h-5 w-5 items-center justify-center rounded-[5px] font-mono text-xs font-medium tabular-nums ${
                    isToday
                      ? "bg-primary text-primary-foreground font-semibold"
                      : "text-foreground/85"
                  }`}
                >
                  {date.getDate()}
                </span>

                <div className="flex items-center gap-1">
                  {dayDailyNotes.length > 0 && (
                    <span
                      title={`有 ${dayDailyNotes.length} 篇日常笔记`}
                      className="flex h-4 w-4 items-center justify-center rounded text-primary"
                    >
                      <BookOpen className="h-3 w-3" />
                    </span>
                  )}
                  {totalDayCount > 0 && (
                    <span className="hidden sm:inline font-mono text-[11px] tabular-nums text-muted-foreground">
                      {totalDayCount}
                    </span>
                  )}
                </div>
              </div>

              {/* Mobile compact dots */}
              {(dayTasks.length > 0 || dayMemos.length > 0) && (
                <div className="mt-1.5 flex flex-wrap gap-1 sm:hidden">
                  {dayMemos.slice(0, 4).map((memo) => {
                    const urgency = getExpiryUrgency(
                      getDaysUntilExpiry(memo.expiresAt)
                    );
                    const dotColor =
                      urgency === "expired" || urgency === "urgent"
                        ? "bg-rose-500"
                        : urgency === "soon"
                        ? "bg-amber-500"
                        : "bg-emerald-500";
                    return (
                      <span
                        key={`memo-dot-${memo.id}`}
                        className={`h-1.5 w-1.5 rounded-full ${dotColor}`}
                      />
                    );
                  })}
                  {dayTasks
                    .slice(0, Math.max(0, 4 - Math.min(4, dayMemos.length)))
                    .map(({ task, isProjected }) => {
                      const col = columnMap.get(task.columnId);
                      return (
                        <span
                          key={`${task.id}${isProjected ? `-proj-${key}` : ""}`}
                          className={`h-1.5 w-1.5 rounded-full ${
                            isProjected ? "opacity-55" : ""
                          }`}
                          style={{ backgroundColor: col?.color ?? "#94a3b8" }}
                        />
                      );
                    })}
                </div>
              )}

              {/* Desktop Compact Pills inside Cell */}
              <div className="mt-1.5 hidden sm:block space-y-1 overflow-hidden">
                {visibleMemos.map((memo) => {
                  const urgency = getExpiryUrgency(
                    getDaysUntilExpiry(memo.expiresAt)
                  );
                  const pillTone =
                    urgency === "expired" || urgency === "urgent"
                      ? "border-rose-500/30 bg-rose-500/12 text-rose-500"
                      : urgency === "soon"
                      ? "border-amber-500/30 bg-amber-500/12 text-amber-500"
                      : "border-emerald-500/25 bg-emerald-500/10 text-emerald-500";
                  return (
                    <div
                      key={`memo-${memo.id}`}
                      onClick={(e) => {
                        if (onOpenMemo) {
                          e.stopPropagation();
                          onOpenMemo(memo.id);
                        }
                      }}
                      className={`flex items-center gap-1 rounded border px-1.5 py-0.5 text-xs ${pillTone}`}
                    >
                      <ShieldAlert className="h-3 w-3 shrink-0" />
                      <span className="truncate flex-1">
                        {memo.tag ? `[${memo.tag}] ` : ""}
                        {memo.title || "未命名笔记"}
                      </span>
                      {isMemoSelectedForCalendar(memo, calSyncConfig) && (
                        <CalendarCheck2 className="h-2.5 w-2.5 shrink-0 opacity-85" />
                      )}
                    </div>
                  );
                })}
                {visibleTasks.map(({ task, isProjected }) => {
                  const col = columnMap.get(task.columnId);
                  const isContextActive =
                    !isProjected && taskContextMenu?.taskId === task.id;
                  return (
                    <div
                      key={`${task.id}${isProjected ? `-proj-${key}` : ""}`}
                      draggable={!isProjected}
                      onMouseEnter={() => setHoveredTaskId(task.id)}
                      onMouseLeave={() =>
                        setHoveredTaskId((prev) =>
                          prev === task.id ? null : prev
                        )
                      }
                      onContextMenu={(e) => openTaskContextMenu(e, task)}
                      onDragStart={(e) => {
                        if (isProjected) return;
                        e.stopPropagation();
                        e.dataTransfer.setData(
                          "application/x-shibaplan-cal-task",
                          task.id
                        );
                        e.dataTransfer.effectAllowed = "move";
                        setHoveredDate(null);
                        setHoveredTaskId(null);
                        setTaskContextMenu(null);
                      }}
                      className={`flex items-center gap-1.5 rounded border px-1.5 py-0.5 text-xs transition-colors ${
                        isProjected
                          ? "cursor-pointer border-dashed border-border/75 bg-muted/35 text-muted-foreground hover:border-primary/40"
                          : isContextActive
                          ? "cursor-grab active:cursor-grabbing border-primary/60 bg-primary/15 shadow-xs"
                          : "cursor-grab active:cursor-grabbing border-transparent bg-muted/60 hover:border-primary/45 hover:bg-accent hover:shadow-xs"
                      } ${
                        !isProjected && task.status === "done"
                          ? "text-muted-foreground line-through opacity-60"
                          : !isProjected
                          ? "text-foreground"
                          : ""
                      }`}
                    >
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full"
                        style={{ backgroundColor: col?.color ?? "#94a3b8" }}
                      />
                      {task.startTime && (
                        <span className="shrink-0 font-mono text-xs text-muted-foreground">
                          {formatTaskTimeRange(task.startTime, task.endTime)}
                        </span>
                      )}
                      <span className="truncate flex-1">{task.title}</span>
                      {task.recurrence && (
                        <Repeat
                          className="h-2.5 w-2.5 shrink-0 text-primary/80"
                          aria-label={formatRecurrenceLabel(task.recurrence, locale)}
                        />
                      )}
                      {!isProjected &&
                        isTaskSelectedForCalendar(task, calSyncConfig) && (
                          <CalendarCheck2
                            className="h-2.5 w-2.5 shrink-0 text-primary"
                            aria-label="已选同步至系统日历"
                          />
                        )}
                    </div>
                  );
                })}
                {overflowCount > 0 && (
                  <div className="px-1 text-xs text-muted-foreground">
                    +{overflowCount} 更多
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Floating Hover Tooltip Card */}
      {hoveredDate && !selectedDate && !taskContextMenu && (
        <div
          style={{ left: hoverPos.x, top: hoverPos.y }}
          className="pointer-events-none fixed z-40 w-[280px] rounded-lg border border-border bg-popover/95 p-3 shadow-popover-soft backdrop-blur-md"
        >
          <div className="flex items-center justify-between border-b border-border/70 pb-2">
            <span className="font-mono text-xs font-medium text-foreground">
              {hoveredDate}
              {hoveredDate === todayKey ? " · 今天" : ""}
            </span>
            <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
              {hoveredDailyNotes.length > 0 && (
                <span className="inline-flex items-center gap-0.5 text-primary">
                  <BookOpen className="h-3 w-3" />
                  笔记
                </span>
              )}
              <span>
                {hoveredMemos.length > 0
                  ? `${hoveredTasks.length} 任务 · ${hoveredMemos.length} 到期`
                  : `${hoveredTasks.length} 项任务`}
              </span>
            </span>
          </div>

          {hoveredTasks.length === 0 &&
          hoveredMemos.length === 0 &&
          hoveredDailyNotes.length === 0 ? (
            <p className="py-3 text-xs text-muted-foreground">
              当天暂无排期任务，点击可快速添加
            </p>
          ) : (
            <div className="mt-2.5 space-y-2">
              {hoveredDailyNotes.map((note) => (
                <div
                  key={`hover-note-${note.id}`}
                  className="flex items-center gap-1.5 text-xs"
                >
                  <BookOpen className="h-3 w-3 shrink-0 text-primary" />
                  <span className="truncate font-medium text-foreground">
                    {note.title || "日常笔记"}
                  </span>
                </div>
              ))}

              {hoveredMemos.map((memo) => {
                const daysLeft = getDaysUntilExpiry(memo.expiresAt);
                const urgency = getExpiryUrgency(daysLeft);
                return (
                  <div key={`hover-memo-${memo.id}`} className="space-y-0.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <ShieldAlert className="h-3 w-3 shrink-0 text-amber-500" />
                        <span className="truncate text-xs font-medium text-foreground">
                          {memo.title || "未命名笔记"}
                        </span>
                      </div>
                      <span
                        className={`shrink-0 rounded border px-1 py-0.5 font-mono text-[10px] leading-none ${getExpiryBadgeClass(
                          urgency
                        )}`}
                      >
                        {daysLeft !== null ? formatExpiryLabel(daysLeft) : "到期"}
                      </span>
                    </div>
                    <div className="pl-4 text-xs text-muted-foreground">
                      笔记 · {memo.tag || "未分类"}
                    </div>
                  </div>
                );
              })}

              {hoveredTasks.map(({ task, isProjected }) => {
                const col = columnMap.get(task.columnId);
                const isHighlighted = hoveredTaskId === task.id;
                return (
                  <div
                    key={`${task.id}${isProjected ? `-hover-proj` : ""}`}
                    className={`space-y-0.5 rounded-md transition-colors ${
                      isHighlighted
                        ? "bg-primary/12 px-1.5 py-1 ring-1 ring-primary/35"
                        : ""
                    }`}
                  >
                    <div className="flex items-center gap-1.5">
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full"
                        style={{ backgroundColor: col?.color ?? "#94a3b8" }}
                      />
                      {task.importance === 3 && task.status !== "done" && (
                        <Star
                          className="h-3 w-3 shrink-0 text-primary"
                          fill="currentColor"
                        />
                      )}
                      <span
                        className={`truncate text-xs ${
                          task.status === "done"
                            ? "text-muted-foreground line-through"
                            : isProjected
                            ? "text-muted-foreground"
                            : "text-foreground"
                        }`}
                      >
                        {task.title}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pl-3 text-xs text-muted-foreground">
                      <span>{col?.title ?? "看板"}</span>
                      {task.startTime && (
                        <span className="flex items-center gap-0.5 font-mono text-primary">
                          <Clock className="h-2.5 w-2.5" />
                          {formatTaskTimeRange(task.startTime, task.endTime)}
                        </span>
                      )}
                      {task.recurrence && (
                        <span className="inline-flex items-center gap-0.5 text-primary/90">
                          <Repeat className="h-2.5 w-2.5" />
                          {formatRecurrenceLabel(task.recurrence, locale)}
                        </span>
                      )}
                      <span>预估 {task.estimatedMinutes}m</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Day Detail & Quick Add Modal (shadcn/ui Dialog) */}
      <Dialog
        open={Boolean(selectedDate)}
        onOpenChange={(open) => {
          if (!open) setSelectedDate(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CalendarIcon className="h-4 w-4 text-primary" />
              <span>
                {selectedDate}
                {selectedDate === todayKey ? ` · ${t("common.today")}` : ""}
              </span>
            </DialogTitle>
          </DialogHeader>

          <Separator className="my-3" />

          <div className="max-h-60 space-y-2 overflow-y-auto">
            {selectedDailyNotes.length > 0 && (
              <div className="space-y-1.5 pb-1">
                <div className="text-[11px] font-medium text-muted-foreground">
                  当日日常笔记
                </div>
                {selectedDailyNotes.map((note) => (
                  <button
                    key={`sel-note-${note.id}`}
                    type="button"
                    onClick={() => {
                      setSelectedDate(null);
                      onOpenMemo?.(note.id);
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-xl border border-border/70 bg-background px-3 py-2 text-left transition-colors hover:border-primary/40 hover:bg-accent/50"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <BookOpen className="h-3.5 w-3.5 shrink-0 text-primary" />
                      <div className="min-w-0">
                        <div className="truncate text-xs font-medium text-foreground">
                          {note.title || "日常笔记"}
                        </div>
                        <div className="text-[11px] text-muted-foreground">
                          点击前往 Markdown 笔记页面
                        </div>
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}

            {selectedMemos.length > 0 && (
              <div className="space-y-1.5 pb-1">
                <div className="text-[11px] font-medium text-muted-foreground">
                  当天到期笔记
                </div>
                {selectedMemos.map((memo) => {
                  const daysLeft = getDaysUntilExpiry(memo.expiresAt);
                  const urgency = getExpiryUrgency(daysLeft);
                  const memoSynced = isMemoSelectedForCalendar(
                    memo,
                    calSyncConfig
                  );
                  return (
                    <div
                      key={`sel-memo-${memo.id}`}
                      className="flex w-full items-center justify-between gap-2 rounded-xl border border-border/70 bg-background px-3 py-2 transition-colors hover:border-primary/40"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedDate(null);
                          onOpenMemo?.(memo.id);
                        }}
                        className="flex min-w-0 flex-1 items-center gap-2 text-left"
                      >
                        <ShieldAlert className="h-3.5 w-3.5 shrink-0 text-amber-500" />
                        <div className="min-w-0">
                          <div className="truncate text-xs font-medium text-foreground">
                            {memo.title || "未命名笔记"}
                          </div>
                          <div className="text-[11px] text-muted-foreground">
                            {memo.tag || "笔记"} · 点击前往查看或续期
                          </div>
                        </div>
                      </button>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {daysLeft !== null && (
                          <span
                            className={`rounded border px-1.5 py-0.5 font-mono text-[11px] ${getExpiryBadgeClass(
                              urgency
                            )}`}
                          >
                            {formatExpiryLabel(daysLeft)}
                          </span>
                        )}
                        <button
                          type="button"
                          onClick={() => toggleMemoCalendarSync(memo)}
                          className={`flex h-6 w-6 items-center justify-center rounded-md border transition-colors ${
                            memoSynced
                              ? "border-primary/40 bg-primary/15 text-primary"
                              : "border-transparent text-muted-foreground hover:bg-accent hover:text-foreground"
                          }`}
                          title={
                            memoSynced
                              ? "已开启系统日历同步（点击取消）"
                              : "同步此到期提醒到系统日历"
                          }
                        >
                          <CalendarCheck2 className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleExportSingleMemoIcs(memo)}
                          className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                          title="导出单条 .ics 添加到系统日历"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {selectedTasks.length === 0 &&
            selectedMemos.length === 0 &&
            selectedDailyNotes.length === 0 ? (
              <p className="py-4 text-center text-xs text-muted-foreground">
                {t("calendar.noTasksDay")}
              </p>
            ) : (
              selectedTasks.map(({ task, isProjected }) => {
                const col = columnMap.get(task.columnId);
                const isDone = task.status === "done";
                const taskSynced = isTaskSelectedForCalendar(
                  task,
                  calSyncConfig
                );
                const isContextActive =
                  !isProjected && taskContextMenu?.taskId === task.id;
                return (
                  <div
                    key={`${task.id}${isProjected ? `-sel-proj` : ""}`}
                    onContextMenu={(e) => openTaskContextMenu(e, task)}
                    className={`group/cal-row flex items-center justify-between gap-2 rounded-xl border px-3 py-2.5 transition-colors ${
                      isProjected
                        ? "border-dashed border-border/80 bg-background/60 hover:border-primary/40"
                        : isContextActive
                        ? "border-primary/60 bg-primary/[0.06] shadow-card-rest"
                        : "border-border/70 bg-background shadow-card-rest hover:border-primary/45 hover:bg-accent/45"
                    }`}
                  >
                    <div className="flex items-center gap-2.5 min-w-0 flex-1">
                      {isProjected ? (
                        <span
                          className="flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border border-primary/35 bg-primary/10 text-primary"
                          title={t("recurrence.previewBadge")}
                        >
                          <Repeat className="h-2.5 w-2.5" />
                        </span>
                      ) : (
                        <button
                          type="button"
                          onClick={() => toggleDone(task.id)}
                          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border transition ${
                            isDone
                              ? "border-muted-foreground/60 text-muted-foreground"
                              : "border-muted-foreground/50 hover:border-primary"
                          }`}
                        >
                          {isDone && <Check className="h-2.5 w-2.5 stroke-[2.5]" />}
                        </button>
                      )}
                      <div
                        className="min-w-0 flex-1 cursor-pointer"
                        onDoubleClick={() => openEditTask(task)}
                        title="双击编辑，右键更多操作"
                      >
                        <div
                          className={`truncate text-xs ${
                            isDone
                              ? "text-muted-foreground line-through"
                              : isProjected
                              ? "text-foreground/80"
                              : "text-foreground"
                          }`}
                        >
                          {task.title}
                        </div>
                        <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                          <span className="flex items-center gap-1">
                            <span
                              className="h-1.5 w-1.5 rounded-full"
                              style={{
                                backgroundColor: col?.color ?? "#94a3b8",
                              }}
                            />
                            {col?.title ?? t("nav.kanban")}
                          </span>
                          {task.startTime && (
                            <span className="font-mono text-primary">
                              {formatTaskTimeRange(task.startTime, task.endTime)}
                            </span>
                          )}
                          {task.recurrence && (
                            <span className="inline-flex items-center gap-0.5 rounded bg-primary/10 px-1.5 py-0.5 text-[10.5px] text-primary">
                              <Repeat className="h-2.5 w-2.5" />
                              {formatRecurrenceLabel(task.recurrence, locale)}
                            </span>
                          )}
                          {isProjected && (
                            <span className="text-[10.5px] text-muted-foreground/80">
                              {t("recurrence.previewBadge")}
                            </span>
                          )}
                        </div>
                      </div>
                    </div>

                    <div className="flex shrink-0 items-center gap-1">
                      {!isProjected && (
                        <button
                          type="button"
                          onClick={() => toggleTaskCalendarSync(task)}
                          className={`flex h-6 items-center gap-1 rounded-md border px-1.5 text-[11px] transition-colors ${
                            taskSynced
                              ? "border-primary/40 bg-primary/15 text-primary font-medium"
                              : "border-transparent text-muted-foreground hover:bg-accent hover:text-foreground"
                          }`}
                          title={
                            taskSynced
                              ? "已加入系统日历同步（点击取消）"
                              : "勾选同步此日程到系统日历"
                          }
                        >
                          <CalendarCheck2 className="h-3.5 w-3.5" />
                          <span className="hidden sm:inline">
                            {taskSynced ? "已同步" : "同步"}
                          </span>
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() => openEditTask(task)}
                        className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                        title="编辑任务"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      {!isProjected && (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleExportSingleTaskIcs(task)}
                            className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                            title="导出单条 .ics 添加到系统日历"
                          >
                            <Download className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => unscheduleTask(task)}
                            className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                            title="移出日历（清除日期，保留在看板中）"
                          >
                            <CalendarOff className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteTask(task)}
                            className="flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive"
                            title="删除任务"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>
                );
              })
            )}
          </div>

          {workspace.columns.length > 0 ? (
            <form
              onSubmit={handleQuickAddOnDate}
              className="mt-4 space-y-2.5 border-t border-border/60 pt-3.5"
            >
              <Input
                type="text"
                value={quickTitle}
                onChange={(e) => setQuickTitle(e.target.value)}
                placeholder={t("calendar.addForDayPlaceholder")}
              />
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <ColumnSelect
                    columns={workspace.columns}
                    value={quickColId}
                    onChange={setQuickColId}
                  />
                  <TimePicker
                    value={quickTime}
                    onChange={setQuickTime}
                    placeholder="时间"
                    clearable
                    className="w-28"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setQuickRepeat((prev) => {
                        const idx = QUICK_CAL_REPEAT_CYCLE.indexOf(prev);
                        return QUICK_CAL_REPEAT_CYCLE[
                          (idx + 1) % QUICK_CAL_REPEAT_CYCLE.length
                        ];
                      })
                    }
                    className={`flex h-8 items-center gap-1 rounded-md border px-2 text-xs transition-colors ${
                      quickRepeat !== "none"
                        ? "border-primary/45 bg-primary/15 text-primary font-medium"
                        : "border-border bg-surface text-muted-foreground hover:text-foreground"
                    }`}
                    title="点击切换重复周期（不重复 / 每天 / 工作日 / 每周 / 每月 / 每年）"
                  >
                    <Repeat className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">
                      {t(`recurrence.${quickRepeat}`)}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuickSyncCalendar((v) => !v)}
                    className={`flex h-8 items-center gap-1 rounded-md border px-2 text-xs transition-colors ${
                      quickSyncCalendar
                        ? "border-primary/45 bg-primary/15 text-primary font-medium"
                        : "border-border bg-surface text-muted-foreground hover:text-foreground"
                    }`}
                    title="新建时自动勾选同步到系统日历"
                  >
                    <CalendarCheck2 className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">同步日历</span>
                  </button>
                </div>
                <Button type="submit" disabled={!quickTitle.trim()}>
                  <Plus className="h-3.5 w-3.5" />
                  {t("calendar.add")}
                </Button>
              </div>
            </form>
          ) : (
            <p className="mt-4 border-t border-border/60 pt-3 text-center text-xs text-muted-foreground">
              {t("calendar.needColumnHint")}
            </p>
          )}
        </DialogContent>
      </Dialog>

      {/* Edit Task Dialog */}
      <Dialog
        open={Boolean(editingTask)}
        onOpenChange={(open) => {
          if (!open) setEditingTask(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Pencil className="h-4 w-4 text-primary" />
              <span>{t("kanban.taskModalTitle")}</span>
            </DialogTitle>
          </DialogHeader>
          <form onSubmit={handleSaveEditTask} className="mt-3 space-y-3">
            <Input
              autoFocus
              type="text"
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              placeholder={t("kanban.taskTitlePlaceholder")}
            />
            <Textarea
              rows={3}
              value={editNotes}
              onChange={(e) => setEditNotes(e.target.value)}
              placeholder={t("kanban.taskNotesPlaceholder")}
            />
            <div className="flex flex-wrap items-center gap-2">
              {workspace.columns.length > 0 && (
                <ColumnSelect
                  columns={workspace.columns}
                  value={editColumnId}
                  onChange={setEditColumnId}
                />
              )}
              <DatePicker
                value={editDueDate}
                onChange={(val) => {
                  setEditDueDate(val);
                  if (!val) {
                    setEditRecFreq("none");
                    setEditRecInterval(1);
                    setEditRecWeekdays([]);
                    setEditRecEndDate("");
                  }
                }}
                placeholder="选择日期"
                clearable
              />
              <TimePicker
                value={editStartTime}
                onChange={setEditStartTime}
                placeholder="开始"
                clearable
                className="w-24"
              />
              <TimePicker
                value={editEndTime}
                onChange={setEditEndTime}
                placeholder="结束"
                clearable
                className="w-24"
              />
            </div>

            {/* Recurrence controls inside CalendarView Edit Task Dialog */}
            <div className="space-y-2 rounded-lg border border-border/70 bg-surface/45 px-2.5 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Repeat
                    className={`h-3.5 w-3.5 ${
                      editRecFreq !== "none"
                        ? "text-primary"
                        : "text-muted-foreground"
                    }`}
                  />
                  <span>{t("recurrence.label")}</span>
                </span>
                {editRecFreq !== "none" && (
                  <span className="truncate font-mono text-[11px] text-primary">
                    {formatRecurrenceLabel(
                      normalizeRecurrence({
                        frequency: editRecFreq,
                        interval: editRecFreq === "weekdays" ? 1 : editRecInterval,
                        weekdays:
                          editRecFreq === "weekly" && editRecWeekdays.length > 0
                            ? editRecWeekdays
                            : undefined,
                        endDate: editRecEndDate || undefined,
                      }),
                      locale
                    )}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-6 gap-1">
                {QUICK_CAL_REPEAT_CYCLE.map((freq) => {
                  const active = editRecFreq === freq;
                  return (
                    <button
                      key={freq}
                      type="button"
                      onClick={() => {
                        setEditRecFreq(freq);
                        if (freq === "none") {
                          setEditRecInterval(1);
                          setEditRecWeekdays([]);
                          setEditRecEndDate("");
                        } else {
                          const anchor = editDueDate || todayKey;
                          if (!editDueDate) setEditDueDate(anchor);
                          if (freq === "weekly" && editRecWeekdays.length === 0) {
                            const dt = parseLocalDateKey(anchor);
                            if (dt) setEditRecWeekdays([dt.getDay()]);
                          }
                        }
                      }}
                      className={`rounded-md py-1 text-[11px] font-medium transition-colors ${
                        active
                          ? "bg-primary text-primary-foreground shadow-sm"
                          : "bg-muted/60 text-muted-foreground hover:bg-accent hover:text-foreground"
                      }`}
                    >
                      {t(`recurrence.${freq}`)}
                    </button>
                  );
                })}
              </div>
              {editRecFreq !== "none" && (
                <div className="space-y-2 pt-0.5">
                  {editRecFreq === "weekly" && (
                    <div className="grid grid-cols-7 gap-1">
                      {WEEKDAY_ORDER.map((day) => {
                        const selected = editRecWeekdays.includes(day);
                        return (
                          <button
                            key={day}
                            type="button"
                            onClick={() =>
                              setEditRecWeekdays((prev) =>
                                prev.includes(day)
                                  ? prev.length > 1
                                    ? prev.filter((d) => d !== day)
                                    : prev
                                  : [...prev, day]
                              )
                            }
                            className={`rounded-md border py-1 text-[11px] font-medium transition-colors ${
                              selected
                                ? "border-primary/60 bg-primary/15 text-primary"
                                : "border-border/60 bg-background/60 text-muted-foreground hover:bg-accent hover:text-foreground"
                            }`}
                          >
                            {isEn ? CAL_WEEKDAY_EN[day] : CAL_WEEKDAY_ZH[day]}
                          </button>
                        );
                      })}
                    </div>
                  )}
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    {editRecFreq !== "weekdays" && (
                      <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                        <span>{t("recurrence.every")}</span>
                        <input
                          type="number"
                          min={1}
                          max={99}
                          value={editRecInterval}
                          onChange={(e) =>
                            setEditRecInterval(
                              Math.max(
                                1,
                                Math.min(99, parseInt(e.target.value || "1", 10) || 1)
                              )
                            )
                          }
                          className="h-7 w-14 rounded-md border border-border bg-background px-2 text-center font-mono text-xs text-foreground focus:border-ring focus:outline-none"
                        />
                        <span>{t(`recurrence.unit.${editRecFreq}`)}</span>
                      </div>
                    )}
                    <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                      <span className="shrink-0">{t("recurrence.endDate")}</span>
                      <DatePicker
                        value={editRecEndDate}
                        onChange={setEditRecEndDate}
                        placeholder={t("recurrence.neverEnds")}
                        clearable
                        className="w-36"
                      />
                    </div>
                  </div>
                </div>
              )}
            </div>
            <div className="flex items-center justify-end gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => setEditingTask(null)}
              >
                {t("common.cancel")}
              </Button>
              <Button type="submit" size="sm" disabled={!editTitle.trim()}>
                {t("common.save")}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {/* Confirm Delete Task Dialog */}
      <Dialog
        open={Boolean(confirmDeleteTask)}
        onOpenChange={(open) => {
          if (!open) setConfirmDeleteTask(null);
        }}
      >
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("kanban.confirmDeleteCardTitle")}</DialogTitle>
            <DialogDescription>
              {confirmDeleteTask
                ? t("kanban.confirmDeleteCardDesc", {
                    name: confirmDeleteTask.title,
                  })
                : ""}
            </DialogDescription>
          </DialogHeader>
          <div className="mt-4 flex justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setConfirmDeleteTask(null)}
            >
              {t("common.cancel")}
            </Button>
            <Button
              type="button"
              variant="destructive"
              size="sm"
              onClick={() => {
                if (confirmDeleteTask) {
                  deleteTask(confirmDeleteTask.id);
                }
                setConfirmDeleteTask(null);
              }}
            >
              {t("common.delete")}
            </Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Task Right-Click Context Menu */}
      {taskContextMenu &&
        contextMenuTask &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            data-custom-select-menu="true"
            style={{ left: taskContextMenu.x, top: taskContextMenu.y }}
            onClick={(e) => e.stopPropagation()}
            onPointerDown={(e) => e.stopPropagation()}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
            }}
            className="pointer-events-auto fixed z-[100] w-52 rounded-lg border border-border bg-popover p-1 text-popover-foreground shadow-popover-soft"
          >
            <button
              type="button"
              onClick={() => {
                toggleDone(contextMenuTask.id);
                setTaskContextMenu(null);
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent"
            >
              {contextMenuTask.status === "done" ? (
                <>
                  <RotateCcw className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>{t("kanban.restoreTodo")}</span>
                </>
              ) : (
                <>
                  <Check className="h-3.5 w-3.5 text-emerald-500" />
                  <span>{t("kanban.markDone")}</span>
                </>
              )}
            </button>

            <button
              type="button"
              onClick={() => {
                openEditTask(contextMenuTask);
                setTaskContextMenu(null);
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent"
            >
              <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
              <span>编辑任务与时间</span>
            </button>

            <button
              type="button"
              onClick={() => {
                toggleStar(contextMenuTask.id);
                setTaskContextMenu(null);
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent"
            >
              <Star
                className={`h-3.5 w-3.5 ${
                  contextMenuTask.importance === 3
                    ? "text-primary"
                    : "text-muted-foreground"
                }`}
                fill={
                  contextMenuTask.importance === 3 ? "currentColor" : "none"
                }
              />
              <span>
                {contextMenuTask.importance === 3
                  ? "取消核心优先"
                  : t("kanban.star")}
              </span>
            </button>

            <div className="my-1 border-t border-border/60" />

            <button
              type="button"
              onClick={() => {
                toggleTaskCalendarSync(contextMenuTask);
                setTaskContextMenu(null);
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent"
            >
              <CalendarCheck2
                className={`h-3.5 w-3.5 ${
                  isTaskSelectedForCalendar(contextMenuTask, calSyncConfig)
                    ? "text-primary"
                    : "text-muted-foreground"
                }`}
              />
              <span>
                {isTaskSelectedForCalendar(contextMenuTask, calSyncConfig)
                  ? "取消同步到系统日历"
                  : "同步到系统日历"}
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                void handleExportSingleTaskIcs(contextMenuTask);
                setTaskContextMenu(null);
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent"
            >
              <Download className="h-3.5 w-3.5 text-muted-foreground" />
              <span>导出 .ics 到系统日历</span>
            </button>

            <div className="my-1 border-t border-border/60" />

            <button
              type="button"
              onClick={() => {
                unscheduleTask(contextMenuTask);
                setTaskContextMenu(null);
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent"
            >
              <CalendarOff className="h-3.5 w-3.5 text-muted-foreground" />
              <span>移出日历（保留在看板）</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setConfirmDeleteTask(contextMenuTask);
                setTaskContextMenu(null);
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-destructive transition-colors hover:bg-destructive/10"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>删除任务</span>
            </button>
          </div>,
          document.body
        )}
      </div>
    </div>
  );
};
