// Pure menu logic: no Decky imports, so it can be tested in Node.
export interface Seen { id: string; label: string; native: boolean }

export interface Host {
  isSteamLabel(label: string): boolean;
  /** Brings the game titles isGameTitle() knows about up to date. */
  refreshTitles(): void;
  isGameTitle(label: string): boolean;
  noteTitle(title: unknown): void;
  steamText(token: string): string;
  record(seen: Seen[]): void;
  /** Ordered ids of the entries to sort, or null when sorting is off. */
  order(): string[] | null;
  isHidden(id: string): boolean;
  /** The user's own name for an entry, if it has one. */
  nameOf(id: string): string | undefined;
}

const FRAGMENT = Symbol.for('react.fragment');
const isEl = (n: any): boolean => !!n && typeof n === 'object' && !!n.$$typeof && !!n.props;

function isProperties(n: any, depth = 0): boolean {
  if (depth > 4) return false;
  if (Array.isArray(n)) return n.some((c) => isProperties(c, depth + 1));
  if (!isEl(n)) return false;
  return n.key === 'properties'
    || !!n.props.onSelected?.toString().includes('AppProperties')
    || isProperties(n.props.children, depth + 1);
}

/** The array holding the menu entries: the first one with "Properties..." as a member. */
function findList(arr: any[], parents: any[][] = []): { list: any[]; parents: any[][] } | null {
  if (arr.some((n) => isEl(n) && isProperties(n))) return { list: arr, parents };
  for (const child of arr) {
    if (!Array.isArray(child)) continue;
    const found = findList(child, [...parents, arr]);
    if (found) return found;
  }
  return null;
}

/**
 * A Fragment, or the wrapper Steam puts around "Developer" + "Properties...".
 * Its members are entries in their own right.
 */
function isGroup(n: any): boolean {
  if (!isEl(n)) return false;
  return n.type === FRAGMENT
    || (!n.props.onSelected && !n.props.label && n.key !== 'properties' && isProperties(n.props.children));
}

function leaves(nodes: any[], out: any[] = []): any[] {
  for (const n of nodes) {
    if (Array.isArray(n)) leaves(n, out);
    else if (isGroup(n)) leaves([n.props.children], out);
    else out.push(n);
  }
  return out;
}

// First entry of an opened-up Properties section, so that deeper levels still know where it starts.
const sectionHeads = new WeakSet<object>();

function textOf(n: any, depth = 0): string {
  if (depth > 3) return '';
  if (typeof n === 'string' || typeof n === 'number') return String(n);
  if (Array.isArray(n)) return n.map((c) => textOf(c, depth + 1)).join('');
  return isEl(n) ? textOf(n.props.children, depth + 1) : '';
}

/**
 * Steam's "Developer" submenu is a component with no key, text or label of its
 * own: it draws its heading itself, so the name has to be read from its code.
 */
export function headingToken(type: any): string | null {
  const fn = typeof type === 'function' ? type : type?.type;
  if (typeof fn !== 'function') return null;
  return fn.toString().match(/label:\s*(?:\(0,\s*[\w$.]+\)|[\w$.]+)\(\s*["'`](#\w+)["'`]/)?.[1] ?? null;
}

export function describe(n: any, host: Host): Seen | null {
  // A renamed entry is still identified by what it was before.
  if (isEl(n) && n.props.sorterOriginal) n = n.props.sorterOriginal;
  // Host elements (a heading div, say) are never menu entries.
  if (!isEl(n) || typeof n.type === 'string' || isGroup(n)) return null;
  const text = (typeof n.props.label === 'string' ? n.props.label : textOf(n.props.children)).trim();
  // Keys that end in an app id must still match across games.
  const key = typeof n.key === 'string' ? n.key.replace(/[-_:.]?\d{4,}$/, '') : '';
  if (!key && !text) {
    const token = headingToken(n.type);
    // Anything else here is a separator or an anonymous wrapper.
    return token ? { id: `steam:${token}`, label: host.steamText(token), native: true } : null;
  }
  if (text && host.isGameTitle(text)) return null; // the menu's own heading
  const source: string = n.props.onSelected?.toString() ?? '';
  const native = !text || isProperties(n) || source.includes('launchSource') || host.isSteamLabel(text);
  return { id: key ? `key:${key}` : `label:${text}`, label: text || key, native };
}

/** Flattens nested arrays, and opens a group only when that is needed to sort it. */
function flatten(nodes: any[], isPicked: (n: any) => boolean, out: any[] = []): any[] {
  for (const n of nodes) {
    if (Array.isArray(n)) flatten(n, isPicked, out);
    else if (isGroup(n) && (!isProperties(n) || leaves([n]).some(isPicked))) {
      const start = out.length;
      flatten([n.props.children], isPicked, out);
      if (isProperties(n) && isEl(out[start])) sectionHeads.add(out[start]);
    } else out.push(n);
  }
  return out;
}

// A hidden entry stays in the menu's array with its key and props, but draws nothing.
// Removing it would break plugins that look for "Properties..." to place their own.
const blanks = new WeakMap<object, any>();
const isConcealed = (n: any): boolean => !!n?.type?.isConcealed;

function conceal(el: any): any {
  if (isConcealed(el)) return el;
  let blank = blanks.get(el.type);
  if (!blank) {
    const source = el.type.type ?? el.type.render ?? el.type;
    // Keeps the original source readable, which headingToken() relies on.
    blank = Object.assign(() => null, { isConcealed: true, toString: () => String(source) });
    blanks.set(el.type, blank);
  }
  return { ...el, type: blank, ref: null };
}

const MEMO = Symbol.for('react.memo');
const FORWARD_REF = Symbol.for('react.forward_ref');
// Cached so that a renamed component keeps its identity (and focus) between renders.
const renamers = new WeakMap<object, Map<string, any>>();

/** Puts `name` in place of the first piece of text and blanks the rest, leaving icons alone. */
function swapText(node: any, name: string, seen: { done: boolean }, depth = 0): any {
  if (depth > 3) return node;
  if (typeof node === 'string' || typeof node === 'number') {
    if (!String(node).trim()) return node;
    const text = seen.done ? '' : name;
    seen.done = true;
    return text;
  }
  if (Array.isArray(node)) return node.map((c) => swapText(c, name, seen, depth + 1));
  if (!isEl(node)) return node;
  const children = swapText(node.props.children, name, seen, depth + 1);
  return children === node.props.children ? node : { ...node, props: { ...node.props, children } };
}

function renamedType(type: any, name: string, depth: number): any {
  if (!type || (typeof type !== 'function' && typeof type !== 'object')) return null;
  let byName = renamers.get(type);
  if (!byName) renamers.set(type, byName = new Map());
  if (byName.has(name)) return byName.get(name);
  const wrap = (fn: any) => (...args: any[]) => relabel(fn(...args), name, depth + 1);
  let out: any = null;
  if (typeof type === 'function' && type.prototype?.render) {
    out = class extends type { render() { return relabel(super.render(), name, depth + 1); } };
  } else if (typeof type === 'function') {
    out = Object.assign(wrap(type), type);
  } else if (type.$$typeof === MEMO) {
    const inner = renamedType(type.type, name, depth);
    out = inner && { ...type, type: inner };
  } else if (type.$$typeof === FORWARD_REF) {
    out = { ...type, render: wrap(type.render) };
  }
  // Keeps the original source readable, which headingToken() and conceal() rely on.
  if (typeof out === 'function') out.toString = () => String(type);
  byName.set(name, out);
  return out;
}

function relabel(el: any, name: string, depth = 0): any {
  if (!isEl(el)) return el;
  const { label, children } = el.props;
  if (typeof label === 'string') return { ...el, props: { ...el.props, label: name } };
  if (textOf(children).trim()) {
    return { ...el, props: { ...el.props, children: swapText(children, name, { done: false }) } };
  }
  if (depth > 5) return el;
  // It draws its own text, so rename what it renders.
  const type = renamedType(el.type, name, depth);
  if (type) return { ...el, type };
  return isEl(children) ? { ...el, props: { ...el.props, children: relabel(children, name, depth + 1) } } : el;
}

function applyName(n: any, host: Host, identify: (n: any) => Seen | null): any {
  const original = n.props.sorterOriginal ?? n;
  const seen = identify(original);
  const name = seen && host.nameOf(seen.id);
  if (!name) return original;
  const renamed = relabel(original, name);
  return { ...renamed, props: { ...renamed.props, sorterOriginal: original } };
}

export function arrange(children: any, host: Host): void {
  if (!Array.isArray(children)) return;
  const found = findList(children);
  if (!found) return; // not a game menu

  const { list, parents } = found;
  host.refreshTitles();
  // Sorting asks what each entry is many times over, so work it out only once.
  const known = new Map<any, Seen | null>();
  const identify = (n: any): Seen | null => {
    let seen = known.get(n);
    if (seen === undefined) known.set(n, seen = describe(n, host));
    return seen;
  };
  // Entries a plugin appended beside the list rather than inside it.
  const outside = parents.flatMap((p) => p.filter((n) =>
    isEl(n) && !isProperties(n) && (n.props.onSelected || n.props.onClick || n.key != null)));
  host.record([...leaves(list), ...outside]
    .map(identify).filter((s): s is Seen => !!s));

  const order = host.order();
  if (!order) return;
  const rank = (n: any): number => {
    const seen = identify(n);
    return seen ? order.indexOf(seen.id) : -1;
  };
  const flat = flatten(list, (n) => rank(n) >= 0);
  const picked = [...flat, ...outside].filter((n) => rank(n) >= 0).sort((a, b) => rank(a) - rank(b));
  if (!picked.length) return;
  const hidden = (n: any): boolean => {
    const seen = identify(n);
    return !!seen && host.isHidden(seen.id);
  };

  const rest = flat.filter((n) => rank(n) < 0);
  // The sorted block goes above the Properties section, or at the end if
  // "Properties..." is itself one of the sorted entries and on show.
  let section = flat.findIndex((n) => isEl(n) && sectionHeads.has(n));
  if (section < 0) section = flat.findIndex((n) => isProperties(n));
  const at = section < 0 || picked.some((n) => isProperties(n) && !hidden(n))
    ? rest.length
    : flat.slice(0, section).filter((n) => rank(n) < 0).length;
  rest.splice(at, 0, ...picked.map((n) => (hidden(n) ? conceal(n) : applyName(n, host, identify))));
  // Drop the line above "Properties..." if hiding has left nothing under it.
  const line = rest.findIndex((n) => isEl(n) && sectionHeads.has(n) && !identify(n));
  if (line >= 0 && !rest.slice(line + 1).some((n) => isEl(n) && !isConcealed(n))) {
    rest[line] = conceal(rest[line]);
  }
  for (const p of parents) {
    for (let i = p.length - 1; i >= 0; i--) if (picked.includes(p[i])) p.splice(i, 1);
  }
  list.splice(0, list.length, ...rest);
}
