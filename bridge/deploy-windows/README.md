# Running the relay on Windows (Cloudflare Tunnel + pm2)

One script sets up `bridge/relay.mjs` behind a Cloudflare Tunnel and keeps it running with pm2.

## Install

1. Copy the relay to the server: `node bridge/deploy-windows/package.mjs <folder>` puts the relay
   files and these scripts into `<folder>`.
2. Make `relay-settings.bat` in that folder with your own values (see Settings below), for example:

   ```bat
   set "HOSTNAME=relay.example.com"
   set "BRIDGE_ORIGINS=https://game.example.com,http://localhost:*,http://127.0.0.1:*,https://localhost,app://game"
   set "BRIDGE_ALLOW_SERVERS=game.example.com:4534"
   ```

3. Double-click `SETUP.bat`. It finds or installs Node.js, pm2 and cloudflared (calling
   cloudflared by its full path, so it doesn't have to be on PATH), signs in to Cloudflare the
   first time (a browser opens: pick your domain), creates the tunnel and its DNS name, starts the
   relay and the tunnel under pm2, and adds a Startup-folder entry that restores them after a
   reboot.
4. Run it again after updating the relay files. The pm2 processes restart; everything else is
   already done.
5. To update later, run `UPDATE-RELAY.bat`: it puts in the files from an `update` folder next to
   it if there is one, otherwise the latest relay from this repository on GitHub, keeps your
   `relay-settings.bat`, and runs `SETUP.bat` to restart.

Players then use `?bridge=wss://relay.example.com` on the page, or set it under Settings > Relay.

## Settings

- `HOSTNAME`: the relay's public name (`wss://HOSTNAME/`). `TUNNEL` and `PORT` can stay as they are.
- `BRIDGE_ORIGINS`: the pages and apps allowed to connect: your site, local testing, the Android
  app (`https://localhost`) and the desktop app (`app://game`).
- `BRIDGE_ALLOW_SERVERS`: the only game servers the relay carries players to (`host:port`,
  comma-separated). Every player reaches a server from the relay's one address, so if a server
  bans that address, everyone on the relay is locked out of it. Keep this to servers you run.
- `BRIDGE_LOCAL_ALIASES=game.example.com:4534=127.0.0.1`: when the relay runs on the same machine
  as the game server, that exact name and port go to loopback instead of the public IP (which
  would need hairpin NAT). Other private and loopback addresses are still refused.
- `BRIDGE_CLIENT_IP_HEADER=CF-Connecting-IP`: behind cloudflared every connection comes from
  127.0.0.1, so the per-player limits use Cloudflare's header instead.
