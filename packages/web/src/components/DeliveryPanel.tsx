import { ExecutorPanel } from './ExecutorPanel';
import './delivery.css';
import { gql } from '@apollo/client';
import { useMutation, useQuery } from '@apollo/client/react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Select } from './controls';
import { Message, stateLabel, useT, type PlainMessageKey, type Translate } from '../i18n';
import { isAuthenticationError } from '../lib/apollo';
import { failureText, refusal, type Failure } from '../lib/failure';
import { loadErrorMessage } from '../lib/load-errors';

type Work = { id: string; identifier: string; title: string; revision: number; acceptance: string | null; repository: string | null; assignee?: { id: string } | null; team?: { memberships: { nodes: Array<{ user: { id: string; name: string; actorKind: string } }> } }; supersededBy?: { id: string; identifier: string } | null };
type Policy = { environments: string[]; units: Array<{ key: string; title: string; executorActorId?: string; maxAttempts?: number; criteria: number[]; paths: string[]; actions: string[]; dependsOn: string[]; checks: Array<{ workflowId: number; job: string }> }> };
type Result = { success: boolean; message?: string | null };
const CONTEXT = gql`query DeliveryPanel($id: String!) { deliveryContext(id: $id) { viewerCanWrite work { id identifier title revision acceptance repository supersededBy { id identifier } } grant { revision policyJson } authorizationValid authorizationMessage units { issue { id identifier title deliveryUnitKey state { name } } technicalReady } } }`;
const AGENTS = gql`query DeliveryExecutors { agents { id name } }`;
const PROPOSE = gql`mutation DeliveryProposal($workId: String!, $expectedRevision: Int!, $reason: String!, $changesJson: String!) { deliveryChangePropose(workId: $workId, expectedRevision: $expectedRevision, reason: $reason, changesJson: $changesJson) { success message } }`;
const CREATE = gql`mutation DeliveryExecution($workId: String!, $unitKey: String!, $expectedGrantRevision: Int!) { deliveryExecutionCreate(workId: $workId, unitKey: $unitKey, expectedGrantRevision: $expectedGrantRevision) { success message issue { id } } }`;
const QUEUE = gql`query DeliveryQueue($after: String, $repository: String, $noRepository: Boolean, $teamKey: String, $bugsOnly: Boolean, $workId: String) { deliveryChanges(first: 30, after: $after, repository: $repository, noRepository: $noRepository, teamKey: $teamKey, bugsOnly: $bugsOnly, workId: $workId) { nodes { id viewerCanDecide reason changesJson beforeJson work { id identifier title revision acceptance repository assignee { id } team { memberships { nodes { user { id name actorKind } } } } } } pageInfo { hasNextPage endCursor } } }`;
/** Also run from a work-tree pack in Needs you (INV-1094). */
export const DELIVERY_DECIDE_MUTATION = gql`mutation DeliveryDecision($id: String!, $approve: Boolean!, $note: String, $ownerId: String) { deliveryChangeDecide(id: $id, approve: $approve, note: $note, ownerId: $ownerId) { success message } }`;

const CONTRACT_FIELD: Record<string, PlainMessageKey> = {
  scope: 'issue.contract.scope',
  acceptance: 'issue.contract.acceptance',
  outcome: 'issue.contract.outcome',
  constraints: 'issue.contract.constraints',
  verification: 'issue.contract.verification',
};

/** A contract field's name; one the app does not know is shown as it is named. */
function contractField(t: Translate, field: string): string {
  const key = CONTRACT_FIELD[field];
  return key ? t(key) : field;
}

/** What an implementation step may do (`edit`, `pull_request`, …), in words; one the app does not know is shown as it is named. */
const ACTION_LABEL: Record<string, PlainMessageKey> = {
  edit: 'delivery.action.edit',
  test: 'delivery.action.test',
  pull_request: 'delivery.action.pullRequest',
  merge: 'delivery.action.merge',
  deploy: 'delivery.action.deploy',
};

function actionLabel(t: Translate, action: string): string {
  const key = ACTION_LABEL[action];
  return key ? t(key) : action;
}

function parseObject<T>(raw: string): T | null {
  try { const value: unknown = JSON.parse(raw); return value && typeof value === 'object' && !Array.isArray(value) ? value as T : null; } catch { return null; }
}
function parsePolicy(raw: string): Policy | null {
  const value = parseObject<Policy>(raw);
  return value && Array.isArray(value.environments) && Array.isArray(value.units) && value.units.every((unit) => unit && Array.isArray(unit.criteria) && Array.isArray(unit.paths) && Array.isArray(unit.actions) && Array.isArray(unit.dependsOn) && Array.isArray(unit.checks)) ? value : null;
}

function Plan({ policy, acceptance }: { policy: Policy; acceptance: string | null }) {
  const t = useT();
  const criteria = (acceptance ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  return <div><p>{t('delivery.plan.environments', { environments: policy.environments.join(', ') || t('delivery.noneApproved') })}</p>{policy.units.map((unit) => <article key={unit.key} className="observation-card">
    <strong>{unit.title} ({unit.key})</strong>
    <p>{t('delivery.plan.acceptance', { criteria: unit.criteria.map((index) => criteria[index] ?? t('delivery.plan.missingCriterion', { number: index + 1 })).join('; ') })}</p>
    <p>{t('delivery.plan.pathsActions', { paths: unit.paths.join(', '), actions: unit.actions.map((action) => actionLabel(t, action)).join(', ') })}</p>
    <p>{t('delivery.plan.executor', { executor: unit.executorActorId ?? t('delivery.notDelegated'), attempts: unit.maxAttempts ?? 1 })}</p>
    <p>{t('delivery.plan.predecessors', { keys: unit.dependsOn.join(', ') || t('delivery.none') })}</p>
    <p>{t('delivery.plan.requiredCi', { checks: unit.checks.map((check) => t('delivery.plan.check', { workflow: check.workflowId, job: check.job })).join('; ') || t('delivery.plan.finalEvidence') })}</p>
  </article>)}</div>;
}

const list = (value: string) => value.split(',').map((part) => part.trim()).filter(Boolean);
function PolicyEditor({ value, onChange, acceptance }: { value: Policy; onChange: (policy: Policy) => void; acceptance: string | null }) {
  const t = useT();
  const { data: agentData } = useQuery<{ agents: Array<{ id: string; name: string }> }>(AGENTS);
  const criteria = (acceptance ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  function update(index: number, patch: Partial<Policy['units'][number]>) { onChange({ ...value, units: value.units.map((unit, position) => position === index ? { ...unit, ...patch } : unit) }); }
  return <fieldset><legend>{t('delivery.editor.authority')}</legend>
    <label>{t('delivery.editor.environments')}<input defaultValue={value.environments.join(', ')} onBlur={(event) => onChange({ ...value, environments: list(event.target.value) })} /></label>
    {value.units.map((unit, index) => <fieldset key={index}><legend>{t('delivery.editor.implementation', { number: index + 1 })}</legend>
      <label>{t('delivery.editor.key')}<input value={unit.key} onChange={(event) => update(index, { key: event.target.value })} /></label>
      <label>{t('delivery.editor.title')}<input value={unit.title} onChange={(event) => update(index, { title: event.target.value })} /></label>
      <label>{t('delivery.editor.paths')}<input defaultValue={unit.paths.join(', ')} onBlur={(event) => update(index, { paths: list(event.target.value) })} /></label>
      <div>{t('delivery.editor.criteria')}{criteria.map((criterion, criterionIndex) => <label key={criterionIndex}><input type="checkbox" checked={unit.criteria.includes(criterionIndex)} onChange={(event) => update(index, { criteria: event.target.checked ? [...unit.criteria, criterionIndex] : unit.criteria.filter((item) => item !== criterionIndex) })} />{criterion}</label>)}</div>
      <div>{t('delivery.editor.actions')}{['edit', 'test', 'pull_request', 'merge', 'deploy'].map((action) => <label key={action}><input type="checkbox" checked={unit.actions.includes(action)} onChange={(event) => update(index, { actions: event.target.checked ? [...unit.actions, action] : unit.actions.filter((item) => item !== action) })} />{actionLabel(t, action)}</label>)}</div>
      <label>{t('delivery.editor.executor')}<Select value={unit.executorActorId ?? ''} onChange={(event) => { if (event.target.value) { update(index, { executorActorId: event.target.value, maxAttempts: unit.maxAttempts ?? 1 }); return; } const { executorActorId: _id, maxAttempts: _max, ...rest } = unit; onChange({ ...value, units: value.units.map((item, position) => position === index ? rest : item) }); }}><option value="">{t('delivery.notDelegated')}</option>{unit.executorActorId && !agentData?.agents?.some((agent) => agent.id === unit.executorActorId) ? <option value={unit.executorActorId}>{t('delivery.editor.executorUnavailable', { id: unit.executorActorId })}</option> : null}{agentData?.agents?.map((agent) => <option key={agent.id} value={agent.id}>{agent.name}</option>)}</Select></label>
      {unit.executorActorId ? <label>{t('delivery.editor.maxAttempts')}<input type="number" min="1" max="10" step="1" value={unit.maxAttempts ?? 1} onChange={(event) => update(index, { maxAttempts: Number(event.target.value) })} /></label> : null}
      <label>{t('delivery.editor.dependsOn')}<input defaultValue={unit.dependsOn.join(', ')} onBlur={(event) => update(index, { dependsOn: list(event.target.value) })} /></label>
      {unit.checks.map((check, checkIndex) => <div key={checkIndex}><label>{t('delivery.editor.workflowId')}<input type="number" min="1" step="1" value={check.workflowId || ''} onChange={(event) => update(index, { checks: unit.checks.map((item, position) => position === checkIndex ? { ...item, workflowId: Number(event.target.value) } : item) })} /></label><label>{t('delivery.editor.job')}<input value={check.job} onChange={(event) => update(index, { checks: unit.checks.map((item, position) => position === checkIndex ? { ...item, job: event.target.value } : item) })} /></label><button type="button" onClick={() => update(index, { checks: unit.checks.filter((_, position) => position !== checkIndex) })}>{t('delivery.editor.removeCheck')}</button></div>)}
      <button type="button" onClick={() => update(index, { checks: [...unit.checks, { workflowId: 0, job: '' }] })}>{t('delivery.editor.addCheck')}</button>
      <button type="button" onClick={() => onChange({ ...value, units: value.units.filter((_, position) => position !== index) })}>{t('delivery.editor.removeUnit')}</button>
    </fieldset>)}
    <button type="button" onClick={() => onChange({ ...value, units: [...value.units, { key: `unit-${value.units.length + 1}`, title: '', paths: [], actions: ['edit', 'test'], criteria: [], dependsOn: [], checks: [] }] })}>{t('delivery.editor.addUnit')}</button>
  </fieldset>;
}

/**
 * The one delivery surface (INV-1023): authorization + its pending changes
 * with Approve / Decline, rendered the same on the work page, the issue page
 * and the board drawer. `compact` hides it where nothing delivery-related
 * exists yet, so ordinary issues do not grow an empty section.
 */
export function DeliverySection({ workId, compact = false }: { workId: string; compact?: boolean }) {
  return <>
    <DeliveryChangeQueue workId={workId} heading="delivery.section.heading" />
    <DeliveryPanel workId={workId} compact={compact} />
  </>;
}

export function DeliveryPanel({ workId, compact = false }: { workId: string; compact?: boolean }) {
  const t = useT();
  const { data, error, refetch } = useQuery<{ deliveryContext: { viewerCanWrite: boolean; work: Work; grant: { revision: number; policyJson: string } | null; authorizationValid: boolean; authorizationMessage: string; units: Array<{ issue: { id: string; identifier: string; title: string; deliveryUnitKey?: string; state: { name: string } }; technicalReady: boolean }> } }>(CONTEXT, { variables: { id: workId } });
  const [propose, proposing] = useMutation<{ deliveryChangePropose: Result }>(PROPOSE);
  const [create, creating] = useMutation<{ deliveryExecutionCreate: Result }>(CREATE);
  const [reason, setReason] = useState('');
  const [scope, setScope] = useState('');
  const [acceptance, setAcceptance] = useState('');
  const [sources, setSources] = useState('');
  const [otherContract, setOtherContract] = useState<Record<string, string>>({});
  const [draftPolicy, setDraftPolicy] = useState<Policy | null>(null);
  const [message, setMessage] = useState<Failure | null>(null);
  const context = data?.deliveryContext;
  if (error) return <p role="alert">{loadErrorMessage(error, t('delivery.panel.loadFailed', { reason: error.message }), t('delivery.panel.title'))}</p>;
  if (!context) return null;
  const policy = context.grant ? parsePolicy(context.grant.policyJson) : null;
  if (context.grant && !policy) return <p role="alert">{t('delivery.panel.policyUnreadable')}</p>;
  // Nothing delegated yet: on the drawer and issue page say nothing rather than show an empty authorization block.
  if (compact && !context.grant && !context.units.length) return null;
  const invalidAttempts = draftPolicy?.units.some((unit) => unit.executorActorId && (!Number.isInteger(unit.maxAttempts ?? 1) || (unit.maxAttempts ?? 1) < 1 || (unit.maxAttempts ?? 1) > 10)) ?? false;
  const invalidChecks = draftPolicy?.units.some((unit) => unit.checks.some((check) => !Number.isSafeInteger(check.workflowId) || check.workflowId < 1 || !check.job.trim())) ?? false;
  return <section className="work-context__section delivery-panel"><h2>{t('delivery.panel.title')}</h2>
    <p>{context.authorizationMessage}</p>{context.work.supersededBy ? <p><Message id="delivery.panel.consolidated" values={{ reference: <Link to={`/work/${context.work.supersededBy.id}`}>{context.work.supersededBy.identifier}</Link> }} /></p> : null}<p>{t('delivery.repository', { repository: context.work.repository ?? t('delivery.notSet') })}</p>
    {policy ? <><Plan policy={policy} acceptance={context.work.acceptance} />{context.viewerCanWrite ? policy.units.map((unit) => <button key={unit.key} type="button" disabled={!context.authorizationValid || creating.loading} onClick={async () => {
      try { const result = (await create({ variables: { workId: context.work.id, unitKey: unit.key, expectedGrantRevision: context.grant!.revision } })).data?.deliveryExecutionCreate; setMessage(result?.success ? { key: 'delivery.panel.taskCreated' } : refusal(result?.message, 'delivery.panel.taskCreateFailed')); await refetch(); } catch (failure) { setMessage({ text: String(failure) }); }
    }}>{t('delivery.panel.createImplementation')}{t('delivery.panel.createTaskFor', { title: unit.title })}</button>) : null}</> : null}
    <ExecutorPanel workId={context.work.id} />
    {context.units.map(({ issue, technicalReady }) => <div key={issue.id}><p><Link to={`/work/${issue.id}`}>{issue.identifier} {issue.title}</Link> · {stateLabel({ name: issue.state.name })} · {technicalReady ? t('delivery.panel.ciVerified') : t('delivery.panel.ciPending')}</p></div>)}
    {context.viewerCanWrite ? <details><summary>{t('delivery.propose.title')}</summary><p>{t('delivery.propose.note')}</p>
      <label>{t('close.reason')}<textarea value={reason} onChange={(event) => setReason(event.target.value)} /></label>
      <label>{t('delivery.propose.replaceScope')}<textarea value={scope} onChange={(event) => setScope(event.target.value)} /></label>
      <label>{t('delivery.propose.replaceAcceptance')}<textarea value={acceptance} onChange={(event) => setAcceptance(event.target.value)} /></label>
      {['outcome', 'constraints', 'verification'].map((field) => <label key={field}>{t('delivery.propose.replaceField', { field: contractField(t, field) })}<textarea value={otherContract[field] ?? ''} onChange={(event) => setOtherContract({ ...otherContract, [field]: event.target.value })} /></label>)}
      <label><input type="checkbox" checked={draftPolicy !== null} onChange={(event) => setDraftPolicy(event.target.checked ? policy ?? { units: [], environments: [] } : null)} />{t('delivery.propose.authority')}</label>
      {draftPolicy ? <PolicyEditor value={draftPolicy} onChange={setDraftPolicy} acceptance={acceptance.trim() || context.work.acceptance} /> : null}
      {invalidAttempts ? <p role="alert">{t('delivery.propose.invalidAttempts')}</p> : null}
      {invalidChecks ? <p role="alert">{t('delivery.propose.invalidChecks')}</p> : null}
      <label>{t('delivery.propose.sources')}<input value={sources} onChange={(event) => setSources(event.target.value)} /></label>
      <button type="button" disabled={proposing.loading || invalidChecks || invalidAttempts || !reason.trim() || (!scope.trim() && !acceptance.trim() && !sources.trim() && !draftPolicy && !Object.values(otherContract).some((value) => value.trim()))} onClick={async () => {
        try { const result = (await propose({ variables: { workId: context.work.id, expectedRevision: context.work.revision, reason, changesJson: JSON.stringify({ ...(draftPolicy ? { policy: draftPolicy } : {}), contract: { ...Object.fromEntries(Object.entries(otherContract).filter(([, value]) => value.trim())), ...(scope.trim() ? { scope } : {}), ...(acceptance.trim() ? { acceptance } : {}) }, mergeSourceIds: sources.split(',').map((id) => id.trim()).filter(Boolean) }) } })).data?.deliveryChangePropose; setMessage(result?.success ? { key: 'delivery.propose.sent' } : refusal(result?.message, 'delivery.propose.failed')); await refetch(); } catch (failure) { setMessage({ text: String(failure) }); }
      }}>{t('delivery.propose.title')}</button>
    </details> : null}{message ? <p role="status">{failureText(message)}</p> : null}
  </section>;
}

type Change = { viewerCanDecide: boolean; id: string; reason: string; changesJson: string; beforeJson: string; work: Work };
function ChangeCard({ change, refresh }: { change: Change; refresh: () => Promise<unknown> }) {
  const t = useT();
  const [decide, { loading }] = useMutation<{ deliveryChangeDecide: Result }>(DELIVERY_DECIDE_MUTATION, { refetchQueries: ['AttentionPage'] });
  const [note, setNote] = useState('');
  const [ownerId, setOwnerId] = useState(change.work.assignee?.id ?? '');
  const [message, setMessage] = useState<Failure | null>(null);
  const proposal = parseObject<{ contract: Record<string, string | null>; policy?: Policy; mergeSourceIds: string[] }>(change.changesJson);
  const before = parseObject<{ policy?: Policy | null; contracts: Record<string, Record<string, string | null>> }>(change.beforeJson);
  if (!proposal || !before || !proposal.contract || !before.contracts || !Array.isArray(proposal.mergeSourceIds) || (proposal.policy && !parsePolicy(JSON.stringify(proposal.policy))) || (before.policy && !parsePolicy(JSON.stringify(before.policy)))) return <p role="alert">{t('delivery.change.unreadable')}</p>;
  async function submit(approve: boolean) {
    try { const result = (await decide({ variables: { id: change.id, approve, note, ownerId: ownerId || null } })).data?.deliveryChangeDecide; if (result?.success) await refresh(); else setMessage(refusal(result?.message, 'delivery.change.saveFailed')); } catch (failure) { setMessage({ text: String(failure) }); }
  }
  return <article className="observation-card"><h3><Link to={`/work/${change.work.id}`}>{change.work.identifier} {change.work.title}</Link></h3>
    <p>{change.reason}</p><p>{t('delivery.repository', { repository: change.work.repository ?? t('delivery.notSet') })}</p>
    {Object.entries(proposal.contract).map(([field, value]) => <div key={field}><strong>{contractField(t, field)}</strong><p style={{ whiteSpace: 'pre-wrap' }}>{t('delivery.change.before', { value: before.contracts[change.work.id]?.[field] ?? t('delivery.empty') })}</p><p style={{ whiteSpace: 'pre-wrap' }}>{t('delivery.change.after', { value: value ?? t('delivery.empty') })}</p></div>)}
    {before.policy ? <details><summary>{t('delivery.change.previousAuthority')}</summary><Plan policy={before.policy} acceptance={before.contracts[change.work.id]?.acceptance ?? change.work.acceptance} /></details> : null}
    {proposal.policy ? <Plan policy={proposal.policy} acceptance={proposal.contract.acceptance ?? change.work.acceptance} /> : null}
    {proposal.mergeSourceIds.length ? <div><p>{t('delivery.change.consolidate')}</p>{proposal.mergeSourceIds.map((id) => <p key={id}><Link to={`/work/${id}`}>{id}</Link></p>)}</div> : null}
    {change.viewerCanDecide ? <><label>{t('delivery.change.owner')}<Select value={ownerId} onChange={(event) => setOwnerId(event.target.value)}><option value="">{t('delivery.change.keepOwner')}</option>{change.work.team?.memberships.nodes.filter(({ user }) => user.actorKind === 'HUMAN').map(({ user }) => <option key={user.id} value={user.id}>{user.name}</option>)}</Select></label><label>{t('delivery.change.note')}<textarea value={note} onChange={(event) => setNote(event.target.value)} /></label>
    <button type="button" disabled={loading} onClick={() => void submit(true)}>{t('delivery.change.approve')}</button>
    <button type="button" disabled={loading || !note.trim()} onClick={() => void submit(false)}>{t('delivery.change.decline')}</button></> : <p>{t('delivery.change.readOnly')}</p>}
    {message ? <p role="alert">{failureText(message)}</p> : null}
  </article>;
}

export function DeliveryChangeQueue({ repository, noRepository, teamKey, bugsOnly, workId, heading = 'delivery.queue.heading' }: { repository?: string | undefined; noRepository?: boolean | undefined; teamKey?: string | null | undefined; bugsOnly?: boolean | undefined; workId?: string | undefined; heading?: PlainMessageKey }) {
  const t = useT();
  const { data, error, refetch, fetchMore, loading } = useQuery<{ deliveryChanges: { nodes: Change[]; pageInfo: { hasNextPage: boolean; endCursor: string | null } } }>(QUEUE, { variables: { repository: repository || null, noRepository: noRepository ?? false, teamKey: teamKey ?? null, bugsOnly: bugsOnly ?? false, workId: workId ?? null }, notifyOnNetworkStatusChange: true });
  if (error) return isAuthenticationError(error) && !workId ? null : <p role="alert">{loadErrorMessage(error, t('delivery.queue.loadFailed', { reason: error.message }), t('delivery.queue.heading'))}</p>;
  const queue = data?.deliveryChanges;
  if (!queue?.nodes.length) return null;
  return <section className="work-context__section delivery-panel" aria-label={t(heading)}><h2>{t(heading)} · {queue.nodes.length}</h2><p>{t('delivery.queue.note')}</p>
    {queue.nodes.map((change) => <ChangeCard key={change.id} change={change} refresh={() => refetch()} />)}
    {queue.pageInfo.hasNextPage ? <button type="button" disabled={loading} onClick={() => void fetchMore({ variables: { after: queue.pageInfo.endCursor }, updateQuery: (previous, { fetchMoreResult }) => ({ deliveryChanges: { ...fetchMoreResult.deliveryChanges, nodes: [...previous.deliveryChanges.nodes, ...fetchMoreResult.deliveryChanges.nodes] } }) })}>{t('delivery.queue.loadMore')}</button> : null}
  </section>;
}
