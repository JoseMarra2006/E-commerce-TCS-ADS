import { assertEquals } from "@std/assert";
import { validarCorpoCadastroProduto } from "../src/modulos/produtos/validacao-produtos.ts";
import {
  MENSAGEM_ID_RESERVA,
  MENSAGEM_PRODUTO_ID_GRANDE,
  MENSAGEM_PRODUTO_ID_MINIMO,
  MENSAGEM_QUANTIDADE_RESERVA,
  validarCorpoAtualizacaoReserva,
  validarCorpoCriacaoReserva,
  validarIdReserva,
} from "../src/modulos/reservas/validacao-reservas.ts";
import { validarIdProduto } from "../src/modulos/produtos/validacao-produtos.ts";

const MSG_INTEIRO_PRODUTO_ID = "O campo produtoId deve ser um número inteiro.";
const MSG_INTEIRO_QUANTIDADE = "O campo quantidade deve ser um número inteiro.";

function falha(mensagem: string): { ok: false; mensagem: string } {
  return { ok: false, mensagem };
}

Deno.test("criação aceita produtoId e quantidade inteiros válidos, inclusive nos limites", () => {
  for (
    const [produtoId, quantidade] of [
      [1, 1],
      [7, 2],
      [9007199254740991, 1000000],
    ]
  ) {
    assertEquals(
      validarCorpoCriacaoReserva(JSON.stringify({ produtoId, quantidade })),
      { ok: true, dados: { produtoId, quantidade } },
    );
  }
});

Deno.test("criação recusa produtoId ausente, nulo, de tipo errado, decimal, menor que 1 ou não seguro", () => {
  const casos: [unknown, string][] = [
    [undefined, "O campo produtoId é obrigatório."],
    [null, "O campo produtoId não pode ser nulo."],
    ["7", MSG_INTEIRO_PRODUTO_ID],
    [true, MSG_INTEIRO_PRODUTO_ID],
    [1.5, MSG_INTEIRO_PRODUTO_ID],
    [{}, MSG_INTEIRO_PRODUTO_ID],
    [[7], MSG_INTEIRO_PRODUTO_ID],
    [0, MENSAGEM_PRODUTO_ID_MINIMO],
    [-1, MENSAGEM_PRODUTO_ID_MINIMO],
    [9007199254740992, MENSAGEM_PRODUTO_ID_GRANDE],
  ];
  for (const [produtoId, mensagem] of casos) {
    const corpo = produtoId === undefined
      ? { quantidade: 1 }
      : { produtoId, quantidade: 1 };
    assertEquals(
      validarCorpoCriacaoReserva(JSON.stringify(corpo)),
      falha(mensagem),
      `produtoId ${JSON.stringify(produtoId)}`,
    );
  }
  assertEquals(
    validarCorpoCriacaoReserva('{"produtoId": 1e20, "quantidade": 1}'),
    falha(MENSAGEM_PRODUTO_ID_GRANDE),
  );
});

Deno.test("quantidade da reserva recusa ausente, nula, tipo errado, decimal, 0, negativa e acima de 1.000.000", () => {
  const casos: [unknown, string][] = [
    [undefined, "O campo quantidade é obrigatório."],
    [null, "O campo quantidade não pode ser nulo."],
    ["2", MSG_INTEIRO_QUANTIDADE],
    [false, MSG_INTEIRO_QUANTIDADE],
    [1.5, MSG_INTEIRO_QUANTIDADE],
    [{}, MSG_INTEIRO_QUANTIDADE],
    [[2], MSG_INTEIRO_QUANTIDADE],
    [0, MENSAGEM_QUANTIDADE_RESERVA],
    [-1, MENSAGEM_QUANTIDADE_RESERVA],
    [1000001, MENSAGEM_QUANTIDADE_RESERVA],
  ];
  for (const [quantidade, mensagem] of casos) {
    const corpo = quantidade === undefined ? {} : { quantidade };
    assertEquals(
      validarCorpoAtualizacaoReserva(JSON.stringify(corpo)),
      falha(mensagem),
      `atualização ${JSON.stringify(quantidade)}`,
    );
    assertEquals(
      validarCorpoCriacaoReserva(JSON.stringify({ produtoId: 1, ...corpo })),
      falha(mensagem),
      `criação ${JSON.stringify(quantidade)}`,
    );
  }
});

Deno.test("na criação, o produtoId é conferido antes da quantidade", () => {
  assertEquals(
    validarCorpoCriacaoReserva(JSON.stringify({ produtoId: 0, quantidade: 0 })),
    falha(MENSAGEM_PRODUTO_ID_MINIMO),
  );
});

Deno.test("corpo ausente, vazio, JSON inválido ou que não é objeto dá as mensagens comuns", () => {
  const casos: [string | null, string][] = [
    [null, "O corpo da requisição é obrigatório."],
    ["", "O corpo da requisição é obrigatório."],
    ["   ", "O corpo da requisição é obrigatório."],
    ["{", "O corpo da requisição não é um JSON válido."],
    ["[]", "O corpo da requisição deve ser um objeto JSON."],
    ["null", "O corpo da requisição deve ser um objeto JSON."],
    ["3", "O corpo da requisição deve ser um objeto JSON."],
    ['"texto"', "O corpo da requisição deve ser um objeto JSON."],
  ];
  for (const [texto, mensagem] of casos) {
    assertEquals(validarCorpoCriacaoReserva(texto), falha(mensagem));
    assertEquals(validarCorpoAtualizacaoReserva(texto), falha(mensagem));
  }
});

Deno.test("campos desconhecidos são ignorados; produtoId na atualização também", () => {
  assertEquals(
    validarCorpoCriacaoReserva(
      JSON.stringify({
        produtoId: 3,
        quantidade: 2,
        usuarioId: 99,
        id: 5,
        admin: true,
      }),
    ),
    { ok: true, dados: { produtoId: 3, quantidade: 2 } },
  );
  assertEquals(
    validarCorpoAtualizacaoReserva(
      JSON.stringify({ quantidade: 4, produtoId: 8, expiraEm: "x" }),
    ),
    { ok: true, dados: { quantidade: 4 } },
  );
  assertEquals(
    validarCorpoAtualizacaoReserva(JSON.stringify({ produtoId: 8 })),
    falha("O campo quantidade é obrigatório."),
  );
});

Deno.test("1.0 e 1e3 seguem o mesmo critério de /products: aceitos como inteiros", () => {
  assertEquals(
    validarCorpoCriacaoReserva('{"produtoId": 1.0, "quantidade": 2.0}'),
    { ok: true, dados: { produtoId: 1, quantidade: 2 } },
  );
  assertEquals(
    validarCorpoAtualizacaoReserva('{"quantidade": 1e3}'),
    { ok: true, dados: { quantidade: 1000 } },
  );
  const produto = validarCorpoCadastroProduto(
    '{"nome": "Boné", "descricao": "", "quantidade": 1e3}',
  );
  assertEquals(produto.ok && produto.dados.quantidade, 1000);
  assertEquals(
    validarCorpoAtualizacaoReserva('{"quantidade": 1e400}'),
    falha(MSG_INTEIRO_QUANTIDADE),
  );
});

Deno.test("id da reserva na URL usa o mesmo validador de id das outras rotas", () => {
  for (const texto of ["1", "7", "007", "9007199254740991"]) {
    assertEquals(validarIdReserva(texto), {
      ok: true,
      dados: Number(texto),
    });
  }
  for (
    const texto of [
      "abc",
      "0",
      "-1",
      "1.5",
      "",
      " 1",
      "1e3",
      "12345678901234567890",
    ]
  ) {
    assertEquals(validarIdReserva(texto), falha(MENSAGEM_ID_RESERVA));
    assertEquals(validarIdProduto(texto).ok, false);
  }
});
