import { useQuery } from '@apollo/client/react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';

import { formatDate, priorityLabel, stateLabel, useT } from '../i18n';
import { commitBlockerText } from '../work/commit-blockers';
import { WORK_PREVIEWS_QUERY } from '../work/queries';
import type { WorkPreviewsQueryData, WorkPreviewsQueryVariables, WorkUserSummary } from '../work/types';
import { isWorkIdentifier, workReferenceKey } from '../work/work-reference';
import { AttachmentChips } from './AttachmentChips';
import { CANDIDATE_FIELD_LABELS, isSnoozed, ParentField, useCandidateForm, type CandidateDone, type CandidateField } from './candidate-form';
import { resolutionLabel, ResolutionSelect } from './CloseReasonDialog';
import { Select, TextArea, TextInput } from './controls';
import { actorName, blockerWarnings, DecisionArticle, DecisionBar, DecisionComments, onOneLine, readAgain, useDecisionKeys, useDecisionWork, useFocusOnce, waitingMention, type DecisionOutcome, type DecisionProps } from './DecisionFrame';
import { DialogFields } from './DialogFields';
import { DraftNote } from './DraftNote';
import { MarkdownRenderer } from './MarkdownRenderer';
import { Btn } from './Primitives';
import { EmptyState } from './status';
import { TriageSuggestions } from './TriageSuggestions';

type Missing = 'acceptance' | 'parent' | 'owner' | 'priority' | 'fields' | 'resolution' | 'duplicateOf' | 'reason';

/**
 * A proposal, decided on one page (INV-1092): what it is, when it is done,
 * what committing it needs, and the comments. Commit, Decline and Snooze can
 * be undone; closing it as a duplicate of another item links the two and
 * cannot, so it names that item first and asks for a second press. Text typed
 * for this proposal elsewhere and not sent goes with a commit, so it is open here.
 */
export function CandidateDecision({ item, viewer, outcome, nextLabel, onDecided, onNext, refresh, onRefused, humans, states }: DecisionProps & {
  humans: WorkUserSummary[];
  states: Array<{ id: string; name: string; type: string }>;
}) {
  const t = useT();
  const about = useDecisionWork(item, refresh, { withRuns: false });
  const { listed: candidate, reload } = about;
  const decided = outcome !== null;

  const form = useCandidateForm({ candidate, humans, states, quiet: true, onDone, onRefused });
  const { isBug, pendingAction, resolution, reason, acceptance, missingFields, error } = form;
  const readOnly = about.readOnly || form.readOnly;
  const [mode, setMode] = useState<'decline' | 'snooze' | null>(() => (reason.trim() ? 'decline' : null));
  const [editing, setEditing] = useState(false);
  /** Fields that stay open while they are typed in, also when the text is back to what it was. */
  const [opened, setOpened] = useState<CandidateField[]>([]);
  const [missing, setMissing] = useState<Missing | null>(null);
  /** Where the cursor goes: what is missing, or the first field of what was just opened. */
  const [goTo, setGoTo] = useState<Missing | 'snooze' | null>(null);
  const [armed, setArmed] = useState(false);
  const { field, focusSoon } = useFocusOnce<HTMLDivElement>();
  // The queue holds the whole proposal, so nothing has to load before it is decided.
  const cannotDecide = readOnly || decided || pendingAction !== null;

  const canType = !readOnly && !decided;
  const unsent = canType ? form.unsent : [];
  const isOpen = (field: CandidateField) => canType && (opened.includes(field) || unsent.some(([name]) => name === field));
  const type = (field: CandidateField, text: string) => {
    setOpened((current) => (current.includes(field) ? current : [...current, field]));
    form.editField(field, text);
  };
  const drop = (field: CandidateField) => {
    setOpened((current) => current.filter((name) => name !== field));
    form.dropField(field);
  };

  /** What this person's text replaces, for a field whose text here is not the proposal's. */
  const says = (field: CandidateField) => (unsent.some(([name]) => name === field) && candidate[field]?.trim() ? (
    <div role="group" aria-label={t('attention.candidate.proposalSays')}>
      <p className="observation-card__meta">{t('attention.candidate.proposalSays')}</p>
      <MarkdownRenderer content={candidate[field]!} clamp={6} size="sm" />
    </div>
  ) : null);

  // The contract that was committed stays on screen with the result.
  const [committed, setCommitted] = useState<Record<CandidateField, string> | null>(null);
  const textOf = (field: CandidateField) => (decided && committed ? committed[field] : candidate[field] ?? '');
  useEffect(() => {
    if (decided) return;
    setCommitted(null);
    form.giveBackDraft();
  }, [decided]);

  // Commit refuses an empty acceptance and a placeholder; typing another text clears that.
  const acceptanceRefused = !acceptance.trim()
    || ((candidate.commitBlockers ?? []).some((blocker) => blocker.code === 'MISSING_ACCEPTANCE') && acceptance.trim() === (candidate.acceptance ?? '').trim());
  const typedOther = resolution === 'DUPLICATE' ? form.duplicateOfId.trim() : '';
  const duplicate = Boolean(typedOther);
  // Closing it as a duplicate stands, so the page says which item that is before it can be done.
  const others = useQuery<WorkPreviewsQueryData, WorkPreviewsQueryVariables>(WORK_PREVIEWS_QUERY, { variables: { identifiers: [typedOther] }, skip: !isWorkIdentifier(typedOther) });
  const found = duplicate ? others.data?.issuePreviews.find((entry) => workReferenceKey(entry.reference) === workReferenceKey(typedOther)) ?? null : null;
  const other = found && found.id !== candidate.id ? found : null;
  const otherSays = !duplicate ? null
    : other ? `${other.identifier} · ${other.title} · ${stateLabel({ name: other.stateName, type: other.stateType })}`
    : found ? t('attention.candidate.duplicateSelf')
    : others.loading ? t('attention.candidate.duplicateLooking')
    : others.error ? t('attention.candidate.duplicateNotChecked')
    : t('attention.candidate.duplicateUnknown');

  function onDone(done: CandidateDone) {
    if (done.kind === 'linked' || done.kind === 'woken') {
      void reload().catch(() => undefined);
      return;
    }
    const { identifier } = candidate;
    const said: Pick<DecisionOutcome, 'badge' | 'title' | 'detail'> = done.kind === 'committed' ? {
      badge: 'attention.item.committed',
      title: (say) => say('attention.candidate.committed', { identifier }),
      detail: (say) => say('review.finished.assignee', { who: actorName(humans.find((user) => user.id === done.assigneeId) ?? candidate.assignee) ?? say('review.finished.nobody') }),
    } : done.kind === 'declined' ? {
      badge: 'attention.item.declined',
      title: (say) => say('attention.candidate.declined', { identifier, resolution: resolutionLabel(done.resolution) ?? '' }),
      detail: (say) => (done.reason ? say('review.finished.yourReason', { reason: onOneLine(done.reason) }) : ''),
    } : done.kind === 'duplicate' ? {
      badge: 'attention.item.closed',
      title: (say) => say('attention.candidate.duplicate', { identifier, other: done.of }),
      detail: (say) => say('review.finished.final'),
    } : {
      badge: 'attention.item.snoozed',
      title: (say) => say('attention.candidate.snoozed', { identifier, date: done.until ? formatDate(done.until) : '' }),
      detail: () => '',
    };
    if (done.kind === 'committed') setCommitted({ ...form.contract, acceptance });
    setMode(null);
    setEditing(false);
    setOpened([]);
    onDecided({ ...said, revision: done.revision, final: done.kind === 'duplicate', undoId: done.undoId });
    readAgain(refresh);
  }

  function commit() {
    if (cannotDecide || form.unfixable.length > 0 || isSnoozed(candidate)) return;
    const first: Missing | null = acceptanceRefused ? 'acceptance'
      : form.missingParent && !form.parentChoice ? 'parent'
      : form.missingOwner ? 'owner'
      : form.needsPriority ? 'priority'
      : missingFields.length ? 'fields'
      : null;
    setMissing(first);
    setGoTo(first);
    if (!first) {
      void form.handleCommit();
      return;
    }
    if (first === 'acceptance') setEditing(true);
    focusSoon();
  }

  function decline() {
    if (cannotDecide) return;
    const first: Missing | null = !resolution ? 'resolution' : duplicate && !other ? 'duplicateOf' : !duplicate && form.needsReason ? 'reason' : null;
    setMissing(first);
    setGoTo(first);
    if (first) {
      focusSoon();
      return;
    }
    if (!other) {
      void form.handleReject();
      return;
    }
    if (!armed) {
      setArmed(true);
      return;
    }
    setArmed(false);
    void form.handleMarkDuplicate(other.id);
  }

  function open(next: 'decline' | 'snooze') {
    if (cannotDecide) return;
    setMissing(null);
    setArmed(false);
    setMode(next);
    setGoTo(next === 'snooze' ? 'snooze' : resolution ? 'reason' : 'resolution');
    focusSoon();
  }

  function close() {
    setMode(null);
    setMissing(null);
    setArmed(false);
  }

  useDecisionKeys(item.id, {
    main: () => { if (!mode) commit(); },
    other: () => open('decline'),
    snooze: () => { if (!cannotDecide && !mode) void form.handleSnooze(7); },
  });

  // Written before this page was opened, on Candidates say: whoever opens it need not remember that.
  const left = unsent.filter(([name]) => !opened.includes(name));
  const waiting = waitingMention(about, viewer?.id);
  const warnings: Array<{ key: string; text: ReactNode }> = [
    ...form.unfixable.map((blocker) => ({ key: blocker.code, text: commitBlockerText(blocker) })),
    ...(waiting ? [{ key: 'mention', text: t('review.finished.warn.mention', { who: actorName(waiting.user) ?? t('graph.context.someone') }) }] : []),
    ...blockerWarnings(about, t),
    ...(left.length ? [{ key: 'unsent', text: t('attention.candidate.unsent', { fields: left.map(([, label]) => t(label)).join(t('common.form.separator')) }) }] : []),
  ];
  const otherFields = CANDIDATE_FIELD_LABELS.filter(([name]) => name !== 'acceptance');
  const written = otherFields.filter(([name]) => isOpen(name));
  const rest = otherFields.filter(([name]) => !isOpen(name) && textOf(name).trim());
  const here = (name: Missing | 'snooze') => (goTo === name ? { ref: field } : {});
  const need = missing === 'acceptance' ? t('attention.candidate.need.acceptance')
    : missing === 'parent' ? t('candidates.card.commitNeedParent')
    : missing === 'owner' ? t('candidates.card.commitNeedOwner')
    : missing === 'priority' ? t('candidates.card.commitNeedPriority')
    : missing === 'fields' ? t('candidates.card.commitNeedFields', { fields: missingFields.join(', ') })
    : missing === 'resolution' ? t('candidates.card.rejectNeedResolution')
    : missing === 'duplicateOf' ? (other ? null : otherSays)
    : missing === 'reason' ? t('review.finished.reasonFirst')
    : null;

  return (
    <DecisionArticle
      item={item}
      about={about}
      label={t('candidates.card.label', { identifier: candidate.identifier })}
      ask={t(isBug ? 'attention.candidate.askBug' : 'attention.candidate.ask')}
      assignee={false}
      warnings={warnings}
      onEscape={mode && !decided ? close : undefined}
      bar={(
        <DecisionBar
          label={t('attention.decision.yours')}
          outcome={outcome}
          nextLabel={nextLabel}
          onNext={onNext}
          readOnly={readOnly}
          error={error}
          onShowNewest={() => void reload().then(() => form.setError(null), () => undefined)}
          form={mode === 'decline' ? (
            <div className="finished-review__return">
              <div className="decision-fields">
                <div {...here('resolution')} className="finished-review__reason">
                  <span>{t('attention.candidate.whyDecline')}</span>
                  <ResolutionSelect
                    ariaLabel={t('attention.candidate.whyDecline')}
                    value={resolution}
                    onChange={(value) => { form.setResolution(value); setMissing(null); setArmed(false); }}
                  />
                </div>
                {resolution === 'DUPLICATE' ? (
                  <div {...here('duplicateOf')} className="finished-review__reason">
                    <span id={`other-${candidate.id}`}>{t('attention.candidate.duplicateOf')}</span>
                    <TextInput
                      aria-labelledby={`other-${candidate.id}`}
                      aria-describedby={`other-is-${candidate.id}`}
                      value={form.duplicateOfId}
                      readOnly={pendingAction !== null}
                      placeholder={t('attention.candidate.duplicateHint')}
                      onChange={(event) => { form.setDuplicateOfId(event.target.value.trim()); setMissing(null); setArmed(false); }}
                    />
                  </div>
                ) : null}
              </div>
              {resolution === 'DUPLICATE' ? (
                <p id={`other-is-${candidate.id}`} className="observation-card__meta" role="status">
                  {otherSays}
                  {duplicate && others.error && !others.loading ? <Btn size="sm" variant="ghost" onClick={() => void others.refetch().catch(() => undefined)}>{t('common.retry')}</Btn> : null}
                </p>
              ) : null}
              {duplicate ? null : (
                <div {...here('reason')} className="finished-review__reason">
                  <span id={`why-${candidate.id}`}>{t(isBug ? 'attention.candidate.reason' : 'attention.candidate.reasonOptional')}</span>
                  <TextArea
                    rows={2}
                    aria-labelledby={`why-${candidate.id}`}
                    value={reason}
                    readOnly={pendingAction !== null}
                    onChange={(event) => { const { value } = event.target; form.setDraft((current) => ({ ...current, reason: value })); setMissing(null); }}
                    onKeyDown={(event) => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) { event.preventDefault(); if (!event.repeat) decline(); } }}
                  />
                </div>
              )}
            </div>
          ) : null}
          loud={Boolean(need) || armed}
          say={need ? <strong>{need}</strong>
            : armed && other ? <strong>{t('attention.candidate.againDuplicate', { identifier: candidate.identifier, other: other.identifier, title: other.title })}</strong>
            : mode === 'snooze' ? t('attention.candidate.saySnooze')
            : mode === 'decline' ? t(duplicate ? 'attention.candidate.sayDuplicate' : 'attention.candidate.sayDecline')
            : form.unfixable.length ? t('attention.candidate.sayBlocked')
            : t('attention.candidate.sayCommit')}
          buttons={mode === 'decline' ? (
            <>
              <Btn size="md" variant="ghost" onClick={close}>{t('common.cancel')}</Btn>
              <Btn size="md" variant="accent" disabled={cannotDecide} onClick={decline}>
                {pendingAction === 'reject' || pendingAction === 'duplicate' ? t('candidates.card.declining') : t(duplicate ? 'attention.candidate.closeDuplicate' : 'candidates.card.decline')}
              </Btn>
            </>
          ) : mode === 'snooze' ? (
            <>
              <Btn size="md" variant="ghost" onClick={close}>{t('common.cancel')}</Btn>
              <span {...here('snooze')} className="finished-review__buttons">
                <Btn size="md" variant="subtle" disabled={cannotDecide} onClick={() => void form.handleSnooze(7)}>{t.plural('attention.candidate.days', 7)}</Btn>
                <Btn size="md" variant="subtle" disabled={cannotDecide} onClick={() => void form.handleSnooze(30)}>{t.plural('attention.candidate.days', 30)}</Btn>
              </span>
            </>
          ) : (
            <>
              <Btn size="md" variant="ghost" disabled={cannotDecide} onClick={() => open('snooze')}>{t('attention.candidate.snooze')}</Btn>
              <Btn size="md" variant="subtle" kbd="R" disabled={cannotDecide} onClick={() => open('decline')}>{t('attention.candidate.decline')}</Btn>
              <Btn size="md" variant="accent" kbd="A" disabled={cannotDecide || form.unfixable.length > 0} onClick={commit}>
                {pendingAction === 'commit' ? t('candidates.card.committing') : t('candidates.card.commit')}
              </Btn>
            </>
          )}
        />
      )}
    >
      <AttachmentChips files={candidate.attachments ?? []} label={t('candidates.card.files', { identifier: candidate.identifier })} />
      <div className="finished-review__columns">
        <section className="finished-review__asked" aria-label={t('issue.contract.acceptance')}>
          <h3>
            {t('issue.contract.acceptance')}
            {canType && !editing && !isOpen('acceptance') ? <Btn size="sm" variant="ghost" onClick={() => { setGoTo('acceptance'); setEditing(true); focusSoon(); }}>{t('attention.candidate.edit')}</Btn> : null}
            {unsent.some(([name]) => name === 'acceptance') ? <Btn size="sm" variant="ghost" disabled={pendingAction !== null} onClick={() => { setEditing(false); drop('acceptance'); }}>{t('attention.candidate.dropUnsent')}</Btn> : null}
          </h3>
          {canType && (editing || isOpen('acceptance')) ? (
            <div {...here('acceptance')}>
              <TextArea
                rows={5}
                aria-label={t('candidates.card.fieldFor', { field: t('issue.contract.acceptance'), identifier: candidate.identifier })}
                value={acceptance}
                readOnly={pendingAction !== null}
                onChange={(event) => { type('acceptance', event.target.value); setMissing(null); }}
              />
              <p className="observation-card__meta">{t('attention.candidate.editHint')}</p>
              {says('acceptance')}
            </div>
          ) : textOf('acceptance').trim() ? <MarkdownRenderer content={textOf('acceptance')} size="sm" /> : <EmptyState size="inline" title={t('review.finished.noAcceptance')} />}
          {written.map(([name, label]) => (
            <div key={name} className="finished-review__description">
              <h3>
                {t(label)}
                <Btn size="sm" variant="ghost" disabled={pendingAction !== null} onClick={() => drop(name)}>{t('attention.candidate.dropUnsent')}</Btn>
              </h3>
              <TextArea
                rows={3}
                aria-label={t('candidates.card.fieldFor', { field: t(label), identifier: candidate.identifier })}
                value={form.contract[name as keyof typeof form.contract]}
                readOnly={pendingAction !== null}
                onChange={(event) => type(name, event.target.value)}
              />
              {says(name)}
            </div>
          ))}
          {canType && form.changedMeanwhile.length > 0 ? (
            <DraftNote tone="warn" actions={<Btn size="sm" variant="subtle" onClick={form.takeTheirs}>{t('candidates.card.useTheirs')}</Btn>}>
              {t('candidates.card.changedMeanwhile', { fields: form.changedMeanwhile.map(([, label]) => t(label)).join(t('common.form.separator')) })}
            </DraftNote>
          ) : null}
        </section>
        <section className="finished-review__report" aria-label={t('issue.field.description')}>
          <h3>{t('issue.field.description')}</h3>
          {candidate.description?.trim() ? <MarkdownRenderer content={candidate.description} clamp={12} /> : <EmptyState size="inline" title={t('attention.candidate.noDescription')} />}
          {rest.length ? (
            <details className="finished-review__description">
              <summary>{t('attention.candidate.restOfContract')}</summary>
              {rest.map(([name, label]) => (
                <div key={name}>
                  <h4>{t(label)}</h4>
                  <MarkdownRenderer content={textOf(name)} clamp={12} size="sm" />
                </div>
              ))}
            </details>
          ) : null}
          <p><Link to={`/issue/${candidate.id}#contract`}>{t('attention.candidate.editRest')}</Link></p>
        </section>
      </div>

      <TriageSuggestions key={`${candidate.id}:${candidate.revision}`} workId={candidate.id} />

      {readOnly || decided ? null : (
        <section className="finished-review__section" aria-label={t('attention.candidate.whenCommitted')}>
          <h3>{t('attention.candidate.whenCommitted')}</h3>
          <div className="decision-fields">
            <div {...here('owner')} className="finished-review__reason">
              <span>{t('candidates.card.owner')}</span>
              <Select aria-label={t('candidates.card.ownerFor', { identifier: candidate.identifier })} aria-invalid={missing === 'owner'} value={form.assigneeId} onChange={(event) => { form.setAssigneeId(event.target.value); setMissing(null); }}>
                <option value="">{t('candidates.card.selectOwner')}</option>
                {humans.map((user) => <option key={user.id} value={user.id}>{user.name ?? user.email ?? user.id}</option>)}
              </Select>
            </div>
            {isBug ? (
              <div {...here('priority')} className="finished-review__reason">
                <span>{t('candidates.card.priority')}</span>
                <Select aria-label={t('candidates.card.priorityFor', { identifier: candidate.identifier })} aria-invalid={missing === 'priority'} value={form.priority} onChange={(event) => { form.setPriority(Number(event.target.value)); setMissing(null); }}>
                  <option value={0} disabled>{t('candidates.card.choosePriority')}</option>
                  <option value={1}>{t('candidates.card.slaHours', { priority: priorityLabel(1), hours: 24 })}</option>
                  <option value={2}>{t('candidates.card.slaHours', { priority: priorityLabel(2), hours: 48 })}</option>
                  <option value={3}>{t('candidates.card.slaDays', { priority: priorityLabel(3), days: 7 })}</option>
                  <option value={4}>{t('candidates.card.slaDays', { priority: priorityLabel(4), days: 7 })}</option>
                </Select>
              </div>
            ) : null}
            {form.startStates.length ? (
              <label className="finished-review__reason">
                <span>{t('candidates.card.startsIn')}</span>
                <Select aria-label={t('candidates.card.startingStateFor', { identifier: candidate.identifier })} value={form.targetStateId} onChange={(event) => form.setTargetStateId(event.target.value)}>
                  <option value="">{t('candidates.card.defaultState')}</option>
                  {form.startStates.map((state) => <option key={state.id} value={state.id}>{stateLabel(state)}</option>)}
                </Select>
              </label>
            ) : null}
          </div>
          <div {...here('parent')}><ParentField candidate={candidate} value={form.parentChoice} onChange={(value) => { form.setParentChoice(value); setMissing(null); }} /></div>
          <div {...here('fields')}><DialogFields definitions={form.fieldDefinitions} values={form.fieldValues} onChange={(values) => { form.setFieldValues(values); setMissing(null); }} disabled={pendingAction !== null} /></div>
          {(candidate.dependencyHints ?? []).length > 0 ? (
            <div className="observation-dependency-hint" role="note" aria-label={t('candidates.card.dependencyHintsFor', { identifier: candidate.identifier })}>
              <span>{t('candidates.card.readsLikeDepends')}</span>
              {(candidate.dependencyHints ?? []).map((identifier) => (
                <Btn key={identifier} variant="subtle" disabled={pendingAction !== null} title={t('candidates.card.linkBlocker', { identifier, candidate: candidate.identifier })} onClick={() => void form.handleRecordBlocker(identifier)}>
                  {t('candidates.card.blocksThis', { identifier })}
                </Btn>
              ))}
              <span className="observation-card__meta">{t('candidates.card.notLinkedYet')}</span>
            </div>
          ) : null}
        </section>
      )}

      <DecisionComments about={about} waitingId={waiting?.id ?? null} />
    </DecisionArticle>
  );
}
