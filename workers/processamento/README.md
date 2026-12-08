# Serviço de processamento do pedido

Serviço privado e temporário (fase 5, etapa 5.2 do plano de migração). Porte da leitura de pedido do backend Python (removido no corte para o NestJS): lê o arquivo anexado ao pedido (PDF com pdfplumber, XLSX com
openpyxl, XLS com xlrd, XLSB com pyxlsb, CSV, TXT, MD), faz OCR opcional das páginas digitalizadas
e converte áudio enviado para PCM. A transcrição não passa por aqui: a API chama o Amazon Transcribe
Streaming.

Não tem cliente de PostgreSQL, Firebase ou S3; o único cliente AWS é o do Textract, usado só com
`OCR_PROVEDOR=textract`. Não tem credencial no código, não guarda o que recebe, não
autentica chamadas e não publica documentação. Só deve ser alcançável pela rede privada, pelo
NestJS (`PROCESSAMENTO_URL`).

## Contrato

`GET /health` devolve `{"status": "ok"}`.

`POST /v1/texto` (multipart, campo `arquivo`) devolve `{"texto": "..."}`.

- Formatos (PDF, XLSX, XLS, XLSB, CSV, TXT, MD), limites (10 MB o arquivo, 20.000 caracteres, 500 linhas por planilha, 50 páginas de PDF), codificação (UTF-8 com BOM, depois cp1252) e mensagens são os do legado.
- Entrada recusada: 422 com `{"detail": "<mensagem em português>"}`, igual ao legado.
- Campo ausente: 422 com lista de erros (`type`, `loc`, `msg`, sem `input`).
- Corpo acima do limite: 413.

`POST /v1/documento` (multipart, campo `arquivo`) devolve as partes do arquivo com a origem de cada
trecho. Mesmos formatos, limites e mensagens de erro do `/v1/texto`, que não mudou, exceto as páginas
do PDF: 500 aqui (como o legado) e 50 no `/v1/texto`. Porte da
extração do legado (`extrair_textos.py`): texto por página do PDF com pypdfium2, tabelas
de itens com pdfplumber, blocos de 4.000 caracteres em TXT e MD, aba e linha em XLSX, XLS, XLSB e CSV.

```json
{
  "metodo": "pdf",
  "paginas": 4,
  "metadados": {"title": "...", "author": "..."},
  "partes": [
    {"parte": 1, "pagina": 1, "aba": null, "linha": null, "texto": "..."}
  ],
  "tabelas": [
    {
      "pagina": 2,
      "indice": 1,
      "rotulo": "pág 2 · tabela 1",
      "linhas": [{"linha": 1, "celulas": ["Descrição", "Unid.", null]}]
    }
  ],
  "truncado": false
}
```

- `metodo`: extensão sem ponto (`pdf`, `xlsx`, `xls`, `xlsb`, `csv`, `txt`, `md`).
- `paginas`: total de páginas do PDF (pode passar de 500); `null` nos demais formatos.
- `metadados`: metadados do PDF com chaves em minúsculas, valores de até 300 caracteres e sem os
  vazios; `{}` nos demais.
- `partes`: `parte` é a ordem (1, 2, ...). PDF: `pagina` (1-based) e só as páginas com texto.
  XLSX, XLS, XLSB e CSV: uma parte por linha com conteúdo, com `aba` (no CSV, o nome do arquivo sem extensão)
  e `linha` (número da linha na aba, as vazias contam). TXT e MD: blocos sem `pagina`, `aba` ou
  `linha`. O que não se aplica ao formato é `null`.
- `tabelas`: só PDF. Páginas com cabeçalho de itens (descrição e unidade ou quantidade), em PDF de
  até 30 páginas, como no legado. `linha` é a posição na tabela (as vazias contam, não saem);
  `celulas` é o texto da célula sem espaços nas pontas, `null` se vazia. Números ficam como texto.
- `truncado`: `true` se algo ficou de fora por limite (mais de 500 páginas, mais de 500 linhas com
  conteúdo por aba, ou mais de 20.000 caracteres somando as partes).
- Arquivo sem texto (PDF digitalizado, TXT vazio): 200 com `partes` vazio. Quem importa decide.
  PDF ilegível: 422 como no `/v1/texto`.

### Páginas e avisos (etapa E6)

`/v1/texto` devolve, além de `texto` (igual ao de antes), `paginas` e `avisos`. `/v1/documento`
devolve `paginas_lidas` e `avisos`: lá `paginas` já é o total de páginas, um inteiro que o
importador de obras lê, por isso a lista ganhou outro nome.

```json
{
  "texto": "...",
  "paginas": [{"numero": 1, "texto": "...", "fonte": "nativo", "confianca": null}],
  "avisos": [{"tipo": "ocr_desligado", "pagina": 2, "mensagem": "..."}]
}
```

- `paginas` / `paginas_lidas`: uma por página lida do PDF (50 no `/v1/texto`, 500 no
  `/v1/documento`); `null` em CSV, XLSX, XLS, XLSB, TXT e MD. `fonte` é `nativo` ou `ocr`;
  `confianca` (0 a 1) só no OCR. A soma dos textos segue o limite de caracteres da rota.
- `avisos[].tipo`: `ocr_desligado` (página sem texto e OCR desligado), `ocr_indisponivel` (falha,
  tempo ou limite de páginas do provedor), `pagina_ilegivel` (confiança abaixo do mínimo ou nada
  reconhecido: a página fica com texto vazio e não gera medida) e `tabela_duplicada` (o que o OCR
  leu já está como texto em outra página: não entra de novo).
- Página "sem texto nativo útil" é a que tem menos de 10 letras ou dígitos selecionáveis. Só ela
  vai ao OCR. Se nenhuma página tiver texto, o `/v1/texto` segue com 422 e a mensagem diz se foi
  OCR desligado, indisponível ou páginas ilegíveis.

### Áudio

`POST /v1/audio/pcm` (multipart, campo `arquivo`) recebe MP3, M4A (AAC) ou OGG (Opus ou Vorbis),
conferidos pelo conteúdo e pelo `ffprobe`, nunca pela extensão. Devolve no corpo
(`application/octet-stream`) o PCM 16 kHz mono s16le (`audio/L16`) e o cabeçalho
`X-Duracao-Segundos`. Até 10 MB e `AUDIO_MAX_SEGUNDOS`. Formato inválido, áudio longo demais ou
silêncio: 422 com `{"detail": "..."}`. `ffmpeg` ausente ou travado (60 s): 503. O `ffmpeg` roda
sem shell sobre um arquivo temporário apagado ao fim.

## Configuração

| Variável | Padrão | O quê |
| --- | --- | --- |
| `PROCESSAMENTO_MAX_CORPO_BYTES` | `11534336` | Tamanho do corpo (10 MB de arquivo mais o envelope multipart) |
| `OCR_PROVEDOR` | `desligado` | `desligado` (não chama nada pago) ou `textract` |
| `OCR_MAX_PAGINAS` | `20` | Páginas com OCR por documento; as demais viram `ocr_indisponivel` |
| `OCR_CONFIANCA_MIN` | `0.8` | Abaixo disso a página vira `pagina_ilegivel` |
| `OCR_TEMPO_LIMITE_SEGUNDOS` | `25` | Tempo somado das chamadas ao Textract por documento (o NestJS espera 30 s pelo `/v1/texto`) |
| `AWS_REGION` | sem padrão | Região do Textract; obrigatória com `OCR_PROVEDOR=textract` |
| `AUDIO_MAX_SEGUNDOS` | `300` | Duração máxima do áudio |

**Textract.** `DetectDocumentText` síncrono, uma chamada por página renderizada (JPEG em tons de
cinza, 200 dpi, lado máximo de 4.000 px). Custa cerca de US$ 1,50 por 1.000 páginas (US$ 0,0015
por página; confira o preço da região). Com o padrão de 20 páginas, um PDF todo digitalizado sai
por até US$ 0,03. A credencial vem do papel da tarefa no ECS (cadeia padrão do boto3), nunca do
código; o papel precisa de `textract:DetectDocumentText`. Depois da primeira falha o serviço não
chama mais o provedor naquele documento. Ligar o OCR manda a imagem da página à AWS, na conta da
própria Traço.

## Comandos

```bash
cd workers/processamento
uv run ruff check
uv run pytest                          # inclui paridade com o código legado
docker build -t traco-processamento .  # sobe em :8002 (a imagem traz o ffmpeg)
```

Os testes de OCR usam um dublê do Textract com resposta no formato do `DetectDocumentText`; nenhum
teste chama a AWS. Os de áudio geram as amostras com o `ffmpeg` e ficam como `skip` quando ele não
está instalado.

`tests/legado/pedido_legado.py` é cópia congelada de `pedido.py`, e
`tests/legado/extracao_legada.py` das definições de `extrair_textos.py` e `importar_obra.py` que o
`/v1/documento` porta, todos do backend Python removido. Servem de oráculo. Os testes
`test_fonte_legada.py` comparavam as cópias com os originais e ficam ignorados sem eles. Os testes
geram PDF, XLSX, XLS, CSV e TXT fictícios. O `.xlsb` não tem escritor em Python: o `conftest.py`
monta à mão um arquivo BIFF12 mínimo com os registros que o pyxlsb lê.

O `.xls` e o `.xlsb` saem com os mesmos valores do `.xlsx` (inteiros sem `.0`, uma linha por linha
com conteúdo, mesmos limites). O `.xlsb` não traz o tipo nem o formato da célula: datas saem como o
número serial do Excel e erros de fórmula, como `#DIV/0!` etc.
