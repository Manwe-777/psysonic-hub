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
