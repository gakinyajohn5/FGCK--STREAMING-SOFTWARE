import { CameraSide, ViewLayout } from '../types';

export interface ServicePreset {
  id: string;
  name: string;
  streamLayout: ViewLayout;
  screenLayout: ViewLayout;
}

export interface ChurchProfile {
  churchName: string;
  shortName: string;
  location: string;
  languages: ('en' | 'sw')[];
  defaultBible: string;
  defaultStreamLabel: string;
  defaultSnoozeMs: number;
  cameraDefaults: {
    askBeforeDisplay: boolean;
    defaultShowOnStream: boolean;
    defaultShowOnScreen: boolean;
    defaultCameraSide: CameraSide;
  };
  presets: ServicePreset[];
}

export const CHURCH_PROFILE: ChurchProfile = {
  churchName: 'Full Gospel Churches of Kenya — Kiserian',
  shortName: 'FGCK Kiserian',
  location: 'Kiserian, Kajiado',
  languages: ['en', 'sw'],
  defaultBible: 'KJV',
  defaultStreamLabel: 'FGCK Kiserian Live',
  defaultSnoozeMs: 120_000,
  cameraDefaults: {
    askBeforeDisplay: true,
    defaultShowOnStream: false,
    defaultShowOnScreen: false,
    defaultCameraSide: 'left',
  },
  presets: [
    {
      id: 'praise',
      name: 'Praise & Worship',
      streamLayout: 'lower_third',
      screenLayout: 'full',
    },
    {
      id: 'sermon',
      name: 'Sermon & Scripture',
      streamLayout: 'split',
      screenLayout: 'full',
    },
    {
      id: 'announcements',
      name: 'Notices & Giving',
      streamLayout: 'full',
      screenLayout: 'full',
    },
    {
      id: 'choir',
      name: 'Choir / Special Item',
      streamLayout: 'lower_third',
      screenLayout: 'full',
    },
  ],
};
