import React, { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import { ImageOff, Trash2, X, ZoomIn } from "lucide-react";
import {
  getImmediateMemoImageSrc,
  resolveMemoImageSrc,
  saveMemoImage,
} from "../../lib/storage";
import {
  INLINE_TOKEN_RE_SOURCE,
  isSafeLinkUrl,
} from "../../lib/markdownEdit";
import { openExternalUrl } from "../../lib/updater";
import type { MindMapImage } from "../../lib/mindmap";
import type { MindMapImageSource } from "../../types";

export function extractImageFilesFromTransfer(
  dt: DataTransfer | null | undefined
): File[] {
  if (!dt) return [];
  const files: File[] = [];
  const seen = new Set<string>();
  if (dt.items) {
    for (let i = 0; i < dt.items.length; i++) {
      const item = dt.items[i];
      if (item.kind === "file" && item.type.startsWith("image/")) {
        const file = item.getAsFile();
        if (file) {
          const sig = `${file.name}:${file.size}:${file.lastModified}:${file.type}`;
          if (!seen.has(sig)) {
            seen.add(sig);
            files.push(file);
          }
        }
      }
    }
  }
  if (files.length === 0 && dt.files) {
    for (let i = 0; i < dt.files.length; i++) {
      const file = dt.files[i];
      if (
        file.type.startsWith("image/") ||
        /\.(png|jpe?g|webp|gif|bmp|svg|avif)$/i.test(file.name)
      ) {
        const sig = `${file.name}:${file.size}:${file.lastModified}:${file.type}`;
        if (!seen.has(sig)) {
          seen.add(sig);
          files.push(file);
        }
      }
    }
  }
  return files;
}

function tryExtractHostname(rawUrl: string | undefined): string | undefined {
  if (!rawUrl) return undefined;
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol === "http:" || parsed.protocol === "https:") {
      return parsed.hostname.replace(/^www\./i, "");
    }
  } catch {
    // ignore invalid URL
  }
  return undefined;
}

export function formatImageSourceLabel(
  source: MindMapImageSource | undefined
): { label: string; openUrl?: string; copyText?: string } | null {
  if (!source) return null;
  const openUrl = source.pageUrl || source.url;
  if (source.originType === "web" || openUrl) {
    const host = tryExtractHostname(openUrl);
    const label = source.title?.trim()
      ? host
        ? `${host} · ${source.title.trim()}`
        : source.title.trim()
      : host || openUrl || "网页图片";
    return {
      label: label.slice(0, 60),
      openUrl,
      copyText: openUrl,
    };
  }
  if (source.originType === "file" && source.fileName) {
    return {
      label: source.fileName.slice(0, 60),
      copyText: source.fileName,
    };
  }
  const timeStr = source.capturedAt
    ? (() => {
        const dt = new Date(source.capturedAt);
        if (Number.isNaN(dt.getTime())) return "";
        return `${String(dt.getHours()).padStart(2, "0")}:${String(
          dt.getMinutes()
        ).padStart(2, "0")}`;
      })()
    : "";
  return {
    label: timeStr ? `剪贴板截图 · ${timeStr}` : "剪贴板截图",
  };
}

/**
 * Extracts per-file image origin metadata (web URL / page URL / title / file name)
 * from a ClipboardEvent or DragEvent DataTransfer.
 */
export function extractImageSourcesFromTransfer(
  dt: DataTransfer | null | undefined,
  files: File[],
  fallbackOrigin: "clipboard" | "file" = "clipboard"
): (MindMapImageSource | undefined)[] {
  const capturedAt = new Date().toISOString();
  if (!dt || files.length === 0) return [];

  const html = dt.getData("text/html") || "";
  const uriList = dt.getData("text/uri-list") || "";
  const plain = (dt.getData("text/plain") || "").trim();

  let htmlImgUrl: string | undefined;
  let htmlPageUrl: string | undefined;
  let htmlTitle: string | undefined;

  if (html) {
    // Windows CF_HTML sometimes carries a SourceURL: header comment
    const srcUrlMatch = /SourceURL:\s*(https?:\/\/[^\s<>'"]+)/i.exec(html);
    if (srcUrlMatch?.[1]) {
      htmlPageUrl = srcUrlMatch[1];
    }
    try {
      const parser = new DOMParser();
      const doc = parser.parseFromString(html, "text/html");
      const imgEl = doc.querySelector("img");
      if (imgEl) {
        const srcAttr = imgEl.getAttribute("src")?.trim();
        if (srcAttr && /^https?:\/\//i.test(srcAttr)) {
          htmlImgUrl = srcAttr;
        }
        const altOrTitle =
          imgEl.getAttribute("alt")?.trim() ||
          imgEl.getAttribute("title")?.trim();
        if (altOrTitle) {
          htmlTitle = altOrTitle.slice(0, 80);
        }
      }
      const linkEl = doc.querySelector("a[href]");
      const hrefAttr = linkEl?.getAttribute("href")?.trim();
      if (!htmlPageUrl && hrefAttr && /^https?:\/\//i.test(hrefAttr)) {
        htmlPageUrl = hrefAttr;
      }
    } catch {
      // ignore DOMParser failures
    }
  }

  const uriLines = uriList
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith("#") && /^https?:\/\//i.test(l));
  const firstUri = uriLines[0];
  const plainUrl = /^https?:\/\/\S+$/i.test(plain) ? plain : undefined;

  const resolvedUrl = htmlImgUrl || firstUri || plainUrl;
  const resolvedPageUrl = htmlPageUrl || (firstUri && firstUri !== resolvedUrl ? firstUri : undefined);

  return files.map((file) => {
    const isGenericClipboardName =
      !file.name || /^image\.(png|jpe?g|webp|gif|bmp|avif)$/i.test(file.name);
    if (resolvedUrl || resolvedPageUrl) {
      return {
        originType: "web",
        url: resolvedUrl,
        pageUrl: resolvedPageUrl,
        title: htmlTitle,
        fileName: isGenericClipboardName ? undefined : file.name,
        capturedAt,
      };
    }
    if (!isGenericClipboardName) {
      return {
        originType: "file",
        fileName: file.name,
        capturedAt,
      };
    }
    return {
      originType: fallbackOrigin,
      capturedAt,
    };
  });
}

export function readFileAsDataUrl(
  file: File
): Promise<{ dataUrl: string; ext: string }> {
  const mimeExt = file.type.split("/")[1]?.split("+")[0] || "";
  const nameExt = file.name.includes(".")
    ? file.name.split(".").pop() || ""
    : "";
  const ext = (mimeExt || nameExt || "png").toLowerCase();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === "string") {
        resolve({ dataUrl: reader.result, ext });
      } else {
        reject(new Error("Invalid image data"));
      }
    };
    reader.onerror = () => reject(reader.error || new Error("Read failed"));
    reader.readAsDataURL(file);
  });
}

export async function saveFilesAsMindMapImages(
  files: File[],
  customDataDir?: string
): Promise<MindMapImage[]> {
  const result: MindMapImage[] = [];
  for (const file of files) {
    const { dataUrl, ext } = await readFileAsDataUrl(file);
    const savedSrc = await saveMemoImage(dataUrl, ext, customDataDir);
    const cleanAlt =
      file.name && !/^image\./i.test(file.name)
        ? file.name.replace(/\.[^.]+$/, "").slice(0, 40)
        : "图片";
    result.push({ src: savedSrc, alt: cleanAlt || "图片" });
  }
  return result;
}

export async function resolveImageToDataUrl(
  rawSrc: string,
  customDataDir?: string
): Promise<{ dataUrl: string; width: number; height: number } | null> {
  const resolved = await resolveMemoImageSrc(rawSrc, customDataDir);
  if (!resolved) return null;

  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => {
      try {
        if (resolved.startsWith("data:")) {
          resolve({
            dataUrl: resolved,
            width: img.naturalWidth || 200,
            height: img.naturalHeight || 120,
          });
          return;
        }
        const canvas = document.createElement("canvas");
        canvas.width = img.naturalWidth || 200;
        canvas.height = img.naturalHeight || 120;
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0);
        resolve({
          dataUrl: canvas.toDataURL("image/png"),
          width: canvas.width,
          height: canvas.height,
        });
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = resolved;
  });
}

interface MindMapImageThumbProps {
  image: MindMapImage;
  customDataDir?: string;
  maxWidth: number;
  maxHeight?: number;
  onZoom: (src: string, alt: string) => void;
  onRemove?: () => void;
  onLoaded?: () => void;
  className?: string;
}

export const MindMapImageThumb: React.FC<MindMapImageThumbProps> = ({
  image,
  customDataDir,
  maxWidth,
  maxHeight = 200,
  onZoom,
  onRemove,
  onLoaded,
  className = "",
}) => {
  const immediate = getImmediateMemoImageSrc(image.src, customDataDir);
  const [resolvedSrc, setResolvedSrc] = useState<string | null>(immediate);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
    const syncSrc = getImmediateMemoImageSrc(image.src, customDataDir);
    if (syncSrc !== null) {
      setResolvedSrc(syncSrc);
      return;
    }
    setResolvedSrc(null);
    let cancelled = false;
    resolveMemoImageSrc(image.src, customDataDir).then((url) => {
      if (!cancelled) {
        if (url) setResolvedSrc(url);
        else setFailed(true);
      }
    });
    return () => {
      cancelled = true;
    };
  }, [image.src, customDataDir]);

  if (failed) {
    return (
      <div
        className={`group/img relative inline-flex items-center gap-1.5 rounded-md border border-border/70 bg-surface/80 px-2 py-1 text-[11px] text-muted-foreground ${className}`}
      >
        <ImageOff className="h-3.5 w-3.5 shrink-0" />
        <span className="max-w-[160px] truncate">{image.alt || image.src}</span>
        {onRemove && (
          <button
            type="button"
            title="移除图片"
            onClick={(e) => {
              e.stopPropagation();
              onRemove();
            }}
            className="ml-0.5 flex h-4 w-4 items-center justify-center rounded hover:bg-destructive/15 hover:text-destructive"
          >
            <X className="h-3 w-3" />
          </button>
        )}
      </div>
    );
  }

  if (!resolvedSrc) {
    return (
      <div
        style={{ width: Math.min(maxWidth, 140), height: 76 }}
        className={`animate-pulse rounded-md border border-border/50 bg-muted/50 ${className}`}
      />
    );
  }

  return (
    <div
      className={`group/img relative inline-block overflow-hidden rounded-md border border-border/65 bg-background/40 ${className}`}
      style={{ maxWidth }}
    >
      <img
        src={resolvedSrc}
        alt={image.alt}
        draggable={false}
        onLoad={() => onLoaded?.()}
        onError={() => setFailed(true)}
        onClick={(e) => {
          e.stopPropagation();
          onZoom(resolvedSrc, image.alt);
        }}
        style={{ maxWidth, maxHeight }}
        className="block h-auto w-auto cursor-zoom-in object-contain transition-transform duration-150 group-hover/img:scale-[1.01]"
      />
      <div className="pointer-events-none absolute right-1 top-1 flex items-center gap-1 opacity-0 transition-opacity group-hover/img:opacity-100">
        <button
          type="button"
          title="放大查看"
          onClick={(e) => {
            e.stopPropagation();
            onZoom(resolvedSrc, image.alt);
          }}
          className="pointer-events-auto flex h-5 w-5 items-center justify-center rounded bg-black/65 text-white backdrop-blur-sm transition-colors hover:bg-black/80"
        >
          <ZoomIn className="h-3 w-3" />
        </button>
        {onRemove && (
          <button
            type="button"
            title="删除图片"
            onClick={(e) => {
              e.stopPropagation();
              onRemove();
            }}
            className="pointer-events-auto flex h-5 w-5 items-center justify-center rounded bg-black/65 text-white backdrop-blur-sm transition-colors hover:bg-rose-600"
          >
            <Trash2 className="h-3 w-3" />
          </button>
        )}
      </div>
    </div>
  );
};

export const ImageLightbox: React.FC<{
  image: { src: string; alt: string } | null;
  onClose: () => void;
}> = ({ image, onClose }) => {
  useEffect(() => {
    if (!image) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [image, onClose]);

  if (!image || typeof document === "undefined") return null;

  return createPortal(
    <div
      onClick={onClose}
      className="fixed inset-0 z-[10000] flex cursor-zoom-out flex-col items-center justify-center gap-3 bg-black/80 p-6 backdrop-blur-sm"
    >
      <button
        type="button"
        onClick={onClose}
        title="关闭预览 (Esc)"
        className="absolute right-5 top-5 flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-white transition-colors hover:bg-white/25"
      >
        <X className="h-4 w-4" />
      </button>
      <img
        src={image.src}
        alt={image.alt}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[86vh] max-w-[92vw] cursor-default rounded-lg object-contain shadow-2xl"
      />
      {image.alt && image.alt !== "图片" && (
        <div
          onClick={(e) => e.stopPropagation()}
          className="max-w-lg truncate rounded-full bg-black/60 px-3 py-1 text-xs text-white/85"
        >
          {image.alt}
        </div>
      )}
    </div>,
    document.body
  );
};

export function renderCompactInlineMarkdown(
  text: string,
  keyPrefix: string,
  isInverted = false,
  depth = 0
): React.ReactNode[] {
  if (!text) return [];
  if (depth > 6) return [text];

  const nodes: React.ReactNode[] = [];
  const tokenRe = new RegExp(INLINE_TOKEN_RE_SOURCE, "gi");
  let lastIndex = 0;
  let matchIdx = 0;

  let match: RegExpExecArray | null;
  while ((match = tokenRe.exec(text)) !== null) {
    if (tokenRe.lastIndex === match.index) {
      tokenRe.lastIndex++;
      continue;
    }
    const nextLast = tokenRe.lastIndex;
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }

    const token = match[0];
    const lower = token.toLowerCase();
    const key = `${keyPrefix}-${matchIdx++}`;

    if (token.startsWith("`") && token.endsWith("`")) {
      nodes.push(
        <code
          key={key}
          className={`rounded px-1 py-0.5 font-mono text-[0.9em] ${
            isInverted ? "bg-white/20 text-white" : "bg-muted text-foreground"
          }`}
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith("[")) {
      const m = /^\[([^\]]+)\]\(([^)\n]+)\)$/.exec(token);
      if (m && isSafeLinkUrl(m[2])) {
        const href = m[2].trim();
        nodes.push(
          <a
            key={key}
            href={href}
            onClick={(e) => {
              e.preventDefault();
              e.stopPropagation();
              openExternalUrl(href).catch(() => {});
            }}
            className={`underline-offset-2 hover:underline ${
              isInverted ? "text-white underline" : "text-primary"
            }`}
          >
            {renderCompactInlineMarkdown(m[1], `${key}-a`, isInverted, depth + 1)}
          </a>
        );
      } else {
        nodes.push(token);
      }
    } else if (token.startsWith("***") && token.endsWith("***")) {
      nodes.push(
        <strong key={key} className="font-semibold italic">
          {renderCompactInlineMarkdown(
            token.slice(3, -3),
            `${key}-bi`,
            isInverted,
            depth + 1
          )}
        </strong>
      );
    } else if (
      (token.startsWith("**") && token.endsWith("**")) ||
      (token.startsWith("__") && token.endsWith("__"))
    ) {
      nodes.push(
        <strong key={key} className="font-semibold">
          {renderCompactInlineMarkdown(
            token.slice(2, -2),
            `${key}-b`,
            isInverted,
            depth + 1
          )}
        </strong>
      );
    } else if (token.startsWith("~~") && token.endsWith("~~")) {
      nodes.push(
        <del key={key} className="opacity-65 line-through">
          {renderCompactInlineMarkdown(
            token.slice(2, -2),
            `${key}-s`,
            isInverted,
            depth + 1
          )}
        </del>
      );
    } else if (token.startsWith("==") && token.endsWith("==")) {
      nodes.push(
        <mark
          key={key}
          className={`rounded px-1 py-0.5 ${
            isInverted
              ? "bg-amber-300/35 text-white"
              : "bg-amber-500/25 text-foreground"
          }`}
        >
          {renderCompactInlineMarkdown(
            token.slice(2, -2),
            `${key}-hl`,
            isInverted,
            depth + 1
          )}
        </mark>
      );
    } else if (lower.startsWith("<u>") && lower.endsWith("</u>")) {
      nodes.push(
        <u key={key} className="underline underline-offset-2">
          {renderCompactInlineMarkdown(
            token.slice(3, -4),
            `${key}-u`,
            isInverted,
            depth + 1
          )}
        </u>
      );
    } else if (token.startsWith("*") && token.endsWith("*")) {
      nodes.push(
        <em key={key} className="italic">
          {renderCompactInlineMarkdown(
            token.slice(1, -1),
            `${key}-i`,
            isInverted,
            depth + 1
          )}
        </em>
      );
    } else if (
      (lower.startsWith("http://") || lower.startsWith("https://")) &&
      isSafeLinkUrl(token)
    ) {
      nodes.push(
        <a
          key={key}
          href={token}
          onClick={(e) => {
            e.preventDefault();
            e.stopPropagation();
            openExternalUrl(token).catch(() => {});
          }}
          className={`break-all underline-offset-2 hover:underline ${
            isInverted ? "text-white underline" : "text-primary"
          }`}
        >
          {token}
        </a>
      );
    } else {
      nodes.push(token);
    }

    lastIndex = nextLast;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}
