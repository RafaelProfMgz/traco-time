// Curadoria das composições comuns (etapa E3): publica uma versão a partir de um JSON.
//
//   node dist/src/comandos/publicar-composicao.js <composicao.json> [--ensaio]
//
// Ambiente: DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD (papel dono; o papel de runtime só lê as composições comuns).
// Formato do JSON: docs/api/fixtures/gabarito-piso/composicao-piso.json (o corpo de POST /composicoes mais `fonte`).
// Decimais em texto, com ponto; casas além da escala são recusadas. Publicar o mesmo conteúdo não cria versão; conteúdo
// novo com o mesmo código vira a versão seguinte, com vigência igual ou posterior. Filha precisa ser comum e estar vigente
// na data da versão; ciclo de filhas é recusado.
import { executar } from "./composicao/curadoria";

void executar(process.argv.slice(2)).then((codigo) => {
  process.exitCode = codigo;
});
