import { gql } from '@apollo/client';
import { useMutation, useQuery } from '@apollo/client/react';
import { useEffect, useRef, useState } from 'react';
import { Btn } from './Primitives';
import { Field, Select } from './controls';
import { Badge } from './status';
import { RefusalNotice } from './RefusalNotice';
import { WorkReference } from './WorkReference';
import { ProjectBadge } from './ProjectBadge';
import { useT, type PlainMessageKey, type Translate } from '../i18n';
import { failureText, refusal, type Failure } from '../lib/failure';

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
  same_issue: 'candidates.triage.relation.sameIssue',
  related_distinct: 'candidates.triage.relation.relatedDistinct',
  possible_regression: 'candidates.triage.relation.possibleRegression',
  unrelated: 'candidates.triage.relation.unrelated',
  insufficient_info: 'candidates.triage.relation.insufficientInfo',
};
const presenceLabels: Record<string, PlainMessageKey> = { present: 'candidates.triage.presence.present', missing: 'candidates.triage.presence.missing' };
const typeLabels: Record<string, PlainMessageKey> = { Bug: 'workType.bug', Feature: 'workType.feature', Improvement: 'workType.improvement', Research: 'workType.research' };
const fieldLabels: Record<string, PlainMessageKey> = {
  acceptance: 'candidates.triage.field.acceptance',
  steps: 'candidates.triage.field.steps',
  expected_actual: 'candidates.triage.field.expectedActual',
  environment: 'candidates.triage.field.environment',
  description: 'candidates.triage.field.description',
};
const verdictLabels: Record<Verdict, PlainMessageKey> = { accepted: 'candidates.triage.verdict.right', corrected: 'candidates.triage.verdict.corrected', rejected: 'candidates.triage.verdict.wrong' };
function labels(t: Translate, suggestion: Suggestion) {
  const keys = suggestion.kind === 'similar' ? relationLabels : suggestion.kind === 'type' ? typeLabels : presenceLabels;
  return Object.fromEntries(Object.entries(keys).map(([value, key]) => [value, t(key)]));
}
/** What a suggested value is called; one the app does not know is shown as it is named. */
function valueLabel(t: Translate, suggestion: Suggestion, value = suggestion.value) {
  if (value === 'abstained') return t('candidates.triage.noJudgment');
  return labels(t, suggestion)[value] ?? value;
}
/** The field a suggestion is about, as a lead-in; one the app does not know is named as it is. */
function fieldLabel(t: Translate, checkId: string) {
  const key = fieldLabels[checkId];
  return key ? t(key) : `${checkId}: `;
}

export function TriageSuggestions({ workId }: { workId: string }) {
  const t = useT();
  const { data, error } = useQuery<{ workTriageSuggestions: Suggestions }>(WORK_TRIAGE_SUGGESTIONS_QUERY, { variables: { workId }, fetchPolicy: 'network-only' });
  const result = data?.workTriageSuggestions;
  if (error || !result) return null;
  if (result.degraded) return <p className="observation-card__meta">{t('candidates.triage.unavailable')}</p>;
  if (result.status !== 'advice' || !result.observationId || !result.suggestions.length) return null;
  return <Advice key={`${workId}:${result.observationId}`} workId={workId} observationId={result.observationId} suggestions={result.suggestions} />;
}

function Advice({ workId, observationId, suggestions }: { workId: string; observationId: string; suggestions: Suggestion[] }) {
  const t = useT();
  const [acknowledge] = useMutation<{ triageSuggestionExposure: Payload }, { observationId: string }>(TRIAGE_SUGGESTION_EXPOSURE_MUTATION);
  const attempted = useRef(false);
  const [exposed, setExposed] = useState(false);
  const [error, setError] = useState<Failure | null>(null);
  useEffect(() => {
    if (attempted.current) return;
    attempted.current = true;
    void acknowledge({ variables: { observationId } }).then(result => {
      const payload = result.data?.triageSuggestionExposure;
      if (!payload?.success) { setError(refusal(payload?.message, 'candidates.triage.ackFailed')); return; }
      setExposed(true);
    }).catch(reason => setError({ text: reason instanceof Error ? reason.message : t('candidates.triage.ackFailedShort') }));
  }, [acknowledge, observationId]);
  const similar = suggestions.filter(s => s.kind === 'similar');
  const missing = suggestions.filter(s => s.kind === 'missing_info');
  const types = suggestions.filter(s => s.kind === 'type');
  const rows = (items: Suggestion[]) => <ul className="triage-suggestions__list">{items.map(suggestion => <SuggestionRow key={suggestion.checkId} suggestion={suggestion} workId={workId} observationId={observationId} exposed={exposed} />)}</ul>;
  const failure = failureText(error);
  return <section className="triage-suggestions" aria-label={t('candidates.triage.title')}>
    <h3><Badge>{t('candidates.triage.advisory')}</Badge> {t('candidates.triage.title')}</h3>
    <p className="observation-card__meta">{t('candidates.triage.note')}</p>
    {failure ? <RefusalNotice placement="panel" message={failure} /> : null}
    {similar.length ? <><h4>{t('candidates.triage.similar')}</h4>{rows(similar)}</> : null}
    {missing.length ? <><h4>{t('candidates.triage.missing')}</h4>{rows(missing)}</> : null}
    {types.length ? <><h4>{t('candidates.triage.type')}</h4>{rows(types)}</> : null}
  </section>;
}

function SuggestionRow({ suggestion, workId, observationId, exposed }: { suggestion: Suggestion; workId: string; observationId: string; exposed: boolean }) {
  const t = useT();
  const [feedback] = useMutation<{ triageSuggestionFeedback: Payload }, { input: FeedbackInput }>(TRIAGE_SUGGESTION_FEEDBACK_MUTATION);
  const [correcting, setCorrecting] = useState(false);
  const [replacement, setReplacement] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<Failure | null>(null);
  const [saved, setSaved] = useState<{ verdict: Verdict; value: string } | null>(null);
  const choices = Object.entries(labels(t, suggestion)).filter(([value]) => value !== suggestion.value && !(suggestion.candidate?.crossProject && value === 'same_issue'));
  async function decide(verdict: Verdict) {
    setPending(true); setError(null);
    try {
      const input: FeedbackInput = { workId, observationId, checkId: suggestion.checkId, verdict, ...(verdict === 'corrected' ? { correctedValue: replacement } : {}) };
      const result = await feedback({ variables: { input } });
      const payload = result.data?.triageSuggestionFeedback;
      if (!payload?.success) { setError(refusal(payload?.message, 'candidates.triage.saveFailed')); return; }
      setSaved({ verdict, value: verdict === 'corrected' ? replacement : suggestion.value });
      setCorrecting(false);
    } catch (reason) { setError({ text: reason instanceof Error ? reason.message : t('candidates.triage.saveFailed') }); }
    finally { setPending(false); }
  }
  const failure = failureText(error);
  return <li className="triage-suggestions__item">
    <div>
      {suggestion.kind === 'missing_info' ? fieldLabel(t, suggestion.checkId) : null}
      <Badge>{valueLabel(t, suggestion)}</Badge>{' '}
      {suggestion.candidate ? <><WorkReference reference={suggestion.candidate.identifier} />{' '}{suggestion.candidate.title}{' '}
        {suggestion.candidate.crossProject ? <><Badge>{t('candidates.triage.crossProject')}</Badge>{' '}<ProjectBadge repository={suggestion.candidate.repository} emptyLabel={t('project.none')} /></> : null}
      </> : null}
    </div>
    <blockquote className="triage-suggestions__quote">{suggestion.quote}</blockquote>
    {saved ? <p role="status">{t('candidates.triage.saved', { verdict: t(verdictLabels[saved.verdict]), value: valueLabel(t, suggestion, saved.value) })}</p> : null}
    {failure ? <RefusalNotice placement="panel" message={failure} /> : null}
    <div className="triage-suggestions__actions">
      <Btn size="sm" variant="subtle" disabled={!exposed || pending} onClick={() => void decide('accepted')}>{t('candidates.triage.verdict.right')}</Btn>
      <Btn size="sm" variant="subtle" disabled={!exposed || pending} onClick={() => setCorrecting(!correcting)}>{t('candidates.triage.correct')}</Btn>
      <Btn size="sm" variant="ghost" disabled={!exposed || pending} onClick={() => void decide('rejected')}>{t('candidates.triage.verdict.wrong')}</Btn>
    </div>
    {correcting ? <div className="triage-suggestions__actions">
      <Field label={t('candidates.triage.correction')}>
        <Select value={replacement} onChange={event => setReplacement(event.target.value)} disabled={pending}>
          <option value="">{t('candidates.triage.choose')}</option>
          {choices.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </Select>
      </Field>
      <Btn size="sm" variant="subtle" disabled={!exposed || pending || !replacement} onClick={() => void decide('corrected')}>{t('candidates.triage.saveCorrection')}</Btn>
    </div> : null}
  </li>;
}
