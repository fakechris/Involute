import { useQuery } from '@apollo/client/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';

import { highlight } from '../components/highlight';
import { useLocale, useT } from '../i18n';
import { WORK_SEARCH_QUERY } from '../work/queries';
import { matchLabel } from '../work/search-labels';
import type { WorkSearchQueryData } from '../work/types';

export interface PaletteAction {
  description?: string;
  group: string;
  /** The group's stable name, for when `group` is shown in the app's language. */
  groupId?: string;
  hint?: string;
  id: string;
  label: string;
  shortcut?: string;
  run: () => void;
}

const SEARCH_DEBOUNCE_MS = 200;
const SEARCH_RESULT_LIMIT = 20;

export function CommandPalette({
  actions,
  initialQuery = '',
  onClose,
  open,
}: {
  actions: PaletteAction[];
  /** Text to search for when the palette opens (from a board search box). */
  initialQuery?: string;
  onClose: () => void;
  open: boolean;
}) {
  const navigate = useNavigate();
  const t = useT();
  const locale = useLocale();
  const [query, setQuery] = useState('');
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const searchText = useDebounced(query.trim(), SEARCH_DEBOUNCE_MS);

  // Issues come from the server, so anything readable is found, not only what
  // the board happened to load, and descriptions and comments count (INV-925).
  const { data: searchData, loading: searching } = useQuery<WorkSearchQueryData>(WORK_SEARCH_QUERY, {
    variables: { query: searchText, first: SEARCH_RESULT_LIMIT },
    skip: !open || searchText.length === 0,
    fetchPolicy: 'cache-and-network',
  });
  const searchHits = searchText.length > 0 ? searchData?.search : undefined;

  const filteredActions = useMemo(() => {
    if (!query.trim()) {
      return actions;
    }

    const normalizedQuery = query.trim().toLowerCase();
    const localMatches = actions.filter((action) => {
      return (
        action.label.toLowerCase().includes(normalizedQuery) ||
        action.description?.toLowerCase().includes(normalizedQuery)
      );
    });
    if (!searchHits) {
      return localMatches;
    }

    const serverIssues: PaletteAction[] = searchHits.map((hit) => ({
      id: `issue-${hit.issue.id}`,
      label: `${hit.issue.identifier} · ${hit.issue.title}`,
      description: hit.snippet ?? `${hit.issue.team.key} · ${hit.issue.state.name}`,
      group: t('shell.palette.group.issues'),
      groupId: 'issues',
      // A title or number match shows the state, unless the snippet came from a file (INV-1117).
      hint: (hit.matchedField === 'title' || hit.matchedField === 'identifier') && !hit.attachmentFilename
        ? hit.issue.state.name
        : matchLabel(hit),
      run: () => navigate(`/issue/${hit.issue.id}`),
    }));
    const serverIds = new Set(serverIssues.map((action) => action.id));
    const groupOf = (action: PaletteAction) => action.groupId ?? action.group;
    return [
      ...localMatches.filter((action) => groupOf(action) !== 'issues'),
      ...serverIssues,
      ...localMatches.filter((action) => groupOf(action) === 'issues' && !serverIds.has(action.id)),
    ];
  }, [actions, locale, navigate, query, searchHits, t]);

  useEffect(() => {
    if (!open) {
      return;
    }

    setQuery(initialQuery);
    setSelectedIndex(0);
    window.setTimeout(() => {
      inputRef.current?.focus();
    }, 10);
  }, [initialQuery, open]);

  useEffect(() => {
    if (!open) {
      return;
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === 'Escape') {
        event.preventDefault();
        onClose();
        return;
      }

      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setSelectedIndex((currentIndex) =>
          filteredActions.length === 0 ? 0 : Math.min(filteredActions.length - 1, currentIndex + 1),
        );
        return;
      }

      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setSelectedIndex((currentIndex) => Math.max(0, currentIndex - 1));
        return;
      }

      if (event.key === 'Enter') {
        event.preventDefault();
        filteredActions[selectedIndex]?.run();
        onClose();
      }
    }

    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [filteredActions, onClose, open, selectedIndex]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  const groupedActions = useMemo(() => {
    const nextGroups = new Map<string, Array<PaletteAction & { index: number }>>();

    filteredActions.forEach((action, index) => {
      const currentGroup = nextGroups.get(action.group) ?? [];
      currentGroup.push({ ...action, index });
      nextGroups.set(action.group, currentGroup);
    });

    return Array.from(nextGroups.entries());
  }, [filteredActions]);

  if (!open) {
    return null;
  }

  const waitingForSearch = query.trim().length > 0 && (searching || searchText !== query.trim()) && !searchHits;

  return (
    <div className="command-palette" role="dialog" aria-modal="true" aria-label={t('shell.palette.label')}>
      <button
        type="button"
        className="command-palette__backdrop"
        aria-label={t('shell.palette.close')}
        onClick={onClose}
      />
      <section className="command-palette__panel">
        <div className="command-palette__search-row">
          <input
            ref={inputRef}
            aria-label={t('shell.palette.searchLabel')}
            className="command-palette__input"
            placeholder={t('shell.palette.placeholder')}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <span className="command-palette__hint">Esc</span>
        </div>
        <div className="command-palette__results" role="listbox" aria-label={t('shell.palette.results')}>
          {filteredActions.length > 0 ? (
            groupedActions.map(([group, actionsInGroup]) => (
              <section key={group} className="command-palette__group">
                <header className="command-palette__group-label">{group}</header>
                {actionsInGroup.map((action) => (
                  <button
                    key={action.id}
                    type="button"
                    className={`command-palette__item${action.index === selectedIndex ? ' command-palette__item--active' : ''}`}
                    onMouseEnter={() => setSelectedIndex(action.index)}
                    onClick={() => {
                      action.run();
                      onClose();
                    }}
                  >
                    <div className="command-palette__item-copy">
                      <span className="command-palette__item-label">{highlight(action.label, query)}</span>
                      {action.description ? (
                        <span className="command-palette__item-description">{highlight(action.description, query)}</span>
                      ) : null}
                    </div>
                    <div className="command-palette__item-trailing">
                      {action.hint ? <span className="command-palette__item-hint">{action.hint}</span> : null}
                      {action.shortcut ? <kbd>{action.shortcut}</kbd> : null}
                    </div>
                  </button>
                ))}
              </section>
            ))
          ) : waitingForSearch ? (
            <p className="command-palette__empty">{t('shell.palette.searching')}</p>
          ) : (
            <p className="command-palette__empty">{t('shell.palette.empty')}</p>
          )}
        </div>
        <footer className="command-palette__footer">
          <span>
            <kbd>↑</kbd>
            <kbd>↓</kbd>
            {t('shell.palette.navigate')}
          </span>
          <span>
            <kbd>↵</kbd>
            {t('shell.palette.open')}
          </span>
          {query.trim() ? (
            // The palette shows the top hits; the page lists all of them, with filters (INV-926).
            <button
              type="button"
              className="command-palette__all-results"
              onClick={() => {
                navigate(`/search?q=${encodeURIComponent(query.trim())}`);
                onClose();
              }}
            >
              {t('shell.palette.viewAll')}
            </button>
          ) : null}
          <span className="command-palette__footer-copy">
            {waitingForSearch && filteredActions.length > 0 ? t('shell.palette.searching') : t('shell.palette.footer')}
          </span>
        </footer>
      </section>
    </div>
  );
}

function useDebounced(value: string, delayMs: number): string {
  const [debounced, setDebounced] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), delayMs);
    return () => window.clearTimeout(timer);
  }, [value, delayMs]);
  return debounced;
}
