import { maxAttachmentSize, maxImageSize, mediaType } from "../lib/guestbook-attachment.mjs";

const root = document.querySelector<HTMLElement>(".guestbook")!;
const endpoint = root.dataset.endpoint!;
const form = document.querySelector<HTMLFormElement>("#guestbook-form")!;
const message = document.querySelector<HTMLTextAreaElement>("#message")!;
const send = document.querySelector<HTMLButtonElement>("#send-note")!;
const refresh = document.querySelector<HTMLButtonElement>("#refresh-notes")!;
const status = document.querySelector<HTMLElement>("#send-status")!;
const feedStatus = document.querySelector<HTMLElement>("#feed-status")!;
const history = document.querySelector<HTMLElement>("#chat-history")!;
const list = document.querySelector<HTMLElement>("#notes-list")!;
const attachmentInput = document.querySelector<HTMLInputElement>("#attachment-file")!;
const attachmentButton = document.querySelector<HTMLButtonElement>("#choose-attachment")!;
const removeAttachment = document.querySelector<HTMLButtonElement>("#remove-attachment")!;
const preview = document.querySelector<HTMLElement>("#attachment-preview")!;
const previewMedia = document.querySelector<HTMLElement>("#attachment-media")!;
const ownNotes = new Set<string>();
const dayFormat = new Intl.DateTimeFormat("ko-KR", { dateStyle: "long" });
const timeFormat = new Intl.DateTimeFormat("ko-KR", { timeStyle: "short" });
let sending = false;
let selecting = false;
let selection = 0;
let attachment: { file: File; url: string } | undefined;
let loading: Promise<void> | undefined;
let rendered = "";
type Note = { id: string; message: string; created_at: string; reply: string | null; attachment?: { type: string } };

function text(tag: string, className: string, value: string) {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = value;
  return el;
}

function media(url: string, type: string, isPreview = false) {
  if (type.startsWith("video/")) {
    const video = document.createElement("video");
    video.className = "bubble-media";
    video.controls = true;
    video.playsInline = true;
    video.preload = "metadata";
    video.setAttribute("aria-label", isPreview ? "첨부할 동영상 미리보기" : "첨부 동영상");
    video.src = url;
    return video;
  }
  const image = document.createElement("img");
  image.className = "bubble-media";
  image.alt = isPreview ? "첨부할 이미지 미리보기" : "첨부 이미지";
  image.loading = isPreview ? "eager" : "lazy";
  image.decoding = "async";
  image.referrerPolicy = "no-referrer";
  image.src = url;
  return image;
}

function attachmentAddress(id: string) {
  const url = new URL(endpoint, location.origin);
  url.pathname = url.pathname.replace(/\/$/, "") + "/media/" + encodeURIComponent(id);
  url.search = "";
  return url.href;
}

function bubble(label: string, body: string, kind: string, file?: { url: string; type: string }) {
  const element = text("div", "bubble " + kind, "");
  element.append(text("p", "bubble-label", label));
  if (file) element.append(media(file.url, file.type));
  if (body) element.append(text("p", "bubble-text", body));
  return element;
}

function render(notes: Note[], jumpToLatest: boolean) {
  const pinToBottom = jumpToLatest || history.scrollHeight - history.clientHeight - history.scrollTop < 48;
  const signature = JSON.stringify(notes);
  if (signature !== rendered) {
    rendered = signature;
    const contents = document.createDocumentFragment();
    let previousDay = "";
    for (const note of [...notes].reverse()) {
      const date = new Date(note.created_at);
      const day = dayFormat.format(date);
      if (day !== previousDay) {
        contents.append(text("li", "chat-day", day));
        previousDay = day;
      }
      const turn = text("li", "chat-turn", "");
      const mine = ownNotes.has(note.id);
      const file = note.attachment && { type: note.attachment.type, url: attachmentAddress(note.id) };
      turn.append(bubble((mine ? "나 (익명)" : "익명") + " · " + timeFormat.format(date), note.message, "bubble--visitor", file));
      if (note.reply) turn.append(bubble(root.dataset.host || "운영자", note.reply, "bubble--host"));
      contents.append(turn);
    }
    list.replaceChildren(contents);
  }
  if (pinToBottom) history.scrollTop = history.scrollHeight;
}

function update() {
  send.disabled = !endpoint || sending || selecting || (!message.value.trim() && !attachment) || message.value.length > message.maxLength;
  attachmentButton.disabled = !endpoint || sending;
  removeAttachment.disabled = sending;
}

function clearAttachment() {
  previewMedia.replaceChildren();
  if (attachment) URL.revokeObjectURL(attachment.url);
  attachment = undefined;
  preview.hidden = true;
  attachmentInput.value = "";
}

async function selectAttachment(file: File) {
  if (sending || !endpoint) return;
  const selected = ++selection;
  selecting = true;
  update();
  try {
    if (file.size > maxAttachmentSize) {
      status.textContent = "동영상은 8MB, 이미지와 GIF는 4MB까지 첨부할 수 있어요.";
      return;
    }
    const type = mediaType(new Uint8Array(await file.slice(0, 4104).arrayBuffer()));
    if (selected !== selection) return;
    if (!type) {
      status.textContent = "JPG, PNG, GIF, WebP, MP4, WebM 파일만 첨부할 수 있어요.";
      return;
    }
    if (!type.startsWith("video/") && file.size > maxImageSize) {
      status.textContent = "이미지와 GIF는 4MB까지 첨부할 수 있어요.";
      return;
    }
    const safeFile = new File([file], "attachment", { type });
    clearAttachment();
    attachment = { file: safeFile, url: URL.createObjectURL(safeFile) };
    previewMedia.append(media(attachment.url, type, true));
    preview.hidden = false;
    status.textContent = "";
  } catch {
    if (selected === selection) status.textContent = "첨부 파일을 열지 못했어요.";
  } finally {
    if (selected === selection) {
      selecting = false;
      update();
    }
  }
}

function load(jumpToLatest = false) {
  if (loading) return loading;
  refresh.disabled = true;
  loading = (async () => {
    try {
      const response = await fetch(endpoint, { signal: AbortSignal.timeout(10000), credentials: "omit" });
      if (!response.ok) throw new Error();
      const data = await response.json();
      if (!Array.isArray(data.notes)) throw new Error();
      render(data.notes, jumpToLatest);
      feedStatus.textContent = data.notes.length ? "" : "아직 메시지를 남긴 사람이 없어요...";
    } catch {
      feedStatus.textContent = "메시지를 불러오지 못했어요. 새로고침해 주세요.";
    } finally {
      refresh.disabled = false;
      loading = undefined;
    }
  })();
  return loading;
}

message.addEventListener("input", update);
attachmentButton.addEventListener("click", () => attachmentInput.click());
attachmentInput.addEventListener("change", () => {
  const file = attachmentInput.files?.[0];
  attachmentInput.value = "";
  if (file) void selectAttachment(file);
});
removeAttachment.addEventListener("click", () => {
  selection++;
  selecting = false;
  clearAttachment();
  status.textContent = "";
  message.focus();
  update();
});
form.addEventListener("paste", event => {
  const clipboard = event.clipboardData;
  const file = clipboard?.files[0] ?? Array.from(clipboard?.items ?? [])
    .find(item => item.kind === "file")?.getAsFile();
  if (!file || sending) return;
  event.preventDefault();
  void selectAttachment(file);
});
refresh.addEventListener("click", () => load());
form.addEventListener("submit", async event => {
  event.preventDefault();
  if (send.disabled || !form.reportValidity()) return;
  sending = true;
  update();
  message.readOnly = true;
  status.textContent = "메시지를 보내는 중…";
  try {
    const data = new FormData(form);
    const payload = { message: message.value.trim(), website: data.get("website") };
    if (attachment) data.set("attachment", attachment.file);
    const response = await fetch(endpoint, {
      method: "POST",
      ...(attachment ? { body: data } : { headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) }),
      signal: AbortSignal.timeout(attachment ? 60000 : 12000),
      credentials: "omit",
    });
    if (!response.ok) {
      const errors = new Map([
        [429, "메시지를 다시 보내려면 1분 정도 기다려 주세요."],
        [413, "동영상은 8MB, 이미지와 GIF는 4MB까지 첨부할 수 있어요."],
        [415, "JPG, PNG, GIF, WebP, MP4, WebM 파일만 첨부할 수 있어요."],
        [507, "첨부 저장 공간이 가득 찼어요. 파일을 빼고 메시지를 보낼 수 있어요."],
      ]);
      status.textContent = errors.get(response.status) ?? "메시지를 보내지 못했어요. 다시 시도해 주세요.";
      return;
    }
    const result = await response.json();
    if (!result.note?.id) throw new Error();
    ownNotes.add(result.note.id);
    message.value = "";
    clearAttachment();
    status.textContent = "메시지를 보냈어요.";
    if (loading) await loading;
    await load(true);
  } catch {
    status.textContent = "전송 여부를 확인하지 못했어요. 다시 보내기 전에 새로고침해 주세요.";
  } finally {
    sending = false;
    message.readOnly = false;
    update();
  }
});

if (endpoint) {
  load(true);
  window.setInterval(() => {
    if (!document.hidden && !sending) load();
  }, 10000);
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && !sending) load();
  });
}
update();
