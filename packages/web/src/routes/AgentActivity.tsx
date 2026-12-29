import { ProjectBadge } from '../components/ProjectBadge';
import { gql } from '@apollo/client';
import { useQuery } from '@apollo/client/react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Btn } from '../components/Primitives';
import { Select } from '../components/controls';
import { EmptyState, LoadingState, QueryErrorState } from '../components/status';
import { WorkReferenceText } from '../components/WorkReference';
import { formatDateTime, formatNumber, useT, type PlainMessageKey } from '../i18n';

export const ACTIVITY = gql`
  query AgentActivity($after: String) {
    agentActivity(after: $after) {
      next nodes { workId identifier title project { id identifier title repository } actorId actor reason detail at acknowledgedAt requestId external }
    }
  }
`;
type Row = {
  workId: string; identifier: string; title: string; project: { id: string; identifier: string; title: string; repository: string | null } | null;
  actorId: string; actor: string; reason: string; detail: string | null; at: string;
  acknowledgedAt: string | null; requestId: string | null; external: boolean;
};
const reasons: Record<string, PlainMessageKey> = {
  live: 'admin.activity.live', stale: 'admin.activity.stale', lost: 'admin.activity.lost',
  stopping: 'admin.activity.stopping', stopped: 'admin.activity.stopped', uncertain: 'admin.activity.uncertain',
  canceled: 'admin.activity.canceled', unconfirmed: 'admin.activity.unconfirmed', queued: 'admin.activity.queued',
  blocked: 'admin.activity.blocked', exhausted: 'admin.activity.exhausted', input: 'admin.activity.input',
};

export function AgentActivity() {
  const t = useT();
  const [group, setGroup] = useState('reason');
  const [after, setAfter] = useState<string | null>(null);
  const { data, error, loading, refetch } = useQuery<{ agentActivity: { nodes: Row[]; next: string | null } }>(ACTIVITY, {
    variables: { after }, fetchPolicy: 'no-cache', pollInterval: 30000,
  });
  if (error) return <QueryErrorState title={t('admin.activity.failed')} onRetry={refetch} />;
  const page = data?.agentActivity;
  if (!page) return <LoadingState />;
  const groups = new Map<string, { title: string; rows: Row[] }>();
  const status = (row: Row) => t(reasons[row.reason] ?? 'admin.activity.unconfirmed');
  for (const row of page.nodes) {
    const key = group === 'actor' ? row.actorId : group === 'project' ? row.project?.id ?? '' : row.reason;
    const title = group === 'actor' ? row.actor : group === 'project' ? row.project?.title ?? t('admin.activity.noProject') : status(row);
    if (!groups.has(key)) groups.set(key, { title, rows: [] });
    groups.get(key)!.rows.push(row);
  }
  return <section className="work-context__section">
    <p>{t('admin.activity.hint')}</p>
    <label>{t('admin.activity.group')} <Select value={group} onChange={event => setGroup(event.target.value)}>
      <option value="reason">{t('admin.activity.reason')}</option>
      <option value="actor">{t('admin.activity.actor')}</option>
      <option value="project">{t('admin.activity.project')}</option>
    </Select></label>
    <Btn disabled={loading} onClick={() => void refetch().catch(() => undefined)}>{t('projects.personal.refresh')}</Btn>
    {after && <Btn onClick={() => setAfter(null)}>{t('projects.personal.first')}</Btn>}
    {!page.nodes.length && <EmptyState title={t('admin.activity.empty')} />}
    {[...groups].map(([key, bucket]) => <section key={key}>
      <h3>{bucket.title} ({formatNumber(bucket.rows.length)})</h3>
      {bucket.rows.map(row => <article className="observation-card" key={row.requestId ?? row.workId}>
        <Link to={`/work/${row.workId}`}>{row.identifier} {row.title}</Link>
        <p>{row.actor} · <ProjectBadge repository={row.project?.repository} projectKey={row.project?.identifier} name={row.project?.title} emptyLabel={t('admin.activity.noProject')} /> · {status(row)} · {formatDateTime(row.at)}</p>
        {row.detail && <p><WorkReferenceText text={row.detail} /></p>}
        {row.acknowledgedAt && <p>{t('admin.activity.ack', { time: formatDateTime(row.acknowledgedAt) })}</p>}
        {row.requestId
          ? <Link to={`/work/${row.workId}#request-${row.requestId}`}>{t('admin.activity.reply')}</Link>
          : <Link to={`/issue/${row.workId}#instructions`}>{t('admin.activity.instructions')}</Link>}
        {' · '}<Link to={`/work/${row.workId}#claim`}>{t('admin.activity.handoff')}</Link>
        {row.external && <> · <Link to={`/work/${row.workId}#execution`}>{t('admin.activity.controls')}</Link></>}
      </article>)}
    </section>)}
    {page.next && <Btn disabled={loading} onClick={() => setAfter(page.next)}>{t('projects.personal.next')}</Btn>}
  </section>;
}
