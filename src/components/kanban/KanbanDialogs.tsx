import React, { useState } from "react";
import { AlertTriangle, Calendar, CalendarCheck2, Check, Download, FolderPlus, Loader2, Repeat, SquarePen, X } from "lucide-react";
import { BoardColumn, RecurrenceFrequency, TaskAttachment, TaskItem, TaskRecurrence } from "../../types";
import { computeDurationFromTimes, exportEventsToIcs } from "../../lib/calendarSync";
import {
  WEEKDAY_ORDER,
  formatRecurrenceLabel,
  getNextRecurrenceDate,
  normalizeRecurrence,
  parseLocalDateKey,
  toIcsRrule,
} from "../../lib/recurrence";
import { openPathInOs } from "../../lib/storage";
import { useI18n } from "../../lib/i18n";
import { Button } from "../ui/button";
import { DatePicker, TimePicker } from "../ui/date-time-picker";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "../ui/dialog";
import { dateWithOffset } from "./constants";
import { AttachmentIcon } from "./AttachmentIcon";
import {
  DropResolveProgress,
  getTaskAttachments,
  isOsFileDrag,
  mergeTaskAttachments,
  startResolveDroppedOsItems,
  stripLegacyFolderTokens,
} from "./dropUtils";

/* ------------------------------------------------------------------ */
/* Confirm Delete Card Modal                                           */
/* ------------------------------------------------------------------ */

export const ConfirmDeleteTaskDialog: React.FC<{
  task: TaskItem | null;
  onCancel: () => void;
  onConfirm: (task: TaskItem) => void;
}> = ({ task, onCancel, onConfirm }) => {
  const { t } = useI18n();
  return (
    <Dialog
      open={Boolean(task)}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-destructive/15 text-destructive">
              <AlertTriangle className="h-4 w-4" />
            </div>
            <DialogTitle>{t("kanban.confirmDeleteCardTitle")}</DialogTitle>
          </div>
          <DialogDescription className="pt-2">
            {task
              ? t("kanban.confirmDeleteCardDesc", {
                  name: task.title,
                })
              : ""}
          </DialogDescription>
        </DialogHeader>

        <div className="mt-4 flex items-center justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={() => {
              if (task) onConfirm(task);
              onCancel();
            }}
          >
            {t("common.delete")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

/* ------------------------------------------------------------------ */
/* Confirm Delete Column Modal                                         */
/* ------------------------------------------------------------------ */

export const ConfirmDeleteColumnDialog: React.FC<{
  column: BoardColumn | null;
  taskCount: number;
  onCancel: () => void;
  onConfirm: (column: BoardColumn) => void;
}> = ({ column, taskCount, onCancel, onConfirm }) => {
  const { t } = useI18n();
  return (
    <Dialog
      open={Boolean(column)}
      onOpenChange={(open) => {
        if (!open) onCancel();
      }}
    >
      <DialogContent className="max-w-sm">
        <DialogHeader>
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-destructive/15 text-destructive">
              <AlertTriangle className="h-4 w-4" />
            </div>
            <DialogTitle>{t("kanban.confirmDeleteTitle")}</DialogTitle>
          </div>
          <DialogDescription className="pt-2">
            {column &&
              (taskCount > 0
                ? t("kanban.confirmDeleteDesc", {
                    name: column.title,
                    count: taskCount,
                  })
                : t("kanban.confirmDeleteEmpty", {
                    name: column.title,
                  }))}
          </DialogDescription>
        </DialogHeader>

        <div className="mt-4 flex items-center justify-end gap-2">
          <Button type="button" variant="ghost" onClick={onCancel}>
            {t("common.cancel")}
          </Button>
          <Button
            type="button"
            variant="destructive"
            onClick={() => {
              if (column) onConfirm(column);
              onCancel();
            }}
          >
            {t("common.delete")}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

/* ------------------------------------------------------------------ */
/* Card Time & Detail Editor Modal                                     */
/* ------------------------------------------------------------------ */

export interface TaskEditFields {
  title: string;
  notes: string | undefined;
  dueDate: string | undefined;
  startTime: string | undefined;
  endTime: string | undefined;
  recurrence: TaskRecurrence | undefined;
  syncToCalendar: boolean | undefined;
  imagePreview: string | undefined;
  attachments: TaskAttachment[] | undefined;
}

const RECURRENCE_FREQ_OPTIONS: {
  id: "none" | RecurrenceFrequency;
  labelKey: string;
}[] = [
  { id: "none", labelKey: "recurrence.none" },
  { id: "daily", labelKey: "recurrence.daily" },
  { id: "weekdays", labelKey: "recurrence.weekdays" },
  { id: "weekly", labelKey: "recurrence.weekly" },
  { id: "monthly", labelKey: "recurrence.monthly" },
  { id: "yearly", labelKey: "recurrence.yearly" },
];

const WEEKDAY_SHORT_ZH: Record<number, string> = {
  1: "一",
  2: "二",
  3: "三",
  4: "四",
  5: "五",
  6: "六",
  0: "日",
};

const WEEKDAY_SHORT_EN: Record<number, string> = {
  1: "Mo",
  2: "Tu",
  3: "We",
  4: "Th",
  5: "Fr",
  6: "Sa",
  0: "Su",
};

/**
 * Owns the editor's form state so typing does not re-render the board.
 * `task` is the snapshot of the task at the moment the editor was opened;
 * the fields are (re)seeded synchronously whenever a new task is passed in.
 */
export const TaskEditorDialog: React.FC<{
  task: TaskItem | null;
  creatingInColId?: string | null;
  onClose: () => void;
  onSave: (fields: TaskEditFields) => void;
  onCreate?: (colId: string, fields: TaskEditFields) => void;
}> = ({ task, creatingInColId = null, onClose, onSave, onCreate }) => {
  const { t, locale } = useI18n();
  const isEn = locale.toLowerCase().startsWith("en");
  const isCreateMode = !task && Boolean(creatingInColId);
  const seedKey = task ? `edit:${task.id}` : creatingInColId ? `create:${creatingInColId}` : null;
  const [seededKey, setSeededKey] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState("");
  const [editNotes, setEditNotes] = useState("");
  const [editDueDate, setEditDueDate] = useState("");
  const [editStartTime, setEditStartTime] = useState("");
  const [editEndTime, setEditEndTime] = useState("");
  const [editRecFreq, setEditRecFreq] = useState<"none" | RecurrenceFrequency>("none");
  const [editRecInterval, setEditRecInterval] = useState(1);
  const [editRecWeekdays, setEditRecWeekdays] = useState<number[]>([]);
  const [editRecEndDate, setEditRecEndDate] = useState("");
  const [editSyncToCalendar, setEditSyncToCalendar] = useState<
    boolean | undefined
  >(undefined);
  const [editImagePreview, setEditImagePreview] = useState<string | undefined>(
    undefined
  );
  const [editAttachments, setEditAttachments] = useState<TaskAttachment[]>([]);
  const [isDragOverForm, setIsDragOverForm] = useState(false);
  const [formDropProgress, setFormDropProgress] =
    useState<DropResolveProgress | null>(null);

  // Re-seed form fields during render when a new task or create modal is opened.
  if (seedKey && seedKey !== seededKey) {
    setSeededKey(seedKey);
    if (task) {
      setEditTitle(stripLegacyFolderTokens(task.title) || task.title);
      const cleanedNotes = task.notes ? stripLegacyFolderTokens(task.notes) : "";
      const existingAtts = getTaskAttachments(task);
      const isRedundant =
        task.notes &&
        existingAtts.some(
          (a) =>
            task.notes!.trim() === a.path.trim() ||
            task.notes!.trim() === `[[${a.path.trim()}]]`
        );
      setEditNotes(isRedundant ? "" : cleanedNotes);
      setEditDueDate(task.dueDate ?? "");
      setEditStartTime(task.startTime ?? "");
      setEditEndTime(task.endTime ?? "");
      setEditRecFreq(task.recurrence?.frequency ?? "none");
      setEditRecInterval(task.recurrence?.interval ?? 1);
      setEditRecWeekdays(task.recurrence?.weekdays ?? []);
      setEditRecEndDate(task.recurrence?.endDate ?? "");
      setEditSyncToCalendar(task.syncToCalendar);
      setEditImagePreview(task.imagePreview);
      setEditAttachments(existingAtts);
    } else {
      setEditTitle("");
      setEditNotes("");
      setEditDueDate("");
      setEditStartTime("");
      setEditEndTime("");
      setEditRecFreq("none");
      setEditRecInterval(1);
      setEditRecWeekdays([]);
      setEditRecEndDate("");
      setEditSyncToCalendar(undefined);
      setEditImagePreview(undefined);
      setEditAttachments([]);
    }
  } else if (!seedKey && seededKey) {
    setSeededKey(null);
  }

  const draftRecurrence: TaskRecurrence | undefined =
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

  const handleSelectRecFreq = (freq: "none" | RecurrenceFrequency) => {
    setEditRecFreq(freq);
    if (freq === "none") {
      setEditRecInterval(1);
      setEditRecWeekdays([]);
      setEditRecEndDate("");
      return;
    }
    const anchorDate = editDueDate || dateWithOffset(0);
    if (!editDueDate) {
      setEditDueDate(anchorDate);
    }
    if (freq === "weekly" && editRecWeekdays.length === 0) {
      const dt = parseLocalDateKey(anchorDate);
      if (dt) setEditRecWeekdays([dt.getDay()]);
    }
  };

  const toggleRecWeekday = (day: number) => {
    setEditRecWeekdays((prev) => {
      if (prev.includes(day)) {
        // Keep at least one day selected when editing weekly weekdays
        return prev.length > 1 ? prev.filter((d) => d !== day) : prev;
      }
      return [...prev, day];
    });
  };

  const handleFormDrop = (e: React.DragEvent) => {
    if (!isOsFileDrag(e.dataTransfer)) return;
    e.preventDefault();
    e.stopPropagation();
    setIsDragOverForm(false);
    const { immediateItems, promise: dropPromise } = startResolveDroppedOsItems(
      e.dataTransfer,
      {
        onProgress: (p) => setFormDropProgress(p),
      }
    );

    const tempPaths = new Set(
      immediateItems.map((it) => it.path.trim().toLowerCase())
    );
    if (immediateItems.length > 0) {
      setFormDropProgress({
        completed: 0,
        total: immediateItems.length,
        percent: 15,
        stage: "resolving",
        currentName: immediateItems[0]?.name,
      });
      const immediateAtts: TaskAttachment[] = immediateItems.map((it) => ({
        path: it.path,
        name: it.name,
        is_dir: it.is_dir,
      }));
      setEditAttachments((prev) => mergeTaskAttachments(prev, immediateAtts));
    }

    void dropPromise
      .then((items) => {
        if (items.length === 0) return;
        const firstImg = items.find((it) => it.imagePreview)?.imagePreview;
        if (firstImg) {
          setEditImagePreview(firstImg);
        }
        const nonImageItems = items.filter((it) => !it.imagePreview);
        setEditAttachments((prev) => {
          const withoutTemp = prev.filter(
            (a) => !tempPaths.has(a.path.trim().toLowerCase())
          );
          if (nonImageItems.length === 0) return withoutTemp;
          const incoming: TaskAttachment[] = nonImageItems.map((it) => ({
            path: it.path,
            name: it.name,
            is_dir: it.is_dir,
          }));
          return mergeTaskAttachments(withoutTemp, incoming);
        });
      })
      .finally(() => {
        setFormDropProgress(null);
      });
  };

  const handleFormPaste = (e: React.ClipboardEvent) => {
    const clipItems = e.clipboardData?.items;
    if (!clipItems) return;
    for (let i = 0; i < clipItems.length; i++) {
      if (clipItems[i].type.startsWith("image/")) {
        const file = clipItems[i].getAsFile();
        if (!file) continue;
        e.preventDefault();
        const reader = new FileReader();
        reader.onload = () => {
          if (typeof reader.result === "string") {
            setEditImagePreview(reader.result);
          }
        };
        reader.readAsDataURL(file);
        return;
      }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTitle.trim()) return;
    const effectiveDueDate =
      editDueDate || (draftRecurrence ? dateWithOffset(0) : undefined);
    const fields: TaskEditFields = {
      title: editTitle.trim(),
      notes: editNotes.trim() || undefined,
      dueDate: effectiveDueDate,
      startTime: editStartTime || undefined,
      endTime: editStartTime && editEndTime ? editEndTime : undefined,
      recurrence: effectiveDueDate ? draftRecurrence : undefined,
      syncToCalendar: effectiveDueDate ? editSyncToCalendar : undefined,
      imagePreview: editImagePreview,
      attachments: editAttachments.length > 0 ? editAttachments : undefined,
    };
    if (task) {
      onSave(fields);
    } else if (creatingInColId && onCreate) {
      onCreate(creatingInColId, fields);
    }
  };

  return (
    <Dialog
      open={Boolean(task) || Boolean(creatingInColId)}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        onDragOver={(e) => {
          if (!isOsFileDrag(e.dataTransfer)) return;
          e.preventDefault();
          e.stopPropagation();
          e.dataTransfer.dropEffect = "copy";
          setIsDragOverForm(true);
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
            setIsDragOverForm(false);
          }
        }}
        onDrop={handleFormDrop}
        onPaste={handleFormPaste}
        className={isDragOverForm ? "ring-2 ring-primary/60" : undefined}
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            {isCreateMode ? (
              <>
                <SquarePen className="h-4 w-4 text-primary" />
                {t("kanban.addCard")}
              </>
            ) : (
              <>
                <Calendar className="h-4 w-4 text-primary" />
                {t("kanban.taskModalTitle")}
              </>
            )}
          </DialogTitle>
        </DialogHeader>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          {editTitle.includes("\n") ? (
            <Textarea
              autoFocus
              rows={Math.min(8, Math.max(2, editTitle.split("\n").length))}
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              placeholder={t("kanban.taskTitlePlaceholder")}
              className="text-sm leading-snug"
            />
          ) : (
            <Input
              autoFocus
              type="text"
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              onFocus={(e) => e.currentTarget.select()}
              placeholder={t("kanban.taskTitlePlaceholder")}
              className="h-9 text-sm"
            />
          )}

          {editImagePreview && (
            <div className="relative inline-block">
              <img
                src={editImagePreview}
                alt="attached"
                className="max-h-32 rounded-xl shadow-card-rest"
              />
              <button
                type="button"
                onClick={() => setEditImagePreview(undefined)}
                className="absolute -right-2 -top-2 rounded-full bg-secondary p-1 text-secondary-foreground shadow hover:bg-accent"
              >
                <X className="h-3 w-3" />
              </button>
            </div>
          )}

          <Textarea
            rows={3}
            value={editNotes}
            onChange={(e) => setEditNotes(e.target.value)}
            placeholder={t("kanban.taskNotesPlaceholder")}
          />

          {isDragOverForm && (
            <div className="flex items-center gap-2 rounded-md border border-dashed border-primary/70 bg-primary/10 px-2.5 py-2 text-xs font-medium text-primary">
              <FolderPlus className="h-4 w-4 shrink-0" />
              <span>松手立即添加文件夹 / 文件作为附件</span>
            </div>
          )}

          {formDropProgress && (
            <div className="rounded-md border border-primary/35 bg-primary/[0.07] px-2.5 py-1.5">
              <div className="flex items-center justify-between gap-2 text-[11px]">
                <span className="flex min-w-0 items-center gap-1.5 font-medium text-primary">
                  {formDropProgress.stage === "done" ? (
                    <Check className="h-3.5 w-3.5 shrink-0" />
                  ) : (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
                  )}
                  <span className="truncate">
                    {formDropProgress.currentName
                      ? `正在解析 (${formDropProgress.completed}/${formDropProgress.total}) · ${formDropProgress.currentName}`
                      : `正在解析文件夹 (${formDropProgress.completed}/${formDropProgress.total})…`}
                  </span>
                </span>
                <span className="shrink-0 font-mono text-[10px] tabular-nums text-primary/85">
                  {formDropProgress.percent}%
                </span>
              </div>
              <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-primary/15">
                <div
                  className="h-full rounded-full bg-primary transition-all duration-200"
                  style={{ width: `${formDropProgress.percent}%` }}
                />
              </div>
            </div>
          )}

          {editAttachments.length > 0 && (
            <div className="flex flex-wrap gap-1.5">
              {editAttachments.map((att) => (
                <span
                  key={att.path}
                  className="inline-flex max-w-full items-center gap-1 rounded-md border border-border bg-muted/50 px-2 py-1 text-xs text-foreground"
                  title={att.path}
                >
                  <button
                    type="button"
                    onClick={() => openPathInOs(att.path).catch(() => {})}
                    className="flex min-w-0 items-center gap-1.5 hover:text-primary"
                  >
                    <AttachmentIcon
                      path={att.path}
                      isDir={att.is_dir}
                      className="h-3.5 w-3.5"
                    />
                    <span className="max-w-[180px] truncate">{att.name}</span>
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setEditAttachments((prev) =>
                        prev.filter((a) => a.path !== att.path)
                      )
                    }
                    className="rounded p-0.5 text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
                    title="移除"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
            </div>
          )}

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-xs text-muted-foreground">
                {t("kanban.dateAndTime")}
              </span>
              <div className="flex items-center gap-1">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setEditDueDate(dateWithOffset(0))}
                >
                  {t("common.today")}
                </Button>
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setEditDueDate(dateWithOffset(1))}
                >
                  {t("common.tomorrow")}
                </Button>
                {editDueDate && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      setEditDueDate("");
                      setEditStartTime("");
                      setEditEndTime("");
                      setEditRecFreq("none");
                      setEditRecInterval(1);
                      setEditRecWeekdays([]);
                      setEditRecEndDate("");
                    }}
                    className="text-destructive hover:text-destructive"
                  >
                    {t("common.clear")}
                  </Button>
                )}
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2">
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
                onChange={(val) => {
                  setEditStartTime(val);
                  if (!val) setEditEndTime("");
                }}
                placeholder="开始时间"
                clearable
              />
              <TimePicker
                value={editEndTime}
                onChange={setEditEndTime}
                placeholder="结束时间"
                clearable
              />
            </div>

            {/* Recurrence configuration */}
            <div className="space-y-2 rounded-lg border border-border/70 bg-surface/45 px-2.5 py-2">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                  <Repeat
                    className={`h-3.5 w-3.5 ${
                      draftRecurrence ? "text-primary" : "text-muted-foreground"
                    }`}
                  />
                  <span>{t("recurrence.label")}</span>
                </span>
                {draftRecurrence && (
                  <span className="truncate font-mono text-[11px] text-primary">
                    {formatRecurrenceLabel(draftRecurrence, locale)}
                    {(() => {
                      const anchor = editDueDate || dateWithOffset(0);
                      const next = getNextRecurrenceDate(
                        anchor,
                        draftRecurrence,
                        anchor
                      );
                      return next
                        ? ` · ${t("recurrence.nextOccurrence", { date: next })}`
                        : "";
                    })()}
                  </span>
                )}
              </div>

              <div className="grid grid-cols-6 gap-1">
                {RECURRENCE_FREQ_OPTIONS.map((opt) => {
                  const active = editRecFreq === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => handleSelectRecFreq(opt.id)}
                      className={`rounded-md py-1 text-[11px] font-medium transition-colors ${
                        active
                          ? "bg-primary text-primary-foreground shadow-sm"
                          : "bg-muted/60 text-muted-foreground hover:bg-accent hover:text-foreground"
                      }`}
                    >
                      {t(opt.labelKey)}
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
                            onClick={() => toggleRecWeekday(day)}
                            className={`rounded-md border py-1 text-[11px] font-medium transition-colors ${
                              selected
                                ? "border-primary/60 bg-primary/15 text-primary"
                                : "border-border/60 bg-background/60 text-muted-foreground hover:bg-accent hover:text-foreground"
                            }`}
                          >
                            {isEn ? WEEKDAY_SHORT_EN[day] : WEEKDAY_SHORT_ZH[day]}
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
                          onChange={(e) => {
                            const v = Math.max(
                              1,
                              Math.min(99, parseInt(e.target.value || "1", 10) || 1)
                            );
                            setEditRecInterval(v);
                          }}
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

            {editDueDate && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-border/70 bg-surface/60 px-2.5 py-1.5">
                <label className="flex items-center gap-2 text-xs text-foreground cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={editSyncToCalendar === true}
                    onChange={(e) =>
                      setEditSyncToCalendar(e.target.checked ? true : false)
                    }
                    className="h-3.5 w-3.5 accent-primary"
                  />
                  <CalendarCheck2 className="h-3.5 w-3.5 text-primary" />
                  <span>同步此日程到系统日历</span>
                </label>
                <button
                  type="button"
                  disabled={!editTitle.trim()}
                  onClick={() => {
                    if (!editDueDate || !editTitle.trim()) return;
                    void exportEventsToIcs({
                      events: [
                        {
                          uid: `shibaplan-task-${task?.id ?? "draft"}`,
                          summary: editTitle.trim(),
                          description: editNotes.trim() || undefined,
                          dueDate: editDueDate,
                          startTime: editStartTime || undefined,
                          durationMinutes:
                            computeDurationFromTimes(
                              editStartTime || undefined,
                              editEndTime || undefined
                            ) ??
                            (task?.estimatedMinutes || 60),
                          reminderMinutes: 15,
                          allDayReminderHour: 9,
                          completed: task?.status === "done",
                          sourceKind: "task",
                          rrule: toIcsRrule(
                            draftRecurrence,
                            Boolean(editStartTime)
                          ),
                        },
                      ],
                      filename: `${editDueDate}-${editTitle.trim().slice(0, 24)}.ics`,
                      openAfter: true,
                    });
                  }}
                  className="inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-40"
                  title="导出单条 .ics 文件并添加到系统日历"
                >
                  <Download className="h-3 w-3" />
                  导出 .ics
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 pt-2">
            <Button type="button" variant="ghost" onClick={onClose}>
              {t("common.cancel")}
            </Button>
            <Button type="submit">{t("common.save")}</Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
};
