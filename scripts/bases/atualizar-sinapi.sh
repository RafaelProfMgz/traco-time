#!/usr/bin/env bash
# Baixa o pacote mensal OFICIAL do SINAPI (Caixa) e importa no Postgres LOCAL do Docker Compose.
#
# Uso:
#   scripts/bases/atualizar-sinapi.sh AAAA-MM [UF...]                 # baixa da Caixa (uma tentativa) e importa
#   scripts/bases/atualizar-sinapi.sh AAAA-MM [UF...] --zip ARQ.zip   # usa um ZIP baixado no navegador
#   UF padrão: MT. Regimes: desonerado e nao_desonerado (as duas abas vêm no mesmo arquivo).
#
# Fonte: https://www.caixa.gov.br/Downloads/sinapi-relatorios-mensais/SINAPI-AAAA-MM-formato-xlsx.zip
# (pacote nacional, a partir de 2025, com o arquivo "SINAPI_Referência_AAAA_MM.xlsx" de todas as UFs).
# O site usa CDN com limite de requisições: o script faz UMA tentativa e, em 403/429 ou página HTML, para e
# orienta o download manual. Não contorna bloqueio. A Caixa publica o mês M por volta do dia 10–15 de M+1.
#
# Cada UF/mês/regime é importado com --ensaio antes; reimportar substitui a referência anterior do mesmo trio.
set -euo pipefail
MES=${1:?informe o mês AAAA-MM}; shift
[[ $MES =~ ^20[0-9]{2}-(0[1-9]|1[0-2])$ ]] || { echo "mês inválido: $MES" >&2; exit 2; }
UFS=(); ZIP=""
while [[ $# -gt 0 ]]; do
  case $1 in
    --zip) ZIP=${2:?arquivo}; shift 2 ;;
    [A-Z][A-Z]) UFS+=("$1"); shift ;;
    *) echo "argumento desconhecido: $1" >&2; exit 2 ;;
  esac
done
[[ ${#UFS[@]} -eq 0 ]] && UFS=(MT)
AQUI=$(cd "$(dirname "$0")" && pwd); cd "$AQUI/../.."
DESTINO=${SINAPI_DIR:-$HOME/.local/share/traco-time/sinapi}; mkdir -p "$DESTINO"; chmod 700 "$DESTINO"
URL="https://www.caixa.gov.br/Downloads/sinapi-relatorios-mensais/SINAPI-$MES-formato-xlsx.zip"

if [[ -z $ZIP ]]; then
  ZIP="$DESTINO/SINAPI-$MES-formato-xlsx.zip"
  if [[ ! -s $ZIP ]] || ! head -c 2 "$ZIP" | grep -q PK; then
    echo "== Baixando $URL"
    CODIGO=$(curl -sSL --max-time 300 --max-redirs 5 -A "Traco/1.0 (orcamento de obras; importacao mensal SINAPI)" \
      -H "Accept: application/zip,application/octet-stream,*/*;q=0.8" -o "$ZIP.parcial" -w "%{http_code}" "$URL" || true)
    if [[ $CODIGO != 200 ]] || ! head -c 2 "$ZIP.parcial" | grep -q PK; then
      rm -f "$ZIP.parcial"
      echo "Download automático recusado (HTTP ${CODIGO:-?}). Se for 403/429, o site limitou o acesso: aguarde e tente mais tarde," >&2
      echo "ou baixe no navegador (caixa.gov.br/sinapi → Downloads) e rode com --zip <arquivo>. 404/HTML: mês ainda não publicado." >&2
      exit 4
    fi
    mv "$ZIP.parcial" "$ZIP"
  fi
fi
chmod 600 "$ZIP"
echo "SHA-256 do pacote: $(sha256sum "$ZIP" | cut -d' ' -f1)"

# Extrai o arquivo de referência (nome com acento pode vir em CP437 dentro do ZIP: escolhe pelo nome normalizado).
XLSX=$(python3 -I - "$ZIP" "$DESTINO" "$MES" <<'EOF'
import sys, zipfile, unicodedata, pathlib
zp, dest, mes = sys.argv[1], pathlib.Path(sys.argv[2]), sys.argv[3]
norm = lambda s: unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().upper()
z = zipfile.ZipFile(zp)
nomes = [n for n in z.namelist() if n.lower().endswith(".xlsx") and "__MACOSX" not in n]
escolhido = next((n for n in nomes if "REFERENCIA" in norm(n)), None) or next((n for n in nomes if "INSUMOS E COMPOSI" in norm(n)), None)
if not escolhido:
    sys.exit("pacote sem o arquivo de referência: " + ", ".join(nomes))
saida = dest / f"SINAPI_Referencia_{mes.replace('-', '_')}.xlsx"
saida.write_bytes(z.read(escolhido)); saida.chmod(0o600)
print(saida)
EOF
)
echo "Arquivo de referência: $XLSX"

for UF in "${UFS[@]}"; do
  for REGIME in desonerado nao_desonerado; do
    for MODO in --ensaio ""; do
      echo "== $UF $MES $REGIME ${MODO:-(gravando)}"
      docker compose run --rm --no-deps -T -e DB_USER=${ACERVO_DB_USER:-traco} -e DB_PASSWORD=${ACERVO_DB_PASSWORD:-traco_local} \
        -v "$XLSX:/sinapi.xlsx:ro" api node dist/src/comandos/importar-sinapi.js /sinapi.xlsx --uf "$UF" --mes "$MES" --regime "$REGIME" $MODO 2>&1 \
        | grep -vE "Container|^\s*$" | sed -E 's/\{"timestamp[^}]*"message":"([^"]*)".*/  \1/'
    done
  done
done
docker compose exec -T postgres psql -U traco -d traco -qAt -F' | ' -c \
  "SELECT uf, to_char(mes, 'YYYY-MM'), regime, (SELECT count(*) FROM sinapi_insumo i WHERE i.referencia_id = r.id), (SELECT count(*) FROM sinapi_composicao c WHERE c.referencia_id = r.id) FROM sinapi_referencia r ORDER BY 1, 2, 3" 2>/dev/null \
  | sed '1i UF | mês | regime | insumos | composições' || true
