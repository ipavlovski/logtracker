#!/usr/bin/env bash
# One-time setup of the web apps' local install: the `deploy` branch checked out at ~/apps/logtracker, ai-lib and
# youtube-lib run from it by their systemd user services, served by Caddy as http://ai.localhost and
# http://yt.localhost, started with Windows. Releases after that: `pnpm release:web` (scripts/release-web.ts).
# Safe to re-run; every step skips itself when it's already done. The last steps use sudo.
set -euo pipefail

repo=$(git -C "$(dirname "$0")" rev-parse --show-toplevel)
local_dir="$HOME/apps/logtracker"
apps=(ai-lib youtube-lib)

# deploy in its own worktree (it follows dev), with the web apps built
if [ ! -d "$local_dir" ]; then
  mkdir -p "$(dirname "$local_dir")"
  git -C "$repo" show-ref --verify --quiet refs/heads/deploy || git -C "$repo" branch deploy dev
  git -C "$repo" worktree add "$local_dir" deploy
fi
(cd "$local_dir" && pnpm install --frozen-lockfile --filter './apps/ai-lib...' --filter './apps/youtube-lib...')
for app in "${apps[@]}"; do (cd "$local_dir/apps/$app" && pnpm build); done

# The install and this checkout keep separate data/ (both git-ignored); the install starts from a copy of this
# one's and is the real one from then on. The database is copied with SQLite's backup, which is consistent even
# while a dev server or an MCP server has it open.
for app in "${apps[@]}"; do
  src="$repo/apps/$app/data" dest="$local_dir/apps/$app/data"
  if [ "$repo" != "$local_dir" ] && [ -f "$src/app.db" ] && [ ! -e "$dest/app.db" ]; then
    (cd "$repo" && pnpm exec tsx -e "
      const Database = (await import('better-sqlite3')).default
      const { mkdirSync } = await import('node:fs')
      mkdirSync('$dest', { recursive: true })
      const db = new Database('$src/app.db', { readonly: true })
      await db.backup('$dest/app.db'); db.close()")
    if [ -f "$src/settings.json" ]; then cp "$src/settings.json" "$dest/settings.json"; fi
    for dir in assets images; do if [ -d "$src/$dir" ]; then cp -a "$src/$dir" "$dest/$dir"; fi; done
  fi
done

# the services
mkdir -p "$HOME/.config/systemd/user"
for app in "${apps[@]}"; do cp "$repo/apps/$app/ops/$app.service" "$HOME/.config/systemd/user/$app.service"; done
systemctl --user daemon-reload
for app in "${apps[@]}"; do
  systemctl --user enable "$app"
  systemctl --user restart "$app"
done

# Windows: keep the distro running from login, so the services above come up with Windows.
# One shortcut serves every service in the distro; another project may have added it already.
startup=$(powershell.exe -NoProfile -Command '[Environment]::GetFolderPath("Startup")' | tr -d '\r')
startup_unix=$(wslpath "$startup")
if ls "$startup_unix"/*"(WSL).lnk" >/dev/null 2>&1; then
  echo "WSL startup shortcut already present: $(ls "$startup_unix"/*"(WSL).lnk" | xargs -n1 basename | head -1)"
else
  powershell.exe -NoProfile -Command "
    \$s = (New-Object -ComObject WScript.Shell).CreateShortcut('$startup\\logtracker web apps (WSL).lnk')
    \$s.TargetPath = 'C:\\Windows\\System32\\conhost.exe'
    \$s.Arguments = '--headless C:\\Windows\\System32\\wsl.exe -d $WSL_DISTRO_NAME --exec sleep infinity'
    \$s.Save()"
fi

# root: Caddy sites, Caddy at boot, and user services at boot without a login
for app in "${apps[@]}"; do sudo install -m 644 "$repo/apps/$app/ops/$app.caddy" "/etc/caddy/conf.d/$app.caddy"; done
sudo systemctl enable --now caddy
sudo systemctl reload caddy
sudo loginctl enable-linger "$USER"

cat <<MSG

✓ http://ai.localhost, http://yt.localhost

Point Claude Desktop's MCP entries at the install (then quit it from the tray and reopen):

  "ai-lib": {
    "command": "wsl.exe",
    "args": ["-d", "$WSL_DISTRO_NAME", "--", "$local_dir/apps/ai-lib/node_modules/.bin/tsx", "$local_dir/apps/ai-lib/mcp/server.ts"],
    "env": { "AILIB_WEB_URL": "http://ai.localhost" }
  },
  "youtube-lib": {
    "command": "wsl.exe",
    "args": ["-d", "$WSL_DISTRO_NAME", "--", "$local_dir/apps/youtube-lib/node_modules/.bin/tsx", "$local_dir/apps/youtube-lib/mcp/server.ts"],
    "env": { "YTLIB_WEB_URL": "http://yt.localhost" }
  }
MSG
