import { assert, assertEquals, assertMatch } from "@std/assert";
import {
  cadastrarEEntrar,
  comServidor,
  criarProduto,
  ehObjeto,
  entrarComoAdm,
} from "../auxiliares/cliente-colega.ts";
import {
  bytesDe,
  enviarCru,
  montarRequisicao,
  type RespostaCrua,
  separarEmPedacos,
} from "../auxiliares/http-cru.ts";

const NOME_ACENTUADO = "Ação Pé-de-Moleque — Camarote ☕";
const DESCRICAO_ACENTUADA = "Lugar à frente, visão privilegiada";
const MENSAGEM_TOKEN_MAL_FORMATADO =
  "Token de acesso mal formatado. Use o formato: Authorization: Bearer <token>.";

function lerCorpo(resposta: RespostaCrua): Record<string, unknown> {
  const dados: unknown = JSON.parse(resposta.corpo);
  assert(ehObjeto(dados), `corpo deveria ser objeto: ${resposta.corpo}`);
  return dados;
}

function conferirLimpa(resposta: RespostaCrua, status: number): void {
  assertEquals(
    resposta.status,
    status,
    `status inesperado, corpo: ${resposta.corpo}`,
  );
  assertEquals(resposta.cabecalhos.get("Access-Control-Allow-Origin"), "*");
  assertMatch(
    resposta.cabecalhos.get("Content-Type") ?? "",
    /^application\/json/i,
  );
}

function conferirReservaCriada(
  resposta: RespostaCrua,
  produtoId: number,
): number {
  conferirLimpa(resposta, 201);
  const corpo = lerCorpo(resposta);
  assertEquals(Object.keys(corpo), [
    "id",
    "produto",
    "quantidade",
    "criadaEm",
    "expiraEm",
    "tempoRestanteSegundos",
  ]);
  assertEquals(corpo.produto, {
    id: produtoId,
    nome: NOME_ACENTUADO,
    descricao: DESCRICAO_ACENTUADA,
  });
  assertEquals(corpo.quantidade, 1);
  assertEquals(corpo.tempoRestanteSegundos, 180);
  const id = corpo.id;
  assert(typeof id === "number" && Number.isSafeInteger(id));
  assertEquals(resposta.cabecalhos.get("Location"), `/api/v1/orders/${id}`);
  return id;
}

function conferirRecusaDoToken(resposta: RespostaCrua): void {
  conferirLimpa(resposta, 401);
  assertEquals(lerCorpo(resposta).mensagem, MENSAGEM_TOKEN_MAL_FORMATADO);
}

Deno.test("clientes de outras implementações por TCP direto: /orders aceita o que o protocolo manda e recusa o resto com 4xx limpo", async (t) => {
  await comServidor(async ({ porta }) => {
    const adm = await entrarComoAdm(porta);
    const produto = await criarProduto(porta, adm.token, {
      nome: NOME_ACENTUADO,
      descricao: DESCRICAO_ACENTUADA,
      quantidade: 100,
    });
    const produtoId = produto.id;
    assert(typeof produtoId === "number");
    const ana = await cadastrarEEntrar(porta, "cru");
    const host = `Host: 127.0.0.1:${porta}`;
    const corpo = JSON.stringify({ produtoId, quantidade: 1 });

    const postar = (
      cabecalhos: string[],
      corpoEnviado = corpo,
    ): Promise<RespostaCrua> =>
      enviarCru(porta, [
        montarRequisicao("POST /api/v1/orders HTTP/1.1", [
          host,
          "Connection: close",
          ...cabecalhos,
          `Content-Length: ${bytesDe(corpoEnviado)}`,
        ], corpoEnviado),
      ]);

    await t.step(
      "nomes de cabeçalho em maiúsculas e minúsculas variadas",
      async () => {
        const resposta = await enviarCru(porta, [
          montarRequisicao("POST /api/v1/orders HTTP/1.1", [
            `hOsT: 127.0.0.1:${porta}`,
            "CONNECTION: close",
            `aUtHoRiZaTiOn: Bearer ${ana.token}`,
            "cOnTeNt-TyPe: application/json",
            `content-LENGTH: ${bytesDe(corpo)}`,
          ], corpo),
        ]);
        conferirReservaCriada(resposta, produtoId);
      },
    );

    await t.step("Content-Type com charset, em qualquer grafia", async () => {
      for (
        const tipo of [
          "application/json; charset=utf-8",
          "application/json;charset=UTF-8",
          "Application/JSON; Charset=utf-8",
        ]
      ) {
        conferirReservaCriada(
          await postar([
            `Authorization: Bearer ${ana.token}`,
            `Content-Type: ${tipo}`,
          ]),
          produtoId,
        );
      }
    });

    await t.step("corpo enviado com Transfer-Encoding: chunked", async () => {
      const primeiro = corpo.slice(0, 10);
      const segundo = corpo.slice(10);
      const resposta = await enviarCru(porta, [
        montarRequisicao("POST /api/v1/orders HTTP/1.1", [
          host,
          "Connection: close",
          `Authorization: Bearer ${ana.token}`,
          "Content-Type: application/json",
          "Transfer-Encoding: chunked",
        ]),
        `${bytesDe(primeiro).toString(16)}\r\n${primeiro}\r\n`,
        `${bytesDe(segundo).toString(16)}\r\n${segundo}\r\n`,
        "0\r\n\r\n",
      ]);
      conferirReservaCriada(resposta, produtoId);
    });

    await t.step(
      "HTTP/1.0, com e sem Connection: close, recebe a lista e a conexão é fechada",
      async () => {
        for (const extra of [["Connection: close"], []]) {
          const resposta = await enviarCru(porta, [
            montarRequisicao("GET /api/v1/orders HTTP/1.0", [
              `Authorization: Bearer ${ana.token}`,
              ...extra,
            ]),
          ]);
          assertEquals(resposta.versao, "HTTP/1.0");
          conferirLimpa(resposta, 200);
          const lista: unknown = JSON.parse(resposta.corpo);
          assert(Array.isArray(lista) && lista.length > 0);
        }
      },
    );

    await t.step("requisição em pedaços lentos nos cabeçalhos", async () => {
      const resposta = await enviarCru(
        porta,
        separarEmPedacos(
          montarRequisicao("GET /api/v1/orders/1 HTTP/1.1", [
            host,
            `Authorization: Bearer ${ana.token}`,
            "Connection: close",
          ]),
          12,
        ),
        { atrasoEntrePartesMs: 1 },
      );
      conferirLimpa(resposta, 200);
      assertEquals(lerCorpo(resposta).id, 1);
    });

    await t.step(
      "Expect: 100-continue recebe 100 e depois 201; Expect desconhecido é ignorado",
      async () => {
        const continuar = await postar([
          `Authorization: Bearer ${ana.token}`,
          "Content-Type: application/json",
          "Expect: 100-continue",
        ]);
        assertEquals(continuar.interinas, [100]);
        conferirReservaCriada(continuar, produtoId);
        const desconhecido = await postar([
          `Authorization: Bearer ${ana.token}`,
          "Content-Type: application/json",
          "Expect: algo-desconhecido",
        ]);
        assertEquals(desconhecido.interinas, []);
        conferirReservaCriada(desconhecido, produtoId);
      },
    );

    await t.step(
      "espaços em volta do valor do Authorization são aparados pelo HTTP; o formato interno é exato",
      async () => {
        conferirReservaCriada(
          await postar([
            `Authorization:    Bearer ${ana.token}   `,
            "Content-Type: application/json",
          ]),
          produtoId,
        );
        for (
          const valor of [
            `Bearer  ${ana.token}`,
            `Bearer\t${ana.token}`,
            `Bearer ${ana.token} extra`,
          ]
        ) {
          conferirRecusaDoToken(
            await postar([
              `Authorization: ${valor}`,
              "Content-Type: application/json",
            ]),
          );
        }
      },
    );

    await t.step(
      "política atual: o esquema Bearer diferencia maiúsculas de minúsculas",
      async () => {
        for (const esquema of ["bearer", "BEARER", "BeArEr"]) {
          conferirRecusaDoToken(
            await postar([
              `Authorization: ${esquema} ${ana.token}`,
              "Content-Type: application/json",
            ]),
          );
        }
      },
    );

    await t.step("corpo JSON com BOM UTF-8 é aceito", async () => {
      const comBom = `﻿${corpo}`;
      assertEquals(bytesDe(comBom), bytesDe(corpo) + 3);
      conferirReservaCriada(
        await postar([
          `Authorization: Bearer ${ana.token}`,
          "Content-Type: application/json",
        ], comBom),
        produtoId,
      );
    });

    await t.step(
      "nome com acentos e símbolos volta byte a byte na leitura da reserva",
      async () => {
        const resposta = await enviarCru(porta, [
          montarRequisicao("GET /api/v1/orders/1 HTTP/1.1", [
            host,
            `Authorization: Bearer ${ana.token}`,
            "Connection: close",
          ]),
        ]);
        conferirLimpa(resposta, 200);
        assertMatch(
          resposta.cabecalhos.get("Content-Type") ?? "",
          /charset=utf-8/i,
        );
        const lida = lerCorpo(resposta);
        assertEquals(lida.produto, {
          id: produtoId,
          nome: NOME_ACENTUADO,
          descricao: DESCRICAO_ACENTUADA,
        });
        assertEquals(
          Number(resposta.cabecalhos.get("Content-Length")),
          bytesDe(resposta.corpo),
        );
      },
    );

    await t.step(
      "corpo que o protocolo não aceita dá 400 limpo, nunca 500",
      async () => {
        for (
          const invalido of [
            "{",
            "[]",
            "",
            '{"produtoId": "1", "quantidade": 1}',
            `{"produtoId": ${produtoId}, "quantidade": 0}`,
          ]
        ) {
          const resposta = await postar([
            `Authorization: Bearer ${ana.token}`,
            "Content-Type: application/json",
          ], invalido);
          conferirLimpa(resposta, 400);
          assertEquals(typeof lerCorpo(resposta).mensagem, "string");
        }
      },
    );
  });
});
