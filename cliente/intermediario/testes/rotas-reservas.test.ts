import { assert, assertEquals } from "@std/assert";
import { encaminharRequisicao } from "../src/encaminhar.ts";
import { validarPedidoEnvio } from "../src/pedido-envio.ts";
import type { MetodoEnvio, PedidoEnvio } from "../src/pedido-envio.ts";
import { iniciarServidorFalso, pedidoValido } from "./auxiliares.ts";

const CORPO_CRIACAO = '{"produtoId":1,"quantidade":2}';
const CORPO_ATUALIZACAO = '{"quantidade":3}';
const CORPO_RESERVA = JSON.stringify({
  id: 5,
  produto: { id: 1, nome: "Ingresso pista", descricao: "" },
  quantidade: 2,
  criadaEm: "2026-11-25T18:30:00Z",
  expiraEm: "2026-11-25T18:33:00Z",
  tempoRestanteSegundos: 180,
});

type RotaReserva = [MetodoEnvio, string, string | null];

const ROTAS_RESERVAS: RotaReserva[] = [
  ["GET", "/api/v1/orders", null],
  ["POST", "/api/v1/orders", CORPO_CRIACAO],
  ["GET", "/api/v1/orders/5", null],
  ["PUT", "/api/v1/orders/5", CORPO_ATUALIZACAO],
  ["PATCH", "/api/v1/orders/5", CORPO_ATUALIZACAO],
  ["DELETE", "/api/v1/orders/5", null],
  ["OPTIONS", "/api/v1/orders", null],
  ["OPTIONS", "/api/v1/orders/5", null],
];

function pedido(
  porta: number,
  rota: RotaReserva,
  token: string | null = "tok.en.jwt",
): PedidoEnvio {
  const [metodo, caminho, corpo] = rota;
  return { ip: "127.0.0.1", porta, metodo, caminho, token, corpo };
}

Deno.test("validador aceita todas as rotas e métodos de /orders, com e sem barra final", () => {
  for (const [metodo, caminho, corpo] of ROTAS_RESERVAS) {
    const resultado = validarPedidoEnvio(pedidoValido({ metodo, caminho, corpo, token: "t" }));
    assert(resultado.ok, `${metodo} ${caminho}`);
    assertEquals(resultado.pedido.caminho, caminho);
    assertEquals(resultado.pedido.corpo, corpo);
  }
  for (
    const caminho of ["/api/v1/orders/", "/api/v1/orders/5/", "/api/v1/orders/9007199254740991"]
  ) {
    assert(validarPedidoEnvio(pedidoValido({ metodo: "GET", caminho, corpo: null })).ok, caminho);
  }
});

Deno.test("validador recusa corpo em GET e DELETE de /orders e aceita até 1 MB em POST /orders", () => {
  for (const metodo of ["GET", "DELETE"]) {
    const resultado = validarPedidoEnvio(
      pedidoValido({ metodo, caminho: "/api/v1/orders/5", corpo: CORPO_ATUALIZACAO }),
    );
    assertEquals(resultado.ok, false, metodo);
  }
  const limite = 1024 * 1024;
  const exato = `{"produtoId":1,"quantidade":2,"x":"${
    "a".repeat(limite - '{"produtoId":1,"quantidade":2,"x":""}'.length)
  }"}`;
  assertEquals(new TextEncoder().encode(exato).length, limite);
  assert(validarPedidoEnvio(pedidoValido({ caminho: "/api/v1/orders", corpo: exato })).ok);
  assertEquals(
    validarPedidoEnvio(pedidoValido({ caminho: "/api/v1/orders", corpo: `${exato} ` })).ok,
    false,
  );
});

Deno.test("encaminha cada rota de /orders com método, caminho, Authorization e corpo exatos", async () => {
  const servidor = iniciarServidorFalso(() => new Response("{}"));
  try {
    for (const rota of ROTAS_RESERVAS) {
      const resultado = await encaminharRequisicao(pedido(servidor.porta, rota));
      assert(resultado.tipo === "resposta", `${rota[0]} ${rota[1]}`);
      const recebida = servidor.requisicoes.at(-1);
      assert(recebida !== undefined);
      const [metodo, caminho, corpo] = rota;
      assertEquals(recebida.metodo, metodo);
      assertEquals(recebida.caminho, caminho);
      assertEquals(recebida.cabecalhos.get("authorization"), "Bearer tok.en.jwt");
      if (corpo === null) {
        assertEquals(recebida.corpo.length, 0, `${metodo} ${caminho}`);
        assertEquals(recebida.cabecalhos.get("content-type"), null);
      } else {
        assertEquals(new TextDecoder().decode(recebida.corpo), corpo);
        assertEquals(recebida.cabecalhos.get("content-type"), "application/json");
      }
    }
    assertEquals(servidor.requisicoes.length, ROTAS_RESERVAS.length);
  } finally {
    await servidor.encerrar();
  }
});

Deno.test("201 de POST /api/v1/orders chega com corpo e Location intactos", async () => {
  const servidor = iniciarServidorFalso(() =>
    new Response(CORPO_RESERVA, {
      status: 201,
      headers: {
        "Content-Type": "application/json; charset=utf-8",
        "Location": "/api/v1/orders/5",
        "Access-Control-Allow-Origin": "*",
      },
    })
  );
  try {
    const resultado = await encaminharRequisicao(
      pedido(servidor.porta, ["POST", "/api/v1/orders", CORPO_CRIACAO]),
    );
    assert(resultado.tipo === "resposta");
    assertEquals(resultado.status, 201);
    assertEquals(resultado.corpo, CORPO_RESERVA);
    assertEquals(resultado.cabecalhos["location"], "/api/v1/orders/5");
    assertEquals(resultado.cabecalhos["content-type"], "application/json; charset=utf-8");
    assertEquals(resultado.cabecalhos["access-control-allow-origin"], "*");
  } finally {
    await servidor.encerrar();
  }
});

Deno.test("204 de DELETE /api/v1/orders/{id} chega sem corpo", async () => {
  const servidor = iniciarServidorFalso(() => new Response(null, { status: 204 }));
  try {
    const resultado = await encaminharRequisicao(
      pedido(servidor.porta, ["DELETE", "/api/v1/orders/5", null]),
    );
    assert(resultado.tipo === "resposta");
    assertEquals(resultado.status, 204);
    assertEquals(resultado.corpo, "");
  } finally {
    await servidor.encerrar();
  }
});

Deno.test("405 de /orders chega com Allow e ErroResponse intactos", async () => {
  const corpo = '{"mensagem":"Método não permitido."}';
  const servidor = iniciarServidorFalso(() =>
    new Response(corpo, {
      status: 405,
      headers: {
        "Content-Type": "application/json",
        "Allow": "GET, HEAD, POST, OPTIONS",
      },
    })
  );
  try {
    const resultado = await encaminharRequisicao(
      pedido(servidor.porta, ["DELETE", "/api/v1/orders", null]),
    );
    assert(resultado.tipo === "resposta");
    assertEquals(resultado.status, 405);
    assertEquals(resultado.corpo, corpo);
    assertEquals(resultado.cabecalhos["allow"], "GET, HEAD, POST, OPTIONS");
  } finally {
    await servidor.encerrar();
  }
});

Deno.test("400, 401, 403, 404 e 409 de /orders chegam intactos com o corpo de erro", async () => {
  const casos: Array<[number, string, RotaReserva]> = [
    [400, "O campo quantidade deve estar entre 1 e 1.000.000.", [
      "POST",
      "/api/v1/orders",
      '{"produtoId":1,"quantidade":0}',
    ]],
    [401, "Token inválido.", ["GET", "/api/v1/orders", null]],
    [403, "Sem permissão para acessar esta reserva.", ["GET", "/api/v1/orders/99", null]],
    [403, "Sem permissão para acessar esta reserva.", [
      "PUT",
      "/api/v1/orders/99",
      CORPO_ATUALIZACAO,
    ]],
    [403, "Sem permissão para acessar esta reserva.", ["DELETE", "/api/v1/orders/99", null]],
    [404, "Produto não encontrado.", ["POST", "/api/v1/orders", CORPO_CRIACAO]],
    [409, "Estoque insuficiente.", ["POST", "/api/v1/orders", CORPO_CRIACAO]],
    [409, "Estoque insuficiente.", ["PATCH", "/api/v1/orders/5", CORPO_ATUALIZACAO]],
  ];
  for (const [status, mensagem, rota] of casos) {
    const corpo = JSON.stringify({ mensagem });
    const servidor = iniciarServidorFalso(() =>
      new Response(corpo, { status, headers: { "Content-Type": "application/json" } })
    );
    try {
      const resultado = await encaminharRequisicao(pedido(servidor.porta, rota));
      assert(resultado.tipo === "resposta");
      assertEquals(resultado.status, status, `${rota[0]} ${rota[1]}`);
      assertEquals(resultado.corpo, corpo);
      assertEquals(resultado.cabecalhos["content-type"], "application/json");
    } finally {
      await servidor.encerrar();
    }
  }
});
