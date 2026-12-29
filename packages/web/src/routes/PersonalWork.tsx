import { gql } from '@apollo/client';
import { useMutation, useQuery } from '@apollo/client/react';
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Btn } from '../components/Primitives';
import { IssueRow, type IssueRowWork } from '../components/list';
import { PageBody } from '../components/layout';
import { Select } from '../components/controls';
import { WorkReferenceText } from '../components/WorkReference';
import { EmptyState, LoadingState, QueryErrorState } from '../components/status';
import { formatNumber, formatDateTime, useT } from '../i18n';

export const PERSONAL_QUERY = gql`
  query PersonalWork($view: String!, $team: String, $issueId: String, $after: String) {
    personalWork(view: $view, team: $team, issueId: $issueId, after: $after) {
      dueCount next
      nodes {
        rowId id identifier title repository priority state { id name type }
        target owner response respondedAt following revisitAt
      }
    }
  }
`;
export const PERSONAL_FOLLOW_MUTATION = gql`
  mutation PersonalFollow($issueId: String!, $action: String!) {
    personalFollow(issueId: $issueId, action: $action) { success message following revisitAt }
  }
`;
type Item = IssueRowWork & {
  rowId: string; target: string | null; owner: string | null; response: string | null; respondedAt: string | null;
  following: boolean; revisitAt: string | null;
};
type Page = { personalWork: { dueCount: number; next: string | null; nodes: Item[] } };
type Team = { team: string | null };

export function PersonalTabs({ team }: Team) {
  const [params, setParams] = useSearchParams();
  const t = useT();
  const { data } = useQuery<Page>(PERSONAL_QUERY, {
    variables: { team, view: 'count' }, fetchPolicy: 'no-cache', pollInterval: 60000,
  });
  const count = data?.personalWork?.dueCount;
  return <>
    <Select aria-label={t('projects.personal.views')} value={params.get('personal') ?? ''}
      onChange={event => {
        const next = new URLSearchParams(params);
        if (event.target.value) next.set('personal', event.target.value);
        else next.delete('personal');
        setParams(next);
      }}>
      <option value="">{t('projects.personal.mine')}</option>
      <option value="delegated">{t('projects.personal.delegated')}</option>
      <option value="waiting">{t('projects.personal.waiting')}</option>
      <option value="following">{t('projects.personal.following')}</option>
      <option value="due">{t('projects.personal.due')}</option>
    </Select>
    {!!count && <Btn type="button" onClick={() => { const next = new URLSearchParams(params); next.set('personal', 'due'); setParams(next); }}>
      {t('projects.personal.due')} ({formatNumber(count)})
    </Btn>}
  </>;
}

export function FollowMenu({ issueId }: { issueId: string }) {
  const [opened, setOpened] = useState(false);
  const t = useT();
  return <>
    <Btn type="button" aria-expanded={opened} onClick={() => setOpened(!opened)}>{t('projects.personal.menu')}</Btn>
    {opened && <PersonalWork issueId={issueId} team={null} view="following" />}
  </>;
}

export function PersonalWork({ view, team, issueId, onSaved }: Team & { onSaved?: () => void; view: string; issueId?: string }) {
  const t = useT();
  const [after, setAfter] = useState<string | null>(null);
  const [notice, setNotice] = useState<{ saved: boolean; reason?: string | null }>();
  const { data, loading, error, refetch } = useQuery<Page>(PERSONAL_QUERY, {
    variables: { team, view, after, issueId: issueId ?? null }, fetchPolicy: 'no-cache',
    pollInterval: issueId ? 0 : 60000,
  });
  const [save, state] = useMutation<{ personalFollow: { success: boolean; message: string | null } }>(PERSONAL_FOLLOW_MUTATION);
  const page = data?.personalWork;
  async function change(id: string, action: string) {
    setNotice(undefined);
    try {
      const result = await save({ variables: { issueId: id, action } });
      if (!result.data?.personalFollow.success) return setNotice({ saved: false, reason: result.data?.personalFollow.message ?? null });
      setNotice({ saved: true });
    } catch {
      return setNotice({ saved: false });
    }
    onSaved?.();
    // The query owns refresh errors and retries. The save already succeeded.
    await refetch().catch(() => undefined);
  }
  function controls(id: string, row?: Item) {
    if (!issueId) return (
      <Select size="sm" aria-label={t('projects.personal.menu') + ' ' + row?.identifier} value="" disabled={state.loading}
        onChange={event => { if (event.target.value) void change(id, event.target.value); }}>
        <option value="">{t('projects.personal.menu')}</option>
        {row?.following ? <option value="remove">{t('projects.personal.remove')}</option> : <option value="follow">{t('projects.personal.follow')}</option>}
        <option value="tomorrow">{t('projects.personal.tomorrow')}</option>
        <option value="week">{t('projects.personal.week')}</option>
        {row?.revisitAt && <option value="clear">{t('projects.personal.clear')}</option>}
      </Select>
    );
    return <>
      <Btn disabled={state.loading} type="button" onClick={() => void change(id, row?.following ? 'remove' : 'follow')}>
        {row?.following ? t('projects.personal.remove') : t('projects.personal.follow')}
      </Btn>
      <Btn disabled={state.loading} type="button" onClick={() => void change(id, 'tomorrow')}>{t('projects.personal.tomorrow')}</Btn>
      <Btn disabled={state.loading} type="button" onClick={() => void change(id, 'week')}>{t('projects.personal.week')}</Btn>
      {row?.revisitAt && <>
        <span>{t('projects.personal.revisit')} {formatDateTime(row.revisitAt)}</span>
        <Btn disabled={state.loading} type="button" onClick={() => void change(id, 'clear')}>{t('projects.personal.clear')}</Btn>
      </>}
    </>;
  }
  if (error) return <QueryErrorState title={error.message} onRetry={refetch} />;
  if (!page) return <LoadingState />;
  const feedback = notice && <p role={notice.saved ? 'status' : 'alert'}>
    {notice.saved ? t('projects.personal.saved') : t('projects.personal.failed')} {notice.reason}
  </p>;
  if (issueId) return <div>{controls(issueId, page.nodes[0])}{feedback}</div>;
  return <PageBody width="full">
    {feedback}
    <Btn type="button" disabled={loading} onClick={() => void refetch().catch(() => undefined)}>{t('projects.personal.refresh')}</Btn>
    {after && <Btn type="button" onClick={() => setAfter(null)}>{t('projects.personal.first')}</Btn>}
    {!page.nodes.length && <EmptyState title={t('projects.personal.empty')} />}
    <ul className="list-rows list-rows--divided">
      {page.nodes.map(row => <IssueRow key={row.rowId} issue={row} showState variant="divided" open="drawer"
        meta={<>{row.owner && <span>{t('projects.personal.owner')} {row.owner}</span>}
          {row.target && <span>{t('projects.personal.target')} {row.target}</span>}</>}
        detail={<>
          {row.revisitAt && <span>{t('projects.personal.revisit')} {formatDateTime(row.revisitAt)}</span>}
          {row.response && <p>{t('projects.personal.reply')} {row.respondedAt && formatDateTime(row.respondedAt)} <WorkReferenceText text={row.response} /></p>}
        </>} trailing={controls(row.id, row)} />)}
    </ul>
    {page.next && <Btn type="button" disabled={loading} onClick={() => setAfter(page.next)}>{t('projects.personal.next')}</Btn>}
  </PageBody>;
}
