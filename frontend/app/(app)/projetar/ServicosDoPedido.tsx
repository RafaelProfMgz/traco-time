"use client";

import { Plus, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type FormEvent } from "react";
import { DetalheDoServico } from "@/components/DetalheDoServico";
import { Alerta, botao, campo } from "@/components/ui";
import {
  calcularServicos,
  dataDeHoje,
  levarAoRascunho,
  listarComposicoes,
  MAXIMO_JUSTIFICATIVA,
  MAXIMO_SERVICOS,
  ROTULOS_DA_MEDICAO,
  servicosParaRecalcular,
  validarAjuste,
  type AjusteManual,
  type CalculoDeServicos,
  type ComposicaoDaEmpresa,
  type Medicao,
  type RegimeSinapi,
  type ServicoACalcular,
  type ServicoCalculado,
} from "@/lib/calculo";
import { formatarNumeroLivre } from "@/lib/formato";
import { useIntegracoes } from "@/lib/integracoes";
import type { PedidoRevisavel } from "@/lib/tipos";

type LinhaDoPedido = { id: number; codigo: string; medicao: Medicao | "" };
type PreferenciasSinapi = { ativo: boolean; uf: string; regime: RegimeSinapi };

let ultimaLinha = 0;
const novaLinha = (codigo = "", medicao: Medicao | "" = "area_x_espessura"): LinhaDoPedido => ({ id: ++ultimaLinha, codigo, medicao });

const SITUACOES = {
  incluido: "Serviços levados ao rascunho do orçamento.",
  substituido: "O rascunho passou a usar este cálculo, no lugar do anterior.",
  ja_no_rascunho: "Este cálculo já está no rascunho.",
} as const;

/** Etapa E3: serviços, insumos e horas a partir das medidas da revisão do pedido, e o caminho até o rascunho. */
export function ServicosDoPedido({
  empresaId,
  revisao,
  noRascunho,
  precos,
  aoLevarAoRascunho,
}: {
  empresaId?: string;
  revisao: PedidoRevisavel | null | undefined;
  noRascunho: CalculoDeServicos | null;
  precos: boolean;
  aoLevarAoRascunho: (calculo: CalculoDeServicos) => void;
}) {
  const id = useId();
  const [linhas, setLinhas] = useState<LinhaDoPedido[]>(() =>
    noRascunho?.servicos.length
      ? noRascunho.servicos.map((s) => novaLinha(s.codigo, s.medicao ?? ""))
      : [novaLinha()],
  );
  const [ajustes, setAjustes] = useState<Record<string, AjusteManual>>(() =>
    Object.fromEntries((noRascunho?.servicos ?? []).flatMap((s) => (s.ajuste_manual ? [[s.codigo, s.ajuste_manual]] : []))),
  );
  const [dataBase, setDataBase] = useState(() => noRascunho?.data_base ?? dataDeHoje());
  const integracoes = useIntegracoes();
  const integracaoSinapi = integracoes && "dados" in integracoes
    ? integracoes.dados.integracoes.find((item) => item.id === "sinapi")
    : undefined;
  const consultandoIntegracoes = Boolean(empresaId) && integracoes === null;
  const [preferenciasSinapi, setPreferenciasSinapi] = useState<Partial<PreferenciasSinapi>>({});
  const ufPadrao = integracaoSinapi?.configuracao.uf_padrao;
  const sinapi: PreferenciasSinapi = {
    ativo: integracaoSinapi?.ativa === true && (preferenciasSinapi.ativo ?? true),
    uf: preferenciasSinapi.uf ?? (revisao?.campos.uf?.valor || (typeof ufPadrao === "string" ? ufPadrao : "")),
    regime: preferenciasSinapi.regime ?? (integracaoSinapi?.configuracao.regime_padrao === "desonerado" ? "desonerado" : "nao_desonerado"),
  };
  const [calculo, setCalculo] = useState<CalculoDeServicos | null>(noRascunho);
  const [calculando, setCalculando] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [composicoes, setComposicoes] = useState<ComposicaoDaEmpresa[]>([]);
  const emAndamento = useRef(false);

  useEffect(() => {
    if (!empresaId) return;
    const abortar = new AbortController();
    listarComposicoes(empresaId, abortar.signal)
      .then((lista) => {
        if (!abortar.signal.aborted) setComposicoes(lista);
      })
      .catch(() => undefined);
    return () => abortar.abort();
  }, [empresaId]);

  if (!revisao) {
    return (
      <p className="text-sm text-muted">
        O cálculo de serviços usa as medidas confirmadas do pedido. Envie o pedido pelo assistente para ter a revisão das medidas.
      </p>
    );
  }
  const pedido = revisao;

  const preenchidas = linhas.filter((l) => l.codigo.trim());
  const naoCalculado = calculo === null;

  async function calcular(comAjustes = ajustes) {
    if (emAndamento.current || !empresaId || consultandoIntegracoes) return;
    if (!preenchidas.length) {
      setErro("Informe o código de pelo menos uma composição.");
      return;
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dataBase)) {
      setErro("Informe a data-base.");
      return;
    }
    if (sinapi.ativo && !/^[A-Za-z]{2}$/.test(sinapi.uf.trim())) {
      setErro("Informe a UF da referência SINAPI (ex.: MT).");
      return;
    }
    emAndamento.current = true;
    setCalculando(true);
    setErro(null);
    setAviso(null);
    const servicos: ServicoACalcular[] = preenchidas.map((l) => ({
      codigo: l.codigo.trim(),
      medicao: l.medicao || null,
      ajuste_manual: comAjustes[l.codigo.trim()] ?? null,
    }));
    try {
      const resultado = await calcularServicos(empresaId, {
        revisao: pedido,
        data_base: dataBase,
        servicos: servicosParaRecalcular(servicos, calculo),
        ...(sinapi.ativo
          ? { fontes: ["tabela_propria", "fornecedor", "sinapi"], sinapi: { uf: sinapi.uf.trim().toUpperCase(), regime: sinapi.regime } }
          : {}),
      });
      setCalculo(resultado);
      if (resultado.afetados.length) setAviso(`A medida mudou em ${resultado.afetados.join(", ")} desde o último cálculo.`);
    } catch (causa) {
      setErro(causa instanceof Error ? causa.message : "Não foi possível calcular os serviços.");
    } finally {
      emAndamento.current = false;
      setCalculando(false);
    }
  }

  function enviar(e: FormEvent) {
    e.preventDefault();
    void calcular();
  }

  function aplicarAjuste(codigo: string, ajuste: AjusteManual | null) {
    const novos = { ...ajustes };
    if (ajuste) novos[codigo] = ajuste;
    else delete novos[codigo];
    setAjustes(novos);
    void calcular(novos);
  }

  function levar() {
    if (!calculo) return;
    const { situacao } = levarAoRascunho(noRascunho, calculo);
    aoLevarAoRascunho(calculo);
    setAviso(SITUACOES[situacao]);
  }

  const jaNoRascunho = calculo !== null && noRascunho?.geracao_id === calculo.geracao_id;

  return (
    <section aria-labelledby={`${id}-titulo`} className="flex flex-col gap-4">
      <div>
        <h3 id={`${id}-titulo`} className="text-base font-semibold">Serviços pelas medidas do pedido</h3>
        <p className="text-sm text-muted">
          Quantidades pela regra de medição e insumos pela composição vigente na data-base. O que faltar aparece como pendência, nunca como zero.
        </p>
      </div>

      <form onSubmit={enviar} noValidate className="flex flex-col gap-3">
        <datalist id={`${id}-composicoes`}>
          {composicoes.map((c) => (
            <option key={c.codigo} value={c.codigo}>{`${c.descricao} (${c.unidade})`}</option>
          ))}
        </datalist>
        <ul className="flex flex-col gap-2">
          {linhas.map((linha, n) => (
            <li key={linha.id} className="grid grid-cols-[minmax(0,1fr)_auto] gap-2 sm:grid-cols-[minmax(0,1fr)_12rem_auto]">
              <div className="flex min-w-0 flex-col gap-1">
                <label htmlFor={`${id}-codigo-${linha.id}`} className="text-xs font-medium text-muted">Composição {n + 1}</label>
                <input
                  id={`${id}-codigo-${linha.id}`}
                  list={`${id}-composicoes`}
                  value={linha.codigo}
                  maxLength={60}
                  placeholder="Código, ex.: PISO-CONC"
                  onChange={(e) => setLinhas((atual) => atual.map((l) => (l.id === linha.id ? { ...l, codigo: e.target.value } : l)))}
                  className={`${campo} h-11 font-mono text-sm`}
                />
              </div>
              <div className="col-span-2 row-start-2 flex min-w-0 flex-col gap-1 sm:col-span-1 sm:row-start-auto">
                <label htmlFor={`${id}-medicao-${linha.id}`} className="text-xs font-medium text-muted">Regra de medição</label>
                <select
                  id={`${id}-medicao-${linha.id}`}
                  value={linha.medicao}
                  onChange={(e) => setLinhas((atual) => atual.map((l) => (l.id === linha.id ? { ...l, medicao: e.target.value as Medicao | "" } : l)))}
                  className={`${campo} h-11`}
                >
                  {(Object.keys(ROTULOS_DA_MEDICAO) as Medicao[]).map((m) => (
                    <option key={m} value={m}>{ROTULOS_DA_MEDICAO[m]}</option>
                  ))}
                  <option value="">Só a quantidade adotada</option>
                </select>
              </div>
              <button
                type="button"
                disabled={linhas.length === 1}
                onClick={() => setLinhas((atual) => atual.filter((l) => l.id !== linha.id))}
                className="mt-5 grid size-11 place-items-center self-start rounded-lg text-muted hover:bg-surface-muted hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring disabled:opacity-40"
              >
                <Trash2 aria-hidden="true" className="size-4" />
                <span className="sr-only">Remover composição {n + 1}</span>
              </button>
            </li>
          ))}
        </ul>
        <button
          type="button"
          disabled={linhas.length >= MAXIMO_SERVICOS}
          onClick={() => setLinhas((atual) => [...atual, novaLinha()])}
          className={`${botao.fantasma} self-start`}
        >
          <Plus aria-hidden="true" className="size-4" /> Adicionar composição
        </button>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="flex flex-col gap-1">
            <label htmlFor={`${id}-data`} className="text-xs font-medium text-muted">Data-base</label>
            <input id={`${id}-data`} type="date" value={dataBase} onChange={(e) => setDataBase(e.target.value)} className={`${campo} h-11`} />
          </div>
          <fieldset className="flex flex-col gap-1">
            <legend className="text-xs font-medium text-muted">Referência SINAPI</legend>
            <label className="flex min-h-11 items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={sinapi.ativo}
                disabled={integracaoSinapi?.ativa !== true}
                onChange={(e) => setPreferenciasSinapi((s) => ({ ...s, ativo: e.target.checked }))}
                className="size-5 accent-[var(--primary)]"
              />
              Usar o SINAPI depois da tabela própria e dos fornecedores
            </label>
            {integracaoSinapi?.ativa === false ? (
              <p className="text-sm text-muted">
                SINAPI desligado em <Link href="/integracoes?id=sinapi" className="font-medium text-primary-text underline">Integrações</Link>.
              </p>
            ) : null}
            {consultandoIntegracoes ? <p role="status" className="text-sm text-muted">Consultando integração SINAPI…</p> : null}
            {integracoes && !integracaoSinapi ? (
              <p className="text-sm text-muted">Não foi possível consultar a integração SINAPI.</p>
            ) : null}
            {sinapi.ativo ? (
              <div className="grid grid-cols-[5rem_minmax(0,1fr)] gap-2">
                <label className="sr-only" htmlFor={`${id}-uf`}>UF do SINAPI</label>
                <input
                  id={`${id}-uf`}
                  value={sinapi.uf}
                  maxLength={2}
                  placeholder="UF"
                  onChange={(e) => setPreferenciasSinapi((s) => ({ ...s, uf: e.target.value }))}
                  className={`${campo} h-11`}
                />
                <label className="sr-only" htmlFor={`${id}-regime`}>Regime do SINAPI</label>
                <select
                  id={`${id}-regime`}
                  value={sinapi.regime}
                  onChange={(e) => setPreferenciasSinapi((s) => ({ ...s, regime: e.target.value as RegimeSinapi }))}
                  className={`${campo} h-11`}
                >
                  <option value="nao_desonerado">Não desonerado</option>
                  <option value="desonerado">Desonerado</option>
                </select>
              </div>
            ) : null}
          </fieldset>
        </div>

        {erro ? <Alerta tom="danger" titulo="Cálculo não concluído"><p>{erro}</p></Alerta> : null}

        <div className="flex flex-wrap gap-2">
          <button type="submit" disabled={calculando || !empresaId || consultandoIntegracoes} className={naoCalculado ? botao.primario : botao.secundario}>
            {calculando ? "Calculando…" : naoCalculado ? "Calcular serviços" : "Recalcular"}
          </button>
          {calculo ? (
            <button type="button" onClick={levar} disabled={calculando || jaNoRascunho} className={botao.primario}>
              {jaNoRascunho ? "No rascunho" : "Levar ao rascunho"}
            </button>
          ) : null}
        </div>
        <p aria-live="polite" className="text-sm text-muted empty:hidden">{aviso}</p>
      </form>

      {calculo ? (
        <ol className="flex flex-col divide-y divide-border border-y border-border">
          {calculo.servicos.map((s) => (
            <li key={s.codigo} className="py-4">
              <DetalheDoServico
                servico={s}
                precos={precos}
                nivelTitulo={4}
                acoes={<AjusteDaQuantidade servico={s} desabilitado={calculando} aoAplicar={(a) => aplicarAjuste(s.codigo, a)} />}
              />
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  );
}

function AjusteDaQuantidade({
  servico,
  desabilitado,
  aoAplicar,
}: {
  servico: ServicoCalculado;
  desabilitado: boolean;
  aoAplicar: (ajuste: AjusteManual | null) => void;
}) {
  const id = useId();
  const [aberto, setAberto] = useState(false);
  const [quantidade, setQuantidade] = useState(() =>
    servico.ajuste_manual?.quantidade ?? (servico.quantidade_adotada ? formatarNumeroLivre(Number(servico.quantidade_adotada), 4).replace(/\./g, "") : ""),
  );
  const [justificativa, setJustificativa] = useState(servico.ajuste_manual?.justificativa ?? "");
  const [erro, setErro] = useState<string | null>(null);

  function aplicar(e: FormEvent) {
    e.preventDefault();
    const r = validarAjuste(quantidade, justificativa);
    if ("erro" in r) return setErro(r.erro);
    setErro(null);
    setAberto(false);
    aoAplicar(r.ajuste);
  }

  if (!aberto) {
    return (
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={desabilitado} onClick={() => setAberto(true)} className={botao.pequeno}>
          {servico.ajuste_manual ? "Alterar ajuste" : "Ajustar quantidade"}
        </button>
        {servico.ajuste_manual ? (
          <button type="button" disabled={desabilitado} onClick={() => aoAplicar(null)} className={botao.fantasma}>
            Voltar à calculada
          </button>
        ) : null}
      </div>
    );
  }

  return (
    <form onSubmit={aplicar} noValidate className="flex flex-col gap-3 rounded-md border border-border bg-surface-muted/50 p-3">
      <div className="flex max-w-xs flex-col gap-1">
        <label htmlFor={`${id}-q`} className="text-xs font-medium">
          Quantidade adotada{servico.unidade ? `, em ${servico.unidade}` : ""}
        </label>
        <input
          id={`${id}-q`}
          inputMode="decimal"
          value={quantidade}
          onChange={(e) => setQuantidade(e.target.value)}
          aria-invalid={Boolean(erro)}
          aria-describedby={erro ? `${id}-erro` : undefined}
          className={`${campo} h-11 text-right tabular-nums`}
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={`${id}-j`} className="text-xs font-medium">Justificativa</label>
        <textarea
          id={`${id}-j`}
          rows={2}
          required
          maxLength={MAXIMO_JUSTIFICATIVA}
          value={justificativa}
          onChange={(e) => setJustificativa(e.target.value)}
          aria-invalid={Boolean(erro)}
          aria-describedby={erro ? `${id}-erro` : undefined}
          className={`${campo} py-2`}
        />
      </div>
      {erro ? <p id={`${id}-erro`} role="alert" className="text-sm text-danger">{erro}</p> : null}
      <div className="flex flex-wrap gap-2">
        <button type="submit" disabled={desabilitado} className={botao.primario}>Aplicar e recalcular</button>
        <button type="button" onClick={() => setAberto(false)} className={botao.secundario}>Cancelar</button>
      </div>
    </form>
  );
}
