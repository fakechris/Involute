import { useState, type FormEvent } from 'react';
import { useLazyQuery, useQuery } from '@apollo/client/react';
import { Link } from 'react-router-dom';

import { loadErrorMessage } from '../lib/load-errors';
import { BUGS_FIXED_BETWEEN_QUERY, SERVER_BUILD_QUERY } from '../board/queries';
import type { BugsFixedBetweenQueryData, ServerBuildQueryData } from '../board/types';
import { Select, TextInput } from './controls';
import { InlineError } from './status';
import { useT } from '../i18n';
import type { PlainMessageKey } from '../i18n';

const SHA = /^(sha-)?[0-9a-f]{7,40}$/i;

const SOURCE_LABEL: Record<string, PlainMessageKey> = {
  MERGE_EVENT: 'bugs.fixed.source.merge',
  VERIFIED_EVIDENCE: 'bugs.fixed.source.verified',
  BUG_GATE: 'bugs.fixed.source.gate',
};

/**
 * Bugs fixed between two deploys (INV-1121): a simple changelog. Involute
 * deploys by SHA and has no version numbers (decision INV-1130), so a range
 * is two deploy SHAs; "to" starts as the build this server runs. A range
 * GitHub cannot list is shown as unknown with the reason — never as "no bugs".
 */
export function FixedBetweenDeploys({ repositories }: { repositories: string[] }) {
  const t = useT();
  const build = useQuery<ServerBuildQueryData>(SERVER_BUILD_QUERY);
  const runningBuildSha = build.data?.serverBuild?.buildSha ?? null;
  const [repository, setRepository] = useState<string | null>(null);
  const [fromSha, setFromSha] = useState('');
  // null: not edited, so it follows the running build.
  const [toSha, setToSha] = useState<string | null>(null);
  const [run, { data, loading, error }] = useLazyQuery<BugsFixedBetweenQueryData, { repository: string; fromSha: string; toSha: string }>(
    BUGS_FIXED_BETWEEN_QUERY,
    { fetchPolicy: 'network-only' },
  );

  const repo = repository ?? repositories[0] ?? '';
  const to = (toSha ?? runningBuildSha ?? '').trim();
  const from = fromSha.trim();
  const valid = Boolean(repo) && SHA.test(from) && SHA.test(to);
  const result = data?.bugsFixedBetween;

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (valid) void run({ variables: { repository: repo, fromSha: from, toSha: to } });
  }

  return (
    <section className="bugs-panel" aria-label={t('bugs.fixed.label')}>
      <h2 className="bugs-panel__title">{t('bugs.fixed.title')}</h2>
      <form className="request-actions" onSubmit={submit}>
        <Select aria-label={t('bugs.fixed.projectAria')} value={repo} onChange={(event) => setRepository(event.target.value)} disabled={repositories.length === 0}>
          {repositories.length === 0 ? <option value="">{t('project.none')}</option> : null}
          {repositories.map((name) => <option key={name} value={name}>{name}</option>)}
        </Select>
        <TextInput aria-label={t('bugs.fixed.fromAria')} placeholder={t('bugs.fixed.fromPlaceholder')} spellCheck={false} value={fromSha} onChange={(event) => setFromSha(event.target.value)} />
        <TextInput aria-label={t('bugs.fixed.toAria')} placeholder={t('bugs.fixed.toPlaceholder')} spellCheck={false} value={toSha ?? runningBuildSha ?? ''} onChange={(event) => setToSha(event.target.value)} />
        <button type="submit" className="ui-action ui-action--accent" disabled={!valid || loading}>
          {t('bugs.fixed.submit')}
        </button>
      </form>
      {error ? <InlineError>{loadErrorMessage(error)}</InlineError> : null}
      {result && !result.known ? (
        <InlineError>
          {t('bugs.fixed.unknownRange', {
            message: result.message ?? t('bugs.fixed.unknownReason'),
            code: result.failureCode ?? '',
          })}
        </InlineError>
      ) : null}
      {result?.known ? (
        result.bugs.length === 0 ? (
          <p className="bugs-panel__empty">
            {t('bugs.fixed.none', { count: result.commitCount ?? 0, from: result.fromSha.slice(0, 12), to: result.toSha.slice(0, 12) })}
          </p>
        ) : (
          <table className="bugs-table">
            <thead>
              <tr>
                <th>{t('bugs.fixed.bug')}</th>
                <th>{t('bugs.fixed.status')}</th>
                <th>{t('bugs.fixed.fix')}</th>
              </tr>
            </thead>
            <tbody>
              {result.bugs.map((bug) => {
                const sourceKey = SOURCE_LABEL[bug.source];
                return (
                <tr key={bug.issue.id}>
                  <td>
                    <Link className="mono" to={`/issue/${encodeURIComponent(bug.issue.identifier)}`}>{bug.issue.identifier}</Link> {bug.issue.title}
                  </td>
                  <td>{bug.issue.state.name}</td>
                  <td className="mono" title={`${bug.fixSha} (${sourceKey ? t(sourceKey) : bug.source})`}>
                    {bug.fixSha.slice(0, 12)}{bug.prNumber ? ` · #${bug.prNumber}` : ''}
                  </td>
                </tr>
                );
              })}
            </tbody>
          </table>
        )
      ) : null}
    </section>
  );
}
