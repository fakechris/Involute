import { useMutation, useQuery } from '@apollo/client/react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';

import { Btn } from '../components/Primitives';
import { PageBody, PageHeader } from '../components/layout';
import { InlineError } from '../components/status';
import { useT } from '../i18n';
import { loadErrorMessage } from '../lib/load-errors';
import { SLACK_LINK_PREVIEW_QUERY, SLACK_USER_LINK_CONFIRM_MUTATION } from './slack-queries';

/**
 * /slack/link?token=... (INV-3838): explicit browser confirmation page where a
 * signed-in person links their own Slack member account to their Involute user.
 */
export function SlackLinkPage() {
  const t = useT();
  const [searchParams] = useSearchParams();
  const token = searchParams.get('token')?.trim() ?? '';
  const [confirmedWorkspace, setConfirmedWorkspace] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const { data, loading, error } = useQuery<{
    slackLinkPreview: { slackTeamId: string; slackTeamName: string; slackUserId: string };
  }>(SLACK_LINK_PREVIEW_QUERY, {
    variables: { token },
    skip: !token,
  });

  const [confirmLink, { loading: confirming }] = useMutation<{
    slackUserLinkConfirm: {
      success: boolean;
      message?: string | null;
      link: { id: string; slackTeamName: string } | null;
    };
  }>(SLACK_USER_LINK_CONFIRM_MUTATION);

  async function handleConfirm() {
    setSubmitError(null);
    const res = await confirmLink({ variables: { token } });
    const payload = res.data?.slackUserLinkConfirm;
    if (!payload?.success || !payload.link) {
      setSubmitError(payload?.message ?? t('admin.slack.linkConfirmFailed'));
      return;
    }
    setConfirmedWorkspace(payload.link.slackTeamName);
  }

  const preview = data?.slackLinkPreview;

  return (
    <div className="observation-page">
      <PageHeader title={t('admin.slack.linkPageTitle')} />
      <PageBody>
        {!token ? (
          <InlineError>{t('admin.slack.linkMissingToken')}</InlineError>
        ) : loading ? (
          <p role="status">{t('common.loading')}</p>
        ) : error ? (
          <InlineError>{loadErrorMessage(error, t('admin.slack.linkInvalid'))}</InlineError>
        ) : confirmedWorkspace ? (
          <div>
            <p role="status">{t('admin.slack.linkConfirmed', { workspace: confirmedWorkspace })}</p>
            <Link to="/settings?tab=slack">{t('admin.slack.openSettings')}</Link>
          </div>
        ) : preview ? (
          <div>
            <p>{t('admin.slack.linkPrompt', { workspace: preview.slackTeamName, member: preview.slackUserId })}</p>
            {submitError ? <InlineError>{submitError}</InlineError> : null}
            <Btn type="button" variant="primary" disabled={confirming} onClick={() => void handleConfirm()}>
              {t('admin.slack.confirmLink')}
            </Btn>
          </div>
        ) : null}
      </PageBody>
    </div>
  );
}
