#!/usr/bin/env bash
set -euo pipefail

# Use a private dev server, a fresh audit volume and a loopback-only UI.
project="vc-activity-$(openssl rand -hex 8)"
vault_image="${VAULT_TEST_IMAGE:-hashicorp/vault:2.2.3@sha256:df86384e9c87a4b5fdabfd7440a2f00ca5689cbc78742278d53900dec781bf0f}"
export VAULT_DEV_ROOT_TOKEN_ID="demo-$(openssl rand -hex 24)"
export VAULT_TOKEN="$VAULT_DEV_ROOT_TOKEN_ID"
export VAULT_UPSTREAM="http://$project-vault:8200"
export VAULT_CONSOLE_IMAGE="${CONTAINER_TEST_IMAGE:-vault-console:$project}"
export VAULT_DOCKER_NETWORK="$project" VAULT_CONSOLE_BIND=127.0.0.1 VAULT_CONSOLE_PORT=0
export VAULT_AUDIT_DIR=/unused VAULT_AUDIT_FILE=audit.log VAULT_CACERT="" VAULT_AUDIT_READER_USER=100:1000
export AUDIT_READER_MAX_SCAN_MB=8
compose_activity() {
  docker compose -p "$project" --env-file /dev/null -f compose.yml -f compose.audit.yml -f - "$@" <<YAML
services:
  vault-console-audit:
    volumes:
      - "$project:/vault/audit:ro"
volumes:
  $project:
    external: true
YAML
}
cleanup_activity() {
  compose_activity down >/dev/null 2>&1 || true
  docker rm -f "$project-vault" >/dev/null 2>&1 || true
  docker network rm "$project" >/dev/null 2>&1 || true
  docker volume rm "$project" >/dev/null 2>&1 || true
  if [[ -z "${CONTAINER_TEST_IMAGE:-}" ]]; then
    docker image rm "$VAULT_CONSOLE_IMAGE" >/dev/null 2>&1 || true
  fi
}
trap cleanup_activity EXIT
if [[ -z "${CONTAINER_TEST_IMAGE:-}" ]]; then
  docker build -t "$VAULT_CONSOLE_IMAGE" .
fi
docker network create "$project" >/dev/null
docker volume create "$project" >/dev/null
docker run --rm -d --network "$project" --name "$project-vault" --cap-add IPC_LOCK \
  -v "$project:/vault/logs" -e VAULT_DEV_ROOT_TOKEN_ID -e VAULT_DEV_LISTEN_ADDRESS=0.0.0.0:8200 \
  "$vault_image" server -dev >/dev/null
fixture_vault() {
  docker exec -i -e VAULT_TOKEN -e VAULT_ADDR=http://127.0.0.1:8200 "$project-vault" vault "$@"
}
for _attempt in $(seq 1 80); do
  if fixture_vault status </dev/null >/dev/null 2>&1; then break; fi
  sleep .25
done
fixture_vault audit enable file file_path=/vault/logs/audit.log >/dev/null
fixture_vault secrets enable -path=applications kv-v2 >/dev/null
for policy in read daily purge config; do
  fixture_vault policy write "vc-$policy" - < "deploy/vault-console-kv-$policy-policy.hcl.example" >/dev/null
done
printf 'path "sys/audit" { capabilities = ["read", "sudo"] }\n' | fixture_vault policy write vc-activity - >/dev/null
DAILY_TOKEN=$(fixture_vault token create -no-default-policy -policy=vc-daily -field=token -ttl=3m)
READ_TOKEN=$(fixture_vault token create -no-default-policy -policy=vc-read -field=token -ttl=3m)
ACTIVITY_TOKEN=$(fixture_vault token create -policy=vc-activity -field=token -ttl=3m)
export DAILY_TOKEN READ_TOKEN ACTIVITY_TOKEN
fixture_vault kv put applications/team/qa-test marker=only-synthetic-content >/dev/null
start_console() {
  VAULT_CONSOLE_IMAGE="$1" compose_activity up -d --no-build --wait --wait-timeout 60
  ORIGIN="http://$(compose_activity port vault-console 8080)"
  export ORIGIN
  node scripts/check-activity.mjs verify-kv
}
if [[ -n "${PREVIOUS_CONSOLE_IMAGE:-}" ]]; then
  start_console "$PREVIOUS_CONSOLE_IMAGE"
fi
start_console "$VAULT_CONSOLE_IMAGE"
docker exec "$project-vault" wget -q -O /dev/null -T 3 http://vault-console:8080/healthz
if docker exec "$project-vault" wget -q -O /dev/null -T 3 http://vault-console:8090/healthz; then
  echo "Reader is exposed on the shared network" >&2
  exit 1
fi
node scripts/check-activity.mjs
fixture_vault policy delete vc-activity >/dev/null
node scripts/check-activity.mjs revoked
if [[ -n "${PREVIOUS_CONSOLE_IMAGE:-}" ]]; then
  start_console "$PREVIOUS_CONSOLE_IMAGE"
fi
