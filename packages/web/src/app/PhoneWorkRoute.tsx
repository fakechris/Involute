import { useEffect, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';

import { readStoredTeamKey } from '../board/utils';
import { usePhoneScreen } from '../lib/phone-screen';
import { carryFiltersToWork, phoneWorkAddress } from './phone-work';

/** The Backlog and My Issues: pages of their own on a computer, and the Work page on a phone (INV-1385). */
export function PhoneWorkRoute({ children }: { children: ReactNode }) {
  const isPhone = usePhoneScreen();
  const { pathname, search, state } = useLocation();
  const navigate = useNavigate();
  const address = isPhone ? phoneWorkAddress(pathname, search, readStoredTeamKey()) : null;

  useEffect(() => {
    if (!address) return;
    carryFiltersToWork(pathname, readStoredTeamKey());
    navigate(address, { replace: true, state: state as unknown });
  }, [address, navigate, pathname, state]);

  return address ? null : children;
}
