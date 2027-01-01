#!/usr/bin/env sh
set -eu
if [ -f .env ]; then set -a; . ./.env; set +a; fi
if [ "$#" -ne 2 ]; then echo "Usage: $0 database backup.dump" >&2; exit 2; fi
db="$1"; file="$2"
case "$db" in products_db|orders_db|payments_db|inventory_db) ;; *) echo 'Unknown database' >&2; exit 2;; esac
[ -f "$file" ] || { echo 'Backup file not found' >&2; exit 2; }
echo "WARNING: this replaces objects in $db. Stop application writers and verify the target first."
docker compose exec -T postgres pg_restore -U "${POSTGRES_USER:-postgres}" -d "$db" --clean --if-exists < "$file"
