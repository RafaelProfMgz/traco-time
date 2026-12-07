# Fixtures de paridade `traco-legado-v1`

Todos os dados nesta pasta são fictícios. Não use identificadores, nomes, cidades, documentos ou preços da BDR.

## Massa de referência

`dados-referencia.json` contém duas empresas isoladas, usuários em grupos distintos, seis obras, referências pesquisáveis e dois orçamentos. Carregue-o no bootstrap de teste criando cada empresa e usuário pelo `id_fixture`, inserindo obras e referências no respectivo tenant e, por último, os orçamentos e seus itens. Os IDs persistidos devem substituir apenas os identificadores simbólicos terminados em `_fixture`; a ordem das empresas e dos registros não é contrato.

Os itens em `itens_busca` devem ser indexados no tenant da própria obra. O teste de isolamento deve confirmar que uma busca autenticada por uma empresa não retorna referências ou orçamentos da outra.

## Casos congelados do ranking

Cada `ranking-*.json` contém o pedido, as candidatas e o resultado do legado: `ordem`, `nota`, `diferencas` e `ausentes`. As diferenças são os campos numéricos que o algoritmo legado expõe; tipologia, fundação e UF influenciam a nota, mas não são listadas como diferenças na saída atual.

Regere todos os casos com o algoritmo original, sem banco:

```sh
cd workers/similaridade
uv run python ../../docs/api/fixtures/gerar_casos_ranking.py
```

O gerador importa a cópia congelada do algoritmo legado, `workers/similaridade/tests/legado/semelhanca_legado.py`, constrói `Chaves` e `ObraReferencia`, executa `ranquear` e grava os JSONs. O caso `ranking-12-candidatas-limite-8.json` preserva a referência da etapa 0.2: `A00` até `A07`, com notas `100, 81, 66, 54, 44, 36, 29, 24`.

## Gabarito do orçamento

`gabarito-piso/` tem o gabarito do piso, as empresas fictícias do piloto e o memorial em texto, CSV e PDF (etapa E0). Detalhes em `gabarito-piso/README.md`.
