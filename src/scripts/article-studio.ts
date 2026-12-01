import { Editor, type JSONContent } from "@tiptap/core";
import { EditorState, NodeSelection } from "@tiptap/pm/state";
import { articleExtensions, articleMarkdown, collectAnnotations, isImageAddress } from "./article-format";

type Draft = {
  id: string;
  title: string;
  description: string;
  tags: string;
  language: string;
  toc?: string;
  body: JSONContent;
  savedAt: string;
  publishedPath?: string;
  publishedRevision?: number;
  revision?: number;
};

const prefix = "hojin-article-studio:v1:";
const activeKey = prefix + "active";
const idPattern = /^[0-9a-f-]{36}$/;
const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const form = byId<HTMLFormElement>("article-form");
const draftEndpoint = form.dataset.draftEndpoint;
const publishEndpoint = form.dataset.publishEndpoint!;
const publishedReader = form.dataset.publishedReader;
const title = byId<HTMLInputElement>("article-title");
const description = byId<HTMLTextAreaElement>("article-summary");
const tags = byId<HTMLInputElement>("article-tags");
const language = byId<HTMLSelectElement>("article-language");
const toc = byId<HTMLSelectElement>("article-toc");
const list = byId<HTMLUListElement>("draft-list");
const draftMenu = byId<HTMLDetailsElement>("draft-menu");
const draftTrigger = draftMenu.querySelector("summary")!;
const draftCount = byId("draft-count");
const draftEmpty = byId("draft-empty");
const saveStatus = byId("save-status");
const publishStatus = byId("publish-status");
const publishButton = document.querySelector<HTMLButtonElement>("#publish-article");
const headingLevel = byId<HTMLSelectElement>("heading-level");
const tableTools = byId("table-tools");
const dialog = byId<HTMLDialogElement>("article-preview");
const insertDialog = byId<HTMLDialogElement>("insert-dialog");
const insertForm = byId<HTMLFormElement>("insert-form");
let applyInsert: ((data: FormData) => void) | undefined;
const toolbar = Array.from(document.querySelectorAll<HTMLButtonElement>("[data-format]"));
const drafts = new Map<string, Draft>();
let active: Draft | undefined;
let dirty = false;
let publishing = false;
let saveTimer: number | undefined;
let edits = 0;
let cloudSave: Promise<boolean> | undefined;
const fields = [title, description, tags, language, toc];

const editor = new Editor({
  element: byId("body-editor"),
  extensions: articleExtensions(),
  editorProps: { attributes: { role: "textbox", "aria-multiline": "true", "aria-label": "본문" } },
  onTransaction: ({ editor }) => updateToolbar(editor),
  onUpdate: () => scheduleSave(),
});
const previewEditor = new Editor({ element: byId("preview-body"), extensions: articleExtensions(), editable: false });

function updateToolbar(current: Editor) {
  headingLevel.value = String(current.isActive("heading") ? current.getAttributes("heading").level : 0);
  tableTools.hidden = !current.isActive("table");
  for (const button of toolbar) {
    const format = button.dataset.format!;
    if (format !== "undo" && format !== "redo") {
      button.setAttribute("aria-pressed", String(current.isActive(format)));
    }
  }
}

function updatePublishButton() {
  if (!publishButton) return;
  const alreadyPublished = active?.publishedRevision !== undefined;
  const upToDate = alreadyPublished && active?.publishedRevision === active?.revision && !dirty;
  publishButton.disabled = publishing || Boolean(active?.publishedPath) || upToDate || !title.value.trim()
    || !description.value.trim() || editor.isEmpty;
  if (draftEndpoint) publishButton.textContent = alreadyPublished ? "수정 발행" : "공개 발행";
}

function scheduleSave() {
  if (!active) return;
  dirty = true;
  edits++;
  saveStatus.textContent = "저장 중…";
  window.clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => { saveDraft(); }, 450);
  updatePublishButton();
}

function snapshot(): Draft {
  return {
    ...active!, title: title.value, description: description.value, tags: tags.value,
    language: language.value, toc: toc.value, body: editor.getJSON(), savedAt: new Date().toISOString(),
  };
}

function saveLocal(force = false) {
  window.clearTimeout(saveTimer);
  if (!active || (!dirty && !force)) return true;
  const draft = snapshot();
  try {
    localStorage.setItem(prefix + draft.id, JSON.stringify(draft));
    localStorage.setItem(activeKey, draft.id);
  } catch {
    saveStatus.textContent = "임시저장에 실패했습니다. 이 화면을 닫기 전에 본문을 복사해 주세요.";
    return false;
  }
  active = draft;
  drafts.set(draft.id, draft);
  dirty = false;
  saveStatus.textContent = "임시저장 완료";
  updateList();
  return true;
}

async function saveDraft(force = false): Promise<boolean> {
  if (!draftEndpoint) return saveLocal(force);
  window.clearTimeout(saveTimer);
  if (!active) return false;
  if (cloudSave && !await cloudSave) return false;
  if (!dirty && (!force || active.revision)) return true;
  const draft = snapshot();
  const currentEdits = edits;
  saveStatus.textContent = "온라인에 저장 중…";
  const put = (document: Draft) => fetch(draftEndpoint, {
    method: "PUT",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ ...document, revision: document.revision ?? 0 }),
    signal: AbortSignal.timeout(10000),
  });
  cloudSave = (async () => {
    try {
      let response = await put(draft);
      let forked = false;
      if (response.status === 409) {
        const { draft: other } = await response.json();
        if (other) drafts.set(other.id, other);
        // Preserve both versions when two devices edit the same draft.
        response = await put({ ...draft, id: crypto.randomUUID(), revision: 0 });
        forked = true;
      }
      if (response.status === 401) {
        dirty = true;
        saveStatus.textContent = "로그인이 만료됐습니다. 이 화면을 열어둔 채 새 탭에서 다시 로그인한 뒤 임시저장을 눌러 주세요.";
        return false;
      }
      if (!response.ok) throw new Error();
      const { draft: saved } = await response.json() as { draft: Draft };
      active = saved;
      drafts.set(saved.id, saved);
      dirty = currentEdits !== edits;
      saveStatus.textContent = forked ? "다른 기기에서도 수정되어 별도 초안으로 저장했습니다." : "온라인 임시저장 완료";
      if (forked) publishStatus.replaceChildren();
      updatePublishButton();
      updateList();
      return true;
    } catch {
      dirty = true;
      saveStatus.textContent = "온라인 저장에 실패했습니다. 화면을 닫기 전에 임시저장을 다시 눌러 주세요.";
      return false;
    } finally {
      cloudSave = undefined;
    }
  })();
  const saved = await cloudSave;
  return saved && (!dirty || await saveDraft());
}

function updateList() {
  const existing = new Map(Array.from(list.querySelectorAll<HTMLButtonElement>("button[data-id]"))
    .map(button => [button.dataset.id!, button]));
  const entries = [...drafts.values()].filter(draft => !draft.publishedPath)
    .sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  draftCount.textContent = String(entries.length);
  draftTrigger.setAttribute("aria-label", `${draftEndpoint ? "작성한 글" : "임시저장 글"} ${entries.length}개 보기`);
  draftEmpty.hidden = entries.length > 0;
  const visible = new Set(entries.map(draft => draft.id));
  for (const [id, button] of existing) if (!visible.has(id)) button.parentElement?.remove();
  entries.forEach((draft, index) => {
    let button = existing.get(draft.id);
    if (!button) {
      button = document.createElement("button");
      button.type = "button";
      button.dataset.id = draft.id;
      button.addEventListener("click", async () => {
        if (publishing || !await saveDraft()) return;
        openDraft(drafts.get(draft.id));
        draftMenu.open = false;
        title.focus();
      });
      const item = document.createElement("li");
      item.append(button);
    }
    button.textContent = (draft.title.trim() || "제목 없는 글") + (draft.publishedRevision ? " (발행됨)" : "");
    button.setAttribute("aria-current", String(draft.id === active?.id));
    const item = button.parentElement!;
    if (list.children[index] !== item) list.insertBefore(item, list.children[index] ?? null);
  });
}

function openDraft(draft?: Draft) {
  active = draft ?? {
    id: crypto.randomUUID(), title: "", description: "", tags: "", language: "ko",
    body: { type: "doc", content: [{ type: "paragraph" }] }, savedAt: "",
  };
  title.value = active.title;
  description.value = active.description;
  tags.value = active.tags;
  language.value = active.language;
  toc.value = active.toc ?? "auto";
  // Reset the editor state as well, so undo never brings back another draft's content.
  editor.view.updateState(EditorState.create({
    schema: editor.schema,
    doc: editor.schema.nodeFromJSON(active.body),
    plugins: editor.state.plugins,
  }));
  dirty = false;
  if (!draftEndpoint) try {
    if (draft) localStorage.setItem(activeKey, draft.id);
    else localStorage.removeItem(activeKey);
  } catch { /* Saving reports storage failures. */ }
  publishStatus.replaceChildren();
  if (active.publishedPath) showPublished(active.publishedPath);
  else if (active.publishedRevision) showCloudPublication(active.id);
  saveStatus.textContent = active.savedAt ? draftEndpoint ? "온라인 임시저장 완료" : "임시저장 완료" : "";
  updateToolbar(editor);
  updatePublishButton();
  updateList();
}

function showPublished(path: string) {
  const link = document.createElement("a");
  link.href = path;
  link.textContent = "로컬 Articles에서 열기 ↗";
  link.target = "_blank";
  link.rel = "noopener";
  publishStatus.replaceChildren("로컬 발행 완료 · ", link);
}

function showCloudPublication(id: string) {
  const url = new URL(publishedReader!);
  url.searchParams.set("id", id);
  const link = document.createElement("a");
  link.href = url.href;
  link.textContent = "공개 글 열기";
  link.target = "_blank";
  link.rel = "noopener";
  publishStatus.replaceChildren("공개 발행 완료 · ", link);
}

const formatActions: Record<string, () => void> = {
  bold: () => { editor.chain().focus().toggleBold().run(); },
  italic: () => { editor.chain().focus().toggleItalic().run(); },
  strike: () => { editor.chain().focus().toggleStrike().run(); },
  code: () => { editor.chain().focus().toggleCode().run(); },
  bulletList: () => { editor.chain().focus().toggleBulletList().run(); },
  orderedList: () => { editor.chain().focus().toggleOrderedList().run(); },
  blockquote: () => { editor.chain().focus().toggleBlockquote().run(); },
  codeBlock: () => {
    if (editor.isActive("codeBlock")) {
      const entered = window.prompt("코드 언어를 입력하세요. 비워두면 일반 텍스트로 표시됩니다.", editor.getAttributes("codeBlock").language || "");
      if (entered !== null && /^[a-z0-9+#-]*$/i.test(entered.trim())) {
        editor.chain().focus().updateAttributes("codeBlock", { language: entered.trim() || null }).run();
      }
    } else editor.chain().focus().toggleCodeBlock().run();
  },
  undo: () => { editor.chain().focus().undo().run(); },
  redo: () => { editor.chain().focus().redo().run(); },
  link: () => {
    const url = window.prompt("링크 주소를 입력하세요. 주소를 비우면 링크를 제거합니다.", editor.getAttributes("link").href || "");
    if (url === null) return;
    if (!url.trim()) editor.chain().focus().extendMarkRange("link").unsetLink().run();
    else if (/^https?:\/\/\S+$/i.test(url.trim())) editor.chain().focus().extendMarkRange("link").setLink({ href: url.trim() }).run();
    else publishStatus.textContent = "링크는 http:// 또는 https://로 시작해야 합니다.";
  },
};

type InsertField = { name: string; label: string; value?: string; multiline?: boolean; required?: boolean; maxLength?: number };
function inputDialog(heading: string, fields: InsertField[], submit: (data: FormData) => void) {
  byId("insert-title").textContent = heading;
  const controls = fields.flatMap(field => {
    const label = document.createElement("label");
    const input = document.createElement(field.multiline ? "textarea" : "input");
    input.id = "insert-field-" + field.name;
    input.name = field.name;
    input.required = field.required ?? false;
    input.maxLength = field.maxLength ?? 1000;
    input.value = field.value ?? "";
    label.htmlFor = input.id;
    label.textContent = field.label;
    return [label, input];
  });
  byId("insert-fields").replaceChildren(...controls);
  applyInsert = submit;
  insertDialog.showModal();
}
byId("cancel-insert").addEventListener("click", () => insertDialog.close());
insertForm.addEventListener("submit", event => {
  event.preventDefault();
  if (!applyInsert) return;
  const callback = applyInsert;
  const data = new FormData(insertForm);
  insertDialog.close();
  callback(data);
});
insertDialog.addEventListener("close", () => { applyInsert = undefined; });

headingLevel.addEventListener("change", () => {
  const level = Number(headingLevel.value);
  if (publishing) return;
  if (level === 2 || level === 3 || level === 4) editor.chain().focus().setHeading({ level }).run();
  else editor.chain().focus().setParagraph().run();
});

const insertActions: Record<string, () => void> = {
  table: () => { editor.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run(); },
  divider: () => { editor.chain().focus().setHorizontalRule().run(); },
  footnote: () => {
    const selection = editor.state.selection;
    const current = selection instanceof NodeSelection && selection.node.type.name === "articleFootnote" ? selection.node : null;
    inputDialog("각주", [{ name: "note", label: "각주 내용", value: current?.attrs.note, multiline: true, required: true }], data => {
      const note = String(data.get("note") ?? "").trim();
      if (!note) return;
      const id = current?.attrs.id || "fn-" + crypto.randomUUID().replaceAll("-", "").slice(0, 16);
      editor.chain().focus().insertContent({ type: "articleFootnote", attrs: { id, note } }).run();
    });
  },
  figure: () => {
    inputDialog("이미지와 캡션", [
      { name: "src", label: "이미지 주소 (HTTPS 또는 사이트 내부 경로)", required: true, maxLength: 2000 },
      { name: "alt", label: "대체 텍스트" }, { name: "caption", label: "캡션" },
    ], data => {
      const src = String(data.get("src") ?? "").trim();
      if (!isImageAddress(src)) {
        publishStatus.textContent = "이미지 주소는 https:// 또는 /로 시작해야 합니다.";
        return;
      }
      const alt = String(data.get("alt") ?? "");
      const caption = String(data.get("caption") ?? "");
      editor.chain().focus().insertContent({ type: "articleFigure", attrs: { src, alt, caption } }).run();
    });
  },
  inlineMath: () => {
    inputDialog("인라인 수식", [{ name: "latex", label: "LaTeX 수식", required: true }], data => {
      const latex = String(data.get("latex") ?? "").trim();
      if (latex) editor.chain().focus().insertInlineMath({ latex }).run();
    });
  },
  blockMath: () => {
    inputDialog("독립 수식", [{ name: "latex", label: "LaTeX 수식", multiline: true, required: true }], data => {
      const latex = String(data.get("latex") ?? "").trim();
      if (latex) editor.chain().focus().insertBlockMath({ latex }).run();
    });
  },
};
const tableActions: Record<string, () => void> = {
  row: () => { editor.chain().focus().addRowAfter().run(); },
  column: () => { editor.chain().focus().addColumnAfter().run(); },
  header: () => { editor.chain().focus().toggleHeaderRow().run(); },
  deleteRow: () => { editor.chain().focus().deleteRow().run(); },
  deleteColumn: () => { editor.chain().focus().deleteColumn().run(); },
  deleteTable: () => { editor.chain().focus().deleteTable().run(); },
};
for (const [id, actions] of [["insert-element", insertActions], ["table-action", tableActions]] as const) {
  const select = byId<HTMLSelectElement>(id);
  select.addEventListener("change", () => {
    const action = actions[select.value];
    select.value = "";
    if (!publishing) action?.();
  });
}

for (const button of toolbar) {
  button.addEventListener("mousedown", event => event.preventDefault());
  button.addEventListener("click", () => {
    if (!publishing) formatActions[button.dataset.format!]?.();
  });
}
form.addEventListener("input", scheduleSave);
byId("save-article").addEventListener("click", () => saveDraft(true));
byId("new-article").addEventListener("click", async () => {
  if (publishing || !await saveDraft()) return;
  openDraft();
  draftMenu.open = false;
  title.focus();
});
document.addEventListener("pointerdown", event => {
  if (draftMenu.open && event.target instanceof Node && !draftMenu.parentElement!.contains(event.target)) {
    draftMenu.open = false;
  }
});
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && draftMenu.open) {
    draftMenu.open = false;
    draftTrigger.focus();
  }
});
byId("preview-article").addEventListener("click", () => {
  byId("preview-title").textContent = title.value.trim() || "제목 없는 글";
  byId("preview-summary").textContent = description.value.trim();
  previewEditor.commands.setContent(editor.getJSON(), { emitUpdate: false });
  const { headings, footnotes } = collectAnnotations(previewEditor);
  const tocNav = byId("preview-toc");
  const tocList = document.createElement("ol");
  const previewHeadings = byId("preview-body").querySelectorAll("h2,h3,h4");
  headings.forEach((heading, index) => {
    const element = [...previewHeadings].filter(item => item.textContent?.trim())[index];
    if (!element) return;
    element.id = "studio-preview-section-" + index;
    const item = document.createElement("li");
    if (heading.level > 2) item.className = "toc-subheading";
    const link = document.createElement("a");
    link.href = "#" + element.id;
    link.textContent = heading.text;
    link.addEventListener("click", event => { event.preventDefault(); element.scrollIntoView({ block: "start" }); });
    item.append(link);
    tocList.append(item);
  });
  const tocTitle = document.createElement("strong");
  tocTitle.textContent = "목차";
  tocNav.replaceChildren(tocTitle, tocList);
  tocNav.hidden = toc.value === "hide" || !headings.length || (toc.value === "auto" && headings.length < 3);
  const footnoteSection = byId("preview-footnotes");
  const footnoteList = document.createElement("ol");
  const footnoteTitle = document.createElement("strong");
  footnoteTitle.textContent = "각주";
  for (const [index, [id, content]] of Array.from(footnotes).entries()) {
    const item = document.createElement("li");
    item.textContent = content;
    footnoteList.append(item);
    for (const marker of byId("preview-body").querySelectorAll(`[data-note-id="${id}"]`)) {
      const link = document.createElement("a");
      link.href = "#preview-footnotes";
      link.textContent = String(index + 1);
      link.addEventListener("click", event => { event.preventDefault(); item.scrollIntoView({ block: "nearest" }); });
      marker.replaceChildren(link);
    }
  }
  footnoteSection.replaceChildren(footnoteTitle, footnoteList);
  footnoteSection.hidden = !footnotes.size;
  dialog.showModal();
});
form.addEventListener("submit", async event => {
  event.preventDefault();
  if (draftEndpoint || !publishButton || publishButton.disabled || !active || !saveLocal(true)) return;
  const draft = active;
  const markdown = articleMarkdown(editor);
  publishing = true;
  updatePublishButton();
  editor.setEditable(false, false);
  for (const field of fields) field.disabled = true;
  publishStatus.textContent = "로컬 발행 중…";
  try {
    const response = await fetch(publishEndpoint, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...draft, body: undefined, markdown }),
      signal: AbortSignal.timeout(10000),
    });
    const result = await response.json();
    if (!response.ok || typeof result.path !== "string") throw new Error(result.error || "발행하지 못했습니다.");
    active = { ...draft, publishedPath: result.path };
    saveLocal(true);
    // The Astro watcher may need a moment to add the newly written article.
    for (let attempt = 0; attempt < 4; attempt++) {
      const page = await fetch(result.path, { signal: AbortSignal.timeout(1500) }).catch(() => null);
      if (page?.ok) break;
      await new Promise(resolve => window.setTimeout(resolve, 250));
    }
    showPublished(result.path);
  } catch (error) {
    publishStatus.textContent = error instanceof Error && error.name === "Error"
      ? error.message : "발행 응답을 받지 못했습니다. 잠시 후 다시 시도해 주세요.";
  } finally {
    publishing = false;
    editor.setEditable(true, false);
    for (const field of fields) field.disabled = false;
    updatePublishButton();
  }
});
if (draftEndpoint) publishButton?.addEventListener("click", async () => {
  if (!active || publishButton.disabled || publishing) return;
  const selectedId = active.id;
  publishing = true;
  updatePublishButton();
  editor.setEditable(false, false);
  for (const field of fields) field.disabled = true;
  publishStatus.textContent = "공개 발행 중…";
  try {
    if (!await saveDraft(true)) throw new Error("온라인 임시저장이 끝난 뒤 다시 발행해 주세요.");
    if (active.id !== selectedId) throw new Error("다른 기기에서 편집 중인 글입니다. 별도 저장된 초안을 확인한 뒤 발행해 주세요.");
    const response = await fetch(publishEndpoint, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id: active.id, revision: active.revision }),
      signal: AbortSignal.timeout(10000),
    });
    if (response.status === 401) throw new Error("로그인이 만료됐습니다. 이 화면을 열어둔 채 새 탭에서 로그인한 뒤 다시 발행해 주세요.");
    const result = await response.json();
    if (!response.ok || !Number.isSafeInteger(result.revision)) throw new Error(result.error || "발행하지 못했습니다.");
    active = { ...active, publishedRevision: result.revision };
    drafts.set(active.id, active);
    updateList();
    showCloudPublication(active.id);
  } catch (error) {
    publishStatus.textContent = error instanceof Error && error.name === "Error"
      ? error.message : "발행 응답을 받지 못했습니다. 잠시 후 다시 시도해 주세요.";
  } finally {
    publishing = false;
    editor.setEditable(true, false);
    for (const field of fields) field.disabled = false;
    updatePublishButton();
  }
});
const logout = document.querySelector<HTMLButtonElement>("#studio-logout");
logout?.addEventListener("click", async () => {
  logout.disabled = true;
  try {
    if (active && !await saveDraft()) return;
    const response = await fetch("/auth/logout/", { method: "POST", signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error();
    window.location.assign("/auth/login/");
  } catch {
    saveStatus.textContent = "로그아웃하지 못했습니다. 잠시 뒤 다시 시도해 주세요.";
  } finally {
    logout.disabled = false;
  }
});
window.addEventListener("pagehide", () => { if (!draftEndpoint) saveLocal(); });
window.addEventListener("beforeunload", event => {
  if (dirty && (draftEndpoint || !saveLocal())) event.preventDefault();
});

async function initialize() {
  if (draftEndpoint) {
    for (const field of fields) field.disabled = true;
    editor.setEditable(false, false);
    saveStatus.textContent = "온라인 초안을 불러오는 중…";
    try {
      const response = await fetch(draftEndpoint, { signal: AbortSignal.timeout(10000) });
      if (response.status === 401) {
        window.location.replace("/auth/login/");
        return;
      }
      if (!response.ok) throw new Error();
      const { drafts: saved } = await response.json() as { drafts: Draft[] };
      for (const draft of saved) drafts.set(draft.id, draft);
      openDraft(saved[0]);
    } catch {
      openDraft();
      saveStatus.textContent = "온라인 초안을 불러오지 못했습니다. 새로고침해 주세요.";
    } finally {
      for (const field of fields) field.disabled = false;
      editor.setEditable(true, false);
    }
    return;
  }
  let lastId: string | null = null;
  try {
    lastId = localStorage.getItem(activeKey);
    for (let index = 0; index < localStorage.length; index++) {
      const key = localStorage.key(index);
      if (!key?.startsWith(prefix) || !idPattern.test(key.slice(prefix.length))) continue;
      try {
        const draft = JSON.parse(localStorage.getItem(key) || "null") as Draft | null;
        if (draft?.id === key.slice(prefix.length) && typeof draft.title === "string" && draft.body?.type === "doc") drafts.set(draft.id, draft);
      } catch { /* One unreadable draft should not block the editor. */ }
    }
  } catch { /* The editor can still open when storage is disabled. */ }
  openDraft(lastId ? drafts.get(lastId) : undefined);
}
void initialize();
