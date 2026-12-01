import "../auxiliares/vigia-arquivos-reais.ts";
import { assertEquals } from "@std/assert";
import type { CorpoReserva } from "../auxiliares/ambiente-rotas-reservas.ts";
import {
  type AmbienteConformidade,
  comAmbienteConformidade,
  criarReserva,
  estoqueDe,
  exigirErro,
  lerLista,
  lerReserva,
  pedir,
} from "./auxiliar-conformidade.ts";

async function antesDoGrupo(
  ambiente: AmbienteConformidade,
): Promise<CorpoReserva> {
  const criada = await criarReserva(ambiente, ambiente.a, 2);
  assertEquals(await estoqueDe(ambiente), 8);
  return criada;
}

async function cancelarComSucesso(
  ambiente: AmbienteConformidade,
  id: number,
): Promise<void> {
  const resultado = await pedir(
    ambiente,
    "DELETE",
    `/orders/${id}`,
    ambiente.a,
  );
  assertEquals(resultado.status, 204);
  assertEquals(resultado.texto, "");
  assertEquals(resultado.cabecalhos.get("Content-Type"), null);
}

Deno.test("D01 — A cancela: 204 sem corpo e o estoque volta a 10 na hora", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const criada = await antesDoGrupo(ambiente);
    await cancelarComSucesso(ambiente, criada.id);
    assertEquals(await estoqueDe(ambiente), 10);
  });
});

Deno.test("D02 — cancelar de novo: 403", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const criada = await antesDoGrupo(ambiente);
    await cancelarComSucesso(ambiente, criada.id);
    exigirErro(
      await pedir(ambiente, "DELETE", `/orders/${criada.id}`, ambiente.a),
      403,
    );
    assertEquals(await estoqueDe(ambiente), 10);
  });
});

Deno.test("D03 — depois do cancelamento, a consulta dá 403 e a lista não tem a reserva", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const criada = await antesDoGrupo(ambiente);
    await cancelarComSucesso(ambiente, criada.id);
    exigirErro(
      await pedir(ambiente, "GET", `/orders/${criada.id}`, ambiente.a),
      403,
    );
    assertEquals(
      lerLista(await pedir(ambiente, "GET", "/orders", ambiente.a)).filter((
        reserva,
      ) => reserva.id === criada.id),
      [],
    );
  });
});

Deno.test("D04 — B tenta cancelar a nova reserva de A: 403, e a reserva de A continua intacta", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const primeira = await antesDoGrupo(ambiente);
    await cancelarComSucesso(ambiente, primeira.id);
    const nova = await criarReserva(ambiente, ambiente.a, 2);
    exigirErro(
      await pedir(ambiente, "DELETE", `/orders/${nova.id}`, ambiente.b),
      403,
    );
    const lida = lerReserva(
      await pedir(ambiente, "GET", `/orders/${nova.id}`, ambiente.a),
      200,
    );
    assertEquals(lida, nova);
    assertEquals(await estoqueDe(ambiente), 8);
  });
});

Deno.test("D05 — DELETE /orders/abc dá 400 e DELETE sem Authorization dá 401", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const criada = await antesDoGrupo(ambiente);
    exigirErro(await pedir(ambiente, "DELETE", "/orders/abc", ambiente.a), 400);
    exigirErro(await pedir(ambiente, "DELETE", `/orders/${criada.id}`), 401);
    assertEquals(await estoqueDe(ambiente), 8);
  });
});
