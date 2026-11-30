import type { APIRoute } from "astro";
import { deleteGroup, updateGroup } from "../../../lib/db";
import { HEX } from "../../../lib/prefs";
import { json } from "../../../lib/http";

/** Rename / recolour / change the catch-up goal / reorder. */
export const PUT: APIRoute = async ({ params, request }) => {
  const b = (await request.json()) as { name?: string; color?: string; cadence_days?: number; sort_order?: number; checkins_per_week?: number };
  const patch: { name?: string; color?: string; cadence_days?: number; sort_order?: number; checkins_per_week?: number } = {};
  if (typeof b.name === "string" && b.name.trim()) patch.name = b.name.trim().slice(0, 40);
  if (typeof b.color === "string" && HEX.test(b.color)) patch.color = b.color.toLowerCase();
  if (b.cadence_days !== undefined) patch.cadence_days = Math.min(365, Math.max(1, Math.round(Number(b.cadence_days) || 30)));
  if (b.checkins_per_week !== undefined) patch.checkins_per_week = Math.min(14, Math.max(0, Math.round(Number(b.checkins_per_week) || 0)));
  if (b.sort_order !== undefined && Number.isFinite(Number(b.sort_order))) patch.sort_order = Math.round(Number(b.sort_order));
  await updateGroup(Number(params.id), patch);
  return json({ ok: true });
};

/** Delete a group (people in it are kept). */
export const DELETE: APIRoute = async ({ params }) => {
  await deleteGroup(Number(params.id));
  return json({ ok: true });
};
