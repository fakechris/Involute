import { useMutation, useQuery } from '@apollo/client/react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { Btn } from '../components/Primitives';
import { EXTENSION_TOKEN_REVOKE_MUTATION, EXTENSION_TOKENS_QUERY, type ExtensionTokenRow } from '../extension/queries';
import { Message, useT } from '../i18n';
import { EmptyState, InlineError } from '../components/status';

function when(value: string | null): string {
  return value ? new Date(value).toLocaleString() : '—';
}

/** Settings → Extensions (INV-1145): your Involute Capture connections, and Disconnect. */
export function ExtensionsTab() {
  const { data, loading, refetch } = useQuery<{ extensionTokens: ExtensionTokenRow[] }>(EXTENSION_TOKENS_QUERY, { fetchPolicy: 'network-only' });
  const [runRevoke] = useMutation<{ extensionTokenRevoke: { success: boolean; message?: string | null } }>(EXTENSION_TOKEN_REVOKE_MUTATION);
  const [error, setError] = useState<string | null>(null);
  const t = useT();
  const now = Date.now();
  const rows = data?.extensionTokens ?? [];

  async function disconnect(id: string) {
    setError(null);
    const result = await runRevoke({ variables: { id } }).catch(() => null);
    if (!result?.data?.extensionTokenRevoke.success) {
      setError(result?.data?.extensionTokenRevoke.message ?? t('admin.extensions.disconnectFailed'));
      return;
    }
    await refetch();
  }

  return (
    <section aria-label={t('settings.tab.extensions')}>
      <h2>{t('admin.extensions.heading')}</h2>
      <p className="observation-card__meta">
        <Message id="admin.extensions.intro" values={{ link: <Link to="/extension/connect">{t('admin.extensions.connectAnother')}</Link> }} />
      </p>
      {loading && rows.length === 0 ? <EmptyState size="inline" title={t('common.loading')} /> : null}
      {!loading && rows.length === 0 ? <EmptyState size="inline" title={t('admin.extensions.none')} /> : null}
      {rows.length > 0 ? (
        <table className="bugs-table">
          <thead>
            <tr><th>{t('admin.extensions.name')}</th><th>{t('admin.extensions.connected')}</th><th>{t('admin.extensions.lastUsed')}</th><th>{t('admin.extensions.expires')}</th><th /></tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const live = !row.revokedAt && new Date(row.expiresAt).getTime() > now;
              return (
                <tr key={row.id}>
                  <td>{row.name}</td>
                  <td>{when(row.createdAt)}</td>
                  <td>{when(row.lastUsedAt)}</td>
                  <td>{row.revokedAt ? t('admin.extensions.disconnected') : when(row.expiresAt)}</td>
                  <td>
                    {live ? (
                      <Btn variant="danger" onClick={() => void disconnect(row.id)}>{t('admin.extensions.disconnect')}</Btn>
                    ) : (
                      <span className="observation-card__meta">{row.revokedAt ? t('admin.extensions.disconnected') : t('admin.extensions.expired')}</span>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : null}
      {error ? <InlineError>{error}</InlineError> : null}
    </section>
  );
}
