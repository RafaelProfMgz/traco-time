// Curadoria do catálogo comum de obras-modelo (etapa E2a): publica uma versão a partir de um JSON ou retira uma versão.
//
//   node dist/src/comandos/publicar-obra-modelo.js publicar <obra-modelo.json> [--ensaio]
//   node dist/src/comandos/publicar-obra-modelo.js retirar <versao_id> --motivo "texto"
//
// Ambiente: DB_HOST, DB_PORT, DB_NAME, DB_USER, DB_PASSWORD (papel dono; o papel de runtime só lê o catálogo).
// Formato do JSON: src/comandos/catalogo/modelo-ficticio.json. Decimais em texto, com ponto; casas além da escala da
// coluna são recusadas, nunca arredondadas. Publicar o mesmo conteúdo de novo não cria versão; conteúdo diferente com o
// mesmo código vira a versão seguinte. Retirar não apaga: a versão some da listagem e continua legível por id.
import { executar } from "./catalogo/curadoria";

void executar(process.argv.slice(2)).then((codigo) => {
  process.exitCode = codigo;
});
