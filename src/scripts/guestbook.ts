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
const count = document.querySelector<HTMLElement>("#note-count")!;
const ownNotes = new Set<string>();
const dayFormat = new Intl.DateTimeFormat("en-US", { dateStyle: "medium" });
const timeFormat = new Intl.DateTimeFormat("en-US", { timeStyle: "short" });
let sending = false;
let loading: Promise<void> | undefined;
let rendered = "";
type Note = { id: string; message: string; created_at: string; reply: string | null };

function text(tag: string, className: string, value: string) {
  const el = document.createElement(tag);
  el.className = className;
  el.textContent = value;
  return el;
}

function bubble(label: string, body: string, kind: string) {
  const element = text("div", "bubble " + kind, "");
  element.append(text("p", "bubble-label", label), text("p", "bubble-text", body));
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
      turn.append(bubble((mine ? "You (anonymous)" : "Anonymous") + " · " + timeFormat.format(date), note.message, mine ? "bubble--own" : ""));
      if (note.reply) turn.append(bubble(root.dataset.host || "Host", note.reply, "bubble--host"));
      contents.append(turn);
    }
    list.replaceChildren(contents);
  }
  if (pinToBottom) history.scrollTop = history.scrollHeight;
}

function update() {
  count.textContent = message.value.length.toLocaleString("en-US") + " / 1,000";
  send.disabled = !endpoint || sending || !message.value.trim() || message.value.length > 1000;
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
      feedStatus.textContent = data.notes.length ? "" : "No messages yet. Say hello to start the conversation.";
    } catch {
      feedStatus.textContent = "Couldn’t load messages. Try Refresh.";
    } finally {
      refresh.disabled = false;
      loading = undefined;
    }
  })();
  return loading;
}

message.addEventListener("input", update);
refresh.addEventListener("click", () => load());
form.addEventListener("submit", async event => {
  event.preventDefault();
  if (send.disabled || !form.reportValidity()) return;
  sending = true;
  update();
  message.readOnly = true;
  status.textContent = "Sending…";
  try {
    const response = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: message.value.trim(), website: new FormData(form).get("website") }),
      signal: AbortSignal.timeout(12000),
      credentials: "omit",
    });
    const result = await response.json();
    if (!response.ok) {
      status.textContent = result.error || "Couldn’t send the message. Try again.";
      return;
    }
    if (!result.note?.id) throw new Error();
    ownNotes.add(result.note.id);
    message.value = "";
    status.textContent = "Sent.";
    if (loading) await loading;
    await load(true);
  } catch {
    status.textContent = "Couldn’t confirm delivery. Refresh the conversation before trying again.";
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
