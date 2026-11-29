// Every constant the web remote uses.

export const STORAGE = {
  deviceId: 'deviceId',
  token: 'token',
  locale: 'locale',
  libTab: 'libTab',
  albumSort: 'albumSort',
  syncOpen: 'psysonic-hub:syncOpen',
  speakersOpen: 'psysonic-hub:speakersOpen',
  eqOpen: 'psysonic-hub:eqOpen',
} as const;

export const LANGUAGES = [
  ['en', 'English'],
  ['es', 'Español'],
  ['de', 'Deutsch'],
  ['nl', 'Nederlands'],
  ['bg', 'Български'],
  ['el', 'Ελληνικά'],
  ['fr', 'Français'],
  ['hu', 'Magyar'],
  ['it', 'Italiano'],
  ['ja', '日本語'],
  ['nb', 'Norsk bokmål'],
  ['pl', 'Polski'],
  ['ro', 'Română'],
  ['ru', 'Русский'],
  ['uk', 'Українська'],
  ['zh', '简体中文'],
] as const;

/** While the speaker settings are open, the list of speakers found refreshes this often. */
export const SPEAKER_POLL_MS = 5000;
/** How long a refused handoff stays shown under "Play on". */
export const TRANSFER_FAILED_MS = 6000;
/** Reconnect after 1, 2, 4, 8 s ... capped at 15 s. */
export const RECONNECT_MAX_MS = 15_000;
/** While a slider is dragged, at most one volume command per this many ms. */
export const VOLUME_THROTTLE_MS = 100;
/** The seek bar redraws this often while playing. */
export const PROGRESS_TICK_MS = 250;
/** A browse request the hub never answers is given up after this long. */
export const BROWSE_TIMEOUT_MS = 20_000;
/** The current cover is uploaded a moment after the track starts: retry this many times, this far apart. */
export const COVER_RETRIES = 4;
export const COVER_RETRY_MS = 1200;

/** The section under this line (px from the top of the window) is the one the letter index highlights. */
export const ACTIVE_LETTER_LINE = 120;
/** A jump to a letter loads at most this many further pages to reach it. */
export const MAX_JUMP_PAGES = 100;

export const ART_THUMB = 96;
export const ART_TILE = 300;

export const ALBUM_SORTS = ['newest', 'recent', 'frequent', 'random', 'alphabeticalByName', 'starred'] as const;
export const ALBUM_SORT_LABELS: Record<(typeof ALBUM_SORTS)[number], string> = {
  newest: 'library.sort.newest',
  recent: 'library.sort.recent',
  frequent: 'library.sort.frequent',
  random: 'library.sort.random',
  alphabeticalByName: 'library.sort.name',
  starred: 'library.sort.starred',
};
export const LIBRARY_TABS = ['albums', 'artists', 'playlists'] as const;

/** The equalizer's bands, as players report them (Psysonic's 10 bands). */
export const EQ_BANDS = ['31', '62', '125', '250', '500', '1k', '2k', '4k', '8k', '16k'] as const;
export const EQ_GAIN_MAX = 12;
export const EQ_PRE_GAIN_MIN = -30;
export const EQ_PRE_GAIN_MAX = 6;
export const EQ_STEP = 0.5;
/** While an equalizer slider is dragged, at most one command per this many ms. */
export const EQ_THROTTLE_MS = 100;
/** Psysonic's built-in presets. */
export const EQ_PRESETS: readonly { name: string; gains: readonly number[] }[] = [
  { name: 'Flat', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { name: 'Bass Boost', gains: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0] },
  { name: 'Treble Boost', gains: [0, 0, 0, 0, 0, 0, 2, 3, 4, 5] },
  { name: 'Rock', gains: [4, 3, 1, 0, -1, -1, 1, 3, 4, 4] },
  { name: 'Pop', gains: [-2, -1, 0, 2, 4, 4, 2, 0, -1, -2] },
  { name: 'Jazz', gains: [4, 3, 1, 2, -1, -1, 0, 1, 2, 3] },
  { name: 'Classical', gains: [5, 4, 3, 2, -2, -2, 0, 2, 3, 4] },
  { name: 'Electronic', gains: [5, 4, 1, 0, -2, 1, 1, 2, 4, 5] },
  { name: 'Vocal', gains: [-2, -2, 0, 3, 5, 5, 3, 1, -1, -2] },
  { name: 'Acoustic', gains: [3, 2, 2, 2, 0, 0, 1, 2, 2, 3] },
];
