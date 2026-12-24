import { useMutation, useQuery } from '@apollo/client/react';
import { useMemo, useState } from 'react';

import { loadErrorMessage } from '../lib/load-errors';
import { Btn } from '../components/Primitives';
import { SettingsSectionHeader } from '../components/SettingsShell';
import { Checkbox, Field, Select, TextArea, TextInput } from '../components/controls';
import { Badge } from '../components/status';
import { Message, useT, type Translate } from '../i18n';
import {
  AUTONOMY_SETTINGS_QUERY,
  WORKFLOW_POLICY_CLEAR_MUTATION,
  WORKFLOW_POLICY_SET_MUTATION,
  WORKSPACE_SETTINGS_SCOPE_ID,
  type AutonomyDecider,
  type AutonomyLevelInfo,
  type AutonomyScope,
  type AutonomySettingsData,
  type AutonomyTemplate,
  type IssueAutonomy,
  type Refusable,
} from './settings-queries';
import { NoticeLine, useAttempt, type Notice } from './WorkspaceSettingsTabs';

// Autonomy policy pages (INV-1489, docs/autonomy-policy.md §2, decision
// INV-1486): one concept, four levels L0–L3 described in both languages, set
// on the workspace (ceiling, locks, templates, pause), adopted by a team and
// optionally overridden by a project. Observing a level before turning it on
// is offered, never forced. Nothing on these pages opens a gate by itself:
// the deciders act from INV-1491 on.

type GateLabelKey = 'admin.autonomy.gate.candidateCommit' | 'admin.autonomy.gate.contractAmendment' | 'admin.autonomy.gate.reviewAccept' | 'admin.autonomy.gate.agentDelegation' | 'admin.autonomy.gate.mergeSignal' | 'admin.autonomy.gate.spendBudget';
type SourceLabelKey = 'admin.autonomy.source.default' | 'admin.autonomy.source.workspace' | 'admin.autonomy.source.team' | 'admin.autonomy.source.project' | 'admin.autonomy.source.ceiling' | 'admin.autonomy.source.agentTrust' | 'admin.autonomy.source.paused';

const GATE_KEYS: Record<string, GateLabelKey> = {
  candidate_commit: 'admin.autonomy.gate.candidateCommit',
  contract_amendment: 'admin.autonomy.gate.contractAmendment',
  review_accept: 'admin.autonomy.gate.reviewAccept',
  agent_delegation: 'admin.autonomy.gate.agentDelegation',
  merge_signal: 'admin.autonomy.gate.mergeSignal',
  spend_budget: 'admin.autonomy.gate.spendBudget',
};

const SOURCE_KEYS: Record<string, SourceLabelKey> = {
  default: 'admin.autonomy.source.default',
  workspace: 'admin.autonomy.source.workspace',
  team: 'admin.autonomy.source.team',
  project: 'admin.autonomy.source.project',
  ceiling: 'admin.autonomy.source.ceiling',
  agent_trust: 'admin.autonomy.source.agentTrust',
  paused: 'admin.autonomy.source.paused',
};

function gateLabel(gate: string, t: Translate): string {
  const key = GATE_KEYS[gate];
  return key ? t(key) : gate;
}

function sourceLabel(source: string, t: Translate): string {
  const key = SOURCE_KEYS[source];
  return key ? t(key) : source;
}

/** Level names when the settings query has not answered; descriptions come from the server. */
const LEVEL_FALLBACK_KEYS: Array<'admin.autonomy.level.l0' | 'admin.autonomy.level.l1' | 'admin.autonomy.level.l2' | 'admin.autonomy.level.l3'> = [
  'admin.autonomy.level.l0', 'admin.autonomy.level.l1', 'admin.autonomy.level.l2', 'admin.autonomy.level.l3',
];

function levelNamesFallback(t: Translate): AutonomyLevelInfo[] {
  return LEVEL_FALLBACK_KEYS.map((key, level) => ({ level, name: t(key), descriptionEn: '', descriptionZh: '', gates: [] }));
}

type SetVariables = { input: { scope: AutonomyScope; scopeId: string; level: number; reason: string; gates?: unknown; intake?: unknown; locked?: string[]; observeDays?: number; paused?: boolean; defaultLevel?: number; templates?: unknown; completionReply?: string } };
type ClearVariables = { input: { scope: AutonomyScope; scopeId: string; reason: string } };

function useAutonomySettings(scope: AutonomyScope, scopeId: string) {
  return useQuery<AutonomySettingsData, { scope: AutonomyScope; scopeId: string }>(AUTONOMY_SETTINGS_QUERY, { variables: { scope, scopeId } });
}

/** `L1 · Low-risk pass-through` with both descriptions underneath. */
export function LevelOption({ info, checked, disabled, lockedWhy, onSelect, name }: { info: AutonomyLevelInfo; checked: boolean; disabled?: boolean; lockedWhy?: string | null; onSelect: () => void; name: string }) {
  return (
    <label className={`autonomy-level${checked ? ' autonomy-level--on' : ''}${disabled ? ' autonomy-level--locked' : ''}`}>
      <input type="radio" name={name} aria-label={info.name} checked={checked} disabled={disabled} onChange={onSelect} />
      <span className="autonomy-level__body">
        <strong>{info.name}</strong>
        {disabled && lockedWhy ? <span className="field__hint"> 🔒 {lockedWhy}</span> : null}
        <span className="autonomy-level__text">{info.descriptionEn}</span>
        <span className="autonomy-level__text" lang="zh">{info.descriptionZh}</span>
      </span>
    </label>
  );
}

export function AutonomyBadge({ autonomy }: { autonomy: IssueAutonomy | null | undefined }) {
  const t = useT();
  if (!autonomy) return null;
  const source = sourceLabel(autonomy.source, t);
  return (
    <Badge title={t('admin.autonomy.badgeTitle', { name: autonomy.name, source })} tone={autonomy.level === 0 ? 'neutral' : 'accent'}>
      L{autonomy.level}{autonomy.observing ? t('admin.autonomy.badgeObserving') : ''}
    </Badge>
  );
}

// --- Workspace (Admin) -----------------------------------------------------

export function AdminAutonomyTab() {
  const t = useT();
  const { data, loading, error, refetch } = useAutonomySettings('WORKSPACE', WORKSPACE_SETTINGS_SCOPE_ID);
  if (error) return <p role="alert">{loadErrorMessage(error, t('admin.autonomy.loadError', { message: error.message }))}</p>;
  if (loading || !data) return <p role="status">{t('common.loading')}</p>;
  return <WorkspaceAutonomyForm key={data.autonomySettings.active?.id ?? 'none'} data={data} onSaved={() => void refetch()} />;
}

function WorkspaceAutonomyForm({ data, onSaved }: { data: AutonomySettingsData; onSaved: () => void }) {
  const t = useT();
  const attempt = useAttempt();
  const settings = data.autonomySettings;
  const [runSet] = useMutation<{ workflowPolicySet: Refusable<object> }, SetVariables>(WORKFLOW_POLICY_SET_MUTATION);
  const [notice, setNotice] = useState<Notice>(null);
  const [ceiling, setCeiling] = useState(settings.active?.level ?? 0);
  const [defaultLevel, setDefaultLevel] = useState(settings.defaultLevel);
  const [locked, setLocked] = useState<string[]>(settings.active?.locked ?? []);
  const [templates, setTemplates] = useState<AutonomyTemplate[]>(settings.templates);
  const [completionReply, setCompletionReply] = useState(settings.completionReply ?? '');
  const [newTemplate, setNewTemplate] = useState<{ name: string; level: number }>({ name: '', level: 1 });
  const [reason, setReason] = useState('');
  const extraGates = settings.gates.filter((gate) => gate !== 'merge_signal' && gate !== 'spend_budget');

  function save(extra: Partial<SetVariables['input']> = {}) {
    void attempt(
      () => runSet({ variables: { input: { scope: 'WORKSPACE', scopeId: WORKSPACE_SETTINGS_SCOPE_ID, level: ceiling, defaultLevel, locked, templates: templates.map((template) => ({ name: template.name, level: template.level, ...(template.gates ? { gates: template.gates } : {}) })), completionReply, reason, ...extra } } }),
      (d) => d.workflowPolicySet,
      extra.paused === true ? t('admin.autonomy.pausedAllNotice') : extra.paused === false ? t('admin.autonomy.resumedNotice') : t('admin.autonomy.savedNotice'),
      setNotice,
    ).then((ok) => { if (ok) { setReason(''); onSaved(); } });
  }

  return (
    <section aria-label={t('admin.autonomy.section')}>
      <SettingsSectionHeader title={t('admin.autonomy.section')}>
        {t('admin.autonomy.intro')}
      </SettingsSectionHeader>
      <NoticeLine notice={notice} />
      {settings.paused ? (
        <p role="status" className="autonomy-paused">
          <Badge tone="warn">{t('admin.autonomy.pausedBadge')}</Badge> {t('admin.autonomy.pausedNote')} <Btn size="sm" onClick={() => save({ paused: false })} disabled={!reason.trim()}>{t('admin.autonomy.resume')}</Btn>
        </p>
      ) : null}
      <div className="form-stack">
        <fieldset className="settings-fieldset">
          <legend className="field__label">{t('admin.autonomy.ceiling')}</legend>
          <span className="field__hint">
            <Message id="admin.autonomy.ceilingHint" values={{ level: settings.ceiling, paused: settings.paused ? <span>{t('admin.autonomy.pausedSuffix')}</span> : null }} />
          </span>
          <div className="autonomy-levels">
            {settings.levels.map((info) => (
              <LevelOption key={info.level} name="ceiling" info={info} checked={ceiling === info.level} onSelect={() => setCeiling(info.level)} />
            ))}
          </div>
        </fieldset>
        <Field label={t('admin.autonomy.defaultForTeams')} hint={t('admin.autonomy.defaultForTeamsHint')} layout="aside">
          <Select aria-label={t('admin.autonomy.defaultForTeams')} value={defaultLevel} onChange={(e) => setDefaultLevel(Number(e.target.value))}>
            {settings.levels.map((info) => <option key={info.level} value={info.level}>{info.name}</option>)}
          </Select>
        </Field>
        <fieldset className="settings-fieldset">
          <legend className="field__label">{t('admin.autonomy.alwaysNeedsPerson')}</legend>
          <span className="field__hint">{t('admin.autonomy.alwaysNeedsPersonHint')}</span>
          <div className="checkbox-group">
            {settings.builtInLocks.map((lock) => (
              <Checkbox key={lock.id} checked disabled label={<>{lock.reason}</>} aria-label={t('admin.autonomy.lockLabel', { id: lock.id })} />
            ))}
            {extraGates.map((gate) => (
              <Checkbox
                key={gate}
                aria-label={t('admin.autonomy.lockLabel', { id: gate })}
                checked={locked.includes(gate)}
                onChange={(e) => setLocked((current) => (e.target.checked ? [...current, gate] : current.filter((id) => id !== gate)))}
                label={<Message id="admin.autonomy.gateWaitsForPerson" values={{ gate: gateLabel(gate, t) }} />}
              />
            ))}
          </div>
        </fieldset>
        <fieldset className="settings-fieldset">
          <legend className="field__label">{t('admin.autonomy.templates')}</legend>
          <span className="field__hint">{t('admin.autonomy.templatesHint')}</span>
          <ul className="autonomy-templates" aria-label={t('admin.autonomy.templates')}>
            {templates.map((template, index) => (
              <li key={`${template.name}-${index}`}>
                <span>{template.name}</span> <Badge mono>L{template.level}</Badge>{' '}
                <Btn size="sm" variant="ghost" aria-label={t('admin.autonomy.removeTemplate', { name: template.name })} onClick={() => setTemplates((current) => current.filter((_, i) => i !== index))}>{t('admin.autonomy.remove')}</Btn>
              </li>
            ))}
          </ul>
          <div className="inline-form">
            <TextInput aria-label={t('admin.autonomy.newTemplateName')} placeholder={t('admin.autonomy.templateNamePlaceholder')} value={newTemplate.name} onChange={(e) => setNewTemplate({ ...newTemplate, name: e.target.value })} />
            <Select aria-label={t('admin.autonomy.newTemplateLevel')} value={newTemplate.level} onChange={(e) => setNewTemplate({ ...newTemplate, level: Number(e.target.value) })}>
              {settings.levels.map((info) => <option key={info.level} value={info.level}>{info.name}</option>)}
            </Select>
            <Btn size="sm" onClick={() => { if (newTemplate.name.trim()) { setTemplates((current) => [...current, { name: newTemplate.name.trim(), level: newTemplate.level }]); setNewTemplate({ name: '', level: 1 }); } }}>{t('admin.autonomy.addTemplate')}</Btn>
          </div>
        </fieldset>
        <Field label={t('admin.autonomy.completionReply')} hint={t('admin.autonomy.completionReplyHint')}>
          <TextArea aria-label={t('admin.autonomy.completionReplyTemplate')} rows={4} value={completionReply} onChange={(e) => setCompletionReply(e.target.value)} placeholder={t('admin.autonomy.defaultTemplatePlaceholder')} />
        </Field>
        <Field label={t('admin.autonomy.reason')} hint={t('admin.autonomy.reasonHint')} layout="aside">
          <TextInput aria-label={t('admin.autonomy.reasonAria')} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('admin.autonomy.whyPlaceholder')} />
        </Field>
        <div className="inline-form">
          <Btn variant="accent" size="md" onClick={() => save()} disabled={!reason.trim()}>{t('admin.autonomy.save')}</Btn>
          {!settings.paused ? <Btn size="md" variant="danger" onClick={() => save({ paused: true })} disabled={!reason.trim()}>{t('admin.autonomy.pauseAll')}</Btn> : null}
        </div>
        <ChangeHistory history={settings.history} />
      </div>
    </section>
  );
}

function ChangeHistory({ history }: { history: AutonomySettingsData['autonomySettings']['history'] }) {
  const t = useT();
  if (!history.length) return null;
  return (
    <details className="autonomy-history">
      <summary>{t('admin.autonomy.changeHistory', { count: history.length })}</summary>
      <ul aria-label={t('admin.autonomy.changeHistoryLabel')}>
        {history.map((row) => (
          <li key={row.id}>
            <span className="mono">{t('admin.autonomy.version', { version: row.version })}</span> · L{row.level}{row.paused ? t('admin.autonomy.historyPaused') : ''}{row.observeUntil ? t('admin.autonomy.historyObserving', { date: new Date(row.observeUntil).toLocaleDateString() }) : ''} · {new Date(row.createdAt).toLocaleString()}{row.reason ? ` · ${row.reason}` : ''}
          </li>
        ))}
      </ul>
    </details>
  );
}

// --- Team (Owner) ----------------------------------------------------------

type ConditionRow = { field: string; op: 'eq' | 'in' | 'not_in' | 'gte' | 'lte'; value: string };

function rowsToPredicate(rows: ConditionRow[]): unknown | null {
  const clauses = rows.filter((row) => row.field && row.value.trim()).map((row) => {
    const raw = row.value.trim();
    const scalar = (text: string): string | number | boolean => (text === 'true' ? true : text === 'false' ? false : Number.isFinite(Number(text)) && text !== '' ? Number(text) : text);
    if (row.op === 'in' || row.op === 'not_in') return { field: row.field, [row.op]: raw.split(',').map((part) => scalar(part.trim())) };
    if (row.op === 'gte' || row.op === 'lte') return { field: row.field, [row.op]: Number(raw) };
    return { field: row.field, eq: scalar(raw) };
  });
  return clauses.length ? { all: clauses } : null;
}

export function TeamAutonomySection({ teamId }: { teamId: string }) {
  const t = useT();
  const { data, loading, error, refetch } = useAutonomySettings('TEAM', teamId);
  if (error) return <p role="alert">{loadErrorMessage(error, t('admin.autonomy.loadError', { message: error.message }))}</p>;
  if (loading || !data) return <p role="status">{t('common.loading')}</p>;
  return <TeamAutonomyForm key={data.autonomySettings.active?.id ?? 'none'} teamId={teamId} data={data} onSaved={() => void refetch()} />;
}

function TeamAutonomyForm({ teamId, data, onSaved }: { teamId: string; data: AutonomySettingsData; onSaved: () => void }) {
  const t = useT();
  const attempt = useAttempt();
  const settings = data.autonomySettings;
  const [runSet] = useMutation<{ workflowPolicySet: Refusable<object> }, SetVariables>(WORKFLOW_POLICY_SET_MUTATION);
  const [notice, setNotice] = useState<Notice>(null);
  const [level, setLevel] = useState(settings.active?.level ?? settings.defaultLevel);
  const [gates, setGates] = useState<Record<string, AutonomyDecider>>(() => Object.fromEntries(Object.entries(settings.active?.gates ?? {}).map(([gate, rule]) => [gate, rule.decider])));
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [intakeRows, setIntakeRows] = useState<ConditionRow[]>([]);
  const [observeDays, setObserveDays] = useState(7);
  const [reason, setReason] = useState('');
  const preset = useMemo(() => settings.levels.find((info) => info.level === level) ?? settings.levels[0]!, [settings.levels, level]);
  const observing = settings.active?.observeUntil && new Date(settings.active.observeUntil) > new Date();

  function save(days: number) {
    const overrides = Object.fromEntries(Object.entries(gates).filter(([gate, decider]) => decider !== preset.gates.find((entry) => entry.gate === gate)?.decider).map(([gate, decider]) => [gate, { decider }]));
    const intake = level === 3 ? rowsToPredicate(intakeRows) : null;
    void attempt(
      () => runSet({ variables: { input: { scope: 'TEAM', scopeId: teamId, level, reason, gates: overrides, ...(intake ? { intake } : {}), observeDays: days } } }),
      (d) => d.workflowPolicySet,
      days > 0 ? t('admin.autonomy.observingNotice', { level, days }) : t('admin.autonomy.setNotice', { level }),
      setNotice,
    ).then((ok) => { if (ok) { setReason(''); onSaved(); } });
  }

  return (
    <section aria-label={t('admin.autonomy.section')}>
      <SettingsSectionHeader title={t('admin.autonomy.section')}>
        <Message id="admin.autonomy.teamIntro" values={{ level: settings.ceiling, paused: settings.paused ? <span>{t('admin.autonomy.pausedSuffixTeam')}</span> : null }} />
      </SettingsSectionHeader>
      <NoticeLine notice={notice} />
      {settings.active ? (
        <p className="field__hint">
          <Message
            id="admin.autonomy.teamCurrent"
            values={{
              level: settings.active.level,
              version: settings.active.version,
              observing: observing ? <span>{t('admin.autonomy.historyObserving', { date: new Date(settings.active.observeUntil!).toLocaleDateString() })}</span> : null,
              reason: settings.active.reason ? <span>{` · ${settings.active.reason}`}</span> : null,
            }}
          />
        </p>
      ) : (
        <p className="field__hint">{t('admin.autonomy.noTeamChoice', { level: settings.defaultLevel })}</p>
      )}
      {settings.templates.length ? (
        <div className="inline-form" aria-label={t('admin.autonomy.templates')}>
          <span className="field__hint">{t('admin.autonomy.startFromTemplate')}</span>
          {settings.templates.map((template) => (
            <Btn key={template.name} size="sm" variant="ghost" disabled={template.level > settings.ceiling} onClick={() => { setLevel(template.level); setGates(Object.fromEntries(Object.entries((template.gates as Record<string, { decider: AutonomyDecider }> | null) ?? {}).map(([gate, rule]) => [gate, rule.decider]))); }}>
              {t('admin.autonomy.templateLevel', { name: template.name, level: template.level })}
            </Btn>
          ))}
        </div>
      ) : null}
      <div className="autonomy-levels">
        {settings.levels.map((info) => (
          <LevelOption
            key={info.level}
            name="team-level"
            info={info}
            checked={level === info.level}
            disabled={info.level > settings.ceiling}
            lockedWhy={info.level > settings.ceiling ? t('admin.autonomy.aboveCeilingWhy', { level: settings.ceiling }) : null}
            onSelect={() => setLevel(info.level)}
          />
        ))}
      </div>
      <details className="autonomy-advanced" open={showAdvanced} onToggle={(e) => setShowAdvanced((e.target as HTMLDetailsElement).open)}>
        <summary>{t('admin.autonomy.advanced')}</summary>
        <table className="data-table" aria-label={t('admin.autonomy.perStep')}>
          <thead><tr><th>{t('admin.autonomy.step')}</th><th>{t('admin.autonomy.whoDecides', { level })}</th></tr></thead>
          <tbody>
            {preset.gates.map((entry) => {
              const current = gates[entry.gate] ?? entry.decider;
              const options: AutonomyDecider[] = entry.decider === 'auto' ? ['auto', 'human'] : entry.decider === 'none' ? ['none'] : ['human'];
              return (
                <tr key={entry.gate}>
                  <td>{gateLabel(entry.gate, t)}</td>
                  <td>
                    <Select aria-label={t('admin.autonomy.deciderFor', { gate: entry.gate })} size="sm" value={current} disabled={options.length === 1} onChange={(e) => setGates((state) => ({ ...state, [entry.gate]: e.target.value as AutonomyDecider }))}>
                      {options.map((option) => <option key={option} value={option}>{option === 'auto' ? t('admin.autonomy.deciderAuto') : option === 'human' ? t('admin.autonomy.deciderHuman') : t('admin.autonomy.deciderNone')}</option>)}
                    </Select>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="field__hint">{t('admin.autonomy.advancedHint')}</p>
      </details>
      {level === 3 ? (
        <fieldset className="settings-fieldset" aria-label={t('admin.autonomy.intakeRule')}>
          <legend className="field__label">{t('admin.autonomy.intakeRuleL3')}</legend>
          <span className="field__hint">{t('admin.autonomy.intakeHint')}</span>
          {intakeRows.map((row, index) => (
            <div className="inline-form" key={index}>
              <Select aria-label={t('admin.autonomy.intakeField', { index: index + 1 })} size="sm" value={row.field} onChange={(e) => setIntakeRows((rows) => rows.map((r, i) => (i === index ? { ...r, field: e.target.value } : r)))}>
                <option value="">{t('admin.autonomy.intakeFieldPlaceholder')}</option>
                {settings.conditionFields.map((field) => <option key={field} value={field}>{field}</option>)}
              </Select>
              <Select aria-label={t('admin.autonomy.intakeOperator', { index: index + 1 })} size="sm" value={row.op} onChange={(e) => setIntakeRows((rows) => rows.map((r, i) => (i === index ? { ...r, op: e.target.value as ConditionRow['op'] } : r)))}>
                {(['eq', 'in', 'not_in', 'gte', 'lte'] as const).map((op) => <option key={op} value={op}>{op}</option>)}
              </Select>
              <TextInput aria-label={t('admin.autonomy.intakeValue', { index: index + 1 })} size="sm" value={row.value} placeholder={t('admin.autonomy.intakeValuePlaceholder')} onChange={(e) => setIntakeRows((rows) => rows.map((r, i) => (i === index ? { ...r, value: e.target.value } : r)))} />
              <Btn size="sm" variant="ghost" onClick={() => setIntakeRows((rows) => rows.filter((_, i) => i !== index))}>{t('admin.autonomy.remove')}</Btn>
            </div>
          ))}
          <Btn size="sm" onClick={() => setIntakeRows((rows) => [...rows, { field: '', op: 'eq', value: '' }])}>{t('admin.autonomy.addCondition')}</Btn>
        </fieldset>
      ) : null}
      <Field label={t('admin.autonomy.reason')} hint={t('admin.autonomy.reasonHint')} layout="aside">
        <TextInput aria-label={t('admin.autonomy.reasonAria')} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('admin.autonomy.whyPlaceholder')} />
      </Field>
      <div className="inline-form">
        <Btn variant="accent" size="md" onClick={() => save(0)} disabled={!reason.trim()}>{t('admin.autonomy.turnOnNow')}</Btn>
        <span className="field__hint">{t('admin.autonomy.orTryFirst')}</span>
        <TextInput aria-label={t('admin.autonomy.observeForDays')} type="number" size="sm" min={1} max={90} value={observeDays} onChange={(e) => setObserveDays(Math.max(1, Number(e.target.value) || 1))} />
        <Btn size="md" onClick={() => save(observeDays)} disabled={!reason.trim()}>{t('admin.autonomy.observeFor', { days: observeDays })}</Btn>
      </div>
      <p className="field__hint">{t('admin.autonomy.observeHint', { level })}</p>
      <ChangeHistory history={settings.history} />
    </section>
  );
}

// --- Project (inherit or override) -----------------------------------------

export function ProjectAutonomyField({ projectId, autonomy, onChanged }: { projectId: string; autonomy: IssueAutonomy | null | undefined; onChanged: () => void }) {
  const t = useT();
  const attempt = useAttempt();
  const { data } = useAutonomySettings('PROJECT', projectId);
  // Rendered inside the project dialog, whose own query may answer first: tolerate a different shape.
  const ceiling = data?.autonomySettings?.ceiling ?? 3;
  const levels = data?.autonomySettings?.levels?.length ? data.autonomySettings.levels : levelNamesFallback(t);
  const [runSet] = useMutation<{ workflowPolicySet: Refusable<object> }, SetVariables>(WORKFLOW_POLICY_SET_MUTATION);
  const [runClear] = useMutation<{ workflowPolicyClear: Refusable<object> }, ClearVariables>(WORKFLOW_POLICY_CLEAR_MUTATION);
  const overridden = autonomy?.requestedBy === 'project';
  const [mode, setMode] = useState<'inherit' | 'override'>(overridden ? 'override' : 'inherit');
  const [level, setLevel] = useState(overridden ? autonomy!.requested : (autonomy?.level ?? 0));
  const [reason, setReason] = useState('');
  const [notice, setNotice] = useState<Notice>(null);
  const dirty = overridden ? mode === 'inherit' || level !== autonomy!.requested : mode === 'override';

  function apply() {
    const run = mode === 'inherit'
      ? attempt(() => runClear({ variables: { input: { scope: 'PROJECT', scopeId: projectId, reason } } }), (d) => d.workflowPolicyClear, t('admin.autonomy.projectInheritedNotice'), setNotice)
      : attempt(() => runSet({ variables: { input: { scope: 'PROJECT', scopeId: projectId, level, reason } } }), (d) => d.workflowPolicySet, t('admin.autonomy.projectSetNotice', { level }), setNotice);
    void run.then((ok) => { if (ok) { setReason(''); onChanged(); } });
  }

  return (
    <fieldset className="settings-fieldset" aria-label={t('admin.autonomy.section')}>
      <legend className="field__label">{t('admin.autonomy.section')} <AutonomyBadge autonomy={autonomy} /></legend>
      <span className="field__hint">
        <Message
          id="admin.autonomy.projectHint"
          values={{ state: autonomy ? t('admin.autonomy.state', { name: autonomy.name, source: sourceLabel(autonomy.source, t) }) : t('admin.autonomy.unknown') }}
        />
      </span>
      <NoticeLine notice={notice} />
      <label className="autonomy-level">
        <input type="radio" name="project-autonomy" aria-label={t('admin.autonomy.inheritFromTeam')} checked={mode === 'inherit'} onChange={() => setMode('inherit')} />
        <span>{t('admin.autonomy.inheritFromTeam')}</span>
      </label>
      <label className="autonomy-level">
        <input type="radio" name="project-autonomy" aria-label={t('admin.autonomy.overrideForProject')} checked={mode === 'override'} onChange={() => setMode('override')} />
        <span>{t('admin.autonomy.overrideForProject')}</span>
      </label>
      {mode === 'override' ? (
        <Select aria-label={t('admin.autonomy.projectLevel')} size="sm" value={level} onChange={(e) => setLevel(Number(e.target.value))}>
          {levels.map((info) => <option key={info.level} value={info.level} disabled={info.level > ceiling}>{info.name}{info.level > ceiling ? t('admin.autonomy.aboveCeiling') : ''}</option>)}
        </Select>
      ) : null}
      {dirty ? (
        <div className="inline-form">
          <TextInput aria-label={t('admin.autonomy.projectReasonAria')} size="sm" value={reason} onChange={(e) => setReason(e.target.value)} placeholder={t('admin.autonomy.whyPlaceholderShort')} />
          <Btn size="sm" variant="accent" onClick={apply} disabled={!reason.trim()}>{t('admin.autonomy.apply')}</Btn>
        </div>
      ) : null}
    </fieldset>
  );
}
