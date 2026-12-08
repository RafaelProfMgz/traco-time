BEGIN;

-- Ordem das fontes de preço e fornecedor preferido de cada empresa. Sem linha, vale a ordem padrão do resolvedor.
CREATE TABLE public.politica_preco (
  empresa_id uuid PRIMARY KEY REFERENCES public.empresa(id) ON DELETE CASCADE,
  fontes varchar(20)[] NOT NULL CHECK (
    cardinality(fontes) BETWEEN 1 AND 4
    AND fontes <@ ARRAY['tabela_propria', 'fornecedor', 'cotacao_externa', 'sinapi']::varchar(20)[]
  ),
  fornecedor_preferido_id uuid,
  atualizada_por uuid NOT NULL REFERENCES public.usuario(id),
  atualizada_em timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (empresa_id, fornecedor_preferido_id) REFERENCES public.fornecedor(empresa_id, id)
);

ALTER TABLE public.politica_preco ENABLE ROW LEVEL SECURITY;

CREATE POLICY isolamento_empresa ON public.politica_preco
  USING (empresa_id = public.app_empresa_id()) WITH CHECK (empresa_id = public.app_empresa_id());

REVOKE ALL ON TABLE public.politica_preco FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE public.politica_preco TO traco_app;

COMMIT;
