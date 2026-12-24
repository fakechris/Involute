import { commitUrlForPullRequestUrl, parseCodeHostEvidenceUrl } from '@lumenopen/involute-shared';

import type { PullRequestLink } from '../board/types';
import { useT, type PlainMessageKey, type Translate } from '../i18n';
import { IcoCommit, IcoExternal, IcoPullRequest } from './Icons';
import { Badge, type BadgeTone } from './status';

/**
 * The pull requests a work item names (INV-1703), as the server folds them:
 * one entry per PR, merged / open from GitHub's own deliveries, linked when
 * only a run names it. Each opens the PR on GitHub. The list sits in the
 * properties rail of the issue page and drawer; the badge on board cards.
 */

const STATE: Record<string, { key: PlainMessageKey; tone: BadgeTone }> = {
  MERGED: { key: 'misc.pr.stateMerged', tone: 'accent' },
  OPEN: { key: 'misc.pr.stateOpen', tone: 'success' },
  LINKED: { key: 'misc.pr.stateLinked', tone: 'neutral' },
};

function stateOf(pr: PullRequestLink, t: Translate): { label: string; tone: BadgeTone } {
  const known = STATE[pr.state];
  return known ? { label: t(known.key), tone: known.tone } : { label: pr.state.toLowerCase(), tone: 'neutral' as BadgeTone };
}

/** Which product a PR/MR lives on, from its URL shape — the hostname never says (INV-3494). */
function hostProduct(url: string): string {
  return parseCodeHostEvidenceUrl(url)?.provider === 'gitlab' ? 'GitLab' : 'GitHub';
}

function mergeCommitHref(pr: PullRequestLink, sha: string): string {
  return commitUrlForPullRequestUrl(pr.url, sha) ?? `https://github.com/${pr.repository}/commit/${sha}`;
}

export function PullRequestList({ pullRequests, repository }: { pullRequests: PullRequestLink[] | null | undefined; repository: string | null | undefined }) {
  const t = useT();
  const prs = pullRequests ?? [];
  if (prs.length === 0) {
    // Work outside a repository has nothing to link; code work says so plainly.
    return repository ? <span className="observation-card__meta">{t('misc.pr.none')}</span> : null;
  }
  return (
    <ul className="pull-requests" aria-label={t('issue.section.pullRequests')}>
      {prs.map((pr) => {
        const state = stateOf(pr, t);
        const product = hostProduct(pr.url);
        return (
          <li key={pr.url} className="pull-requests__row">
            <Badge tone={state.tone}>{state.label}</Badge>
            <a
              href={pr.url}
              target="_blank"
              rel="noreferrer"
              title={pr.title ? t('misc.pr.openOnWithTitle', { product, title: pr.title }) : t('misc.pr.openOn', { product })}
              className={`external-link pull-requests__link pull-requests__link--${pr.state.toLowerCase()}`}
            >
              <IcoPullRequest size={13} className="external-link__icon" />
              <span className="mono">#{pr.number}</span>
              {pr.title ? <span className="pull-requests__title"> {pr.title}</span> : null}
              <IcoExternal size={11} className="external-link__arrow" />
            </a>
            {pr.mergeSha ? (
              <a className="external-link mono" href={mergeCommitHref(pr, pr.mergeSha)} target="_blank" rel="noreferrer" title={t('misc.pr.mergeCommitOn', { product })}>
                <IcoCommit size={12} className="external-link__icon" />
                {pr.mergeSha.slice(0, 7)}
              </a>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/** The newest PR on a board card: number and state, the title on hover; more PRs show as "+n". */
export function PullRequestBadge({ pullRequests }: { pullRequests: PullRequestLink[] | null | undefined }) {
  const t = useT();
  const prs = pullRequests ?? [];
  const latest = prs[0];
  if (!latest) return null;
  const state = stateOf(latest, t);
  const title = [
    t('misc.pr.badgeTitle', { number: latest.number, state: state.label }),
    latest.title ? t('misc.pr.badgeName', { title: latest.title }) : '',
    prs.length > 1 ? t('misc.pr.badgeMore', { count: prs.length - 1 }) : '',
  ].join('');
  return (
    <a
      className={`pull-request-badge pull-request-badge--${latest.state.toLowerCase()}`}
      href={latest.url}
      target="_blank"
      rel="noreferrer"
      title={title}
      onClick={(event) => event.stopPropagation()}
      aria-label={t('misc.pr.badgeAria', { number: latest.number, state: state.label })}
    >
      <IcoPullRequest size={11} />
      #{latest.number}
      {prs.length > 1 ? ` +${prs.length - 1}` : ''}
    </a>
  );
}
