#!/usr/bin/env bash
# Semeia as bases padrão de uma empresa no Postgres LOCAL do Docker Compose (idempotente).
# Uso: scripts/bases/semear-bases.sh <empresa_id>
# Hoje: cargos padrão. Valores monetários nunca são presumidos (ficam NULL).
set -euo pipefail
EMPRESA_ID=${1:?informe o empresa_id}
[[ $EMPRESA_ID =~ ^[0-9a-f-]{36}$ ]] || { echo "empresa_id inválido" >&2; exit 2; }
AQUI=$(cd "$(dirname "$0")" && pwd); cd "$AQUI/../.."
psql_local() { docker compose exec -T postgres psql -U traco -d traco -v ON_ERROR_STOP=1 -q "$@"; }
[[ $(psql_local -At -c "SELECT count(*) FROM empresa WHERE id = '$EMPRESA_ID'") == 1 ]] || { echo "empresa não encontrada" >&2; exit 1; }
for arq in "$AQUI"/*.sql; do
  echo "== $(basename "$arq")"
  psql_local -v empresa_id="$EMPRESA_ID" -f - < "$arq"
done
psql_local -At -c "SELECT 'cargos: ' || count(*) FROM cargo WHERE empresa_id = '$EMPRESA_ID'"
