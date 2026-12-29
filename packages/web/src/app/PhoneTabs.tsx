import { Link, useLocation } from 'react-router-dom';

import { IcoBell, IcoDecide, IcoList, IcoMore, IcoPlus } from '../components/Icons';
import { useNeedsYouCount, useUnreadCount } from '../components/useShellCounts';
import { useT } from '../i18n';
import { phoneTabOf } from './phone-tab';
import { phoneWorkTabPath } from './phone-work';

/**
 * The five tabs at the bottom of a phone (INV-1385), in place of the menu. The
 * number on Needs you stays the only count in the app; Activity gets a dot.
 */
export function PhoneTabs({ authenticated, onCreate }: { authenticated: boolean; onCreate: () => void }) {
  const t = useT();
  const { pathname, search } = useLocation();
  const current = phoneTabOf(pathname);
  const needsYou = useNeedsYouCount(authenticated);
  const unread = useUnreadCount(authenticated);
  const mark = (tab: typeof current) => (tab === current ? 'page' as const : undefined);
  return (
    <nav className="phone-tabs" aria-label={t('shell.phone.tabs')}>
      <Link to="/todo" className="phone-tabs__tab" aria-current={mark('needsYou')}>
        <span className="phone-tabs__icon"><IcoDecide size={22} /></span>
        <span>{t('shell.nav.needsYou')}</span>
        {needsYou > 0 ? (
          <span className="phone-tabs__count" aria-label={t.plural('shell.nav.needsYou.waiting', needsYou)}>{needsYou > 99 ? '99+' : needsYou}</span>
        ) : null}
      </Link>
      <Link to={phoneWorkTabPath(pathname, search)} className="phone-tabs__tab" aria-current={mark('work')}>
        <span className="phone-tabs__icon"><IcoList size={22} /></span>
        <span>{t('shell.nav.work')}</span>
      </Link>
      <button type="button" className="phone-tabs__tab" aria-label={t('board.create.title')} onClick={onCreate}>
        <span className="phone-tabs__icon phone-tabs__icon--create"><IcoPlus size={20} /></span>
        <span>{t('shell.phone.create')}</span>
      </button>
      <Link to="/inbox" className="phone-tabs__tab" aria-current={mark('activity')} aria-label={unread > 0 ? t('misc.bell.unreadAria') : undefined}>
        <span className="phone-tabs__icon"><IcoBell size={22} /></span>
        <span>{t('shell.nav.activity')}</span>
        {unread > 0 ? <span className="phone-tabs__dot" aria-hidden="true" /> : null}
      </Link>
      <Link to="/more" className="phone-tabs__tab" aria-current={mark('more')}>
        <span className="phone-tabs__icon"><IcoMore size={22} /></span>
        <span>{t('shell.phone.more')}</span>
      </Link>
    </nav>
  );
}
