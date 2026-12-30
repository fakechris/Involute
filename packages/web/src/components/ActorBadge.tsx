import type { UserSummary } from '../board/types';
import { formatCompactRelativeTime, Message, useT, type Translate } from '../i18n';

/**
 * Who said this, and what are they.
 *
 * "Mia" on its own is unreadable: you cannot tell whether it is a person or an
 * agent, which runtime it is, or whether it is still around. The data for all
 * three has always been on the actor row — it was simply never asked for or
 * shown (INV-573).
 */
export function ActorBadge({
  actor,
  onSelect,
}: {
  actor: UserSummary | null;
  /** Receives the handle, or the id for a legacy actor without one — both resolve on /agents/:handle. */
  onSelect?: (handleOrId: string) => void;
}) {
  const t = useT();
  if (!actor) {
    return <strong className="actor-badge__name">{t('actor.unknown')}</strong>;
  }

  const label = actor.name ?? actor.email ?? t('actor.unknown');
  const isAgent = actor.actorKind === 'AGENT';
  const isService = actor.actorKind === 'SERVICE';

  if (!isAgent && !isService) {
    return <strong className="actor-badge__name">{label}</strong>;
  }

  const handle = actor.handle ?? null;
  // An agent acts in someone's name: say whose, wherever the agent writes.
  // The owner is a responsibility, not a permission (INV-586).
  const owner = isAgent ? actor.owner?.name ?? actor.owner?.handle ?? null : null;
  const facts = (isService
    ? [actor.runtime]
    : [actor.runtime, presenceLabel(t, actor)]).filter(Boolean) as string[];

  return (
    <span className={`actor-badge actor-badge--${isService ? 'service' : 'agent'}`}>
      <span aria-hidden="true" className="actor-badge__glyph">
        {isService ? '◆' : '⬢'}
      </span>
      {onSelect ? (
        <button
          type="button"
          className="actor-badge__name actor-badge__name--link"
          onClick={() => onSelect(handle ?? actor.id)}
          title={actor.presenceDetail ?? undefined}
        >
          {label}
        </button>
      ) : (
        <strong className="actor-badge__name" title={actor.presenceDetail ?? undefined}>
          {label}
        </strong>
      )}
      {handle ? <span className="actor-badge__handle">@{handle}</span> : null}
      <span className="actor-badge__kind">{isService ? t('actor.kind.service') : t('actor.kind.agent')}</span>
      {owner ? <span className="actor-badge__fact"><Message id="actor.owner" values={{ owner }} /></span> : null}
      {facts.map((fact) => (
        <span key={fact} className="actor-badge__fact">
          {fact}
        </span>
      ))}
    </span>
  );
}

/**
 * Presence as an observation. `away` deliberately reads "last seen …" rather
 * than "offline": the server knows when the credential was last used, not
 * whether the process is up.
 */
export function presenceLabel(t: Translate, actor: UserSummary): string | null {
  switch (actor.presence) {
    case 'active':
      return t('actor.presence.activeNow');
    case 'idle':
      return t('actor.presence.activeRecently');
    case 'away':
      return actor.lastSeenAt
        ? t('actor.presence.lastSeen', { time: formatCompactRelativeTime(actor.lastSeenAt) })
        : t('actor.presence.notSeenRecently');
    case 'never-seen':
      return t('actor.presence.neverConnected');
    default:
      return null;
  }
}
