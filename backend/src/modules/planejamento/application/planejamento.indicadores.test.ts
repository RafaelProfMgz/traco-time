import assert from "node:assert/strict";
import { test } from "node:test";
import { ErroAcesso } from "../../empresa/domain/acesso";
import type { ObraParaIndicador } from "../domain/indicador-historico";
import {
  ATOR, CandidatosFalsos, DadosFalsos, EMPRESA_A, EMPRESA_B, ModeloFalso, RankingFalso, ReferenciasFalsas, SEGREDO, validarChavesFalso,
} from "./dobles";
import { PlanejamentoService } from "./planejamento.service";

const acesso = (empresa: string) => ({ empresa, permissoes: ["obra:ver"] });

const privada = (id: number, empresa: string, area_m2: string | null, quantidade: string) => ({
  empresa, origem: "privada" as const, obra_id: id, modelo_versao_id: null, nome: `Obra fictícia ${id}`, area_m2,
  itens: [{ descricao: "Piso industrial", unidade: "m³", quantidade }],
});
const modelo = (id: number, area_m2: string, quantidade: string): ObraParaIndicador => ({
  origem: "comum", obra_id: null, modelo_versao_id: id, nome: `Modelo fictício (versão ${id})`, area_m2,
  itens: [{ descricao: "Piso industrial", unidade: "m³", quantidade }],
});

function montar(referencias?: ReferenciasFalsas) {
  return new PlanejamentoService({
    dados: new DadosFalsos([], {}), candidatos: new CandidatosFalsos({}), ranking: new RankingFalso(), modelo: new ModeloFalso(),
    validarChaves: validarChavesFalso, nomeDoModelo: "m", segredoDaRevisao: SEGREDO, referenciasDoIndicador: referencias,
  });
}

test("indicadores: obras da empresa e modelos publicados entram; retirado vai para obras_fora; id repetido conta uma vez", async () => {
  const referencias = new ReferenciasFalsas(
    [privada(1, EMPRESA_A, "1000", "100")],
    [{ obra: modelo(7, "2000", "300"), estado: "publicada" }, { obra: modelo(8, "1000", "900"), estado: "retirada" }],
  );
  const r = await montar(referencias).indicadores(ATOR, acesso(EMPRESA_A), { obras: [1, 1], modelos: [7, 8] });
  assert.deepEqual(referencias.chamadas.map(({ tipo, id }) => [tipo, id]), [["obra", 1], ["modelo", 7], ["modelo", 8]]);
  const [piso] = r.indicadores;
  assert.deepEqual([piso.amostra, piso.indicador], [2, "0.125"]);
  assert.deepEqual(piso.obras_usadas.map((u) => [u.origem, u.obra_id, u.modelo_versao_id]), [["privada", 1, null], ["comum", null, 7]]);
  assert.deepEqual(r.obras_fora.map((o) => [o.modelo_versao_id, o.motivo]), [[8, "versão retirada do catálogo: não entra em sugestões novas"]]);
});

test("indicadores: obra de outra empresa é 404 e porta ausente é 503, nunca lista vazia", async () => {
  const referencias = new ReferenciasFalsas([privada(1, EMPRESA_A, "1000", "100")]);
  await assert.rejects(
    montar(referencias).indicadores(ATOR, acesso(EMPRESA_B), { obras: [1], modelos: [] }),
    (e: unknown) => e instanceof ErroAcesso && e.status === 404,
  );
  await assert.rejects(
    montar().indicadores(ATOR, acesso(EMPRESA_A), { obras: [1], modelos: [] }),
    (e: unknown) => e instanceof ErroAcesso && e.status === 503,
  );
});
