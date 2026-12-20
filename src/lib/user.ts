import { AsyncLocalStorage } from "node:async_hooks";

/**
 * Who is using the app right now. Every database query reads the current account from here, so one person can
 * never see or change another person's data. Set by the login check (middleware), by the private calendar /
 * Shortcut links, and by the 15-minute job (once per account). If nobody is set, queries refuse to run.
 */
export interface User {
  id: number;
  email: string;
  name: string;
  is_admin: number;
}

const store = new AsyncLocalStorage<User>();

export function asUser<T>(user: User, fn: () => T): T {
  return store.run(user, fn);
}

export function currentUser(): User {
  const u = store.getStore();
  if (!u) throw new Error("No signed-in account for this request");
  return u;
}

export const uid = () => currentUser().id;
export const maybeUser = () => store.getStore() ?? null;
