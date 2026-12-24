import { gql } from '@apollo/client';
import { useQuery } from '@apollo/client/react';

import {
  commitUrl,
  isKnownCodeHostName,
  isRenderableImageUrl,
  parseCodeHostEvidenceUrl,
  resolveCodeHostIdentity,
  type CodeHostIdentity,
} from '@lumenopen/involute-shared';

import { useAuthenticationFailure } from '../lib/apollo';
import { loadErrorMessage } from '../lib/load-errors';
import { useT, type Translate } from '../i18n';
import type { PullRequestLink } from '../board/types';
import type { WorkEvidenceSummary } from '../work/types';
import { extraImageHosts } from '../image-hosts';
import { IcoCommit, IcoExternal, IcoGitHub } from './Icons';
import { PullRequestList } from './PullRequestLinks';
import { EvidenceVerificationStatus } from './ReviewEvidence';
import { SafeImage } from './SafeImage';

/**
 * What was delivered on a work item, where a person can open it (INV-1673):
 * each run's commit, pull request and external URL, the evidence attached to
 * it, and links to outside systems (Sentry, dashboards) grouped by where they
 * point. The same section on the issue page and the board drawer; it loads
 * its own data so neither page's query grows.
 */

export const WORK_LINKS_QUERY = gql`
  query WorkLinks($id: String!) {
    workContext(id: $id) {
      work { id repository repositoryProvider repositoryHost pullRequests { repository number url title state mergeSha updatedAt } }
      runs { id publicId status repository commitSha noCommitReason pullRequestNumber externalUrl startedAt }
      evidence { id runId kind url summary createdAt retractedAt verifications { id status failureCode observedAt } }
    }
  }
`;

interface LinkRun {
  id: string;
  publicId: string;
  status: string;
  repository: string | null;
  commitSha: string | null;
  noCommitReason?: string | null;
  pullRequestNumber: number | null;
  externalUrl: string | null;
  startedAt: string;
}

type LinkEvidence = Pick<WorkEvidenceSummary, 'id' | 'runId' | 'kind' | 'url' | 'summary' | 'createdAt' | 'retractedAt' | 'verifications'>;

interface LinkWork {
  id: string;
  repository: string | null;
  repositoryProvider?: string | null;
  repositoryHost?: string | null;
  pullRequests: PullRequestLink[];
}

interface WorkLinksData {
  workContext: {
    work: LinkWork;
    runs: LinkRun[];
    evidence: LinkEvidence[];
  } | null;
}

function hostOf(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
}

function isCodeHost(url: string, workHost?: string | null): boolean {
  if (parseCodeHostEvidenceUrl(url)) return true;
  const host = hostOf(url);
  return Boolean(host && (isKnownCodeHostName(host) || (workHost && host === workHost)));
}

/** A pull request / merge request URL is folded into the PR list, not repeated as code evidence. */
function isPrUrl(url: string): boolean {
  return parseCodeHostEvidenceUrl(url)?.type === 'pr';
}

/** A recognisable name for where an outside link points. */
export function linkSource(url: string, t: Translate): string {
  if (url.startsWith('file:')) return t('misc.links.localFile');
  const host = hostOf(url);
  if (!host) return t('misc.links.link');
  if (host.includes('sentry')) return 'Sentry';
  if (host.includes('grafana')) return 'Grafana';
  if (host.includes('datadog')) return 'Datadog';
  if (host.includes('slack.com')) return 'Slack';
  if (host.includes('figma.com')) return 'Figma';
  if (host.includes('notion.')) return 'Notion';
  return host;
}

function EvidenceShot({ url, kind }: { url: string; kind: string }) {
  const allowExtensionless = kind === 'screenshot';
  if (!isRenderableImageUrl(url, { allowExtensionless, extraHosts: extraImageHosts() })) return null;
  return <SafeImage src={url} alt={kind} className="work-links__shot" allowExtensionless={allowExtensionless} />;
}

function Href({ url, workHost, children }: { url: string; workHost?: string | null; children: React.ReactNode }) {
  // file:// links only open on the machine that wrote them; show them, do not pretend they open.
  if (url.startsWith('file:')) return <span className="mono" title={url}>{children}</span>;
  return (
    <a className="external-link" href={url} target="_blank" rel="noreferrer">
      {isCodeHost(url, workHost) ? <IcoGitHub size={12} className="external-link__icon" /> : null}
      {children}
      <IcoExternal size={11} className="external-link__arrow" />
    </a>
  );
}

function runIdentity(repository: string | null, work: LinkWork): CodeHostIdentity | null {
  if (!repository) return null;
  // A run on the work's own repository uses the work's code host; a run elsewhere falls back to GitHub.
  if (work.repository === repository) {
    return resolveCodeHostIdentity({ repository, repositoryProvider: work.repositoryProvider, repositoryHost: work.repositoryHost });
  }
  return resolveCodeHostIdentity({ repository });
}

export function WorkLinks({ workId }: { workId: string }) {
  const t = useT();
  // GitHub adds evidence while the page is open (INV-1703): read again every minute and on every visit.
  // Not while the session has ended (INV-2146): the poll would only be refused.
  const sessionEnded = useAuthenticationFailure();
  const { data, error } = useQuery<WorkLinksData, { id: string }>(WORK_LINKS_QUERY, { variables: { id: workId }, fetchPolicy: 'cache-and-network', pollInterval: sessionEnded ? 0 : 60_000 });
  if (error) return <p role="alert">{loadErrorMessage(error, t('misc.links.loadFailed', { message: error.message }), t('misc.links.section'))}</p>;
  const context = data?.workContext;
  if (!context) return null;

  const work = context.work;
  const workIdentity = resolveCodeHostIdentity({
    repository: work.repository,
    repositoryProvider: work.repositoryProvider,
    repositoryHost: work.repositoryHost,
  });
  const workHost = workIdentity?.host ?? null;
  const evidence = context.evidence.filter((item) => !item.retractedAt);
  const runs = [...context.runs].sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  // Pull requests come folded from the server, one per PR; their evidence rows are not repeated.
  const pullRequests = work.pullRequests ?? [];
  const codeEvidence = evidence.filter((item) => isCodeHost(item.url, workHost) && !isPrUrl(item.url));
  const outside = [
    ...evidence.filter((item) => !isCodeHost(item.url, workHost)).map((item) => ({ key: item.id, url: item.url, summary: item.summary, evidence: item })),
    ...runs.filter((run) => run.externalUrl && !isCodeHost(run.externalUrl, workHost)).map((run) => ({ key: `run-${run.id}`, url: run.externalUrl!, summary: t('misc.links.externalUrl', { id: run.publicId }), evidence: null })),
  ];
  const groups = new Map<string, typeof outside>();
  for (const link of outside) {
    const source = linkSource(link.url, t);
    groups.set(source, [...(groups.get(source) ?? []), link]);
  }
  // Every run is a delivery worth showing: a run that recorded no commit is
  // still what happened on this work item, and hiding it made the delivery
  // invisible (INV-3501).
  const linkedRuns = runs;
  const total = pullRequests.length + linkedRuns.length + codeEvidence.length + outside.length;

  return (
    <div className="issue-panel__section" aria-label={t('misc.links.regionLabel')} role="region">
      <h2>{t('misc.links.title', { count: total })}</h2>
      {total === 0 ? (
        <p className="observation-hint">
          {context.work.repository ? t('misc.links.emptyFor', { repository: context.work.repository }) : t('misc.links.empty')}
        </p>
      ) : null}
      {pullRequests.length ? <PullRequestList pullRequests={pullRequests} repository={work.repository} /> : null}
      {linkedRuns.length || codeEvidence.length ? (
        <ul className="issue-children" role="list" aria-label={t('misc.links.codeLabel')}>
          {linkedRuns.map((run) => {
            const repository = run.repository ?? work.repository;
            const identity = runIdentity(repository, work);
            const product = identity?.provider === 'gitlab' ? 'GitLab' : 'GitHub';
            return (
              <li key={run.id} role="listitem" className="issue-children__row work-links__row">
                <span className="mono">{run.publicId}</span>
                <span className="observation-card__meta">{run.status.toLowerCase()}</span>
                {run.commitSha ? (
                  identity ? (
                    <a className="external-link mono" href={commitUrl(identity, run.commitSha)} target="_blank" rel="noreferrer" title={t('misc.links.commitTitle', { sha: run.commitSha, product })}>
                      <IcoCommit size={12} className="external-link__icon" />
                      {t('misc.links.commit', { sha: run.commitSha.slice(0, 7) })}
                      <IcoExternal size={11} className="external-link__arrow" />
                    </a>
                  ) : (
                    <span className="mono" title={run.commitSha}>{t('misc.links.commit', { sha: run.commitSha.slice(0, 7) })}</span>
                  )
                ) : null}
                {run.externalUrl && isCodeHost(run.externalUrl, workHost) ? <Href url={run.externalUrl} workHost={workHost}>{run.externalUrl}</Href> : null}
                {!run.commitSha && run.noCommitReason ? (
                  <span className="observation-card__meta" title={run.noCommitReason}>{t('misc.links.noCommit', { reason: run.noCommitReason })}</span>
                ) : !run.commitSha && !run.externalUrl ? (
                  <span className="observation-card__meta" title={t('misc.links.noCommitTitle')}>{t('misc.links.noCommitRecorded')}</span>
                ) : null}
              </li>
            );
          })}
          {codeEvidence.map((item) => (
            <li key={item.id} role="listitem" className="issue-children__row work-links__row">
              <EvidenceShot url={item.url} kind={item.kind} />
              <span className="observation-card__meta">{item.kind.toLowerCase()}</span>
              <Href url={item.url} workHost={workHost}>{item.summary || item.url}</Href>
              <EvidenceVerificationStatus evidence={item as WorkEvidenceSummary} />
            </li>
          ))}
        </ul>
      ) : null}
      {[...groups.entries()].map(([source, links]) => (
        <div key={source} className="work-links__group">
          <h3 className="work-links__source">{source}</h3>
          <ul className="issue-children" role="list" aria-label={source}>
            {links.map((link) => (
              <li key={link.key} role="listitem" className="issue-children__row work-links__row">
                {link.evidence ? <EvidenceShot url={link.url} kind={link.evidence.kind} /> : null}
                <Href url={link.url} workHost={workHost}>{link.summary || link.url}</Href>
                {link.evidence ? <EvidenceVerificationStatus evidence={link.evidence as WorkEvidenceSummary} /> : null}
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
