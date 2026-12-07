-- Catálogo comum de obras-modelo (etapa E2a): obras curadas, iguais para todas as empresas, separadas das obras privadas.
-- Sem empresa_id e sem RLS, como a base SINAPI: os papéis traco_app e traco_indexador só leem; quem publica e retira é o
-- comando de curadoria (publicar-obra-modelo), com o papel dono. Cada versão é imutável: publicar conteúdo novo cria a
-- versão seguinte, e retirar só muda o estado (a linha fica, para os orçamentos já salvos continuarem legíveis).
-- O orçamento passa a citar uma versão do catálogo em orcamento_referencia; linhas antigas são referências privadas.
BEGIN;

CREATE TABLE public.modelo_obra_versao (
    id bigint GENERATED ALWAYS AS IDENTITY,
    codigo character varying(60) NOT NULL,
    versao integer NOT NULL,
    titulo character varying(200) NOT NULL,
    tipologia character varying(80) NOT NULL,
    uf character(2) NOT NULL,
    porte_min_m2 numeric(18,4) NOT NULL,
    porte_max_m2 numeric(18,4),
    area_m2 numeric(18,4),
    data_base date NOT NULL,
    origem text NOT NULL,
    autorizacao_uso text NOT NULL,
    conteudo_sha256 character varying(64) NOT NULL,
    estado character varying(10) DEFAULT 'publicada' NOT NULL,
    publicada_em timestamp with time zone DEFAULT now() NOT NULL,
    retirada_em timestamp with time zone,
    motivo_retirada text,
    CONSTRAINT pk_modelo_obra_versao PRIMARY KEY (id),
    CONSTRAINT uq_modelo_obra_versao_codigo_versao UNIQUE (codigo, versao),
    CONSTRAINT uq_modelo_obra_versao_codigo_conteudo UNIQUE (codigo, conteudo_sha256),
    CONSTRAINT ck_modelo_obra_versao_codigo CHECK (((codigo)::text ~ '^[a-z0-9]+(-[a-z0-9]+)*$'::text)),
    CONSTRAINT ck_modelo_obra_versao_versao CHECK ((versao > 0)),
    CONSTRAINT ck_modelo_obra_versao_textos CHECK (((btrim((titulo)::text) <> '') AND (btrim((tipologia)::text) <> '')
      AND (btrim(origem) <> '') AND (btrim(autorizacao_uso) <> ''))),
    CONSTRAINT ck_modelo_obra_versao_uf CHECK ((uf = ANY (ARRAY[
      'AC', 'AL', 'AM', 'AP', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MG', 'MS', 'MT', 'PA',
      'PB', 'PE', 'PI', 'PR', 'RJ', 'RN', 'RO', 'RR', 'RS', 'SC', 'SE', 'SP', 'TO'
    ]::bpchar[]))),
    CONSTRAINT ck_modelo_obra_versao_porte CHECK (((porte_min_m2 >= (0)::numeric)
      AND ((porte_max_m2 IS NULL) OR (porte_max_m2 >= porte_min_m2)))),
    CONSTRAINT ck_modelo_obra_versao_area CHECK (((area_m2 IS NULL) OR (area_m2 > (0)::numeric))),
    CONSTRAINT ck_modelo_obra_versao_data_base CHECK ((data_base = (date_trunc('month', data_base))::date)),
    CONSTRAINT ck_modelo_obra_versao_sha256 CHECK (((conteudo_sha256)::text ~ '^[0-9a-f]{64}$'::text)),
    CONSTRAINT ck_modelo_obra_versao_estado CHECK ((((estado)::text = 'publicada'::text) AND (retirada_em IS NULL)
      AND (motivo_retirada IS NULL)) OR (((estado)::text = 'retirada'::text) AND (retirada_em IS NOT NULL)))
);

CREATE INDEX ix_modelo_obra_versao_publicada ON public.modelo_obra_versao
  USING btree (uf, tipologia) WHERE ((estado)::text = 'publicada'::text);

CREATE TABLE public.modelo_obra_quantitativo (
    versao_id bigint NOT NULL,
    ordem integer NOT NULL,
    item character varying(255) NOT NULL,
    unidade character varying(20) NOT NULL,
    quantidade numeric(18,4) NOT NULL,
    CONSTRAINT pk_modelo_obra_quantitativo PRIMARY KEY (versao_id, ordem),
    CONSTRAINT ck_modelo_obra_quantitativo_ordem CHECK ((ordem > 0)),
    CONSTRAINT ck_modelo_obra_quantitativo_textos CHECK (((btrim((item)::text) <> '') AND (btrim((unidade)::text) <> ''))),
    CONSTRAINT ck_modelo_obra_quantitativo_quantidade CHECK ((quantidade >= (0)::numeric)),
    CONSTRAINT fk_modelo_obra_quantitativo_versao FOREIGN KEY (versao_id) REFERENCES public.modelo_obra_versao(id)
);

-- Fator de consumo: quanto do insumo (na unidade dele) entra por unidade de referência (por_unidade), opcionalmente
-- num serviço. Ex.: 0,1 m³ de concreto por m² de área.
CREATE TABLE public.modelo_obra_fator (
    versao_id bigint NOT NULL,
    ordem integer NOT NULL,
    servico character varying(255),
    insumo character varying(255) NOT NULL,
    unidade character varying(20) NOT NULL,
    por_unidade character varying(20) NOT NULL,
    fator numeric(20,10) NOT NULL,
    CONSTRAINT pk_modelo_obra_fator PRIMARY KEY (versao_id, ordem),
    CONSTRAINT ck_modelo_obra_fator_ordem CHECK ((ordem > 0)),
    CONSTRAINT ck_modelo_obra_fator_textos CHECK (((servico IS NULL) OR (btrim((servico)::text) <> ''))
      AND (btrim((insumo)::text) <> '') AND (btrim((unidade)::text) <> '') AND (btrim((por_unidade)::text) <> '')),
    CONSTRAINT ck_modelo_obra_fator_fator CHECK ((fator >= (0)::numeric)),
    CONSTRAINT fk_modelo_obra_fator_versao FOREIGN KEY (versao_id) REFERENCES public.modelo_obra_versao(id)
);

-- Versão publicada não muda nem some: a única alteração aceita é publicada -> retirada, sem tocar no conteúdo.
-- Quantitativos e fatores só entram na transação que criou a versão (publicada_em = now() da transação).
CREATE FUNCTION public.modelo_obra_imutavel() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'pg_catalog', 'pg_temp'
    AS $$
BEGIN
  IF TG_LEVEL = 'ROW' AND TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'modelo_obra_versao' THEN
    IF OLD.estado = 'publicada' AND NEW.estado = 'retirada'
       AND (to_jsonb(NEW) - 'estado' - 'retirada_em' - 'motivo_retirada')
         = (to_jsonb(OLD) - 'estado' - 'retirada_em' - 'motivo_retirada') THEN
      RETURN NEW;
    END IF;
  ELSIF TG_LEVEL = 'ROW' AND TG_OP = 'INSERT' AND TG_TABLE_NAME <> 'modelo_obra_versao' THEN
    IF EXISTS (SELECT 1 FROM public.modelo_obra_versao v WHERE v.id = NEW.versao_id AND v.publicada_em = now()) THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'versão de obra-modelo é imutável (% em %)', TG_OP, TG_TABLE_NAME
    USING ERRCODE = 'integrity_constraint_violation';
END
$$;

CREATE TRIGGER modelo_obra_versao_imutavel BEFORE UPDATE OR DELETE ON public.modelo_obra_versao
  FOR EACH ROW EXECUTE FUNCTION public.modelo_obra_imutavel();
CREATE TRIGGER modelo_obra_quantitativo_imutavel BEFORE INSERT OR UPDATE OR DELETE ON public.modelo_obra_quantitativo
  FOR EACH ROW EXECUTE FUNCTION public.modelo_obra_imutavel();
CREATE TRIGGER modelo_obra_fator_imutavel BEFORE INSERT OR UPDATE OR DELETE ON public.modelo_obra_fator
  FOR EACH ROW EXECUTE FUNCTION public.modelo_obra_imutavel();
CREATE TRIGGER modelo_obra_versao_sem_truncate BEFORE TRUNCATE ON public.modelo_obra_versao
  FOR EACH STATEMENT EXECUTE FUNCTION public.modelo_obra_imutavel();
CREATE TRIGGER modelo_obra_quantitativo_sem_truncate BEFORE TRUNCATE ON public.modelo_obra_quantitativo
  FOR EACH STATEMENT EXECUTE FUNCTION public.modelo_obra_imutavel();
CREATE TRIGGER modelo_obra_fator_sem_truncate BEFORE TRUNCATE ON public.modelo_obra_fator
  FOR EACH STATEMENT EXECUTE FUNCTION public.modelo_obra_imutavel();

REVOKE ALL ON TABLE public.modelo_obra_versao, public.modelo_obra_quantitativo, public.modelo_obra_fator FROM PUBLIC;
REVOKE ALL ON FUNCTION public.modelo_obra_imutavel() FROM PUBLIC;
GRANT SELECT ON TABLE public.modelo_obra_versao, public.modelo_obra_quantitativo, public.modelo_obra_fator TO traco_app;
GRANT SELECT ON TABLE public.modelo_obra_versao, public.modelo_obra_quantitativo, public.modelo_obra_fator TO traco_indexador;

-- Referência do orçamento: privada (obra da empresa, como antes; origem NULL nas linhas antigas) ou comum (versão do
-- catálogo). A chave (orcamento_id, obra_id) vira um id próprio e dois índices únicos parciais, um por tipo de referência.
ALTER TABLE public.orcamento_referencia
  DROP CONSTRAINT pk_orcamento_referencia,
  ADD COLUMN id bigint GENERATED ALWAYS AS IDENTITY,
  ADD CONSTRAINT pk_orcamento_referencia PRIMARY KEY (id),
  ALTER COLUMN obra_id DROP NOT NULL,
  ADD COLUMN origem character varying(10),
  ADD COLUMN modelo_versao_id bigint,
  ADD CONSTRAINT ck_orcamento_referencia_origem CHECK ((((COALESCE(origem, 'privada'::character varying))::text = 'privada'::text)
    AND (obra_id IS NOT NULL) AND (modelo_versao_id IS NULL))
    OR (((origem)::text = 'comum'::text) AND (obra_id IS NULL) AND (modelo_versao_id IS NOT NULL))),
  ADD CONSTRAINT fk_orcamento_referencia_modelo_versao FOREIGN KEY (modelo_versao_id)
    REFERENCES public.modelo_obra_versao(id);

CREATE UNIQUE INDEX uq_orcamento_referencia_obra ON public.orcamento_referencia
  USING btree (orcamento_id, obra_id) WHERE (obra_id IS NOT NULL);
CREATE UNIQUE INDEX uq_orcamento_referencia_modelo_versao ON public.orcamento_referencia
  USING btree (orcamento_id, modelo_versao_id) WHERE (modelo_versao_id IS NOT NULL);

COMMIT;
