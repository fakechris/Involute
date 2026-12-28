import { useLocation, useNavigate } from 'react-router-dom';

import { openCreateIssueSurface } from '../app/shellStorage';
import { useT } from '../i18n';
import { childPlacement } from '../work/placement';

interface AddSubIssueButtonProps {
  issue: { id: string; identifier: string; title: string; kind?: string | null; repository?: string | null; workProject?: { identifier: string } | null };
}

/** Create issue, already placed under this item (INV-744). */
export function AddSubIssueButton({ issue }: AddSubIssueButtonProps) {
  const t = useT();
  const navigate = useNavigate();
  const location = useLocation();
  const placement = childPlacement(issue);
  if (!placement) return null;
  const isSubIssue = !issue.kind || issue.kind === 'ISSUE';
  const label = isSubIssue ? t('misc.subIssue.add') : t('misc.subIssue.addIssue');
  const ariaLabel = isSubIssue
    ? t('misc.subIssue.addTo', { identifier: issue.identifier })
    : t('misc.subIssue.addIssueTo', { identifier: issue.identifier });
  return (
    <button
      type="button"
      className="ui-action add-sub-issue"
      aria-label={ariaLabel}
      onClick={() => openCreateIssueSurface(navigate, location.pathname, placement)}
    >
      + {label}
    </button>
  );
}
