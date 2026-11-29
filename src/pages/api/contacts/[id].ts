import type { APIRoute } from "astro";
import { deleteContact, getContact, listNotes, updateContact } from "../../../lib/db";
import { json } from "../../../lib/http";

export const GET: APIRoute = async ({ params }) => {
  const id = Number(params.id);
  const contact = await getContact(id);
  if (!contact) return json({ error: "Not found" }, 404);
  return json({ contact, notes: await listNotes(id) });
};

export const PUT: APIRoute = async ({ params, request }) => {
  const id = Number(params.id);
  const body = (await request.json()) as Record<string, string | null>;
  await updateContact(id, body as never);
  return json({ contact: await getContact(id) });
};

export const DELETE: APIRoute = async ({ params }) => {
  await deleteContact(Number(params.id));
  return json({ ok: true });
};
