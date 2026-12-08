# Plano de migração do backend para NestJS

O NestJS será a API pública do TRAÇO e ficará responsável por autenticação, autorização, regras de negócio, cache, acesso a dados, CRUD, integrações e orquestração dos processos assíncronos. O cálculo de similaridade com scikit-learn rodará em um contêiner FastAPI privado, com ciclo de deploy independente. A migração usará o PostgreSQL atual e acompanhará o contrato consumido pelo frontend.

## Requisito principal — Redundância e isolamento de falhas

A queda de um contêiner deve afetar somente a capacidade daquele serviço. Uma réplica saudável continua atendendo enquanto o orquestrador substitui a tarefa perdida. Se um serviço inteiro ficar indisponível, apenas as operações que dependem dele podem degradar. Cada operação que precisa gravar dados ou validar permissões deve falhar de forma explícita quando sua dependência essencial estiver indisponível.

### Topologia de referência

- Executar API NestJS, ranking FastAPI e consumidores críticos em **serviços ECS separados**, com ciclo de vida, limites de recursos e deploy próprios. Manter pelo menos duas tarefas para cada serviço crítico, distribuídas em duas zonas de disponibilidade, e capacidade suficiente para operar após a perda de uma tarefa.
- Distribuir o tráfego do NestJS pelo ALB e o do ranking por um endpoint interno que encaminhe chamadas às réplicas saudáveis. Cada tarefa terá sondas e encerramento gracioso próprios. A sonda da API deve permitir que ela continue recebendo tráfego durante falhas em dependências opcionais. Medir a saúde dessas dependências separadamente.
- Manter sessões, cache e trabalho pendente fora da memória dos contêineres. Usar SQS como fila durável, limitar concorrência por integração e configurar timeouts e circuit breakers para conter falhas. Aplicar retries limitados apenas em operações seguras ou idempotentes. Dimensionar o PostgreSQL para a soma dos pools das réplicas.
- Tratar dependências compartilhadas como parte da disponibilidade. Validar RDS Multi-AZ e reconexão após failover. Tratar o Redis como opcional e proteger o PostgreSQL contra picos quando o cache cair. O Meilisearch atual roda com uma tarefa. Para que a busca continue durante a perda dessa tarefa, comparar réplica consultável com índices reconciliados e serviço gerenciado de alta disponibilidade. Medir custo e defasagem antes de escolher.

### Comportamento esperado em falhas

| Falha | O que continua funcionando | Recuperação |
| --- | --- | --- |
| Uma tarefa NestJS | As rotas públicas continuam pelas tarefas saudáveis. Uma requisição em andamento na tarefa perdida pode precisar ser reenviada | ALB retira a tarefa e o ECS repõe a capacidade. Escritas com reenvio precisam ser idempotentes onde houver risco de duplicidade |
| Uma tarefa FastAPI de ranking | Planejar continua pela réplica saudável. Login, CRUD, busca e anexos seguem disponíveis | O endpoint interno retira a tarefa e o ECS sobe outra |
| Todo o serviço de ranking | Login, CRUD, busca, anexos e funções do Planejar que dispensam similaridade seguem operando | Similaridade responde com indisponibilidade explícita e prazo limitado, sem tratar a falha como resultado vazio |
| Worker ou indexador | A API continua atendendo. O trabalho pendente permanece na fila ou nos registros de indexação. A busca pode ficar defasada | Outra réplica assume quando aplicável. Reentrega e retomada são idempotentes |
| Redis | Leituras elegíveis consultam a fonte original com limites de concorrência | Reconectar e reaquecer o cache de forma gradual |
| Meilisearch | Rotas que consultam diretamente o PostgreSQL continuam. Busca e seleção de candidatos dependem de uma réplica disponível | Redirecionar para o índice saudável. Se todo o serviço cair, responder indisponibilidade apenas nas operações afetadas |
| PostgreSQL | Rotas independentes de dados permanecem disponíveis. Operações que exigem acesso a dados ou confirmação de permissões falham explicitamente durante a troca | RDS promove a instância de contingência. A aplicação descarta conexões inválidas, reconecta e verifica o estado antes de repetir escritas |

## Ponto de partida

O [OpenAPI versionado](api/openapi.json) da base deste plano descreve 44 operações em 38 caminhos. Além da API pública, o backend Python mantém tarefas de importação, extração e indexação. A migração precisa cobrir esses caminhos operacionais e os dados gerados por eles.

| Domínio | Contrato ou código atual | Destino |
| --- | --- | --- |
| Saúde | `/health`, `/health/ready` | NestJS, preservando as sondas da infraestrutura |
| Identidade e acesso | `/auth/me`, `/planos`, `/empresas`, `/membros` | NestJS com Firebase Admin, permissões e auditoria |
| Acervo e orçamentos | `/obras`, `/referencias`, `/propostas`, `/orcamentos` e seus subrecursos | NestJS com PostgreSQL |
| Histórico e anexos | Histórico, quantitativos, propostas e orçamento de obra, `/armazens`, `/fornecedores`, `/precos`, `/arquivos` | NestJS com PostgreSQL e S3 |
| Busca | `/busca/itens`, `/busca/textos`, `/busca/orcamentos`, `/busca/historico` | NestJS com Meilisearch |
| Planejamento | `/planejamento/semelhantes` e `/planejamento/assistente` | NestJS seleciona candidatos, chama o serviço de similaridade e compõe a resposta. NestJS também integra o Bedrock |
| Entrada do pedido | `/pedidos/arquivo`, `/pedidos/transcricao` | Rotas, validação e orquestração no NestJS. Parsing e inferência seguem a etapa de processamento técnico |
| Tarefas operacionais | SQS, indexadores, scripts de importação, extração e seeds | Processos NestJS para coordenação, escrita e indexação. Processadores técnicos isolados durante a transição |

Consulte [modelo de dados](modelo-de-dados.md), [isolamento por empresa](migrations/README.md), [documentação da API](api/README.md) e [busca de semelhantes](PLANO-BUSCA-SEMELHANCA.md) antes de portar cada módulo.

## Arquitetura proposta

```mermaid
flowchart LR
  Web["Frontend Next.js"] --> API["API pública NestJS"]
  Web --> Auth["Firebase Auth"]
  API --> Auth
  API --> DB["PostgreSQL com RLS"]
  API --> Cache["Cache compartilhado"]
  API --> Search["Meilisearch"]
  API --> S3["S3"]
  API --> Bedrock["Amazon Bedrock"]
  API --> Rank["FastAPI privado · scikit-learn"]
  API --> SQS["SQS"]
  SQS --> Worker["Worker NestJS"]
  Worker --> DB
  Worker --> S3
  Worker --> Search
```

- Estrutura final após o corte: API NestJS em `backend/`, com código em `src/`; serviços Python privados em `workers/similaridade/` e `workers/processamento/`; indexador em `indexador/`. Usar Node LTS e propor pnpm com lockfile próprio para o NestJS, preservando o gerenciador do frontend nesta migração.
- Organizar a API em módulos por domínio. Controllers traduzem HTTP, serviços aplicam as regras de negócio e repositórios executam consultas no contexto autorizado. Usar guards de identidade e permissão, DTOs validados e um filtro global para preservar o formato de erros do FastAPI. [Documentação do NestJS sobre migração de aplicações](https://docs.nestjs.com/migrating/spring-boot)
- Começar com `pg` e consultas parametrizadas nas áreas sensíveis ao RLS. Avaliar um ORM na fundação somente se o protótipo comprovar transações com o mesmo cliente, precisão decimal e compatibilidade com o esquema atual. A decisão vale também para workers que escrevem dados multiempresa.
- Usar cache compartilhado pelo NestJS para leituras selecionadas, com Redis como opção a validar em homologação. Meilisearch continua sendo índice de busca. PostgreSQL é a fonte de verdade para dados e permissões.

## Fase 0 — Registrar a referência e preparar a integração

1. **Inventariar contratos.** Gerar uma matriz das 44 operações do OpenAPI com método, caminho, permissões, status, campo de erro, paginação e cliente do frontend correspondente. Incluir o proxy `/api-traco`, uploads multipart, datas, precisão de decimais e downloads por URL assinada.
2. **Gravar cenários de referência.** Usar duas empresas fictícias, usuários com grupos distintos e dados de teste para verificar login, cadastro, permissões, busca textual, semelhança, criação e edição de orçamento, anexos e falhas de dependências. Registrar a versão dos fixtures, ordenação, latência p50/p95 e volume típico de candidatos.
3. **Inventariar processos e dados.** Mapear revisões Alembic, papéis do PostgreSQL, índices Meili e seus marcadores, buckets, filas e scripts de importação. Conferir o que cada processo executa de fato. O handler `processar_documento` do worker atual registra o recebimento, enquanto importação, extração e indexação também têm comandos próprios.
4. **Preparar a integração em `develop`.** Habilitar CI para PRs destinados a `develop` e adaptar a validação para a promoção `develop → main` do próprio repositório. Verificar no GitHub a política de merge, a proteção e a preservação da branch de integração depois da promoção. Associar a promoção à publicação na `main`, com homologação antes do deploy.

**Saída da fase.** Matriz de paridade, fixtures reproduzíveis, métricas medidas no legado e fluxo de integração validado.

## Fase 1 — Subir a fundação do NestJS em paralelo

1. **Criar a aplicação TypeScript.** Implementar configuração validada por ambiente, logging estruturado com ID de requisição, tratamento de erros, CORS, encerramento gracioso e sondas de saúde. Configurar lint, typecheck, testes, imagem Docker e CI.
2. **Integrar o ambiente local.** Subir o NestJS numa porta paralela no Compose e conectar Postgres, Meilisearch, MinIO, ElasticMQ e Firebase Auth Emulator. Usar `demo-traco` com Firebase Admin no modo local. Fora desse modo, a inicialização deve recusar as variáveis do emulador.
3. **Validar o contrato HTTP.** Implementar o filtro para `{"detail": ...}`, formato dos DTOs e geração do OpenAPI, incluindo `x-permissao`. Servir `/docs` e `/openapi.json` e preservar `/redoc` se o inventário indicar consumo. Comparar semanticamente OpenAPI e testar respostas reais, incluindo `204` sem corpo e casos de validação `422`.
4. **Separar papéis e migrações.** Conectar a API com o papel de runtime sem `BYPASSRLS`. Manter Alembic como executor único durante a coexistência. Testar atualização desde a revisão implantada e criação de banco novo antes de propor transferência das migrações.

**Saída da fase.** Aplicação NestJS executável ao lado do legado e primeiro conjunto de testes de contrato aprovado.

## Fase 2 — Migrar identidade, empresas e autorização

1. **Preservar a identidade Firebase.** Verificar os ID tokens, preservar os UIDs já vinculados, sincronizar usuários de forma idempotente e manter checagem de revogação conforme a configuração atual. Portar registro de login por sessão e auditoria de acessos negados.
2. **Aplicar contexto de empresa em toda transação.** Resolver `X-Empresa-Id` a partir do vínculo ativo e manter os mesmos comportamentos para zero, uma e várias empresas. Na conexão reservada para a transação, definir `app.firebase_uid`, `app.usuario_id` e `app.empresa_id` com escopo transacional. Reaplicar em nova transação, inclusive após commit ou rollback.
3. **Portar cadastro, planos e membros.** Implementar as operações do Firebase Admin, as regras de planos e permissões, a criação do administrador da empresa e os logs. Validar retries quando o Firebase já criou uma conta e a transação PostgreSQL falhou.
4. **Testar isolamento e concorrência.** Exercitar a reutilização de conexões por empresas diferentes, permissões removidas, vínculos inativos, seleção indevida de empresa e convites simultâneos. Executar os testes com o papel de runtime e Postgres real.

**Saída da fase.** Login e criação de empresa funcionam no frontend com o NestJS. Casos de isolamento, auditoria e autorização têm paridade comprovada.

## Fase 3 — Migrar dados, CRUD, busca e cache

1. **Transferir leituras e escritas por módulo.** Começar por obras, referências, histórico, armazéns e preços. Depois migrar fornecedores, revisões, orçamentos e itens. Cobrir ordenação, filtros, paginação, moeda e quantidades, FKs por empresa, criação e edição concorrentes.
2. **Migrar o ciclo de anexos.** Preservar autorização na criação, confirmação e leitura, chaves de objetos e expiração das URLs assinadas. Testar interrupção após upload, confirmação repetida e acesso a um documento de outra empresa.
3. **Migrar consultas ao Meilisearch.** Preservar filtros por empresa, paginação, índices e transformação dos resultados. Aplicar o filtro de empresa antes de expor resultados e revalidar no Postgres os registros que exigem autorização no nível da entidade.
4. **Adicionar cache progressivamente.** Usar cache-aside para consultas com ganho medido e escolher TTL por domínio. Incluir empresa, escopo de acesso, recurso, filtros e versão na chave. Operações de escrita invalidam chaves após o commit. Habilitar cache de dados mutáveis quando todos os escritores do domínio, incluindo importadores, participarem da invalidação. Em indisponibilidade do cache, consultar a fonte original. Validação de token, decisão de autorização e geração de URLs assinadas continuam no fluxo de cada requisição.
5. **Validar paridade de leitura e de escrita.** Comparar respostas de leitura nas duas APIs com os mesmos fixtures. Rodar escritas em bancos de teste separados ou restaurados da mesma base. Exercitar reenvio, rollback, invalidação e leitura imediatamente após atualização.

**Saída da fase.** CRUD, busca e anexos funcionam com o mesmo contrato. A suíte verifica isolamento tanto no banco quanto no cache e no índice.

## Fase 4 — Extrair o scikit-learn e migrar o Planejar

1. **Isolar o algoritmo em Python.** Portar o núcleo de `semelhanca.py`, do backend Python, para o contêiner privado com dependências travadas. Preservar padronização numérica, distância para lacunas, pesos, cobertura, arredondamento, desempate e o limite atual de oito resultados.
2. **Versionar a chamada interna.** Propor `POST /v1/ranquear` com chaves estruturadas do pedido e candidatos contendo identificador opaco e apenas atributos comparáveis. Retornar identificadores ordenados, notas, diferenças, campos ausentes e versão do algoritmo. Usar `null` na fronteira JSON para ausências. Limitar corpo e concorrência com base na medição da fase 0, preservando o conjunto de candidatos que o algoritmo usa para ajustar a escala.
3. **Concentrar a orquestração no NestJS.** Buscar candidatos no Meilisearch, carregar no PostgreSQL apenas referências autorizadas e chamar o FastAPI pela rede privada. O NestJS recompõe `obra`, `fator_faixa` e a resposta pública. O serviço privado recebe apenas valores para o cálculo e roda sem acesso ao PostgreSQL, Firebase, S3 ou rotas públicas.
4. **Migrar o assistente.** Portar o fluxo do Bedrock, a transformação de informações do pedido, as lacunas e os limites atuais. Na chamada ao ranking, definir timeout e resposta de indisponibilidade compatível com a API pública. Preservar distinção entre ranking vazio e falha de dependência.
5. **Comparar o ranking com casos congelados.** Rodar fixtures com dados ausentes, zero, campos constantes, diferenças de tipologia e fundação, empate, nenhum candidato e conjunto grande. Comparar lista, ordem, notas e explicações. Medir latência de serialização e cálculo na mesma massa usada pelo legado.

**Saída da fase.** O frontend usa o Planejar com o NestJS e a similaridade roda exclusivamente no contêiner FastAPI privado, com paridade demonstrada.

## Fase 5 — Migrar processamento de arquivos, indexação e filas

1. **Portar a entrada do pedido.** No NestJS, validar formatos e tamanho, controlar upload, tratar falhas e compor a resposta. Testar parsing de CSV, XLSX e PDF com os arquivos da referência, preservando valores calculados, páginas, linhas, codificação e erros atuais.
2. **Isolar transformações técnicas durante a transição.** Manter os parsers Python necessários num processo técnico temporário, separado do ranking. O NestJS controla autorização, estado e persistência. Na validação de paridade, decidir quais parsers passam para Node. A transcrição de áudio é da fase 7 (Amazon Transcribe Streaming) e não passa por esse processo.
3. **Migrar os comandos de operação.** Inventariar importação de obras, planilhas de gestão, extração de texto, seeds locais e reindexação. Transferir regras de vínculo, deduplicação e escrita para módulos ou comandos NestJS e reconciliar contagens e totais com os resultados do legado.
4. **Implementar o worker NestJS sem duplicar consumidores.** Preservar formato das mensagens SQS, política de visibilidade e DLQ. Confirmar a mensagem após sucesso durável. Validar reentrega e idempotência. Durante a troca, drenar o consumidor anterior antes de ativar o novo para a mesma função.
5. **Migrar a indexação com reconciliação.** Reaproveitar marcadores de indexação, validar IDs determinísticos e produzir índices de homologação separados. Comparar contagem por empresa, filtros e resultados. Trocar o índice ativo após validação e manter o índice anterior disponível para rollback durante a janela acordada.

**Saída da fase.** Upload, leitura de arquivo, transcrição, importação e reindexação funcionam pelo novo fluxo. Reprocessamento preserva os dados e converge para o mesmo índice.

## Fase 6 — Homologar, trocar o tráfego e desativar o legado

1. **Preparar o deploy em homologação.** Publicar imagens por SHA no ECR e configurar a API NestJS e o FastAPI privado no ECS. Manter somente a API pública atrás do ALB, liberar o tráfego ao ranking apenas para os clientes internos necessários e validar Secrets Manager, papéis IAM, logs e sondas. Atualizar também o Compose e o roteiro de EC2 caso ainda façam parte da operação.
2. **Validar com o frontend e medir a operação.** Executar o fluxo de cadastro, empresas, busca, Planejar, CRUD, anexos e transcrição de ponta a ponta. Comparar p95, erros, timeouts, atraso de fila e atualização dos índices com a referência. Validar também a configuração de proxy da Vercel e credenciais reais em homologação.
3. **Ensaiar migração e rollback.** Aplicar alterações compatíveis com as duas APIs antes da troca e manter alterações destrutivas para depois da janela de rollback. Guardar a imagem e a definição de tarefa do legado, o destino anterior do tráfego e o índice antigo. Ensaiar a reversão de tráfego com registros gravados pelo NestJS, a desativação do cache e a troca de consumidores com mensagens em andamento.
4. **Promover para `main`.** Após aprovação em `develop`, criar o PR de promoção. Efetuar a troca de tráfego com o mesmo endereço público, usando rollout controlado onde a infraestrutura suportar. Em cada etapa, acompanhar taxa de erro, latência, SQS/DLQ e resultado dos testes de acesso por empresa.
5. **Desativar o backend FastAPI público.** Encerrar a janela de observação somente após confirmar paridade, estabilidade e ausência de tráfego, jobs ou scripts dependentes do legado. Atualizar runbooks, OpenAPI, Compose, CI e documentação de deploy. Arquivar a cadeia histórica do Alembic se o executor mudar, com baseline que funcione tanto em banco existente quanto em banco novo.

**Saída da fase.** NestJS atende a API pública e as operações de negócio. O FastAPI de similaridade fica privado e pode ser publicado e revertido de forma independente.

### Teste de aprovação antes de promover para main

1. Gerar tráfego de leitura e escrita em homologação com duas empresas de teste. Encerrar uma tarefa por vez, incluindo NestJS, FastAPI, worker e indexador. Confirmar que as réplicas saudáveis absorvem o tráfego e que o ECS repõe a capacidade.
2. Indisponibilizar todo o ranking e, separadamente, o Redis e o Meilisearch. Conferir tempos de resposta limitados, manutenção das rotas independentes e recuperação sem reiniciar o restante do stack.
3. Simular failover do PostgreSQL e encerrar um worker com uma mensagem em processamento. Conferir reconexão, isolamento por empresa, retomada de tarefas e ausência de perda ou duplicação de escritas confirmadas.
4. Registrar janela de interrupção por operação, erros, p95, atraso de fila, tempo de reposição de réplica e capacidade remanescente. Acordar limites com base no tráfego medido na fase 0. Bloquear a promoção se a queda de um contêiner crítico derrubar o serviço inteiro, se uma falha se propagar para operações independentes ou se houver perda de dados.

## Fase 7 — Transcrição com Amazon Transcribe Streaming

Feita. O áudio gravado é transcrito pelo Amazon Transcribe Streaming, chamado pela API em `POST /pedidos/transcricao`. Nenhum reconhecimento de fala roda nos contêineres: o `faster-whisper` saiu do `workers/processamento`. O texto volta para o campo do pedido, para revisão antes de buscar obras ou gerar orçamento. O assistente Amazon Nova 2 Lite continua só interpretando o pedido depois da transcrição.

**Escopo.** Gravações concluídas, enviadas de uma vez e transcritas por streaming (HTTP/2). Sem bucket S3, sem tabela de tarefas, sem migração e sem job de limpeza: o áudio não é guardado em lugar nenhum. Sem provedor alternativo nem reversão para o Whisper. Fora do escopo: transcrição ao vivo no navegador, conversa por voz, síntese de fala e envio automático de propostas.

1. **Decisões fixas.** Idioma `pt-BR`. Região de `TRANSCRIBE_REGION`, que cai em `AWS_REGION`, depois em `BEDROCK_REGION` e por fim em `us-east-1`. O envio segue o tempo real, como na documentação da AWS (ela pede o fluxo o mais próximo possível do tempo real e o exemplo oficial de arquivo gravado também espera): um áudio de 5 minutos leva 5 minutos. Prazo da chamada em `TRANSCRIBE_TIMEOUT_MS` (330 s por padrão, no máximo 345 s), abaixo do `idle_timeout` de 360 s do ALB. Credenciais só pela função IAM da tarefa da API.
2. **Formato.** O Transcribe Streaming aceita `pcm`, `flac` e `ogg-opus`, não o `webm` do `MediaRecorder`. O frontend grava PCM de 16 kHz, 16 bits e mono pela Web Audio e envia WAV. O backend valida o cabeçalho (PCM, 16 kHz, mono, 16 bits), recusa o resto com 422 e envia só as amostras ao Transcribe, em blocos de 100 ms. Sem ffmpeg.
3. **Limites.** Até 5 minutos e 10 MB, validados no backend. Áudio vazio, fora do formato ou longo demais: 422 com mensagem clara. Sem fala reconhecida: 422, nunca texto vazio.
4. **Falhas.** Transcribe indisponível, sem credencial (ambiente local) ou fora do prazo: 503 com `{"detail": ...}`. Não há troca silenciosa de provedor. Nem o áudio nem a transcrição vão para o log.
5. **IAM.** A task role da API ganha `transcribe:StartStreamTranscription`, que não aceita restrição por recurso. A saída HTTPS (443) da API já cobre o endpoint do Transcribe.
6. **Custo.** Cerca de US$ 0,024 por minuto de áudio transcrito.
7. **Validação.** Antes de habilitar em produção, rodar gravações reais em homologação com termos de construção, localidades, números e unidades, e confirmar que um áudio de 5 minutos fecha dentro do prazo atrás do ALB.

**Critérios de aceite.** Áudio em português retorna texto editável; nenhuma busca ou orçamento é enviado sozinho; outra empresa ou usuário sem permissão não transcreve; áudio inválido, longo demais ou sem fala tem mensagem clara; testes cobrem validação do WAV, limites, sem fala, indisponibilidade, permissão e ausência de empresa.

**Dependências.** `terraform apply` pelo usuário para a nova permissão da role antes do deploy, que leva front e back juntos. Referências: [idiomas do Amazon Transcribe](https://docs.aws.amazon.com/transcribe/latest/dg/supported-languages.html) e [modalidades do Amazon Nova](https://docs.aws.amazon.com/nova/latest/nova2-userguide/what-is-nova-2.html).

## Riscos e condições para avançar

| Risco | Validação exigida |
| --- | --- |
| Exposição entre empresas por conexão reutilizada, cache ou Meili | Testes com dois tenants e conexões reutilizadas. Interromper a promoção se houver resultado cruzado |
| Mudança no contrato público | Diferença OpenAPI revisada e testes do frontend. Qualquer quebra exige uma mudança coordenada |
| Divergência de ranking ou regressão de latência | Fixtures com os mesmos candidatos e parâmetros. Acordar orçamento de latência a partir das medições da fase 0 |
| Duplicação ou perda de dados na convivência | Um caminho de escrita por operação e um consumidor ativo por função. Exercitar retry, duplicata, falha parcial e reconciliação |
| Migração incompatível com rollback | Ensaiar com cópia de homologação, manter esquema compatível durante a janela e testar a reversão usando imagens fixadas |
| Custo adicional de Redis, ECS ou processamento de áudio | Medir CPU, memória, armazenamento e latência em homologação antes de dimensionar e aprovar os recursos |

Cada fase deve entrar em PRs pequenos para `develop`, com resultados de verificação anexados e dependências pendentes registradas. O primeiro PR de implementação deve preparar a matriz de paridade e o CI de integração. A primeira entrega executável é o NestJS paralelo respondendo às sondas de saúde e conectado ao ambiente local.
