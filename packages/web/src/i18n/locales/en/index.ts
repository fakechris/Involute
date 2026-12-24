import { actor } from './actor';
import { auth } from './auth';
import { board } from './board';
import { close } from './close';
import { common } from './common';
import { issue } from './issue';
import { labels } from './labels';
import { placement } from './placement';
import { settings } from './settings';
import { shell } from './shell';
import { shortcuts } from './shortcuts';
import { sla } from './sla';
import { ops } from './ops';
import { delivery } from './delivery';
import { bugs } from './bugs';

/**
 * The English catalog. It is the shape every other language follows: a
 * translation is typed against these keys, so a missing one does not compile.
 */
export const en = {
  ...common,
  ...labels,
  ...actor,
  ...board,
  ...close,
  ...issue,
  ...placement,
  ...sla,
  ...shell,
  ...auth,
  ...shortcuts,
  ...settings,
  ...ops,
  ...delivery,
  ...bugs,
};
