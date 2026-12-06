import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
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
  ArrowUpToLine,
  Clipboard,
  Columns3,
  Contrast,
  Copy,
  ExternalLink,
  FileImage,
  FlipHorizontal2,
  FlipVertical2,
  FolderPlus,
  Globe,
  Grid2x2,
  ImageOff,
  LayoutGrid,
  Link2,
  Maximize2,
  MoveHorizontal,
  MoveVertical,
  Rows3,
  Trash2,
  X,
  ZoomIn,
} from "lucide-react";
import type {
  MindMapAnchor,
  MindMapCanvasImage,
  MindMapEndpointKind,
} from "../../types";
import { ALL_8_ANCHORS, BoxRect, getCanvasImageHeight } from "../../lib/mindmap";
import {
  AlignDistributeOp,
  computeAlignDistributeDeltas,
  computeSmartGuides,
  SmartGuideLine,
} from "../../lib/mindmapGuides";
import {
  getImmediateMemoImageSrc,
  resolveMemoImageSrc,
} from "../../lib/storage";
import { openExternalUrl } from "../../lib/updater";
import { formatImageSourceLabel } from "./MindMapImage";

export const MIN_CANVAS_IMG_WIDTH = 64;
export const MAX_CANVAS_IMG_WIDTH = 1400;
export const DEFAULT_CANVAS_IMG_WIDTH = 260;

export function clampCanvasImageWidth(w: number): number {
  return Math.round(
    Math.max(MIN_CANVAS_IMG_WIDTH, Math.min(MAX_CANVAS_IMG_WIDTH, w))
  );
}

type ResizeHandleDir = "nw" | "n" | "ne" | "e" | "se" | "s" | "sw" | "w";

export interface LiveImageRect {
  x: number;
  y: number;
  width: number;
}

export interface ConnectTargetSnap {
  kind: MindMapEndpointKind;
  id: string;
  anchor: MindMapAnchor;
  x: number;
  y: number;
}

interface MindMapCanvasImagesLayerProps {
  images: MindMapCanvasImage[];
  selectedIds: Set<string>;
  marqueePreviewIds?: Set<string>;
  zoom: number;
  customDataDir?: string;
  isConnecting?: boolean;
  activeConnectTarget?: ConnectTargetSnap | null;
  onStartConnect?: (
    kind: MindMapEndpointKind,
    id: string,
    anchor: MindMapAnchor,
    clientX: number,
    clientY: number
  ) => void;
  onLiveOverridesChange?: (overrides: Map<string, LiveImageRect> | null) => void;
  onSelectImages: (next: Set<string>) => void;
  onClearNodeSelection: () => void;
  onCommitImages: (
    nextImages: MindMapCanvasImage[],
    opts?: { pushHistory?: boolean; coalesce?: boolean }
  ) => void;
  onZoomImage: (src: string, alt: string) => void;
  onContextMenuImage: (imageId: string, clientX: number, clientY: number) => void;
  onEditImageSource?: (imageId: string) => void;
  onNotify?: (msg: string) => void;
  smartGuidesEnabled?: boolean;
  getSnapTargetRects?: (excludeImageIds: Set<string>) => BoxRect[];
  onSmartGuidesChange?: (guides: SmartGuideLine[]) => void;
}

const CanvasImageContent: React.FC<{
  image: MindMapCanvasImage;
  customDataDir?: string;
  onReportAspectRatio: (id: string, ratio: number) => void;
  onResolvedSrc?: (src: string) => void;
}> = ({ image, customDataDir, onReportAspectRatio, onResolvedSrc }) => {
  const immediate = getImmediateMemoImageSrc(image.src, customDataDir);
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(immediate);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    const syncSrc = getImmediateMemoImageSrc(image.src, customDataDir);
    if (syncSrc !== null) {
      setResolvedSrc(syncSrc);
      onResolvedSrc?.(syncSrc);
      return;
    }
    setResolvedSrc(null);
    let cancelled = false;
    resolveMemoImageSrc(image.src, customDataDir).then((url) => {
      if (!cancelled) {
        if (url) {
          setResolvedSrc(url);
          onResolvedSrc?.(url);
        } else {
          setFailed(true);
        }
      }
    });
    return () => {
      cancelled = true;
    };
  }, [image.src, customDataDir]);

  if (failed) {
    return (
      <div className="flex h-28 w-full flex-col items-center justify-center gap-1.5 bg-surface/90 px-3 text-center text-xs text-muted-foreground">
        <ImageOff className="h-5 w-5 opacity-70" />
        <span className="max-w-full truncate">{image.alt || image.src}</span>
      </div>
    );
  }

  if (!resolvedSrc) {
    return (
      <div
        style={{ height: getCanvasImageHeight(image) }}
        className="w-full animate-pulse bg-muted/55"
      />
    );
  }

  const transformParts: string[] = [];
  if (image.flipX) transformParts.push("scaleX(-1)");
  if (image.flipY) transformParts.push("scaleY(-1)");

  return (
    <img
      src={resolvedSrc}
      alt={image.alt || "图片"}
      draggable={false}
      style={{
        transform: transformParts.length > 0 ? transformParts.join(" ") : undefined,
        filter: image.grayscale ? "grayscale(100%)" : undefined,
      }}
      onLoad={(e) => {
        const el = e.currentTarget;
        if (el.naturalWidth > 0 && el.naturalHeight > 0) {
          const ratio = Number((el.naturalWidth / el.naturalHeight).toFixed(4));
          if (
            !image.aspectRatio ||
            Math.abs(image.aspectRatio - ratio) > 0.02
          ) {
            onReportAspectRatio(image.id, ratio);
          }
        }
      }}
      onError={() => setFailed(true)}
      className="block h-auto w-full select-none object-contain transition-[filter] duration-150"
    />
  );
};

export const MindMapCanvasImagesLayer: React.FC<
  MindMapCanvasImagesLayerProps
> = ({
  images,
  selectedIds,
  marqueePreviewIds,
  zoom,
  customDataDir,
  isConnecting = false,
  activeConnectTarget = null,
  onStartConnect,
  onLiveOverridesChange,
  onSelectImages,
  onClearNodeSelection,
  onCommitImages,
  onZoomImage,
  onContextMenuImage,
  onEditImageSource,
  onNotify,
  smartGuidesEnabled = true,
  getSnapTargetRects,
  onSmartGuidesChange,
}) => {
  const imagesRef = useRef(images);
  imagesRef.current = images;
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const onLiveOverridesChangeRef = useRef(onLiveOverridesChange);
  onLiveOverridesChangeRef.current = onLiveOverridesChange;
  const smartGuidesEnabledRef = useRef(smartGuidesEnabled);
  smartGuidesEnabledRef.current = smartGuidesEnabled;
  const getSnapTargetRectsRef = useRef(getSnapTargetRects);
  getSnapTargetRectsRef.current = getSnapTargetRects;
  const onSmartGuidesChangeRef = useRef(onSmartGuidesChange);
  onSmartGuidesChangeRef.current = onSmartGuidesChange;

  const resolvedUrlMapRef = useRef<Map<string, string>>(new Map());
  const [liveOverrides, setLiveOverrides] = useState<Map<
    string,
    LiveImageRect
  > | null>(null);
  const liveOverridesRef = useRef<Map<string, LiveImageRect> | null>(null);
  liveOverridesRef.current = liveOverrides;

  const [interactionBadge, setInteractionBadge] = useState<{
    anchorId: string;
    label: string;
  } | null>(null);

  const interactionRef = useRef<
    | {
        mode: "drag";
        startClientX: number;
        startClientY: number;
        moved: boolean;
        primaryId: string;
        initialRects: Map<string, { x: number; y: number; width: number; height: number }>;
      }
    | {
        mode: "resize";
        handle: ResizeHandleDir;
        startClientX: number;
        startClientY: number;
        moved: boolean;
        primaryId: string;
        initialRects: Map<
          string,
          { x: number; y: number; width: number; height: number; aspectRatio: number }
        >;
      }
    | null
  >(null);

  const handleReportAspectRatio = useCallback(
    (id: string, ratio: number) => {
      const cur = imagesRef.current;
      const idx = cur.findIndex((item) => item.id === id);
      if (idx === -1) return;
      if (cur[idx].aspectRatio && Math.abs(cur[idx].aspectRatio! - ratio) <= 0.02) {
        return;
      }
      const next = cur.map((item) =>
        item.id === id ? { ...item, aspectRatio: ratio } : item
      );
      onCommitImages(next, { pushHistory: false });
    },
    [onCommitImages]
  );

  // Global mouse move / up during drag or resize
  useEffect(() => {
    const onMouseMove = (e: MouseEvent) => {
      const st = interactionRef.current;
      if (!st) return;
      const curZoom = Math.max(0.1, zoomRef.current);
      const dxWorld = (e.clientX - st.startClientX) / curZoom;
      const dyWorld = (e.clientY - st.startClientY) / curZoom;
      if (
        !st.moved &&
        Math.hypot(e.clientX - st.startClientX, e.clientY - st.startClientY) < 3
      ) {
        return;
      }
      st.moved = true;

      if (st.mode === "drag") {
        let snapDx = dxWorld;
        let snapDy = dyWorld;

        // Smart alignment guides & magnetic snap (hold Alt to temporarily bypass)
        if (smartGuidesEnabledRef.current && !e.altKey) {
          let minX = Infinity;
          let minY = Infinity;
          let maxX = -Infinity;
          let maxY = -Infinity;
          st.initialRects.forEach((init) => {
            minX = Math.min(minX, init.x + dxWorld);
            minY = Math.min(minY, init.y + dyWorld);
            maxX = Math.max(maxX, init.x + dxWorld + init.width);
            maxY = Math.max(maxY, init.y + dyWorld + init.height);
          });
          if (Number.isFinite(minX)) {
            const excludeIds = new Set<string>(st.initialRects.keys());
            const targets: BoxRect[] = getSnapTargetRectsRef.current
              ? getSnapTargetRectsRef.current(excludeIds)
              : imagesRef.current
                  .filter((o) => !excludeIds.has(o.id))
                  .map((o) => ({
                    x: o.x,
                    y: o.y,
                    width: o.width,
                    height: getCanvasImageHeight(o),
                  }));
            const snap = computeSmartGuides(
              { x: minX, y: minY, width: maxX - minX, height: maxY - minY },
              targets,
              7 / curZoom
            );
            snapDx = dxWorld + snap.dx;
            snapDy = dyWorld + snap.dy;
            onSmartGuidesChangeRef.current?.(snap.guides);
          }
        } else {
          onSmartGuidesChangeRef.current?.([]);
        }

        const nextMap = new Map<string, LiveImageRect>();
        st.initialRects.forEach((init, id) => {
          nextMap.set(id, {
            x: Math.round(init.x + snapDx),
            y: Math.round(init.y + snapDy),
            width: init.width,
          });
        });
        liveOverridesRef.current = nextMap;
        setLiveOverrides(nextMap);
        onLiveOverridesChangeRef.current?.(nextMap);
        return;
      }

      // Resize mode (single or multi-select proportional resize)
      const primary = st.initialRects.get(st.primaryId);
      if (!primary) return;

      const isLeft =
        st.handle === "w" || st.handle === "nw" || st.handle === "sw";
      const isTop =
        st.handle === "n" || st.handle === "nw" || st.handle === "ne";

      let rawWidthDelta: number;
      if (st.handle === "e") {
        rawWidthDelta = dxWorld;
      } else if (st.handle === "w") {
        rawWidthDelta = -dxWorld;
      } else if (st.handle === "s") {
        rawWidthDelta = dyWorld * primary.aspectRatio;
      } else if (st.handle === "n") {
        rawWidthDelta = -dyWorld * primary.aspectRatio;
      } else {
        // Corner handles: combine horizontal and aspect-projected vertical delta smoothly
        const horizDelta = isLeft ? -dxWorld : dxWorld;
        const vertDelta = (isTop ? -dyWorld : dyWorld) * primary.aspectRatio;
        rawWidthDelta =
          Math.abs(horizDelta) >= Math.abs(vertDelta) ? horizDelta : vertDelta;
      }

      const nextPrimaryW = clampCanvasImageWidth(primary.width + rawWidthDelta);
      const scaleRatio = nextPrimaryW / Math.max(1, primary.width);

      const nextMap = new Map<string, LiveImageRect>();
      st.initialRects.forEach((init, id) => {
        const nextW =
          id === st.primaryId
            ? nextPrimaryW
            : e.altKey
            ? nextPrimaryW // Hold Alt while dragging handle to force exact uniform width!
            : clampCanvasImageWidth(init.width * scaleRatio);
        const nextH = Math.max(32, Math.round(nextW / init.aspectRatio));
        const nextX = isLeft
          ? Math.round(init.x + (init.width - nextW))
          : st.handle === "n" || st.handle === "s"
          ? Math.round(init.x + (init.width - nextW) / 2)
          : init.x;
        const nextY = isTop
          ? Math.round(init.y + (init.height - nextH))
          : st.handle === "w" || st.handle === "e"
          ? Math.round(init.y + (init.height - nextH) / 2)
          : init.y;
        nextMap.set(id, { x: nextX, y: nextY, width: nextW });
      });

      liveOverridesRef.current = nextMap;
      setLiveOverrides(nextMap);
      onLiveOverridesChangeRef.current?.(nextMap);

      const nextPrimaryH = Math.max(
        32,
        Math.round(nextPrimaryW / primary.aspectRatio)
      );
      setInteractionBadge({
        anchorId: st.primaryId,
        label:
          st.initialRects.size > 1
            ? `${Math.round(scaleRatio * 100)}% · ${st.initialRects.size} 张图`
            : `${nextPrimaryW} × ${nextPrimaryH} px`,
      });
    };

    const onMouseUp = () => {
      const st = interactionRef.current;
      if (!st) return;
      interactionRef.current = null;
      const overrides = liveOverridesRef.current;
      liveOverridesRef.current = null;
      setLiveOverrides(null);
      onLiveOverridesChangeRef.current?.(null);
      onSmartGuidesChangeRef.current?.([]);
      setInteractionBadge(null);

      if (st.moved && overrides && overrides.size > 0) {
        const nextImages = imagesRef.current.map((img) => {
          const ov = overrides.get(img.id);
          return ov ? { ...img, x: ov.x, y: ov.y, width: ov.width } : img;
        });
        onCommitImages(nextImages, { pushHistory: true });
      }
    };

    window.addEventListener("mousemove", onMouseMove);
    window.addEventListener("mouseup", onMouseUp);
    window.addEventListener("blur", onMouseUp);
    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      window.removeEventListener("mouseup", onMouseUp);
      window.removeEventListener("blur", onMouseUp);
    };
  }, [onCommitImages]);

  const startDrag = (
    e: React.MouseEvent,
    img: MindMapCanvasImage,
    activeSelection: Set<string>
  ) => {
    const initialRects = new Map<
      string,
      { x: number; y: number; width: number; height: number }
    >();
    for (const item of imagesRef.current) {
      if (activeSelection.has(item.id)) {
        initialRects.set(item.id, {
          x: item.x,
          y: item.y,
          width: item.width,
          height: getCanvasImageHeight(item),
        });
      }
    }
    interactionRef.current = {
      mode: "drag",
      startClientX: e.clientX,
      startClientY: e.clientY,
      moved: false,
      primaryId: img.id,
      initialRects,
    };
  };

  const startResize = (
    e: React.MouseEvent,
    img: MindMapCanvasImage,
    handle: ResizeHandleDir
  ) => {
    e.stopPropagation();
    e.preventDefault();

    const activeSel = selectedIds.has(img.id)
      ? selectedIds
      : new Set([img.id]);
    if (!selectedIds.has(img.id)) {
      onClearNodeSelection();
      onSelectImages(activeSel);
    }

    const initialRects = new Map<
      string,
      { x: number; y: number; width: number; height: number; aspectRatio: number }
    >();
    for (const item of imagesRef.current) {
      if (activeSel.has(item.id)) {
        const ratio =
          item.aspectRatio && item.aspectRatio > 0.05 ? item.aspectRatio : 1.5;
        initialRects.set(item.id, {
          x: item.x,
          y: item.y,
          width: item.width,
          height: Math.max(32, Math.round(item.width / ratio)),
          aspectRatio: ratio,
        });
      }
    }
    interactionRef.current = {
      mode: "resize",
      handle,
      startClientX: e.clientX,
      startClientY: e.clientY,
      moved: false,
      primaryId: img.id,
      initialRects,
    };
  };

  const sortedImages = useMemo(
    () => [...images].sort((a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0)),
    [images]
  );

  // Keep resize handles visually crisp across any zoom level
  const handleInvScale = Math.max(0.65, Math.min(1.6, 1 / Math.max(0.25, zoom)));

  if (sortedImages.length === 0) return null;

  return (
    <>
      {sortedImages.map((img, orderIdx) => {
        const ov = liveOverrides?.get(img.id);
        const x = ov ? ov.x : img.x;
        const y = ov ? ov.y : img.y;
        const width = ov ? ov.width : img.width;
        const isSelected = selectedIds.has(img.id);
        const isMarqueePreview = !isSelected && Boolean(marqueePreviewIds?.has(img.id));
        const isMulti = selectedIds.size > 1;
        const zOrder = 5 + orderIdx + (isSelected ? 200 : 0);
        const sourceInfo = formatImageSourceLabel(img.source);

        return (
          <div
            key={img.id}
            data-mm-canvas-img="1"
            data-mm-canvas-img-id={img.id}
            style={{
              left: x,
              top: y,
              width,
              zIndex: zOrder,
            }}
            onMouseDown={(e) => {
              if (e.button !== 0) return;
              e.stopPropagation();
              onClearNodeSelection();

              let nextSel: Set<string>;
              if (e.shiftKey || e.ctrlKey || e.metaKey) {
                nextSel = new Set(selectedIds);
                if (nextSel.has(img.id)) {
                  nextSel.delete(img.id);
                  onSelectImages(nextSel);
                  return;
                } else {
                  nextSel.add(img.id);
                  onSelectImages(nextSel);
                }
              } else if (selectedIds.has(img.id)) {
                nextSel = selectedIds;
              } else {
                nextSel = new Set([img.id]);
                onSelectImages(nextSel);
              }

              startDrag(e, img, nextSel);
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              const resolved =
                resolvedUrlMapRef.current.get(img.id) ||
                getImmediateMemoImageSrc(img.src, customDataDir);
              if (resolved) {
                onZoomImage(resolved, img.alt || "图片");
              }
            }}
            onContextMenu={(e) => {
              e.preventDefault();
              e.stopPropagation();
              onClearNodeSelection();
              if (!selectedIds.has(img.id)) {
                onSelectImages(new Set([img.id]));
              }
              onContextMenuImage(img.id, e.clientX, e.clientY);
            }}
            className={`group/cimg pointer-events-auto absolute cursor-move select-none rounded-lg border bg-card/85 shadow-card-rest transition-shadow ${
              isSelected
                ? "border-primary shadow-card-hover"
                : isMarqueePreview
                ? "border-primary/80 ring-2 ring-primary/35 shadow-card-hover"
                : "border-border/75 hover:border-primary/45 hover:shadow-card-hover"
            }`}
          >
            {/* Image Content */}
            <div className="overflow-hidden rounded-[7px]">
              <CanvasImageContent
                image={img}
                customDataDir={customDataDir}
                onReportAspectRatio={handleReportAspectRatio}
                onResolvedSrc={(url) => resolvedUrlMapRef.current.set(img.id, url)}
              />
            </div>

            {/* Hover Quick Actions (top-right inside card) */}
            <div
              onMouseDown={(e) => e.stopPropagation()}
              style={{
                transform: `scale(${handleInvScale})`,
                transformOrigin: "top right",
              }}
              className="pointer-events-none absolute right-1.5 top-1.5 flex items-center gap-1 opacity-0 transition-opacity group-hover/cimg:opacity-100"
            >
              <button
                type="button"
                title="放大查看 (双击)"
                onClick={(e) => {
                  e.stopPropagation();
                  const resolved =
                    resolvedUrlMapRef.current.get(img.id) ||
                    getImmediateMemoImageSrc(img.src, customDataDir);
                  if (resolved) onZoomImage(resolved, img.alt || "图片");
                }}
                className="pointer-events-auto flex h-6 w-6 items-center justify-center rounded-md bg-black/65 text-white backdrop-blur-sm transition-colors hover:bg-black/85"
              >
                <ZoomIn className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                title="删除图片 (Del)"
                onClick={(e) => {
                  e.stopPropagation();
                  const next = imagesRef.current.filter(
                    (it) => it.id !== img.id
                  );
                  const nextSel = new Set(selectedIds);
                  nextSel.delete(img.id);
                  onSelectImages(nextSel);
                  onCommitImages(next, { pushHistory: true });
                }}
                className="pointer-events-auto flex h-6 w-6 items-center justify-center rounded-md bg-black/65 text-white backdrop-blur-sm transition-colors hover:bg-rose-600"
              >
                <Trash2 className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Hover Source Attribution Pill (bottom-left inside card) */}
            {(sourceInfo || onEditImageSource) && (
              <div
                data-mm-img-source="1"
                onMouseDown={(e) => e.stopPropagation()}
                style={{
                  transform: `scale(${handleInvScale})`,
                  transformOrigin: "bottom left",
                }}
                className="pointer-events-none absolute bottom-1.5 left-1.5 z-10 flex max-w-[calc(100%-12px)] items-center gap-1 rounded-md bg-black/72 px-1.5 py-0.5 text-[10.5px] text-white/95 opacity-0 shadow-sm backdrop-blur-md transition-opacity duration-150 group-hover/cimg:opacity-100"
              >
                {sourceInfo ? (
                  <>
                    {img.source?.originType === "web" || sourceInfo.openUrl ? (
                      <Globe className="h-3 w-3 shrink-0 text-sky-300" />
                    ) : img.source?.originType === "file" ? (
                      <FileImage className="h-3 w-3 shrink-0 text-emerald-300" />
                    ) : (
                      <Clipboard className="h-3 w-3 shrink-0 text-amber-300" />
                    )}
                    {sourceInfo.openUrl ? (
                      <button
                        type="button"
                        title={`打开来源：${sourceInfo.openUrl}`}
                        onClick={(e) => {
                          e.stopPropagation();
                          openExternalUrl(sourceInfo.openUrl!);
                        }}
                        className="pointer-events-auto inline-flex min-w-0 items-center gap-1 truncate hover:text-sky-200 hover:underline"
                      >
                        <span className="truncate">{sourceInfo.label}</span>
                        <ExternalLink className="h-2.5 w-2.5 shrink-0 opacity-85" />
                      </button>
                    ) : (
                      <span className="truncate" title={sourceInfo.label}>
                        {sourceInfo.label}
                      </span>
                    )}
                    {sourceInfo.copyText && (
                      <button
                        type="button"
                        title="复制来源"
                        onClick={(e) => {
                          e.stopPropagation();
                          navigator.clipboard?.writeText(sourceInfo.copyText!).catch(() => {});
                          onNotify?.("已复制图片来源");
                        }}
                        className="pointer-events-auto ml-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded text-white/80 hover:bg-white/20 hover:text-white"
                      >
                        <Copy className="h-2.5 w-2.5" />
                      </button>
                    )}
                    {onEditImageSource && (
                      <button
                        type="button"
                        title="编辑来源链接"
                        onClick={(e) => {
                          e.stopPropagation();
                          onEditImageSource(img.id);
                        }}
                        className="pointer-events-auto flex h-4 w-4 shrink-0 items-center justify-center rounded text-white/80 hover:bg-white/20 hover:text-white"
                      >
                        <Link2 className="h-2.5 w-2.5" />
                      </button>
                    )}
                  </>
                ) : (
                  <button
                    type="button"
                    title="添加图片来源网址或备注"
                    onClick={(e) => {
                      e.stopPropagation();
                      onEditImageSource?.(img.id);
                    }}
                    className="pointer-events-auto inline-flex items-center gap-1 text-white/85 hover:text-white"
                  >
                    <Link2 className="h-3 w-3 shrink-0 text-sky-300" />
                    <span>添加来源</span>
                  </button>
                )}
              </div>
            )}

            {/* Selection Index Badge when Multi-Selected */}
            {isSelected && isMulti && (
              <div
                style={{
                  transform: `scale(${handleInvScale})`,
                  transformOrigin: "top left",
                }}
                className="pointer-events-none absolute left-1.5 top-1.5 flex h-5 min-w-[20px] items-center justify-center rounded-full bg-primary px-1.5 font-mono text-[10px] font-semibold text-primary-foreground shadow"
              >
                {Array.from(selectedIds).indexOf(img.id) + 1}
              </div>
            )}

            {/* 8 Adobe Illustrator-Style Square Resize Handles when Selected (hidden while connecting) */}
            {isSelected && !isConnecting && (
              <>
                {(
                  [
                    {
                      dir: "nw" as const,
                      style: {
                        left: 0,
                        top: 0,
                        transform: `translate(-50%, -50%) scale(${handleInvScale})`,
                      },
                      cursor: "cursor-nwse-resize",
                    },
                    {
                      dir: "n" as const,
                      style: {
                        left: "50%",
                        top: 0,
                        transform: `translate(-50%, -50%) scale(${handleInvScale})`,
                      },
                      cursor: "cursor-ns-resize",
                    },
                    {
                      dir: "ne" as const,
                      style: {
                        left: "100%",
                        top: 0,
                        transform: `translate(-50%, -50%) scale(${handleInvScale})`,
                      },
                      cursor: "cursor-nesw-resize",
                    },
                    {
                      dir: "e" as const,
                      style: {
                        left: "100%",
                        top: "50%",
                        transform: `translate(-50%, -50%) scale(${handleInvScale})`,
                      },
                      cursor: "cursor-ew-resize",
                    },
                    {
                      dir: "se" as const,
                      style: {
                        left: "100%",
                        top: "100%",
                        transform: `translate(-50%, -50%) scale(${handleInvScale})`,
                      },
                      cursor: "cursor-nwse-resize",
                    },
                    {
                      dir: "s" as const,
                      style: {
                        left: "50%",
                        top: "100%",
                        transform: `translate(-50%, -50%) scale(${handleInvScale})`,
                      },
                      cursor: "cursor-ns-resize",
                    },
                    {
                      dir: "sw" as const,
                      style: {
                        left: 0,
                        top: "100%",
                        transform: `translate(-50%, -50%) scale(${handleInvScale})`,
                      },
                      cursor: "cursor-nesw-resize",
                    },
                    {
                      dir: "w" as const,
                      style: {
                        left: 0,
                        top: "50%",
                        transform: `translate(-50%, -50%) scale(${handleInvScale})`,
                      },
                      cursor: "cursor-ew-resize",
                    },
                  ] as const
                ).map(({ dir, style, cursor }) => (
                  <div
                    key={dir}
                    data-mm-resize-handle={dir}
                    onMouseDown={(e) => startResize(e, img, dir)}
                    title={
                      isMulti
                        ? "拖拽等比缩放已选图片（按住 Alt 统一宽度）"
                        : "拖拽调整图片大小"
                    }
                    style={style}
                    className={`absolute z-30 h-[7px] w-[7px] rounded-[1.5px] border-[1.5px] border-primary bg-background shadow-sm transition-colors hover:bg-primary ${cursor}`}
                  />
                ))}
              </>
            )}

            {/* 8 Subtle Circular Connection Ports (distinct from square resize handles; quiet on hover, bright when connecting) */}
            {onStartConnect &&
              ALL_8_ANCHORS.map((anchor) => {
                const isSnapped =
                  activeConnectTarget?.kind === "image" &&
                  activeConnectTarget.id === img.id &&
                  activeConnectTarget.anchor === anchor;
                const offsetPx = isConnecting ? 8 : 15;
                const posStyle: React.CSSProperties = (() => {
                  switch (anchor) {
                    case "nw":
                      return {
                        left: -offsetPx,
                        top: -offsetPx,
                        transform: `translate(-50%, -50%) scale(${handleInvScale})`,
                      };
                    case "n":
                      return {
                        left: "50%",
                        top: -offsetPx,
                        transform: `translate(-50%, -50%) scale(${handleInvScale})`,
                      };
                    case "ne":
                      return {
                        right: -offsetPx,
                        top: -offsetPx,
                        transform: `translate(50%, -50%) scale(${handleInvScale})`,
                      };
                    case "e":
                      return {
                        right: -offsetPx,
                        top: "50%",
                        transform: `translate(50%, -50%) scale(${handleInvScale})`,
                      };
                    case "se":
                      return {
                        right: -offsetPx,
                        bottom: -offsetPx,
                        transform: `translate(50%, 50%) scale(${handleInvScale})`,
                      };
                    case "s":
                      return {
                        left: "50%",
                        bottom: -offsetPx,
                        transform: `translate(-50%, 50%) scale(${handleInvScale})`,
                      };
                    case "sw":
                      return {
                        left: -offsetPx,
                        bottom: -offsetPx,
                        transform: `translate(-50%, 50%) scale(${handleInvScale})`,
                      };
                    case "w":
                      return {
                        left: -offsetPx,
                        top: "50%",
                        transform: `translate(-50%, -50%) scale(${handleInvScale})`,
                      };
                  }
                })();
                return (
                  <button
                    key={anchor}
                    type="button"
                    data-mm-port="1"
                    data-mm-port-kind="image"
                    data-mm-port-id={img.id}
                    data-mm-port-anchor={anchor}
                    title="拖拽拉出连线"
                    style={posStyle}
                    onMouseDown={(e) => {
                      if (e.button !== 0) return;
                      e.stopPropagation();
                      e.preventDefault();
                      onStartConnect("image", img.id, anchor, e.clientX, e.clientY);
                    }}
                    className={`absolute z-30 flex h-[7px] w-[7px] cursor-crosshair items-center justify-center rounded-full transition-all ${
                      isSnapped
                        ? "h-[10px] w-[10px] bg-primary opacity-100 ring-4 ring-primary/30"
                        : isConnecting
                        ? "border border-primary bg-primary/25 opacity-85 hover:scale-125 hover:bg-primary"
                        : "bg-primary/45 opacity-0 group-hover/cimg:opacity-55 hover:!opacity-100 hover:scale-150 hover:!bg-primary"
                    }`}
                  />
                );
              })}

            {/* Live Resize Dimension Badge */}
            {interactionBadge && interactionBadge.anchorId === img.id && (
              <div
                style={{
                  transform: `translate(-50%, 0) scale(${handleInvScale})`,
                  transformOrigin: "top center",
                }}
                className="pointer-events-none absolute -bottom-7 left-1/2 z-40 whitespace-nowrap rounded-md bg-popover px-2 py-0.5 font-mono text-[10.5px] font-medium text-popover-foreground shadow-popover-soft border border-border"
              >
                {interactionBadge.label}
              </div>
            )}
          </div>
        );
      })}
    </>
  );
};

/* -------------------------------------------------------------------------- */
/* Bottom-Center Floating Image Inspector & Batch Resize / Align Dock         */
/* -------------------------------------------------------------------------- */

interface MindMapImageBatchDockProps {
  images: MindMapCanvasImage[];
  selectedIds: Set<string>;
  customDataDir?: string;
  onSelectImages: (next: Set<string>) => void;
  onCommitImages: (
    nextImages: MindMapCanvasImage[],
    opts?: { pushHistory?: boolean; coalesce?: boolean }
  ) => void;
  onZoomImage: (src: string, alt: string) => void;
  onCreateGroup?: () => void;
  onNotify: (msg: string) => void;
}

const WIDTH_PRESETS = [160, 260, 380, 520] as const;

export const MindMapImageBatchDock: React.FC<MindMapImageBatchDockProps> = ({
  images,
  selectedIds,
  customDataDir,
  onSelectImages,
  onCommitImages,
  onZoomImage,
  onCreateGroup,
  onNotify,
}) => {
  const selectedImages = useMemo(
    () => images.filter((img) => selectedIds.has(img.id)),
    [images, selectedIds]
  );

  const avgWidth = useMemo(() => {
    if (selectedImages.length === 0) return DEFAULT_CANVAS_IMG_WIDTH;
    const sum = selectedImages.reduce((acc, img) => acc + img.width, 0);
    return Math.round(sum / selectedImages.length);
  }, [selectedImages]);

  const allSameWidth = useMemo(() => {
    if (selectedImages.length <= 1) return true;
    const first = Math.round(selectedImages[0].width);
    return selectedImages.every((img) => Math.abs(img.width - first) <= 1);
  }, [selectedImages]);

  const [widthInput, setWidthInput] = useState<string>(String(avgWidth));
  const [arrangeOpen, setArrangeOpen] = useState(false);

  useEffect(() => {
    setWidthInput(String(avgWidth));
  }, [avgWidth, selectedIds.size]);

  useEffect(() => {
    if (!arrangeOpen) return;
    const close = () => setArrangeOpen(false);
    window.addEventListener("click", close);
    return () => window.removeEventListener("click", close);
  }, [arrangeOpen]);

  if (selectedImages.length === 0) return null;

  const isMulti = selectedImages.length > 1;

  const applyUniformWidth = (targetW: number, coalesce = false) => {
    const clamped = clampCanvasImageWidth(targetW);
    const next = images.map((img) =>
      selectedIds.has(img.id) ? { ...img, width: clamped } : img
    );
    onCommitImages(next, { pushHistory: true, coalesce });
  };

  const applyUniformHeight = () => {
    if (selectedImages.length < 2) return;
    const avgHeight = Math.round(
      selectedImages.reduce((acc, img) => acc + getCanvasImageHeight(img), 0) /
        selectedImages.length
    );
    const targetH = Math.max(80, avgHeight);
    const next = images.map((img) => {
      if (!selectedIds.has(img.id)) return img;
      const ratio =
        img.aspectRatio && img.aspectRatio > 0.05 ? img.aspectRatio : 1.5;
      return {
        ...img,
        width: clampCanvasImageWidth(targetH * ratio),
      };
    });
    onCommitImages(next, { pushHistory: true });
    onNotify(`已统一 ${selectedImages.length} 张图片高度 (${targetH}px)`);
  };

  const applyAlign = (
    mode: AlignDistributeOp | "row" | "col" | "grid" | "pack"
  ) => {
    setArrangeOpen(false);
    if (selectedImages.length < 2) return;
    const GAP = 16;

    const minX = Math.min(...selectedImages.map((i) => i.x));
    const minY = Math.min(...selectedImages.map((i) => i.y));
    const updates = new Map<string, Partial<MindMapCanvasImage>>();

    if (
      mode === "left" ||
      mode === "centerX" ||
      mode === "right" ||
      mode === "top" ||
      mode === "centerY" ||
      mode === "bottom" ||
      mode === "distributeH" ||
      mode === "distributeV"
    ) {
      if (
        (mode === "distributeH" || mode === "distributeV") &&
        selectedImages.length < 3
      ) {
        onNotify("分布需要至少选中 3 张图片");
        return;
      }
      const deltas = computeAlignDistributeDeltas(
        selectedImages.map((img) => ({
          id: img.id,
          x: img.x,
          y: img.y,
          width: img.width,
          height: getCanvasImageHeight(img),
        })),
        mode
      );
      selectedImages.forEach((img) => {
        const d = deltas.get(img.id);
        if (d) updates.set(img.id, { x: img.x + d.dx, y: img.y + d.dy });
      });
      const labels: Record<AlignDistributeOp, string> = {
        left: "已左对齐",
        centerX: "已水平居中对齐",
        right: "已右对齐",
        top: "已顶对齐",
        centerY: "已垂直居中对齐",
        bottom: "已底对齐",
        distributeH: "已水平等距分布",
        distributeV: "已垂直等距分布",
      };
      onNotify(labels[mode]);
    } else if (mode === "row") {
      const sorted = [...selectedImages].sort((a, b) => a.x - b.x || a.y - b.y);
      let cursorX = minX;
      for (const img of sorted) {
        updates.set(img.id, { x: Math.round(cursorX), y: Math.round(minY) });
        cursorX += img.width + GAP;
      }
      onNotify("已横向整齐排布");
    } else if (mode === "col") {
      const sorted = [...selectedImages].sort((a, b) => a.y - b.y || a.x - b.x);
      let cursorY = minY;
      for (const img of sorted) {
        updates.set(img.id, { x: Math.round(minX), y: Math.round(cursorY) });
        cursorY += getCanvasImageHeight(img) + GAP;
      }
      onNotify("已纵向整齐排布");
    } else if (mode === "grid") {
      const sorted = [...selectedImages].sort(
        (a, b) => Math.round(a.y / 80) - Math.round(b.y / 80) || a.x - b.x
      );
      const cols = Math.min(4, Math.max(2, Math.ceil(Math.sqrt(sorted.length))));
      const uniformW = clampCanvasImageWidth(avgWidth);
      let cursorY = minY;
      for (let r = 0; r < sorted.length; r += cols) {
        const rowItems = sorted.slice(r, r + cols);
        let rowMaxH = 0;
        rowItems.forEach((img, cIdx) => {
          const ratio =
            img.aspectRatio && img.aspectRatio > 0.05 ? img.aspectRatio : 1.5;
          const h = Math.max(32, Math.round(uniformW / ratio));
          rowMaxH = Math.max(rowMaxH, h);
          updates.set(img.id, {
            x: Math.round(minX + cIdx * (uniformW + GAP)),
            y: Math.round(cursorY),
            width: uniformW,
          });
        });
        cursorY += rowMaxH + GAP;
      }
      onNotify(`已按 ${cols} 列网格统一排布`);
    } else if (mode === "pack") {
      // PureRef-style Optimal Shelf Packing (keeps each image's size, packs tightly)
      const items = selectedImages.map((img) => ({
        img,
        w: img.width,
        h: getCanvasImageHeight(img),
      }));
      const totalArea = items.reduce((acc, it) => acc + (it.w + GAP) * (it.h + GAP), 0);
      const maxItemW = Math.max(...items.map((it) => it.w));
      const targetRowW = Math.max(maxItemW, Math.round(Math.sqrt(totalArea * 1.25)));
      // Sort tallest first for dense shelf packing
      const sorted = [...items].sort((a, b) => b.h - a.h || b.w - a.w);
      interface Shelf {
        y: number;
        h: number;
        cursorX: number;
      }
      const shelves: Shelf[] = [];
      let nextShelfY = minY;
      for (const it of sorted) {
        let placed = false;
        for (const shelf of shelves) {
          if (shelf.cursorX - minX + it.w <= targetRowW && it.h <= shelf.h) {
            updates.set(it.img.id, {
              x: Math.round(shelf.cursorX),
              y: Math.round(shelf.y),
            });
            shelf.cursorX += it.w + GAP;
            placed = true;
            break;
          }
        }
        if (!placed) {
          const shelf: Shelf = {
            y: nextShelfY,
            h: it.h,
            cursorX: minX + it.w + GAP,
          };
          shelves.push(shelf);
          updates.set(it.img.id, {
            x: Math.round(minX),
            y: Math.round(shelf.y),
          });
          nextShelfY += it.h + GAP;
        }
      }
      onNotify(`已按 PureRef 紧凑拼图排布 ${selectedImages.length} 张图片`);
    }

    const next = images.map((img) => {
      const patch = updates.get(img.id);
      return patch ? { ...img, ...patch } : img;
    });
    onCommitImages(next, { pushHistory: true });
  };

  const bringToFront = () => {
    const maxZ = images.reduce((m, i) => Math.max(m, i.zIndex ?? 0), 0);
    let offset = 1;
    const next = images.map((img) =>
      selectedIds.has(img.id) ? { ...img, zIndex: maxZ + offset++ } : img
    );
    onCommitImages(next, { pushHistory: true });
  };

  const sendToBack = () => {
    const minZ = images.reduce((m, i) => Math.min(m, i.zIndex ?? 0), 0);
    let offset = selectedImages.length;
    const next = images.map((img) =>
      selectedIds.has(img.id) ? { ...img, zIndex: minZ - offset-- } : img
    );
    onCommitImages(next, { pushHistory: true });
  };

  const duplicateSelected = () => {
    const maxZ = images.reduce((m, i) => Math.max(m, i.zIndex ?? 0), 0);
    const clones: MindMapCanvasImage[] = selectedImages.map((img, idx) => ({
      ...img,
      id: `cimg-${Date.now().toString(36)}-${Math.random()
        .toString(36)
        .slice(2, 6)}-${idx}`,
      x: img.x + 28,
      y: img.y + 28,
      zIndex: maxZ + idx + 1,
    }));
    onCommitImages([...images, ...clones], { pushHistory: true });
    onSelectImages(new Set(clones.map((c) => c.id)));
    onNotify(`已复制 ${clones.length} 张图片`);
  };

  const toggleTransform = (field: "flipX" | "flipY" | "grayscale") => {
    const allOn = selectedImages.every((img) => Boolean(img[field]));
    const nextVal = !allOn;
    const next = images.map((img) =>
      selectedIds.has(img.id) ? { ...img, [field]: nextVal || undefined } : img
    );
    onCommitImages(next, { pushHistory: true });
    if (field === "grayscale") {
      onNotify(nextVal ? "已开启灰度/明度预览" : "已恢复原色显示");
    } else if (field === "flipX") {
      onNotify(nextVal ? "已水平翻转图片" : "已还原水平翻转");
    } else {
      onNotify(nextVal ? "已垂直翻转图片" : "已还原垂直翻转");
    }
  };

  const anyGrayscale = selectedImages.some((img) => img.grayscale);
  const anyFlipX = selectedImages.some((img) => img.flipX);
  const anyFlipY = selectedImages.some((img) => img.flipY);

  const deleteSelected = () => {
    const next = images.filter((img) => !selectedIds.has(img.id));
    onSelectImages(new Set());
    onCommitImages(next, { pushHistory: true });
    onNotify(
      selectedImages.length > 1
        ? `已删除 ${selectedImages.length} 张图片`
        : "已删除图片"
    );
  };

  return (
    <div
      data-mm-hud="1"
      onMouseDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
      className="pointer-events-auto absolute bottom-3 left-1/2 z-40 flex max-w-[92%] -translate-x-1/2 flex-wrap items-center gap-1 rounded-lg border border-border bg-popover/95 px-2 py-1 text-[11.5px] shadow-popover-soft backdrop-blur-md"
    >
      {/* Selection count + Select All */}
      <span className="inline-flex items-center gap-1 rounded bg-primary/12 px-1.5 py-0.5 font-medium text-primary">
        <span>{isMulti ? `已选 ${selectedImages.length} 张图` : "画布图片"}</span>
      </span>

      {images.length > selectedImages.length && (
        <button
          type="button"
          onClick={() => onSelectImages(new Set(images.map((i) => i.id)))}
          title="全选所有画布图片 (Ctrl+A)"
          className="rounded px-1.5 py-0.5 text-[11px] text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          全选({images.length})
        </button>
      )}

      <div className="mx-0.5 h-3.5 w-px bg-border/80" />

      {/* Unified Width Slider + Numeric px Input */}
      <div className="flex items-center gap-1.5">
        <span className="text-[11px] text-muted-foreground">
          {isMulti ? "统一宽" : "宽度"}
        </span>
        <input
          type="range"
          min={MIN_CANVAS_IMG_WIDTH}
          max={800}
          step={10}
          value={Math.min(800, avgWidth)}
          onChange={(e) => {
            const val = Number(e.target.value);
            setWidthInput(String(val));
            applyUniformWidth(val, true);
          }}
          title="拖动统一调整选中图片宽度"
          className="h-1.5 w-20 cursor-pointer accent-primary"
        />
        <div className="inline-flex items-center rounded border border-border bg-background/80 px-1">
          <input
            type="text"
            inputMode="numeric"
            value={widthInput}
            onChange={(e) => setWidthInput(e.target.value.replace(/[^\d]/g, ""))}
            onBlur={() => {
              const num = Number(widthInput);
              if (Number.isFinite(num) && num >= MIN_CANVAS_IMG_WIDTH) {
                applyUniformWidth(num, false);
              } else {
                setWidthInput(String(avgWidth));
              }
            }}
            onKeyDown={(e) => {
              e.stopPropagation();
              if (e.key === "Enter") {
                const num = Number(widthInput);
                if (Number.isFinite(num) && num > 0) {
                  applyUniformWidth(num, false);
                }
                (e.currentTarget as HTMLInputElement).blur();
              }
            }}
            aria-label="图片宽度像素值"
            className="h-5 w-10 bg-transparent text-right font-mono text-[11px] text-foreground focus:outline-none"
          />
          <span className="pl-0.5 font-mono text-[10px] text-muted-foreground">
            px
          </span>
        </div>
      </div>

      {/* Quick Width Presets */}
      <div className="hidden xl:flex items-center gap-0.5">
        {WIDTH_PRESETS.map((preset) => (
          <button
            key={preset}
            type="button"
            onClick={() => applyUniformWidth(preset, false)}
            title={`设为 ${preset}px 宽`}
            className={`h-5 rounded px-1.5 font-mono text-[10.5px] transition-colors ${
              allSameWidth && Math.abs(avgWidth - preset) <= 2
                ? "bg-primary/15 font-medium text-primary"
                : "text-muted-foreground hover:bg-accent hover:text-foreground"
            }`}
          >
            {preset}
          </button>
        ))}
      </div>

      {/* Multi-Select Match Width / Match Height / Align & Arrange */}
      {isMulti && (
        <>
          <div className="mx-0.5 h-3.5 w-px bg-border/80" />
          <button
            type="button"
            onClick={() => {
              const target = selectedImages[0].width;
              applyUniformWidth(target, false);
              onNotify(`已统一为等宽 (${Math.round(target)}px)`);
            }}
            title="统一为相同宽度"
            className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] text-popover-foreground transition-colors hover:bg-accent"
          >
            <MoveHorizontal className="h-3 w-3 text-primary" />
            <span>等宽</span>
          </button>
          <button
            type="button"
            onClick={applyUniformHeight}
            title="统一为相同高度（自动按比例计算每张宽度）"
            className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] text-popover-foreground transition-colors hover:bg-accent"
          >
            <MoveVertical className="h-3 w-3 text-primary" />
            <span>等高</span>
          </button>

          {/* Align & Arrange Popover */}
          <div className="relative">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setArrangeOpen((v) => !v);
              }}
              title="对齐与整齐排布"
              className={`inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] transition-colors ${
                arrangeOpen
                  ? "bg-primary/15 text-primary font-medium"
                  : "text-popover-foreground hover:bg-accent"
              }`}
            >
              <Grid2x2 className="h-3 w-3" />
              <span>排列</span>
            </button>
            {arrangeOpen && (
              <div
                onClick={(e) => e.stopPropagation()}
                className="absolute bottom-8 left-1/2 z-50 w-48 -translate-x-1/2 rounded-lg border border-border bg-popover p-1.5 shadow-popover-soft"
              >
                {/* 6 Common Alignments */}
                <div className="mb-1 px-1 text-[10px] font-medium text-muted-foreground">
                  对齐
                </div>
                <div className="mb-1.5 grid grid-cols-6 gap-0.5">
                  <button
                    type="button"
                    title="左对齐"
                    onClick={() => applyAlign("left")}
                    className="flex h-6 items-center justify-center rounded text-popover-foreground hover:bg-accent"
                  >
                    <AlignStartVertical className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title="水平居中对齐"
                    onClick={() => applyAlign("centerX")}
                    className="flex h-6 items-center justify-center rounded text-popover-foreground hover:bg-accent"
                  >
                    <AlignCenterVertical className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title="右对齐"
                    onClick={() => applyAlign("right")}
                    className="flex h-6 items-center justify-center rounded text-popover-foreground hover:bg-accent"
                  >
                    <AlignEndVertical className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title="顶对齐"
                    onClick={() => applyAlign("top")}
                    className="flex h-6 items-center justify-center rounded text-popover-foreground hover:bg-accent"
                  >
                    <AlignStartHorizontal className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title="垂直居中对齐"
                    onClick={() => applyAlign("centerY")}
                    className="flex h-6 items-center justify-center rounded text-popover-foreground hover:bg-accent"
                  >
                    <AlignCenterHorizontal className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title="底对齐"
                    onClick={() => applyAlign("bottom")}
                    className="flex h-6 items-center justify-center rounded text-popover-foreground hover:bg-accent"
                  >
                    <AlignEndHorizontal className="h-3.5 w-3.5" />
                  </button>
                </div>

                {/* 2 Distributions (3+ items) */}
                <div className="mb-1 grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    disabled={selectedImages.length < 3}
                    title={
                      selectedImages.length < 3
                        ? "需至少选中 3 张图片"
                        : "水平等距分布"
                    }
                    onClick={() => applyAlign("distributeH")}
                    className="flex h-6 items-center justify-center gap-1 rounded px-1.5 text-[11px] text-popover-foreground hover:bg-accent disabled:opacity-40"
                  >
                    <AlignHorizontalDistributeCenter className="h-3.5 w-3.5 text-primary" />
                    <span>水平分布</span>
                  </button>
                  <button
                    type="button"
                    disabled={selectedImages.length < 3}
                    title={
                      selectedImages.length < 3
                        ? "需至少选中 3 张图片"
                        : "垂直等距分布"
                    }
                    onClick={() => applyAlign("distributeV")}
                    className="flex h-6 items-center justify-center gap-1 rounded px-1.5 text-[11px] text-popover-foreground hover:bg-accent disabled:opacity-40"
                  >
                    <AlignVerticalDistributeCenter className="h-3.5 w-3.5 text-primary" />
                    <span>垂直分布</span>
                  </button>
                </div>

                <div className="my-1 h-px bg-border/60" />

                <button
                  type="button"
                  onClick={() => applyAlign("pack")}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs font-medium text-primary hover:bg-primary/10"
                >
                  <LayoutGrid className="h-3.5 w-3.5 text-primary" />
                  <span>紧凑拼图 (Pack)</span>
                </button>
                <button
                  type="button"
                  onClick={() => applyAlign("row")}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-popover-foreground hover:bg-accent"
                >
                  <Columns3 className="h-3.5 w-3.5 text-primary" />
                  <span>横向整齐排布</span>
                </button>
                <button
                  type="button"
                  onClick={() => applyAlign("col")}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-popover-foreground hover:bg-accent"
                >
                  <Rows3 className="h-3.5 w-3.5 text-primary" />
                  <span>纵向整齐排布</span>
                </button>
                <button
                  type="button"
                  onClick={() => applyAlign("grid")}
                  className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-xs text-popover-foreground hover:bg-accent"
                >
                  <Grid2x2 className="h-3.5 w-3.5 text-primary" />
                  <span>网格统一排布</span>
                </button>
              </div>
            )}
          </div>
        </>
      )}

      <div className="mx-0.5 h-3.5 w-px bg-border/80" />

      {/* PureRef Quick Image Transforms: Flip H / Flip V / Grayscale / Group */}
      <button
        type="button"
        onClick={() => toggleTransform("flipX")}
        title="水平翻转 (H)"
        className={`flex h-6 w-6 items-center justify-center rounded transition-colors ${
          anyFlipX
            ? "bg-primary/15 text-primary"
            : "text-muted-foreground hover:bg-accent hover:text-foreground"
        }`}
      >
        <FlipHorizontal2 className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={() => toggleTransform("flipY")}
        title="垂直翻转 (V)"
        className={`flex h-6 w-6 items-center justify-center rounded transition-colors ${
          anyFlipY
            ? "bg-primary/15 text-primary"
            : "text-muted-foreground hover:bg-accent hover:text-foreground"
        }`}
      >
        <FlipVertical2 className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={() => toggleTransform("grayscale")}
        title="灰度/明度预览 (G)"
        className={`flex h-6 w-6 items-center justify-center rounded transition-colors ${
          anyGrayscale
            ? "bg-primary/15 text-primary"
            : "text-muted-foreground hover:bg-accent hover:text-foreground"
        }`}
      >
        <Contrast className="h-3.5 w-3.5" />
      </button>
      {onCreateGroup && (
        <button
          type="button"
          onClick={onCreateGroup}
          title="将选中元素新建分组框 (Ctrl+G)"
          className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[11px] font-medium text-primary transition-colors hover:bg-primary/10"
        >
          <FolderPlus className="h-3.5 w-3.5" />
          <span>新建组</span>
        </button>
      )}

      <div className="mx-0.5 h-3.5 w-px bg-border/80" />

      {/* Layering, Duplicate, Zoom, Delete */}
      <button
        type="button"
        onClick={bringToFront}
        title="置于顶层"
        className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <ArrowUpToLine className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={sendToBack}
        title="置于底层"
        className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <ArrowDownToLine className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={duplicateSelected}
        title="复制选中图片"
        className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <Copy className="h-3.5 w-3.5" />
      </button>
      {!isMulti && (
        <button
          type="button"
          onClick={() => {
            const first = selectedImages[0];
            const immediate = getImmediateMemoImageSrc(first.src, customDataDir);
            if (immediate) {
              onZoomImage(immediate, first.alt || "图片");
            } else {
              resolveMemoImageSrc(first.src, customDataDir).then((url) => {
                if (url) onZoomImage(url, first.alt || "图片");
              });
            }
          }}
          title="全屏预览"
          className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      )}
      <button
        type="button"
        onClick={deleteSelected}
        title="删除选中图片 (Del)"
        className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-destructive/15 hover:text-destructive"
      >
        <Trash2 className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={() => onSelectImages(new Set())}
        title="取消选择 (Esc)"
        className="flex h-6 w-6 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    </div>
  );
};
