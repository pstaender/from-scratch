import { t } from '../i18n';
import { DEFAULT_BACKDROP, DEFAULT_COSTUMES, spriteCostume } from '../assets/library';
import { uid, type Costume, type Project, type Target } from './types';

export function newTarget(name: string, costumes: Costume[], extra: Partial<Target> = {}): Target {
  return {
    id: uid(),
    isStage: false,
    name,
    scripts: [],
    notes: [],
    variables: [],
    lists: [],
    procs: [],
    costumes,
    costume: 0,
    sounds: [],
    volume: 100,
    x: 0,
    y: 0,
    size: 100,
    direction: 90,
    visible: true,
    draggable: false,
    rotationStyle: 'all around',
    ...extra,
  };
}

export function newProject(name: string = t('Untitled')): Project {
  const now = Date.now();
  return {
    id: uid(),
    name,
    createdAt: now,
    updatedAt: now,
    monitors: [],
    extensions: [],
    targets: [
      newTarget('Stage', [spriteCostume(DEFAULT_BACKDROP)], {
        isStage: true,
        variables: [{ id: uid(), name: 'my variable', value: 0 }],
      }),
      newTarget('Sprite1', DEFAULT_COSTUMES.map(spriteCostume)),
    ],
  };
}
