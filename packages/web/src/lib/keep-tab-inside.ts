import type { KeyboardEvent } from 'react';

const TABBABLE = 'a[href], button, input:not([type="hidden"]), select, textarea, summary, [tabindex], [contenteditable="true"]';

/** For a layer that covers the page: Tab goes round inside `frame`, never to what lies under it. */
export function keepTabInside(event: KeyboardEvent, frame: HTMLElement) {
  if (event.key !== 'Tab' || event.defaultPrevented || !(event.target instanceof HTMLElement)) return;
  const target = event.target;
  const tabbable = Array.from(frame.querySelectorAll<HTMLElement>(TABBABLE)).filter((element) =>
    (element.tabIndex >= 0 || (element.isContentEditable && !element.hasAttribute('tabindex'))) &&
    !element.matches(':disabled') && !element.closest('[hidden], [inert]') &&
    (element.checkVisibility?.({ visibilityProperty: true }) ?? true));
  const first = tabbable[0];
  const last = tabbable[tabbable.length - 1];
  if (!tabbable.includes(target) || (event.shiftKey ? target === first : target === last)) {
    event.preventDefault();
    (event.shiftKey ? last : first)?.focus();
  }
}
