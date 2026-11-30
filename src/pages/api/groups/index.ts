import type { APIRoute } from "astro";
import { createGroup, listGroups } from "../../../lib/db";
import { HEX } from "../../../lib/prefs";
import { json } from "../../../lib/http";

export const GET: APIRoute = async () => json({ groups: await listGroups() });

/** Add a group. Body: { name, color?, cadence_days? } */
export const POST: APIRoute = async ({ request }) => {
  const b = (await request.json()) as { name?: string; color?: string; cadence_days?: number; checkins_per_week?: number };
  const name = String(b.name ?? "").trim().slice(0, 40);
  if (!name) return json({ error: "Give the group a name" }, 400);
  const group = await createGroup({
    name,
    color: HEX.test(b.color ?? "") ? b.color!.toLowerCase() : "#30b0c7",
    cadence_days: Math.min(365, Math.max(1, Math.round(Number(b.cadence_days) || 30))),
    checkins_per_week: Math.min(14, Math.max(0, Math.round(Number(b.checkins_per_week ?? 1)))),
  });
  return json({ group });
};
