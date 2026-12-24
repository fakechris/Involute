import { useMutation, useQuery } from '@apollo/client/react';
import { useState } from 'react';

import { loadErrorMessage } from '../lib/load-errors';
import { Btn } from '../components/Primitives';
import { SettingsSectionHeader } from '../components/SettingsShell';
import { Checkbox, Field, Select, TextArea, TextInput } from '../components/controls';
import { Badge } from '../components/status';
import { useT, type Translate } from '../i18n';
import {
  FIELD_DEFINITION_DEACTIVATE_MUTATION,
  FIELD_DEFINITION_RENAME_MUTATION,
  FIELD_DEFINITION_SET_MUTATION,
  FIELD_PROJECTS_QUERY,
  FIELD_SETTINGS_QUERY,
  WORKSPACE_SETTINGS_SCOPE_ID,
  type AutonomyScope,
  type FieldDefinitionRow,
  type FieldSettingsData,
  type FieldType,
  type Refusable,
  type WorkKindName,
} from './settings-queries';
import { NoticeLine, useAttempt, type Notice } from './WorkspaceSettingsTabs';

// Fields settings (INV-1504, docs/field-definitions.md §7, decision INV-1501):
// Administration → Fields for the workspace (Admin), Team settings → Fields for
// a team or one of its projects (Owner). A field is configuration, not a
// column; values stay on items when a field is retired, and a key is renamed
// only with a reason.

type TypeLabelKey = 'admin.fields.type.text' | 'admin.fields.type.number' | 'admin.fields.type.boolean' | 'admin.fields.type.date' | 'admin.fields.type.enum' | 'admin.fields.type.multiEnum' | 'admin.fields.type.workRef' | 'admin.fields.type.userRef' | 'admin.fields.type.url';
type KindLabelKey = 'admin.fields.kind.issue' | 'admin.fields.kind.epic' | 'admin.fields.kind.milestone' | 'admin.fields.kind.decision' | 'admin.fields.kind.project';
type ItemTypeLabelKey = 'admin.fields.itemType.bug' | 'admin.fields.itemType.feature' | 'admin.fields.itemType.improvement' | 'admin.fields.itemType.research' | 'admin.fields.itemType.incident';

const TYPES: Array<{ type: FieldType; key: TypeLabelKey }> = [
  { type: 'TEXT', key: 'admin.fields.type.text' },
  { type: 'NUMBER', key: 'admin.fields.type.number' },
  { type: 'BOOLEAN', key: 'admin.fields.type.boolean' },
  { type: 'DATE', key: 'admin.fields.type.date' },
  { type: 'ENUM', key: 'admin.fields.type.enum' },
  { type: 'MULTI_ENUM', key: 'admin.fields.type.multiEnum' },
  { type: 'WORK_REF', key: 'admin.fields.type.workRef' },
  { type: 'USER_REF', key: 'admin.fields.type.userRef' },
  { type: 'URL', key: 'admin.fields.type.url' },
];
const KINDS: Array<{ kind: WorkKindName; key: KindLabelKey }> = [
  { kind: 'ISSUE', key: 'admin.fields.kind.issue' },
  { kind: 'EPIC', key: 'admin.fields.kind.epic' },
  { kind: 'MILESTONE', key: 'admin.fields.kind.milestone' },
  { kind: 'DECISION', key: 'admin.fields.kind.decision' },
  { kind: 'PROJECT', key: 'admin.fields.kind.project' },
];
const ITEM_TYPES: Array<{ type: string; key: ItemTypeLabelKey }> = [
  { type: 'bug', key: 'admin.fields.itemType.bug' },
  { type: 'feature', key: 'admin.fields.itemType.feature' },
  { type: 'improvement', key: 'admin.fields.itemType.improvement' },
  { type: 'research', key: 'admin.fields.itemType.research' },
  { type: 'incident', key: 'admin.fields.itemType.incident' },
];
const typeLabel = (type: FieldType, t: Translate) => {
  const entry = TYPES.find((candidate) => candidate.type === type);
  return entry ? t(entry.key) : type;
};

type Scope = { scope: AutonomyScope; scopeId: string };
type SetInput = {
  scope: AutonomyScope; scopeId: string; key: string; label: string; description?: string | null; type: FieldType;
  options?: Array<{ value: string; label: string; archived?: boolean }> | null; appliesTo: { kinds: WorkKindName[]; types?: string[] | null };
  required: boolean; defaultValue?: unknown; searchable: boolean; reason: string;
};

interface Draft {
  key: string;
  label: string;
  description: string;
  type: FieldType;
  options: string;
  kinds: WorkKindName[];
  anyType: boolean;
  types: string[];
  required: boolean;
  defaultValue: string;
  searchable: boolean;
}

const EMPTY_DRAFT: Draft = { key: '', label: '', description: '', type: 'TEXT', options: '', kinds: ['ISSUE'], anyType: true, types: [], required: false, defaultValue: '', searchable: false };

function draftFrom(row: FieldDefinitionRow): Draft {
  const anyType = row.appliesTo.types.includes('any');
  return {
    key: row.key,
    label: row.label,
    description: row.description ?? '',
    type: row.type,
    // Archived options keep their flag through an edit (INV-1524).
    options: row.options.map((option) => `${option.value} | ${option.label || option.value}${option.archived ? ' | archived' : ''}`).join('\n'),
    kinds: row.appliesTo.kinds,
    anyType,
    types: anyType ? [] : row.appliesTo.types,
    required: row.required,
    defaultValue: row.defaultValue === null || row.defaultValue === undefined ? '' : Array.isArray(row.defaultValue) ? row.defaultValue.join(', ') : String(row.defaultValue),
    searchable: row.searchable,
  };
}

/** `value | Label | archived` per line; the label defaults to the value, `archived` retires the option. */
export function parseOptions(text: string): Array<{ value: string; label: string; archived?: boolean }> {
  return text.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
    const parts = line.split('|');
    const archived = parts.length >= 3 && parts.at(-1)!.trim().toLowerCase() === 'archived';
    if (archived) parts.pop();
    const [value, ...label] = parts;
    const trimmed = value!.trim();
    return { value: trimmed, label: label.join('|').trim() || trimmed, ...(archived ? { archived: true } : {}) };
  });
}

function parseDefault(type: FieldType, text: string): unknown {
  const value = text.trim();
  if (!value) return null;
  if (type === 'NUMBER') return Number(value);
  if (type === 'BOOLEAN') return value === 'true';
  if (type === 'MULTI_ENUM') return value.split(',').map((entry) => entry.trim()).filter(Boolean);
  return value;
}

function indexStatus(row: FieldDefinitionRow, t: Translate): string {
  if (row.indexJob === 'BACKFILL') return t('admin.fields.indexing', { count: row.indexProcessed });
  if (row.indexJob === 'CLEANUP') return t('admin.fields.cleaningUp', { count: row.indexProcessed });
  return row.searchable ? t('admin.fields.searchableIndex') : '—';
}

export function AdminFieldsTab() {
  const t = useT();
  return (
    <FieldsManager
      scope="WORKSPACE"
      scopeId={WORKSPACE_SETTINGS_SCOPE_ID}
      title={t('settings.tab.fields')}
      intro={t('admin.fields.workspaceIntro')}
    />
  );
}

export function TeamFieldsSection({ teamId, teamKey }: { teamId: string; teamKey: string }) {
  const t = useT();
  const projects = useQuery<{ issues: { nodes: Array<{ id: string; identifier: string; title: string; commitmentStatus: string }> } }, { teamKey: string }>(FIELD_PROJECTS_QUERY, { variables: { teamKey } });
  const [target, setTarget] = useState<string>('team');
  const committed = (projects.data?.issues.nodes ?? []).filter((project) => project.commitmentStatus === 'COMMITTED');
  const scope: Scope = target === 'team' ? { scope: 'TEAM', scopeId: teamId } : { scope: 'PROJECT', scopeId: target };
  return (
    <div>
      <Field label={t('admin.fields.of')} hint={t('admin.fields.ofHint')} layout="aside">
        <Select aria-label={t('admin.fields.of')} value={target} onChange={(event) => setTarget(event.target.value)}>
          <option value="team">{t('admin.fields.thisTeam')}</option>
          {committed.map((project) => <option key={project.id} value={project.id}>{project.identifier} {project.title}</option>)}
        </Select>
      </Field>
      <FieldsManager
        key={`${scope.scope}:${scope.scopeId}`}
        scope={scope.scope}
        scopeId={scope.scopeId}
        title={t('settings.tab.fields')}
        intro={t('admin.fields.teamIntro')}
      />
    </div>
  );
}

export function FieldsManager({ scope, scopeId, title, intro }: Scope & { title: string; intro: string }) {
  const t = useT();
  const attempt = useAttempt();
  const { data, loading, error, refetch } = useQuery<FieldSettingsData, Scope>(FIELD_SETTINGS_QUERY, { variables: { scope, scopeId }, pollInterval: 0 });
  const [runSet] = useMutation<{ fieldDefinitionSet: Refusable<object> }, { input: SetInput }>(FIELD_DEFINITION_SET_MUTATION);
  const [runDeactivate] = useMutation<{ fieldDefinitionDeactivate: Refusable<object> }, { input: Scope & { key: string; reason: string } }>(FIELD_DEFINITION_DEACTIVATE_MUTATION);
  const [runRename] = useMutation<{ fieldDefinitionRename: Refusable<object> }, { input: Scope & { from: string; to: string; reason: string } }>(FIELD_DEFINITION_RENAME_MUTATION);
  const [notice, setNotice] = useState<Notice>(null);
  const [reason, setReason] = useState('');
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ from: string; to: string } | null>(null);

  if (error) return <p role="alert">{loadErrorMessage(error, t('admin.fields.loadError', { message: error.message }))}</p>;
  if (loading || !data) return <p role="status">{t('common.loading')}</p>;

  const limits = data.fieldLimits;
  const rows = data.fieldDefinitions;
  const active = rows.filter((row) => row.active);
  const retired = rows.filter((row) => !row.active);
  const stale = active.filter((row) => row.stale);
  const editingRow = editing ? rows.find((row) => row.key === editing) ?? null : null;
  const done = (ok: boolean) => { if (ok) { setReason(''); setDraft(null); setEditing(null); setRenaming(null); void refetch(); } };

  function save() {
    if (!draft) return;
    const options = draft.type === 'ENUM' || draft.type === 'MULTI_ENUM' ? parseOptions(draft.options) : null;
    const input: SetInput = {
      scope, scopeId,
      key: draft.key.trim(),
      label: draft.label.trim(),
      description: draft.description.trim() || null,
      type: draft.type,
      options,
      appliesTo: { kinds: draft.kinds, types: draft.anyType ? null : draft.types },
      required: draft.required,
      defaultValue: parseDefault(draft.type, draft.defaultValue),
      searchable: draft.searchable,
      reason,
    };
    void attempt(() => runSet({ variables: { input } }), (d) => d.fieldDefinitionSet, t('admin.fields.savedNotice', { key: input.key }), setNotice).then(done);
  }

  function deactivate(key: string) {
    void attempt(() => runDeactivate({ variables: { input: { scope, scopeId, key, reason } } }), (d) => d.fieldDefinitionDeactivate, t('admin.fields.retiredNotice', { key }), setNotice).then(done);
  }

  function rename() {
    if (!renaming) return;
    void attempt(() => runRename({ variables: { input: { scope, scopeId, from: renaming.from, to: renaming.to.trim(), reason } } }), (d) => d.fieldDefinitionRename, t('admin.fields.renamedNotice', { from: renaming.from, to: renaming.to.trim() }), setNotice).then(done);
  }

  const atLimit = active.length >= limits.activePerScope;

  return (
    <section aria-label={title}>
      <SettingsSectionHeader title={title}>{intro}</SettingsSectionHeader>
      <NoticeLine notice={notice} />
      <p className="field__hint" role="status" aria-label={t('admin.fields.quotaLabel')}>
        {t('admin.fields.quota', { used: active.length, limit: limits.activePerScope, options: limits.enumOptions })}
      </p>
      <Field label={t('admin.fields.reason')} hint={t('admin.fields.reasonHint')} layout="aside">
        <TextInput aria-label={t('admin.fields.reasonAria')} value={reason} onChange={(event) => setReason(event.target.value)} placeholder={t('admin.fields.whyPlaceholder')} />
      </Field>

      {rows.length ? (
        <table className="fields-table" aria-label={t('admin.fields.definitionsLabel')}>
          <thead>
            <tr><th>{t('admin.fields.field')}</th><th>{t('admin.fields.type')}</th><th>{t('admin.fields.appliesTo')}</th><th>{t('admin.fields.items')}</th><th>{t('admin.fields.lastWritten')}</th><th>{t('admin.fields.index')}</th><th aria-label={t('admin.fields.actions')} /></tr>
          </thead>
          <tbody>
            {[...active, ...retired].map((row) => (
              <tr key={row.key} className={row.active ? undefined : 'fields-table__retired'}>
                <td>
                  <strong>{row.label}</strong>{row.required ? <Badge tone="accent">{t('admin.fields.requiredBadge')}</Badge> : null}{!row.active ? <Badge>{t('admin.fields.retiredBadge')}</Badge> : null}{row.stale ? <Badge tone="warn">{t('admin.fields.staleBadge')}</Badge> : null}
                  <div className="fields-table__key">{row.key}{row.previousKey ? t('admin.fields.wasKey', { key: row.previousKey }) : ''}</div>
                </td>
                <td>{typeLabel(row.type, t)}{row.options.length ? t('admin.fields.optionCount', { count: row.options.length }) : ''}</td>
                <td>{row.appliesTo.kinds.join(', ')} · {row.appliesTo.types.includes('any') ? t('admin.fields.anyTypeCell') : row.appliesTo.types.join(', ')}</td>
                <td>{row.usageCount}</td>
                <td>{row.lastWrittenAt ? new Date(row.lastWrittenAt).toLocaleDateString() : t('admin.fields.never')}</td>
                <td>{indexStatus(row, t)}</td>
                <td className="fields-table__actions">
                  {row.active ? (
                    <>
                      <Btn size="sm" variant="ghost" aria-label={t('admin.fields.editTitle', { key: row.key })} onClick={() => { setEditing(row.key); setDraft(draftFrom(row)); setRenaming(null); }}>{t('admin.fields.edit')}</Btn>
                      <Btn size="sm" variant="ghost" aria-label={t('admin.fields.renameField', { key: row.key })} onClick={() => { setRenaming({ from: row.key, to: '' }); setDraft(null); }}>{t('admin.fields.rename')}</Btn>
                      <Btn size="sm" variant="ghost" aria-label={t('admin.fields.deactivateField', { key: row.key })} disabled={!reason.trim()} onClick={() => deactivate(row.key)}>{t('admin.fields.deactivate')}</Btn>
                    </>
                  ) : (
                    <Btn size="sm" variant="ghost" aria-label={t('admin.fields.reactivateField', { key: row.key })} disabled={atLimit} onClick={() => { setEditing(row.key); setDraft(draftFrom(row)); setRenaming(null); }}>{t('admin.fields.reactivate')}</Btn>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : <p className="field__hint">{t('admin.fields.noneYet')}</p>}

      {stale.length ? (
        <p className="field__hint" role="note" aria-label={t('admin.fields.cleanupLabel')}>
          {t('admin.fields.cleanup', { days: limits.staleDays, fields: stale.map((row) => row.label).join(', ') })}
        </p>
      ) : null}

      {renaming ? (
        <div className="inline-form" aria-label={t('admin.fields.renameLabel')}>
          <span>{t('admin.fields.renameTo', { key: renaming.from })}</span>
          <TextInput aria-label={t('admin.fields.newKey')} value={renaming.to} onChange={(event) => setRenaming({ ...renaming, to: event.target.value })} placeholder={t('admin.fields.newKeyPlaceholder')} />
          <Btn size="sm" variant="accent" disabled={!reason.trim() || !renaming.to.trim()} onClick={rename}>{t('admin.fields.renameKey')}</Btn>
          <Btn size="sm" variant="ghost" onClick={() => setRenaming(null)}>{t('admin.fields.cancel')}</Btn>
        </div>
      ) : null}

      {draft ? (
        <FieldForm
          draft={draft}
          editing={Boolean(editingRow)}
          usageCount={editingRow?.usageCount ?? 0}
          enumLimit={limits.enumOptions}
          onChange={setDraft}
          onCancel={() => { setDraft(null); setEditing(null); }}
          onSave={save}
          canSave={Boolean(reason.trim())}
        />
      ) : (
        <Btn size="md" disabled={atLimit} onClick={() => { setDraft(EMPTY_DRAFT); setEditing(null); setRenaming(null); }}>
          {atLimit ? t('admin.fields.limitReached', { limit: limits.activePerScope }) : t('admin.fields.newField')}
        </Btn>
      )}
    </section>
  );
}

function FieldForm({
  draft, editing, usageCount, enumLimit, onChange, onCancel, onSave, canSave,
}: { draft: Draft; editing: boolean; usageCount: number; enumLimit: number; onChange: (draft: Draft) => void; onCancel: () => void; onSave: () => void; canSave: boolean }) {
  const t = useT();
  const hasOptions = draft.type === 'ENUM' || draft.type === 'MULTI_ENUM';
  const optionCount = parseOptions(draft.options).length;
  const set = (patch: Partial<Draft>) => onChange({ ...draft, ...patch });
  return (
    <fieldset className="settings-fieldset" aria-label={t('admin.fields.formLabel')}>
      <legend className="field__label">{editing ? t('admin.fields.editTitle', { key: draft.key }) : t('admin.fields.newField')}</legend>
      <div className="form-stack">
        <Field label={t('admin.fields.key')} hint={t('admin.fields.keyHint')} layout="aside">
          <TextInput aria-label={t('admin.fields.keyAria')} value={draft.key} disabled={editing} onChange={(event) => set({ key: event.target.value })} placeholder={t('admin.fields.keyPlaceholder')} />
        </Field>
        <Field label={t('admin.fields.label')} layout="aside">
          <TextInput aria-label={t('admin.fields.labelAria')} value={draft.label} onChange={(event) => set({ label: event.target.value })} />
        </Field>
        <Field label={t('admin.fields.description')} layout="aside">
          <TextInput aria-label={t('admin.fields.descriptionAria')} value={draft.description} onChange={(event) => set({ description: event.target.value })} />
        </Field>
        <Field label={t('admin.fields.type')} hint={editing ? t('admin.fields.typeHint') : undefined} layout="aside">
          <Select aria-label={t('admin.fields.typeAria')} value={draft.type} disabled={editing} onChange={(event) => set({ type: event.target.value as FieldType })}>
            {TYPES.map((entry) => <option key={entry.type} value={entry.type}>{t(entry.key)}</option>)}
          </Select>
        </Field>
        {hasOptions ? (
          <Field label={t('admin.fields.options')} hint={t('admin.fields.optionsHint', { used: optionCount, limit: enumLimit })}>
            <TextArea aria-label={t('admin.fields.optionsAria')} rows={4} value={draft.options} onChange={(event) => set({ options: event.target.value })} />
          </Field>
        ) : null}
        <fieldset className="settings-fieldset">
          <legend className="field__label">{t('admin.fields.appliesTo')}</legend>
          <div className="checkbox-group">
            {KINDS.map((entry) => (
              <Checkbox key={entry.kind} label={t(entry.key)} aria-label={t('admin.fields.kindAria', { kind: entry.kind })} checked={draft.kinds.includes(entry.kind)}
                onChange={(event) => set({ kinds: event.target.checked ? [...draft.kinds, entry.kind] : draft.kinds.filter((kind) => kind !== entry.kind) })} />
            ))}
          </div>
          <div className="checkbox-group">
            <Checkbox label={t('admin.fields.anyType')} aria-label={t('admin.fields.anyType')} checked={draft.anyType} onChange={(event) => set({ anyType: event.target.checked })} />
            {!draft.anyType ? ITEM_TYPES.map((entry) => (
              <Checkbox key={entry.type} label={t(entry.key)} aria-label={t('admin.fields.typeOptionAria', { type: entry.type })} checked={draft.types.includes(entry.type)}
                onChange={(event) => set({ types: event.target.checked ? [...draft.types, entry.type] : draft.types.filter((type) => type !== entry.type) })} />
            )) : null}
          </div>
        </fieldset>
        <Checkbox label={t('admin.fields.requiredCheckbox')} aria-label={t('admin.fields.requiredAria')} checked={draft.required} onChange={(event) => set({ required: event.target.checked })} />
        <Field label={t('admin.fields.default')} hint={t('admin.fields.defaultHint')} layout="aside">
          <TextInput aria-label={t('admin.fields.defaultAria')} value={draft.defaultValue} onChange={(event) => set({ defaultValue: event.target.value })} />
        </Field>
        <Checkbox
          label={editing ? t('admin.fields.searchableEditing', { count: usageCount }) : t('admin.fields.searchable')}
          aria-label={t('admin.fields.searchableAria')}
          checked={draft.searchable}
          onChange={(event) => set({ searchable: event.target.checked })}
        />
        <div className="inline-form">
          <Btn variant="accent" size="md" disabled={!canSave} onClick={onSave}>{t('admin.fields.save')}</Btn>
          <Btn variant="ghost" size="md" onClick={onCancel}>{t('admin.fields.cancel')}</Btn>
        </div>
      </div>
    </fieldset>
  );
}
