# Guestbook operations

The development server uses .local/guestbook.sqlite. It is ignored by Git and is never included in the static build. Development submissions are local only. The latest 100 visible messages appear in the feed; older messages remain in the database.

The public site uses the Cloudflare Worker configuration in this directory and the `hojin-guestbook` D1 database. The default API URL is in `site.config.mjs`.

1. From this directory, authenticate with `npx wrangler login`.
2. Run `npx wrangler d1 create hojin-guestbook` and put its returned database ID in `wrangler.jsonc`.
3. Run `npx wrangler d1 execute hojin-guestbook --remote --file=schema.sql`.
   Run `npx wrangler d1 execute hojin-guestbook --remote --file=media-schema.sql` to install attachment tables.
4. Run `npx wrangler secret put RATE_SALT` and enter a freshly generated random secret.
5. Run `npx wrangler deploy`. Set `PUBLIC_GUESTBOOK_API` to the Worker's HTTPS URL followed by `/notes`.
6. Rebuild and verify read/post/reload behavior before releasing.

To use a different endpoint, set the PUBLIC_GUESTBOOK_API repository variable in Settings → Secrets and variables → Actions → Variables. Otherwise the Pages build uses the default from `site.config.mjs`.

Messages are anonymous to readers: no account, name, or email is requested. The hosting provider sees connection metadata. The production worker stores a rotating salted IP hash for a one-minute posting limit, cleans expired rate-limit rows on posting, and never returns this metadata. Add provider-side bot protection if traffic requires it.

Manage replies and moderation through the authenticated Cloudflare D1 console. Use parameterized queries or correctly escaped values:
- Set notes.reply to the owner's reply for a selected notes.id.
- Set notes.hidden to 1 to remove a message from the public feed without deleting it.
- Set notes.hidden to 0 to restore it.
- Deleting a note also deletes its attachment. A hidden note's attachment remains stored, but the public URL stops serving it.
Only the owner with database access can do this; there is no public reply or moderation endpoint.

Public API:
GET /notes -> {notes: [{id,message,created_at,reply,attachment?}]}
POST /notes with JSON {message,website:""} -> HTTP 201 {note}
POST /notes also accepts multipart form fields message, website and one attachment (JPEG, PNG, GIF, or WebP up to 4 MiB, MP4 or WebM up to 8 MiB). Original filenames are discarded. The attachment budget is 32 MiB per rolling day and 128 MiB in total.
GET and HEAD /notes/media/:id serve visible attachments. Single byte ranges are supported for video playback.
POST errors use {error} and a non-2xx status. Browser origin is restricted, server-side length validation is enforced, and SQL is parameterized. Message contents are rendered as text, never HTML.
