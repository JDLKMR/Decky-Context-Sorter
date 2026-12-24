import { definePlugin } from '@decky/api';
import {
  afterPatch, ButtonItem, ConfirmModal, DialogButton, fakeRenderComponent, findModuleByExport, findVar,
  Focusable, PanelSection, PanelSectionRow, showModal, staticClasses, TextField, ToggleField,
} from '@decky/ui';
import { useEffect, useReducer, useRef, useState } from 'react';
import { FaEye, FaEyeSlash, FaPen, FaSortAmountDown, FaTrash } from 'react-icons/fa';
import { installHooks } from './hook';
import * as store from './store';

/** Steam's game context menu class: current clients first, then older ones. */
function findMenuClass(): any {
  try {
    const cls = findVar((v: any) => !!v?.prototype?.BuildManageSubmenu
      && !!(v.prototype.AddToFavorites || v.prototype.GetPrimaryActionMenuItem));
    if (cls) return cls;
  } catch (e) { console.debug('[Context Sorter] new-style lookup failed', e); }
  try {
    const mod = findModuleByExport((e: any) => e?.toString && e.toString().includes('().LibraryContextMenu'));
    const fn: any = Object.values(mod ?? {}).find((s: any) => s?.toString().includes('navigator:'));
    if (fn) return fakeRenderComponent(fn).type;
  } catch (e) { console.debug('[Context Sorter] old-style lookup failed', e); }
  return null;
}

const small = {
  minWidth: 0, flex: 1, padding: '6px 0', display: 'flex', justifyContent: 'center', alignItems: 'center',
};
const rowStyle = { display: 'flex', gap: '6px', marginBottom: '10px' };

function RenameModal({ id, closeModal }: { id: string; closeModal?: () => void }) {
  const entry = store.getState().entries[id];
  const [name, setName] = useState(entry.name ?? entry.label);
  return (
    <ConfirmModal
      strTitle={`Rename “${entry.label}”`}
      strDescription="Leave blank to restore the original name."
      strOKButtonText="Save"
      closeModal={closeModal}
      onOK={() => store.rename(id, name)}
    >
      <TextField value={name} onChange={(e) => setName(e.target.value)} />
    </ConfirmModal>
  );
}

function Content({ hooked }: { hooked: boolean }) {
  const [, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => store.subscribe(refresh), []);

  // Reordering can move the focused row in the page, which drops focus, so put it back afterwards.
  const rows = useRef(new Map<string, HTMLDivElement>());
  const refocus = useRef<{ id: string; by: -1 | 1 } | null>(null);
  const move = (id: string, by: -1 | 1) => {
    refocus.current = { id, by };
    store.move(id, by);
  };
  useEffect(() => {
    const target = refocus.current;
    if (!target) return;
    refocus.current = null;
    window.setTimeout(() => {
      const [up, down] = Array.from(rows.current.get(target.id)?.querySelectorAll('button') ?? []);
      const [same, other] = target.by < 0 ? [up, down] : [down, up];
      // At the top or bottom that arrow is disabled, so take the other one.
      (same?.disabled ? other : same)?.focus();
    }, 50);
  });

  const { enabled, entries, order } = store.getState();
  const unsorted = Object.keys(entries).filter((id) => !store.isSorted(entries[id]));
  const steam = unsorted.filter((id) => entries[id].native);
  const removed = unsorted.filter((id) => !entries[id].native);

  const note = (text: string) => <PanelSectionRow><div>{text}</div></PanelSectionRow>;
  const addRow = (id: string) => (
    <PanelSectionRow key={id}>
      <ButtonItem layout="below" label={entries[id].label} onClick={() => store.setIncluded(id, true)}>
        Add to Order
      </ButtonItem>
    </PanelSectionRow>
  );

  return (
    <>
      <PanelSection>
        {!hooked && note('Steam’s game menu was not found on this client, so nothing can be sorted.')}
        {!store.steamStringsAvailable() && note('Steam’s menu text could not be read. Add your plugin entries to the order by hand.')}
        <PanelSectionRow>
          <ToggleField label="Enabled" checked={enabled} onChange={store.setEnabled} />
        </PanelSectionRow>
        {!Object.keys(entries).length && note('Nothing detected yet. Open a game’s context menu, then come back here.')}
      </PanelSection>

      <PanelSection title="Order">
        {order.map((id, i) => (
          <PanelSectionRow key={id}>
            <div style={{ opacity: entries[id].hidden ? 0.5 : 1 }}>
              {i + 1}. {entries[id].name ?? entries[id].label}{entries[id].hidden && ' (Hidden)'}
            </div>
            <div ref={(el) => { if (el) rows.current.set(id, el); else rows.current.delete(id); }}>
              <Focusable style={rowStyle} flow-children="horizontal">
                <DialogButton style={small} disabled={i === 0} onClick={() => move(id, -1)}>▲</DialogButton>
                <DialogButton style={small} disabled={i === order.length - 1} onClick={() => move(id, 1)}>▼</DialogButton>
                <DialogButton style={small} onClick={() => showModal(<RenameModal id={id} />)}><FaPen /></DialogButton>
                <DialogButton style={small} onClick={() => store.setHidden(id, !entries[id].hidden)}>
                  {entries[id].hidden ? <FaEye /> : <FaEyeSlash />}
                </DialogButton>
                <DialogButton style={small} onClick={() => store.setIncluded(id, false)}><FaTrash /></DialogButton>
              </Focusable>
            </div>
          </PanelSectionRow>
        ))}
        {removed.map(addRow)}
      </PanelSection>

      {!!steam.length && <PanelSection title="Steam Entries">{steam.map(addRow)}</PanelSection>}

      <PanelSection>
        <PanelSectionRow>
          <ButtonItem layout="below" onClick={store.forgetAll}>Reset Detected Entries</ButtonItem>
        </PanelSectionRow>
      </PanelSection>
    </>
  );
}

export default definePlugin(() => {
  store.initStore();
  const menuClass = findMenuClass();
  const unhook = menuClass ? installHooks(menuClass, store.host, afterPatch as any) : null;
  if (!unhook) console.warn('[Context Sorter] game context menu not found');
  // Build the table of Steam's menu text ahead of time, not while the first menu is opening.
  const warmUp = window.setTimeout(store.steamStringsAvailable, 3000);

  return {
    name: 'Context Sorter',
    titleView: <div className={staticClasses.Title}>Context Sorter</div>,
    content: <Content hooked={!!unhook} />,
    icon: <FaSortAmountDown />,
    onDismount() { window.clearTimeout(warmUp); unhook?.(); },
  };
});
