import { gql } from '@apollo/client';
import { useMutation, useQuery } from '@apollo/client/react';
import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { Btn } from '../components/Primitives';
import { ProjectBadge } from '../components/ProjectBadge';
import { Checkbox, Field, Select, TextArea, TextInput } from '../components/controls';
import { EmptyState, LoadingState, QueryErrorState } from '../components/status';
import { failureText, refusal, type Failure } from '../lib/failure';
import { RefusalNotice } from '../components/RefusalNotice';
import { Badge } from '../components/status';
import { WorkReference, WorkReferenceText } from '../components/WorkReference';
import { formatDate, formatDateTime, useT } from '../i18n';

export const GOALS = gql`
  query PortfolioGoals {
    portfolioGoals {
      editableIds choices { id identifier title repository }
      goals {
        id title owner revision
        members {
          project { id identifier title repository }
          owner health stale note author at startsOn endsOn
        }
        dependencies {
          from { id identifier title } to { id identifier title }
          finish start owner conflict overdue finishFromCycle startFromCycle
        }
      }
    }
  }
`;
export const SAVE_GOAL_MUTATION = gql`
  mutation SaveGoal($input: GoalInput!) { saveGoal(input: $input) { success message } }
`;
type Work = { id: string; identifier: string; title: string };
type Project = Work & { repository: string | null };
type Member = {
  project: Project; owner: string | null; health: string; stale: boolean; note: string | null;
  at: string | null; author: string | null; startsOn: string | null; endsOn: string | null;
};
type Dependency = {
  from: Work; to: Work; owner: string | null; finish: string | null; start: string | null;
  conflict: boolean | null; overdue: boolean | null; finishFromCycle: boolean; startFromCycle: boolean;
};
type Goal = { id: string; title: string; revision: number; owner: string | null; members: Member[]; dependencies: Dependency[] };
const health = {
  unknown: 'projects.burndown.unknown', onTrack: 'projects.goal.onTrack',
  atRisk: 'projects.goal.atRisk', offTrack: 'projects.goal.offTrack',
} as const;

type Draft = {
  base: number | undefined; reviewedStale: boolean; ids: string[]; text: string; start: string; end: string; status: string;
};
type Drafts = Map<string, Draft>;

function GoalForm({ choices, edit, refresh, drafts }: {
  choices?: Project[]; edit?: { member: Member; goal: Goal }; refresh: () => Promise<unknown>; drafts: Drafts;
}) {
  const t = useT();
  const key = edit ? edit.goal.id + ':' + edit.member.project.id : 'create';
  const [draft, setDraft] = useState<Draft>(() => drafts.get(key) ?? {
    base: edit?.goal.revision, reviewedStale: false, ids: [], text: '', start: edit?.member.startsOn ?? '',
    end: edit?.member.endsOn ?? '', status: edit?.member.health ?? 'unknown',
  });
  function change(patch: Partial<Draft>) {
    const next = { ...draft, ...patch };
    drafts.set(key, next);
    setDraft(next);
  }
  const { base, reviewedStale, text, start, end, status } = draft;
  const ids = draft.ids.filter(id => choices?.some(project => project.id === id));
  useEffect(() => {
    if (!choices || ids.length === draft.ids.length) return;
    const cleaned = { ...draft, ids };
    drafts.set(key, cleaned);
    setDraft(cleaned);
  }, [choices, draft, drafts, ids, key]);
  const outdated = edit && (base !== edit.goal.revision || (edit.member.stale && !reviewedStale));
  const [message, setMessage] = useState<Failure | null>(null);
  const [save, { loading }] = useMutation<{ saveGoal: { success: boolean; message: string | null } }>(SAVE_GOAL_MUTATION);
  async function submit() {
    const input = edit ? {
      goalId: edit.goal.id, revision: base, projectId: edit.member.project.id,
      ...(reviewedStale ? { reviewedStale: true } : {}), health: status, note: text.trim(), startsOn: start || null, endsOn: end || null,
    } : { title: text.trim(), projectIds: ids };
    setMessage(null);
    try {
      const result = (await save({ variables: { input } })).data?.saveGoal;
      if (!result?.success) return setMessage(refusal(result?.message, 'projects.goal.failed'));
    } catch { return setMessage({ key: 'projects.goal.failed' }); }
    if (drafts.get(key) === draft) {
      drafts.delete(key);
      setDraft({ ...draft, text: '', ids: [], reviewedStale: false, base: base == null ? undefined : base + 1 });
    }
    await refresh().catch(() => undefined);
  }
  return <details>
    <summary>{edit ? t('projects.goal.update') : t('projects.goal.new')}</summary>
    <fieldset className="observation-fieldset" disabled={loading}>
    <p>{t('projects.goal.audience')}</p>
    {edit ? <>
      <Field label={t('projects.goal.health')}>
        <Select value={status} onChange={e => change({ status: e.target.value })}>
          {Object.entries(health).map(([key, label]) => <option value={key} key={key}>{t(label)}</option>)}
        </Select>
      </Field>
      <Field label={t('projects.goal.start')}><TextInput type="date" value={start} onChange={e => change({ start: e.target.value })} /></Field>
      <Field label={t('projects.goal.end')}><TextInput type="date" value={end} onChange={e => change({ end: e.target.value })} /></Field>
      <Field label={t('projects.goal.note')}><TextArea value={text} maxLength={2000} onChange={e => change({ text: e.target.value })} /></Field>
    </> : <>
      <Field label={t('projects.goal.name')}><TextInput value={text} maxLength={160} onChange={e => change({ text: e.target.value })} /></Field>
      <p>{t('projects.goal.choose')}</p>
      {choices?.map(project => <Checkbox key={project.id} label={project.title + ' · ' + project.identifier}
        checked={ids.includes(project.id)} onChange={e => change({ ids: e.target.checked ? [...ids, project.id] : ids.filter(id => id !== project.id) })} />)}
    </>}
    {edit && outdated && <Btn onClick={() => {
      change({ base: edit.goal.revision, reviewedStale: edit.member.stale,
        start: edit.member.stale ? '' : edit.member.startsOn ?? '',
        end: edit.member.stale ? '' : edit.member.endsOn ?? '', status: edit.member.health });
    }}>{t('projects.goal.reload')}</Btn>}
    <Btn disabled={loading || !!outdated || !text.trim() || (!edit && (ids.length < 2 || ids.length > 20)) || (!!start && !!end && end < start)}
      onClick={() => void submit()}>{edit ? t('projects.goal.post') : t('projects.goal.create')}</Btn>
    </fieldset>
    {message && <RefusalNotice placement="panel" message={failureText(message)!} onDismiss={() => setMessage(null)} />}
  </details>;
}

export function PortfolioGoals() {
  const t = useT();
  // Keep drafts across retry without rendering a previous response after access loss.
  const [drafts] = useState<Drafts>(() => new Map());
  const { data, error, refetch } = useQuery<{ portfolioGoals: { editableIds: string[]; goals: Goal[]; choices: Project[] } }>(GOALS, {
    fetchPolicy: 'no-cache', pollInterval: 60000,
  });
  if (error) return <QueryErrorState title={t('projects.goal.load')} onRetry={refetch} />;
  if (!data) return <LoadingState />;
  const { goals, choices, editableIds } = data.portfolioGoals;
  const writable = choices.filter(p => editableIds.includes(p.id));
  const unknown = t('projects.burndown.unknown');
  const owner = (name: string | null) => t('projects.goal.owner', { name: name || unknown });
  const calendar = (day: string | null) => day ? formatDate(day + 'T12:00:00') : unknown;
  const workLink = (work: Work) => <><WorkReference reference={work.identifier} /> <Link to={`/work/${work.id}`}>{work.title}</Link></>;
  const source = (cycle: boolean) => cycle ? t('projects.goal.cycle') : t('projects.goal.forecast');
  return <section className="work-context__section">
    {writable.length >= 2 && <GoalForm drafts={drafts} choices={writable} refresh={refetch} />}
    <Btn onClick={() => void refetch().catch(() => undefined)}>{t('projects.personal.refresh')}</Btn>
    {!goals.length && <EmptyState title={t('projects.goal.empty')} />}
    {goals.map(goal => <section key={goal.id}>
      <h3><WorkReferenceText text={goal.title} /> · {owner(goal.owner)}</h3>
      {goal.members.map(member => <article key={member.project.id} className="observation-card">
        <Link to={`/work/${member.project.id}`}><ProjectBadge name={member.project.title}
          repository={member.project.repository} projectKey={member.project.identifier} /></Link>
        <p>{t('projects.goal.lead', { name: member.owner ?? unknown })} · <Badge tone={member.health === 'offTrack' ? 'danger' : member.health === 'atRisk' ? 'warn' : 'neutral'}>{t(health[member.health as keyof typeof health] ?? health.unknown)}</Badge>
          {member.stale && <> · {t('projects.goal.stale')}</>}</p>
        <p>{calendar(member.startsOn)} → {calendar(member.endsOn)}</p>
        {member.at && <p>{formatDateTime(member.at)} · {member.author ?? unknown}</p>}
        {member.note && <p><WorkReferenceText text={member.note} /></p>}
        {editableIds.includes(member.project.id) && <GoalForm drafts={drafts} edit={{ member, goal }} refresh={refetch} />}
      </article>)}
      <h4>{t('projects.goal.dependencies')}</h4>
      {!goal.dependencies.length && <p>{t('projects.goal.none')}</p>}
      {goal.dependencies.map(edge => <article key={edge.from.id + edge.to.id} className="observation-card">
        <p>{workLink(edge.from)} → {workLink(edge.to)}</p>
        <p>{source(edge.finishFromCycle)} · {calendar(edge.finish)} → {source(edge.startFromCycle)} · {calendar(edge.start)}</p>
        <Badge tone={edge.conflict ? 'warn' : 'neutral'}>{edge.conflict == null ? t('projects.goal.missing') : edge.conflict ? t('projects.goal.conflict') : t('projects.goal.ordered')}</Badge>
        {edge.overdue && <Badge tone="danger">{t('projects.goal.overdue')}</Badge>} · {t('projects.goal.assignee', { name: edge.owner ?? unknown })}
      </article>)}
    </section>)}
  </section>;
}
