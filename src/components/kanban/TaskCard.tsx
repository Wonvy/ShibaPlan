import React, { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  Calendar,
  CalendarCheck2,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  FileText,
  Folder,
  FolderPlus,
  Globe,
  Image as ImageIcon,
  Loader2,
  Pencil,
  Play,
  Repeat,
  Star,
  Trash2,
  X,
} from "lucide-react";
import { formatTaskTimeRange } from "../../lib/calendarSync";
import { formatRecurrenceLabel } from "../../lib/recurrence";
import { RecurrenceFrequency, TaskAttachment, TaskItem, TaskRecurrence } from "../../types";
import { FolderEntry, isTauriRuntime, openPathInOs } from "../../lib/storage";
import {
  AreaMenuRequest,
  InsertPosition,
  TASK_PRIORITY_CARD_CLASS,
  TranslateFn,
  copyTextToClipboard,
  formatShortDate,
  parseTaskUrl,
} from "./constants";
import {
  getTaskAttachments,
  isOsFileDrag,
  stripLegacyFolderTokens,
} from "./dropUtils";
import { AttachmentIcon } from "./AttachmentIcon";
import {
  InlineCalendarGrid,
  getNextMondayDateStr,
  getOffsetDateStr,
  parseTimeValue,
} from "../ui/date-time-picker";

/** Referentially stable callbacks shared by every card. */
export interface TaskCardActions {
  openAreaContextMenu: (e: React.MouseEvent, menu: AreaMenuRequest) => void;
  onDragStart: (e: React.DragEvent, taskId: string) => void;
  onDragEnd: () => void;
  onDragOver: (
    e: React.DragEvent<HTMLDivElement>,
    colId: string,
    taskId: string
  ) => void;
  onDrop: (
    e: React.DragEvent<HTMLDivElement>,
    colId: string,
    taskId: string
  ) => void;
  toggleDone: (task: TaskItem, sourceColId?: string) => void;
  toggleFolderExpand: (folderPath: string, cachedFiles?: FolderEntry[]) => void;
  toggleCardCollapse: (taskId: string) => void;
  loadFolder: (folderPath: string) => void;
  removeTaskAttachment: (taskId: string, path: string) => void;
  onImageHover: (src: string, e: React.MouseEvent<HTMLElement>) => void;
  onImageLeave: () => void;
  cycleEffort: (task: TaskItem) => void;
  setEstimatedMinutes: (task: TaskItem, minutes: number) => void;
  setTaskSchedule: (taskId: string, dueDate?: string, startTime?: string) => void;
  setTaskRecurrence: (taskId: string, recurrence?: TaskRecurrence) => void;
  openTaskEditor: (task: TaskItem) => void;
  startRename: (task: TaskItem, colId: string) => void;
  commitRename: (taskId: string, title: string) => void;
  cancelRename: () => void;
  startFocus: (task: TaskItem) => void;
  toggleStar: (task: TaskItem) => void;
  requestDelete: (task: TaskItem) => void;
  onSelectCard: (task: TaskItem, e: React.MouseEvent) => void;
}

export interface TaskCardProps {
  task: TaskItem;
  colId: string;
  showNotes: boolean;
  showImage: boolean;
  showEffort: boolean;
  showDate: boolean;
  hideTodayDateLabel?: boolean;
  minimalMode: boolean;
  isSelected: boolean;
  selectionOrder: number | null;
  multiSelectActive: boolean;
  isFocusing: boolean;
  isRenaming: boolean;
  isBeingDragged: boolean;
  /** Drop-insert indicator position (already null when this card is dragged). */
  insertPosition: InsertPosition | null;
  isCollapsed: boolean;
  expandedFolders: Record<string, boolean>;
  folderFiles: Record<string, FolderEntry[]>;
  loadingFolders: Record<string, boolean>;
  resolvingStatus?: { label: string; percent: number };
  /** Current locale; only used to re-render when the language changes. */
  locale: string;
  t: TranslateFn;
  actions: TaskCardActions;
}

function formatMiddleEllipsisUrl(url: URL, maxLen = 32): string {
  const host = url.hostname.replace(/^www\./i, "");
  const rest = `${url.pathname === "/" ? "" : url.pathname}${url.search}${url.hash}`;
  const display = `${host}${rest}`;
  if (display.length <= maxLen) return display;

  const tailLen = Math.max(8, Math.min(12, Math.floor((maxLen - 1) * 0.36)));
  const headLen = Math.max(host.length, maxLen - 1 - tailLen);
  if (headLen + tailLen + 1 >= display.length) return display;
  return `${display.slice(0, headLen)}…${display.slice(-tailLen)}`;
}

const SiteFavicon: React.FC<{ url: URL }> = ({ url }) => {
  const sources = [
    `${url.origin}/favicon.ico`,
    `https://icons.duckduckgo.com/ip3/${url.hostname}.ico`,
    `https://www.google.com/s2/favicons?domain=${encodeURIComponent(url.hostname)}&sz=32`,
  ];
  const [srcIdx, setSrcIdx] = useState(0);

  useEffect(() => {
    setSrcIdx(0);
  }, [url.origin, url.hostname]);

  if (srcIdx >= sources.length) {
    return <Globe className="mt-0.5 h-3.5 w-3.5 shrink-0 text-primary" />;
  }

  return (
    <img
      src={sources[srcIdx]}
      alt=""
      loading="lazy"
      decoding="async"
      referrerPolicy="no-referrer"
      onError={() => setSrcIdx((i) => i + 1)}
      className="mt-0.5 h-3.5 w-3.5 shrink-0 rounded-[3px] object-contain"
    />
  );
};

const PortalTooltip: React.FC<{
  anchor: { left: number; bottom: number };
  text: string;
}> = ({ anchor, text }) =>
  createPortal(
    <div
      style={{
        left: anchor.left,
        bottom: anchor.bottom,
      }}
      className="pointer-events-none fixed z-[9999] max-w-[320px] break-all rounded-md border border-border bg-popover px-2.5 py-1 text-[11px] leading-snug text-popover-foreground shadow-popover-soft"
    >
      {text}
    </div>,
    document.body
  );

function computeTooltipAnchor(el: HTMLElement, maxW = 320): {
  left: number;
  bottom: number;
} {
  const rect = el.getBoundingClientRect();
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - maxW - 12));
  const bottom = window.innerHeight - rect.top + 6;
  return { left, bottom };
}

const SingleAttachmentButton: React.FC<{
  att: TaskAttachment;
}> = ({ att }) => {
  const [tooltipPos, setTooltipPos] = useState<{
    left: number;
    bottom: number;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const errorTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (errorTimerRef.current) window.clearTimeout(errorTimerRef.current);
    };
  }, []);

  return (
    <>
      <button
        type="button"
        draggable={false}
        onMouseEnter={(e) =>
          setTooltipPos(computeTooltipAnchor(e.currentTarget))
        }
        onMouseLeave={() => {
          if (!errorMsg) setTooltipPos(null);
        }}
        onClick={(e) => {
          e.stopPropagation();
          const anchor = computeTooltipAnchor(e.currentTarget);
          setErrorMsg(null);
          if (!isTauriRuntime()) {
            setTooltipPos(anchor);
            setErrorMsg("浏览器预览模式无法打开本地文件夹，请在桌面客户端中打开");
            if (errorTimerRef.current) window.clearTimeout(errorTimerRef.current);
            errorTimerRef.current = window.setTimeout(() => {
              setErrorMsg(null);
              setTooltipPos(null);
            }, 2600);
            return;
          }
          setTooltipPos(null);
          openPathInOs(att.path).catch((err) => {
            setTooltipPos(anchor);
            setErrorMsg(
              `无法打开（${String(err || "路径无效")}），请重新拖入该${
                att.is_dir ? "文件夹" : "文件"
              }`
            );
            if (errorTimerRef.current) window.clearTimeout(errorTimerRef.current);
            errorTimerRef.current = window.setTimeout(() => {
              setErrorMsg(null);
              setTooltipPos(null);
            }, 3000);
          });
        }}
        onDoubleClick={(e) => e.stopPropagation()}
        className="relative flex items-center justify-center rounded border border-border/60 bg-muted/50 px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-primary/40 hover:bg-accent hover:text-foreground"
      >
        <AttachmentIcon path={att.path} isDir={att.is_dir} className="h-3.5 w-3.5" />
      </button>
      {tooltipPos && (
        <PortalTooltip anchor={tooltipPos} text={errorMsg ?? att.name} />
      )}
    </>
  );
};

const AttachmentMenuButton: React.FC<{
  taskId: string;
  items: TaskAttachment[];
  kind: "mixed" | "files";
  onRemove: (taskId: string, path: string) => void;
}> = ({ taskId, items, kind, onRemove }) => {
  const [menuOpen, setMenuOpen] = useState(false);
  const [tooltipPos, setTooltipPos] = useState<{
    left: number;
    bottom: number;
  } | null>(null);
  const [menuPos, setMenuPos] = useState<{ left: number; bottom: number }>({
    left: 0,
    bottom: 0,
  });
  const btnRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    if (!menuOpen) return;
    const close = () => setMenuOpen(false);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("click", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [menuOpen]);

  const allDirs = items.every((a) => a.is_dir);
  const allFiles = kind === "files" || items.every((a) => !a.is_dir);
  const tooltipText = allFiles
    ? `${items.length} 个文件：${items.map((a) => a.name).join("、")}`
    : allDirs
    ? `${items.length} 个文件夹：${items.map((a) => a.name).join("、")}`
    : `${items.length} 个文件/文件夹：${items.map((a) => a.name).join("、")}`;

  const handleToggle = (e: React.MouseEvent) => {
    e.stopPropagation();
    setTooltipPos(null);
    if (!menuOpen && btnRef.current) {
      const rect = btnRef.current.getBoundingClientRect();
      const menuW = 224;
      setMenuPos({
        left: Math.max(8, Math.min(rect.left, window.innerWidth - menuW - 12)),
        bottom: window.innerHeight - rect.top + 6,
      });
    }
    setMenuOpen((v) => !v);
  };

  return (
    <div className="relative inline-flex items-center">
      <button
        ref={btnRef}
        type="button"
        draggable={false}
        onMouseEnter={(e) => {
          if (!menuOpen) setTooltipPos(computeTooltipAnchor(e.currentTarget));
        }}
        onMouseLeave={() => setTooltipPos(null)}
        onClick={handleToggle}
        onDoubleClick={(e) => e.stopPropagation()}
        className={`relative flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] transition-colors ${
          menuOpen
            ? "border-primary/45 bg-primary/15 text-primary"
            : "border-border/60 bg-muted/50 text-muted-foreground hover:border-primary/40 hover:bg-accent hover:text-foreground"
        }`}
      >
        {allFiles ? (
          <FileText className="h-3 w-3 shrink-0 text-shiba-400" />
        ) : (
          <Folder className="h-3 w-3 shrink-0 text-shiba-400" />
        )}
        <span className="font-mono text-[10px] leading-none">
          {items.length}
        </span>
        <ChevronUp className="h-2.5 w-2.5 shrink-0 opacity-70" />
      </button>

      {!menuOpen && tooltipPos && (
        <PortalTooltip anchor={tooltipPos} text={tooltipText} />
      )}

      {menuOpen &&
        createPortal(
          <div
            style={{ left: menuPos.left, bottom: menuPos.bottom }}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            className="fixed z-[9999] w-56 rounded-lg border border-border bg-popover p-1 shadow-popover-soft"
          >
            <div className="max-h-52 space-y-0.5 overflow-y-auto">
              {items.map((att) => (
                <div
                  key={att.path}
                  className="group/item flex items-center gap-1 rounded-md px-1.5 py-1 transition-colors hover:bg-accent"
                >
                  <button
                    type="button"
                    onClick={() => {
                      openPathInOs(att.path).catch(() => {});
                      setMenuOpen(false);
                    }}
                    title={att.path}
                    className="flex min-w-0 flex-1 items-center gap-1.5 text-left text-xs text-popover-foreground"
                  >
                    <AttachmentIcon
                      path={att.path}
                      isDir={att.is_dir}
                      className="h-3.5 w-3.5"
                    />
                    <span className="truncate">{att.name}</span>
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onRemove(taskId, att.path);
                      if (items.length <= 2) setMenuOpen(false);
                    }}
                    title="移除快捷方式"
                    className="shrink-0 rounded p-0.5 text-muted-foreground opacity-0 transition hover:bg-destructive/15 hover:text-destructive group-hover/item:opacity-100"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </div>
              ))}
            </div>
          </div>,
          document.body
        )}
    </div>
  );
};

const CardAttachmentsTrigger: React.FC<{
  taskId: string;
  attachments: TaskAttachment[];
  onRemove: (taskId: string, path: string) => void;
}> = ({ taskId, attachments, onRemove }) => {
  if (attachments.length === 0) return null;

  const dirs = attachments.filter((a) => a.is_dir);
  const files = attachments.filter((a) => !a.is_dir);

  // Over 3 total items OR 2+ folders -> single combined upward pop-up menu
  if (attachments.length > 3 || dirs.length >= 2) {
    return (
      <AttachmentMenuButton
        taskId={taskId}
        items={attachments}
        kind="mixed"
        onRemove={onRemove}
      />
    );
  }

  return (
    <div className="inline-flex items-center gap-1">
      {dirs.length === 1 && <SingleAttachmentButton att={dirs[0]} />}
      {files.length === 1 && <SingleAttachmentButton att={files[0]} />}
      {files.length >= 2 && (
        <AttachmentMenuButton
          taskId={taskId}
          items={files}
          kind="files"
          onRemove={onRemove}
        />
      )}
    </div>
  );
};

const EFFORT_SLIDER_STEPS = [
  15, 30, 45, 60, 90, 120, 150, 180, 240, 300, 360, 480,
];

function formatEstimatedMinutes(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;
  const hours = minutes / 60;
  return Number.isInteger(hours) ? `${hours}h` : `${hours.toFixed(1)}h`;
}

const EffortScrubBadge: React.FC<{
  task: TaskItem;
  onCycle: (task: TaskItem) => void;
  onCommitMinutes: (task: TaskItem, minutes: number) => void;
  onPressChange: (pressed: boolean) => void;
}> = ({ task, onCycle, onCommitMinutes, onPressChange }) => {
  const [scrubbing, setScrubbing] = useState<{
    minutes: number;
    progress: number;
  } | null>(null);
  const suppressClickRef = useRef(false);

  const currentMinutes = task.estimatedMinutes || 30;
  const displayLabel = formatEstimatedMinutes(
    scrubbing ? scrubbing.minutes : currentMinutes
  );

  const handleMouseDown = (e: React.MouseEvent<HTMLButtonElement>) => {
    if (e.button !== 0) return;
    // Prevent parent draggable card from capturing drag
    e.preventDefault();
    e.stopPropagation();
    onPressChange(true);
    suppressClickRef.current = false;

    const startX = e.clientX;
    let startIdx = 0;
    let bestDist = Infinity;
    EFFORT_SLIDER_STEPS.forEach((m, i) => {
      const d = Math.abs(m - currentMinutes);
      if (d < bestDist) {
        bestDist = d;
        startIdx = i;
      }
    });

    let active = false;
    let latestMinutes = EFFORT_SLIDER_STEPS[startIdx];

    const updateFromClientX = (clientX: number) => {
      const deltaSteps = Math.round((clientX - startX) / 12);
      const nextIdx = Math.max(
        0,
        Math.min(EFFORT_SLIDER_STEPS.length - 1, startIdx + deltaSteps)
      );
      latestMinutes = EFFORT_SLIDER_STEPS[nextIdx];
      const progress = nextIdx / (EFFORT_SLIDER_STEPS.length - 1);
      setScrubbing({ minutes: latestMinutes, progress });
    };

    const activate = (clientX: number) => {
      active = true;
      suppressClickRef.current = true;
      updateFromClientX(clientX);
    };

    const holdTimer = window.setTimeout(() => {
      activate(startX);
    }, 150);

    const onMove = (ev: MouseEvent) => {
      if (!active && Math.abs(ev.clientX - startX) >= 4) {
        window.clearTimeout(holdTimer);
        activate(ev.clientX);
        return;
      }
      if (active) {
        ev.preventDefault();
        updateFromClientX(ev.clientX);
      }
    };

    const onUp = () => {
      window.clearTimeout(holdTimer);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      onPressChange(false);
      if (active) {
        setScrubbing(null);
        if (latestMinutes !== currentMinutes) {
          onCommitMinutes(task, latestMinutes);
        }
      }
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  return (
    <button
      type="button"
      draggable={false}
      onDragStart={(e) => {
        e.preventDefault();
        e.stopPropagation();
      }}
      onMouseDown={handleMouseDown}
      onClick={(e) => {
        e.stopPropagation();
        if (suppressClickRef.current) {
          suppressClickRef.current = false;
          return;
        }
        onCycle(task);
      }}
      className={`relative overflow-hidden rounded border font-mono text-[11px] select-none transition-[width,background-color,border-color,color] duration-150 ${
        scrubbing
          ? "w-[96px] cursor-ew-resize border-primary/65 bg-muted/80 px-2 py-0.5 text-primary shadow-sm"
          : "w-auto cursor-pointer border-border/60 bg-muted/50 px-1.5 py-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
      }`}
      title="点击切换预估耗时，长按左右拖动滑动调整"
    >
      {scrubbing && (
        <span
          className="pointer-events-none absolute inset-y-0 left-0 bg-primary/25 transition-[width] duration-75"
          style={{ width: `${Math.max(8, Math.round(scrubbing.progress * 100))}%` }}
        />
      )}
      <span className="relative z-10 flex items-center justify-center">
        {displayLabel}
      </span>
    </button>
  );
};

const InlineTitleInput: React.FC<{
  initialTitle: string;
  placeholder: string;
  onCommit: (title: string) => void;
  onCancel: () => void;
}> = ({ initialTitle, placeholder, onCommit, onCancel }) => {
  const [value, setValue] = useState(initialTitle);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const composingRef = useRef(false);
  const finishedRef = useRef(false);

  const syncHeight = () => {
    const el = textareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(24, el.scrollHeight)}px`;
  };

  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    syncHeight();
    el.focus();
    el.select();
  }, []);

  useEffect(() => {
    syncHeight();
  }, [value]);

  const commit = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    onCommit(value);
  };

  const cancel = () => {
    if (finishedRef.current) return;
    finishedRef.current = true;
    onCancel();
  };

  return (
    <textarea
      ref={textareaRef}
      rows={1}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onCompositionStart={() => {
        composingRef.current = true;
      }}
      onCompositionEnd={() => {
        composingRef.current = false;
      }}
      onBlur={commit}
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      onDoubleClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        if (e.key === "Enter" && !e.shiftKey) {
          if (composingRef.current || e.nativeEvent.isComposing) return;
          e.preventDefault();
          e.stopPropagation();
          commit();
        } else if (e.key === "Escape") {
          e.preventDefault();
          e.stopPropagation();
          cancel();
        }
      }}
      placeholder={placeholder}
      className="w-full min-w-0 resize-none overflow-hidden rounded border border-primary/60 bg-background px-1.5 py-1 text-[13px] leading-snug text-foreground focus:outline-none"
    />
  );
};

const QUICK_TIME_PRESETS = ["09:00", "14:00", "18:00", "20:00"] as const;

const QUICK_REPEAT_PRESETS: {
  id: "none" | RecurrenceFrequency;
  label: string;
}[] = [
  { id: "none", label: "不重复" },
  { id: "daily", label: "每天" },
  { id: "weekdays", label: "工作日" },
  { id: "weekly", label: "每周" },
  { id: "monthly", label: "每月" },
];

const TaskQuickScheduleTrigger: React.FC<{
  task: TaskItem;
  locale: string;
  disabled?: boolean;
  onOpenEditor: () => void;
  onScheduleChange: (dueDate?: string, startTime?: string) => void;
  onRecurrenceChange: (recurrence?: TaskRecurrence) => void;
  onOpenChange?: (open: boolean) => void;
  className: string;
  title: string;
  children: React.ReactNode;
}> = ({
  task,
  locale,
  disabled = false,
  onOpenEditor,
  onScheduleChange,
  onRecurrenceChange,
  onOpenChange,
  className,
  title,
  children,
}) => {
  const [open, setOpenState] = useState(false);
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number }>({
    left: 8,
    top: 8,
  });
  const [timeDraft, setTimeDraft] = useState(task.startTime ?? "");

  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const openTimerRef = useRef<number | null>(null);
  const closeTimerRef = useRef<number | null>(null);
  const inputFocusedRef = useRef(false);

  const setOpen = (next: boolean) => {
    setOpenState(next);
    onOpenChange?.(next);
  };

  const clearTimers = () => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  useEffect(() => {
    setTimeDraft(task.startTime ?? "");
  }, [task.startTime]);

  useEffect(() => {
    if (disabled && open) {
      clearTimers();
      setOpen(false);
    }
  }, [disabled, open]);

  useEffect(() => clearTimers, []);

  useEffect(() => {
    if (!open) return;
    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (triggerRef.current?.contains(target)) return;
      if (popoverRef.current?.contains(target)) return;
      clearTimers();
      setOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        clearTimers();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", onMouseDown, true);
    document.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("mousedown", onMouseDown, true);
      document.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open]);

  const computePos = () => {
    const el = triggerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const popoverW = 272;
    const estH = 412;
    const left = Math.max(
      8,
      Math.min(rect.right - popoverW, window.innerWidth - popoverW - 8)
    );
    const spaceBelow = window.innerHeight - rect.bottom - 8;
    const spaceAbove = rect.top - 8;
    if (spaceBelow < estH && spaceAbove > spaceBelow) {
      setPos({
        left,
        bottom: Math.max(8, window.innerHeight - rect.top + 6),
      });
    } else {
      setPos({
        left,
        top: Math.max(8, rect.bottom + 6),
      });
    }
  };

  const scheduleOpen = () => {
    if (disabled) return;
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
    if (open) return;
    if (openTimerRef.current !== null) return;
    openTimerRef.current = window.setTimeout(() => {
      openTimerRef.current = null;
      computePos();
      setOpen(true);
    }, 120);
  };

  const scheduleClose = () => {
    if (openTimerRef.current !== null) {
      window.clearTimeout(openTimerRef.current);
      openTimerRef.current = null;
    }
    if (inputFocusedRef.current) return;
    if (closeTimerRef.current !== null) {
      window.clearTimeout(closeTimerRef.current);
    }
    closeTimerRef.current = window.setTimeout(() => {
      closeTimerRef.current = null;
      if (!inputFocusedRef.current) {
        setOpen(false);
      }
    }, 220);
  };

  const commitTimeDraft = () => {
    const trimmed = timeDraft.trim();
    if (!trimmed) {
      if (task.startTime) {
        onScheduleChange(task.dueDate, undefined);
      }
      return;
    }
    const parsed = parseTimeValue(trimmed);
    if (parsed) {
      const formatted = `${parsed.hour}:${parsed.minute}`;
      setTimeDraft(formatted);
      onScheduleChange(task.dueDate || getOffsetDateStr(0), formatted);
    } else {
      setTimeDraft(task.startTime ?? "");
    }
  };

  const today = getOffsetDateStr(0);
  const tomorrow = getOffsetDateStr(1);
  const afterTomorrow = getOffsetDateStr(2);
  const nextMonday = getNextMondayDateStr();

  const dateQuickOptions = [
    { label: "今天", value: today },
    { label: "明天", value: tomorrow },
    { label: "后天", value: afterTomorrow },
    { label: "下周一", value: nextMonday },
  ];

  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        onMouseEnter={scheduleOpen}
        onMouseLeave={scheduleClose}
        onClick={(e) => {
          e.stopPropagation();
          clearTimers();
          setOpen(false);
          onOpenEditor();
        }}
        className={className}
        title={title}
      >
        {children}
      </button>

      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            ref={popoverRef}
            data-custom-select-menu="true"
            style={{
              left: pos.left,
              top: pos.top,
              bottom: pos.bottom,
              width: 272,
            }}
            onMouseEnter={() => {
              if (closeTimerRef.current !== null) {
                window.clearTimeout(closeTimerRef.current);
                closeTimerRef.current = null;
              }
            }}
            onMouseLeave={scheduleClose}
            onPointerDown={(e) => e.stopPropagation()}
            onMouseDown={(e) => e.stopPropagation()}
            onClick={(e) => e.stopPropagation()}
            onDoubleClick={(e) => e.stopPropagation()}
            className="pointer-events-auto fixed z-[120] rounded-xl border border-border bg-popover p-2.5 text-popover-foreground shadow-popover-soft animate-fade-in select-none"
          >
            {/* Header Summary + Clear */}
            <div className="mb-2 flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-1.5 text-xs font-medium text-foreground">
                <Calendar className="h-3.5 w-3.5 shrink-0 text-primary" />
                <span className="truncate font-mono text-[11.5px]">
                  {task.dueDate
                    ? `${task.dueDate}${task.startTime ? ` ${task.startTime}` : ""}`
                    : "快捷设置日期与时间"}
                </span>
              </div>
              {(task.dueDate || task.startTime || task.recurrence) && (
                <button
                  type="button"
                  onClick={() => {
                    onScheduleChange(undefined, undefined);
                    if (task.recurrence) onRecurrenceChange(undefined);
                  }}
                  className="shrink-0 rounded px-1.5 py-0.5 text-[11px] text-destructive hover:bg-destructive/12"
                >
                  清除
                </button>
              )}
            </div>

            {/* Quick Date Presets */}
            <div className="mb-2 grid grid-cols-4 gap-1">
              {dateQuickOptions.map((opt) => {
                const active = task.dueDate === opt.value;
                return (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => onScheduleChange(opt.value, task.startTime)}
                    className={`rounded py-1 text-[11px] font-medium transition-colors ${
                      active
                        ? "bg-primary text-primary-foreground"
                        : "bg-muted/65 text-muted-foreground hover:bg-accent hover:text-foreground"
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {/* Compact Inline Calendar */}
            <InlineCalendarGrid
              value={task.dueDate ?? ""}
              onSelect={(dateStr) => onScheduleChange(dateStr, task.startTime)}
              compact
            />

            {/* Quick Time Row */}
            <div className="mt-2 space-y-1.5 border-t border-border/60 pt-2">
              <div className="grid grid-cols-4 gap-1">
                {QUICK_TIME_PRESETS.map((preset) => {
                  const active = task.startTime === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      onClick={() =>
                        onScheduleChange(task.dueDate || today, preset)
                      }
                      className={`rounded py-1 font-mono text-[11px] transition-colors ${
                        active
                          ? "bg-primary font-medium text-primary-foreground"
                          : "bg-muted/65 text-muted-foreground hover:bg-accent hover:text-foreground"
                      }`}
                    >
                      {preset}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-1.5">
                <Clock className="h-3 w-3 shrink-0 text-muted-foreground" />
                <input
                  type="text"
                  value={timeDraft}
                  onFocus={() => {
                    inputFocusedRef.current = true;
                  }}
                  onBlur={() => {
                    inputFocusedRef.current = false;
                    commitTimeDraft();
                  }}
                  onChange={(e) => setTimeDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      e.stopPropagation();
                      commitTimeDraft();
                    }
                  }}
                  placeholder="时间 HH:mm"
                  aria-label="快捷输入时间"
                  className="h-6 min-w-0 flex-1 rounded border border-border bg-background px-1.5 font-mono text-[11px] text-foreground placeholder:text-muted-foreground/55 focus:border-ring/70 focus:outline-none"
                />
                {task.startTime && (
                  <button
                    type="button"
                    onClick={() => onScheduleChange(task.dueDate, undefined)}
                    title="清除时间"
                    className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            </div>

            {/* Quick Repeat Row */}
            <div className="mt-2 space-y-1.5 border-t border-border/60 pt-2">
              <div className="flex items-center justify-between gap-1.5">
                <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
                  <Repeat
                    className={`h-3 w-3 shrink-0 ${
                      task.recurrence ? "text-primary" : "text-muted-foreground"
                    }`}
                  />
                  <span>
                    {task.recurrence
                      ? formatRecurrenceLabel(task.recurrence, locale)
                      : "重复周期"}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => {
                    clearTimers();
                    setOpen(false);
                    onOpenEditor();
                  }}
                  className="rounded px-1 py-0.5 text-[10.5px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  自定义…
                </button>
              </div>
              <div className="grid grid-cols-5 gap-1">
                {QUICK_REPEAT_PRESETS.map((opt) => {
                  const active =
                    opt.id === "none"
                      ? !task.recurrence
                      : task.recurrence?.frequency === opt.id &&
                        (!task.recurrence.interval || task.recurrence.interval === 1) &&
                        (!task.recurrence.weekdays ||
                          task.recurrence.weekdays.length <= 1);
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        if (opt.id === "none") {
                          onRecurrenceChange(undefined);
                        } else {
                          onRecurrenceChange({ frequency: opt.id });
                        }
                      }}
                      className={`rounded py-1 text-[10.5px] font-medium transition-colors ${
                        active
                          ? "bg-primary text-primary-foreground"
                          : "bg-muted/65 text-muted-foreground hover:bg-accent hover:text-foreground"
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
};

const TaskCardImpl: React.FC<TaskCardProps> = ({
  task,
  colId,
  showNotes,
  showImage,
  showEffort,
  showDate,
  hideTodayDateLabel = false,
  minimalMode,
  isSelected,
  selectionOrder,
  multiSelectActive,
  isFocusing,
  isRenaming,
  isBeingDragged,
  insertPosition,
  isCollapsed,
  resolvingStatus,
  locale,
  t,
  actions,
}) => {
  const [isFileDragOver, setIsFileDragOver] = useState(false);
  const [isEffortPressed, setIsEffortPressed] = useState(false);
  const [scheduleHoverOpen, setScheduleHoverOpen] = useState(false);
  const [copiedText, setCopiedText] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);
  const [isOverflowing, setIsOverflowing] = useState(false);
  const [hoverPreviewPos, setHoverPreviewPos] = useState<{
    left: number;
    top: number;
  } | null>(null);
  const cardElRef = useRef<HTMLDivElement | null>(null);
  const contentRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const hoverPreviewTimerRef = useRef<number | null>(null);

  const clearHoverPreview = () => {
    if (hoverPreviewTimerRef.current !== null) {
      window.clearTimeout(hoverPreviewTimerRef.current);
      hoverPreviewTimerRef.current = null;
    }
    setHoverPreviewPos(null);
  };

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
      if (hoverPreviewTimerRef.current !== null) {
        window.clearTimeout(hoverPreviewTimerRef.current);
      }
    };
  }, []);
  const isDone = task.status === "done";
  const recurrenceLabel = task.recurrence
    ? formatRecurrenceLabel(task.recurrence, locale)
    : "";
  const showInsertBefore = insertPosition === "before";
  const showInsertAfter = insertPosition === "after";
  const attachments = getTaskAttachments(task);
  const displayTitle = stripLegacyFolderTokens(task.title) || task.title;
  const taskUrl =
    attachments.length === 0 ? parseTaskUrl(displayTitle) : null;

  // Hide redundant raw path notes on legacy folder/file tasks where notes === path
  const rawNotes = task.notes ? stripLegacyFolderTokens(task.notes) : undefined;
  const isRedundantPathNote =
    task.notes &&
    attachments.some(
      (a) =>
        task.notes!.trim() === a.path.trim() ||
        task.notes!.trim() === `[[${a.path.trim()}]]`
    );
  const effectiveNotes =
    rawNotes && !isRedundantPathNote ? rawNotes : undefined;

  useLayoutEffect(() => {
    const el = contentRef.current;
    if (!el || isExpanded || isRenaming || isCollapsed) {
      if (isRenaming || isCollapsed) setIsOverflowing(false);
      return;
    }
    const check = () => {
      setIsOverflowing(el.scrollHeight > el.clientHeight + 2);
    };
    check();
    if (typeof ResizeObserver === "undefined") return;
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  }, [displayTitle, effectiveNotes, minimalMode, showNotes, isExpanded, isRenaming, isCollapsed]);

  useEffect(() => {
    if (isExpanded || isRenaming || isBeingDragged || !isOverflowing) {
      clearHoverPreview();
    }
  }, [isExpanded, isRenaming, isBeingDragged, isOverflowing]);

  const scheduleHoverPreview = () => {
    if (!isOverflowing || isExpanded || isRenaming || isBeingDragged) return;
    if (hoverPreviewTimerRef.current !== null) {
      window.clearTimeout(hoverPreviewTimerRef.current);
    }
    hoverPreviewTimerRef.current = window.setTimeout(() => {
      hoverPreviewTimerRef.current = null;
      const rect = cardElRef.current?.getBoundingClientRect();
      if (!rect) return;
      const tipW = 340;
      const tipMaxH = 320;
      let left = rect.right + 10;
      if (left + tipW > window.innerWidth - 12) {
        left = Math.max(12, rect.left - tipW - 10);
      }
      const top = Math.max(
        12,
        Math.min(rect.top, window.innerHeight - tipMaxH - 12)
      );
      setHoverPreviewPos({ left, top });
    }, 220);
  };

  const handleCopyCardText = (e: React.MouseEvent) => {
    e.stopPropagation();
    const textToCopy =
      effectiveNotes && !effectiveNotes.startsWith(displayTitle)
        ? `${displayTitle}\n${effectiveNotes}`
        : displayTitle;
    void copyTextToClipboard(textToCopy);
    setCopiedText(true);
    if (copyTimerRef.current) window.clearTimeout(copyTimerRef.current);
    copyTimerRef.current = window.setTimeout(() => {
      setCopiedText(false);
    }, 1400);
  };

  const canCollapseCard =
    !minimalMode &&
    ((showNotes && Boolean(effectiveNotes)) ||
      (showImage && Boolean(task.imagePreview)) ||
      displayTitle.includes("\n") ||
      displayTitle.length > 26 ||
      isCollapsed);

  return (
    <div
      data-kanban-card="true"
      onContextMenu={(e) => {
        const linkEl = (e.target as HTMLElement | null)?.closest(
          "a[href]"
        ) as HTMLAnchorElement | null;
        actions.openAreaContextMenu(e, {
          kind: "card",
          taskId: task.id,
          colId,
          linkUrl: linkEl?.href || undefined,
        });
      }}
      className="relative"
    >
      {showInsertBefore && (
        <div className="mb-1.5 h-0.5 w-full rounded-full bg-primary shadow-[0_0_8px_hsl(var(--primary)/0.55)]" />
      )}
      <div
        ref={cardElRef}
        data-kanban-card-id={task.id}
        data-kanban-col-id={colId}
        draggable={!isRenaming && !isEffortPressed && !scheduleHoverOpen}
        onMouseEnter={scheduleHoverPreview}
        onMouseLeave={clearHoverPreview}
        onDragStart={(e) => {
          if (isRenaming || isEffortPressed || scheduleHoverOpen) {
            e.preventDefault();
            return;
          }
          clearHoverPreview();
          actions.onImageLeave();
          actions.onDragStart(e, task.id);
        }}
        onDragEnd={actions.onDragEnd}
        onDragOver={(e) => {
          if (isOsFileDrag(e.dataTransfer)) {
            e.preventDefault();
            e.stopPropagation();
            e.dataTransfer.dropEffect = "copy";
            if (!isFileDragOver) setIsFileDragOver(true);
            return;
          }
          actions.onDragOver(e, colId, task.id);
        }}
        onDragLeave={() => {
          if (isFileDragOver) setIsFileDragOver(false);
        }}
        onDrop={(e) => {
          if (isFileDragOver) setIsFileDragOver(false);
          actions.onDrop(e, colId, task.id);
        }}
        onClick={(e) => {
          if (isRenaming) return;
          if (multiSelectActive || e.ctrlKey || e.metaKey || e.shiftKey) {
            e.preventDefault();
            e.stopPropagation();
            actions.onSelectCard(task, e);
          }
        }}
        onDoubleClick={(e) => {
          if (isRenaming || multiSelectActive) return;
          if ((e.target as HTMLElement).closest("button, input, textarea")) {
            return;
          }
          e.preventDefault();
          e.stopPropagation();
          clearHoverPreview();
          actions.openTaskEditor(task);
        }}
        className={`group relative ${
          isRenaming
            ? "cursor-default"
            : multiSelectActive
            ? "cursor-pointer select-none"
            : "cursor-grab active:cursor-grabbing"
        } rounded-md border ${
          minimalMode ? "px-2 py-1.5" : "px-2.5 py-2"
        } transition-colors duration-150 ${
          isFileDragOver
            ? "border-primary/70 bg-primary/[0.1] ring-2 ring-primary/35 shadow-card-hover"
            : resolvingStatus
            ? "border-primary/50 bg-primary/[0.05] shadow-card-rest"
            : isSelected
            ? "border-primary/70 bg-primary/[0.09] ring-1 ring-primary/50 shadow-card-rest"
            : isBeingDragged
            ? "opacity-35 scale-[0.98] border-border bg-card shadow-none"
            : isFocusing
            ? "border-primary/50 bg-primary/[0.07] shadow-card-rest"
            : isDone
            ? task.priorityColor
              ? `${TASK_PRIORITY_CARD_CLASS[task.priorityColor]} opacity-55 shadow-none`
              : "border-border/45 bg-card/55 opacity-55 shadow-none"
            : task.priorityColor
            ? TASK_PRIORITY_CARD_CLASS[task.priorityColor]
            : "border-border/75 bg-card shadow-card-rest hover:border-foreground/15 hover:bg-surface-elevated"
        }`}
      >
        {isFileDragOver && (
          <div className="pointer-events-none mb-1.5 flex items-center gap-1.5 rounded bg-primary/15 px-2 py-1 text-[10.5px] font-medium text-primary">
            <FolderPlus className="h-3 w-3 shrink-0" />
            <span className="truncate">松手附加文件夹 / 文件到此卡片</span>
          </div>
        )}
        <div className="flex items-start gap-2">
          {/* Selection order badge when selected, otherwise Minimalist Hairline Checkbox */}
          {isSelected && selectionOrder !== null ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                actions.onSelectCard(task, e);
              }}
              className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-primary font-mono text-[10px] font-semibold leading-none text-primary-foreground shadow-sm"
              title={`已选中（第 ${selectionOrder} 项），点击取消`}
            >
              {selectionOrder}
            </button>
          ) : (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                actions.toggleDone(task, colId);
              }}
              className={`mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[4px] border transition-colors ${
                isDone
                  ? "border-primary/70 bg-primary/15 text-primary"
                  : "border-muted-foreground/50 hover:border-primary"
              }`}
              title={isDone ? t("kanban.restoreTodo") : t("kanban.markDone")}
            >
              {isDone && <Check className="h-2.5 w-2.5 stroke-[2.5]" />}
            </button>
          )}

          <div
            ref={contentRef}
            className={`flex-1 min-w-0 ${
              !isRenaming && !isCollapsed && !isExpanded
                ? "max-h-[4.6rem] overflow-hidden"
                : ""
            }`}
          >
            <div className="flex items-start justify-between gap-1">
              <div className="flex min-w-0 flex-1 items-start gap-1.5">
                {taskUrl ? (
                  <SiteFavicon url={taskUrl} />
                ) : (
                  task.importance === 3 &&
                  !isDone && (
                    <Star
                      className="mt-0.5 h-3 w-3 shrink-0 text-shiba-400"
                      fill="currentColor"
                    />
                  )
                )}
                {isRenaming ? (
                  <InlineTitleInput
                    initialTitle={displayTitle}
                    placeholder={t("kanban.taskTitlePlaceholder")}
                    onCommit={(title) =>
                      actions.commitRename(task.id, title)
                    }
                    onCancel={actions.cancelRename}
                  />
                ) : taskUrl ? (
                  <a
                    href={taskUrl.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    draggable={false}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (isTauriRuntime()) {
                        e.preventDefault();
                        openPathInOs(taskUrl.href).catch(() => {});
                      }
                    }}
                    onDoubleClick={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      clearHoverPreview();
                      actions.openTaskEditor(task);
                    }}
                    title={taskUrl.href}
                    className={`min-w-0 flex-1 truncate text-[13px] leading-snug underline decoration-primary/40 underline-offset-2 transition-colors hover:decoration-primary ${
                      isDone
                        ? "text-muted-foreground line-through"
                        : "text-primary hover:brightness-110"
                    }`}
                  >
                    {formatMiddleEllipsisUrl(taskUrl)}
                  </a>
                ) : (
                  <p
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      clearHoverPreview();
                      actions.openTaskEditor(task);
                    }}
                    title={
                      isOverflowing && !isExpanded
                        ? undefined
                        : "双击编辑详情"
                    }
                    className={`min-w-0 flex-1 break-words text-[13px] leading-snug ${
                      isCollapsed ? "truncate" : "whitespace-pre-wrap"
                    } ${
                      isDone ? "text-zinc-500 line-through" : "text-foreground"
                    }`}
                  >
                    {displayTitle}
                  </p>
                )}
              </div>

              <div className="flex shrink-0 items-center gap-0.5">
                {minimalMode && task.recurrence && !isRenaming && (
                  <span
                    className="inline-flex items-center gap-0.5 rounded px-1 py-0.5 text-[10px] text-primary/85"
                    title={`${recurrenceLabel}${task.dueDate ? ` · ${task.dueDate}` : ""}`}
                  >
                    <Repeat className="h-2.5 w-2.5 shrink-0" />
                  </span>
                )}
                {!isRenaming && (isOverflowing || isExpanded) ? (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      clearHoverPreview();
                      setIsExpanded((v) => !v);
                    }}
                    className="shrink-0 rounded p-0.5 text-muted-foreground opacity-70 transition hover:bg-accent hover:text-foreground group-hover:opacity-100"
                    title={isExpanded ? "收起内容" : "展开全部内容"}
                  >
                    {isExpanded ? (
                      <ChevronUp className="h-3.5 w-3.5" />
                    ) : (
                      <ChevronDown className="h-3.5 w-3.5" />
                    )}
                  </button>
                ) : (
                  canCollapseCard && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        actions.toggleCardCollapse(task.id);
                      }}
                      className="shrink-0 rounded p-0.5 text-zinc-500 opacity-60 transition hover:bg-white/[0.08] hover:text-zinc-200 group-hover:opacity-100"
                      title={
                        isCollapsed
                          ? t("kanban.expandFolder")
                          : t("kanban.collapseFolder")
                      }
                    >
                      {isCollapsed ? (
                        <ChevronRight className="h-3.5 w-3.5" />
                      ) : (
                        <ChevronDown className="h-3.5 w-3.5" />
                      )}
                    </button>
                  )
                )}
              </div>
            </div>

            {!minimalMode && !isCollapsed && showNotes && effectiveNotes && (
              <p
                className={`mt-1 whitespace-pre-wrap break-words text-xs leading-snug text-muted-foreground ${
                  isExpanded ? "" : "line-clamp-2"
                }`}
              >
                {effectiveNotes}
              </p>
            )}
          </div>
        </div>

        {/* Minimalist mode: floating hover quick actions (zero extra vertical height) */}
        {minimalMode && !isRenaming && !multiSelectActive && (
          <div
            className={`absolute ${
              isOverflowing || isExpanded ? "right-7" : "right-1"
            } top-1 z-10 flex items-center gap-0.5 rounded-md border border-border/70 bg-card/95 px-0.5 py-0.5 shadow-sm backdrop-blur-sm transition-opacity ${
              scheduleHoverOpen || copiedText
                ? "opacity-100"
                : "pointer-events-none opacity-0 group-hover:pointer-events-auto group-hover:opacity-100"
            }`}
          >
            <button
              type="button"
              onClick={handleCopyCardText}
              className={`rounded p-1 transition-colors hover:bg-accent ${
                copiedText
                  ? "text-emerald-400"
                  : "text-zinc-400 hover:text-foreground"
              }`}
              title={copiedText ? "已复制文本" : "复制文本"}
            >
              {copiedText ? (
                <Check className="h-3 w-3" />
              ) : (
                <Copy className="h-3 w-3" />
              )}
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                actions.startRename(task, colId);
              }}
              className="rounded p-1 text-zinc-400 hover:bg-accent hover:text-foreground"
              title={t("kanban.renameCard")}
            >
              <Pencil className="h-3 w-3" />
            </button>
            <TaskQuickScheduleTrigger
              task={task}
              locale={locale}
              disabled={isBeingDragged}
              onOpenChange={setScheduleHoverOpen}
              onOpenEditor={() => actions.openTaskEditor(task)}
              onScheduleChange={(d, tm) => actions.setTaskSchedule(task.id, d, tm)}
              onRecurrenceChange={(rec) => actions.setTaskRecurrence(task.id, rec)}
              className={`rounded p-1 transition-colors hover:bg-accent ${
                scheduleHoverOpen
                  ? "bg-primary/15 text-primary"
                  : "text-zinc-400 hover:text-foreground"
              }`}
              title="悬停快捷设置日期与重复 · 点击打开完整弹窗"
            >
              <Calendar className="h-3 w-3" />
            </TaskQuickScheduleTrigger>
            {!isDone && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  actions.startFocus(task);
                }}
                className="rounded p-1 text-zinc-400 hover:bg-accent hover:text-shiba-400"
                title={t("kanban.focus")}
              >
                <Play className="h-3 w-3" />
              </button>
            )}
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                actions.toggleStar(task);
              }}
              className={`rounded p-1 hover:bg-accent ${
                task.importance === 3
                  ? "text-shiba-400"
                  : "text-zinc-500 hover:text-foreground"
              }`}
              title={t("kanban.star")}
            >
              <Star
                className="h-3 w-3"
                fill={task.importance === 3 ? "currentColor" : "none"}
              />
            </button>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                actions.requestDelete(task);
              }}
              className="rounded p-1 text-zinc-500 hover:bg-accent hover:text-rose-400"
              title={t("common.delete")}
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        )}

        {!minimalMode && !isCollapsed && (
          <div className="mt-1.5 flex items-center justify-between pl-5.5">
            <div className="flex flex-wrap items-center gap-1">
              {showEffort && (
                <EffortScrubBadge
                  task={task}
                  onCycle={actions.cycleEffort}
                  onCommitMinutes={actions.setEstimatedMinutes}
                  onPressChange={setIsEffortPressed}
                />
              )}
              {showDate &&
                ((task.dueDate &&
                  (!hideTodayDateLabel || Boolean(task.startTime))) ||
                  Boolean(task.recurrence)) && (
                  <TaskQuickScheduleTrigger
                    task={task}
                    locale={locale}
                    disabled={isBeingDragged}
                    onOpenEditor={() => actions.openTaskEditor(task)}
                    onScheduleChange={(d, tm) => actions.setTaskSchedule(task.id, d, tm)}
                    onRecurrenceChange={(rec) =>
                      actions.setTaskRecurrence(task.id, rec)
                    }
                    className="flex items-center gap-1 rounded border border-primary/25 bg-primary/10 px-1.5 py-0.5 font-mono text-[11px] text-primary transition-colors hover:bg-primary/15"
                    title={
                      task.recurrence
                        ? `重复：${recurrenceLabel} · 悬停快捷改期或修改重复 · 点击打开详情`
                        : "悬停快捷改期 · 点击打开详情设置"
                    }
                  >
                    {task.dueDate &&
                      (!hideTodayDateLabel ? (
                        <>
                          <Calendar className="h-2.5 w-2.5" />
                          <span>
                            {formatShortDate(task.dueDate)}
                            {task.startTime
                              ? ` ${formatTaskTimeRange(task.startTime, task.endTime)}`
                              : ""}
                          </span>
                        </>
                      ) : task.startTime ? (
                        <>
                          <Clock className="h-2.5 w-2.5" />
                          <span>
                            {formatTaskTimeRange(task.startTime, task.endTime)}
                          </span>
                        </>
                      ) : null)}
                    {task.recurrence && (
                      <span className="inline-flex items-center gap-0.5 font-sans text-[10.5px]">
                        <Repeat className="h-2.5 w-2.5 shrink-0" />
                        <span>{recurrenceLabel}</span>
                      </span>
                    )}
                    {task.syncToCalendar === true && (
                      <CalendarCheck2
                        className="h-2.5 w-2.5 shrink-0 text-primary"
                        aria-label="已同步到系统日历"
                      />
                    )}
                  </TaskQuickScheduleTrigger>
                )}
              {showImage && task.imagePreview && (
                <button
                  type="button"
                  draggable={false}
                  onMouseEnter={(e) => {
                    if (!isBeingDragged) {
                      actions.onImageHover(task.imagePreview!, e);
                    }
                  }}
                  onMouseLeave={actions.onImageLeave}
                  onClick={(e) => {
                    e.stopPropagation();
                    actions.onImageLeave();
                    if (task.imagePath && isTauriRuntime()) {
                      openPathInOs(task.imagePath).catch(() => {});
                    } else {
                      actions.openTaskEditor(task);
                    }
                  }}
                  onDoubleClick={(e) => e.stopPropagation()}
                  className="flex items-center justify-center rounded border border-border/60 bg-muted/50 px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:border-primary/40 hover:bg-accent hover:text-foreground"
                >
                  <ImageIcon className="h-3.5 w-3.5 shrink-0 text-sky-400" />
                </button>
              )}
              {attachments.length > 0 && (
                <CardAttachmentsTrigger
                  taskId={task.id}
                  attachments={attachments}
                  onRemove={actions.removeTaskAttachment}
                />
              )}
              {showEffort && task.actualMinutes > 0 && (
                <span className="font-mono text-[11px] text-muted-foreground">
                  {task.actualMinutes}m
                </span>
              )}
            </div>

            <div
              className={`flex items-center gap-0.5 transition ${
                scheduleHoverOpen || copiedText
                  ? "opacity-100"
                  : "opacity-100 sm:opacity-0 sm:group-hover:opacity-100"
              }`}
            >
              <button
                type="button"
                onClick={handleCopyCardText}
                className={`rounded p-1 hover:bg-white/[0.08] ${
                  copiedText
                    ? "text-emerald-400"
                    : "text-zinc-400 hover:text-zinc-100"
                }`}
                title={copiedText ? "已复制文本" : "复制文本"}
              >
                {copiedText ? (
                  <Check className="h-3 w-3" />
                ) : (
                  <Copy className="h-3 w-3" />
                )}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  actions.startRename(task, colId);
                }}
                className="rounded p-1 text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-100"
                title={t("kanban.renameCard")}
              >
                <Pencil className="h-3 w-3" />
              </button>
              <TaskQuickScheduleTrigger
                task={task}
                locale={locale}
                disabled={isBeingDragged}
                onOpenChange={setScheduleHoverOpen}
                onOpenEditor={() => actions.openTaskEditor(task)}
                onScheduleChange={(d, tm) => actions.setTaskSchedule(task.id, d, tm)}
                onRecurrenceChange={(rec) =>
                  actions.setTaskRecurrence(task.id, rec)
                }
                className={`rounded p-1 transition-colors hover:bg-white/[0.08] ${
                  scheduleHoverOpen
                    ? "bg-primary/15 text-primary"
                    : "text-zinc-400 hover:text-shiba-300"
                }`}
                title="悬停快捷设置日期与重复 · 点击打开完整弹窗"
              >
                <Calendar className="h-3 w-3" />
              </TaskQuickScheduleTrigger>
              {!isDone && (
                <button
                  onClick={() => actions.startFocus(task)}
                  className="rounded p-1 text-zinc-400 hover:bg-white/[0.08] hover:text-shiba-400"
                  title={t("kanban.focus")}
                >
                  <Play className="h-3 w-3" />
                </button>
              )}
              <button
                onClick={() => actions.toggleStar(task)}
                className={`rounded p-1 hover:bg-white/[0.08] ${
                  task.importance === 3
                    ? "text-shiba-400"
                    : "text-zinc-500 hover:text-zinc-200"
                }`}
                title={t("kanban.star")}
              >
                <Star
                  className="h-3 w-3"
                  fill={task.importance === 3 ? "currentColor" : "none"}
                />
              </button>
              <button
                onClick={() => actions.requestDelete(task)}
                className="rounded p-1 text-zinc-500 hover:bg-white/[0.08] hover:text-rose-400"
                title={t("common.delete")}
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          </div>
        )}
        {resolvingStatus && (
          <div className="mt-1.5 rounded bg-primary/[0.08] px-2 py-1">
            <div className="flex items-center justify-between gap-1.5 text-[10.5px] text-primary">
              <span className="flex min-w-0 items-center gap-1.5 font-medium">
                <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                <span className="truncate">{resolvingStatus.label}</span>
              </span>
              <span className="shrink-0 font-mono text-[10px] tabular-nums text-primary/80">
                {resolvingStatus.percent}%
              </span>
            </div>
            <div className="mt-1 h-0.5 w-full overflow-hidden rounded-full bg-primary/20">
              <div
                className="h-full rounded-full bg-primary transition-all duration-200"
                style={{ width: `${resolvingStatus.percent}%` }}
              />
            </div>
          </div>
        )}
      </div>
      {showInsertAfter && (
        <div className="mt-1.5 h-0.5 w-full rounded-full bg-shiba-400 shadow-[0_0_8px_rgba(251,191,36,0.6)]" />
      )}

      {/* Full-content hover preview tooltip when card text exceeds max height */}
      {hoverPreviewPos &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            style={{ left: hoverPreviewPos.left, top: hoverPreviewPos.top }}
            className="pointer-events-none fixed z-[9999] max-h-[60vh] w-[340px] max-w-[85vw] overflow-hidden rounded-lg border border-border bg-popover/98 px-3 py-2 text-popover-foreground shadow-popover-soft backdrop-blur-md"
          >
            <p className="whitespace-pre-wrap break-words text-[12.5px] leading-relaxed text-foreground">
              {displayTitle}
            </p>
            {effectiveNotes && !effectiveNotes.startsWith(displayTitle) && (
              <p className="mt-1.5 whitespace-pre-wrap break-words border-t border-border/60 pt-1.5 text-[11.5px] leading-relaxed text-muted-foreground">
                {effectiveNotes}
              </p>
            )}
          </div>,
          document.body
        )}
    </div>
  );
};

export const TaskCard = React.memo(TaskCardImpl);
TaskCard.displayName = "TaskCard";
