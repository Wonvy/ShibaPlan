import React from "react";
import {
  Calendar,
  CalendarCheck2,
  CalendarClock,
  Check,
  CheckSquare,
  Clock,
  Columns3,
  Copy,
  FileText,
  Image as ImageIcon,
  Kanban,
  LayoutGrid,
  Link2,
  Maximize2,
  Merge,
  Minimize2,
  Pencil,
  Pin,
  Play,
  Plus,
  Repeat,
  RotateCcw,
  Rows3,
  Scan,
  SeparatorHorizontal,
  Star,
  Trash2,
  Waves,
  X,
} from "lucide-react";
import {
  BoardColumn,
  ColumnDisplayOptions,
  RecurrenceFrequency,
  TaskItem,
  TaskPriorityColor,
  TaskRecurrence,
} from "../../types";
import { formatRecurrenceLabel } from "../../lib/recurrence";
import { useI18n } from "../../lib/i18n";
import {
  AreaMenuState,
  TASK_PRIORITY_COLORS,
  copyTextToClipboard,
} from "./constants";

const itemCls =
  "flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-popover-foreground transition-colors hover:bg-accent";

/* ------------------------------------------------------------------ */
/* Content Area Right-Click Context Menu (Card / Column Body / Board)  */
/* ------------------------------------------------------------------ */

export interface AreaContextMenuProps {
  menu: AreaMenuState;
  /** Resolved task for `kind: "card"` menus (null if it no longer exists). */
  ctxTask: TaskItem | null;
  /** Resolved column for `kind: "card"` or `kind: "column"` menus. */
  ctxColumn: BoardColumn | null;
  layoutMode: "row" | "canvas";
  globalMinimalMode: boolean;
  selectedCount: number;
  isCtxTaskSelected: boolean;
  close: () => void;
  // card actions
  startRenameTask: (task: TaskItem, colId: string) => void;
  openTaskEditor: (task: TaskItem) => void;
  toggleTaskCalendarSync: (task: TaskItem) => void;
  startFocus: (task: TaskItem) => void;
  toggleStar: (task: TaskItem) => void;
  setTaskPriorityColor: (
    task: TaskItem,
    color: TaskPriorityColor | undefined
  ) => void;
  setTaskRecurrence: (
    taskId: string,
    recurrence: TaskRecurrence | undefined
  ) => void;
  toggleDone: (task: TaskItem, sourceColId?: string) => void;
  duplicateTask: (task: TaskItem) => void;
  moveTaskToRiver: (task: TaskItem) => void;
  requestDeleteTask: (task: TaskItem) => void;
  toggleSelectTask: (task: TaskItem) => void;
  mergeSelectedTasksIntoOne: () => void;
  groupSelectedTasks: () => void;
  clearSelection: () => void;
  insertDividerAboveTask: (task: TaskItem) => void;
  moveTaskToGroup: (task: TaskItem, groupId: string | undefined) => void;
  // column actions
  startAddTask: (colId: string) => void;
  addColumnGroup: (colId: string) => void;
  toggleColumnMinimal: (colId: string) => void;
  toggleColumnWeekTab: (colId: string) => void;
  toggleColumnPin: (colId: string) => void;
  toggleColumnCollapse: (colId: string) => void;
  openColumnDisplayMenu: (colId: string, x: number, y: number) => void;
  // board actions
  hasScheduleColumn: boolean;
  startCreateColumn: () => void;
  addScheduleColumn: () => void;
  toggleLayoutMode: () => void;
  setAllColumnsCollapsed: (collapsed: boolean) => void;
  tidyCanvasLayout: () => void;
  fitCanvasToScreen: () => void;
  resetCanvasView: () => void;
}

export const AreaContextMenu: React.FC<AreaContextMenuProps> = ({
  menu,
  ctxTask,
  ctxColumn,
  layoutMode,
  globalMinimalMode,
  selectedCount,
  isCtxTaskSelected,
  close,
  startRenameTask,
  openTaskEditor,
  toggleTaskCalendarSync,
  startFocus,
  toggleStar,
  setTaskPriorityColor,
  setTaskRecurrence,
  toggleDone,
  duplicateTask,
  moveTaskToRiver,
  requestDeleteTask,
  toggleSelectTask,
  mergeSelectedTasksIntoOne,
  groupSelectedTasks,
  clearSelection,
  insertDividerAboveTask,
  moveTaskToGroup,
  startAddTask,
  addColumnGroup,
  toggleColumnMinimal,
  toggleColumnWeekTab,
  toggleColumnPin,
  toggleColumnCollapse,
  openColumnDisplayMenu,
  hasScheduleColumn,
  startCreateColumn,
  addScheduleColumn,
  toggleLayoutMode,
  setAllColumnsCollapsed,
  tidyCanvasLayout,
  fitCanvasToScreen,
  resetCanvasView,
}) => {
  const { t, locale } = useI18n();

  return (
    <div
      style={{ left: menu.x, top: menu.y }}
      onClick={(e) => e.stopPropagation()}
      className="fixed z-50 w-56 rounded-lg border border-border bg-popover p-1 shadow-popover-soft"
    >
      {menu.kind === "card" &&
        (() => {
          if (!ctxTask) return null;
          const isDone = ctxTask.status === "done";
          const linkUrl = menu.linkUrl;
          const colGroups = ctxColumn?.groups ?? [];
          return (
            <>
              {selectedCount >= 2 && isCtxTaskSelected && (
                <>
                  <div className="px-2 py-1 text-[11px] font-medium text-primary">
                    已选 {selectedCount} 张卡片
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      mergeSelectedTasksIntoOne();
                      close();
                    }}
                    className={itemCls}
                  >
                    <Merge className="h-3.5 w-3.5 text-primary" />
                    <span>{t("kanban.mergeToCard")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      groupSelectedTasks();
                      close();
                    }}
                    className={itemCls}
                  >
                    <SeparatorHorizontal className="h-3.5 w-3.5 text-primary" />
                    <span>{t("kanban.groupSelected")}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      clearSelection();
                      close();
                    }}
                    className={itemCls}
                  >
                    <X className="h-3.5 w-3.5 text-zinc-400" />
                    <span>取消选择</span>
                  </button>
                  <div className="my-1 border-t border-white/[0.06]" />
                </>
              )}

              {linkUrl && (
                <button
                  type="button"
                  onClick={() => {
                    void copyTextToClipboard(linkUrl);
                    close();
                  }}
                  className={itemCls}
                >
                  <Link2 className="h-3.5 w-3.5 text-zinc-400" />
                  <span>{t("kanban.copyLink")}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  startRenameTask(ctxTask, menu.colId);
                  close();
                }}
                className={itemCls}
              >
                <Pencil className="h-3.5 w-3.5 text-zinc-400" />
                <span>{t("kanban.renameCard")}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  openTaskEditor(ctxTask);
                  close();
                }}
                className={itemCls}
              >
                <Calendar className="h-3.5 w-3.5 text-zinc-400" />
                <span>{t("kanban.schedule")}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  toggleTaskCalendarSync(ctxTask);
                  close();
                }}
                className={itemCls}
              >
                <CalendarCheck2
                  className={`h-3.5 w-3.5 ${
                    ctxTask.syncToCalendar === true
                      ? "text-primary"
                      : "text-zinc-400"
                  }`}
                />
                <span>
                  {ctxTask.syncToCalendar === true
                    ? "取消同步到系统日历"
                    : "同步到系统日历"}
                </span>
              </button>

              {!isDone && (
                <button
                  type="button"
                  onClick={() => {
                    startFocus(ctxTask);
                    close();
                  }}
                  className={itemCls}
                >
                  <Play className="h-3.5 w-3.5 text-zinc-400" />
                  <span>{t("kanban.focus")}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => {
                  toggleStar(ctxTask);
                  close();
                }}
                className={itemCls}
              >
                <Star className="h-3.5 w-3.5 text-zinc-400" />
                <span>{t("kanban.star")}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  toggleDone(ctxTask, menu.colId);
                  close();
                }}
                className={itemCls}
              >
                <Check className="h-3.5 w-3.5 text-zinc-400" />
                <span>
                  {isDone ? t("kanban.restoreTodo") : t("kanban.markDone")}
                </span>
              </button>

              <div className="my-1 border-t border-white/[0.06]" />

              <div className="px-1 py-1">
                <div className="grid grid-cols-4 gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      setTaskPriorityColor(ctxTask, undefined);
                      close();
                    }}
                    title="恢复默认颜色"
                    className={`flex items-center justify-center gap-1 rounded-md border px-1 py-1 text-[11px] font-medium transition-colors ${
                      !ctxTask.priorityColor
                        ? "border-foreground/25 bg-accent text-foreground"
                        : "border-transparent bg-secondary/45 text-muted-foreground hover:bg-accent hover:text-foreground"
                    }`}
                  >
                    <span className="h-2 w-2 shrink-0 rounded-full border border-muted-foreground/60 bg-transparent" />
                    <span>默认</span>
                  </button>
                  {TASK_PRIORITY_COLORS.map((opt) => {
                    const active = ctxTask.priorityColor === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setTaskPriorityColor(
                            ctxTask,
                            active ? undefined : opt.id
                          );
                          close();
                        }}
                        title={active ? `恢复默认颜色` : `标记为${opt.label}`}
                        className={`flex items-center justify-center gap-1 rounded-md border px-1 py-1 text-[11px] font-medium transition-colors ${
                          active
                            ? opt.pillActiveClass
                            : "border-transparent bg-secondary/45 text-muted-foreground hover:bg-accent hover:text-foreground"
                        }`}
                      >
                        <span
                          className={`h-2 w-2 shrink-0 rounded-full ${opt.dotClass}`}
                        />
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="my-1 border-t border-white/[0.06]" />

              <div className="px-1 py-1">
                <div className="mb-1 flex items-center justify-between px-1 text-[10.5px] text-muted-foreground">
                  <span className="flex items-center gap-1">
                    <Repeat
                      className={`h-3 w-3 ${
                        ctxTask.recurrence ? "text-primary" : "text-zinc-400"
                      }`}
                    />
                    <span>{t("recurrence.label")}</span>
                  </span>
                  {ctxTask.recurrence && (
                    <span className="truncate font-mono text-[10px] text-primary">
                      {formatRecurrenceLabel(ctxTask.recurrence, locale)}
                    </span>
                  )}
                </div>
                <div className="grid grid-cols-5 gap-1">
                  {(
                    [
                      { id: "none", label: t("recurrence.none") },
                      { id: "daily", label: t("recurrence.daily") },
                      { id: "weekdays", label: t("recurrence.weekdays") },
                      { id: "weekly", label: t("recurrence.weekly") },
                      { id: "monthly", label: t("recurrence.monthly") },
                    ] as { id: "none" | RecurrenceFrequency; label: string }[]
                  ).map((opt) => {
                    const active =
                      opt.id === "none"
                        ? !ctxTask.recurrence
                        : ctxTask.recurrence?.frequency === opt.id &&
                          (!ctxTask.recurrence.interval ||
                            ctxTask.recurrence.interval === 1);
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          setTaskRecurrence(
                            ctxTask.id,
                            opt.id === "none" ? undefined : { frequency: opt.id }
                          );
                          close();
                        }}
                        className={`rounded-md border px-0.5 py-1 text-[10.5px] font-medium transition-colors ${
                          active
                            ? "border-primary/50 bg-primary/15 text-primary"
                            : "border-transparent bg-secondary/45 text-muted-foreground hover:bg-accent hover:text-foreground"
                        }`}
                      >
                        {opt.id === "none" ? "无" : opt.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="my-1 border-t border-white/[0.06]" />

              <button
                type="button"
                onClick={() => {
                  toggleSelectTask(ctxTask);
                  close();
                }}
                className={itemCls}
              >
                <CheckSquare className="h-3.5 w-3.5 text-zinc-400" />
                <span>{isCtxTaskSelected ? "取消选中此卡片" : "多选此卡片"}</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  insertDividerAboveTask(ctxTask);
                  close();
                }}
                className={itemCls}
              >
                <SeparatorHorizontal className="h-3.5 w-3.5 text-zinc-400" />
                <span>{t("kanban.insertDividerAbove")}</span>
              </button>

              {colGroups.length > 0 && (
                <div className="px-2 py-1">
                  <div className="mb-1 text-[10px] text-muted-foreground">
                    {t("kanban.moveToGroup")}
                  </div>
                  <div className="flex flex-wrap gap-1">
                    <button
                      type="button"
                      onClick={() => {
                        moveTaskToGroup(ctxTask, undefined);
                        close();
                      }}
                      className={`rounded border px-1.5 py-0.5 text-[11px] transition-colors ${
                        !ctxTask.groupId
                          ? "border-primary/50 bg-primary/15 text-primary"
                          : "border-border/60 bg-secondary/45 text-muted-foreground hover:bg-accent hover:text-foreground"
                      }`}
                    >
                      {t("kanban.ungrouped")}
                    </button>
                    {colGroups.map((grp, idx) => {
                      const active = ctxTask.groupId === grp.id;
                      return (
                        <button
                          key={grp.id}
                          type="button"
                          onClick={() => {
                            moveTaskToGroup(ctxTask, grp.id);
                            close();
                          }}
                          className={`max-w-[110px] truncate rounded border px-1.5 py-0.5 text-[11px] transition-colors ${
                            active
                              ? "border-primary/50 bg-primary/15 text-primary"
                              : "border-border/60 bg-secondary/45 text-muted-foreground hover:bg-accent hover:text-foreground"
                          }`}
                        >
                          {grp.title || `分组 ${idx + 1}`}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div className="my-1 border-t border-white/[0.06]" />

              <button
                type="button"
                onClick={() => {
                  duplicateTask(ctxTask);
                  close();
                }}
                className={itemCls}
              >
                <Copy className="h-3.5 w-3.5 text-zinc-400" />
                <span>复制卡片</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  moveTaskToRiver(ctxTask);
                  close();
                }}
                className={itemCls}
              >
                <Waves className="h-3.5 w-3.5 text-zinc-400" />
                <span>移入灵感流</span>
              </button>

              <div className="my-1 border-t border-white/[0.06]" />

              <button
                type="button"
                onClick={() => {
                  requestDeleteTask(ctxTask);
                  close();
                }}
                className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs text-rose-400 transition hover:bg-rose-500/10"
              >
                <Trash2 className="h-3.5 w-3.5" />
                <span>{t("common.delete")}</span>
              </button>
            </>
          );
        })()}

      {menu.kind === "column" && (
        <>
          <button
            type="button"
            onClick={() => {
              startAddTask(menu.colId);
              close();
            }}
            className={itemCls}
          >
            <Plus className="h-3.5 w-3.5 text-zinc-400" />
            <span>{t("kanban.addCard")}</span>
          </button>

          {ctxColumn?.kind === "schedule" ? (
            <button
              type="button"
              onClick={() => {
                toggleColumnWeekTab(menu.colId);
                close();
              }}
              className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs text-popover-foreground transition-colors hover:bg-accent"
            >
              <span className="flex items-center gap-2">
                <CalendarClock className="h-3.5 w-3.5 text-zinc-400" />
                <span>{t("kanban.ctxShowWeekTab")}</span>
              </span>
              {(ctxColumn.display?.showWeekTab ?? true) && (
                <Check className="h-3.5 w-3.5 text-shiba-400" />
              )}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                addColumnGroup(menu.colId);
                close();
              }}
              className={itemCls}
            >
              <SeparatorHorizontal className="h-3.5 w-3.5 text-zinc-400" />
              <span>{t("kanban.ctxAddGroup")}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              toggleColumnMinimal(menu.colId);
              close();
            }}
            className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs text-popover-foreground transition-colors hover:bg-accent"
          >
            <span className="flex items-center gap-2">
              <Rows3 className="h-3.5 w-3.5 text-zinc-400" />
              <span>{t("kanban.ctxMinimalMode")}</span>
            </span>
            {(ctxColumn?.display?.minimal ?? globalMinimalMode) && (
              <Check className="h-3.5 w-3.5 text-shiba-400" />
            )}
          </button>

          <div className="my-1 border-t border-white/[0.06]" />

          <button
            type="button"
            onClick={() => {
              toggleColumnPin(menu.colId);
              close();
            }}
            className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs text-popover-foreground transition-colors hover:bg-accent"
          >
            <span className="flex items-center gap-2">
              <Pin className="h-3.5 w-3.5 text-zinc-400" />
              <span>
                {ctxColumn?.pinned
                  ? t("kanban.ctxUnpinColumn")
                  : t("kanban.ctxPinColumn")}
              </span>
            </span>
            {ctxColumn?.pinned && <Check className="h-3.5 w-3.5 text-shiba-400" />}
          </button>

          <button
            type="button"
            onClick={() => {
              toggleColumnCollapse(menu.colId);
              close();
            }}
            className={itemCls}
          >
            <Minimize2 className="h-3.5 w-3.5 text-zinc-400" />
            <span>折叠此列</span>
          </button>

          <button
            type="button"
            onClick={() => {
              openColumnDisplayMenu(menu.colId, menu.x, menu.y);
              close();
            }}
            className={itemCls}
          >
            <Kanban className="h-3.5 w-3.5 text-zinc-400" />
            <span>列显示设置</span>
          </button>
        </>
      )}

      {menu.kind === "board" && (
        <>
          <button
            type="button"
            onClick={() => {
              startCreateColumn();
              close();
            }}
            className={itemCls}
          >
            <Plus className="h-3.5 w-3.5 text-zinc-400" />
            <span>{t("kanban.newColumn")}</span>
          </button>

          {!hasScheduleColumn && (
            <button
              type="button"
              onClick={() => {
                addScheduleColumn();
                close();
              }}
              className={itemCls}
            >
              <CalendarClock className="h-3.5 w-3.5 text-primary" />
              <span>{t("kanban.addScheduleColumn")}</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => {
              toggleLayoutMode();
              close();
            }}
            className={itemCls}
          >
            {layoutMode === "row" ? (
              <LayoutGrid className="h-3.5 w-3.5 text-zinc-400" />
            ) : (
              <Columns3 className="h-3.5 w-3.5 text-zinc-400" />
            )}
            <span>
              {layoutMode === "row" ? "切换到自由画布" : "切换到列表排布"}
            </span>
          </button>

          <div className="my-1 border-t border-white/[0.06]" />

          <button
            type="button"
            onClick={() => {
              setAllColumnsCollapsed(true);
              close();
            }}
            className={itemCls}
          >
            <Minimize2 className="h-3.5 w-3.5 text-zinc-400" />
            <span>全部折叠</span>
          </button>

          <button
            type="button"
            onClick={() => {
              setAllColumnsCollapsed(false);
              close();
            }}
            className={itemCls}
          >
            <Maximize2 className="h-3.5 w-3.5 text-zinc-400" />
            <span>全部展开</span>
          </button>

          {layoutMode === "canvas" && (
            <>
              <div className="my-1 border-t border-white/[0.06]" />
              <button
                type="button"
                onClick={() => {
                  tidyCanvasLayout();
                  close();
                }}
                className={itemCls}
              >
                <LayoutGrid className="h-3.5 w-3.5 text-zinc-400" />
                <span>一键整齐排列</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  fitCanvasToScreen();
                  close();
                }}
                className={itemCls}
              >
                <Scan className="h-3.5 w-3.5 text-zinc-400" />
                <span>适配全屏</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  resetCanvasView();
                  close();
                }}
                className={itemCls}
              >
                <RotateCcw className="h-3.5 w-3.5 text-zinc-400" />
                <span>重置画布视角</span>
              </button>
            </>
          )}
        </>
      )}
    </div>
  );
};

/* ------------------------------------------------------------------ */
/* Column Header Right-Click Context Menu                              */
/* ------------------------------------------------------------------ */

export const ColumnContextMenu: React.FC<{
  column: BoardColumn;
  x: number;
  y: number;
  globalMinimalMode: boolean;
  toggleColumnDisplay: (colId: string, key: keyof ColumnDisplayOptions) => void;
  toggleColumnPin: (colId: string) => void;
  toggleColumnCollapse: (colId: string) => void;
  addColumnGroup: (colId: string) => void;
  startRename: (col: BoardColumn) => void;
  resetColumnWidth: (colId: string) => void;
  requestDeleteColumn: (col: BoardColumn) => void;
  close: () => void;
}> = ({
  column,
  x,
  y,
  globalMinimalMode,
  toggleColumnDisplay,
  toggleColumnPin,
  toggleColumnCollapse,
  addColumnGroup,
  startRename,
  resetColumnWidth,
  requestDeleteColumn,
  close,
}) => {
  const { t } = useI18n();
  const displayItems: {
    key: keyof ColumnDisplayOptions;
    label: string;
    icon: React.ReactNode;
  }[] = [
    ...(column.kind === "schedule"
      ? [
          {
            key: "showWeekTab" as const,
            label: t("kanban.ctxShowWeekTab"),
            icon: <CalendarClock className="h-3.5 w-3.5 text-muted-foreground" />,
          },
        ]
      : []),
    {
      key: "minimal",
      label: t("kanban.ctxMinimalMode"),
      icon: <Rows3 className="h-3.5 w-3.5 text-muted-foreground" />,
    },
    {
      key: "showEffort",
      label: t("kanban.ctxShowEffort"),
      icon: <Clock className="h-3.5 w-3.5 text-muted-foreground" />,
    },
    {
      key: "showDate",
      label: t("kanban.ctxShowDate"),
      icon: <Calendar className="h-3.5 w-3.5 text-muted-foreground" />,
    },
    {
      key: "showNotes",
      label: t("kanban.ctxShowNotes"),
      icon: <FileText className="h-3.5 w-3.5 text-muted-foreground" />,
    },
    {
      key: "showImage",
      label: t("kanban.ctxShowImage"),
      icon: <ImageIcon className="h-3.5 w-3.5 text-muted-foreground" />,
    },
  ];
  return (
    <div
      style={{ left: x, top: y }}
      onClick={(e) => e.stopPropagation()}
      className="fixed z-50 w-48 rounded-lg border border-border bg-popover p-1 shadow-popover-soft"
    >
      {displayItems.map((item) => {
        const checked =
          item.key === "minimal"
            ? column.display?.minimal ?? globalMinimalMode
            : column.display?.[item.key] ?? true;
        return (
          <button
            key={item.key}
            type="button"
            onClick={() => toggleColumnDisplay(column.id, item.key)}
            className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs text-popover-foreground transition hover:bg-accent"
          >
            <span className="flex items-center gap-2">
              {item.icon}
              <span>{item.label}</span>
            </span>
            {checked && <Check className="h-3.5 w-3.5 text-shiba-400" />}
          </button>
        );
      })}

      <div className="my-1 border-t border-white/[0.06]" />

      <button
        type="button"
        onClick={() => {
          toggleColumnPin(column.id);
          close();
        }}
        className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-xs text-popover-foreground transition hover:bg-accent"
      >
        <span className="flex items-center gap-2">
          <Pin
            className={`h-3.5 w-3.5 ${
              column.pinned ? "fill-current text-primary" : "text-muted-foreground"
            }`}
          />
          <span>
            {column.pinned ? t("kanban.ctxUnpinColumn") : t("kanban.ctxPinColumn")}
          </span>
        </span>
        {column.pinned && <Check className="h-3.5 w-3.5 text-shiba-400" />}
      </button>

      <button
        type="button"
        onClick={() => {
          toggleColumnCollapse(column.id);
          close();
        }}
        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-popover-foreground transition hover:bg-accent"
      >
        {column.collapsed ? (
          <Maximize2 className="h-3.5 w-3.5 text-muted-foreground" />
        ) : (
          <Minimize2 className="h-3.5 w-3.5 text-muted-foreground" />
        )}
        <span>{column.collapsed ? "展开看板列" : "折叠为文件夹"}</span>
      </button>

      {column.kind !== "schedule" && (
        <button
          type="button"
          onClick={() => {
            addColumnGroup(column.id);
            close();
          }}
          className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-popover-foreground transition hover:bg-accent"
        >
          <SeparatorHorizontal className="h-3.5 w-3.5 text-muted-foreground" />
          <span>{t("kanban.ctxAddGroup")}</span>
        </button>
      )}

      {column.kind !== "schedule" && (
        <button
          type="button"
          onClick={() => {
            startRename(column);
            close();
          }}
          className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-popover-foreground transition hover:bg-accent"
        >
          <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
          <span>{t("kanban.ctxRename")}</span>
        </button>
      )}

      <button
        type="button"
        onClick={() => {
          resetColumnWidth(column.id);
          close();
        }}
        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-popover-foreground transition hover:bg-accent"
      >
        <RotateCcw className="h-3.5 w-3.5 text-muted-foreground" />
        <span>{t("kanban.ctxResetWidth")}</span>
      </button>

      <div className="my-1 border-t border-white/[0.06]" />

      <button
        type="button"
        onClick={() => {
          requestDeleteColumn(column);
          close();
        }}
        className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-xs text-rose-400 transition hover:bg-rose-500/10"
      >
        <Trash2 className="h-3.5 w-3.5" />
        <span>{t("kanban.deleteColumn")}</span>
      </button>
    </div>
  );
};
