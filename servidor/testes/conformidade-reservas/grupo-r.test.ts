import "../auxiliares/vigia-arquivos-reais.ts";
import { assert, assertEquals } from "@std/assert";
import type { CorpoReserva } from "../auxiliares/ambiente-rotas-reservas.ts";
import {
  type AmbienteConformidade,
  avancar,
  comAmbienteConformidade,
  criarReserva,
  exigirErro,
  ID_INEXISTENTE,
  lerLista,
  lerReserva,
  pedir,
} from "./auxiliar-conformidade.ts";

async function antesDoGrupo(
  ambiente: AmbienteConformidade,
): Promise<CorpoReserva> {
  return await criarReserva(ambiente, ambiente.a, 2);
}

Deno.test("R01 — A consulta a própria reserva: mesmos dados da criação e tempo restante menor ou igual", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const criada = await antesDoGrupo(ambiente);
    avancar(ambiente, 5_000);
    const lida = lerReserva(
      await pedir(ambiente, "GET", `/orders/${criada.id}`, ambiente.a),
      200,
    );
    assertEquals(lida.id, criada.id);
    assertEquals(lida.produto, criada.produto);
    assertEquals(lida.quantidade, criada.quantidade);
    assertEquals(lida.criadaEm, criada.criadaEm);
    assertEquals(lida.expiraEm, criada.expiraEm);
    assert(lida.tempoRestanteSegundos <= criada.tempoRestanteSegundos);
    assertEquals(lida.tempoRestanteSegundos, 175);
  });
});

Deno.test("R02 — B consulta a reserva de A: 403", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const criada = await antesDoGrupo(ambiente);
    exigirErro(
      await pedir(ambiente, "GET", `/orders/${criada.id}`, ambiente.b),
      403,
    );
  });
});

Deno.test("R03 — o ADM consulta a reserva de A: 403", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const criada = await antesDoGrupo(ambiente);
    exigirErro(
      await pedir(ambiente, "GET", `/orders/${criada.id}`, ambiente.adm),
      403,
    );
  });
});

Deno.test("R04 — A e o ADM consultam reserva inexistente: 403 para os dois", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    await antesDoGrupo(ambiente);
    exigirErro(
      await pedir(ambiente, "GET", `/orders/${ID_INEXISTENTE}`, ambiente.a),
      403,
    );
    exigirErro(
      await pedir(ambiente, "GET", `/orders/${ID_INEXISTENTE}`, ambiente.adm),
      403,
    );
  });
});

Deno.test("R05 — ids mal formatados abc e 1.5: 400 antes da permissão", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    await antesDoGrupo(ambiente);
    exigirErro(await pedir(ambiente, "GET", "/orders/abc", ambiente.a), 400);
    exigirErro(await pedir(ambiente, "GET", "/orders/1.5", ambiente.a), 400);
  });
});

Deno.test("R06 — consulta sem Authorization: 401", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const criada = await antesDoGrupo(ambiente);
    exigirErro(await pedir(ambiente, "GET", `/orders/${criada.id}`), 401);
  });
});

Deno.test("R07 — GET /orders: A vê só as próprias ativas em ordem de id; B recebe []; o ADM não vê as de A", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const primeira = await antesDoGrupo(ambiente);
    const segunda = await criarReserva(ambiente, ambiente.a, 1);
    assertEquals(
      lerLista(await pedir(ambiente, "GET", "/orders", ambiente.a)).map((
        reserva,
      ) => reserva.id),
      [primeira.id, segunda.id],
    );
    assertEquals(
      lerLista(await pedir(ambiente, "GET", "/orders", ambiente.b)),
      [],
    );
    const doAdm = lerLista(
      await pedir(ambiente, "GET", "/orders", ambiente.adm),
    );
    assertEquals(
      doAdm.filter((reserva) => [primeira.id, segunda.id].includes(reserva.id)),
      [],
    );
  });
});

Deno.test("R08 — depois de o ADM renomear P, a reserva mostra o nome novo", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const criada = await antesDoGrupo(ambiente);
    const renomear = await pedir(
      ambiente,
      "PATCH",
      `/products/${ambiente.p}`,
      ambiente.adm,
      {
        nome: "Produto P renomeado",
      },
    );
    assertEquals(renomear.status, 200);
    const lida = lerReserva(
      await pedir(ambiente, "GET", `/orders/${criada.id}`, ambiente.a),
      200,
    );
    assertEquals(lida.produto.nome, "Produto P renomeado");
  });
});
