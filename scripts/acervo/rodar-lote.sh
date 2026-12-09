#!/usr/bin/env bash
# Roda um lote de ponta a ponta no ambiente LOCAL (Docker Compose), sempre pelo CLI do backend:
#   montar -> diagnosticar -> importar --dry-run -> importar -> extrair -> foto 1 -> repetir -> foto 2 -> validar
#
# Uso: scripts/acervo/rodar-lote.sh CONFIG 'OBRA|SUBPASTA|FORMATO' [--limite N] [--so-ensaio] [--sem-extrair]
#
# - Dados gravam pelo papel de runtime (RLS) na empresa e obra do CONFIG; tudo nasce `pendente`.
# - O acervo e o lote entram no contêiner como somente leitura.
# - Para .doc o contêiner não tem catdoc: o script para antes de extrair, para não marcar o documento como lido sem texto.
set -euo pipefail

CONFIG=${1:?config}; LOTE=${2:?lote}; shift 2
LIMITE=(); SO_ENSAIO=0; EXTRAIR=1
while [[ $# -gt 0 ]]; do
  case $1 in
    --limite) LIMITE=(--limite "$2"); shift 2 ;;
    --so-ensaio) SO_ENSAIO=1; shift ;;
    --sem-extrair) EXTRAIR=0; shift ;;
    *) echo "opção desconhecida: $1" >&2; exit 2 ;;
  esac
done

AQUI=$(cd "$(dirname "$0")" && pwd); REPO=$(cd "$AQUI/../.." && pwd); cd "$REPO"
PY=(python3 -I)
# Papel dono local do Compose (o extrair-textos procura a empresa pelo nome com ele). Valores de desenvolvimento.
DB_USER_DONO=${ACERVO_DB_USER:-traco}; DB_SENHA_DONO=${ACERVO_DB_PASSWORD:-traco_local}

ler() { "${PY[@]}" -c "import json,sys;from pathlib import Path;sys.path.insert(0,'$AQUI');from comum import *;c=carregar_config('$CONFIG');$1"; }
EMPRESA_ID=$(ler "print(c.empresa_id)"); EMPRESA_NOME=$(ler "print(c.empresa_nome)")
OBRA=${LOTE%%|*}
OBRA_ID=$(ler "print(c.obras['$OBRA'].obra_id)"); RAIZ=$(ler "print(c.obras['$OBRA'].raiz)")
PASTA="$(ler "print(c.trabalho)")/$(ler "print(nome_pasta_lote('''$LOTE'''))")"
LOG="$PASTA/execucao.log"

etapa() { echo; echo "== $*" | tee -a "$LOG"; }
cli() { # cli <montagem> <comando> args...
  local montagem=$1; shift
  docker compose run --rm --no-deps -T -e DB_USER="$DB_USER_DONO" -e DB_PASSWORD="$DB_SENHA_DONO" \
    -v "$montagem" api node "$@" 2>&1 | tee -a "$LOG"
  return "${PIPESTATUS[0]}"
}
importar() { cli "$PASTA/arquivos:/lote:ro" dist/src/comandos/importar-obra.js /lote --empresa-id "$EMPRESA_ID" --obra-id "$OBRA_ID" "$@"; }
extrair() { cli "$RAIZ:/raiz:ro" dist/src/comandos/extrair-textos.js /raiz --empresa "$EMPRESA_NOME" --obra-id "$OBRA_ID"; }

mkdir -p "$PASTA"; : > "$LOG"; chmod 600 "$LOG"
etapa "Montar lote $LOTE"
"${PY[@]}" "$AQUI/montar-lote.py" "$CONFIG" "$LOTE" "${LIMITE[@]}" | tee -a "$LOG"

etapa "Diagnóstico por formato"
"${PY[@]}" "$AQUI/diagnosticar.py" "$CONFIG" --lote "$LOTE" | tee -a "$LOG"

etapa "Ensaio (--dry-run)"
importar --dry-run || echo "Ensaio com erro em algum arquivo (o importador segue com os demais); ver acima." | tee -a "$LOG"
[[ $SO_ENSAIO == 1 ]] && { echo "Só ensaio: nada gravado."; exit 0; }

TEM_DOC=$("${PY[@]}" -c "import csv;print(sum(1 for l in csv.DictReader(open('$PASTA/manifesto.csv',encoding='utf-8-sig'),delimiter=';') if l['Extensão']=='.doc'))")
if [[ $EXTRAIR == 1 && $TEM_DOC -gt 0 ]]; then
  echo "Lote tem $TEM_DOC .doc e o contêiner não tem catdoc: rode com --sem-extrair e extraia .doc localmente." | tee -a "$LOG"; exit 3
fi

etapa "Importar (catalogar e ler planilhas)"
importar || echo "Importação com erro em algum arquivo; ver acima." | tee -a "$LOG"
if [[ $EXTRAIR == 1 ]]; then etapa "Extrair textos (obra $OBRA_ID)"; extrair || echo "extrair-textos terminou com código $? (ver erros acima)" | tee -a "$LOG"; fi
"${PY[@]}" "$AQUI/validar-lote.py" "$CONFIG" "$PASTA" --foto 1 | tee -a "$LOG"

etapa "Repetição (idempotência)"
importar || echo "Importação com erro em algum arquivo; ver acima." | tee -a "$LOG"
[[ $EXTRAIR == 1 ]] && { extrair || true; }
"${PY[@]}" "$AQUI/validar-lote.py" "$CONFIG" "$PASTA" --foto 2 | tee -a "$LOG"

etapa "Validação"
set +e; "${PY[@]}" "$AQUI/validar-lote.py" "$CONFIG" "$PASTA" | tee -a "$LOG"; R=${PIPESTATUS[0]}; set -e
echo "Pasta do lote: $PASTA"
exit "$R"
