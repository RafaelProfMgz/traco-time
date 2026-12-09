-- Cargos padrão de obra e orçamento (nomes usuais da construção civil, alinhados à CBO).
-- Uso: psql -v empresa_id=<uuid> -f scripts/bases/cargos-padrao.sql
-- custo_hora fica NULL: o valor vem da empresa (tela de cargos), nunca presumido.
-- Idempotente: não duplica cargo com o mesmo nome (sem diferença de maiúsculas) na empresa.
BEGIN;
WITH padrao(nome, descricao) AS (VALUES
  ('Gerente de Obras', 'Gestão de contratos, prazos e custos das obras'),
  ('Engenheiro Civil', 'Responsável técnico pela execução'),
  ('Engenheiro de Segurança do Trabalho', 'Programas de segurança e conformidade com as NRs'),
  ('Arquiteto', 'Projeto e compatibilização de arquitetura'),
  ('Orçamentista', 'Levantamento de quantitativos e composição de custos'),
  ('Planejador', 'Cronograma físico-financeiro e acompanhamento'),
  ('Comprador', 'Cotação e compra de materiais e serviços'),
  ('Técnico em Edificações', 'Apoio técnico à execução e medições'),
  ('Técnico de Segurança do Trabalho', 'Fiscalização de segurança no canteiro'),
  ('Mestre de Obras', 'Coordenação das equipes no canteiro'),
  ('Encarregado de Obras', 'Liderança de frente de serviço'),
  ('Apontador', 'Apontamento de mão de obra e produção'),
  ('Almoxarife', 'Recebimento, guarda e controle de estoque'),
  ('Topógrafo', 'Locação e levantamentos topográficos'),
  ('Auxiliar de Topografia', 'Apoio aos levantamentos topográficos'),
  ('Pedreiro', 'Alvenaria, revestimentos e concretagem'),
  ('Servente', 'Apoio geral às frentes de serviço'),
  ('Carpinteiro', 'Formas e estruturas de madeira'),
  ('Armador', 'Corte, dobra e montagem de armaduras'),
  ('Eletricista', 'Instalações elétricas'),
  ('Encanador', 'Instalações hidrossanitárias'),
  ('Pintor', 'Pintura e acabamentos'),
  ('Azulejista', 'Assentamento de revestimentos cerâmicos'),
  ('Gesseiro', 'Forros e revestimentos em gesso'),
  ('Soldador', 'Soldagem de estruturas e peças metálicas'),
  ('Serralheiro', 'Fabricação e montagem de serralheria'),
  ('Montador de Estruturas Metálicas', 'Montagem de estruturas metálicas e coberturas'),
  ('Operador de Máquinas', 'Operação de máquinas pesadas e de terraplenagem'),
  ('Operador de Guindaste', 'Içamento de cargas'),
  ('Motorista', 'Transporte de materiais e pessoal'),
  ('Vigia', 'Vigilância do canteiro')
)
INSERT INTO cargo (empresa_id, nome, descricao)
SELECT :'empresa_id'::uuid, p.nome, p.descricao
  FROM padrao p
 WHERE NOT EXISTS (SELECT 1 FROM cargo c WHERE c.empresa_id = :'empresa_id'::uuid AND lower(c.nome) = lower(p.nome));
COMMIT;
