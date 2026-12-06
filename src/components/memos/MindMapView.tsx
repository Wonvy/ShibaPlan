import React, {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { createPortal } from "react-dom";
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalDistributeCenter,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalDistributeCenter,
  ArrowDownToLine,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpToLine,
  BoxSelect,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronsDownUp,
  ChevronsUpDown,
  Copy,
  CornerDownRight,
  Crosshair,
  Download,
  FolderPlus,
  GitBranch,
  Hand,
  HelpCircle,
  Image as ImageIcon,
  ImagePlus,
  LayoutGrid,
  Link2,
  ListTodo,
  ListTree,
  Magnet,
  Maximize2,
  Minus,
  Network,
  PanelLeft,
  Pencil,
  Plus,
  Redo2,
  RefreshCw,
  SlidersHorizontal,
  Trash2,
  Undo2,
  Ungroup,
  Waypoints,
  X,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import type {
  MindMapAnchor,
  MindMapCanvasImage,
  MindMapConnection,
  MindMapEndpointKind,
  MindMapGroup,
  MindMapGroupColor,
  MindMapImageSource,
  MindMapLayout,
  MindMapStyle,
} from "../../types";
import {
  addChildNode,
  addSiblingNode,
  ALL_8_ANCHORS,
  BoxRect,
  buildMindMapExportSvg,
  collectAllCollapsibleIds,
  computeConnectionBezier,
  computeMindMapLayout,
  deleteNodeById,
  findNearestAnchorOnRect,
  findNodeById,
  findParentAndIndex,
  getAnchorPoint,
  getCanvasImageHeight,
  getNodePath,
  IMAGE_SCALE_MAX_WIDTH,
  isDescendantOf,
  LayoutNode,
  MINDMAP_BRANCH_PALETTES,
  MindMapImageScale,
  MindMapNode,
  moveNodeOrder,
  moveNodeToTarget,
  pasteTextAsChildren,
  removeImageFromNode,
  toggleNodeCheckbox,
  toggleNodeTaskKind,
  updateNodeById,
} from "../../lib/mindmap";
import {
  getImmediateMemoImageSrc,
  resolveMemoImageSrc,
  uid,
} from "../../lib/storage";
import {
  extractImageFilesFromTransfer,
  extractImageSourcesFromTransfer,
  ImageLightbox,
  MindMapImageThumb,
  renderCompactInlineMarkdown,
  resolveImageToDataUrl,
} from "./MindMapImage";
import {
  ConnectTargetSnap,
  DEFAULT_CANVAS_IMG_WIDTH,
  LiveImageRect,
  MindMapCanvasImagesLayer,
  MindMapImageBatchDock,
} from "./MindMapCanvasImagesLayer";
import {
  AlignDistributeOp,
  computeAlignDistributeDeltas,
  computeSmartGuides,
  SmartGuideLine,
} from "../../lib/mindmapGuides";
import { OutlineEditor } from "./OutlineEditor";

const CONNECTION_COLOR_PRESETS = [
  { id: "primary", label: "主题色", value: "" },
  { id: "indigo", label: "靛蓝", value: "#6366f1" },
  { id: "sky", label: "天蓝", value: "#0ea5e9" },
  { id: "emerald", label: "翠绿", value: "#10b981" },
  { id: "amber", label: "琥珀", value: "#f59e0b" },
  { id: "rose", label: "玫瑰", value: "#f43f5e" },
] as const;

const GROUP_COLOR_PRESETS: {
  id: MindMapGroupColor;
  label: string;
  swatch: string;
  bg: string;
  border: string;
  headerBg: string;
  headerText: string;
}[] = [
  {
    id: "blue",
    label: "天蓝",
    swatch: "#0ea5e9",
    bg: "rgba(14, 165, 233, 0.06)",
    border: "rgba(14, 165, 233, 0.42)",
    headerBg: "rgba(14, 165, 233, 0.14)",
    headerText: "#0284c7",
  },
  {
    id: "emerald",
    label: "翠绿",
    swatch: "#10b981",
    bg: "rgba(16, 185, 129, 0.06)",
    border: "rgba(16, 185, 129, 0.42)",
    headerBg: "rgba(16, 185, 129, 0.14)",
    headerText: "#059669",
  },
  {
    id: "amber",
    label: "琥珀",
    swatch: "#f59e0b",
    bg: "rgba(245, 158, 11, 0.07)",
    border: "rgba(245, 158, 11, 0.44)",
    headerBg: "rgba(245, 158, 11, 0.15)",
    headerText: "#d97706",
  },
  {
    id: "violet",
    label: "紫罗兰",
    swatch: "#8b5cf6",
    bg: "rgba(139, 92, 246, 0.06)",
    border: "rgba(139, 92, 246, 0.42)",
    headerBg: "rgba(139, 92, 246, 0.14)",
    headerText: "#7c3aed",
  },
  {
    id: "rose",
    label: "玫瑰",
    swatch: "#f43f5e",
    bg: "rgba(244, 63, 94, 0.06)",
    border: "rgba(244, 63, 94, 0.40)",
    headerBg: "rgba(244, 63, 94, 0.14)",
    headerText: "#e11d48",
  },
  {
    id: "slate",
    label: "中性灰",
    swatch: "#64748b",
    bg: "rgba(100, 116, 139, 0.06)",
    border: "rgba(100, 116, 139, 0.38)",
    headerBg: "rgba(100, 116, 139, 0.13)",
    headerText: "#475569",
  },
];

function getGroupColorStyle(color?: MindMapGroupColor) {
  return (
    GROUP_COLOR_PRESETS.find((c) => c.id === color) ?? GROUP_COLOR_PRESETS[0]
  );
}

interface MindMapViewProps {
  memoId: string;
  memoTitle: string;
  tree: MindMapNode;
  canvasImages: MindMapCanvasImage[];
  connections: MindMapConnection[];
  nodeOffsets: Record<string, { dx: number; dy: number }>;
  groups: MindMapGroup[];
  layout: MindMapLayout;
  styleMode: MindMapStyle;
  customDataDir?: string;
  canUndo: boolean;
  canRedo: boolean;
  savingImage: boolean;
  onChangeLayout: (next: MindMapLayout) => void;
  onChangeStyle: (next: MindMapStyle) => void;
  onChangeTitle: (nextTitle: string) => void;
  onCommitTree: (
    nextTree: MindMapNode,
    opts?: { coalesce?: boolean; selectId?: string }
  ) => void;
  onCommitCanvasImages: (
    nextImages: MindMapCanvasImage[],
    opts?: { pushHistory?: boolean; coalesce?: boolean }
  ) => void;
  onCommitConnections: (
    nextConnections: MindMapConnection[],
    opts?: { pushHistory?: boolean; coalesce?: boolean }
  ) => void;
  onCommitNodeOffsets: (
    nextOffsets: Record<string, { dx: number; dy: number }>,
    opts?: { pushHistory?: boolean; coalesce?: boolean }
  ) => void;
  onCommitGroups: (
    nextGroups: MindMapGroup[],
    opts?: { pushHistory?: boolean; coalesce?: boolean }
  ) => void;
  onCommitCanvasBatch: (
    patch: {
      canvasImages?: MindMapCanvasImage[];
      connections?: MindMapConnection[];
      nodeOffsets?: Record<string, { dx: number; dy: number }>;
      groups?: MindMapGroup[];
    },
    opts?: { pushHistory?: boolean }
  ) => void;
  onInsertImageFiles: (targetNodeId: string, files: File[]) => Promise<void>;
  onInsertCanvasImageFiles: (
    files: File[],
    worldPos: { x: number; y: number },
    sources?: (MindMapImageSource | undefined)[]
  ) => Promise<string[]>;
  onUndo: () => void;
  onRedo: () => void;
  onNotify: (msg: string) => void;
}

const MIN_ZOOM = 0.25;
const MAX_ZOOM = 2.4;
const SPLIT_OUTLINE_KEY = "shibaplan_mindmap_split_outline";
const IMAGE_SCALE_KEY = "shibaplan_mindmap_image_scale";

function clampZoom(z: number): number {
  return Math.max(MIN_ZOOM, Math.min(MAX_ZOOM, Number(z.toFixed(3))));
}

function getInitialSplitOutline(): boolean {
  if (typeof window === "undefined") return false;
  return window.localStorage.getItem(SPLIT_OUTLINE_KEY) === "true";
}

function getInitialImageScale(): MindMapImageScale {
  if (typeof window === "undefined") return "md";
  const saved = window.localStorage.getItem(IMAGE_SCALE_KEY);
  if (saved === "sm" || saved === "md" || saved === "lg") return saved;
  return "md";
}

function getComputedThemeColors() {
  if (typeof window === "undefined") {
    return {
      bg: "#0b0c0f",
      card: "#14161c",
      fg: "#f4f6f8",
      muted: "#8b92a1",
      border: "#252932",
      primary: "#6366f1",
      primaryFg: "#ffffff",
    };
  }
  const probe = document.createElement("div");
  probe.style.display = "none";
  document.body.appendChild(probe);
  const readVar = (v: string, fallback: string) => {
    const raw = getComputedStyle(document.documentElement)
      .getPropertyValue(v)
      .trim();
    if (!raw) return fallback;
    probe.style.color = `hsl(${raw})`;
    const resolved = getComputedStyle(probe).color;
    return resolved || fallback;
  };
  const colors = {
    bg: readVar("--background", "#0b0c0f"),
    card: readVar("--card", "#14161c"),
    fg: readVar("--foreground", "#f4f6f8"),
    muted: readVar("--muted-foreground", "#8b92a1"),
    border: readVar("--border", "#252932"),
    primary: readVar("--primary", "#6366f1"),
    primaryFg: readVar("--primary-foreground", "#ffffff"),
  };
  probe.remove();
  return colors;
}

export const MindMapView: React.FC<MindMapViewProps> = ({
  memoId,
  memoTitle,
  tree,
  canvasImages,
  connections,
  nodeOffsets,
  groups,
  layout,
  styleMode,
  customDataDir,
  canUndo,
  canRedo,
  savingImage,
  onChangeLayout,
  onChangeStyle,
  onChangeTitle,
  onCommitTree,
  onCommitCanvasImages,
  onCommitConnections,
  onCommitNodeOffsets,
  onCommitGroups,
  onCommitCanvasBatch,
  onInsertImageFiles,
  onInsertCanvasImageFiles,
  onUndo,
  onRedo,
  onNotify,
}) => {
  const viewportRef = useRef<HTMLDivElement>(null);
  const filePickerRef = useRef<HTMLInputElement>(null);
  const fileTargetRef = useRef<
    { kind: "node"; nodeId: string } | { kind: "canvas" }
  >({ kind: "canvas" });

  const [selectedId, setSelectedId] = useState<string | null>("root");
  const [selectedNodeIds, setSelectedNodeIds] = useState<Set<string>>(
    () => new Set()
  );
  const [selectedImageIds, setSelectedImageIds] = useState<Set<string>>(
    () => new Set()
  );
  const [selectedGroupId, setSelectedGroupId] = useState<string | null>(null);
  const [editingGroupId, setEditingGroupId] = useState<string | null>(null);
  const [editingGroupTitle, setEditingGroupTitle] = useState<string>("");
  // Default: Left-click = directional marquee select, Middle-click = pan canvas.
  // Toggling panTool lets trackpad users pan with Left-click too.
  const [panTool, setPanTool] = useState<boolean>(false);
  const [marqueeRect, setMarqueeRect] = useState<{
    startX: number;
    startY: number;
    curX: number;
    curY: number;
  } | null>(null);
  const [marqueePreview, setMarqueePreview] = useState<{
    nodes: Set<string>;
    images: Set<string>;
  } | null>(null);
  const marqueeStateRef = useRef<{
    startClientX: number;
    startClientY: number;
    startLocalX: number;
    startLocalY: number;
    mode: "replace" | "add" | "subtract";
    baseImages: Set<string>;
    baseNodes: Set<string>;
    moved: boolean;
  } | null>(null);

  // Live group move/resize transform (moves group + all contained images + nodes at 60fps)
  const groupsRef = useRef(groups);
  groupsRef.current = groups;
  const [liveGroupTransform, setLiveGroupTransform] = useState<{
    groupId: string;
    x: number;
    y: number;
    width: number;
    height: number;
    dx: number;
    dy: number;
    containedNodeIds: string[];
    containedImageIds: string[];
  } | null>(null);
  const liveGroupTransformRef = useRef(liveGroupTransform);
  liveGroupTransformRef.current = liveGroupTransform;
  const groupDragRef = useRef<{
    mode: "move" | "resize";
    groupId: string;
    handle?: MindMapAnchor;
    startClientX: number;
    startClientY: number;
    orig: { x: number; y: number; width: number; height: number };
    containedNodeIds: string[];
    containedImageIds: string[];
    moved: boolean;
  } | null>(null);

  // PureRef Focus (F) camera restore ref
  const prevCameraBeforeFocusRef = useRef<{
    pan: { x: number; y: number };
    zoom: number;
  } | null>(null);

  // Image Source Editor modal state
  const [sourceEditorImgId, setSourceEditorImgId] = useState<string | null>(
    null
  );
  const [sourceUrlDraft, setSourceUrlDraft] = useState<string>("");
  const [sourceTitleDraft, setSourceTitleDraft] = useState<string>("");

  // Smart Alignment Guides toggle (persisted) + active guide lines
  const [smartGuidesEnabled, setSmartGuidesEnabled] = useState<boolean>(() => {
    if (typeof window !== "undefined") {
      const saved = window.localStorage.getItem("shibaplan:mindmap-smart-guides");
      if (saved === "0") return false;
    }
    return true;
  });
  const smartGuidesEnabledRef = useRef(smartGuidesEnabled);
  smartGuidesEnabledRef.current = smartGuidesEnabled;
  const [smartGuides, setSmartGuides] = useState<SmartGuideLine[]>([]);
  const [mixedAlignOpen, setMixedAlignOpen] = useState<boolean>(false);
  // Canvas dot-grid overlay (optional, default OFF for a clean PureRef-style canvas)
  const [showDotGrid, setShowDotGrid] = useState<boolean>(() => {
    if (typeof window !== "undefined") {
      return window.localStorage.getItem("shibaplan:mindmap-dot-grid") === "1";
    }
    return false;
  });
  const showDotGridRef = useRef(showDotGrid);
  showDotGridRef.current = showDotGrid;
  const [viewMenuOpen, setViewMenuOpen] = useState<boolean>(false);
  const [imageMenuOpen, setImageMenuOpen] = useState<boolean>(false);

  // Track pointer world coordinates for pasting images at the mouse cursor
  const lastPointerWorldRef = useRef<{
    x: number;
    y: number;
    inside: boolean;
  }>({ x: 0, y: 0, inside: false });
  const lastPasteAnchorRef = useRef<{
    x: number;
    y: number;
    streak: number;
  }>({ x: Number.NaN, y: Number.NaN, streak: 0 });
  const canvasImagesRef = useRef(canvasImages);
  canvasImagesRef.current = canvasImages;
  const connectionsRef = useRef(connections);
  connectionsRef.current = connections;

  // Live image drag/resize rects so attached 8-point connectors follow at 60fps
  const [liveImageOverrides, setLiveImageOverrides] = useState<Map<
    string,
    LiveImageRect
  > | null>(null);
  const liveImageOverridesRef = useRef<Map<string, LiveImageRect> | null>(null);
  liveImageOverridesRef.current = liveImageOverrides;

  // 8-Point Connector Drag & Selection state
  const [selectedConnectionId, setSelectedConnectionId] = useState<
    string | null
  >(null);
  const [editingConnectionLabel, setEditingConnectionLabel] =
    useState<string>("");
  const [liveBezierOverride, setLiveBezierOverride] = useState<{
    connId: string;
    c1Offset?: { x: number; y: number };
    c2Offset?: { x: number; y: number };
  } | null>(null);
  const liveBezierOverrideRef = useRef<{
    connId: string;
    c1Offset?: { x: number; y: number };
    c2Offset?: { x: number; y: number };
  } | null>(null);
  liveBezierOverrideRef.current = liveBezierOverride;
  const bezierDragRef = useRef<{
    connId: string;
    handle: "c1" | "c2";
    anchorX: number;
    anchorY: number;
    otherC1?: { x: number; y: number };
    otherC2?: { x: number; y: number };
    moved: boolean;
  } | null>(null);
  const [connectingDrag, setConnectingDrag] = useState<{
    fromKind: MindMapEndpointKind;
    fromId: string;
    fromAnchor: MindMapAnchor;
    curWorldX: number;
    curWorldY: number;
    snapTarget: ConnectTargetSnap | null;
  } | null>(null);
  const connectingDragRef = useRef<{
    fromKind: MindMapEndpointKind;
    fromId: string;
    fromAnchor: MindMapAnchor;
    curWorldX: number;
    curWorldY: number;
    snapTarget: ConnectTargetSnap | null;
  } | null>(null);
  connectingDragRef.current = connectingDrag;

  const [editingId, setEditingId] = useState<string | null>(null);
  const [editingDraft, setEditingDraft] = useState<string>("");
  const editingInputRef = useRef<HTMLTextAreaElement | null>(null);

  const [focusedRootId, setFocusedRootId] = useState<string | null>(null);
  const [collapsedIds, setCollapsedIds] = useState<Set<string>>(() => new Set());
  const [splitOutline, setSplitOutline] = useState<boolean>(getInitialSplitOutline);
  const [outlineWidth, setOutlineWidth] = useState<number>(300);
  const [resizingOutline, setResizingOutline] = useState(false);
  const [imageScale, setImageScale] = useState<MindMapImageScale>(
    getInitialImageScale
  );

  // Camera state
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 320, y: 240 });
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const panRef = useRef(pan);
  panRef.current = pan;
  const [isPanning, setIsPanning] = useState(false);
  const panDragRef = useRef<{
    startX: number;
    startY: number;
    originX: number;
    originY: number;
  } | null>(null);

  // Node measurement map (unscaled offsetWidth / offsetHeight)
  const measuredSizesRef = useRef<Map<string, { width: number; height: number }>>(
    new Map()
  );
  const nodeElMapRef = useRef<Map<string, HTMLDivElement>>(new Map());
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const [measureRev, setMeasureRev] = useState(0);

  // Drag & drop state (60fps free-move subtree + reparent/reorder onto another node)
  const [draggingNodeId, setDraggingNodeId] = useState<string | null>(null);
  const [dragGhost, setDragGhost] = useState<{
    label: string;
    clientX: number;
    clientY: number;
  } | null>(null);
  const [liveNodeOffset, setLiveNodeOffset] = useState<{
    nodeId: string;
    dx: number;
    dy: number;
  } | null>(null);
  const liveNodeOffsetRef = useRef<{
    nodeId: string;
    dx: number;
    dy: number;
  } | null>(null);
  liveNodeOffsetRef.current = liveNodeOffset;
  const nodeOffsetsRef = useRef(nodeOffsets);
  nodeOffsetsRef.current = nodeOffsets;
  const nodeDragRef = useRef<{
    sourceId: string;
    isRoot: boolean;
    label: string;
    startX: number;
    startY: number;
    baseDx: number;
    baseDy: number;
    origRect: BoxRect;
    active: boolean;
  } | null>(null);
  const [dropHint, setDropHint] = useState<{
    targetId: string;
    placement: "inside" | "before" | "after";
  } | null>(null);
  const dropHintRef = useRef<{
    targetId: string;
    placement: "inside" | "before" | "after";
  } | null>(null);
  dropHintRef.current = dropHint;
  const treeRef = useRef(tree);
  treeRef.current = tree;
  const activeRootIdRef = useRef(tree.id);
  const [fileDropNodeId, setFileDropNodeId] = useState<string | null>(null);
  const [canvasFileDragOver, setCanvasFileDragOver] = useState(false);

  // Overlays: context menu, lightbox, shortcuts help, export menu
  const [contextMenu, setContextMenu] = useState<{
    nodeId: string;
    left: number;
    top: number;
  } | null>(null);
  const [imageContextMenu, setImageContextMenu] = useState<{
    imageId: string;
    left: number;
    top: number;
  } | null>(null);
  const [zoomImage, setZoomImage] = useState<{ src: string; alt: string } | null>(
    null
  );
  const [showHelp, setShowHelp] = useState(false);
  const [exportMenuOpen, setExportMenuOpen] = useState(false);
  const [exporting, setExporting] = useState(false);

  // Reset per-memo transient UI when switching memo
  const lastMemoIdRef = useRef(memoId);
  const needsAutoFitRef = useRef(true);
  useEffect(() => {
    if (lastMemoIdRef.current !== memoId) {
      lastMemoIdRef.current = memoId;
      setSelectedId("root");
      setSelectedNodeIds(new Set());
      setSelectedImageIds(new Set());
      setSelectedGroupId(null);
      setEditingGroupId(null);
      setSelectedConnectionId(null);
      setConnectingDrag(null);
      setEditingId(null);
      setFocusedRootId(null);
      setCollapsedIds(new Set());
      measuredSizesRef.current.clear();
      needsAutoFitRef.current = true;
    }
  }, [memoId]);

  useEffect(() => {
    needsAutoFitRef.current = true;
  }, [layout, focusedRootId]);

  // Keep selectedId & focusedRootId valid when tree mutates
  const activeRoot = useMemo(() => {
    if (focusedRootId && focusedRootId !== tree.id) {
      const found = findNodeById(tree, focusedRootId);
      if (found) return found;
    }
    return tree;
  }, [tree, focusedRootId]);
  activeRootIdRef.current = activeRoot.id;

  useEffect(() => {
    if (focusedRootId && !findNodeById(tree, focusedRootId)) {
      setFocusedRootId(null);
    }
    if (selectedId && !findNodeById(activeRoot, selectedId)) {
      setSelectedId(activeRoot.id);
    }
  }, [tree, activeRoot, focusedRootId, selectedId]);

  // Prune deleted IDs from selectedImageIds
  useEffect(() => {
    setSelectedImageIds((prev) => {
      if (prev.size === 0) return prev;
      const valid = new Set(canvasImages.map((i) => i.id));
      let changed = false;
      const next = new Set<string>();
      prev.forEach((id) => {
        if (valid.has(id)) next.add(id);
        else changed = true;
      });
      return changed ? next : prev;
    });
  }, [canvasImages]);

  const breadcrumbs = useMemo(() => {
    if (activeRoot.id === tree.id) return [];
    return getNodePath(tree, activeRoot.id);
  }, [tree, activeRoot.id]);

  const effectiveNodeOffsets = useMemo(() => {
    const hasLiveNode = Boolean(liveNodeOffset);
    const hasLiveGroup =
      Boolean(liveGroupTransform) &&
      (liveGroupTransform!.dx !== 0 || liveGroupTransform!.dy !== 0) &&
      liveGroupTransform!.containedNodeIds.length > 0;
    if (!hasLiveNode && !hasLiveGroup) return nodeOffsets;
    const next: Record<string, { dx: number; dy: number }> = { ...nodeOffsets };
    if (liveNodeOffset) {
      next[liveNodeOffset.nodeId] = {
        dx: liveNodeOffset.dx,
        dy: liveNodeOffset.dy,
      };
    }
    if (hasLiveGroup && liveGroupTransform) {
      for (const nid of liveGroupTransform.containedNodeIds) {
        const base = next[nid] ?? { dx: 0, dy: 0 };
        next[nid] = {
          dx: base.dx + liveGroupTransform.dx,
          dy: base.dy + liveGroupTransform.dy,
        };
      }
    }
    return next;
  }, [nodeOffsets, liveNodeOffset, liveGroupTransform]);

  // Apply live group move offset to canvas images so contained images follow at 60fps
  const effectiveCanvasImages = useMemo(() => {
    if (
      !liveGroupTransform ||
      (liveGroupTransform.dx === 0 && liveGroupTransform.dy === 0) ||
      liveGroupTransform.containedImageIds.length === 0
    ) {
      return canvasImages;
    }
    const idSet = new Set(liveGroupTransform.containedImageIds);
    return canvasImages.map((ci) =>
      idSet.has(ci.id)
        ? {
            ...ci,
            x: Math.round(ci.x + liveGroupTransform.dx),
            y: Math.round(ci.y + liveGroupTransform.dy),
          }
        : ci
    );
  }, [canvasImages, liveGroupTransform]);

  // Merge group-move image deltas into liveImageOverrides so images & connectors follow at 60fps
  const mergedLiveImageOverrides = useMemo(() => {
    const hasGroupImgMove =
      Boolean(liveGroupTransform) &&
      (liveGroupTransform!.dx !== 0 || liveGroupTransform!.dy !== 0) &&
      liveGroupTransform!.containedImageIds.length > 0;
    if (!hasGroupImgMove) return liveImageOverrides;
    const map = new Map<string, LiveImageRect>(liveImageOverrides ?? []);
    if (liveGroupTransform) {
      const idSet = new Set(liveGroupTransform.containedImageIds);
      for (const ci of canvasImages) {
        if (!idSet.has(ci.id)) continue;
        const base = map.get(ci.id) ?? { x: ci.x, y: ci.y, width: ci.width };
        map.set(ci.id, {
          x: Math.round(base.x + liveGroupTransform.dx),
          y: Math.round(base.y + liveGroupTransform.dy),
          width: base.width,
        });
      }
    }
    return map;
  }, [liveImageOverrides, liveGroupTransform, canvasImages]);
  liveImageOverridesRef.current = mergedLiveImageOverrides;

  // Compute layout using measured DOM sizes + cumulative free node offsets
  const layoutResult = useMemo(() => {
    void measureRev;
    return computeMindMapLayout(
      activeRoot,
      layout,
      collapsedIds,
      measuredSizesRef.current,
      imageScale,
      effectiveNodeOffsets
    );
  }, [activeRoot, layout, collapsedIds, imageScale, effectiveNodeOffsets, measureRev]);

  const layoutNodeMap = useMemo(() => {
    const map = new Map<string, LayoutNode>();
    for (const n of layoutResult.nodes) {
      map.set(n.id, n);
    }
    return map;
  }, [layoutResult.nodes]);
  const layoutNodeMapRef = useRef(layoutNodeMap);
  layoutNodeMapRef.current = layoutNodeMap;

  // Sync selected connection label draft
  useEffect(() => {
    if (!selectedConnectionId) {
      setEditingConnectionLabel("");
      return;
    }
    const found = connections.find((c) => c.id === selectedConnectionId);
    if (!found) {
      setSelectedConnectionId(null);
      setEditingConnectionLabel("");
    } else {
      setEditingConnectionLabel(found.label ?? "");
    }
  }, [selectedConnectionId, connections]);

  const getEndpointRect = useCallback(
    (kind: MindMapEndpointKind, id: string): BoxRect | null => {
      if (kind === "node") {
        const ln = layoutNodeMapRef.current.get(id);
        return ln
          ? { x: ln.x, y: ln.y, width: ln.width, height: ln.height }
          : null;
      }
      const ci = canvasImagesRef.current.find((img) => img.id === id);
      if (!ci) return null;
      const ov = liveImageOverridesRef.current?.get(id);
      const x = ov ? ov.x : ci.x;
      const y = ov ? ov.y : ci.y;
      const width = ov ? ov.width : ci.width;
      const ratio =
        ci.aspectRatio && ci.aspectRatio > 0.05 ? ci.aspectRatio : 1.5;
      const height = Math.max(32, Math.round(width / ratio));
      return { x, y, width, height };
    },
    []
  );

  const handleStartConnect = useCallback(
    (
      fromKind: MindMapEndpointKind,
      fromId: string,
      fromAnchor: MindMapAnchor,
      clientX: number,
      clientY: number
    ) => {
      const el = viewportRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const curZoom = Math.max(0.1, zoomRef.current);
      const curPan = panRef.current;
      const worldX = (clientX - rect.left - curPan.x) / curZoom;
      const worldY = (clientY - rect.top - curPan.y) / curZoom;
      setSelectedConnectionId(null);
      setContextMenu(null);
      setImageContextMenu(null);
      const initial = {
        fromKind,
        fromId,
        fromAnchor,
        curWorldX: worldX,
        curWorldY: worldY,
        snapTarget: null as ConnectTargetSnap | null,
      };
      connectingDragRef.current = initial;
      setConnectingDrag(initial);
    },
    []
  );

  // Global mousemove / mouseup for 8-point drag-to-connect with magnetic snapping
  useEffect(() => {
    if (!connectingDrag) return;
    const onMove = (e: MouseEvent) => {
      const st = connectingDragRef.current;
      const el = viewportRef.current;
      if (!st || !el) return;
      const rect = el.getBoundingClientRect();
      const curZoom = Math.max(0.1, zoomRef.current);
      const curPan = panRef.current;
      const worldX = (e.clientX - rect.left - curPan.x) / curZoom;
      const worldY = (e.clientY - rect.top - curPan.y) / curZoom;

      const snapThreshold = 30 / curZoom;
      const boxPad = 18 / curZoom;
      let bestSnap: ConnectTargetSnap | null = null;
      let bestDist = Infinity;

      // Candidate 1: all visible mind map nodes
      layoutNodeMapRef.current.forEach((ln) => {
        if (st.fromKind === "node" && st.fromId === ln.id) return;
        const r: BoxRect = {
          x: ln.x,
          y: ln.y,
          width: ln.width,
          height: ln.height,
        };
        const insidePadded =
          worldX >= r.x - boxPad &&
          worldX <= r.x + r.width + boxPad &&
          worldY >= r.y - boxPad &&
          worldY <= r.y + r.height + boxPad;
        const nearest = findNearestAnchorOnRect(r, worldX, worldY);
        if ((insidePadded || nearest.dist <= snapThreshold) && nearest.dist < bestDist) {
          bestDist = nearest.dist;
          bestSnap = {
            kind: "node",
            id: ln.id,
            anchor: nearest.anchor,
            x: nearest.x,
            y: nearest.y,
          };
        }
      });

      // Candidate 2: all free-positioned canvas images
      for (const ci of canvasImagesRef.current) {
        if (st.fromKind === "image" && st.fromId === ci.id) continue;
        const ov = liveImageOverridesRef.current?.get(ci.id);
        const w = ov ? ov.width : ci.width;
        const ratio =
          ci.aspectRatio && ci.aspectRatio > 0.05 ? ci.aspectRatio : 1.5;
        const r: BoxRect = {
          x: ov ? ov.x : ci.x,
          y: ov ? ov.y : ci.y,
          width: w,
          height: Math.max(32, Math.round(w / ratio)),
        };
        const insidePadded =
          worldX >= r.x - boxPad &&
          worldX <= r.x + r.width + boxPad &&
          worldY >= r.y - boxPad &&
          worldY <= r.y + r.height + boxPad;
        const nearest = findNearestAnchorOnRect(r, worldX, worldY);
        if ((insidePadded || nearest.dist <= snapThreshold) && nearest.dist < bestDist) {
          bestDist = nearest.dist;
          bestSnap = {
            kind: "image",
            id: ci.id,
            anchor: nearest.anchor,
            x: nearest.x,
            y: nearest.y,
          };
        }
      }

      const next = {
        ...st,
        curWorldX: worldX,
        curWorldY: worldY,
        snapTarget: bestSnap,
      };
      connectingDragRef.current = next;
      setConnectingDrag(next);
    };

    const onUp = () => {
      const st = connectingDragRef.current;
      connectingDragRef.current = null;
      setConnectingDrag(null);
      if (!st || !st.snapTarget) return;

      const snap = st.snapTarget;
      const duplicate = connectionsRef.current.some(
        (c) =>
          c.fromKind === st.fromKind &&
          c.fromId === st.fromId &&
          c.fromAnchor === st.fromAnchor &&
          c.toKind === snap.kind &&
          c.toId === snap.id &&
          c.toAnchor === snap.anchor
      );
      if (duplicate) return;

      const newConn: MindMapConnection = {
        id: uid("conn"),
        fromKind: st.fromKind,
        fromId: st.fromId,
        fromAnchor: st.fromAnchor,
        toKind: snap.kind,
        toId: snap.id,
        toAnchor: snap.anchor,
        arrowEnd: true,
      };
      onCommitConnections([...connectionsRef.current, newConn], {
        pushHistory: true,
      });
      setSelectedId(null);
      setSelectedImageIds(new Set());
      setSelectedConnectionId(newConn.id);
      onNotify("已创建连线");
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("blur", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("blur", onUp);
    };
  }, [Boolean(connectingDrag), onCommitConnections, onNotify]);

  // Global mousemove / mouseup for dragging Bezier control point handles (c1 / c2)
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const st = bezierDragRef.current;
      const el = viewportRef.current;
      if (!st || !el) return;
      st.moved = true;
      const rect = el.getBoundingClientRect();
      const curZoom = Math.max(0.1, zoomRef.current);
      const curPan = panRef.current;
      const worldX = (e.clientX - rect.left - curPan.x) / curZoom;
      const worldY = (e.clientY - rect.top - curPan.y) / curZoom;
      const offset = {
        x: Math.round(worldX - st.anchorX),
        y: Math.round(worldY - st.anchorY),
      };
      const nextOv = {
        connId: st.connId,
        c1Offset: st.handle === "c1" ? offset : st.otherC1,
        c2Offset: st.handle === "c2" ? offset : st.otherC2,
      };
      liveBezierOverrideRef.current = nextOv;
      setLiveBezierOverride(nextOv);
    };

    const onUp = () => {
      const st = bezierDragRef.current;
      if (!st) return;
      bezierDragRef.current = null;
      const ov = liveBezierOverrideRef.current;
      liveBezierOverrideRef.current = null;
      setLiveBezierOverride(null);
      if (st.moved && ov) {
        const next = connectionsRef.current.map((c) =>
          c.id === ov.connId
            ? {
                ...c,
                c1Offset: ov.c1Offset,
                c2Offset: ov.c2Offset,
              }
            : c
        );
        onCommitConnections(next, { pushHistory: true });
      }
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("blur", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("blur", onUp);
    };
  }, [onCommitConnections]);

  const layoutBoundsRef = useRef(layoutResult.bounds);
  layoutBoundsRef.current = layoutResult.bounds;

  // Shared ResizeObserver to measure unscaled node card dimensions cleanly
  useEffect(() => {
    const ro = new ResizeObserver((entries) => {
      let changed = false;
      for (const entry of entries) {
        const el = entry.target as HTMLElement;
        const id = el.dataset.mmNodeId;
        if (!id) continue;
        const w = Math.ceil(el.offsetWidth);
        const h = Math.ceil(el.offsetHeight);
        if (w < 10 || h < 10) continue;
        const prev = measuredSizesRef.current.get(id);
        if (
          !prev ||
          Math.abs(prev.width - w) >= 2 ||
          Math.abs(prev.height - h) >= 2
        ) {
          measuredSizesRef.current.set(id, { width: w, height: h });
          changed = true;
        }
      }
      if (changed) {
        setMeasureRev((r) => r + 1);
      }
    });
    resizeObserverRef.current = ro;
    nodeElMapRef.current.forEach((el) => ro.observe(el));
    return () => {
      ro.disconnect();
      resizeObserverRef.current = null;
    };
  }, []);

  const registerNodeEl = useCallback((id: string, el: HTMLDivElement | null) => {
    const prev = nodeElMapRef.current.get(id);
    if (prev && prev !== el) {
      resizeObserverRef.current?.unobserve(prev);
      nodeElMapRef.current.delete(id);
    }
    if (el) {
      nodeElMapRef.current.set(id, el);
      resizeObserverRef.current?.observe(el);
      const w = Math.ceil(el.offsetWidth);
      const h = Math.ceil(el.offsetHeight);
      const existing = measuredSizesRef.current.get(id);
      if (
        w >= 10 &&
        h >= 10 &&
        (!existing ||
          Math.abs(existing.width - w) >= 2 ||
          Math.abs(existing.height - h) >= 2)
      ) {
        measuredSizesRef.current.set(id, { width: w, height: h });
        setMeasureRev((r) => r + 1);
      }
    }
  }, []);

  const remeasureNode = useCallback((id: string) => {
    const el = nodeElMapRef.current.get(id);
    if (!el) return;
    const w = Math.ceil(el.offsetWidth);
    const h = Math.ceil(el.offsetHeight);
    if (w >= 10 && h >= 10) {
      measuredSizesRef.current.set(id, { width: w, height: h });
      setMeasureRev((r) => r + 1);
    }
  }, []);

  // Camera helpers
  const zoomAtPoint = useCallback(
    (clientX: number, clientY: number, nextZoom: number) => {
      const el = viewportRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const clamped = clampZoom(nextZoom);
      const curZoom = zoomRef.current;
      const curPan = panRef.current;
      const localX = clientX - rect.left;
      const localY = clientY - rect.top;
      const worldX = (localX - curPan.x) / curZoom;
      const worldY = (localY - curPan.y) / curZoom;
      const nextPan = {
        x: Math.round(localX - worldX * clamped),
        y: Math.round(localY - worldY * clamped),
      };
      zoomRef.current = clamped;
      panRef.current = nextPan;
      setZoom(clamped);
      setPan(nextPan);
    },
    []
  );

  const zoomAroundCenter = useCallback(
    (nextZoom: number) => {
      const el = viewportRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      zoomAtPoint(
        rect.left + rect.width / 2,
        rect.top + rect.height / 2,
        nextZoom
      );
    },
    [zoomAtPoint]
  );

  const fitView = useCallback((maxZoom = 1.05) => {
    const el = viewportRef.current;
    const vw = el?.clientWidth ?? 860;
    const vh = el?.clientHeight ?? 520;
    let { minX, minY, maxX, maxY } = layoutBoundsRef.current;
    for (const ci of canvasImagesRef.current) {
      const h = getCanvasImageHeight(ci);
      minX = Math.min(minX, ci.x);
      minY = Math.min(minY, ci.y);
      maxX = Math.max(maxX, ci.x + ci.width);
      maxY = Math.max(maxY, ci.y + h);
    }
    const pad = 64;
    const spanW = Math.max(120, maxX - minX);
    const spanH = Math.max(80, maxY - minY);
    const nextZoom = clampZoom(
      Math.min(maxZoom, (vw - pad * 2) / spanW, (vh - pad * 2) / spanH)
    );
    const contentW = spanW * nextZoom;
    const contentH = spanH * nextZoom;
    const nextPan = {
      x: Math.round((vw - contentW) / 2 - minX * nextZoom),
      y: Math.round((vh - contentH) / 2 - minY * nextZoom),
    };
    zoomRef.current = nextZoom;
    panRef.current = nextPan;
    setZoom(nextZoom);
    setPan(nextPan);
  }, []);

  const centerOnNode = useCallback(
    (nodeId: string, onlyIfOutOfView = false) => {
      const ln = layoutNodeMap.get(nodeId);
      const el = viewportRef.current;
      if (!ln || !el) return;
      const vw = el.clientWidth;
      const vh = el.clientHeight;
      const curZoom = zoomRef.current;
      const curPan = panRef.current;
      const sx1 = ln.x * curZoom + curPan.x;
      const sy1 = ln.y * curZoom + curPan.y;
      const sx2 = (ln.x + ln.width) * curZoom + curPan.x;
      const sy2 = (ln.y + ln.height) * curZoom + curPan.y;
      const margin = 64;

      if (onlyIfOutOfView) {
        let dx = 0;
        let dy = 0;
        if (sx1 < margin) dx = margin - sx1;
        else if (sx2 > vw - margin) dx = vw - margin - sx2;
        if (sy1 < margin) dy = margin - sy1;
        else if (sy2 > vh - margin) dy = vh - margin - sy2;
        if (dx === 0 && dy === 0) return;
        const nextPan = {
          x: Math.round(curPan.x + dx),
          y: Math.round(curPan.y + dy),
        };
        panRef.current = nextPan;
        setPan(nextPan);
        return;
      }

      const cx = ln.x + ln.width / 2;
      const cy = ln.y + ln.height / 2;
      const nextPan = {
        x: Math.round(vw / 2 - cx * curZoom),
        y: Math.round(vh / 2 - cy * curZoom),
      };
      panRef.current = nextPan;
      setPan(nextPan);
    },
    [layoutNodeMap]
  );

  // Auto-fit once measurements settle after memo/layout/focus changes, and focus canvas for instant Tab/Enter shortcuts
  useEffect(() => {
    if (!needsAutoFitRef.current) return;
    let raf2 = 0;
    const raf1 = window.requestAnimationFrame(() => {
      raf2 = window.requestAnimationFrame(() => {
        needsAutoFitRef.current = false;
        fitView(1.0);
        const active = document.activeElement;
        if (
          !active ||
          active === document.body ||
          (active.tagName !== "INPUT" && active.tagName !== "TEXTAREA")
        ) {
          viewportRef.current?.focus({ preventScroll: true });
        }
      });
    });
    return () => {
      window.cancelAnimationFrame(raf1);
      if (raf2) window.cancelAnimationFrame(raf2);
    };
  }, [measureRev, layout, memoId, focusedRootId, fitView]);

  // Non-passive wheel listener: Ctrl/Cmd+Wheel zooms around cursor, plain wheel pans
  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        const factor = Math.exp(-e.deltaY * 0.0018);
        zoomAtPoint(e.clientX, e.clientY, zoomRef.current * factor);
        return;
      }
      e.preventDefault();
      const dx = e.shiftKey && e.deltaX === 0 ? e.deltaY : e.deltaX;
      const dy = e.shiftKey && e.deltaX === 0 ? 0 : e.deltaY;
      setPan((prev) => {
        const next = { x: Math.round(prev.x - dx), y: Math.round(prev.y - dy) };
        panRef.current = next;
        return next;
      });
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => el.removeEventListener("wheel", onWheel);
  }, [zoomAtPoint]);

  // Resizable outline split divider
  useEffect(() => {
    if (!resizingOutline) return;
    const prevCursor = document.body.style.cursor;
    const prevSelect = document.body.style.userSelect;
    document.body.style.cursor = "col-resize";
    document.body.style.userSelect = "none";
    const onMove = (e: MouseEvent) => {
      const container = viewportRef.current?.parentElement;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      const raw = e.clientX - rect.left;
      setOutlineWidth(Math.round(Math.max(220, Math.min(480, raw))));
    };
    const onUp = () => setResizingOutline(false);
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("blur", onUp);
    return () => {
      document.body.style.cursor = prevCursor;
      document.body.style.userSelect = prevSelect;
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("blur", onUp);
    };
  }, [resizingOutline]);

  // Global pointer-based node drag:
  // - Drag over another node -> reparent ("设为子节点") or reorder (before/after)
  // - Drag onto empty canvas -> freely move node TOGETHER with its entire subtree in real time!
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const st = nodeDragRef.current;
      if (!st) return;
      if (!st.active) {
        if (Math.hypot(e.clientX - st.startX, e.clientY - st.startY) < 5) {
          return;
        }
        st.active = true;
        setDraggingNodeId(st.sourceId);
      }

      const curZoom = Math.max(0.1, zoomRef.current);
      const deltaWorldX = (e.clientX - st.startX) / curZoom;
      const deltaWorldY = (e.clientY - st.startY) / curZoom;

      const curTree = treeRef.current;
      const rootIdNow = activeRootIdRef.current;
      let hit: {
        targetId: string;
        placement: "inside" | "before" | "after";
      } | null = null;

      // Only non-root nodes can reparent onto another node
      if (!st.isRoot) {
        const PAD = 6;
        nodeElMapRef.current.forEach((el, candidateId) => {
          if (hit) return;
          if (
            candidateId === st.sourceId ||
            isDescendantOf(curTree, st.sourceId, candidateId)
          ) {
            return;
          }
          const rect = el.getBoundingClientRect();
          if (
            e.clientX >= rect.left - PAD &&
            e.clientX <= rect.right + PAD &&
            e.clientY >= rect.top - PAD &&
            e.clientY <= rect.bottom + PAD
          ) {
            let placement: "inside" | "before" | "after" = "inside";
            if (candidateId !== rootIdNow) {
              const relY =
                (e.clientY - rect.top) / Math.max(1, rect.height);
              if (relY < 0.24) placement = "before";
              else if (relY > 0.76) placement = "after";
            }
            hit = { targetId: candidateId, placement };
          }
        });
      }

      setDropHint(hit);

      if (hit) {
        // Hovering over another node -> show reparent ghost & revert live offset preview
        liveNodeOffsetRef.current = null;
        setLiveNodeOffset(null);
        setSmartGuides([]);
        setDragGhost({
          label: st.label,
          clientX: e.clientX,
          clientY: e.clientY,
        });
      } else {
        // Dragging into empty canvas -> live-move node + entire subtree smoothly at 60fps!
        setDragGhost(null);
        let snapAdjX = 0;
        let snapAdjY = 0;
        if (smartGuidesEnabledRef.current && !e.altKey) {
          const curTree = treeRef.current;
          const targets: BoxRect[] = [];
          for (const ln of layoutNodeMapRef.current.values()) {
            if (
              ln.id === st.sourceId ||
              isDescendantOf(curTree, st.sourceId, ln.id)
            ) {
              continue;
            }
            targets.push({ x: ln.x, y: ln.y, width: ln.width, height: ln.height });
          }
          for (const ci of canvasImagesRef.current) {
            targets.push({
              x: ci.x,
              y: ci.y,
              width: ci.width,
              height: getCanvasImageHeight(ci),
            });
          }
          for (const g of groupsRef.current) {
            targets.push({ x: g.x, y: g.y, width: g.width, height: g.height });
          }
          const snap = computeSmartGuides(
            {
              x: st.origRect.x + deltaWorldX,
              y: st.origRect.y + deltaWorldY,
              width: st.origRect.width,
              height: st.origRect.height,
            },
            targets,
            7 / curZoom
          );
          snapAdjX = snap.dx;
          snapAdjY = snap.dy;
          setSmartGuides(snap.guides);
        } else {
          setSmartGuides([]);
        }
        const nextOv = {
          nodeId: st.sourceId,
          dx: Math.round(st.baseDx + deltaWorldX + snapAdjX),
          dy: Math.round(st.baseDy + deltaWorldY + snapAdjY),
        };
        liveNodeOffsetRef.current = nextOv;
        setLiveNodeOffset(nextOv);
      }
    };

    const onUp = () => {
      const st = nodeDragRef.current;
      if (!st) return;
      nodeDragRef.current = null;
      const hint = dropHintRef.current;
      const liveOv = liveNodeOffsetRef.current;
      liveNodeOffsetRef.current = null;
      setLiveNodeOffset(null);
      setSmartGuides([]);
      setDraggingNodeId(null);
      setDragGhost(null);
      setDropHint(null);

      if (!st.active) return;

      if (hint && !st.isRoot) {
        const curTree = treeRef.current;
        if (
          st.sourceId !== hint.targetId &&
          !isDescendantOf(curTree, st.sourceId, hint.targetId)
        ) {
          if (hint.placement === "inside") {
            setCollapsedIds((prev) => {
              if (!prev.has(hint.targetId)) return prev;
              const next = new Set(prev);
              next.delete(hint.targetId);
              return next;
            });
          }
          const next = moveNodeToTarget(
            curTree,
            st.sourceId,
            hint.targetId,
            hint.placement
          );
          if (next !== curTree) {
            // Clear custom offset on moved node so it lands cleanly in its new branch
            if (nodeOffsetsRef.current[st.sourceId]) {
              const cleaned = { ...nodeOffsetsRef.current };
              delete cleaned[st.sourceId];
              onCommitNodeOffsets(cleaned, { pushHistory: false });
            }
            onCommitTree(next, { selectId: st.sourceId });
            setSelectedId(st.sourceId);
            onNotify("已移动节点");
          }
        }
        return;
      }

      if (liveOv) {
        const nextOffsets = {
          ...nodeOffsetsRef.current,
          [liveOv.nodeId]: { dx: liveOv.dx, dy: liveOv.dy },
        };
        onCommitNodeOffsets(nextOffsets, { pushHistory: true });
      }
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("blur", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("blur", onUp);
    };
  }, [onCommitTree, onCommitNodeOffsets, onNotify]);

  // Close menus on outside click
  useEffect(() => {
    if (
      !contextMenu &&
      !imageContextMenu &&
      !exportMenuOpen &&
      !showHelp &&
      !mixedAlignOpen &&
      !viewMenuOpen &&
      !imageMenuOpen
    ) {
      return;
    }
    const close = () => {
      setContextMenu(null);
      setImageContextMenu(null);
      setExportMenuOpen(false);
      setShowHelp(false);
      setMixedAlignOpen(false);
      setViewMenuOpen(false);
      setImageMenuOpen(false);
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
  }, [
    contextMenu,
    imageContextMenu,
    exportMenuOpen,
    showHelp,
    mixedAlignOpen,
    viewMenuOpen,
    imageMenuOpen,
  ]);

  // Inline editing helpers
  const startEditingNode = useCallback(
    (nodeId: string, initialOverride?: string) => {
      const target = findNodeById(tree, nodeId);
      if (!target) return;
      setSelectedId(nodeId);
      setEditingId(nodeId);
      setEditingDraft(
        initialOverride !== undefined ? initialOverride : target.text
      );
      window.requestAnimationFrame(() => {
        const ta = editingInputRef.current;
        if (ta) {
          ta.focus();
          if (initialOverride === undefined) {
            ta.setSelectionRange(ta.value.length, ta.value.length);
          } else {
            ta.setSelectionRange(initialOverride.length, initialOverride.length);
          }
        }
      });
    },
    [tree]
  );

  const commitEditingNode = useCallback(
    (overrideDraft?: string) => {
      if (!editingId) return;
      const targetId = editingId;
      const nextText = (
        overrideDraft !== undefined ? overrideDraft : editingDraft
      ).replace(/\r?\n/g, " ");
      setEditingId(null);

      if (targetId === tree.id) {
        if (nextText !== memoTitle) {
          onChangeTitle(nextText);
        }
        return;
      }

      const existing = findNodeById(tree, targetId);
      if (!existing || existing.text === nextText) return;

      const nextTree = updateNodeById(tree, targetId, (n) => ({
        ...n,
        text: nextText,
        rawLines:
          n.kind === "code" || n.kind === "table" || n.kind === "details"
            ? undefined
            : n.rawLines,
        kind:
          n.kind === "code" || n.kind === "table" || n.kind === "details"
            ? "bullet"
            : n.kind,
      }));
      onCommitTree(nextTree, { selectId: targetId });
    },
    [editingId, editingDraft, tree, memoTitle, onChangeTitle, onCommitTree]
  );

  const cancelEditingNode = useCallback(() => {
    setEditingId(null);
    viewportRef.current?.focus();
  }, []);

  // Auto-focus & auto-size inline editing textarea reliably as soon as the node mounts
  useLayoutEffect(() => {
    if (!editingId) return;
    const ta = editingInputRef.current;
    if (!ta) return;
    if (document.activeElement !== ta) {
      ta.focus();
      const len = ta.value.length;
      ta.setSelectionRange(len, len);
    }
    ta.style.height = "0px";
    ta.style.height = `${Math.max(22, ta.scrollHeight)}px`;
  }, [editingId, editingDraft, layoutResult.nodes]);

  // Collapse / Expand helpers
  const toggleCollapseNode = useCallback((id: string) => {
    setCollapsedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const expandNode = useCallback((id: string) => {
    setCollapsedIds((prev) => {
      if (!prev.has(id)) return prev;
      const next = new Set(prev);
      next.delete(id);
      return next;
    });
  }, []);

  const expandAll = useCallback(() => {
    setCollapsedIds(new Set());
  }, []);

  const collapseAll = useCallback(() => {
    const all = collectAllCollapsibleIds(activeRoot);
    setCollapsedIds(new Set(all));
  }, [activeRoot]);

  // Node mutations
  const handleAddChild = useCallback(
    (parentId: string, baseTree = tree) => {
      expandNode(parentId);
      const { nextTree, newNodeId } = addChildNode(baseTree, parentId, "");
      onCommitTree(nextTree, { selectId: newNodeId });
      setSelectedId(newNodeId);
      setEditingId(newNodeId);
      setEditingDraft("");
      window.requestAnimationFrame(() => {
        editingInputRef.current?.focus();
        centerOnNode(newNodeId, true);
      });
    },
    [tree, expandNode, onCommitTree, centerOnNode]
  );

  const handleAddSibling = useCallback(
    (targetId: string, baseTree = tree) => {
      if (targetId === activeRoot.id) {
        handleAddChild(targetId, baseTree);
        return;
      }
      const { nextTree, newNodeId } = addSiblingNode(
        baseTree,
        targetId,
        "after",
        ""
      );
      onCommitTree(nextTree, { selectId: newNodeId });
      setSelectedId(newNodeId);
      setEditingId(newNodeId);
      setEditingDraft("");
      window.requestAnimationFrame(() => {
        editingInputRef.current?.focus();
        centerOnNode(newNodeId, true);
      });
    },
    [tree, activeRoot.id, handleAddChild, onCommitTree, centerOnNode]
  );

  const handleDeleteNode = useCallback(
    (targetId: string) => {
      if (targetId === activeRoot.id) return;
      const { nextTree, fallbackSelectedId } = deleteNodeById(tree, targetId);
      setEditingId(null);
      onCommitTree(nextTree, { selectId: fallbackSelectedId });
      setSelectedId(fallbackSelectedId);
      viewportRef.current?.focus();
    },
    [tree, activeRoot.id, onCommitTree]
  );

  const getViewportCenterWorld = useCallback((): { x: number; y: number } => {
    const el = viewportRef.current;
    const vw = el?.clientWidth ?? 860;
    const vh = el?.clientHeight ?? 520;
    const curZoom = Math.max(0.1, zoomRef.current);
    const curPan = panRef.current;
    return {
      x: Math.round((vw / 2 - curPan.x) / curZoom),
      y: Math.round((vh / 2 - curPan.y) / curZoom),
    };
  }, []);

  const computeNextFreePasteWorldPos = useCallback((): {
    x: number;
    y: number;
  } => {
    const ptr = lastPointerWorldRef.current;
    const base = ptr.inside
      ? { x: Math.round(ptr.x - DEFAULT_CANVAS_IMG_WIDTH / 2), y: Math.round(ptr.y - 80) }
      : (() => {
          const c = getViewportCenterWorld();
          return {
            x: Math.round(c.x - DEFAULT_CANVAS_IMG_WIDTH / 2),
            y: Math.round(c.y + 80),
          };
        })();

    const prev = lastPasteAnchorRef.current;
    if (
      Number.isFinite(prev.x) &&
      Math.hypot(prev.x - base.x, prev.y - base.y) < 12
    ) {
      const nextStreak = prev.streak + 1;
      lastPasteAnchorRef.current = { x: base.x, y: base.y, streak: nextStreak };
      return {
        x: base.x + nextStreak * 28,
        y: base.y + nextStreak * 28,
      };
    }
    lastPasteAnchorRef.current = { x: base.x, y: base.y, streak: 0 };
    return base;
  }, [getViewportCenterWorld]);

  const insertFreeCanvasImagesAt = useCallback(
    async (
      files: File[],
      worldPos: { x: number; y: number },
      sources?: (MindMapImageSource | undefined)[]
    ) => {
      const createdIds = await onInsertCanvasImageFiles(
        files,
        worldPos,
        sources
      );
      if (createdIds.length > 0) {
        setSelectedId(null);
        setSelectedNodeIds(new Set());
        setSelectedGroupId(null);
        setSelectedImageIds(new Set(createdIds));
        viewportRef.current?.focus({ preventScroll: true });
      }
    },
    [onInsertCanvasImageFiles]
  );

  // Collect all nodes & images currently geometrically inside a group rectangle
  const findItemsInsideGroup = useCallback(
    (g: { x: number; y: number; width: number; height: number }) => {
      const gx1 = g.x;
      const gy1 = g.y;
      const gx2 = g.x + g.width;
      const gy2 = g.y + g.height;

      const containedImageIds: string[] = [];
      for (const ci of canvasImagesRef.current) {
        const ch = getCanvasImageHeight(ci);
        const cx = ci.x + ci.width / 2;
        const cy = ci.y + ch / 2;
        if (cx >= gx1 && cx <= gx2 && cy >= gy1 && cy <= gy2) {
          containedImageIds.push(ci.id);
        }
      }

      const rawNodeIds = new Set<string>();
      for (const ln of layoutNodeMapRef.current.values()) {
        const cx = ln.x + ln.width / 2;
        const cy = ln.y + ln.height / 2;
        if (cx >= gx1 && cx <= gx2 && cy >= gy1 && cy <= gy2) {
          rawNodeIds.add(ln.id);
        }
      }

      // Keep only top-level nodes inside the group so child offsets are never double-applied
      const topLevelNodeIds: string[] = [];
      for (const nid of rawNodeIds) {
        let ancestorInGroup = false;
        const path = getNodePath(activeRoot, nid);
        for (let i = 0; i < path.length - 1; i++) {
          if (rawNodeIds.has(path[i].id)) {
            ancestorInGroup = true;
            break;
          }
        }
        if (!ancestorInGroup) {
          topLevelNodeIds.push(nid);
        }
      }

      return { containedNodeIds: topLevelNodeIds, containedImageIds };
    },
    [activeRoot]
  );

  const handleCreateGroupFromSelection = useCallback(() => {
    const nodeIds = new Set<string>(selectedNodeIds);
    if (selectedId) nodeIds.add(selectedId);
    const imgIds = new Set<string>(selectedImageIds);
    if (nodeIds.size === 0 && imgIds.size === 0) {
      onNotify("请先框选或选中至少一个节点或图片");
      return;
    }

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    for (const nid of nodeIds) {
      const ln = layoutNodeMapRef.current.get(nid);
      if (!ln) continue;
      minX = Math.min(minX, ln.x);
      minY = Math.min(minY, ln.y);
      maxX = Math.max(maxX, ln.x + ln.width);
      maxY = Math.max(maxY, ln.y + ln.height);
    }

    for (const ci of canvasImagesRef.current) {
      if (!imgIds.has(ci.id)) continue;
      const ch = getCanvasImageHeight(ci);
      minX = Math.min(minX, ci.x);
      minY = Math.min(minY, ci.y);
      maxX = Math.max(maxX, ci.x + ci.width);
      maxY = Math.max(maxY, ci.y + ch);
    }

    if (!Number.isFinite(minX)) return;

    const PAD_X = 24;
    const PAD_TOP = 42;
    const PAD_BOTTOM = 24;
    const existing = groupsRef.current;
    const paletteOrder: MindMapGroupColor[] = [
      "blue",
      "emerald",
      "amber",
      "violet",
      "rose",
      "slate",
    ];
    const nextColor = paletteOrder[existing.length % paletteOrder.length];
    const maxZ = existing.reduce((m, g) => Math.max(m, g.zIndex ?? 0), 0);
    const newGroup: MindMapGroup = {
      id: uid("grp"),
      title: `分组 ${existing.length + 1}`,
      x: Math.round(minX - PAD_X),
      y: Math.round(minY - PAD_TOP),
      width: Math.max(160, Math.round(maxX - minX + PAD_X * 2)),
      height: Math.max(110, Math.round(maxY - minY + PAD_TOP + PAD_BOTTOM)),
      color: nextColor,
      zIndex: maxZ + 1,
    };

    onCommitGroups([...existing, newGroup], { pushHistory: true });
    setSelectedGroupId(newGroup.id);
    setSelectedNodeIds(new Set());
    setSelectedImageIds(new Set());
    setSelectedId(null);
    setEditingGroupId(newGroup.id);
    setEditingGroupTitle(newGroup.title);
    onNotify(`已新建「${newGroup.title}」，双击标题可重命名，拖动标题栏可整体移动`);
  }, [selectedId, selectedNodeIds, selectedImageIds, onCommitGroups, onNotify]);

  const handleUngroup = useCallback(
    (groupId: string) => {
      const target = groupsRef.current.find((g) => g.id === groupId);
      if (!target) return;
      const next = groupsRef.current.filter((g) => g.id !== groupId);
      onCommitGroups(next, { pushHistory: true });
      if (selectedGroupId === groupId) setSelectedGroupId(null);
      if (editingGroupId === groupId) setEditingGroupId(null);
      onNotify(`已解散分组「${target.title}」（组内元素已保留）`);
    },
    [onCommitGroups, selectedGroupId, editingGroupId, onNotify]
  );

  const handleAutoFitGroup = useCallback(
    (groupId: string) => {
      const g = groupsRef.current.find((it) => it.id === groupId);
      if (!g) return;
      const { containedNodeIds, containedImageIds } = findItemsInsideGroup(g);
      if (containedNodeIds.length === 0 && containedImageIds.length === 0) {
        onNotify("该分组内暂无可贴合的元素");
        return;
      }
      let minX = Infinity;
      let minY = Infinity;
      let maxX = -Infinity;
      let maxY = -Infinity;
      const imgSet = new Set(containedImageIds);
      for (const ln of layoutNodeMapRef.current.values()) {
        // Include contained top-level nodes and any of their descendants currently inside
        const cx = ln.x + ln.width / 2;
        const cy = ln.y + ln.height / 2;
        if (cx >= g.x && cx <= g.x + g.width && cy >= g.y && cy <= g.y + g.height) {
          minX = Math.min(minX, ln.x);
          minY = Math.min(minY, ln.y);
          maxX = Math.max(maxX, ln.x + ln.width);
          maxY = Math.max(maxY, ln.y + ln.height);
        }
      }
      for (const ci of canvasImagesRef.current) {
        if (!imgSet.has(ci.id)) continue;
        const ch = getCanvasImageHeight(ci);
        minX = Math.min(minX, ci.x);
        minY = Math.min(minY, ci.y);
        maxX = Math.max(maxX, ci.x + ci.width);
        maxY = Math.max(maxY, ci.y + ch);
      }
      if (!Number.isFinite(minX)) return;
      const PAD_X = 24;
      const PAD_TOP = 42;
      const PAD_BOTTOM = 24;
      const next = groupsRef.current.map((item) =>
        item.id === groupId
          ? {
              ...item,
              x: Math.round(minX - PAD_X),
              y: Math.round(minY - PAD_TOP),
              width: Math.max(160, Math.round(maxX - minX + PAD_X * 2)),
              height: Math.max(110, Math.round(maxY - minY + PAD_TOP + PAD_BOTTOM)),
            }
          : item
      );
      onCommitGroups(next, { pushHistory: true });
      onNotify("已自动贴合组内元素");
    },
    [findItemsInsideGroup, onCommitGroups, onNotify]
  );

  // PureRef Focus (F): smoothly focus camera on selection; press again to restore
  const handleFocusSelection = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;

    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;

    if (selectedGroupId) {
      const g = groupsRef.current.find((it) => it.id === selectedGroupId);
      if (g) {
        minX = g.x;
        minY = g.y;
        maxX = g.x + g.width;
        maxY = g.y + g.height;
      }
    } else {
      const nodeIds = new Set<string>(selectedNodeIds);
      if (selectedId) nodeIds.add(selectedId);
      for (const nid of nodeIds) {
        const ln = layoutNodeMapRef.current.get(nid);
        if (!ln) continue;
        minX = Math.min(minX, ln.x);
        minY = Math.min(minY, ln.y);
        maxX = Math.max(maxX, ln.x + ln.width);
        maxY = Math.max(maxY, ln.y + ln.height);
      }
      for (const ci of canvasImagesRef.current) {
        if (!selectedImageIds.has(ci.id)) continue;
        const ch = getCanvasImageHeight(ci);
        minX = Math.min(minX, ci.x);
        minY = Math.min(minY, ci.y);
        maxX = Math.max(maxX, ci.x + ci.width);
        maxY = Math.max(maxY, ci.y + ch);
      }
    }

    if (!Number.isFinite(minX)) return;

    const vw = el.clientWidth;
    const vh = el.clientHeight;
    if (vw <= 0 || vh <= 0) return;

    const pad = 64;
    const bw = Math.max(80, maxX - minX);
    const bh = Math.max(60, maxY - minY);
    const targetZoom = Number(
      Math.max(0.25, Math.min(2.2, Math.min((vw - pad * 2) / bw, (vh - pad * 2) / bh))).toFixed(3)
    );
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    const targetPan = {
      x: Math.round(vw / 2 - cx * targetZoom),
      y: Math.round(vh / 2 - cy * targetZoom),
    };

    const curPan = panRef.current;
    const curZoom = zoomRef.current;
    const alreadyFocused =
      Math.abs(curZoom - targetZoom) < 0.04 &&
      Math.abs(curPan.x - targetPan.x) < 12 &&
      Math.abs(curPan.y - targetPan.y) < 12;

    if (alreadyFocused && prevCameraBeforeFocusRef.current) {
      const prev = prevCameraBeforeFocusRef.current;
      prevCameraBeforeFocusRef.current = null;
      zoomRef.current = prev.zoom;
      panRef.current = prev.pan;
      setZoom(prev.zoom);
      setPan(prev.pan);
      return;
    }

    prevCameraBeforeFocusRef.current = {
      pan: { ...curPan },
      zoom: curZoom,
    };
    zoomRef.current = targetZoom;
    panRef.current = targetPan;
    setZoom(targetZoom);
    setPan(targetPan);
  }, [selectedGroupId, selectedId, selectedNodeIds, selectedImageIds]);

  const openSourceEditor = useCallback((imageId: string) => {
    const img = canvasImagesRef.current.find((i) => i.id === imageId);
    if (!img) return;
    setSourceEditorImgId(imageId);
    setSourceUrlDraft(img.source?.pageUrl || img.source?.url || "");
    setSourceTitleDraft(img.source?.title || img.source?.fileName || "");
  }, []);

  const commitSourceEditor = useCallback(() => {
    if (!sourceEditorImgId) return;
    const rawUrl = sourceUrlDraft.trim();
    const rawTitle = sourceTitleDraft.trim();
    const next = canvasImagesRef.current.map((img) => {
      if (img.id !== sourceEditorImgId) return img;
      if (!rawUrl && !rawTitle) {
        return { ...img, source: undefined };
      }
      const isWeb = /^https?:\/\//i.test(rawUrl);
      return {
        ...img,
        source: {
          originType: isWeb ? ("web" as const) : img.source?.originType ?? ("clipboard" as const),
          url: isWeb ? rawUrl : img.source?.url,
          pageUrl: isWeb ? rawUrl : undefined,
          title: rawTitle || undefined,
          fileName: !isWeb && rawUrl ? rawUrl : img.source?.fileName,
          capturedAt: img.source?.capturedAt ?? new Date().toISOString(),
        },
      };
    });
    onCommitCanvasImages(next, { pushHistory: true });
    setSourceEditorImgId(null);
    onNotify("已更新图片来源信息");
  }, [sourceEditorImgId, sourceUrlDraft, sourceTitleDraft, onCommitCanvasImages, onNotify]);

  const toggleDotGrid = useCallback(() => {
    const next = !showDotGridRef.current;
    showDotGridRef.current = next;
    setShowDotGrid(next);
    try {
      window.localStorage.setItem(
        "shibaplan:mindmap-dot-grid",
        next ? "1" : "0"
      );
    } catch {
      // ignore
    }
    onNotify(next ? "已显示画布网点" : "已隐藏画布网点");
  }, [onNotify]);

  const toggleSmartGuides = useCallback(() => {
    const next = !smartGuidesEnabledRef.current;
    smartGuidesEnabledRef.current = next;
    setSmartGuidesEnabled(next);
    try {
      window.localStorage.setItem(
        "shibaplan:mindmap-smart-guides",
        next ? "1" : "0"
      );
    } catch {
      // ignore
    }
    if (!next) setSmartGuides([]);
    onNotify(next ? "已启用拖拽智能参考线" : "已关闭拖拽智能参考线");
  }, [onNotify]);

  const getSnapTargetRectsForImages = useCallback(
    (excludeImageIds: Set<string>): BoxRect[] => {
      const targets: BoxRect[] = [];
      for (const ci of canvasImagesRef.current) {
        if (excludeImageIds.has(ci.id)) continue;
        targets.push({
          x: ci.x,
          y: ci.y,
          width: ci.width,
          height: getCanvasImageHeight(ci),
        });
      }
      for (const ln of layoutNodeMapRef.current.values()) {
        targets.push({ x: ln.x, y: ln.y, width: ln.width, height: ln.height });
      }
      for (const g of groupsRef.current) {
        targets.push({ x: g.x, y: g.y, width: g.width, height: g.height });
      }
      return targets;
    },
    []
  );

  // Align & Distribute for multi-selected nodes or mixed nodes + images
  const handleAlignDistributeSelection = useCallback(
    (op: AlignDistributeOp) => {
      setMixedAlignOpen(false);
      // Filter out selected nodes whose ancestor is also selected so deltas never double-apply
      const topNodeIds: string[] = [];
      for (const nid of selectedNodeIds) {
        const path = getNodePath(activeRoot, nid);
        let hasSelectedAncestor = false;
        for (let i = 0; i < path.length - 1; i++) {
          if (selectedNodeIds.has(path[i].id)) {
            hasSelectedAncestor = true;
            break;
          }
        }
        if (!hasSelectedAncestor) topNodeIds.push(nid);
      }

      const items: { id: string; kind: "node" | "image"; x: number; y: number; width: number; height: number }[] = [];
      for (const nid of topNodeIds) {
        const ln = layoutNodeMapRef.current.get(nid);
        if (ln) {
          items.push({
            id: `n:${nid}`,
            kind: "node",
            x: ln.x,
            y: ln.y,
            width: ln.width,
            height: ln.height,
          });
        }
      }
      for (const ci of canvasImagesRef.current) {
        if (!selectedImageIds.has(ci.id)) continue;
        items.push({
          id: `i:${ci.id}`,
          kind: "image",
          x: ci.x,
          y: ci.y,
          width: ci.width,
          height: getCanvasImageHeight(ci),
        });
      }

      if (items.length < 2) {
        onNotify("对齐需要至少选中 2 个独立元素");
        return;
      }
      if ((op === "distributeH" || op === "distributeV") && items.length < 3) {
        onNotify("分布需要至少选中 3 个独立元素");
        return;
      }

      const deltas = computeAlignDistributeDeltas(items, op);
      let nextNodeOffsets: Record<string, { dx: number; dy: number }> | undefined;
      if (topNodeIds.length > 0) {
        nextNodeOffsets = { ...nodeOffsetsRef.current };
        for (const nid of topNodeIds) {
          const d = deltas.get(`n:${nid}`);
          if (d && (d.dx !== 0 || d.dy !== 0)) {
            const base = nextNodeOffsets[nid] ?? { dx: 0, dy: 0 };
            nextNodeOffsets[nid] = {
              dx: Math.round(base.dx + d.dx),
              dy: Math.round(base.dy + d.dy),
            };
          }
        }
      }

      let nextImages: MindMapCanvasImage[] | undefined;
      if (selectedImageIds.size > 0) {
        nextImages = canvasImagesRef.current.map((ci) => {
          const d = deltas.get(`i:${ci.id}`);
          if (!d || (d.dx === 0 && d.dy === 0)) return ci;
          return {
            ...ci,
            x: Math.round(ci.x + d.dx),
            y: Math.round(ci.y + d.dy),
          };
        });
      }

      onCommitCanvasBatch(
        {
          ...(nextNodeOffsets ? { nodeOffsets: nextNodeOffsets } : {}),
          ...(nextImages ? { canvasImages: nextImages } : {}),
        },
        { pushHistory: true }
      );
      const labels: Record<AlignDistributeOp, string> = {
        left: "已左对齐选中元素",
        centerX: "已水平居中对齐",
        right: "已右对齐选中元素",
        top: "已顶对齐选中元素",
        centerY: "已垂直居中对齐",
        bottom: "已底对齐选中元素",
        distributeH: "已水平等距分布",
        distributeV: "已垂直等距分布",
      };
      onNotify(labels[op]);
    },
    [activeRoot, selectedNodeIds, selectedImageIds, onCommitCanvasBatch, onNotify]
  );

  // Global mousemove/mouseup handler for Group drag & 8-handle resize
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      const st = groupDragRef.current;
      if (!st) return;
      const dxScreen = e.clientX - st.startClientX;
      const dyScreen = e.clientY - st.startClientY;
      if (!st.moved && Math.hypot(dxScreen, dyScreen) < 3) return;
      st.moved = true;

      const curZoom = Math.max(0.1, zoomRef.current);
      const dx = Math.round(dxScreen / curZoom);
      const dy = Math.round(dyScreen / curZoom);

      if (st.mode === "move") {
        let snapAdjX = 0;
        let snapAdjY = 0;
        if (smartGuidesEnabledRef.current && !e.altKey) {
          const containedNodeSet = new Set(st.containedNodeIds);
          const containedImgSet = new Set(st.containedImageIds);
          const curTree = treeRef.current;
          const targets: BoxRect[] = [];
          for (const g of groupsRef.current) {
            if (g.id !== st.groupId) {
              targets.push({ x: g.x, y: g.y, width: g.width, height: g.height });
            }
          }
          for (const ci of canvasImagesRef.current) {
            if (!containedImgSet.has(ci.id)) {
              targets.push({
                x: ci.x,
                y: ci.y,
                width: ci.width,
                height: getCanvasImageHeight(ci),
              });
            }
          }
          for (const ln of layoutNodeMapRef.current.values()) {
            let skip = containedNodeSet.has(ln.id);
            if (!skip) {
              for (const cnid of containedNodeSet) {
                if (isDescendantOf(curTree, cnid, ln.id)) {
                  skip = true;
                  break;
                }
              }
            }
            if (!skip) {
              targets.push({ x: ln.x, y: ln.y, width: ln.width, height: ln.height });
            }
          }
          const snap = computeSmartGuides(
            {
              x: st.orig.x + dx,
              y: st.orig.y + dy,
              width: st.orig.width,
              height: st.orig.height,
            },
            targets,
            7 / curZoom
          );
          snapAdjX = snap.dx;
          snapAdjY = snap.dy;
          setSmartGuides(snap.guides);
        } else {
          setSmartGuides([]);
        }
        const finalDx = Math.round(dx + snapAdjX);
        const finalDy = Math.round(dy + snapAdjY);
        setLiveGroupTransform({
          groupId: st.groupId,
          x: st.orig.x + finalDx,
          y: st.orig.y + finalDy,
          width: st.orig.width,
          height: st.orig.height,
          dx: finalDx,
          dy: finalDy,
          containedNodeIds: st.containedNodeIds,
          containedImageIds: st.containedImageIds,
        });
      } else {
        const h = st.handle ?? "se";
        let nx = st.orig.x;
        let ny = st.orig.y;
        let nw = st.orig.width;
        let nh = st.orig.height;
        const MIN_W = 140;
        const MIN_H = 90;

        if (h.includes("e")) nw = Math.max(MIN_W, st.orig.width + dx);
        if (h.includes("s")) nh = Math.max(MIN_H, st.orig.height + dy);
        if (h.includes("w")) {
          const nextW = Math.max(MIN_W, st.orig.width - dx);
          nx = st.orig.x + (st.orig.width - nextW);
          nw = nextW;
        }
        if (h.includes("n")) {
          const nextH = Math.max(MIN_H, st.orig.height - dy);
          ny = st.orig.y + (st.orig.height - nextH);
          nh = nextH;
        }

        setLiveGroupTransform({
          groupId: st.groupId,
          x: Math.round(nx),
          y: Math.round(ny),
          width: Math.round(nw),
          height: Math.round(nh),
          dx: 0,
          dy: 0,
          containedNodeIds: [],
          containedImageIds: [],
        });
      }
    };

    const onUp = () => {
      const st = groupDragRef.current;
      if (!st) return;
      const live = liveGroupTransformRef.current;
      groupDragRef.current = null;
      setLiveGroupTransform(null);
      setSmartGuides([]);

      if (!st.moved || !live) return;

      const nextGroups = groupsRef.current.map((g) =>
        g.id === st.groupId
          ? {
              ...g,
              x: live.x,
              y: live.y,
              width: live.width,
              height: live.height,
            }
          : g
      );

      if (st.mode === "move" && (live.dx !== 0 || live.dy !== 0)) {
        const imgIdSet = new Set(live.containedImageIds);
        const nextImages =
          imgIdSet.size > 0
            ? canvasImagesRef.current.map((ci) =>
                imgIdSet.has(ci.id)
                  ? { ...ci, x: Math.round(ci.x + live.dx), y: Math.round(ci.y + live.dy) }
                  : ci
              )
            : undefined;

        let nextNodeOffsets: Record<string, { dx: number; dy: number }> | undefined;
        if (live.containedNodeIds.length > 0) {
          nextNodeOffsets = { ...nodeOffsetsRef.current };
          for (const nid of live.containedNodeIds) {
            const base = nextNodeOffsets[nid] ?? { dx: 0, dy: 0 };
            nextNodeOffsets[nid] = {
              dx: Math.round(base.dx + live.dx),
              dy: Math.round(base.dy + live.dy),
            };
          }
        }

        onCommitCanvasBatch(
          {
            groups: nextGroups,
            ...(nextImages ? { canvasImages: nextImages } : {}),
            ...(nextNodeOffsets ? { nodeOffsets: nextNodeOffsets } : {}),
          },
          { pushHistory: true }
        );
      } else {
        onCommitGroups(nextGroups, { pushHistory: true });
      }
    };

    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("blur", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("blur", onUp);
    };
  }, [onCommitCanvasBatch, onCommitGroups]);

  const triggerPickImage = useCallback((nodeId: string) => {
    fileTargetRef.current = { kind: "node", nodeId };
    filePickerRef.current?.click();
  }, []);

  const triggerPickCanvasImage = useCallback(() => {
    fileTargetRef.current = { kind: "canvas" };
    filePickerRef.current?.click();
  }, []);

  const handlePickedFiles = (e: React.ChangeEvent<HTMLInputElement>) => {
    const list = e.target.files;
    if (!list || list.length === 0) return;
    const files = Array.from(list).filter(
      (f) =>
        f.type.startsWith("image/") ||
        /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i.test(f.name)
    );
    if (files.length > 0) {
      const target = fileTargetRef.current;
      if (target.kind === "node") {
        void onInsertImageFiles(target.nodeId, files);
      } else {
        const pos = computeNextFreePasteWorldPos();
        void insertFreeCanvasImagesAt(files, pos);
      }
    }
    e.target.value = "";
  };

  // Spatial arrow-key navigation across layout
  const navigateByArrow = useCallback(
    (key: "ArrowUp" | "ArrowDown" | "ArrowLeft" | "ArrowRight") => {
      if (!selectedId) {
        setSelectedId(activeRoot.id);
        return;
      }
      const cur = layoutNodeMap.get(selectedId);
      if (!cur) return;

      const selectAndPan = (nextId: string) => {
        setSelectedId(nextId);
        centerOnNode(nextId, true);
      };

      const parentInfo =
        cur.id === activeRoot.id
          ? null
          : findParentAndIndex(activeRoot, cur.id);

      const moveSibling = (delta: -1 | 1) => {
        if (!parentInfo) return;
        const nextIdx = parentInfo.index + delta;
        const sib = parentInfo.parent.children[nextIdx];
        if (sib && layoutNodeMap.has(sib.id)) {
          selectAndPan(sib.id);
        }
      };

      const goChild = (preferSide?: "left" | "right") => {
        if (cur.node.children.length === 0) return;
        if (cur.collapsed) {
          expandNode(cur.id);
          return;
        }
        if (preferSide && cur.depth === 0 && layout === "both") {
          const match = cur.node.children.find(
            (c) => layoutNodeMap.get(c.id)?.side === preferSide
          );
          if (match) {
            selectAndPan(match.id);
            return;
          }
        }
        const midIdx = Math.floor(cur.node.children.length / 2);
        const target = cur.node.children[midIdx] ?? cur.node.children[0];
        if (target) selectAndPan(target.id);
      };

      const goParent = () => {
        if (cur.parentId) selectAndPan(cur.parentId);
      };

      if (layout === "down") {
        if (key === "ArrowLeft") moveSibling(-1);
        else if (key === "ArrowRight") moveSibling(1);
        else if (key === "ArrowDown") goChild();
        else if (key === "ArrowUp") goParent();
        return;
      }

      // Horizontal layouts ("right" / "both")
      if (key === "ArrowUp") {
        moveSibling(-1);
      } else if (key === "ArrowDown") {
        moveSibling(1);
      } else if (key === "ArrowRight") {
        if (cur.side === "left") goParent();
        else goChild("right");
      } else if (key === "ArrowLeft") {
        if (cur.side === "right") goParent();
        else goChild("left");
      }
    },
    [layoutNodeMap, selectedId, activeRoot, layout, expandNode, centerOnNode]
  );

  // Global clipboard paste handler for MindMap:
  // - While editing text inside a node -> attach image into that node
  // - Otherwise on MindMap canvas -> paste as FREE-POSITIONED image(s) at mouse cursor!
  useEffect(() => {
    const onWindowPaste = (e: ClipboardEvent) => {
      const active = document.activeElement as HTMLElement | null;
      // Ignore if typing inside sidebar search, title input, or outline textarea
      if (
        active &&
        (active.tagName === "INPUT" ||
          active.tagName === "SELECT" ||
          (active.tagName === "TEXTAREA" && active !== editingInputRef.current))
      ) {
        return;
      }

      const files = extractImageFilesFromTransfer(e.clipboardData);
      if (files.length > 0) {
        e.preventDefault();
        e.stopPropagation();
        if (editingId) {
          void onInsertImageFiles(editingId, files);
        } else {
          const sources = extractImageSourcesFromTransfer(
            e.clipboardData,
            files,
            "clipboard"
          );
          const pos = computeNextFreePasteWorldPos();
          void insertFreeCanvasImagesAt(files, pos, sources);
        }
        return;
      }

      // If not actively editing text inside a node, pasting text creates child branch(es)!
      if (!editingId && viewportRef.current?.contains(active)) {
        const text = e.clipboardData?.getData("text/plain") || "";
        if (text.trim()) {
          e.preventDefault();
          const targetId = selectedId ?? activeRoot.id;
          expandNode(targetId);
          const { nextTree, firstInsertedId } = pasteTextAsChildren(
            tree,
            targetId,
            text
          );
          if (nextTree !== tree) {
            onCommitTree(nextTree, { selectId: firstInsertedId ?? targetId });
            if (firstInsertedId) {
              setSelectedImageIds(new Set());
              setSelectedId(firstInsertedId);
            }
            onNotify("已粘贴为思维导图节点");
          }
        }
      }
    };
    window.addEventListener("paste", onWindowPaste, true);
    return () => window.removeEventListener("paste", onWindowPaste, true);
  }, [
    editingId,
    selectedId,
    activeRoot.id,
    tree,
    expandNode,
    computeNextFreePasteWorldPos,
    insertFreeCanvasImagesAt,
    onInsertImageFiles,
    onCommitTree,
    onNotify,
  ]);

  // Canvas keyboard shortcuts (when canvas focused and not inline editing)
  const handleCanvasKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (editingId) return;
    if (e.nativeEvent.isComposing) return;

    const mod = e.ctrlKey || e.metaKey;
    const keyLower = e.key.toLowerCase();

    if (mod && !e.altKey) {
      if (keyLower === "z" && !e.shiftKey) {
        e.preventDefault();
        onUndo();
        return;
      }
      if (keyLower === "y" || (keyLower === "z" && e.shiftKey)) {
        e.preventDefault();
        onRedo();
        return;
      }
      if (keyLower === "g" && !e.shiftKey) {
        e.preventDefault();
        handleCreateGroupFromSelection();
        return;
      }
      if (keyLower === "g" && e.shiftKey) {
        if (selectedGroupId) {
          e.preventDefault();
          handleUngroup(selectedGroupId);
        }
        return;
      }
      if (keyLower === "a") {
        if (canvasImagesRef.current.length > 0) {
          e.preventDefault();
          setSelectedId(null);
          setSelectedImageIds(
            new Set(canvasImagesRef.current.map((img) => img.id))
          );
          onNotify(`已全选 ${canvasImagesRef.current.length} 张画布图片`);
        }
        return;
      }
      if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        zoomAroundCenter(zoomRef.current * 1.18);
        return;
      }
      if (e.key === "-") {
        e.preventDefault();
        zoomAroundCenter(zoomRef.current / 1.18);
        return;
      }
      if (e.key === "0") {
        e.preventDefault();
        fitView(1.0);
        return;
      }
      if (e.key === "Enter") {
        e.preventDefault();
        if (selectedId && selectedId !== activeRoot.id) {
          const cur = findNodeById(tree, selectedId);
          if (cur) {
            const next =
              cur.kind === "task"
                ? toggleNodeCheckbox(tree, cur.id)
                : toggleNodeTaskKind(tree, cur.id);
            onCommitTree(next, { selectId: cur.id });
          }
        }
        return;
      }
    }

    // PureRef Focus (F) shortcut for any selected node(s), image(s), or group
    if (!mod && !e.altKey && !e.shiftKey && keyLower === "f") {
      if (
        selectedGroupId ||
        selectedImageIds.size > 0 ||
        selectedNodeIds.size > 0 ||
        selectedId
      ) {
        e.preventDefault();
        handleFocusSelection();
        return;
      }
    }

    // Shortcuts when a group is selected
    if (selectedGroupId && !editingGroupId) {
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        handleUngroup(selectedGroupId);
        return;
      }
      if (e.key === "F2") {
        const g = groupsRef.current.find((it) => it.id === selectedGroupId);
        if (g) {
          e.preventDefault();
          setEditingGroupId(g.id);
          setEditingGroupTitle(g.title);
        }
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setSelectedGroupId(null);
        return;
      }
    }

    // Shortcuts when a connector line is selected
    if (selectedConnectionId) {
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        const next = connectionsRef.current.filter(
          (c) => c.id !== selectedConnectionId
        );
        setSelectedConnectionId(null);
        onCommitConnections(next, { pushHistory: true });
        onNotify("已删除连线");
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setSelectedConnectionId(null);
        return;
      }
    }

    // Shortcuts when free canvas image(s) are selected
    if (selectedImageIds.size > 0) {
      if (!mod && !e.altKey && (keyLower === "h" || keyLower === "v" || keyLower === "g")) {
        e.preventDefault();
        const field =
          keyLower === "h"
            ? "flipX"
            : keyLower === "v"
            ? "flipY"
            : "grayscale";
        const selImgs = canvasImagesRef.current.filter((img) =>
          selectedImageIds.has(img.id)
        );
        const allOn = selImgs.every((img) => Boolean(img[field]));
        const nextVal = !allOn;
        const next = canvasImagesRef.current.map((img) =>
          selectedImageIds.has(img.id)
            ? { ...img, [field]: nextVal || undefined }
            : img
        );
        onCommitCanvasImages(next, { pushHistory: true });
        onNotify(
          field === "grayscale"
            ? nextVal
              ? "已开启灰度/明度预览 (G)"
              : "已恢复原色显示"
            : field === "flipX"
            ? nextVal
              ? "已水平翻转图片 (H)"
              : "已还原水平翻转"
            : nextVal
            ? "已垂直翻转图片 (V)"
            : "已还原垂直翻转"
        );
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        e.preventDefault();
        const count = selectedImageIds.size;
        const next = canvasImagesRef.current.filter(
          (img) => !selectedImageIds.has(img.id)
        );
        setSelectedImageIds(new Set());
        onCommitCanvasImages(next, { pushHistory: true });
        onNotify(count > 1 ? `已删除 ${count} 张图片` : "已删除图片");
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        setSelectedImageIds(new Set());
        return;
      }
      if (
        !mod &&
        !e.altKey &&
        (e.key === "ArrowUp" ||
          e.key === "ArrowDown" ||
          e.key === "ArrowLeft" ||
          e.key === "ArrowRight")
      ) {
        e.preventDefault();
        const step = e.shiftKey ? 10 : 2;
        const dx =
          e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy =
          e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        const next = canvasImagesRef.current.map((img) =>
          selectedImageIds.has(img.id)
            ? { ...img, x: img.x + dx, y: img.y + dy }
            : img
        );
        onCommitCanvasImages(next, { pushHistory: true, coalesce: true });
        return;
      }
    }

    if (e.altKey && !mod && (e.key === "ArrowUp" || e.key === "ArrowDown")) {
      e.preventDefault();
      if (selectedId && selectedId !== activeRoot.id) {
        const next = moveNodeOrder(
          tree,
          selectedId,
          e.key === "ArrowUp" ? -1 : 1
        );
        if (next !== tree) onCommitTree(next, { selectId: selectedId });
      }
      return;
    }

    const activeNodeTarget = selectedId ?? activeRoot.id;

    if (e.key === "Tab") {
      e.preventDefault();
      setSelectedImageIds(new Set());
      handleAddChild(activeNodeTarget);
      return;
    }
    if (e.key === "Enter") {
      e.preventDefault();
      setSelectedImageIds(new Set());
      handleAddSibling(activeNodeTarget);
      return;
    }
    if (e.key === "Delete" || e.key === "Backspace") {
      if (selectedId && selectedId !== activeRoot.id) {
        e.preventDefault();
        handleDeleteNode(selectedId);
      }
      return;
    }
    if (e.key === " " || e.key === "F2") {
      if (selectedId) {
        e.preventDefault();
        startEditingNode(selectedId);
      }
      return;
    }
    if (e.key === "." || e.key === "/") {
      if (selectedId) {
        const cur = findNodeById(activeRoot, selectedId);
        if (cur && cur.children.length > 0) {
          e.preventDefault();
          toggleCollapseNode(cur.id);
        }
      }
      return;
    }
    if (
      e.key === "ArrowUp" ||
      e.key === "ArrowDown" ||
      e.key === "ArrowLeft" ||
      e.key === "ArrowRight"
    ) {
      e.preventDefault();
      navigateByArrow(e.key);
      return;
    }
    if (e.key === "Escape") {
      if (sourceEditorImgId) {
        e.preventDefault();
        setSourceEditorImgId(null);
        return;
      }
      if (panTool) {
        e.preventDefault();
        setPanTool(false);
        return;
      }
      if (selectedNodeIds.size > 0 || selectedGroupId) {
        e.preventDefault();
        setSelectedNodeIds(new Set());
        setSelectedGroupId(null);
        return;
      }
      if (focusedRootId) {
        e.preventDefault();
        setFocusedRootId(null);
      }
    }
  };

  // Default: Middle-click drag anywhere pans canvas; Left-click drag on empty canvas starts Directional Marquee Selection
  const handleCanvasMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    const isInteractive = Boolean(
      target.closest("button, input, textarea, a, [data-mm-hud]")
    );

    // Middle mouse button ALWAYS pans the canvas (even over nodes/images/groups, PureRef style)
    if (e.button === 1 && !isInteractive) {
      e.preventDefault();
      if (editingId) commitEditingNode();
      setContextMenu(null);
      setImageContextMenu(null);
      setExportMenuOpen(false);
      viewportRef.current?.focus({ preventScroll: true });
      setIsPanning(true);
      panDragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        originX: panRef.current.x,
        originY: panRef.current.y,
      };
      return;
    }

    const isNodeClick = Boolean(target.closest("[data-mm-node]"));
    const isCanvasImgClick = Boolean(target.closest("[data-mm-canvas-img]"));
    const isGroupClick = Boolean(target.closest("[data-mm-group]"));
    const isPortOrConnClick = Boolean(
      target.closest("[data-mm-port], [data-mm-conn]")
    );

    if (
      isNodeClick ||
      isCanvasImgClick ||
      isGroupClick ||
      isPortOrConnClick ||
      isInteractive
    ) {
      return;
    }

    if (editingId) commitEditingNode();
    if (editingGroupId) setEditingGroupId(null);
    setContextMenu(null);
    setImageContextMenu(null);
    setSelectedConnectionId(null);
    setSelectedGroupId(null);
    setExportMenuOpen(false);
    setViewMenuOpen(false);
    setImageMenuOpen(false);
    viewportRef.current?.focus({ preventScroll: true });

    // Left-click when panTool is toggled ON -> pan canvas
    if (e.button === 0 && panTool) {
      e.preventDefault();
      setSelectedId(null);
      setSelectedNodeIds(new Set());
      setSelectedImageIds(new Set());
      setIsPanning(true);
      panDragRef.current = {
        startX: e.clientX,
        startY: e.clientY,
        originX: panRef.current.x,
        originY: panRef.current.y,
      };
      return;
    }

    // Default Left-click on empty canvas -> Directional Marquee Selection
    // Left->Right (top-left to bottom-right): Window Select (must fully contain)
    // Right->Left (bottom-right to top-left): Crossing Select (any intersection)
    if (e.button === 0) {
      e.preventDefault();
      const el = viewportRef.current;
      if (!el) return;
      const rect = el.getBoundingClientRect();
      const localX = e.clientX - rect.left;
      const localY = e.clientY - rect.top;
      const mode: "replace" | "add" | "subtract" = e.altKey
        ? "subtract"
        : e.shiftKey
        ? "add"
        : "replace";
      const baseNodes = new Set<string>(selectedNodeIds);
      if (selectedId) baseNodes.add(selectedId);
      const baseImages = new Set<string>(selectedImageIds);

      if (mode === "replace") {
        setSelectedId(null);
        setSelectedNodeIds(new Set());
        setSelectedImageIds(new Set());
      }

      marqueeStateRef.current = {
        startClientX: e.clientX,
        startClientY: e.clientY,
        startLocalX: localX,
        startLocalY: localY,
        mode,
        baseImages: mode === "replace" ? new Set() : baseImages,
        baseNodes: mode === "replace" ? new Set() : baseNodes,
        moved: false,
      };
      setMarqueeRect({
        startX: localX,
        startY: localY,
        curX: localX,
        curY: localY,
      });
    }
  };

  // Directional Marquee multi-select (nodes + images) mousemove / mouseup handler
  useEffect(() => {
    if (!marqueeRect) return;
    const computeHits = (
      st: NonNullable<typeof marqueeStateRef.current>,
      curLocalX: number,
      curLocalY: number
    ) => {
      const curZoom = Math.max(0.1, zoomRef.current);
      const curPan = panRef.current;
      const bx1 = (Math.min(st.startLocalX, curLocalX) - curPan.x) / curZoom;
      const by1 = (Math.min(st.startLocalY, curLocalY) - curPan.y) / curZoom;
      const bx2 = (Math.max(st.startLocalX, curLocalX) - curPan.x) / curZoom;
      const by2 = (Math.max(st.startLocalY, curLocalY) - curPan.y) / curZoom;
      // Left-to-Right = Window Select (full containment); Right-to-Left = Crossing Select (any intersection)
      const isWindowSelect = curLocalX >= st.startLocalX;

      const hitRect = (x: number, y: number, w: number, h: number) =>
        isWindowSelect
          ? x >= bx1 && x + w <= bx2 && y >= by1 && y + h <= by2
          : x < bx2 && x + w > bx1 && y < by2 && y + h > by1;

      const hitImages = new Set<string>();
      for (const ci of canvasImagesRef.current) {
        const ch = getCanvasImageHeight(ci);
        if (hitRect(ci.x, ci.y, ci.width, ch)) hitImages.add(ci.id);
      }

      const hitNodes = new Set<string>();
      for (const ln of layoutNodeMapRef.current.values()) {
        if (hitRect(ln.x, ln.y, ln.width, ln.height)) hitNodes.add(ln.id);
      }

      return { hitImages, hitNodes };
    };

    const onMove = (e: MouseEvent) => {
      const st = marqueeStateRef.current;
      const el = viewportRef.current;
      if (!st || !el) return;
      const rect = el.getBoundingClientRect();
      const curLocalX = e.clientX - rect.left;
      const curLocalY = e.clientY - rect.top;
      if (
        !st.moved &&
        Math.hypot(curLocalX - st.startLocalX, curLocalY - st.startLocalY) < 4
      ) {
        return;
      }
      st.moved = true;
      setMarqueeRect({
        startX: st.startLocalX,
        startY: st.startLocalY,
        curX: curLocalX,
        curY: curLocalY,
      });

      const { hitImages, hitNodes } = computeHits(st, curLocalX, curLocalY);
      setMarqueePreview({ nodes: hitNodes, images: hitImages });
    };

    const onUp = (e: MouseEvent) => {
      const st = marqueeStateRef.current;
      const el = viewportRef.current;
      marqueeStateRef.current = null;
      setMarqueeRect(null);
      setMarqueePreview(null);

      if (!st || !st.moved || !el) return;
      const rect = el.getBoundingClientRect();
      const curLocalX = e.clientX - rect.left;
      const curLocalY = e.clientY - rect.top;
      const { hitImages, hitNodes } = computeHits(st, curLocalX, curLocalY);

      const nextImages = new Set<string>(st.baseImages);
      const nextNodes = new Set<string>(st.baseNodes);
      if (st.mode === "subtract") {
        hitImages.forEach((id) => nextImages.delete(id));
        hitNodes.forEach((id) => nextNodes.delete(id));
      } else {
        hitImages.forEach((id) => nextImages.add(id));
        hitNodes.forEach((id) => nextNodes.add(id));
      }

      setSelectedImageIds(nextImages);
      if (nextNodes.size === 1 && nextImages.size === 0) {
        const onlyNode = Array.from(nextNodes)[0];
        setSelectedId(onlyNode);
        setSelectedNodeIds(new Set());
      } else if (nextNodes.size > 0) {
        setSelectedId(null);
        setSelectedNodeIds(nextNodes);
      } else {
        setSelectedId(null);
        setSelectedNodeIds(new Set());
      }
    };
    const onCancel = () => {
      marqueeStateRef.current = null;
      setMarqueeRect(null);
      setMarqueePreview(null);
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("blur", onCancel);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("blur", onCancel);
    };
  }, [Boolean(marqueeRect)]);

  useEffect(() => {
    if (!isPanning) return;
    const onMove = (e: MouseEvent) => {
      const drag = panDragRef.current;
      if (!drag) return;
      const nextPan = {
        x: Math.round(drag.originX + (e.clientX - drag.startX)),
        y: Math.round(drag.originY + (e.clientY - drag.startY)),
      };
      panRef.current = nextPan;
      setPan(nextPan);
    };
    const onUp = () => {
      setIsPanning(false);
      panDragRef.current = null;
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    window.addEventListener("blur", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      window.removeEventListener("blur", onUp);
    };
  }, [isPanning]);

  // Export SVG / PNG (embeds all node images cleanly)
  const handleExport = async (format: "svg" | "png") => {
    setExportMenuOpen(false);
    setExporting(true);
    try {
      const uniqueSrcs = new Set<string>();
      for (const ln of layoutResult.nodes) {
        for (const img of ln.node.images) {
          uniqueSrcs.add(img.src);
        }
      }
      for (const ci of canvasImagesRef.current) {
        uniqueSrcs.add(ci.src);
      }
      const resolvedMap = new Map<
        string,
        { dataUrl: string; width: number; height: number }
      >();
      await Promise.all(
        Array.from(uniqueSrcs).map(async (src) => {
          const info = await resolveImageToDataUrl(src, customDataDir);
          if (info) resolvedMap.set(src, info);
        })
      );

      const { svg, width, height } = buildMindMapExportSvg({
        layoutResult,
        canvasImages: canvasImagesRef.current,
        connections: connectionsRef.current,
        style: styleMode,
        themeColors: getComputedThemeColors(),
        resolvedImages: resolvedMap,
        imageScale,
      });

      const baseName =
        (memoTitle.trim() || "思维导图")
          .replace(/[\\/:*?"<>|]/g, "-")
          .slice(0, 48) || "mindmap";

      if (format === "svg") {
        const blob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `${baseName}.svg`;
        a.click();
        URL.revokeObjectURL(url);
        onNotify("已导出思维导图 SVG");
        return;
      }

      // Render SVG to 2x PNG
      const scale = 2;
      const svgBlob = new Blob([svg], { type: "image/svg+xml;charset=utf-8" });
      const svgUrl = URL.createObjectURL(svgBlob);
      const img = new Image();
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error("SVG render failed"));
        img.src = svgUrl;
      });
      const canvas = document.createElement("canvas");
      canvas.width = Math.min(8192, width * scale);
      canvas.height = Math.min(8192, height * scale);
      const ctx = canvas.getContext("2d");
      if (!ctx) throw new Error("Canvas unsupported");
      ctx.scale(canvas.width / width, canvas.height / height);
      ctx.drawImage(img, 0, 0, width, height);
      URL.revokeObjectURL(svgUrl);

      const pngUrl = canvas.toDataURL("image/png");
      const a = document.createElement("a");
      a.href = pngUrl;
      a.download = `${baseName}.png`;
      a.click();
      onNotify("已导出高清思维导图 PNG");
    } catch {
      onNotify("导出思维导图失败");
    } finally {
      setExporting(false);
    }
  };

  const toggleSplitOutline = () => {
    setSplitOutline((prev) => {
      const next = !prev;
      if (typeof window !== "undefined") {
        window.localStorage.setItem(SPLIT_OUTLINE_KEY, String(next));
      }
      return next;
    });
    window.requestAnimationFrame(() => fitView(1.0));
  };

  const changeImageScale = (next: MindMapImageScale) => {
    setImageScale(next);
    if (typeof window !== "undefined") {
      window.localStorage.setItem(IMAGE_SCALE_KEY, next);
    }
  };

  const selectedLayoutNode = selectedId
    ? layoutNodeMap.get(selectedId) ?? null
    : null;
  const imgMaxWidth = IMAGE_SCALE_MAX_WIDTH[imageScale];
  const hasCollapsedAny = collapsedIds.size > 0;
  const dotGridSize = Math.max(12, Math.round(22 * zoom));

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-background">
      {/* Clean Single-Line Mind Map Toolbar (secondary options tucked into dropdowns) */}
      <div className="relative z-30 flex h-8 shrink-0 flex-nowrap items-center justify-between gap-2 border-b border-border/50 bg-surface/20 px-3 text-xs">
        {/* Left: Undo/Redo + High-Frequency Creation & Selection Tools */}
        <div className="flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={onUndo}
            disabled={!canUndo}
            title="撤销 (Ctrl+Z)"
            className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-35"
          >
            <Undo2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={onRedo}
            disabled={!canRedo}
            title="重做 (Ctrl+Y)"
            className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-35"
          >
            <Redo2 className="h-3.5 w-3.5" />
          </button>

          <div className="mx-0.5 h-3.5 w-px bg-border/80" />

          <button
            type="button"
            onClick={() => handleAddChild(selectedId ?? activeRoot.id)}
            title="添加子节点 (Tab)"
            className="inline-flex h-6 items-center gap-1 rounded px-2 text-[11.5px] font-medium text-foreground transition-colors hover:bg-accent"
          >
            <CornerDownRight className="h-3.5 w-3.5 text-primary" />
            <span>子节点</span>
          </button>
          <button
            type="button"
            onClick={() => handleAddSibling(selectedId ?? activeRoot.id)}
            title="添加同级节点 (Enter)"
            className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11.5px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
          >
            <Plus className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">同级</span>
          </button>

          {/* Image Insert Dropdown (Free Canvas Image / Node Image) */}
          <div className="relative">
            <button
              type="button"
              disabled={savingImage}
              onClick={(e) => {
                e.stopPropagation();
                setImageMenuOpen((v) => !v);
                setViewMenuOpen(false);
                setExportMenuOpen(false);
                setShowHelp(false);
              }}
              title="插入自由贴图或节点内插图（也可直接 Ctrl+V 粘贴）"
              className="inline-flex h-6 items-center gap-1 rounded border border-primary/25 bg-primary/8 px-2 text-[11.5px] font-medium text-primary transition-colors hover:bg-primary/15 disabled:opacity-45"
            >
              <ImagePlus className="h-3.5 w-3.5" />
              <span>{savingImage ? "保存中..." : "贴图"}</span>
              <ChevronDown className="h-3 w-3 opacity-70" />
            </button>
            {imageMenuOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute left-0 top-7 z-50 w-44 rounded-lg border border-border bg-popover p-1 shadow-popover-soft"
              >
                <button
                  type="button"
                  onClick={() => {
                    setImageMenuOpen(false);
                    triggerPickCanvasImage();
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-popover-foreground hover:bg-accent"
                >
                  <ImagePlus className="h-3.5 w-3.5 text-primary" />
                  <span>画布自由贴图</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setImageMenuOpen(false);
                    triggerPickImage(selectedId ?? activeRoot.id);
                  }}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-popover-foreground hover:bg-accent"
                >
                  <ImageIcon className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>嵌入选中节点</span>
                </button>
              </div>
            )}
          </div>

          <button
            type="button"
            onClick={() => setPanTool((v) => !v)}
            title={
              panTool
                ? "当前为抓手平移模式（点击切回默认：左键框选 / 中键平移）"
                : "默认：左键拖空白框选（左上→右下完整选，右下→左上经过选），中键拖动画布平移；点击切换左键抓手平移"
            }
            className={`inline-flex h-6 items-center gap-1 rounded px-2 text-[11.5px] font-medium transition-colors ${
              panTool
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            }`}
          >
            {panTool ? (
              <>
                <Hand className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">抓手</span>
              </>
            ) : (
              <>
                <BoxSelect className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">框选</span>
              </>
            )}
          </button>

          {(selectedImageIds.size > 0 ||
            selectedNodeIds.size > 0 ||
            Boolean(selectedId)) && (
            <button
              type="button"
              onClick={handleCreateGroupFromSelection}
              title="将当前选中元素打包为分组框 (Ctrl+G)"
              className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11.5px] font-medium text-primary transition-colors hover:bg-primary/10"
            >
              <FolderPlus className="h-3.5 w-3.5" />
              <span className="hidden md:inline">新建组</span>
            </button>
          )}
        </div>

        {/* Right: Contextual Arrange + Outline Split + Unified View Dropdown + Export Dropdown */}
        <div className="flex shrink-0 items-center gap-1">
          {/* Reset Free Node Positions (shown only when any branch has been freely moved) */}
          {Object.keys(nodeOffsets).length > 0 && (
            <button
              type="button"
              onClick={() => {
                onCommitNodeOffsets({}, { pushHistory: true });
                onNotify("已恢复全部节点自动排版");
                window.requestAnimationFrame(() => fitView(1.0));
              }}
              title="将所有自由拖动的节点恢复默认自动排版"
              className="inline-flex h-6 items-center gap-1 rounded px-2 text-[11.5px] font-medium text-primary transition-colors hover:bg-primary/12"
            >
              <RefreshCw className="h-3 w-3" />
              <span>整理排版</span>
            </button>
          )}

          <button
            type="button"
            onClick={toggleSplitOutline}
            title="左侧同步显示幕布大纲（大纲与导图实时联动）"
            className={`inline-flex h-6 items-center gap-1 rounded px-2 text-[11.5px] font-medium transition-colors ${
              splitOutline
                ? "bg-primary/15 text-primary"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            }`}
          >
            <PanelLeft className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">大纲</span>
          </button>

          {/* Unified View & Style Dropdown (Layout, Style, Node Image Size, Smart Guides, Dot Grid, Actions) */}
          <div className="relative">
            <button
              type="button"
              data-mm-view-menu-btn="1"
              onClick={(e) => {
                e.stopPropagation();
                setViewMenuOpen((v) => !v);
                setImageMenuOpen(false);
                setExportMenuOpen(false);
                setShowHelp(false);
              }}
              title="布局、风格、参考线、画布网点与更多视图选项"
              className={`inline-flex h-6 items-center gap-1 rounded px-2 text-[11.5px] font-medium transition-colors ${
                viewMenuOpen
                  ? "bg-primary/15 text-primary"
                  : "text-muted-foreground hover:bg-accent hover:text-foreground"
              }`}
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>视图</span>
              <ChevronDown className="h-3 w-3 opacity-70" />
            </button>
            {viewMenuOpen && (
              <div
                data-mm-view-menu="1"
                onClick={(e) => e.stopPropagation()}
                className="absolute right-0 top-7 z-50 w-64 rounded-xl border border-border bg-popover p-2.5 text-xs text-popover-foreground shadow-popover-soft"
              >
                {/* Layout */}
                <div className="mb-2.5">
                  <div className="mb-1 text-[10.5px] font-medium text-muted-foreground">
                    导图布局
                  </div>
                  <div className="grid grid-cols-3 gap-1 rounded-md border border-border/70 bg-background/70 p-0.5">
                    {(
                      [
                        { id: "right", label: "逻辑图", Icon: GitBranch },
                        { id: "both", label: "导图", Icon: Waypoints },
                        { id: "down", label: "组织图", Icon: Network },
                      ] as const
                    ).map(({ id, label, Icon }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => onChangeLayout(id)}
                        className={`inline-flex h-6 items-center justify-center gap-1 rounded text-[11px] font-medium transition-colors ${
                          layout === id
                            ? "bg-card text-foreground shadow-sm"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        <Icon className="h-3 w-3" />
                        <span>{label}</span>
                      </button>
                    ))}
                  </div>
                </div>

                {/* Style */}
                <div className="mb-2.5">
                  <div className="mb-1 text-[10.5px] font-medium text-muted-foreground">
                    视觉风格
                  </div>
                  <div className="grid grid-cols-3 gap-1 rounded-md border border-border/70 bg-background/70 p-0.5">
                    {(
                      [
                        { id: "mubu", label: "幕布" },
                        { id: "card", label: "卡片" },
                        { id: "minimal", label: "极简" },
                      ] as const
                    ).map(({ id, label }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => onChangeStyle(id)}
                        className={`inline-flex h-6 items-center justify-center rounded text-[11px] font-medium transition-colors ${
                          styleMode === id
                            ? "bg-card text-foreground shadow-sm"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Node Image Size */}
                <div className="mb-2.5">
                  <div className="mb-1 text-[10.5px] font-medium text-muted-foreground">
                    节点内图片尺寸
                  </div>
                  <div className="grid grid-cols-3 gap-1 rounded-md border border-border/70 bg-background/70 p-0.5">
                    {(
                      [
                        { id: "sm", label: "小图" },
                        { id: "md", label: "中图" },
                        { id: "lg", label: "大图" },
                      ] as const
                    ).map(({ id, label }) => (
                      <button
                        key={id}
                        type="button"
                        onClick={() => changeImageScale(id)}
                        className={`inline-flex h-6 items-center justify-center rounded text-[11px] transition-colors ${
                          imageScale === id
                            ? "bg-card font-medium text-foreground shadow-sm"
                            : "text-muted-foreground hover:text-foreground"
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="my-2 h-px bg-border/60" />

                {/* Canvas Assistance Toggles */}
                <div className="space-y-1">
                  <button
                    type="button"
                    onClick={toggleSmartGuides}
                    className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent"
                  >
                    <span className="flex items-center gap-2">
                      <Magnet
                        className={`h-3.5 w-3.5 ${
                          smartGuidesEnabled
                            ? "text-rose-500"
                            : "text-muted-foreground"
                        }`}
                      />
                      <span>拖拽智能参考线</span>
                    </span>
                    <span
                      className={`inline-flex h-4 w-7 items-center rounded-full p-0.5 transition-colors ${
                        smartGuidesEnabled ? "bg-primary" : "bg-muted"
                      }`}
                    >
                      <span
                        className={`h-3 w-3 rounded-full bg-white shadow-xs transition-transform ${
                          smartGuidesEnabled ? "translate-x-3" : "translate-x-0"
                        }`}
                      />
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={toggleDotGrid}
                    className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs transition-colors hover:bg-accent"
                  >
                    <span className="flex items-center gap-2">
                      <LayoutGrid
                        className={`h-3.5 w-3.5 ${
                          showDotGrid
                            ? "text-primary"
                            : "text-muted-foreground"
                        }`}
                      />
                      <span>显示画布网点</span>
                    </span>
                    <span
                      className={`inline-flex h-4 w-7 items-center rounded-full p-0.5 transition-colors ${
                        showDotGrid ? "bg-primary" : "bg-muted"
                      }`}
                    >
                      <span
                        className={`h-3 w-3 rounded-full bg-white shadow-xs transition-transform ${
                          showDotGrid ? "translate-x-3" : "translate-x-0"
                        }`}
                      />
                    </span>
                  </button>
                </div>

                <div className="my-2 h-px bg-border/60" />

                {/* Secondary Actions */}
                <div className="space-y-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setViewMenuOpen(false);
                      if (hasCollapsedAny) expandAll();
                      else collapseAll();
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-popover-foreground hover:bg-accent"
                  >
                    {hasCollapsedAny ? (
                      <ChevronsUpDown className="h-3.5 w-3.5 text-primary" />
                    ) : (
                      <ChevronsDownUp className="h-3.5 w-3.5 text-muted-foreground" />
                    )}
                    <span>{hasCollapsedAny ? "展开全部节点" : "折叠全部子分支"}</span>
                  </button>
                  <button
                    type="button"
                    disabled={!selectedId || selectedId === activeRoot.id}
                    onClick={() => {
                      setViewMenuOpen(false);
                      if (!selectedId || selectedId === activeRoot.id) return;
                      const cur = findNodeById(tree, selectedId);
                      if (!cur) return;
                      onCommitTree(toggleNodeTaskKind(tree, cur.id), {
                        selectId: cur.id,
                      });
                    }}
                    className="flex w-full items-center justify-between rounded-md px-2 py-1.5 text-left text-xs text-popover-foreground hover:bg-accent disabled:opacity-40"
                  >
                    <span className="flex items-center gap-2">
                      <ListTodo className="h-3.5 w-3.5 text-muted-foreground" />
                      <span>切换待办任务</span>
                    </span>
                    <span className="font-mono text-[10px] text-muted-foreground">
                      Ctrl+Enter
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setViewMenuOpen(false);
                      setShowHelp(true);
                    }}
                    className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-popover-foreground hover:bg-accent"
                  >
                    <HelpCircle className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>快捷键说明</span>
                  </button>
                </div>
              </div>
            )}
          </div>

          {/* Export Dropdown */}
          <div className="relative">
            <button
              type="button"
              disabled={exporting}
              onClick={(e) => {
                e.stopPropagation();
                setExportMenuOpen((v) => !v);
                setViewMenuOpen(false);
                setImageMenuOpen(false);
                setShowHelp(false);
              }}
              title="导出思维导图图片"
              className="inline-flex h-6 items-center gap-1 rounded px-2 text-[11.5px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground disabled:opacity-45"
            >
              <Download className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">
                {exporting ? "导出中..." : "导出"}
              </span>
            </button>
            {exportMenuOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute right-0 top-7 z-50 w-36 rounded-lg border border-border bg-popover p-1 shadow-popover-soft"
              >
                <button
                  type="button"
                  onClick={() => void handleExport("png")}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-popover-foreground hover:bg-accent"
                >
                  <LayoutGrid className="h-3.5 w-3.5 text-primary" />
                  <span>导出为 PNG</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleExport("svg")}
                  className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-popover-foreground hover:bg-accent"
                >
                  <Download className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>导出为 SVG</span>
                </button>
              </div>
            )}
          </div>

          {/* Shortcuts Help Popover (triggered from View menu) */}
          {showHelp && (
            <div
              onClick={(e) => e.stopPropagation()}
              className="absolute right-3 top-9 z-50 w-64 rounded-lg border border-border bg-popover p-3 text-xs text-popover-foreground shadow-popover-soft"
            >
              <div className="mb-2 flex items-center justify-between font-semibold text-foreground">
                <span>思维导图快捷键</span>
                <button
                  type="button"
                  onClick={() => setShowHelp(false)}
                  className="rounded p-0.5 text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="space-y-1.5 text-[11.5px]">
                {[
                  ["左键拖空白", "左上→右下完整选 / 右下→左上经过选"],
                  ["中键拖画布", "任意位置平移画布"],
                  ["Ctrl+G / Ctrl+Shift+G", "新建分组 / 解散分组"],
                  ["F", "聚焦选中元素 / 恢复视角"],
                  ["H / V / G", "图片水平翻转 / 垂直翻转 / 灰度"],
                  ["Tab / Enter", "添加子节点 / 同级节点"],
                  ["Ctrl+V", "粘贴图片到画布并记录来源"],
                  ["拖 8 个圆点", "自由拉线连接节点或图片"],
                  ["Alt + 拖拽", "临时禁用智能参考线吸附"],
                ].map(([k, desc]) => (
                  <div
                    key={k}
                    className="flex items-center justify-between gap-2"
                  >
                    <span className="text-muted-foreground">{desc}</span>
                    <kbd className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[10px] text-foreground">
                      {k}
                    </kbd>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Main Workspace: Optional Left Mubu Outline + Right Mind Map Canvas */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {splitOutline && (
          <>
            <div
              style={{ width: outlineWidth }}
              className="hidden md:flex min-h-0 shrink-0 flex-col border-r border-border/60 bg-surface/15 overflow-hidden"
            >
              <div className="flex h-7 shrink-0 items-center justify-between border-b border-border/50 px-2.5 text-[11px] font-medium text-muted-foreground">
                <span className="flex items-center gap-1.5">
                  <ListTree className="h-3.5 w-3.5 text-primary" />
                  <span>大纲同步</span>
                </span>
                <span className="text-[10px] opacity-75">实时双向同步</span>
              </div>
              <OutlineEditor
                tree={tree}
                selectedId={selectedId}
                focusedRootId={focusedRootId}
                collapsedIds={collapsedIds}
                customDataDir={customDataDir}
                compact
                onSelectNode={(id) => {
                  setSelectedImageIds(new Set());
                  setSelectedId(id);
                  centerOnNode(id, true);
                }}
                onFocusRootChange={setFocusedRootId}
                onToggleCollapse={toggleCollapseNode}
                onExpandNode={expandNode}
                onCommitTree={onCommitTree}
                onInsertImageFiles={onInsertImageFiles}
                onUndo={onUndo}
                onRedo={onRedo}
              />
            </div>

            <div
              role="separator"
              aria-orientation="vertical"
              onMouseDown={(e) => {
                e.preventDefault();
                setResizingOutline(true);
              }}
              className={`hidden md:flex w-px shrink-0 cursor-col-resize items-center justify-center transition-colors ${
                resizingOutline
                  ? "bg-primary"
                  : "bg-border/60 hover:bg-primary/65"
              }`}
            />
          </>
        )}

        {/* Interactive Mind Map Infinite Canvas */}
        <div
          ref={viewportRef}
          tabIndex={0}
          onKeyDown={handleCanvasKeyDown}
          onMouseDown={handleCanvasMouseDown}
          onMouseMove={(e) => {
            const rect = e.currentTarget.getBoundingClientRect();
            const curZoom = Math.max(0.1, zoomRef.current);
            const curPan = panRef.current;
            lastPointerWorldRef.current = {
              x: (e.clientX - rect.left - curPan.x) / curZoom,
              y: (e.clientY - rect.top - curPan.y) / curZoom,
              inside: true,
            };
          }}
          onMouseLeave={() => {
            lastPointerWorldRef.current.inside = false;
          }}
          onDoubleClick={(e) => {
            const target = e.target as HTMLElement;
            if (
              !target.closest("[data-mm-node]") &&
              !target.closest("[data-mm-canvas-img]") &&
              !target.closest("[data-mm-hud]")
            ) {
              fitView(1.0);
            }
          }}
          onDragOver={(e) => {
            if (
              e.dataTransfer.types.includes("Files") &&
              !e.dataTransfer.types.includes("application/x-shibaplan-memo")
            ) {
              e.preventDefault();
              e.dataTransfer.dropEffect = "copy";
              if (!canvasFileDragOver) setCanvasFileDragOver(true);
            }
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
              setCanvasFileDragOver(false);
              setFileDropNodeId(null);
            }
          }}
          onAuxClick={(e) => {
            if (e.button === 1) e.preventDefault();
          }}
          onDrop={(e) => {
            setCanvasFileDragOver(false);
            setFileDropNodeId(null);
            if (e.dataTransfer.types.includes("application/x-shibaplan-memo")) {
              return;
            }
            const files = extractImageFilesFromTransfer(e.dataTransfer);
            if (files.length > 0) {
              e.preventDefault();
              e.stopPropagation();
              const sources = extractImageSourcesFromTransfer(
                e.dataTransfer,
                files,
                "file"
              );
              const rect = e.currentTarget.getBoundingClientRect();
              const curZoom = Math.max(0.1, zoomRef.current);
              const curPan = panRef.current;
              const dropWorldX = Math.round(
                (e.clientX - rect.left - curPan.x) / curZoom -
                  DEFAULT_CANVAS_IMG_WIDTH / 2
              );
              const dropWorldY = Math.round(
                (e.clientY - rect.top - curPan.y) / curZoom - 80
              );
              void insertFreeCanvasImagesAt(
                files,
                {
                  x: dropWorldX,
                  y: dropWorldY,
                },
                sources
              );
            }
          }}
          style={
            showDotGrid
              ? {
                  backgroundImage:
                    "radial-gradient(circle, hsl(var(--muted-foreground) / 0.17) 1px, transparent 1px)",
                  backgroundSize: `${dotGridSize}px ${dotGridSize}px`,
                  backgroundPosition: `${pan.x % dotGridSize}px ${pan.y % dotGridSize}px`,
                }
              : undefined
          }
          className={`relative min-h-0 flex-1 overflow-hidden select-none focus:outline-none ${
            isPanning
              ? "cursor-grabbing"
              : panTool
              ? "cursor-grab"
              : "cursor-default"
          } ${
            canvasFileDragOver && !fileDropNodeId
              ? "ring-2 ring-inset ring-primary/45"
              : ""
          }`}
        >
          {/* Focus Mode Breadcrumb Pill (top-left inside canvas) */}
          {breadcrumbs.length > 0 && (
            <div
              data-mm-hud="1"
              className="absolute left-3 top-3 z-30 flex max-w-[80%] items-center gap-1 rounded-lg border border-border bg-popover/90 px-2.5 py-1 text-xs shadow-popover-soft backdrop-blur-md"
            >
              <Crosshair className="mr-0.5 h-3.5 w-3.5 shrink-0 text-primary" />
              {breadcrumbs.map((crumb, idx) => {
                const isLast = idx === breadcrumbs.length - 1;
                return (
                  <React.Fragment key={crumb.id}>
                    {idx > 0 && (
                      <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground/60" />
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setFocusedRootId(idx === 0 ? null : crumb.id)
                      }
                      className={`max-w-[140px] truncate rounded px-1.5 py-0.5 transition-colors ${
                        isLast
                          ? "font-medium text-foreground"
                          : "text-muted-foreground hover:bg-accent hover:text-foreground"
                      }`}
                    >
                      {crumb.text.trim() || (idx === 0 ? "全部主题" : "分支")}
                    </button>
                  </React.Fragment>
                );
              })}
              <button
                type="button"
                onClick={() => setFocusedRootId(null)}
                className="ml-1 rounded bg-muted px-1.5 py-0.5 text-[10.5px] text-muted-foreground hover:text-foreground"
              >
                退出聚焦
              </button>
            </div>
          )}

          {/* World Transform Layer */}
          <div
            style={{
              transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
              transformOrigin: "0 0",
            }}
            className="pointer-events-none absolute left-0 top-0"
          >
            {/* Groups / Frames Layer (rendered behind edges, nodes, and images) */}
            {groups.map((grp) => {
              const isLive = liveGroupTransform?.groupId === grp.id;
              const gx = isLive ? liveGroupTransform!.x : grp.x;
              const gy = isLive ? liveGroupTransform!.y : grp.y;
              const gw = isLive ? liveGroupTransform!.width : grp.width;
              const gh = isLive ? liveGroupTransform!.height : grp.height;
              const isSelectedGrp = selectedGroupId === grp.id;
              const isEditingGrp = editingGroupId === grp.id;
              const colorStyle = getGroupColorStyle(grp.color);
              const invScale = Math.max(0.65, Math.min(1.5, 1 / Math.max(0.25, zoom)));

              const startGroupMove = (e: React.MouseEvent) => {
                if (e.button !== 0 || isEditingGrp) return;
                e.stopPropagation();
                if (editingId) commitEditingNode();
                setSelectedGroupId(grp.id);
                setSelectedId(null);
                setSelectedNodeIds(new Set());
                setSelectedImageIds(new Set());
                setSelectedConnectionId(null);
                viewportRef.current?.focus({ preventScroll: true });

                const { containedNodeIds, containedImageIds } =
                  findItemsInsideGroup(grp);
                groupDragRef.current = {
                  mode: "move",
                  groupId: grp.id,
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  orig: { x: grp.x, y: grp.y, width: grp.width, height: grp.height },
                  containedNodeIds,
                  containedImageIds,
                  moved: false,
                };
              };

              const startGroupResize = (
                e: React.MouseEvent,
                handle: MindMapAnchor
              ) => {
                if (e.button !== 0) return;
                e.stopPropagation();
                e.preventDefault();
                setSelectedGroupId(grp.id);
                groupDragRef.current = {
                  mode: "resize",
                  groupId: grp.id,
                  handle,
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  orig: { x: grp.x, y: grp.y, width: grp.width, height: grp.height },
                  containedNodeIds: [],
                  containedImageIds: [],
                  moved: false,
                };
              };

              const GROUP_RESIZE_HANDLES: {
                dir: MindMapAnchor;
                pos: React.CSSProperties;
                cursor: string;
              }[] = [
                { dir: "nw", pos: { left: -4, top: -4 }, cursor: "nwse-resize" },
                { dir: "n", pos: { left: "50%", top: -4, transform: "translateX(-50%)" }, cursor: "ns-resize" },
                { dir: "ne", pos: { right: -4, top: -4 }, cursor: "nesw-resize" },
                { dir: "e", pos: { right: -4, top: "50%", transform: "translateY(-50%)" }, cursor: "ew-resize" },
                { dir: "se", pos: { right: -4, bottom: -4 }, cursor: "nwse-resize" },
                { dir: "s", pos: { left: "50%", bottom: -4, transform: "translateX(-50%)" }, cursor: "ns-resize" },
                { dir: "sw", pos: { left: -4, bottom: -4 }, cursor: "nesw-resize" },
                { dir: "w", pos: { left: -4, top: "50%", transform: "translateY(-50%)" }, cursor: "ew-resize" },
              ];

              return (
                <div
                  key={grp.id}
                  data-mm-group="1"
                  data-mm-group-id={grp.id}
                  onMouseDown={startGroupMove}
                  style={{
                    left: gx,
                    top: gy,
                    width: gw,
                    height: gh,
                    backgroundColor: colorStyle.bg,
                    borderColor: isSelectedGrp
                      ? colorStyle.swatch
                      : colorStyle.border,
                    zIndex: 1,
                  }}
                  className={`group/mmgrp pointer-events-auto absolute rounded-xl border-2 transition-shadow ${
                    isSelectedGrp
                      ? "shadow-card-hover"
                      : "border-dashed hover:border-solid"
                  }`}
                >
                  {/* Group Header Bar (draggable + double-click rename) */}
                  <div
                    onMouseDown={startGroupMove}
                    onDoubleClick={(e) => {
                      e.stopPropagation();
                      groupDragRef.current = null;
                      setSelectedGroupId(grp.id);
                      setEditingGroupId(grp.id);
                      setEditingGroupTitle(grp.title);
                    }}
                    style={{
                      backgroundColor: colorStyle.headerBg,
                      color: colorStyle.headerText,
                    }}
                    className="flex h-8 cursor-move items-center justify-between gap-2 rounded-t-[10px] px-2.5 select-none"
                  >
                    {isEditingGrp ? (
                      <input
                        type="text"
                        autoFocus
                        value={editingGroupTitle}
                        onMouseDown={(e) => e.stopPropagation()}
                        onChange={(e) => setEditingGroupTitle(e.target.value)}
                        onBlur={() => {
                          const trimmed = editingGroupTitle.trim() || "未命名分组";
                          if (trimmed !== grp.title) {
                            onCommitGroups(
                              groupsRef.current.map((item) =>
                                item.id === grp.id ? { ...item, title: trimmed } : item
                              ),
                              { pushHistory: true }
                            );
                          }
                          setEditingGroupId(null);
                        }}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.key === "Enter") {
                            (e.currentTarget as HTMLInputElement).blur();
                          } else if (e.key === "Escape") {
                            setEditingGroupId(null);
                          }
                        }}
                        className="h-6 min-w-[80px] max-w-[220px] rounded border border-border bg-background/95 px-1.5 text-xs font-semibold text-foreground focus:border-primary focus:outline-none"
                      />
                    ) : (
                      <span
                        title="双击重命名分组，拖动可整体移动组内元素"
                        className="truncate text-xs font-semibold tracking-tight"
                      >
                        {grp.title}
                      </span>
                    )}

                    {/* Quick Group Header Actions */}
                    <div
                      onMouseDown={(e) => e.stopPropagation()}
                      className={`flex items-center gap-0.5 transition-opacity ${
                        isSelectedGrp
                          ? "opacity-100"
                          : "opacity-0 group-hover/mmgrp:opacity-100"
                      }`}
                    >
                      <button
                        type="button"
                        title="自动贴合组内元素"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleAutoFitGroup(grp.id);
                        }}
                        className="flex h-5 w-5 items-center justify-center rounded hover:bg-black/10"
                      >
                        <Maximize2 className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        title="解散分组 (Ctrl+Shift+G)"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleUngroup(grp.id);
                        }}
                        className="flex h-5 w-5 items-center justify-center rounded hover:bg-black/10"
                      >
                        <Ungroup className="h-3 w-3" />
                      </button>
                    </div>
                  </div>

                  {/* 8 Illustrator-style Square Resize Handles when Selected */}
                  {isSelectedGrp &&
                    GROUP_RESIZE_HANDLES.map((h) => (
                      <div
                        key={h.dir}
                        onMouseDown={(e) => startGroupResize(e, h.dir)}
                        style={{
                          ...h.pos,
                          cursor: h.cursor,
                          borderColor: colorStyle.swatch,
                          transform: `${h.pos.transform ?? ""} scale(${invScale})`.trim(),
                        }}
                        className="pointer-events-auto absolute h-2 w-2 rounded-[1px] border-[1.5px] bg-white shadow-xs"
                      />
                    ))}
                </div>
              );
            })}

            {/* SVG Edges Layer */}
            <svg
              className="pointer-events-none absolute left-0 top-0 overflow-visible"
              width="1"
              height="1"
            >
              {layoutResult.edges.map((edge) => {
                const pal =
                  MINDMAP_BRANCH_PALETTES[
                    edge.branchIndex % MINDMAP_BRANCH_PALETTES.length
                  ];
                const isSelectedBranch =
                  edge.toId === selectedId || edge.fromId === selectedId;
                const stroke =
                  styleMode === "minimal"
                    ? isSelectedBranch
                      ? "hsl(var(--primary))"
                      : "hsl(var(--muted-foreground) / 0.42)"
                    : pal.stroke;
                const strokeW = edge.depth === 1 ? 2.2 : 1.65;
                return (
                  <path
                    key={edge.id}
                    d={edge.path}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={isSelectedBranch ? strokeW + 0.6 : strokeW}
                    strokeLinecap="round"
                    opacity={
                      styleMode === "minimal"
                        ? 1
                        : isSelectedBranch
                        ? 0.96
                        : 0.72
                    }
                  />
                );
              })}
            </svg>

            {/* HTML Nodes Layer */}
            {layoutResult.nodes.map((ln) => {
              const { node, depth, side, branchIndex, collapsed, hiddenCount } =
                ln;
              const isRoot = depth === 0;
              const isL1 = depth === 1;
              const isSelected =
                selectedId === node.id || selectedNodeIds.has(node.id);
              const isMarqueePreview =
                !isSelected && Boolean(marqueePreview?.nodes.has(node.id));
              const isEditing = editingId === node.id;
              const hasChildren = node.children.length > 0;
              const pal =
                MINDMAP_BRANCH_PALETTES[
                  branchIndex % MINDMAP_BRANCH_PALETTES.length
                ];

              const isFileTarget = fileDropNodeId === node.id;
              const isDropInside =
                dropHint?.targetId === node.id &&
                dropHint.placement === "inside";
              const isDropBefore =
                dropHint?.targetId === node.id &&
                dropHint.placement === "before";
              const isDropAfter =
                dropHint?.targetId === node.id &&
                dropHint.placement === "after";

              // Compute node surface appearance based on styleMode & depth
              let cardClasses = "";
              let baseInsetShadow = "";
              let cardInlineStyle: React.CSSProperties = {
                width: "max-content",
                minWidth: isRoot ? 96 : 56,
                maxWidth: Math.max(
                  isRoot ? 340 : 280,
                  node.images.length > 0 ? imgMaxWidth + 32 : 0
                ),
              };

              if (isRoot) {
                cardClasses =
                  "rounded-xl bg-primary px-5 py-2.5 text-[15px] font-semibold text-primary-foreground shadow-card-hover";
              } else if (styleMode === "mubu") {
                if (isL1) {
                  cardClasses =
                    "rounded-lg border bg-card px-3.5 py-2 text-[13.5px] font-medium text-foreground shadow-card-rest";
                  baseInsetShadow = `inset 3px 0 0 ${pal.stroke}`;
                  cardInlineStyle = {
                    ...cardInlineStyle,
                    borderColor: pal.border,
                    boxShadow: baseInsetShadow,
                  };
                } else if (node.images.length > 0) {
                  cardClasses =
                    "rounded-lg border border-border/75 bg-card/90 px-3 py-2 text-[12.5px] text-foreground shadow-card-rest";
                  cardInlineStyle = {
                    ...cardInlineStyle,
                    borderBottomColor: pal.stroke,
                    borderBottomWidth: 2,
                  };
                } else {
                  cardClasses =
                    "rounded-md px-2.5 py-1.5 text-[12.5px] text-foreground transition-colors hover:bg-foreground/[0.04]";
                  cardInlineStyle = {
                    ...cardInlineStyle,
                    borderBottomWidth: 1.5,
                    borderBottomStyle: "solid",
                    borderBottomColor: pal.border,
                    backgroundColor: "hsl(var(--background) / 0.88)",
                  };
                }
              } else if (styleMode === "card") {
                cardClasses = `rounded-lg border bg-card ${
                  isL1
                    ? "px-3.5 py-2 text-[13.5px] font-medium"
                    : "px-3 py-1.5 text-[12.5px]"
                } text-foreground shadow-card-rest`;
                cardInlineStyle = {
                  ...cardInlineStyle,
                  borderColor: isL1 ? pal.border : undefined,
                  borderLeftWidth: 3,
                  borderLeftColor: pal.stroke,
                };
              } else {
                // minimal
                cardClasses = `rounded-lg border border-border/80 bg-card ${
                  isL1
                    ? "px-3.5 py-2 text-[13.5px] font-medium"
                    : "px-3 py-1.5 text-[12.5px]"
                } text-foreground shadow-card-rest`;
              }

              // Unmistakable high-contrast selection highlight (never overridden by inset boxShadow)
              if (isSelected) {
                if (isRoot) {
                  cardInlineStyle = {
                    ...cardInlineStyle,
                    outline: "2.5px solid hsl(var(--primary))",
                    outlineOffset: "3px",
                    boxShadow:
                      "0 0 0 5px hsl(var(--primary) / 0.18), var(--shadow-card-hover)",
                  };
                } else {
                  const glowShadow =
                    "0 0 0 4px hsl(var(--primary) / 0.16), var(--shadow-card-hover)";
                  cardInlineStyle = {
                    ...cardInlineStyle,
                    outline: "2px solid hsl(var(--primary))",
                    outlineOffset: "1px",
                    backgroundColor: "hsl(var(--primary) / 0.11)",
                    ...(cardInlineStyle.borderBottomColor
                      ? { borderBottomColor: "hsl(var(--primary))" }
                      : { borderColor: "hsl(var(--primary))" }),
                    boxShadow: baseInsetShadow
                      ? `${baseInsetShadow}, ${glowShadow}`
                      : glowShadow,
                  };
                }
              } else if (isMarqueePreview) {
                cardInlineStyle = {
                  ...cardInlineStyle,
                  outline: "2px dashed hsl(var(--primary) / 0.8)",
                  outlineOffset: "2px",
                  backgroundColor: "hsl(var(--primary) / 0.08)",
                };
              }

              // Collapse button placement along outer branch edge
              const collapsePosStyle: React.CSSProperties =
                side === "left"
                  ? {
                      left: -12,
                      top: "50%",
                      transform: "translate(-50%, -50%)",
                    }
                  : side === "down"
                  ? {
                      left: "50%",
                      bottom: -12,
                      transform: "translate(-50%, 50%)",
                    }
                  : {
                      right: -12,
                      top: "50%",
                      transform: "translate(50%, -50%)",
                    };

              return (
                <div
                  key={node.id}
                  data-mm-node="1"
                  data-mm-node-id={node.id}
                  ref={(el) => registerNodeEl(node.id, el)}
                  style={{
                    left: ln.x,
                    top: ln.y,
                    zIndex: isSelected ? 30 : 15,
                    ...cardInlineStyle,
                  }}
                  onDragOver={(e) => {
                    if (!e.dataTransfer.types.includes("Files")) return;
                    e.preventDefault();
                    e.stopPropagation();
                    e.dataTransfer.dropEffect = "copy";
                    if (fileDropNodeId !== node.id) {
                      setFileDropNodeId(node.id);
                    }
                  }}
                  onDragLeave={(e) => {
                    if (
                      !e.currentTarget.contains(e.relatedTarget as Node | null)
                    ) {
                      if (fileDropNodeId === node.id) setFileDropNodeId(null);
                    }
                  }}
                  onDrop={(e) => {
                    const files = extractImageFilesFromTransfer(e.dataTransfer);
                    if (files.length === 0) return;
                    e.preventDefault();
                    e.stopPropagation();
                    setFileDropNodeId(null);
                    setCanvasFileDragOver(false);
                    void onInsertImageFiles(node.id, files);
                  }}
                  onMouseDown={(e) => {
                    if (e.button === 1) return; // Let middle-click bubble to canvas pan
                    e.stopPropagation();
                    if (editingId && editingId !== node.id) {
                      commitEditingNode();
                    }
                    setContextMenu(null);
                    setImageContextMenu(null);
                    setSelectedConnectionId(null);
                    setSelectedGroupId(null);
                    if (e.button === 0 && e.shiftKey) {
                      const next = new Set<string>(selectedNodeIds);
                      if (selectedId) next.add(selectedId);
                      if (next.has(node.id)) next.delete(node.id);
                      else next.add(node.id);
                      setSelectedId(null);
                      setSelectedNodeIds(next);
                      viewportRef.current?.focus({ preventScroll: true });
                      return;
                    }
                    setSelectedImageIds(new Set());
                    setSelectedNodeIds(new Set());
                    setSelectedId(node.id);
                    if (!isEditing) {
                      viewportRef.current?.focus({ preventScroll: true });
                    }
                    const targetEl = e.target as HTMLElement;
                    const clickedControl = Boolean(
                      targetEl.closest("button, textarea, input, a, img")
                    );
                    if (
                      e.button === 0 &&
                      !isEditing &&
                      !clickedControl
                    ) {
                      const existingOff = nodeOffsetsRef.current[node.id] ?? {
                        dx: 0,
                        dy: 0,
                      };
                      nodeDragRef.current = {
                        sourceId: node.id,
                        isRoot,
                        label: node.text.trim() || "未命名节点",
                        startX: e.clientX,
                        startY: e.clientY,
                        baseDx: existingOff.dx,
                        baseDy: existingOff.dy,
                        origRect: {
                          x: ln.x,
                          y: ln.y,
                          width: ln.width,
                          height: ln.height,
                        },
                        active: false,
                      };
                    }
                  }}
                  onDoubleClick={(e) => {
                    e.stopPropagation();
                    nodeDragRef.current = null;
                    startEditingNode(node.id);
                  }}
                  onContextMenu={(e) => {
                    e.preventDefault();
                    e.stopPropagation();
                    if (editingId && editingId !== node.id) {
                      commitEditingNode();
                    }
                    setSelectedId(node.id);
                    const menuW = 176;
                    const menuH = 260;
                    setContextMenu({
                      nodeId: node.id,
                      left: Math.max(
                        8,
                        Math.min(e.clientX, window.innerWidth - menuW - 8)
                      ),
                      top: Math.max(
                        8,
                        Math.min(e.clientY, window.innerHeight - menuH - 8)
                      ),
                    });
                  }}
                  className={`group/node pointer-events-auto absolute transition-shadow ${
                    isEditing
                      ? "cursor-text"
                      : "cursor-grab active:cursor-grabbing"
                  } ${cardClasses} ${
                    isFileTarget || isDropInside
                      ? "ring-2 ring-dashed ring-primary shadow-card-hover"
                      : ""
                  } ${
                    draggingNodeId === node.id && dragGhost ? "opacity-40" : ""
                  }`}
                >
                  {/* Drop Indicator Bars */}
                  {isDropBefore && (
                    <div className="pointer-events-none absolute -top-2 left-0 right-0 h-1 rounded-full bg-primary shadow-sm" />
                  )}
                  {isDropAfter && (
                    <div className="pointer-events-none absolute -bottom-2 left-0 right-0 h-1 rounded-full bg-primary shadow-sm" />
                  )}
                  {isDropInside && (
                    <div className="pointer-events-none absolute -top-6 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-primary px-2 py-0.5 text-[10px] font-medium text-primary-foreground shadow">
                      设为子节点
                    </div>
                  )}
                  {isFileTarget && (
                    <div className="pointer-events-none absolute -top-6 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-full bg-primary px-2 py-0.5 text-[10px] font-medium text-primary-foreground shadow">
                      松开插入图片
                    </div>
                  )}

                  {/* Node Text / Inline Editor */}
                  <div className="flex items-start gap-1.5">
                    {node.kind === "task" && !isRoot && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onCommitTree(toggleNodeCheckbox(tree, node.id), {
                            selectId: node.id,
                          });
                        }}
                        aria-label={node.checked ? "取消完成" : "完成待办"}
                        className={`mt-[2px] flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3.5px] border transition-colors ${
                          node.checked
                            ? "border-primary bg-primary text-primary-foreground"
                            : "border-muted-foreground/55 bg-background hover:border-primary"
                        }`}
                      >
                        {node.checked && (
                          <Check className="h-2.5 w-2.5 stroke-[2.75]" />
                        )}
                      </button>
                    )}

                    {isEditing ? (
                      <textarea
                        ref={editingInputRef}
                        rows={1}
                        value={editingDraft}
                        onClick={(e) => e.stopPropagation()}
                        onMouseDown={(e) => e.stopPropagation()}
                        onChange={(e) => setEditingDraft(e.target.value)}
                        onBlur={() => commitEditingNode()}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (e.nativeEvent.isComposing) return;
                          if (e.key === "Enter" && !e.shiftKey) {
                            e.preventDefault();
                            commitEditingNode();
                            viewportRef.current?.focus();
                          } else if (e.key === "Escape") {
                            e.preventDefault();
                            cancelEditingNode();
                          } else if (e.key === "Tab") {
                            e.preventDefault();
                            const textNow = editingDraft.replace(/\r?\n/g, " ");
                            setEditingId(null);
                            let base = tree;
                            if (node.id === tree.id) {
                              if (textNow !== memoTitle) onChangeTitle(textNow);
                            } else {
                              base = updateNodeById(tree, node.id, (n) => ({
                                ...n,
                                text: textNow,
                              }));
                            }
                            handleAddChild(node.id, base);
                          }
                        }}
                        placeholder={isRoot ? "输入中心主题..." : "输入节点内容..."}
                        style={{ minWidth: isRoot ? 130 : 96 }}
                        className={`block w-full resize-none overflow-hidden bg-transparent leading-snug focus:outline-none select-text ${
                          isRoot
                            ? "text-primary-foreground placeholder:text-primary-foreground/65"
                            : "text-foreground placeholder:text-muted-foreground/50"
                        }`}
                      />
                    ) : (
                      (node.text.trim() || node.images.length === 0) && (
                        <div
                          className={`min-w-0 break-words leading-snug ${
                            node.kind === "task" && node.checked
                              ? "text-muted-foreground line-through"
                              : ""
                          } ${
                            !node.text.trim()
                              ? isRoot
                                ? "opacity-75"
                                : "text-muted-foreground/60"
                              : ""
                          }`}
                        >
                          {node.text.trim()
                            ? renderCompactInlineMarkdown(
                                node.text,
                                `mm-${node.id}`,
                                isRoot
                              )
                            : isRoot
                            ? "未命名笔记"
                            : "双击输入..."}
                        </div>
                      )
                    )}
                  </div>

                  {/* Embedded Node Images */}
                  {node.images.length > 0 && (
                    <div
                      className={`flex flex-col gap-1.5 ${
                        node.text.trim() || isEditing ? "mt-2" : ""
                      }`}
                    >
                      {node.images.map((img, idx) => (
                        <MindMapImageThumb
                          key={`${img.src}-${idx}`}
                          image={img}
                          customDataDir={customDataDir}
                          maxWidth={imgMaxWidth}
                          maxHeight={Math.round(imgMaxWidth * 0.85)}
                          onZoom={(src, alt) => setZoomImage({ src, alt })}
                          onLoaded={() => remeasureNode(node.id)}
                          onRemove={() => {
                            const next = removeImageFromNode(
                              tree,
                              node.id,
                              idx
                            );
                            onCommitTree(next, { selectId: node.id });
                          }}
                        />
                      ))}
                    </div>
                  )}

                  {/* 8-Point Connection Ports around Node Perimeter */}
                  {!isEditing &&
                    ALL_8_ANCHORS.map((anchor) => {
                      const isSnapped =
                        connectingDrag?.snapTarget?.kind === "node" &&
                        connectingDrag.snapTarget.id === node.id &&
                        connectingDrag.snapTarget.anchor === anchor;
                      const portInvScale = Math.max(
                        0.65,
                        Math.min(1.5, 1 / Math.max(0.25, zoom))
                      );
                      const off = 2;
                      const pStyle: React.CSSProperties = (() => {
                        switch (anchor) {
                          case "nw":
                            return {
                              left: -off,
                              top: -off,
                              transform: `translate(-50%, -50%) scale(${portInvScale})`,
                            };
                          case "n":
                            return {
                              left: "50%",
                              top: -off,
                              transform: `translate(-50%, -50%) scale(${portInvScale})`,
                            };
                          case "ne":
                            return {
                              right: -off,
                              top: -off,
                              transform: `translate(50%, -50%) scale(${portInvScale})`,
                            };
                          case "e":
                            return {
                              right: -off,
                              top: "50%",
                              transform: `translate(50%, -50%) scale(${portInvScale})`,
                            };
                          case "se":
                            return {
                              right: -off,
                              bottom: -off,
                              transform: `translate(50%, 50%) scale(${portInvScale})`,
                            };
                          case "s":
                            return {
                              left: "50%",
                              bottom: -off,
                              transform: `translate(-50%, 50%) scale(${portInvScale})`,
                            };
                          case "sw":
                            return {
                              left: -off,
                              bottom: -off,
                              transform: `translate(-50%, 50%) scale(${portInvScale})`,
                            };
                          case "w":
                            return {
                              left: -off,
                              top: "50%",
                              transform: `translate(-50%, -50%) scale(${portInvScale})`,
                            };
                        }
                      })();
                      return (
                        <button
                          key={anchor}
                          type="button"
                          data-mm-port="1"
                          data-mm-port-kind="node"
                          data-mm-port-id={node.id}
                          data-mm-port-anchor={anchor}
                          title="拖拽拉出连线"
                          style={pStyle}
                          onMouseDown={(e) => {
                            if (e.button !== 0) return;
                            e.stopPropagation();
                            e.preventDefault();
                            nodeDragRef.current = null;
                            handleStartConnect(
                              "node",
                              node.id,
                              anchor,
                              e.clientX,
                              e.clientY
                            );
                          }}
                          className={`absolute z-30 flex h-[7px] w-[7px] cursor-crosshair items-center justify-center rounded-full transition-all ${
                            isSnapped
                              ? "h-[10px] w-[10px] bg-primary opacity-100 ring-4 ring-primary/30"
                              : connectingDrag
                              ? "border border-primary bg-primary/25 opacity-85 hover:scale-125 hover:bg-primary"
                              : "bg-primary/45 opacity-0 group-hover/node:opacity-60 hover:!opacity-100 hover:scale-150 hover:!bg-primary"
                          }`}
                        />
                      );
                    })}

                  {/* Collapse / Expand Badge */}
                  {hasChildren && !isRoot && !connectingDrag && (
                    <button
                      type="button"
                      onMouseDown={(e) => e.stopPropagation()}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleCollapseNode(node.id);
                      }}
                      style={{
                        ...collapsePosStyle,
                        borderColor:
                          styleMode === "minimal"
                            ? "hsl(var(--border))"
                            : pal.stroke,
                        color:
                          collapsed && styleMode !== "minimal"
                            ? "#ffffff"
                            : styleMode === "minimal"
                            ? "hsl(var(--foreground))"
                            : pal.stroke,
                        backgroundColor:
                          collapsed && styleMode !== "minimal"
                            ? pal.stroke
                            : "hsl(var(--card))",
                      }}
                      title={
                        collapsed
                          ? `展开 ${hiddenCount} 个子节点`
                          : "折叠子分支"
                      }
                      className={`absolute z-20 flex h-[18px] min-w-[18px] items-center justify-center rounded-full border px-1 font-mono text-[10px] font-semibold leading-none shadow-sm transition-opacity ${
                        collapsed
                          ? "opacity-100"
                          : "opacity-0 group-hover/node:opacity-100"
                      }`}
                    >
                      {collapsed ? (
                        hiddenCount
                      ) : (
                        <Minus className="h-2.5 w-2.5 stroke-[2.5]" />
                      )}
                    </button>
                  )}
                </div>
              );
            })}

            {/* Free-Positioned Draggable & Multi-Selectable Canvas Images */}
            <MindMapCanvasImagesLayer
              images={effectiveCanvasImages}
              selectedIds={selectedImageIds}
              marqueePreviewIds={marqueePreview?.images}
              zoom={zoom}
              customDataDir={customDataDir}
              isConnecting={Boolean(connectingDrag)}
              activeConnectTarget={connectingDrag?.snapTarget ?? null}
              onStartConnect={handleStartConnect}
              onLiveOverridesChange={setLiveImageOverrides}
              onSelectImages={setSelectedImageIds}
              onClearNodeSelection={() => {
                if (editingId) commitEditingNode();
                setSelectedId(null);
                setSelectedNodeIds(new Set());
                setSelectedGroupId(null);
                setSelectedConnectionId(null);
                setContextMenu(null);
                setImageContextMenu(null);
                viewportRef.current?.focus({ preventScroll: true });
              }}
              onCommitImages={onCommitCanvasImages}
              onZoomImage={(src, alt) => setZoomImage({ src, alt })}
              onEditImageSource={openSourceEditor}
              onNotify={onNotify}
              smartGuidesEnabled={smartGuidesEnabled}
              getSnapTargetRects={getSnapTargetRectsForImages}
              onSmartGuidesChange={setSmartGuides}
              onContextMenuImage={(imageId, clientX, clientY) => {
                const menuW = 180;
                const menuH = 220;
                setContextMenu(null);
                setImageContextMenu({
                  imageId,
                  left: Math.max(
                    8,
                    Math.min(clientX, window.innerWidth - menuW - 8)
                  ),
                  top: Math.max(
                    8,
                    Math.min(clientY, window.innerHeight - menuH - 8)
                  ),
                });
              }}
            />

            {/* Custom 8-Point Connections SVG Layer (Nodes <-> Nodes / Images) */}
            {(connections.length > 0 || connectingDrag) && (
              <svg
                className="pointer-events-none absolute left-0 top-0 overflow-visible"
                style={{ zIndex: 42 }}
                width="1"
                height="1"
              >
                <defs>
                  <marker
                    id="mm-conn-arrow-preview"
                    viewBox="0 0 10 10"
                    refX="8.5"
                    refY="5"
                    markerWidth="6.5"
                    markerHeight="6.5"
                    orient="auto-start-reverse"
                  >
                    <path
                      d="M 1 1.5 L 9 5 L 1 8.5 z"
                      fill="hsl(var(--primary))"
                    />
                  </marker>
                  {connections.map((conn) => {
                    const color = conn.color || "hsl(var(--primary))";
                    return (
                      <React.Fragment key={`m-${conn.id}`}>
                        <marker
                          id={`mm-conn-arr-end-${conn.id}`}
                          viewBox="0 0 10 10"
                          refX="8.5"
                          refY="5"
                          markerWidth="6.5"
                          markerHeight="6.5"
                          orient="auto-start-reverse"
                        >
                          <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill={color} />
                        </marker>
                        <marker
                          id={`mm-conn-arr-start-${conn.id}`}
                          viewBox="0 0 10 10"
                          refX="8.5"
                          refY="5"
                          markerWidth="6.5"
                          markerHeight="6.5"
                          orient="auto-start-reverse"
                        >
                          <path d="M 1 1.5 L 9 5 L 1 8.5 z" fill={color} />
                        </marker>
                      </React.Fragment>
                    );
                  })}
                </defs>

                {connections.map((conn) => {
                  const r1 = getEndpointRect(conn.fromKind, conn.fromId);
                  const r2 = getEndpointRect(conn.toKind, conn.toId);
                  if (!r1 || !r2) return null;
                  const p1 = getAnchorPoint(r1, conn.fromAnchor);
                  const p2 = getAnchorPoint(r2, conn.toAnchor);
                  const activeOv =
                    liveBezierOverride?.connId === conn.id
                      ? liveBezierOverride
                      : null;
                  const effC1Offset = activeOv ? activeOv.c1Offset : conn.c1Offset;
                  const effC2Offset = activeOv ? activeOv.c2Offset : conn.c2Offset;
                  const { path, midX, midY, c1x, c1y, c2x, c2y } =
                    computeConnectionBezier(p1, p2, {
                      c1Offset: effC1Offset,
                      c2Offset: effC2Offset,
                    });
                  const isSel = selectedConnectionId === conn.id;
                  const color = conn.color || "hsl(var(--primary))";
                  const handleR = Math.max(
                    4.5,
                    Math.min(9, 5.5 / Math.max(0.3, zoom))
                  );
                  return (
                    <g key={conn.id} data-mm-conn="1" data-mm-conn-id={conn.id}>
                      {isSel && (
                        <path
                          d={path}
                          fill="none"
                          stroke={color}
                          strokeWidth={6}
                          strokeLinecap="round"
                          opacity={0.22}
                        />
                      )}
                      <path
                        d={path}
                        fill="none"
                        stroke={color}
                        strokeWidth={isSel ? 2.6 : 2}
                        strokeDasharray={conn.dashed ? "6 4" : undefined}
                        strokeLinecap="round"
                        markerEnd={
                          conn.arrowEnd !== false
                            ? `url(#mm-conn-arr-end-${conn.id})`
                            : undefined
                        }
                        markerStart={
                          conn.arrowStart
                            ? `url(#mm-conn-arr-start-${conn.id})`
                            : undefined
                        }
                      />
                      {/* Wide invisible hit target for easy click selection */}
                      <path
                        d={path}
                        fill="none"
                        stroke="transparent"
                        strokeWidth={14}
                        className="pointer-events-auto cursor-pointer"
                        onMouseDown={(e) => {
                          e.stopPropagation();
                          if (editingId) commitEditingNode();
                          setSelectedId(null);
                          setSelectedImageIds(new Set());
                          setContextMenu(null);
                          setImageContextMenu(null);
                          setSelectedConnectionId(conn.id);
                          viewportRef.current?.focus({ preventScroll: true });
                        }}
                      />
                      {/* Interactive Bezier Tangent Control Handles when Selected */}
                      {isSel && (
                        <g data-mm-conn="1">
                          <line
                            x1={p1.x}
                            y1={p1.y}
                            x2={c1x}
                            y2={c1y}
                            stroke={color}
                            strokeWidth={1.2}
                            strokeDasharray="3 3"
                            opacity={0.65}
                          />
                          <line
                            x1={p2.x}
                            y1={p2.y}
                            x2={c2x}
                            y2={c2y}
                            stroke={color}
                            strokeWidth={1.2}
                            strokeDasharray="3 3"
                            opacity={0.65}
                          />
                          <circle
                            cx={c1x}
                            cy={c1y}
                            r={handleR}
                            fill={color}
                            stroke="hsl(var(--background))"
                            strokeWidth={1.8}
                            data-mm-bezier-handle="c1"
                            className="pointer-events-auto cursor-grab active:cursor-grabbing"
                            onMouseDown={(e) => {
                              if (e.button !== 0) return;
                              e.stopPropagation();
                              e.preventDefault();
                              bezierDragRef.current = {
                                connId: conn.id,
                                handle: "c1",
                                anchorX: p1.x,
                                anchorY: p1.y,
                                otherC1: conn.c1Offset,
                                otherC2: conn.c2Offset,
                                moved: false,
                              };
                            }}
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              const next = connections.map((c) =>
                                c.id === conn.id
                                  ? { ...c, c1Offset: undefined }
                                  : c
                              );
                              onCommitConnections(next, { pushHistory: true });
                            }}
                          >
                            <title>拖拽调整起点曲率 · 双击重置</title>
                          </circle>
                          <circle
                            cx={c2x}
                            cy={c2y}
                            r={handleR}
                            fill={color}
                            stroke="hsl(var(--background))"
                            strokeWidth={1.8}
                            data-mm-bezier-handle="c2"
                            className="pointer-events-auto cursor-grab active:cursor-grabbing"
                            onMouseDown={(e) => {
                              if (e.button !== 0) return;
                              e.stopPropagation();
                              e.preventDefault();
                              bezierDragRef.current = {
                                connId: conn.id,
                                handle: "c2",
                                anchorX: p2.x,
                                anchorY: p2.y,
                                otherC1: conn.c1Offset,
                                otherC2: conn.c2Offset,
                                moved: false,
                              };
                            }}
                            onDoubleClick={(e) => {
                              e.stopPropagation();
                              const next = connections.map((c) =>
                                c.id === conn.id
                                  ? { ...c, c2Offset: undefined }
                                  : c
                              );
                              onCommitConnections(next, { pushHistory: true });
                            }}
                          >
                            <title>拖拽调整终点曲率 · 双击重置</title>
                          </circle>
                        </g>
                      )}
                      {conn.label && conn.label.trim() && (
                        <g
                          transform={`translate(${midX}, ${midY})`}
                          className="pointer-events-auto cursor-pointer"
                          onMouseDown={(e) => {
                            e.stopPropagation();
                            setSelectedId(null);
                            setSelectedImageIds(new Set());
                            setSelectedConnectionId(conn.id);
                          }}
                        >
                          <rect
                            x={-(Math.max(32, conn.label.trim().length * 11 + 14) / 2)}
                            y={-11}
                            width={Math.max(32, conn.label.trim().length * 11 + 14)}
                            height={22}
                            rx={6}
                            fill="hsl(var(--card))"
                            stroke={color}
                            strokeWidth={isSel ? 1.5 : 1}
                          />
                          <text
                            x={0}
                            y={4}
                            textAnchor="middle"
                            fill="hsl(var(--foreground))"
                            fontSize={11.5}
                            fontWeight={500}
                          >
                            {conn.label.trim()}
                          </text>
                        </g>
                      )}
                    </g>
                  );
                })}

                {/* Live Drag-to-Connect Preview Line */}
                {connectingDrag && (() => {
                  const r1 = getEndpointRect(
                    connectingDrag.fromKind,
                    connectingDrag.fromId
                  );
                  if (!r1) return null;
                  const p1 = getAnchorPoint(r1, connectingDrag.fromAnchor);
                  const snap = connectingDrag.snapTarget;
                  let p2: { x: number; y: number; nx: number; ny: number };
                  if (snap) {
                    const r2 = getEndpointRect(snap.kind, snap.id);
                    p2 = r2
                      ? getAnchorPoint(r2, snap.anchor)
                      : { x: snap.x, y: snap.y, nx: -p1.nx, ny: -p1.ny };
                  } else {
                    const dx = connectingDrag.curWorldX - p1.x;
                    const dy = connectingDrag.curWorldY - p1.y;
                    const len = Math.max(1, Math.hypot(dx, dy));
                    p2 = {
                      x: connectingDrag.curWorldX,
                      y: connectingDrag.curWorldY,
                      nx: -dx / len,
                      ny: -dy / len,
                    };
                  }
                  const { path } = computeConnectionBezier(p1, p2);
                  return (
                    <path
                      d={path}
                      fill="none"
                      stroke="hsl(var(--primary))"
                      strokeWidth={2.2}
                      strokeDasharray="6 4"
                      strokeLinecap="round"
                      markerEnd="url(#mm-conn-arrow-preview)"
                    />
                  );
                })()}
              </svg>
            )}
            {/* Smart Alignment Guides SVG Overlay (rendered above nodes & images) */}
            {smartGuides.length > 0 && (
              <svg
                data-mm-smart-guides="1"
                className="pointer-events-none absolute left-0 top-0 overflow-visible"
                style={{ zIndex: 500 }}
                width="1"
                height="1"
              >
                {smartGuides.map((g, idx) => {
                  const sw = Math.max(0.9, 1.15 / Math.max(0.25, zoom));
                  const tick = Math.max(2.5, 3.5 / Math.max(0.25, zoom));
                  const dash = g.kind === "center" ? `${4 / Math.max(0.25, zoom)} ${3 / Math.max(0.25, zoom)}` : undefined;
                  if (g.orientation === "v") {
                    return (
                      <g key={`v-${idx}`}>
                        <line
                          x1={g.pos}
                          y1={g.start}
                          x2={g.pos}
                          y2={g.end}
                          stroke="#f43f5e"
                          strokeWidth={sw}
                          strokeDasharray={dash}
                        />
                        <circle cx={g.pos} cy={g.start} r={tick * 0.6} fill="#f43f5e" />
                        <circle cx={g.pos} cy={g.end} r={tick * 0.6} fill="#f43f5e" />
                      </g>
                    );
                  }
                  return (
                    <g key={`h-${idx}`}>
                      <line
                        x1={g.start}
                        y1={g.pos}
                        x2={g.end}
                        y2={g.pos}
                        stroke="#f43f5e"
                        strokeWidth={sw}
                        strokeDasharray={dash}
                      />
                      <circle cx={g.start} cy={g.pos} r={tick * 0.6} fill="#f43f5e" />
                      <circle cx={g.end} cy={g.pos} r={tick * 0.6} fill="#f43f5e" />
                    </g>
                  );
                })}
              </svg>
            )}
          </div>

          {/* Live Directional Marquee Box Selection Overlay */}
          {marqueeRect &&
            Math.hypot(
              marqueeRect.curX - marqueeRect.startX,
              marqueeRect.curY - marqueeRect.startY
            ) >= 4 && (() => {
              const isWindowSelect = marqueeRect.curX >= marqueeRect.startX;
              const left = Math.min(marqueeRect.startX, marqueeRect.curX);
              const top = Math.min(marqueeRect.startY, marqueeRect.curY);
              const width = Math.abs(marqueeRect.curX - marqueeRect.startX);
              const height = Math.abs(marqueeRect.curY - marqueeRect.startY);
              return (
                <div
                  data-mm-marquee="1"
                  data-mm-marquee-mode={isWindowSelect ? "window" : "crossing"}
                  style={{ left, top, width, height }}
                  className={`pointer-events-none absolute z-40 rounded-[3px] border-[1.5px] ${
                    isWindowSelect
                      ? "border-sky-500 bg-sky-500/12"
                      : "border-dashed border-emerald-500 bg-emerald-500/12"
                  }`}
                >
                  <span
                    className={`absolute -top-5 left-0 whitespace-nowrap rounded px-1.5 py-0.5 text-[10px] font-medium text-white shadow-sm ${
                      isWindowSelect ? "bg-sky-600/90" : "bg-emerald-600/90"
                    }`}
                  >
                    {isWindowSelect ? "完整选择" : "经过选择"}
                  </span>
                </div>
              );
            })()}

          {/* Bottom-Center Floating Connector Line Inspector Dock */}
          {selectedConnectionId && (() => {
            const conn = connections.find((c) => c.id === selectedConnectionId);
            if (!conn) return null;
            const patchConn = (patch: Partial<MindMapConnection>) => {
              const next = connections.map((c) =>
                c.id === conn.id ? { ...c, ...patch } : c
              );
              onCommitConnections(next, { pushHistory: true });
            };
            return (
              <div
                data-mm-hud="1"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                className="pointer-events-auto absolute bottom-3 left-1/2 z-40 flex max-w-[92%] -translate-x-1/2 flex-wrap items-center gap-1.5 rounded-lg border border-border bg-popover/95 px-2 py-1 text-[11.5px] shadow-popover-soft backdrop-blur-md"
              >
                <span className="rounded bg-primary/12 px-1.5 py-0.5 font-medium text-primary">
                  连线
                </span>

                <input
                  type="text"
                  value={editingConnectionLabel}
                  onChange={(e) => setEditingConnectionLabel(e.target.value)}
                  onBlur={() => {
                    if ((conn.label ?? "") !== editingConnectionLabel.trim()) {
                      patchConn({
                        label: editingConnectionLabel.trim() || undefined,
                      });
                    }
                  }}
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === "Enter") {
                      patchConn({
                        label: editingConnectionLabel.trim() || undefined,
                      });
                      (e.currentTarget as HTMLInputElement).blur();
                    }
                  }}
                  placeholder="连线文字..."
                  className="h-6 w-28 rounded border border-border bg-background/80 px-2 text-xs text-foreground placeholder:text-muted-foreground/55 focus:border-ring focus:outline-none"
                />

                <div className="h-3.5 w-px bg-border/80" />

                <button
                  type="button"
                  onClick={() => patchConn({ dashed: !conn.dashed })}
                  title="切换实线 / 虚线"
                  className={`h-6 rounded px-2 text-[11px] transition-colors ${
                    conn.dashed
                      ? "bg-primary/15 font-medium text-primary"
                      : "text-muted-foreground hover:bg-accent hover:text-foreground"
                  }`}
                >
                  {conn.dashed ? "虚线" : "实线"}
                </button>

                <button
                  type="button"
                  onClick={() => {
                    if (conn.arrowEnd !== false && !conn.arrowStart) {
                      patchConn({ arrowStart: true, arrowEnd: true });
                    } else if (conn.arrowStart && conn.arrowEnd !== false) {
                      patchConn({ arrowStart: false, arrowEnd: false });
                    } else {
                      patchConn({ arrowStart: false, arrowEnd: true });
                    }
                  }}
                  title="切换箭头样式（单向 / 双向 / 无箭头）"
                  className="inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] text-popover-foreground transition-colors hover:bg-accent"
                >
                  {conn.arrowStart && conn.arrowEnd !== false ? (
                    <>
                      <ArrowLeftRight className="h-3 w-3 text-primary" />
                      <span>双向</span>
                    </>
                  ) : conn.arrowEnd !== false ? (
                    <>
                      <ArrowRight className="h-3 w-3 text-primary" />
                      <span>单向</span>
                    </>
                  ) : (
                    <>
                      <Minus className="h-3 w-3" />
                      <span>无箭头</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() =>
                    patchConn({
                      fromKind: conn.toKind,
                      fromId: conn.toId,
                      fromAnchor: conn.toAnchor,
                      toKind: conn.fromKind,
                      toId: conn.fromId,
                      toAnchor: conn.fromAnchor,
                      c1Offset: conn.c2Offset,
                      c2Offset: conn.c1Offset,
                    })
                  }
                  title="反转连线方向"
                  className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <RefreshCw className="h-3 w-3" />
                </button>

                {(conn.c1Offset || conn.c2Offset) && (
                  <button
                    type="button"
                    onClick={() => {
                      patchConn({
                        c1Offset: undefined,
                        c2Offset: undefined,
                      });
                      onNotify("已重置为默认贝塞尔曲线");
                    }}
                    title="重置为自动平滑曲线"
                    className="h-6 rounded px-1.5 text-[11px] text-primary transition-colors hover:bg-primary/15"
                  >
                    重置曲率
                  </button>
                )}

                <div className="h-3.5 w-px bg-border/80" />

                <div className="flex items-center gap-1">
                  {CONNECTION_COLOR_PRESETS.map((preset) => {
                    const active = (conn.color || "") === preset.value;
                    return (
                      <button
                        key={preset.id}
                        type="button"
                        title={preset.label}
                        onClick={() =>
                          patchConn({ color: preset.value || undefined })
                        }
                        style={{
                          backgroundColor:
                            preset.value || "hsl(var(--primary))",
                        }}
                        className={`h-3.5 w-3.5 rounded-full transition-transform hover:scale-115 ${
                          active
                            ? "ring-2 ring-foreground ring-offset-1 ring-offset-popover"
                            : "opacity-80"
                        }`}
                      />
                    );
                  })}
                </div>

                <div className="h-3.5 w-px bg-border/80" />

                <button
                  type="button"
                  onClick={() => {
                    const next = connections.filter((c) => c.id !== conn.id);
                    setSelectedConnectionId(null);
                    onCommitConnections(next, { pushHistory: true });
                    onNotify("已删除连线");
                  }}
                  title="删除连线 (Del)"
                  className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setSelectedConnectionId(null)}
                  title="取消选择 (Esc)"
                  className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            );
          })()}

          {/* Bottom-Center Floating Selected-Group Inspector Dock */}
          {!selectedConnectionId &&
            selectedGroupId &&
            (() => {
              const grp = groups.find((g) => g.id === selectedGroupId);
              if (!grp) return null;
              return (
                <div
                  data-mm-hud="1"
                  onMouseDown={(e) => e.stopPropagation()}
                  onClick={(e) => e.stopPropagation()}
                  className="pointer-events-auto absolute bottom-3 left-1/2 z-40 flex max-w-[92%] -translate-x-1/2 flex-wrap items-center gap-1.5 rounded-lg border border-border bg-popover/95 px-2 py-1 text-[11.5px] shadow-popover-soft backdrop-blur-md"
                >
                  <span className="rounded bg-primary/12 px-1.5 py-0.5 font-medium text-primary">
                    分组 · {grp.title}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingGroupId(grp.id);
                      setEditingGroupTitle(grp.title);
                    }}
                    title="重命名分组 (F2 / 双击标题)"
                    className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] text-popover-foreground transition-colors hover:bg-accent"
                  >
                    <Pencil className="h-3 w-3" />
                    <span>重命名</span>
                  </button>
                  <div className="h-3.5 w-px bg-border/80" />
                  <div className="flex items-center gap-1">
                    {GROUP_COLOR_PRESETS.map((preset) => {
                      const active = (grp.color || "blue") === preset.id;
                      return (
                        <button
                          key={preset.id}
                          type="button"
                          title={preset.label}
                          onClick={() =>
                            onCommitGroups(
                              groups.map((item) =>
                                item.id === grp.id
                                  ? { ...item, color: preset.id }
                                  : item
                              ),
                              { pushHistory: true }
                            )
                          }
                          style={{ backgroundColor: preset.swatch }}
                          className={`h-3.5 w-3.5 rounded-full transition-transform hover:scale-115 ${
                            active
                              ? "ring-2 ring-foreground ring-offset-1 ring-offset-popover"
                              : "opacity-80"
                          }`}
                        />
                      );
                    })}
                  </div>
                  <div className="h-3.5 w-px bg-border/80" />
                  <button
                    type="button"
                    onClick={() => handleAutoFitGroup(grp.id)}
                    title="自动贴合组内所有节点与贴图"
                    className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] text-popover-foreground transition-colors hover:bg-accent"
                  >
                    <Maximize2 className="h-3 w-3 text-primary" />
                    <span>贴合内容</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleFocusSelection}
                    title="聚焦此分组 (F)"
                    className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] text-popover-foreground transition-colors hover:bg-accent"
                  >
                    <Crosshair className="h-3 w-3" />
                    <span>聚焦</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => handleUngroup(grp.id)}
                    title="解散分组（保留内部元素，Ctrl+Shift+G）"
                    className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] text-destructive transition-colors hover:bg-destructive/12"
                  >
                    <Ungroup className="h-3 w-3" />
                    <span>解散</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedGroupId(null)}
                    title="取消选择 (Esc)"
                    className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              );
            })()}

          {/* Bottom-Center Floating Mixed / Multi-Node Selection Dock */}
          {!selectedConnectionId &&
            !selectedGroupId &&
            selectedNodeIds.size > 0 && (
              <div
                data-mm-hud="1"
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                className="pointer-events-auto absolute bottom-3 left-1/2 z-40 flex max-w-[92%] -translate-x-1/2 flex-wrap items-center gap-1.5 rounded-lg border border-border bg-popover/95 px-2.5 py-1 text-[11.5px] shadow-popover-soft backdrop-blur-md"
              >
                <span className="rounded bg-primary/12 px-1.5 py-0.5 font-medium text-primary">
                  已选 {selectedNodeIds.size} 个节点
                  {selectedImageIds.size > 0
                    ? ` · ${selectedImageIds.size} 张图`
                    : ""}
                </span>
                <button
                  type="button"
                  onClick={handleCreateGroupFromSelection}
                  title="将选中元素打包成组 (Ctrl+G)"
                  className="inline-flex h-6 items-center gap-1 rounded bg-primary px-2 text-[11px] font-medium text-primary-foreground shadow-xs transition-opacity hover:opacity-90"
                >
                  <FolderPlus className="h-3.5 w-3.5" />
                  <span>新建组 (Ctrl+G)</span>
                </button>
                {selectedNodeIds.size + selectedImageIds.size >= 2 && (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        setMixedAlignOpen((v) => !v);
                      }}
                      title="对齐与等距分布"
                      className={`inline-flex h-6 items-center gap-1 rounded px-2 text-[11px] transition-colors ${
                        mixedAlignOpen
                          ? "bg-primary/15 font-medium text-primary"
                          : "text-popover-foreground hover:bg-accent"
                      }`}
                    >
                      <AlignStartVertical className="h-3.5 w-3.5 text-primary" />
                      <span>对齐与分布</span>
                    </button>
                    {mixedAlignOpen && (
                      <div
                        onClick={(e) => e.stopPropagation()}
                        className="absolute bottom-8 left-1/2 z-50 w-48 -translate-x-1/2 rounded-lg border border-border bg-popover p-1.5 shadow-popover-soft"
                      >
                        <div className="mb-1 px-1 text-[10px] font-medium text-muted-foreground">
                          对齐
                        </div>
                        <div className="mb-1.5 grid grid-cols-6 gap-0.5">
                          <button
                            type="button"
                            title="左对齐"
                            onClick={() => handleAlignDistributeSelection("left")}
                            className="flex h-6 items-center justify-center rounded text-popover-foreground hover:bg-accent"
                          >
                            <AlignStartVertical className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title="水平居中对齐"
                            onClick={() => handleAlignDistributeSelection("centerX")}
                            className="flex h-6 items-center justify-center rounded text-popover-foreground hover:bg-accent"
                          >
                            <AlignCenterVertical className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title="右对齐"
                            onClick={() => handleAlignDistributeSelection("right")}
                            className="flex h-6 items-center justify-center rounded text-popover-foreground hover:bg-accent"
                          >
                            <AlignEndVertical className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title="顶对齐"
                            onClick={() => handleAlignDistributeSelection("top")}
                            className="flex h-6 items-center justify-center rounded text-popover-foreground hover:bg-accent"
                          >
                            <AlignStartHorizontal className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title="垂直居中对齐"
                            onClick={() => handleAlignDistributeSelection("centerY")}
                            className="flex h-6 items-center justify-center rounded text-popover-foreground hover:bg-accent"
                          >
                            <AlignCenterHorizontal className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            title="底对齐"
                            onClick={() => handleAlignDistributeSelection("bottom")}
                            className="flex h-6 items-center justify-center rounded text-popover-foreground hover:bg-accent"
                          >
                            <AlignEndHorizontal className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <div className="grid grid-cols-2 gap-1">
                          <button
                            type="button"
                            disabled={selectedNodeIds.size + selectedImageIds.size < 3}
                            title={
                              selectedNodeIds.size + selectedImageIds.size < 3
                                ? "需至少选中 3 个元素"
                                : "水平等距分布"
                            }
                            onClick={() => handleAlignDistributeSelection("distributeH")}
                            className="flex h-6 items-center justify-center gap-1 rounded px-1.5 text-[11px] text-popover-foreground hover:bg-accent disabled:opacity-40"
                          >
                            <AlignHorizontalDistributeCenter className="h-3.5 w-3.5 text-primary" />
                            <span>水平分布</span>
                          </button>
                          <button
                            type="button"
                            disabled={selectedNodeIds.size + selectedImageIds.size < 3}
                            title={
                              selectedNodeIds.size + selectedImageIds.size < 3
                                ? "需至少选中 3 个元素"
                                : "垂直等距分布"
                            }
                            onClick={() => handleAlignDistributeSelection("distributeV")}
                            className="flex h-6 items-center justify-center gap-1 rounded px-1.5 text-[11px] text-popover-foreground hover:bg-accent disabled:opacity-40"
                          >
                            <AlignVerticalDistributeCenter className="h-3.5 w-3.5 text-primary" />
                            <span>垂直分布</span>
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}
                <button
                  type="button"
                  onClick={handleFocusSelection}
                  title="聚焦选中区域 (F)"
                  className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] text-popover-foreground transition-colors hover:bg-accent"
                >
                  <Crosshair className="h-3 w-3" />
                  <span>聚焦</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedNodeIds(new Set());
                    setSelectedImageIds(new Set());
                  }}
                  title="取消选择 (Esc)"
                  className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

          {/* Bottom-Center Floating Image Batch Inspector (when 1+ canvas images selected without multi-node) */}
          {!selectedConnectionId &&
            !selectedGroupId &&
            selectedNodeIds.size === 0 &&
            selectedImageIds.size > 0 && (
              <MindMapImageBatchDock
                images={canvasImages}
                selectedIds={selectedImageIds}
                customDataDir={customDataDir}
                onSelectImages={setSelectedImageIds}
                onCommitImages={onCommitCanvasImages}
                onZoomImage={(src, alt) => setZoomImage({ src, alt })}
                onCreateGroup={handleCreateGroupFromSelection}
                onNotify={onNotify}
              />
            )}

          {/* Bottom-Center Floating Selected-Node Action Dock (zero node occlusion) */}
          {!selectedConnectionId &&
            !selectedGroupId &&
            selectedNodeIds.size === 0 &&
            selectedImageIds.size === 0 &&
            selectedLayoutNode &&
            !editingId &&
            !draggingNodeId && (
            <div
              data-mm-hud="1"
              onMouseDown={(e) => e.stopPropagation()}
              className="pointer-events-auto absolute bottom-3 left-1/2 z-30 flex -translate-x-1/2 items-center gap-0.5 whitespace-nowrap rounded-lg border border-border bg-popover/95 px-1.5 py-1 text-[11.5px] shadow-popover-soft backdrop-blur-md"
            >
              <span className="hidden lg:inline-block max-w-[120px] truncate px-1.5 text-[11px] font-medium text-muted-foreground">
                {selectedLayoutNode.node.text.trim() ||
                  (selectedLayoutNode.depth === 0 ? "中心主题" : "当前节点")}
              </span>
              <div className="hidden lg:block mx-0.5 h-3.5 w-px bg-border/80" />
              <button
                type="button"
                onClick={() => handleAddChild(selectedLayoutNode.id)}
                title="添加子节点 (Tab)"
                className="inline-flex h-6 items-center gap-1 rounded px-2 text-popover-foreground transition-colors hover:bg-accent"
              >
                <CornerDownRight className="h-3.5 w-3.5 text-primary" />
                <span>子节点</span>
              </button>
              {selectedLayoutNode.depth > 0 && (
                <button
                  type="button"
                  onClick={() => handleAddSibling(selectedLayoutNode.id)}
                  title="添加同级节点 (Enter)"
                  className="inline-flex h-6 items-center gap-1 rounded px-2 text-popover-foreground transition-colors hover:bg-accent"
                >
                  <Plus className="h-3.5 w-3.5" />
                  <span>同级</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => triggerPickImage(selectedLayoutNode.id)}
                title="插入图片到此节点 (Ctrl+V)"
                className="inline-flex h-6 items-center gap-1 rounded px-2 font-medium text-primary transition-colors hover:bg-primary/15"
              >
                <ImagePlus className="h-3.5 w-3.5" />
                <span>插图</span>
              </button>
              <button
                type="button"
                onClick={() => startEditingNode(selectedLayoutNode.id)}
                title="编辑文字 (Space / 双击)"
                className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
              >
                <Pencil className="h-3.5 w-3.5" />
              </button>
              {selectedLayoutNode.depth > 0 && (
                <>
                  {selectedLayoutNode.node.children.length > 0 && (
                    <button
                      type="button"
                      onClick={() => setFocusedRootId(selectedLayoutNode.id)}
                      title="聚焦此分支"
                      className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                    >
                      <Crosshair className="h-3.5 w-3.5" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handleDeleteNode(selectedLayoutNode.id)}
                    title="删除节点 (Del)"
                    className="inline-flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </>
              )}
            </div>
          )}

          {/* Bottom-Right Zoom & Fit HUD */}
          <div
            data-mm-hud="1"
            onMouseDown={(e) => e.stopPropagation()}
            className="absolute bottom-3 right-3 z-30 flex items-center gap-0.5 rounded-lg border border-border bg-popover/90 p-1 text-xs shadow-popover-soft backdrop-blur-md"
          >
            <button
              type="button"
              onClick={() => zoomAroundCenter(zoomRef.current / 1.18)}
              title="缩小 (Ctrl+-)"
              className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <ZoomOut className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => zoomAroundCenter(1)}
              title="重置为 100%"
              className="min-w-[42px] rounded px-1.5 py-0.5 text-center font-mono text-[11px] text-foreground tabular-nums hover:bg-accent"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              onClick={() => zoomAroundCenter(zoomRef.current * 1.18)}
              title="放大 (Ctrl+=)"
              className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <ZoomIn className="h-3.5 w-3.5" />
            </button>
            <div className="mx-0.5 h-3.5 w-px bg-border" />
            <button
              type="button"
              onClick={() => fitView(1.0)}
              title="自适应画布 (Ctrl+0 / 双击空白处)"
              className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
            >
              <Maximize2 className="h-3 w-3" />
              <span className="hidden sm:inline">适应</span>
            </button>
          </div>
        </div>
      </div>

      {/* Node Right-Click Context Menu */}
      {contextMenu &&
        typeof document !== "undefined" &&
        (() => {
          const ctxNode = findNodeById(tree, contextMenu.nodeId);
          if (!ctxNode) return null;
          const isRootNode = ctxNode.id === activeRoot.id;
          const hasChildren = ctxNode.children.length > 0;
          const isCollapsed = collapsedIds.has(ctxNode.id);
          const itemCls =
            "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-popover-foreground transition-colors hover:bg-accent";
          return createPortal(
            <div
              onClick={(e) => e.stopPropagation()}
              onContextMenu={(e) => e.preventDefault()}
              style={{ left: contextMenu.left, top: contextMenu.top }}
              className="fixed z-[9999] w-44 rounded-lg border border-border bg-popover p-1 shadow-popover-soft"
            >
              <button
                type="button"
                onClick={() => {
                  setContextMenu(null);
                  startEditingNode(ctxNode.id);
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <Pencil className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>编辑文字</span>
                </span>
                <span className="font-mono text-[10px] text-muted-foreground">
                  Space
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setContextMenu(null);
                  handleAddChild(ctxNode.id);
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <CornerDownRight className="h-3.5 w-3.5 text-primary" />
                  <span>添加子节点</span>
                </span>
                <span className="font-mono text-[10px] text-muted-foreground">
                  Tab
                </span>
              </button>
              {!isRootNode && (
                <button
                  type="button"
                  onClick={() => {
                    setContextMenu(null);
                    handleAddSibling(ctxNode.id);
                  }}
                  className={itemCls}
                >
                  <span className="flex items-center gap-2">
                    <Plus className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>添加同级节点</span>
                  </span>
                  <span className="font-mono text-[10px] text-muted-foreground">
                    Enter
                  </span>
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setContextMenu(null);
                  triggerPickImage(ctxNode.id);
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <ImagePlus className="h-3.5 w-3.5 text-primary" />
                  <span>插入图片</span>
                </span>
                <span className="font-mono text-[10px] text-muted-foreground">
                  Ctrl+V
                </span>
              </button>
              {!isRootNode && (
                <button
                  type="button"
                  onClick={() => {
                    setContextMenu(null);
                    onCommitTree(toggleNodeTaskKind(tree, ctxNode.id), {
                      selectId: ctxNode.id,
                    });
                  }}
                  className={itemCls}
                >
                  <span className="flex items-center gap-2">
                    <ListTodo className="h-3.5 w-3.5 text-muted-foreground" />
                    <span>
                      {ctxNode.kind === "task" ? "取消待办" : "转为待办"}
                    </span>
                  </span>
                </button>
              )}

              {hasChildren && !isRootNode && (
                <>
                  <div className="my-1 h-px bg-border/60" />
                  <button
                    type="button"
                    onClick={() => {
                      setContextMenu(null);
                      toggleCollapseNode(ctxNode.id);
                    }}
                    className={itemCls}
                  >
                    <span className="flex items-center gap-2">
                      {isCollapsed ? (
                        <ChevronsUpDown className="h-3.5 w-3.5 text-muted-foreground" />
                      ) : (
                        <ChevronsDownUp className="h-3.5 w-3.5 text-muted-foreground" />
                      )}
                      <span>{isCollapsed ? "展开分支" : "折叠分支"}</span>
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setContextMenu(null);
                      setFocusedRootId(ctxNode.id);
                    }}
                    className={itemCls}
                  >
                    <span className="flex items-center gap-2">
                      <Crosshair className="h-3.5 w-3.5 text-muted-foreground" />
                      <span>聚焦此分支</span>
                    </span>
                  </button>
                </>
              )}

              {nodeOffsets[ctxNode.id] && (
                <button
                  type="button"
                  onClick={() => {
                    setContextMenu(null);
                    const next = { ...nodeOffsets };
                    delete next[ctxNode.id];
                    onCommitNodeOffsets(next, { pushHistory: true });
                    onNotify("已恢复该分支自动排版");
                  }}
                  className={itemCls}
                >
                  <span className="flex items-center gap-2">
                    <RefreshCw className="h-3.5 w-3.5 text-primary" />
                    <span>恢复自动位置</span>
                  </span>
                </button>
              )}

              {!isRootNode && (
                <>
                  <div className="my-1 h-px bg-border/60" />
                  <button
                    type="button"
                    onClick={() => {
                      setContextMenu(null);
                      handleDeleteNode(ctxNode.id);
                    }}
                    className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-destructive transition-colors hover:bg-destructive/12"
                  >
                    <span className="flex items-center gap-2">
                      <Trash2 className="h-3.5 w-3.5" />
                      <span>删除节点</span>
                    </span>
                    <span className="font-mono text-[10px] opacity-75">
                      Del
                    </span>
                  </button>
                </>
              )}
            </div>,
            document.body
          );
        })()}

      {/* Free Canvas Image Right-Click Context Menu */}
      {imageContextMenu &&
        typeof document !== "undefined" &&
        (() => {
          const ctxImg = canvasImages.find(
            (i) => i.id === imageContextMenu.imageId
          );
          if (!ctxImg) return null;
          const multiCount = selectedImageIds.size;
          const activeTargetIds = selectedImageIds.has(ctxImg.id)
            ? selectedImageIds
            : new Set([ctxImg.id]);
          const itemCls =
            "flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-popover-foreground transition-colors hover:bg-accent";
          return createPortal(
            <div
              onClick={(e) => e.stopPropagation()}
              onContextMenu={(e) => e.preventDefault()}
              style={{
                left: imageContextMenu.left,
                top: imageContextMenu.top,
              }}
              className="fixed z-[9999] w-48 rounded-lg border border-border bg-popover p-1 shadow-popover-soft"
            >
              <button
                type="button"
                onClick={() => {
                  setImageContextMenu(null);
                  const imm = getImmediateMemoImageSrc(
                    ctxImg.src,
                    customDataDir
                  );
                  if (imm) setZoomImage({ src: imm, alt: ctxImg.alt || "图片" });
                  else {
                    resolveMemoImageSrc(ctxImg.src, customDataDir).then(
                      (url) => {
                        if (url)
                          setZoomImage({ src: url, alt: ctxImg.alt || "图片" });
                      }
                    );
                  }
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <ZoomIn className="h-3.5 w-3.5 text-primary" />
                  <span>放大查看</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setImageContextMenu(null);
                  openSourceEditor(ctxImg.id);
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <Link2 className="h-3.5 w-3.5 text-primary" />
                  <span>编辑来源链接...</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setImageContextMenu(null);
                  const next = canvasImages.map((item) =>
                    activeTargetIds.has(item.id)
                      ? { ...item, width: DEFAULT_CANVAS_IMG_WIDTH }
                      : item
                  );
                  onCommitCanvasImages(next, { pushHistory: true });
                  onNotify(`已重置宽度为 ${DEFAULT_CANVAS_IMG_WIDTH}px`);
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <Maximize2 className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>重置默认宽 ({DEFAULT_CANVAS_IMG_WIDTH}px)</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setImageContextMenu(null);
                  const maxZ = canvasImages.reduce(
                    (m, i) => Math.max(m, i.zIndex ?? 0),
                    0
                  );
                  let offset = 1;
                  const next = canvasImages.map((item) =>
                    activeTargetIds.has(item.id)
                      ? { ...item, zIndex: maxZ + offset++ }
                      : item
                  );
                  onCommitCanvasImages(next, { pushHistory: true });
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <ArrowUpToLine className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>置于顶层</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setImageContextMenu(null);
                  const minZ = canvasImages.reduce(
                    (m, i) => Math.min(m, i.zIndex ?? 0),
                    0
                  );
                  let offset = activeTargetIds.size;
                  const next = canvasImages.map((item) =>
                    activeTargetIds.has(item.id)
                      ? { ...item, zIndex: minZ - offset-- }
                      : item
                  );
                  onCommitCanvasImages(next, { pushHistory: true });
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <ArrowDownToLine className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>置于底层</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setImageContextMenu(null);
                  const maxZ = canvasImages.reduce(
                    (m, i) => Math.max(m, i.zIndex ?? 0),
                    0
                  );
                  const targets = canvasImages.filter((item) =>
                    activeTargetIds.has(item.id)
                  );
                  const clones = targets.map((item, idx) => ({
                    ...item,
                    id: `cimg-${Date.now().toString(36)}-${Math.random()
                      .toString(36)
                      .slice(2, 6)}-${idx}`,
                    x: item.x + 28,
                    y: item.y + 28,
                    zIndex: maxZ + idx + 1,
                  }));
                  onCommitCanvasImages([...canvasImages, ...clones], {
                    pushHistory: true,
                  });
                  setSelectedImageIds(new Set(clones.map((c) => c.id)));
                }}
                className={itemCls}
              >
                <span className="flex items-center gap-2">
                  <Copy className="h-3.5 w-3.5 text-muted-foreground" />
                  <span>
                    {multiCount > 1 ? `复制选中的 ${multiCount} 张` : "复制图片"}
                  </span>
                </span>
              </button>
              <div className="my-1 h-px bg-border/60" />
              <button
                type="button"
                onClick={() => {
                  setImageContextMenu(null);
                  const next = canvasImages.filter(
                    (item) => !activeTargetIds.has(item.id)
                  );
                  setSelectedImageIds(new Set());
                  onCommitCanvasImages(next, { pushHistory: true });
                  onNotify(
                    activeTargetIds.size > 1
                      ? `已删除 ${activeTargetIds.size} 张图片`
                      : "已删除图片"
                  );
                }}
                className="flex w-full items-center justify-between gap-2 rounded-md px-2.5 py-1.5 text-left text-xs text-destructive transition-colors hover:bg-destructive/12"
              >
                <span className="flex items-center gap-2">
                  <Trash2 className="h-3.5 w-3.5" />
                  <span>
                    {multiCount > 1 ? `删除选中的 ${multiCount} 张` : "删除图片"}
                  </span>
                </span>
                <span className="font-mono text-[10px] opacity-75">Del</span>
              </button>
            </div>,
            document.body
          );
        })()}

      {/* Floating Ghost Preview while Pointer-Dragging a Node */}
      {dragGhost &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            style={{
              left: dragGhost.clientX + 14,
              top: dragGhost.clientY + 12,
            }}
            className="pointer-events-none fixed z-[9999] max-w-[220px] truncate rounded-lg border border-primary bg-popover/95 px-3 py-1.5 text-xs font-medium text-popover-foreground shadow-popover-soft backdrop-blur-md"
          >
            {dragGhost.label}
          </div>,
          document.body
        )}

      <input
        ref={filePickerRef}
        type="file"
        accept="image/*"
        multiple
        onChange={handlePickedFiles}
        className="hidden"
      />

      {/* Inline Image Source Attribution Editor Modal */}
      {sourceEditorImgId &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            onClick={() => setSourceEditorImgId(null)}
            className="fixed inset-0 z-[9999] flex items-center justify-center bg-black/45 p-4 backdrop-blur-xs"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              onMouseDown={(e) => e.stopPropagation()}
              className="w-full max-w-md rounded-xl border border-border bg-popover p-4 text-popover-foreground shadow-popover-soft"
            >
              <div className="mb-3 flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-sm font-semibold">
                  <Link2 className="h-4 w-4 text-primary" />
                  <span>编辑图片来源</span>
                </div>
                <button
                  type="button"
                  onClick={() => setSourceEditorImgId(null)}
                  className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
              <div className="space-y-3 text-xs">
                <div>
                  <label className="mb-1 block text-muted-foreground">
                    来源网址 / 路径
                  </label>
                  <input
                    type="text"
                    autoFocus
                    value={sourceUrlDraft}
                    onChange={(e) => setSourceUrlDraft(e.target.value)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Enter") commitSourceEditor();
                      if (e.key === "Escape") setSourceEditorImgId(null);
                    }}
                    placeholder="https://... 或本地文件名"
                    className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-xs text-foreground placeholder:text-muted-foreground/60 focus:border-primary focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-muted-foreground">
                    来源备注 / 标题（可选）
                  </label>
                  <input
                    type="text"
                    value={sourceTitleDraft}
                    onChange={(e) => setSourceTitleDraft(e.target.value)}
                    onKeyDown={(e) => {
                      e.stopPropagation();
                      if (e.key === "Enter") commitSourceEditor();
                      if (e.key === "Escape") setSourceEditorImgId(null);
                    }}
                    placeholder="例如：ArtStation 角色设定参考"
                    className="h-8 w-full rounded-md border border-border bg-background px-2.5 text-xs text-foreground placeholder:text-muted-foreground/60 focus:border-primary focus:outline-none"
                  />
                </div>
              </div>
              <div className="mt-4 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setSourceEditorImgId(null)}
                  className="h-7 rounded-md px-3 text-xs text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  取消
                </button>
                <button
                  type="button"
                  onClick={commitSourceEditor}
                  className="h-7 rounded-md bg-primary px-3 text-xs font-medium text-primary-foreground hover:opacity-90"
                >
                  保存来源
                </button>
              </div>
            </div>
          </div>,
          document.body
        )}

      <ImageLightbox image={zoomImage} onClose={() => setZoomImage(null)} />
    </div>
  );
};
