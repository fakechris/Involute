import { gql } from '@apollo/client';
import { useMutation, useQuery } from '@apollo/client/react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Btn } from '../components/Primitives';
import { ProjectBadge } from '../components/ProjectBadge';
import { Checkbox, Field, Select, TextArea, TextInput } from '../components/controls';
import { EmptyState, LoadingState, QueryErrorState } from '../components/status';
import { WorkReferenceText } from '../components/WorkReference';
import { formatDateTime, useT } from '../i18n';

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

function GoalForm({ choices, edit, refresh }: {
  choices?: Project[]; edit?: { member: Member; goal: Goal }; refresh: () => Promise<unknown>;
}) {
  const t = useT();
  const [base, setBase] = useState(edit?.goal.revision);
  const [reviewedStale, setReviewedStale] = useState(false);
  const outdated = edit && (base !== edit.goal.revision || (edit.member.stale && !reviewedStale));
  const [ids, setIds] = useState<string[]>([]);
  const [text, setText] = useState('');
  const [start, setStart] = useState(edit?.member.startsOn ?? '');
  const [end, setEnd] = useState(edit?.member.endsOn ?? '');
  const [status, setStatus] = useState(edit?.member.health ?? 'unknown');
  const [message, setMessage] = useState('');
  const [save, { loading }] = useMutation<{ saveGoal: { success: boolean; message: string | null } }>(SAVE_GOAL_MUTATION);
  async function submit() {
    const input = edit ? {
      goalId: edit.goal.id, revision: base, projectId: edit.member.project.id,
      ...(reviewedStale ? { reviewedStale: true } : {}), health: status, note: text.trim(), startsOn: start || null, endsOn: end || null,
    } : { title: text.trim(), projectIds: ids };
    setMessage('');
    try {
      const result = (await save({ variables: { input } })).data?.saveGoal;
      if (!result?.success) return setMessage(result?.message || t('projects.goal.failed'));
    } catch { return setMessage(t('projects.goal.failed')); }
    setText('');
    if (base != null) setBase(base + 1);
    setIds([]);
    setReviewedStale(false);
    await refresh().catch(() => undefined);
  }
  return <details>
    <summary>{edit ? t('projects.goal.update') : t('projects.goal.new')}</summary>
    <p>{t('projects.goal.audience')}</p>
    {edit ? <>
      <Field label={t('projects.goal.health')}>
        <Select value={status} onChange={e => setStatus(e.target.value)}>
          {Object.entries(health).map(([key, label]) => <option value={key} key={key}>{t(label)}</option>)}
        </Select>
      </Field>
      <Field label={t('projects.goal.start')}><TextInput type="date" value={start} onChange={e => setStart(e.target.value)} /></Field>
      <Field label={t('projects.goal.end')}><TextInput type="date" value={end} onChange={e => setEnd(e.target.value)} /></Field>
      <Field label={t('projects.goal.note')}><TextArea value={text} maxLength={2000} onChange={e => setText(e.target.value)} /></Field>
    </> : <>
      <Field label={t('projects.goal.name')}><TextInput value={text} maxLength={160} onChange={e => setText(e.target.value)} /></Field>
      <p>{t('projects.goal.choose')}</p>
      {choices?.map(project => <Checkbox key={project.id} label={project.title + ' · ' + project.identifier}
        checked={ids.includes(project.id)} onChange={e => setIds(e.target.checked ? [...ids, project.id] : ids.filter(id => id !== project.id))} />)}
    </>}
    {edit && outdated && <Btn onClick={() => {
      setBase(edit.goal.revision);
      setReviewedStale(edit.member.stale);
      setStart(edit.member.stale ? '' : edit.member.startsOn ?? '');
      setEnd(edit.member.stale ? '' : edit.member.endsOn ?? '');
      setStatus(edit.member.health);
    }}>{t('projects.goal.reload')}</Btn>}
    <Btn disabled={loading || !!outdated || !text.trim() || (!edit && (ids.length < 2 || ids.length > 20)) || (!!start && !!end && end < start)}
      onClick={() => void submit()}>{edit ? t('projects.goal.post') : t('projects.goal.create')}</Btn>
    {message && <p role="alert">{message}</p>}
  </details>;
}

export function PortfolioGoals() {
  const t = useT();
  const { data, error, refetch } = useQuery<{ portfolioGoals: { editableIds: string[]; goals: Goal[]; choices: Project[] } }>(GOALS, {
    fetchPolicy: 'no-cache', pollInterval: 60000,
  });
  if (error) return <QueryErrorState title={t('projects.goal.load')} onRetry={refetch} />;
  if (!data) return <LoadingState />;
  const { goals, choices, editableIds } = data.portfolioGoals;
  const writable = choices.filter(p => editableIds.includes(p.id));
  const unknown = t('projects.burndown.unknown');
  const owner = (name: string | null) => t('projects.goal.owner', { name: name || unknown });
  const workLink = (work: Work) => <Link to={`/work/${work.id}`}>{work.identifier} {work.title}</Link>;
  const source = (cycle: boolean) => cycle ? t('projects.goal.cycle') : t('projects.goal.forecast');
  return <section className="work-context__section">
    {writable.length >= 2 && <GoalForm choices={writable} refresh={refetch} />}
    <Btn onClick={() => void refetch().catch(() => undefined)}>{t('projects.personal.refresh')}</Btn>
    {!goals.length && <EmptyState title={t('projects.goal.empty')} />}
    {goals.map(goal => <section key={goal.id}>
      <h3><WorkReferenceText text={goal.title} /> · {owner(goal.owner)}</h3>
      {goal.members.map(member => <article key={member.project.id} className="observation-card">
        <Link to={`/work/${member.project.id}`}><ProjectBadge name={member.project.title}
          repository={member.project.repository} projectKey={member.project.identifier} /></Link>
        <p>{owner(member.owner)} · <strong>{t(health[member.health as keyof typeof health] ?? health.unknown)}</strong>
          {member.stale && <> · {t('projects.goal.stale')}</>}</p>
        <p>{member.startsOn ?? unknown} → {member.endsOn ?? unknown}</p>
        {member.at && <p>{formatDateTime(member.at)} · {member.author ?? unknown}</p>}
        {member.note && <p><WorkReferenceText text={member.note} /></p>}
        {editableIds.includes(member.project.id) && <GoalForm edit={{ member, goal }} refresh={refetch} />}
      </article>)}
      <h4>{t('projects.goal.dependencies')}</h4>
      {!goal.dependencies.length && <p>{t('projects.goal.none')}</p>}
      {goal.dependencies.map(edge => <article key={edge.from.id + edge.to.id} className="observation-card">
        <p>{workLink(edge.from)} → {workLink(edge.to)}</p>
        <p>{source(edge.finishFromCycle)} · {edge.finish ?? unknown} → {source(edge.startFromCycle)} · {edge.start ?? unknown}</p>
        <strong>{edge.conflict == null ? t('projects.goal.missing') : edge.conflict ? t('projects.goal.conflict') : t('projects.goal.ordered')}</strong>
        {edge.overdue && <> · {t('projects.goal.overdue')}</>} · {owner(edge.owner)}
      </article>)}
    </section>)}
  </section>;
}
