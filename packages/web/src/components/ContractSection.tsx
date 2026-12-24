import { useEffect, useRef, useState } from 'react';

import type { ContractAmendmentSummary } from '../board/types';
import { useT, type PlainMessageKey } from '../i18n';
import { ContractAmendmentPanel } from './ContractAmendmentPanel';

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

function draftFrom(values: ContractValues): Record<ContractFieldKey, string> {
  return {
    outcome: values.outcome ?? '',
    scope: values.scope ?? '',
    constraints: values.constraints ?? '',
    acceptance: values.acceptance ?? '',
    verification: values.verification ?? '',
  };
}

/**
 * The work contract (INV-786). Committed contracts are human-owned: agents are
 * refused, so this is where a human rewrites them — or decides a change an
 * agent proposed (INV-869).
 */
export function ContractSection({
  values,
  committed,
  saving,
  onSave,
  amendment,
  onAcceptAmendment,
  onRejectAmendment,
}: {
  values: ContractValues;
  committed: boolean;
  saving: boolean;
  onSave: (changes: ContractValues) => Promise<void>;
  amendment?: ContractAmendmentSummary | null;
  onAcceptAmendment?: (id: string) => Promise<string | null>;
  onRejectAmendment?: (id: string, note: string) => Promise<string | null>;
}) {
  const t = useT();
  const [editing, setEditing] = useState(false);
  // A committed item without acceptance cannot be claimed, and only a person can add it (INV-836).
  const missingAcceptance = committed && !values.acceptance?.trim();
  const [draft, setDraft] = useState(() => draftFrom(values));
  const [errorKey, setErrorKey] = useState<PlainMessageKey | null>(null);
  const sectionRef = useRef<HTMLElement>(null);

  // Links to "/issue/:id#contract" (Work context, the board drawer) land here.
  useEffect(() => {
    if (window.location.hash === '#contract') sectionRef.current?.scrollIntoView?.({ block: 'start' });
  }, []);

  useEffect(() => {
    if (!editing) setDraft(draftFrom(values));
  }, [editing, values.outcome, values.scope, values.constraints, values.acceptance, values.verification]);

  async function save() {
    const changes = changedContractFields(values, draft);
    if (Object.keys(changes).length === 0) {
      setEditing(false);
      return;
    }
    if (committed && 'acceptance' in changes && !changes.acceptance) {
      setErrorKey('issue.contract.needsAcceptance');
      return;
    }
    setErrorKey(null);
    try {
      await onSave(changes);
      setEditing(false);
    } catch {
      // The caller reports why the save was refused.
    }
  }

  return (
    <section ref={sectionRef} className="issue-panel__section contract-section" id="contract" aria-label={t('issue.contract.title')}>
      <div className="contract-section__head">
        <h2 className="contract-section__title">{t('issue.contract.title')}</h2>
        {editing ? null : (
          <button type="button" className="ui-action ui-action--subtle" onClick={() => setEditing(true)}>
            {missingAcceptance ? t('issue.contract.addAcceptance') : t('issue.contract.edit')}
          </button>
        )}
      </div>
      {amendment && !editing && onAcceptAmendment && onRejectAmendment ? (
        <ContractAmendmentPanel amendment={amendment} onAccept={onAcceptAmendment} onReject={onRejectAmendment} />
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
                  value={draft[key]}
                  rows={key === 'acceptance' || key === 'scope' ? 3 : 2}
                  disabled={saving}
                  onChange={(event) => setDraft((current) => ({ ...current, [key]: event.target.value }))}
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
              onClick={() => {
                setDraft(draftFrom(values));
                setErrorKey(null);
                setEditing(false);
              }}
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
