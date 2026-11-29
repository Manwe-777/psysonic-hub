import type { ALBUM_SORTS, LIBRARY_TABS } from './constants.ts';

export type * from '../../shared/protocol.ts';

export type AuthMode = 'password' | 'token';
export type ConnectionStatus =
  | 'notConnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'lockedOut'
  | 'tooManyConnections'
  | 'signedOut'
  | 'wrongToken';
export type LibraryTab = (typeof LIBRARY_TABS)[number];
export type RemoteAlbumSort = (typeof ALBUM_SORTS)[number];
export type Page = 'remote' | 'settings';
/** A message for the page, translated where it is shown, so it follows a language change. */
export interface Notice {
  key: string;
  values?: Record<string, number | string>;
}
/** The web login, as the Settings page shows it (GET /settings/password). */
export interface PasswordInfo {
  mode: AuthMode;
  user: string;
  /** 'env' = HUB_PASSWORD, 'stored' = changed in the page, 'none' = no password (token mode). */
  source: 'env' | 'stored' | 'none';
  /** When it was changed in the page (ISO time). */
  changedAt: string | null;
  /** HUB_PASSWORD applies and looks guessable. */
  weak: boolean;
  /** False when the hub has no data dir to keep a password changed in the page. */
  canStore: boolean;
}
export interface TokenInfo {
  token: string;
  /** 'env' = set by HUB_TOKEN on the server (cannot be regenerated from the page). */
  source: 'env' | 'generated';
}
/** The speaker settings as edited on the page (addresses one per line). */
export interface SpeakerForm {
  enabled: boolean;
  url: string;
  user: string;
  password: string;
  appUrl: string;
  hubUrl: string;
  hosts: string;
}

/** The colour of a status dot: fine, worth a look, broken, or not known yet. */
export type StatusTone = 'ok' | 'warn' | 'error' | 'idle';

/** One line of the speaker status. Keys are translation keys, with their parameters. */
export interface StatusLine {
  tone: StatusTone;
  text: string;
  params?: Record<string, string | number>;
  /** Plain text shown after it, e.g. the server's name and version. */
  note?: string;
  detail?: string;
  detailParams?: Record<string, string | number>;
  /** Seconds since it was last checked; null when it never was. */
  ago: number | null;
  /** How to say the age, e.g. "Checked {{when}}". */
  agoKey?: string;
}

/** The result of "Test connection": the server signed in (and said what it is), or why not. */
export type SpeakerLoginTest = { ok: true; name?: string; version?: string } | { failed: string };
