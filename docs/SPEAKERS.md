# Network speakers

The hub can play on WiiM and other UPnP/DLNA speakers (media renderers) on your network. Each speaker it finds shows up as a player, named with its brand or protocol in brackets, e.g. "Living Room (WiiM)". Hand playback to it, control it and browse the library from the apps or the web page as with any other player.

A speaker cannot sign in to your music server, so for speakers the hub does: it keeps the speaker's queue, feeds it one track at a time (and the next one, for gapless playback where the speaker supports it), scrobbles what played, and saves the shared play queue so playback can move back to an app.

To switch it on, open the web page's **Settings → Network speakers**, enter your music server address, user name and password, and save. Use the same account as in Psysonic: playback only moves between devices on the same server and account. The hub checks the login before it saves it, keeps it in `speakers.json` in its data volume (readable by the hub only), and never shows the password again.

Speakers fetch the music from the hub, through links that only work for the current queue, so your music server login never reaches them and they only need to reach the hub.

## Finding speakers from Docker

Speakers are found by a multicast search (SSDP), which does not cross Docker's default bridge network. Either:

- run the hub on the host network, so it finds speakers by itself and they can reach it:

  ```yaml
  services:
    psysonic-hub:
      network_mode: host
      # remove the "ports:" section
  ```

- or keep the bridge network and, under **Advanced**, enter each speaker's IP address (or the link to its device description) and the hub's address as the speakers reach it, e.g. `http://192.168.1.5:5533`.

| Variable | What it does |
|---|---|
| `HUB_SPEAKER_DISCOVERY` | `off` to only use the speaker addresses entered in Settings (no multicast search). |
| `HUB_SPEAKER_SEARCH_MS` | How often to look for speakers. Default `30000`. |
