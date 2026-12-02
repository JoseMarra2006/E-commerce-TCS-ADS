import "./auxiliares/vigia-arquivos-reais.ts";
import { assertEquals } from "@std/assert";
import {
  type ChaveContador,
  classificarRespostaReserva,
  criarContadoresZerados,
} from "../src/estoque/contadores-reservas.ts";
import {
  compararInstantaneos,
  RegistroMovimentacoes,
} from "../src/estoque/movimentacoes-estoque.ts";
import type { LinhaEstoque } from "../src/estoque/consulta-estoque.ts";

const CASOS: [string, string, number, ChaveContador | null][] = [
  ["POST", "/api/v1/orders", 201, "reservasAceitas"],
  ["POST", "/api/v1/orders/", 201, "reservasAceitas"],
  ["post", "/api/v1/orders?x=1", 201, "reservasAceitas"],
  ["POST", "/api/v1/orders", 409, "reservasRecusadasEstoque"],
  ["PUT", "/api/v1/orders/7", 200, "atualizacoesAceitas"],
  ["PATCH", "/api/v1/orders/7/", 200, "atualizacoesAceitas"],
  ["PUT", "/api/v1/orders/7", 409, "atualizacoesRecusadasEstoque"],
  ["PATCH", "/api/v1/orders/7", 409, "atualizacoesRecusadasEstoque"],
  ["DELETE", "/api/v1/orders/7", 204, "cancelamentos"],
  ["GET", "/api/v1/orders/7", 403, "recusasPropriedade"],
  ["DELETE", "/api/v1/orders/7", 403, "recusasPropriedade"],
  ["PATCH", "/api/v1/orders/7", 403, "recusasPropriedade"],
  ["POST", "/api/v1/orders", 400, "outros4xx"],
  ["POST", "/api/v1/orders", 401, "outros4xx"],
  ["POST", "/api/v1/orders", 404, "outros4xx"],
  ["DELETE", "/api/v1/orders", 405, "outros4xx"],
  ["GET", "/api/v1/orders/abc", 400, "outros4xx"],
  ["POST", "/api/v1/orders", 500, "respostas5xx"],
  ["GET", "/api/v1/orders/1", 503, "respostas5xx"],
  ["GET", "/api/v1/orders", 200, null],
  ["GET", "/api/v1/orders/1", 200, null],
  ["OPTIONS", "/api/v1/orders", 204, null],
  ["HEAD", "/api/v1/orders", 200, null],
  ["POST", "/api/v1/products", 201, null],
  ["POST", "/api/v1/products", 500, null],
  ["DELETE", "/api/v1/users/3", 204, null],
  ["POST", "/api/v1/sessions", 409, null],
  ["GET", "/api/v1/orders/1/extra", 404, null],
  ["GET", "/api/v1/ordersx", 404, null],
];

Deno.test("F1: classificação das respostas de /orders por método e status", () => {
  for (const [metodo, caminho, status, esperado] of CASOS) {
    assertEquals(
      classificarRespostaReserva(metodo, caminho, status),
      esperado,
      `${metodo} ${caminho} ${status}`,
    );
  }
});

Deno.test("F2: contadores começam zerados com as oito chaves", () => {
  assertEquals(Object.keys(criarContadoresZerados()), [
    "reservasAceitas",
    "reservasRecusadasEstoque",
    "atualizacoesAceitas",
    "atualizacoesRecusadasEstoque",
    "cancelamentos",
    "recusasPropriedade",
    "outros4xx",
    "respostas5xx",
  ]);
  assertEquals(
    Object.values(criarContadoresZerados()).every((valor) => valor === 0),
    true,
  );
});

function linha(
  id: number,
  nome: string,
  total: number,
  reservado: number,
): LinhaEstoque {
  return {
    id,
    nome,
    total,
    reservado,
    disponivel: total - reservado,
    reservas: reservado > 0 ? 1 : 0,
  };
}

Deno.test("movimentações: reservado, total, cadastro e remoção geram o texto esperado", () => {
  const anteriores = [
    linha(1, "Pista", 10, 2),
    linha(2, "Camarote", 5, 0),
    linha(3, "Antigo", 4, 1),
    linha(4, "Igual", 7, 0),
  ];
  const atuais = [
    linha(1, "Pista", 10, 5),
    linha(2, "Camarote", 8, 0),
    linha(4, "Igual", 7, 0),
    linha(5, "Novo", 3, 0),
  ];
  assertEquals(compararInstantaneos(anteriores, atuais), [
    {
      produtoId: 1,
      texto: "Produto Pista: reservado 2 → 5, disponível 8 → 5",
      direcao: "desceu",
    },
    {
      produtoId: 2,
      texto: "Produto Camarote: estoque total alterado 5 → 8, disponível 5 → 8",
      direcao: "subiu",
    },
    {
      produtoId: 5,
      texto: "Produto Novo: cadastrado com estoque total 3, disponível 3",
      direcao: "subiu",
    },
    {
      produtoId: 3,
      texto: "Produto Antigo: removido, disponível 3 → 0",
      direcao: "desceu",
    },
  ]);
});

Deno.test("movimentações: buffer circular guarda as últimas 100 com id crescente", () => {
  const registro = new RegistroMovimentacoes();
  for (let indice = 0; indice < 130; indice++) {
    registro.adicionar(
      [{ produtoId: 1, texto: `m${indice}`, direcao: "igual" }],
      "2026-12-02T10:00:00.000Z",
      indice % 2 === 0,
    );
  }
  const itens = registro.listar();
  assertEquals(itens.length, 100);
  assertEquals(itens[0].id, 31);
  assertEquals(itens[99].id, 130);
  assertEquals(itens[99].texto, "m129");
  assertEquals(itens[99].agrupada, false);
  registro.limpar();
  assertEquals(registro.listar(), []);
});
