import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@apollo/client/react';
import { Link } from 'react-router-dom';

import { useDraft } from '../lib/drafts';
import { changeErrorMessage } from '../lib/load-errors';
import { useDebouncedValue } from '../lib/use-debounced-value';

import { BUG_REPORT_MUTATION, SERVER_BUILD_QUERY, SIMILAR_BUGS_QUERY } from '../board/queries';
import type {
  BugReportMutationData,
  BugReportMutationVariables,
  BugReproducibility,
  IssueSeverity,
  LabelSummary,
  ProjectSummaryItem,
  ServerBuildQueryData,
  SimilarBugsQueryData,
} from '../board/types';
import { severityOptions } from '../board/severity';
import { reproducibilityOptions } from '../board/reproducibility';
import { isTypeLabel } from '../work/labels';
import { readLastPlacement, rememberPlacement, resolveInitialPlacement, type CreatePlacement, type PlaceableProject, type PlacementSource } from '../work/placement';
import { Checkbox, Field, Select, TextArea, TextInput } from './controls';
import { DialogShell } from './DialogShell';
import { RestoredDraftNote } from './DraftNote';
import { PlacementPicker } from './PlacementPicker';
import { DialogFields, applicableValues, missingRequiredFields, useApplicableFields, type FieldValues } from './DialogFields';
import { Btn } from './Primitives';
import { applyTextChange, RichTextEditor } from './RichTextEditor';
import { Message, useT } from '../i18n';
import type { PlainMessageKey } from '../i18n';

const PRIORITY_OPTIONS: Array<[number, PlainMessageKey]> = [
  [1, 'priority.urgent'],
  [2, 'priority.high'],
  [3, 'priority.medium'],
  [4, 'priority.low'],
];
// A deploy SHA (INV-1121): 7–40 hex, optionally as the sha-… image tag.
const FOUND_IN_SHA = /^(sha-)?[0-9a-f]{7,40}$/i;

interface ReportBugDialogProps {
  isOpen: boolean;
  teamId: string;
  teamKey: string;
  projects: Array<PlaceableProject & { name: string }>;
  labels: LabelSummary[];
  /** The board's project filter, to start the report there (INV-749). */
  boardRepository?: string | null;
  /** What was typed in the create drawer before switching to Bug (INV-1132). */
  initialTitle?: string;
  initialDescription?: string;
  onClose: () => void;
  /** On a phone this is a step of its own (`?create=bug`): a link that leaves it takes its place. */
  ownStep?: boolean;
  onReported?: () => void;
}

/** A report being written. `placement` is absent until the person chooses one themselves. */
interface BugDraft {
  title: string;
  description: string;
  attachmentIds: string[];
  steps: string;
  priority: number;
  severity: IssueSeverity | '';
  reproducibility: BugReproducibility | '';
  /** null: not edited, so it follows the running build (INV-1121). */
  foundInSha: string | null;
  placement?: CreatePlacement | null;
  triage: boolean;
  labelIds: string[];
  fieldValues: FieldValues;
}
const EMPTY_BUG_DRAFT: BugDraft = {
  title: '', description: '', attachmentIds: [], steps: '', priority: 0, severity: '', reproducibility: '', foundInSha: null, triage: false, labelIds: [], fieldValues: {},
};

function hasBugText(draft: BugDraft): boolean {
  return Boolean(draft.title.trim() || draft.description.trim() || draft.steps.trim());
}

/**
 * Report a bug (Bug route v1, INV-748/749). A bug says where it belongs — its
 * project, or a milestone in it — and is committed there; "not sure" sends it
 * to triage instead. Priority and steps to reproduce are required, and open
 * bugs with similar titles are shown so duplicates are caught before filing.
 */
export function ReportBugDialog({ isOpen, teamId, teamKey, projects, labels, boardRepository, initialTitle = '', initialDescription = '', onClose, ownStep = false, onReported }: ReportBugDialogProps) {
  const t = useT();
  // The report being written outlives the dialog: closing it, or a report the
  // server refuses, does not lose it.
  const [draft, setDraft] = useDraft<BugDraft>(`bug:${teamKey}`, EMPTY_BUG_DRAFT);
  const { title, description, attachmentIds, steps, priority, severity, reproducibility, foundInSha, triage, labelIds: selectedLabelIds, fieldValues } = draft;
  const edit = (patch: Partial<BugDraft>) => setDraft((current) => ({ ...current, ...patch }));
  const [restored, setRestored] = useState(false);
  // Where the report starts until the person chooses: the board's project, else their last choice.
  const [suggested, setSuggested] = useState<{ placement: CreatePlacement; source: PlacementSource } | null>(null);
  const placement = draft.placement === undefined ? (suggested?.placement ?? null) : draft.placement;
  const placementSource = draft.placement === undefined ? (suggested?.source ?? null) : null;
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [reported, setReported] = useState<{ id: string; identifier: string; triage: boolean } | null>(null);
  const nextRef = useRef<BugDraft>(EMPTY_BUG_DRAFT);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const projectsRef = useRef(projects);
  projectsRef.current = projects;
  // Read when the dialog opens, not while it is open: typing must not be reset.
  const initialRef = useRef({ description: initialDescription, title: initialTitle });
  initialRef.current = { description: initialDescription, title: initialTitle };
  const draftRef = useRef(draft);
  draftRef.current = draft;

  const [runBugReport, bugReportMutationState] = useMutation<BugReportMutationData, BugReportMutationVariables>(BUG_REPORT_MUTATION);
  // The app-level apollo mock returns a bare [fn] tuple for unmatched
  // mutations; tolerate a missing state entry.
  const isSaving = bugReportMutationState?.loading ?? false;

  const searchTitle = useDebouncedValue(title.trim(), 300);
  const similar = useQuery<SimilarBugsQueryData, { teamId: string; title: string }>(SIMILAR_BUGS_QUERY, {
    variables: { teamId, title: searchTitle },
    skip: !isOpen || searchTitle.length < 3,
  });
  const similarBugs = searchTitle.length >= 3 ? (similar.data?.similarBugs ?? []) : [];
  const build = useQuery<ServerBuildQueryData>(SERVER_BUILD_QUERY, { skip: !isOpen });
  const runningBuildSha = build.data?.serverBuild?.buildSha ?? null;
  const foundIn = (foundInSha ?? runningBuildSha ?? '').trim();
  const foundInValid = !foundIn || FOUND_IN_SHA.test(foundIn);

  useEffect(() => {
    if (!isOpen) return;
    const initial = resolveInitialPlacement({
      boardRepository: boardRepository && boardRepository !== '__none__' ? boardRepository : null,
      last: readLastPlacement(teamKey),
      projects: projectsRef.current,
    });
    // The last unsent report comes back. Text carried over from the create dialog
    // starts one, or joins the one that is waiting: neither is thrown away.
    const kept = hasBugText(draftRef.current);
    const { title: carriedTitle, description: carriedDescription } = initialRef.current;
    if (!kept) setDraft({ ...EMPTY_BUG_DRAFT, ...initialRef.current });
    else if (carriedTitle.trim() || carriedDescription.trim()) {
      setDraft((current) => ({
        ...current,
        title: current.title.trim() ? current.title : carriedTitle,
        description: [current.description, current.title.trim() ? carriedTitle : '', carriedDescription].filter((part) => part.trim()).join('\n\n'),
      }));
    }
    setRestored(kept);
    setSuggested(initial);
    setErrorMessage(null);
    setReported(null);
  }, [isOpen, boardRepository, teamKey, setDraft]);

  useEffect(() => {
    if (isOpen) titleInputRef.current?.focus();
  }, [isOpen, reported]);

  // Fields for Type Bug (INV-1505): a placed report is committed at once, so required ones must be set; triage may leave them.
  const { definitions: fieldDefinitions, loading: fieldsLoading } = useApplicableFields(isOpen ? teamId : null, triage ? null : placement?.parentId, 'ISSUE', 'bug');

  if (!isOpen) {
    return null;
  }

  // Type is Bug by definition; the other Type labels do not apply.
  const extraLabels = labels.filter((label) => !isTypeLabel(label.name));
  const placed = triage || Boolean(placement);
  const sentFields = applicableValues(fieldDefinitions, fieldValues);
  const missingFields = triage ? [] : missingRequiredFields(fieldDefinitions, sentFields);
  // What the submit button is waiting for, in the words of the fields themselves.
  const needed = [
    title.trim() ? null : t('bugs.common.title'),
    steps.trim() ? null : t('bugs.report.steps'),
    priority > 0 ? null : t('bugs.report.priority'),
    placed ? null : t('placement.group'),
    ...missingFields,
  ].filter((field): field is string => Boolean(field));
  const canSubmit = Boolean(title.trim() && steps.trim() && priority > 0 && placed && foundInValid && missingFields.length === 0) && !isSaving && !(fieldsLoading && !triage);

  function toggleLabel(labelId: string) {
    edit({ labelIds: selectedLabelIds.includes(labelId) ? selectedLabelIds.filter((id) => id !== labelId) : [...selectedLabelIds, labelId] });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSubmit) {
      return;
    }
    setErrorMessage(null);
    try {
      const result = await runBugReport({
        variables: {
          input: {
            teamId,
            title: title.trim(),
            description: description.trim() || null,
            stepsToReproduce: steps.trim(),
            priority,
            ...(severity ? { severity } : {}),
            ...(reproducibility ? { reproducibility } : {}),
            ...(foundIn ? { foundInSha: foundIn } : {}),
            ...(triage || !placement ? {} : { parentId: placement.parentId }),
            labelIds: selectedLabelIds,
            ...(Object.keys(sentFields).length ? { attributes: sentFields } : {}),
            ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
          },
        },
      });
      const payload = result.data?.bugReport;
      if (!payload?.success || !payload.issue) {
        setErrorMessage(payload?.message ?? t('bugs.report.failed'));
        return;
      }
      if (!triage && placement) rememberPlacement(teamKey, placement);
      // The next report often shares the place and the impact, never the text.
      nextRef.current = { ...draft, placement, title: '', description: '', attachmentIds: [], steps: '', labelIds: [] };
      setDraft(EMPTY_BUG_DRAFT);
      setRestored(false);
      setReported({ id: payload.issue.id, identifier: payload.issue.identifier, triage });
      onReported?.();
    } catch (failure) {
      setErrorMessage(changeErrorMessage(failure, t('bugs.report.failed')));
    }
  }

  // The page it leads to closes it on a phone.
  const leaving = ownStep ? { replace: true } : { onClick: onClose };

  function reportAnother() {
    setDraft(nextRef.current);
    setErrorMessage(null);
    setReported(null);
  }

  return (
    <DialogShell
      variant="side"
      title={t('bugs.report.submit')}
      eyebrow={t('common.appName')}
      ariaLabel={t('bugs.report.drawerLabel')}
      backdropLabel={t('bugs.report.backdropLabel')}
      onClose={onClose}
      onSubmit={reported ? undefined : (event) => void handleSubmit(event)}
      footer={reported ? (
        <>
          <Btn variant="subtle" size="md" onClick={reportAnother}>{t('bugs.report.another')}</Btn>
          <Link
            className="ui-action ui-action--accent ui-action--md"
            to={reported.triage ? '/candidates' : `/?issue=${encodeURIComponent(reported.identifier)}`}
            {...leaving}
          >
            {reported.triage ? t('bugs.report.openTriage') : t('bugs.common.openOnBoard')}
          </Link>
        </>
      ) : (
        <>
          {errorMessage ? (
            <p className="dialog-shell__error dialog-shell__footer-start" role="alert">{errorMessage}</p>
          ) : needed.length > 0 ? (
            <p className="observation-hint dialog-shell__footer-start">{t('common.form.stillNeeded', { fields: needed.join(t('common.form.separator')) })}</p>
          ) : null}
          <Btn variant="ghost" size="md" onClick={onClose}>{t('common.cancel')}</Btn>
          <Btn type="submit" variant="accent" size="md" disabled={!canSubmit} loading={isSaving}>
            {isSaving ? t('bugs.report.submitting') : t('bugs.report.submit')}
          </Btn>
        </>
      )}
    >
      {reported ? (
        <p role="status">
          {reported.triage ? (
            <Message id="bugs.report.statusTriage" values={{ identifier: <span className="mono">{reported.identifier}</span> }} />
          ) : (
            <Message id="bugs.report.statusReported" values={{ identifier: <span className="mono">{reported.identifier}</span> }} />
          )}
        </p>
      ) : (
        <>
          {restored ? (
            <RestoredDraftNote
              onStartEmpty={() => {
                setDraft(EMPTY_BUG_DRAFT);
                setRestored(false);
              }}
            />
          ) : null}
          <Field label={t('bugs.common.title')} htmlFor="report-bug-title">
            <TextInput
              ref={titleInputRef}
              aria-label={t('bugs.report.titleAria')}
              value={title}
              disabled={isSaving}
              onChange={(event) => edit({ title: event.target.value })}
            />
          </Field>
          {similarBugs.length > 0 ? (
            <div className="similar-bugs" role="region" aria-label={t('bugs.report.similarLabel')}>
              <span className="observation-hint">{t('bugs.report.similarHint')}</span>
              <ul>
                {similarBugs.map((bug) => (
                  <li key={bug.id}>
                    <Link to={`/issue/${bug.id}`} {...(ownStep ? {} : leaving)}>
                      <span className="mono">{bug.identifier}</span> {bug.title}
                    </Link>{' '}
                    <span className="observation-card__meta">{bug.state.name}</span>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <Field label={t('bugs.report.steps')} htmlFor="report-bug-steps">
            <TextArea
              aria-label={t('bugs.report.stepsAria')}
              placeholder={t('bugs.report.stepsPlaceholder')}
              value={steps}
              disabled={isSaving}
              onChange={(event) => edit({ steps: event.target.value })}
            />
          </Field>

          <div className="field">
            <span className="field__label">{t('issue.field.description')}</span>
            <RichTextEditor
              value={description}
              onChange={(change) => setDraft((current) => ({ ...current, description: applyTextChange(change, current.description) }))}
              disabled={isSaving}
              placeholder={t('bugs.report.descriptionPlaceholder')}
              ariaLabel={t('bugs.report.descriptionAria')}
              hideSubmit
              onUploaded={(attachment) => setDraft((current) => (current.attachmentIds.includes(attachment.id) ? current : { ...current, attachmentIds: [...current.attachmentIds, attachment.id] }))}
            />
          </div>

          <div className="field-grid">
            <Field label={t('bugs.report.priority')}>
              <Select
                aria-label={t('bugs.report.priorityAria')}
                value={priority}
                disabled={isSaving}
                onChange={(event) => edit({ priority: Number(event.target.value) })}
              >
                <option value={0} disabled>
                  {t('bugs.report.priorityPlaceholder')}
                </option>
                {PRIORITY_OPTIONS.map(([value, key]) => (
                  <option key={value} value={value}>
                    {t(key)}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('bugs.report.severity')}>
              <Select
                aria-label={t('bugs.report.severityAria')}
                title={t('bugs.report.severityHint')}
                value={severity}
                disabled={isSaving}
                onChange={(event) => edit({ severity: event.target.value as IssueSeverity | '' })}
              >
                <option value="">{t('bugs.report.severityNone')}</option>
                {severityOptions().map((option) => (
                  <option key={option.value} value={option.value} title={option.description}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('bugs.report.reproducibility')}>
              <Select
                aria-label={t('bugs.report.reproducibilityAria')}
                title={t('bugs.report.reproducibilityHint')}
                value={reproducibility}
                disabled={isSaving}
                onChange={(event) => edit({ reproducibility: event.target.value as BugReproducibility | '' })}
              >
                <option value="">{t('bugs.report.reproducibilityNone')}</option>
                {reproducibilityOptions().map((option) => (
                  <option key={option.value} value={option.value} title={option.description}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label={t('bugs.report.foundIn')} error={!foundInValid ? t('bugs.report.foundInError') : undefined}>
              <TextInput
                aria-label={t('bugs.report.foundInAria')}
                title={t('bugs.report.foundInHint')}
                value={foundInSha ?? runningBuildSha ?? ''}
                placeholder={t('bugs.report.foundInPlaceholder')}
                spellCheck={false}
                disabled={isSaving}
                onChange={(event) => edit({ foundInSha: event.target.value })}
              />
            </Field>
          </div>

          <div className="field">
            {triage ? (
              <p className="observation-hint">{t('bugs.report.triageHint')}</p>
            ) : (
              <PlacementPicker
                projects={projects}
                value={placement}
                source={placementSource}
                disabled={isSaving}
                onChange={(next) => edit({ placement: next })}
              />
            )}
            <Checkbox
              label={t('bugs.report.triageCheckbox')}
              checked={triage}
              disabled={isSaving}
              onChange={(event) => edit({ triage: event.target.checked })}
            />
          </div>

          <DialogFields definitions={fieldDefinitions} values={fieldValues} onChange={(values) => edit({ fieldValues: values })} disabled={isSaving} />

          {extraLabels.length > 0 ? (
            <div className="field">
              <span className="field__label">{t('issue.field.labels')}</span>
              <div className="checkbox-group">
                {extraLabels.map((label) => (
                  <Checkbox
                    key={label.id}
                    label={label.name}
                    checked={selectedLabelIds.includes(label.id)}
                    disabled={isSaving}
                    onChange={() => toggleLabel(label.id)}
                    aria-label={label.name}
                  />
                ))}
              </div>
            </div>
          ) : null}
        </>
      )}
    </DialogShell>
  );
}
