#!/usr/bin/env bash
set -euo pipefail

# Docker named volumes are initially owned by root. Repair the configured
# cache root before starting as the unprivileged user.
if [ "$(id -u)" -eq 0 ]; then
  cache_root="${CACHE_DIR:-/app/.cache}"

  prepare_private_cache_directory() {
    cache_path="$1"
    if [ -L "$cache_path" ]; then
      echo "Refusing symbolic-link cache directory: $cache_path" >&2
      exit 1
    fi
    if [ -e "$cache_path" ] && [ ! -d "$cache_path" ]; then
      echo "Refusing non-directory cache path: $cache_path" >&2
      exit 1
    fi
    mkdir -p -- "$cache_path"
    # Recheck after creation so ownership and mode changes never deliberately
    # follow a pre-existing cache symlink during privileged startup.
    if [ -L "$cache_path" ] || [ ! -d "$cache_path" ]; then
      echo "Cache path became unsafe during startup: $cache_path" >&2
      exit 1
    fi
    chown --no-dereference appuser:appuser "$cache_path"
    chmod 0700 "$cache_path"
  }

  prepare_private_cache_directory "$cache_root"
  exec runuser -u appuser -- bash "$0"
fi

cd /app/backend
echo 'Running database migrations...'
python /app/backend/scripts/run_migrations.py
echo 'Starting backend server with hot reload...'
exec uvicorn main:app --host 0.0.0.0 --port 8000 --reload
