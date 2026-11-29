import "./auxiliares/vigia-arquivos-reais.ts";
import { assertEquals } from "@std/assert";
import {
  verificarRespostaErro,
  verificarRespostaVazia,
} from "./auxiliares/conformidade.ts";
import { instantaneoTabelas } from "./auxiliares/ambiente-reservas.ts";
import {
  type AmbienteRotasReservas,
  comAmbienteRotasReservas,
  enviar,
  IDS_INVALIDOS,
  INICIO_MS,
  lerDisponivel,
  MSG_ESTOQUE,
  MSG_ID_RESERVA,
  MSG_SEM_PERMISSAO,
  MSG_TOKEN_AUSENTE,
  reservar,
  RESERVAS,
  verificarRespostaListaReservas,
  verificarRespostaReserva,
} from "./auxiliares/ambiente-rotas-reservas.ts";

const METODOS_ATUALIZACAO = ["PUT", "PATCH"] as const;

async function atualizar(
  ambiente: AmbienteRotasReservas,
  metodo: string,
  id: number,
  token: string,
  corpo: unknown,
): Promise<Response> {
  return enviar(ambiente.app, metodo, `${RESERVAS}/${id}`, { token, corpo });
}

async function lerPeloDono(
  ambiente: AmbienteRotasReservas,
  id: number,
): Promise<number> {
  return (await verificarRespostaReserva(
    await enviar(ambiente.app, "GET", `${RESERVAS}/${id}`, {
      token: ambiente.ana.token,
    }),
    200,
  )).quantidade;
}

for (const metodo of METODOS_ATUALIZACAO) {
  Deno.test(`${metodo} /orders/{id}: ordem 401 → 400 do id → 403 → 400 do corpo → 409`, async () => {
    await comAmbienteRotasReservas(async (ambiente) => {
      const reserva = await reservar(
        ambiente,
        ambiente.ana,
        ambiente.produto.id,
        2,
      );

      await verificarRespostaErro(
        await enviar(ambiente.app, metodo, `${RESERVAS}/abc`, { corpo: "{" }),
        401,
        MSG_TOKEN_AUSENTE,
      );
      for (const id of IDS_INVALIDOS) {
        await verificarRespostaErro(
          await enviar(ambiente.app, metodo, `${RESERVAS}/${id}`, {
            token: ambiente.bia.token,
            corpo: "{",
          }),
          400,
          MSG_ID_RESERVA,
        );
      }
      for (
        const [token, id] of [
          [ambiente.bia.token, reserva.id],
          [ambiente.adm.token, reserva.id],
          [ambiente.ana.token, 999999],
        ] as const
      ) {
        await verificarRespostaErro(
          await atualizar(ambiente, metodo, id, token, "{"),
          403,
          MSG_SEM_PERMISSAO,
        );
      }
      const corposInvalidos: [unknown, string][] = [
        ["", "O corpo da requisição é obrigatório."],
        ["{", "O corpo da requisição não é um JSON válido."],
        ["[3]", "O corpo da requisição deve ser um objeto JSON."],
        [{}, "O campo quantidade é obrigatório."],
        [
          { produtoId: ambiente.produto.id },
          "O campo quantidade é obrigatório.",
        ],
        [{ quantidade: null }, "O campo quantidade não pode ser nulo."],
        [{ quantidade: "3" }, "O campo quantidade deve ser um número inteiro."],
        [{ quantidade: 2.5 }, "O campo quantidade deve ser um número inteiro."],
        [
          { quantidade: 0 },
          "O campo quantidade deve estar entre 1 e 1.000.000.",
        ],
        [
          { quantidade: 1000001 },
          "O campo quantidade deve estar entre 1 e 1.000.000.",
        ],
      ];
      for (const [corpo, mensagem] of corposInvalidos) {
        await verificarRespostaErro(
          await atualizar(
            ambiente,
            metodo,
            reserva.id,
            ambiente.ana.token,
            corpo,
          ),
          400,
          mensagem,
        );
      }
      await verificarRespostaErro(
        await atualizar(ambiente, metodo, reserva.id, ambiente.ana.token, {
          quantidade: 13,
        }),
        409,
        MSG_ESTOQUE,
      );
      assertEquals(await lerPeloDono(ambiente, reserva.id), 2);
      assertEquals(await lerDisponivel(ambiente, ambiente.produto.id), 8);
    });
  });

  Deno.test(`${metodo} /orders/{id}: reduz, aumenta e mantém, sem renovar o prazo e ignorando produtoId`, async () => {
    await comAmbienteRotasReservas(async (ambiente) => {
      const outro = await reservar(
        ambiente,
        ambiente.bia,
        ambiente.produto.id,
        3,
      );
      const reserva = await reservar(
        ambiente,
        ambiente.ana,
        ambiente.produto.id,
        5,
      );
      assertEquals(await lerDisponivel(ambiente, ambiente.produto.id), 2);
      ambiente.relogio.agoraMs = INICIO_MS + 60_000;

      const reduzida = await verificarRespostaReserva(
        await atualizar(ambiente, metodo, reserva.id, ambiente.ana.token, {
          quantidade: 1,
          produtoId: 999,
        }),
        200,
      );
      assertEquals(reduzida.quantidade, 1);
      assertEquals(reduzida.produto.id, ambiente.produto.id);
      assertEquals(reduzida.criadaEm, reserva.criadaEm);
      assertEquals(reduzida.expiraEm, reserva.expiraEm);
      assertEquals(reduzida.tempoRestanteSegundos, 120);
      assertEquals(await lerDisponivel(ambiente, ambiente.produto.id), 6);

      const aumentada = await verificarRespostaReserva(
        await atualizar(ambiente, metodo, reserva.id, ambiente.ana.token, {
          quantidade: 7,
        }),
        200,
      );
      assertEquals(aumentada.quantidade, 7);
      assertEquals(aumentada.expiraEm, reserva.expiraEm);
      assertEquals(await lerDisponivel(ambiente, ambiente.produto.id), 0);

      await verificarRespostaErro(
        await atualizar(ambiente, metodo, reserva.id, ambiente.ana.token, {
          quantidade: 8,
        }),
        409,
        MSG_ESTOQUE,
      );

      const mantida = await verificarRespostaReserva(
        await atualizar(ambiente, metodo, reserva.id, ambiente.ana.token, {
          quantidade: 7,
        }),
        200,
      );
      assertEquals(mantida, aumentada);
      assertEquals(await lerDisponivel(ambiente, ambiente.produto.id), 0);
      assertEquals(await lerPeloDono(ambiente, reserva.id), 7);

      const daBia = await verificarRespostaListaReservas(
        await enviar(ambiente.app, "GET", RESERVAS, {
          token: ambiente.bia.token,
        }),
      );
      assertEquals(daBia.map((item) => [item.id, item.quantidade]), [[
        outro.id,
        3,
      ]]);
    });
  });
}

Deno.test("PUT e PATCH têm exatamente o mesmo efeito", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const viaPut = await reservar(
      ambiente,
      ambiente.ana,
      ambiente.produto.id,
      1,
    );
    const viaPatch = await reservar(
      ambiente,
      ambiente.ana,
      ambiente.produto.id,
      1,
    );
    const respostaPut = await verificarRespostaReserva(
      await atualizar(ambiente, "PUT", viaPut.id, ambiente.ana.token, {
        quantidade: 3,
      }),
      200,
    );
    const respostaPatch = await verificarRespostaReserva(
      await atualizar(ambiente, "PATCH", viaPatch.id, ambiente.ana.token, {
        quantidade: 3,
      }),
      200,
    );
    assertEquals({ ...respostaPut, id: 0 }, { ...respostaPatch, id: 0 });
    assertEquals(await lerDisponivel(ambiente, ambiente.produto.id), 4);
  });
});

Deno.test("DELETE /orders/{id}: 401, 400 do id, 403 para outro, ADM e inexistente, 204 sem corpo devolvendo o estoque e 403 ao repetir", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const reserva = await reservar(
      ambiente,
      ambiente.ana,
      ambiente.produto.id,
      4,
    );
    await verificarRespostaErro(
      await enviar(ambiente.app, "DELETE", `${RESERVAS}/abc`),
      401,
      MSG_TOKEN_AUSENTE,
    );
    for (const id of IDS_INVALIDOS) {
      await verificarRespostaErro(
        await enviar(ambiente.app, "DELETE", `${RESERVAS}/${id}`, {
          token: ambiente.ana.token,
        }),
        400,
        MSG_ID_RESERVA,
      );
    }
    for (
      const [token, id] of [
        [ambiente.bia.token, reserva.id],
        [ambiente.adm.token, reserva.id],
        [ambiente.ana.token, 999999],
      ] as const
    ) {
      await verificarRespostaErro(
        await enviar(ambiente.app, "DELETE", `${RESERVAS}/${id}`, { token }),
        403,
        MSG_SEM_PERMISSAO,
      );
    }
    assertEquals(await lerDisponivel(ambiente, ambiente.produto.id), 6);

    await verificarRespostaVazia(
      await enviar(ambiente.app, "DELETE", `${RESERVAS}/${reserva.id}`, {
        token: ambiente.ana.token,
      }),
    );
    assertEquals(await lerDisponivel(ambiente, ambiente.produto.id), 10);
    await verificarRespostaErro(
      await enviar(ambiente.app, "DELETE", `${RESERVAS}/${reserva.id}`, {
        token: ambiente.ana.token,
      }),
      403,
      MSG_SEM_PERMISSAO,
    );
    await verificarRespostaErro(
      await enviar(ambiente.app, "GET", `${RESERVAS}/${reserva.id}`, {
        token: ambiente.ana.token,
      }),
      403,
      MSG_SEM_PERMISSAO,
    );
  });
});

Deno.test("expiração pelo relógio injetado: a reserva some de todas as rotas e o estoque volta sem escrita", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const reserva = await reservar(
      ambiente,
      ambiente.ana,
      ambiente.produto.id,
      6,
    );
    assertEquals(await lerDisponivel(ambiente, ambiente.produto.id), 4);
    ambiente.relogio.agoraMs = INICIO_MS + 179_599;
    assertEquals(await lerDisponivel(ambiente, ambiente.produto.id), 4);

    ambiente.relogio.agoraMs = INICIO_MS + 179_600;
    const antes = instantaneoTabelas(ambiente.conexao);
    assertEquals(await lerDisponivel(ambiente, ambiente.produto.id), 10);
    assertEquals(instantaneoTabelas(ambiente.conexao), antes);

    assertEquals(
      await verificarRespostaListaReservas(
        await enviar(ambiente.app, "GET", RESERVAS, {
          token: ambiente.ana.token,
        }),
      ),
      [],
    );
    for (
      const [metodo, corpo] of [
        ["GET", undefined],
        ["PUT", { quantidade: 1 }],
        ["PATCH", { quantidade: 1 }],
        ["DELETE", undefined],
      ] as const
    ) {
      await verificarRespostaErro(
        await enviar(ambiente.app, metodo, `${RESERVAS}/${reserva.id}`, {
          token: ambiente.ana.token,
          corpo,
        }),
        403,
        MSG_SEM_PERMISSAO,
      );
    }
    assertEquals(instantaneoTabelas(ambiente.conexao), antes);
    assertEquals(await lerDisponivel(ambiente, ambiente.produto.id), 10);
  });
});

Deno.test("exemplo do protocolo pelas rotas: 10, reserva de 2 → 8; ADM define 50; cancelar → 52", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const reserva = await reservar(
      ambiente,
      ambiente.ana,
      ambiente.produto.id,
      2,
    );
    assertEquals(await lerDisponivel(ambiente, ambiente.produto.id), 8);
    const definir = await enviar(
      ambiente.app,
      "PATCH",
      `/api/v1/products/${ambiente.produto.id}`,
      { token: ambiente.adm.token, corpo: { quantidade: 50 } },
    );
    assertEquals(definir.status, 200);
    assertEquals((await definir.json()).quantidade, 50);
    assertEquals(await lerPeloDono(ambiente, reserva.id), 2);
    await verificarRespostaVazia(
      await enviar(ambiente.app, "DELETE", `${RESERVAS}/${reserva.id}`, {
        token: ambiente.ana.token,
      }),
    );
    assertEquals(await lerDisponivel(ambiente, ambiente.produto.id), 52);
  });
});
