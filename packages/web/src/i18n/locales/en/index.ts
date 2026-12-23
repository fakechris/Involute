import { auth } from './auth';
import { common } from './common';
import { labels } from './labels';
import { settings } from './settings';
import { shell } from './shell';
import { shortcuts } from './shortcuts';

/**
 * The English catalog. It is the shape every other language follows: a
 * translation is typed against these keys, so a missing one does not compile.
 */
export const en = {
  ...common,
  ...labels,
  ...shell,
  ...auth,
  ...shortcuts,
  ...settings,
};
