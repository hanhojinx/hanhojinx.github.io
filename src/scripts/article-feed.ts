import { formatDate } from "../lib/format";
import type { ArticleSummary } from "./published-article";

const archive = document.querySelector<HTMLElement>(".archive[data-feed]");
if (archive) void loadArchive(archive);

async function loadArchive(archive: HTMLElement) {
  const status = archive.querySelector<HTMLElement>("[data-feed-status]")!;
  const empty = archive.querySelector<HTMLElement>("[data-empty]");
  const rowTemplate = archive.querySelector<HTMLTemplateElement>("template[data-live-row]")!;
  const yearTemplate = archive.querySelector<HTMLTemplateElement>("template[data-live-year]")!;
  try {
    const response = await fetch(archive.dataset.feed!, { credentials: "omit", signal: AbortSignal.timeout(10000) });
    if (!response.ok) throw new Error();
    const { articles } = await response.json() as { articles: ArticleSummary[] };
    const years = new Map([...archive.querySelectorAll<HTMLElement>("[data-year]")].map(section => [Number(section.dataset.year), section]));
    for (const article of articles) {
      const date = new Date(article.publishedAt);
      const year = date.getUTCFullYear();
      if (!Number.isFinite(year)) continue;
      let section = years.get(year);
      if (!section) {
        section = yearTemplate.content.firstElementChild!.cloneNode(true) as HTMLElement;
        section.dataset.year = String(year);
        const heading = section.querySelector("h2")!;
        heading.id = `year-${year}`;
        heading.textContent = String(year);
        section.setAttribute("aria-labelledby", heading.id);
        const next = [...archive.querySelectorAll<HTMLElement>("[data-year]")].find(item => Number(item.dataset.year) < year);
        archive.insertBefore(section, next ?? rowTemplate);
        years.set(year, section);
      }

      const row = rowTemplate.content.firstElementChild!.cloneNode(true) as HTMLElement;
      row.lang = article.language;
      row.dataset.date = date.toISOString();
      row.querySelector(".date")!.textContent = formatDate(date);
      const link = row.querySelector("a")!;
      const url = new URL(archive.dataset.reader!, window.location.origin);
      url.searchParams.set("id", article.id);
      link.href = url.href;
      link.textContent = article.title;
      row.querySelector(".description")!.textContent = article.description;
      row.querySelector(".meta")!.textContent = [...article.tags, `${article.readingMinutes} min read`].join(" · ");
      const next = [...section.querySelectorAll<HTMLElement>("[data-date]")].find(item => item.dataset.date! < row.dataset.date!);
      section.insertBefore(row, next ?? null);
    }
    if (empty) empty.hidden = years.size !== 0;
    status.hidden = true;
  } catch {
    status.textContent = "The latest articles could not be loaded. Please refresh to try again.";
  }
}
