BEGIN;

-- O id da revisão identifica os valores normalizados. O registro identifica também a evidência e a autoria.
CREATE TABLE public.planejamento_pedido (
  empresa_id uuid NOT NULL REFERENCES public.empresa(id) ON DELETE CASCADE,
  registro_id char(64) NOT NULL CHECK (registro_id ~ '^[0-9a-f]{64}$'),
  usuario_id uuid NOT NULL REFERENCES public.usuario(id),
  dados jsonb NOT NULL CHECK (jsonb_typeof(dados) = 'object'),
  criado_em timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (empresa_id, registro_id)
);

CREATE TABLE public.planejamento_geracao (
  empresa_id uuid NOT NULL,
  pedido_registro_id char(64) NOT NULL,
  geracao_id char(64) NOT NULL CHECK (geracao_id ~ '^[0-9a-f]{64}$'),
  dados jsonb NOT NULL CHECK (jsonb_typeof(dados) = 'object'),
  criado_em timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (empresa_id, pedido_registro_id, geracao_id),
  FOREIGN KEY (empresa_id, pedido_registro_id) REFERENCES public.planejamento_pedido(empresa_id, registro_id) ON DELETE CASCADE
);

CREATE TABLE public.orcamento_planejamento (
  empresa_id uuid NOT NULL,
  orcamento_id uuid NOT NULL,
  pedido_registro_id char(64) NOT NULL,
  geracao_id char(64),
  PRIMARY KEY (empresa_id, orcamento_id),
  FOREIGN KEY (empresa_id, orcamento_id) REFERENCES public.orcamento(empresa_id, id) ON DELETE CASCADE,
  FOREIGN KEY (empresa_id, pedido_registro_id) REFERENCES public.planejamento_pedido(empresa_id, registro_id),
  FOREIGN KEY (empresa_id, pedido_registro_id, geracao_id)
    REFERENCES public.planejamento_geracao(empresa_id, pedido_registro_id, geracao_id)
);

ALTER TABLE public.orcamento ADD COLUMN chave_criacao uuid;
CREATE UNIQUE INDEX uq_orcamento_chave_criacao ON public.orcamento (empresa_id, criado_por, chave_criacao)
  WHERE chave_criacao IS NOT NULL;

ALTER TABLE public.orcamento_item
  ALTER COLUMN quantidade TYPE numeric,
  ALTER COLUMN custo_unitario TYPE numeric,
  ADD COLUMN planejamento jsonb CHECK (planejamento IS NULL OR jsonb_typeof(planejamento) = 'object');

-- Linhas de composição preservam a precisão decimal do cálculo server-side. As linhas legadas mantêm seus valores.
ALTER TABLE public.revisao_orcamento_linha
  ALTER COLUMN quantidade TYPE numeric,
  ALTER COLUMN preco_unitario TYPE numeric,
  ALTER COLUMN fonte TYPE varchar(16),
  DROP CONSTRAINT ck_revisao_orcamento_linha_fonte,
  ADD CONSTRAINT ck_revisao_orcamento_linha_fonte CHECK (fonte IS NULL
    OR (fonte IN ('historico', 'manual', 'tabela_propria', 'fornecedor', 'sinapi') AND preco_unitario IS NOT NULL));

ALTER TABLE public.planejamento_pedido ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.planejamento_geracao ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orcamento_planejamento ENABLE ROW LEVEL SECURITY;

CREATE POLICY isolamento_empresa ON public.planejamento_pedido
  USING (empresa_id = public.app_empresa_id()) WITH CHECK (empresa_id = public.app_empresa_id());
CREATE POLICY isolamento_empresa ON public.planejamento_geracao
  USING (empresa_id = public.app_empresa_id()) WITH CHECK (empresa_id = public.app_empresa_id());
CREATE POLICY isolamento_empresa ON public.orcamento_planejamento
  USING (empresa_id = public.app_empresa_id()) WITH CHECK (empresa_id = public.app_empresa_id());

REVOKE ALL ON TABLE public.planejamento_pedido, public.planejamento_geracao, public.orcamento_planejamento FROM PUBLIC;
GRANT SELECT, INSERT ON TABLE public.planejamento_pedido, public.planejamento_geracao, public.orcamento_planejamento TO traco_app;
COMMIT;
