# TRAÇO · Correções do fluxo de orçamento

**Mapa de correções · 7 de dezembro de 2026 · três defeitos abertos.** A leitura do código da `main` em `b7715c9` confirmou a ordem da busca, o descarte de dados do pedido no refinamento e a divergência na apresentação dos totais. Os roteiros abaixo permitem reproduzir esses comportamentos em ambiente de teste e verificar cada correção. A ocorrência em uma conta de produção não foi medida.

| ID | O que a construtora percebe | Prioridade proposta | Dependência |
|---|---|---|---|
| B1 | Envia só um memorial. A área e a tipologia do PDF podem ficar fora das referências pré-selecionadas para o orçamento. | Alta. A busca alimenta o restante do fluxo. | Começar pelo teste de ordenação da leitura e da busca. |
| B2 | Responde a uma pergunta do TRAÇO e o sistema perde informações que tinha lido no arquivo. | Alta. O refinamento pode desfazer o pedido anterior. | Compartilhar com B1 o formato dos dados extraídos. |
| B3 | A prévia pode exibir R$ 0,00 quando todos os preços faltam. Um subtotal compartilhado pode parecer o custo total. | Alta. O destinatário pode interpretar um valor incompleto como orçamento final. | Pode ser entregue junto de B1 ou em paralelo. |

```mermaid
flowchart LR
    A["PDF, CSV ou texto com gabarito"] --> B["B1 · Ler antes de buscar"]
    B --> C["B2 · Refinar o mesmo pedido"]
    C --> E["Conferir referências e itens salvos"]
    D["B3 · Reconciliar prévia, ficha, PDF e resumo"] --> F["Conferir valores em todos os canais"]
    E --> G["Homologar e publicar"]
    F --> G
```

## B1 · As informações do anexo chegam depois do ranking inicial

**Como reproduzir.** Preparar duas obras privadas revisadas da mesma tipologia, por exemplo um galpão de 200 m² e outro de 1.000 m², e conferir que as duas estão indexadas. Criar um PDF textual chamado `memorial.pdf` cuja única informação relevante esteja dentro do arquivo (“Galpão de 1.000 m² em MT”). Enviar o arquivo pelo Planejar sem digitar nada. Repetir com a mesma frase digitada e comparar as chaves, a ordem das referências, a pré-seleção e as origens dos itens no rascunho. Usar um modelo simulado no teste automatizado para que o resultado não dependa da resposta probabilística.

**Comportamento atual e causa.** O frontend substitui o texto vazio por “Pedido nos anexos.”. Na primeira chamada ao modelo, o backend envia a mensagem e os nomes dos arquivos e força a ferramenta de montar a busca. Executa o ranking imediatamente. Só depois oferece a ferramenta que lê o conteúdo. O comentário pode até mencionar outra obra após essa leitura, mas a resposta estruturada devolve as chaves e as referências da primeira busca. No caminho alternativo, quando a IA retorna 503, o frontend lê os anexos antes da consulta. [Fluxo do Planejar][fluxo] · [Montagem da nota de anexos][nota] · [Envio e alternativa sem IA][servico]

**Correção planejada**

1. No serviço de planejamento, validar acesso e extrair conteúdo relevante dos anexos uma vez antes de consolidar as chaves. Reusar o leitor de pedidos e manter os limites de formato, tamanho e quantidade. Conservar a referência ao arquivo e informar quando a leitura for truncada ou indisponível.
2. Consolidar texto digitado, dados extraídos, unidade e origem. Quando os valores divergirem, mostrar o conflito e pedir confirmação. Quando todos os anexos forem ilegíveis e o campo de texto estiver vazio, apresentar uma pendência de leitura.
3. Rodar o ranking com as chaves consolidadas. Devolver o mesmo conjunto de chaves e referências ao painel que alimenta o montador. A conversa pode consultar uma alternativa, mas uma alteração da referência adotada deve atualizar explicitamente o painel.

**Regressão e aceite.** Cobrir pedido só com PDF, só com CSV, texto isolado, texto com anexo complementar, dois anexos conflitantes e falha no leitor. No gabarito, o pedido equivalente traz 1.000 m² e a obra esperada em primeiro lugar tanto no caminho com IA quanto no alternativo. Conferir se a mesma obra aparece na resposta da API, no painel, nas origens dos itens selecionados e na referência gravada ao salvar. Um arquivo ilegível não pode resultar em medidas supostas. Ampliar os testes de ferramentas e o fluxo de busca no frontend. [Testes da orquestração][ferrtest] · [Testes de busca][buscatest]

## B2 · Completar uma lacuna descarta os dados lidos do arquivo

**Como reproduzir.** Enviar um memorial com “Galpão de 1.000 m²”, sem UF. Isolar este caso de B1 com a resposta inicial controlada ou usando a alternativa sem IA. Confirmar que o primeiro painel reconhece tipologia e área. Em “O que perguntar ao cliente”, responder somente “MT” e procurar novamente. Conferir o conteúdo da nova requisição e o segundo painel. Repetir após recarregar a página.

**Comportamento atual e causa.** Depois do envio bem-sucedido, a página limpa o seletor de arquivos e salva no turno a mensagem digitada, os nomes dos anexos e o resultado. O formulário de lacunas reconstrói a próxima mensagem com a mensagem digitada e as novas respostas. A nova busca não recebe os anexos anteriores nem os campos extraídos que já existiam no resultado. Se o pedido inicial tinha apenas arquivo, a nova mensagem pode conter só a UF. [Estado da conversa e envio][pagina] · [Formulário de refinamento][perguntas]

**Correção planejada**

1. Tratar o refinamento como alteração de um pedido identificado e ligado à empresa ativa. Usar as chaves e evidências consolidadas no turno anterior. Aplicar somente os campos respondidos ou corrigidos.
2. Recalcular busca e lacunas a partir da revisão resultante. Preservar ajustes que continuem compatíveis e sinalizar os que dependem de um valor alterado. No frontend, associar a resposta ao turno de origem e impedir que uma resposta atrasada substitua o estado mais recente.
3. Após recarga, reabrir os dados normalizados disponíveis. Caso a sessão tenha expirado e o arquivo precise ser relido, pedir o reenvio e indicar qual campo falta. Usar identificadores com verificação da empresa pelo servidor e invalidar o contexto ao trocar de empresa ou abrir um novo pedido. O conserto básico pode reusar os campos já extraídos enquanto se implanta o histórico de revisões de E1.

**Regressão e aceite.** Depois de responder “MT”, o mesmo projeto conserva “galpão” e 1.000 m², ganha a UF e refaz o ranking com os três campos. Alterar explicitamente para 1.200 m² atualiza a área. Abrir um pedido independente começa vazio. Cobrir resposta em duas etapas, recarga, duplicação do clique e troca de empresa. Rodar com o primeiro pedido composto só por arquivo e também com texto e arquivo. [Fachada de planejamento][servico] · [Restauração dos turnos][pagina]

## B3 · Ausência de preço e subtotal recebem apresentação de valor completo

**Como reproduzir.** Com permissão de ver preços, abrir o montador com dois itens e quantidades válidas. Deixar os dois custos unitários vazios. Comparar a prévia, o diálogo de confirmação e o rascunho salvo. Em seguida preencher apenas uma linha com quantidade 2 e custo unitário de R$ 50,00. Salvar e comparar ficha, impressão em PDF, “Copiar resumo” e o texto preparado pela opção de e-mail. Repetir com um custo zero explicitamente informado.

**Comportamento atual e causa.** O montador começa a soma em zero e substitui custo ausente por zero para exibir a prévia e a confirmação. O backend ignora itens sem custo e devolve `null` quando nenhum foi precificado. Na ficha, já há avisos de itens excluídos da soma. O resumo para cópia e e-mail descreve o valor disponível como “Custo total” sem incluir a contagem de pendências. Isso afeta a interpretação pelo cliente. [Prévia e confirmação][montador] · [Total calculado pela API][total] · [Ficha e texto de compartilhamento][detalhe]

**Contrato de apresentação proposto**

| Itens com custo preenchido | Resultado esperado no montador, confirmação, ficha, PDF e resumo |
|---|---|
| 0 de 2 | “Sem preço informado · 2 itens pendentes”. Valor ausente. |
| 1 de 2, com R$ 100,00 calculados | “Subtotal conhecido R$ 100,00 · 1 item pendente”. |
| 1 de 2, com preço confirmado de R$ 0,00 | “Subtotal conhecido R$ 0,00 · 1 item pendente”. |
| 2 de 2, com R$ 100,00 e zero confirmado | “Custo total R$ 100,00 · 2 de 2 itens precificados”. |
| 2 de 2, ambos com zero confirmado | “Custo total R$ 0,00 · 2 de 2 itens precificados”. |
| Usuário sem permissão de preço | Omitir valores monetários das respostas e dos canais de saída conforme o contrato atual de acesso. |

**Correção planejada.** Usar quantidade de itens incluídos, quantidade com custo e valor decimal disponível para distinguir um orçamento sem preço, um orçamento parcial e um orçamento completo. Reusar os contadores existentes quando autorizados. Centralizar a regra de rótulo e formatação na interface e no texto de compartilhamento. Manter a soma decimal do backend como referência. Conferir também a lista de orçamentos e a leitura por tecnologias assistivas. Uma linha excluída da seleção precisa ficar fora tanto do subtotal quanto da contagem de pendências. [Ficha e resumo][detalhe] · [Testes de orçamento][orctest]

**Regressão e aceite.** Exercitar a tabela acima no cálculo e na apresentação. Salvar, reabrir, editar o preço faltante, remover um preço e refazer a impressão. Conferir o texto copiado e o corpo do e-mail em teste simulado, sem enviar mensagens. Para valores fracionários, a prévia segue a mesma regra decimal e o mesmo arredondamento do valor salvo. Um PDF parcial deve identificar a pendência na mesma região visual do subtotal. Orçamentos legados devem manter o valor gravado e exibir a cobertura derivada das linhas acessíveis.

## O que segue para implementação de produto

| Limitação descrita na auditoria | Destino |
|---|---|
| O montador usa a mediana das quantidades absolutas de obras anteriores. Redimensionar o piso por m² e decompor horas por serviço exige regras de medição e composição. | E3, com gabarito de concreto e mão de obra. |
| O acervo privado só pesquisa a empresa ativa. Uma conta vazia precisa de obras-modelo publicadas e identificadas. | E2, preservando o isolamento das obras privadas. |
| Importar preços ou consultar o assistente ainda exige conciliar linhas no orçamento. O SINAPI tem serviço de leitura interno. | E4, com prioridade, data-base, unidades e integração externa. |
| Digitalizações, medição em plantas, áudio pré-gravado e memória de cálculo no documento exigem novos recursos. | E5 e E6. |

As etapas e os critérios de conclusão estão no [mapa de implementação](MAPA-IMPLEMENTACAO-ORCAMENTO.md).

## Agentes Claude

Despachar cada lote com `model: claude-opus-5.5` e o `reasoning_effort` indicado. O Maestro informa ao autor a revisão de partida e entrega ao testador o cenário com o resultado esperado. Interface e Teste de interface são duas sessões distintas de `kirocrew-worker`. A relação de perfis e o preparo para execução estão no [mapa de implementação](MAPA-IMPLEMENTACAO-ORCAMENTO.md#agentes-claude).

| Correção | Quem implementa e por onde começar | Quem testa independentemente e o que entregar |
|---|---|---|
| **B1 · Ler o anexo antes da busca** | `traco-planejar` (`high`) altera a ordem de leitura em `planejamento.service.ts`. Reutiliza o leitor de pedidos. Se o leitor precisar expor outra informação, `traco-arquivos` (`medium`) entrega essa parte separadamente. | `traco-paridade` (`medium`) prova que as duas entradas equivalentes produzem a mesma área, primeira referência e origem gravada. **Teste de interface** (`medium`) verifica a pré-seleção e o salvamento após enviar só o PDF. |
| **B2 · Manter o pedido ao responder às lacunas** | `traco-planejar` (`high`) entrega o contrato das chaves consolidadas de B1. **Interface** (`medium`) implementa o refinamento nas telas de Projetar, em `PerguntasDoPedido.tsx` e `frontend/lib/servico.ts`. | **Teste de interface** (`medium`) envia o memorial, responde apenas “MT” e confere “galpão, 1.000 m², MT” na próxima busca. Recarrega a página, troca de empresa e verifica que cada pedido preserva apenas suas informações. |
| **B3 · Distinguir valor ausente, parcial e completo** | **Interface** (`medium`) ajusta `MontadorOrcamento.tsx`, ficha, impressão e resumo compartilhado. `traco-dados` (`high`) verifica o contrato vigente e só assume alteração no backend se a informação para determinar a cobertura estiver ausente. | **Teste de interface** (`medium`) executa as seis linhas da tabela de B3 na prévia, ficha, impressão, cópia e corpo do e-mail. `traco-paridade` (`medium`) confere o valor salvo e a permissão de preço na API. |

**Ordem de despacho.** B1 e B3 podem começar juntos, com Planejar e Interface em áreas diferentes. O testador de interface pode preparar os cenários no mesmo lote. Depois do contrato de B1, a missão Interface assume B2 ao terminar sua alteração de B3. B3 pode seguir para revisão e integração independentemente de B2. O resultado de B1/B2 segue para E1 e o de B3 para E5.

**Revisão e passagem de lote.** O autor registra a reprodução antes da correção, o comando do teste e o resultado depois da mudança. O testador devolve a comparação entre observado e esperado no mesmo commit. `traco-revisor` lê o diff em `medium`, elevando para `high` quando houver mudança de isolamento ou permissão. `traco-integrador` (`medium`) verifica o caminho completo com a API, o ranking e o banco de teste e registra quais cenários rodaram. O Maestro distingue correção verificada, homologação pendente e versão liberada.

**Primeiro despacho copiável**

```text
Agente: traco-planejar
Modelo: claude-opus-5.5
reasoning_effort: high
Lote: B1. Usar as obras fictícias de 200 m² e 1.000 m² e o memorial da reprodução de B1.
Comparar o ranking antes e depois de ler o PDF. Consolidar as chaves antes de ranquear.
Entregar a Paridade as chaves, o ID da primeira obra e a referência salva para texto e PDF.
Entregar à Interface o formato dos campos que B2 deve preservar ao refinar a UF.
```

## Ordem de entrega e verificação

1. **Reproduzir antes de alterar.** Criar as duas obras fictícias, o memorial e os dois itens de custo. Registrar a resposta da API e a saída de tela que distinguem cada defeito. Usar base e empresa de teste e registrar a versão do código.
2. **Abrir entregas pequenas.** Backend de Planejar assume B1. Frontend e backend alinham o refinamento de B2. Frontend de Orçamentos assume B3 com validação pelo contrato da API. B3 pode chegar primeiro. Cada entrega inclui um teste que falha no comportamento antigo.
3. **Homologar pelos caminhos normais.** Executar teste de serviço com modelo/leitor controlados, integração com banco e ranking para B1/B2, e Playwright do arquivo ao orçamento salvo. Em B3, conferir também prévia de impressão e material compartilhado. Validar novamente os papéis com e sem permissão de preço e empresas distintas.
4. **Liberar e observar.** Comparar quantos pedidos só com anexo ficam sem chaves, quantos perdem dados ao refinar e se há divergência entre prévia e valor salvo. Usar contagens sem conteúdo dos documentos. Se a busca piorar ou houver divergência de preço, reverter o incremento afetado e conservar os rascunhos. Encerrar cada defeito com referência ao teste, resultado de homologação e versão liberada.

[fluxo]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/backend/src/modules/planejamento/application/planejamento.service.ts#L54-L129
[nota]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/backend/src/modules/planejamento/domain/ferramentas.ts#L238-L246
[servico]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/frontend/lib/servico.ts#L176-L263
[ferrtest]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/backend/src/modules/planejamento/application/planejamento.ferramentas.test.ts
[buscatest]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/frontend/e2e/busca.spec.ts
[pagina]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/frontend/app/%28app%29/projetar/page.tsx
[perguntas]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/frontend/app/%28app%29/projetar/PerguntasDoPedido.tsx#L18-L37
[montador]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/frontend/components/MontadorOrcamento.tsx
[total]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/backend/src/modules/acervo/domain/orcamento.ts#L128-L145
[detalhe]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/frontend/app/%28app%29/historicos/%5Bid%5D/DetalheOrcamento.tsx
[orctest]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/frontend/e2e/orcamentos.spec.ts
