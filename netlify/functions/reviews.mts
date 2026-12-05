import type { Config } from "@netlify/functions";
import { desc, eq } from "drizzle-orm";
import { db } from "../../db/index.js";
import { mediaItems, reviews } from "../../db/schema.js";
import { getSession, isExecutive } from "../lib/session.js";

const clean = (v: unknown, max: number) => (typeof v === "string" ? v.trim().replace(/\s+\n/g, "\n").slice(0, max) : "");

function summarize(rows: { rating: number }[]) {
  const count = rows.length;
  const average = count ? Math.round((rows.reduce((s, r) => s + r.rating, 0) / count) * 10) / 10 : 0;
  return { count, average };
}

export default async (req: Request) => {
  const url = new URL(req.url);

  if (req.method === "GET") {
    const mediaItemId = parseInt(url.searchParams.get("mediaItemId") || "");
    if (!mediaItemId) return Response.json({ error: "mediaItemId is required." }, { status: 400 });
    const rows = await db
      .select()
      .from(reviews)
      .where(eq(reviews.mediaItemId, mediaItemId))
      .orderBy(desc(reviews.createdAt));
    return Response.json({ ...summarize(rows), reviews: rows.slice(0, 100) });
  }

  if (req.method === "POST") {
    const body = await req.json().catch(() => ({}));
    // Honeypot: real visitors never see or fill this field.
    if (clean(body.website, 200)) return Response.json({ ok: true }, { status: 201 });

    const mediaItemId = parseInt(body.mediaItemId);
    const rating = Number(body.rating);
    const authorName = clean(body.authorName, 60) || "Anonymous Viewer";
    const comment = clean(body.comment, 1000);

    if (!mediaItemId) return Response.json({ error: "Missing title to review." }, { status: 400 });
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) {
      return Response.json({ error: "Choose a star rating from 1 to 5." }, { status: 400 });
    }
    const [item] = await db.select({ id: mediaItems.id }).from(mediaItems).where(eq(mediaItems.id, mediaItemId));
    if (!item) return Response.json({ error: "That title no longer exists." }, { status: 404 });

    const [row] = await db.insert(reviews).values({ mediaItemId, authorName, rating, comment }).returning();
    return Response.json(row, { status: 201 });
  }

  // Moderation: executives can remove abusive reviews.
  if (req.method === "DELETE") {
    const session = await getSession(req);
    if (!session || !isExecutive(session)) {
      return Response.json({ error: "Permission Denied: Only CEO Mubashir Holmes and Hassan Nolan can remove reviews." }, { status: 403 });
    }
    const id = parseInt(url.searchParams.get("id") || "");
    if (!id) return Response.json({ error: "Missing review id." }, { status: 400 });
    await db.delete(reviews).where(eq(reviews.id, id));
    return new Response(null, { status: 204 });
  }

  return new Response("Method not allowed", { status: 405 });
};

export const config: Config = {
  path: "/api/reviews",
};
