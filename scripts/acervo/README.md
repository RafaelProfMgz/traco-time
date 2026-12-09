# Scripts de importação do acervo (ambiente local)

Automatizam a importação de lotes do acervo de uma empresa no Docker Compose local, sempre pelo CLI do backend
(`importar-obra` e `extrair-textos`), e validam o resultado contra o banco **e contra o arquivo de origem**.
O levantamento de pendências de cada acervo fica fora do repositório, junto da configuração.

Só biblioteca padrão do Python (rode com `python3 -I`) e `pdftotext`/`pdfinfo`/`catdoc`/`7z` do host.
Nenhum arquivo ou dado vai para serviço externo. O OCR do worker (Textract) **não** é usado.

## Configuração (fora do repositório)

Copie `config.exemplo.json` para fora do repositório, por exemplo `~/.local/share/traco-time/acervo.json`, e preencha
a empresa, a pasta do acervo, a `triagem.csv` e a pasta de trabalho. Em cada obra, informe `obra_id`, a `raiz`, que é a pasta
a que o `caminho_relativo` do banco se refere, e o `prefixo` que o caminho da triagem tem a mais que a raiz.

A `triagem.csv` tem uma linha por arquivo, com `Obra`, `Subpasta`, `Formato`, `Extensão`, `Bytes`, `Caminho no acervo`,
`SHA-256`, `Decisão` (`catalogar`, `avaliar`, `duplicado`, `descartar`), `Revisão anterior` e `Lote` (`OBRA|SUBPASTA|FORMATO`).

## Fluxo

```bash
C=~/.local/share/traco-time/acervo.json
python3 -I scripts/acervo/diagnosticar.py $C --formato pdf         # 1. diagnóstico local, sem gravar
scripts/acervo/rodar-lote.sh $C 'OBRA|SUBPASTA|pdf' --limite 5     # 2. ensaio pequeno de ponta a ponta
scripts/acervo/rodar-lote.sh $C 'OBRA|SUBPASTA|pdf'                # 3. lote inteiro
python3 -I scripts/acervo/progresso.py $C                          # 4. painel geral
```

O `rodar-lote.sh` executa, nesta ordem: montar → diagnosticar → `importar --dry-run` → importar → extrair → foto 1 →
repetir importar e extrair → foto 2 → validar. Ele sai com código diferente de 0 se a validação achar erro. Use `--so-ensaio` para parar
depois do dry-run.

| Script | Faz | Grava |
|---|---|---|
| `diagnosticar.py` | classifica cada arquivo por formato: `ok`, `ok-parcial`, `ocr`, `grande` (PDF > 10 MB), `conversao`, `sem-leitor`, `erro` | `<trabalho>/diagnostico.csv` |
| `montar-lote.py` | pasta do lote com hardlinks no caminho relativo da obra e confere o SHA-256 | `<lote>/arquivos/`, `manifesto.csv` |
| `rodar-lote.sh` | orquestra o CLI no contêiner `api`, com acervo e lote somente leitura | `<lote>/execucao.log` |
| `validar-lote.py` | banco × manifesto × fonte, em transação READ ONLY | `<lote>/validacao.csv`, `resumo.txt`, `foto-*.json` |
| `progresso.py` | situação por lote e por arquivo | `<trabalho>/progresso.csv`, `situacao-arquivos.csv` |

## O que a validação garante

- Todo arquivo do manifesto está no banco, na obra certa, identificado pelo SHA-256. Arquivo com o mesmo conteúdo em outro caminho gera alerta.
- Formato com texto tem partes gravadas. PDF sem texto é cruzado com o diagnóstico (`ocr` ou `grande`). Planilha tem itens ou linhas brutas.
- Nada sai de `pendente` sem revisão humana. Campos têm valor e trecho, e itens têm aba, linha e descrição.
- **Conferência contra a fonte**, por amostra:
  - texto e trecho dos campos de PDF são comparados com as palavras e números da página indicada (`pdftotext`, sem depender da ordem de leitura);
  - valor numérico tem de aparecer no trecho;
  - descrição de item tem de existir na planilha XLSX/XLSM original.
- A repetição do lote não muda as contagens (idempotência).

## Por formato

| Formato | Situação no CLI | Próximo passo fora do CLI |
|---|---|---|
| PDF com texto | `extrair-textos` (worker de processamento) | — |
| PDF escaneado (`ocr`) | sem texto | OCR **local**: `sudo apt install ocrmypdf tesseract-ocr-por`, gerar a camada de texto numa cópia e extrair dela |
| PDF > 10 MB (`grande`) | recusado pelo cliente | dividir por página (`qpdf --split-pages`) ou rever `LIMITE_ARQUIVO_BYTES` |
| XLSX/XLSM/XLSB | `importar-obra` | fórmula sem valor salvo fica vazia. Recalcular só numa cópia, e só se a fonte confirmar |
| XLS, HTML, DOCX, DXF | `extrair-textos` | — |
| DOC | `catdoc`, que **não existe no contêiner** | `rodar-lote.sh --sem-extrair` e extrair localmente |
| DWG | só metadados | DWG→DXF local (ODA File Converter ou libredwg) para ler textos e quadros |
| IFC | sem leitor | `ifcopenshell` local para quantitativos explícitos |
| MPP, MSG, ZIP/RAR, imagens | sem leitor | catalogar. Extrair anexos e conteúdo compactado numa pasta à parte e deduplicar por SHA-256 |
