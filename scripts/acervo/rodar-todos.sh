#!/usr/bin/env bash
# Roda todos os lotes da triagem e valida. Um lote com erro não para os demais.
#   Fase 1: cada lote ainda sem resumo é catalogado (importar-obra, com repetição), SEM extrair.
#   Fase 2: extrai uma vez por obra (o extrair-textos percorre a obra inteira), foto 1 de todos os lotes,
#           extrai de novo (idempotência), foto 2 e validação de todos os lotes.
# Uso: scripts/acervo/rodar-todos.sh CONFIG [FORMATO...]
#   padrão: planilha pdf html word cad bim imagem cronograma email compactado backup-cad
#   --refazer-feitos: refaz também lotes que já têm resumo
set -uo pipefail
CONFIG=${1:?config}; shift
REFAZER=0; FORMATOS=()
for a in "$@"; do [[ $a == --refazer-feitos ]] && REFAZER=1 || FORMATOS+=("$a"); done
[[ ${#FORMATOS[@]} -eq 0 ]] && FORMATOS=(planilha pdf html word cad bim imagem cronograma email compactado backup-cad)
AQUI=$(cd "$(dirname "$0")" && pwd); REPO=$(cd "$AQUI/../.." && pwd); cd "$REPO"
py() { python3 -I -c "import sys;sys.path.insert(0,'$AQUI');from comum import *;c=carregar_config('$CONFIG');$1"; }
TRAB=$(py "print(c.trabalho)")
GERAL="$TRAB/rodar-todos.log"; : >> "$GERAL"; chmod 600 "$GERAL"
log() { echo "$(date '+%F %T') $*" | tee -a "$GERAL"; }
pasta_de() { echo "$TRAB/$(py "print(nome_pasta_lote('''$1'''))")"; }
# catdoc do host, só leitura, para os .doc (o contêiner api não o tem; testado com Debian 12 no contêiner).
CATDOC=(); [[ -x /usr/bin/catdoc ]] && CATDOC=(-v /usr/bin/catdoc:/usr/local/bin/catdoc:ro -v /usr/share/catdoc:/usr/share/catdoc:ro -v /etc/catdocrc:/etc/catdocrc:ro)
DB_USER_DONO=${ACERVO_DB_USER:-traco}; DB_SENHA_DONO=${ACERVO_DB_PASSWORD:-traco_local}

# ---- Fase 1: catalogar
for FMT in "${FORMATOS[@]}"; do
  mapfile -t LOTES < <(py "print('\n'.join(sorted({l['Lote'] for l in ler_csv(c.triagem) if l['Lote'] and l['Formato']=='$FMT' and l['Decisão']=='catalogar'})))")
  for LOTE in "${LOTES[@]}"; do
    [[ -z $LOTE ]] && continue
    PASTA=$(pasta_de "$LOTE")
    if [[ $REFAZER == 0 && -f $PASTA/resumo.txt ]]; then continue; fi
    INICIO=$(date +%s); log "INÍCIO $LOTE (catalogar)"
    "$AQUI/rodar-lote.sh" "$CONFIG" "$LOTE" --sem-extrair > /dev/null 2>&1; R=$?
    log "FIM    $LOTE | código $R | $(sed -n 's/^Resultado: //p' "$PASTA/resumo.txt" 2>/dev/null) | $(( $(date +%s) - INICIO ))s"
  done
done

# ---- Fase 2: extração por obra, com idempotência, e validação de todos os lotes
mapfile -t OBRAS < <(py "print('\n'.join(f'{k}\t{o.obra_id}\t{o.raiz}' for k,o in c.obras.items()))")
EMPRESA_NOME=$(py "print(c.empresa_nome)")
extrair_obras() {
  for linha in "${OBRAS[@]}"; do
    IFS=$'\t' read -r COD OID RAIZ <<< "$linha"
    INICIO=$(date +%s); log "EXTRAIR obra $COD ($1)"
    docker compose run --rm --no-deps -T -e DB_USER="$DB_USER_DONO" -e DB_PASSWORD="$DB_SENHA_DONO" -e PROCESSAMENTO_LIMITE_MB="${PROCESSAMENTO_LIMITE_MB:-10}" "${CATDOC[@]}" -v "$RAIZ:/raiz:ro" \
      api node dist/src/comandos/extrair-textos.js /raiz --empresa "$EMPRESA_NOME" --obra-id "$OID" 2>&1 \
      | grep -vE "Container|^\s*$" | sed -E 's/\{"timestamp[^}]*"message":"([^"]*)".*/  \1/' >> "$TRAB/extracao-obra-$COD.log"
    log "EXTRAIR obra $COD fim | $(grep -E '^leitura:' "$TRAB/extracao-obra-$COD.log" | tail -1) | $(( $(date +%s) - INICIO ))s"
  done
}
mapfile -t PASTAS < <(for d in "$TRAB"/*/; do [[ -f $d/manifesto.csv ]] && echo "${d%/}"; done)
fotos() { for P in "${PASTAS[@]}"; do python3 -I "$AQUI/validar-lote.py" "$CONFIG" "$P" --foto "$1" > /dev/null || log "foto $1 falhou: $P"; done; }

extrair_obras "1ª passada"
fotos 1
extrair_obras "2ª passada (idempotência)"
fotos 2
log "VALIDAÇÃO de ${#PASTAS[@]} lotes"
for P in "${PASTAS[@]}"; do
  python3 -I "$AQUI/validar-lote.py" "$CONFIG" "$P" > /dev/null; R=$?
  log "VALIDADO $(cat "$P/lote.txt" 2>/dev/null) | código $R | $(sed -n 's/^Resultado: //p' "$P/resumo.txt")"
done
log "TODOS OS LOTES CONCLUÍDOS"
python3 -I "$AQUI/progresso.py" "$CONFIG" | head -1 | tee -a "$GERAL"
