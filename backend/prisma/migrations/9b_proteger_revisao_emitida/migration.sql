-- O orçamento com revisão emitida é protegido contra exclusão. A remoção da
-- empresa ainda apaga seus dados pelo vínculo direto da revisão com a empresa.
ALTER TABLE public.revisao_orcamento
  DROP CONSTRAINT fk_revisao_orcamento_orcamento_mesma_empresa,
  ADD CONSTRAINT fk_revisao_orcamento_orcamento_mesma_empresa
    FOREIGN KEY (empresa_id, orcamento_id)
    REFERENCES public.orcamento(empresa_id, id) ON DELETE NO ACTION;
