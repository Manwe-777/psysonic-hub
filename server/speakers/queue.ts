// The queue of a speaker the hub plays on. It follows the Psysonic apps' rules, so a queue looks
// the same wherever it plays: shuffle reorders the tracks after the current one (and remembers the
// order it came from), and every edit from a remote is checked against the track ids it saw.
import type { QueueWindow, RepeatMode } from '../../shared/protocol.ts';
import type { Song } from './subsonic.ts';

export const QUEUE_BEFORE = 20;
export const QUEUE_WINDOW = 300;
export const QUEUE_MAX = 5000;

export type AddMode = 'end' | 'next' | 'at';
export interface Positions { i: number[]; id: string[] }

const isIndex = (v: unknown, length: number): v is number => Number.isInteger(v) && (v as number) >= 0 && (v as number) < length;

export class SpeakerQueue {
  songs: Song[] = [];
  index = -1;
  shuffle = false;
  repeat: RepeatMode = 'off';
  /** The order before shuffle was switched on (track ids), restored when it is switched off. */
  private original: string[] = [];
  private random: () => number;

  constructor(random: () => number = Math.random) {
    this.random = random;
  }

  get current(): Song | null {
    return this.songs[this.index] ?? null;
  }

  get ids(): string[] {
    return this.songs.map((s) => s.id);
  }

  /** Replaces the queue and lands on `currentId` (or `start`). */
  load(songs: Song[], currentId?: string, start = 0) {
    this.songs = songs.slice(0, QUEUE_MAX);
    const at = currentId ? this.songs.findIndex((s) => s.id === currentId) : -1;
    this.index = this.songs.length ? (at >= 0 ? at : Math.min(Math.max(0, start), this.songs.length - 1)) : -1;
    this.original = this.shuffle ? this.ids : [];
  }

  /**
   * The track after the current one. `auto` = the current track ended by itself, where repeat-one
   * plays it again; a skip always moves on. -1 at the end of the queue (without repeat-all).
   */
  nextIndex(auto: boolean): number {
    if (!this.songs.length) return -1;
    if (auto && this.repeat === 'one') return this.index;
    if (this.index + 1 < this.songs.length) return this.index + 1;
    return this.repeat === 'all' ? 0 : -1;
  }

  prevIndex(): number {
    if (!this.songs.length) return -1;
    if (this.index > 0) return this.index - 1;
    return this.repeat === 'all' ? this.songs.length - 1 : 0;
  }

  /** The position a remote asked for, or -1 when that position no longer holds the track it saw. */
  resolve(index: unknown, trackId: unknown): number {
    if (!isIndex(index, this.songs.length)) return -1;
    if (typeof trackId === 'string' && this.songs[index].id !== trackId) return -1;
    return index;
  }

  /** Moves the track at `from` to `to` (taken out, then put back); the current track keeps playing. */
  move(from: unknown, to: unknown, trackId: unknown): boolean {
    const src = this.resolve(from, trackId);
    if (src < 0 || !isIndex(to, this.songs.length) || src === to) return false;
    const playing = this.current;
    const [song] = this.songs.splice(src, 1);
    this.songs.splice(to, 0, song);
    this.follow(playing);
    return true;
  }

  /** Moves a block of positions so it lands before `gap` (counted in the queue as it is now). */
  moveBlock(indices: number[], gap: number): boolean {
    const set = new Set(indices);
    if (!set.size || gap < 0 || gap > this.songs.length || ![...set].every((i) => isIndex(i, this.songs.length))) return false;
    const playing = this.current;
    const moved = this.songs.filter((_, i) => set.has(i));
    const before = [...set].filter((i) => i < gap).length;
    const rest = this.songs.filter((_, i) => !set.has(i));
    rest.splice(gap - before, 0, ...moved);
    if (rest.every((s, i) => s === this.songs[i])) return false;
    this.songs = rest;
    this.follow(playing);
    return true;
  }

  /**
   * Removes the entries a remote meant: each position when it still holds the track the remote saw,
   * otherwise the first other entry with that track. The playing track is never removed.
   */
  remove(p: Positions): boolean {
    const used = new Set<number>();
    p.i.forEach((index, k) => {
      const id = p.id[k];
      let at = this.songs[index]?.id === id && !used.has(index) ? index : -1;
      if (at < 0) at = this.songs.findIndex((s, n) => s.id === id && !used.has(n));
      if (at >= 0 && at !== this.index) used.add(at);
    });
    if (!used.size) return false;
    const playing = this.current;
    this.songs = this.songs.filter((_, i) => !used.has(i));
    this.follow(playing);
    return true;
  }

  /** Adds tracks at the end, right after the current one, or at a position. */
  add(songs: Song[], mode: AddMode, at = 0) {
    const room = QUEUE_MAX - this.songs.length;
    const add = songs.slice(0, Math.max(0, room));
    if (!add.length) return false;
    const playing = this.current;
    const pos = mode === 'next' ? this.index + 1 : mode === 'at' ? Math.min(Math.max(0, at), this.songs.length) : this.songs.length;
    this.songs.splice(pos, 0, ...add);
    if (this.shuffle) this.original.push(...add.map((s) => s.id));
    if (this.index < 0) this.index = 0;
    else this.follow(playing);
    return true;
  }

  clear() {
    this.songs = [];
    this.index = -1;
    this.original = [];
  }

  /** Keeps only the playing track. */
  clearExceptCurrent() {
    const c = this.current;
    this.songs = c ? [c] : [];
    this.index = c ? 0 : -1;
    if (this.shuffle) this.original = this.ids;
  }

  /** Removes everything after the playing track. */
  pruneUpcoming() {
    this.songs = this.songs.slice(0, this.index + 1);
  }

  private shuffled<T>(items: T[]): T[] {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.random() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }

  /** One-shot shuffle of the whole queue; the playing track moves to the front and keeps playing. */
  shuffleAll() {
    const c = this.current;
    const rest = this.shuffled(this.songs.filter((_, i) => i !== this.index));
    this.songs = c ? [c, ...rest] : rest;
    this.index = this.songs.length ? 0 : -1;
  }

  /** One-shot shuffle of the tracks after the playing one. */
  shuffleUpcoming() {
    this.songs = [...this.songs.slice(0, this.index + 1), ...this.shuffled(this.songs.slice(this.index + 1))];
  }

  /** Shuffle mode: on reorders the upcoming tracks and remembers the order; off puts that order back. */
  setShuffle(on: boolean) {
    if (on === this.shuffle) return;
    this.shuffle = on;
    if (on) {
      this.original = this.ids;
      this.shuffleUpcoming();
      return;
    }
    const playing = this.current;
    const rank = new Map(this.original.map((id, i) => [id, i] as const));
    const known = this.songs.filter((s) => rank.has(s.id)).sort((a, b) => rank.get(a.id)! - rank.get(b.id)!);
    this.songs = [...known, ...this.songs.filter((s) => !rank.has(s.id))];
    this.original = [];
    this.follow(playing);
  }

  /** Keeps `index` on the same entry after a reorder (by identity, so duplicates are told apart). */
  private follow(playing: Song | null) {
    if (!playing) {
      this.index = this.songs.length ? Math.min(Math.max(0, this.index), this.songs.length - 1) : -1;
      return;
    }
    const at = this.songs.indexOf(playing);
    this.index = at >= 0 ? at : Math.min(this.index, this.songs.length - 1);
  }

  /** The part of the queue remotes see: a few tracks before the current one, and as many after as fit. */
  window(): QueueWindow {
    const total = this.songs.length;
    const current = total ? Math.min(Math.max(0, this.index), total - 1) : -1;
    const offset = Math.max(0, Math.min(current - QUEUE_BEFORE, total - QUEUE_WINDOW));
    return {
      index: current, offset, total,
      tracks: this.songs.slice(offset, offset + QUEUE_WINDOW).map(({ id, title, artist, album, albumId, artistId, coverArt, durationSec }) =>
        ({ id, title, artist, album, albumId, artistId, coverArt, durationSec })),
    };
  }
}
