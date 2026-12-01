import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { z } from "astro/zod";

const articles = defineCollection({
  loader: glob({
    pattern: import.meta.env.DEV ? "**/*.{md,mdx}" : ["**/*.{md,mdx}", "!local/**"],
    base: "./src/content/articles",
  }),
  schema: z.object({
    title: z.string(),
    language: z.enum(["en", "ko"]).default("en"),
    description: z.string(),
    publishedAt: z.coerce.date(),
    updatedAt: z.coerce.date().optional(),
    tags: z.array(z.string()).default([]),
    draft: z.boolean().default(false),
    featured: z.boolean().default(false),
    series: z.string().optional(),
    canonicalUrl: z.url().optional(),
    cover: z.string().optional(),
    toc: z.enum(["auto", "show", "hide"]).default("auto"),
  }),
});

export const collections = { articles };
