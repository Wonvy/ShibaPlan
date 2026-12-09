import React, { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import {
  ArrowLeft,
  CalendarClock,
  Check,
  ChevronDown,
  ChevronRight,
  Folder,
  FolderPlus,
  History,
  Loader2,
  Maximize2,
  Minimize2,
  Pencil,
  Plus,
  RotateCcw,
  SquarePen,
  Trash2,
  X,
} from "lucide-react";
import { BoardColumn, ColumnGroup, TaskItem } from "../../types";
import { FolderEntry } from "../../lib/storage";
import { InsertPosition, TranslateFn } from "./constants";
import { DropResolveProgress } from "./dropUtils";
import { TaskCard, TaskCardActions } from "./TaskCard";
import { ARCHIVE_CATCH_EVENT } from "./CardFoldArchiveOverlay";

/** Referentially stable column-level callbacks. */
export interface KanbanColumnActions {
  registerColumnRef: (colId: string, el: HTMLDivElement | null) => void;
  beginColumnDrag: (e: React.DragEvent, colId: string) => void;
  endColumnDrag: () => void;
  startMoveColumnOnCanvas: (
    e: React.MouseEvent,
    col: BoardColumn,
    colIndex: number
  ) => void;
  toggleColumnCollapse: (colId: string) => void;
  toggleColumnPin: (colId: string) => void;
  hoverEnter: (colId: string) => void;
  hoverLeave: (colId: string) => void;
  columnDragOver: (e: React.DragEvent<HTMLDivElement>, colId: string) => void;
  columnDragLeave: (e: React.DragEvent<HTMLDivElement>, colId: string) => void;
  columnDrop: (e: React.DragEvent<HTMLDivElement>, colId: string) => void;
  gapDragOver: (e: React.DragEvent<HTMLDivElement>, afterColId: string) => void;
  gapDrop: (e: React.DragEvent<HTMLDivElement>, afterColId: string) => void;
  startResizeFolderHeight: (e: React.MouseEvent, col: BoardColumn) => void;
  resetFolderHeight: (colId: string) => void;
  startResizeColumn: (e: React.MouseEvent, col: BoardColumn) => void;
  resetColumnWidth: (colId: string) => void;
  startResizeColumnGap: (e: React.MouseEvent, col: BoardColumn) => void;
  resetColumnGap: (colId: string) => void;
  openColumnHeaderMenu: (e: React.MouseEvent, colId: string) => void;
  setEditingColTitle: (value: string) => void;
  commitRenameColumn: (colId: string) => void;
  cancelRenameColumn: () => void;
  startAddTask: (colId: string, groupId?: string) => void;
  openAddTaskModal: (colId: string) => void;
  setDraftTaskTitle: (value: string) => void;
  commitAddTask: (colId: string, groupId?: string) => void;
  cancelAddTask: () => void;
  requestDeleteColumn: (col: BoardColumn) => void;
  renameGroup: (colId: string, groupId: string, title: string) => void;
  toggleGroupCollapse: (colId: string, groupId: string) => void;
  deleteGroup: (colId: string, groupId: string) => void;
  dropOnGroup: (e: React.DragEvent, colId: string, groupId: string) => void;
}

export interface KanbanColumnProps {
  col: BoardColumn;
  colIndex: number;
  colTasks: TaskItem[];
  scheduleTodayTasks?: TaskItem[];
  scheduleWeekTasks?: TaskItem[];
  scheduleTab?: "today" | "week";
  onChangeScheduleTab?: (tab: "today" | "week") => void;
  layoutMode: "row" | "canvas";
  isStacked?: boolean;
  stackHeightMode?: "equal" | "auto";
  hideGapHandle?: boolean;
  stickyLeft: number | null;
  canvasX: number | null;
  canvasY: number | null;
  colWidth: number;
  folderHeight: number | undefined;
  isDropTarget: boolean;
  isOsFileDragOver?: boolean;
  dropProgress?: DropResolveProgress;
  resolvingTaskMap?: Record<string, { label: string; percent: number }>;
  isDraggingColumn: boolean;
  insertSide: "left" | "right" | null;
  isNextColInsertLeft: boolean;
  isResizingWidth: boolean;
  isResizingFolder: boolean;
  isEditingTitle: boolean;
  editingTitle: string;
  isAddingTask: boolean;
  addingTaskGroupId: string | null;
  draftTaskTitle: string;
  globalMinimalMode: boolean;
  selectedTaskOrder: Map<string, number>;
  multiSelectActive: boolean;
  editingGroupId: string | null;
  onFinishEditingGroup: () => void;
  activeColumnGap: number;
  isResizingGap: boolean;
  activeTaskId: string | null;
  renamingTaskId: string | null;
  dragTaskId: string | null;
  dragOverSlot: { taskId: string; position: InsertPosition } | null;
  collapsedCards: Record<string, boolean>;
  expandedFolders: Record<string, boolean>;
  folderFiles: Record<string, FolderEntry[]>;
  loadingFolders: Record<string, boolean>;
  locale: string;
  t: TranslateFn;
  cardActions: TaskCardActions;
  actions: KanbanColumnActions;
}

const ColumnGapHandle: React.FC<{
  col: BoardColumn;
  activeColumnGap: number;
  isResizingGap: boolean;
  isDropInsertHere: boolean;
  actions: KanbanColumnActions;
}> = ({ col, activeColumnGap, isResizingGap, isDropInsertHere, actions }) => (
  <div
    onMouseDown={(e) => actions.startResizeColumnGap(e, col)}
    onDoubleClick={() => actions.resetColumnGap(col.id)}
    onDragOver={(e) => actions.gapDragOver(e, col.id)}
    onDrop={(e) => actions.gapDrop(e, col.id)}
    style={{ width: Math.max(activeColumnGap, isDropInsertHere ? 14 : 0) }}
    className="group/gap relative flex shrink-0 cursor-col-resize items-center justify-center transition-[width] duration-100"
    title="左右拖动调整此列间距，双击恢复默认"
  >
    {isDropInsertHere ? (
      <div className="pointer-events-none my-2 h-[calc(100%-16px)] w-0.5 rounded-full bg-primary/90" />
    ) : (
      <div
        className={`h-12 w-0.5 rounded-full transition ${
          isResizingGap
            ? "h-24 bg-shiba-400"
            : "bg-transparent group-hover/gap:bg-shiba-400/60"
        }`}
      />
    )}
    {isResizingGap && (
      <span className="pointer-events-none absolute top-2 rounded bg-[#1c1c21] px-1 py-0.5 font-mono text-xs text-shiba-400 shadow">
        {activeColumnGap}
      </span>
    )}
  </div>
);

const GroupDividerHeader: React.FC<{
  colId: string;
  group: ColumnGroup;
  taskCount: number;
  autoEdit: boolean;
  onFinishAutoEdit: () => void;
  actions: KanbanColumnActions;
  t: TranslateFn;
}> = ({
  colId,
  group,
  taskCount,
  autoEdit,
  onFinishAutoEdit,
  actions,
  t,
}) => {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(group.title);
  const [isDragOver, setIsDragOver] = useState(false);

  const isEditing = editing || autoEdit;

  const commit = () => {
    setEditing(false);
    onFinishAutoEdit();
    actions.renameGroup(colId, group.id, draft.trim());
  };

  const cancel = () => {
    setEditing(false);
    setDraft(group.title);
    onFinishAutoEdit();
  };

  return (
    <div
      data-kanban-group-divider="true"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes("application/x-shibaplan-column")) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        if (!isDragOver) setIsDragOver(true);
      }}
      onDragLeave={() => {
        if (isDragOver) setIsDragOver(false);
      }}
      onDrop={(e) => {
        if (e.dataTransfer.types.includes("application/x-shibaplan-column")) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        setIsDragOver(false);
        actions.dropOnGroup(e, colId, group.id);
      }}
      className={`group/divider relative my-1.5 flex items-center gap-1.5 rounded px-0.5 py-0.5 select-none transition-colors ${
        isDragOver ? "bg-primary/15 ring-1 ring-primary/50" : ""
      }`}
    >
      {isEditing ? (
        <input
          autoFocus
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onMouseDown={(e) => e.stopPropagation()}
          onClick={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key === "Enter") {
              e.preventDefault();
              commit();
            } else if (e.key === "Escape") {
              e.preventDefault();
              cancel();
            }
          }}
          placeholder={t("kanban.groupPlaceholder")}
          className="w-36 shrink-0 rounded border border-primary/60 bg-background px-1.5 py-0.5 text-[11px] text-foreground placeholder:text-muted-foreground/60 focus:outline-none"
        />
      ) : group.title ? (
        <button
          type="button"
          onClick={() => actions.toggleGroupCollapse(colId, group.id)}
          onDoubleClick={(e) => {
            e.stopPropagation();
            setDraft(group.title);
            setEditing(true);
          }}
          title="点击折叠/展开，双击重命名"
          className="flex max-w-[160px] shrink-0 items-center gap-1 rounded py-0.5 pl-0.5 pr-1 text-[11px] font-medium text-muted-foreground transition-colors hover:bg-accent/70 hover:text-foreground"
        >
          {group.collapsed ? (
            <ChevronRight className="h-3 w-3 shrink-0 opacity-75" />
          ) : (
            <ChevronDown className="h-3 w-3 shrink-0 opacity-75" />
          )}
          <span className="truncate">{group.title}</span>
          <span className="font-mono text-[10px] opacity-60">{taskCount}</span>
        </button>
      ) : null}

      <div
        className={`h-px flex-1 transition-colors ${
          isDragOver ? "bg-primary" : "bg-border/90"
        }`}
      />

      {/* Hover controls */}
      {!isEditing && (
        <div className="absolute right-0.5 top-1/2 flex -translate-y-1/2 items-center gap-0.5 rounded bg-surface/95 px-0.5 opacity-0 shadow-sm transition-opacity group-hover/divider:opacity-100">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setDraft(group.title);
              setEditing(true);
            }}
            className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            title="重命名分组"
          >
            <Pencil className="h-2.5 w-2.5" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              actions.startAddTask(colId, group.id);
            }}
            className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
            title="在此分组添加卡片"
          >
            <Plus className="h-2.5 w-2.5" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              actions.deleteGroup(colId, group.id);
            }}
            className="rounded p-0.5 text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
            title="移除分割线（保留卡片）"
          >
            <X className="h-2.5 w-2.5" />
          </button>
        </div>
      )}
    </div>
  );
};

const KanbanColumnImpl: React.FC<KanbanColumnProps> = ({
  col,
  colIndex,
  colTasks,
  scheduleTodayTasks,
  scheduleWeekTasks,
  scheduleTab = "today",
  onChangeScheduleTab,
  layoutMode,
  isStacked = false,
  stackHeightMode = "equal",
  hideGapHandle = false,
  stickyLeft,
  canvasX,
  canvasY,
  colWidth,
  folderHeight,
  isDropTarget,
  isOsFileDragOver = false,
  dropProgress,
  resolvingTaskMap,
  isDraggingColumn,
  insertSide,
  isNextColInsertLeft,
  isResizingWidth,
  isResizingFolder,
  isEditingTitle,
  editingTitle,
  isAddingTask,
  addingTaskGroupId,
  draftTaskTitle,
  globalMinimalMode,
  selectedTaskOrder,
  multiSelectActive,
  editingGroupId,
  onFinishEditingGroup,
  activeColumnGap,
  isResizingGap,
  activeTaskId,
  renamingTaskId,
  dragTaskId,
  dragOverSlot,
  collapsedCards,
  expandedFolders,
  folderFiles,
  loadingFolders,
  locale,
  t,
  cardActions,
  actions,
}) => {
  const isScheduleColumn = col.kind === "schedule";
  const showWeekTab = col.display?.showWeekTab ?? true;
  const activeScheduleTab = showWeekTab ? scheduleTab : "today";
  const [showArchive, setShowArchive] = useState(false);
  const [archiveCatchTick, setArchiveCatchTick] = useState(0);
  const [archiveCatching, setArchiveCatching] = useState(false);
  const catchTimerRef = useRef<number | null>(null);
  const [archiveHoverPos, setArchiveHoverPos] = useState<{
    left: number;
    bottom: number;
  } | null>(null);

  useEffect(() => {
    const onCatch = (e: Event) => {
      const detail = (e as CustomEvent<{ colId?: string }>).detail;
      if (detail?.colId !== col.id) return;
      setArchiveCatchTick((n) => n + 1);
      setArchiveCatching(true);
      if (catchTimerRef.current !== null) {
        window.clearTimeout(catchTimerRef.current);
      }
      catchTimerRef.current = window.setTimeout(() => {
        catchTimerRef.current = null;
        setArchiveCatching(false);
      }, 680);
    };
    window.addEventListener(ARCHIVE_CATCH_EVENT, onCatch);
    return () => {
      window.removeEventListener(ARCHIVE_CATCH_EVENT, onCatch);
      if (catchTimerRef.current !== null) {
        window.clearTimeout(catchTimerRef.current);
      }
    };
  }, [col.id]);

  const effectiveTasks = isScheduleColumn
    ? activeScheduleTab === "week"
      ? scheduleWeekTasks ?? []
      : scheduleTodayTasks ?? []
    : colTasks;

  const activeTasks = effectiveTasks.filter((tItem) => tItem.status !== "done");
  const archivedTasks = effectiveTasks
    .filter((tItem) => tItem.status === "done")
    .sort((a, b) =>
      (b.completedAt ?? b.createdAt).localeCompare(a.completedAt ?? a.createdAt)
    );

  const todayActiveCount = (scheduleTodayTasks ?? []).filter(
    (tItem) => tItem.status !== "done"
  ).length;
  const weekActiveCount = (scheduleWeekTasks ?? []).filter(
    (tItem) => tItem.status !== "done"
  ).length;

  const pendingCount = activeTasks.length;
  const colDoneCount = archivedTasks.length;
  const estMinutes = activeTasks.reduce(
    (sum, item) => sum + item.estimatedMinutes,
    0
  );

  const canvasPos =
    canvasX !== null && canvasY !== null ? { x: canvasX, y: canvasY } : null;

  const showLeftEdgeInsert = !isStacked && colIndex === 0 && insertSide === "left";
  const showStackedTopInsert = isStacked && insertSide === "left";
  const showStackedBottomInsert = isStacked && insertSide === "right";
  const showGapInsertAfter = !isStacked && (insertSide === "right" || isNextColInsertLeft);

  const setRef = (el: HTMLDivElement | null) =>
    actions.registerColumnRef(col.id, el);

  const gapHandle =
    layoutMode === "row" && !hideGapHandle ? (
      <ColumnGapHandle
        col={col}
        activeColumnGap={activeColumnGap}
        isResizingGap={isResizingGap}
        isDropInsertHere={showGapInsertAfter}
        actions={actions}
      />
    ) : null;

  /* Folder-Style Collapsed Column View */
  if (col.collapsed) {
    const progress =
      effectiveTasks.length === 0
        ? 0
        : Math.round((colDoneCount / effectiveTasks.length) * 100);

    return (
      <>
        <div
          data-board-column="true"
          draggable={layoutMode === "row"}
          onDragStart={(e) => {
            if (layoutMode !== "row") return;
            actions.beginColumnDrag(e, col.id);
          }}
          onDragEnd={actions.endColumnDrag}
          ref={setRef}
          style={{
            ...(canvasPos
              ? {
                  position: "absolute" as const,
                  left: canvasPos.x,
                  top: canvasPos.y,
                  width: 224,
                }
              : stickyLeft !== null
              ? {
                  position: "sticky" as const,
                  left: stickyLeft,
                  zIndex: 25,
                }
              : {}),
            ...(folderHeight ? { height: folderHeight } : {}),
          }}
          onMouseDown={(e) => actions.startMoveColumnOnCanvas(e, col, colIndex)}
          onDoubleClick={(e) => {
            if ((e.target as HTMLElement).closest("[data-folder-resize]")) {
              return;
            }
            actions.toggleColumnCollapse(col.id);
          }}
          onContextMenu={(e) => actions.openColumnHeaderMenu(e, col.id)}
          onMouseEnter={() => actions.hoverEnter(col.id)}
          onMouseLeave={() => actions.hoverLeave(col.id)}
          onDragOver={(e) => actions.columnDragOver(e, col.id)}
          onDragLeave={(e) => actions.columnDragLeave(e, col.id)}
          onDrop={(e) => actions.columnDrop(e, col.id)}
          className={`group/folder relative flex w-56 shrink-0 flex-col justify-between gap-2.5 rounded-lg border p-3 transition-all duration-150 ${
            folderHeight ? "" : "h-fit"
          } ${isDraggingColumn ? "opacity-40 scale-[0.98]" : ""} ${
            layoutMode === "canvas"
              ? "cursor-move"
              : "cursor-grab active:cursor-grabbing"
          } ${
            isDropTarget
              ? "border-primary/60 bg-primary/[0.08] shadow-card-hover"
              : "border-border bg-card shadow-card-rest hover:border-foreground/15 hover:bg-surface-elevated"
          }`}
        >
          {showLeftEdgeInsert && (
            <div className="pointer-events-none absolute bottom-2 left-0 top-2 z-30 w-0.5 rounded-full bg-primary/90" />
          )}
          {showStackedTopInsert && (
            <div className="pointer-events-none absolute inset-x-2 top-0 z-30 h-0.5 rounded-full bg-primary/90" />
          )}
          {showStackedBottomInsert && (
            <div className="pointer-events-none absolute inset-x-2 bottom-0 z-30 h-0.5 rounded-full bg-primary/90" />
          )}
          <div className="flex items-center justify-between gap-2">
            <div className="flex min-w-0 items-center gap-2">
              <Folder className="h-4 w-4 shrink-0" style={{ color: col.color }} />
              <span className="truncate text-xs font-medium text-foreground">
                {col.title}
              </span>
            </div>

            <button
              type="button"
              onClick={() => actions.toggleColumnCollapse(col.id)}
              className="rounded-md p-1 text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              title="展开看板列"
            >
              <Maximize2 className="h-3.5 w-3.5" />
            </button>
          </div>

          <div className="space-y-2.5">
            {isDropTarget && isOsFileDragOver && (
              <div className="flex items-center gap-1.5 rounded-md border border-dashed border-primary/70 bg-primary/10 px-2 py-1 text-[11px] font-medium text-primary">
                <FolderPlus className="h-3.5 w-3.5 shrink-0" />
                <span className="truncate">松手添加文件夹 / 文件</span>
              </div>
            )}
            {dropProgress && (
              <div className="rounded-md border border-primary/35 bg-primary/[0.07] px-2 py-1.5">
                <div className="flex items-center justify-between gap-1.5 text-[11px]">
                  <span className="flex min-w-0 items-center gap-1.5 font-medium text-primary">
                    {dropProgress.stage === "done" ? (
                      <Check className="h-3 w-3 shrink-0" />
                    ) : (
                      <Loader2 className="h-3 w-3 shrink-0 animate-spin" />
                    )}
                    <span className="truncate">
                      {dropProgress.stage === "done"
                        ? `已导入 ${dropProgress.total} 项`
                        : `解析中 ${dropProgress.completed}/${dropProgress.total}`}
                    </span>
                  </span>
                  <span className="shrink-0 font-mono text-[10px] tabular-nums text-primary/80">
                    {dropProgress.percent}%
                  </span>
                </div>
                <div className="mt-1 h-1 w-full overflow-hidden rounded-full bg-primary/15">
                  <div
                    className="h-full rounded-full bg-primary transition-all duration-200"
                    style={{ width: `${dropProgress.percent}%` }}
                  />
                </div>
              </div>
            )}
            <div className="flex items-end justify-between gap-2">
              <div className="flex items-baseline gap-3">
                <div>
                  <div className="font-mono text-2xl font-semibold leading-none tabular-nums tracking-tight text-foreground">
                    {pendingCount}
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">待办</div>
                </div>

                <div className="h-6 w-px bg-border" />

                <div>
                  <div className="font-mono text-lg font-medium leading-none tabular-nums text-muted-foreground">
                    {colDoneCount}
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">完成</div>
                </div>
              </div>

              {estMinutes > 0 && (
                <div className="text-right">
                  <div className="font-mono text-sm font-medium leading-none tabular-nums text-foreground/85">
                    {(estMinutes / 60).toFixed(1)}h
                  </div>
                  <div className="mt-1 text-xs text-muted-foreground">预估</div>
                </div>
              )}
            </div>

            <div className="h-1 w-full overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full transition-all"
                style={{
                  width: `${progress}%`,
                  backgroundColor: col.color,
                }}
              />
            </div>
          </div>

          {/* Bottom Drag Resize Handle for Collapsed Folder Height */}
          <div
            data-folder-resize="true"
            onMouseDown={(e) => actions.startResizeFolderHeight(e, col)}
            onDoubleClick={(e) => {
              e.stopPropagation();
              actions.resetFolderHeight(col.id);
            }}
            className="group/fresize absolute bottom-0 left-3 right-3 z-20 flex h-2.5 cursor-row-resize items-center justify-center"
            title="上下拖动调整高度，双击恢复默认"
          >
            <div
              className={`h-0.5 rounded-full transition ${
                isResizingFolder
                  ? "w-16 bg-shiba-400"
                  : "w-8 bg-transparent group-hover/fresize:bg-shiba-400/70"
              }`}
            />
          </div>
        </div>
        {gapHandle}
      </>
    );
  }

  const showNotes = col.display?.showNotes ?? true;
  const showImage = col.display?.showImage ?? true;
  const showEffort = col.display?.showEffort ?? true;
  const showDate = col.display?.showDate ?? true;
  const minimalMode = col.display?.minimal ?? globalMinimalMode;

  const groups = col.groups ?? [];
  const validGroupIds = new Set(groups.map((g) => g.id));
  const ungroupedTasks =
    groups.length > 0
      ? activeTasks.filter(
          (item) => !item.groupId || !validGroupIds.has(item.groupId)
        )
      : activeTasks;

  const formatArchiveTime = (iso?: string) => {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const m = String(d.getMonth() + 1).padStart(2, "0");
    const day = String(d.getDate()).padStart(2, "0");
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return `${m}/${day} ${hh}:${mm}`;
  };

  const renderTaskCard = (task: TaskItem) => {
    const isBeingDragged = dragTaskId === task.id;
    const insertPosition =
      !isBeingDragged && dragOverSlot?.taskId === task.id
        ? dragOverSlot.position
        : null;
    return (
      <TaskCard
        key={task.id}
        task={task}
        colId={col.id}
        showNotes={showNotes}
        showImage={showImage}
        showEffort={showEffort}
        showDate={showDate}
        hideTodayDateLabel={isScheduleColumn && activeScheduleTab === "today"}
        minimalMode={minimalMode}
        isSelected={selectedTaskOrder.has(task.id)}
        selectionOrder={selectedTaskOrder.get(task.id) ?? null}
        multiSelectActive={multiSelectActive}
        isFocusing={activeTaskId === task.id}
        isRenaming={renamingTaskId === task.id}
        isBeingDragged={isBeingDragged}
        insertPosition={insertPosition}
        isCollapsed={Boolean(collapsedCards[task.id])}
        expandedFolders={expandedFolders}
        folderFiles={folderFiles}
        loadingFolders={loadingFolders}
        resolvingStatus={resolvingTaskMap?.[task.id]}
        locale={locale}
        t={t}
        actions={cardActions}
      />
    );
  };

  return (
    <>
      <div
        data-board-column="true"
        ref={setRef}
        style={
          canvasPos
            ? {
                position: "absolute",
                left: canvasPos.x,
                top: canvasPos.y,
                width: colWidth,
                maxHeight: 540,
              }
            : {
                width:
                  typeof window !== "undefined" && window.innerWidth < 640
                    ? undefined
                    : colWidth,
                ...(stickyLeft !== null
                  ? {
                      position: "sticky" as const,
                      left: stickyLeft,
                      zIndex: 25,
                    }
                  : {}),
              }
        }
        onMouseEnter={() => actions.hoverEnter(col.id)}
        onMouseLeave={() => actions.hoverLeave(col.id)}
        onDragOver={(e) => actions.columnDragOver(e, col.id)}
        onDragLeave={(e) => actions.columnDragLeave(e, col.id)}
        onDrop={(e) => actions.columnDrop(e, col.id)}
        className={`group/boardcol relative flex w-[84vw] sm:w-auto flex-col overflow-hidden rounded-lg border p-2.5 transition-all duration-150 ${
          isStacked
            ? stackHeightMode === "auto"
              ? "min-h-[104px] shrink"
              : "flex-1 min-h-0"
            : "shrink-0 snap-center"
        } ${
          isDraggingColumn ? "opacity-40 scale-[0.98]" : ""
        } ${
          stickyLeft !== null
            ? "shadow-[6px_0_16px_-6px_rgba(0,0,0,0.16)] ring-1 ring-primary/20"
            : ""
        } ${
          isDropTarget
            ? "border-primary/55 bg-surface-elevated shadow-card-hover"
            : layoutMode === "canvas"
            ? "border-border bg-surface shadow-popover-soft"
            : "border-border/80 bg-surface shadow-col-rest"
        }`}
      >
        {showLeftEdgeInsert && (
          <div className="pointer-events-none absolute bottom-2 left-0 top-2 z-30 w-0.5 rounded-full bg-primary/90" />
        )}
        {showStackedTopInsert && (
          <div className="pointer-events-none absolute inset-x-2 top-0 z-30 h-0.5 rounded-full bg-primary/90" />
        )}
        {showStackedBottomInsert && (
          <div className="pointer-events-none absolute inset-x-2 bottom-0 z-30 h-0.5 rounded-full bg-primary/90" />
        )}
        {/* Right-edge Drag Resize Handle */}
        <div
          onMouseDown={(e) => actions.startResizeColumn(e, col)}
          onDoubleClick={() => actions.resetColumnWidth(col.id)}
          className="group/resize absolute bottom-3 right-0 top-3 z-20 hidden w-2 cursor-col-resize items-center justify-center sm:flex"
          title="左右拖动调整列宽，双击恢复默认"
        >
          <div
            className={`h-10 w-0.5 rounded-full transition ${
              isResizingWidth
                ? "bg-primary h-20"
                : "bg-transparent group-hover/resize:bg-primary/70"
            }`}
          />
        </div>
        {/* Column Header (Drag to reorder in Row mode / reposition in Canvas mode; Double-click to fold) */}
        <div
          draggable={layoutMode === "row" && !isEditingTitle}
          onDragStart={(e) => {
            if (layoutMode !== "row") return;
            e.stopPropagation();
            actions.beginColumnDrag(e, col.id);
          }}
          onDragEnd={actions.endColumnDrag}
          onMouseDown={(e) => actions.startMoveColumnOnCanvas(e, col, colIndex)}
          onDoubleClick={(e) => {
            if ((e.target as HTMLElement).closest("button, input")) {
              return;
            }
            actions.toggleColumnCollapse(col.id);
          }}
          onContextMenu={(e) => actions.openColumnHeaderMenu(e, col.id)}
          className={`group/col mb-2 flex items-center justify-between gap-2 px-1 py-0.5 select-none ${
            layoutMode === "canvas"
              ? "cursor-move"
              : "cursor-grab active:cursor-grabbing"
          }`}
        >
          <div className="flex items-center gap-1.5 min-w-0 flex-1">
            {isScheduleColumn ? (
              <>
                <CalendarClock
                  className="h-3.5 w-3.5 shrink-0"
                  style={{ color: col.color }}
                />
                {showWeekTab ? (
                  <div
                    className="grid min-w-0 flex-1 grid-cols-2 gap-1"
                    title="双击空白处折叠，右键可隐藏本周任务或设置显示项"
                  >
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onChangeScheduleTab?.("today");
                      }}
                      onDragOver={(e) => {
                        if (
                          !e.dataTransfer.types.includes(
                            "application/x-shibaplan-column"
                          )
                        ) {
                          onChangeScheduleTab?.("today");
                        }
                      }}
                      className={`flex min-w-0 items-center justify-center gap-1 rounded px-1.5 py-0.5 text-[12.5px] tracking-[-0.01em] transition-colors ${
                        activeScheduleTab === "today"
                          ? "bg-accent font-medium text-foreground"
                          : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                      }`}
                    >
                      <span className="truncate">{t("kanban.scheduleToday")}</span>
                      <span className="shrink-0 font-mono text-[10px] opacity-65">
                        {todayActiveCount}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        onChangeScheduleTab?.("week");
                      }}
                      onDragOver={(e) => {
                        if (
                          !e.dataTransfer.types.includes(
                            "application/x-shibaplan-column"
                          )
                        ) {
                          onChangeScheduleTab?.("week");
                        }
                      }}
                      className={`flex min-w-0 items-center justify-center gap-1 rounded px-1.5 py-0.5 text-[12.5px] tracking-[-0.01em] transition-colors ${
                        activeScheduleTab === "week"
                          ? "bg-accent font-medium text-foreground"
                          : "text-muted-foreground hover:bg-accent/50 hover:text-foreground"
                      }`}
                    >
                      <span className="truncate">{t("kanban.scheduleWeek")}</span>
                      <span className="shrink-0 font-mono text-[10px] opacity-65">
                        {weekActiveCount}
                      </span>
                    </button>
                  </div>
                ) : (
                  <span
                    className="flex items-center gap-1.5 truncate text-[12.5px] font-medium tracking-[-0.01em] text-foreground select-none"
                    title="双击折叠，右键可显示本周任务或设置显示项"
                  >
                    <span>{t("kanban.scheduleToday")}</span>
                    <span className="font-mono text-[10px] text-muted-foreground">
                      {todayActiveCount}
                    </span>
                  </span>
                )}
              </>
            ) : (
              <>
                <span
                  className="h-2 w-2 shrink-0 rounded-full"
                  style={{ backgroundColor: col.color }}
                />
                {isEditingTitle ? (
                  <input
                    autoFocus
                    value={editingTitle}
                    onChange={(e) => actions.setEditingColTitle(e.target.value)}
                    onBlur={() => actions.commitRenameColumn(col.id)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter") actions.commitRenameColumn(col.id);
                      if (e.key === "Escape") actions.cancelRenameColumn();
                    }}
                    className="w-full rounded border border-primary/50 bg-background px-1.5 py-0.5 text-xs font-medium text-foreground focus:outline-none"
                  />
                ) : (
                  <span
                    className="truncate text-[12.5px] font-medium tracking-[-0.01em] text-foreground select-none"
                    title="双击折叠，右键重命名或设置显示项"
                  >
                    {col.title}
                  </span>
                )}
              </>
            )}
          </div>

          <div className="flex items-center gap-0.5">
            <button
              type="button"
              onClick={() => actions.toggleColumnCollapse(col.id)}
              className="rounded-md p-1 text-muted-foreground opacity-0 transition group-hover/boardcol:opacity-100 hover:bg-accent hover:text-foreground"
              title="折叠为文件夹"
            >
              <Minimize2 className="h-3.5 w-3.5" />
            </button>
            <button
              onClick={(e) => {
                if (e.ctrlKey || e.metaKey) {
                  actions.startAddTask(col.id);
                } else {
                  actions.openAddTaskModal(col.id);
                }
              }}
              className="rounded-md p-1 text-muted-foreground transition hover:bg-accent hover:text-foreground"
              title="新建卡片（按住 Ctrl 点击可快速行内新增）"
            >
              <SquarePen className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {/* OS Folder / File Drag-Over Feedback Banner */}
        {isDropTarget && isOsFileDragOver && (
          <div className="pointer-events-none mb-2 flex items-center gap-2 rounded-md border border-dashed border-primary/70 bg-primary/10 px-2.5 py-2 text-[11.5px] font-medium text-primary shadow-sm">
            <FolderPlus className="h-4 w-4 shrink-0" />
            <span className="truncate">松手立即添加文件夹 / 文件到此列</span>
          </div>
        )}

        {/* OS Folder / File Drop Resolution Progress Bar */}
        {dropProgress && (
          <div className="mb-2 rounded-md border border-primary/35 bg-primary/[0.07] px-2.5 py-1.5">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="flex min-w-0 items-center gap-1.5 font-medium text-primary">
                {dropProgress.stage === "done" ? (
                  <Check className="h-3.5 w-3.5 shrink-0" />
                ) : (
                  <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                )}
                <span className="truncate">
                  {dropProgress.stage === "done"
                    ? `已添加 ${dropProgress.total} 个项目`
                    : dropProgress.currentName
                    ? `正在解析 (${dropProgress.completed}/${dropProgress.total}) · ${dropProgress.currentName}`
                    : `正在解析文件夹 (${dropProgress.completed}/${dropProgress.total})…`}
                </span>
              </span>
              <span className="shrink-0 font-mono text-[10px] tabular-nums text-primary/85">
                {dropProgress.percent}%
              </span>
            </div>
            <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-primary/15">
              <div
                className="h-full rounded-full bg-primary transition-all duration-200"
                style={{ width: `${dropProgress.percent}%` }}
              />
            </div>
          </div>
        )}

        {/* Inline Add Task (Column top when not targeting a specific group) */}
        {isAddingTask && !addingTaskGroupId && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              actions.commitAddTask(col.id);
            }}
            className="mb-2 rounded-md border border-primary/50 bg-card p-2 shadow-card-rest"
          >
            <input
              autoFocus
              type="text"
              value={draftTaskTitle}
              onChange={(e) => actions.setDraftTaskTitle(e.target.value)}
              onBlur={() => actions.commitAddTask(col.id)}
              onKeyDown={(e) => {
                if (e.key === "Escape") {
                  actions.cancelAddTask();
                }
              }}
              placeholder="输入任务标题，回车确认..."
              className="w-full bg-transparent text-xs text-foreground placeholder:text-muted-foreground/65 focus:outline-none"
            />
          </form>
        )}

        {/* Cards OR Archived List */}
        {showArchive ? (
          <div className="flex flex-1 flex-col overflow-hidden pb-8">
            <div className="mb-1.5 flex items-center justify-between gap-2 rounded-md border border-border/60 bg-background/60 px-2 py-1">
              <div className="flex items-center gap-1.5 text-[11.5px] font-medium text-foreground">
                <History className="h-3.5 w-3.5 text-muted-foreground" />
                <span>已归档</span>
                <span className="font-mono text-[10px] text-muted-foreground">
                  {archivedTasks.length}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setShowArchive(false)}
                className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <ArrowLeft className="h-3 w-3" />
                <span>返回</span>
              </button>
            </div>

            <div
              data-column-scroll="true"
              className="flex-1 space-y-1.5 overflow-y-auto overscroll-contain pr-0.5"
            >
              {archivedTasks.length === 0 ? (
                <div className="flex h-20 items-center justify-center rounded-md border border-dashed border-border/60 text-xs text-muted-foreground/60">
                  暂无已归档任务
                </div>
              ) : (
                archivedTasks.map((task) => {
                  const firstLine =
                    task.title.split(/\r?\n/)[0]?.trim() || task.title;
                  const timeText = formatArchiveTime(
                    task.completedAt ?? task.createdAt
                  );
                  return (
                    <div
                      key={task.id}
                      className="group/arch flex items-start justify-between gap-1.5 rounded-md border border-border/55 bg-card/70 px-2 py-1.5 transition-colors hover:border-border hover:bg-card"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="line-clamp-2 break-words text-[12.5px] leading-snug text-muted-foreground line-through">
                          {firstLine}
                        </p>
                        {timeText && (
                          <span className="mt-0.5 block font-mono text-[10px] text-muted-foreground/60">
                            {timeText}
                          </span>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            cardActions.toggleDone(task);
                          }}
                          className="rounded p-1 text-primary/80 transition-colors hover:bg-primary/15 hover:text-primary"
                          title="放回看板"
                        >
                          <RotateCcw className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            cardActions.requestDelete(task);
                          }}
                          className="rounded p-1 text-muted-foreground/60 opacity-0 transition hover:bg-destructive/15 hover:text-destructive group-hover/arch:opacity-100"
                          title={t("common.delete")}
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        ) : (
          <div
            data-column-scroll="true"
            onDoubleClick={(e) => {
              if (
                (e.target as HTMLElement).closest(
                  "[data-kanban-card], [data-kanban-group-divider]"
                )
              ) {
                return;
              }
              actions.startAddTask(col.id);
            }}
            onContextMenu={(e) => {
              if ((e.target as HTMLElement).closest("[data-kanban-card]")) {
                return;
              }
              cardActions.openAreaContextMenu(e, {
                kind: "column",
                colId: col.id,
              });
            }}
            className={`flex-1 ${
              minimalMode ? "space-y-1" : "space-y-1.5"
            } overflow-y-auto overscroll-contain pb-8 pr-0.5`}
          >
            {isScheduleColumn ? (
              activeTasks.length === 0 ? (
                <div className="flex h-20 items-center justify-center rounded-md border border-dashed border-border/70 px-3 text-center text-xs text-muted-foreground/60">
                  {activeScheduleTab === "week"
                    ? "本周暂无日程，可在「时间」添加或拖入卡片"
                    : "今日暂无日程，可在「时间」添加或拖入卡片"}
                </div>
              ) : (
                activeTasks.map(renderTaskCard)
              )
            ) : activeTasks.length === 0 && groups.length === 0 ? (
              <div className="flex h-20 items-center justify-center rounded-md border border-dashed border-border/70 text-xs text-muted-foreground/60">
                拖入卡片或点 + 新增
              </div>
            ) : (
              <>
                {ungroupedTasks.map(renderTaskCard)}

                {groups.map((group) => {
                  const groupTasks = activeTasks.filter(
                    (item) => item.groupId === group.id
                  );
                  const isAddingInThisGroup =
                    isAddingTask && addingTaskGroupId === group.id;
                  return (
                    <div
                      key={group.id}
                      className={minimalMode ? "space-y-1" : "space-y-1.5"}
                    >
                      <GroupDividerHeader
                        colId={col.id}
                        group={group}
                        taskCount={groupTasks.length}
                        autoEdit={editingGroupId === group.id}
                        onFinishAutoEdit={onFinishEditingGroup}
                        actions={actions}
                        t={t}
                      />

                      {isAddingInThisGroup && (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            actions.commitAddTask(col.id, group.id);
                          }}
                          className="rounded-md border border-primary/50 bg-card p-2 shadow-card-rest"
                        >
                          <input
                            autoFocus
                            type="text"
                            value={draftTaskTitle}
                            onChange={(e) =>
                              actions.setDraftTaskTitle(e.target.value)
                            }
                            onBlur={() => actions.commitAddTask(col.id, group.id)}
                            onKeyDown={(e) => {
                              if (e.key === "Escape") {
                                actions.cancelAddTask();
                              }
                            }}
                            placeholder="输入任务标题，回车确认..."
                            className="w-full bg-transparent text-xs text-foreground placeholder:text-muted-foreground/65 focus:outline-none"
                          />
                        </form>
                      )}

                      {!group.collapsed &&
                        (groupTasks.length > 0 ? (
                          groupTasks.map(renderTaskCard)
                        ) : (
                          <div
                            onDragOver={(e) => {
                              if (
                                e.dataTransfer.types.includes(
                                  "application/x-shibaplan-column"
                                )
                              ) {
                                return;
                              }
                              e.preventDefault();
                              e.stopPropagation();
                            }}
                            onDrop={(e) => {
                              if (
                                e.dataTransfer.types.includes(
                                  "application/x-shibaplan-column"
                                )
                              ) {
                                return;
                              }
                              e.preventDefault();
                              e.stopPropagation();
                              actions.dropOnGroup(e, col.id, group.id);
                            }}
                            className="flex h-9 items-center justify-center rounded-md border border-dashed border-border/50 text-[11px] text-muted-foreground/55 transition-colors hover:border-primary/40"
                          >
                            拖入卡片到此分组
                          </div>
                        ))}
                    </div>
                  );
                })}
              </>
            )}
          </div>
        )}

        {/* Bottom-Right Archive Icon Trigger */}
        <button
          type="button"
          data-archive-trigger-col={col.id}
          onClick={(e) => {
            e.stopPropagation();
            setArchiveHoverPos(null);
            setShowArchive((v) => !v);
          }}
          onMouseEnter={(e) => {
            if (showArchive) return;
            const rect = e.currentTarget.getBoundingClientRect();
            const popW = 240;
            setArchiveHoverPos({
              left: Math.max(
                10,
                Math.min(rect.right - popW, window.innerWidth - popW - 10)
              ),
              bottom: window.innerHeight - rect.top + 8,
            });
          }}
          onMouseLeave={() => setArchiveHoverPos(null)}
          className={`absolute bottom-1.5 right-1.5 z-20 flex items-center gap-1 rounded-md px-1.5 py-1 text-[11px] transition-all duration-150 ${
            archiveCatching
              ? "bg-primary/20 text-primary opacity-100 ring-1 ring-primary/45 shadow-sm"
              : showArchive
              ? "bg-accent/85 text-foreground opacity-100"
              : "bg-transparent text-muted-foreground/45 opacity-0 group-hover/boardcol:opacity-100 hover:bg-accent/55 hover:text-muted-foreground"
          }`}
          title={showArchive ? "返回看板任务" : "查看已归档任务"}
        >
          {archiveCatching && (
            <span
              key={`ring-${archiveCatchTick}`}
              className="archive-catch-ring pointer-events-none absolute inset-0 rounded-md border border-primary/70"
            />
          )}
          <span
            key={archiveCatching ? `bounce-${archiveCatchTick}` : "idle"}
            className={`relative z-10 flex items-center gap-1 ${
              archiveCatching ? "archive-catch-bounce" : ""
            }`}
          >
            <History className="h-3.5 w-3.5" />
            {archivedTasks.length > 0 && (
              <span className="font-mono text-[10px] leading-none">
                {archivedTasks.length}
              </span>
            )}
          </span>
        </button>

        {/* Hover Preview of Recently Archived Tasks */}
        {!showArchive &&
          archiveHoverPos &&
          typeof document !== "undefined" &&
          createPortal(
            <div
              style={{
                left: archiveHoverPos.left,
                bottom: archiveHoverPos.bottom,
              }}
              className="pointer-events-none fixed z-[9999] w-60 rounded-lg border border-border bg-popover/98 p-2 text-popover-foreground shadow-popover-soft backdrop-blur-md"
            >
              <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-foreground">
                <span className="flex items-center gap-1.5">
                  <History className="h-3 w-3 text-muted-foreground" />
                  <span>最近归档</span>
                </span>
                <span className="font-mono text-[10px] text-muted-foreground">
                  {archivedTasks.length}
                </span>
              </div>
              {archivedTasks.length === 0 ? (
                <p className="py-1 text-[11px] text-muted-foreground/70">
                  暂无已归档任务
                </p>
              ) : (
                <div className="space-y-1">
                  {archivedTasks.slice(0, 5).map((task) => {
                    const firstLine =
                      task.title.split(/\r?\n/)[0]?.trim() || task.title;
                    return (
                      <div
                        key={task.id}
                        className="flex items-center justify-between gap-2 text-[11px] text-muted-foreground"
                      >
                        <span className="min-w-0 flex-1 truncate line-through">
                          {firstLine}
                        </span>
                        {task.completedAt && (
                          <span className="shrink-0 font-mono text-[10px] opacity-65">
                            {formatArchiveTime(task.completedAt)}
                          </span>
                        )}
                      </div>
                    );
                  })}
                  {archivedTasks.length > 5 && (
                    <div className="pt-0.5 text-[10px] text-muted-foreground/70">
                      还有 {archivedTasks.length - 5} 项，点击查看全部
                    </div>
                  )}
                </div>
              )}
            </div>,
            document.body
          )}
      </div>
      {gapHandle}
    </>
  );
};

/** Shallow prop compare, but compares task arrays element-wise. */
function areTaskListsEqual(
  a: TaskItem[] | undefined,
  b: TaskItem[] | undefined
): boolean {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

function areColumnPropsEqual(
  prev: KanbanColumnProps,
  next: KanbanColumnProps
): boolean {
  const keys = Object.keys(next) as (keyof KanbanColumnProps)[];
  for (const key of keys) {
    if (
      key === "colTasks" ||
      key === "scheduleTodayTasks" ||
      key === "scheduleWeekTasks"
    ) {
      continue;
    }
    if (prev[key] !== next[key]) return false;
  }
  return (
    areTaskListsEqual(prev.colTasks, next.colTasks) &&
    areTaskListsEqual(prev.scheduleTodayTasks, next.scheduleTodayTasks) &&
    areTaskListsEqual(prev.scheduleWeekTasks, next.scheduleWeekTasks)
  );
}

export const KanbanColumn = React.memo(KanbanColumnImpl, areColumnPropsEqual);
KanbanColumn.displayName = "KanbanColumn";
