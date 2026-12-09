BEGIN;

DROP TRIGGER enfileirar_item_busca ON public.item_planilha;
CREATE TRIGGER enfileirar_item_busca
    AFTER INSERT OR DELETE OR UPDATE OF id, empresa_id, obra_id, documento_id,
        descricao, descricao_normalizada, unidade, quantidade, status ON public.item_planilha
    FOR EACH ROW EXECUTE FUNCTION public.enfileirar_item_busca();

-- Corrige também os itens que ficaram com quantidades desatualizadas antes deste gatilho.
INSERT INTO public.item_busca_pendente (item_id)
SELECT i.id
FROM public.item_planilha i
WHERE i.status IN ('aprovado', 'corrigido')
  AND NOT EXISTS (SELECT 1 FROM public.item_busca_pendente p WHERE p.item_id = i.id);

CREATE INDEX ix_obra_empresa_recentemente_criada ON public.obra (empresa_id, criado_em DESC, id DESC);
CREATE INDEX ix_documento_empresa_obra_recente ON public.documento (empresa_id, obra_id, id DESC);
CREATE INDEX ix_campo_extraido_empresa_obra_revisado
    ON public.campo_extraido (empresa_id, obra_id, campo, id DESC)
    WHERE status IN ('aprovado', 'corrigido');

COMMIT;
