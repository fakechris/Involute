import { stateLabel, useT } from '../i18n';

export type StatusKind = 'backlog' | 'unstarted' | 'started' | 'review' | 'completed' | 'canceled';

export function getStatusKind(stateName: string): StatusKind {
  const normalized = stateName.toLowerCase();

  if (normalized.includes('backlog')) {
    return 'backlog';
  }
  if (normalized.includes('cancel')) {
    return 'canceled';
  }
  if (normalized.includes('done') || normalized.includes('complete') || normalized.includes('closed')) {
    return 'completed';
  }
  if (normalized.includes('review')) {
    return 'review';
  }
  if (normalized.includes('progress') || normalized.includes('start') || normalized.includes('doing')) {
    return 'started';
  }

  return 'unstarted';
}

/** Workflow state type (BACKLOG, UNSTARTED, STARTED, REVIEW, COMPLETED, CANCELED) to its status kind. */
export function statusKindForStateType(stateType: string): StatusKind {
  switch (stateType.toUpperCase()) {
    case 'BACKLOG':
      return 'backlog';
    case 'STARTED':
      return 'started';
    case 'REVIEW':
      return 'review';
    case 'COMPLETED':
      return 'completed';
    case 'CANCELED':
      return 'canceled';
    default:
      return 'unstarted';
  }
}

/**
 * The one place status colours are defined (docs/design-system.md §3 rule 9).
 * The graph, My Issues, Cycles and Projects read their status hues from here.
 */
export function getStatusColorVar(kind: StatusKind): string {
  switch (kind) {
    case 'backlog':
      return '#6b7280';
    case 'unstarted':
      return '#64748b';
    case 'started':
      return '#f59e0b';
    case 'review':
      return '#7c88ff';
    case 'completed':
      return '#10b981';
    case 'canceled':
      return '#ef4444';
    default:
      return '#6b7280';
  }
}

interface StatusIconProps {
  stateName: string;
  /** When known, the state type decides the glyph; otherwise the name is guessed from. */
  stateType?: string | undefined;
  size?: number;
}

export function StatusIcon({ stateName, stateType, size = 14 }: StatusIconProps) {
  const t = useT();
  const kind = stateType ? statusKindForStateType(stateType) : getStatusKind(stateName);
  const color = getStatusColorVar(kind);
  const radius = 5.5;
  const center = 7;
  const circumference = 2 * Math.PI * radius;
  const partialDash = kind === 'review' ? circumference * 0.8 : circumference * 0.5;

  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 14 14"
      fill="none"
      role="img"
      aria-label={t('misc.status.label', { name: stateLabel({ name: stateName, type: stateType }) })}
      style={{ flexShrink: 0 }}
    >
      {kind === 'backlog' ? (
        <circle
          cx={center}
          cy={center}
          r={radius}
          stroke={color}
          strokeWidth="1.4"
          strokeDasharray="2 2"
        />
      ) : null}

      {kind === 'unstarted' ? (
        <circle cx={center} cy={center} r={radius} stroke={color} strokeWidth="1.4" />
      ) : null}

      {kind === 'started' || kind === 'review' ? (
        <>
          <circle cx={center} cy={center} r={radius} stroke={color} strokeWidth="1.4" opacity="0.4" />
          <circle
            cx={center}
            cy={center}
            r={radius}
            stroke={color}
            strokeWidth="2.6"
            strokeDasharray={`${partialDash} ${circumference}`}
            transform={`rotate(-90 ${center} ${center})`}
            strokeLinecap="butt"
          />
        </>
      ) : null}

      {kind === 'completed' ? (
        <>
          <circle cx={center} cy={center} r={radius} fill={color} />
          <path
            d="M4.5 7.2 L6.2 8.9 L9.5 5.5"
            stroke="var(--bg)"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
            fill="none"
          />
        </>
      ) : null}

      {kind === 'canceled' ? (
        <>
          <circle cx={center} cy={center} r={radius} fill={color} />
          <path
            d="M5 5 L9 9 M9 5 L5 9"
            stroke="var(--bg)"
            strokeWidth="1.5"
            strokeLinecap="round"
            fill="none"
          />
        </>
      ) : null}
    </svg>
  );
}
