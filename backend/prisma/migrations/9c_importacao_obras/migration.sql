-- A mesma coleção de arquivos só pode publicar uma obra na empresa, inclusive
-- com confirmações concorrentes. Obras históricas não têm chave de importação.
BEGIN;

ALTER TABLE public.obra
  ADD COLUMN importacao_chave varchar(64),
  ADD CONSTRAINT uq_obra_importacao_chave UNIQUE (empresa_id, importacao_chave);

COMMIT;
