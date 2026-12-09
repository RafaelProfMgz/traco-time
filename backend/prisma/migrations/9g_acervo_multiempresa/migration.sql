BEGIN;

-- Identidade fornecida pelo importador, independente do nome exibido e da coleção importada pela web.
ALTER TABLE public.obra ADD COLUMN chave_origem varchar(255),
    ADD CONSTRAINT uq_obra_empresa_chave_origem UNIQUE (empresa_id, chave_origem);

-- Um objeto pode atender mais de um documento. A chave continua exclusiva entre empresas
-- e associada a um único hash. Os IDs e a linhagem de documentos já cadastrados são preservados.
CREATE TABLE public.documento_arquivo (
    s3_key varchar(512) PRIMARY KEY,
    empresa_id uuid NOT NULL REFERENCES public.empresa(id) ON DELETE CASCADE,
    sha256 varchar(64) NOT NULL,
    CONSTRAINT uq_documento_arquivo_origem UNIQUE (empresa_id, s3_key, sha256)
);

INSERT INTO public.documento_arquivo (empresa_id, s3_key, sha256)
SELECT empresa_id, s3_key, sha256 FROM public.documento;

ALTER TABLE public.documento
    DROP CONSTRAINT uq_documento_s3_key,
    DROP CONSTRAINT uq_documento_empresa_sha256,
    ADD CONSTRAINT uq_documento_empresa_obra_sha256 UNIQUE NULLS NOT DISTINCT (empresa_id, obra_id, sha256),
    ADD CONSTRAINT fk_documento_arquivo FOREIGN KEY (empresa_id, s3_key, sha256)
        REFERENCES public.documento_arquivo (empresa_id, s3_key, sha256);
CREATE INDEX ix_documento_empresa_sha256 ON public.documento (empresa_id, sha256, id);
CREATE INDEX ix_documento_arquivo_vinculo ON public.documento (empresa_id, s3_key, sha256);

ALTER TABLE public.documento_arquivo ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolamento_empresa ON public.documento_arquivo TO traco_app
    USING (empresa_id = public.app_empresa_id()) WITH CHECK (empresa_id = public.app_empresa_id());
GRANT SELECT, INSERT ON public.documento_arquivo TO traco_app;

CREATE FUNCTION public.registrar_documento_arquivo() RETURNS trigger
LANGUAGE plpgsql SET search_path TO pg_catalog, pg_temp AS $$
BEGIN
    INSERT INTO public.documento_arquivo (empresa_id, s3_key, sha256)
    VALUES (NEW.empresa_id, NEW.s3_key, NEW.sha256)
    ON CONFLICT (s3_key) DO NOTHING;
    RETURN NEW;
END;
$$;

CREATE TRIGGER registrar_documento_arquivo
    BEFORE INSERT OR UPDATE OF empresa_id, s3_key, sha256 ON public.documento
    FOR EACH ROW EXECUTE FUNCTION public.registrar_documento_arquivo();

INSERT INTO public.documento_vinculo (empresa_id, documento_id, obra_id)
SELECT empresa_id, id, obra_id FROM public.documento WHERE obra_id IS NOT NULL
ON CONFLICT (documento_id, obra_id) WHERE obra_id IS NOT NULL DO NOTHING;

-- Componentes e atributos independentes da tipologia da obra.
CREATE TABLE public.obra_elemento (
    id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    empresa_id uuid NOT NULL,
    obra_id integer NOT NULL,
    pai_id bigint,
    codigo varchar(80) NOT NULL CHECK (btrim(codigo) <> ''),
    nome text NOT NULL CHECK (btrim(nome) <> ''),
    tipo varchar(80) NOT NULL CHECK (btrim(tipo) <> ''),
    disciplina varchar(80),
    CONSTRAINT uq_obra_elemento_contexto UNIQUE (empresa_id, obra_id, id),
    CONSTRAINT uq_obra_elemento_codigo UNIQUE (empresa_id, obra_id, codigo),
    CONSTRAINT fk_obra_elemento_obra FOREIGN KEY (empresa_id, obra_id)
        REFERENCES public.obra (empresa_id, id) ON DELETE CASCADE,
    CONSTRAINT fk_obra_elemento_pai FOREIGN KEY (empresa_id, obra_id, pai_id)
        REFERENCES public.obra_elemento (empresa_id, obra_id, id),
    -- Ordem acíclica para a hierarquia: um pai deve existir antes dos seus descendentes.
    CONSTRAINT ck_obra_elemento_hierarquia CHECK (pai_id < id)
);
CREATE INDEX ix_obra_elemento_pai ON public.obra_elemento (empresa_id, obra_id, pai_id);

CREATE TABLE public.atributo_tecnico (
    empresa_id uuid NOT NULL REFERENCES public.empresa (id) ON DELETE CASCADE,
    codigo varchar(80) NOT NULL CHECK (btrim(codigo) <> ''),
    nome text NOT NULL CHECK (btrim(nome) <> ''),
    tipo varchar(10) NOT NULL CHECK (tipo IN ('numero', 'texto')),
    unidade_canonica varchar(20),
    unidade_chave varchar(20) GENERATED ALWAYS AS (coalesce(unidade_canonica, '')) STORED NOT NULL,
    CONSTRAINT pk_atributo_tecnico PRIMARY KEY (empresa_id, codigo),
    CONSTRAINT uq_atributo_tecnico_tipo UNIQUE (empresa_id, codigo, tipo, unidade_chave),
    CONSTRAINT ck_atributo_tecnico_unidade CHECK (unidade_canonica IS NULL OR tipo = 'numero')
);

ALTER TABLE public.campo_extraido
    ADD COLUMN elemento_id bigint,
    ADD COLUMN atributo_codigo varchar(80),
    ADD COLUMN tipo_valor varchar(10),
    ADD COLUMN valor_original text,
    ADD COLUMN unidade_chave varchar(20) GENERATED ALWAYS AS (coalesce(unidade, '')) STORED NOT NULL,
    ADD COLUMN aba varchar(120),
    ADD COLUMN linha integer,
    ADD COLUMN coluna varchar(20),
    ADD COLUMN valor_numerico numeric GENERATED ALWAYS AS (
        CASE
            WHEN (tipo_valor = 'numero' OR (tipo_valor IS NULL AND unidade IS NOT NULL))
                 AND btrim(valor) ~ '^[+-]?[0-9]{1,60}([.][0-9]{1,30})?$'
            THEN btrim(valor)::numeric
        END
    ) STORED,
    ADD CONSTRAINT fk_campo_extraido_elemento FOREIGN KEY (empresa_id, obra_id, elemento_id)
        REFERENCES public.obra_elemento (empresa_id, obra_id, id),
    ADD CONSTRAINT fk_campo_extraido_atributo FOREIGN KEY (empresa_id, atributo_codigo, tipo_valor, unidade_chave)
        REFERENCES public.atributo_tecnico (empresa_id, codigo, tipo, unidade_chave),
    ADD CONSTRAINT ck_campo_extraido_tipo CHECK (
        (atributo_codigo IS NULL OR tipo_valor IS NOT NULL)
        AND (tipo_valor IS NULL OR tipo_valor IN ('numero', 'texto'))
        AND (tipo_valor IS DISTINCT FROM 'numero' OR valor IS NULL OR valor_numerico IS NOT NULL)
    ),
    ADD CONSTRAINT ck_campo_extraido_celula CHECK (
        (linha IS NULL OR (linha > 0 AND aba IS NOT NULL))
        AND (coluna IS NULL OR linha IS NOT NULL)
    );

CREATE INDEX ix_campo_extraido_elemento ON public.campo_extraido (empresa_id, obra_id, elemento_id)
    WHERE elemento_id IS NOT NULL;
CREATE INDEX ix_campo_extraido_atributo_valor ON public.campo_extraido (empresa_id, atributo_codigo, valor_numerico)
    WHERE atributo_codigo IS NOT NULL AND valor_numerico IS NOT NULL AND status IN ('aprovado', 'corrigido');

ALTER TABLE public.obra_elemento ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.atributo_tecnico ENABLE ROW LEVEL SECURITY;
CREATE POLICY isolamento_empresa ON public.obra_elemento TO traco_app
    USING (empresa_id = public.app_empresa_id()) WITH CHECK (empresa_id = public.app_empresa_id());
CREATE POLICY isolamento_empresa ON public.atributo_tecnico TO traco_app
    USING (empresa_id = public.app_empresa_id()) WITH CHECK (empresa_id = public.app_empresa_id());
GRANT SELECT, INSERT, UPDATE, DELETE ON public.obra_elemento, public.atributo_tecnico TO traco_app;
GRANT USAGE ON SEQUENCE public.obra_elemento_id_seq TO traco_app;

COMMIT;
