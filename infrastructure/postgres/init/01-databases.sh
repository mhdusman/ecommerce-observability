#!/bin/bash
set -e
for svc in product order payment inventory; do
  case "$svc" in
    product) db=products_db; user=product_user; pass=product_password ;;
    order) db=orders_db; user=order_user; pass=order_password ;;
    payment) db=payments_db; user=payment_user; pass=payment_password ;;
    inventory) db=inventory_db; user=inventory_user; pass=inventory_password ;;
  esac
  psql -v ON_ERROR_STOP=1 --username "$POSTGRES_USER" <<-EOSQL
    CREATE USER ${user} WITH PASSWORD '${pass}';
    CREATE DATABASE ${db} OWNER ${user};
EOSQL
done
