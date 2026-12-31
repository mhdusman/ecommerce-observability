#!/bin/bash
set -euo pipefail
for svc in product order payment inventory; do
  case "$svc" in
    product) db=products_db; user=product_user; pass="${PRODUCT_DB_PASSWORD:?PRODUCT_DB_PASSWORD is required}" ;;
    order) db=orders_db; user=order_user; pass="${ORDER_DB_PASSWORD:?ORDER_DB_PASSWORD is required}" ;;
    payment) db=payments_db; user=payment_user; pass="${PAYMENT_DB_PASSWORD:?PAYMENT_DB_PASSWORD is required}" ;;
    inventory) db=inventory_db; user=inventory_user; pass="${INVENTORY_DB_PASSWORD:?INVENTORY_DB_PASSWORD is required}" ;;
  esac
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" --set=db="$db" --set=user="$user" --set=password="$pass" <<'EOSQL'
    SELECT format('CREATE USER %I WITH PASSWORD %L', :'user', :'password') \gexec
    SELECT format('CREATE DATABASE %I OWNER %I', :'db', :'user') \gexec
EOSQL
done
