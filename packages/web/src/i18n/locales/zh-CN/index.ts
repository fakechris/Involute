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
import { graph } from './graph';
import { projects } from './projects';

/** Simplified Chinese. Typed key for key against the English catalog: a missing message does not compile. */
export const zhCN = {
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
  ...projects,
  ...graph,
};
