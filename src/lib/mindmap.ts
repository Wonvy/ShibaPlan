import { isSafeImageUrl } from "./markdownEdit";
import { uid } from "./storage";
import type {
  MindMapAnchor,
  MindMapCanvasImage,
  MindMapConnection,
  MindMapLayout,
} from "../types";

export interface MindMapImage {
  src: string;
  alt: string;
}

export type MindMapNodeKind =
  | "root"
  | "heading"
  | "bullet"
  | "ordered"
  | "task"
  | "paragraph"
  | "quote"
  | "code"
  | "table"
  | "details";

export interface MindMapNode {
  id: string;
  kind: MindMapNodeKind;
  text: string;
  images: MindMapImage[];
  headingLevel?: number;
  checked?: boolean;
  orderNum?: number;
  codeLang?: string;
  rawLines?: string[];
  children: MindMapNode[];
}

export interface MindMapBranchPalette {
  stroke: string;
  softBg: string;
  border: string;
  dot: string;
  text: string;
}

export const MINDMAP_BRANCH_PALETTES: MindMapBranchPalette[] = [
  {
    stroke: "#6366f1",
    softBg: "rgba(99, 102, 241, 0.11)",
    border: "rgba(99, 102, 241, 0.36)",
    dot: "#6366f1",
    text: "#6366f1",
  },
  {
    stroke: "#0ea5e9",
    softBg: "rgba(14, 165, 233, 0.11)",
    border: "rgba(14, 165, 233, 0.36)",
    dot: "#0ea5e9",
    text: "#0ea5e9",
  },
  {
    stroke: "#10b981",
    softBg: "rgba(16, 185, 129, 0.11)",
    border: "rgba(16, 185, 129, 0.36)",
    dot: "#10b981",
    text: "#10b981",
  },
  {
    stroke: "#f59e0b",
    softBg: "rgba(245, 158, 11, 0.12)",
    border: "rgba(245, 158, 11, 0.38)",
    dot: "#f59e0b",
    text: "#d97706",
  },
  {
    stroke: "#f43f5e",
    softBg: "rgba(244, 63, 94, 0.11)",
    border: "rgba(244, 63, 94, 0.36)",
    dot: "#f43f5e",
    text: "#f43f5e",
  },
  {
    stroke: "#a855f7",
    softBg: "rgba(168, 85, 247, 0.11)",
    border: "rgba(168, 85, 247, 0.36)",
    dot: "#a855f7",
    text: "#a855f7",
  },
  {
    stroke: "#14b8a6",
    softBg: "rgba(20, 184, 166, 0.11)",
    border: "rgba(20, 184, 166, 0.36)",
    dot: "#14b8a6",
    text: "#0d9488",
  },
  {
    stroke: "#f97316",
    softBg: "rgba(249, 115, 22, 0.11)",
    border: "rgba(249, 115, 22, 0.36)",
    dot: "#f97316",
    text: "#ea580c",
  },
];

const MD_IMAGE_RE = /!\[([^\]]*)\]\(((?:<[^>\n]+>|[^)\n]+))\)/g;

export function extractImagesFromText(raw: string): {
  text: string;
  images: MindMapImage[];
  isImageOnly: boolean;
} {
  const images: MindMapImage[] = [];
  const stripped = raw.replace(MD_IMAGE_RE, (full, alt: string, target: string) => {
    if (!isSafeImageUrl(target)) return full;
    const cleanSrc = target
      .trim()
      .replace(/^<+|>+$/g, "")
      .trim();
    if (!cleanSrc) return full;
    images.push({ alt: alt ?? "", src: cleanSrc });
    return "";
  });

  const text = stripped.replace(/\s{2,}/g, " ").trim();
  return {
    text,
    images,
    isImageOnly: images.length > 0 && text.length === 0,
  };
}

function formatImageMarkdown(img: MindMapImage): string {
  const safeTarget = /\s/.test(img.src) ? `<${img.src}>` : img.src;
  const safeAlt = img.alt.replace(/[\[\]\r\n]/g, "");
  return `![${safeAlt}](${safeTarget})`;
}

function formatNodeInlineText(text: string, images: MindMapImage[]): string {
  const cleanText = text.replace(/\r?\n/g, " ").trim();
  const imgStr = images.map(formatImageMarkdown).join(" ");
  if (cleanText && imgStr) return `${cleanText} ${imgStr}`;
  return cleanText || imgStr;
}

function measureIndentSpaces(rawIndent: string): number {
  let count = 0;
  for (let i = 0; i < rawIndent.length; i++) {
    count += rawIndent[i] === "\t" ? 2 : 1;
  }
  return count;
}

function isTableSeparatorLine(line: string): boolean {
  const trimmed = line.trim();
  if (!trimmed.includes("|")) return false;
  const stripped = trimmed.replace(/^\|/, "").replace(/\|$/, "");
  const cells = stripped.split("|").map((c) => c.trim());
  return cells.length > 0 && cells.every((c) => /^:?-{3,}:?$/.test(c));
}

function isBlockStarter(lines: string[], idx: number): boolean {
  const line = lines[idx];
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (/^```/.test(trimmed)) return true;
  if (/^<details(?:\s|>|$)/i.test(trimmed)) return true;
  if (/^#{1,6}\s+/.test(line)) return true;
  if (/^\s*>\s?/.test(line)) return true;
  if (/^(\*{3,}|-{3,}|_{3,})\s*$/.test(trimmed)) return true;
  if (/^\s*[-*+]\s+/.test(line)) return true;
  if (/^\s*\d+\.\s+/.test(line)) return true;
  if (
    idx + 1 < lines.length &&
    line.includes("|") &&
    isTableSeparatorLine(lines[idx + 1])
  ) {
    return true;
  }
  return false;
}

/* -------------------------------------------------------------------------- */
/* Markdown -> Tree Parser                                                    */
/* -------------------------------------------------------------------------- */

export function parseMarkdownToTree(title: string, content: string): MindMapNode {
  const root: MindMapNode = {
    id: "root",
    kind: "root",
    text: title,
    images: [],
    children: [],
  };

  const normalized = content.replace(/\r\n?/g, "\n");
  if (!normalized.trim()) return root;

  const lines = normalized.split("\n");
  const headingStack: { level: number; node: MindMapNode }[] = [];
  const listStack: { indent: number; node: MindMapNode }[] = [];
  let lastCreatedNode: MindMapNode | null = null;
  let hasAnyContentNode = false;
  let prevWasBlank = false;
  let i = 0;

  const currentSectionParent = (): MindMapNode =>
    headingStack.length > 0 ? headingStack[headingStack.length - 1].node : root;

  const attachToSectionOrList = (node: MindMapNode, indentSpaces: number) => {
    if (indentSpaces > 0 && listStack.length > 0) {
      let target = listStack[listStack.length - 1].node;
      for (let k = listStack.length - 1; k >= 0; k--) {
        if (listStack[k].indent < indentSpaces) {
          target = listStack[k].node;
          break;
        }
      }
      target.children.push(node);
    } else {
      listStack.length = 0;
      currentSectionParent().children.push(node);
    }
    lastCreatedNode = node;
    hasAnyContentNode = true;
  };

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      prevWasBlank = true;
      i++;
      continue;
    }

    // Horizontal rule — skip cleanly
    if (/^(\*{3,}|-{3,}|_{3,})\s*$/.test(trimmed)) {
      prevWasBlank = false;
      i++;
      continue;
    }

    // Fenced code block
    const fenceMatch = /^(\s*)```([^\s`]*)\s*$/.exec(line);
    if (fenceMatch) {
      const indentSpaces = measureIndentSpaces(fenceMatch[1]);
      const lang = fenceMatch[2] || "";
      const rawLines: string[] = [line];
      i++;
      const bodyLines: string[] = [];
      while (i < lines.length && !/^\s*```\s*$/.test(lines[i])) {
        rawLines.push(lines[i]);
        bodyLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) {
        rawLines.push(lines[i]);
        i++;
      }
      const firstMeaningful =
        bodyLines.find((l) => l.trim().length > 0)?.trim() || "";
      const label = firstMeaningful
        ? `${lang ? `[${lang}] ` : ""}${firstMeaningful.slice(0, 60)}`
        : lang
        ? `${lang} 代码块`
        : "代码块";
      const node: MindMapNode = {
        id: uid("mm"),
        kind: "code",
        text: label,
        images: [],
        codeLang: lang,
        rawLines,
        children: [],
      };
      attachToSectionOrList(node, indentSpaces);
      prevWasBlank = false;
      continue;
    }

    // Collapsible <details> block
    if (/^<details(?:\s|>|$)/i.test(trimmed)) {
      const rawLines: string[] = [line];
      let summaryText = "折叠详情";
      const inlineSum = /<summary>(.*?)<\/summary>/i.exec(line);
      if (inlineSum && inlineSum[1].trim()) summaryText = inlineSum[1].trim();
      i++;
      let depthCount = 1;
      while (i < lines.length && depthCount > 0) {
        const cur = lines[i];
        rawLines.push(cur);
        const curTrim = cur.trim();
        const sumMatch = /<summary>(.*?)<\/summary>/i.exec(curTrim);
        if (sumMatch && sumMatch[1].trim() && summaryText === "折叠详情") {
          summaryText = sumMatch[1].trim();
        }
        if (/^<details(?:\s|>|$)/i.test(curTrim)) depthCount++;
        else if (/^<\/details>/i.test(curTrim)) depthCount--;
        i++;
      }
      const node: MindMapNode = {
        id: uid("mm"),
        kind: "details",
        text: summaryText,
        images: [],
        rawLines,
        children: [],
      };
      attachToSectionOrList(node, 0);
      prevWasBlank = false;
      continue;
    }

    // Markdown table
    if (
      i + 1 < lines.length &&
      line.includes("|") &&
      isTableSeparatorLine(lines[i + 1])
    ) {
      const rawLines: string[] = [lines[i], lines[i + 1]];
      i += 2;
      while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
        rawLines.push(lines[i]);
        i++;
      }
      const headers = rawLines[0]
        .trim()
        .replace(/^\|/, "")
        .replace(/\|$/, "")
        .split("|")
        .map((c) => c.trim())
        .filter(Boolean);
      const rowCount = Math.max(0, rawLines.length - 2);
      const label =
        headers.length > 0
          ? `表格: ${headers.slice(0, 3).join(" / ")}${
              headers.length > 3 ? "…" : ""
            } (${rowCount}行)`
          : `表格 (${rowCount}行)`;
      const node: MindMapNode = {
        id: uid("mm"),
        kind: "table",
        text: label,
        images: [],
        rawLines,
        children: [],
      };
      attachToSectionOrList(node, 0);
      prevWasBlank = false;
      continue;
    }

    // Heading (# .. ######)
    const headingMatch = /^(#{1,6})\s+(.*)$/.exec(line);
    if (headingMatch) {
      const level = headingMatch[1].length;
      const parsed = extractImagesFromText(headingMatch[2]);
      while (
        headingStack.length > 0 &&
        headingStack[headingStack.length - 1].level >= level
      ) {
        headingStack.pop();
      }
      const parent = currentSectionParent();
      const node: MindMapNode = {
        id: uid("mm"),
        kind: "heading",
        headingLevel: level,
        text: parsed.text,
        images: parsed.images,
        children: [],
      };
      parent.children.push(node);
      headingStack.push({ level, node });
      listStack.length = 0;
      lastCreatedNode = node;
      hasAnyContentNode = true;
      prevWasBlank = false;
      i++;
      continue;
    }

    // Task list item (- [ ] / - [x])
    const taskMatch = /^(\s*)[-*+]\s+\[([ xX])\]\s*(.*)$/.exec(line);
    if (taskMatch) {
      const indent = measureIndentSpaces(taskMatch[1]);
      const checked = taskMatch[2].toLowerCase() === "x";
      const parsed = extractImagesFromText(taskMatch[3]);
      while (
        listStack.length > 0 &&
        listStack[listStack.length - 1].indent >= indent
      ) {
        listStack.pop();
      }
      const parent =
        listStack.length > 0
          ? listStack[listStack.length - 1].node
          : currentSectionParent();
      const node: MindMapNode = {
        id: uid("mm"),
        kind: "task",
        checked,
        text: parsed.text,
        images: parsed.images,
        children: [],
      };
      parent.children.push(node);
      listStack.push({ indent, node });
      lastCreatedNode = node;
      hasAnyContentNode = true;
      prevWasBlank = false;
      i++;
      continue;
    }

    // Unordered list item (- / * / +)
    const ulMatch = /^(\s*)[-*+]\s+(.*)$/.exec(line);
    if (ulMatch) {
      const indent = measureIndentSpaces(ulMatch[1]);
      const parsed = extractImagesFromText(ulMatch[2]);
      while (
        listStack.length > 0 &&
        listStack[listStack.length - 1].indent >= indent
      ) {
        listStack.pop();
      }
      const parent =
        listStack.length > 0
          ? listStack[listStack.length - 1].node
          : currentSectionParent();
      const node: MindMapNode = {
        id: uid("mm"),
        kind: "bullet",
        text: parsed.text,
        images: parsed.images,
        children: [],
      };
      parent.children.push(node);
      listStack.push({ indent, node });
      lastCreatedNode = node;
      hasAnyContentNode = true;
      prevWasBlank = false;
      i++;
      continue;
    }

    // Ordered list item (1. )
    const olMatch = /^(\s*)(\d+)\.\s+(.*)$/.exec(line);
    if (olMatch) {
      const indent = measureIndentSpaces(olMatch[1]);
      const orderNum = Number(olMatch[2]);
      const parsed = extractImagesFromText(olMatch[3]);
      while (
        listStack.length > 0 &&
        listStack[listStack.length - 1].indent >= indent
      ) {
        listStack.pop();
      }
      const parent =
        listStack.length > 0
          ? listStack[listStack.length - 1].node
          : currentSectionParent();
      const node: MindMapNode = {
        id: uid("mm"),
        kind: "ordered",
        orderNum,
        text: parsed.text,
        images: parsed.images,
        children: [],
      };
      parent.children.push(node);
      listStack.push({ indent, node });
      lastCreatedNode = node;
      hasAnyContentNode = true;
      prevWasBlank = false;
      i++;
      continue;
    }

    // Blockquote (> ...)
    const quoteMatch = /^(\s*)>\s?(.*)$/.exec(line);
    if (quoteMatch) {
      const indentSpaces = measureIndentSpaces(quoteMatch[1]);
      const quoteLines: string[] = [];
      const quoteImages: MindMapImage[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
        const m = /^\s*>\s?(.*)$/.exec(lines[i]);
        if (m) {
          const parsed = extractImagesFromText(m[1]);
          if (parsed.text) quoteLines.push(parsed.text);
          if (parsed.images.length > 0) quoteImages.push(...parsed.images);
        }
        i++;
      }
      const node: MindMapNode = {
        id: uid("mm"),
        kind: "quote",
        text: quoteLines.join(" "),
        images: quoteImages,
        children: [],
      };
      attachToSectionOrList(node, indentSpaces);
      prevWasBlank = false;
      continue;
    }

    // Standalone image-only line(s)
    const lineImgCheck = extractImagesFromText(trimmed);
    if (lineImgCheck.isImageOnly) {
      if (!hasAnyContentNode) {
        // Leading images belong to the Root node
        root.images.push(...lineImgCheck.images);
        prevWasBlank = false;
        i++;
        continue;
      }

      const lineIndent = measureIndentSpaces(
        /^(\s*)/.exec(line)?.[1] ?? ""
      );

      // Attach to immediately preceding heading (if no children yet) or preceding list/paragraph node
      if (
        lastCreatedNode &&
        ((lastCreatedNode.kind === "heading" &&
          lastCreatedNode.children.length === 0) ||
          (!prevWasBlank &&
            (lastCreatedNode.kind === "bullet" ||
              lastCreatedNode.kind === "ordered" ||
              lastCreatedNode.kind === "task" ||
              lastCreatedNode.kind === "paragraph")) ||
          (lineIndent > 0 && listStack.length > 0))
      ) {
        lastCreatedNode.images.push(...lineImgCheck.images);
        prevWasBlank = false;
        i++;
        continue;
      }

      // Otherwise create a dedicated image node under current section
      const imgNode: MindMapNode = {
        id: uid("mm"),
        kind: "bullet",
        text: "",
        images: lineImgCheck.images,
        children: [],
      };
      currentSectionParent().children.push(imgNode);
      lastCreatedNode = imgNode;
      hasAnyContentNode = true;
      prevWasBlank = false;
      i++;
      continue;
    }

    // Plain paragraph (group consecutive non-block-starter lines)
    const paraTexts: string[] = [];
    const paraImages: MindMapImage[] = [];
    while (i < lines.length) {
      const cur = lines[i];
      const curTrim = cur.trim();
      if (!curTrim) break;
      if (paraTexts.length > 0 && isBlockStarter(lines, i)) break;
      const parsed = extractImagesFromText(curTrim);
      if (parsed.isImageOnly && paraTexts.length > 0) {
        paraImages.push(...parsed.images);
        i++;
        continue;
      }
      if (parsed.text) paraTexts.push(parsed.text);
      if (parsed.images.length > 0) paraImages.push(...parsed.images);
      i++;
    }
    const paraNode: MindMapNode = {
      id: uid("mm"),
      kind: "paragraph",
      text: paraTexts.join(" "),
      images: paraImages,
      children: [],
    };
    listStack.length = 0;
    currentSectionParent().children.push(paraNode);
    lastCreatedNode = paraNode;
    hasAnyContentNode = true;
    prevWasBlank = false;
  }

  assignDeterministicNodeIds(root);
  return root;
}

function fnv1aHex(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function assignDeterministicNodeIds(root: MindMapNode): void {
  const seen = new Map<string, number>();
  const walk = (node: MindMapNode) => {
    for (const child of node.children) {
      const key = `${child.kind}:${child.text.trim()}:${child.images
        .map((im) => im.src)
        .join("|")}`;
      const count = seen.get(key) ?? 0;
      seen.set(key, count + 1);
      child.id = `mm-${fnv1aHex(key)}${count > 0 ? `-${count}` : ""}`;
      walk(child);
    }
  };
  walk(root);
}

/* -------------------------------------------------------------------------- */
/* Stable ID Reconciliation across external Markdown updates / Undo-Redo      */
/* -------------------------------------------------------------------------- */

function nodeSignature(n: MindMapNode): string {
  const imgSig = n.images.map((im) => im.src).join("|");
  return `${n.kind}::${n.headingLevel ?? ""}::${n.text}::${imgSig}`;
}

export function reconcileTreeIds(
  prev: MindMapNode | null,
  next: MindMapNode
): MindMapNode {
  if (!prev) return next;
  return reconcileChildren(prev, { ...next, id: prev.id });
}

function reconcileChildren(prev: MindMapNode, next: MindMapNode): MindMapNode {
  if (next.children.length === 0 || prev.children.length === 0) {
    return next;
  }
  const usedPrevIdx = new Set<number>();
  const matchedChildren = next.children.map((nc) => {
    const sig = nodeSignature(nc);
    const exactIdx = prev.children.findIndex(
      (pc, idx) => !usedPrevIdx.has(idx) && nodeSignature(pc) === sig
    );
    if (exactIdx !== -1) {
      usedPrevIdx.add(exactIdx);
      return reconcileChildren(prev.children[exactIdx], {
        ...nc,
        id: prev.children[exactIdx].id,
      });
    }
    return nc;
  });

  // Second pass: match remaining by text prefix or same index
  const finalChildren = matchedChildren.map((nc, idx) => {
    if (prev.children.some((pc) => pc.id === nc.id)) return nc;
    if (idx < prev.children.length && !usedPrevIdx.has(idx)) {
      usedPrevIdx.add(idx);
      return reconcileChildren(prev.children[idx], {
        ...nc,
        id: prev.children[idx].id,
      });
    }
    return nc;
  });

  return { ...next, children: finalChildren };
}

/* -------------------------------------------------------------------------- */
/* Tree -> Markdown Serializer                                                */
/* -------------------------------------------------------------------------- */

export function serializeTreeToMarkdown(root: MindMapNode): string {
  const lines: string[] = [];

  if (root.images.length > 0) {
    for (const img of root.images) {
      lines.push(formatImageMarkdown(img));
    }
    if (root.children.length > 0) {
      lines.push("");
    }
  }

  const emitNode = (
    node: MindMapNode,
    listDepth: number,
    insideList: boolean
  ) => {
    if (node.kind === "heading" && !insideList) {
      if (lines.length > 0 && lines[lines.length - 1] !== "") {
        lines.push("");
      }
      const lvl = Math.max(1, Math.min(6, node.headingLevel ?? 2));
      const prefix = "#".repeat(lvl);
      const cleanText = node.text.replace(/\r?\n/g, " ").trim();
      if (cleanText) {
        lines.push(`${prefix} ${cleanText}`);
        for (const img of node.images) {
          lines.push(formatImageMarkdown(img));
        }
      } else if (node.images.length > 0) {
        lines.push(`${prefix} ${node.images.map(formatImageMarkdown).join(" ")}`);
      } else {
        lines.push(`${prefix} `);
      }
      for (const child of node.children) {
        emitNode(child, 0, false);
      }
      return;
    }

    if (
      (node.kind === "code" || node.kind === "table" || node.kind === "details") &&
      node.rawLines &&
      node.rawLines.length > 0 &&
      !insideList
    ) {
      if (lines.length > 0 && lines[lines.length - 1] !== "") {
        lines.push("");
      }
      lines.push(...node.rawLines);
      for (const img of node.images) {
        lines.push(formatImageMarkdown(img));
      }
      for (const child of node.children) {
        emitNode(child, 0, false);
      }
      return;
    }

    if (node.kind === "quote" && !insideList && node.children.length === 0) {
      const inline = formatNodeInlineText(node.text, node.images);
      lines.push(`> ${inline}`);
      return;
    }

    if (node.kind === "paragraph" && !insideList && node.children.length === 0) {
      if (
        lines.length > 0 &&
        lines[lines.length - 1] !== "" &&
        !/^#{1,6}\s/.test(lines[lines.length - 1])
      ) {
        lines.push("");
      }
      lines.push(formatNodeInlineText(node.text, node.images));
      return;
    }

    // Standard list item (bullet / ordered / task, or promoted heading/paragraph inside list)
    const indent = "  ".repeat(listDepth);
    let marker = "- ";
    if (node.kind === "task") {
      marker = node.checked ? "- [x] " : "- [ ] ";
    } else if (node.kind === "ordered") {
      marker = `${node.orderNum ?? 1}. `;
    }
    const inline = formatNodeInlineText(node.text, node.images);
    lines.push(`${indent}${marker}${inline}`);

    for (const child of node.children) {
      emitNode(child, listDepth + 1, true);
    }
  };

  for (const child of root.children) {
    emitNode(child, 0, false);
  }

  return lines.join("\n").replace(/\n{3,}/g, "\n\n");
}

/* -------------------------------------------------------------------------- */
/* Pure Immutable Tree Helpers                                                */
/* -------------------------------------------------------------------------- */

export function findNodeById(
  root: MindMapNode,
  id: string
): MindMapNode | null {
  if (root.id === id) return root;
  for (const child of root.children) {
    const found = findNodeById(child, id);
    if (found) return found;
  }
  return null;
}

export function findParentAndIndex(
  root: MindMapNode,
  targetId: string
): { parent: MindMapNode; index: number; node: MindMapNode } | null {
  for (let i = 0; i < root.children.length; i++) {
    const child = root.children[i];
    if (child.id === targetId) {
      return { parent: root, index: i, node: child };
    }
    const sub = findParentAndIndex(child, targetId);
    if (sub) return sub;
  }
  return null;
}

export function getNodePath(root: MindMapNode, targetId: string): MindMapNode[] {
  if (root.id === targetId) return [root];
  for (const child of root.children) {
    const sub = getNodePath(child, targetId);
    if (sub.length > 0) return [root, ...sub];
  }
  return [];
}

export function isDescendantOf(
  root: MindMapNode,
  ancestorId: string,
  candidateId: string
): boolean {
  if (ancestorId === candidateId) return true;
  const anc = findNodeById(root, ancestorId);
  if (!anc) return false;
  return Boolean(findNodeById(anc, candidateId));
}

export function countDescendants(node: MindMapNode): number {
  let total = 0;
  for (const child of node.children) {
    total += 1 + countDescendants(child);
  }
  return total;
}

export function countTreeStats(root: MindMapNode): {
  nodes: number;
  images: number;
} {
  let nodes = 0;
  let images = root.images.length;
  const walk = (n: MindMapNode) => {
    for (const c of n.children) {
      nodes += 1;
      images += c.images.length;
      walk(c);
    }
  };
  walk(root);
  return { nodes, images };
}

export function updateNodeById(
  root: MindMapNode,
  id: string,
  updater: (node: MindMapNode) => MindMapNode
): MindMapNode {
  if (root.id === id) return updater(root);
  let changed = false;
  const nextChildren = root.children.map((c) => {
    const updated = updateNodeById(c, id, updater);
    if (updated !== c) changed = true;
    return updated;
  });
  return changed ? { ...root, children: nextChildren } : root;
}

export function addChildNode(
  root: MindMapNode,
  parentId: string,
  initialText = "",
  opts?: { kind?: MindMapNodeKind; images?: MindMapImage[] }
): { nextTree: MindMapNode; newNodeId: string } {
  const newNode: MindMapNode = {
    id: uid("mm"),
    kind: opts?.kind ?? "bullet",
    text: initialText,
    images: opts?.images ? [...opts.images] : [],
    children: [],
  };
  const nextTree = updateNodeById(root, parentId, (parent) => ({
    ...parent,
    children: [...parent.children, newNode],
  }));
  return { nextTree, newNodeId: newNode.id };
}

export function addSiblingNode(
  root: MindMapNode,
  targetId: string,
  position: "after" | "before" = "after",
  initialText = ""
): { nextTree: MindMapNode; newNodeId: string } {
  if (targetId === root.id) {
    return addChildNode(root, root.id, initialText);
  }
  const info = findParentAndIndex(root, targetId);
  if (!info) return { nextTree: root, newNodeId: targetId };

  const refKind: MindMapNodeKind =
    info.node.kind === "task"
      ? "task"
      : info.node.kind === "ordered"
      ? "ordered"
      : info.node.kind === "heading"
      ? "heading"
      : "bullet";

  const newNode: MindMapNode = {
    id: uid("mm"),
    kind: refKind,
    headingLevel: refKind === "heading" ? info.node.headingLevel : undefined,
    checked: refKind === "task" ? false : undefined,
    orderNum:
      refKind === "ordered" ? (info.node.orderNum ?? info.index + 1) + 1 : undefined,
    text: initialText,
    images: [],
    children: [],
  };

  const insertIdx = position === "before" ? info.index : info.index + 1;
  const nextTree = updateNodeById(root, info.parent.id, (p) => {
    const copy = [...p.children];
    copy.splice(insertIdx, 0, newNode);
    return { ...p, children: copy };
  });
  return { nextTree, newNodeId: newNode.id };
}

export function deleteNodeById(
  root: MindMapNode,
  targetId: string
): { nextTree: MindMapNode; fallbackSelectedId: string } {
  if (targetId === root.id) {
    return { nextTree: root, fallbackSelectedId: root.id };
  }
  const info = findParentAndIndex(root, targetId);
  if (!info) return { nextTree: root, fallbackSelectedId: root.id };

  const siblings = info.parent.children;
  const fallbackSelectedId =
    siblings[info.index + 1]?.id ??
    siblings[info.index - 1]?.id ??
    info.parent.id;

  const nextTree = updateNodeById(root, info.parent.id, (p) => ({
    ...p,
    children: p.children.filter((c) => c.id !== targetId),
  }));
  return { nextTree, fallbackSelectedId };
}

export function indentNodeById(
  root: MindMapNode,
  targetId: string
): MindMapNode {
  if (targetId === root.id) return root;
  const info = findParentAndIndex(root, targetId);
  if (!info || info.index === 0) return root;

  const prevSibling = info.parent.children[info.index - 1];
  const movedNode: MindMapNode =
    info.node.kind === "heading"
      ? { ...info.node, kind: "bullet", headingLevel: undefined }
      : info.node;

  return updateNodeById(root, info.parent.id, (p) => {
    const nextChildren = p.children
      .filter((c) => c.id !== targetId)
      .map((c) =>
        c.id === prevSibling.id
          ? { ...c, children: [...c.children, movedNode] }
          : c
      );
    return { ...p, children: nextChildren };
  });
}

export function outdentNodeById(
  root: MindMapNode,
  targetId: string,
  stopAtRootId = root.id
): MindMapNode {
  if (targetId === root.id || targetId === stopAtRootId) return root;
  const info = findParentAndIndex(root, targetId);
  if (!info || info.parent.id === root.id || info.parent.id === stopAtRootId) {
    return root;
  }
  const grandInfo = findParentAndIndex(root, info.parent.id);
  if (!grandInfo) return root;

  const trailingSiblings = info.parent.children.slice(info.index + 1);
  const promotedNode: MindMapNode =
    trailingSiblings.length > 0
      ? { ...info.node, children: [...info.node.children, ...trailingSiblings] }
      : info.node;

  return updateNodeById(root, grandInfo.parent.id, (gp) => {
    const nextChildren: MindMapNode[] = [];
    for (const c of gp.children) {
      if (c.id === info.parent.id) {
        nextChildren.push({
          ...c,
          children: c.children.slice(0, info.index),
        });
        nextChildren.push(promotedNode);
      } else {
        nextChildren.push(c);
      }
    }
    return { ...gp, children: nextChildren };
  });
}

export function moveNodeOrder(
  root: MindMapNode,
  targetId: string,
  direction: -1 | 1
): MindMapNode {
  if (targetId === root.id) return root;
  const info = findParentAndIndex(root, targetId);
  if (!info) return root;
  const nextIdx = info.index + direction;
  if (nextIdx < 0 || nextIdx >= info.parent.children.length) return root;

  return updateNodeById(root, info.parent.id, (p) => {
    const copy = [...p.children];
    const [removed] = copy.splice(info.index, 1);
    copy.splice(nextIdx, 0, removed);
    return { ...p, children: copy };
  });
}

export function moveNodeToTarget(
  root: MindMapNode,
  sourceId: string,
  targetId: string,
  placement: "inside" | "before" | "after"
): MindMapNode {
  if (sourceId === root.id || sourceId === targetId) return root;
  if (isDescendantOf(root, sourceId, targetId)) return root;
  if (targetId === root.id && placement !== "inside") return root;

  const srcInfo = findParentAndIndex(root, sourceId);
  if (!srcInfo) return root;

  const movingNode: MindMapNode =
    placement === "inside" && targetId !== root.id && srcInfo.node.kind === "heading"
      ? { ...srcInfo.node, kind: "bullet", headingLevel: undefined }
      : srcInfo.node;

  // 1. Remove from original parent
  const withoutSrc = updateNodeById(root, srcInfo.parent.id, (p) => ({
    ...p,
    children: p.children.filter((c) => c.id !== sourceId),
  }));

  // 2. Insert at destination
  if (placement === "inside") {
    return updateNodeById(withoutSrc, targetId, (t) => ({
      ...t,
      children: [...t.children, movingNode],
    }));
  }

  const tgtInfo = findParentAndIndex(withoutSrc, targetId);
  if (!tgtInfo) return root;
  const insertIdx = placement === "before" ? tgtInfo.index : tgtInfo.index + 1;
  return updateNodeById(withoutSrc, tgtInfo.parent.id, (p) => {
    const copy = [...p.children];
    copy.splice(insertIdx, 0, movingNode);
    return { ...p, children: copy };
  });
}

export function toggleNodeTaskKind(
  root: MindMapNode,
  targetId: string
): MindMapNode {
  if (targetId === root.id) return root;
  return updateNodeById(root, targetId, (n) => {
    if (n.kind === "task") {
      return { ...n, kind: "bullet", checked: undefined };
    }
    return { ...n, kind: "task", checked: false };
  });
}

export function toggleNodeCheckbox(
  root: MindMapNode,
  targetId: string
): MindMapNode {
  return updateNodeById(root, targetId, (n) =>
    n.kind === "task" ? { ...n, checked: !n.checked } : n
  );
}

export function appendImagesToNode(
  root: MindMapNode,
  targetId: string,
  images: MindMapImage[]
): MindMapNode {
  if (images.length === 0) return root;
  return updateNodeById(root, targetId, (n) => ({
    ...n,
    images: [...n.images, ...images],
  }));
}

export function removeImageFromNode(
  root: MindMapNode,
  targetId: string,
  imageIndex: number
): MindMapNode {
  return updateNodeById(root, targetId, (n) => ({
    ...n,
    images: n.images.filter((_, idx) => idx !== imageIndex),
  }));
}

export function pasteTextAsChildren(
  root: MindMapNode,
  targetId: string,
  rawText: string
): { nextTree: MindMapNode; firstInsertedId: string | null } {
  const clean = rawText.replace(/\r\n?/g, "\n").trim();
  if (!clean) return { nextTree: root, firstInsertedId: null };
  const parsed = parseMarkdownToTree("", clean);
  if (parsed.children.length === 0 && parsed.images.length === 0) {
    return { nextTree: root, firstInsertedId: null };
  }
  const inserted = parsed.children;
  const nextTree = updateNodeById(root, targetId, (n) => ({
    ...n,
    images: parsed.images.length > 0 ? [...n.images, ...parsed.images] : n.images,
    children: [...n.children, ...inserted],
  }));
  return { nextTree, firstInsertedId: inserted[0]?.id ?? null };
}

export function flattenVisibleNodeIds(
  root: MindMapNode,
  collapsedIds: Set<string>,
  includeRoot = false
): string[] {
  const out: string[] = [];
  if (includeRoot) out.push(root.id);
  const walk = (n: MindMapNode) => {
    if (collapsedIds.has(n.id)) return;
    for (const c of n.children) {
      out.push(c.id);
      walk(c);
    }
  };
  walk(root);
  return out;
}

export function collectAllCollapsibleIds(root: MindMapNode): string[] {
  const out: string[] = [];
  const walk = (n: MindMapNode) => {
    for (const c of n.children) {
      if (c.children.length > 0) {
        out.push(c.id);
        walk(c);
      }
    }
  };
  walk(root);
  return out;
}

/* -------------------------------------------------------------------------- */
/* Mind Map Layout Engine (supports right / both / down + real DOM sizes)     */
/* -------------------------------------------------------------------------- */

export type MindMapImageScale = "sm" | "md" | "lg";

export const IMAGE_SCALE_MAX_WIDTH: Record<MindMapImageScale, number> = {
  sm: 140,
  md: 210,
  lg: 300,
};

export interface LayoutNode {
  id: string;
  node: MindMapNode;
  parentId: string | null;
  x: number;
  y: number;
  width: number;
  height: number;
  depth: number;
  side: "center" | "right" | "left" | "down";
  branchIndex: number;
  collapsed: boolean;
  hiddenCount: number;
}

export interface LayoutEdge {
  id: string;
  fromId: string;
  toId: string;
  path: string;
  branchIndex: number;
  depth: number;
}

export interface MindMapLayoutResult {
  nodes: LayoutNode[];
  edges: LayoutEdge[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

function estimateNodeSize(
  node: MindMapNode,
  depth: number,
  imageScale: MindMapImageScale
): { width: number; height: number } {
  const text = node.text || (depth === 0 ? "未命名笔记" : "分支主题");
  // Approximate CJK char width ~14px, ASCII ~8px
  let charPx = 0;
  for (let i = 0; i < text.length; i++) {
    charPx += text.charCodeAt(i) > 127 ? 14 : 8.2;
  }
  const maxTextW = depth === 0 ? 300 : depth === 1 ? 260 : 250;
  const imgMaxW = IMAGE_SCALE_MAX_WIDTH[imageScale];
  const padX = depth === 0 ? 40 : depth === 1 ? 30 : 24;
  const extraPrefix = node.kind === "task" ? 24 : 0;

  let width = Math.min(maxTextW, Math.max(depth === 0 ? 120 : 72, charPx + padX + extraPrefix));
  if (node.images.length > 0) {
    width = Math.max(width, imgMaxW + 20);
  }

  const lines = Math.max(1, Math.ceil((charPx + extraPrefix) / Math.max(80, width - padX)));
  const lineH = depth === 0 ? 24 : 20;
  const padY = depth === 0 ? 22 : depth === 1 ? 16 : 12;
  const imgBlockH =
    node.images.length > 0 ? node.images.length * Math.round(imgMaxW * 0.62) + 10 : 0;

  return {
    width: Math.round(width),
    height: Math.round(lines * lineH + padY + imgBlockH),
  };
}

export function computeMindMapLayout(
  root: MindMapNode,
  layout: MindMapLayout,
  collapsedIds: Set<string>,
  measuredSizes: Map<string, { width: number; height: number }>,
  imageScale: MindMapImageScale = "md",
  nodeOffsets?: Record<string, { dx: number; dy: number }>
): MindMapLayoutResult {
  const getSize = (n: MindMapNode, depth: number) => {
    const m = measuredSizes.get(n.id);
    if (m && m.width > 10 && m.height > 10) return m;
    return estimateNodeSize(n, depth, imageScale);
  };

  const nodes: LayoutNode[] = [];
  const edges: LayoutEdge[] = [];

  const H_GAP_ROOT = 68;
  const H_GAP = 52;
  const V_GAP_L1 = 22;
  const V_GAP = 12;

  const rootSize = getSize(root, 0);
  const rootCollapsed = collapsedIds.has(root.id);
  const rootHiddenCount = rootCollapsed ? countDescendants(root) : 0;

  if (layout === "down") {
    const LEVEL_V_GAP = 54;
    const SIBLING_H_GAP = 20;

    const subtreeW = new Map<string, number>();
    const measureDown = (n: MindMapNode, depth: number): number => {
      const sz = getSize(n, depth);
      if (collapsedIds.has(n.id) || n.children.length === 0) {
        subtreeW.set(n.id, sz.width);
        return sz.width;
      }
      let sum = 0;
      n.children.forEach((c, idx) => {
        if (idx > 0) sum += SIBLING_H_GAP;
        sum += measureDown(c, depth + 1);
      });
      const w = Math.max(sz.width, sum);
      subtreeW.set(n.id, w);
      return w;
    };

    measureDown(root, 0);

    const placeDown = (
      n: MindMapNode,
      parentId: string | null,
      centerX: number,
      topY: number,
      depth: number,
      branchIndex: number
    ): LayoutNode => {
      const sz = getSize(n, depth);
      const isCollapsed = collapsedIds.has(n.id);
      const ln: LayoutNode = {
        id: n.id,
        node: n,
        parentId,
        x: Math.round(centerX - sz.width / 2),
        y: Math.round(topY),
        width: sz.width,
        height: sz.height,
        depth,
        side: depth === 0 ? "center" : "down",
        branchIndex,
        collapsed: isCollapsed,
        hiddenCount: isCollapsed ? countDescendants(n) : 0,
      };
      nodes.push(ln);

      if (!isCollapsed && n.children.length > 0) {
        let childrenTotalW = 0;
        n.children.forEach((c, idx) => {
          if (idx > 0) childrenTotalW += SIBLING_H_GAP;
          childrenTotalW += subtreeW.get(c.id) ?? 100;
        });

        let cursorX = centerX - childrenTotalW / 2;
        const childTopY = topY + sz.height + LEVEL_V_GAP;

        n.children.forEach((c, idx) => {
          const cw = subtreeW.get(c.id) ?? 100;
          const childBranchIdx = depth === 0 ? idx : branchIndex;
          const childLayout = placeDown(
            c,
            n.id,
            cursorX + cw / 2,
            childTopY,
            depth + 1,
            childBranchIdx
          );
          const x1 = ln.x + ln.width / 2;
          const y1 = ln.y + ln.height;
          const x2 = childLayout.x + childLayout.width / 2;
          const y2 = childLayout.y;
          const cy = y1 + (y2 - y1) * 0.52;
          edges.push({
            id: `${n.id}->${c.id}`,
            fromId: n.id,
            toId: c.id,
            path: `M ${x1} ${y1} C ${x1} ${cy}, ${x2} ${cy}, ${x2} ${y2}`,
            branchIndex: childBranchIdx,
            depth: depth + 1,
          });
          cursorX += cw + SIBLING_H_GAP;
        });
      }

      return ln;
    };

    placeDown(root, null, 0, 0, 0, 0);
  } else {
    // Horizontal layouts: "right" or "both"
    const subtreeH = new Map<string, number>();

    const measureH = (n: MindMapNode, depth: number): number => {
      const sz = getSize(n, depth);
      if (collapsedIds.has(n.id) || n.children.length === 0) {
        subtreeH.set(n.id, sz.height);
        return sz.height;
      }
      const gap = depth === 0 ? V_GAP_L1 : V_GAP;
      let sum = 0;
      n.children.forEach((c, idx) => {
        if (idx > 0) sum += gap;
        sum += measureH(c, depth + 1);
      });
      const h = Math.max(sz.height, sum);
      subtreeH.set(n.id, h);
      return h;
    };

    measureH(root, 0);

    const rootLayout: LayoutNode = {
      id: root.id,
      node: root,
      parentId: null,
      x: Math.round(-rootSize.width / 2),
      y: Math.round(-rootSize.height / 2),
      width: rootSize.width,
      height: rootSize.height,
      depth: 0,
      side: "center",
      branchIndex: 0,
      collapsed: rootCollapsed,
      hiddenCount: rootHiddenCount,
    };
    nodes.push(rootLayout);

    const placeHorizontalBranch = (
      n: MindMapNode,
      parentLayout: LayoutNode,
      centerY: number,
      depth: number,
      side: "right" | "left",
      branchIndex: number
    ) => {
      const sz = getSize(n, depth);
      const gapX = depth === 1 ? H_GAP_ROOT : H_GAP;
      const x =
        side === "right"
          ? parentLayout.x + parentLayout.width + gapX
          : parentLayout.x - gapX - sz.width;
      const y = Math.round(centerY - sz.height / 2);
      const isCollapsed = collapsedIds.has(n.id);

      const ln: LayoutNode = {
        id: n.id,
        node: n,
        parentId: parentLayout.id,
        x: Math.round(x),
        y,
        width: sz.width,
        height: sz.height,
        depth,
        side,
        branchIndex,
        collapsed: isCollapsed,
        hiddenCount: isCollapsed ? countDescendants(n) : 0,
      };
      nodes.push(ln);

      // Edge from parent to this node
      const x1 =
        side === "right"
          ? parentLayout.x + parentLayout.width
          : parentLayout.x;
      const y1 = parentLayout.y + parentLayout.height / 2;
      const x2 = side === "right" ? ln.x : ln.x + ln.width;
      const y2 = ln.y + ln.height / 2;
      const dx = Math.abs(x2 - x1);
      const cx1 = side === "right" ? x1 + dx * 0.45 : x1 - dx * 0.45;
      const cx2 = side === "right" ? x2 - dx * 0.45 : x2 + dx * 0.45;
      edges.push({
        id: `${parentLayout.id}->${ln.id}`,
        fromId: parentLayout.id,
        toId: ln.id,
        path: `M ${x1} ${y1} C ${cx1} ${y1}, ${cx2} ${y2}, ${x2} ${y2}`,
        branchIndex,
        depth,
      });

      if (!isCollapsed && n.children.length > 0) {
        let childrenTotalH = 0;
        n.children.forEach((c, idx) => {
          if (idx > 0) childrenTotalH += V_GAP;
          childrenTotalH += subtreeH.get(c.id) ?? 32;
        });

        let cursorY = centerY - childrenTotalH / 2;
        n.children.forEach((c) => {
          const ch = subtreeH.get(c.id) ?? 32;
          placeHorizontalBranch(
            c,
            ln,
            cursorY + ch / 2,
            depth + 1,
            side,
            branchIndex
          );
          cursorY += ch + V_GAP;
        });
      }
    };

    if (!rootCollapsed && root.children.length > 0) {
      const rightChildren: { node: MindMapNode; branchIdx: number }[] = [];
      const leftChildren: { node: MindMapNode; branchIdx: number }[] = [];

      if (layout === "both" && root.children.length > 1) {
        const splitAt = Math.ceil(root.children.length / 2);
        root.children.forEach((c, idx) => {
          if (idx < splitAt) rightChildren.push({ node: c, branchIdx: idx });
          else leftChildren.push({ node: c, branchIdx: idx });
        });
      } else {
        root.children.forEach((c, idx) => {
          rightChildren.push({ node: c, branchIdx: idx });
        });
      }

      const placeSideList = (
        list: { node: MindMapNode; branchIdx: number }[],
        side: "right" | "left"
      ) => {
        if (list.length === 0) return;
        let totalH = 0;
        list.forEach((item, idx) => {
          if (idx > 0) totalH += V_GAP_L1;
          totalH += subtreeH.get(item.node.id) ?? 40;
        });
        const rootCenterY = rootLayout.y + rootLayout.height / 2;
        let cursorY = rootCenterY - totalH / 2;
        for (const item of list) {
          const ch = subtreeH.get(item.node.id) ?? 40;
          placeHorizontalBranch(
            item.node,
            rootLayout,
            cursorY + ch / 2,
            1,
            side,
            item.branchIdx
          );
          cursorY += ch + V_GAP_L1;
        }
      };

      placeSideList(rightChildren, "right");
      placeSideList(leftChildren, "left");
    }
  }

  // Apply cumulative free-position node offsets (a node's offset moves its entire subtree!)
  if (nodeOffsets && Object.keys(nodeOffsets).length > 0) {
    const nodeById = new Map<string, LayoutNode>();
    for (const ln of nodes) nodeById.set(ln.id, ln);

    const cumulativeOffset = new Map<string, { dx: number; dy: number }>();
    for (const ln of nodes) {
      const parentOff = ln.parentId
        ? cumulativeOffset.get(ln.parentId) ?? { dx: 0, dy: 0 }
        : { dx: 0, dy: 0 };
      const ownOff = nodeOffsets[ln.id];
      const eff = ownOff
        ? {
            dx: Math.round(parentOff.dx + ownOff.dx),
            dy: Math.round(parentOff.dy + ownOff.dy),
          }
        : parentOff;
      cumulativeOffset.set(ln.id, eff);
      if (eff.dx !== 0 || eff.dy !== 0) {
        ln.x += eff.dx;
        ln.y += eff.dy;
      }
    }

    // Recompute parent->child Bezier edges using shifted node coordinates
    for (const edge of edges) {
      const p = nodeById.get(edge.fromId);
      const c = nodeById.get(edge.toId);
      if (!p || !c) continue;
      if (layout === "down") {
        const x1 = p.x + p.width / 2;
        const y1 = p.y + p.height;
        const x2 = c.x + c.width / 2;
        const y2 = c.y;
        const cy = y1 + (y2 - y1) * 0.52;
        edge.path = `M ${x1} ${y1} C ${x1} ${cy}, ${x2} ${cy}, ${x2} ${y2}`;
      } else {
        const childOnLeft =
          c.x + c.width / 2 < p.x + p.width / 2;
        const x1 = childOnLeft ? p.x : p.x + p.width;
        const y1 = p.y + p.height / 2;
        const x2 = childOnLeft ? c.x + c.width : c.x;
        const y2 = c.y + c.height / 2;
        const dx = Math.max(40, Math.abs(x2 - x1));
        const cx1 = childOnLeft ? x1 - dx * 0.45 : x1 + dx * 0.45;
        const cx2 = childOnLeft ? x2 + dx * 0.45 : x2 - dx * 0.45;
        edge.path = `M ${x1} ${y1} C ${cx1} ${y1}, ${cx2} ${y2}, ${x2} ${y2}`;
      }
    }
  }

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const n of nodes) {
    minX = Math.min(minX, n.x);
    minY = Math.min(minY, n.y);
    maxX = Math.max(maxX, n.x + n.width);
    maxY = Math.max(maxY, n.y + n.height);
  }
  if (!Number.isFinite(minX)) {
    minX = -100;
    minY = -50;
    maxX = 100;
    maxY = 50;
  }

  return {
    nodes,
    edges,
    bounds: { minX, minY, maxX, maxY },
  };
}

/* -------------------------------------------------------------------------- */
/* Clean Standalone SVG Export (with optional embedded images)                */
/* -------------------------------------------------------------------------- */

function escapeXml(str: string): string {
  return str
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function stripInlineMdForExport(text: string): string {
  return text
    .replace(/\*\*\*([^*]+)\*\*\*/g, "$1")
    .replace(/\*\*([^*]+)\*\*\*/g, "$1")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/\*([^*]+)\*/g, "$1")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/==([^=]+)==/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
}

function wrapTextLines(text: string, maxPx: number, fontSize: number): string[] {
  if (!text) return [""];
  const lines: string[] = [];
  let cur = "";
  let curW = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    const cw = ch.charCodeAt(0) > 127 ? fontSize : fontSize * 0.58;
    if (cur && curW + cw > maxPx) {
      lines.push(cur);
      cur = ch;
      curW = cw;
    } else {
      cur += ch;
      curW += cw;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

export const ALL_8_ANCHORS: MindMapAnchor[] = [
  "nw",
  "n",
  "ne",
  "e",
  "se",
  "s",
  "sw",
  "w",
];

export interface BoxRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

const ANCHOR_FACTORS: Record<
  MindMapAnchor,
  { fx: number; fy: number; nx: number; ny: number }
> = {
  nw: { fx: 0, fy: 0, nx: -0.707, ny: -0.707 },
  n: { fx: 0.5, fy: 0, nx: 0, ny: -1 },
  ne: { fx: 1, fy: 0, nx: 0.707, ny: -0.707 },
  e: { fx: 1, fy: 0.5, nx: 1, ny: 0 },
  se: { fx: 1, fy: 1, nx: 0.707, ny: 0.707 },
  s: { fx: 0.5, fy: 1, nx: 0, ny: 1 },
  sw: { fx: 0, fy: 1, nx: -0.707, ny: 0.707 },
  w: { fx: 0, fy: 0.5, nx: -1, ny: 0 },
};

export function getAnchorPoint(
  rect: BoxRect,
  anchor: MindMapAnchor
): { x: number; y: number; nx: number; ny: number } {
  const f = ANCHOR_FACTORS[anchor];
  return {
    x: rect.x + rect.width * f.fx,
    y: rect.y + rect.height * f.fy,
    nx: f.nx,
    ny: f.ny,
  };
}

export function findNearestAnchorOnRect(
  rect: BoxRect,
  worldX: number,
  worldY: number
): { anchor: MindMapAnchor; x: number; y: number; dist: number } {
  let bestAnchor: MindMapAnchor = "e";
  let bestX = rect.x + rect.width;
  let bestY = rect.y + rect.height / 2;
  let bestDist = Infinity;
  for (const a of ALL_8_ANCHORS) {
    const pt = getAnchorPoint(rect, a);
    const d = Math.hypot(pt.x - worldX, pt.y - worldY);
    if (d < bestDist) {
      bestDist = d;
      bestAnchor = a;
      bestX = pt.x;
      bestY = pt.y;
    }
  }
  return { anchor: bestAnchor, x: bestX, y: bestY, dist: bestDist };
}

export function computeConnectionBezier(
  from: { x: number; y: number; nx: number; ny: number },
  to: { x: number; y: number; nx: number; ny: number },
  custom?: {
    c1Offset?: { x: number; y: number };
    c2Offset?: { x: number; y: number };
  }
): {
  path: string;
  midX: number;
  midY: number;
  c1x: number;
  c1y: number;
  c2x: number;
  c2y: number;
} {
  const dist = Math.hypot(to.x - from.x, to.y - from.y);
  const ctrl = Math.max(36, Math.min(180, dist * 0.38));
  const c1x = custom?.c1Offset
    ? from.x + custom.c1Offset.x
    : from.x + from.nx * ctrl;
  const c1y = custom?.c1Offset
    ? from.y + custom.c1Offset.y
    : from.y + from.ny * ctrl;
  const c2x = custom?.c2Offset
    ? to.x + custom.c2Offset.x
    : to.x + to.nx * ctrl;
  const c2y = custom?.c2Offset
    ? to.y + custom.c2Offset.y
    : to.y + to.ny * ctrl;
  const path = `M ${from.x.toFixed(1)} ${from.y.toFixed(1)} C ${c1x.toFixed(
    1
  )} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${to.x.toFixed(
    1
  )} ${to.y.toFixed(1)}`;
  const midX = 0.125 * (from.x + 3 * c1x + 3 * c2x + to.x);
  const midY = 0.125 * (from.y + 3 * c1y + 3 * c2y + to.y);
  return { path, midX, midY, c1x, c1y, c2x, c2y };
}

export function getCanvasImageHeight(img: MindMapCanvasImage): number {
  const ratio =
    img.aspectRatio && Number.isFinite(img.aspectRatio) && img.aspectRatio > 0.05
      ? img.aspectRatio
      : 1.5;
  return Math.max(32, Math.round(img.width / ratio));
}

export interface ExportSvgOptions {
  layoutResult: MindMapLayoutResult;
  canvasImages?: MindMapCanvasImage[];
  connections?: MindMapConnection[];
  style: "mubu" | "card" | "minimal";
  themeColors: {
    bg: string;
    card: string;
    fg: string;
    muted: string;
    border: string;
    primary: string;
    primaryFg: string;
  };
  resolvedImages: Map<string, { dataUrl: string; width: number; height: number }>;
  imageScale: MindMapImageScale;
}

export function buildMindMapExportSvg(opts: ExportSvgOptions): {
  svg: string;
  width: number;
  height: number;
} {
  const {
    layoutResult,
    canvasImages = [],
    connections = [],
    style,
    themeColors,
    resolvedImages,
    imageScale,
  } = opts;
  const pad = 48;
  let { minX, minY, maxX, maxY } = layoutResult.bounds;

  for (const ci of canvasImages) {
    const info = resolvedImages.get(ci.src);
    const ratio =
      ci.aspectRatio && ci.aspectRatio > 0.05
        ? ci.aspectRatio
        : info && info.height > 0
        ? info.width / info.height
        : 1.5;
    const h = Math.max(32, Math.round(ci.width / ratio));
    minX = Math.min(minX, ci.x);
    minY = Math.min(minY, ci.y);
    maxX = Math.max(maxX, ci.x + ci.width);
    maxY = Math.max(maxY, ci.y + h);
  }

  const width = Math.max(320, Math.round(maxX - minX + pad * 2));
  const height = Math.max(200, Math.round(maxY - minY + pad * 2));
  const ox = -minX + pad;
  const oy = -minY + pad;

  const imgMaxW = IMAGE_SCALE_MAX_WIDTH[imageScale];
  const parts: string[] = [];
  parts.push(
    `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">`
  );
  parts.push(
    `<rect width="100%" height="100%" fill="${escapeXml(themeColors.bg)}" />`
  );
  parts.push(`<g transform="translate(${ox}, ${oy})">`);

  // Edges
  for (const edge of layoutResult.edges) {
    const pal =
      MINDMAP_BRANCH_PALETTES[edge.branchIndex % MINDMAP_BRANCH_PALETTES.length];
    const stroke = style === "minimal" ? themeColors.border : pal.stroke;
    const strokeWidth = edge.depth === 1 ? 2.2 : 1.6;
    parts.push(
      `<path d="${edge.path}" fill="none" stroke="${escapeXml(
        stroke
      )}" stroke-width="${strokeWidth}" stroke-linecap="round" opacity="${
        style === "minimal" ? "0.95" : "0.78"
      }" />`
    );
  }

  // Nodes
  for (const ln of layoutResult.nodes) {
    const pal =
      MINDMAP_BRANCH_PALETTES[ln.branchIndex % MINDMAP_BRANCH_PALETTES.length];
    const isRoot = ln.depth === 0;
    const isL1 = ln.depth === 1;
    const rx = isRoot ? 12 : isL1 ? 9 : 7;

    let fill = themeColors.card;
    let stroke = themeColors.border;
    let strokeW = 1;
    let textColor = themeColors.fg;

    if (isRoot) {
      fill = themeColors.primary;
      stroke = themeColors.primary;
      textColor = themeColors.primaryFg;
    } else if (isL1 && style !== "minimal") {
      fill = themeColors.card;
      stroke = pal.stroke;
      strokeW = 1.5;
    } else if (style === "mubu" && !isL1) {
      fill = themeColors.bg;
      stroke = "none";
      strokeW = 0;
    }

    parts.push(
      `<rect x="${ln.x}" y="${ln.y}" width="${ln.width}" height="${ln.height}" rx="${rx}" fill="${escapeXml(
        fill
      )}" stroke="${escapeXml(stroke)}" stroke-width="${strokeW}" />`
    );

    if (style === "mubu" && ln.depth >= 2) {
      parts.push(
        `<line x1="${ln.x + 6}" y1="${ln.y + ln.height - 1}" x2="${
          ln.x + ln.width - 6
        }" y2="${ln.y + ln.height - 1}" stroke="${escapeXml(
          pal.stroke
        )}" stroke-width="1.5" opacity="0.55" />`
      );
    }

    const fontSize = isRoot ? 15 : isL1 ? 13.5 : 12.5;
    const fontWeight = isRoot ? 600 : isL1 ? 500 : 400;
    const padX = isRoot ? 16 : 12;
    const rawLabel =
      stripInlineMdForExport(ln.node.text) ||
      (isRoot ? "未命名笔记" : ln.node.images.length > 0 ? "" : "分支主题");
    const prefix =
      ln.node.kind === "task" ? (ln.node.checked ? "☑ " : "☐ ") : "";
    const textLines = rawLabel
      ? wrapTextLines(`${prefix}${rawLabel}`, Math.max(60, ln.width - padX * 2), fontSize)
      : [];

    let curY = ln.y + (isRoot ? 13 : 9);
    if (textLines.length > 0) {
      for (const line of textLines) {
        curY += fontSize + 2;
        parts.push(
          `<text x="${ln.x + padX}" y="${curY}" fill="${escapeXml(
            textColor
          )}" font-family="Inter, PingFang SC, Microsoft YaHei, sans-serif" font-size="${fontSize}" font-weight="${fontWeight}">${escapeXml(
            line
          )}</text>`
        );
        curY += 3;
      }
    }

    // Embedded node images
    for (const img of ln.node.images) {
      const info = resolvedImages.get(img.src);
      if (info && info.dataUrl) {
        const w = Math.min(imgMaxW, Math.max(48, ln.width - padX * 2));
        const ratio =
          info.width > 0 && info.height > 0 ? info.height / info.width : 0.62;
        const h = Math.min(220, Math.round(w * ratio));
        curY += 6;
        parts.push(
          `<image href="${escapeXml(info.dataUrl)}" x="${
            ln.x + padX
          }" y="${curY}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet" />`
        );
        curY += h;
      }
    }
  }

  // Free-positioned canvas images (rendered in zIndex order)
  const sortedCanvasImages = [...canvasImages].sort(
    (a, b) => (a.zIndex ?? 0) - (b.zIndex ?? 0)
  );
  const imgRectMap = new Map<string, BoxRect>();
  for (let idx = 0; idx < sortedCanvasImages.length; idx++) {
    const ci = sortedCanvasImages[idx];
    const info = resolvedImages.get(ci.src);
    if (!info || !info.dataUrl) continue;
    const ratio =
      ci.aspectRatio && ci.aspectRatio > 0.05
        ? ci.aspectRatio
        : info.height > 0
        ? info.width / info.height
        : 1.5;
    const w = Math.round(ci.width);
    const h = Math.max(32, Math.round(w / ratio));
    imgRectMap.set(ci.id, { x: ci.x, y: ci.y, width: w, height: h });
    const clipId = `mm-ci-clip-${idx}`;
    parts.push(
      `<defs><clipPath id="${clipId}"><rect x="${ci.x}" y="${ci.y}" width="${w}" height="${h}" rx="8" /></clipPath></defs>`
    );
    parts.push(
      `<image href="${escapeXml(
        info.dataUrl
      )}" x="${ci.x}" y="${ci.y}" width="${w}" height="${h}" preserveAspectRatio="xMidYMid meet" clip-path="url(#${clipId})" />`
    );
    parts.push(
      `<rect x="${ci.x}" y="${ci.y}" width="${w}" height="${h}" rx="8" fill="none" stroke="${escapeXml(
        themeColors.border
      )}" stroke-width="1" />`
    );
  }

  // Custom 8-anchor connections
  if (connections.length > 0) {
    const nodeRectMap = new Map<string, BoxRect>();
    for (const ln of layoutResult.nodes) {
      nodeRectMap.set(ln.id, {
        x: ln.x,
        y: ln.y,
        width: ln.width,
        height: ln.height,
      });
    }
    connections.forEach((conn, idx) => {
      const r1 =
        conn.fromKind === "node"
          ? nodeRectMap.get(conn.fromId)
          : imgRectMap.get(conn.fromId);
      const r2 =
        conn.toKind === "node"
          ? nodeRectMap.get(conn.toId)
          : imgRectMap.get(conn.toId);
      if (!r1 || !r2) return;
      const p1 = getAnchorPoint(r1, conn.fromAnchor);
      const p2 = getAnchorPoint(r2, conn.toAnchor);
      const { path, midX, midY } = computeConnectionBezier(p1, p2, {
        c1Offset: conn.c1Offset,
        c2Offset: conn.c2Offset,
      });
      const stroke = conn.color || themeColors.primary;
      const markerEndId = `mm-exp-arr-end-${idx}`;
      const markerStartId = `mm-exp-arr-start-${idx}`;
      parts.push(
        `<defs>` +
          `<marker id="${markerEndId}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="${escapeXml(
            stroke
          )}" /></marker>` +
          `<marker id="${markerStartId}" viewBox="0 0 10 10" refX="8.5" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse"><path d="M 1 1.5 L 9 5 L 1 8.5 z" fill="${escapeXml(
            stroke
          )}" /></marker>` +
          `</defs>`
      );
      const dashAttr = conn.dashed ? ` stroke-dasharray="6 4"` : "";
      const endAttr =
        conn.arrowEnd !== false ? ` marker-end="url(#${markerEndId})"` : "";
      const startAttr = conn.arrowStart
        ? ` marker-start="url(#${markerStartId})"`
        : "";
      parts.push(
        `<path d="${path}" fill="none" stroke="${escapeXml(
          stroke
        )}" stroke-width="2" stroke-linecap="round"${dashAttr}${endAttr}${startAttr} />`
      );
      if (conn.label && conn.label.trim()) {
        const lbl = conn.label.trim();
        const estW = Math.max(36, lbl.length * 11 + 14);
        parts.push(
          `<rect x="${midX - estW / 2}" y="${
            midY - 11
          }" width="${estW}" height="22" rx="6" fill="${escapeXml(
            themeColors.card
          )}" stroke="${escapeXml(stroke)}" stroke-width="1" />`
        );
        parts.push(
          `<text x="${midX}" y="${
            midY + 4
          }" text-anchor="middle" fill="${escapeXml(
            themeColors.fg
          )}" font-family="Inter, PingFang SC, Microsoft YaHei, sans-serif" font-size="11.5">${escapeXml(
            lbl
          )}</text>`
        );
      }
    });
  }

  parts.push("</g></svg>");
  return { svg: parts.join(""), width, height };
}
