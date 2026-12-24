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

/**
 * The English catalog. It is the shape every other language follows: a
 * translation is typed against these keys, so a missing one does not compile.
 */
export const en = {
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
