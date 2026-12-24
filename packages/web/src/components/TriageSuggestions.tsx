import { gql } from '@apollo/client';
import { useMutation, useQuery } from '@apollo/client/react';
import { useEffect, useRef, useState } from 'react';
import { Btn } from './Primitives';
import { Field, Select } from './controls';
import { Badge } from './status';
import { RefusalNotice } from './RefusalNotice';
import { WorkReference } from './WorkReference';
import { ProjectBadge } from './ProjectBadge';
import { useT } from '../i18n';
import type { PlainMessageKey, Translate } from '../i18n';

export const WORK_TRIAGE_SUGGESTIONS_QUERY = gql`
  query WorkTriageSuggestions($workId: String!) {
    workTriageSuggestions(workId: $workId) {
      status degraded observationId
      suggestions {
        checkId kind value quote
        candidate { id identifier title repository stateType revision crossProject }
      }
    }
  }
`;
export const TRIAGE_SUGGESTION_EXPOSURE_MUTATION = gql`
  mutation TriageSuggestionExposure($observationId: String!) {
    triageSuggestionExposure(observationId: $observationId) { success message }
  }
`;
export const TRIAGE_SUGGESTION_FEEDBACK_MUTATION = gql`
  mutation TriageSuggestionFeedback($input: TriageSuggestionFeedbackInput!) {
    triageSuggestionFeedback(input: $input) { success message }
  }
`;

interface Suggestion {
  checkId: string; kind: 'similar' | 'missing_info' | 'type'; value: string; quote: string;
  candidate: { id: string; identifier: string; title: string; repository: string | null; crossProject: boolean } | null;
}
interface Suggestions { status: string; degraded: boolean; observationId: string | null; suggestions: Suggestion[] }
interface Payload { success: boolean; message: string }
type Verdict = 'accepted' | 'corrected' | 'rejected';
interface FeedbackInput { observationId: string; workId: string; checkId: string; verdict: Verdict; correctedValue?: string }
const relationLabels: Record<string, PlainMessageKey> = {
  same_issue: 'bugs.triage.relation.sameIssue',
  related_distinct: 'bugs.triage.relation.relatedDistinct',
  possible_regression: 'bugs.triage.relation.possibleRegression',
  unrelated: 'bugs.triage.relation.unrelated',
  insufficient_info: 'bugs.triage.relation.insufficientInfo',
};
const presenceLabels: Record<string, PlainMessageKey> = { present: 'bugs.triage.presence.present', missing: 'bugs.triage.presence.missing' };
const typeLabels: Record<string, PlainMessageKey> = {
  Bug: 'workType.bug',
  Feature: 'workType.feature',
  Improvement: 'workType.improvement',
  Research: 'workType.research',
};
const fieldLabels: Record<string, PlainMessageKey> = {
  acceptance: 'bugs.triage.field.acceptance',
  steps: 'bugs.triage.field.steps',
  expected_actual: 'bugs.triage.field.expectedActual',
  environment: 'bugs.triage.field.environment',
  description: 'bugs.triage.field.description',
};
const verdictLabels: Record<Verdict, PlainMessageKey> = {
  accepted: 'bugs.triage.verdict.accepted',
  corrected: 'bugs.triage.verdict.corrected',
  rejected: 'bugs.triage.verdict.rejected',
};
function labels(suggestion: Suggestion) { return suggestion.kind === 'similar' ? relationLabels : suggestion.kind === 'type' ? typeLabels : presenceLabels; }
function valueLabel(suggestion: Suggestion, value: string, t: Translate): string {
  if (value === 'abstained') return t('bugs.triage.suggestions.noJudgment');
  const key = labels(suggestion)[value];
  return key ? t(key) : value;
}

export function TriageSuggestions({ workId }: { workId: string }) {
  const t = useT();
  const { data, error } = useQuery<{ workTriageSuggestions: Suggestions }>(WORK_TRIAGE_SUGGESTIONS_QUERY, { variables: { workId }, fetchPolicy: 'network-only' });
  const result = data?.workTriageSuggestions;
  if (error || !result) return null;
  if (result.degraded) return <p className="observation-card__meta">{t('bugs.triage.suggestions.unavailable')}</p>;
  if (result.status !== 'advice' || !result.observationId || !result.suggestions.length) return null;
  return <Advice key={`${workId}:${result.observationId}`} workId={workId} observationId={result.observationId} suggestions={result.suggestions} />;
}

function Advice({ workId, observationId, suggestions }: { workId: string; observationId: string; suggestions: Suggestion[] }) {
  const t = useT();
  const [acknowledge] = useMutation<{ triageSuggestionExposure: Payload }, { observationId: string }>(TRIAGE_SUGGESTION_EXPOSURE_MUTATION);
  const attempted = useRef(false);
  const [exposed, setExposed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (attempted.current) return;
    attempted.current = true;
    void acknowledge({ variables: { observationId } }).then(result => {
      const payload = result.data?.triageSuggestionExposure;
      if (!payload?.success) { setError(payload?.message ?? t('bugs.triage.suggestions.ackFailed')); return; }
      setExposed(true);
    }).catch(reason => setError(reason instanceof Error ? reason.message : t('bugs.triage.suggestions.ackFailedShort')));
  }, [acknowledge, observationId]);
  const similar = suggestions.filter(s => s.kind === 'similar');
  const missing = suggestions.filter(s => s.kind === 'missing_info');
  const types = suggestions.filter(s => s.kind === 'type');
  const rows = (items: Suggestion[]) => <ul className="triage-suggestions__list">{items.map(suggestion => <SuggestionRow key={suggestion.checkId} suggestion={suggestion} workId={workId} observationId={observationId} exposed={exposed} />)}</ul>;
  return <section className="triage-suggestions" aria-label={t('bugs.triage.suggestions.label')}>
    <h3><Badge>{t('bugs.triage.suggestions.advisory')}</Badge> {t('bugs.triage.suggestions.title')}</h3>
    <p className="observation-card__meta">{t('bugs.triage.suggestions.hint')}</p>
    {error ? <RefusalNotice placement="panel" message={error} /> : null}
    {similar.length ? <><h4>{t('bugs.triage.suggestions.similar')}</h4>{rows(similar)}</> : null}
    {missing.length ? <><h4>{t('bugs.triage.suggestions.missing')}</h4>{rows(missing)}</> : null}
    {types.length ? <><h4>{t('bugs.triage.suggestions.suggestedType')}</h4>{rows(types)}</> : null}
  </section>;
}

function SuggestionRow({ suggestion, workId, observationId, exposed }: { suggestion: Suggestion; workId: string; observationId: string; exposed: boolean }) {
  const t = useT();
  const [feedback] = useMutation<{ triageSuggestionFeedback: Payload }, { input: FeedbackInput }>(TRIAGE_SUGGESTION_FEEDBACK_MUTATION);
  const [correcting, setCorrecting] = useState(false);
  const [replacement, setReplacement] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<{ verdict: Verdict; value: string } | null>(null);
  const choices = Object.entries(labels(suggestion)).filter(([value]) => value !== suggestion.value && !(suggestion.candidate?.crossProject && value === 'same_issue'));
  async function decide(verdict: Verdict) {
    setPending(true); setError(null);
    try {
      const input: FeedbackInput = { workId, observationId, checkId: suggestion.checkId, verdict, ...(verdict === 'corrected' ? { correctedValue: replacement } : {}) };
      const result = await feedback({ variables: { input } });
      const payload = result.data?.triageSuggestionFeedback;
      if (!payload?.success) { setError(payload?.message ?? t('bugs.triage.suggestions.saveFailed')); return; }
      setSaved({ verdict, value: verdict === 'corrected' ? replacement : suggestion.value });
      setCorrecting(false);
    } catch (reason) { setError(reason instanceof Error ? reason.message : t('bugs.triage.suggestions.saveFailed')); }
    finally { setPending(false); }
  }
  return <li className="triage-suggestions__item">
    <div>
      {suggestion.kind === 'missing_info' ? `${fieldLabels[suggestion.checkId] ? t(fieldLabels[suggestion.checkId]!) : suggestion.checkId}: ` : null}
      <Badge>{valueLabel(suggestion, suggestion.value, t)}</Badge>{' '}
      {suggestion.candidate ? <><WorkReference reference={suggestion.candidate.identifier} />{' '}{suggestion.candidate.title}{' '}
        {suggestion.candidate.crossProject ? <><Badge>{t('bugs.triage.suggestions.crossProject')}</Badge>{' '}<ProjectBadge repository={suggestion.candidate.repository} emptyLabel={t('project.none')} /></> : null}
      </> : null}
    </div>
    <blockquote className="triage-suggestions__quote">{suggestion.quote}</blockquote>
    {saved ? <p role="status">{t('bugs.triage.suggestions.saved', { verdict: t(verdictLabels[saved.verdict]), value: valueLabel(suggestion, saved.value, t) })}</p> : null}
    {error ? <RefusalNotice placement="panel" message={error} /> : null}
    <div className="triage-suggestions__actions">
      <Btn size="sm" variant="subtle" disabled={!exposed || pending} onClick={() => void decide('accepted')}>{t('bugs.triage.suggestions.right')}</Btn>
      <Btn size="sm" variant="subtle" disabled={!exposed || pending} onClick={() => setCorrecting(!correcting)}>{t('bugs.triage.suggestions.correct')}</Btn>
      <Btn size="sm" variant="ghost" disabled={!exposed || pending} onClick={() => void decide('rejected')}>{t('bugs.triage.suggestions.wrong')}</Btn>
    </div>
    {correcting ? <div className="triage-suggestions__actions">
      <Field label={t('bugs.triage.suggestions.correction')}>
        <Select value={replacement} onChange={event => setReplacement(event.target.value)} disabled={pending}>
          <option value="">{t('bugs.triage.suggestions.chooseValue')}</option>
          {choices.map(([value, label]) => <option key={value} value={value}>{t(label)}</option>)}
        </Select>
      </Field>
      <Btn size="sm" variant="subtle" disabled={!exposed || pending || !replacement} onClick={() => void decide('corrected')}>{t('bugs.triage.suggestions.saveCorrection')}</Btn>
    </div> : null}
  </li>;
}
