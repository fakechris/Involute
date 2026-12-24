import { activity } from './activity';
import { actor } from './actor';
import { admin } from './admin';
import { attention } from './attention';
import { auth } from './auth';
import { board } from './board';
import { bugs } from './bugs';
import { candidates } from './candidates';
import { close } from './close';
import { common } from './common';
import { delivery } from './delivery';
import { graph } from './graph';
import { issue } from './issue';
import { labels } from './labels';
import { misc } from './misc';
import { ops } from './ops';
import { placement } from './placement';
import { projects } from './projects';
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
  ...common,
  ...labels,
  ...actor,
  ...activity,
  ...attention,
  ...candidates,
  ...review,
  ...admin,
  ...board,
  ...bugs,
  ...close,
  ...delivery,
  ...graph,
  ...issue,
  ...misc,
  ...ops,
  ...placement,
  ...projects,
  ...sla,
  ...shell,
  ...auth,
  ...shortcuts,
  ...settings,
};
