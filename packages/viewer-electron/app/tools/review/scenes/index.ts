/** Every review area, in the order the sheet shows them. Add a scene to its area's module. */
import type { ReviewArea } from '@tools/review/types';
import { checklists } from './checklists';
import { codes } from './codes';
import { commandScenes } from './commands';
import { comparisons } from './comparisons';
import { everydayScenes } from './everyday';
import { moreFeatureScenes } from './more-features';
import { dialogScenes } from './dialogs';
import { exports } from './exports';
import { files } from './files';
import { mainWindow } from './main-window';
import { navigation } from './navigation';
import { kinds } from './kinds';
import { previews } from './previews';
import { settings } from './settings';
import { servers } from './servers';
import { otherDevices } from './other-devices';
import { toolScenes } from './tools';
import { help } from './help';
import { liveInput } from './live-input';
import { subtitles } from './subtitles';

import { runtimeScenes } from './wave4-runtimes';

import { wave4Explorer } from './wave4-explorer';

export const reviewAreas: readonly ReviewArea[] = [
  mainWindow,
  previews,
  comparisons,
  codes,
  exports,
  navigation,
  wave4Explorer,
  files,
  settings,
  servers,
  otherDevices,
  toolScenes,
  help,
  liveInput,
  subtitles,
  checklists,
  dialogScenes,
  runtimeScenes,
  commandScenes,
  everydayScenes,
  moreFeatureScenes,
  kinds,
];
