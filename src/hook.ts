// Follows the game menu down through the components that draw it, sorting at each
// level. A child component renders only after its parent has finished, so every
// plugin patched into the parent has already added its entry, whatever order the
// plugins loaded in.
import { arrange, Host } from './menu';

type Unpatch = { unpatch(): void };
export type AfterPatch = (obj: any, prop: string, fn: (this: any, args: any[], ret: any) => any) => Unpatch;

const MEMO = Symbol.for('react.memo');
const FORWARD_REF = Symbol.for('react.forward_ref');
const MAX_DEPTH = 7;

export function installHooks(menuClass: any, host: Host, afterPatch: AfterPatch) {
  let active = true;
  const patches: Unpatch[] = [];
  const patched = new WeakSet<object>();
  const wrappers = new WeakMap<object, any>();

  const safeArrange = (children: any) => {
    try { arrange(children, host); } catch (e) { console.error('[Context Sorter]', e); }
  };

  const wrapFn = (fn: any, depth: number) => {
    let w = wrappers.get(fn);
    if (w) return w;
    w = function (this: any, props: any, ...rest: any[]) {
      if (active) safeArrange(props?.children);
      const ret = fn.call(this, props, ...rest);
      if (active) follow(ret, depth + 1);
      return ret;
    };
    Object.assign(w, fn);
    w.toString = () => fn.toString();
    wrappers.set(fn, w);
    wrappers.set(w, w);
    return w;
  };

  const wrapObject = (type: any, field: 'type' | 'render', depth: number) => {
    let w = wrappers.get(type);
    if (w) return w;
    w = { ...type, [field]: wrapFn(type[field], depth) };
    wrappers.set(type, w);
    wrappers.set(w, w);
    return w;
  };

  const patchClass = (cls: any, depth: number) => {
    if (patched.has(cls.prototype)) return;
    patched.add(cls.prototype);
    patches.push(afterPatch(cls.prototype, 'render', function (this: any, _args, ret) {
      if (active) {
        if (depth === 0) host.noteTitle(this.props?.overview?.display_name);
        safeArrange(this.props?.children);
        follow(ret, depth + 1);
      }
      return ret;
    }));
  };

  function follow(el: any, depth: number): void {
    if (!el?.props || depth > MAX_DEPTH) return;
    safeArrange(el.props.children);
    const type = el.type;
    if (typeof type === 'function' && type.prototype?.render) patchClass(type, depth);
    else if (Object.isFrozen(el)) return;
    else if (typeof type === 'function') el.type = wrapFn(type, depth);
    else if (type?.$$typeof === MEMO && typeof type.type === 'function' && !type.type.prototype?.render) {
      el.type = wrapObject(type, 'type', depth);
    } else if (type?.$$typeof === FORWARD_REF) el.type = wrapObject(type, 'render', depth);
    else follow(el.props.children, depth + 1); // fragment, provider or plain element
  }

  patchClass(menuClass, 0);

  return () => {
    active = false;
    patches.forEach((p) => p.unpatch());
  };
}
