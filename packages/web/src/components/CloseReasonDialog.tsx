import { useCallback, useRef, useState, type FormEvent, type ReactNode } from 'react';

import { Field, Select, TextArea } from './controls';
import { resolutionOptions } from '../work/resolution';
import { DialogShell } from './DialogShell';
import { Btn } from './Primitives';
import { Message, useT, type PlainMessageKey } from '../i18n';
import { resolutionLabel, type WorkResolution } from '../work/resolution';

import { WorkReference, WorkReferenceText } from './WorkReference';

export { resolutionLabel, type WorkResolution };

export interface CloseReason {
  resolution: WorkResolution;
  reason: string | null;
}

/** A resolution picker; empty until a person chooses, so nothing is closed by default. */
export function ResolutionSelect({ value, onChange, ariaLabel, disabled, size }: {
  value: WorkResolution | '';
  onChange: (value: WorkResolution | '') => void;
  ariaLabel: string;
  disabled?: boolean;
  size?: 'sm' | 'md';
}) {
  const t = useT();
  return (
    <Select aria-label={ariaLabel} value={value} disabled={disabled} size={size} onChange={(event) => onChange(event.target.value as WorkResolution | '')}>
      <option value="">{t('close.chooseWhy')}</option>
      {resolutionOptions().map((option) => (
        <option key={option.value} value={option.value}>{option.label}</option>
      ))}
    </Select>
  );
}

export function isBugIssue(issue: { labels?: { nodes: Array<{ name: string }> } | null }): boolean {
  return (issue.labels?.nodes ?? []).some((label) => label.name.trim().toLowerCase() === 'bug');
}

interface PendingRequest {
  title: string;
  needsReason: boolean;
  /** Prefilled from the item itself (INV-1498): e.g. a superseded DECISION arrives as Obsolete + "Superseded by INV-…". The person can still change both. */
  prefill?: Partial<CloseReason> | undefined;
  resolve: (value: CloseReason | null) => void;
}

export interface BatchCloseItem {
  id: string;
  identifier: string;
  kind?: string | null;
  supersededBy?: { identifier: string; title: string } | null;
}

export type BatchCloseReasons = Record<string, CloseReason>;

function BatchCloseDialog({ items, onDone }: { items: BatchCloseItem[]; onDone: (value: BatchCloseReasons | null) => void }) {
  const t = useT();
  const [resolution, setResolution] = useState<WorkResolution | ''>('');
  const [reason, setReason] = useState('');
  const automatic = items.filter((item) => item.supersededBy);
  const manual = items.filter((item) => !item.supersededBy);
  const missing = manual.length > 0 && (!resolution || !reason.trim());
  const manualList = <WorkReferenceText text={manual.map((item) => item.identifier).join(', ')} />;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const answers: BatchCloseReasons = {};
    for (const item of items) {
      const prefill = supersededPrefill(item);
      if (prefill?.resolution) answers[item.id] = { resolution: prefill.resolution, reason: prefill.reason ?? null };
      else if (resolution && reason.trim()) answers[item.id] = { resolution, reason: reason.trim() };
    }
    onDone(answers);
  }
  return (
    <DialogShell
      variant="modal"
      title={t('close.batch.title', { count: items.length })}
      eyebrow={t('close.eyebrow')}
      ariaLabel={t('close.reason.ariaLabel')}
      backdropLabel={t('close.backdropLabel')}
      onClose={() => onDone(null)}
      onSubmit={submit}
      footer={(
        <>
          <Btn variant="subtle" size="md" onClick={() => onDone(null)}>{t('close.keepOpen')}</Btn>
          <Btn type="submit" variant="accent" size="md" disabled={automatic.length === 0 && missing}>{t('close.cancelWork')}</Btn>
        </>
      )}
    >
      {automatic.length > 0 ? <ul>
        {automatic.map((item) => {
          const prefill = supersededPrefill(item)!;
          return <li key={item.id}><WorkReference reference={item.identifier} /> → <WorkReferenceText text={prefill.reason ?? ''} /> ({resolutionLabel(prefill.resolution)})</li>;
        })}
      </ul> : null}
      {manual.length > 0 ? <>
        <p><Message id="close.forItemsWithoutReplacement" values={{ items: manualList }} /></p>
        <Field label={t('close.resolution')}><ResolutionSelect ariaLabel={t('close.resolution')} value={resolution} onChange={setResolution} /></Field>
        <Field label={t('close.reason')}><TextArea aria-label={t('close.reasonText')} value={reason} onChange={(event) => setReason(event.target.value)} /></Field>
        {missing ? <p role="status"><Message id="close.willKeepOpen" values={{ items: manualList }} /></p> : null}
      </> : null}
    </DialogShell>
  );
}

/** One confirmation, but independent defaults and writes for each item (INV-1930). */
export function useBatchCloseReason() {
  const [request, setRequest] = useState<{ items: BatchCloseItem[]; resolve: (value: BatchCloseReasons | null) => void } | null>(null);
  const pending = useRef<typeof request>(null);
  const askBatchCloseReason = useCallback((items: BatchCloseItem[]) => new Promise<BatchCloseReasons | null>((resolve) => {
    pending.current?.resolve(null);
    pending.current = { items, resolve };
    setRequest(pending.current);
  }), []);
  const finish = (value: BatchCloseReasons | null) => {
    pending.current?.resolve(value);
    pending.current = null;
    setRequest(null);
  };
  return { askBatchCloseReason, batchCloseReasonDialog: request ? <BatchCloseDialog items={request.items} onDone={finish} /> : null };
}

function CloseReasonDialog({ request, onDone }: { request: PendingRequest; onDone: (value: CloseReason | null) => void }) {
  const t = useT();
  const [resolution, setResolution] = useState<WorkResolution | ''>(request.prefill?.resolution ?? '');
  const [reason, setReason] = useState(request.prefill?.reason ?? '');
  // A message key, not a translated sentence: the dialog shows it again in whatever language is current (docs/design-system.md §3 rule 13).
  const missing: PlainMessageKey | null = !resolution ? 'close.chooseWhyFirst' : request.needsReason && !reason.trim() ? 'close.bugNeedsReason' : null;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (missing || !resolution) return;
    onDone({ resolution, reason: reason.trim() || null });
  }

  return (
    <DialogShell
      variant="modal"
      title={request.title}
      eyebrow={t('close.eyebrow')}
      ariaLabel={t('close.reason.ariaLabel')}
      backdropLabel={t('close.backdropLabel')}
      onClose={() => onDone(null)}
      onSubmit={submit}
      footer={
        <>
          {missing ? <p className="observation-card__meta dialog-shell__footer-start">{t(missing)}</p> : null}
          <Btn variant="subtle" size="md" onClick={() => onDone(null)}>{t('close.keepOpen')}</Btn>
          <Btn type="submit" variant="accent" size="md" disabled={Boolean(missing)}>{t('close.cancelWork')}</Btn>
        </>
      }
    >
      <Field label={t('close.resolution')}>
        <ResolutionSelect ariaLabel={t('close.resolution')} value={resolution} onChange={setResolution} />
      </Field>
      <Field label={request.needsReason ? t('close.reason') : t('close.reasonOptional')}>
        <TextArea aria-label={t('close.reasonText')} value={reason} onChange={(event) => setReason(event.target.value)} />
      </Field>
    </DialogShell>
  );
}

/**
 * Moving work to a Canceled state asks why first (INV-1118): a resolution, and
 * for a bug a reason. `askCloseReason` resolves with the answer, or null when
 * the person keeps the work open; render `closeReasonDialog` once.
 */
export function useCloseReason(): {
  askCloseReason: (options: { title: string; needsReason: boolean; prefill?: Partial<CloseReason> | undefined }) => Promise<CloseReason | null>;
  closeReasonDialog: ReactNode;
} {
  const [request, setRequest] = useState<PendingRequest | null>(null);
  const requestRef = useRef<PendingRequest | null>(null);

  const askCloseReason = useCallback((options: { title: string; needsReason: boolean; prefill?: Partial<CloseReason> | undefined }) => new Promise<CloseReason | null>((resolve) => {
    // A second ask while one is open answers the first with "keep open".
    requestRef.current?.resolve(null);
    const next = { ...options, resolve };
    requestRef.current = next;
    setRequest(next);
  }), []);

  const finish = useCallback((value: CloseReason | null) => {
    requestRef.current?.resolve(value);
    requestRef.current = null;
    setRequest(null);
  }, []);

  return {
    askCloseReason,
    closeReasonDialog: request ? <CloseReasonDialog key={request.title} request={request} onDone={finish} /> : null,
  };
}

/** What the close dialog starts with for an item another one replaced (INV-1498). */
export function supersededPrefill(issue: { kind?: string | null; supersededBy?: { identifier: string; title: string } | null }): Partial<CloseReason> | undefined {
  if (!issue.supersededBy) return undefined;
  return {
    resolution: issue.kind === 'DECISION' ? 'OBSOLETE' : 'DUPLICATE',
    reason: `Superseded by ${issue.supersededBy.identifier}: ${issue.supersededBy.title}`,
  };
}
