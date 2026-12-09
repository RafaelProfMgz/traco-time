/**
 * Artigos de ajuda: como usar cada tela do TRAÇO. É a única fonte da ajuda flutuante: o modelo responde só com eles.
 * Mantenha os nomes de botões, abas e telas iguais aos do frontend. Nada de dados de clientes, obras ou preços.
 */
export interface Artigo {
  id: string;
  titulo: string;
  /** Tela do app onde a tarefa é feita (caminho com a query, se houver). `null` quando não há uma tela só. */
  rota: string | null;
  /** Palavras que o usuário pode usar para perguntar, além das do título. */
  palavras: string[];
  texto: string;
}

export const ARTIGOS: readonly Artigo[] = [
  {
    id: "menu",
    titulo: "Navegar pelo menu",
    rota: null,
    palavras: ["menu", "navegar", "tela", "onde fica", "celular", "mais"],
    texto: "No computador, o menu lateral tem: \"Buscar ou ir para\" (Ctrl K), o botão \"Novo orçamento\", o grupo Trabalho (\"Início\" e \"Orçamentos\") e o grupo Acervo (\"Obras\", \"Fornecedores\", \"Tabela de preços\" e \"Revisão em lote\"). No rodapé ficam \"Configurações\" e o seu avatar. O botão \"Recolher menu\" deixa o menu estreito. No celular, a barra de baixo tem Início, Novo, Orçamentos, Revisão e \"Mais\", que abre Obras, Fornecedores, Preços e Configurações; a lupa no topo abre a busca.",
  },
  {
    id: "paleta",
    titulo: "Buscar ou ir para uma tela (Ctrl K)",
    rota: null,
    palavras: ["ctrl k", "atalho", "busca rápida", "comando", "paleta", "teclado"],
    texto: "1. Aperte Ctrl K (⌘ K no Mac) ou clique em \"Buscar ou ir para\".\n2. Digite o que procura (acentos não importam).\n3. Use as setas e Enter para abrir; Esc fecha.\nDá para ir a qualquer tela, criar (\"Novo orçamento\", \"Importar tabela de preços\", \"Importar fornecedores\") e trocar o tema (\"Usar tema claro\", \"Usar tema escuro\", \"Seguir o tema do sistema\").",
  },
  {
    id: "inicio",
    titulo: "Usar a tela Início",
    rota: "/dashboard",
    palavras: ["início", "dashboard", "painel", "para hoje", "indicador", "conversão", "comercial", "qualidade"],
    texto: "A tela Início mostra a próxima tarefa em destaque (por exemplo \"Continuar o pedido\" ou \"Abrir o orçamento\"), a seção \"Para hoje\" com \"Ver orçamento\", \"Preencher preços\" e \"Conferir linhas\", e \"Continuar de onde parou\". Empresa nova vê \"Primeiros passos\". Em \"Detalhes da empresa\" há as abas \"Comercial\" (indicadores, filtro por ano e conversão por segmento, estado, clientes e orçamentista) e \"Qualidade do acervo\". Dado sem informação aparece como \"Não informado\".",
  },
  {
    id: "novo-orcamento",
    titulo: "Montar um novo orçamento (Planejar)",
    rota: "/projetar",
    palavras: ["orçamento", "novo", "planejar", "pedido", "cliente", "obra parecida", "semelhante", "projetar", "começar"],
    texto: "1. Clique em \"Novo orçamento\".\n2. Em \"Procurar em\", escolha \"Minhas obras\", \"Base comum\" ou \"Ambas\".\n3. Descreva o pedido do cliente (tipo de obra, área, cidade/UF, fundação…) ou anexe arquivos ou áudio e clique em \"Buscar obras semelhantes\".\n4. O TRAÇO mostra as obras parecidas e o que falta. A barra \"Próximo passo\" indica o que fazer: \"Ver perguntas\" para responder o que falta, ou \"Montar orçamento\" para abrir o painel \"Dados do projeto\".\n5. No painel, revise as referências e salve (veja \"Salvar o orçamento\").\n\"Novo chat\" descarta a conversa atual.",
  },
  {
    id: "anexos-audio",
    titulo: "Anexar arquivos ou áudio ao pedido",
    rota: "/projetar",
    palavras: ["anexar", "anexo", "arquivo", "pdf", "planilha", "áudio", "gravar", "voz", "mp3", "limite", "tamanho"],
    texto: "No Planejar, use \"Anexar\" para até 3 arquivos (PDF com texto selecionável, XLSX, XLS, XLSB, CSV, TXT ou MD), com até 10 MB cada. \"Gravar áudio\" grava e converte em texto (\"Parar\" encerra); \"Enviar áudio\" aceita MP3, M4A, OGG ou Opus de até 5 minutos. O áudio volta como texto para você revisar antes de buscar, com os trechos incertos destacados. Os anexos não ficam salvos se a página for recarregada: anexe de novo.",
  },
  {
    id: "o-que-falta",
    titulo: "Responder o que falta e conferir as medidas",
    rota: "/projetar",
    palavras: ["falta", "pergunta", "lacuna", "medida", "conferir", "corrigir", "refinar", "dado do cliente"],
    texto: "Depois da busca, o TRAÇO lista os dados do cliente que faltam (área, cidade, UF, fundação…). Clique em \"Ver perguntas\" na barra \"Próximo passo\", preencha as respostas e clique em \"Procurar de novo com essa resposta\". Quando aparecer \"Confira as medidas\", use \"Confirmar\" ou \"Corrigir\" em cada medida e depois \"Atualizar o pedido\". Dá também para escrever no campo de baixo para refinar o pedido.",
  },
  {
    id: "dados-do-projeto",
    titulo: "Escolher referências no painel Dados do projeto",
    rota: "/projetar",
    palavras: ["ranking", "referência", "selecionar obra", "usar como referência", "materiais", "dados do projeto", "painel"],
    texto: "Abra o painel com \"Montar orçamento\" ou \"Revisar obras e montar orçamento\".\n- Aba \"Ranking\": cada obra mostra a semelhança e a origem; marque \"Usar como referência\" nas que vão servir de base. Diferenças grandes aparecem como \"Requer validação da engenharia\".\n- Aba \"Materiais\": materiais das obras escolhidas e \"Exportar referências\" (\"Exportar XLSX\" ou \"Exportar CSV\", até 5.000 itens).\n- Aba \"Calculadora\": a sugestão de orçamento.",
  },
  {
    id: "calculadora",
    titulo: "Ajustar a sugestão na Calculadora",
    rota: "/projetar",
    palavras: ["calculadora", "mediana", "média", "moda", "ajustar", "quantidade", "custo", "serviço", "sinapi", "composição", "calcular serviços"],
    texto: "Na aba \"Calculadora\", os valores iniciais usam a mediana das obras selecionadas; em \"Usar\" troque para \"Média\" ou \"Moda\" e use \"Ajustar\" para mudar um item. Para serviços pelas medidas do pedido, informe a composição, a data-base e a UF, clique em \"Calcular serviços\" e depois em \"Levar ao rascunho\" (\"Ajustar quantidade\" pede justificativa). O que faltar aparece como pendência, nunca como zero.",
  },
  {
    id: "salvar-orcamento",
    titulo: "Salvar o orçamento",
    rota: "/projetar",
    palavras: ["salvar", "nome do orçamento", "gravar", "confirmar e salvar"],
    texto: "No painel \"Dados do projeto\", aba \"Calculadora\": preencha o \"Nome do orçamento\", clique em \"Salvar orçamento\" e depois em \"Confirmar e salvar\". O orçamento abre na tela Orçamentos, onde você completa preços, edita itens e emite revisões.",
  },
  {
    id: "lista-orcamentos",
    titulo: "Encontrar um orçamento",
    rota: "/historicos",
    palavras: ["orçamentos", "lista", "histórico", "buscar orçamento", "filtro", "situação", "rascunho"],
    texto: "Em \"Orçamentos\", a lista é separada em \"Precisam de você\", \"Esperando o cliente\" e \"Fechados\". Use \"Buscar orçamento\" (cliente, obra, código ou autor), \"Situação\" e \"Ordenar por\" (\"Mais recentes\", \"Mais antigos\", \"Maior total\", \"Título (A–Z)\"); \"Limpar filtros\" zera tudo.",
  },
  {
    id: "editar-orcamento",
    titulo: "Editar itens e preços de um orçamento",
    rota: "/historicos",
    palavras: ["editar", "item", "preço", "informar preço", "adicionar item", "manual", "remover", "situação", "título", "pdf", "e-mail", "copiar resumo"],
    texto: "Abra o orçamento em \"Orçamentos\".\n- \"Informar preço\", \"Editar\" e \"Remover\" em cada item (remover não tem volta).\n- \"Adicionar item\" cria um item manual (Descrição, Unidade, Quantidade e Custo unitário opcional), marcado como \"Manual\".\n- Clique no nome do item para ver \"De onde vem cada preço\".\n- No topo: \"Preencher o preço\", \"Exportar PDF\", \"Copiar resumo\" e \"Enviar por e-mail\"; \"Editar título\" e o campo \"Situação\" (rascunho, validado, enviado, aprovado ou recusado).\nItem sem custo aparece como \"não identificado\" e fica fora do subtotal.",
  },
  {
    id: "revisao-orcamento",
    titulo: "Emitir uma revisão do orçamento",
    rota: "/historicos",
    palavras: ["emitir revisão", "revisão do orçamento", "bdi", "preliminar", "aprovada", "escopo", "exclusões", "premissas", "imprimir"],
    texto: "1. No orçamento, clique em \"Emitir revisão\".\n2. Escolha o tipo: preliminar ou \"Revisão técnica aprovada\".\n3. Preencha \"Escopo coberto\", \"Exclusões\", \"Premissas\" e \"BDI (%)\" (vazio = sem BDI).\n4. Confirme em \"Emitir preliminar\" ou \"Emitir revisão aprovada\".\nEm \"Revisões emitidas\", abra a revisão para \"Imprimir revisão\", \"Baixar XLSX\" ou \"Baixar CSV\". A revisão é uma cópia: mudanças depois não a alteram. Com item sem preço, o preço final não é calculado.",
  },
  {
    id: "obras",
    titulo: "Consultar uma obra do acervo",
    rota: "/obras",
    palavras: ["obra", "acervo", "ficha", "filtro", "tipologia", "abrir fonte", "origem", "planilha da obra"],
    texto: "Em \"Obras\", filtre por \"Buscar\" (nome ou cidade), \"Situação\" e \"Tipologia\" e clique na obra. O painel mostra \"Dados das planilhas\" em abas (Propostas, Orçamento, Quantitativos e outras, só as que têm dados). Cada valor traz a origem (arquivo, revisão, aba e linha) com o link \"Abrir fonte\". Custos e venda só aparecem para quem tem permissão de ver preços.",
  },
  {
    id: "comparar-obras",
    titulo: "Comparar obras",
    rota: "/obras",
    palavras: ["comparar", "comparação", "duas obras", "diferença", "lado a lado"],
    texto: "1. Em \"Obras\", marque de 2 a 4 obras.\n2. Clique em \"Comparar\" (\"Limpar\" desmarca).\n3. Na comparação, use \"Adicionar obra\" e \"Só itens presentes em mais de uma obra\". As diferenças ficam marcadas e o que falta aparece como \"Não identificado\".",
  },
  {
    id: "arquivos-obra",
    titulo: "Enviar arquivos para uma obra",
    rota: "/obras",
    palavras: ["enviar arquivo", "upload", "onedrive", "dwg", "projeto", "documento", "arquivos da obra"],
    texto: "Abra a obra em \"Obras\" e vá à aba \"Arquivos\". Arraste os arquivos ou clique em \"escolha no computador\"; também há \"Do OneDrive\". Aceita PDF, planilhas, DWG, IFC, imagens e outros, até 500 MB por arquivo. \"Abrir\" abre o arquivo. Não há botão para importar uma obra nova pela tela: a carga do acervo é feita pela equipe do sistema.",
  },
  {
    id: "armazens",
    titulo: "Consultar armazéns graneleiros",
    rota: "/obras?aba=armazens",
    palavras: ["armazém", "graneleiro", "silo", "capacidade", "vão", "estaca", "produto"],
    texto: "Em \"Obras\", aba de armazéns (ou Ctrl K → \"Armazéns graneleiros\"). Filtre por \"Buscar obra ou projeto\", \"Produto\" e \"Estaca\" e ordene por ano, capacidade, área ou vão. A ficha mostra \"Identificação e medidas\", \"Parâmetros por grupo\" e \"Arquivos do armazém\". Os valores aparecem como estão na planilha, sem unidade presumida.",
  },
  {
    id: "fornecedores",
    titulo: "Cadastrar e importar fornecedores",
    rota: "/fornecedores",
    palavras: ["fornecedor", "cadastrar fornecedor", "importar fornecedores", "cnpj", "planilha de fornecedores", "modelo"],
    texto: "Em \"Fornecedores\", use \"Buscar fornecedor\" e o filtro Ativos/Inativos.\n- \"Cadastrar fornecedor\": só a razão social é obrigatória; o CNPJ é conferido e não pode repetir.\n- \"Importar planilha\": 1. Arquivo (há \"Baixar modelo\"), 2. Leitura e colunas, 3. Prévia e revisão; finalize em \"Confirmar importação\".\nArquivo CSV (UTF-8), XLSX ou XLSM, até 10 MiB e 5.000 linhas. Nada entra antes de confirmar, e campo vazio na planilha não apaga o que já existe.",
  },
  {
    id: "importar-precos",
    titulo: "Importar a tabela de preços",
    rota: "/precos?importar=1",
    palavras: ["importar preço", "tabela de preços", "planilha de preço", "preço de fornecedor", "referência histórica", "categoria"],
    texto: "1. Em \"Tabela de preços\", clique em \"Importar tabela de preços\".\n2. \"1. Tipo e arquivo\": escolha \"Referência histórica\" ou \"Preços de fornecedor\" e o arquivo (CSV UTF-8, XLSX ou XLSM, até 10 MiB e 5.000 linhas).\n3. \"2. Leitura e colunas\": aba, cabeçalho e colunas; clique em \"Ver prévia\".\n4. \"3. Como ler os valores\": vírgula ou ponto decimal e \"Confirmar categorias\".\n5. \"4. Prévia e revisão\": confira as linhas e clique em \"Confirmar importação\".\nNenhum preço entra antes da confirmação.",
  },
  {
    id: "revisar-precos",
    titulo: "Aprovar, corrigir ou rejeitar um preço",
    rota: "/precos",
    palavras: ["aprovar preço", "rejeitar", "corrigir preço", "revisar preço", "justificativa", "histórico de revisões"],
    texto: "Em \"Tabela de preços\", clique no preço para ver a linha de origem e o painel \"Revisar\": \"Aprovar\", \"Corrigir\" ou \"Rejeitar\" (corrigir e rejeitar pedem justificativa de pelo menos 5 caracteres). O \"Histórico de revisões\" mostra quem mudou o quê. Confira a data do preço antes de usar: é referência histórica.",
  },
  {
    id: "ordem-fontes",
    titulo: "Definir a ordem das fontes de preço",
    rota: "/precos",
    palavras: ["ordem das fontes", "fonte de preço", "sinapi", "fornecedor preferido", "tabela própria", "prioridade"],
    texto: "Em \"Tabela de preços\", na seção \"Ordem das fontes de preço\", ordene Tabela própria, Fornecedor e SINAPI com subir/descer, escolha o \"Fornecedor preferido\" e clique em \"Salvar ordem\". O cálculo de serviços usa a primeira fonte com preço vigente na data-base. Orçamentos e revisões já gravados não mudam.",
  },
  {
    id: "revisao-lote",
    titulo: "Conferir planilhas na Revisão em lote",
    rota: "/revisao",
    palavras: ["revisão em lote", "aprovar linhas", "conferir linhas", "pendente", "alerta", "aba", "planilha", "aprovação", "modo foco"],
    texto: "Os dados das planilhas das obras só entram no Planejar depois de aprovados aqui.\n1. Em \"Revisão em lote\", use \"Buscar arquivo ou aba\" e clique em \"Revisar\".\n2. Confira as \"Linhas com alerta\" (unidade desconhecida, valor fora da faixa, descrição vazia) e a amostra. Em \"Modo de conferência\", escolha \"Tabela\" ou \"Uma linha por vez\" (J/K ou setas).\n3. Marque \"Conferi a amostra e as linhas com alerta contra a planilha de origem.\" Para incluir as linhas com alerta, marque também \"Aprovar também as N linhas com alerta\" e escreva a justificativa.\n4. Clique em \"Aprovar N linhas\" (ou Ctrl Enter).\nA aprovação fica registrada com nome e data; linhas com alerta não incluídas continuam pendentes.",
  },
  {
    id: "equipe",
    titulo: "Adicionar pessoas à equipe",
    rota: null,
    palavras: ["equipe", "convidar", "usuário", "membro", "adicionar usuário", "perfil de acesso", "permissão", "administrador", "vaga"],
    texto: "Abra \"Configurações\" → aba \"Empresa\". Quem pode gerenciar a equipe vê \"Equipe\" e o formulário \"Adicionar usuário\": E-mail, Nome (opcional) e \"Perfil de acesso\" (Administrador, Comercial ou Engenharia). Os demais veem que o administrador da empresa gerencia os acessos. Quando a empresa atinge o limite do plano, não há vaga para novos usuários.",
  },
  {
    id: "permissao",
    titulo: "Sem permissão para uma ação ou para ver preços",
    rota: null,
    palavras: ["permissão", "sem acesso", "não consigo", "bloqueado", "não aparece preço", "valores omitidos", "perfil"],
    texto: "Quando o seu perfil não tem uma permissão, o TRAÇO mostra \"Seu perfil não tem permissão para esta ação. Peça a um administrador da empresa.\" Preços e custos só aparecem para perfis com permissão de ver preços; sem ela, aparecem avisos como \"Valores omitidos\". Quem muda os perfis é o administrador da empresa, em Configurações → Empresa → Equipe.",
  },
  {
    id: "trocar-empresa",
    titulo: "Trocar de empresa",
    rota: null,
    palavras: ["trocar empresa", "outra empresa", "empresa ativa", "mudar empresa"],
    texto: "Clique no seu avatar (no celular, \"Mais\" → \"Configurações\"), aba \"Empresa\", e escolha a empresa ativa. A opção só aparece para quem participa de mais de uma empresa. O botão \"Dados da empresa e equipe\" leva às configurações da empresa.",
  },
  {
    id: "tema",
    titulo: "Mudar o tema (claro ou escuro)",
    rota: null,
    palavras: ["tema", "modo escuro", "modo claro", "escuro", "claro", "dark", "aparência", "cor", "idioma"],
    texto: "Clique no seu avatar → aba \"Preferências\" → \"Aparência\" e escolha Claro, Escuro ou Sistema. Também dá pelo Ctrl K: \"Usar tema claro\", \"Usar tema escuro\" ou \"Seguir o tema do sistema\".",
  },
  {
    id: "instalar",
    titulo: "Instalar o app no celular ou computador",
    rota: "/instalar",
    palavras: ["instalar", "app", "aplicativo", "celular", "iphone", "android", "qr code", "tela de início"],
    texto: "Abra o avatar → aba \"App\" ou a página Instalar.\n- No computador, leia o QR code com o celular.\n- Android (Chrome ou Edge): \"Instalar o app\" ou menu ⋮ → \"Instalar TRAÇO\".\n- iPhone: abra no Safari, toque em \"Compartilhar\" → \"Adicionar à Tela de Início\".\nNão precisa de loja de apps; o app usa a mesma conta e atualiza sozinho.",
  },
  {
    id: "conta",
    titulo: "Entrar, sair e recuperar a senha",
    rota: "/login",
    palavras: ["login", "entrar", "senha", "esqueci", "recuperar senha", "sair", "google", "microsoft", "criar conta", "cadastro"],
    texto: "Na tela de entrada, use e-mail e senha e clique em \"Entrar\", ou \"Entrar com Google\" / \"Entrar com Microsoft\". Esqueceu a senha? Clique em \"Esqueci minha senha\", digite o e-mail e \"Enviar link\" (o link vale por pouco tempo e uma vez só). Para sair, abra o avatar → aba \"App\" → \"Sair da conta\". Empresa nova se cadastra em \"Criar conta\" (Empresa, Plano, Usuário, Endereço e Termos).",
  },
  {
    id: "regras",
    titulo: "Por que um valor aparece como não identificado",
    rota: null,
    palavras: ["não identificado", "não informado", "estimativa", "origem", "por que", "valor vazio", "regra", "confiável", "aprovado"],
    texto: "O TRAÇO nunca preenche lacunas com valores presumidos: o que não foi encontrado aparece como \"não identificado\" ou \"Não informado\", e preço pendente nunca vira zero. Todo valor mostra de onde veio (obra, arquivo, revisão, página ou aba e linha), com \"Abrir fonte\". Só dados revisados e aprovados entram nas buscas e no Planejar. O TRAÇO mostra referências históricas: a decisão técnica e a validação são do profissional habilitado.",
  },
];
