import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  Check,
  ChevronDown,
  ChevronRight,
  CornerDownRight,
  ImagePlus,
  ListTodo,
  Network,
  Plus,
  Trash2,
} from "lucide-react";
import {
  addChildNode,
  addSiblingNode,
  countDescendants,
  deleteNodeById,
  findNodeById,
  findParentAndIndex,
  flattenVisibleNodeIds,
  getNodePath,
  indentNodeById,
  isDescendantOf,
  MindMapNode,
  moveNodeOrder,
  moveNodeToTarget,
  outdentNodeById,
  removeImageFromNode,
  toggleNodeCheckbox,
  toggleNodeTaskKind,
  updateNodeById,
} from "../../lib/mindmap";
import {
  extractImageFilesFromTransfer,
  ImageLightbox,
  MindMapImageThumb,
  renderCompactInlineMarkdown,
} from "./MindMapImage";

interface OutlineEditorProps {
  tree: MindMapNode;
  selectedId: string | null;
  focusedRootId: string | null;
  collapsedIds: Set<string>;
  customDataDir?: string;
  compact?: boolean;
  onSelectNode: (id: string) => void;
  onFocusRootChange: (id: string | null) => void;
  onToggleCollapse: (id: string) => void;
  onExpandNode?: (id: string) => void;
  onCommitTree: (
    nextTree: MindMapNode,
    opts?: { coalesce?: boolean; selectId?: string }
  ) => void;
  onInsertImageFiles: (targetNodeId: string, files: File[]) => Promise<void>;
  onSwitchToMindMap?: () => void;
  onUndo?: () => void;
  onRedo?: () => void;
}

const HAS_INLINE_MD_RE = /(\*\*|__|~~|==|`[^`]+`|\[[^\]]+\]\(|https?:\/\/|<u>|\*[^*\s])/;

const AutoGrowInput: React.FC<{
  value: string;
  placeholder?: string;
  inputRef: (el: HTMLTextAreaElement | null) => void;
  className?: string;
  onFocus: () => void;
  onBlur: () => void;
  onChange: (val: string) => void;
  onKeyDown: (e: React.KeyboardEvent<HTMLTextAreaElement>) => void;
  onPaste: (e: React.ClipboardEvent<HTMLTextAreaElement>) => void;
}> = ({
  value,
  placeholder,
  inputRef,
  className = "",
  onFocus,
  onBlur,
  onChange,
  onKeyDown,
  onPaste,
}) => {
  const localRef = useRef<HTMLTextAreaElement | null>(null);

  const syncHeight = useCallback(() => {
    const el = localRef.current;
    if (!el) return;
    el.style.height = "0px";
    el.style.height = `${Math.max(22, el.scrollHeight)}px`;
  }, []);

  useLayoutEffect(() => {
    syncHeight();
  }, [value, syncHeight]);

  return (
    <textarea
      ref={(el) => {
        localRef.current = el;
        inputRef(el);
      }}
      rows={1}
      value={value}
      placeholder={placeholder}
      onFocus={onFocus}
      onBlur={onBlur}
      onChange={(e) => {
        onChange(e.target.value);
        syncHeight();
      }}
      onKeyDown={onKeyDown}
      onPaste={onPaste}
      className={`block w-full resize-none overflow-hidden bg-transparent leading-[1.55] text-foreground placeholder:text-muted-foreground/45 focus:outline-none ${className}`}
    />
  );
};

export const OutlineEditor: React.FC<OutlineEditorProps> = ({
  tree,
  selectedId,
  focusedRootId,
  collapsedIds,
  customDataDir,
  compact = false,
  onSelectNode,
  onFocusRootChange,
  onToggleCollapse,
  onExpandNode,
  onCommitTree,
  onInsertImageFiles,
  onSwitchToMindMap,
  onUndo,
  onRedo,
}) => {
  const activeRoot = useMemo(() => {
    if (focusedRootId && focusedRootId !== tree.id) {
      const found = findNodeById(tree, focusedRootId);
      if (found) return found;
    }
    return tree;
  }, [tree, focusedRootId]);

  const breadcrumbs = useMemo(() => {
    if (activeRoot.id === tree.id) return [];
    return getNodePath(tree, activeRoot.id);
  }, [tree, activeRoot.id]);

  const visibleIds = useMemo(
    () => flattenVisibleNodeIds(activeRoot, collapsedIds, false),
    [activeRoot, collapsedIds]
  );

  const inputRefs = useRef<Map<string, HTMLTextAreaElement>>(new Map());
  const pendingFocusRef = useRef<{ id: string; caret?: "start" | "end" | number } | null>(
    null
  );
  const filePickerRef = useRef<HTMLInputElement>(null);
  const fileTargetIdRef = useRef<string>(tree.id);

  const [focusedInputId, setFocusedInputId] = useState<string | null>(null);
  const [zoomImage, setZoomImage] = useState<{ src: string; alt: string } | null>(
    null
  );
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [dropHint, setDropHint] = useState<{
    targetId: string;
    placement: "before" | "after" | "inside";
  } | null>(null);
  const [fileDropNodeId, setFileDropNodeId] = useState<string | null>(null);

  const focusNodeInput = useCallback(
    (id: string, caret: "start" | "end" | number = "end") => {
      pendingFocusRef.current = { id, caret };
      setFocusedInputId(id);
      onSelectNode(id);
      window.requestAnimationFrame(() => {
        const el = inputRefs.current.get(id);
        if (el) {
          el.focus();
          const pos =
            caret === "start"
              ? 0
              : caret === "end"
              ? el.value.length
              : Math.max(0, Math.min(caret, el.value.length));
          el.setSelectionRange(pos, pos);
          pendingFocusRef.current = null;
        }
      });
    },
    [onSelectNode]
  );

  useEffect(() => {
    if (!pendingFocusRef.current) return;
    const req = pendingFocusRef.current;
    const el = inputRefs.current.get(req.id);
    if (el) {
      pendingFocusRef.current = null;
      el.focus();
      const pos =
        req.caret === "start"
          ? 0
          : req.caret === "end" || req.caret === undefined
          ? el.value.length
          : Math.max(0, Math.min(req.caret, el.value.length));
      el.setSelectionRange(pos, pos);
    }
  });

  const triggerPickImageForNode = (nodeId: string) => {
    fileTargetIdRef.current = nodeId;
    filePickerRef.current?.click();
  };

  const handlePickedFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files;
    if (!list || list.length === 0) return;
    const files = Array.from(list).filter(
      (f) =>
        f.type.startsWith("image/") ||
        /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i.test(f.name)
    );
    if (files.length > 0) {
      void onInsertImageFiles(fileTargetIdRef.current, files);
    }
    e.target.value = "";
  };

  const handleAddTopNode = () => {
    const { nextTree, newNodeId } = addChildNode(tree, activeRoot.id, "");
    onCommitTree(nextTree, { selectId: newNodeId });
    focusNodeInput(newNodeId, "start");
  };

  const handleNodeKeyDown = (
    node: MindMapNode,
    e: React.KeyboardEvent<HTMLTextAreaElement>
  ) => {
    if (e.nativeEvent.isComposing) return;
    const ta = e.currentTarget;
    const start = ta.selectionStart ?? 0;
    const end = ta.selectionEnd ?? start;
    const mod = e.ctrlKey || e.metaKey;
    const keyLower = e.key.toLowerCase();

    if (mod && !e.altKey) {
      if (keyLower === "z" && !e.shiftKey) {
        e.preventDefault();
        onUndo?.();
        return;
      }
      if (keyLower === "y" || (keyLower === "z" && e.shiftKey)) {
        e.preventDefault();
        onRedo?.();
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        const next =
          node.kind === "task"
            ? toggleNodeCheckbox(tree, node.id)
            : toggleNodeTaskKind(tree, node.id);
        onCommitTree(next, { selectId: node.id });
        return;
      }
      if (e.key === ".") {
        if (node.children.length > 0) {
          e.preventDefault();
          onToggleCollapse(node.id);
        }
        return;
      }
    }

    // Alt + ArrowUp / ArrowDown: reorder sibling
    if (e.altKey && !mod && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      const dir = e.key === "ArrowUp" ? -1 : 1;
      const next = moveNodeOrder(tree, node.id, dir);
      if (next !== tree) {
        onCommitTree(next, { selectId: node.id });
        focusNodeInput(node.id, start);
      }
      return;
    }

    // Tab / Shift+Tab: indent / outdent
    if (e.key === "Tab") {
      e.preventDefault();
      if (e.shiftKey) {
        const next = outdentNodeById(tree, node.id, activeRoot.id);
        if (next !== tree) {
          onCommitTree(next, { selectId: node.id });
          focusNodeInput(node.id, start);
        }
      } else {
        const info = findParentAndIndex(tree, node.id);
        if (info && info.index > 0) {
          const prevSib = info.parent.children[info.index - 1];
          onExpandNode?.(prevSib.id);
          const next = indentNodeById(tree, node.id);
          if (next !== tree) {
            onCommitTree(next, { selectId: node.id });
            focusNodeInput(node.id, start);
          }
        }
      }
      return;
    }

    // Enter: split or add sibling / child (classic Mubu behavior)
    if (e.key === "Enter" && !e.shiftKey && !mod && !e.altKey) {
      e.preventDefault();
      const val = ta.value;

      // Empty indented node -> outdent first
      if (!val.trim() && node.images.length === 0 && node.children.length === 0) {
        const info = findParentAndIndex(tree, node.id);
        if (info && info.parent.id !== activeRoot.id) {
          const outdented = outdentNodeById(tree, node.id, activeRoot.id);
          if (outdented !== tree) {
            onCommitTree(outdented, { selectId: node.id });
            focusNodeInput(node.id, "start");
            return;
          }
        }
      }

      const before = val.slice(0, start);
      const after = val.slice(end);
      const isExpandedParent =
        node.children.length > 0 && !collapsedIds.has(node.id);

      if (isExpandedParent && start === val.length && start === end) {
        // Insert as first child of expanded parent (exact Mubu behavior!)
        const newChild: MindMapNode = {
          id: `mm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
          kind: "bullet",
          text: "",
          images: [],
          children: [],
        };
        const next = updateNodeById(tree, node.id, (n) => ({
          ...n,
          children: [newChild, ...n.children],
        }));
        onCommitTree(next, { selectId: newChild.id });
        focusNodeInput(newChild.id, "start");
        return;
      }

      const updatedCurrent = updateNodeById(tree, node.id, (n) => ({
        ...n,
        text: before,
      }));
      const { nextTree, newNodeId } = addSiblingNode(
        updatedCurrent,
        node.id,
        "after",
        after
      );
      onCommitTree(nextTree, { selectId: newNodeId });
      focusNodeInput(newNodeId, "start");
      return;
    }

    // Backspace at position 0
    if (e.key === "Backspace" && start === 0 && end === 0) {
      if (node.kind === "task") {
        e.preventDefault();
        const next = toggleNodeTaskKind(tree, node.id);
        onCommitTree(next, { selectId: node.id });
        focusNodeInput(node.id, "start");
        return;
      }

      if (!node.text && node.images.length === 0 && node.children.length === 0) {
        e.preventDefault();
        const visIdx = visibleIds.indexOf(node.id);
        const prevId = visIdx > 0 ? visibleIds[visIdx - 1] : null;
        const { nextTree, fallbackSelectedId } = deleteNodeById(tree, node.id);
        onCommitTree(nextTree, { selectId: prevId ?? fallbackSelectedId });
        if (prevId) focusNodeInput(prevId, "end");
        return;
      }

      // Merge text into previous sibling if both are simple leaves
      const info = findParentAndIndex(tree, node.id);
      if (info && info.index > 0 && node.children.length === 0) {
        const prevSib = info.parent.children[info.index - 1];
        if (prevSib.children.length === 0) {
          e.preventDefault();
          const joinPos = prevSib.text.length;
          const merged = updateNodeById(tree, prevSib.id, (p) => ({
            ...p,
            text: `${p.text}${node.text}`,
            images: [...p.images, ...node.images],
          }));
          const { nextTree } = deleteNodeById(merged, node.id);
          onCommitTree(nextTree, { selectId: prevSib.id });
          focusNodeInput(prevSib.id, joinPos);
          return;
        }
      }
    }

    // ArrowUp / ArrowDown navigation across outline rows
    if (e.key === "ArrowUp" && !e.shiftKey && !mod && !e.altKey) {
      const hasNewlineBefore = ta.value.slice(0, start).includes("\n");
      if (!hasNewlineBefore) {
        const idx = visibleIds.indexOf(node.id);
        if (idx > 0) {
          e.preventDefault();
          focusNodeInput(visibleIds[idx - 1], "end");
        }
      }
      return;
    }

    if (e.key === "ArrowDown" && !e.shiftKey && !mod && !e.altKey) {
      const hasNewlineAfter = ta.value.slice(end).includes("\n");
      if (!hasNewlineAfter) {
        const idx = visibleIds.indexOf(node.id);
        if (idx >= 0 && idx < visibleIds.length - 1) {
          e.preventDefault();
          focusNodeInput(visibleIds[idx + 1], "start");
        }
      }
    }
  };

  const renderOutlineNode = (node: MindMapNode, depth: number): React.ReactNode => {
    const isSelected = selectedId === node.id;
    const isFocused = focusedInputId === node.id;
    const hasChildren = node.children.length > 0;
    const isCollapsed = collapsedIds.has(node.id);
    const hiddenCount = isCollapsed ? countDescendants(node) : 0;
    const isHeading = node.kind === "heading";
    const isTask = node.kind === "task";
    const isCodeOrTable =
      node.kind === "code" || node.kind === "table" || node.kind === "details";
    const showRichView =
      !isFocused &&
      Boolean(node.text.trim()) &&
      HAS_INLINE_MD_RE.test(node.text);

    const isDropBefore =
      dropHint?.targetId === node.id && dropHint.placement === "before";
    const isDropAfter =
      dropHint?.targetId === node.id && dropHint.placement === "after";
    const isDropInside =
      dropHint?.targetId === node.id && dropHint.placement === "inside";
    const isFileDrop = fileDropNodeId === node.id;

    return (
      <div key={node.id} className="relative">
        {isDropBefore && (
          <div className="pointer-events-none absolute -top-0.5 left-5 right-2 z-20 h-0.5 rounded-full bg-primary" />
        )}

        <div
          onDragOver={(e) => {
            const hasFiles = e.dataTransfer.types.includes("Files");
            const hasNode = e.dataTransfer.types.includes(
              "application/x-shibaplan-mm-node"
            );
            if (!hasFiles && !hasNode) return;
            e.preventDefault();
            e.stopPropagation();

            if (hasFiles) {
              e.dataTransfer.dropEffect = "copy";
              if (fileDropNodeId !== node.id) setFileDropNodeId(node.id);
              return;
            }

            if (
              draggingNodeId &&
              (draggingNodeId === node.id ||
                isDescendantOf(tree, draggingNodeId, node.id))
            ) {
              return;
            }
            const rect = e.currentTarget.getBoundingClientRect();
            const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
            const placement: "before" | "after" | "inside" =
              relY < 0.28 ? "before" : relY > 0.72 ? "after" : "inside";
            setDropHint({ targetId: node.id, placement });
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              if (fileDropNodeId === node.id) setFileDropNodeId(null);
              if (dropHint?.targetId === node.id) setDropHint(null);
            }
          }}
          onDrop={(e) => {
            e.preventDefault();
            e.stopPropagation();
            const files = extractImageFilesFromTransfer(e.dataTransfer);
            setFileDropNodeId(null);
            const hint = dropHint;
            setDropHint(null);
            setDraggingNodeId(null);

            if (files.length > 0) {
              void onInsertImageFiles(node.id, files);
              return;
            }

            const srcId = e.dataTransfer.getData(
              "application/x-shibaplan-mm-node"
            );
            if (
              srcId &&
              srcId !== node.id &&
              !isDescendantOf(tree, srcId, node.id)
            ) {
              const placement = hint?.targetId === node.id ? hint.placement : "after";
              if (placement === "inside") onExpandNode?.(node.id);
              const next = moveNodeToTarget(tree, srcId, node.id, placement);
              if (next !== tree) {
                onCommitTree(next, { selectId: srcId });
              }
            }
          }}
          onClick={(e) => {
            e.stopPropagation();
            onSelectNode(node.id);
          }}
          className={`group/row relative flex items-start gap-1 rounded-md px-1.5 py-1 transition-colors ${
            isFileDrop || isDropInside
              ? "bg-primary/12 ring-1 ring-primary/50"
              : isSelected
              ? "bg-foreground/[0.045]"
              : "hover:bg-foreground/[0.025]"
          } ${draggingNodeId === node.id ? "opacity-45" : ""}`}
        >
          {/* Collapse Chevron */}
          <button
            type="button"
            tabIndex={-1}
            onClick={(e) => {
              e.stopPropagation();
              if (hasChildren) onToggleCollapse(node.id);
            }}
            title={isCollapsed ? "展开子节点" : "折叠子节点"}
            className={`mt-[3px] flex h-4 w-4 shrink-0 items-center justify-center rounded text-muted-foreground/70 transition-all hover:bg-accent hover:text-foreground ${
              hasChildren
                ? isCollapsed
                  ? "opacity-100 text-primary"
                  : "opacity-0 group-hover/row:opacity-100"
                : "pointer-events-none opacity-0"
            }`}
          >
            {isCollapsed ? (
              <ChevronRight className="h-3.5 w-3.5" />
            ) : (
              <ChevronDown className="h-3.5 w-3.5" />
            )}
          </button>

          {/* Bullet Dot (drag handle + click to zoom/focus into branch like Mubu) */}
          <div className="mt-[3px] flex h-4 w-4 shrink-0 items-center justify-center">
            {isTask ? (
              <button
                type="button"
                tabIndex={-1}
                onClick={(e) => {
                  e.stopPropagation();
                  onCommitTree(toggleNodeCheckbox(tree, node.id), {
                    selectId: node.id,
                  });
                }}
                aria-label={node.checked ? "取消完成" : "标记完成"}
                className={`flex h-3.5 w-3.5 items-center justify-center rounded-[3.5px] border transition-colors ${
                  node.checked
                    ? "border-primary bg-primary text-primary-foreground"
                    : "border-muted-foreground/55 bg-background hover:border-primary"
                }`}
              >
                {node.checked && <Check className="h-2.5 w-2.5 stroke-[2.75]" />}
              </button>
            ) : (
              <button
                type="button"
                tabIndex={-1}
                draggable
                onDragStart={(e) => {
                  e.dataTransfer.setData(
                    "application/x-shibaplan-mm-node",
                    node.id
                  );
                  e.dataTransfer.effectAllowed = "move";
                  setDraggingNodeId(node.id);
                }}
                onDragEnd={() => {
                  setDraggingNodeId(null);
                  setDropHint(null);
                }}
                onClick={(e) => {
                  e.stopPropagation();
                  onFocusRootChange(node.id);
                }}
                title="点击聚焦此分支 · 拖拽调整层级顺序"
                className={`flex h-4 w-4 cursor-grab items-center justify-center rounded-full transition-all active:cursor-grabbing ${
                  isCollapsed
                    ? "bg-primary/20 ring-1 ring-primary/45"
                    : "hover:bg-primary/15"
                }`}
              >
                <span
                  className={`block rounded-full transition-colors ${
                    isHeading
                      ? "h-2 w-2 bg-primary"
                      : isCollapsed
                      ? "h-1.5 w-1.5 bg-primary"
                      : "h-1.5 w-1.5 bg-muted-foreground/70 group-hover/row:bg-primary"
                  }`}
                />
              </button>
            )}
          </div>

          {/* Node Content + Images */}
          <div className="min-w-0 flex-1">
            <div className="flex items-start gap-1.5">
              {showRichView ? (
                <div
                  onClick={(e) => {
                    e.stopPropagation();
                    focusNodeInput(node.id, "end");
                  }}
                  className={`min-h-[22px] min-w-0 flex-1 cursor-text break-words leading-[1.55] select-text ${
                    isHeading
                      ? node.headingLevel === 1
                        ? "text-[15px] font-semibold text-foreground"
                        : "text-[14px] font-semibold text-foreground"
                      : isTask && node.checked
                      ? "text-[13.5px] text-muted-foreground line-through"
                      : isCodeOrTable
                      ? "font-mono text-[12.5px] text-muted-foreground"
                      : compact
                      ? "text-[12.5px] text-foreground"
                      : "text-[13.5px] text-foreground"
                  }`}
                >
                  {renderCompactInlineMarkdown(node.text, `ol-${node.id}`)}
                </div>
              ) : (
                <AutoGrowInput
                  value={node.text}
                  placeholder={
                    node.images.length > 0
                      ? "补充图片说明（可选）..."
                      : "输入主题内容..."
                  }
                  inputRef={(el) => {
                    if (el) inputRefs.current.set(node.id, el);
                    else inputRefs.current.delete(node.id);
                  }}
                  className={
                    isHeading
                      ? node.headingLevel === 1
                        ? "text-[15px] font-semibold"
                        : "text-[14px] font-semibold"
                      : isTask && node.checked
                      ? "text-[13.5px] text-muted-foreground line-through"
                      : isCodeOrTable
                      ? "font-mono text-[12.5px] text-muted-foreground"
                      : compact
                      ? "text-[12.5px]"
                      : "text-[13.5px]"
                  }
                  onFocus={() => {
                    setFocusedInputId(node.id);
                    onSelectNode(node.id);
                  }}
                  onBlur={() => {
                    setFocusedInputId((cur) => (cur === node.id ? null : cur));
                  }}
                  onChange={(val) => {
                    const next = updateNodeById(tree, node.id, (n) => ({
                      ...n,
                      text: val,
                      // If user edits a code/table summary text, keep rawLines synced only if unchanged
                      rawLines:
                        n.kind === "code" || n.kind === "table" || n.kind === "details"
                          ? undefined
                          : n.rawLines,
                      kind:
                        n.kind === "code" || n.kind === "table" || n.kind === "details"
                          ? "bullet"
                          : n.kind,
                    }));
                    onCommitTree(next, { coalesce: true, selectId: node.id });
                  }}
                  onKeyDown={(e) => handleNodeKeyDown(node, e)}
                  onPaste={(e) => {
                    const files = extractImageFilesFromTransfer(e.clipboardData);
                    if (files.length > 0) {
                      e.preventDefault();
                      e.stopPropagation();
                      void onInsertImageFiles(node.id, files);
                    }
                  }}
                />
              )}

              {isCollapsed && hiddenCount > 0 && (
                <button
                  type="button"
                  tabIndex={-1}
                  onClick={(e) => {
                    e.stopPropagation();
                    onToggleCollapse(node.id);
                  }}
                  className="mt-0.5 shrink-0 rounded-full bg-primary/12 px-1.5 py-0.5 font-mono text-[10px] font-medium text-primary hover:bg-primary/20"
                >
                  +{hiddenCount}
                </button>
              )}
            </div>

            {/* Attached Node Images */}
            {node.images.length > 0 && (
              <div className="mt-1.5 flex flex-wrap items-start gap-2">
                {node.images.map((img, idx) => (
                  <MindMapImageThumb
                    key={`${img.src}-${idx}`}
                    image={img}
                    customDataDir={customDataDir}
                    maxWidth={compact ? 140 : 240}
                    maxHeight={compact ? 110 : 180}
                    onZoom={(src, alt) => setZoomImage({ src, alt })}
                    onRemove={() => {
                      const next = removeImageFromNode(tree, node.id, idx);
                      onCommitTree(next, { selectId: node.id });
                    }}
                  />
                ))}
              </div>
            )}
          </div>

          {/* Hover Quick Actions */}
          <div className="mt-0.5 flex shrink-0 items-center gap-0.5 opacity-0 transition-opacity group-hover/row:opacity-100">
            <button
              type="button"
              tabIndex={-1}
              title="插入图片到此节点（也可 Ctrl+V 粘贴或拖入）"
              onClick={(e) => {
                e.stopPropagation();
                triggerPickImageForNode(node.id);
              }}
              className="flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <ImagePlus className="h-3 w-3" />
            </button>
            <button
              type="button"
              tabIndex={-1}
              title="添加子节点"
              onClick={(e) => {
                e.stopPropagation();
                onExpandNode?.(node.id);
                const { nextTree, newNodeId } = addChildNode(tree, node.id, "");
                onCommitTree(nextTree, { selectId: newNodeId });
                focusNodeInput(newNodeId, "start");
              }}
              className="flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
            >
              <CornerDownRight className="h-3 w-3" />
            </button>
            {!compact && (
              <button
                type="button"
                tabIndex={-1}
                title={isTask ? "转为普通列表项" : "转为待办项 (Ctrl+Enter)"}
                onClick={(e) => {
                  e.stopPropagation();
                  onCommitTree(toggleNodeTaskKind(tree, node.id), {
                    selectId: node.id,
                  });
                }}
                className={`flex h-5 w-5 items-center justify-center rounded transition-colors ${
                  isTask
                    ? "text-primary hover:bg-primary/15"
                    : "text-muted-foreground hover:bg-accent hover:text-foreground"
                }`}
              >
                <ListTodo className="h-3 w-3" />
              </button>
            )}
            <button
              type="button"
              tabIndex={-1}
              title="删除节点"
              onClick={(e) => {
                e.stopPropagation();
                const { nextTree, fallbackSelectedId } = deleteNodeById(
                  tree,
                  node.id
                );
                onCommitTree(nextTree, { selectId: fallbackSelectedId });
              }}
              className="flex h-5 w-5 items-center justify-center rounded text-muted-foreground hover:bg-destructive/15 hover:text-destructive"
            >
              <Trash2 className="h-3 w-3" />
            </button>
          </div>
        </div>

        {isDropAfter && (
          <div className="pointer-events-none absolute -bottom-0.5 left-5 right-2 z-20 h-0.5 rounded-full bg-primary" />
        )}

        {/* Children with Mubu Vertical Guide Line */}
        {hasChildren && !isCollapsed && (
          <div
            className={`${
              compact ? "ml-[14px] pl-2.5" : "ml-[22px] pl-3.5"
            } border-l border-border/55 space-y-0.5`}
          >
            {node.children.map((child) => renderOutlineNode(child, depth + 1))}
          </div>
        )}
      </div>
    );
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      {/* Compact Mubu Outline Sub-Bar (full mode only, or breadcrumb bar when zoomed) */}
      {(!compact || breadcrumbs.length > 0) && (
        <div className="flex min-h-8 shrink-0 flex-wrap items-center justify-between gap-2 border-b border-border/50 bg-surface/20 px-4 py-1 text-xs">
          <div className="flex min-w-0 items-center gap-1 overflow-x-auto no-scrollbar">
            {breadcrumbs.length > 0 ? (
              breadcrumbs.map((crumb, idx) => {
                const isLast = idx === breadcrumbs.length - 1;
                return (
                  <React.Fragment key={crumb.id}>
                    {idx > 0 && (
                      <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground/60" />
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        onFocusRootChange(idx === 0 ? null : crumb.id)
                      }
                      className={`max-w-[140px] truncate rounded px-1.5 py-0.5 text-xs transition-colors ${
                        isLast
                          ? "font-medium text-foreground"
                          : "text-muted-foreground hover:bg-accent hover:text-foreground"
                      }`}
                    >
                      {crumb.text.trim() || (idx === 0 ? "全部主题" : "未命名")}
                    </button>
                  </React.Fragment>
                );
              })
            ) : (
              <span className="text-[11.5px] text-muted-foreground">
                大纲笔记 ·{" "}
                <kbd className="rounded bg-muted px-1 py-px font-mono text-[10px]">
                  Enter
                </kbd>{" "}
                新增 ·{" "}
                <kbd className="rounded bg-muted px-1 py-px font-mono text-[10px]">
                  Tab
                </kbd>{" "}
                缩进 · 点击圆点聚焦分支 ·{" "}
                <kbd className="rounded bg-muted px-1 py-px font-mono text-[10px]">
                  Ctrl+V
                </kbd>{" "}
                贴图
              </span>
            )}
          </div>

          {!compact && (
            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() =>
                  triggerPickImageForNode(selectedId ?? activeRoot.id)
                }
                className="inline-flex h-6 items-center gap-1 rounded-md border border-border/70 bg-background/80 px-2 text-[11.5px] text-foreground transition-colors hover:border-primary/40 hover:bg-accent/60"
              >
                <ImagePlus className="h-3 w-3 text-primary" />
                <span>插入图片</span>
              </button>
              {onSwitchToMindMap && (
                <button
                  type="button"
                  onClick={onSwitchToMindMap}
                  className="inline-flex h-6 items-center gap-1 rounded-md border border-primary/35 bg-primary/12 px-2.5 text-[11.5px] font-medium text-primary transition-colors hover:bg-primary/20"
                >
                  <Network className="h-3 w-3" />
                  <span>一键思维导图</span>
                </button>
              )}
            </div>
          )}
        </div>
      )}

      {/* Scrollable Outline Tree Document */}
      <div
        className={`min-h-0 flex-1 overflow-y-auto ${
          compact ? "px-2.5 py-2.5" : "px-6 py-5"
        }`}
      >
        <div className={compact ? "space-y-0.5" : "mx-auto max-w-3xl space-y-1"}>
          {/* Focused Subtree Header */}
          {breadcrumbs.length > 0 && (
            <div className="mb-3 flex items-center justify-between border-b border-border/50 pb-2">
              <h2 className="text-base font-semibold text-foreground">
                {activeRoot.text.trim() || "未命名分支"}
              </h2>
              <button
                type="button"
                onClick={() => onFocusRootChange(null)}
                className="rounded px-2 py-0.5 text-[11px] text-muted-foreground hover:bg-accent hover:text-foreground"
              >
                返回全部
              </button>
            </div>
          )}

          {/* Root / Focused Node Cover Images */}
          {activeRoot.images.length > 0 && (
            <div className="mb-3 flex flex-wrap items-start gap-2 pl-2">
              {activeRoot.images.map((img, idx) => (
                <MindMapImageThumb
                  key={`root-img-${img.src}-${idx}`}
                  image={img}
                  customDataDir={customDataDir}
                  maxWidth={compact ? 160 : 280}
                  maxHeight={compact ? 120 : 200}
                  onZoom={(src, alt) => setZoomImage({ src, alt })}
                  onRemove={() => {
                    const next = removeImageFromNode(tree, activeRoot.id, idx);
                    onCommitTree(next, { selectId: activeRoot.id });
                  }}
                />
              ))}
            </div>
          )}

          {/* Tree Rows */}
          {activeRoot.children.length === 0 ? (
            <div className="rounded-lg border border-dashed border-border/70 px-4 py-8 text-center">
              <p className="text-xs text-muted-foreground">
                还没有主题节点，点击下方按钮开始大纲记录
              </p>
              <button
                type="button"
                onClick={handleAddTopNode}
                className="mt-3 inline-flex items-center gap-1 rounded-md bg-primary/12 px-3 py-1.5 text-xs font-medium text-primary transition-colors hover:bg-primary/20"
              >
                <Plus className="h-3.5 w-3.5" />
                <span>添加第一个主题</span>
              </button>
            </div>
          ) : (
            <div className="space-y-0.5">
              {activeRoot.children.map((child) => renderOutlineNode(child, 0))}
            </div>
          )}

          {/* Bottom Click-to-Add Row */}
          {activeRoot.children.length > 0 && (
            <button
              type="button"
              onClick={handleAddTopNode}
              className="mt-2 inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs text-muted-foreground/75 transition-colors hover:bg-accent/60 hover:text-foreground"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>添加主题</span>
            </button>
          )}
        </div>
      </div>

      <input
        ref={filePickerRef}
        type="file"
        accept="image/*"
        multiple
        onChange={handlePickedFiles}
        className="hidden"
      />

      <ImageLightbox image={zoomImage} onClose={() => setZoomImage(null)} />
    </div>
  );
};
