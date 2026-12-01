import type { JSONContent } from "@tiptap/core";
import katex from "katex";
import { formatDate } from "../lib/format";

export type ArticleSummary = {
  id: string;
  title: string;
  description: string;
  language: "en" | "ko";
  tags: string[];
  publishedAt: string;
  updatedAt: string;
  readingMinutes: number;
};

type Publication = ArticleSummary & { toc: "auto" | "show" | "hide"; body: JSONContent };
const blocks = new Map([
  ["paragraph", "p"], ["bulletList", "ul"], ["orderedList", "ol"], ["listItem", "li"],
  ["blockquote", "blockquote"], ["tableRow", "tr"], ["tableHeader", "th"], ["tableCell", "td"],
  ["hardBreak", "br"], ["horizontalRule", "hr"],
]);
const marks = new Map([["bold", "strong"], ["italic", "em"], ["strike", "s"], ["code", "code"]]);
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

function articleUrl(value: unknown, image = false) {
  if (typeof value !== "string" || /[\u0000-\u0020\\]/.test(value)) return;
  if (!image && value.startsWith("#")) return value;
  if (/^\/(?!\/)/.test(value)) return value;
  try {
    const url = new URL(value);
    if (!url.username && !url.password && (url.protocol === "https:" || (!image && url.protocol === "http:"))) return url.href;
  } catch { /* Unsupported or malformed address. */ }
}

function renderBody(article: Publication) {
  // Build DOM elements from the editor's schema. Article data never becomes raw HTML.
  const headings: HTMLHeadingElement[] = [];
  const notes = new Map<string, { number: number; text: string }>();
  let nodesRendered = 0;

  function render(node: JSONContent, depth = 0): Node {
    const empty = () => document.createDocumentFragment();
    if (!node || typeof node !== "object" || depth > 60 || ++nodesRendered > 15000) return empty();
    if (node.type === "text") {
      let text: Node = document.createTextNode(typeof node.text === "string" ? node.text : "");
      for (const mark of Array.isArray(node.marks) ? node.marks.slice(0, 12) : []) {
        if (mark?.type === "link") {
          const href = articleUrl(mark.attrs?.href);
          if (href) {
            const link = document.createElement("a");
            link.href = href;
            link.rel = "noreferrer";
            link.append(text);
            text = link;
          }
        } else {
          const tag = marks.get(mark?.type);
          if (tag) {
            const element = document.createElement(tag);
            element.append(text);
            text = element;
          }
        }
      }
      return text;
    }
    const children = Array.isArray(node.content) ? node.content : [];
    const addChildren = (parent: ParentNode) => {
      for (const child of children) parent.appendChild(render(child, depth + 1));
    };
    if (node.type === "doc") {
      const fragment = empty();
      addChildren(fragment);
      return fragment;
    }
    if (node.type === "heading") {
      const level = [2, 3, 4].includes(node.attrs?.level) ? node.attrs!.level : 2;
      const heading = document.createElement(`h${level}`) as HTMLHeadingElement;
      addChildren(heading);
      if (heading.textContent?.trim()) {
        heading.id = `section-${headings.length + 1}`;
        headings.push(heading);
      }
      return heading;
    }
    if (node.type === "table") {
      const table = document.createElement("table");
      addChildren(table.createTBody());
      return table;
    }
    if (node.type === "codeBlock") {
      const block = document.createElement("pre");
      const code = document.createElement("code");
      for (const child of children) if (typeof child?.text === "string") code.append(child.text);
      block.append(code);
      return block;
    }
    if (node.type === "articleFigure") {
      const src = articleUrl(node.attrs?.src, true);
      if (!src) return empty();
      const figure = document.createElement("figure");
      const image = document.createElement("img");
      image.alt = typeof node.attrs?.alt === "string" ? node.attrs.alt : "";
      image.loading = "lazy";
      image.decoding = "async";
      image.referrerPolicy = "no-referrer";
      image.src = src;
      figure.append(image);
      if (typeof node.attrs?.caption === "string" && node.attrs.caption) {
        const caption = document.createElement("figcaption");
        caption.textContent = node.attrs.caption;
        figure.append(caption);
      }
      return figure;
    }
    if (node.type === "articleFootnote") {
      const { id, note } = node.attrs ?? {};
      if (typeof id !== "string" || typeof note !== "string") return empty();
      if (!notes.has(id)) notes.set(id, { number: notes.size + 1, text: note });
      const { number } = notes.get(id)!;
      const marker = document.createElement("sup");
      const link = document.createElement("a");
      link.href = `#footnote-${number}`;
      link.textContent = String(number);
      link.setAttribute("aria-label", `Footnote ${number}`);
      marker.append(link);
      return marker;
    }
    if (node.type === "inlineMath" || node.type === "blockMath") {
      const displayMode = node.type === "blockMath";
      const math = document.createElement(displayMode ? "div" : "span");
      const latex = node.attrs?.latex;
      if (typeof latex === "string" && latex.length <= 4000) {
        katex.render(latex, math, { displayMode, trust: false, throwOnError: false, maxExpand: 200 });
      }
      return math;
    }

    const tag = blocks.get(node.type ?? "");
    if (!tag) return empty();
    const element = document.createElement(tag);
    if (element instanceof HTMLOListElement && Number.isInteger(node.attrs?.start)) element.start = node.attrs!.start;
    if (element instanceof HTMLTableCellElement) {
      for (const attr of ["colspan", "rowspan"]) {
        const size = node.attrs?.[attr];
        if (Number.isInteger(size) && size > 1 && size <= 100) element.setAttribute(attr, String(size));
      }
    }
    addChildren(element);
    return element;
  }

  const content = document.createDocumentFragment();
  content.append(render(article.body));
  if (notes.size) {
    const section = document.createElement("section");
    section.className = "footnotes";
    const label = document.createElement("h2");
    label.textContent = article.language === "ko" ? "각주" : "Footnotes";
    const list = document.createElement("ol");
    for (const { number, text } of notes.values()) {
      const item = document.createElement("li");
      item.id = `footnote-${number}`;
      item.textContent = text;
      list.append(item);
    }
    section.append(label, list);
    content.append(section);
  }
  return { content, headings };
}

const reader = document.querySelector<HTMLElement>(".article-page[data-reader-feed]");
if (reader) void loadArticle(reader);

async function loadArticle(reader: HTMLElement) {
  const status = reader.querySelector<HTMLElement>("[data-reader-status]")!;
  const id = new URLSearchParams(location.search).get("id");
  if (!id || !uuid.test(id)) {
    status.textContent = "This article could not be found.";
    return;
  }
  try {
    const api = new URL(reader.dataset.readerFeed!, location.origin);
    api.searchParams.set("id", id);
    const response = await fetch(api, { credentials: "omit", signal: AbortSignal.timeout(10000) });
    if (response.status === 404) {
      status.textContent = "This article could not be found.";
      return;
    }
    if (!response.ok) throw new Error();
    const { article } = await response.json() as { article: Publication };
    const { content, headings } = renderBody(article);
    const description = reader.querySelector<HTMLElement>(".dek")!;
    const metadata = reader.querySelector<HTMLElement>("[data-reader-meta]")!;
    const published = formatDate(new Date(article.publishedAt));
    const updated = article.updatedAt !== article.publishedAt ? `Updated ${formatDate(new Date(article.updatedAt))}` : "";
    const metadataItems = [published, `${article.readingMinutes} min read`, ...article.tags, updated].filter(Boolean);
    reader.lang = article.language;
    document.title = `${article.title} — Hojin Han`;
    const canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    if (canonical) canonical.href = location.origin + location.pathname + "?id=" + id;
    reader.querySelector("h1")!.textContent = article.title;
    description.textContent = article.description;
    description.hidden = false;
    metadata.textContent = metadataItems.join(" · ");
    metadata.hidden = false;
    reader.querySelector(".prose")!.replaceChildren(content);
    reader.querySelector<HTMLElement>(".article-back")!.hidden = false;

    if (article.toc !== "hide" && headings.length >= (article.toc === "show" ? 1 : 3)) {
      const toc = reader.querySelector<HTMLElement>(".toc")!;
      const template = toc.querySelector<HTMLTemplateElement>("template")!;
      for (const list of toc.querySelectorAll("ol")) {
        for (const heading of headings) {
          const item = template.content.firstElementChild!.cloneNode(true) as HTMLLIElement;
          if (heading.tagName !== "H2") item.classList.add("nested");
          const link = item.querySelector("a")!;
          link.href = "#" + heading.id;
          link.textContent = heading.textContent;
          list.append(item);
        }
      }
      toc.hidden = false;
      reader.classList.add("has-toc");
    }
    status.hidden = true;
    const hash = location.hash.slice(1);
    if (hash) document.getElementById(hash)?.scrollIntoView();
  } catch {
    status.textContent = "This article could not be loaded. Please refresh to try again.";
  }
}
