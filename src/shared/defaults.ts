import type { Appearance, ExperimentalFeatures, NotificationPrefs } from './types';

export const DEFAULT_APPEARANCE: Appearance = {
  base: 'midnight',
  accent: 'lime',
  custom: '#4F8CFF',
  tiles: 'colour',
  followSystem: false,
};

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  enabled: true,
  emailTransactions: true,
  emailMode: 'all',
  scheduledPosted: true,
};

export const DEFAULT_EXPERIMENTAL_FEATURES: ExperimentalFeatures = {
  milesTracker: false,
};
