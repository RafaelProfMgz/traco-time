BEGIN;

CREATE TABLE public.integracao_empresa (
  empresa_id uuid NOT NULL REFERENCES public.empresa(id) ON DELETE CASCADE,
  integracao_id varchar(40) NOT NULL,
  ativa boolean NOT NULL,
  configuracao jsonb NOT NULL DEFAULT '{}'::jsonb,
  atualizado_por uuid REFERENCES public.usuario(id),
  atualizado_em timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT pk_integracao_empresa PRIMARY KEY (empresa_id, integracao_id)
);

ALTER TABLE public.integracao_empresa ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.integracao_empresa FORCE ROW LEVEL SECURITY;

CREATE POLICY isolamento_empresa ON public.integracao_empresa
  USING (empresa_id = public.app_empresa_id()) WITH CHECK (empresa_id = public.app_empresa_id());

REVOKE ALL ON TABLE public.integracao_empresa FROM PUBLIC;
GRANT SELECT, INSERT, UPDATE ON TABLE public.integracao_empresa TO traco_app;

COMMIT;
