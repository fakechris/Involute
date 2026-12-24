import { useState } from 'react';
import { useMutation } from '@apollo/client/react';

import { FILE_UPLOAD_MUTATION } from '../board/queries';
import type { FileUploadMutationData, FileUploadMutationVariables } from '../board/types';
import { EVIDENCE_ATTACH_MUTATION, type MutationResult } from '../ops/queries';
import { Select } from './controls';
import { readFileAsBase64 } from './RichTextEditor';
import { InlineError } from './status';
import { useT } from '../i18n';
import type { PlainMessageKey } from '../i18n';

const KINDS: Array<[string, PlainMessageKey]> = [
  ['pr', 'delivery.attach.kind.pr'],
  ['test', 'delivery.attach.kind.test'],
  ['log', 'delivery.attach.kind.log'],
  ['artifact', 'delivery.attach.kind.artifact'],
  ['screenshot', 'delivery.attach.kind.screenshot'],
];

/**
 * A person records evidence on work after the fact (INV-796) — typically a
 * merged PR the traceability audit found unrecorded. It is attached in the
 * person's name with no run, so it never counts as verified execution.
 */
export function EvidenceAttachForm({ workId }: { workId: string }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<string>('pr');
  const [url, setUrl] = useState('');
  const [summary, setSummary] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [run, state] = useMutation<{ evidenceAttach: MutationResult }>(EVIDENCE_ATTACH_MUTATION, {
    refetchQueries: ['WorkContextPage'],
  });
  const [runUpload, uploadState] = useMutation<FileUploadMutationData, FileUploadMutationVariables>(FILE_UPLOAD_MUTATION);

  async function uploadScreenshot(file: File) {
    setError(null);
    try {
      const content = await readFileAsBase64(file);
      const result = await runUpload({
        variables: {
          input: {
            filename: file.name,
            mimeType: file.type || 'application/octet-stream',
            content,
            issueId: workId,
          },
        },
      });
      const payload = result.data?.fileUpload;
      if (!payload?.success || !payload.attachment?.url) {
        setError(payload?.message ?? t('delivery.attach.uploadFailed'));
        return;
      }
      setUrl(payload.attachment.url);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('delivery.attach.uploadFailed'));
    }
  }

  async function submit() {
    setError(null);
    try {
      const result = (await run({ variables: { input: { workId, kind, url: url.trim(), summary: summary.trim() || null } } })).data
        ?.evidenceAttach;
      if (!result?.success) {
        setError(result?.message ?? t('delivery.attach.failed'));
        return;
      }
      setOpen(false);
      setUrl('');
      setSummary('');
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : t('delivery.attach.failed'));
    }
  }

  if (!open) {
    return (
      <button type="button" className="ui-action" onClick={() => setOpen(true)}>
        {t('delivery.attach.button')}
      </button>
    );
  }
  return (
    <div className="request-actions">
      <Select aria-label={t('delivery.attach.kindAria')} value={kind} onChange={(event) => setKind(event.target.value)}>
        {KINDS.map(([value, key]) => (
          <option key={value} value={value}>
            {t(key)}
          </option>
        ))}
      </Select>
      {kind === 'screenshot' ? (
        <input
          aria-label={t('delivery.attach.screenshotAria')}
          type="file"
          accept="image/png,image/jpeg,image/gif,image/webp"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = '';
            if (file) void uploadScreenshot(file);
          }}
        />
      ) : null}
      <input aria-label={t('delivery.attach.urlAria')} placeholder={t('delivery.attach.urlPlaceholder')} value={url} onChange={(event) => setUrl(event.target.value)} />
      <input aria-label={t('delivery.attach.summaryAria')} placeholder={t('delivery.attach.summaryPlaceholder')} value={summary} onChange={(event) => setSummary(event.target.value)} />
      <button type="button" className="ui-action ui-action--accent" disabled={!url.trim() || state?.loading || uploadState?.loading} onClick={() => void submit()}>
        {t('delivery.attach.submit')}
      </button>
      <button type="button" className="ui-action" onClick={() => setOpen(false)}>
        {t('common.cancel')}
      </button>
      {error ? (
        <InlineError>
          {error}
        </InlineError>
      ) : null}
    </div>
  );
}
