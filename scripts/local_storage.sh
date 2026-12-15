#!/usr/bin/env bash
# Keeps large, regenerable folders out of iCloud Drive.
#
# When the repo sits under ~/Desktop or ~/Documents (synced by iCloud's
# "Desktop & Documents Folders"), this replaces these paths with links:
#   .venv     -> ~/.local/share/review-powered-relevance-ranking/<clone>/venv
#   data      -> ~/.local/share/review-powered-relevance-ranking/<clone>/data
#   web/.next -> web/.next.nosync  (Next.js build output. iCloud skips *.nosync
#                names, and the folder stays inside the project root, which
#                Turbopack requires.)
#   web/models -> web/models.nosync  (the site's copy of the embedding model,
#                about 215 MB, from npm run fetch-model; inside web/ for the same
#                reason.)
# web/node_modules can't be linked: npm replaces a linked node_modules with a
# real folder on install.
# <clone> is the folder name plus a short hash of its path, so two clones never
# share a virtualenv. Anywhere else (CI, a clone in /tmp) it does nothing.
# It never deletes files.
set -euo pipefail

repo="$(cd "$(dirname "$0")/.." && pwd -P)"
case "$repo" in
  "$HOME/Desktop"/* | "$HOME/Documents"/*) ;;
  *) exit 0 ;;
esac

clone="$(basename "$repo")-$(printf '%s' "$repo" | shasum | cut -c1-8)"
store="${RPRR_LOCAL_STORE:-$HOME/.local/share/review-powered-relevance-ranking}/$clone"

# link <path relative to repo> <link target> <real folder to create>
link() {
  local path="$repo/$1" target="$2" real="$3"
  mkdir -p "$real"
  if [ -L "$path" ]; then
    return 0
  fi
  if [ -e "$path" ]; then
    echo "local_storage: $1 already exists as a real folder, so it would sync to iCloud." >&2
    echo "local_storage: move or delete it yourself, then run this again." >&2
    exit 1
  fi
  ln -s "$target" "$path"
  echo "local_storage: linked $1 -> $target"
}

link .venv "$store/venv" "$store/venv"
link data "$store/data" "$store/data"
if [ -d "$repo/web" ]; then
  link web/.next .next.nosync "$repo/web/.next.nosync"
  link web/models models.nosync "$repo/web/models.nosync"
fi
