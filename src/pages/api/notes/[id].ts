import type { APIRoute } from "astro";
import { deleteNote } from "../../../lib/db";
import { json } from "../../../lib/http";

export const DELETE: APIRoute = async ({ params }) => {
  await deleteNote(Number(params.id));
  return json({ ok: true });
};
