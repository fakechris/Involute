import { useEffect, useRef, useState } from 'react';

import type { ContractAmendmentSummary } from '../board/types';
import { useT, type PlainMessageKey } from '../i18n';
import { useDraft } from '../lib/drafts';
import { ContractAmendmentPanel } from './ContractAmendmentPanel';
import { DraftNote } from './DraftNote';

export type ContractFieldKey = 'outcome' | 'scope' | 'constraints' | 'acceptance' | 'verification';

export type ContractValues = Partial<Record<ContractFieldKey, string | null>>;

export const CONTRACT_FIELDS: Array<{ key: ContractFieldKey; labelKey: PlainMessageKey; hintKey: PlainMessageKey }> = [
  { key: 'outcome', labelKey: 'issue.contract.outcome', hintKey: 'issue.contract.outcomeHint' },
  { key: 'scope', labelKey: 'issue.contract.scope', hintKey: 'issue.contract.scopeHint' },
  { key: 'constraints', labelKey: 'issue.contract.constraints', hintKey: 'issue.contract.constraintsHint' },
  { key: 'acceptance', labelKey: 'issue.contract.acceptance', hintKey: 'issue.contract.acceptanceHint' },
  { key: 'verification', labelKey: 'issue.contract.verification', hintKey: 'issue.contract.verificationHint' },
];

/** Only the fields that changed; a blank field is sent as null. */
export function changedContractFields(current: ContractValues, draft: Record<ContractFieldKey, string>): ContractValues {
  const changes: ContractValues = {};
  for (const { key } of CONTRACT_FIELDS) {
    const next = draft[key].trim();
    if (next !== (current[key] ?? '').trim()) {
      changes[key] = next === '' ? null : next;
    }
  }
  return changes;
}

/**
 * Only the fields a person changed, each with the text it replaces: a field
 * they left alone keeps following the contract, so saving never puts back an
 * old text someone else has since rewritten.
 */
type ContractDraft = Partial<Record<ContractFieldKey, { text: string; replaces: string }>>;

const NO_DRAFT: ContractDraft = {};

function withDraft(values: ContractValues, draft: ContractDraft): Record<ContractFieldKey, string> {
  const text = (key: ContractFieldKey) => draft[key]?.text ?? values[key] ?? '';
  return { outcome: text('outcome'), scope: text('scope'), constraints: text('constraints'), acceptance: text('acceptance'), verification: text('verification') };
}

/**
 * The work contract (INV-786). Committed contracts are human-owned: agents are
 * refused, so this is where a human rewrites them — or decides a change an
 * agent proposed (INV-869).
 */
export function ContractSection({
  workId,
  values,
  committed,
  saving,
  readOnly = false,
  onSave,
  amendment,
  onAcceptAmendment,
  onRejectAmendment,
  onDone,
}: {
  /** Whose contract this is: what is typed for one item stays with that item. */
  workId: string;
  values: ContractValues;
  committed: boolean;
  saving: boolean;
  /** The viewer may read this contract but not change it. */
  readOnly?: boolean;
  onSave: (changes: ContractValues) => Promise<void>;
  amendment?: ContractAmendmentSummary | null;
  onAcceptAmendment?: (id: string) => Promise<string | null>;
  onRejectAmendment?: (id: string, note: string) => Promise<string | null>;
  /** In a form of its own (a phone): it opens for editing, and this is called when it is saved or cancelled. */
  onDone?: () => void;
}) {
  const t = useT();
  const [draft, setDraft] = useDraft<ContractDraft>(`contract:${workId}`, NO_DRAFT);
  // The item being edited, not a yes or no: Prev / Next shows another item in
  // this same section, and its contract must not open with these texts.
  const [editingId, setEditingId] = useState<string | null>(onDone ? workId : null);
  const hasDraft = Object.keys(draft).length > 0;
  const editing = !readOnly && (editingId === workId || hasDraft);
  const shown = withDraft(values, draft);
  const changedMeanwhile = CONTRACT_FIELDS.filter(({ key }) => draft[key] && draft[key].replaces !== (values[key] ?? ''));
  // A committed item without acceptance cannot be claimed, and only a person can add it (INV-836).
  const missingAcceptance = committed && !values.acceptance?.trim();
  const [errorKey, setErrorKey] = useState<PlainMessageKey | null>(null);
  const sectionRef = useRef<HTMLElement>(null);

  // Links to "/issue/:id#contract" (Work context, the board drawer) land here.
  useEffect(() => {
    if (window.location.hash === '#contract') sectionRef.current?.scrollIntoView?.({ block: 'start' });
  }, []);

  useEffect(() => setErrorKey(null), [workId]);

  function close() {
    setDraft(NO_DRAFT);
    setErrorKey(null);
    setEditingId(null);
    onDone?.();
  }

  async function save() {
    const changes = changedContractFields(values, shown);
    if (Object.keys(changes).length === 0) {
      close();
      return;
    }
    if (committed && 'acceptance' in changes && !changes.acceptance) {
      setErrorKey('issue.contract.needsAcceptance');
      return;
    }
    setErrorKey(null);
    try {
      await onSave(changes);
      close();
    } catch {
      // The caller reports why the save was refused.
    }
  }

  return (
    <section ref={sectionRef} className="issue-panel__section contract-section" id="contract" aria-label={t('issue.contract.title')}>
      {onDone ? null : <div className="contract-section__head">
        <h2 className="contract-section__title">{t('issue.contract.title')}</h2>
        {editing ? null : (
          <button type="button" className="ui-action ui-action--subtle" disabled={readOnly} onClick={() => setEditingId(workId)}>
            {missingAcceptance ? t('issue.contract.addAcceptance') : t('issue.contract.edit')}
          </button>
        )}
      </div>}
      {amendment && onAcceptAmendment && onRejectAmendment ? (
        <fieldset className="observation-fieldset" disabled={readOnly}>
          <ContractAmendmentPanel key={amendment.id} amendment={amendment} onAccept={onAcceptAmendment} onReject={onRejectAmendment} />
        </fieldset>
      ) : null}
      {missingAcceptance && !editing ? (
        <p role="status" className="contract-section__missing">
          {t('issue.contract.missingAcceptance')}
        </p>
      ) : null}
      {editing ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 8 }}>
          {committed ? (
            <p className="issue-panel__inline-hint" style={{ margin: 0 }}>
              {t('issue.contract.committedHint')}
            </p>
          ) : null}
          {changedMeanwhile.length > 0 ? (
            <DraftNote tone="warn">
              {t('issue.draft.contractChanged', { fields: changedMeanwhile.map(({ labelKey }) => t(labelKey)).join(t('common.form.separator')) })}
            </DraftNote>
          ) : null}
          {CONTRACT_FIELDS.map(({ key, labelKey, hintKey }) => {
            const label = t(labelKey);
            return (
              <label key={key} className="observation-field">
                <span>
                  {label}
                  {committed && key === 'acceptance' ? ' *' : ''}
                </span>
                <textarea
                  aria-label={t('issue.contract.fieldAria', { field: label })}
                  placeholder={t(hintKey)}
                  value={shown[key]}
                  rows={key === 'acceptance' || key === 'scope' ? 3 : 2}
                  disabled={saving}
                  autoFocus={Boolean(onDone) && key === 'acceptance'}
                  onChange={(event) => {
                    const text = event.target.value;
                    setDraft((current) => ({ ...current, [key]: { text, replaces: current[key]?.replaces ?? values[key] ?? '' } }));
                  }}
                />
              </label>
            );
          })}
          {errorKey ? (
            <p role="alert" className="issue-panel__inline-hint" style={{ margin: 0, color: 'var(--danger)' }}>
              {t(errorKey)}
            </p>
          ) : null}
          <div style={{ display: 'flex', gap: 6 }}>
            <button type="button" className="ui-action ui-action--accent" disabled={saving} onClick={() => void save()}>
              {t('issue.contract.save')}
            </button>
            <button
              type="button"
              className="ui-action ui-action--subtle"
              disabled={saving}
              onClick={close}
            >
              {t('common.cancel')}
            </button>
          </div>
        </div>
      ) : (
        <dl className="observation-contract observation-contract--stack" style={{ marginTop: 8 }}>
          {CONTRACT_FIELDS.map(({ key, labelKey }) => (
            <div key={key} className="observation-contract__item">
              <dt>{t(labelKey)}</dt>
              <dd style={{ whiteSpace: 'pre-wrap' }}>{values[key]?.trim() ? values[key] : '—'}</dd>
            </div>
          ))}
        </dl>
      )}
    </section>
  );
}
