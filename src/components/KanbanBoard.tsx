import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  CalendarClock,
  CheckCircle2,
  Clock,
  Columns3,
  Kanban,
  LayoutGrid,
  LayoutPanelTop,
  Merge,
  Minus,
  Pause,
  Play,
  Plus,
  Rows3,
  Scan,
  SeparatorHorizontal,
  X,
} from "lucide-react";
import {
  BoardColumn,
  COLUMN_COLORS,
  ColumnDisplayOptions,
  ColumnGroup,
  EFFORT_MINUTES,
  EffortSize,
  TaskItem,
  TaskPriorityColor,
  TaskRecurrence,
  WorkspaceData,
} from "../types";
import {
  applyTaskToggleDone,
  doesTaskOccurOnDate,
  hasRecurrenceInRange,
  normalizeRecurrence,
} from "../lib/recurrence";
import {
  FolderEntry,
  inspectPath,
  isTauriRuntime,
  listFolderEntries,
  savePastedImage,
  uid,
} from "../lib/storage";
import { useI18n } from "../lib/i18n";
import {
  AreaMenuRequest,
  AreaMenuState,
  InsertPosition,
  formatClock,
  getDefaultThisWeekDateStr,
  getLocalTodayStr,
  getLocalWeekBounds,
} from "./kanban/constants";
import { useStableCallback } from "./kanban/useStableCallback";
import {
  DropResolveProgress,
  buildTasksFromResolvedItems,
  extractFolderDisplayName,
  getTaskAttachments,
  isOsFileDrag,
  mergeTaskAttachments,
  startResolveDroppedOsItems,
  stripLegacyFolderTokens,
} from "./kanban/dropUtils";
import { TaskCardActions } from "./kanban/TaskCard";
import { KanbanColumn, KanbanColumnActions } from "./kanban/KanbanColumn";
import { DoneTasksView } from "./kanban/DoneTasksView";
import {
  ConfirmDeleteColumnDialog,
  ConfirmDeleteTaskDialog,
  TaskEditFields,
  TaskEditorDialog,
} from "./kanban/KanbanDialogs";
import {
  AreaContextMenu,
  ColumnContextMenu,
} from "./kanban/KanbanContextMenus";
import {
  CardFoldArchiveOverlay,
  CardFoldFlight,
} from "./kanban/CardFoldArchiveOverlay";
import { playPaperArchiveSound } from "../lib/soundEffects";

interface KanbanBoardProps {
  workspace: WorkspaceData;
  onUpdate: (next: WorkspaceData) => void;
  onNotify?: (msg: string) => void;
}

const EMPTY_TASKS: TaskItem[] = [];

export const KanbanBoard: React.FC<KanbanBoardProps> = ({
  workspace,
  onUpdate,
  onNotify,
}) => {
  const { t, locale } = useI18n();
  const stableT = useStableCallback(t);
  const [boardTab, setBoardTab] = useState<"all" | "done">("all");
  const [layoutMode, setLayoutMode] = useState<"row" | "canvas">("row");
  const [scheduleTab, setScheduleTab] = useState<"today" | "week">("today");
  const [foldFlights, setFoldFlights] = useState<CardFoldFlight[]>([]);

  const handleFinishFoldFlight = useCallback((flightId: string) => {
    setFoldFlights((prev) => prev.filter((f) => f.id !== flightId));
  }, []);

  const triggerCardFoldArchive = useCallback(
    (task: TaskItem, sourceColId?: string) => {
      if (typeof document === "undefined") return;
      playPaperArchiveSound(475);

      const targetColId = sourceColId || task.columnId;
      const escId = (v: string) =>
        typeof CSS !== "undefined" && typeof CSS.escape === "function"
          ? CSS.escape(v)
          : v.replace(/["\\]/g, "\\$&");

      const cardEl =
        (document.querySelector(
          `[data-kanban-card-id="${escId(task.id)}"][data-kanban-col-id="${escId(
            targetColId
          )}"]`
        ) as HTMLElement | null) ??
        (document.querySelector(
          `[data-kanban-card-id="${escId(task.id)}"]`
        ) as HTMLElement | null);

      if (!cardEl) return;

      const startRectDom = cardEl.getBoundingClientRect();
      if (startRectDom.width <= 0 || startRectDom.height <= 0) return;

      const resolvedColId =
        cardEl.getAttribute("data-kanban-col-id") || targetColId;
      const archiveEl =
        (document.querySelector(
          `[data-archive-trigger-col="${escId(resolvedColId)}"]`
        ) as HTMLElement | null) ??
        (document.querySelector(
          `[data-archive-trigger-col="${escId(task.columnId)}"]`
        ) as HTMLElement | null);

      let targetPoint: { x: number; y: number };
      if (archiveEl) {
        const tRect = archiveEl.getBoundingClientRect();
        targetPoint = {
          x: tRect.left + tRect.width / 2,
          y: tRect.top + tRect.height / 2,
        };
      } else {
        const colEl = columnRefs.current.get(resolvedColId);
        if (colEl) {
          const cRect = colEl.getBoundingClientRect();
          targetPoint = { x: cRect.right - 18, y: cRect.bottom - 18 };
        } else {
          targetPoint = {
            x: window.innerWidth - 32,
            y: window.innerHeight - 36,
          };
        }
      }

      const displayTitle = stripLegacyFolderTokens(task.title) || task.title;
      const flight: CardFoldFlight = {
        id: uid("fold"),
        title: displayTitle,
        colId: resolvedColId,
        startRect: {
          left: startRectDom.left,
          top: startRectDom.top,
          width: startRectDom.width,
          height: startRectDom.height,
        },
        targetPoint,
      };
      setFoldFlights((prev) => [...prev, flight]);
    },
    []
  );

  // Keep latest workspace & onUpdate in refs so callbacks stay referentially stable
  const workspaceRef = useRef(workspace);
  workspaceRef.current = workspace;
  const onUpdateRef = useRef(onUpdate);
  onUpdateRef.current = onUpdate;
  const onNotifyRef = useRef(onNotify);
  onNotifyRef.current = onNotify;

  // Freeform Canvas Pan & Zoom state
  const canvasRef = useRef<HTMLDivElement | null>(null);
  const [canvasPan, setCanvasPan] = useState({ x: 32, y: 24 });
  const [canvasZoom, setCanvasZoom] = useState(1);
  const [isPanning, setIsPanning] = useState(false);
  const [spacePressed, setSpacePressed] = useState(false);
  const [movingCol, setMovingCol] = useState<{
    colId: string;
    x: number;
    y: number;
  } | null>(null);
  const [snapGuides, setSnapGuides] = useState<{
    vertical: number[];
    horizontal: number[];
  }>({ vertical: [], horizontal: [] });

  // Column DOM refs for native OS folder drop hit-testing
  const columnRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  const registerColumnRef = useCallback(
    (colId: string, el: HTMLDivElement | null) => {
      if (el) columnRefs.current.set(colId, el);
      else columnRefs.current.delete(colId);
    },
    []
  );

  const toggleColumnCollapse = useStableCallback((colId: string) => {
    const ws = workspaceRef.current;
    onUpdateRef.current({
      ...ws,
      columns: ws.columns.map((c) =>
        c.id === colId ? { ...c, collapsed: !c.collapsed } : c
      ),
    });
  });

  const toggleColumnPin = useStableCallback((colId: string) => {
    const ws = workspaceRef.current;
    const target = ws.columns.find((c) => c.id === colId);
    if (!target) return;
    const nextPinned = !target.pinned;
    const updated = ws.columns.map((c) =>
      c.id === colId ? { ...c, pinned: nextPinned || undefined } : c
    );
    // Keep pinned columns grouped cleanly on the left edge
    const pinnedCols = updated.filter((c) => c.pinned);
    const unpinnedCols = updated.filter((c) => !c.pinned);
    onUpdateRef.current({
      ...ws,
      columns: [...pinnedCols, ...unpinnedCols],
    });
  });

  // Canvas keyboard shortcuts: Space (pan), Ctrl+= / Ctrl+- (zoom), Ctrl+0 (reset)
  useEffect(() => {
    if (layoutMode !== "canvas") return;
    const onKeyDown = (e: KeyboardEvent) => {
      const active = document.activeElement;
      const inInput =
        active &&
        (active.tagName === "INPUT" ||
          active.tagName === "TEXTAREA" ||
          (active as HTMLElement).isContentEditable);
      if (inInput) return;

      if (e.code === "Space" && !e.repeat) {
        e.preventDefault();
        setSpacePressed(true);
      } else if ((e.ctrlKey || e.metaKey) && (e.key === "=" || e.key === "+")) {
        e.preventDefault();
        setCanvasZoom((z) => Math.min(1.8, +(z + 0.1).toFixed(2)));
      } else if ((e.ctrlKey || e.metaKey) && e.key === "-") {
        e.preventDefault();
        setCanvasZoom((z) => Math.max(0.35, +(z - 0.1).toFixed(2)));
      } else if ((e.ctrlKey || e.metaKey) && e.key === "0") {
        e.preventDefault();
        setCanvasZoom(1);
        setCanvasPan({ x: 32, y: 24 });
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") setSpacePressed(false);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
    };
  }, [layoutMode]);

  const startCanvasPan = (e: React.MouseEvent<HTMLDivElement>) => {
    const isMiddle = e.button === 1;

    // Row mode: middle-mouse drag smoothly scrolls the board horizontally
    if (layoutMode === "row") {
      if (!isMiddle) return;
      const el = canvasRef.current;
      if (!el) return;
      e.preventDefault();
      setIsPanning(true);
      const startX = e.clientX;
      const originScrollLeft = el.scrollLeft;

      const onMove = (ev: MouseEvent) => {
        el.scrollLeft = originScrollLeft - (ev.clientX - startX);
      };
      const onUp = () => {
        setIsPanning(false);
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
      return;
    }

    const isEmptyClick =
      e.button === 0 &&
      (spacePressed ||
        !(e.target as HTMLElement).closest("[data-board-column]"));
    if (!isMiddle && !isEmptyClick) return;
    e.preventDefault();
    setIsPanning(true);
    const startX = e.clientX;
    const startY = e.clientY;
    const originPan = { ...canvasPan };

    const onMove = (ev: MouseEvent) => {
      setCanvasPan({
        x: originPan.x + (ev.clientX - startX),
        y: originPan.y + (ev.clientY - startY),
      });
    };
    const onUp = () => {
      setIsPanning(false);
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
  };

  const startMoveColumnOnCanvas = useStableCallback(
    (e: React.MouseEvent, col: BoardColumn, colIndex: number) => {
      if (layoutMode !== "canvas" || e.button !== 0 || spacePressed) return;
      if ((e.target as HTMLElement).closest("button, input")) return;
      e.preventDefault();
      e.stopPropagation();

      const startX = e.clientX;
      const startY = e.clientY;
      const baseX = col.x ?? colIndex * 316;
      const baseY = col.y ?? 0;
      const myW = col.collapsed ? 224 : col.width ?? 288;
      const myH = columnRefs.current.get(col.id)?.offsetHeight ?? 200;

      // Pre-collect other columns' geometry for smart snapping & alignment guides
      const others = workspaceRef.current.columns
        .map((c, idx) => ({ c, idx }))
        .filter(({ c }) => c.id !== col.id)
        .map(({ c, idx }) => {
          const ox = c.x ?? idx * 316;
          const oy = c.y ?? 0;
          const ow = c.collapsed ? 224 : c.width ?? 288;
          const oh = columnRefs.current.get(c.id)?.offsetHeight ?? 200;
          return {
            left: ox,
            right: ox + ow,
            centerX: ox + ow / 2,
            top: oy,
            bottom: oy + oh,
            centerY: oy + oh / 2,
          };
        });

      let latestX = baseX;
      let latestY = baseY;
      setMovingCol({ colId: col.id, x: baseX, y: baseY });

      const SNAP = 10;
      const GAP = 24;

      const onMove = (ev: MouseEvent) => {
        let rawX = baseX + (ev.clientX - startX) / canvasZoom;
        let rawY = baseY + (ev.clientY - startY) / canvasZoom;

        const vGuides: number[] = [];
        const hGuides: number[] = [];

        // Hold Alt to bypass snapping temporarily
        if (!ev.altKey && others.length > 0) {
          let bestDx = SNAP + 1;
          let snappedX = rawX;
          let activeVGuide: number | null = null;

          for (const o of others) {
            const xChecks: { candidateX: number; guideX: number }[] = [
              { candidateX: o.left, guideX: o.left }, // left-to-left
              { candidateX: o.right - myW, guideX: o.right }, // right-to-right
              { candidateX: o.centerX - myW / 2, guideX: o.centerX }, // center-to-center
              { candidateX: o.right + GAP, guideX: o.right + GAP }, // clean gap right
              { candidateX: o.left - GAP - myW, guideX: o.left - GAP }, // clean gap left
            ];
            for (const chk of xChecks) {
              const diff = Math.abs(rawX - chk.candidateX);
              if (diff < bestDx) {
                bestDx = diff;
                snappedX = chk.candidateX;
                activeVGuide = chk.guideX;
              }
            }
          }
          if (activeVGuide !== null) {
            rawX = snappedX;
            vGuides.push(Math.round(activeVGuide));
          }

          let bestDy = SNAP + 1;
          let snappedY = rawY;
          let activeHGuide: number | null = null;

          for (const o of others) {
            const yChecks: { candidateY: number; guideY: number }[] = [
              { candidateY: o.top, guideY: o.top }, // top-to-top
              { candidateY: o.bottom - myH, guideY: o.bottom }, // bottom-to-bottom
              { candidateY: o.centerY - myH / 2, guideY: o.centerY }, // center-to-center
              { candidateY: o.bottom + 20, guideY: o.bottom + 20 }, // clean gap below
              { candidateY: o.top - 20 - myH, guideY: o.top - 20 }, // clean gap above
            ];
            for (const chk of yChecks) {
              const diff = Math.abs(rawY - chk.candidateY);
              if (diff < bestDy) {
                bestDy = diff;
                snappedY = chk.candidateY;
                activeHGuide = chk.guideY;
              }
            }
          }
          if (activeHGuide !== null) {
            rawY = snappedY;
            hGuides.push(Math.round(activeHGuide));
          }
        }

        latestX = Math.round(rawX);
        latestY = Math.round(rawY);
        setSnapGuides({ vertical: vGuides, horizontal: hGuides });
        setMovingCol({ colId: col.id, x: latestX, y: latestY });
      };

      const onUp = () => {
        setMovingCol(null);
        setSnapGuides({ vertical: [], horizontal: [] });
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        onUpdateRef.current({
          ...workspaceRef.current,
          columns: workspaceRef.current.columns.map((c) =>
            c.id === col.id ? { ...c, x: latestX, y: latestY } : c
          ),
        });
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    }
  );

  // Add column state
  const [creatingCol, setCreatingCol] = useState(false);
  const [newColTitle, setNewColTitle] = useState("");
  const [newColColor, setNewColColor] = useState(COLUMN_COLORS[0]);

  const isBoardCanvasVisible =
    boardTab === "all" && (workspace.columns.length > 0 || creatingCol);

  // Non-passive wheel handler (strict modifier isolation — zero conflict with card scrolling):
  // - Plain wheel: strictly scrolls column cards only (never zooms or hijacks board)
  // - Shift + wheel: horizontal board scroll (row mode) or horizontal pan (canvas mode)
  // - Ctrl/Meta + wheel: zoom in canvas mode
  useEffect(() => {
    const el = canvasRef.current;
    if (!el || !isBoardCanvasVisible) return;

    const onWheel = (e: WheelEvent) => {
      if (e.shiftKey && !e.ctrlKey && !e.metaKey) {
        const delta =
          Math.abs(e.deltaY) >= Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
        if (delta === 0) return;
        e.preventDefault();
        if (layoutMode === "row") {
          el.scrollLeft += delta;
        } else {
          setCanvasPan((prev) => ({ x: prev.x - delta, y: prev.y }));
        }
        return;
      }

      if (layoutMode === "canvas" && (e.ctrlKey || e.metaKey)) {
        e.preventDefault();
        const rect = el.getBoundingClientRect();
        const factor = e.deltaY < 0 ? 1.09 : 0.91;
        setCanvasZoom((prevZoom) => {
          const nextZoom = Math.min(
            1.8,
            Math.max(0.35, +(prevZoom * factor).toFixed(3))
          );
          if (nextZoom !== prevZoom) {
            const mx = e.clientX - rect.left;
            const my = e.clientY - rect.top;
            setCanvasPan((prevPan) => {
              const ratio = nextZoom / prevZoom;
              return {
                x: mx - (mx - prevPan.x) * ratio,
                y: my - (my - prevPan.y) * ratio,
              };
            });
          }
          return nextZoom;
        });
      }
    };

    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [layoutMode, isBoardCanvasVisible]);

  // Rename & delete column state
  const [editingColId, setEditingColId] = useState<string | null>(null);
  const [editingColTitle, setEditingColTitle] = useState("");
  const [confirmDeleteCol, setConfirmDeleteCol] = useState<BoardColumn | null>(
    null
  );
  const [confirmDeleteTask, setConfirmDeleteTask] = useState<TaskItem | null>(
    null
  );
  const [colContextMenu, setColContextMenu] = useState<{
    colId: string;
    x: number;
    y: number;
  } | null>(null);

  const [areaContextMenu, setAreaContextMenu] =
    useState<AreaMenuState | null>(null);

  useEffect(() => {
    if (!colContextMenu && !areaContextMenu) return;
    const close = () => {
      setColContextMenu(null);
      setAreaContextMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    window.addEventListener("click", close);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("click", close);
      window.removeEventListener("keydown", onKey);
    };
  }, [colContextMenu, areaContextMenu]);

  const openAreaContextMenu = useStableCallback(
    (e: React.MouseEvent, menu: AreaMenuRequest) => {
      e.preventDefault();
      e.stopPropagation();
      setColContextMenu(null);
      const menuW = 228;
      const menuH =
        menu.kind === "card" ? (menu.linkUrl ? 536 : 506) : 250;
      const x = Math.min(e.clientX, window.innerWidth - menuW - 12);
      const y = Math.min(e.clientY, window.innerHeight - menuH - 12);
      setAreaContextMenu({ ...menu, x, y });
    }
  );

  const duplicateTask = useStableCallback((task: TaskItem) => {
    const ws = workspaceRef.current;
    const copy: TaskItem = {
      ...task,
      id: uid("task"),
      title: `${task.title} (副本)`,
      status: "todo",
      actualMinutes: 0,
      completedAt: undefined,
      recurrenceParentId: undefined,
      completedCount: undefined,
      createdAt: new Date().toISOString(),
    };
    const idx = ws.tasks.findIndex((item) => item.id === task.id);
    const nextTasks =
      idx >= 0
        ? [...ws.tasks.slice(0, idx + 1), copy, ...ws.tasks.slice(idx + 1)]
        : [copy, ...ws.tasks];
    onUpdateRef.current({ ...ws, tasks: nextTasks });
  });

  const moveTaskToRiver = useStableCallback((task: TaskItem) => {
    const ws = workspaceRef.current;
    const colTitle =
      ws.columns.find((c) => c.id === task.columnId)?.title ?? "灵感";
    const combined = task.notes
      ? task.notes.startsWith(task.title)
        ? task.notes
        : `${task.title}\n${task.notes}`
      : task.title;
    onUpdateRef.current({
      ...ws,
      tasks: ws.tasks.filter((item) => item.id !== task.id),
      ideas: [
        {
          id: uid("idea"),
          content: combined,
          tag: colTitle,
          imagePreview: task.imagePreview,
          imagePath: task.imagePath,
          createdAt: new Date().toISOString(),
        },
        ...ws.ideas,
      ],
    });
  });

  const setAllColumnsCollapsed = useStableCallback((collapsed: boolean) => {
    const ws = workspaceRef.current;
    onUpdateRef.current({
      ...ws,
      columns: ws.columns.map((c) => ({ ...c, collapsed })),
    });
  });

  // Freeform Canvas: Fit all columns cleanly into viewport
  const fitCanvasToScreen = useStableCallback(
    (colsOverride?: BoardColumn[]) => {
      const cols = colsOverride ?? workspaceRef.current.columns;
      const rect = canvasRef.current?.getBoundingClientRect();
      if (!rect || cols.length === 0) {
        setCanvasZoom(1);
        setCanvasPan({ x: 32, y: 24 });
        return;
      }

      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;

      cols.forEach((c, idx) => {
        const cx = c.x ?? idx * 316;
        const cy = c.y ?? 0;
        const cw = c.collapsed ? 224 : c.width ?? 288;
        const ch =
          columnRefs.current.get(c.id)?.offsetHeight ??
          (c.collapsed ? 116 : 360);
        minX = Math.min(minX, cx);
        minY = Math.min(minY, cy);
        maxX = Math.max(maxX, cx + cw);
        maxY = Math.max(maxY, cy + ch);
      });

      const contentW = Math.max(100, maxX - minX);
      const contentH = Math.max(100, maxY - minY);
      const pad = 48;
      const scaleX = (rect.width - pad * 2) / contentW;
      const scaleY = (rect.height - pad * 2) / contentH;
      const nextZoom = Math.min(
        1.15,
        Math.max(0.35, +Math.min(scaleX, scaleY).toFixed(2))
      );
      const nextPanX = Math.round(
        (rect.width - contentW * nextZoom) / 2 - minX * nextZoom
      );
      const nextPanY = Math.round(
        (rect.height - contentH * nextZoom) / 2 - minY * nextZoom
      );

      setCanvasZoom(nextZoom);
      setCanvasPan({ x: nextPanX, y: nextPanY });
    }
  );

  // Freeform Canvas: Auto-arrange columns into a crisp aligned grid
  const tidyCanvasLayout = useStableCallback(() => {
    const ws = workspaceRef.current;
    if (ws.columns.length === 0) return;
    const perRow = Math.min(
      4,
      Math.max(2, Math.ceil(Math.sqrt(ws.columns.length)))
    );
    const gapX = 28;
    const gapY = 28;
    let curX = 0;
    let curY = 0;
    let rowMaxH = 0;

    const tidied = ws.columns.map((col, idx) => {
      const colInRow = idx % perRow;
      if (colInRow === 0 && idx > 0) {
        curX = 0;
        curY += rowMaxH + gapY;
        rowMaxH = 0;
      }
      const w = col.collapsed ? 224 : col.width ?? 288;
      const h =
        columnRefs.current.get(col.id)?.offsetHeight ??
        (col.collapsed ? 116 : 340);
      const positioned: BoardColumn = { ...col, x: curX, y: curY };
      curX += w + gapX;
      rowMaxH = Math.max(rowMaxH, h);
      return positioned;
    });

    onUpdateRef.current({ ...ws, columns: tidied });
    setTimeout(() => fitCanvasToScreen(tidied), 30);
  });

  const toggleColumnDisplay = useStableCallback(
    (colId: string, key: keyof ColumnDisplayOptions) => {
      const ws = workspaceRef.current;
      onUpdateRef.current({
        ...ws,
        columns: ws.columns.map((c) => {
          if (c.id !== colId) return c;
          const current =
            key === "minimal"
              ? c.display?.minimal ?? Boolean(ws.settings.kanbanMinimalMode)
              : c.display?.[key] ?? true;
          return {
            ...c,
            display: {
              ...c.display,
              [key]: !current,
            },
          };
        }),
      });
    }
  );

  const globalMinimalMode = Boolean(workspace.settings.kanbanMinimalMode);
  const autoStackEnabled = Boolean(workspace.settings.kanbanAutoStack);
  const autoStackMaxRows: 2 | 3 =
    workspace.settings.kanbanMaxRows === 3 ? 3 : 2;
  const stackHeightMode: "equal" | "auto" =
    workspace.settings.kanbanStackHeightMode === "auto" ? "auto" : "equal";

  const [autoStackMenuOpen, setAutoStackMenuOpen] = useState(false);
  const autoStackMenuTimerRef = useRef<number | null>(null);

  const openAutoStackMenu = useCallback(() => {
    if (autoStackMenuTimerRef.current !== null) {
      window.clearTimeout(autoStackMenuTimerRef.current);
      autoStackMenuTimerRef.current = null;
    }
    setAutoStackMenuOpen(true);
  }, []);

  const closeAutoStackMenuDelayed = useCallback(() => {
    if (autoStackMenuTimerRef.current !== null) {
      window.clearTimeout(autoStackMenuTimerRef.current);
    }
    autoStackMenuTimerRef.current = window.setTimeout(() => {
      autoStackMenuTimerRef.current = null;
      setAutoStackMenuOpen(false);
    }, 160);
  }, []);

  useEffect(() => {
    return () => {
      if (autoStackMenuTimerRef.current !== null) {
        window.clearTimeout(autoStackMenuTimerRef.current);
      }
    };
  }, []);

  const toggleAutoStack = useStableCallback(() => {
    const ws = workspaceRef.current;
    onUpdateRef.current({
      ...ws,
      settings: {
        ...ws.settings,
        kanbanAutoStack: !ws.settings.kanbanAutoStack,
      },
    });
  });

  const setAutoStackMaxRows = useStableCallback((rows: 2 | 3) => {
    const ws = workspaceRef.current;
    onUpdateRef.current({
      ...ws,
      settings: {
        ...ws.settings,
        kanbanAutoStack: true,
        kanbanMaxRows: rows,
      },
    });
  });

  const setStackHeightMode = useStableCallback((mode: "equal" | "auto") => {
    const ws = workspaceRef.current;
    onUpdateRef.current({
      ...ws,
      settings: {
        ...ws.settings,
        kanbanAutoStack: true,
        kanbanStackHeightMode: mode,
      },
    });
  });

  const toggleGlobalMinimalMode = useStableCallback(() => {
    const ws = workspaceRef.current;
    const nextMinimal = !ws.settings.kanbanMinimalMode;
    onUpdateRef.current({
      ...ws,
      settings: {
        ...ws.settings,
        kanbanMinimalMode: nextMinimal,
      },
      // Clear per-column minimal overrides so the global toggle applies uniformly
      columns: ws.columns.map((c) => {
        if (c.display?.minimal === undefined) return c;
        const { minimal: _removed, ...restDisplay } = c.display;
        return {
          ...c,
          display: Object.keys(restDisplay).length > 0 ? restDisplay : undefined,
        };
      }),
    });
  });

  const toggleColumnMinimal = useStableCallback((colId: string) => {
    toggleColumnDisplay(colId, "minimal");
  });

  const toggleColumnWeekTab = useStableCallback((colId: string) => {
    toggleColumnDisplay(colId, "showWeekTab");
  });

  const hasScheduleColumn = useMemo(
    () => workspace.columns.some((c) => c.kind === "schedule"),
    [workspace.columns]
  );

  // Auto-add the modular Schedule (Today / This Week) column once on first launch;
  // once initialized, deleting it keeps it deleted unless the user explicitly re-adds it.
  useEffect(() => {
    if (workspace.settings.scheduleColumnInitialized) return;
    const ws = workspaceRef.current;
    if (ws.columns.some((c) => c.kind === "schedule")) {
      onUpdateRef.current({
        ...ws,
        settings: {
          ...ws.settings,
          scheduleColumnInitialized: true,
        },
      });
      return;
    }
    const scheduleCol: BoardColumn = {
      id: uid("col"),
      title: stableT("kanban.scheduleColumnTitle"),
      color: "#38bdf8",
      kind: "schedule",
      display: { showWeekTab: true },
    };
    onUpdateRef.current({
      ...ws,
      columns: [scheduleCol, ...ws.columns],
      settings: {
        ...ws.settings,
        scheduleColumnInitialized: true,
      },
    });
  }, [workspace.settings.scheduleColumnInitialized, stableT]);

  const handleAddScheduleColumn = useStableCallback(() => {
    const ws = workspaceRef.current;
    if (ws.columns.some((c) => c.kind === "schedule")) return;
    const scheduleCol: BoardColumn = {
      id: uid("col"),
      title: stableT("kanban.scheduleColumnTitle"),
      color: "#38bdf8",
      kind: "schedule",
      display: { showWeekTab: true },
    };
    onUpdateRef.current({
      ...ws,
      columns: [scheduleCol, ...ws.columns],
      settings: {
        ...ws.settings,
        scheduleColumnInitialized: true,
      },
    });
  });

  // Multi-select & Merge state (ordered array to preserve exact selection order)
  const [multiSelectMode, setMultiSelectMode] = useState(false);
  const [selectedTaskIds, setSelectedTaskIds] = useState<string[]>([]);
  const lastSelectedTaskIdRef = useRef<string | null>(null);

  const selectedTaskOrder = useMemo(() => {
    const map = new Map<string, number>();
    selectedTaskIds.forEach((id, idx) => map.set(id, idx + 1));
    return map;
  }, [selectedTaskIds]);

  // Group inline editing state
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const finishEditingGroup = useCallback(() => setEditingGroupId(null), []);

  const clearSelection = useCallback(() => {
    setSelectedTaskIds([]);
    setMultiSelectMode(false);
    lastSelectedTaskIdRef.current = null;
  }, []);

  useEffect(() => {
    if (selectedTaskIds.length === 0 && !multiSelectMode) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      const active = document.activeElement;
      if (
        active &&
        (active.tagName === "INPUT" ||
          active.tagName === "TEXTAREA" ||
          (active as HTMLElement).isContentEditable)
      ) {
        return;
      }
      clearSelection();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [selectedTaskIds.length, multiSelectMode, clearSelection]);

  const getRenderedColumnTasks = (ws: WorkspaceData, colId: string): TaskItem[] => {
    const col = ws.columns.find((c) => c.id === colId);
    const colTasks = ws.tasks.filter((item) => item.columnId === colId);
    const groups = col?.groups ?? [];
    if (groups.length === 0) return colTasks;
    const validGroupIds = new Set(groups.map((g) => g.id));
    const ordered: TaskItem[] = colTasks.filter(
      (item) => !item.groupId || !validGroupIds.has(item.groupId)
    );
    for (const grp of groups) {
      ordered.push(...colTasks.filter((item) => item.groupId === grp.id));
    }
    return ordered;
  };

  const handleSelectCard = useStableCallback(
    (task: TaskItem, e: React.MouseEvent) => {
      const ws = workspaceRef.current;
      if (e.shiftKey && lastSelectedTaskIdRef.current) {
        const lastTask = ws.tasks.find(
          (t) => t.id === lastSelectedTaskIdRef.current
        );
        if (lastTask && lastTask.columnId === task.columnId) {
          const ordered = getRenderedColumnTasks(ws, task.columnId);
          const idxA = ordered.findIndex((t) => t.id === lastTask.id);
          const idxB = ordered.findIndex((t) => t.id === task.id);
          if (idxA >= 0 && idxB >= 0) {
            const step = idxA <= idxB ? 1 : -1;
            const rangeIds: string[] = [];
            for (let i = idxA; step > 0 ? i <= idxB : i >= idxB; i += step) {
              rangeIds.push(ordered[i].id);
            }
            setSelectedTaskIds((prev) => {
              const existing = new Set(prev);
              const next = [...prev];
              for (const id of rangeIds) {
                if (!existing.has(id)) {
                  existing.add(id);
                  next.push(id);
                }
              }
              return next;
            });
            lastSelectedTaskIdRef.current = task.id;
            return;
          }
        }
      }
      setSelectedTaskIds((prev) =>
        prev.includes(task.id)
          ? prev.filter((id) => id !== task.id)
          : [...prev, task.id]
      );
      lastSelectedTaskIdRef.current = task.id;
    }
  );

  const toggleSelectTask = useStableCallback((task: TaskItem) => {
    setSelectedTaskIds((prev) =>
      prev.includes(task.id)
        ? prev.filter((id) => id !== task.id)
        : [...prev, task.id]
    );
    lastSelectedTaskIdRef.current = task.id;
  });

  const mergeSelectedTasksIntoOne = useStableCallback(() => {
    const ws = workspaceRef.current;
    const taskById = new Map(ws.tasks.map((t) => [t.id, t]));
    const orderedTasks = selectedTaskIds
      .map((id) => taskById.get(id))
      .filter((t): t is TaskItem => Boolean(t));

    if (orderedTasks.length < 2) return;

    const primary = orderedTasks[0];
    const removeIds = new Set(orderedTasks.slice(1).map((t) => t.id));

    const mergedTitle = orderedTasks
      .map((t, idx) => `${idx + 1}. ${t.title.trim()}`)
      .join("\n");

    const noteParts = orderedTasks
      .map((t, idx) =>
        t.notes && t.notes.trim() ? `${idx + 1}. ${t.notes.trim()}` : null
      )
      .filter((n): n is string => Boolean(n));
    const mergedNotes = noteParts.length > 0 ? noteParts.join("\n") : undefined;

    let mergedAttachments = getTaskAttachments(primary);
    for (const other of orderedTasks.slice(1)) {
      const otherAtts = getTaskAttachments(other);
      if (otherAtts.length > 0) {
        mergedAttachments = mergeTaskAttachments(mergedAttachments, otherAtts);
      }
    }

    const totalEstimated = orderedTasks.reduce(
      (sum, t) => sum + (t.estimatedMinutes || 0),
      0
    );
    const totalActual = orderedTasks.reduce(
      (sum, t) => sum + (t.actualMinutes || 0),
      0
    );
    const maxImportance = Math.max(
      ...orderedTasks.map((t) => t.importance)
    ) as 1 | 2 | 3;
    const firstPriorityColor = orderedTasks.find(
      (t) => t.priorityColor
    )?.priorityColor;
    const firstImage = orderedTasks.find((t) => t.imagePreview);

    const mergedTask: TaskItem = {
      ...primary,
      title: mergedTitle,
      notes: mergedNotes,
      importance: maxImportance,
      priorityColor: firstPriorityColor,
      estimatedMinutes: totalEstimated || primary.estimatedMinutes,
      actualMinutes: totalActual,
      attachments: mergedAttachments.length > 0 ? mergedAttachments : undefined,
      imagePreview: firstImage?.imagePreview,
      imagePath: firstImage?.imagePath,
    };

    const nextTasks = ws.tasks
      .filter((t) => !removeIds.has(t.id))
      .map((t) => (t.id === primary.id ? mergedTask : t));

    onUpdateRef.current({
      ...ws,
      tasks: nextTasks,
    });
    clearSelection();
  });

  // Column Group & Divider handlers
  const addColumnGroup = useStableCallback((colId: string) => {
    const ws = workspaceRef.current;
    const newGroup: ColumnGroup = {
      id: uid("grp"),
      title: "",
    };
    onUpdateRef.current({
      ...ws,
      columns: ws.columns.map((c) =>
        c.id === colId ? { ...c, groups: [...(c.groups ?? []), newGroup] } : c
      ),
    });
    setEditingGroupId(newGroup.id);
  });

  const insertDividerAboveTask = useStableCallback((task: TaskItem) => {
    const ws = workspaceRef.current;
    const col = ws.columns.find((c) => c.id === task.columnId);
    if (!col) return;
    const existingGroups = col.groups ?? [];
    const validGroupIds = new Set(existingGroups.map((g) => g.id));
    const currentGroupId =
      task.groupId && validGroupIds.has(task.groupId) ? task.groupId : undefined;

    const sameBucketTasks = ws.tasks.filter((t) => {
      if (t.columnId !== col.id) return false;
      const gId = t.groupId && validGroupIds.has(t.groupId) ? t.groupId : undefined;
      return gId === currentGroupId;
    });
    const splitIdx = sameBucketTasks.findIndex((t) => t.id === task.id);
    if (splitIdx < 0) return;

    const tasksToMove = new Set(
      sameBucketTasks.slice(splitIdx).map((t) => t.id)
    );
    const newGroup: ColumnGroup = {
      id: uid("grp"),
      title: "",
    };

    const nextGroups = [...existingGroups];
    if (currentGroupId) {
      const grpIdx = nextGroups.findIndex((g) => g.id === currentGroupId);
      nextGroups.splice(grpIdx + 1, 0, newGroup);
    } else {
      nextGroups.unshift(newGroup);
    }

    onUpdateRef.current({
      ...ws,
      columns: ws.columns.map((c) =>
        c.id === col.id ? { ...c, groups: nextGroups } : c
      ),
      tasks: ws.tasks.map((t) =>
        tasksToMove.has(t.id) ? { ...t, groupId: newGroup.id } : t
      ),
    });
    setEditingGroupId(newGroup.id);
  });

  const groupSelectedTasks = useStableCallback(() => {
    const ws = workspaceRef.current;
    if (selectedTaskIds.length === 0) return;
    const selectedSet = new Set(selectedTaskIds);
    const firstSelected = ws.tasks.find((t) => t.id === selectedTaskIds[0]);
    if (!firstSelected) return;
    const targetColId = firstSelected.columnId;
    const newGroup: ColumnGroup = {
      id: uid("grp"),
      title: "",
    };
    onUpdateRef.current({
      ...ws,
      columns: ws.columns.map((c) =>
        c.id === targetColId
          ? { ...c, groups: [...(c.groups ?? []), newGroup] }
          : c
      ),
      tasks: ws.tasks.map((t) =>
        selectedSet.has(t.id)
          ? { ...t, columnId: targetColId, groupId: newGroup.id }
          : t
      ),
    });
    clearSelection();
    setEditingGroupId(newGroup.id);
  });

  const renameGroup = useStableCallback(
    (colId: string, groupId: string, title: string) => {
      const ws = workspaceRef.current;
      onUpdateRef.current({
        ...ws,
        columns: ws.columns.map((c) =>
          c.id === colId
            ? {
                ...c,
                groups: (c.groups ?? []).map((g) =>
                  g.id === groupId ? { ...g, title } : g
                ),
              }
            : c
        ),
      });
    }
  );

  const toggleGroupCollapse = useStableCallback(
    (colId: string, groupId: string) => {
      const ws = workspaceRef.current;
      onUpdateRef.current({
        ...ws,
        columns: ws.columns.map((c) =>
          c.id === colId
            ? {
                ...c,
                groups: (c.groups ?? []).map((g) =>
                  g.id === groupId ? { ...g, collapsed: !g.collapsed } : g
                ),
              }
            : c
        ),
      });
    }
  );

  const deleteGroup = useStableCallback((colId: string, groupId: string) => {
    const ws = workspaceRef.current;
    onUpdateRef.current({
      ...ws,
      columns: ws.columns.map((c) =>
        c.id === colId
          ? {
              ...c,
              groups: (c.groups ?? []).filter((g) => g.id !== groupId),
            }
          : c
      ),
      tasks: ws.tasks.map((t) =>
        t.columnId === colId && t.groupId === groupId
          ? { ...t, groupId: undefined }
          : t
      ),
    });
  });

  const moveTaskToGroup = useStableCallback(
    (task: TaskItem, groupId: string | undefined) => {
      const ws = workspaceRef.current;
      onUpdateRef.current({
        ...ws,
        tasks: ws.tasks.map((t) =>
          t.id === task.id ? { ...t, groupId } : t
        ),
      });
    }
  );

  // Per-column horizontal drag resize state
  const [resizingCol, setResizingCol] = useState<{
    colId: string;
    width: number;
  } | null>(null);

  // Collapsed folder vertical drag resize state
  const [resizingFolderH, setResizingFolderH] = useState<{
    colId: string;
    height: number;
  } | null>(null);

  // Row-mode column drag reorder & interactive gap resize state
  const [dragColId, setDragColId] = useState<string | null>(null);
  const dragColIdRef = useRef<string | null>(null);
  const [dragOverColSlot, setDragOverColSlot] = useState<{
    colId: string;
    side: "left" | "right";
  } | null>(null);
  const [resizingGap, setResizingGap] = useState<{
    colId: string;
    gap: number;
  } | null>(null);

  const defaultColumnGap = workspace.settings.columnGap ?? 16;

  const startResizeColumnGap = useStableCallback(
    (e: React.MouseEvent, col: BoardColumn) => {
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startGap =
        col.gapAfter ?? workspaceRef.current.settings.columnGap ?? 16;
      let latestGap = startGap;
      setResizingGap({ colId: col.id, gap: startGap });

      const onMove = (ev: MouseEvent) => {
        latestGap = Math.round(
          Math.min(160, Math.max(4, startGap + (ev.clientX - startX)))
        );
        setResizingGap({ colId: col.id, gap: latestGap });
      };
      const onUp = () => {
        setResizingGap(null);
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        onUpdateRef.current({
          ...workspaceRef.current,
          columns: workspaceRef.current.columns.map((c) =>
            c.id === col.id ? { ...c, gapAfter: latestGap } : c
          ),
        });
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    }
  );

  const resetColumnGap = useStableCallback((colId: string) => {
    const ws = workspaceRef.current;
    const fallback = ws.settings.columnGap ?? 16;
    onUpdateRef.current({
      ...ws,
      columns: ws.columns.map((c) =>
        c.id === colId
          ? { ...c, gapAfter: fallback === 16 ? undefined : 16 }
          : c
      ),
    });
  });

  const handleColumnReorderDrop = useStableCallback(
    (e: React.DragEvent, targetColId: string, side: "left" | "right") => {
      const ws = workspaceRef.current;
      const sourceId =
        dragColIdRef.current ||
        dragColId ||
        e.dataTransfer.getData("application/x-shibaplan-column");
      dragColIdRef.current = null;
      setDragColId(null);
      setDragOverColSlot(null);
      if (!sourceId || sourceId === targetColId) return;

      const dragged = ws.columns.find((c) => c.id === sourceId);
      if (!dragged) return;
      const remaining = ws.columns.filter((c) => c.id !== sourceId);
      const idx = remaining.findIndex((c) => c.id === targetColId);
      if (idx < 0) return;
      const insertAt = side === "right" ? idx + 1 : idx;
      const nextColumns = [
        ...remaining.slice(0, insertAt),
        dragged,
        ...remaining.slice(insertAt),
      ];
      onUpdateRef.current({
        ...ws,
        columns: nextColumns,
      });
    }
  );

  const startResizeFolderHeight = useStableCallback(
    (e: React.MouseEvent, col: BoardColumn) => {
      e.preventDefault();
      e.stopPropagation();
      const startY = e.clientY;
      const currentElH = columnRefs.current.get(col.id)?.offsetHeight ?? 108;
      const startH = col.collapsedHeight ?? currentElH;
      let latestH = startH;
      setResizingFolderH({ colId: col.id, height: startH });

      const scale = layoutMode === "canvas" ? canvasZoom : 1;

      const onMove = (ev: MouseEvent) => {
        latestH = Math.round(
          Math.min(480, Math.max(84, startH + (ev.clientY - startY) / scale))
        );
        setResizingFolderH({ colId: col.id, height: latestH });
      };
      const onUp = () => {
        setResizingFolderH(null);
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        onUpdateRef.current({
          ...workspaceRef.current,
          columns: workspaceRef.current.columns.map((c) =>
            c.id === col.id ? { ...c, collapsedHeight: latestH } : c
          ),
        });
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    }
  );

  const resetFolderHeight = useStableCallback((colId: string) => {
    const ws = workspaceRef.current;
    onUpdateRef.current({
      ...ws,
      columns: ws.columns.map((c) =>
        c.id === colId ? { ...c, collapsedHeight: undefined } : c
      ),
    });
  });

  const startResizeColumn = useStableCallback(
    (e: React.MouseEvent, col: BoardColumn) => {
      e.preventDefault();
      e.stopPropagation();
      const startX = e.clientX;
      const startW = col.width ?? 288;
      let latestW = startW;
      setResizingCol({ colId: col.id, width: startW });

      const onMove = (ev: MouseEvent) => {
        latestW = Math.round(
          Math.min(640, Math.max(220, startW + (ev.clientX - startX)))
        );
        setResizingCol({ colId: col.id, width: latestW });
      };
      const onUp = () => {
        setResizingCol(null);
        window.removeEventListener("mousemove", onMove);
        window.removeEventListener("mouseup", onUp);
        onUpdateRef.current({
          ...workspaceRef.current,
          columns: workspaceRef.current.columns.map((c) =>
            c.id === col.id ? { ...c, width: latestW } : c
          ),
        });
      };
      window.addEventListener("mousemove", onMove);
      window.addEventListener("mouseup", onUp);
    }
  );

  const resetColumnWidth = useStableCallback((colId: string) => {
    const ws = workspaceRef.current;
    onUpdateRef.current({
      ...ws,
      columns: ws.columns.map((c) =>
        c.id === colId ? { ...c, width: undefined } : c
      ),
    });
  });

  // Inline add task state
  const [addingTaskColId, setAddingTaskColId] = useState<string | null>(null);
  const [addingTaskGroupId, setAddingTaskGroupId] = useState<string | null>(null);
  const [draftTaskTitle, setDraftTaskTitle] = useState("");

  // Drag & Drop state
  const [dragTaskId, setDragTaskId] = useState<string | null>(null);
  const [dragOverColId, setDragOverColId] = useState<string | null>(null);
  const [dragOverNewColZone, setDragOverNewColZone] = useState<
    "area" | "toolbar" | null
  >(null);
  const [isOsFileDragOver, setIsOsFileDragOver] = useState(false);
  const [dragOverSlot, setDragOverSlot] = useState<{
    taskId: string;
    position: InsertPosition;
  } | null>(null);

  // Optimistic OS folder/file drop progress (transient UI state, never persisted)
  const [columnDropProgress, setColumnDropProgress] = useState<
    Record<string, DropResolveProgress>
  >({});
  const [resolvingTaskMap, setResolvingTaskMap] = useState<
    Record<string, { label: string; percent: number }>
  >({});
  const dropProgressTimersRef = useRef<Record<string, number>>({});

  const updateColumnDropProgress = useCallback(
    (colId: string, progress: DropResolveProgress) => {
      const existingTimer = dropProgressTimersRef.current[colId];
      if (existingTimer) {
        window.clearTimeout(existingTimer);
        delete dropProgressTimersRef.current[colId];
      }
      setColumnDropProgress((prev) => ({ ...prev, [colId]: progress }));
    },
    []
  );

  const finishColumnDropProgress = useCallback(
    (colId: string, total: number, currentName?: string) => {
      const existingTimer = dropProgressTimersRef.current[colId];
      if (existingTimer) {
        window.clearTimeout(existingTimer);
      }
      setColumnDropProgress((prev) => ({
        ...prev,
        [colId]: {
          completed: total,
          total,
          percent: 100,
          stage: "done",
          currentName,
        },
      }));
      dropProgressTimersRef.current[colId] = window.setTimeout(() => {
        delete dropProgressTimersRef.current[colId];
        setColumnDropProgress((prev) => {
          if (!(colId in prev)) return prev;
          const next = { ...prev };
          delete next[colId];
          return next;
        });
      }, 900);
    },
    []
  );

  useEffect(() => {
    const timers = dropProgressTimersRef.current;
    return () => {
      for (const id of Object.keys(timers)) {
        window.clearTimeout(timers[id]);
      }
    };
  }, []);

  // Hovered column id is only read by the paste handler; keep in a ref so
  // hovering columns never triggers a React re-render of the board.
  const hoveredColIdRef = useRef<string | null>(null);

  // Folder shortcut expand/collapse & cached file entries
  const [expandedFolders, setExpandedFolders] = useState<
    Record<string, boolean>
  >({});
  const [folderFiles, setFolderFiles] = useState<Record<string, FolderEntry[]>>(
    {}
  );
  const [loadingFolders, setLoadingFolders] = useState<Record<string, boolean>>(
    {}
  );

  // Compact card collapse state & hover large image preview
  const COLLAPSED_CARDS_STORAGE_KEY = "shibaplan_kanban_collapsed_cards";
  const [collapsedCards, setCollapsedCards] = useState<Record<string, boolean>>(
    () => {
      if (typeof window === "undefined") return {};
      try {
        const raw = window.localStorage.getItem(COLLAPSED_CARDS_STORAGE_KEY);
        if (!raw) return {};
        const parsed = JSON.parse(raw) as Record<string, unknown>;
        if (!parsed || typeof parsed !== "object") return {};
        const cleaned: Record<string, boolean> = {};
        for (const [k, v] of Object.entries(parsed)) {
          if (v === true) cleaned[k] = true;
        }
        return cleaned;
      } catch {
        return {};
      }
    }
  );
  const [hoveredImage, setHoveredImage] = useState<{
    src: string;
    x: number;
    y: number;
  } | null>(null);

  const toggleCardCollapse = useCallback((taskId: string) => {
    setCollapsedCards((prev) => {
      const next = { ...prev };
      if (next[taskId]) {
        delete next[taskId];
      } else {
        next[taskId] = true;
      }
      try {
        window.localStorage.setItem(
          COLLAPSED_CARDS_STORAGE_KEY,
          JSON.stringify(next)
        );
      } catch {
        // ignore
      }
      return next;
    });
  }, []);

  const handleImageHover = useCallback(
    (src: string, e: React.MouseEvent<HTMLElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      const previewW = 440;
      const previewH = 380;
      let x = rect.right + 12;
      if (x + previewW > window.innerWidth - 16) {
        x = Math.max(16, rect.left - previewW - 12);
      }
      let y = Math.max(16, rect.top - 24);
      if (y + previewH > window.innerHeight - 16) {
        y = Math.max(16, window.innerHeight - previewH - 16);
      }
      setHoveredImage({ src, x, y });
    },
    []
  );

  const handleImageLeave = useCallback(() => {
    setHoveredImage(null);
  }, []);

  const loadFolder = useCallback(
    async (folderPath: string, fallbackEntries?: FolderEntry[]) => {
      setLoadingFolders((prev) => ({ ...prev, [folderPath]: true }));
      try {
        const entries = await listFolderEntries(folderPath);
        setFolderFiles((prev) => ({ ...prev, [folderPath]: entries }));
      } catch (err) {
        console.error("Failed to list folder:", err);
        setFolderFiles((prev) => ({
          ...prev,
          [folderPath]: fallbackEntries ?? prev[folderPath] ?? [],
        }));
      } finally {
        setLoadingFolders((prev) => ({ ...prev, [folderPath]: false }));
      }
    },
    []
  );

  const toggleFolderExpand = useStableCallback(
    (folderPath: string, cachedFiles?: FolderEntry[]) => {
      if (!folderPath) return;
      const nextOpen = !expandedFolders[folderPath];
      setExpandedFolders((prev) => ({ ...prev, [folderPath]: nextOpen }));
      if (nextOpen && !folderFiles[folderPath]) {
        if (isTauriRuntime()) {
          void loadFolder(folderPath, cachedFiles);
        } else if (cachedFiles) {
          setFolderFiles((prev) => ({ ...prev, [folderPath]: cachedFiles }));
        }
      }
    }
  );

  // Native OS Folder/File Drag-and-Drop listener (Rust WindowEvent::DragDrop -> "os-drag-drop")
  useEffect(() => {
    if (!isTauriRuntime()) return;
    let unlisten: (() => void) | undefined;

    const findColumnAtPoint = (physX: number, physY: number): string | null => {
      const dpr = window.devicePixelRatio || 1;
      const points = [
        { x: physX / dpr, y: physY / dpr },
        { x: physX, y: physY },
      ];
      for (const pt of points) {
        for (const [colId, el] of columnRefs.current.entries()) {
          const rect = el.getBoundingClientRect();
          if (
            pt.x >= rect.left &&
            pt.x <= rect.right &&
            pt.y >= rect.top &&
            pt.y <= rect.bottom
          ) {
            return colId;
          }
        }
      }
      return null;
    };

    import("@tauri-apps/api/event").then(({ listen }) => {
      listen<{ kind: string; paths: string[]; x: number; y: number }>(
        "os-drag-drop",
        async (event) => {
          const payload = event.payload;
          if (payload.kind === "over" || payload.kind === "enter") {
            const colId = findColumnAtPoint(payload.x, payload.y);
            setDragOverColId(colId);
            setIsOsFileDragOver(Boolean(colId));
          } else if (payload.kind === "leave") {
            setDragOverColId(null);
            setIsOsFileDragOver(false);
          } else if (payload.kind === "drop") {
            const ws = workspaceRef.current;
            const targetColId =
              findColumnAtPoint(payload.x, payload.y) ??
              ws.columns[0]?.id ??
              null;
            setDragOverColId(null);
            setIsOsFileDragOver(false);
            if (!targetColId || payload.paths.length === 0) return;

            // Immediately create & display cards for dropped folders/files before async inspectPath
            const now = new Date().toISOString();
            const optimisticEntries = payload.paths.map((rawPath) => {
              const name = extractFolderDisplayName(rawPath) || rawPath;
              const likelyDir = !/\.[^./\\]+$/.test(name);
              const task: TaskItem = {
                id: uid("task"),
                title: name,
                columnId: targetColId,
                attachments: [
                  {
                    path: rawPath,
                    name,
                    is_dir: likelyDir,
                  },
                ],
                importance: 2,
                effort: "S",
                estimatedMinutes: EFFORT_MINUTES.S,
                actualMinutes: 0,
                status: "todo",
                createdAt: now,
              };
              return { rawPath, initialTitle: name, task };
            });

            const nextWs: WorkspaceData = {
              ...ws,
              tasks: [
                ...optimisticEntries.map((e) => e.task),
                ...ws.tasks,
              ],
            };
            workspaceRef.current = nextWs;
            onUpdateRef.current(nextWs);

            const total = optimisticEntries.length;
            updateColumnDropProgress(targetColId, {
              completed: 0,
              total,
              percent: 15,
              stage: "resolving",
              currentName: optimisticEntries[0]?.initialTitle,
            });
            setResolvingTaskMap((prev) => {
              const next = { ...prev };
              for (const entry of optimisticEntries) {
                next[entry.task.id] = { label: "正在解析路径…", percent: 20 };
              }
              return next;
            });

            try {
              for (let i = 0; i < optimisticEntries.length; i++) {
                const { rawPath, initialTitle, task } = optimisticEntries[i];
                updateColumnDropProgress(targetColId, {
                  completed: i,
                  total,
                  percent: 20 + Math.round((i / total) * 75),
                  stage: "reading",
                  currentName: initialTitle,
                });
                const info = await inspectPath(rawPath).catch(() => null);
                if (info) {
                  const cur = workspaceRef.current;
                  const updatedWs: WorkspaceData = {
                    ...cur,
                    tasks: cur.tasks.map((t) =>
                      t.id === task.id
                        ? {
                            ...t,
                            title: t.title === initialTitle ? info.name : t.title,
                            attachments: [
                              {
                                path: info.path,
                                name: info.name,
                                is_dir: info.is_dir,
                              },
                            ],
                          }
                        : t
                    ),
                  };
                  workspaceRef.current = updatedWs;
                  onUpdateRef.current(updatedWs);
                }
                setResolvingTaskMap((prev) => {
                  if (!(task.id in prev)) return prev;
                  const next = { ...prev };
                  delete next[task.id];
                  return next;
                });
              }
            } finally {
              finishColumnDropProgress(
                targetColId,
                total,
                optimisticEntries[total - 1]?.initialTitle
              );
              setResolvingTaskMap((prev) => {
                const next = { ...prev };
                for (const entry of optimisticEntries) {
                  delete next[entry.task.id];
                }
                return next;
              });
            }
          }
        }
      ).then((fn) => {
        unlisten = fn;
      });
    });

    return () => {
      if (unlisten) unlisten();
    };
  }, []);

  // Focus timer state
  const [activeTaskId, setActiveTaskId] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  // Schedule / Edit card modal state (form fields live inside TaskEditorDialog)
  const [editingTask, setEditingTask] = useState<TaskItem | null>(null);
  const [creatingTaskColId, setCreatingTaskColId] = useState<string | null>(
    null
  );

  // Inline card rename state (includes colId so schedule-column cards rename in place)
  const [renamingTarget, setRenamingTarget] = useState<{
    taskId: string;
    colId: string;
  } | null>(null);
  const renamingTaskId = renamingTarget?.taskId ?? null;

  const startRenameTask = useCallback((task: TaskItem, colId: string) => {
    setRenamingTarget({ taskId: task.id, colId });
  }, []);

  const cancelRenameTask = useCallback(() => {
    setRenamingTarget(null);
  }, []);

  const commitRenameTask = useStableCallback(
    (taskId: string, rawTitle: string) => {
      const title = rawTitle.trim();
      if (title) {
        const ws = workspaceRef.current;
        const existing = ws.tasks.find((item) => item.id === taskId);
        if (existing && existing.title !== title) {
          onUpdateRef.current({
            ...ws,
            tasks: ws.tasks.map((item) =>
              item.id === taskId ? { ...item, title } : item
            ),
          });
        }
      }
      setRenamingTarget(null);
    }
  );

  const openTaskEditor = useCallback((task: TaskItem) => {
    setCreatingTaskColId(null);
    setEditingTask(task);
  }, []);

  const toggleTaskCalendarSync = useStableCallback((task: TaskItem) => {
    const ws = workspaceRef.current;
    const nextFlag = task.syncToCalendar !== true;
    const nextDueDate = nextFlag
      ? task.dueDate || getLocalTodayStr()
      : task.dueDate;
    onUpdateRef.current({
      ...ws,
      tasks: ws.tasks.map((t) =>
        t.id === task.id
          ? { ...t, dueDate: nextDueDate, syncToCalendar: nextFlag }
          : t
      ),
    });
  });

  const openAddTaskModal = useCallback((colId: string) => {
    setEditingTask(null);
    setCreatingTaskColId(colId);
  }, []);

  const closeTaskEditor = useCallback(() => {
    setEditingTask(null);
    setCreatingTaskColId(null);
  }, []);

  const handleCreateTaskFromModal = useStableCallback(
    (colId: string, fields: TaskEditFields) => {
      const ws = workspaceRef.current;
      const targetCol = ws.columns.find((c) => c.id === colId);
      const isScheduleTarget = targetCol?.kind === "schedule";
      const activeSchedTab =
        (targetCol?.display?.showWeekTab ?? true) ? scheduleTab : "today";
      const defaultScheduleDate =
        activeSchedTab === "week"
          ? getDefaultThisWeekDateStr()
          : getLocalTodayStr();
      const newTask: TaskItem = {
        id: uid("task"),
        title: fields.title,
        notes: fields.notes,
        dueDate: fields.dueDate || (isScheduleTarget ? defaultScheduleDate : undefined),
        startTime: fields.startTime,
        endTime: fields.endTime,
        recurrence: fields.recurrence,
        syncToCalendar: fields.syncToCalendar,
        imagePreview: fields.imagePreview,
        attachments: fields.attachments,
        columnId: colId,
        importance: 2,
        effort: "S",
        estimatedMinutes: EFFORT_MINUTES.S,
        actualMinutes: 0,
        status: "todo",
        createdAt: new Date().toISOString(),
      };
      onUpdateRef.current({
        ...ws,
        tasks: [newTask, ...ws.tasks],
      });
      setCreatingTaskColId(null);
    }
  );

  const handleSaveTaskEdit = useStableCallback((fields: TaskEditFields) => {
    if (!editingTask) return;
    const ws = workspaceRef.current;
    onUpdateRef.current({
      ...ws,
      tasks: ws.tasks.map((t) =>
        t.id === editingTask.id
          ? {
              ...t,
              title: fields.title,
              notes: fields.notes,
              dueDate: fields.dueDate,
              startTime: fields.startTime,
              endTime: fields.endTime,
              recurrence: fields.recurrence,
              syncToCalendar: fields.syncToCalendar,
              imagePreview: fields.imagePreview,
              attachments: fields.attachments,
              folderPath: undefined,
              filePath: undefined,
            }
          : t
      ),
    });
    setEditingTask(null);
  });

  const removeTaskAttachment = useStableCallback(
    (taskId: string, targetPath: string) => {
      const ws = workspaceRef.current;
      const lower = targetPath.trim().toLowerCase();
      onUpdateRef.current({
        ...ws,
        tasks: ws.tasks.map((t) => {
          if (t.id !== taskId) return t;
          const remaining = getTaskAttachments(t).filter(
            (a) => a.path.trim().toLowerCase() !== lower
          );
          return {
            ...t,
            attachments: remaining.length > 0 ? remaining : undefined,
            folderPath: undefined,
            filePath: undefined,
          };
        }),
      });
    }
  );

  // Hover-to-paste: when mouse hovers a column and user presses Ctrl+V, insert & open editor
  useEffect(() => {
    const onWindowPaste = async (e: ClipboardEvent) => {
      const hoveredColId = hoveredColIdRef.current;
      if (
        !hoveredColId ||
        editingTask ||
        renamingTaskId ||
        creatingCol ||
        addingTaskColId
      ) {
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

      const items = e.clipboardData?.items;
      if (!items) return;

      // 1. Check for image first
      for (let i = 0; i < items.length; i++) {
        if (items[i].type.startsWith("image/")) {
          const file = items[i].getAsFile();
          if (!file) continue;
          e.preventDefault();
          const ext = items[i].type.split("/")[1] || "png";
          const reader = new FileReader();
          reader.onload = async () => {
            if (typeof reader.result !== "string") return;
            const ws = workspaceRef.current;
            const savedPath = await savePastedImage(
              reader.result,
              ext,
              ws.settings.customDataDir
            );
            const newTask: TaskItem = {
              id: uid("task"),
              title: "截图任务",
              columnId: hoveredColId,
              importance: 2,
              effort: "S",
              estimatedMinutes: EFFORT_MINUTES.S,
              actualMinutes: 0,
              status: "todo",
              imagePreview: reader.result,
              imagePath: savedPath || undefined,
              createdAt: new Date().toISOString(),
            };
            onUpdateRef.current({
              ...ws,
              tasks: [newTask, ...ws.tasks],
            });
            openTaskEditor(newTask);
          };
          reader.readAsDataURL(file);
          return;
        }
      }

      // 2. Otherwise check for text (also detect local folder paths)
      const text = e.clipboardData?.getData("text/plain")?.trim();
      if (!text) return;
      e.preventDefault();

      const ws = workspaceRef.current;
      const pathInfo = await inspectPath(text);
      if (pathInfo && pathInfo.is_dir) {
        const folderTask: TaskItem = {
          id: uid("task"),
          title: pathInfo.name,
          columnId: hoveredColId,
          attachments: [
            {
              path: pathInfo.path,
              name: pathInfo.name,
              is_dir: true,
            },
          ],
          importance: 2,
          effort: "S",
          estimatedMinutes: EFFORT_MINUTES.S,
          actualMinutes: 0,
          status: "todo",
          createdAt: new Date().toISOString(),
        };
        onUpdateRef.current({
          ...ws,
          tasks: [folderTask, ...ws.tasks],
        });
        return;
      }

      const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
      const rawFirstLine = (lines[0] ?? text).trim();
      const isPastedUrl = /^https?:\/\/\S+$/i.test(rawFirstLine);
      const firstLine = isPastedUrl ? rawFirstLine : rawFirstLine.slice(0, 80);
      const restNotes = lines.length > 1 ? text : undefined;

      const newTask: TaskItem = {
        id: uid("task"),
        title: firstLine,
        notes: restNotes,
        columnId: hoveredColId,
        importance: 2,
        effort: "S",
        estimatedMinutes: EFFORT_MINUTES.S,
        actualMinutes: 0,
        status: "todo",
        createdAt: new Date().toISOString(),
      };
      onUpdateRef.current({
        ...ws,
        tasks: [newTask, ...ws.tasks],
      });
      openTaskEditor(newTask);
    };

    window.addEventListener("paste", onWindowPaste);
    return () => window.removeEventListener("paste", onWindowPaste);
  }, [editingTask, renamingTaskId, creatingCol, addingTaskColId, openTaskEditor]);

  useEffect(() => {
    if (!isRunning || !activeTaskId) return;
    const timer = setInterval(() => setElapsedSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [isRunning, activeTaskId]);

  const activeTask = useMemo(
    () => workspace.tasks.find((t) => t.id === activeTaskId) ?? null,
    [workspace.tasks, activeTaskId]
  );

  const columnMap = useMemo(() => {
    const map = new Map<string, BoardColumn>();
    workspace.columns.forEach((c) => map.set(c.id, c));
    return map;
  }, [workspace.columns]);

  // Pre-group tasks by columnId in one O(N) pass per tasks change
  const tasksByColumn = useMemo(() => {
    const map = new Map<string, TaskItem[]>();
    for (const task of workspace.tasks) {
      const list = map.get(task.columnId);
      if (list) list.push(task);
      else map.set(task.columnId, [task]);
    }
    return map;
  }, [workspace.tasks]);

  // Auto-aggregated Today & This Week tasks pulled from scheduled dueDates
  const { scheduleTodayTasks, scheduleWeekTasks } = useMemo(() => {
    const today = getLocalTodayStr();
    const { start: weekStart, end: weekEnd } = getLocalWeekBounds();
    const todayList: TaskItem[] = [];
    const weekList: TaskItem[] = [];

    for (const task of workspace.tasks) {
      if (!task.dueDate) continue;
      if (doesTaskOccurOnDate(task, today)) {
        todayList.push(task);
      } else if (
        (task.dueDate >= weekStart && task.dueDate <= weekEnd) ||
        hasRecurrenceInRange(task, weekStart, weekEnd)
      ) {
        weekList.push(task);
      }
    }

    const sortScheduled = (a: TaskItem, b: TaskItem) => {
      const doneA = a.status === "done" ? 1 : 0;
      const doneB = b.status === "done" ? 1 : 0;
      if (doneA !== doneB) return doneA - doneB;
      if (a.dueDate !== b.dueDate) {
        return (a.dueDate ?? "").localeCompare(b.dueDate ?? "");
      }
      if (a.startTime && b.startTime) {
        return a.startTime.localeCompare(b.startTime);
      }
      if (a.startTime) return -1;
      if (b.startTime) return 1;
      return b.importance - a.importance;
    };

    todayList.sort(sortScheduled);
    weekList.sort(sortScheduled);

    return { scheduleTodayTasks: todayList, scheduleWeekTasks: weekList };
  }, [workspace.tasks]);

  const handleCreateColumn = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    const title = newColTitle.trim();
    if (!title) {
      setCreatingCol(false);
      return;
    }
    const ws = workspaceRef.current;
    const nextCol: BoardColumn = {
      id: uid("col"),
      title,
      color: newColColor,
    };
    onUpdateRef.current({
      ...ws,
      columns: [...ws.columns, nextCol],
    });
    setNewColTitle("");
    setNewColColor(
      COLUMN_COLORS[(ws.columns.length + 1) % COLUMN_COLORS.length]
    );
    setCreatingCol(false);
  };

  const handleRenameColumn = useStableCallback((colId: string) => {
    const title = editingColTitle.trim();
    if (title) {
      const ws = workspaceRef.current;
      onUpdateRef.current({
        ...ws,
        columns: ws.columns.map((c) => (c.id === colId ? { ...c, title } : c)),
      });
    }
    setEditingColId(null);
  });

  const handleDeleteColumn = useStableCallback((colId: string) => {
    const ws = workspaceRef.current;
    const targetCol = ws.columns.find((c) => c.id === colId);
    const remainingCols = ws.columns.filter((c) => c.id !== colId);
    if (targetCol?.kind === "schedule") {
      // Deleting the modular schedule column never deletes tasks;
      // reassign any tasks created directly in it to the first normal column if available.
      const fallbackColId = remainingCols.find((c) => c.kind !== "schedule")?.id;
      onUpdateRef.current({
        ...ws,
        columns: remainingCols,
        tasks: ws.tasks.map((t) =>
          t.columnId === colId && fallbackColId
            ? { ...t, columnId: fallbackColId }
            : t
        ),
      });
      return;
    }
    onUpdateRef.current({
      ...ws,
      columns: remainingCols,
      tasks: ws.tasks.filter((t) => t.columnId !== colId),
    });
  });

  const handleAddTask = useStableCallback((colId: string, groupId?: string) => {
    const title = draftTaskTitle.trim();
    if (!title) {
      setAddingTaskColId(null);
      setAddingTaskGroupId(null);
      return;
    }
    const ws = workspaceRef.current;
    const targetCol = ws.columns.find((c) => c.id === colId);
    const isScheduleTarget = targetCol?.kind === "schedule";
    const activeSchedTab =
      (targetCol?.display?.showWeekTab ?? true) ? scheduleTab : "today";
    const defaultScheduleDate =
      activeSchedTab === "week"
        ? getDefaultThisWeekDateStr()
        : getLocalTodayStr();
    const newTask: TaskItem = {
      id: uid("task"),
      title,
      columnId: colId,
      groupId: groupId || undefined,
      dueDate: isScheduleTarget ? defaultScheduleDate : undefined,
      importance: 2,
      effort: "S",
      estimatedMinutes: EFFORT_MINUTES.S,
      actualMinutes: 0,
      status: "todo",
      createdAt: new Date().toISOString(),
    };
    onUpdateRef.current({
      ...ws,
      tasks: [newTask, ...ws.tasks],
    });
    setDraftTaskTitle("");
    setAddingTaskColId(null);
    setAddingTaskGroupId(null);
  });

  const commitFocus = useStableCallback(
    (task: TaskItem, markDone: boolean, sourceColId?: string) => {
      const ws = workspaceRef.current;
      const addedMinutes =
        elapsedSeconds > 10 ? Math.max(1, Math.round(elapsedSeconds / 60)) : 0;
      const now = new Date().toISOString();

      if (markDone && task.status !== "done") {
        triggerCardFoldArchive(task, sourceColId);
      }

      let updatedTasks: TaskItem[];
    let advancedTo: string | undefined;
    let finishedSeries = false;

    if (markDone) {
      const res = applyTaskToggleDone(ws.tasks, task.id, {
        addedMinutes,
        nowIso: now,
      });
      updatedTasks = res.tasks;
      advancedTo = res.advancedTo;
      finishedSeries = Boolean(res.finishedSeries);
    } else {
      updatedTasks = ws.tasks.map((t) =>
        t.id === task.id
          ? {
              ...t,
              actualMinutes: t.actualMinutes + addedMinutes,
            }
          : t
      );
    }

    const nextLogs =
      addedMinutes > 0
        ? [
            {
              id: uid("log"),
              taskId: task.id,
              taskTitle: task.title,
              minutes: addedMinutes,
              startedAt: new Date(
                Date.now() - elapsedSeconds * 1000
              ).toISOString(),
              endedAt: now,
            },
            ...ws.focusLogs,
          ]
        : ws.focusLogs;

    onUpdateRef.current({
      ...ws,
      tasks: updatedTasks,
      focusLogs: nextLogs,
    });
    if (advancedTo) {
      onNotifyRef.current?.(
        stableT("recurrence.completedNext", {
          title: task.title,
          date: advancedTo,
        })
      );
    } else if (finishedSeries) {
      onNotifyRef.current?.(
        stableT("recurrence.completedSeries", { title: task.title })
      );
    }
    setElapsedSeconds(0);
    setIsRunning(false);
    if (markDone) setActiveTaskId(null);
  });

  const handleStartFocus = useStableCallback((task: TaskItem) => {
    if (activeTaskId === task.id) {
      setIsRunning((r) => !r);
      return;
    }
    if (activeTask && elapsedSeconds > 10) {
      commitFocus(activeTask, false);
    }
    setActiveTaskId(task.id);
    setElapsedSeconds(0);
    setIsRunning(true);
    if (task.status === "todo") {
      const ws = workspaceRef.current;
      onUpdateRef.current({
        ...ws,
        tasks: ws.tasks.map((t) =>
          t.id === task.id ? { ...t, status: "in_progress" } : t
        ),
      });
    }
  });

  const toggleDone = useStableCallback(
    (task: TaskItem, sourceColId?: string) => {
      if (activeTaskId === task.id && task.status !== "done") {
        commitFocus(task, true, sourceColId);
        return;
      }
      if (task.status !== "done") {
        triggerCardFoldArchive(task, sourceColId);
      }
      const ws = workspaceRef.current;
      const res = applyTaskToggleDone(ws.tasks, task.id);
      onUpdateRef.current({
        ...ws,
        tasks: res.tasks,
      });
      if (res.advancedTo) {
        onNotifyRef.current?.(
          stableT("recurrence.completedNext", {
            title: task.title,
            date: res.advancedTo,
          })
        );
      } else if (res.finishedSeries) {
        onNotifyRef.current?.(
          stableT("recurrence.completedSeries", { title: task.title })
        );
      }
    }
  );

  const toggleStar = useStableCallback((task: TaskItem) => {
    const ws = workspaceRef.current;
    onUpdateRef.current({
      ...ws,
      tasks: ws.tasks.map((t) =>
        t.id === task.id ? { ...t, importance: t.importance === 3 ? 2 : 3 } : t
      ),
    });
  });

  const setTaskPriorityColor = useStableCallback(
    (task: TaskItem, color: TaskPriorityColor | undefined) => {
      const ws = workspaceRef.current;
      onUpdateRef.current({
        ...ws,
        tasks: ws.tasks.map((t) =>
          t.id === task.id ? { ...t, priorityColor: color } : t
        ),
      });
    }
  );

  const cycleEffort = useStableCallback((task: TaskItem) => {
    const ws = workspaceRef.current;
    const order: EffortSize[] = ["S", "M", "L"];
    const nextEffort = order[(order.indexOf(task.effort) + 1) % order.length];
    onUpdateRef.current({
      ...ws,
      tasks: ws.tasks.map((t) =>
        t.id === task.id
          ? {
              ...t,
              effort: nextEffort,
              estimatedMinutes: EFFORT_MINUTES[nextEffort],
            }
          : t
      ),
    });
  });

  const setEstimatedMinutes = useStableCallback(
    (task: TaskItem, minutes: number) => {
      const ws = workspaceRef.current;
      const nextEffort: EffortSize =
        minutes <= 45 ? "S" : minutes <= 120 ? "M" : "L";
      onUpdateRef.current({
        ...ws,
        tasks: ws.tasks.map((t) =>
          t.id === task.id
            ? {
                ...t,
                effort: nextEffort,
                estimatedMinutes: minutes,
              }
            : t
        ),
      });
    }
  );

  const setTaskSchedule = useStableCallback(
    (taskId: string, dueDate?: string, startTime?: string) => {
      const ws = workspaceRef.current;
      onUpdateRef.current({
        ...ws,
        tasks: ws.tasks.map((t) =>
          t.id === taskId
            ? {
                ...t,
                dueDate: dueDate || undefined,
                startTime: startTime || undefined,
                recurrence: dueDate ? t.recurrence : undefined,
              }
            : t
        ),
      });
    }
  );

  const setTaskRecurrence = useStableCallback(
    (taskId: string, recurrence?: TaskRecurrence) => {
      const ws = workspaceRef.current;
      const normalized = normalizeRecurrence(recurrence);
      onUpdateRef.current({
        ...ws,
        tasks: ws.tasks.map((t) =>
          t.id === taskId
            ? {
                ...t,
                dueDate: normalized ? t.dueDate || getLocalTodayStr() : t.dueDate,
                recurrence: normalized,
              }
            : t
        ),
      });
    }
  );

  const deleteTask = useStableCallback((id: string) => {
    const ws = workspaceRef.current;
    onUpdateRef.current({
      ...ws,
      tasks: ws.tasks.filter((t) => t.id !== id),
    });
    if (activeTaskId === id) {
      setActiveTaskId(null);
      setIsRunning(false);
      setElapsedSeconds(0);
    }
  });

  const handleDrop = useStableCallback(
    (
      e: React.DragEvent,
      targetColId: string,
      targetTaskId?: string,
      position: InsertPosition = "before"
    ) => {
      const ws = workspaceRef.current;

      // 0. Check if OS files or folders were dropped via HTML5 DataTransfer (works in Browser & WebView2)
      if (!dragTaskId && isOsFileDrag(e.dataTransfer)) {
        const optimisticMap: {
          taskId: string;
          initialTitle: string;
          tempPath: string;
        }[] = [];

        const applyResolvedItemToTask = (
          index: number,
          item: {
            name: string;
            path: string;
            is_dir: boolean;
            imagePreview?: string;
            cachedFiles?: FolderEntry[];
          }
        ) => {
          const entry = optimisticMap[index];
          if (!entry) return;
          const cur = workspaceRef.current;
          const updatedWs: WorkspaceData = {
            ...cur,
            tasks: cur.tasks.map((t) =>
              t.id === entry.taskId
                ? {
                    ...t,
                    title: t.title === entry.initialTitle ? item.name : t.title,
                    attachments: [
                      {
                        path: item.path,
                        name: item.name,
                        is_dir: item.is_dir,
                      },
                    ],
                    imagePreview: item.imagePreview ?? t.imagePreview,
                    cachedFiles: item.cachedFiles ?? t.cachedFiles,
                  }
                : t
            ),
          };
          workspaceRef.current = updatedWs;
          onUpdateRef.current(updatedWs);
          setResolvingTaskMap((prev) => {
            if (!(entry.taskId in prev)) return prev;
            const next = { ...prev };
            delete next[entry.taskId];
            return next;
          });
        };

        const { immediateItems, promise: dropPromise } =
          startResolveDroppedOsItems(e.dataTransfer, {
            onProgress: (progress) => {
              updateColumnDropProgress(targetColId, progress);
              if (targetTaskId) {
                setResolvingTaskMap((prev) => ({
                  ...prev,
                  [targetTaskId]: {
                    label:
                      progress.stage === "reading"
                        ? "正在读取内容…"
                        : "正在解析路径…",
                    percent: progress.percent,
                  },
                }));
              } else if (optimisticMap.length > 0) {
                setResolvingTaskMap((prev) => {
                  const next = { ...prev };
                  for (const entry of optimisticMap) {
                    if (entry.taskId in next) {
                      next[entry.taskId] = {
                        label:
                          progress.stage === "reading"
                            ? "正在读取内容…"
                            : "正在解析路径…",
                        percent: progress.percent,
                      };
                    }
                  }
                  return next;
                });
              }
            },
            onItemResolved: (index, item) => {
              if (!targetTaskId) {
                applyResolvedItemToTask(index, item);
              }
            },
          });

        const totalImmediate = immediateItems.length;

        // Immediately display dropped folders/files at 0ms before async path resolution finishes
        if (totalImmediate > 0) {
          updateColumnDropProgress(targetColId, {
            completed: 0,
            total: totalImmediate,
            percent: 15,
            stage: "resolving",
            currentName: immediateItems[0]?.name,
          });

          if (targetTaskId) {
            const tempIncoming = immediateItems.map((it) => ({
              path: it.path,
              name: it.name,
              is_dir: it.is_dir,
            }));
            const cur = workspaceRef.current;
            const updatedWs: WorkspaceData = {
              ...cur,
              tasks: cur.tasks.map((t) => {
                if (t.id !== targetTaskId) return t;
                return {
                  ...t,
                  attachments: mergeTaskAttachments(
                    getTaskAttachments(t),
                    tempIncoming
                  ),
                };
              }),
            };
            workspaceRef.current = updatedWs;
            onUpdateRef.current(updatedWs);
            setResolvingTaskMap((prev) => ({
              ...prev,
              [targetTaskId]: { label: "正在解析路径…", percent: 20 },
            }));
          } else {
            const created = buildTasksFromResolvedItems(
              immediateItems,
              targetColId
            );
            for (let i = 0; i < created.length; i++) {
              optimisticMap.push({
                taskId: created[i].id,
                initialTitle: created[i].title,
                tempPath: immediateItems[i].path,
              });
            }
            const cur = workspaceRef.current;
            const nextWs: WorkspaceData = {
              ...cur,
              tasks: [...created, ...cur.tasks],
            };
            workspaceRef.current = nextWs;
            onUpdateRef.current(nextWs);
            setResolvingTaskMap((prev) => {
              const next = { ...prev };
              for (const entry of optimisticMap) {
                next[entry.taskId] = { label: "正在解析路径…", percent: 20 };
              }
              return next;
            });
          }
        }

        const tempPathSet = new Set(
          immediateItems.map((it) => it.path.trim().toLowerCase())
        );

        void dropPromise
          .then((items) => {
            const cur = workspaceRef.current;
            if (items.length === 0) return;

            // If dropped directly onto an existing task card, replace temporary
            // optimistic attachments with final resolved real OS paths.
            if (targetTaskId) {
              const incoming = items.map((it) => ({
                path: it.path,
                name: it.name,
                is_dir: it.is_dir,
              }));
              const firstImg = items.find((it) => it.imagePreview)?.imagePreview;
              const updatedWs: WorkspaceData = {
                ...cur,
                tasks: cur.tasks.map((t) => {
                  if (t.id !== targetTaskId) return t;
                  const baseAtts = getTaskAttachments(t).filter(
                    (a) => !tempPathSet.has(a.path.trim().toLowerCase())
                  );
                  const merged = mergeTaskAttachments(baseAtts, incoming);
                  return {
                    ...t,
                    attachments: merged,
                    imagePreview: t.imagePreview ?? firstImg,
                  };
                }),
              };
              workspaceRef.current = updatedWs;
              onUpdateRef.current(updatedWs);
              return;
            }

            // Reconcile any items that were not yet created optimistically (e.g. when immediateItems was empty or shorter)
            if (optimisticMap.length === 0) {
              const created = buildTasksFromResolvedItems(items, targetColId);
              if (created.length > 0) {
                const nextWs: WorkspaceData = {
                  ...cur,
                  tasks: [...created, ...cur.tasks],
                };
                workspaceRef.current = nextWs;
                onUpdateRef.current(nextWs);
              }
            } else if (items.length > optimisticMap.length) {
              const extra = buildTasksFromResolvedItems(
                items.slice(optimisticMap.length),
                targetColId
              );
              if (extra.length > 0) {
                const nextWs: WorkspaceData = {
                  ...cur,
                  tasks: [...extra, ...cur.tasks],
                };
                workspaceRef.current = nextWs;
                onUpdateRef.current(nextWs);
              }
            }
          })
          .finally(() => {
            const finalTotal = Math.max(totalImmediate, 1);
            finishColumnDropProgress(
              targetColId,
              finalTotal,
              immediateItems[finalTotal - 1]?.name
            );
            setResolvingTaskMap((prev) => {
              const next = { ...prev };
              if (targetTaskId) {
                delete next[targetTaskId];
              }
              for (const entry of optimisticMap) {
                delete next[entry.taskId];
              }
              return next;
            });
          });

        setDragTaskId(null);
        setDragOverColId(null);
        setIsOsFileDragOver(false);
        setDragOverSlot(null);
        return;
      }

      // 1. Check if an Idea card was dragged from IdeaRiver
      const draggedIdeaId = e.dataTransfer.getData(
        "application/x-shibaplan-idea"
      );
      if (draggedIdeaId) {
        const idea = ws.ideas.find((i) => i.id === draggedIdeaId);
        if (idea) {
          const now = new Date().toISOString();
          const lines = idea.content
            .split(/\r?\n/)
            .filter((l) => l.trim().length > 0);
          const newTask: TaskItem = {
            id: uid("task"),
            title: (lines[0] ?? idea.content).slice(0, 80) || "截图灵感",
            notes: lines.length > 1 ? idea.content : undefined,
            columnId: targetColId,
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

          let nextTasks: TaskItem[];
          if (targetTaskId) {
            const idx = ws.tasks.findIndex((t) => t.id === targetTaskId);
            const insertAt = position === "after" ? idx + 1 : idx;
            nextTasks =
              idx >= 0
                ? [
                    ...ws.tasks.slice(0, insertAt),
                    newTask,
                    ...ws.tasks.slice(insertAt),
                  ]
                : [newTask, ...ws.tasks];
          } else {
            nextTasks = [newTask, ...ws.tasks];
          }

          onUpdateRef.current({
            ...ws,
            tasks: nextTasks,
            ideas: ws.ideas.filter((i) => i.id !== idea.id),
            trashedIdeas: [
              {
                ...idea,
                convertedTaskId: newTask.id,
                deletedAt: now,
                reason: "used",
              },
              ...ws.trashedIdeas,
            ],
          });
        }
        setDragTaskId(null);
        setDragOverColId(null);
        setDragOverSlot(null);
        return;
      }

      // 2. Otherwise handle internal Kanban task card drag & precise reorder
      const activeDragId =
        dragTaskId || e.dataTransfer.getData("application/x-shibaplan-task");
      if (!activeDragId) return;
      const dragged = ws.tasks.find((t) => t.id === activeDragId);
      if (!dragged) return;

      const targetCol = ws.columns.find((c) => c.id === targetColId);
      // Dropping cards onto the modular Schedule column schedules them for the active tab (Today or This Week)
      // while preserving their original project column!
      if (targetCol?.kind === "schedule") {
        const selectedSet = new Set(selectedTaskIds);
        const movingIds =
          selectedSet.has(activeDragId) && selectedSet.size > 1
            ? selectedSet
            : new Set([activeDragId]);
        const activeSchedTab =
          (targetCol.display?.showWeekTab ?? true) ? scheduleTab : "today";
        const droppedOnTask = targetTaskId
          ? ws.tasks.find((t) => t.id === targetTaskId)
          : undefined;
        const targetDueDate =
          activeSchedTab === "week"
            ? droppedOnTask?.dueDate && droppedOnTask.dueDate !== getLocalTodayStr()
              ? droppedOnTask.dueDate
              : getDefaultThisWeekDateStr()
            : getLocalTodayStr();
        onUpdateRef.current({
          ...ws,
          tasks: ws.tasks.map((t) =>
            movingIds.has(t.id) ? { ...t, dueDate: targetDueDate } : t
          ),
        });
        setDragTaskId(null);
        setDragOverColId(null);
        setDragOverSlot(null);
        return;
      }

      const targetTask = targetTaskId
        ? ws.tasks.find((t) => t.id === targetTaskId)
        : undefined;
      const targetGroupId = targetTask ? targetTask.groupId : undefined;

      // If dragging a card that is part of a multi-selection, move all selected cards together
      const selectedSet = new Set(selectedTaskIds);
      const movingIds =
        selectedSet.has(activeDragId) && selectedSet.size > 1
          ? selectedSet
          : new Set([activeDragId]);

      const movingTasks = ws.tasks
        .filter((t) => movingIds.has(t.id))
        .map((t) => ({
          ...t,
          columnId: targetColId,
          groupId: targetTaskId
            ? targetGroupId
            : t.columnId === targetColId
            ? t.groupId
            : undefined,
        }));
      const remaining = ws.tasks.filter((t) => !movingIds.has(t.id));

      let nextTasks: TaskItem[];
      if (targetTaskId && !movingIds.has(targetTaskId)) {
        const idx = remaining.findIndex((t) => t.id === targetTaskId);
        if (idx >= 0) {
          const insertAt = position === "after" ? idx + 1 : idx;
          nextTasks = [
            ...remaining.slice(0, insertAt),
            ...movingTasks,
            ...remaining.slice(insertAt),
          ];
        } else {
          nextTasks = [...remaining, ...movingTasks];
        }
      } else {
        nextTasks = [...remaining, ...movingTasks];
      }

      onUpdateRef.current({
        ...ws,
        tasks: nextTasks,
      });
      setDragTaskId(null);
      setDragOverColId(null);
      setDragOverSlot(null);
    }
  );

  const dropOnGroup = useStableCallback(
    (e: React.DragEvent, targetColId: string, groupId: string) => {
      const ws = workspaceRef.current;
      const activeDragId =
        dragTaskId || e.dataTransfer.getData("application/x-shibaplan-task");
      if (!activeDragId) {
        // Fallback to standard drop (e.g., idea or OS file)
        handleDrop(e, targetColId);
        return;
      }
      const selectedSet = new Set(selectedTaskIds);
      const movingIds =
        selectedSet.has(activeDragId) && selectedSet.size > 1
          ? selectedSet
          : new Set([activeDragId]);

      const nextTasks = ws.tasks.map((t) =>
        movingIds.has(t.id)
          ? { ...t, columnId: targetColId, groupId }
          : t
      );
      onUpdateRef.current({
        ...ws,
        tasks: nextTasks,
      });
      setDragTaskId(null);
      setDragOverColId(null);
      setDragOverSlot(null);
    }
  );

  // Referentially stable action bundle passed to every TaskCard
  const cardDragStart = useCallback((e: React.DragEvent, taskId: string) => {
    e.dataTransfer.setData("application/x-shibaplan-task", taskId);
    e.dataTransfer.effectAllowed = "copyMove";
    setDragTaskId(taskId);
  }, []);

  const cardDragEnd = useCallback(() => {
    setDragTaskId(null);
    setDragOverColId(null);
    setDragOverNewColZone(null);
    setDragOverSlot(null);
  }, []);

  const isCardOrIdeaDrag = useCallback(
    (e: React.DragEvent) => {
      if (
        dragColIdRef.current ||
        e.dataTransfer.types.includes("application/x-shibaplan-column")
      ) {
        return false;
      }
      return (
        Boolean(dragTaskId) ||
        e.dataTransfer.types.includes("application/x-shibaplan-task") ||
        e.dataTransfer.types.includes("application/x-shibaplan-idea")
      );
    },
    [dragTaskId]
  );

  const handleNewColumnDragOver = useCallback(
    (e: React.DragEvent, zone: "area" | "toolbar") => {
      if (!isCardOrIdeaDrag(e)) return;
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "move";
      setDragOverColId(null);
      setDragOverSlot(null);
      setDragOverNewColZone((prev) => (prev === zone ? prev : zone));
    },
    [isCardOrIdeaDrag]
  );

  const handleNewColumnDragLeave = useCallback(
    (e: React.DragEvent<HTMLElement>, zone: "area" | "toolbar") => {
      if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
      setDragOverNewColZone((prev) => (prev === zone ? null : prev));
    },
    []
  );

  const handleDropToNewColumn = useStableCallback((e: React.DragEvent) => {
    if (
      dragColIdRef.current ||
      e.dataTransfer.types.includes("application/x-shibaplan-column")
    ) {
      return;
    }
    e.preventDefault();
    e.stopPropagation();
    setDragOverNewColZone(null);
    setDragOverColId(null);
    setDragOverSlot(null);

    const ws = workspaceRef.current;
    const nextColor =
      COLUMN_COLORS[ws.columns.length % COLUMN_COLORS.length];

    // 1. Idea card dragged from IdeaRiver -> create new column & move converted task into it
    const draggedIdeaId = e.dataTransfer.getData(
      "application/x-shibaplan-idea"
    );
    if (draggedIdeaId) {
      const idea = ws.ideas.find((i) => i.id === draggedIdeaId);
      if (idea) {
        const now = new Date().toISOString();
        const lines = idea.content
          .split(/\r?\n/)
          .filter((l) => l.trim().length > 0);
        const title = (lines[0] ?? idea.content).slice(0, 80) || "截图灵感";
        const newCol: BoardColumn = {
          id: uid("col"),
          title,
          color: nextColor,
        };
        const newTask: TaskItem = {
          id: uid("task"),
          title,
          notes: lines.length > 1 ? idea.content : undefined,
          columnId: newCol.id,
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
        onUpdateRef.current({
          ...ws,
          columns: [...ws.columns, newCol],
          tasks: [newTask, ...ws.tasks],
          ideas: ws.ideas.filter((i) => i.id !== idea.id),
          trashedIdeas: [
            {
              ...idea,
              convertedTaskId: newTask.id,
              deletedAt: now,
              reason: "used",
            },
            ...ws.trashedIdeas,
          ],
        });
        setNewColColor(
          COLUMN_COLORS[(ws.columns.length + 1) % COLUMN_COLORS.length]
        );
        requestAnimationFrame(() => {
          const el = canvasRef.current;
          if (el && layoutMode === "row") {
            el.scrollTo({ left: el.scrollWidth, behavior: "smooth" });
          }
        });
      }
      setDragTaskId(null);
      return;
    }

    // 2. Internal Kanban task card(s) -> promote into a new independent column
    const activeDragId =
      dragTaskId || e.dataTransfer.getData("application/x-shibaplan-task");
    if (!activeDragId) return;
    const dragged = ws.tasks.find((t) => t.id === activeDragId);
    if (!dragged) {
      setDragTaskId(null);
      return;
    }

    const colTitle =
      stripLegacyFolderTokens(dragged.title).trim() ||
      dragged.title.trim() ||
      stableT("kanban.newColumn");

    const newCol: BoardColumn = {
      id: uid("col"),
      title: colTitle,
      color: nextColor,
    };

    const selectedSet = new Set(selectedTaskIds);
    const movingIds =
      selectedSet.has(activeDragId) && selectedSet.size > 1
        ? selectedSet
        : new Set([activeDragId]);

    const movingTasks = ws.tasks
      .filter((t) => movingIds.has(t.id))
      .map((t) => ({
        ...t,
        columnId: newCol.id,
        groupId: undefined,
      }));
    const remaining = ws.tasks.filter((t) => !movingIds.has(t.id));

    onUpdateRef.current({
      ...ws,
      columns: [...ws.columns, newCol],
      tasks: [...remaining, ...movingTasks],
    });
    setNewColColor(
      COLUMN_COLORS[(ws.columns.length + 1) % COLUMN_COLORS.length]
    );
    setDragTaskId(null);

    requestAnimationFrame(() => {
      const el = canvasRef.current;
      if (el && layoutMode === "row") {
        el.scrollTo({ left: el.scrollWidth, behavior: "smooth" });
      }
    });
  });

  const cardDragOver = useCallback(
    (e: React.DragEvent<HTMLDivElement>, colId: string, taskId: string) => {
      // Do not intercept column reordering drags — let them bubble to KanbanColumn
      if (
        dragColIdRef.current ||
        e.dataTransfer.types.includes("application/x-shibaplan-column")
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const rect = e.currentTarget.getBoundingClientRect();
      const pos: InsertPosition =
        e.clientY > rect.top + rect.height / 2 ? "after" : "before";
      setDragOverColId((prev) => (prev === colId ? prev : colId));
      setDragOverSlot((prev) =>
        prev && prev.taskId === taskId && prev.position === pos
          ? prev
          : { taskId, position: pos }
      );
    },
    []
  );

  const cardDrop = useStableCallback(
    (e: React.DragEvent<HTMLDivElement>, colId: string, taskId: string) => {
      // Let column reorder drops bubble up to KanbanColumn
      if (
        dragColIdRef.current ||
        e.dataTransfer.types.includes("application/x-shibaplan-column")
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const rect = e.currentTarget.getBoundingClientRect();
      const pos: InsertPosition =
        e.clientY > rect.top + rect.height / 2 ? "after" : "before";
      handleDrop(e, colId, taskId, pos);
    }
  );

  const requestDeleteTask = useCallback((task: TaskItem) => {
    setConfirmDeleteTask(task);
  }, []);

  const cardActions = useMemo<TaskCardActions>(
    () => ({
      openAreaContextMenu,
      onDragStart: cardDragStart,
      onDragEnd: cardDragEnd,
      onDragOver: cardDragOver,
      onDrop: cardDrop,
      toggleDone,
      toggleFolderExpand,
      toggleCardCollapse,
      loadFolder,
      removeTaskAttachment,
      onImageHover: handleImageHover,
      onImageLeave: handleImageLeave,
      cycleEffort,
      setEstimatedMinutes,
      setTaskSchedule,
      setTaskRecurrence,
      openTaskEditor,
      startRename: startRenameTask,
      commitRename: commitRenameTask,
      cancelRename: cancelRenameTask,
      startFocus: handleStartFocus,
      toggleStar,
      requestDelete: requestDeleteTask,
      onSelectCard: handleSelectCard,
    }),
    [
      openAreaContextMenu,
      cardDragStart,
      cardDragEnd,
      cardDragOver,
      cardDrop,
      toggleDone,
      toggleFolderExpand,
      toggleCardCollapse,
      loadFolder,
      removeTaskAttachment,
      handleImageHover,
      handleImageLeave,
      cycleEffort,
      setEstimatedMinutes,
      setTaskSchedule,
      setTaskRecurrence,
      openTaskEditor,
      startRenameTask,
      commitRenameTask,
      cancelRenameTask,
      handleStartFocus,
      toggleStar,
      requestDeleteTask,
      handleSelectCard,
    ]
  );

  // Referentially stable action bundle passed to every KanbanColumn
  const beginColumnDrag = useCallback((e: React.DragEvent, colId: string) => {
    e.dataTransfer.setData("application/x-shibaplan-column", colId);
    e.dataTransfer.setData("text/plain", colId);
    e.dataTransfer.effectAllowed = "move";
    dragColIdRef.current = colId;
    setDragColId(colId);
  }, []);

  const endColumnDrag = useCallback(() => {
    dragColIdRef.current = null;
    setDragColId(null);
    setDragOverColSlot(null);
  }, []);

  const hoverEnter = useCallback((colId: string) => {
    hoveredColIdRef.current = colId;
  }, []);

  const hoverLeave = useCallback((colId: string) => {
    if (hoveredColIdRef.current === colId) {
      hoveredColIdRef.current = null;
    }
  }, []);

  const columnDragOver = useStableCallback(
    (e: React.DragEvent<HTMLDivElement>, colId: string) => {
      e.preventDefault();
      if (
        layoutMode === "row" &&
        (dragColIdRef.current ||
          dragColId ||
          e.dataTransfer.types.includes("application/x-shibaplan-column"))
      ) {
        e.dataTransfer.dropEffect = "move";
        const rect = e.currentTarget.getBoundingClientRect();
        const isStackedTarget = stackedColIdSet.has(colId);
        const side: "left" | "right" = isStackedTarget
          ? e.clientY > rect.top + rect.height / 2
            ? "right"
            : "left"
          : e.clientX > rect.left + rect.width / 2
          ? "right"
          : "left";
        setDragOverColSlot((prev) =>
          prev && prev.colId === colId && prev.side === side
            ? prev
            : { colId, side }
        );
        return;
      }
      const osDrag = !dragTaskId && isOsFileDrag(e.dataTransfer);
      if (osDrag) {
        e.dataTransfer.dropEffect = "copy";
      }
      setIsOsFileDragOver((prev) => (prev === osDrag ? prev : osDrag));
      setDragOverColId((prev) => (prev === colId ? prev : colId));
    }
  );

  const columnDragLeave = useCallback(
    (e: React.DragEvent<HTMLDivElement>, colId: string) => {
      const related = e.relatedTarget as Node | null;
      if (related && e.currentTarget.contains(related)) return;
      setDragOverColId((prev) => (prev === colId ? null : prev));
      setIsOsFileDragOver(false);
      setDragOverColSlot((prev) => (prev?.colId === colId ? null : prev));
    },
    []
  );

  const columnDrop = useStableCallback(
    (e: React.DragEvent<HTMLDivElement>, colId: string) => {
      e.preventDefault();
      if (
        layoutMode === "row" &&
        (dragColIdRef.current ||
          dragColId ||
          e.dataTransfer.types.includes("application/x-shibaplan-column"))
      ) {
        const rect = e.currentTarget.getBoundingClientRect();
        const isStackedTarget = stackedColIdSet.has(colId);
        const side: "left" | "right" = isStackedTarget
          ? e.clientY > rect.top + rect.height / 2
            ? "right"
            : "left"
          : e.clientX > rect.left + rect.width / 2
          ? "right"
          : "left";
        handleColumnReorderDrop(e, colId, side);
        return;
      }
      handleDrop(e, colId);
    }
  );

  const gapDragOver = useStableCallback(
    (e: React.DragEvent<HTMLDivElement>, afterColId: string) => {
      if (
        layoutMode !== "row" ||
        !(
          dragColIdRef.current ||
          dragColId ||
          e.dataTransfer.types.includes("application/x-shibaplan-column")
        )
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      e.dataTransfer.dropEffect = "move";
      setDragOverColSlot((prev) =>
        prev && prev.colId === afterColId && prev.side === "right"
          ? prev
          : { colId: afterColId, side: "right" }
      );
    }
  );

  const gapDrop = useStableCallback(
    (e: React.DragEvent<HTMLDivElement>, afterColId: string) => {
      if (
        layoutMode !== "row" ||
        !(
          dragColIdRef.current ||
          dragColId ||
          e.dataTransfer.types.includes("application/x-shibaplan-column")
        )
      ) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      handleColumnReorderDrop(e, afterColId, "right");
    }
  );

  const openColumnHeaderMenu = useCallback(
    (e: React.MouseEvent, colId: string) => {
      e.preventDefault();
      const menuW = 184;
      const menuH = 360;
      const x = Math.min(e.clientX, window.innerWidth - menuW - 12);
      const y = Math.min(e.clientY, window.innerHeight - menuH - 12);
      setColContextMenu({ colId, x, y });
    },
    []
  );

  const cancelRenameColumn = useCallback(() => {
    setEditingColId(null);
  }, []);

  const startAddTask = useCallback((colId: string, groupId?: string) => {
    setAddingTaskColId(colId);
    setAddingTaskGroupId(groupId ?? null);
    setDraftTaskTitle("");
  }, []);

  const cancelAddTask = useCallback(() => {
    setAddingTaskColId(null);
    setAddingTaskGroupId(null);
    setDraftTaskTitle("");
  }, []);

  const requestDeleteColumn = useCallback((col: BoardColumn) => {
    setConfirmDeleteCol(col);
  }, []);

  const columnActions = useMemo<KanbanColumnActions>(
    () => ({
      registerColumnRef,
      beginColumnDrag,
      endColumnDrag,
      startMoveColumnOnCanvas,
      toggleColumnCollapse,
      toggleColumnPin,
      hoverEnter,
      hoverLeave,
      columnDragOver,
      columnDragLeave,
      columnDrop,
      gapDragOver,
      gapDrop,
      startResizeFolderHeight,
      resetFolderHeight,
      startResizeColumn,
      resetColumnWidth,
      startResizeColumnGap,
      resetColumnGap,
      openColumnHeaderMenu,
      setEditingColTitle,
      commitRenameColumn: handleRenameColumn,
      cancelRenameColumn,
      startAddTask,
      openAddTaskModal,
      setDraftTaskTitle,
      commitAddTask: handleAddTask,
      cancelAddTask,
      requestDeleteColumn,
      renameGroup,
      toggleGroupCollapse,
      deleteGroup,
      dropOnGroup,
    }),
    [
      registerColumnRef,
      beginColumnDrag,
      endColumnDrag,
      startMoveColumnOnCanvas,
      toggleColumnCollapse,
      toggleColumnPin,
      hoverEnter,
      hoverLeave,
      columnDragOver,
      columnDragLeave,
      columnDrop,
      gapDragOver,
      gapDrop,
      startResizeFolderHeight,
      resetFolderHeight,
      startResizeColumn,
      resetColumnWidth,
      startResizeColumnGap,
      resetColumnGap,
      openColumnHeaderMenu,
      handleRenameColumn,
      cancelRenameColumn,
      startAddTask,
      openAddTaskModal,
      handleAddTask,
      cancelAddTask,
      requestDeleteColumn,
      renameGroup,
      toggleGroupCollapse,
      deleteGroup,
      dropOnGroup,
    ]
  );

  const ctxMenuTask = useMemo(() => {
    if (!areaContextMenu || areaContextMenu.kind !== "card") return null;
    return (
      workspace.tasks.find((item) => item.id === areaContextMenu.taskId) ?? null
    );
  }, [areaContextMenu, workspace.tasks]);

  const ctxMenuAreaColumn = useMemo(() => {
    if (!areaContextMenu || areaContextMenu.kind === "board") return null;
    return (
      workspace.columns.find((c) => c.id === areaContextMenu.colId) ?? null
    );
  }, [areaContextMenu, workspace.columns]);

  const ctxMenuColumn = useMemo(() => {
    if (!colContextMenu) return null;
    return (
      workspace.columns.find((c) => c.id === colContextMenu.colId) ?? null
    );
  }, [colContextMenu, workspace.columns]);

  const renamingColId = renamingTarget?.colId ?? null;

  // Pack unpinned columns into equal-height multi-row lanes (default 2 per lane, switchable to 3)
  const { autoStackLanes, stackedColIdSet } = useMemo(() => {
    if (layoutMode !== "row" || !autoStackEnabled) {
      return {
        autoStackLanes: null as { col: BoardColumn; colIndex: number }[][] | null,
        stackedColIdSet: new Set<string>(),
      };
    }

    const unpinned = workspace.columns
      .map((col, colIndex) => ({ col, colIndex }))
      .filter(({ col }) => !col.pinned);

    const lanes: { col: BoardColumn; colIndex: number }[][] = [];
    for (let i = 0; i < unpinned.length; i += autoStackMaxRows) {
      lanes.push(unpinned.slice(i, i + autoStackMaxRows));
    }

    const stackedIds = new Set<string>();
    for (const lane of lanes) {
      if (lane.length >= 2) {
        for (const item of lane) stackedIds.add(item.col.id);
      }
    }

    return { autoStackLanes: lanes, stackedColIdSet: stackedIds };
  }, [layoutMode, autoStackEnabled, autoStackMaxRows, workspace.columns]);

  const confirmDeleteColTaskCount = useMemo(() => {
    if (!confirmDeleteCol) return 0;
    if (confirmDeleteCol.kind === "schedule") return 0;
    return (tasksByColumn.get(confirmDeleteCol.id) ?? EMPTY_TASKS).length;
  }, [confirmDeleteCol, tasksByColumn]);

  return (
    <div className="flex h-full flex-col overflow-hidden">
      {/* Unified Linear View Sub-Toolbar */}
      <div className="relative flex h-10 shrink-0 items-center justify-between gap-2 border-b border-border/70 bg-background px-3 sm:px-5">
        {activeTask ? (
          <div className="flex flex-1 items-center justify-between gap-3 rounded-md border border-primary/40 bg-card px-2.5 py-1">
            <div className="flex items-center gap-2 min-w-0">
              <span className="h-2 w-2 shrink-0 rounded-full bg-primary animate-pulse" />
              <span className="truncate text-xs font-medium text-foreground">
                {activeTask.title}
              </span>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <span className="flex items-center gap-1 font-mono text-xs font-semibold tabular-nums text-primary">
                <Clock className="h-3 w-3" />
                {formatClock(elapsedSeconds)}
              </span>
              <button
                onClick={() => setIsRunning((r) => !r)}
                className="rounded border border-border bg-secondary p-1 text-foreground hover:bg-accent"
                title={isRunning ? t("kanban.pause") : t("kanban.resume")}
              >
                {isRunning ? (
                  <Pause className="h-3 w-3" />
                ) : (
                  <Play className="h-3 w-3" />
                )}
              </button>
              <button
                onClick={() => commitFocus(activeTask, true)}
                className="rounded bg-primary px-2 py-0.5 text-xs font-medium text-primary-foreground hover:brightness-110"
              >
                {t("kanban.finish")}
              </button>
            </div>
          </div>
        ) : (
          <div className="flex items-center rounded-md border border-border bg-surface p-0.5 sm:absolute sm:left-1/2 sm:-translate-x-1/2">
            <button
              onClick={() => setBoardTab("all")}
              className={`flex h-6 items-center gap-1.5 rounded-[4px] px-2.5 text-xs font-medium transition-colors ${
                boardTab === "all"
                  ? "bg-accent text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              title={t("kanban.tabAll")}
            >
              <Kanban className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t("kanban.tabAll")}</span>
            </button>
            <button
              onClick={() => setBoardTab("done")}
              className={`flex h-6 items-center gap-1.5 rounded-[4px] px-2.5 text-xs font-medium transition-colors ${
                boardTab === "done"
                  ? "bg-accent text-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.06)]"
                  : "text-muted-foreground hover:text-foreground"
              }`}
              title={t("kanban.tabDone")}
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">{t("kanban.tabDone")}</span>
            </button>
          </div>
        )}

        {boardTab === "all" && (
          <div className="ml-auto flex items-center gap-2">
            {/* Minimalist Card Mode Icon Toggle */}
            <button
              type="button"
              onClick={toggleGlobalMinimalMode}
              className={`flex h-7 w-7 items-center justify-center rounded-md border transition-colors ${
                globalMinimalMode
                  ? "border-primary/50 bg-primary/15 text-primary hover:bg-primary/20"
                  : "border-border bg-surface text-muted-foreground hover:bg-accent hover:text-foreground"
              }`}
              title={`${t("kanban.minimalMode")}（${
                globalMinimalMode ? "已开启" : "已关闭"
              }）`}
              aria-label={t("kanban.minimalMode")}
            >
              <Rows3 className="h-3.5 w-3.5" />
            </button>

            {/* Auto-Stack Multi-Row Layout Icon + Hover Dropdown (Row mode) */}
            {layoutMode === "row" && (
              <div
                className="relative"
                onMouseEnter={openAutoStackMenu}
                onMouseLeave={closeAutoStackMenuDelayed}
              >
                <button
                  type="button"
                  onClick={toggleAutoStack}
                  className={`flex h-7 w-7 items-center justify-center rounded-md border transition-colors ${
                    autoStackEnabled
                      ? "border-primary/50 bg-primary/15 text-primary hover:bg-primary/20"
                      : "border-border bg-surface text-muted-foreground hover:bg-accent hover:text-foreground"
                  }`}
                  aria-label={t("kanban.autoStack")}
                >
                  <LayoutPanelTop className="h-3.5 w-3.5" />
                </button>

                {autoStackMenuOpen && (
                  <div
                    onMouseEnter={openAutoStackMenu}
                    onMouseLeave={closeAutoStackMenuDelayed}
                    className="absolute right-0 top-full z-50 mt-1.5 w-44 rounded-lg border border-border bg-popover p-2 text-xs text-popover-foreground shadow-popover-soft"
                  >
                    <button
                      type="button"
                      onClick={toggleAutoStack}
                      className="flex w-full items-center justify-between rounded-md px-1.5 py-1 text-left font-medium transition-colors hover:bg-accent"
                    >
                      <span>{t("kanban.autoStack")}</span>
                      <span
                        className={`rounded px-1.5 py-0.5 text-[10px] ${
                          autoStackEnabled
                            ? "bg-primary/15 text-primary"
                            : "bg-muted text-muted-foreground"
                        }`}
                      >
                        {autoStackEnabled ? "已开启" : "已关闭"}
                      </span>
                    </button>

                    <div className="my-1.5 border-t border-border/60" />

                    <div className="space-y-2 px-1">
                      <div>
                        <div className="mb-1 text-[10.5px] text-muted-foreground">
                          每列显示行数
                        </div>
                        <div className="grid grid-cols-2 gap-1">
                          {([2, 3] as const).map((rows) => {
                            const active =
                              autoStackEnabled && autoStackMaxRows === rows;
                            return (
                              <button
                                key={rows}
                                type="button"
                                onClick={() => setAutoStackMaxRows(rows)}
                                className={`rounded border py-1 font-mono text-[11px] transition-colors ${
                                  active
                                    ? "border-primary/50 bg-primary/15 font-medium text-primary"
                                    : "border-border/60 bg-secondary/50 text-muted-foreground hover:bg-accent hover:text-foreground"
                                }`}
                              >
                                {rows}行
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div>
                        <div className="mb-1 text-[10.5px] text-muted-foreground">
                          高度模式
                        </div>
                        <div className="grid grid-cols-2 gap-1">
                          {(
                            [
                              { id: "equal", label: "等分" },
                              { id: "auto", label: "自适应" },
                            ] as const
                          ).map((opt) => {
                            const active =
                              autoStackEnabled && stackHeightMode === opt.id;
                            return (
                              <button
                                key={opt.id}
                                type="button"
                                onClick={() => setStackHeightMode(opt.id)}
                                className={`rounded border py-1 text-[11px] transition-colors ${
                                  active
                                    ? "border-primary/50 bg-primary/15 font-medium text-primary"
                                    : "border-border/60 bg-secondary/50 text-muted-foreground hover:bg-accent hover:text-foreground"
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="h-3.5 w-px bg-border" />

            {/* Layout Mode Switcher: Row vs Freeform Canvas */}
            <div className="flex items-center rounded-md border border-border bg-surface p-0.5">
              <button
                onClick={() => setLayoutMode("row")}
                className={`flex h-6 w-6 items-center justify-center rounded-[4px] transition-colors ${
                  layoutMode === "row"
                    ? "bg-accent text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
                title="列表排布"
              >
                <Columns3 className="h-3.5 w-3.5" />
              </button>
              <button
                onClick={() => setLayoutMode("canvas")}
                className={`flex h-6 w-6 items-center justify-center rounded-[4px] transition-colors ${
                  layoutMode === "canvas"
                    ? "bg-accent text-foreground"
                    : "text-muted-foreground hover:text-foreground"
                }`}
                title="自由画布 (Ctrl+滚轮缩放 / 空格拖动画布)"
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </button>
            </div>

            <div className="h-3.5 w-px bg-border" />

            {!hasScheduleColumn && (
              <button
                type="button"
                onClick={handleAddScheduleColumn}
                className="flex h-7 items-center gap-1 rounded-md border border-border bg-surface px-2 text-xs font-medium text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                title={t("kanban.addScheduleColumn")}
              >
                <CalendarClock className="h-3.5 w-3.5 text-primary" />
                <span className="hidden lg:inline">
                  {t("kanban.addScheduleColumn")}
                </span>
              </button>
            )}

            <button
              onClick={() => setCreatingCol(true)}
              onDragOver={(e) => handleNewColumnDragOver(e, "toolbar")}
              onDragLeave={(e) => handleNewColumnDragLeave(e, "toolbar")}
              onDrop={handleDropToNewColumn}
              className={`flex h-7 items-center gap-1 rounded-md border px-2.5 text-xs font-medium transition-colors ${
                dragOverNewColZone === "toolbar"
                  ? "border-primary bg-primary/15 text-primary shadow-sm"
                  : "border-border bg-secondary/75 text-secondary-foreground hover:bg-accent hover:text-foreground"
              }`}
              title={
                dragOverNewColZone === "toolbar"
                  ? t("kanban.dropToNewColumn")
                  : t("kanban.newColumn")
              }
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">
                {dragOverNewColZone === "toolbar"
                  ? t("kanban.dropToNewColumn")
                  : t("kanban.newColumn")}
              </span>
            </button>
          </div>
        )}
      </div>

      {/* Main Board Content */}
      <div className="flex flex-1 flex-col overflow-hidden px-3 sm:px-5 py-3">

      {/* Dedicated Completed Tasks Tab View */}
      {boardTab === "done" ? (
        <DoneTasksView
          tasks={workspace.tasks}
          columnMap={columnMap}
          toggleDone={toggleDone}
          requestDelete={requestDeleteTask}
        />
      ) : workspace.columns.length === 0 && !creatingCol ? (
        <div className="flex flex-1 flex-col items-center justify-center rounded-lg border border-dashed border-border bg-surface/40 p-6 sm:p-8 text-center">
          <div className="flex h-10 w-10 items-center justify-center rounded-lg border border-border bg-card text-muted-foreground">
            <Kanban className="h-5 w-5" />
          </div>
          <p className="mt-3 text-sm font-medium text-foreground">
            {t("kanban.emptyTitle")}
          </p>
          <p className="mt-1 max-w-xs text-xs leading-relaxed text-muted-foreground">
            {t("kanban.emptyDesc")}
          </p>
          <button
            onClick={() => setCreatingCol(true)}
            className="mt-4 flex items-center gap-1.5 rounded-md bg-primary px-3.5 py-1.5 text-xs font-medium text-primary-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] transition hover:brightness-110"
          >
            <Plus className="h-3.5 w-3.5" />
            {t("kanban.createFirst")}
          </button>
        </div>
      ) : (
        /* Row Layout OR Freeform Canvas Layout */
        <div
          ref={canvasRef}
          onMouseDown={startCanvasPan}
          onContextMenu={(e) => {
            if ((e.target as HTMLElement).closest("[data-board-column]")) return;
            openAreaContextMenu(e, { kind: "board" });
          }}
          style={
            layoutMode === "canvas"
              ? {
                  backgroundImage:
                    "radial-gradient(circle, rgba(161,161,170,0.16) 1px, transparent 1px)",
                  backgroundSize: `${Math.max(14, 24 * canvasZoom)}px ${Math.max(
                    14,
                    24 * canvasZoom
                  )}px`,
                  backgroundPosition: `${canvasPan.x}px ${canvasPan.y}px`,
                }
              : undefined
          }
          className={
            layoutMode === "canvas"
              ? `relative flex-1 overflow-hidden rounded-2xl ring-1 ring-white/[0.05] ${
                  isPanning
                    ? "cursor-grabbing"
                    : spacePressed
                    ? "cursor-grab"
                    : "cursor-default"
                }`
              : `flex flex-1 gap-3 sm:gap-4 overflow-x-auto overflow-y-hidden pb-1 snap-x snap-mandatory sm:snap-none ${
                  isPanning ? "cursor-grabbing select-none" : ""
                }`
          }
        >
          <div
            style={
              layoutMode === "canvas"
                ? {
                    transform: `translate3d(${canvasPan.x}px, ${canvasPan.y}px, 0) scale(${canvasZoom})`,
                    transformOrigin: "0 0",
                  }
                : undefined
            }
            className={
              layoutMode === "canvas"
                ? "relative h-full w-full"
                : "mx-auto flex shrink-0 items-stretch"
            }
          >
            {/* Smart Alignment Reference Guides in Canvas Mode */}
            {layoutMode === "canvas" &&
              snapGuides.vertical.map((gx, idx) => (
                <div
                  key={`vg-${idx}`}
                  style={{ left: gx, top: -2000, height: 6000 }}
                  className="pointer-events-none absolute z-40 w-px bg-shiba-400/70"
                />
              ))}
            {layoutMode === "canvas" &&
              snapGuides.horizontal.map((gy, idx) => (
                <div
                  key={`hg-${idx}`}
                  style={{ top: gy, left: -2000, width: 6000 }}
                  className="pointer-events-none absolute z-40 h-px bg-shiba-400/70"
                />
              ))}
            {(() => {
              let pinnedOffset = 0;

              const renderColumnNode = (
                col: BoardColumn,
                colIndex: number,
                opts?: { isStacked?: boolean; hideGapHandle?: boolean }
              ) => {
                const isStacked = opts?.isStacked ?? false;
                const hideGapHandle = opts?.hideGapHandle ?? false;
                const colTasks = tasksByColumn.get(col.id) ?? EMPTY_TASKS;
                const colWidth =
                  resizingCol?.colId === col.id
                    ? resizingCol.width
                    : col.width ?? 288;
                const activeColumnGap =
                  resizingGap?.colId === col.id
                    ? resizingGap.gap
                    : col.gapAfter ?? defaultColumnGap;
                const stickyLeft =
                  layoutMode === "row" && col.pinned ? pinnedOffset : null;
                if (stickyLeft !== null) {
                  pinnedOffset +=
                    (col.collapsed ? 224 : colWidth) + activeColumnGap;
                }
                const folderHeight =
                  resizingFolderH?.colId === col.id
                    ? resizingFolderH.height
                    : col.collapsedHeight;
                const canvasX =
                  layoutMode === "canvas"
                    ? movingCol?.colId === col.id
                      ? movingCol.x
                      : col.x ?? colIndex * 316
                    : null;
                const canvasY =
                  layoutMode === "canvas"
                    ? movingCol?.colId === col.id
                      ? movingCol.y
                      : col.y ?? 0
                    : null;
                const insertSide =
                  layoutMode === "row" &&
                  dragOverColSlot?.colId === col.id &&
                  dragColId !== col.id
                    ? dragOverColSlot.side
                    : null;
                const nextCol = workspace.columns[colIndex + 1];
                const isNextColInsertLeft = Boolean(
                  !isStacked &&
                    layoutMode === "row" &&
                    nextCol &&
                    !stackedColIdSet.has(nextCol.id) &&
                    dragOverColSlot?.colId === nextCol.id &&
                    dragOverColSlot.side === "left" &&
                    dragColId !== nextCol.id
                );
                const isEditingThisTitle = editingColId === col.id;
                const isAddingToThis = addingTaskColId === col.id;

                return (
                  <KanbanColumn
                    key={col.id}
                    col={col}
                    colIndex={colIndex}
                    colTasks={colTasks}
                    scheduleTodayTasks={
                      col.kind === "schedule" ? scheduleTodayTasks : undefined
                    }
                    scheduleWeekTasks={
                      col.kind === "schedule" ? scheduleWeekTasks : undefined
                    }
                    scheduleTab={
                      col.kind === "schedule" ? scheduleTab : undefined
                    }
                    onChangeScheduleTab={
                      col.kind === "schedule" ? setScheduleTab : undefined
                    }
                    layoutMode={layoutMode}
                    isStacked={isStacked}
                    stackHeightMode={stackHeightMode}
                    hideGapHandle={hideGapHandle}
                    stickyLeft={stickyLeft}
                    canvasX={canvasX}
                    canvasY={canvasY}
                    colWidth={colWidth}
                    folderHeight={folderHeight}
                    isDropTarget={dragOverColId === col.id}
                    isOsFileDragOver={dragOverColId === col.id && isOsFileDragOver}
                    dropProgress={columnDropProgress[col.id]}
                    resolvingTaskMap={resolvingTaskMap}
                    isDraggingColumn={dragColId === col.id}
                    insertSide={insertSide}
                    isNextColInsertLeft={isNextColInsertLeft}
                    isResizingWidth={resizingCol?.colId === col.id}
                    isResizingFolder={resizingFolderH?.colId === col.id}
                    isEditingTitle={isEditingThisTitle}
                    editingTitle={isEditingThisTitle ? editingColTitle : ""}
                    isAddingTask={isAddingToThis}
                    addingTaskGroupId={
                      isAddingToThis ? addingTaskGroupId : null
                    }
                    draftTaskTitle={isAddingToThis ? draftTaskTitle : ""}
                    globalMinimalMode={globalMinimalMode}
                    selectedTaskOrder={selectedTaskOrder}
                    multiSelectActive={multiSelectMode}
                    editingGroupId={editingGroupId}
                    onFinishEditingGroup={finishEditingGroup}
                    activeColumnGap={activeColumnGap}
                    isResizingGap={resizingGap?.colId === col.id}
                    activeTaskId={activeTaskId}
                    renamingTaskId={
                      col.id === renamingColId ? renamingTaskId : null
                    }
                    dragTaskId={dragTaskId}
                    dragOverSlot={dragOverSlot}
                    collapsedCards={collapsedCards}
                    expandedFolders={expandedFolders}
                    folderFiles={folderFiles}
                    loadingFolders={loadingFolders}
                    locale={locale}
                    t={stableT}
                    cardActions={cardActions}
                    actions={columnActions}
                  />
                );
              };

              if (layoutMode === "row" && autoStackEnabled && autoStackLanes) {
                const pinnedNodes = workspace.columns
                  .map((col, colIndex) => ({ col, colIndex }))
                  .filter(({ col }) => col.pinned)
                  .map(({ col, colIndex }) => renderColumnNode(col, colIndex));

                const laneNodes = autoStackLanes.map((lane) => {
                  if (lane.length === 1) {
                    return renderColumnNode(lane[0].col, lane[0].colIndex);
                  }
                  const lastItem = lane[lane.length - 1];
                  const isLaneGapActive =
                    dragOverColSlot?.colId === lastItem.col.id &&
                    dragOverColSlot.side === "right" &&
                    dragColId !== lastItem.col.id;
                  return (
                    <React.Fragment
                      key={`lane-${lane.map((x) => x.col.id).join("-")}`}
                    >
                      <div className="flex h-full shrink-0 flex-col gap-3">
                        {lane.map(({ col, colIndex }) =>
                          renderColumnNode(col, colIndex, {
                            isStacked: true,
                            hideGapHandle: true,
                          })
                        )}
                      </div>
                      <div
                        onDragOver={(e) => gapDragOver(e, lastItem.col.id)}
                        onDrop={(e) => gapDrop(e, lastItem.col.id)}
                        style={{
                          width: Math.max(
                            defaultColumnGap,
                            isLaneGapActive ? 14 : 0
                          ),
                        }}
                        className="relative flex shrink-0 items-center justify-center"
                      >
                        {isLaneGapActive && (
                          <div className="pointer-events-none my-2 h-[calc(100%-16px)] w-0.5 rounded-full bg-primary/90" />
                        )}
                      </div>
                    </React.Fragment>
                  );
                });

                return [...pinnedNodes, ...laneNodes];
              }

              return workspace.columns.map((col, colIndex) =>
                renderColumnNode(col, colIndex)
              );
            })()}

            {/* Create New Column Card */}
            {creatingCol ? (
              <form
                onSubmit={handleCreateColumn}
                className="flex h-fit w-72 shrink-0 flex-col gap-3 rounded-lg border border-border bg-card p-3.5 shadow-card-rest"
              >
                <div className="flex items-center justify-between">
                  <span className="text-xs font-medium text-foreground">
                    新建看板
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setCreatingCol(false);
                      setNewColTitle("");
                    }}
                    className="rounded-md p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>

                <input
                  autoFocus
                  type="text"
                  value={newColTitle}
                  onChange={(e) => setNewColTitle(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Escape") {
                      setCreatingCol(false);
                      setNewColTitle("");
                    }
                  }}
                  placeholder="列名称（如：设计 / 开发 / 评测）"
                  className="rounded-md border border-border bg-background px-2.5 py-1.5 text-xs text-foreground placeholder:text-muted-foreground/65 focus:border-primary/70 focus:outline-none focus:ring-1 focus:ring-primary/40"
                />

                <div className="flex items-center gap-2">
                  {COLUMN_COLORS.map((c) => (
                    <button
                      type="button"
                      key={c}
                      onClick={() => setNewColColor(c)}
                      style={{ backgroundColor: c }}
                      className={`h-4 w-4 rounded-full transition ${
                        newColColor === c
                          ? "ring-2 ring-foreground ring-offset-2 ring-offset-card"
                          : "opacity-55 hover:opacity-100"
                      }`}
                    />
                  ))}
                </div>

                <button
                  type="submit"
                  className="rounded-md bg-primary py-1.5 text-xs font-medium text-primary-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.16)] hover:brightness-110"
                >
                  确认添加
                </button>
              </form>
            ) : (
              layoutMode === "row" &&
              (() => {
                const isOverArea = dragOverNewColZone === "area";
                const isDraggingCard = Boolean(dragTaskId);
                const draggedTask = dragTaskId
                  ? workspace.tasks.find((item) => item.id === dragTaskId)
                  : null;
                const draggedCount =
                  dragTaskId &&
                  selectedTaskIds.includes(dragTaskId) &&
                  selectedTaskIds.length > 1
                    ? selectedTaskIds.length
                    : 1;
                return (
                  <button
                    type="button"
                    onClick={() => setCreatingCol(true)}
                    onDragOver={(e) => handleNewColumnDragOver(e, "area")}
                    onDragLeave={(e) => handleNewColumnDragLeave(e, "area")}
                    onDrop={handleDropToNewColumn}
                    className={`flex w-56 shrink-0 flex-col items-center justify-center gap-1.5 rounded-lg border border-dashed px-3 text-center text-xs transition-all ${
                      isOverArea
                        ? "h-full min-h-28 border-primary bg-primary/10 text-primary shadow-card-hover"
                        : isDraggingCard
                        ? "h-full min-h-28 border-primary/40 bg-primary/[0.04] text-muted-foreground hover:border-primary/60 hover:text-foreground"
                        : "h-28 border-border text-muted-foreground hover:border-foreground/20 hover:bg-surface/60 hover:text-foreground"
                    }`}
                  >
                    <Plus
                      className={`h-4 w-4 transition-transform ${
                        isOverArea ? "scale-110" : ""
                      }`}
                    />
                    <span className="font-medium">
                      {isOverArea
                        ? t("kanban.dropToNewColumn")
                        : isDraggingCard
                        ? t("kanban.dropToNewColumnHint")
                        : t("kanban.newColumn")}
                    </span>
                    {isOverArea && draggedTask && (
                      <span className="max-w-full truncate rounded bg-primary/15 px-2 py-0.5 text-[11px] font-medium text-primary">
                        {stripLegacyFolderTokens(draggedTask.title).trim() ||
                          draggedTask.title}
                        {draggedCount > 1 ? ` (+${draggedCount - 1})` : ""}
                      </span>
                    )}
                  </button>
                );
              })()
            )}
          </div>

          {/* Floating Canvas Zoom & Tidy Controls */}
          {layoutMode === "canvas" && (
            <div className="absolute bottom-3 right-3 z-30 flex items-center gap-1 rounded-lg border border-border bg-popover/95 px-2 py-1 text-xs text-popover-foreground shadow-popover-soft backdrop-blur-md">
              <button
                type="button"
                onClick={tidyCanvasLayout}
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                title="一键整齐排列"
              >
                <LayoutGrid className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => fitCanvasToScreen()}
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                title="适配全屏 (居中查看所有列)"
              >
                <Scan className="h-3.5 w-3.5" />
              </button>
              <div className="mx-0.5 h-3.5 w-px bg-border" />
              <button
                type="button"
                onClick={() =>
                  setCanvasZoom((z) => Math.max(0.35, +(z - 0.1).toFixed(2)))
                }
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                title="缩小 (Ctrl + -)"
              >
                <Minus className="h-3 w-3" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setCanvasZoom(1);
                  setCanvasPan({ x: 32, y: 24 });
                }}
                className="min-w-[40px] rounded px-1.5 py-0.5 font-mono text-foreground hover:bg-accent"
                title="重置缩放与视角 (Ctrl + 0)"
              >
                {Math.round(canvasZoom * 100)}%
              </button>
              <button
                type="button"
                onClick={() =>
                  setCanvasZoom((z) => Math.min(1.8, +(z + 0.1).toFixed(2)))
                }
                className="rounded p-1 text-muted-foreground hover:bg-accent hover:text-foreground"
                title="放大 (Ctrl + +)"
              >
                <Plus className="h-3 w-3" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* Floating Multi-Select Batch Action Bar */}
      {selectedTaskIds.length > 0 && (
        <div className="pointer-events-auto fixed bottom-5 left-1/2 z-40 flex -translate-x-1/2 items-center gap-2 rounded-xl border border-border bg-popover/95 px-3 py-2 text-xs text-popover-foreground shadow-popover-soft backdrop-blur-md">
          <span className="font-medium text-foreground">
            已选 <span className="font-mono text-primary">{selectedTaskIds.length}</span> 张卡片
          </span>
          <div className="h-3.5 w-px bg-border" />
          <button
            type="button"
            disabled={selectedTaskIds.length < 2}
            onClick={mergeSelectedTasksIntoOne}
            className="flex items-center gap-1.5 rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground transition hover:brightness-110 disabled:cursor-not-allowed disabled:opacity-45"
          >
            <Merge className="h-3.5 w-3.5" />
            <span>{t("kanban.mergeToCard")}</span>
          </button>
          <button
            type="button"
            onClick={groupSelectedTasks}
            className="flex items-center gap-1.5 rounded-md border border-border bg-secondary/80 px-2.5 py-1 text-xs font-medium text-secondary-foreground transition hover:bg-accent hover:text-foreground"
          >
            <SeparatorHorizontal className="h-3.5 w-3.5" />
            <span>{t("kanban.groupSelected")}</span>
          </button>
          <button
            type="button"
            onClick={clearSelection}
            className="rounded-md p-1 text-muted-foreground transition hover:bg-accent hover:text-foreground"
            title="取消选择 (Esc)"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Content Area Right-Click Context Menu (Card / Column Body / Board Background) */}
      {areaContextMenu && (
        <AreaContextMenu
          menu={areaContextMenu}
          ctxTask={ctxMenuTask}
          ctxColumn={ctxMenuAreaColumn}
          layoutMode={layoutMode}
          globalMinimalMode={globalMinimalMode}
          selectedCount={selectedTaskIds.length}
          isCtxTaskSelected={Boolean(
            ctxMenuTask && selectedTaskOrder.has(ctxMenuTask.id)
          )}
          close={() => setAreaContextMenu(null)}
          startRenameTask={startRenameTask}
          openTaskEditor={openTaskEditor}
          toggleTaskCalendarSync={toggleTaskCalendarSync}
          startFocus={handleStartFocus}
          toggleStar={toggleStar}
          setTaskPriorityColor={setTaskPriorityColor}
          setTaskRecurrence={setTaskRecurrence}
          toggleDone={toggleDone}
          duplicateTask={duplicateTask}
          moveTaskToRiver={moveTaskToRiver}
          requestDeleteTask={requestDeleteTask}
          toggleSelectTask={toggleSelectTask}
          mergeSelectedTasksIntoOne={mergeSelectedTasksIntoOne}
          groupSelectedTasks={groupSelectedTasks}
          clearSelection={clearSelection}
          insertDividerAboveTask={insertDividerAboveTask}
          moveTaskToGroup={moveTaskToGroup}
          startAddTask={startAddTask}
          addColumnGroup={addColumnGroup}
          toggleColumnMinimal={toggleColumnMinimal}
          toggleColumnWeekTab={toggleColumnWeekTab}
          toggleColumnPin={toggleColumnPin}
          toggleColumnCollapse={toggleColumnCollapse}
          openColumnDisplayMenu={(colId, x, y) =>
            setColContextMenu({ colId, x, y })
          }
          hasScheduleColumn={hasScheduleColumn}
          startCreateColumn={() => setCreatingCol(true)}
          addScheduleColumn={handleAddScheduleColumn}
          toggleLayoutMode={() =>
            setLayoutMode((m) => (m === "row" ? "canvas" : "row"))
          }
          setAllColumnsCollapsed={setAllColumnsCollapsed}
          tidyCanvasLayout={tidyCanvasLayout}
          fitCanvasToScreen={() => fitCanvasToScreen()}
          resetCanvasView={() => {
            setCanvasZoom(1);
            setCanvasPan({ x: 32, y: 24 });
          }}
        />
      )}

      {/* Column Header Right-Click Context Menu */}
      {colContextMenu && ctxMenuColumn && (
        <ColumnContextMenu
          column={ctxMenuColumn}
          x={colContextMenu.x}
          y={colContextMenu.y}
          globalMinimalMode={globalMinimalMode}
          toggleColumnDisplay={toggleColumnDisplay}
          toggleColumnPin={toggleColumnPin}
          toggleColumnCollapse={toggleColumnCollapse}
          addColumnGroup={addColumnGroup}
          startRename={(col) => {
            setEditingColId(col.id);
            setEditingColTitle(col.title);
          }}
          resetColumnWidth={resetColumnWidth}
          requestDeleteColumn={requestDeleteColumn}
          close={() => setColContextMenu(null)}
        />
      )}

      {/* Hover Large Image Preview (Portaled to top layer so never clipped) */}
      {hoveredImage &&
        createPortal(
          <div
            style={{ left: hoveredImage.x, top: hoveredImage.y }}
            className="pointer-events-none fixed z-[9999] rounded-xl border border-border bg-popover/95 p-2 shadow-popover-soft backdrop-blur-md"
          >
            <img
              src={hoveredImage.src}
              alt="large preview"
              className="max-h-[420px] max-w-[480px] rounded-lg object-contain"
            />
          </div>,
          document.body
        )}

      {/* Confirm Delete Card Modal */}
      <ConfirmDeleteTaskDialog
        task={confirmDeleteTask}
        onCancel={() => setConfirmDeleteTask(null)}
        onConfirm={(task) => deleteTask(task.id)}
      />

      {/* Confirm Delete Column Modal */}
      <ConfirmDeleteColumnDialog
        column={confirmDeleteCol}
        taskCount={confirmDeleteColTaskCount}
        onCancel={() => setConfirmDeleteCol(null)}
        onConfirm={(col) => handleDeleteColumn(col.id)}
      />

      {/* Paper-Fold & Toss-to-Archive Animation Overlay */}
      <CardFoldArchiveOverlay
        flights={foldFlights}
        onFinishFlight={handleFinishFoldFlight}
      />

      {/* Card Time & Detail Editor Modal (Edit or Create) */}
      <TaskEditorDialog
        task={editingTask}
        creatingInColId={creatingTaskColId}
        onClose={closeTaskEditor}
        onSave={handleSaveTaskEdit}
        onCreate={handleCreateTaskFromModal}
      />
      </div>
    </div>
  );
};
