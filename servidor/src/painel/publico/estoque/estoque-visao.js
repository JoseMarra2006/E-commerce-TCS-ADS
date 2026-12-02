export const TEXTO_PARADO =
  "API parada. Inicie o servidor para acompanhar o estoque.";
export const TEXTO_INDISPONIVEL =
  "Estoque indisponível no momento. Tentando novamente.";
export const TEXTO_SEM_PRODUTOS = "Nenhum produto cadastrado.";
export const TEXTO_SEM_RESULTADO = "Nenhum produto corresponde ao filtro.";
export const TEXTO_CARREGANDO = "Carregando o estoque.";
export const TEXTO_AO_VIVO = "ao vivo";
export const TEXTO_RECONECTANDO = "reconectando...";
export const TEXTO_AGRUPADAS =
  "Atualizações agrupadas: sob muitas operações seguidas, mudanças intermediárias podem aparecer somadas numa única linha.";
export const LIMITE_MOVIMENTACOES_EXIBIDAS = 100;

export const ROTULOS_CONTADORES = [
  ["reservasAceitas", "Reservas aceitas (201)"],
  ["reservasRecusadasEstoque", "Reservas recusadas por estoque (409)"],
  ["atualizacoesAceitas", "Atualizações aceitas (200)"],
  ["atualizacoesRecusadasEstoque", "Atualizações recusadas por estoque (409)"],
  ["cancelamentos", "Cancelamentos (204)"],
  ["recusasPropriedade", "Recusas de propriedade (403)"],
  ["outros4xx", "Outras respostas 4xx"],
  ["respostas5xx", "Respostas 5xx"],
];

const ESTADOS_VALIDOS = ["parado", "disponivel", "indisponivel"];
const DIRECOES_VALIDAS = ["subiu", "desceu", "igual"];
const CHAVES_TOTAIS = [
  "produtos",
  "estoqueTotal",
  "unidadesReservadas",
  "disponivel",
  "reservasAtivas",
];

function ehObjeto(valor) {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

function ehInteiro(valor, minimo) {
  return typeof valor === "number" && Number.isInteger(valor) &&
    valor >= minimo;
}

function lerJson(texto) {
  if (typeof texto !== "string") {
    return null;
  }
  try {
    return JSON.parse(texto);
  } catch {
    return null;
  }
}

function interpretarLinha(item) {
  if (!ehObjeto(item)) {
    return null;
  }
  const { id, nome, total, reservado, disponivel, reservas } = item;
  if (
    !ehInteiro(id, 1) || typeof nome !== "string" || !ehInteiro(total, 0) ||
    !ehInteiro(reservado, 0) || !ehInteiro(disponivel, 0) ||
    !ehInteiro(reservas, 0)
  ) {
    return null;
  }
  return { id, nome, total, reservado, disponivel, reservas };
}

export function interpretarEventoEstoque(texto) {
  const dados = lerJson(texto);
  if (
    !ehObjeto(dados) || !ehInteiro(dados.sequencia, 0) ||
    !ESTADOS_VALIDOS.includes(dados.estado) || !ehObjeto(dados.totais) ||
    !Array.isArray(dados.produtos)
  ) {
    return null;
  }
  const totais = {};
  for (const chave of CHAVES_TOTAIS) {
    if (!ehInteiro(dados.totais[chave], 0)) {
      return null;
    }
    totais[chave] = dados.totais[chave];
  }
  const produtos = [];
  for (const item of dados.produtos) {
    const linha = interpretarLinha(item);
    if (linha !== null) {
      produtos.push(linha);
    }
  }
  return {
    sequencia: dados.sequencia,
    estado: dados.estado,
    atualizadoEm: typeof dados.atualizadoEm === "string"
      ? dados.atualizadoEm
      : null,
    totais,
    produtos,
    limiteExibicao: ehInteiro(dados.limiteExibicao, 0)
      ? dados.limiteExibicao
      : produtos.length,
  };
}

function interpretarMovimentacao(item) {
  if (!ehObjeto(item)) {
    return null;
  }
  const { id, horario, produtoId, texto, direcao, agrupada } = item;
  if (
    !ehInteiro(id, 1) || typeof horario !== "string" ||
    !ehInteiro(produtoId, 1) || typeof texto !== "string" ||
    !DIRECOES_VALIDAS.includes(direcao) || typeof agrupada !== "boolean"
  ) {
    return null;
  }
  return { id, horario, produtoId, texto, direcao, agrupada };
}

export function interpretarEventoMovimentacoes(texto) {
  const dados = lerJson(texto);
  if (
    !ehObjeto(dados) || typeof dados.completo !== "boolean" ||
    typeof dados.agrupadas !== "boolean" || !Array.isArray(dados.itens)
  ) {
    return null;
  }
  const itens = [];
  for (const item of dados.itens) {
    const movimentacao = interpretarMovimentacao(item);
    if (movimentacao !== null) {
      itens.push(movimentacao);
    }
  }
  return { completo: dados.completo, agrupadas: dados.agrupadas, itens };
}

export function interpretarEventoContadores(texto) {
  const dados = lerJson(texto);
  if (!ehObjeto(dados)) {
    return null;
  }
  const contadores = {};
  for (const [chave] of ROTULOS_CONTADORES) {
    if (!ehInteiro(dados[chave], 0)) {
      return null;
    }
    contadores[chave] = dados[chave];
  }
  return contadores;
}

export function mesclarMovimentacoes(atuais, lote) {
  const base = lote.completo ? [] : atuais;
  const maiorId = base.reduce((maior, item) => Math.max(maior, item.id), 0);
  const novas = lote.itens
    .filter((item) => item.id > maiorId)
    .sort((a, b) => b.id - a.id);
  return [...novas, ...base].slice(0, LIMITE_MOVIMENTACOES_EXIBIDAS);
}

export function normalizarFiltro(texto) {
  return typeof texto === "string"
    ? texto.trim().toLocaleLowerCase("pt-BR")
    : "";
}

export function filtrarProdutos(produtos, textoFiltro, somenteDisponiveis) {
  const filtro = normalizarFiltro(textoFiltro);
  return produtos.filter((produto) =>
    (!somenteDisponiveis || produto.disponivel > 0) &&
    (filtro.length === 0 ||
      produto.nome.toLocaleLowerCase("pt-BR").includes(filtro))
  );
}

export function detectarVariacoes(anteriores, atuais) {
  const porId = new Map(anteriores.map((linha) => [linha.id, linha]));
  const variacoes = new Map();
  for (const atual of atuais) {
    const anterior = porId.get(atual.id);
    if (anterior === undefined) {
      continue;
    }
    if (atual.disponivel > anterior.disponivel) {
      variacoes.set(atual.id, "subiu");
    } else if (atual.disponivel < anterior.disponivel) {
      variacoes.set(atual.id, "desceu");
    } else if (
      atual.reservado !== anterior.reservado || atual.total !== anterior.total
    ) {
      variacoes.set(atual.id, "igual");
    }
  }
  return variacoes;
}

export function textoSeta(direcao) {
  if (direcao === "subiu") {
    return "↑ subiu";
  }
  if (direcao === "desceu") {
    return "↓ desceu";
  }
  if (direcao === "igual") {
    return "↔ alterado";
  }
  return "";
}

export function formatarNumero(valor) {
  return ehInteiro(valor, 0) ? valor.toLocaleString("pt-BR") : "0";
}

function doisDigitos(valor) {
  return String(valor).padStart(2, "0");
}

export function formatarHora(valor) {
  if (typeof valor !== "string") {
    return "—";
  }
  const data = new Date(valor);
  if (Number.isNaN(data.getTime())) {
    return "—";
  }
  return `${doisDigitos(data.getHours())}:${doisDigitos(data.getMinutes())}:${
    doisDigitos(data.getSeconds())
  }`;
}

export function textoCorte(exibidos, totalProdutos) {
  if (totalProdutos <= exibidos) {
    return null;
  }
  return `Mostrando ${formatarNumero(exibidos)} de ${
    formatarNumero(totalProdutos)
  } produtos (os de menor id). Os totais consideram todos.`;
}

export function decidirExibicaoEstoque(
  instantaneo,
  textoFiltro,
  somenteDisponiveis,
) {
  if (instantaneo === null) {
    return { mensagem: TEXTO_CARREGANDO, linhas: [], corte: null };
  }
  if (instantaneo.estado === "parado") {
    return { mensagem: TEXTO_PARADO, linhas: [], corte: null };
  }
  if (instantaneo.estado === "indisponivel") {
    return { mensagem: TEXTO_INDISPONIVEL, linhas: [], corte: null };
  }
  const corte = textoCorte(
    instantaneo.produtos.length,
    instantaneo.totais.produtos,
  );
  if (instantaneo.produtos.length === 0) {
    return { mensagem: TEXTO_SEM_PRODUTOS, linhas: [], corte };
  }
  const linhas = filtrarProdutos(
    instantaneo.produtos,
    textoFiltro,
    somenteDisponiveis,
  );
  return {
    mensagem: linhas.length === 0 ? TEXTO_SEM_RESULTADO : null,
    linhas,
    corte,
  };
}

export function montarResumo(instantaneo) {
  const totais = instantaneo === null ? null : instantaneo.totais;
  return {
    produtos: formatarNumero(totais?.produtos ?? 0),
    reservasAtivas: formatarNumero(totais?.reservasAtivas ?? 0),
    unidadesReservadas: formatarNumero(totais?.unidadesReservadas ?? 0),
    atualizadoEm: formatarHora(instantaneo?.atualizadoEm ?? null),
  };
}
