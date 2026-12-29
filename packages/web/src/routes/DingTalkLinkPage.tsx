import { useMutation, useQuery } from '@apollo/client/react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { Btn } from '../components/Primitives';
import { PageBody, PageHeader } from '../components/layout';
import { InlineError } from '../components/status';
import { useT } from '../i18n';
import { loadErrorMessage } from '../lib/load-errors';
import {
  DINGTALK_LINK_PREVIEW_QUERY,
  DINGTALK_USER_LINK_CONFIRM_MUTATION,
} from './dingtalk-queries';

/**
 * /dingtalk/link?token=...: explicit browser confirmation page where a signed-in
 * person links their own DingTalk account to their Involute user.
 */
export function DingTalkLinkPage() {
  const t = useT();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token')?.trim() ?? '';
  const [confirmedCorp, setConfirmedCorp] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const { data, loading, error } = useQuery<{
    dingTalkLinkPreview: { corpId: string; corpName: string; botName: string; openDingTalkId: string };
  }>(DINGTALK_LINK_PREVIEW_QUERY, {
    variables: { token },
    skip: !token,
  });

  const [confirmLink, { loading: confirming }] = useMutation<{
    dingTalkUserLinkConfirm: {
      success: boolean;
      message?: string | null;
      link: { id: string; corpName: string } | null;
    };
  }>(DINGTALK_USER_LINK_CONFIRM_MUTATION);

  async function handleConfirm() {
    setSubmitError(null);
    const res = await confirmLink({ variables: { token } });
    const payload = res.data?.dingTalkUserLinkConfirm;
    if (!payload?.success || !payload.link) {
      setSubmitError(payload?.message ?? t('admin.dingtalk.linkConfirmFailed'));
      return;
    }
    setConfirmedCorp(payload.link.corpName);
  }

  const preview = data?.dingTalkLinkPreview;

  return (
    <div className="observation-page">
      <PageHeader title={t('admin.dingtalk.linkPageTitle')} />
      <PageBody>
        {!token ? (
          <InlineError>{t('admin.dingtalk.linkMissingToken')}</InlineError>
        ) : loading ? (
          <p role="status">{t('common.loading')}</p>
        ) : error ? (
          <InlineError>{loadErrorMessage(error, t('admin.dingtalk.linkInvalid'))}</InlineError>
        ) : confirmedCorp ? (
          <div className="github-setup__step">
            <p>{t('admin.dingtalk.linkConfirmed', { org: confirmedCorp })}</p>
            <Link to="/settings?tab=dingtalk">{t('admin.dingtalk.openSettings')}</Link>
          </div>
        ) : preview ? (
          <div className="github-setup__step">
            <p>
              {t('admin.dingtalk.linkPrompt', {
                org: preview.corpName,
                member: preview.openDingTalkId,
              })}
            </p>
            {submitError && <InlineError>{submitError}</InlineError>}
            <Btn onClick={handleConfirm} disabled={confirming}>
              {t('admin.dingtalk.confirmLink')}
            </Btn>
          </div>
        ) : null}
      </PageBody>
    </div>
  );
}
