import "../auxiliares/vigia-arquivos-reais.ts";
import { assert, assertEquals } from "@std/assert";
import {
  type AmbienteCorrida,
  comAmbienteCorrida,
  contarStatus,
  criarProdutoCorrida,
  disponivelCorrida,
  enviarCorrida,
  type RespostaLidaCorrida,
} from "../auxiliares/ambiente-corrida.ts";

const RODADAS = 2;

function postsSimultaneos(
  ambiente: AmbienteCorrida,
  produtoId: number,
  total: number,
): Promise<RespostaLidaCorrida[]> {
  const a = ambiente.clientes[0];
  return Promise.all(
    Array.from(
      { length: total },
      () =>
        enviarCorrida(ambiente.servidor, "POST", "/api/v1/orders", a.token, {
          produtoId,
          quantidade: 1,
        }),
    ),
  );
}

Deno.test("K01 — estoque 1 e 20 POST simultâneos: exatamente um 201 e dezenove 409, estoque 0", async () => {
  await comAmbienteCorrida(1, async (ambiente) => {
    for (let rodada = 0; rodada < RODADAS; rodada++) {
      const p = await criarProdutoCorrida(ambiente, 1);
      const respostas = await postsSimultaneos(ambiente, p, 20);
      assertEquals(
        contarStatus(respostas),
        { 201: 1, 409: 19 },
        `rodada ${rodada}`,
      );
      assertEquals(await disponivelCorrida(ambiente, p), 0);
    }
  });
});

Deno.test("K02 — estoque 10 e 30 POST simultâneos: exatamente dez 201 e vinte 409, estoque 0", async () => {
  await comAmbienteCorrida(1, async (ambiente) => {
    for (let rodada = 0; rodada < RODADAS; rodada++) {
      const p = await criarProdutoCorrida(ambiente, 10);
      const respostas = await postsSimultaneos(ambiente, p, 30);
      assertEquals(
        contarStatus(respostas),
        { 201: 10, 409: 20 },
        `rodada ${rodada}`,
      );
      assertEquals(await disponivelCorrida(ambiente, p), 0);
    }
  });
});

Deno.test("K03 — 5 DELETE simultâneos da mesma reserva: um 204, quatro 403 e o estoque volta a 10 uma única vez", async () => {
  await comAmbienteCorrida(1, async (ambiente) => {
    const a = ambiente.clientes[0];
    for (let rodada = 0; rodada < RODADAS; rodada++) {
      const p = await criarProdutoCorrida(ambiente, 10);
      const criada = await enviarCorrida(
        ambiente.servidor,
        "POST",
        "/api/v1/orders",
        a.token,
        {
          produtoId: p,
          quantidade: 2,
        },
      );
      assertEquals(criada.status, 201);
      assertEquals(await disponivelCorrida(ambiente, p), 8);
      const id = (criada.corpo as { id: number }).id;
      const respostas = await Promise.all(
        Array.from(
          { length: 5 },
          () =>
            enviarCorrida(
              ambiente.servidor,
              "DELETE",
              `/api/v1/orders/${id}`,
              a.token,
            ),
        ),
      );
      assertEquals(
        contarStatus(respostas),
        { 204: 1, 403: 4 },
        `rodada ${rodada}`,
      );
      assertEquals(await disponivelCorrida(ambiente, p), 10);
    }
  });
});

Deno.test("K04 — POST e DELETE misturados com leituras em paralelo: estoque + reservas ativas = 10 e nenhuma leitura negativa", async () => {
  await comAmbienteCorrida(1, async (ambiente) => {
    const a = ambiente.clientes[0];
    for (let rodada = 0; rodada < RODADAS; rodada++) {
      const p = await criarProdutoCorrida(ambiente, 10);
      const leituras: number[] = [];
      const status: number[] = [];
      const ler = async () => {
        for (let vez = 0; vez < 10; vez++) {
          leituras.push(await disponivelCorrida(ambiente, p));
        }
      };
      const operar = async (quantidade: number) => {
        const criada = await enviarCorrida(
          ambiente.servidor,
          "POST",
          "/api/v1/orders",
          a.token,
          {
            produtoId: p,
            quantidade,
          },
        );
        status.push(criada.status);
        if (criada.status === 201 && quantidade % 2 === 0) {
          const id = (criada.corpo as { id: number }).id;
          const cancelada = await enviarCorrida(
            ambiente.servidor,
            "DELETE",
            `/api/v1/orders/${id}`,
            a.token,
          );
          status.push(cancelada.status);
        }
      };
      await Promise.all([
        ...[1, 2, 3, 4, 1, 2, 3, 1, 2, 4, 1, 3, 2, 1, 4, 2].map(operar),
        ler(),
        ler(),
        ler(),
      ]);
      for (const codigo of status) {
        assert([201, 204, 409].includes(codigo), `status ${codigo}`);
      }
      for (const leitura of leituras) {
        assert(leitura >= 0 && leitura <= 10, `leitura ${leitura}`);
      }
      const lista = await enviarCorrida(
        ambiente.servidor,
        "GET",
        "/api/v1/orders",
        a.token,
      );
      const ativas =
        (lista.corpo as { quantidade: number; produto: { id: number } }[])
          .filter((reserva) => reserva.produto.id === p)
          .reduce((soma, reserva) => soma + reserva.quantidade, 0);
      assertEquals(
        await disponivelCorrida(ambiente, p) + ativas,
        10,
        `rodada ${rodada}`,
      );
    }
  });
});
