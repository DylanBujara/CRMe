import type { APIRoute } from "astro";
import { sendToAll } from "../../../lib/webpush";
import { json } from "../../../lib/http";

/** "Send a test notification" button in Settings. */
export const POST: APIRoute = async () => {
  const result = await sendToAll({
    title: "MeRM",
    body: "Notifications are working. Your check-ins will show up here.",
    url: "/",
    tag: "test",
  });
  return json(result);
};
