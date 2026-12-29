import { useMutation, useQuery } from '@apollo/client/react';
import { useRef, useState } from 'react';
import { Btn } from '../components/Primitives';
import { Field, Select, TextArea } from '../components/controls';
import { useT } from '../i18n';
import { FEISHU_REPLY_OPTIONS, FEISHU_THREAD_REPLY_MUTATION } from './feishu-queries';

type Receipt = { id: string; threadId: string; status: string; messageId: string | null; updatedAt: string };
type Options = { threads: Array<{ id: string; label: string; version: string }>; receipts: Receipt[] };
type Result = { feishuThreadReply: { success: boolean; message: string | null; receipt: Receipt | null } };

export function FeishuThreadReply({ issueId }: { issueId: string }) {
  const t = useT();
  const [opened, setOpened] = useState(false);
  if (!opened) {
    return <Btn type="button" aria-expanded={false} onClick={() => setOpened(true)}>{t('issue.feishu.open')}</Btn>;
  }
  return <ReplyEditor issueId={issueId} />;
}

function ReplyEditor({ issueId }: { issueId: string }) {
  const t = useT();
  const [open, setOpen] = useState(true);
  const [targetId, setTargetId] = useState('');
  const [text, setText] = useState('');
  const [image, setImage] = useState<string | null>(null);
  const [reading, setReading] = useState(false);
  const [notice, setNotice] = useState('');
  const request = useRef('');
  const file = useRef<HTMLInputElement>(null);
  const { data, error, loading, refetch } = useQuery<{ feishuReplyOptions: Options }>(FEISHU_REPLY_OPTIONS, {
    variables: { issueId }, skip: !open, fetchPolicy: 'no-cache',
  });
  const [send, state] = useMutation<Result>(FEISHU_THREAD_REPLY_MUTATION);
  const options = data?.feishuReplyOptions;
  const target = options?.threads.find(thread => thread.id === targetId);
  const status = (value: string) => value === 'sent' ? t('issue.feishu.sent')
    : value === 'failed' ? t('issue.feishu.failed') : t('issue.feishu.unknown');
  const changed = () => { request.current = ''; setNotice(''); };

  function chooseImage(selected?: File) {
    changed();
    setImage(null);
    if (!selected) return;
    if (selected.size > 2 * 1024 ** 2 || !['image/png', 'image/jpeg'].includes(selected.type)) {
      setNotice(t('issue.feishu.badImage'));
      if (file.current) file.current.value = '';
      return;
    }
    const reader = new FileReader();
    setReading(true);
    reader.onload = () => setImage(String(reader.result));
    reader.onerror = () => setNotice(t('issue.feishu.badImage'));
    reader.onloadend = () => setReading(false);
    reader.readAsDataURL(selected);
  }

  async function submit() {
    if (!target || state.loading || !window.confirm([t('issue.feishu.confirm'), target.label, text, file.current?.files?.[0]?.name].join('\n'))) return;
    request.current ||= crypto.randomUUID();
    try {
      const result = await send({ variables: { input: {
        issueId, threadId: target.id, version: target.version, text, image, requestId: request.current,
      } } });
      const payload = result.data?.feishuThreadReply;
      const receipt = payload?.receipt;
      setNotice(receipt ? status(receipt.status) : payload?.message || t('issue.feishu.failed'));
      if (receipt?.status === 'sent') {
        request.current = '';
        setText('');
        setImage(null);
        if (file.current) file.current.value = '';
      }
    } catch {
      setNotice(t('issue.feishu.unknown'));
    }
    await refetch().catch(() => undefined);
  }

  return (
    <div className="issue-panel__section">
      <Btn type="button" aria-expanded={open} onClick={() => setOpen(!open)} disabled={state.loading || reading}>
        {t('issue.feishu.open')}
      </Btn>
      <div hidden={!open}>
        <p>{t('issue.feishu.hint')}</p>
        {loading && <p role="status">{t('common.loading')}</p>}
        {error && <p role="alert">{error.message}</p>}
        {options && !options.threads.length && <p>{t('issue.feishu.empty')}</p>}
        {options && options.threads.length > 0 && <>
          <Field label={t('issue.feishu.target')}>
            <Select aria-label={t('issue.feishu.target')} value={targetId} disabled={state.loading}
              onChange={event => { changed(); setTargetId(event.target.value); }}>
              <option value="">{t('issue.feishu.choose')}</option>
              {options.threads.map(thread => <option key={thread.id} value={thread.id}>{thread.label}</option>)}
            </Select>
          </Field>
          <TextArea aria-label={t('issue.feishu.text')} value={text} maxLength={4000} disabled={state.loading}
            onChange={event => { changed(); setText(event.target.value); }} />
          <Field label={t('issue.feishu.image')}>
            <input ref={file} type="file" accept="image/png,image/jpeg" disabled={reading || state.loading}
              onChange={event => chooseImage(event.target.files?.[0])} />
          </Field>
          <Btn type="button" disabled={reading || state.loading || !target || (!text.trim() && !image)} onClick={() => void submit()}>
            {t('issue.feishu.send')}
          </Btn>
        </>}
        {notice && <p role="status">{notice}</p>}
        <Btn type="button" onClick={() => void refetch().catch(() => undefined)}>{t('issue.feishu.refresh')}</Btn>
        {options && options.receipts.length > 0 && <>
          <h4>{t('issue.feishu.recent')}</h4>
          {options.receipts.map(row => <p key={row.id}>
            {new Date(row.updatedAt).toLocaleString()} · {options.threads.find(item => item.id === row.threadId)?.label} · {status(row.status)} · {row.messageId ?? row.id}
          </p>)}
        </>}
      </div>
    </div>
  );
}
