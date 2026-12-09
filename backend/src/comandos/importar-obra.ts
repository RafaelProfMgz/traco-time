import { logger } from "../infra/logging/log";
import { readConfig } from "../infra/config/config";
import { abrirAmbiente, processamentoDe } from "./obra/ambiente";
import { USO_IMPORTAR, lerArgumentosImportar } from "./obra/argumentos";
import { executar } from "./obra/executar";
import { codigoDeSaida, importar, resumoImportacao } from "./obra/importar";

/**
 * Importa a pasta de uma obra para o banco: cada arquivo vira um `documento` (hash, revisão e disciplina do caminho) e as
 * planilhas viram `item_planilha` (aba e linha de origem) ou `planilha_linha`. Tudo nasce `pendente`. Reprocessar não duplica.
 * `.xls` e `.xlsb` são lidos pelo serviço de processamento. Sai com 1 se algum arquivo deu erro.
 */
export async function main(argv: string[] = process.argv.slice(2)): Promise<void> {
  await executar("ImportarObra", USO_IMPORTAR, async () => {
    const args = lerArgumentosImportar(argv);
    if (args === "ajuda") {
      console.log(USO_IMPORTAR);
      return;
    }
    const log = (mensagem: string) => logger.log(mensagem, "ImportarObra");
    if (args.dryRun) {
      const resumo = await importar(args, { log, planilhas: processamentoDe(readConfig()) });
      console.log(resumoImportacao(resumo, true));
      return codigoDeSaida(resumo);
    }
    const ambiente = abrirAmbiente();
    try {
      const resumo = await importar(args, { transacoes: ambiente.transacoes, empresas: ambiente.empresas, log, planilhas: ambiente.processamento });
      console.log(resumoImportacao(resumo, false));
      return codigoDeSaida(resumo);
    } finally {
      await ambiente.encerrar();
    }
  });
}

if (require.main === module) void main();
