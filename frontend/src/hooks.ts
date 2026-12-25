import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import type { Me, Page, Post } from "./api.ts";
import { api } from "./api.ts";

export const messageOf = (e: unknown) => (e instanceof Error ? e.message : String(e));

export interface Session {
  me: Me;
  setMe: (me: Me | null) => void;
  refresh: () => void;
}
export const SessionContext = createContext<Session | null>(null);
export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession outside a signed-in page");
  return session;
}

/** Loads something when `deps` change, ignoring answers that arrive after a newer request. */
export function useLoad<T>(load: () => Promise<T>, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const latest = useRef(0);
  const reload = useCallback(() => {
    const ticket = ++latest.current;
    load().then(
      (d) => ticket === latest.current && (setData(d), setError(null)),
      (e) => ticket === latest.current && setError(messageOf(e)),
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => {
    setData(null);
    reload();
    return () => void latest.current++;
  }, [reload]);
  return { data, setData, error, reload };
}

/** Endless scrolling. Attach `sentinel` to an element after the list. */
export function usePages<T extends { id: string }>(fetchPage: (before: string | null) => Promise<Page<T>>, deps: unknown[]) {
  const [items, setItems] = useState<T[]>([]);
  const [next, setNext] = useState<string | null | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const generation = useRef(0);

  const load = useCallback(async (before: string | null) => {
    if (busy.current) return;
    busy.current = true;
    const mine = generation.current;
    try {
      const page = await fetchPage(before);
      if (mine !== generation.current) return;
      setItems((old) => (before ? [...old, ...page.items] : page.items));
      setNext(page.next);
      setError(null);
    } catch (e) {
      if (mine === generation.current) setError(messageOf(e));
    } finally {
      if (mine === generation.current) busy.current = false;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  useEffect(() => {
    generation.current++;
    busy.current = false;
    setItems([]);
    setNext(undefined);
    void load(null);
  }, [load]);

  const observer = useRef<IntersectionObserver | null>(null);
  const sentinel = useCallback((node: HTMLElement | null) => {
    observer.current?.disconnect();
    if (!node || !next) return;
    observer.current = new IntersectionObserver((e) => e[0]!.isIntersecting && void load(next), { rootMargin: "800px" });
    observer.current.observe(node);
  }, [next, load]);

  return { items, setItems, error, sentinel, loading: next === undefined && !error, empty: next !== undefined && items.length === 0, retry: () => load(next ?? null) };
}

export const usePosts = (path: string) => usePages<Post>((before) => api.posts(path, before), [path]);

/** Runs one action at a time and keeps its error for display. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const run = async (action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return { busy, error, setError, run };
}

const UNITS: [number, string][] = [[31_536_000, "y"], [604_800, "w"], [86_400, "d"], [3600, "h"], [60, "m"]];
export function ago(ms: number): string {
  const s = (Date.now() - ms) / 1000;
  for (const [size, unit] of UNITS) if (s >= size) return `${Math.floor(s / size)}${unit}`;
  return "now";
}
export const dateTime = (ms: number) => new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
