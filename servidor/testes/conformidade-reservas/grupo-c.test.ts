import "../auxiliares/vigia-arquivos-reais.ts";
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import {
  comAmbienteConformidade,
  criarReserva,
  definirEstoque,
  estoqueDe,
  exigirErro,
  ID_INEXISTENTE,
  lerLista,
  lerReserva,
  pedir,
} from "./auxiliar-conformidade.ts";

const PADRAO_INSTANTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

Deno.test("C01 — A reserva 2 unidades: 201, Location, OrderResponse completo e prazo de 180 s", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const resultado = await pedir(ambiente, "POST", "/orders", ambiente.a, {
      produtoId: ambiente.p,
      quantidade: 2,
    });
    const reserva = lerReserva(resultado, 201);
    assertEquals(
      resultado.cabecalhos.get("Location"),
      `/api/v1/orders/${reserva.id}`,
    );
    assertEquals(Object.keys(resultado.corpo as object), [
      "id",
      "produto",
      "quantidade",
      "criadaEm",
      "expiraEm",
      "tempoRestanteSegundos",
    ]);
    assertEquals(reserva.produto.id, ambiente.p);
    assertEquals(reserva.quantidade, 2);
    assert(PADRAO_INSTANTE.test(reserva.criadaEm));
    assert(PADRAO_INSTANTE.test(reserva.expiraEm));
    assertEquals(
      Date.parse(reserva.expiraEm) - Date.parse(reserva.criadaEm),
      180_000,
    );
    assertEquals(reserva.tempoRestanteSegundos, 180);
  });
});

Deno.test("C02 — depois de C01, o estoque de P é 8", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    await criarReserva(ambiente, ambiente.a, 2);
    const resultado = await pedir(
      ambiente,
      "GET",
      `/products/${ambiente.p}`,
      ambiente.a,
    );
    assertEquals(resultado.status, 200);
    assertEquals((resultado.corpo as { quantidade: number }).quantidade, 8);
  });
});

Deno.test("C03 — o ADM também reserva: 201", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    await criarReserva(ambiente, ambiente.a, 2);
    const resultado = await pedir(ambiente, "POST", "/orders", ambiente.adm, {
      produtoId: ambiente.p,
      quantidade: 1,
    });
    assertEquals(lerReserva(resultado, 201).quantidade, 1);
    assertEquals(await estoqueDe(ambiente), 7);
  });
});

Deno.test("C04 — com estoque 5, A reserva exatamente 5: 201 e estoque 0", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    await definirEstoque(ambiente, 5);
    lerReserva(
      await pedir(ambiente, "POST", "/orders", ambiente.a, {
        produtoId: ambiente.p,
        quantidade: 5,
      }),
      201,
    );
    assertEquals(await estoqueDe(ambiente), 0);
  });
});

Deno.test("C05 — com estoque 3, A pede 4: 409 e o estoque continua 3", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    await definirEstoque(ambiente, 3);
    exigirErro(
      await pedir(ambiente, "POST", "/orders", ambiente.a, {
        produtoId: ambiente.p,
        quantidade: 4,
      }),
      409,
    );
    assertEquals(await estoqueDe(ambiente), 3);
    assertEquals(
      lerLista(await pedir(ambiente, "GET", "/orders", ambiente.a)),
      [],
    );
  });
});

Deno.test("C06 — com estoque 0, A pede 1: 409", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    await definirEstoque(ambiente, 0);
    exigirErro(
      await pedir(ambiente, "POST", "/orders", ambiente.a, {
        produtoId: ambiente.p,
        quantidade: 1,
      }),
      409,
    );
    assertEquals(await estoqueDe(ambiente), 0);
  });
});

Deno.test("C07 — produtoId que não existe: 404", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    exigirErro(
      await pedir(ambiente, "POST", "/orders", ambiente.a, {
        produtoId: ID_INEXISTENTE,
        quantidade: 1,
      }),
      404,
    );
    assertEquals(await estoqueDe(ambiente), 10);
  });
});

Deno.test('C08 — produtoId 0, -1, 1.5, "7", null ou ausente: 400 em todos', async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const corpos: unknown[] = [
      { produtoId: 0, quantidade: 1 },
      { produtoId: -1, quantidade: 1 },
      { produtoId: 1.5, quantidade: 1 },
      { produtoId: "7", quantidade: 1 },
      { produtoId: null, quantidade: 1 },
      { quantidade: 1 },
    ];
    for (const corpo of corpos) {
      exigirErro(
        await pedir(ambiente, "POST", "/orders", ambiente.a, corpo),
        400,
        JSON.stringify(corpo),
      );
    }
    assertEquals(await estoqueDe(ambiente), 10);
  });
});

Deno.test('C09 — quantidade 0, -1, 1.5, "2", null, 1000001 ou ausente: 400 em todos', async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const valores: unknown[] = [0, -1, 1.5, "2", null, 1000001];
    for (const quantidade of valores) {
      exigirErro(
        await pedir(ambiente, "POST", "/orders", ambiente.a, {
          produtoId: ambiente.p,
          quantidade,
        }),
        400,
        JSON.stringify(quantidade),
      );
    }
    exigirErro(
      await pedir(ambiente, "POST", "/orders", ambiente.a, {
        produtoId: ambiente.p,
      }),
      400,
    );
    assertEquals(await estoqueDe(ambiente), 10);
  });
});

Deno.test("C10 — corpo JSON mal formado: 400", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    exigirErro(
      await pedir(ambiente, "POST", "/orders", ambiente.a, '{"produtoId": 1,'),
      400,
    );
  });
});

Deno.test("C11 — sem Authorization e com token inventado: 401 nos dois", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const corpo = { produtoId: ambiente.p, quantidade: 1 };
    exigirErro(await pedir(ambiente, "POST", "/orders", undefined, corpo), 401);
    exigirErro(
      await pedir(ambiente, "POST", "/orders", "token-inventado", corpo),
      401,
    );
    assertEquals(await estoqueDe(ambiente), 10);
  });
});

Deno.test("C12 — produto inexistente com quantidade 0: 400, porque o corpo vem antes do produto", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    exigirErro(
      await pedir(ambiente, "POST", "/orders", ambiente.a, {
        produtoId: ID_INEXISTENTE,
        quantidade: 0,
      }),
      400,
    );
  });
});

Deno.test("C13 — campo desconhecido é ignorado: 201", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const reserva = lerReserva(
      await pedir(ambiente, "POST", "/orders", ambiente.a, {
        produtoId: ambiente.p,
        quantidade: 1,
        observacao: "teste",
      }),
      201,
    );
    assertEquals(reserva.quantidade, 1);
    assertEquals(await estoqueDe(ambiente), 9);
  });
});

Deno.test("C14 — duas reservas iguais seguidas: dois 201 com ids diferentes", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const primeira = await criarReserva(ambiente, ambiente.a, 1);
    const segunda = await criarReserva(ambiente, ambiente.a, 1);
    assertNotEquals(primeira.id, segunda.id);
    assertEquals(
      lerLista(await pedir(ambiente, "GET", "/orders", ambiente.a)).map((
        reserva,
      ) => reserva.id),
      [primeira.id, segunda.id],
    );
  });
});
