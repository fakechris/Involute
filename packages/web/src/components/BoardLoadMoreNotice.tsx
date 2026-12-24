import { useT } from '../i18n';
import { Btn } from './Primitives';

interface BoardLoadMoreNoticeProps {
  errorMessage: string | null;
  hasMoreIssues: boolean;
  isLoadingMoreIssues: boolean;
  loadedCount?: number | undefined;
  totalCount?: number | undefined;
  /** What the total counts: the team's issues, or one project's. */
  scope?: 'team' | 'project' | undefined;
  onLoadMore: () => void;
}

export function BoardLoadMoreNotice({
  errorMessage,
  hasMoreIssues,
  isLoadingMoreIssues,
  loadedCount,
  totalCount,
  scope = 'team',
  onLoadMore,
}: BoardLoadMoreNoticeProps) {
  const t = useT();
  if (!hasMoreIssues && !errorMessage) {
    return null;
  }

  const noticeText = errorMessage
    ? errorMessage
    : loadedCount && totalCount
      ? t('board.loadMore.showingFirst', { loaded: loadedCount, total: totalCount, scope: t(scope === 'project' ? 'board.loadMore.scopeProject' : 'board.loadMore.scopeTeam') })
      : t('board.loadMore.showingFirstPage');

  return (
    <section
      className={errorMessage ? 'page-notice page-notice--error' : 'page-notice'}
      role={errorMessage ? 'alert' : undefined}
    >
      <p className="page-notice__text">{noticeText}</p>
      {hasMoreIssues ? (
        <Btn variant="subtle" disabled={isLoadingMoreIssues} onClick={onLoadMore}>
          {isLoadingMoreIssues ? t('board.loadMore.loading') : t('board.loadMore.button')}
        </Btn>
      ) : null}
    </section>
  );
}
