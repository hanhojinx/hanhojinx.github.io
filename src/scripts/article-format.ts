import { Node, type Editor } from "@tiptap/core";
import type { DOMOutputSpec } from "@tiptap/pm/model";
import { TableKit } from "@tiptap/extension-table";
import { Mathematics } from "@tiptap/extension-mathematics";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "@tiptap/markdown";

const footnoteId = /^fn-[a-f0-9]{16}$/;
const escapeHtml = (value: string) => value.replace(/[&<>"']/g, character => (
  { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[character]!
));

export function isImageAddress(value: string) {
  if (/^\/(?!\/)/.test(value)) return !/\s|\\/.test(value);
  try { return new URL(value).protocol === "https:"; }
  catch { return false; }
}

function source(value: string) {
  const safe = isImageAddress(value) ? value : "";
  return safe.startsWith("/") && import.meta.env.PUBLIC_ARTICLE_STUDIO_CLOUD === "1"
    ? "https://hanhojinx.github.io" + safe : safe;
}

const Footnote = Node.create({
  name: "articleFootnote",
  inline: true,
  group: "inline",
  atom: true,
  addAttributes: () => ({
    id: { default: "", rendered: false },
    note: { default: "", rendered: false },
  }),
  renderHTML: ({ node }) => ["sup", { class: "editor-footnote", "data-note-id": node.attrs.id, title: String(node.attrs.note), "aria-label": "각주: " + node.attrs.note }, "※"],
  renderMarkdown: node => footnoteId.test(node.attrs?.id ?? "") ? "[^" + node.attrs?.id + "]" : "",
});

const Figure = Node.create({
  name: "articleFigure",
  group: "block",
  atom: true,
  draggable: true,
  addAttributes: () => ({
    src: { default: "", rendered: false },
    alt: { default: "", rendered: false },
    caption: { default: "", rendered: false },
  }),
  renderHTML: ({ node }) => {
    const image: DOMOutputSpec =
      ["img", { src: source(String(node.attrs.src)), alt: String(node.attrs.alt), loading: "lazy", referrerpolicy: "no-referrer" }];
    return node.attrs.caption
      ? ["figure", image, ["figcaption", String(node.attrs.caption)]]
      : ["figure", image];
  },
  renderMarkdown: node => {
    const { src = "", alt = "", caption = "" } = node.attrs ?? {};
    if (!isImageAddress(src)) return "";
    return '<figure>\n  <img src="' + escapeHtml(src) + '" alt="' + escapeHtml(alt) + '" loading="lazy" decoding="async" />'
      + (caption ? "\n  <figcaption>" + escapeHtml(caption) + "</figcaption>" : "") + "\n</figure>";
  },
});

export function articleExtensions() {
  return [
    StarterKit.configure({ heading: { levels: [2, 3, 4] }, underline: false, link: { openOnClick: false } }),
    TableKit.configure({ table: { resizable: false } }),
    Mathematics.configure({ katexOptions: { throwOnError: false, trust: false } }),
    Footnote, Figure, Markdown,
  ];
}

export function collectAnnotations(editor: Editor) {
  const headings: { level: number; text: string }[] = [];
  const footnotes = new Map<string, string>();
  editor.state.doc.descendants(node => {
    if (node.type.name === "heading" && node.textContent.trim()) {
      headings.push({ level: node.attrs.level, text: node.textContent });
    }
    if (node.type.name === "articleFootnote" && footnoteId.test(node.attrs.id) && typeof node.attrs.note === "string") {
      footnotes.set(node.attrs.id, node.attrs.note);
    }
  });
  return { headings, footnotes };
}

export function articleMarkdown(editor: Editor) {
  const { footnotes } = collectAnnotations(editor);
  const definitions = [...footnotes].map(([id, note]) => {
    const plain = escapeHtml(note.trim()).replace(/[\\`*_[\]()!~]/g, "\\$&").replace(/\r?\n/g, "\n    ");
    return "[^" + id + "]: " + plain;
  });
  return [editor.getMarkdown().trim(), ...definitions].join("\n\n");
}
