import { useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

import { formatNumber, useT } from '../i18n';
import { TextInput } from './controls';
import { DialogShell } from './DialogShell';
import { IcoCheck, IcoMore } from './Icons';
import { Btn } from './Primitives';

/** From this many options on, a sheet can be searched. */
export const OPTIONS_TO_SEARCH = 9;

/** One line of a sheet that opens from the bottom of a phone (INV-1385). `chosen` is for a choice; an action leaves it out. */
export function SheetOption({ icon, chosen, count, danger = false, onClick, children }: { icon?: ReactNode; chosen?: boolean | undefined; count?: number | undefined; danger?: boolean | undefined; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" className={`phone-sheet__option${danger ? ' phone-sheet__option--danger' : ''}`} aria-pressed={chosen} onClick={onClick}>
      {/* The name is beside it: said once. */}
      {icon ? <span className="phone-sheet__icon" aria-hidden="true">{icon}</span> : null}
      <span className="phone-sheet__name">{children}</span>
      {count === undefined ? null : <span className="phone-sheet__count">{formatNumber(count)}</span>}
      {chosen ? <IcoCheck size={18} /> : null}
    </button>
  );
}

export interface SheetChoice {
  key: string;
  label: string;
  icon?: ReactNode;
  chosen?: boolean | undefined;
  danger?: boolean | undefined;
  onPick: () => void;
}

/** For a sheet that opens from inside a row or a bar: it lies over the whole screen, not only over the part it came from. */
export function OverScreen({ children }: { children: ReactNode }) {
  return createPortal(children, document.body);
}

/** A sheet that is one list: a choice for one property, or a page's menu. Picking closes it. */
export function OptionSheet({ title, eyebrow, choices, empty, note, onClose }: { title: string; eyebrow?: ReactNode; choices: readonly SheetChoice[]; /** Said when there is nothing to pick. */ empty?: ReactNode; /** Under the list: more is on its way, or did not load. */ note?: ReactNode; onClose: () => void }) {
  const t = useT();
  const [search, setSearch] = useState('');
  const needle = search.trim().toLowerCase();
  const shown = needle ? choices.filter((choice) => choice.label.toLowerCase().includes(needle)) : choices;
  return (
    <DialogShell variant="sheet" title={title} eyebrow={eyebrow} onClose={onClose}>
      {choices.length >= OPTIONS_TO_SEARCH ? (
        <TextInput type="search" aria-label={t('issue.phone.searchOptions')} placeholder={t('issue.phone.searchOptions')} value={search} onChange={(event) => setSearch(event.target.value)} />
      ) : null}
      <ul className="phone-sheet__options">
        {shown.map((choice) => (
          <li key={choice.key}>
            <SheetOption icon={choice.icon} chosen={choice.chosen} danger={choice.danger} onClick={() => { onClose(); choice.onPick(); }}>{choice.label}</SheetOption>
          </li>
        ))}
        {shown.length === 0 ? <li className="phone-sheet__none">{choices.length === 0 && empty ? empty : t('issue.phone.noOption')}</li> : null}
      </ul>
      {note}
    </DialogShell>
  );
}

/** The "⋯" of a row or a bar on a phone: what can be done with it, in a sheet. */
export function SheetMenu({ label, eyebrow, choices }: { label: string; eyebrow?: ReactNode; choices: readonly SheetChoice[] }) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement | null>(null);
  // What a choice opens gives the focus back to this button, not to a line of the sheet that is gone by then.
  const picks = choices.map((choice) => ({ ...choice, onPick: () => { button.current?.focus({ preventScroll: true }); choice.onPick(); } }));
  return (
    <>
      <Btn variant="ghost" icon={<IcoMore size={20} />} aria-label={label} aria-haspopup="dialog" onClick={(event) => { button.current = event.currentTarget; setOpen(true); }} />
      {open ? <OverScreen><OptionSheet title={label} eyebrow={eyebrow} choices={picks} onClose={() => setOpen(false)} /></OverScreen> : null}
    </>
  );
}
