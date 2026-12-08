# Gabarito do piso e empresas do piloto (etapa E0)

Todos os dados desta pasta são fictícios, inclusive os preços. Os coeficientes servem só ao teste de software e não são recomendação de engenharia. O gabarito é o da seção 5 de `docs/MAPA-IMPLEMENTACAO-ORCAMENTO.md`.

Decimais são strings: quantidades com 4 casas, dinheiro com 2. Ausência é `null`, nunca zero.

## Arquivos

| Arquivo | O que é |
|---|---|
| `gabarito-piso.json` | Piso de 1.000 m² × 0,10 m, composição (1 m³ de concreto e 0,5 h por m³, perda zero), preços (concreto R$ 300,00/m³, hora R$ 40,00), BDI só com lucro de 10% e os resultados esperados: 100 m³ de serviço, 100 m³ de concreto, 50 h, custo direto `32000.00`, preço final `35200.00`. Traz também o caso sem preço da hora (50 h, 1 pendência, subtotal conhecido `30000.00`, total completo `null`) e os seis casos de cobertura de B3. |
| `empresas-piloto.json` | Empresas A e B com acervos privados diferentes, C vazia, a obra-modelo do catálogo comum e o que cada empresa deve enxergar. A tem os galpões de 200 m² e 1.000 m² em MT. B tem um galpão de 1.000 m² em MT que nunca pode aparecer para A ou C. |
| `memorial.txt` | Memorial “Galpão de 1.000 m² em MT”, piso de 0,10 m, em texto. |
| `memorial.csv` | O mesmo memorial em CSV (`campo,valor,unidade`). |
| `memorial.pdf` | O mesmo memorial em PDF textual de uma página. Gerado por `gerar_memorial_pdf.py`. |
| `gerar_memorial_pdf.py` | Gera `memorial.pdf` a partir de `memorial.txt`, só com a biblioteca padrão e saída determinística: `python3 docs/api/fixtures/gabarito-piso/gerar_memorial_pdf.py`. |

O teste `backend/test/gabarito-piso.test.ts` confere o gabarito com as funções decimais do backend e deixa como `todo`, com o nome da etapa, o que ainda não tem função. Rode com `cd backend && pnpm build && node --test dist/test/gabarito-piso.test.js`.

## O que cada etapa confere aqui

| Etapa | Conferência contra esta pasta |
|---|---|
| B1 | Enviar só `memorial.pdf` (e depois só `memorial.csv`) com a empresa A: as chaves trazem 1.000 m² e o galpão de 1.000 m² vem em primeiro, com IA simulada e no caminho alternativo. |
| B3 | Os seis casos de `cobertura_b3`: valor, situação e rótulo iguais na prévia, confirmação, ficha, PDF, cópia e e-mail. Sem permissão de preço, nenhum valor monetário. |
| E1 | Texto, CSV e PDF do memorial produzem as mesmas medidas confirmadas (1.000 m², MT, 0,10 m), cada uma com a origem. |
| E3 | Medição área × espessura dá `100.0000` m³, a composição dá `100.0000` m³ de concreto e `50.0000` h. Dobrar a área com a mesma espessura dobra concreto e horas. |
| E4 | Cada linha precificada informa fonte e data-base. No caso sem preço da hora, a linha fica pendente e o zero confirmado de B3 conta como precificado. |
| E5 | Custo direto `32000.00`, BDI `10.00`% aplicado uma vez, preço final `35200.00`. Sem o preço da hora: subtotal conhecido `30000.00`, 1 pendência, total completo `null`, iguais no PDF e na planilha. |
| E2 | A empresa C conclui o orçamento só com a obra-modelo. A e B veem a mesma obra-modelo, e nenhuma abre por ID, encontra no índice ou exporta obra privada da outra (`visibilidade_esperada`). |
