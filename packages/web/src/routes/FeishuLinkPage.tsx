import { useMutation, useQuery } from '@apollo/client/react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { Btn } from '../components/Primitives';
import { PageBody, PageHeader } from '../components/layout';
import { InlineError } from '../components/status';
import { useT } from '../i18n';
import { loadErrorMessage } from '../lib/load-errors';
import { FEISHU_LINK_PREVIEW_QUERY, FEISHU_USER_LINK_CONFIRM_MUTATION } from './feishu-queries';

/**
 * /feishu/link?token=...: explicit browser confirmation page where a signed-in
 * person links their own Feishu account to their Involute user.
 */
export function FeishuLinkPage() {
  const t = useT();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token')?.trim() ?? '';
  const [confirmedApp, setConfirmedApp] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const { data, loading, error } = useQuery<{
    feishuLinkPreview: { feishuAppId: string; appName: string; feishuOpenId: string };
  }>(FEISHU_LINK_PREVIEW_QUERY, {
    variables: { token },
    skip: !token,
  });

  const [confirmLink, { loading: confirming }] = useMutation<{
    feishuUserLinkConfirm: {
      success: boolean;
      message?: string | null;
      link: { id: string; appName: string } | null;
    };
  }>(FEISHU_USER_LINK_CONFIRM_MUTATION);

  async function handleConfirm() {
    setSubmitError(null);
    const res = await confirmLink({ variables: { token } });
    const payload = res.data?.feishuUserLinkConfirm;
    if (!payload?.success || !payload.link) {
      setSubmitError(payload?.message ?? t('admin.feishu.linkConfirmFailed'));
      return;
    }
    setConfirmedApp(payload.link.appName);
  }

  const preview = data?.feishuLinkPreview;

  return (
    <div className="observation-page">
      <PageHeader title={t('admin.feishu.linkPageTitle')} />
      <PageBody>
        {!token ? (
          <InlineError>{t('admin.feishu.linkMissingToken')}</InlineError>
        ) : loading ? (
          <p role="status">{t('common.loading')}</p>
        ) : error ? (
          <InlineError>{loadErrorMessage(error, t('admin.feishu.linkInvalid'))}</InlineError>
        ) : confirmedApp ? (
          <div className="github-setup__step">
            <p>{t('admin.feishu.linkConfirmed', { app: confirmedApp })}</p>
            <Link to="/settings?tab=feishu">{t('admin.feishu.openSettings')}</Link>
          </div>
        ) : preview ? (
          <div className="github-setup__step">
            <p>{t('admin.feishu.linkPrompt', { app: preview.appName, member: preview.feishuOpenId })}</p>
            {submitError && <InlineError>{submitError}</InlineError>}
            <Btn onClick={handleConfirm} disabled={confirming}>
              {t('admin.feishu.confirmLink')}
            </Btn>
          </div>
        ) : null}
      </PageBody>
    </div>
  );
}
