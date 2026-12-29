import { ExecutorPanel } from './ExecutorPanel';
import './delivery.css';
import { gql } from '@apollo/client';
import { useMutation, useQuery } from '@apollo/client/react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Select } from './controls';
import { isAuthenticationError } from '../lib/apollo';
import { changeErrorMessage, loadErrorMessage } from '../lib/load-errors';
import { recordFinalDecision } from '../undo/status-undo';
import { WorkReferenceText } from './WorkReference';
import { formatDateTime, Message, useT } from '../i18n';
import type { PlainMessageKey } from '../i18n';

type Work = { id: string; identifier: string; title: string; revision: number; acceptance: string | null; repository: string | null; assignee?: { id: string } | null; team?: { memberships: { nodes: Array<{ user: { id: string; name: string; actorKind: string } }> } }; supersededBy?: { id: string; identifier: string } | null };
type Policy = { environments: string[]; units: Array<{ key: string; title: string; executorActorId?: string; maxAttempts?: number; criteria: number[]; paths: string[]; actions: string[]; dependsOn: string[]; checks: Array<{ workflowId: number; job: string }> }> };
type Proof = {
  repository: string | null; responsible: string | null; pr: number | null; head: string | null; merged: string | null; stale: boolean;
  environments: Array<{ environment: string; expected: string | null; measured: string | null; observedAt: string | null; mismatch: boolean }>;
};
type Execution = { issue: { id: string; identifier: string; title: string; deliveryUnitKey?: string; state: { name: string } }; technicalReady: boolean; proof?: Proof | null };
type Result = { success: boolean; message?: string | null };
const CONTEXT = gql`query DeliveryPanel($id: String!) { deliveryContext(id: $id) { viewerCanWrite work { id identifier title revision acceptance repository supersededBy { id identifier } } grant { revision policyJson } authorizationValid authorizationMessage units { issue { id identifier title deliveryUnitKey state { name } } technicalReady proof { repository responsible pr head merged stale environments { environment expected measured observedAt mismatch } } } } }`;
const AGENTS = gql`query DeliveryExecutors { agents { id name } }`;
const PROPOSE = gql`mutation DeliveryProposal($workId: String!, $expectedRevision: Int!, $reason: String!, $changesJson: String!) { deliveryChangePropose(workId: $workId, expectedRevision: $expectedRevision, reason: $reason, changesJson: $changesJson) { success message } }`;
const CREATE = gql`mutation DeliveryExecution($workId: String!, $unitKey: String!, $expectedGrantRevision: Int!) { deliveryExecutionCreate(workId: $workId, unitKey: $unitKey, expectedGrantRevision: $expectedGrantRevision) { success message issue { id } } }`;
const QUEUE = gql`query DeliveryQueue($after: String, $repository: String, $noRepository: Boolean, $teamKey: String, $bugsOnly: Boolean, $workId: String) { deliveryChanges(first: 30, after: $after, repository: $repository, noRepository: $noRepository, teamKey: $teamKey, bugsOnly: $bugsOnly, workId: $workId) { nodes { id viewerCanDecide reason changesJson beforeJson work { id identifier title revision acceptance repository assignee { id } team { memberships { nodes { user { id name actorKind } } } } } } pageInfo { hasNextPage endCursor } } }`;
/** Also run from a work-tree pack in Needs you (INV-1094). */
export const DELIVERY_DECIDE_MUTATION = gql`mutation DeliveryDecision($id: String!, $approve: Boolean!, $note: String, $ownerId: String) { deliveryChangeDecide(id: $id, approve: $approve, note: $note, ownerId: $ownerId) { success message } }`;

/** The actions a unit may be allowed to take, by the name the policy stores. */
const ACTION_LABEL: Record<string, PlainMessageKey> = {
  edit: 'delivery.editor.action.edit',
  test: 'delivery.editor.action.test',
  pull_request: 'delivery.editor.action.pullRequest',
  merge: 'delivery.editor.action.merge',
  deploy: 'delivery.editor.action.deploy',
};

/** The contract fields a delivery change may carry, by the name the policy stores. */
const CONTRACT_FIELD_LABEL: Record<string, PlainMessageKey> = {
  outcome: 'issue.contract.outcome',
  scope: 'issue.contract.scope',
  constraints: 'issue.contract.constraints',
  verification: 'issue.contract.verification',
  acceptance: 'issue.contract.acceptance',
};

function parseObject<T>(raw: string): T | null {
  try { const value: unknown = JSON.parse(raw); return value && typeof value === 'object' && !Array.isArray(value) ? value as T : null; } catch { return null; }
}
function parsePolicy(raw: string): Policy | null {
  const value = parseObject<Policy>(raw);
  return value && Array.isArray(value.environments) && Array.isArray(value.units) && value.units.every((unit) => unit && Array.isArray(unit.criteria) && Array.isArray(unit.paths) && Array.isArray(unit.actions) && Array.isArray(unit.dependsOn) && Array.isArray(unit.checks)) ? value : null;
}

function CriterionEvidence({ policy, acceptance, units, valid }: {
  policy: Policy; acceptance: string | null; units: Execution[]; valid: boolean;
}) {
  const t = useT();
  const criteria = (acceptance ?? '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const missing = t('delivery.executor.prNotReported');
  return <section>
    <h3>{t('delivery.proof.heading')}</h3>
    <p>{t('delivery.proof.source')}</p>
    {!valid ? <p>{t('delivery.proof.stale')}</p> : criteria.map((criterion, index) => {
      const required = policy.units.filter(unit => unit.criteria.includes(index));
      return <article className="observation-card" key={index}>
        <strong><WorkReferenceText text={criterion} /></strong>
        {!required.length && <p>{t('delivery.proof.unavailable')}</p>}
        {required.map(unit => {
          const row = units.find(item => item.issue.deliveryUnitKey === unit.key);
          const proof = row?.proof;
          if (!row || !proof) return <p key={unit.key}>{unit.title} · {t('delivery.proof.unavailable')}</p>;
          return <div key={unit.key}>
            <p><Link to={`/work/${row.issue.id}`}>{row.issue.title}</Link> · {proof.responsible ?? t('delivery.proof.unassigned')}</p>
            {proof.stale ? <p>{t('delivery.proof.stale')}</p> : <>
              <p>{proof.repository} · {proof.pr ? t('delivery.executor.pr', { number: proof.pr }) : t('delivery.proof.noPr')}</p>
              <p>{t('delivery.executor.prCommit', { sha: proof.head ?? missing })}</p>
              {proof.merged || unit.actions.includes('merge') ? <p>{proof.merged
                ? t('delivery.executor.mergeCommit', { sha: proof.merged }) : t('delivery.proof.noMerge')}</p> : null}
              {proof.environments.map(env => <div key={env.environment}>
                <strong>{t('delivery.executor.environment', { environment: env.environment })}</strong>
                <p>{t('delivery.proof.expected', { sha: env.expected ?? missing })}</p>
                <p>{env.measured ? t('delivery.executor.deployedVersion', { sha: env.measured }) : t('delivery.proof.noReceipt')}
                  {env.observedAt && <> · {formatDateTime(env.observedAt)}</>}</p>
                {env.mismatch && <p role="alert">{t('delivery.proof.mismatch')}</p>}
              </div>)}
            </>}
          </div>;
        })}
      </article>;
    })}
  </section>;
}

function Plan({ policy, acceptance }: { policy: Policy; acceptance: string | null }) {
  const t = useT();
  const criteria = (acceptance ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const actionNames = (actions: string[]) => actions.map((action) => (ACTION_LABEL[action] ? t(ACTION_LABEL[action]) : action)).join(', ');
  return <div><p>{t('delivery.policy.environments', { list: policy.environments.join(', ') || t('delivery.policy.noneApproved') })}</p>{policy.units.map((unit) => <article key={unit.key} className="observation-card">
    <strong>{unit.title} ({unit.key})</strong>
    <p>{t('delivery.policy.acceptance', { list: unit.criteria.map((index) => criteria[index] ?? t('delivery.policy.missingCriterion', { index: index + 1 })).join('; ') })}</p>
    <p>{t('delivery.policy.pathsActions', { paths: unit.paths.join(', '), actions: actionNames(unit.actions) })}</p>
    <p>{t('delivery.policy.executor', { actor: unit.executorActorId ?? t('delivery.policy.notDelegated') })} · {t('delivery.policy.attemptBudget', { count: unit.maxAttempts ?? 1 })}</p>
    <p>{t('delivery.policy.predecessors', { list: unit.dependsOn.join(', ') || t('delivery.policy.none') })}</p>
    <p>{t('delivery.policy.requiredCi', { list: unit.checks.map((check) => t('delivery.policy.workflowJob', { workflow: check.workflowId, job: check.job })).join('; ') || t('delivery.policy.finalEvidence') })}</p>
  </article>)}</div>;
}

const list = (value: string) => value.split(',').map((part) => part.trim()).filter(Boolean);
function PolicyEditor({ value, onChange, acceptance }: { value: Policy; onChange: (policy: Policy) => void; acceptance: string | null }) {
  const t = useT();
  const { data: agentData } = useQuery<{ agents: Array<{ id: string; name: string }> }>(AGENTS);
  const criteria = (acceptance ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  function update(index: number, patch: Partial<Policy['units'][number]>) { onChange({ ...value, units: value.units.map((unit, position) => position === index ? { ...unit, ...patch } : unit) }); }
  return <fieldset><legend>{t('delivery.editor.legend')}</legend>
    <label>{t('delivery.editor.environmentsLabel')}<input defaultValue={value.environments.join(', ')} onBlur={(event) => onChange({ ...value, environments: list(event.target.value) })} /></label>
    {value.units.map((unit, index) => <fieldset key={index}><legend>{t('delivery.editor.implementation', { index: index + 1 })}</legend>
      <label>{t('delivery.editor.key')}<input value={unit.key} onChange={(event) => update(index, { key: event.target.value })} /></label>
      <label>{t('delivery.editor.title')}<input value={unit.title} onChange={(event) => update(index, { title: event.target.value })} /></label>
      <label>{t('delivery.editor.pathsLabel')}<input defaultValue={unit.paths.join(', ')} onBlur={(event) => update(index, { paths: list(event.target.value) })} /></label>
      <div>{t('delivery.editor.criteria')}{criteria.map((criterion, criterionIndex) => <label key={criterionIndex}><input type="checkbox" checked={unit.criteria.includes(criterionIndex)} onChange={(event) => update(index, { criteria: event.target.checked ? [...unit.criteria, criterionIndex] : unit.criteria.filter((item) => item !== criterionIndex) })} />{criterion}</label>)}</div>
      <div>{t('delivery.editor.actions')}{['edit', 'test', 'pull_request', 'merge', 'deploy'].map((action) => <label key={action}><input type="checkbox" checked={unit.actions.includes(action)} onChange={(event) => update(index, { actions: event.target.checked ? [...unit.actions, action] : unit.actions.filter((item) => item !== action) })} />{ACTION_LABEL[action] ? t(ACTION_LABEL[action]) : action}</label>)}</div>
      <label>{t('delivery.editor.executorLabel')}<Select value={unit.executorActorId ?? ''} onChange={(event) => { if (event.target.value) { update(index, { executorActorId: event.target.value, maxAttempts: unit.maxAttempts ?? 1 }); return; } const { executorActorId: _id, maxAttempts: _max, ...rest } = unit; onChange({ ...value, units: value.units.map((item, position) => position === index ? rest : item) }); }}><option value="">{t('delivery.policy.notDelegated')}</option>{unit.executorActorId && !agentData?.agents?.some((agent) => agent.id === unit.executorActorId) ? <option value={unit.executorActorId}>{t('delivery.editor.executorUnavailable', { actor: unit.executorActorId })}</option> : null}{agentData?.agents?.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</Select></label>
      {unit.executorActorId ? <label>{t('delivery.editor.maxAttempts')}<input type="number" min="1" max="10" step="1" value={unit.maxAttempts ?? 1} onChange={(event) => update(index, { maxAttempts: Number(event.target.value) })} /></label> : null}
      <label>{t('delivery.editor.predecessorKeys')}<input defaultValue={unit.dependsOn.join(', ')} onBlur={(event) => update(index, { dependsOn: list(event.target.value) })} /></label>
      {unit.checks.map((check, checkIndex) => <div key={checkIndex}><label>{t('delivery.editor.workflowId')}<input type="number" min="1" step="1" value={check.workflowId || ''} onChange={(event) => update(index, { checks: unit.checks.map((item, position) => position === checkIndex ? { ...item, workflowId: Number(event.target.value) } : item) })} /></label><label>{t('delivery.editor.jobName')}<input value={check.job} onChange={(event) => update(index, { checks: unit.checks.map((item, position) => position === checkIndex ? { ...item, job: event.target.value } : item) })} /></label><button type="button" onClick={() => update(index, { checks: unit.checks.filter((_, position) => position !== checkIndex) })}>{t('delivery.editor.removeCheck')}</button></div>)}
      <button type="button" onClick={() => update(index, { checks: [...unit.checks, { workflowId: 0, job: '' }] })}>{t('delivery.editor.addCheck')}</button>
      <button type="button" onClick={() => onChange({ ...value, units: value.units.filter((_, position) => position !== index) })}>{t('delivery.editor.removeImplementation')}</button>
    </fieldset>)}
    <button type="button" onClick={() => onChange({ ...value, units: [...value.units, { key: `unit-${value.units.length + 1}`, title: '', paths: [], actions: ['edit', 'test'], criteria: [], dependsOn: [], checks: [] }] })}>{t('delivery.editor.addImplementation')}</button>
  </fieldset>;
}

/**
 * The one delivery surface (INV-1023): authorization + its pending changes
 * with Approve / Decline, rendered the same on the work page, the issue page
 * and the board drawer. `compact` hides it where nothing delivery-related
 * exists yet, so ordinary issues do not grow an empty section.
 */
export function DeliverySection({ workId, compact = false }: { workId: string; compact?: boolean }) {
  const t = useT();
  return <>
    <DeliveryChangeQueue workId={workId} heading={t('delivery.queue.awaitingApproval')} />
    <DeliveryPanel workId={workId} compact={compact} />
  </>;
}

export function DeliveryPanel({ workId, compact = false }: { workId: string; compact?: boolean }) {
  const t = useT();
  const { data, error, refetch } = useQuery<{ deliveryContext: { viewerCanWrite: boolean; work: Work; grant: { revision: number; policyJson: string } | null; authorizationValid: boolean; authorizationMessage: string; units: Execution[] } }>(CONTEXT, { variables: { id: workId }, fetchPolicy: 'no-cache' });
  const [propose, proposing] = useMutation<{ deliveryChangePropose: Result }>(PROPOSE);
  const [create, creating] = useMutation<{ deliveryExecutionCreate: Result }>(CREATE);
  const [reason, setReason] = useState('');
  const [scope, setScope] = useState('');
  const [acceptance, setAcceptance] = useState('');
  const [sources, setSources] = useState('');
  const [otherContract, setOtherContract] = useState<Record<string, string>>({});
  const [draftPolicy, setDraftPolicy] = useState<Policy | null>(null);
  const [message, setMessage] = useState('');
  const context = data?.deliveryContext;
  if (error) return <p role="alert">{loadErrorMessage(error, t('delivery.panel.loadingFailed', { message: error.message }), t('delivery.panel.heading'))}</p>;
  if (!context) return null;
  const policy = context.grant ? parsePolicy(context.grant.policyJson) : null;
  if (context.grant && !policy) return <p role="alert">{t('delivery.panel.policyUnreadable')}</p>;
  // Nothing delegated yet: on the drawer and issue page say nothing rather than show an empty authorization block.
  if (compact && !context.grant && !context.units.length) return null;
  const invalidAttempts = draftPolicy?.units.some((unit) => unit.executorActorId && (!Number.isInteger(unit.maxAttempts ?? 1) || (unit.maxAttempts ?? 1) < 1 || (unit.maxAttempts ?? 1) > 10)) ?? false;
  const invalidChecks = draftPolicy?.units.some((unit) => unit.checks.some((check) => !Number.isSafeInteger(check.workflowId) || check.workflowId < 1 || !check.job.trim())) ?? false;
  return <section className="work-context__section delivery-panel"><h2>{t('delivery.panel.heading')}</h2>
    <p>{context.authorizationMessage}</p>{context.work.supersededBy ? <p><Message id="delivery.panel.consolidated" values={{ identifier: <Link to={`/work/${context.work.supersededBy.id}`}>{context.work.supersededBy.identifier}</Link> }} /></p> : null}<p>{t('delivery.panel.repository', { repository: context.work.repository ?? t('delivery.panel.notSet') })}</p>
    {policy ? <><Plan policy={policy} acceptance={context.work.acceptance} />{context.viewerCanWrite ? policy.units.map((unit) => <button key={unit.key} type="button" disabled={!context.authorizationValid || creating.loading} onClick={async () => {
      try { const result = (await create({ variables: { workId: context.work.id, unitKey: unit.key, expectedGrantRevision: context.grant!.revision } })).data?.deliveryExecutionCreate; setMessage(result?.success ? t('delivery.panel.taskAvailable') : result?.message ?? t('delivery.panel.createFailed')); await refetch(); } catch (failure) { setMessage(String(failure)); }
    }}>{t('delivery.panel.createImplementation', { title: unit.title })}</button>) : null}</> : null}
    {policy && <CriterionEvidence policy={policy} acceptance={context.work.acceptance} units={context.units} valid={context.authorizationValid} />}
    <ExecutorPanel workId={context.work.id} />
    {context.units.map(({ issue, technicalReady }) => <div key={issue.id}><p><Link to={`/work/${issue.id}`}>{issue.identifier} {issue.title}</Link> · {issue.state.name} · {technicalReady ? t('delivery.panel.ciVerified') : t('delivery.panel.ciPending')}</p></div>)}
    {context.viewerCanWrite ? <details><summary>{t('delivery.panel.proposeSummary')}</summary><p>{t('delivery.panel.proposeHint')}</p>
      <label>{t('delivery.panel.reason')}<textarea value={reason} onChange={(event) => setReason(event.target.value)} /></label>
      <label>{t('delivery.panel.replacementScope')}<textarea value={scope} onChange={(event) => setScope(event.target.value)} /></label>
      <label>{t('delivery.panel.replacementAcceptance')}<textarea value={acceptance} onChange={(event) => setAcceptance(event.target.value)} /></label>
      {['outcome', 'constraints', 'verification'].map((field) => <label key={field}>{t('delivery.panel.replacementField', { field: t(CONTRACT_FIELD_LABEL[field] ?? 'issue.field.properties') })}<textarea value={otherContract[field] ?? ''} onChange={(event) => setOtherContract({ ...otherContract, [field]: event.target.value })} /></label>)}
      <label><input type="checkbox" checked={draftPolicy !== null} onChange={(event) => setDraftPolicy(event.target.checked ? policy ?? { units: [], environments: [] } : null)} />{t('delivery.panel.proposeAuthority')}</label>
      {draftPolicy ? <PolicyEditor value={draftPolicy} onChange={setDraftPolicy} acceptance={acceptance.trim() || context.work.acceptance} /> : null}
      {invalidAttempts ? <p role="alert">{t('delivery.panel.invalidAttempts')}</p> : null}
      {invalidChecks ? <p role="alert">{t('delivery.panel.invalidChecks')}</p> : null}
      <label>{t('delivery.panel.consolidateSources')}<input value={sources} onChange={(event) => setSources(event.target.value)} /></label>
      <button type="button" disabled={proposing.loading || invalidChecks || invalidAttempts || !reason.trim() || (!scope.trim() && !acceptance.trim() && !sources.trim() && !draftPolicy && !Object.values(otherContract).some((value) => value.trim()))} onClick={async () => {
        try { const result = (await propose({ variables: { workId: context.work.id, expectedRevision: context.work.revision, reason, changesJson: JSON.stringify({ ...(draftPolicy ? { policy: draftPolicy } : {}), contract: { ...Object.fromEntries(Object.entries(otherContract).filter(([, value]) => value.trim())), ...(scope.trim() ? { scope } : {}), ...(acceptance.trim() ? { acceptance } : {}) }, mergeSourceIds: sources.split(',').map((id) => id.trim()).filter(Boolean) }) } })).data?.deliveryChangePropose; setMessage(result?.success ? t('delivery.panel.proposed') : result?.message ?? t('delivery.panel.proposeFailed')); await refetch(); } catch (failure) { setMessage(changeErrorMessage(failure, t('delivery.panel.proposeFailed'))); }
      }}>{t('delivery.panel.proposeSummary')}</button>
    </details> : null}{message ? <p role="status">{message}</p> : null}
  </section>;
}

type Change = { viewerCanDecide: boolean; id: string; reason: string; changesJson: string; beforeJson: string; work: Work };
function ChangeCard({ change, refresh, onDecided }: { change: Change; refresh: () => Promise<unknown>; onDecided?: (() => void) | undefined }) {
  const t = useT();
  const [decide, { loading }] = useMutation<{ deliveryChangeDecide: Result }>(DELIVERY_DECIDE_MUTATION, { refetchQueries: ['AttentionPage'] });
  const [note, setNote] = useState('');
  const [ownerId, setOwnerId] = useState(change.work.assignee?.id ?? '');
  const [message, setMessage] = useState('');
  const proposal = parseObject<{ contract: Record<string, string | null>; policy?: Policy; mergeSourceIds: string[] }>(change.changesJson);
  const before = parseObject<{ policy?: Policy | null; contracts: Record<string, Record<string, string | null>> }>(change.beforeJson);
  if (!proposal || !before || !proposal.contract || !before.contracts || !Array.isArray(proposal.mergeSourceIds) || (proposal.policy && !parsePolicy(JSON.stringify(proposal.policy))) || (before.policy && !parsePolicy(JSON.stringify(before.policy)))) return <p role="alert">{t('delivery.change.unreadable')}</p>;
  async function submit(approve: boolean) {
    try { const result = (await decide({ variables: { id: change.id, approve, note, ownerId: ownerId || null } })).data?.deliveryChangeDecide; if (result?.success) { recordFinalDecision(t(approve ? 'delivery.change.approvedOn' : 'delivery.change.declinedOn', { identifier: change.work.identifier })); onDecided?.(); await refresh(); } else setMessage(result?.message ?? t('delivery.change.saveFailed')); } catch (failure) { setMessage(changeErrorMessage(failure, t('delivery.change.saveFailed'))); }
  }
  return <article className="observation-card"><h3><Link to={`/work/${change.work.id}`}>{change.work.identifier} {change.work.title}</Link></h3>
    <p>{change.reason}</p><p>{t('delivery.panel.repository', { repository: change.work.repository ?? t('delivery.panel.notSet') })}</p>
    {Object.entries(proposal.contract).map(([field, value]) => <div key={field}><strong>{CONTRACT_FIELD_LABEL[field] ? t(CONTRACT_FIELD_LABEL[field]) : field}</strong><p style={{ whiteSpace: 'pre-wrap' }}>{t('delivery.change.before', { value: before.contracts[change.work.id]?.[field] ?? t('delivery.change.empty') })}</p><p style={{ whiteSpace: 'pre-wrap' }}>{t('delivery.change.after', { value: value ?? t('delivery.change.empty') })}</p></div>)}
    {before.policy ? <details><summary>{t('delivery.change.previousAuthority')}</summary><Plan policy={before.policy} acceptance={before.contracts[change.work.id]?.acceptance ?? change.work.acceptance} /></details> : null}
    {proposal.policy ? <Plan policy={proposal.policy} acceptance={proposal.contract.acceptance ?? change.work.acceptance} /> : null}
    {proposal.mergeSourceIds.length ? <div><p>{t('delivery.change.consolidate')}</p>{proposal.mergeSourceIds.map((id) => <p key={id}><Link to={`/work/${id}`}>{id}</Link></p>)}</div> : null}
    {change.viewerCanDecide ? <><label>{t('delivery.change.humanOwner')}<Select value={ownerId} onChange={(event) => setOwnerId(event.target.value)}><option value="">{t('delivery.change.useCurrentOwner')}</option>{change.work.team?.memberships.nodes.filter(({ user }) => user.actorKind === 'HUMAN').map(({ user }) => <option key={user.id} value={user.id}>{user.name}</option>)}</Select></label><label>{t('delivery.change.decisionNote')}<textarea value={note} onChange={(event) => setNote(event.target.value)} /></label>
    <p className="observation-hint">{t('delivery.change.stands')}</p>
    <button type="button" disabled={loading} onClick={() => void submit(true)}>{t('delivery.change.approve')}</button>
    <button type="button" disabled={loading || !note.trim()} onClick={() => void submit(false)}>{t('delivery.change.decline')}</button></> : <p>{t('delivery.change.readOnly')}</p>}
    {message ? <p role="alert">{message}</p> : null}
  </article>;
}

export function DeliveryChangeQueue({ repository, noRepository, teamKey, bugsOnly, workId, heading, onDecided }: { repository?: string | undefined; noRepository?: boolean | undefined; teamKey?: string | null | undefined; bugsOnly?: boolean | undefined; workId?: string | undefined; heading?: string; onDecided?: () => void }) {
  const t = useT();
  const { data, error, refetch, fetchMore, loading } = useQuery<{ deliveryChanges: { nodes: Change[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } }>(QUEUE, { variables: { repository: repository || null, noRepository: noRepository ?? false, teamKey: teamKey ?? null, bugsOnly: bugsOnly ?? false, workId: workId ?? null }, notifyOnNetworkStatusChange: true });
  if (error) return isAuthenticationError(error) && !workId ? null : <p role="alert">{loadErrorMessage(error, t('delivery.queue.loadFailed', { message: error.message }), t('delivery.queue.heading'))}</p>;
  const queue = data?.deliveryChanges;
  if (!queue?.nodes.length) return null;
  const title = heading ?? t('delivery.queue.heading');
  return <section className="work-context__section delivery-panel" aria-label={title}><h2>{title} · {queue.nodes.length}</h2><p>{t('delivery.queue.hint')}</p>
    {queue.nodes.map((change) => <ChangeCard key={change.id} change={change} refresh={() => refetch()} onDecided={onDecided} />)}
    {queue.pageInfo.hasNextPage ? <button type="button" disabled={loading} onClick={() => void fetchMore({ variables: { after: queue.pageInfo.endCursor }, updateQuery: (previous, { fetchMoreResult }) => ({ deliveryChanges: { ...fetchMoreResult.deliveryChanges, nodes: [...previous.deliveryChanges.nodes, ...fetchMoreResult.deliveryChanges.nodes] } }) })}>{t('delivery.queue.loadMore')}</button> : null}
  </section>;
}
