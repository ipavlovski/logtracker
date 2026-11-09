#!/usr/bin/env bash
# One-time setup of the local install: main checked out at ~/apps/youtube-lib, run by the `youtube-lib` systemd
# user service, served by Caddy as http://youtube.localhost, started with Windows.
# Safe to re-run; every step skips itself when it's already done. The last steps use sudo.
set -euo pipefail

repo=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
local_dir="$HOME/apps/youtube-lib"

# main in its own worktree, built
if [ ! -d "$local_dir" ]; then
  mkdir -p "$(dirname "$local_dir")"
  git -C "$repo" worktree add "$local_dir" main
fi
(cd "$local_dir" && pnpm install --frozen-lockfile && pnpm build)

# the install and this checkout keep separate data/ (both git-ignored); the install starts from a copy of
# this one's (run `pnpm import:logcadence` here first to bring the catalog over) and is the real one from then on.
# The database is copied with SQLite's backup, which is consistent even while the dev server or the MCP server
# has it open.
if [ "$repo" != "$local_dir" ] && [ -f "$repo/data/app.db" ] && [ ! -e "$local_dir/data/app.db" ]; then
  (cd "$repo" && pnpm exec tsx scripts/db-backup.ts data/app.db "$local_dir/data/app.db")
  if [ -f "$repo/data/settings.json" ]; then cp "$repo/data/settings.json" "$local_dir/data/settings.json"; fi
  if [ -d "$repo/data/assets" ]; then cp -a "$repo/data/assets" "$local_dir/data/assets"; fi
fi

# the service
mkdir -p "$HOME/.config/systemd/user"
cp "$repo/ops/youtube-lib.service" "$HOME/.config/systemd/user/youtube-lib.service"
systemctl --user daemon-reload
systemctl --user enable youtube-lib
systemctl --user restart youtube-lib

# Windows: keep the distro running from login, so the services above come up with Windows.
# One shortcut serves every service in the distro; another project may have added it already.
startup=$(powershell.exe -NoProfile -Command '[Environment]::GetFolderPath("Startup")' | tr -d '\r')
startup_unix=$(wslpath "$startup")
if ls "$startup_unix"/*"(WSL).lnk" >/dev/null 2>&1; then
  echo "WSL startup shortcut already present: $(ls "$startup_unix"/*"(WSL).lnk" | xargs -n1 basename | head -1)"
else
  powershell.exe -NoProfile -Command "
    \$s = (New-Object -ComObject WScript.Shell).CreateShortcut('$startup\\youtube-lib (WSL).lnk')
    \$s.TargetPath = 'C:\\Windows\\System32\\conhost.exe'
    \$s.Arguments = '--headless C:\\Windows\\System32\\wsl.exe -d $WSL_DISTRO_NAME --exec sleep infinity'
    \$s.Save()"
fi

# root: Caddy site, Caddy at boot, and user services at boot without a login
sudo install -m 644 "$repo/ops/youtube-lib.caddy" /etc/caddy/conf.d/youtube-lib.caddy
sudo systemctl enable --now caddy
sudo systemctl reload caddy
sudo loginctl enable-linger "$USER"

cat <<MSG

✓ http://youtube.localhost

Point Claude Desktop's MCP entry at the install (then quit it from the tray and reopen):

  "youtube-lib": {
    "command": "wsl.exe",
    "args": ["-d", "$WSL_DISTRO_NAME", "--", "$local_dir/node_modules/.bin/tsx", "$local_dir/mcp/server.ts"],
    "env": { "YTLIB_WEB_URL": "http://youtube.localhost" }
  }
MSG
