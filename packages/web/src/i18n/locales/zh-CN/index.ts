import { activity } from './activity';
import { actor } from './actor';
import { attention } from './attention';
import { auth } from './auth';
import { board } from './board';
import { candidates } from './candidates';
import { close } from './close';
import { common } from './common';
import { content } from './content';
import { delivery } from './delivery';
import { issue } from './issue';
import { labels } from './labels';
import { placement } from './placement';
import { review } from './review';
import { settings } from './settings';
import { shell } from './shell';
import { shortcuts } from './shortcuts';
import { sla } from './sla';

/** Simplified Chinese. Typed key for key against the English catalog: a missing message does not compile. */
export const zhCN = {
  ...activity,
  ...actor,
  ...attention,
  ...auth,
  ...board,
  ...candidates,
  ...close,
  ...common,
  ...content,
  ...delivery,
  ...issue,
  ...labels,
  ...placement,
  ...review,
  ...settings,
  ...shell,
  ...shortcuts,
  ...sla,
};
