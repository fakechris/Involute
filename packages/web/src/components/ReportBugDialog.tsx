import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@apollo/client/react';
import { Link } from 'react-router-dom';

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
import { PlacementPicker } from './PlacementPicker';
import { DialogFields, applicableValues, missingRequiredFields, useApplicableFields, type FieldValues } from './DialogFields';
import { Btn } from './Primitives';
import { RichTextEditor } from './RichTextEditor';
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
  onReported?: () => void;
}

/**
 * Report a bug (Bug route v1, INV-748/749). A bug says where it belongs — its
 * project, or a milestone in it — and is committed there; "not sure" sends it
 * to triage instead. Priority and steps to reproduce are required, and open
 * bugs with similar titles are shown so duplicates are caught before filing.
 */
export function ReportBugDialog({ isOpen, teamId, teamKey, projects, labels, boardRepository, initialTitle = '', initialDescription = '', onClose, onReported }: ReportBugDialogProps) {
  const t = useT();
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [attachmentIds, setAttachmentIds] = useState<string[]>([]);
  const [steps, setSteps] = useState('');
  const [priority, setPriority] = useState(0);
  const [severity, setSeverity] = useState<IssueSeverity | ''>('');
  const [reproducibility, setReproducibility] = useState<BugReproducibility | ''>('');
  // null: not edited, so it follows the running build (INV-1121).
  const [foundInSha, setFoundInSha] = useState<string | null>(null);
  const [placement, setPlacement] = useState<CreatePlacement | null>(null);
  const [placementSource, setPlacementSource] = useState<PlacementSource | null>(null);
  const [triage, setTriage] = useState(false);
  const [selectedLabelIds, setSelectedLabelIds] = useState<string[]>([]);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [reported, setReported] = useState<{ id: string; identifier: string; triage: boolean } | null>(null);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const projectsRef = useRef(projects);
  projectsRef.current = projects;
  // Read when the dialog opens, not while it is open: typing must not be reset.
  const initialRef = useRef({ description: initialDescription, title: initialTitle });
  initialRef.current = { description: initialDescription, title: initialTitle };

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
    setTitle(initialRef.current.title);
    setDescription(initialRef.current.description);
    setSteps('');
    setPriority(0);
    setSeverity('');
    setReproducibility('');
    setFoundInSha(null);
    setPlacement(initial?.placement ?? null);
    setPlacementSource(initial?.source ?? null);
    setTriage(false);
    setSelectedLabelIds([]);
    setFieldValues({});
    setErrorMessage(null);
    setReported(null);
  }, [isOpen, boardRepository, teamKey]);

  useEffect(() => {
    if (isOpen) titleInputRef.current?.focus();
  }, [isOpen, reported]);

  // Fields for Type Bug (INV-1505): a placed report is committed at once, so required ones must be set; triage may leave them.
  const [fieldValues, setFieldValues] = useState<FieldValues>({});
  const { definitions: fieldDefinitions, loading: fieldsLoading } = useApplicableFields(isOpen ? teamId : null, triage ? null : placement?.parentId, 'ISSUE', 'bug');

  if (!isOpen) {
    return null;
  }

  // Type is Bug by definition; the other Type labels do not apply.
  const extraLabels = labels.filter((label) => !isTypeLabel(label.name));
  const placed = triage || Boolean(placement);
  const sentFields = applicableValues(fieldDefinitions, fieldValues);
  const missingFields = triage ? [] : missingRequiredFields(fieldDefinitions, sentFields);
  const canSubmit = Boolean(title.trim() && steps.trim() && priority > 0 && placed && foundInValid && missingFields.length === 0) && !isSaving && !(fieldsLoading && !triage);

  function toggleLabel(labelId: string) {
    setSelectedLabelIds((current) =>
      current.includes(labelId) ? current.filter((id) => id !== labelId) : [...current, labelId],
    );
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
      setReported({ id: payload.issue.id, identifier: payload.issue.identifier, triage });
      onReported?.();
    } catch {
      setErrorMessage(t('bugs.report.failed'));
    }
  }

  function reportAnother() {
    setTitle('');
    setDescription('');
    setAttachmentIds([]);
    setSteps('');
    setSelectedLabelIds([]);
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
            onClick={onClose}
          >
            {reported.triage ? t('bugs.report.openTriage') : t('bugs.common.openOnBoard')}
          </Link>
        </>
      ) : (
        <>
          {errorMessage ? (
            <p className="dialog-shell__error dialog-shell__footer-start" role="alert">{errorMessage}</p>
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
          <Field label={t('bugs.common.title')} htmlFor="report-bug-title">
            <TextInput
              ref={titleInputRef}
              aria-label={t('bugs.report.titleAria')}
              value={title}
              disabled={isSaving}
              onChange={(event) => setTitle(event.target.value)}
            />
          </Field>
          {similarBugs.length > 0 ? (
            <div className="similar-bugs" role="region" aria-label={t('bugs.report.similarLabel')}>
              <span className="observation-hint">{t('bugs.report.similarHint')}</span>
              <ul>
                {similarBugs.map((bug) => (
                  <li key={bug.id}>
                    <Link to={`/issue/${bug.id}`} onClick={onClose}>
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
              onChange={(event) => setSteps(event.target.value)}
            />
          </Field>

          <div className="field">
            <span className="field__label">{t('issue.field.description')}</span>
            <RichTextEditor
              value={description}
              onChange={setDescription}
              disabled={isSaving}
              placeholder={t('bugs.report.descriptionPlaceholder')}
              ariaLabel={t('bugs.report.descriptionAria')}
              hideSubmit
              onUploaded={(attachment) => setAttachmentIds((current) => (current.includes(attachment.id) ? current : [...current, attachment.id]))}
            />
          </div>

          <div className="field-grid">
            <Field label={t('bugs.report.priority')}>
              <Select
                aria-label={t('bugs.report.priorityAria')}
                value={priority}
                disabled={isSaving}
                onChange={(event) => setPriority(Number(event.target.value))}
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
                onChange={(event) => setSeverity(event.target.value as IssueSeverity | '')}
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
                onChange={(event) => setReproducibility(event.target.value as BugReproducibility | '')}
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
                onChange={(event) => setFoundInSha(event.target.value)}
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
                onChange={(next) => {
                  setPlacement(next);
                  setPlacementSource(null);
                }}
              />
            )}
            <Checkbox
              label={t('bugs.report.triageCheckbox')}
              checked={triage}
              disabled={isSaving}
              onChange={(event) => setTriage(event.target.checked)}
            />
          </div>

          <DialogFields definitions={fieldDefinitions} values={fieldValues} onChange={setFieldValues} disabled={isSaving} />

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
