-- Revisão emitida do orçamento (etapa E5): cópia imutável do rascunho no momento da emissão, com as linhas (quantidade,
-- preço, custo, fonte, vigência e origem), os serviços calculados em E3 (composição, versão, coeficientes, insumos e horas),
-- a cobertura de preços, os totais e as pendências. Mudar depois a tabela de preços, o catálogo ou o SINAPI não altera a
-- revisão. Orçamentos sem revisão continuam como estão.
--   * empresa_id em todas as tabelas, RLS por empresa e vínculos compostos na mesma empresa;
--   * o traco_app só lê e insere; não há UPDATE nem DELETE (gatilho). Linhas e serviços só entram na transação que criou a
--     revisão; a revisão só sai junto com o orçamento ou a empresa (cascata);
--   * (empresa_id, orcamento_id, chave_idempotencia) único: repetir a emissão devolve a mesma revisão;
--   * (orcamento_id, numero) único: a numeração é sequencial por orçamento.
-- custo_direto só existe com cobertura completa; preco_final só com custo direto e BDI. Ausência é NULL, nunca zero.
BEGIN;

CREATE TABLE public.revisao_orcamento (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    empresa_id uuid NOT NULL,
    orcamento_id uuid NOT NULL,
    numero integer NOT NULL,
    chave_idempotencia uuid NOT NULL,
    estado character varying(10) NOT NULL,
    orcamento_codigo character varying(30) NOT NULL,
    titulo character varying(200) NOT NULL,
    responsavel_id uuid NOT NULL,
    responsavel_nome text,
    data_base date,
    escopo text,
    exclusoes text,
    premissas text,
    rascunho_versao character varying(64) NOT NULL,
    cobertura character varying(9) NOT NULL,
    itens_precificados integer NOT NULL,
    itens_pendentes integer NOT NULL,
    custo_direto numeric(16,2),
    custo_direto_conhecido numeric(16,2),
    bdi_pct numeric(6,2),
    preco_final numeric(16,2),
    pendencias jsonb DEFAULT '[]'::jsonb NOT NULL,
    criada_em timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pk_revisao_orcamento PRIMARY KEY (id),
    CONSTRAINT uq_revisao_orcamento_empresa_id_id UNIQUE (empresa_id, id),
    CONSTRAINT uq_revisao_orcamento_numero UNIQUE (orcamento_id, numero),
    CONSTRAINT uq_revisao_orcamento_chave_idempotencia UNIQUE (empresa_id, orcamento_id, chave_idempotencia),
    CONSTRAINT ck_revisao_orcamento_numero CHECK ((numero > 0)),
    CONSTRAINT ck_revisao_orcamento_estado CHECK (((estado)::text = ANY (ARRAY['preliminar'::text, 'aprovada'::text]))),
    CONSTRAINT ck_revisao_orcamento_rascunho_versao CHECK (((rascunho_versao)::text ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT ck_revisao_orcamento_cobertura CHECK (((itens_precificados >= 0) AND (itens_pendentes >= 0)
      AND (((cobertura)::text = 'sem_preco'::text) = (itens_precificados = 0))
      AND (((cobertura)::text = 'completo'::text) = ((itens_precificados > 0) AND (itens_pendentes = 0)))
      AND ((cobertura)::text = ANY (ARRAY['sem_preco'::text, 'parcial'::text, 'completo'::text])))),
    CONSTRAINT ck_revisao_orcamento_valores CHECK ((((custo_direto IS NULL) OR (custo_direto >= (0)::numeric))
      AND ((custo_direto_conhecido IS NULL) OR (custo_direto_conhecido >= (0)::numeric))
      AND ((bdi_pct IS NULL) OR (bdi_pct >= (0)::numeric))
      AND ((preco_final IS NULL) OR (preco_final >= (0)::numeric)))),
    CONSTRAINT ck_revisao_orcamento_custo_direto CHECK (((custo_direto IS NULL) OR ((cobertura)::text = 'completo'::text))),
    CONSTRAINT ck_revisao_orcamento_conhecido CHECK (((custo_direto_conhecido IS NULL) = (itens_precificados = 0))),
    CONSTRAINT ck_revisao_orcamento_preco_final CHECK (((preco_final IS NULL)
      OR ((custo_direto IS NOT NULL) AND (bdi_pct IS NOT NULL)))),
    CONSTRAINT ck_revisao_orcamento_pendencias CHECK ((jsonb_typeof(pendencias) = 'array'::text)),
    CONSTRAINT fk_revisao_orcamento_empresa_id_empresa FOREIGN KEY (empresa_id) REFERENCES public.empresa(id) ON DELETE CASCADE,
    CONSTRAINT fk_revisao_orcamento_orcamento_mesma_empresa FOREIGN KEY (empresa_id, orcamento_id)
      REFERENCES public.orcamento(empresa_id, id) ON DELETE CASCADE
);

CREATE TABLE public.revisao_orcamento_linha (
    empresa_id uuid NOT NULL,
    revisao_id uuid NOT NULL,
    ordem integer NOT NULL,
    descricao character varying(255) NOT NULL,
    unidade character varying(20) NOT NULL,
    quantidade numeric(16,4) NOT NULL,
    preco_unitario numeric(16,4),
    custo numeric(16,2),
    fonte character varying(9),
    vigencia date,
    origem jsonb NOT NULL,
    CONSTRAINT pk_revisao_orcamento_linha PRIMARY KEY (revisao_id, ordem),
    CONSTRAINT ck_revisao_orcamento_linha_ordem CHECK ((ordem > 0)),
    CONSTRAINT ck_revisao_orcamento_linha_valores CHECK (((quantidade >= (0)::numeric)
      AND ((preco_unitario IS NULL) OR (preco_unitario >= (0)::numeric)) AND ((custo IS NULL) = (preco_unitario IS NULL)))),
    CONSTRAINT ck_revisao_orcamento_linha_fonte CHECK (((fonte IS NULL)
      OR (((fonte)::text = ANY (ARRAY['historico'::text, 'manual'::text])) AND (preco_unitario IS NOT NULL)))),
    CONSTRAINT ck_revisao_orcamento_linha_origem CHECK ((jsonb_typeof(origem) = 'object'::text)),
    CONSTRAINT fk_revisao_orcamento_linha_revisao_mesma_empresa FOREIGN KEY (empresa_id, revisao_id)
      REFERENCES public.revisao_orcamento(empresa_id, id) ON DELETE CASCADE
);

CREATE INDEX ix_revisao_orcamento_linha_empresa_id ON public.revisao_orcamento_linha USING btree (empresa_id);

CREATE TABLE public.revisao_orcamento_servico (
    empresa_id uuid NOT NULL,
    revisao_id uuid NOT NULL,
    ordem integer NOT NULL,
    codigo character varying(60) NOT NULL,
    dados jsonb NOT NULL,
    CONSTRAINT pk_revisao_orcamento_servico PRIMARY KEY (revisao_id, ordem),
    CONSTRAINT ck_revisao_orcamento_servico_ordem CHECK ((ordem > 0)),
    CONSTRAINT ck_revisao_orcamento_servico_codigo CHECK ((btrim((codigo)::text) <> ''::text)),
    CONSTRAINT ck_revisao_orcamento_servico_dados CHECK ((jsonb_typeof(dados) = 'object'::text)),
    CONSTRAINT fk_revisao_orcamento_servico_revisao_mesma_empresa FOREIGN KEY (empresa_id, revisao_id)
      REFERENCES public.revisao_orcamento(empresa_id, id) ON DELETE CASCADE
);

CREATE INDEX ix_revisao_orcamento_servico_empresa_id ON public.revisao_orcamento_servico USING btree (empresa_id);

-- Nada muda depois de gravado. DELETE só acontece pela cascata do orçamento ou da empresa (o traco_app não tem DELETE).
-- Linhas e serviços só entram na transação que criou a revisão.
CREATE FUNCTION public.revisao_orcamento_imutavel() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN
  IF TG_LEVEL = 'ROW' AND TG_OP = 'DELETE' THEN
    RETURN OLD;
  ELSIF TG_LEVEL = 'ROW' AND TG_OP = 'INSERT' AND TG_TABLE_NAME IN ('revisao_orcamento_linha', 'revisao_orcamento_servico') THEN
    IF EXISTS (SELECT 1 FROM public.revisao_orcamento r
               WHERE r.empresa_id = NEW.empresa_id AND r.id = NEW.revisao_id AND r.criada_em = now()) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'revisão de orçamento é imutável (% em %)', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'integrity_constraint_violation';
END
$$;

CREATE TRIGGER revisao_orcamento_imutavel BEFORE UPDATE OR DELETE ON public.revisao_orcamento
  FOR EACH ROW EXECUTE FUNCTION public.revisao_orcamento_imutavel();
CREATE TRIGGER revisao_orcamento_linha_imutavel BEFORE INSERT OR UPDATE OR DELETE ON public.revisao_orcamento_linha
  FOR EACH ROW EXECUTE FUNCTION public.revisao_orcamento_imutavel();
CREATE TRIGGER revisao_orcamento_servico_imutavel BEFORE INSERT OR UPDATE OR DELETE ON public.revisao_orcamento_servico
  FOR EACH ROW EXECUTE FUNCTION public.revisao_orcamento_imutavel();
CREATE TRIGGER revisao_orcamento_sem_truncate BEFORE TRUNCATE ON public.revisao_orcamento
  FOR EACH STATEMENT EXECUTE FUNCTION public.revisao_orcamento_imutavel();
CREATE TRIGGER revisao_orcamento_linha_sem_truncate BEFORE TRUNCATE ON public.revisao_orcamento_linha
  FOR EACH STATEMENT EXECUTE FUNCTION public.revisao_orcamento_imutavel();
CREATE TRIGGER revisao_orcamento_servico_sem_truncate BEFORE TRUNCATE ON public.revisao_orcamento_servico
  FOR EACH STATEMENT EXECUTE FUNCTION public.revisao_orcamento_imutavel();

ALTER TABLE public.revisao_orcamento ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.revisao_orcamento_linha ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.revisao_orcamento_servico ENABLE ROW LEVEL SECURITY;

CREATE POLICY isolamento_empresa ON public.revisao_orcamento
  USING ((empresa_id = public.app_empresa_id())) WITH CHECK ((empresa_id = public.app_empresa_id()));
CREATE POLICY isolamento_empresa ON public.revisao_orcamento_linha
  USING ((empresa_id = public.app_empresa_id())) WITH CHECK ((empresa_id = public.app_empresa_id()));
CREATE POLICY isolamento_empresa ON public.revisao_orcamento_servico
  USING ((empresa_id = public.app_empresa_id())) WITH CHECK ((empresa_id = public.app_empresa_id()));

REVOKE ALL ON TABLE public.revisao_orcamento, public.revisao_orcamento_linha, public.revisao_orcamento_servico FROM PUBLIC;
REVOKE ALL ON FUNCTION public.revisao_orcamento_imutavel() FROM PUBLIC;
GRANT SELECT, INSERT ON TABLE public.revisao_orcamento, public.revisao_orcamento_linha, public.revisao_orcamento_servico
  TO traco_app;

COMMIT;
