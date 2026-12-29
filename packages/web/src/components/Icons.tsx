import { priorityLabel } from '../i18n';
import type { CSSProperties } from 'react';

interface IconProps {
  size?: number;
  className?: string;
  style?: CSSProperties;
}

export function IcoSearch({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><circle cx="6" cy="6" r="4" stroke="currentColor" strokeWidth="1.3"/><path d="m9 9 3 3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/></svg>);
}

export function IcoBell({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><path d="M3.5 6a3.5 3.5 0 0 1 7 0c0 2.4.8 3.6 1.5 4.2H2c.7-.6 1.5-1.8 1.5-4.2Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/><path d="M5.7 11.8a1.4 1.4 0 0 0 2.6 0" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/></svg>);
}

export function IcoPlus({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><path d="M7 3v8M3 7h8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/></svg>);
}

export function IcoBug({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><ellipse cx="7" cy="8" rx="3.4" ry="3.6" stroke="currentColor" strokeWidth="1.2"/><path d="M7 4.4V2.6M4.8 3.4l.9 1.3M9.2 3.4l-.9 1.3M3.6 7H1.8M3.9 9.7l-1.5 1M12.2 7h-1.8M11.6 10.7l-1.5-1" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round"/></svg>);
}

export function IcoInbox({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><path d="M2 8v3a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V8m-10 0 1.5-4h7L12 8m-10 0h3l1 1.5h2L9 8h3" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round"/></svg>);
}

export function IcoIssues({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><circle cx="7" cy="7" r="4.5" stroke="currentColor" strokeWidth="1.2"/><circle cx="7" cy="7" r="1.5" fill="currentColor"/></svg>);
}

export function IcoViews({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><rect x="2" y="3" width="10" height="2" rx="0.5" fill="currentColor"/><rect x="2" y="6.5" width="10" height="1.3" rx="0.5" fill="currentColor" opacity="0.7"/><rect x="2" y="9.3" width="10" height="1.3" rx="0.5" fill="currentColor" opacity="0.4"/></svg>);
}

export function IcoProject({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><circle cx="7" cy="7" r="5" stroke="currentColor" strokeWidth="1.2"/><path d="M7 2a5 5 0 0 1 0 10V2Z" fill="currentColor"/></svg>);
}

export function IcoTeam({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><circle cx="5" cy="6" r="2" stroke="currentColor" strokeWidth="1.2"/><circle cx="10" cy="6" r="2" stroke="currentColor" strokeWidth="1.2"/><path d="M2 12c0-1.7 1.3-3 3-3s3 1.3 3 3M8 12c0-1.7 1.3-3 3-3s3 1.3 3 3" stroke="currentColor" strokeWidth="1.2" fill="none"/></svg>);
}

export function IcoSettings({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><circle cx="7" cy="7" r="2" stroke="currentColor" strokeWidth="1.2"/><path d="M7 1v2M7 11v2M1 7h2M11 7h2M3 3l1.4 1.4M9.6 9.6 11 11M3 11l1.4-1.4M9.6 4.4 11 3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/></svg>);
}

export function IcoChevL({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><path d="m8 3-4 4 4 4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/></svg>);
}

export function IcoChevR({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><path d="m6 3 4 4-4 4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/></svg>);
}

export function IcoChevD({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><path d="m3 6 4 4 4-4" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/></svg>);
}

export function IcoFilter({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><path d="M2 3h10l-4 5v4l-2-1V8L2 3Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/></svg>);
}

export function IcoSort({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><path d="M4 2v10m0 0-2-2m2 2 2-2M10 12V2m0 0-2 2m2-2 2 2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/></svg>);
}

export function IcoList({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><path d="M2 4h10M2 7h10M2 10h10" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/></svg>);
}

export function IcoBoard({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><rect x="2" y="2" width="3" height="10" rx="0.5" stroke="currentColor" strokeWidth="1.2"/><rect x="6" y="2" width="3" height="7" rx="0.5" stroke="currentColor" strokeWidth="1.2"/><rect x="10" y="2" width="2.5" height="5" rx="0.5" stroke="currentColor" strokeWidth="1.2"/></svg>);
}

export function IcoMore({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="currentColor" {...rest}><circle cx="3" cy="7" r="1.2"/><circle cx="7" cy="7" r="1.2"/><circle cx="11" cy="7" r="1.2"/></svg>);
}

export function IcoClose({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><path d="m3 3 8 8M11 3l-8 8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round"/></svg>);
}

export function IcoCheck({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><path d="m3 7 3 3 5-6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/></svg>);
}

/** A decision: the check in a circle (Needs you, in the phone's tabs). */
export function IcoDecide({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><circle cx="7" cy="7" r="5" stroke="currentColor" strokeWidth="1.2"/><path d="m4.8 7.2 1.6 1.6 2.9-3.2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/></svg>);
}

export function IcoArrowUp({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><path d="M7 11V3m0 0-3 3m3-3 3 3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/></svg>);
}

export function IcoArrowDn({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><path d="M7 3v8m0 0 3-3m-3 3-3-3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round"/></svg>);
}

export function IcoCycle({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><path d="M2 7a5 5 0 0 1 9-3m1 3a5 5 0 0 1-9 3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/><path d="M11 2v2h-2m-6 8v-2h2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/></svg>);
}

export function IcoHistory({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><path d="M2.5 3.4v2.3h2.3" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/><path d="M2.9 5.7a4.4 4.4 0 1 1-.4 2.5" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/><path d="M7 4.6V7l1.7 1.1" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/></svg>);
}

export function IcoGraph({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><circle cx="3.5" cy="3.5" r="1.7" stroke="currentColor" strokeWidth="1.2"/><circle cx="10.5" cy="4" r="1.7" stroke="currentColor" strokeWidth="1.2"/><circle cx="7" cy="10.5" r="1.7" stroke="currentColor" strokeWidth="1.2"/><path d="M5 4.2 9 4.5M4.2 5.1 6.2 9.1M9.4 5.4 8 9" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/></svg>);
}

export function IcoLink({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><path d="M6 8a2 2 0 0 0 3 0l2.5-2.5a2 2 0 0 0-3-3L7 4M8 6a2 2 0 0 0-3 0L2.5 8.5a2 2 0 0 0 3 3L7 10" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/></svg>);
}

export function IcoClip({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><path d="M11.5 6.6 7.1 11a3 3 0 0 1-4.2-4.2l4.6-4.6a2 2 0 0 1 2.8 2.8L5.8 9.5a1 1 0 0 1-1.4-1.4l4.1-4.1" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/></svg>);
}

export function IcoCopy({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><rect x="2" y="4" width="7" height="8" rx="1" stroke="currentColor" strokeWidth="1.2"/><path d="M5 4V3a1 1 0 0 1 1-1h5a1 1 0 0 1 1 1v6a1 1 0 0 1-1 1h-1" stroke="currentColor" strokeWidth="1.2"/></svg>);
}

export function IcoLabel({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><path d="M7.5 2H11a1 1 0 0 1 1 1v3.5a1 1 0 0 1-.3.7l-5 5a1 1 0 0 1-1.4 0l-3.5-3.5a1 1 0 0 1 0-1.4l5-5a1 1 0 0 1 .7-.3Z" stroke="currentColor" strokeWidth="1.2"/><circle cx="9.2" cy="4.8" r="0.7" fill="currentColor"/></svg>);
}

export function IcoGoogle({ size = 14 }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14"><path d="M13.7 7.2c0-.5 0-.9-.1-1.3H7v2.5h3.8a3.2 3.2 0 0 1-1.4 2.1v1.7h2.3c1.3-1.2 2-3 2-5Z" fill="#4285F4"/><path d="M7 14c1.9 0 3.5-.6 4.7-1.7l-2.3-1.7c-.6.4-1.4.7-2.4.7-1.8 0-3.4-1.2-4-2.9H.6v1.8A7 7 0 0 0 7 14Z" fill="#34A853"/><path d="M3 8.4a4.2 4.2 0 0 1 0-2.7V3.9H.6a7 7 0 0 0 0 6.2L3 8.4Z" fill="#FBBC04"/><path d="M7 2.8c1 0 1.9.3 2.6 1l2-2A7 7 0 0 0 .6 3.9L3 5.7c.6-1.7 2.2-2.9 4-2.9Z" fill="#EA4335"/></svg>);
}

export function IcoSun({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><circle cx="7" cy="7" r="2.5" stroke="currentColor" strokeWidth="1.2"/><path d="M7 1.5v1.5M7 11v1.5M1.5 7H3M11 7h1.5M3.2 3.2l1 1M9.8 9.8l1 1M10.8 3.2l-1 1M4.2 9.8l-1 1" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/></svg>);
}

export function IcoMoon({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}><path d="M12 8.5A5.5 5.5 0 0 1 5.5 2a4.5 4.5 0 1 0 6.5 6.5Z" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round"/></svg>);
}

export function IcoPrio({ level, size = 14 }: { level: number; size?: number }) {
  if (level === 0) {
    return (
      <svg width={size} height={size} viewBox="0 0 14 14" fill="none" aria-label={priorityLabel(0)}>
        <rect x="2" y="6.5" width="2.2" height="1" rx="0.3" fill="currentColor" opacity="0.5" />
        <rect x="5.9" y="6.5" width="2.2" height="1" rx="0.3" fill="currentColor" opacity="0.5" />
        <rect x="9.8" y="6.5" width="2.2" height="1" rx="0.3" fill="currentColor" opacity="0.5" />
      </svg>
    );
  }
  if (level === 1) {
    return (
      <svg width={size} height={size} viewBox="0 0 14 14" fill="none" aria-label={priorityLabel(1)}>
        <rect x="2" y="2" width="10" height="10" rx="2" fill="currentColor" />
        <rect x="6.3" y="4" width="1.4" height="4.5" rx="0.5" fill="var(--bg)" />
        <rect x="6.3" y="9.2" width="1.4" height="1.4" rx="0.5" fill="var(--bg)" />
      </svg>
    );
  }
  const bars = level === 2 ? 3 : level === 3 ? 2 : 1;
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" fill="none" aria-label={priorityLabel(level)}>
      <rect x="2" y="8" width="2.2" height="4" rx="0.4" fill="currentColor" opacity={bars >= 1 ? 1 : 0.3} />
      <rect x="5.9" y="5" width="2.2" height="7" rx="0.4" fill="currentColor" opacity={bars >= 2 ? 1 : 0.3} />
      <rect x="9.8" y="2" width="2.2" height="10" rx="0.4" fill="currentColor" opacity={bars >= 3 ? 1 : 0.3} />
    </svg>
  );
}

export function IcoStatus({ type, color, size = 14 }: { type: string; color: string; size?: number }) {
  const r = 5.5;
  const cx = 7;
  const cy = 7;
  const circ = 2 * Math.PI * r;
  let dash = 0;
  if (type === 'started') dash = circ * 0.55;
  else if (type === 'completed' || type === 'canceled') dash = circ;

  const dashed = type === 'backlog';
  const filled = type === 'completed' || type === 'canceled';

  return (
    <svg width={size} height={size} viewBox="0 0 14 14" fill="none" aria-hidden="true">
      <circle cx={cx} cy={cy} r={r} stroke={color} strokeWidth="1.4"
        strokeDasharray={dashed ? '2 2' : undefined}
        opacity={filled ? 0 : 1} />
      {type === 'started' && (
        <circle cx={cx} cy={cy} r={r} stroke={color} strokeWidth="3"
          strokeDasharray={`${dash} ${circ}`} transform={`rotate(-90 ${cx} ${cy})`}
          fill="none" />
      )}
      {type === 'completed' && (
        <>
          <circle cx={cx} cy={cy} r={r} fill={color} />
          <path d="M4.5 7.2 L6.2 8.9 L9.5 5.5" stroke="var(--bg)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" fill="none" />
        </>
      )}
      {type === 'canceled' && (
        <>
          <circle cx={cx} cy={cy} r={r} fill={color} />
          <path d="M5 5 L9 9 M9 5 L5 9" stroke="var(--bg)" strokeWidth="1.5" strokeLinecap="round" fill="none" />
        </>
      )}
    </svg>
  );
}

export function IcoKeyboard({ size = 14, ...rest }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}>
      <rect x="1.5" y="3" width="11" height="8" rx="1.5" stroke="currentColor" strokeWidth="1.1"/>
      <path d="M3.5 5.5h1M6.5 5.5h1M9.5 5.5h1M4.5 8.5h5" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round"/>
    </svg>
  );
}

export function IcoHelp({ size = 14, ...rest }: IconProps) {
  return (
    <svg width={size} height={size} viewBox="0 0 14 14" fill="none" {...rest}>
      <circle cx="7" cy="7" r="5" stroke="currentColor" strokeWidth="1.2"/>
      <path d="M5.5 5.5a1.5 1.5 0 0 1 2.7-.9c.5.5.3 1.1-.2 1.5-.5.4-.5.9-.5 1.4M7 10h.01" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/>
    </svg>
  );
}

/** GitHub's mark, for links that open GitHub (INV-1703). */
export function IcoGitHub({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 16 16" fill="currentColor" aria-hidden="true" {...rest}><path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8Z"/></svg>);
}

/** A pull request (INV-1703). */
export function IcoPullRequest({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" aria-hidden="true" {...rest}><circle cx="3.5" cy="3" r="1.4" stroke="currentColor" strokeWidth="1.2"/><circle cx="3.5" cy="11" r="1.4" stroke="currentColor" strokeWidth="1.2"/><circle cx="10.5" cy="11" r="1.4" stroke="currentColor" strokeWidth="1.2"/><path d="M3.5 4.4v5.2M10.5 9.6V6a2 2 0 0 0-2-2H6.5m0 0L8 2.6M6.5 4 8 5.4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/></svg>);
}

/** A commit (INV-1703). */
export function IcoCommit({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" aria-hidden="true" {...rest}><circle cx="7" cy="7" r="2.3" stroke="currentColor" strokeWidth="1.2"/><path d="M1 7h3.7M9.3 7H13" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round"/></svg>);
}

/** An agent run on a piece of work (INV-2813). */
export function IcoRun({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" aria-hidden="true" {...rest}><circle cx="7" cy="7" r="5.5" stroke="currentColor" strokeWidth="1.2"/><path d="M5.8 4.9v4.2L9.2 7z" fill="currentColor"/></svg>);
}

/** Opens outside Involute, in a new tab (INV-1703). */
export function IcoExternal({ size = 14, ...rest }: IconProps) {
  return (<svg width={size} height={size} viewBox="0 0 14 14" fill="none" aria-hidden="true" {...rest}><path d="M8 2.5h3.5V6M11.5 2.5 6.5 7.5M10 8.5v2a1 1 0 0 1-1 1H3.5a1 1 0 0 1-1-1V5a1 1 0 0 1 1-1h2" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round"/></svg>);
}
