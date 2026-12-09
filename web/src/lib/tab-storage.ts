// The one place this tab's sessionStorage is read. Reading it can itself
// throw (blocked, private window) and the static build has no window, so
// every caller gets undefined instead and carries on without it.
export type TabStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;

export function tabStorage(): TabStorage | undefined {
  try {
    return typeof window === 'undefined' ? undefined : window.sessionStorage;
  } catch {
    return undefined;
  }
}
