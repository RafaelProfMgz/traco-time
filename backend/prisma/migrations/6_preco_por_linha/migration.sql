-- Preço por linha (etapa E4a): a tabela própria da empresa (`custo_insumo_referencia`) ganha a vigência do preço e,
-- opcionalmente, o insumo do catálogo, para casar pelo código. As duas colunas são opcionais: as linhas antigas continuam
-- legíveis como antes e, sem vigência, não são escolhidas pelo resolvedor (a data não é presumida).
-- A tabela já tem RLS por empresa e grants para o `traco_app`; o insumo só pode ser da mesma empresa.
BEGIN;

ALTER TABLE public.custo_insumo_referencia
  ADD COLUMN vigente_desde date,
  ADD COLUMN insumo_id uuid,
  ADD CONSTRAINT fk_custo_insumo_referencia_insumo_mesma_empresa FOREIGN KEY (empresa_id, insumo_id)
    REFERENCES public.insumo(empresa_id, id);

CREATE INDEX ix_custo_insumo_referencia_empresa_insumo ON public.custo_insumo_referencia
  USING btree (empresa_id, insumo_id) WHERE (insumo_id IS NOT NULL);

COMMIT;
