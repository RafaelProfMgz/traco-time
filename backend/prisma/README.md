# Migrações do banco (Prisma)

O Prisma é o executor de migrações (substituiu o Alembic, que saiu do repositório no corte). As migrações são SQL escrito à mão em
`migrations/`, porque RLS, papéis, `GRANT`, funções, gatilhos e índices parciais não saem do `schema.prisma`.

| Arquivo | Função |
| --- | --- |
| `migrations/0_base/migration.sql` | Schema inteiro do head do Alembic (revisão `0018`), papel `traco_app`, grants, RLS, funções, gatilhos e dados iniciais (planos, grupos, permissões). |
| `schema.prisma` | Espelho do banco gerado por `prisma db pull`. A fonte da verdade é o SQL das migrações. |
| `prisma.config.ts` | Lê a URL de `DATABASE_URL`. |
| `migrations/2_papel_indexador/migration.sql` | Papel `traco_indexador` do indexador do Meilisearch: leitura de todas as empresas por política própria de RLS e escrita só nos marcadores de indexação. |
| `migrations/3_importacao_planilha/migration.sql` | Lotes de importação de planilha (`importacao_lote`, `importacao_linha`) com RLS por empresa e grants para o `traco_app`. |
| `migrations/4_importacao_precos/migration.sql` | Parâmetros do lote e decisões por linha na importação; arquivo idêntico guardado uma vez; preço histórico com origem no documento ou no lote de importação (`custo_insumo_referencia.importacao_lote_id`). |
| `migrations/5_sinapi/migration.sql` | Base SINAPI pública (`sinapi_referencia`, `sinapi_insumo`, `sinapi_composicao`, `sinapi_composicao_item`) sem `empresa_id` nem RLS; o `traco_app` só tem `SELECT`; a gravação é do comando `importar-sinapi` com o papel dono. |
| `migrations/6_preco_por_linha/migration.sql` | Vigência (`vigente_desde`) e insumo do catálogo (`insumo_id`, da mesma empresa) opcionais na tabela própria (`custo_insumo_referencia`), para o resolvedor de preço por linha casar pelo código e escolher a última vigência até a data-base. Linha sem vigência não é escolhida. |
| `migrations/7_catalogo_comum/migration.sql` | Catálogo comum de obras-modelo (`modelo_obra_versao`, `modelo_obra_quantitativo`, `modelo_obra_fator`) sem `empresa_id` nem RLS; `traco_app` e `traco_indexador` só têm `SELECT`; publicar e retirar é do comando `publicar-obra-modelo` com o papel dono. Versão imutável por gatilho (só muda de publicada para retirada, nunca é apagada). `orcamento_referencia` ganha `id` próprio, `origem` (`NULL`/`privada` ou `comum`) e `modelo_versao_id`; linhas antigas seguem privadas. |
| `migrations/8_composicoes/migration.sql` | Composições versionadas. Da empresa (`composicao_empresa_versao`, `composicao_empresa_item`): RLS por empresa, item ligado à versão da mesma empresa por chave composta, `traco_app` com `SELECT` e `INSERT` (sem `UPDATE`/`DELETE`). Comuns (`composicao_comum_versao`, `composicao_comum_item`): sem `empresa_id` nem RLS, `traco_app` só com `SELECT`, publicação pelo comando `publicar-composicao` com o papel dono. Versão imutável por gatilho (itens só na transação que criou a versão); a da empresa só sai com a empresa. |
| `migrations/9_revisao_orcamento/migration.sql` | Revisão emitida do orçamento (`revisao_orcamento`, `revisao_orcamento_linha`, `revisao_orcamento_servico`): cópia imutável do rascunho com linhas, serviços calculados, cobertura, totais e pendências. RLS por empresa, linhas e serviços ligados à revisão da mesma empresa por chave composta, `traco_app` com `SELECT` e `INSERT` (sem `UPDATE`/`DELETE`). Únicas `(empresa_id, orcamento_id, chave_idempotencia)` e `(orcamento_id, numero)`. Imutável por gatilho (linhas e serviços só na transação que criou a revisão); sai só com a empresa, porque o orçamento com revisão não pode ser excluído (`9b`). |
| `migrations/9a_pedidos_calculados/migration.sql` | Guarda pedidos e gerações por empresa e vincula os registros ao orçamento. A chave de criação identifica tentativas repetidas. Linhas calculadas preservam a precisão do cálculo e a fonte dos preços. |
| `migrations/9b_proteger_revisao_emitida/migration.sql` | Bloqueia a exclusão de um orçamento que tem revisão emitida. O vínculo direto da revisão com a empresa continua regendo a remoção da empresa. |
| `migrations/9c_importacao_obras/migration.sql` | Impede publicar de novo o mesmo conjunto de arquivos para a mesma empresa durante a importação de obras. |
| `migrations/9d_politica_de_preco/migration.sql` | Política de preço por empresa (`politica_preco`): ordem entre tabela própria, fornecedor, cotação externa e SINAPI e fornecedor preferido da mesma empresa (chave composta). Sem linha vale a ordem padrão do resolvedor. RLS por empresa, `traco_app` com `SELECT`, `INSERT` e `UPDATE` (sem `DELETE`). |
| `migrations/9e_forcar_rls_politica_preco/migration.sql` | `FORCE ROW LEVEL SECURITY` em `politica_preco`: o dono da tabela também só vê e grava a empresa de `app.empresa_id`. Nenhum comando ou job lê a tabela como dono; a exclusão em cascata pela empresa não passa pelo RLS. |
| `migrations/9f_indice_quantidade/migration.sql` | Reenfileira itens após mudança de quantidade, recupera os itens já consultáveis e adiciona índices para obras recentes, documentos por obra e medidas revisadas. |
| `migrations/9g_acervo_multiempresa/migration.sql` | Identidade de obra por chave de origem, documento independente por obra, registro compartilhável da chave do objeto e vínculos retroativos. Adiciona componentes, catálogo de atributos por empresa e valores numéricos com unidade e evidência. As tabelas novas usam RLS. |
| `migrations/9h_integracoes_empresa/migration.sql` | Estado e configuração das integrações por empresa. Sem registro prevalece o padrão do catálogo da API. RLS forçado por empresa, com leitura, inserção e atualização para `traco_app`. |
| `migrar.mjs` e `Dockerfile` | Serviço `migrate` do Compose: `prisma migrate deploy` e senhas dos papéis do app e do indexador. |

Os papéis `traco_app` e `traco_indexador` são criados sem senha, porque o Git não guarda segredo. Quem define as
senhas é o `migrar.mjs` (`DB_APP_PASSWORD` e `DB_INDEXADOR_PASSWORD`) ou, fora do Compose, o `ALTER ROLE` abaixo.

## Banco novo (local, descartável)

```sh
cd backend
# DATABASE_URL: URL de conexão do papel dono do Postgres local, com os valores DB_* do docker-compose.yml
pnpm db:migrate        # prisma migrate deploy
```

No Compose isso já acontece no serviço `migrate` (`docker compose up`).

## Banco que já está no head do Alembic (homologação e produção)

O usuário roda estes passos, nesta ordem. O agente nunca os executa.

1. **Backup** do banco (snapshot do RDS ou `pg_dump`).
2. Confirme que o banco está no head do Alembic: `SELECT version_num FROM alembic_version;` deve devolver `0018`.
   Se devolver outra revisão, não siga: o Alembic não está mais no repositório, então volte ao commit anterior
   ao corte (PRs #76 e #77) para rodar `alembic upgrade head`.
3. Marque a base como aplicada, sem executar o SQL:

   ```sh
   cd backend
   # DATABASE_URL: URL de conexão do papel dono do banco de destino, vinda do Secrets Manager
   pnpm exec prisma migrate resolve --applied 0_base --config prisma/prisma.config.ts
   pnpm db:status   # deve dizer "Database schema is up to date!"
   ```

4. Se o papel do app não tiver a senha esperada pela API: `ALTER ROLE traco_app PASSWORD '<senha>';`
5. Migrações novas (`1_...`, `2_...`) entram com `pnpm db:migrate` (`prisma migrate deploy`), também a cargo do usuário nesses bancos.
6. A tabela `alembic_version` fica no banco sem uso. Remova-a só depois de a produção rodar estável no Prisma.

Ordem entre ambientes: homologação inteira (passos 1 a 5, depois a validação da API) antes de produção. O deploy do NestJS só sobe depois de `prisma migrate status` mostrar o banco atualizado.

## Migração nova

1. Crie `migrations/<n>_<descricao>/migration.sql` com o SQL (`n` cresce de 1 em 1; nunca edite uma migração já aplicada).
2. Aplique num banco local descartável com `pnpm db:migrate`.
3. Atualize o espelho: `pnpm exec prisma db pull --config prisma/prisma.config.ts` e revise o diff.
   `db pull` não traz RLS, grants, funções e gatilhos; eles ficam só no SQL.
4. Só um agente por vez mexe em migração (liberado pelo Maestro).

## Equivalência com o Alembic

A `0_base` foi provada contra o head do Alembic com `pg_dump --schema-only` dos dois bancos (sem comentários nem tabela de controle) e comparação dos dados iniciais, antes do corte. O Alembic não está mais no repositório. Para repetir a prova, faça checkout do commit anterior aos PRs #76 e #77 num worktree, suba dois Postgres vazios, rode `alembic upgrade head` (em `backend/`, naquele commit) num e `pnpm db:migrate` (em `backend/`, na `develop`) no outro e compare:

```sh
dump() { docker exec "$1" pg_dump -U traco -d traco --schema-only \
  | grep -v -E '^(--|\\restrict|\\unrestrict)' \
  | awk 'BEGIN{RS="";ORS="\n\n"} !/(alembic_version|_prisma_migrations)/'; }
diff <(dump pg-alembic) <(dump pg-prisma) && echo "diff vazio"
```
