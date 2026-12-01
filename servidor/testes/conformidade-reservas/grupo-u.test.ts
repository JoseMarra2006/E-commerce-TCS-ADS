import "../auxiliares/vigia-arquivos-reais.ts";
import { assertEquals } from "@std/assert";
import type { CorpoReserva } from "../auxiliares/ambiente-rotas-reservas.ts";
import {
  type AmbienteConformidade,
  avancar,
  cadastrarProduto,
  comAmbienteConformidade,
  criarReserva,
  estoqueDe,
  exigirErro,
  ID_INEXISTENTE,
  lerReserva,
  pedir,
} from "./auxiliar-conformidade.ts";

async function atualizar(
  ambiente: AmbienteConformidade,
  metodo: "PUT" | "PATCH",
  id: number,
  quantidade: number,
): Promise<CorpoReserva> {
  return lerReserva(
    await pedir(ambiente, metodo, `/orders/${id}`, ambiente.a, { quantidade }),
    200,
  );
}

async function antesDoGrupo(
  ambiente: AmbienteConformidade,
  quantidadeAtual = 2,
): Promise<CorpoReserva> {
  const criada = await criarReserva(ambiente, ambiente.a, 2);
  assertEquals(await estoqueDe(ambiente), 8);
  avancar(ambiente, 10_000);
  if (quantidadeAtual !== 2) {
    await atualizar(ambiente, "PUT", criada.id, quantidadeAtual);
  }
  assertEquals(await estoqueDe(ambiente), 10 - quantidadeAtual);
  return criada;
}

Deno.test("U01 — PUT para 3: 200, prazo mantido e estoque 7", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const criada = await antesDoGrupo(ambiente);
    const atualizada = await atualizar(ambiente, "PUT", criada.id, 3);
    assertEquals(atualizada.quantidade, 3);
    assertEquals(atualizada.criadaEm, criada.criadaEm);
    assertEquals(atualizada.expiraEm, criada.expiraEm);
    assertEquals(await estoqueDe(ambiente), 7);
  });
});

Deno.test("U02 — PATCH para 2 e depois para 3: mesmo efeito do PUT (estoque 8 e depois 7)", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const criada = await antesDoGrupo(ambiente, 3);
    assertEquals(
      (await atualizar(ambiente, "PATCH", criada.id, 2)).quantidade,
      2,
    );
    assertEquals(await estoqueDe(ambiente), 8);
    assertEquals(
      (await atualizar(ambiente, "PATCH", criada.id, 3)).quantidade,
      3,
    );
    assertEquals(await estoqueDe(ambiente), 7);
  });
});

Deno.test("U03 — PUT para 1: 200 e estoque 9", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const criada = await antesDoGrupo(ambiente, 3);
    assertEquals(
      (await atualizar(ambiente, "PUT", criada.id, 1)).quantidade,
      1,
    );
    assertEquals(await estoqueDe(ambiente), 9);
  });
});

Deno.test("U04 — PUT para 1 de novo: 200 sem mudança e estoque 9", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const criada = await antesDoGrupo(ambiente, 1);
    const antes = lerReserva(
      await pedir(ambiente, "GET", `/orders/${criada.id}`, ambiente.a),
      200,
    );
    const depois = await atualizar(ambiente, "PUT", criada.id, 1);
    assertEquals(depois, antes);
    assertEquals(await estoqueDe(ambiente), 9);
  });
});

Deno.test("U05 — PATCH para 11 sem estoque: 409, a reserva fica com 1 e o estoque com 9", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const criada = await antesDoGrupo(ambiente, 1);
    exigirErro(
      await pedir(ambiente, "PATCH", `/orders/${criada.id}`, ambiente.a, {
        quantidade: 11,
      }),
      409,
    );
    assertEquals(
      lerReserva(
        await pedir(ambiente, "GET", `/orders/${criada.id}`, ambiente.a),
        200,
      ).quantidade,
      1,
    );
    assertEquals(await estoqueDe(ambiente), 9);
  });
});

Deno.test('U06 — PUT e PATCH com quantidade 0, "2", 1.5, null ou ausente: 400 em todos', async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const criada = await antesDoGrupo(ambiente, 1);
    const corpos: unknown[] = [
      { quantidade: 0 },
      { quantidade: "2" },
      { quantidade: 1.5 },
      { quantidade: null },
      {},
    ];
    for (const metodo of ["PUT", "PATCH"]) {
      for (const corpo of corpos) {
        exigirErro(
          await pedir(
            ambiente,
            metodo,
            `/orders/${criada.id}`,
            ambiente.a,
            corpo,
          ),
          400,
          `${metodo} ${JSON.stringify(corpo)}`,
        );
      }
    }
    assertEquals(await estoqueDe(ambiente), 9);
  });
});

Deno.test("U07 — PUT com produtoId de outro produto: 200, quantidade 2 e o produto continua P", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const criada = await antesDoGrupo(ambiente, 1);
    const q = await cadastrarProduto(ambiente, "Produto Q", 5);
    const atualizada = lerReserva(
      await pedir(ambiente, "PUT", `/orders/${criada.id}`, ambiente.a, {
        produtoId: q,
        quantidade: 2,
      }),
      200,
    );
    assertEquals(atualizada.quantidade, 2);
    assertEquals(atualizada.produto.id, ambiente.p);
    assertEquals(await estoqueDe(ambiente, q), 5);
    assertEquals(await estoqueDe(ambiente), 8);
  });
});

Deno.test("U08 — B atualiza a reserva de A com corpo inválido: 403, porque a permissão vem antes do corpo", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const criada = await antesDoGrupo(ambiente);
    exigirErro(
      await pedir(ambiente, "PUT", `/orders/${criada.id}`, ambiente.b, {
        quantidade: 0,
      }),
      403,
    );
  });
});

Deno.test("U09 — PUT em reserva inexistente: 403", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    await antesDoGrupo(ambiente);
    exigirErro(
      await pedir(ambiente, "PUT", `/orders/${ID_INEXISTENTE}`, ambiente.a, {
        quantidade: 1,
      }),
      403,
    );
  });
});

Deno.test("U10 — depois de todas as atualizações, criadaEm e expiraEm continuam os da criação", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const criada = await antesDoGrupo(ambiente);
    for (
      const [metodo, quantidade] of [["PUT", 3], ["PATCH", 2], ["PATCH", 3], [
        "PUT",
        1,
      ], ["PUT", 2]] as const
    ) {
      avancar(ambiente, 7_000);
      await atualizar(ambiente, metodo, criada.id, quantidade);
    }
    const lida = lerReserva(
      await pedir(ambiente, "GET", `/orders/${criada.id}`, ambiente.a),
      200,
    );
    assertEquals(lida.criadaEm, criada.criadaEm);
    assertEquals(lida.expiraEm, criada.expiraEm);
    assertEquals(lida.tempoRestanteSegundos, 180 - 45);
  });
});
