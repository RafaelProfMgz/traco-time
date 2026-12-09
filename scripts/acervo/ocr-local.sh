#!/usr/bin/env bash
# OCR LOCAL dos PDFs escaneados (sem texto) já catalogados, sem enviar nada a serviço externo.
#   1. lista os PDFs "sem texto" das validações (os acima de 10 MB exigem PROCESSAMENTO_LIMITE_MB e o worker com o mesmo limite);
#   2. gera uma CÓPIA com camada de texto (ocrmypdf + tesseract por+eng) em <trabalho>/ocr/<obra>/<caminho>;
#   3. limpa a leitura desses documentos e roda o extrair-textos com a cópia como raiz (os demais seguem lidos);
#   4. marca metadados.leitura.ocr para a origem do texto ficar registrada. O original não muda.
# Uso: scripts/acervo/ocr-local.sh CONFIG
set -uo pipefail
CONFIG=${1:?config}
AQUI=$(cd "$(dirname "$0")" && pwd); cd "$AQUI/../.."
py() { python3 -I -c "import sys;sys.path.insert(0,'$AQUI');from comum import *;c=carregar_config('$CONFIG');$1"; }
TRAB=$(py "print(c.trabalho)"); EMPRESA_NOME=$(py "print(c.empresa_nome)")
LOG="$TRAB/ocr-local.log"; : >> "$LOG"; chmod 600 "$LOG"
log() { echo "$(date '+%F %T') $*" | tee -a "$LOG"; }
psql_dono() { docker compose exec -T postgres psql -U "${ACERVO_DB_USER:-traco}" -d traco -v ON_ERROR_STOP=1 -qAt "$@"; }
METODO="ocrmypdf local (tesseract por+eng)"

# obra<TAB>documento<TAB>caminho relativo
LISTA=$(python3 -I - "$TRAB" <<'EOF'
import csv, sys
from pathlib import Path
for v in sorted(Path(sys.argv[1]).glob("*/validacao.csv")):
    obra = (v.parent / "lote.txt").read_text(encoding="utf-8").split("|")[0].strip()
    for l in csv.DictReader(open(v, encoding="utf-8-sig"), delimiter=";"):
        p = l.get("Problemas") or ""
        if l["Caminho relativo"].lower().endswith(".pdf") and "sem texto" in p and l["Documento"]:
            print(f"{obra}\t{l['Documento']}\t{l['Caminho relativo']}")
EOF
)
[[ -z $LISTA ]] && { log "nada para OCR"; exit 0; }
log "OCR de $(wc -l <<< "$LISTA") PDFs"

declare -A IDS
while IFS=$'\t' read -r OBRA DOC REL; do
  RAIZ=$(py "print(c.obras['$OBRA'].raiz)")
  ORIGEM="$RAIZ/$REL"; DESTINO="$TRAB/ocr/$OBRA/$REL"
  mkdir -p "$(dirname "$DESTINO")"
  if [[ ! -s $DESTINO ]]; then
    if ! ocrmypdf -q --force-ocr --invalidate-digital-signatures --max-image-mpixels 1000 -l por+eng --jobs "$(nproc)" --output-type pdf "$ORIGEM" "$DESTINO" >> "$LOG" 2>&1; then
      log "FALHOU OCR: $REL"; rm -f "$DESTINO"; continue
    fi
  fi
  chmod 600 "$DESTINO"
  (( $(stat -c %s "$DESTINO") > ${PROCESSAMENTO_LIMITE_MB:-10} * 1048576 )) && log "aviso: cópia com OCR acima de 10 MB (processamento recusa): $REL"
  IDS[$OBRA]+="${IDS[$OBRA]:+,}$DOC"
  log "ok OCR: $REL"
done <<< "$LISTA"

for OBRA in "${!IDS[@]}"; do
  LISTA_IDS=${IDS[$OBRA]}; OID=$(py "print(c.obras['$OBRA'].obra_id)")
  psql_dono -c "UPDATE documento SET metadados = metadados - 'leitura' WHERE id IN ($LISTA_IDS) AND obra_id = $OID"
  log "EXTRAIR obra $OBRA da cópia com OCR"
  docker compose run --rm --no-deps -T -e DB_USER="${ACERVO_DB_USER:-traco}" -e DB_PASSWORD="${ACERVO_DB_PASSWORD:-traco_local}" \
    -e PROCESSAMENTO_LIMITE_MB="${PROCESSAMENTO_LIMITE_MB:-10}" -v "$TRAB/ocr/$OBRA:/raiz:ro" api node dist/src/comandos/extrair-textos.js /raiz --empresa "$EMPRESA_NOME" --obra-id "$OID" 2>&1 \
    | grep -vE "Container|^\s*$|arquivo não está na pasta" | sed -E 's/\{"timestamp[^}]*"message":"([^"]*)".*/  \1/' >> "$LOG"
  psql_dono -c "UPDATE documento SET metadados = jsonb_set(metadados, '{leitura,ocr}', to_jsonb('$METODO'::text))
                WHERE id IN ($LISTA_IDS) AND obra_id = $OID AND metadados ? 'leitura'"
  log "obra $OBRA: $(psql_dono -c "SELECT count(*) FILTER (WHERE (metadados->'leitura'->>'partes')::int > 0) || ' de ' || count(*) || ' com texto'
                                  FROM documento WHERE id IN ($LISTA_IDS)")"
done
log "OCR LOCAL CONCLUÍDO"
