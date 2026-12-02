import "./auxiliares/vigia-arquivos-reais.ts";
import { assert, assertEquals, assertStringIncludes } from "@std/assert";
import {
  criarSecaoEstoque,
  DURACAO_DESTAQUE_MS,
} from "../src/painel/publico/estoque/estoque-secao.js";
import {
  decidirExibicaoEstoque,
  detectarVariacoes,
  filtrarProdutos,
  interpretarEventoContadores,
  interpretarEventoEstoque,
  interpretarEventoMovimentacoes,
  mesclarMovimentacoes,
  TEXTO_PARADO,
  TEXTO_SEM_RESULTADO,
  textoCorte,
} from "../src/painel/publico/estoque/estoque-visao.js";

const PROIBIDO = "HTML proibido na seção de estoque.";
const PUBLICO = new URL("../src/painel/publico/", import.meta.url);

class ElementoFalso {
  readonly tagName: string;
  filhos: ElementoFalso[] = [];
  pai: ElementoFalso | null = null;
  texto = "";
  hidden = false;
  value = "";
  checked = false;
  dateTime = "";
  readonly dataset: Record<string, string> = {};
  readonly classes = new Set<string>();
  readonly ouvintes = new Map<string, (() => void)[]>();
  readonly classList = {
    add: (...nomes: string[]) => nomes.forEach((n) => this.classes.add(n)),
    remove: (...nomes: string[]) =>
      nomes.forEach((n) => this.classes.delete(n)),
    contains: (nome: string) => this.classes.has(nome),
    toggle: (nome: string, forcar: boolean) => {
      if (forcar) {
        this.classes.add(nome);
      } else {
        this.classes.delete(nome);
      }
    },
  };

  constructor(tagName: string) {
    this.tagName = tagName.toUpperCase();
  }

  get children(): ElementoFalso[] {
    return this.filhos;
  }

  get textContent(): string {
    return this.filhos.length > 0
      ? this.filhos.map((filho) => filho.textContent).join("")
      : this.texto;
  }

  set textContent(valor: string) {
    this.filhos = [];
    this.texto = String(valor);
  }

  private desanexar(no: ElementoFalso): void {
    if (no.pai !== null) {
      no.pai.filhos = no.pai.filhos.filter((filho) => filho !== no);
      no.pai = null;
    }
  }

  append(...nos: unknown[]): void {
    for (const no of nos) {
      if (!(no instanceof ElementoFalso)) {
        throw new Error("Só elementos podem ser anexados.");
      }
      this.desanexar(no);
      no.pai = this;
      this.filhos.push(no);
    }
  }

  insertBefore(no: ElementoFalso, referencia: ElementoFalso | null): void {
    this.desanexar(no);
    no.pai = this;
    const indice = referencia === null ? -1 : this.filhos.indexOf(referencia);
    if (indice === -1) {
      this.filhos.push(no);
    } else {
      this.filhos.splice(indice, 0, no);
    }
  }

  remove(): void {
    this.desanexar(this);
  }

  replaceChildren(...nos: unknown[]): void {
    for (const filho of this.filhos) {
      filho.pai = null;
    }
    this.filhos = [];
    this.append(...nos);
  }

  addEventListener(tipo: string, ouvinte: () => void): void {
    this.ouvintes.set(tipo, [...(this.ouvintes.get(tipo) ?? []), ouvinte]);
  }

  disparar(tipo: string): void {
    for (const ouvinte of this.ouvintes.get(tipo) ?? []) {
      ouvinte();
    }
  }

  setAttribute(): void {
    throw new Error(PROIBIDO);
  }

  get innerHTML(): string {
    throw new Error(PROIBIDO);
  }

  set innerHTML(_valor: string) {
    throw new Error(PROIBIDO);
  }

  get outerHTML(): string {
    throw new Error(PROIBIDO);
  }

  insertAdjacentHTML(): void {
    throw new Error(PROIBIDO);
  }
}

class DocumentoFalso {
  createElement(tag: string): ElementoFalso {
    return new ElementoFalso(tag);
  }
}

const CHAVES_CONTADORES = [
  "reservasAceitas",
  "reservasRecusadasEstoque",
  "atualizacoesAceitas",
  "atualizacoesRecusadasEstoque",
  "cancelamentos",
  "recusasPropriedade",
  "outros4xx",
  "respostas5xx",
];

function montarSecao() {
  const elementos = {
    indicador: new ElementoFalso("p"),
    mensagem: new ElementoFalso("p"),
    aviso: new ElementoFalso("p"),
    areaTabela: new ElementoFalso("div"),
    corpo: new ElementoFalso("tbody"),
    filtro: new ElementoFalso("input"),
    somenteDisponiveis: new ElementoFalso("input"),
    resumo: {
      produtos: new ElementoFalso("dd"),
      reservasAtivas: new ElementoFalso("dd"),
      unidadesReservadas: new ElementoFalso("dd"),
      atualizadoEm: new ElementoFalso("dd"),
    },
    contadores: new Map(
      CHAVES_CONTADORES.map((chave) => [chave, new ElementoFalso("dd")]),
    ),
    alerta5xx: new ElementoFalso("p"),
    listaMovimentacoes: new ElementoFalso("ol"),
    semMovimentacoes: new ElementoFalso("p"),
    avisoAgrupadas: new ElementoFalso("p"),
  };
  const tarefas: { executar: () => void; cancelada: boolean }[] = [];
  const secao = criarSecaoEstoque(new DocumentoFalso(), elementos, {
    agendar: (executar: () => void, atraso: number) => {
      assertEquals(atraso, DURACAO_DESTAQUE_MS);
      const tarefa = { executar, cancelada: false };
      tarefas.push(tarefa);
      return () => {
        tarefa.cancelada = true;
      };
    },
  });
  const executarTarefas = () => {
    for (const tarefa of tarefas.splice(0)) {
      if (!tarefa.cancelada) {
        tarefa.executar();
      }
    }
  };
  return { elementos, secao, tarefas, executarTarefas };
}

function evento(
  sequencia: number,
  produtos: [number, string, number, number][],
  estado = "disponivel",
  totalProdutos = produtos.length,
) {
  const linhas = produtos.map(([id, nome, total, reservado]) => ({
    id,
    nome,
    total,
    reservado,
    disponivel: total - reservado,
    reservas: reservado > 0 ? 1 : 0,
  }));
  const estoqueTotal = linhas.reduce((soma, linha) => soma + linha.total, 0);
  const unidadesReservadas = linhas.reduce(
    (soma, linha) => soma + linha.reservado,
    0,
  );
  return JSON.stringify({
    sequencia,
    estado,
    atualizadoEm: "2026-12-02T13:04:05.000Z",
    totais: {
      produtos: totalProdutos,
      estoqueTotal,
      unidadesReservadas,
      disponivel: estoqueTotal - unidadesReservadas,
      reservasAtivas: linhas.filter((linha) => linha.reservas > 0).length,
    },
    produtos: linhas,
    limiteExibicao: 500,
  });
}

function textosLinhas(corpo: ElementoFalso): string[][] {
  return corpo.children.map((linha) =>
    linha.children.map((celula) => celula.textContent)
  );
}

Deno.test("visão: interpretação descarta eventos e linhas malformados", () => {
  assertEquals(interpretarEventoEstoque("não é json"), null);
  assertEquals(interpretarEventoEstoque(JSON.stringify({ estado: "x" })), null);
  const comLinhaRuim = JSON.parse(evento(1, [[1, "A", 5, 1]]));
  comLinhaRuim.produtos.push({ id: "2", nome: "B" });
  const lido = interpretarEventoEstoque(JSON.stringify(comLinhaRuim));
  assert(lido !== null);
  assertEquals(lido.produtos.map((linha) => linha.id), [1]);
  assertEquals(interpretarEventoContadores(JSON.stringify({})), null);
  assertEquals(
    interpretarEventoMovimentacoes(JSON.stringify({ completo: true })),
    null,
  );
});

Deno.test("visão: filtro por nome sem diferenciar maiúsculas, opção só disponíveis e corte", () => {
  const produtos = [
    {
      id: 1,
      nome: "Pista Sexta",
      total: 5,
      reservado: 5,
      disponivel: 0,
      reservas: 1,
    },
    {
      id: 2,
      nome: "Camarote",
      total: 5,
      reservado: 1,
      disponivel: 4,
      reservas: 1,
    },
    {
      id: 3,
      nome: "PISTA sábado",
      total: 3,
      reservado: 0,
      disponivel: 3,
      reservas: 0,
    },
  ];
  assertEquals(
    filtrarProdutos(produtos, " pista ", false).map((p: { id: number }) =>
      p.id
    ),
    [
      1,
      3,
    ],
  );
  assertEquals(
    filtrarProdutos(produtos, "", true).map((p: { id: number }) => p.id),
    [2, 3],
  );
  assertEquals(
    filtrarProdutos(produtos, "pista", true).map((p: { id: number }) => p.id),
    [3],
  );
  assertEquals(textoCorte(500, 500), null);
  assertStringIncludes(textoCorte(500, 1200) ?? "", "Mostrando 500 de 1.200");
  const lido = interpretarEventoEstoque(evento(1, [[1, "A", 1, 0]]));
  assert(lido !== null);
  assertEquals(
    decidirExibicaoEstoque(lido, "zzz", false).mensagem,
    TEXTO_SEM_RESULTADO,
  );
  const parado = interpretarEventoEstoque(evento(2, [], "parado"));
  assertEquals(
    decidirExibicaoEstoque(parado, "", false).mensagem,
    TEXTO_PARADO,
  );
});

Deno.test("visão: variações e mescla de movimentações sem duplicar, mais recentes primeiro, até 100", () => {
  const variacoes = detectarVariacoes(
    [
      { id: 1, nome: "A", total: 5, reservado: 0, disponivel: 5, reservas: 0 },
      { id: 2, nome: "B", total: 5, reservado: 2, disponivel: 3, reservas: 1 },
      { id: 3, nome: "C", total: 5, reservado: 0, disponivel: 5, reservas: 0 },
    ],
    [
      { id: 1, nome: "A", total: 5, reservado: 2, disponivel: 3, reservas: 1 },
      { id: 2, nome: "B", total: 5, reservado: 0, disponivel: 5, reservas: 0 },
      {
        id: 3,
        nome: "C renomeado",
        total: 5,
        reservado: 0,
        disponivel: 5,
        reservas: 0,
      },
    ],
  );
  assertEquals([...variacoes], [[1, "desceu"], [2, "subiu"]]);
  const item = (id: number) => ({
    id,
    horario: "2026-12-02T13:04:05.000Z",
    produtoId: 1,
    texto: `m${id}`,
    direcao: "igual",
    agrupada: false,
  });
  let lista = mesclarMovimentacoes([], {
    completo: true,
    agrupadas: false,
    itens: [item(1), item(2)],
  });
  lista = mesclarMovimentacoes(lista, {
    completo: false,
    agrupadas: false,
    itens: [item(2), item(3)],
  });
  assertEquals(lista.map((m) => m.id), [3, 2, 1]);
  lista = mesclarMovimentacoes(lista, {
    completo: false,
    agrupadas: false,
    itens: Array.from({ length: 150 }, (_, i) => item(i + 4)),
  });
  assertEquals(lista.length, 100);
  assertEquals(lista[0].id, 153);
  assertEquals(
    mesclarMovimentacoes(lista, {
      completo: true,
      agrupadas: false,
      itens: [],
    }),
    [],
  );
});

Deno.test("seção: tabela com ordem por id, selo Esgotado, destaque temporário com seta e sem recriar linhas", () => {
  const { elementos, secao, tarefas, executarTarefas } = montarSecao();
  assertEquals(elementos.indicador.textContent, "reconectando...");
  secao.definirConexao(true);
  assertEquals(elementos.indicador.textContent, "ao vivo");
  assertEquals(elementos.indicador.dataset.conexao, "ao-vivo");

  assert(
    secao.receberEstoque(
      evento(1, [[2, "Pista", 5, 5], [1, "Camarote", 10, 0]]),
    ),
  );
  assertEquals(textosLinhas(elementos.corpo), [
    ["2", "Pista", "5", "5", "0Esgotado", "1"],
    ["1", "Camarote", "10", "0", "10Esgotado", "0"],
  ]);
  const seloPista = elementos.corpo.children[0].children[4].children[1];
  const seloCamarote = elementos.corpo.children[1].children[4].children[1];
  assertEquals(seloPista.hidden, false);
  assertEquals(seloCamarote.hidden, true);
  assertEquals(elementos.resumo.produtos.textContent, "2");
  assertEquals(elementos.resumo.unidadesReservadas.textContent, "5");
  assertEquals(tarefas.length, 0);

  const linhaCamarote = elementos.corpo.children[1];
  assert(
    secao.receberEstoque(
      evento(2, [[2, "Pista", 5, 5], [1, "Camarote", 10, 3]]),
    ),
  );
  assertEquals(elementos.corpo.children[1], linhaCamarote);
  assert(linhaCamarote.classList.contains("linha-alterada"));
  assertEquals(linhaCamarote.children[4].children[2].textContent, "↓ desceu");
  assertEquals(linhaCamarote.children[4].children[0].textContent, "7");
  assertEquals(tarefas.length, 1);
  executarTarefas();
  assertEquals(linhaCamarote.classList.contains("linha-alterada"), false);
  assertEquals(linhaCamarote.children[4].children[2].textContent, "");

  assertEquals(secao.receberEstoque(evento(2, [[1, "Velho", 1, 0]])), false);
  assertEquals(elementos.corpo.children.length, 2);

  elementos.filtro.value = "cama";
  elementos.filtro.disparar("input");
  assertEquals(textosLinhas(elementos.corpo).map((linha) => linha[1]), [
    "Camarote",
  ]);
  elementos.filtro.value = "";
  elementos.somenteDisponiveis.checked = true;
  elementos.somenteDisponiveis.disparar("change");
  assertEquals(textosLinhas(elementos.corpo).map((linha) => linha[1]), [
    "Camarote",
  ]);
});

Deno.test("seção: API parada limpa a tabela e reconexão aceita sequência menor", () => {
  const { elementos, secao } = montarSecao();
  secao.receberEstoque(evento(9, [[1, "A", 3, 1]]));
  assertEquals(elementos.corpo.children.length, 1);
  secao.receberEstoque(evento(10, [], "parado"));
  assertEquals(elementos.corpo.children.length, 0);
  assertEquals(elementos.areaTabela.hidden, true);
  assertEquals(elementos.mensagem.textContent, TEXTO_PARADO);
  assertEquals(elementos.resumo.produtos.textContent, "0");
  secao.definirConexao(false);
  assertEquals(elementos.indicador.textContent, "reconectando...");
  assert(secao.receberEstoque(evento(1, [[1, "A", 3, 0]])));
  assertEquals(elementos.corpo.children.length, 1);
  assertEquals(elementos.areaTabela.hidden, false);
});

Deno.test("seção: nome hostil, contadores com 5xx destacado, movimentações e aviso de agrupamento como texto", () => {
  const { elementos, secao } = montarSecao();
  const hostil = '<img src=x onerror=alert(1)> "aspas" 🎟️';
  secao.receberEstoque(evento(1, [[1, hostil, 2, 0]]));
  assertEquals(elementos.corpo.children[0].children[1].textContent, hostil);

  const contadores = Object.fromEntries(CHAVES_CONTADORES.map((c) => [c, 0]));
  assert(
    secao.receberContadores(
      JSON.stringify({ ...contadores, reservasAceitas: 1234 }),
    ),
  );
  assertEquals(
    elementos.contadores.get("reservasAceitas")?.textContent,
    "1.234",
  );
  assertEquals(elementos.alerta5xx.hidden, true);
  secao.receberContadores(JSON.stringify({ ...contadores, respostas5xx: 2 }));
  assert(
    elementos.contadores.get("respostas5xx")?.classList.contains(
      "contador-alerta",
    ),
  );
  assertEquals(elementos.alerta5xx.hidden, false);

  assertEquals(elementos.semMovimentacoes.hidden, false);
  secao.receberMovimentacoes(JSON.stringify({
    completo: false,
    agrupadas: true,
    itens: [{
      id: 1,
      horario: "2026-12-02T13:04:05.000Z",
      produtoId: 1,
      texto: `Produto ${hostil}: reservado 0 → 2, disponível 2 → 0`,
      direcao: "desceu",
      agrupada: true,
    }],
  }));
  const item = elementos.listaMovimentacoes.children[0];
  assertEquals(
    item.children[1].textContent,
    `Produto ${hostil}: reservado 0 → 2, disponível 2 → 0`,
  );
  assertEquals(item.children[0].dateTime, "2026-12-02T13:04:05.000Z");
  assertEquals(elementos.avisoAgrupadas.hidden, false);
  assertEquals(elementos.semMovimentacoes.hidden, true);
  secao.limparMovimentacoes();
  assertEquals(elementos.listaMovimentacoes.children.length, 0);
  assertEquals(elementos.avisoAgrupadas.hidden, true);
});

Deno.test("varredura estática dos arquivos novos do painel e da página", async () => {
  const proibidos: [string, RegExp][] = [
    ["innerHTML", /innerHTML/],
    ["outerHTML", /outerHTML/],
    ["insertAdjacentHTML", /insertAdjacentHTML/],
    ["document.write", /document\s*\.\s*write/],
    ["eval", /\beval\s*\(/],
    ["new Function", /new\s+Function\b/],
    ["setAttribute", /setAttribute\(/],
    ["propriedade on*", /\.on[a-z]+\s*=/],
    ["atributo style", /\.style\s*[.=[]/],
    ["setTimeout com texto", /setTimeout\(\s*["'`]/],
    ["console", /\bconsole\./],
    ["comentário de linha", /^\s*\/\//m],
    ["comentário de bloco", /\/\*/],
  ];
  const diretorio = new URL("estoque/", PUBLICO);
  const arquivos: string[] = [];
  for await (const entrada of Deno.readDir(diretorio)) {
    arquivos.push(entrada.name);
  }
  assertEquals(arquivos.sort(), ["estoque-secao.js", "estoque-visao.js"]);
  for (const arquivo of arquivos) {
    const conteudo = await Deno.readTextFile(new URL(arquivo, diretorio));
    for (const [nome, padrao] of proibidos) {
      assertEquals(padrao.test(conteudo), false, `${arquivo}: ${nome}`);
    }
  }
  const visao = await Deno.readTextFile(new URL("estoque-visao.js", diretorio));
  assertEquals(/\bdocument\b|\bwindow\b/.test(visao), false);
  const painel = await Deno.readTextFile(new URL("painel.js", PUBLICO));
  assertStringIncludes(painel, 'new EventSource("/eventos-estoque")');
  assertEquals(/fetch\([^)]*estoque/.test(painel), false);
  const html = await Deno.readTextFile(new URL("index.html", PUBLICO));
  for (
    const trecho of [
      'id="secao-estoque"',
      "Estoque e reservas ao vivo</h2>",
      'id="indicador-estoque"',
      '<label for="filtro-estoque">Filtrar por nome</label>',
      'id="filtro-disponivel"',
      "Reservado (saídas)",
      'id="cartao-concorrencia"',
      'data-contador="respostas5xx"',
      'id="botao-zerar-contadores"',
      'id="lista-movimentacoes"',
      'id="botao-limpar-movimentacoes"',
    ]
  ) {
    assertStringIncludes(html, trecho);
  }
  const css = await Deno.readTextFile(new URL("painel.css", PUBLICO));
  assertStringIncludes(css, "prefers-reduced-motion: reduce");
  assertEquals(/animation[^:]*:\s*[^;]*infinite/.test(css), false);
});
