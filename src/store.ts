import { callable } from '@decky/api';
import type { Host, Seen } from './menu';

export interface Entry { label: string; native: boolean; include?: boolean; hidden?: boolean; name?: string }
export interface State { enabled: boolean; entries: Record<string, Entry>; order: string[] }

const load = callable<[], Partial<State>>('load_settings');
const save = callable<[settings: State], void>('save_settings');

let state: State = { enabled: true, entries: {}, order: [] };
let loaded = false;
let timer: number | undefined;
const listeners = new Set<() => void>();

export const getState = () => state;
export const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export const isSorted = (e: Entry) => e.include ?? !e.native;

export async function initStore() {
  try {
    state = { ...state, ...(await load()) };
    loaded = true;
    listeners.forEach((l) => l());
  } catch (e) {
    console.error('[Context Sorter] could not load settings', e);
  }
}

function commit(next: State) {
  state = next;
  window.clearTimeout(timer);
  // Deferred: commit can be called while Steam is in the middle of rendering.
  timer = window.setTimeout(() => {
    listeners.forEach((l) => l());
    save(state).catch((e) => console.error('[Context Sorter] could not save', e));
  }, 200);
}

/** Keeps `order` equal to the sorted entries, adding new ones at the bottom. */
function withOrder(entries: State['entries'], order: string[]): State {
  const wanted = Object.keys(entries).filter((id) => isSorted(entries[id]));
  const kept = order.filter((id) => wanted.includes(id));
  return { enabled: state.enabled, entries, order: [...kept, ...wanted.filter((id) => !kept.includes(id))] };
}

export function setEnabled(enabled: boolean) { commit({ ...state, enabled }); }

export function setIncluded(id: string, include: boolean) {
  // Leaving the order also un-hides and un-renames, since only ordered entries can be changed back.
  const hidden = include && state.entries[id].hidden;
  const name = include ? state.entries[id].name : undefined;
  commit(withOrder({ ...state.entries, [id]: { ...state.entries[id], include, hidden, name } }, state.order));
}

/** A blank name, or the original one, restores the original. */
export function rename(id: string, text: string) {
  const entry = state.entries[id];
  if (!entry) return;
  const trimmed = text.trim();
  const name = trimmed && trimmed !== entry.label ? trimmed : undefined;
  commit({ ...state, entries: { ...state.entries, [id]: { ...entry, name } } });
}

export function setHidden(id: string, hidden: boolean) {
  commit({ ...state, entries: { ...state.entries, [id]: { ...state.entries[id], hidden } } });
}

export function move(id: string, by: -1 | 1) {
  const order = [...state.order];
  const from = order.indexOf(id);
  const to = from + by;
  if (from < 0 || to < 0 || to >= order.length) return;
  [order[from], order[to]] = [order[to], order[from]];
  commit({ ...state, order });
}

export function forgetAll() { commit({ enabled: state.enabled, entries: {}, order: [] }); }

// Steam's own menu text, used to tell its entries apart from plugin entries.
const norm = (s: string) => s.toLowerCase().replace(/(\.\.\.|…)\s*$/, '').trim();
let steam: { exact: Set<string>; patterns: RegExp[] } | null = null;

export function steamStringsAvailable(): boolean {
  if (steam) return true;
  const manager = (window as any).LocalizationManager;
  const values: string[] = [manager?.m_mapTokens, manager?.m_mapFallbackTokens]
    .flatMap((m: any) => (m?.values ? Array.from(m.values() as Iterable<any>) : []))
    .filter((v): v is string => typeof v === 'string' && v.length < 80);
  if (!values.length) return false;
  const exact = new Set<string>();
  const patterns: RegExp[] = [];
  for (const value of values) {
    const v = norm(value);
    exact.add(v);
    // e.g. "Stream from %1$s"
    const parts = v.split(/%\d\$s/);
    if (parts.length > 1 && parts.join('').trim().length >= 4) {
      patterns.push(new RegExp(`^${parts.map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('.+')}$`));
    }
  }
  steam = { exact, patterns };
  return true;
}

const titles = new Set<string>();
let counted = -1;
const verdicts = new Map<string, boolean>();

export const host: Host = {
  steamText(token) {
    const text = (window as any).LocalizationManager?.LocalizeString?.(token);
    return typeof text === 'string' && text ? text : token.replace(/^#(GameAction_)?/, '');
  },
  noteTitle(title) {
    if (typeof title === 'string') titles.add(title.trim());
  },
  refreshTitles() {
    // Reading Steam's game list can be slow, so this runs once per menu pass, not once per label.
    const apps = (window as any).appStore?.allApps;
    if (apps && apps.length !== counted) {
      counted = apps.length;
      for (const app of apps) if (app?.display_name) titles.add(app.display_name.trim());
    }
  },
  isGameTitle: (label) => titles.has(label.trim()),
  isSteamLabel(label) {
    // Without Steam's strings, add nothing automatically rather than move Steam's entries.
    if (!steamStringsAvailable()) return true;
    let verdict = verdicts.get(label);
    if (verdict === undefined) {
      const v = norm(label);
      verdict = steam!.exact.has(v) || steam!.patterns.some((p) => p.test(v));
      verdicts.set(label, verdict);
    }
    return verdict;
  },
  record(seen: Seen[]) {
    if (!loaded) return;
    const entries = { ...state.entries };
    let changed = false;
    // Clear out game titles saved by the first build.
    for (const id of Object.keys(entries)) {
      if (host.isGameTitle(entries[id].label)) {
        delete entries[id];
        changed = true;
      }
    }
    for (const { id, label, native } of seen) {
      const old = entries[id];
      if (old && old.label === label && old.native === native) continue;
      entries[id] = { ...old, label, native };
      changed = true;
    }
    if (changed) commit(withOrder(entries, state.order));
  },
  order: () => (loaded && state.enabled ? state.order : null),
  isHidden: (id) => !!state.entries[id]?.hidden,
  nameOf: (id) => state.entries[id]?.name,
};
