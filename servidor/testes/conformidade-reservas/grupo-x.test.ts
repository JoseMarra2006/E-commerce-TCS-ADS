import "../auxiliares/vigia-arquivos-reais.ts";
import { assertEquals } from "@std/assert";
import type { CorpoReserva } from "../auxiliares/ambiente-rotas-reservas.ts";
import {
  type AmbienteConformidade,
  comAmbienteConformidade,
  criarReserva,
  estoqueDe,
  exigirErro,
  ID_INEXISTENTE,
  lerLista,
  lerReserva,
  pedir,
} from "./auxiliar-conformidade.ts";

async function antesDoGrupo(
  ambiente: AmbienteConformidade,
): Promise<CorpoReserva> {
  ambiente.relogio.agoraMs = Date.UTC(2026, 10, 25, 18, 30, 0, 999);
  const criada = await criarReserva(ambiente, ambiente.a, 2);
  assertEquals(criada.criadaEm, "2026-11-25T18:30:00Z");
  assertEquals(criada.expiraEm, "2026-11-25T18:33:00Z");
  assertEquals(criada.tempoRestanteSegundos, 180);
  assertEquals(await estoqueDe(ambiente), 8);
  return criada;
}

function irPara(
  ambiente: AmbienteConformidade,
  instante: string,
  deslocamentoMs = 0,
): void {
  ambiente.relogio.agoraMs = Date.parse(instante) + deslocamentoMs;
}

Deno.test("X01 — antes de acabar o tempo restante, a consulta dá 200 e a lista contém a reserva", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const criada = await antesDoGrupo(ambiente);
    const atualizada = lerReserva(
      await pedir(ambiente, "PUT", `/orders/${criada.id}`, ambiente.a, {
        quantidade: 2,
      }),
      200,
    );
    assertEquals(atualizada.expiraEm, criada.expiraEm);
    for (
      const [deslocamento, restante] of [[-1000, 1], [-1, 1], [
        -1001,
        2,
      ]] as const
    ) {
      irPara(ambiente, criada.expiraEm, deslocamento);
      const lida = lerReserva(
        await pedir(ambiente, "GET", `/orders/${criada.id}`, ambiente.a),
        200,
      );
      assertEquals(lida.tempoRestanteSegundos, restante, `${deslocamento} ms`);
      assertEquals(lida.expiraEm, criada.expiraEm);
      assertEquals(
        lerLista(await pedir(ambiente, "GET", "/orders", ambiente.a)).map((
          reserva,
        ) => reserva.id),
        [criada.id],
      );
    }
  });
});

Deno.test("X02 — depois do prazo, consulta, PUT e DELETE dão 403 idêntico ao de inexistente, e a lista não tem a reserva", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const criada = await antesDoGrupo(ambiente);
    const inexistente = await pedir(
      ambiente,
      "GET",
      `/orders/${ID_INEXISTENTE}`,
      ambiente.a,
    );
    for (const deslocamento of [0, 3000]) {
      irPara(ambiente, criada.expiraEm, deslocamento);
      const consulta = await pedir(
        ambiente,
        "GET",
        `/orders/${criada.id}`,
        ambiente.a,
      );
      exigirErro(consulta, 403);
      assertEquals(consulta.texto, inexistente.texto);
      exigirErro(
        await pedir(ambiente, "PUT", `/orders/${criada.id}`, ambiente.a, {
          quantidade: 1,
        }),
        403,
      );
      exigirErro(
        await pedir(ambiente, "DELETE", `/orders/${criada.id}`, ambiente.a),
        403,
      );
      assertEquals(
        lerLista(await pedir(ambiente, "GET", "/orders", ambiente.a)),
        [],
      );
    }
  });
});

Deno.test("X03 — depois da expiração, o estoque de P volta a 10 sem nenhuma escrita", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const criada = await antesDoGrupo(ambiente);
    irPara(ambiente, criada.expiraEm, -1);
    assertEquals(await estoqueDe(ambiente), 8);
    const antes = ambiente.conexao.prepare("SELECT * FROM reservas;").all().map(
      (linha) => ({ ...linha }),
    );
    irPara(ambiente, criada.expiraEm);
    assertEquals(await estoqueDe(ambiente), 10);
    assertEquals(
      ambiente.conexao.prepare("SELECT * FROM reservas;").all().map((
        linha,
      ) => ({ ...linha })),
      antes,
    );
  });
});
