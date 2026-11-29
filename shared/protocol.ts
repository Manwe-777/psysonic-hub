// Wire protocol shared by the hub server and the web remote (see docs/PROTOCOL.md).
// Only types: Node runs this file with type stripping, and the web app bundles it.

export const PROTOCOL = 1;

/** `speaker`: a network speaker (UPnP/DLNA, e.g. WiiM) the hub itself plays on. */
export type DeviceKind = 'desktop' | 'phone' | 'tv' | 'web' | 'speaker';
export type RepeatMode = 'off' | 'all' | 'one';

export interface Device {
  id: string;
  name: string;
  kind: DeviceKind;
  active: boolean;
  follower?: boolean;
  groupCapable?: boolean;
  castFrom?: string;
  /** Volume is set on the device itself (phones, TVs): the hub drops volume commands to it. */
  fixedVolume?: boolean;
  server: string[];
  /** The player's equalizer, when it has one it lets the hub control. */
  eq?: PlayerEq;
}

/** A player's 10-band equalizer (bands at 31, 62, 125, 250, 500 Hz, 1, 2, 4, 8 and 16 kHz). */
export interface PlayerEq {
  enabled: boolean;
  /** dB, -30 to 6, applied before the bands. */
  preGain: number;
  /** dB per band, -12 to 12. */
  gains: number[];
  /** The preset these values came from, or null once a band was moved. */
  preset: string | null;
}

/** What a player reports about its playback (the hub keeps only these fields). */
export interface PlayerState {
  trackId?: string;
  title?: string;
  artist?: string;
  album?: string;
  albumId?: string;
  artistId?: string;
  coverArt?: string;
  durationSec?: number;
  positionSec?: number;
  volume?: number;
  playing?: boolean;
  shuffle?: boolean;
  repeat?: RepeatMode;
}

/** The state as relayed by the hub: who reported it and when. */
export interface RelayedState extends PlayerState {
  from: string;
  ts: number;
}

export interface QueueTrack {
  id: string;
  title?: string;
  artist?: string;
  album?: string;
  albumId?: string;
  artistId?: string;
  coverArt?: string;
  durationSec?: number;
}

/** A window of a player's queue: `tracks` start at absolute position `offset`; `index` is the current track. */
export interface QueueWindow {
  index: number;
  offset: number;
  total: number;
  tracks: QueueTrack[];
}

export type AlbumSort =
  'newest' | 'recent' | 'frequent' | 'random' | 'alphabeticalByName' | 'alphabeticalByArtist' | 'starred';

export type BrowseRequest =
  | { kind: 'albums'; sort: AlbumSort; offset: number }
  | { kind: 'artists'; offset: number }
  | { kind: 'playlists' }
  | { kind: 'search'; query: string }
  | { kind: 'album' | 'artist' | 'playlist'; id: string };

export type BrowseKind = BrowseRequest['kind'];

/** An album, artist, song or playlist in a browse answer. */
export interface LibraryItem {
  id: string;
  name?: string;
  title?: string;
  artist?: string;
  artistId?: string;
  album?: string;
  albumId?: string;
  coverArt?: string;
  year?: number;
  durationSec?: number;
  songCount?: number;
  albumCount?: number;
  track?: number;
  disc?: number;
}

export interface BrowseResult {
  item?: LibraryItem;
  albums?: LibraryItem[];
  artists?: LibraryItem[];
  songs?: LibraryItem[];
  playlists?: LibraryItem[];
  more?: boolean;
}

export type PlayItemKind = 'album' | 'playlist' | 'song';
export type PlayItemMode = 'play' | 'next' | 'add';

export interface SyncCategory {
  id: string;
  label: string;
  desc: string;
  def: boolean;
}

export type SyncConfig = Record<string, boolean>;

/** A network speaker the hub found (shown in Settings). */
export interface SpeakerInfo {
  id: string;
  name: string;
  /** The brand or protocol shown in brackets, e.g. `WiiM` or `DLNA`. */
  label: string;
  model: string;
  address: string;
  playing: boolean;
  /** False once the speaker stopped answering (switched off, left the network). */
  online: boolean;
}

/** What answered at an address entered under Advanced. */
export type SpeakerHostState = 'looking' | 'found' | 'no_answer' | 'not_speaker';

/** How the hub's connections for speakers are doing, for the Settings page. Ages are in seconds. */
export interface SpeakerConnection {
  /** The music server login: checked when saved, every minute, and on "Check now". */
  server: {
    state: 'off' | 'checking' | 'ok' | 'error';
    /** Why it failed, like the save errors: `unauthorized`, `unreachable`, `not_subsonic`... */
    error?: string;
    /** The server's name and version, when it says (OpenSubsonic). */
    name?: string;
    version?: string;
    checkedAgo: number | null;
  };
  /** The search for speakers: on the local network (multicast) and at the addresses entered. */
  search: { multicast: boolean; everySec: number; lastAgo: number | null };
  hosts: { address: string; state: SpeakerHostState; speaker?: string }[];
}

/** `GET /settings/speakers`: the speaker settings (never the password) and the speakers found. */
export interface SpeakerStatus {
  enabled: boolean;
  url: string;
  user: string;
  hasPassword: boolean;
  appUrl: string;
  hubUrl: string;
  hosts: string[];
  error: string | null;
  /** Connected apps on another music server address or account: playback cannot move between them and the speakers. */
  otherAccount: string[];
  connection: SpeakerConnection;
  speakers: SpeakerInfo[];
}
export type SharedSettings = Record<string, Record<string, unknown>>;

// ---- messages from the hub ----
export interface WelcomeMessage {
  t: 'welcome';
  v: number;
  you: string;
  devices: Device[];
  state: RelayedState | null;
  settings: SharedSettings;
  syncConfig: SyncConfig;
  syncCatalog: SyncCategory[];
  serverCheck: boolean;
  queues: Record<string, QueueWindow>;
}

export type HubMessage =
  | WelcomeMessage
  | { t: 'devices'; devices: Device[] }
  | { t: 'state'; state: RelayedState }
  | { t: 'queue'; from: string; queue: QueueWindow }
  | { t: 'sync-config'; config: SyncConfig }
  | { t: 'settings'; category: string; value: Record<string, unknown> }
  | { t: 'command'; from: string; action: string; args: Record<string, unknown> | null }
  | { t: 'transfer-failed'; to: string; reason: string }
  | { t: 'browse-result'; rid: string; from?: string; result?: BrowseResult; error?: string }
  | { t: 'pong' };
