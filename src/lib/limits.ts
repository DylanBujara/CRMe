import { db } from "./db";
import { currentUser } from "./user";

/**
 * Daily usage limits per account, so one tester can't run up AI / web-search costs or use up the shared free
 * allowance for everyone. Counted in the `usage` table, reset every day (UTC). The admin (owner) gets 4×.
 *  - ai:    every AI request (chat replies, summaries, suggested texts, check-in messages, plan picks…)
 *  - chat:  messages you send to the CRMe bot (part of `ai` too)
 *  - web:   new web searches for plan ideas (cached results are free)
 *  - voice: voice-to-text recordings
 */
export const DAILY_LIMITS = { ai: 150, chat: 40, web: 15, voice: 20 } as const;
export type UsageKind = keyof typeof DAILY_LIMITS;
const ADMIN_MULTIPLIER = 4;

export const LIMIT_NAMES: Record<UsageKind, string> = {
  ai: "AI requests",
  chat: "messages to CRMe",
  web: "web searches",
  voice: "voice recordings",
};

export class LimitReached extends Error {
  constructor(public kind: UsageKind, public limit: number) {
    super(`Daily limit reached: ${limit} ${LIMIT_NAMES[kind]} a day`);
  }
}

const today = () => new Date().toISOString().slice(0, 10);

export function limitFor(kind: UsageKind): number {
  return DAILY_LIMITS[kind] * (currentUser().is_admin ? ADMIN_MULTIPLIER : 1);
}

/** Counts one use; throws LimitReached (and counts nothing) when today's limit is already used up. */
export async function useQuota(kind: UsageKind): Promise<void> {
  const limit = limitFor(kind);
  const row = await db()
    .prepare(
      `INSERT INTO usage (user_id, day, kind, n) VALUES (?1, ?2, ?3, 1)
       ON CONFLICT(user_id, day, kind) DO UPDATE SET n = n + 1 WHERE n < ?4
       RETURNING n`,
    )
    .bind(currentUser().id, today(), kind, limit)
    .first<{ n: number }>();
  if (!row) throw new LimitReached(kind, limit);
}

/** Today's numbers for Settings: { ai: { used, limit }, … } */
export async function usageToday(userId = currentUser().id) {
  const { results } = await db()
    .prepare("SELECT kind, n FROM usage WHERE user_id = ? AND day = ?")
    .bind(userId, today())
    .all<{ kind: UsageKind; n: number }>();
  const used = new Map(results.map((r) => [r.kind, r.n]));
  return Object.fromEntries(
    (Object.keys(DAILY_LIMITS) as UsageKind[]).map((k) => [k, { used: used.get(k) ?? 0, limit: limitFor(k) }]),
  ) as Record<UsageKind, { used: number; limit: number }>;
}
