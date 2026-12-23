import { t, type PlainMessageKey } from '../i18n';

/**
 * What the shortcuts sheet lists. A line names its text by message key
 * (INV-3475), so the sheet shows it in the language the app shows; `label`,
 * `description` and `title` read that text as it is now.
 */
export interface ShortcutItem {
  id: string;
  labelKey: PlainMessageKey;
  descriptionKey?: PlainMessageKey;
  keys: string[];
  /** The label in the current language. */
  get label(): string;
  /** The description in the current language; a shortcut without one reads undefined. */
  get description(): string | undefined;
}

export interface ShortcutSection {
  id: string;
  titleKey: PlainMessageKey;
  items: ShortcutItem[];
  /** The title in the current language. */
  get title(): string;
}

function shortcut(id: string, keys: string[], labelKey: PlainMessageKey, descriptionKey?: PlainMessageKey): ShortcutItem {
  return {
    id,
    labelKey,
    keys,
    ...(descriptionKey ? { descriptionKey } : {}),
    get label() {
      return t(this.labelKey);
    },
    get description() {
      return this.descriptionKey ? t(this.descriptionKey) : undefined;
    },
  };
}

function section(id: string, titleKey: PlainMessageKey, items: ShortcutItem[]): ShortcutSection {
  return {
    id,
    titleKey,
    items,
    get title() {
      return t(this.titleKey);
    },
  };
}

export const SHORTCUT_SECTIONS: ShortcutSection[] = [
  section('navigation', 'shortcuts.go.title', [
    shortcut('nav-todo', ['G', 'T'], 'shortcuts.go.needsYou', 'shortcuts.go.needsYou.description'),
    shortcut('nav-board', ['G', 'B'], 'shortcuts.go.board', 'shortcuts.go.board.description'),
    shortcut('nav-backlog', ['G', 'L'], 'shortcuts.go.backlog', 'shortcuts.go.backlog.description'),
    shortcut('nav-candidates', ['G', 'C'], 'shortcuts.go.candidates', 'shortcuts.go.candidates.description'),
    shortcut('nav-in-review', ['G', 'N'], 'shortcuts.go.inReview', 'shortcuts.go.inReview.description'),
    shortcut('nav-bugs', ['G', 'U'], 'shortcuts.go.bugs', 'shortcuts.go.bugs.description'),
    shortcut('nav-graph', ['G', 'R'], 'shortcuts.go.graph', 'shortcuts.go.graph.description'),
    shortcut('nav-inbox', ['G', 'I'], 'shortcuts.go.activity', 'shortcuts.go.activity.description'),
    shortcut('nav-my-issues', ['G', 'M'], 'shortcuts.go.myIssues', 'shortcuts.go.myIssues.description'),
    shortcut('nav-projects', ['G', 'P'], 'shortcuts.go.projects', 'shortcuts.go.projects.description'),
    shortcut('nav-cycles', ['G', 'V'], 'shortcuts.go.milestones', 'shortcuts.go.milestones.description'),
    shortcut('nav-views', ['G', 'W'], 'shortcuts.go.views', 'shortcuts.go.views.description'),
    shortcut('nav-hygiene', ['G', 'H'], 'shortcuts.go.hygiene', 'shortcuts.go.hygiene.description'),
    shortcut('nav-members', ['G', 'E'], 'shortcuts.go.members', 'shortcuts.go.members.description'),
    shortcut('nav-settings', ['G', 'S'], 'shortcuts.go.settings', 'shortcuts.go.settings.description'),
    shortcut('nav-access', ['G', 'A'], 'shortcuts.go.access', 'shortcuts.go.access.description'),
  ]),
  section('actions', 'shortcuts.actions.title', [
    shortcut('act-create', ['C'], 'shortcuts.actions.create', 'shortcuts.actions.create.description'),
    shortcut('act-undo', ['⌘', 'Z'], 'shortcuts.actions.undo', 'shortcuts.actions.undo.description'),
    shortcut('act-redo', ['⇧', '⌘', 'Z'], 'shortcuts.actions.redo', 'shortcuts.actions.redo.description'),
    shortcut('act-palette', ['⌘', 'K'], 'shortcuts.actions.palette', 'shortcuts.actions.palette.description'),
    shortcut('act-search', ['/'], 'shortcuts.actions.search', 'shortcuts.actions.search.description'),
    shortcut('act-filter', ['F'], 'shortcuts.actions.filter', 'shortcuts.actions.filter.description'),
    shortcut('act-clear-filters', ['⇧', 'F'], 'shortcuts.actions.clearFilters', 'shortcuts.actions.clearFilters.description'),
    shortcut('act-number', ['0–9'], 'shortcuts.actions.number', 'shortcuts.actions.number.description'),
    shortcut('act-shortcuts', ['?'], 'shortcuts.actions.shortcuts', 'shortcuts.actions.shortcuts.description'),
    shortcut('act-theme', ['T'], 'shortcuts.actions.theme', 'shortcuts.actions.theme.description'),
    shortcut('act-close', ['Esc'], 'shortcuts.actions.close', 'shortcuts.actions.close.description'),
  ]),
  section('board-backlog', 'shortcuts.list.title', [
    shortcut('bb-down', ['J'], 'shortcuts.list.next', 'shortcuts.list.next.description'),
    shortcut('bb-up', ['K'], 'shortcuts.list.previous', 'shortcuts.list.previous.description'),
    shortcut('bb-open', ['↵'], 'shortcuts.list.open', 'shortcuts.list.open.description'),
    shortcut('bb-open-alt', ['O'], 'shortcuts.list.openAlt', 'shortcuts.list.openAlt.description'),
    shortcut('bb-select', ['X'], 'shortcuts.list.toggleSelection', 'shortcuts.list.toggleSelection.description'),
    shortcut('bb-clear-select', ['⇧', 'X'], 'shortcuts.list.clearSelection', 'shortcuts.list.clearSelection.description'),
    shortcut('bb-select-all', ['⇧', 'A'], 'shortcuts.list.selectAll', 'shortcuts.list.selectAll.description'),
    shortcut('bb-prev-drawer', ['['], 'shortcuts.list.previousInDrawer', 'shortcuts.list.previousInDrawer.description'),
    shortcut('bb-next-drawer', [']'], 'shortcuts.list.nextInDrawer', 'shortcuts.list.nextInDrawer.description'),
    shortcut('bb-status', ['S'], 'shortcuts.list.status', 'shortcuts.list.status.description'),
    shortcut('bb-priority', ['P'], 'shortcuts.list.priority', 'shortcuts.list.priority.description'),
    shortcut('bb-assign', ['A'], 'shortcuts.list.assign', 'shortcuts.list.assign.description'),
    shortcut('bb-assign-me', ['I'], 'shortcuts.list.assignMe', 'shortcuts.list.assignMe.description'),
    shortcut('bb-label', ['L'], 'shortcuts.list.label', 'shortcuts.list.label.description'),
    shortcut('bb-peek', ['Space'], 'shortcuts.list.peek', 'shortcuts.list.peek.description'),
    shortcut('bb-copy-id', ['⌘', '.'], 'shortcuts.list.copyIdentifier', 'shortcuts.list.copyIdentifier.description'),
    shortcut('bb-copy-link', ['⌘', '⇧', ','], 'shortcuts.list.copyLink', 'shortcuts.list.copyLink.description'),
  ]),
  section('needs-you', 'shortcuts.needsYou.title', [
    shortcut('ny-accept', ['A'], 'shortcuts.needsYou.accept', 'shortcuts.needsYou.accept.description'),
    shortcut('ny-reason', ['R'], 'shortcuts.needsYou.reason', 'shortcuts.needsYou.reason.description'),
    shortcut('ny-snooze', ['H'], 'shortcuts.needsYou.snooze', 'shortcuts.needsYou.snooze.description'),
    shortcut('ny-undo', ['Z'], 'shortcuts.needsYou.undo', 'shortcuts.needsYou.undo.description'),
  ]),
];
