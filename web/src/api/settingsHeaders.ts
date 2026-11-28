import { STORAGE } from '../constants.ts';
import { useHubStore } from '../store/useHubStore.ts';
import { storage } from '../utils/storage.ts';

/**
 * Headers for the hub's settings routes. The page proves it is signed in with its login session
 * cookie, or in token mode with the token it signed in with.
 */
export function settingsHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (useHubStore.getState().mode === 'token') headers.authorization = 'Bearer ' + storage.get(STORAGE.token);
  return headers;
}
