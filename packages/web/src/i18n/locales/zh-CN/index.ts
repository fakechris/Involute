import { auth } from './auth';
import { common } from './common';
import { labels } from './labels';
import { settings } from './settings';
import { shell } from './shell';
import { shortcuts } from './shortcuts';

/** Simplified Chinese. Typed key for key against the English catalog: a missing message does not compile. */
export const zhCN = {
  ...common,
  ...labels,
  ...shell,
  ...auth,
  ...shortcuts,
  ...settings,
};
