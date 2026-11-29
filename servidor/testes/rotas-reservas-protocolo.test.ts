import "./auxiliares/vigia-arquivos-reais.ts";
import { assertEquals } from "@std/assert";
import { verificarRespostaErro } from "./auxiliares/conformidade.ts";
import {
  comAmbienteRotasReservas,
  enviar,
  MSG_ESTOQUE,
  MSG_METODO,
  MSG_SEM_PERMISSAO,
  MSG_TOKEN_AUSENTE,
  reservar,
  RESERVAS,
  verificarRespostaListaReservas,
  verificarRespostaReserva,
} from "./auxiliares/ambiente-rotas-reservas.ts";

const ALLOW_RESERVAS = "GET, HEAD, POST, OPTIONS";
const ALLOW_RESERVA = "GET, HEAD, PUT, PATCH, DELETE, OPTIONS";

Deno.test("OPTIONS em /orders e /orders/{id} responde 204 com CORS, sem token e sem corpo", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    for (
      const caminho of [
        RESERVAS,
        `${RESERVAS}/`,
        `${RESERVAS}/1`,
        `${RESERVAS}/abc`,
        `${RESERVAS}/999999/`,
      ]
    ) {
      const resposta = await enviar(ambiente.app, "OPTIONS", caminho);
      assertEquals(resposta.status, 204, caminho);
      assertEquals(await resposta.text(), "");
    }
  });
});

Deno.test("405 com ErroResponse, CORS e Allow em /orders (PUT, PATCH, DELETE) e em /orders/{id} (POST), com ou sem token", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const casos: [string, string, string][] = [
      ["PUT", RESERVAS, ALLOW_RESERVAS],
      ["PATCH", RESERVAS, ALLOW_RESERVAS],
      ["DELETE", RESERVAS, ALLOW_RESERVAS],
      ["DELETE", `${RESERVAS}/`, ALLOW_RESERVAS],
      ["POST", `${RESERVAS}/1`, ALLOW_RESERVA],
      ["POST", `${RESERVAS}/abc`, ALLOW_RESERVA],
      ["POST", `${RESERVAS}/1/`, ALLOW_RESERVA],
    ];
    for (const [metodo, caminho, allow] of casos) {
      for (const token of [undefined, ambiente.ana.token]) {
        const resposta = await enviar(ambiente.app, metodo, caminho, {
          token,
          corpo: { quantidade: 1 },
        });
        assertEquals(
          resposta.headers.get("Allow"),
          allow,
          `${metodo} ${caminho}`,
        );
        await verificarRespostaErro(resposta, 405, MSG_METODO);
      }
    }
  });
});

Deno.test("as rotas aceitam a barra final e um caminho abaixo de /orders/{id} dá 404 com CORS", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const criada = await verificarRespostaReserva(
      await enviar(ambiente.app, "POST", `${RESERVAS}/`, {
        token: ambiente.ana.token,
        corpo: { produtoId: ambiente.produto.id, quantidade: 1 },
      }),
      201,
    );
    await verificarRespostaReserva(
      await enviar(ambiente.app, "GET", `${RESERVAS}/${criada.id}/`, {
        token: ambiente.ana.token,
      }),
      200,
    );
    assertEquals(
      (await verificarRespostaListaReservas(
        await enviar(ambiente.app, "GET", `${RESERVAS}/`, {
          token: ambiente.ana.token,
        }),
      )).length,
      1,
    );
    await verificarRespostaErro(
      await enviar(ambiente.app, "GET", `${RESERVAS}/${criada.id}/itens`, {
        token: ambiente.ana.token,
      }),
      404,
      "Rota não encontrada.",
    );
  });
});

Deno.test("respostas de erro de /orders (401, 403, 409) trazem CORS e ErroResponse", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const criada = await reservar(
      ambiente,
      ambiente.ana,
      ambiente.produto.id,
      10,
    );
    await verificarRespostaErro(
      await enviar(ambiente.app, "GET", RESERVAS),
      401,
      MSG_TOKEN_AUSENTE,
    );
    await verificarRespostaErro(
      await enviar(ambiente.app, "GET", `${RESERVAS}/${criada.id}`, {
        token: ambiente.bia.token,
      }),
      403,
      MSG_SEM_PERMISSAO,
    );
    await verificarRespostaErro(
      await enviar(ambiente.app, "POST", RESERVAS, {
        token: ambiente.bia.token,
        corpo: { produtoId: ambiente.produto.id, quantidade: 1 },
      }),
      409,
      MSG_ESTOQUE,
    );
  });
});

Deno.test("a resposta de sucesso de /orders é JSON UTF-8 com CORS e o 201 traz Location relativo", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const resposta = await enviar(ambiente.app, "POST", RESERVAS, {
      token: ambiente.ana.token,
      corpo: { produtoId: ambiente.produto.id, quantidade: 1 },
    });
    const location = resposta.headers.get("Location") ?? "";
    const criada = await verificarRespostaReserva(resposta, 201);
    assertEquals(location, `/api/v1/orders/${criada.id}`);
    assertEquals(location.includes("://"), false);
  });
});
