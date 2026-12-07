-- Composições versionadas (etapa E3): o que um serviço consome por unidade (material, mão de obra por especialidade,
-- equipamento e serviço auxiliar, que pode ser outra composição). Duas origens com o mesmo formato:
--   * da empresa (composicao_empresa_*): com empresa_id, RLS por empresa e vínculos compostos na mesma empresa; o
--     traco_app só lê e insere (cada POST cria a versão seguinte; não há UPDATE nem DELETE de versão);
--   * comum (composicao_comum_*): sem empresa_id e sem RLS, como o catálogo de obras-modelo; o traco_app só lê e quem
--     publica é o comando de curadoria (publicar-composicao), com o papel dono.
-- Toda versão é imutável por gatilho: os itens só entram na transação que criou a versão. Quem lê escolhe a última
-- versão com vigente_desde <= data-base, a da empresa antes da comum de mesmo código.
-- perda_pct NULL é perda não declarada (nunca zero presumido); perda_inclusa_no_coeficiente diz se o coeficiente já a
-- contém, para ela não ser aplicada duas vezes.
BEGIN;

CREATE TABLE public.composicao_comum_versao (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    codigo character varying(60) NOT NULL,
    versao integer NOT NULL,
    descricao character varying(255) NOT NULL,
    unidade character varying(20) NOT NULL,
    vigente_desde date NOT NULL,
    usa_custo character varying(7) NOT NULL,
    fonte text NOT NULL,
    conteudo_sha256 character varying(64) NOT NULL,
    publicada_em timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pk_composicao_comum_versao PRIMARY KEY (id),
    CONSTRAINT uq_composicao_comum_versao_codigo_versao UNIQUE (codigo, versao),
    CONSTRAINT uq_composicao_comum_versao_codigo_conteudo UNIQUE (codigo, conteudo_sha256),
    CONSTRAINT ck_composicao_comum_versao_codigo CHECK (((codigo)::text ~ '^[A-Za-z0-9]+([._-][A-Za-z0-9]+)*$'::text)),
    CONSTRAINT ck_composicao_comum_versao_versao CHECK ((versao > 0)),
    CONSTRAINT ck_composicao_comum_versao_textos CHECK (((btrim((descricao)::text) <> '') AND (btrim((unidade)::text) <> '')
      AND (btrim(fonte) <> ''))),
    CONSTRAINT ck_composicao_comum_versao_usa_custo CHECK (((usa_custo)::text = ANY (ARRAY['fechado'::text, 'filhos'::text]))),
    CONSTRAINT ck_composicao_comum_versao_sha256 CHECK (((conteudo_sha256)::text ~ '^[0-9a-f]{64}$'::text))
);

CREATE INDEX ix_composicao_comum_versao_vigencia ON public.composicao_comum_versao
  USING btree (codigo, vigente_desde DESC, versao DESC);

CREATE TABLE public.composicao_comum_item (
    versao_id uuid NOT NULL,
    ordem integer NOT NULL,
    tipo character varying(12) NOT NULL,
    codigo character varying(60) NOT NULL,
    descricao character varying(255) NOT NULL,
    unidade character varying(20) NOT NULL,
    coeficiente numeric(20,10) NOT NULL,
    especialidade character varying(80),
    perda_pct numeric(7,4),
    perda_inclusa_no_coeficiente boolean DEFAULT false NOT NULL,
    composicao_filha_codigo character varying(60),
    CONSTRAINT pk_composicao_comum_item PRIMARY KEY (versao_id, ordem),
    CONSTRAINT ck_composicao_comum_item_ordem CHECK ((ordem > 0)),
    CONSTRAINT ck_composicao_comum_item_tipo CHECK (((tipo)::text = ANY (ARRAY['material'::text, 'mao_de_obra'::text,
      'equipamento'::text, 'servico'::text]))),
    CONSTRAINT ck_composicao_comum_item_textos CHECK (((btrim((codigo)::text) <> '') AND (btrim((descricao)::text) <> '')
      AND (btrim((unidade)::text) <> ''))),
    CONSTRAINT ck_composicao_comum_item_coeficiente CHECK ((coeficiente >= (0)::numeric)),
    CONSTRAINT ck_composicao_comum_item_especialidade CHECK (((especialidade IS NULL)
      OR (((tipo)::text = 'mao_de_obra'::text) AND (btrim((especialidade)::text) <> '')))),
    CONSTRAINT ck_composicao_comum_item_perda CHECK (((perda_pct IS NULL) OR (perda_pct >= (0)::numeric))),
    CONSTRAINT ck_composicao_comum_item_filha CHECK (((composicao_filha_codigo IS NULL) OR (((tipo)::text = 'servico'::text)
      AND ((composicao_filha_codigo)::text ~ '^[A-Za-z0-9]+([._-][A-Za-z0-9]+)*$'::text)))),
    CONSTRAINT fk_composicao_comum_item_versao FOREIGN KEY (versao_id) REFERENCES public.composicao_comum_versao(id)
);

CREATE INDEX ix_composicao_comum_item_filha ON public.composicao_comum_item
  USING btree (composicao_filha_codigo) WHERE (composicao_filha_codigo IS NOT NULL);

CREATE TABLE public.composicao_empresa_versao (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    empresa_id uuid NOT NULL,
    codigo character varying(60) NOT NULL,
    versao integer NOT NULL,
    descricao character varying(255) NOT NULL,
    unidade character varying(20) NOT NULL,
    vigente_desde date NOT NULL,
    usa_custo character varying(7) NOT NULL,
    criada_por uuid,
    criada_em timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT pk_composicao_empresa_versao PRIMARY KEY (id),
    CONSTRAINT uq_composicao_empresa_versao_empresa_id_id UNIQUE (empresa_id, id),
    CONSTRAINT uq_composicao_empresa_versao_codigo_versao UNIQUE (empresa_id, codigo, versao),
    CONSTRAINT ck_composicao_empresa_versao_codigo CHECK (((codigo)::text ~ '^[A-Za-z0-9]+([._-][A-Za-z0-9]+)*$'::text)),
    CONSTRAINT ck_composicao_empresa_versao_versao CHECK ((versao > 0)),
    CONSTRAINT ck_composicao_empresa_versao_textos CHECK (((btrim((descricao)::text) <> '') AND (btrim((unidade)::text) <> ''))),
    CONSTRAINT ck_composicao_empresa_versao_usa_custo CHECK (((usa_custo)::text = ANY (ARRAY['fechado'::text, 'filhos'::text]))),
    CONSTRAINT fk_composicao_empresa_versao_empresa_id_empresa FOREIGN KEY (empresa_id) REFERENCES public.empresa(id) ON DELETE CASCADE,
    CONSTRAINT fk_composicao_empresa_versao_criada_por_usuario FOREIGN KEY (criada_por) REFERENCES public.usuario(id) ON DELETE SET NULL
);

CREATE INDEX ix_composicao_empresa_versao_vigencia ON public.composicao_empresa_versao
  USING btree (empresa_id, codigo, vigente_desde DESC, versao DESC);

CREATE TABLE public.composicao_empresa_item (
    empresa_id uuid NOT NULL,
    versao_id uuid NOT NULL,
    ordem integer NOT NULL,
    tipo character varying(12) NOT NULL,
    codigo character varying(60) NOT NULL,
    descricao character varying(255) NOT NULL,
    unidade character varying(20) NOT NULL,
    coeficiente numeric(20,10) NOT NULL,
    especialidade character varying(80),
    perda_pct numeric(7,4),
    perda_inclusa_no_coeficiente boolean DEFAULT false NOT NULL,
    composicao_filha_codigo character varying(60),
    CONSTRAINT pk_composicao_empresa_item PRIMARY KEY (versao_id, ordem),
    CONSTRAINT ck_composicao_empresa_item_ordem CHECK ((ordem > 0)),
    CONSTRAINT ck_composicao_empresa_item_tipo CHECK (((tipo)::text = ANY (ARRAY['material'::text, 'mao_de_obra'::text,
      'equipamento'::text, 'servico'::text]))),
    CONSTRAINT ck_composicao_empresa_item_textos CHECK (((btrim((codigo)::text) <> '') AND (btrim((descricao)::text) <> '')
      AND (btrim((unidade)::text) <> ''))),
    CONSTRAINT ck_composicao_empresa_item_coeficiente CHECK ((coeficiente >= (0)::numeric)),
    CONSTRAINT ck_composicao_empresa_item_especialidade CHECK (((especialidade IS NULL)
      OR (((tipo)::text = 'mao_de_obra'::text) AND (btrim((especialidade)::text) <> '')))),
    CONSTRAINT ck_composicao_empresa_item_perda CHECK (((perda_pct IS NULL) OR (perda_pct >= (0)::numeric))),
    CONSTRAINT ck_composicao_empresa_item_filha CHECK (((composicao_filha_codigo IS NULL) OR (((tipo)::text = 'servico'::text)
      AND ((composicao_filha_codigo)::text ~ '^[A-Za-z0-9]+([._-][A-Za-z0-9]+)*$'::text)))),
    CONSTRAINT fk_composicao_empresa_item_versao_mesma_empresa FOREIGN KEY (empresa_id, versao_id)
      REFERENCES public.composicao_empresa_versao(empresa_id, id) ON DELETE CASCADE
);

CREATE INDEX ix_composicao_empresa_item_empresa_id ON public.composicao_empresa_item USING btree (empresa_id);
CREATE INDEX ix_composicao_empresa_item_filha ON public.composicao_empresa_item
  USING btree (empresa_id, composicao_filha_codigo) WHERE (composicao_filha_codigo IS NOT NULL);

-- Versão comum não muda nem some. Versão da empresa não muda; só sai junto com a empresa (cascata) e só perde o autor
-- quando o usuário é apagado (ON DELETE SET NULL). Itens só entram na transação que criou a versão.
CREATE FUNCTION public.composicao_imutavel() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN
  IF TG_LEVEL = 'ROW' AND TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'composicao_empresa_versao' THEN
    IF NEW.criada_por IS NULL AND (to_jsonb(NEW) - 'criada_por') = (to_jsonb(OLD) - 'criada_por') THEN
      RETURN NEW;
    END IF;
  ELSIF TG_LEVEL = 'ROW' AND TG_OP = 'DELETE' AND TG_TABLE_NAME IN ('composicao_empresa_versao', 'composicao_empresa_item') THEN
    RETURN OLD;
  ELSIF TG_LEVEL = 'ROW' AND TG_OP = 'INSERT' AND TG_TABLE_NAME = 'composicao_comum_item' THEN
    IF EXISTS (SELECT 1 FROM public.composicao_comum_versao v WHERE v.id = NEW.versao_id AND v.publicada_em = now()) THEN
      RETURN NEW;
    END IF;
  ELSIF TG_LEVEL = 'ROW' AND TG_OP = 'INSERT' AND TG_TABLE_NAME = 'composicao_empresa_item' THEN
    IF EXISTS (SELECT 1 FROM public.composicao_empresa_versao v
               WHERE v.empresa_id = NEW.empresa_id AND v.id = NEW.versao_id AND v.criada_em = now()) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'versão de composição é imutável (% em %)', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'integrity_constraint_violation';
END
$$;

CREATE TRIGGER composicao_comum_versao_imutavel BEFORE UPDATE OR DELETE ON public.composicao_comum_versao
  FOR EACH ROW EXECUTE FUNCTION public.composicao_imutavel();
CREATE TRIGGER composicao_comum_item_imutavel BEFORE INSERT OR UPDATE OR DELETE ON public.composicao_comum_item
  FOR EACH ROW EXECUTE FUNCTION public.composicao_imutavel();
CREATE TRIGGER composicao_empresa_versao_imutavel BEFORE UPDATE OR DELETE ON public.composicao_empresa_versao
  FOR EACH ROW EXECUTE FUNCTION public.composicao_imutavel();
CREATE TRIGGER composicao_empresa_item_imutavel BEFORE INSERT OR UPDATE OR DELETE ON public.composicao_empresa_item
  FOR EACH ROW EXECUTE FUNCTION public.composicao_imutavel();
CREATE TRIGGER composicao_comum_versao_sem_truncate BEFORE TRUNCATE ON public.composicao_comum_versao
  FOR EACH STATEMENT EXECUTE FUNCTION public.composicao_imutavel();
CREATE TRIGGER composicao_comum_item_sem_truncate BEFORE TRUNCATE ON public.composicao_comum_item
  FOR EACH STATEMENT EXECUTE FUNCTION public.composicao_imutavel();
CREATE TRIGGER composicao_empresa_versao_sem_truncate BEFORE TRUNCATE ON public.composicao_empresa_versao
  FOR EACH STATEMENT EXECUTE FUNCTION public.composicao_imutavel();
CREATE TRIGGER composicao_empresa_item_sem_truncate BEFORE TRUNCATE ON public.composicao_empresa_item
  FOR EACH STATEMENT EXECUTE FUNCTION public.composicao_imutavel();

ALTER TABLE public.composicao_empresa_versao ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.composicao_empresa_item ENABLE ROW LEVEL SECURITY;

CREATE POLICY isolamento_empresa ON public.composicao_empresa_versao
  USING ((empresa_id = public.app_empresa_id())) WITH CHECK ((empresa_id = public.app_empresa_id()));
CREATE POLICY isolamento_empresa ON public.composicao_empresa_item
  USING ((empresa_id = public.app_empresa_id())) WITH CHECK ((empresa_id = public.app_empresa_id()));

REVOKE ALL ON TABLE public.composicao_comum_versao, public.composicao_comum_item,
  public.composicao_empresa_versao, public.composicao_empresa_item FROM PUBLIC;
REVOKE ALL ON FUNCTION public.composicao_imutavel() FROM PUBLIC;
GRANT SELECT ON TABLE public.composicao_comum_versao, public.composicao_comum_item TO traco_app;
GRANT SELECT, INSERT ON TABLE public.composicao_empresa_versao, public.composicao_empresa_item TO traco_app;

COMMIT;
