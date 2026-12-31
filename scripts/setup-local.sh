#!/usr/bin/env sh
set -eu
mkdir -p secrets
FRESH_ENV=0
if [ ! -f .env ]; then cp .env.example .env; FRESH_ENV=1; fi
set_env() {
  key="$1"; value="$2"
  if grep -q "^${key}=" .env; then
    current=$(sed -n "s/^${key}=//p" .env | tail -n 1)
    case "$current" in
      ''|replace-*) sed -i.bak "s|^${key}=.*|${key}=${value}|" .env; rm -f .env.bak ;;
    esac
  else
    printf '%s=%s\n' "$key" "$value" >> .env
  fi
}
random_hex() { openssl rand -hex 24; }
set_env POSTGRES_USER postgres
set_env POSTGRES_PASSWORD "$(random_hex)"
if [ "$FRESH_ENV" -eq 1 ]; then
  set_env PRODUCT_DB_PASSWORD "$(random_hex)"
  set_env ORDER_DB_PASSWORD "$(random_hex)"
  set_env PAYMENT_DB_PASSWORD "$(random_hex)"
  set_env INVENTORY_DB_PASSWORD "$(random_hex)"
else
  # Backward compatibility with the previous archive's already-initialized local Postgres volume.
  set_env PRODUCT_DB_PASSWORD product_password
  set_env ORDER_DB_PASSWORD order_password
  set_env PAYMENT_DB_PASSWORD payment_password
  set_env INVENTORY_DB_PASSWORD inventory_password
fi
set_env RABBITMQ_USER ecommerce_app
set_env RABBITMQ_PASSWORD "$(random_hex)"
set_env GRAFANA_ADMIN_USER admin
set_env GRAFANA_ADMIN_PASSWORD "$(random_hex)"
set_env PAYMENT_PROVIDER mock
set_env NODE_ENV development
set_env RATE_LIMIT_MAX 120
set_env PUBLIC_ORIGIN http://localhost
set_env IMAGE_TAG dev
if [ ! -s secrets/jwt_secret.txt ] || grep -q '^LOCAL_ONLY' secrets/jwt_secret.txt; then openssl rand -hex 32 > secrets/jwt_secret.txt; fi
[ -s secrets/stripe_secret_key.txt ] || printf 'unused-in-mock-mode\n' > secrets/stripe_secret_key.txt
chmod 600 secrets/*.txt .env
if [ "$FRESH_ENV" -eq 0 ]; then printf 'Existing .env detected: preserved current credentials and filled missing legacy DB role passwords for old local volumes. Verify before production.\n'; fi
printf 'Local setup complete. Keep .env and secrets/ private. Start with docker compose -f docker-compose.yml -f docker-compose.dev.yml up --build -d\n'
