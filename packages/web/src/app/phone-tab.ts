export type PhoneTab = 'needsYou' | 'work' | 'activity' | 'more';

/** The page each tab opens. */
export const PHONE_TAB_PATHS: Record<PhoneTab, string> = { needsYou: '/todo', work: '/', activity: '/inbox', more: '/more' };

/** The tab a page belongs to. Everything without a tab of its own is under More. */
export function phoneTabOf(pathname: string): PhoneTab {
  if (/^\/todo(\/|$)/.test(pathname)) return 'needsYou';
  if (/^\/inbox(\/|$)/.test(pathname)) return 'activity';
  if (/^\/(backlog|my-issues)?$/.test(pathname) || /^\/(issue|issues|work)\//.test(pathname)) return 'work';
  return 'more';
}
