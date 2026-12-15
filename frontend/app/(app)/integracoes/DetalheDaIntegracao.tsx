"use client";

import { ArrowUpRight, Hammer } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import { Alerta, botao, campo } from "@/components/ui";
import { ApiErro } from "@/lib/api";
import { formatarData } from "@/lib/formato";
import {
  houveMudanca, salvarIntegracao, validarFormulario,
  type CampoDeConfiguracao, type Configuracao, type Integracao,
} from "@/lib/integracoes";

export const SOMENTE_LEITURA = "Só o administrador da empresa altera as integrações.";

function CampoDeIntegracao({
  definicao,
  valor,
  erro,
  aoAlterar,
}: {
  definicao: CampoDeConfiguracao;
  valor: Configuracao[string] | undefined;
  erro?: string;
  aoAlterar: (valor: Configuracao[string]) => void;
}) {
  const id = useId();
  const ajuda = definicao.ajuda ? `${id}-ajuda` : undefined;
  const idErro = erro ? `${id}-erro` : undefined;
  const atributos = {
    id,
    "aria-invalid": erro ? true : undefined,
    "aria-describedby": [ajuda, idErro].filter(Boolean).join(" ") || undefined,
  };
  const valorTexto = typeof valor === "string" ? valor : "";
  const className = `${campo} min-h-11 w-full aria-invalid:border-danger`;

  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      {definicao.tipo === "booleano" ? (
        <label htmlFor={id} className="flex min-h-11 items-center gap-2 text-sm font-medium">
          <input
            {...atributos}
            type="checkbox"
            checked={valor === true}
            onChange={(e) => aoAlterar(e.target.checked)}
            className="size-5 shrink-0 accent-primary"
          />
          {definicao.rotulo}
        </label>
      ) : (
        <>
          <label htmlFor={id} className="text-sm font-medium">{definicao.rotulo}</label>
          {definicao.tipo === "selecao" ? (
            <select
              {...atributos}
              className={className}
              value={valorTexto}
              required={definicao.obrigatorio}
              onChange={(e) => aoAlterar(e.target.value || null)}
            >
              {definicao.obrigatorio
                ? <option value="" disabled>Selecione</option>
                : <option value="">Não definido</option>}
              {definicao.opcoes.map((opcao) => <option key={opcao.valor} value={opcao.valor}>{opcao.rotulo}</option>)}
            </select>
          ) : (
            <input
              {...atributos}
              type={definicao.tipo === "texto" ? "text" : definicao.tipo}
              className={className}
              value={valorTexto}
              required={definicao.obrigatorio}
              maxLength={definicao.max}
              onChange={(e) => aoAlterar(e.target.value || null)}
            />
          )}
        </>
      )}
      {ajuda ? <p id={ajuda} className="text-sm text-muted">{definicao.ajuda}</p> : null}
      {idErro ? <p id={idErro} className="text-sm text-danger">{erro}</p> : null}
    </div>
  );
}

export function DetalheDaIntegracao({
  empresa,
  item,
  podeGerenciar,
  aoSalvar,
}: {
  empresa: string;
  item: Integracao;
  podeGerenciar: boolean;
  aoSalvar: (item: Integracao) => void;
}) {
  const [ativa, definirAtiva] = useState(item.ativa);
  const [valores, definirValores] = useState(item.configuracao);
  const [salvando, definirSalvando] = useState(false);
  const [salvou, definirSalvou] = useState(false);
  const [erroGeral, definirErroGeral] = useState("");
  const [errosDaApi, definirErrosDaApi] = useState<Record<string, string>>({});
  const erros = { ...errosDaApi, ...validarFormulario(item.campos, valores) };
  const podeSalvar = podeGerenciar && !salvando && !Object.keys(erros).length && houveMudanca(item, valores, ativa);
  const provedor = item.id === "login-google" ? "Google" : item.id === "login-microsoft" ? "Microsoft" : null;

  function limparAvisos() {
    definirSalvou(false);
    definirErroGeral("");
    definirErrosDaApi({});
  }

  async function salvar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!podeSalvar) return;
    limparAvisos();
    definirSalvando(true);
    try {
      const salva = await salvarIntegracao(empresa, item.id, { ativa, configuracao: valores });
      definirAtiva(salva.ativa);
      definirValores(salva.configuracao);
      aoSalvar(salva);
      definirSalvou(true);
    } catch (erro) {
      if (erro instanceof ApiErro && erro.status === 422 && erro.detalhe && typeof erro.detalhe === "object") {
        const campos = new Set(item.campos.map(({ chave }) => chave));
        const mensagens = Object.entries(erro.detalhe).filter((entrada): entrada is [string, string] =>
          typeof entrada[1] === "string",
        );
        definirErrosDaApi(Object.fromEntries(mensagens.filter(([chave]) => campos.has(chave))));
        const geral = mensagens.filter(([chave]) => !campos.has(chave)).map(([, mensagem]) => mensagem).join(" ");
        definirErroGeral(geral || "Confira os dados da integração e tente novamente.");
      } else {
        definirErroGeral(erro instanceof Error ? erro.message : "Não foi possível salvar a integração.");
      }
    } finally {
      definirSalvando(false);
    }
  }

  if (item.situacao === "em_desenvolvimento") {
    return (
      <div className="flex flex-col gap-4">
        <p className="text-sm leading-relaxed">{item.descricao}</p>
        <p className="flex items-start gap-2 rounded-lg border border-warning/30 bg-warning-bg px-4 py-3 text-sm text-warning">
          <Hammer aria-hidden="true" className="mt-0.5 size-4 shrink-0" />
          Em desenvolvimento. Ainda não pode ser ligada.
        </p>
        {podeGerenciar && item.issue ? (
          <a
            className={`${botao.fantasma} self-start`}
            href={`https://github.com/RafaelProfMgz/traco-time/issues/${item.issue}`}
            target="_blank"
            rel="noreferrer"
          >
            Acompanhar issue #{item.issue} <ArrowUpRight aria-hidden="true" className="size-4" />
          </a>
        ) : null}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <p className="text-sm leading-relaxed">{item.descricao}</p>
      <section aria-label="Que dados saem do TRAÇO" className="rounded-lg border border-border bg-surface-muted px-4 py-3">
        <h2 className="text-sm font-semibold">Que dados saem do TRAÇO</h2>
        <p className="mt-1 text-sm leading-relaxed text-muted">{item.dadosQueSaem}</p>
      </section>
      {!podeGerenciar ? <p className="text-sm text-muted">{SOMENTE_LEITURA}</p> : null}

      <form onSubmit={(e) => void salvar(e)} noValidate className="flex flex-col gap-4">
        <fieldset disabled={!podeGerenciar || salvando} aria-label="Configuração da integração" className="flex min-w-0 flex-col gap-4">
          <label className="flex min-h-12 items-center gap-3 rounded-lg border border-border px-4 text-sm font-semibold">
            <input
              type="checkbox"
              role="switch"
              checked={ativa}
              onChange={(e) => {
                definirAtiva(e.target.checked);
                limparAvisos();
              }}
              className="peer sr-only"
            />
            <span
              aria-hidden="true"
              className="relative h-6 w-11 shrink-0 rounded-full border border-border-input bg-surface-muted transition-colors after:absolute after:top-[3px] after:left-[3px] after:size-4 after:rounded-full after:bg-muted after:transition-transform after:content-[''] peer-checked:border-primary peer-checked:bg-primary peer-checked:after:translate-x-5 peer-checked:after:bg-primary-foreground peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-ring peer-disabled:opacity-60 motion-reduce:transition-none motion-reduce:after:transition-none"
            />
            Ativar integração
          </label>
          {item.ativa && !ativa && provedor ? (
            <Alerta tom="warning" titulo={`Quem entra com ${provedor} perde o acesso a esta empresa até religar.`} />
          ) : null}
          {item.campos.map((definicao) => (
            <CampoDeIntegracao
              key={definicao.chave}
              definicao={definicao}
              valor={valores[definicao.chave]}
              erro={erros[definicao.chave]}
              aoAlterar={(valor) => {
                definirValores((atuais) => ({ ...atuais, [definicao.chave]: valor }));
                limparAvisos();
              }}
            />
          ))}
        </fieldset>

        <p className="text-xs text-muted">
          {item.atualizado_em
            ? `Última alteração por ${item.atualizado_por_nome ?? "usuário desconhecido"} em ${formatarData(item.atualizado_em)}`
            : "Usando a configuração padrão"}
        </p>
        {erroGeral ? <Alerta tom="danger" titulo={erroGeral} /> : null}
        {salvou ? <Alerta tom="success" titulo="Integração salva." /> : null}
        {podeGerenciar ? (
          <button type="submit" disabled={!podeSalvar} className={`${botao.primario} self-start`}>
            {salvando ? "Salvando…" : "Salvar"}
          </button>
        ) : null}
      </form>
    </div>
  );
}
