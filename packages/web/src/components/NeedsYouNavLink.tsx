import { NavLink } from 'react-router-dom';

import { IcoCheck } from './Icons';
import { useT } from '../i18n';
import { useNeedsYouCount } from './useShellCounts';

/**
 * The sidebar's one number (INV-1092/1093): how many decisions wait on the
 * signed-in person. Hidden at zero; always next to its label. Polls like the
 * bell, and the Needs you page refreshes the same cached field as it decides.
 */
export function NeedsYouNavLink({
  authenticated,
  className,
}: {
  authenticated: boolean;
  className: (state: { isActive: boolean }) => string;
}) {
  const t = useT();
  const total = useNeedsYouCount(authenticated);
  return (
    <NavLink to="/todo" className={className} title={t('shell.nav.goto', { name: t('shell.nav.needsYou'), keys: 'G T' })}>
      <span className="app-shell__nav-icon"><IcoCheck size={14} /></span>
      <span className="app-shell__link-label">{t('shell.nav.needsYou')}</span>
      {total > 0 ? (
        <span className="app-shell__badge" aria-label={t.plural('shell.nav.needsYou.waiting', total)}>{total}</span>
      ) : null}
      <kbd className="app-shell__link-kbd" aria-hidden="true">G T</kbd>
    </NavLink>
  );
}
