# TRAÇO · Do pedido da construtora ao orçamento técnico

**Mapa de implementação · 7 de dezembro de 2026 · proposta para execução.** A entrega está completa quando uma construtora consegue enviar um projeto, orçar com acervo próprio ou comum, conferir materiais, mão de obra e preços por serviço e emitir a revisão que aprovou. Uma empresa recém-cadastrada deve conseguir percorrer o mesmo caminho.

**Por onde começar.** Corrigir a busca com anexos, montar um gabarito pequeno e fechar uma obra-piloto do pedido até o PDF. O piloto proposto é um galpão com um serviço de piso mensurável. Ele permite conferir cada conta antes de ampliar disciplinas, formatos de entrada e fornecedores. Os defeitos da versão atual têm reprodução e aceite no [mapa de correções](MAPA-CORRECOES-ORCAMENTO.md).

## 1. Ponto de partida

Leitura do código em `main`, commit `b7715c9`. A presença de um módulo indica implementação no repositório. A carga do banco, os serviços externos e a disponibilidade em produção precisam ser verificados na homologação.

| Parte do fluxo | O que reaproveitar | O que entregar |
|---|---|---|
| Pedido novo | Planejar aceita texto, PDF textual, CSV, Excel, TXT, Markdown e ditado pelo microfone. Há extração alternativa se o assistente estiver indisponível. | Ler os anexos antes de selecionar referências. Unificar as medidas e suas evidências. Aceitar áudio gravado e documentos digitalizados. |
| Acervo próprio | Importação técnica de pastas e planilhas, vínculos de arquivos, revisão, índice e busca por empresa. A tabela de preços e os fornecedores já têm telas de importação. | Dar à construtora uma jornada pela interface para subir obras históricas completas, conferir a interpretação e torná-las pesquisáveis. Distinguir importar uma obra de anexar um arquivo a um pedido. |
| Acervo comum | Ranking e comparação de obras revisadas. A consulta de obras é filtrada pela empresa ativa. | Criar um catálogo de obras-modelo com origem e versões e torná-lo utilizável por uma empresa sem histórico. |
| Quantidades | Estatísticas históricas e taxas por m². Ferramentas do assistente para área, volume, perímetro, fôrma, aço e conversão. | Gerar linhas persistidas a partir das medidas do projeto e das composições. Identificar materiais, horas por especialidade, equipamentos e serviços auxiliares. |
| Custos | Preços históricos e de fornecedores, cálculo de BDI, importador e serviço interno de consulta ao SINAPI. | Resolver preço por linha, conectar o SINAPI e um provedor externo quando habilitado. Identificar cobertura, ausência e origem de cada preço. |
| Orçamento | Rascunho editável, referências, estados de revisão e impressão em PDF. A exportação CSV/XLSX atual entrega referências. | Gravar a memória de cálculo junto à versão aprovada. Gerar PDF e, para conferência, planilha do próprio orçamento com as mesmas linhas e totais. |

Os planos anteriores descrevem a revisão humana, a busca e o trabalho do assistente. A base SINAPI e as funções de cálculo que aparecem como futuras no plano de IA já existem no código. A ligação delas às linhas persistidas é a entrega pendente. [Planejamento do MVP][mvp] · [Plano da busca][busca] · [Plano de IA][ia] · [Importação de preços][precos] · [Serviço SINAPI][sinapi]

## 2. Mapa das entregas e dependências

```mermaid
flowchart TD
    G["E0 · Gabarito e regras do piloto"]
    B["B1 e B2 · Busca e continuidade"]
    T["B3 · Exibição de totais"]
    P["E1 · Pedido com medidas e evidências"]
    A["E2 · Importação privada e obras-modelo"]
    Q["E3 · Serviços, quantidades e composições"]
    C["E4 · Preços por fonte e data"]
    O["E5 · Rascunho, revisão e emissão"]
    X["E6 · Áudio enviado, OCR e plantas"]
    V["E7 · Piloto completo e liberação"]
    G --> P
    G --> A
    G --> C
    B --> P
    P --> Q
    A --> Q
    Q --> O
    C --> O
    T --> O
    P --> X
    O --> V
    X --> V
```

**Como ler o mapa.** E0 a E7 são entregas propostas. B1 a B3 são defeitos detalhados no [mapa de correções](MAPA-CORRECOES-ORCAMENTO.md). BDI significa Benefícios e Despesas Indiretas. O SINAPI é o Sistema Nacional de Pesquisa de Custos e Índices da Construção Civil.

**Ordem de trabalho.** Dados e preços podem preparar E2 e E4 enquanto Planejar corrige B1/B2 e implementa E1. A correção de totais B3 pode sair em paralelo. E5 pode ser demonstrada com texto, PDF textual ou CSV assim que E3 e o primeiro caminho de preço de E4 fecharem. A cobertura de áudio enviado, digitalizações, catálogo completo do piloto e cotação externa compõem o aceite final em E7.

### Agentes Claude

Usar o modelo explícito `claude-opus-5.5` em cada despacho. É o identificador definido no projeto para os agentes de desenvolvimento. O Maestro atribui um lote por vez a cada autor, com até três autores trabalhando em paralelo e um revisor independente por lote. O limite de 300 créditos por lote é o teto já documentado pelo projeto. [Papéis e esforços no repositório][papeis] · [Gerador de perfis][gerador]

| Agente | Esforço | Área de trabalho e entrega |
|---|---|---|
| `traco-maestro` | `medium` | Ordena a fila abaixo. A cada despacho registra a base de código, a entrada recebida, o dono de cada arquivo compartilhado e o cenário de aceite. O orçamentista valida coeficientes, tolerâncias e premissas de E0. |
| `traco-planejar` | `high` | Cuida do pedido consolidado, da busca e das regras de medição em `backend/src/modules/planejamento/`. Entrega às equipes de dados e interface resultados estruturados com unidade e origem. |
| `traco-dados` | `high` | Cuida do acervo, das composições, das fontes de preço e das revisões persistidas. Atua em `acervo/`, `sinapi/`, `exportacao/` e nas migrações Prisma do lote. Entrega contratos com decimais, origem e vigência. |
| `traco-identidade` e `traco-busca` | `high` e `medium`, respectivamente | Identidade define acesso por empresa e políticas de banco. Busca seleciona candidatos privados/comuns e revalida a origem. Dados e Identidade combinam um único autor por migração. |
| `traco-arquivos` | `medium` | Cuida de uploads, transcrição e trabalhos assíncronos em `backend/src/modules/pedidos/` e `backend/src/worker/`. Entrega ao Planejar campos, evidências e falhas de leitura. |
| `kirocrew-worker` com missão de **Interface**, **Processamento** ou **Indexação** | `medium` | São missões distintas do perfil genérico. Interface atua nas telas e bibliotecas em `frontend/`. Processamento responde pelo leitor Python em `workers/processamento/`. Indexação cuida do índice e da reindexação em `indexador/`. Cada instância recebe uma única missão e os arquivos correspondentes. |
| `traco-paridade` e `kirocrew-worker` com missão de **Teste de interface** | `medium` | Paridade prepara gabaritos, testa contratos e confronta resultados da API em `backend/test/`. Teste de interface usa contexto próprio e escreve os cenários de `frontend/e2e/`. Ambos comparam a entrega dos autores com o gabarito independente. |
| `traco-revisor` e `traco-integrador` | `medium` | O revisor lê o diff, usando `high` em RLS, isolamento, segredos ou infraestrutura. O integrador roda os serviços reais em ambiente de teste, verifica contratos entre módulos e registra o resultado ao fechar cada etapa. |

Os nomes `traco-*` vêm do gerador do repositório. No Kiro, quando os perfis ainda não estiverem disponíveis, o preparo previsto é executar `python3 .kiro/agentes/gerar.py` no checkout, com os perfis-base do Kiro Crew instalados. As missões do perfil genérico são atribuídas no texto do despacho. O escopo funcional deste trabalho é E0–E7 e B1–B3. O plano histórico de migração serve como referência para os papéis.

### Fila de implementação

O **dono** responde pelo resultado da linha. Quando a entrega atravessa módulos, a coluna de repasse indica quem implementa o trecho seguinte. O Maestro distribui essas partes em lotes sucessivos quando houver mais de três autores ou quando E2 e E4 precisarem de Dados ao mesmo tempo.

| Etapa e dono | Primeiro trabalho e repasse | Evidência para encerrar |
|---|---|---|
| **E0 · Gabarito** — Paridade | Com o orçamentista, montar o caso de piso e as três empresas fictícias. Entregar as medidas, preços, resultados esperados e documentos equivalentes a Planejar, Dados e Teste de interface. | Recalcular à mão 100 m³, 50 h e R$ 32.000,00 de custo direto. Guardar o caso sem preço de mão de obra. |
| **E1 · Pedido revisável** — Planejar | Partir do gabarito e das correções B1/B2. Arquivos entrega a extração, Planejar consolida campos e revisão, Interface conecta confirmação e refinamento. | Paridade e Teste de interface comparam o pedido digitado, PDF e CSV até as referências gravadas. Responder apenas a UF preserva a área. |
| **E2 · Base privada e comum** — Dados | Com E0, Dados entrega o modelo versionado e a importação. Identidade testa o acesso. Em seguida, Busca e Indexação ligam a descoberta dos candidatos, e Interface entrega a tela de carga e seleção da base. | Empresa vazia orça com a obra-modelo. A e B consultam o catálogo e só conseguem abrir, salvar ou exportar suas próprias referências privadas. |
| **E3 · Quantidades e horas** — Planejar | Com E1 e E2, Dados expõe coeficientes e composições versionadas. Planejar calcula serviços, insumos e horas. Interface leva resultados e justificativas ao montador. | Paridade verifica o gabarito, a composição com filho, a perda aplicada uma vez e a verba fixa quando a área dobra. |
| **E4a · Tabela própria** — Dados | Após E0, implementar a escolha de fonte por código, unidade e vigência na data-base. Entregar a Planejar o contrato de preço por linha. | Duas vigências, preço futuro, zero confirmado e preço ausente produzem os resultados esperados. |
| **E4b · SINAPI** — Dados | Reusar o contrato de E4a e o serviço SINAPI existente. Planejar integra a consulta ao assistente e ao orçamento com UF, mês e regime. | Testar composição filha, competência ausente, origem rastreável e restrição de preço por permissão. |
| **E4c · Cotação por API** — Dados | A partir do contrato de E4a, implementar o adaptador e respostas gravadas. A homologação real depende do provedor e das credenciais escolhidos. Interface exibe a fonte usada e as pendências. | Indisponibilidade e valor vencido acionam a política da empresa. Uma nova cotação preserva os valores emitidos anteriormente. |
| **E5 · Emissão** — Dados | Receber de E3 as linhas calculadas, de E4 os preços e de B3 a convenção de cobertura. Dados grava a revisão e gera a planilha. Interface fecha revisão, impressão e PDF. | Teste de interface compara a versão salva, o PDF e a planilha, inclusive depois de mudar a tabela de preços. |
| **E6 · Novos formatos** — Arquivos | Com o contrato de E1, Processamento entrega OCR e coordenadas de página. Arquivos valida formatos e transcrição, e Interface permite enviar áudio e conferir medidas no desenho. | Rodar os arquivos de áudio, PDF misto, digitalização ilegível e planta sem escala descritos em E6. Guardar o resultado por formato. |
| **E7 · Piloto completo** — Integrador | Reunir E0–E6 e B1–B3. Paridade compara as contas, Teste de interface percorre a jornada e o orçamentista confere uma segunda obra. | Entregar matriz de aceite, tempo medido, divergências por serviço, custos pendentes e resultado da leitura dos orçamentos antigos. |

**Primeiros despachos.** Distribuir E0 a Paridade, a reprodução de B1 a Planejar e B3 à Interface. Assim que o gabarito estiver pronto, Dados pode começar E2 enquanto os demais corrigem o fluxo do pedido. As instruções específicas de reprodução ficam na [fila de correções](MAPA-CORRECOES-ORCAMENTO.md#agentes-claude).

**Instrução inicial para o Maestro**

```text
Agente: traco-maestro
Modelo: claude-opus-5.5
reasoning_effort: medium
Leia os dois mapas de orçamento em docs/ e confira a revisão atual do checkout.
Distribua E0 para traco-paridade, B1 para traco-planejar e B3 para uma sessão de Interface.
Para cada lote, registre dono, arquivos, dependências, próximo destinatário e cenário de aceite.
Ao receber o resultado, encaminhe o mesmo commit a um testador independente e o diff ao revisor.
Atualize a fila com o que passou, o que precisa de correção e quais etapas já podem começar.
```

**Exemplo de despacho para um autor**

```text
Agente: traco-planejar
Modelo: claude-opus-5.5
reasoning_effort: high
Lote: E3, serviço de piso. Ler E3 e o gabarito da seção 5.
Entrada: medidas confirmadas de E1 e composição versionada de E2, com coeficientes aprovados em E0.
Área: backend/src/modules/planejamento/ e respectivos testes de unidade.
Entrega: linhas de material e horas com fórmula, unidade e origem para o agente Dados persistir.
Aceite: reproduzir 100 m³ e 50 h. Dobrar a área dobra o consumo proporcional e preserva a verba fixa.
Devolver ao Maestro a revisão testada, os arquivos alterados, o comando e resultado dos testes e as pendências.
```

## 3. Etapas executáveis

### E0 · Fixar o gabarito e as regras do piloto

O orçamentista da construtora e a equipe de testes conduzem esta etapa. Levantar um pedido, uma planilha de conferência e uma obra de referência cujo uso foi autorizado. Criar equivalentes fictícios para os testes do repositório. Registrar tipologia, etapa, medidas, unidades, coeficientes, preços com data-base, regras de perda, BDI e exclusões. Medir quanto tempo o processo atual leva até um primeiro orçamento revisável.

**Saída e aceite.** O orçamentista consegue refazer o gabarito à mão. QA tem três empresas de teste, duas com acervos privados diferentes e uma vazia, uma obra-modelo e pedidos equivalentes em texto, PDF e CSV. Registrar a cobertura desejada por disciplina e a tolerância dos itens estimados antes de avaliar o piloto. Para contas determinísticas valem os resultados decimais acordados até a precisão de apresentação.

### E1 · Tornar os dados do projeto reutilizáveis

A entrega reúne as equipes de Planejar, de pedidos e de frontend. Aplicar B1/B2. Materializar o resultado da leitura num pedido revisável com tipologia, local, dimensões, áreas, elementos, especificações, unidades e lacunas. Para cada medida guardar o valor original, a unidade, o valor normalizado e a origem disponível (página, aba/linha, trecho de texto ou intervalo de áudio). Separar informação declarada, extraída e inferida.

- Permitir ao usuário confirmar ou corrigir valores. Duas alturas conflitantes geram uma pergunta com as duas fontes. Uma resposta corrige o campo e invalida os cálculos dependentes.
- Reusar o mesmo pedido confirmado para ranking, quadro de materiais e geração do orçamento. Após novo envio, refinamento, recarga ou repetição da requisição, identificar a revisão usada e evitar duplicatas. Arquivos enviados só para a conversa continuam fora do acervo histórico. Definir retenção dos originais com a empresa se a persistência for necessária para reabrir a evidência.
- Reaproveitar o processamento existente e sua alternativa em indisponibilidade da IA. Informar quando leitura parcial, formato ou limite impede extrair o dado.

**Aceite.** Texto, PDF e CSV com o mesmo memorial produzem as mesmas medidas confirmadas e referências compatíveis. Responder só a UF conserva as medidas anteriores. Alterar a espessura atualiza apenas os resultados que dependem dela. [Entrada do Planejar][entrada] · [Orquestração da busca][assistente]

### E2 · Disponibilizar o acervo privado e o catálogo comum

A entrega envolve o acervo, o indexador e a tela de Obras. Entregar dois caminhos para uma conta nova.

1. **Carregar obras próprias.** Na tela de Obras, receber os arquivos de uma obra ou de um lote. Exibir prévia, associar colunas a campos, unidades e disciplinas, apontar linhas com erro e permitir aprovação. Reaproveitar o importador, a fila de revisão e o indexador. Registrar arquivo, revisão e linha. Reenviar o mesmo lote deve permitir retomar o processamento sem duplicar itens.
2. **Começar pelo acervo comum.** Publicar obras-modelo curadas em catálogo separado com tipologia, região, faixa de porte, data, quantitativos, fatores de consumo, unidade, origem, autorização de uso e versão. Definir quem pode publicar ou retirar uma versão. Orçamentos privados de clientes só entram no catálogo mediante um processo explícito de preparação e autorização. A referência comum deve ser legível pelas construtoras e editável apenas pela curadoria.
3. **Escolher e rastrear a base.** Oferecer “minhas obras”, “base comum” e “ambas”. Mostrar de onde veio cada referência, os critérios comparados e os dados ausentes. Na busca combinada, a ordem proposta dá preferência a referências privadas compatíveis e complementa a seleção com o catálogo identificado. Se nenhuma obra for comparável, permitir iniciar pelos serviços e pelas composições disponíveis ou informar quais dados faltam.
4. **Preservar o isolamento.** Manter as políticas de acesso por linha (RLS) e os vínculos compostos das tabelas privadas. Dar ao catálogo comum tabelas ou projeções e índice de leitura próprios. Revalidar acesso no Postgres ao detalhar, salvar e exportar uma referência. Gravar a versão da obra-modelo usada. A indisponibilidade de um índice deve aparecer como falha daquela fonte.

**Aceite.** Uma conta vazia conclui o orçamento de teste com a base comum. A e B veem a mesma referência pública. Nenhuma das duas consegue abrir por ID, encontrar pelo índice ou exportar dados privados da outra. Uma obra importada só entra nas sugestões após revisão. Retirar um modelo da busca preserva a referência em orçamentos já emitidos. [Importação de obras][importar] · [Acesso às referências][referencias] · [Modelo de dados][schema]

### E3 · Transformar escopo e medidas em serviços, materiais e horas

O backend de planejamento implementa as regras validadas pelo orçamentista. Organizar o projeto por etapa, serviço e elemento. Para cada serviço associar uma regra de medição e uma composição versionada da construtora ou de base comum. Começar pelo serviço de piso do gabarito. Acrescentar fundação, estrutura, fechamentos, cobertura e instalações por tipologia à medida que houver regra e composição conferidas.

| Decisão do cálculo | Comportamento da aplicação |
|---|---|
| Medida direta disponível | Quantificar pelas dimensões, unidades e deduções confirmadas. Guardar fórmula, parâmetros e resultado. |
| Uso de indicador histórico | Só extrapolar com denominador pertinente ao serviço, como área de piso, volume de concreto ou número de peças. Mostrar obras usadas, indicador, amostra e dispersão disponíveis. Um custo fixo de mobilização exige regra própria. |
| Composição por unidade de serviço | Multiplicar o quantitativo pelos coeficientes de material, horas por especialidade, equipamento e serviços auxiliares. Expandir composições filhas com detecção de ciclos e agregar insumos equivalentes por unidade. Tratar perdas conforme sua origem para evitar aplicá-las duas vezes. |
| Dado insuficiente | Registrar a pendência e indicar qual medida, especificação, composição ou produtividade permite avançar. Manter o valor sugerido distinguível do confirmado. Prazo e tamanho de equipe exigem jornada, produtividade e premissas de execução próprias. |

Usar funções decimais no servidor. Persistir o resultado por serviço, inclusive quando o assistente aciona o cálculo em conversa. Selecionar se o custo vem da composição fechada ou da soma dos filhos para evitar dupla contagem. Exibir no painel a alternativa histórica, a opção escolhida e a justificativa de ajustes manuais. Uma revisão da medida recalcula só os serviços afetados e pede conciliação se houver uma edição manual.

**Aceite.** O exemplo numérico da seção 5 fecha em quantidade, horas e centavos. Duplicar a área com espessura constante dobra concreto e horas proporcionais. Mobilização fixa continua uma verba. Incompatibilidade de unidade, ciclo ou coeficiente ausente gera pendência localizada. [Cálculos existentes][calculos] · [Agregação histórica][materiais] · [Montador atual][montador]

### E4 · Precificar cada linha e integrar as fontes

A equipe do acervo de preços mantém as regras junto às equipes de integrações e de planejamento. Criar um resolvedor de preço que receba insumo/serviço, unidade, empresa, local, data-base, regime aplicável e fontes habilitadas. Devolver valor, moeda, unidade, fonte, data de vigência, identificação da tabela/cotação e motivo da escolha. Tratar igualdade de código e unidade antes de sugerir um vínculo por descrição. Valores ambíguos seguem para revisão.

| Incremento | Entrega e teste decisivo |
|---|---|
| E4a · Tabela da construtora e fornecedores | Reusar importação e revisão atuais. Aplicar a prioridade configurada e a última vigência elegível na data do orçamento. Testar dois fornecedores, preço futuro, unidade divergente, zero confirmado e item sem preço. |
| E4b · Referência SINAPI | Ligar o serviço existente ao Planejar e ao resolvedor. Consultar código, UF, mês, regime e composição analítica. Exibir a competência escolhida e qualquer defasagem. Homologar carga real pelo importador existente. Sem dado para aquela região/regime, registrar lacuna ou usar a próxima fonte autorizada pela empresa. |
| E4c · Cotação externa | Selecionar uma API com cobertura da região, códigos, unidades, preço e data compatíveis. Confirmar credenciais, condições de uso, limites e custo antes de ativar o provedor real. Implementar um adaptador com tempo limite, repetição limitada, cache com validade e identificação do fornecedor. Testar com respostas gravadas e homologar uma consulta real autorizada. |

**Regra proposta para o piloto.** Ajuste aprovado pelo orçamentista prevalece na sua revisão. Para os demais itens, a construtora define a ordem entre tabela própria, fornecedor, cotação externa e SINAPI. Sugerir inicialmente tabela própria vigente e fornecedor preferencial, seguidos de referência pública quando disponível. Identificar valor histórico ou estimativa expressamente aceita. Uma fonte indisponível cede à próxima habilitada, com aviso de origem. A política deve poder ser vista no orçamento.

**Aceite.** Toda linha precificada informa origem, unidade e vigência. Preço ausente fica pendente. Preço zero confirmado conta como precificado. Um orçamento anterior conserva seus valores após nova cotação, mudança de tabela ou reimportação SINAPI. “Atualizar preços” mostra as diferenças e origina nova revisão. Usuários sem `preco:ver` continuam podendo trabalhar apenas com os dados autorizados. [Importação de tabelas][precos] · [Consulta de preços privados][precosdb] · [Importador SINAPI][carga]

### E5 · Revisar o orçamento e emitir o documento técnico

A equipe de orçamento e frontend implementa a emissão, com conferência independente dos valores e do documento. Levar o resultado de E3/E4 ao rascunho editável existente. Mostrar árvore por etapa e serviço, insumos, unidade, quantidade, preço, custo direto, parcela de mão de obra, equipamentos, subtotais, BDI e total. Mostrar a cobertura em linhas precificadas/total e a lista de pendências. Cobertura parcial precisa estar visível também na impressão, na cópia e no compartilhamento.

- Distinguir orçamento preliminar e revisão técnica aprovada. Permitir salvar trabalho incompleto. Na emissão, tornar explícitos o escopo coberto, as exclusões e o estado das pendências. Um parecer preliminar com parte do escopo precificada precisa ser identificável como tal.
- Gerar PDF com identificação do projeto, local e data-base, versão, responsável pela revisão, escopo, premissas, memória de cálculo, composição, fontes, custos diretos, BDI quando aplicável e pendências. Proteger preços na tela, na API e no arquivo. Gerar CSV/XLSX do orçamento salvo, mantendo disponível o exportador de referências.
- Guardar uma cópia dos valores, coeficientes, versão da fórmula, fontes e ajustes no momento da emissão. A impressão posterior lê essa revisão. Gerar em transação com chave de idempotência. Se houver edição concorrente, pedir conciliação da revisão divergente.

**Aceite.** A soma do PDF e a da planilha coincidem com a revisão salva, inclusive após editar preços no catálogo. O usuário localiza como uma quantidade foi calculada e quem a ajustou. Um preço faltante aparece como pendência em todos os canais. Orçamentos antigos abrem com os dados que de fato possuem. [Persistência dos rascunhos][entrada] · [Cálculo do orçamento][total] · [Ficha e impressão atuais][pdf]

### E6 · Completar os formatos de entrada

As equipes de processamento, pedidos e frontend integram os novos canais. Evoluir em paralelo a E3/E4 assim que o contrato de evidências de E1 estiver estável.

| Canal | Implementação e aceite |
|---|---|
| Áudio enviado | Manter o ditado. Acrescentar upload de MP3, M4A e OGG/Opus usados nos arquivos de voz do piloto. Validar conteúdo, duração e tamanho, converter para o formato do transcritor e devolver transcrição editável em português. Fala ambígua entre “quinze” e “cinquenta” requer confirmação. Testar arquivo real de cada formato, cancelamento e transcritor indisponível. |
| PDF digitalizado e misto | Extrair primeiro o texto nativo, aplicar reconhecimento óptico de caracteres (OCR) às páginas que precisam e preservar página, trecho e incerteza. Evitar duplicar uma tabela presente como texto e como imagem. Testar um memorial digitalizado, um PDF misto e uma página ilegível. |
| Plantas e medidas gráficas | Para quantidades que dependem do desenho, apresentar página, cota, dimensão e elemento propostos para conferência. Começar com plantas cotadas do piloto. Validar escala e unidade com uma medida conhecida antes de medir pelo desenho. Planta sem escala ou ilegível deve solicitar uma dimensão. Definir e medir a tolerância da medição com o orçamentista. |

Usar o worker atual onde possível, com processamento em segundo plano para arquivos demorados, progresso, cancelamento e retomada. Registrar custo e latência por documento no piloto para orientar a escolha dos provedores. [Leitor de arquivos][leitura] · [Ditado atual][voz]

### E7 · Homologar e liberar por construtora

A equipe de testes, a de operação e o orçamentista conduzem a homologação. Aplicar migrações aditivas primeiro em banco descartável, depois em homologação com cópia autorizada ou dados sintéticos. Validar reprocessamento, revisão antiga e separação das empresas com o papel de runtime. Ativar por empresa o novo montador e os provedores opcionais. Em caso de erro, interromper novas gerações por essa via e manter disponível a leitura das revisões já gravadas.

Pilotar com um orçamento de escopo conhecido e depois com uma obra não usada para ajustar as regras. Medir tempo até o primeiro rascunho revisável, divergência de quantitativo por serviço, horas de mão de obra, percentual de itens com fonte/data, pendências por tipo e diferença entre estimativa e orçamento revisado no mesmo escopo/data. Registrar denominador e motivo dos desvios. Publicar valores observados junto à baseline e à tolerância definida em E0. Executar também a matriz da seção 5.

## 4. Contratos e migração

| Informação a persistir | Granularidade e compatibilidade |
|---|---|
| Pedido e evidência | Identificador da empresa e da revisão, valor declarado/revisado, unidade original e normalizada, localização na fonte, responsável pelo ajuste e campos pendentes. Limitar os dados enviados aos serviços de processamento aos necessários ao pedido. |
| Obra, serviço e composição de referência | Tipo de origem (privada ou comum), identificador e versão. Composição pertence à empresa ou a um catálogo publicado. Registrar coeficiente, unidade e produtividade na revisão orçada. Preservar os vínculos privados já existentes. |
| Linha orçada | Serviço pai, categoria, critério de medição, quantidade calculada e adotada, fórmula, origem e motivo do ajuste. Registrar insumos e serviços filhos. Um identificador de geração permite repetir uma solicitação interrompida. |
| Preço e revisão | Preço unitário decimal ou ausência, fonte, vigência, região/regime, base de encargos, ajustes, critérios de arredondamento e BDI. Registrar totais e pendências consistentes com as linhas. |

Evoluir o schema Prisma e o OpenAPI junto de cada entrega. Criar migrações após `5_sinapi` com identificadores livres no momento da implementação. Adicionar campos opcionais ou tabelas filhas, preservar a leitura dos registros antigos, popular vínculos recuperáveis e só então tornar obrigatórios os campos do fluxo novo. Gerar a revisão histórica a partir de dados disponíveis, com indicação de origem legada quando faltar evidência. Validar gravação sob RLS, falha no meio da transação, concorrência e repetição de importação. Neste planejamento, todas as mudanças de banco são propostas. [Schema atual][schema] · [Migrações existentes][migracoes] · [Contrato da API][api]

## 5. Gabarito e aceite de ponta a ponta

**Exemplo fictício para teste automatizado.** Escopo restrito à concretagem de um piso de 1.000 m² e 0,10 m de espessura. A composição de teste consome 1 m³ de concreto e 0,5 h de mão de obra por m³ de serviço. Ela usa perda zero, concreto a R$ 300,00/m³ e mão de obra a R$ 40,00/h. Esses coeficientes servem ao teste de software.

| Resultado a conferir | Conta esperada |
|---|---|
| Quantidade e materiais | 1.000 m² × 0,10 m = 100 m³ de serviço. 100 × 1 = 100 m³ de concreto. |
| Mão de obra | 100 m³ × 0,5 h/m³ = 50 h. |
| Custo direto | Concreto R$ 30.000,00 + mão de obra R$ 2.000,00 = R$ 32.000,00. |
| BDI no gabarito | Com apenas a parcela de lucro em 10% e as demais em zero, preço final de R$ 35.200,00. Mostrar o BDI aplicado uma vez. |
| Falta o preço da hora | Manter as 50 h, registrar uma pendência e exibir **subtotal conhecido de R$ 30.000,00**. O preço final completo permanece em aberto. |

| Cenário de homologação | Evidência que encerra o caso |
|---|---|
| Empresa vazia, PDF do memorial, catálogo comum | Do upload ao PDF aprovado. Medidas citam página, serviços citam modelo, insumos citam composição e preços citam fonte e data. |
| Empresa com base privada, outra empresa e fonte comum | O modo de busca respeita a seleção. Nenhuma exposição cruzada em lista, detalhe, API, PDF ou planilha. |
| Texto, CSV, Excel, PDF digitalizado e áudio do mesmo projeto | Após revisar as extrações, todos reproduzem os números do gabarito. Campos ambíguos e trechos ilegíveis aparecem na revisão. |
| Projeto fora das tipologias do catálogo | Permite descrever os serviços conhecidos, registrar itens sem composição e acrescentar medidas. A cobertura do orçamento indica o que falta. |
| Falha de provedor, preço vencido, item sem correspondência | Outras fontes autorizadas continuam disponíveis. A linha indica a origem escolhida ou a pendência e o usuário consegue salvar. |
| Correção de medida, concorrência e nova tabela | A revisão nova explica a diferença. A anterior continua reprodutível, inclusive em PDF. Repetir o envio não cria cópias. |
| Orçamentos legados, usuário sem preço e serviço auxiliar | Registros antigos abrem. A permissão vale em todos os canais. Composição com filho não duplica custo. |

**Decisões para abrir o piloto.** Produto e a construtora escolhem a tipologia, o conjunto autorizado de obras-modelo e a abrangência do primeiro orçamento. O orçamentista valida catálogo, produtividade, perdas, encargos, BDI e tolerâncias. A equipe de integrações confirma cobertura, custo, direitos de uso e credenciais da primeira API. Essas escolhas permitem preparar o piloto com arquivos fictícios antes de contratar serviços.

[mvp]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/docs/PLANEJAMENTO-MVP.md
[papeis]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/.kiro/steering/migracao-nest.md
[gerador]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/.kiro/agentes/gerar.py
[busca]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/docs/PLANO-BUSCA-SEMELHANCA.md
[ia]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/docs/PLANO-IA-CONSTRUCAO.md
[precos]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/docs/importacao-precos.md
[sinapi]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/backend/src/modules/sinapi/sinapi.module.ts
[entrada]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/frontend/lib/servico.ts
[assistente]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/backend/src/modules/planejamento/application/planejamento.service.ts
[importar]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/backend/src/comandos/importar-obra.ts
[referencias]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/backend/src/modules/planejamento/infra/planejamento-postgres.ts
[schema]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/backend/prisma/schema.prisma
[calculos]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/backend/src/modules/planejamento/domain/calculos.ts
[materiais]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/frontend/lib/materiais.ts
[montador]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/frontend/components/MontadorOrcamento.tsx
[precosdb]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/backend/src/modules/acervo/infra/precos-postgres.ts
[carga]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/backend/src/comandos/importar-sinapi.ts
[total]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/backend/src/modules/acervo/domain/orcamento.ts
[pdf]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/frontend/app/%28app%29/historicos/%5Bid%5D/DetalheOrcamento.tsx
[leitura]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/workers/processamento/processamento/leitura.py
[voz]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/frontend/lib/voz.ts
[migracoes]: https://github.com/RafaelProfMgz/traco-time/tree/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/backend/prisma/migrations
[api]: https://github.com/RafaelProfMgz/traco-time/blob/b7715c90ff9ca4b509581f66a36a5dff09eb1c78/docs/api/openapi.json
