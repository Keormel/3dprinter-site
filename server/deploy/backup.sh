#!/bin/sh
# Periodic PostgreSQL backups (custom format, compressed) with retention.
# Restore: pg_restore --clean --if-exists -d "$PGDATABASE" /backups/<file>.dump
set -eu
INTERVAL="${BACKUP_INTERVAL_SECONDS:-86400}"
RETENTION="${BACKUP_RETENTION_DAYS:-14}"
mkdir -p /backups

while true; do
  STAMP="$(date -u +%Y%m%d-%H%M%S)"
  FILE="/backups/printshop-${STAMP}.dump"
  if pg_dump -Fc -Z 6 -f "${FILE}.partial"; then
    mv "${FILE}.partial" "${FILE}"
    echo "$(date -u +%FT%TZ) backup ok: ${FILE} ($(du -h "${FILE}" | cut -f1))"
  else
    rm -f "${FILE}.partial"
    echo "$(date -u +%FT%TZ) backup FAILED" >&2
  fi
  find /backups -name 'printshop-*.dump' -mtime +"${RETENTION}" -delete
  sleep "${INTERVAL}"
done
