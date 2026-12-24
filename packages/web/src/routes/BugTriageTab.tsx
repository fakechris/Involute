import { useEffect, useState } from 'react';
import { useMutation, useQuery } from '@apollo/client/react';

import { loadErrorMessage } from '../lib/load-errors';
import { TEAM_TRIAGE_QUERY, TEAM_TRIAGE_ROTATION_MUTATION } from '../board/queries';
import type {
  TeamTriageQueryData,
  TeamTriageRotationMutationData,
  TeamTriageRotationMutationVariables,
  TriagePerson,
} from '../board/types';
import { readStoredTeamKey } from '../board/utils';
import { Field, Select, TextInput } from '../components/controls';
import { Btn } from '../components/Primitives';
import { SettingsSectionHeader } from '../components/SettingsShell';
import { Message, useT } from '../i18n';

const personName = (person: TriagePerson) => person.name ?? person.email ?? person.id;

/**
 * Weekly bug triage rotation (Bug route v1, INV-750): who looks at new bug
 * reports that have no place yet. The rotation advances one person a week from
 * the start date; triage reports and SLA reminders go to the person on duty.
 */
export function BugTriageTab({ teamKey: fixedTeamKey }: { teamKey?: string } = {}) {
  const t = useT();
  const teamKey = fixedTeamKey ?? readStoredTeamKey() ?? 'INV';
  const { data, loading, error, refetch } = useQuery<TeamTriageQueryData, { teamKey: string }>(TEAM_TRIAGE_QUERY, {
    variables: { teamKey },
  });
  const [runUpdate, updateState] = useMutation<TeamTriageRotationMutationData, TeamTriageRotationMutationVariables>(
    TEAM_TRIAGE_ROTATION_MUTATION,
  );
  const team = data?.teams.nodes[0] ?? null;
  const [order, setOrder] = useState<string[]>([]);
  const [startsOn, setStartsOn] = useState('');
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);

  useEffect(() => {
    if (!team) return;
    setOrder(team.triageRotation?.users.map((user) => user.id) ?? []);
    setStartsOn(team.triageRotation ? team.triageRotation.startsAt.slice(0, 10) : new Date().toISOString().slice(0, 10));
  }, [team]);

  if (error) return <p role="alert">{loadErrorMessage(error, t('admin.bugTriage.loadError', { message: error.message }))}</p>;
  if (loading && !team) return <p role="status">{t('common.loading')}</p>;
  if (!team) return <p>{t('admin.bugTriage.noTeamSelected')}</p>;

  const humans = team.memberships.nodes.map((membership) => membership.user).filter((user) => user.actorKind !== 'AGENT' && user.actorKind !== 'SERVICE');
  const byId = new Map(humans.map((user) => [user.id, user]));
  const available = humans.filter((user) => !order.includes(user.id));
  const move = (index: number, delta: number) =>
    setOrder((current) => {
      const next = [...current];
      const [item] = next.splice(index, 1);
      next.splice(index + delta, 0, item!);
      return next;
    });

  async function save() {
    setMessage(null);
    const result = await runUpdate({
      variables: { input: { teamId: team!.id, userIds: order, ...(order.length ? { startsAt: new Date(`${startsOn}T00:00:00`).toISOString() } : {}) } },
    });
    const payload = result.data?.teamTriageRotationUpdate;
    if (!payload?.success) {
      setMessage({ ok: false, text: payload?.message ?? t('admin.bugTriage.saveFailed') });
      return;
    }
    setMessage({ ok: true, text: order.length ? t('admin.bugTriage.saved') : t('admin.bugTriage.cleared') });
    await refetch();
  }

  return (
    <section aria-label={t('admin.bugTriage.section')}>
      <SettingsSectionHeader title={t('admin.bugTriage.title', { team: team.name })}>
        {t('admin.bugTriage.hint')}
      </SettingsSectionHeader>
      <p role="status">
        <Message
          id="admin.bugTriage.onDuty"
          values={{ person: <strong>{team.currentTriager ? personName(team.currentTriager) : t('admin.bugTriage.nobody')}</strong> }}
        />
      </p>

      <ol className="triage-rotation" aria-label={t('admin.bugTriage.rotationOrder')}>
        {order.map((id, index) => {
          const person = byId.get(id);
          const label = person ? personName(person) : id;
          return (
            <li key={id}>
              <span>
                {t('admin.bugTriage.week', { week: index + 1, person: label })}
              </span>
              <Btn variant="ghost" aria-label={t('admin.bugTriage.moveUp', { person: label })} disabled={index === 0} onClick={() => move(index, -1)}>
                ↑
              </Btn>
              <Btn variant="ghost" aria-label={t('admin.bugTriage.moveDown', { person: label })} disabled={index === order.length - 1} onClick={() => move(index, 1)}>
                ↓
              </Btn>
              <Btn variant="subtle" aria-label={t('admin.bugTriage.removePerson', { person: label })} onClick={() => setOrder((current) => current.filter((item) => item !== id))}>
                {t('admin.bugTriage.remove')}
              </Btn>
            </li>
          );
        })}
      </ol>

      <div className="inline-form">
        <Field label={t('admin.bugTriage.addMember')}>
          <Select
            aria-label={t('admin.bugTriage.addToRotation')}
            value=""
            onChange={(event) => event.target.value && setOrder((current) => [...current, event.target.value])}
          >
            <option value="">{available.length ? t('admin.bugTriage.choose') : t('admin.bugTriage.everyoneIn')}</option>
            {available.map((user) => (
              <option key={user.id} value={user.id}>
                {personName(user)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label={t('admin.bugTriage.firstWeek')}>
          <TextInput type="date" aria-label={t('admin.bugTriage.rotationStart')} value={startsOn} onChange={(event) => setStartsOn(event.target.value)} />
        </Field>
        <Btn variant="accent" size="md" disabled={updateState?.loading} onClick={() => void save()}>
          {t('admin.bugTriage.save')}
        </Btn>
      </div>
      {message ? (
        <p role={message.ok ? 'status' : 'alert'} style={{ color: message.ok ? 'var(--fg-dim)' : 'var(--danger)' }}>
          {message.text}
        </p>
      ) : null}
    </section>
  );
}
