#!/usr/bin/env sh
set -eu
if [ -f .env ]; then set -a; . ./.env; set +a; fi
: "${POSTGRES_USER:=postgres}"
: "${BACKUP_DIR:=./backups}"
mkdir -p "$BACKUP_DIR"
stamp=$(date -u +%Y%m%dT%H%M%SZ)
for db in products_db orders_db payments_db inventory_db; do
  docker compose exec -T postgres pg_dump -U "$POSTGRES_USER" -Fc "$db" > "$BACKUP_DIR/${db}-${stamp}.dump"
done
find "$BACKUP_DIR" -type f -name '*.dump' -mtime +14 -delete
printf 'Backups written to %s. Copy/encrypt off-host and test restores regularly.\n' "$BACKUP_DIR"
