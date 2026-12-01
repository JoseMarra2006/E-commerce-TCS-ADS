import "../auxiliares/vigia-arquivos-reais.ts";
import { assertEquals } from "@std/assert";
import { logar } from "../auxiliares/ambiente-rotas-reservas.ts";
import {
  type AmbienteConformidade,
  cadastrarELogar,
  cadastrarProduto,
  comAmbienteConformidade,
  criarReserva,
  definirEstoque,
  EMAIL_A,
  estoqueDe,
  exigirErro,
  lerLista,
  lerReserva,
  pedir,
  SENHA_USUARIOS,
} from "./auxiliar-conformidade.ts";

async function removerProdutoComReserva(
  ambiente: AmbienteConformidade,
): Promise<{ q: number; reservaId: number }> {
  const q = await cadastrarProduto(ambiente, "Produto Q", 5);
  const reserva = await criarReserva(ambiente, ambiente.a, 2, q);
  const remocao = await pedir(
    ambiente,
    "DELETE",
    `/products/${q}`,
    ambiente.adm,
  );
  assertEquals(remocao.status, 204);
  assertEquals(remocao.texto, "");
  return { q, reservaId: reserva.id };
}

Deno.test("E01 — o ADM remove A com reserva de 3: 204, estoque 10 na primeira leitura e token de A com 401", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    await criarReserva(ambiente, ambiente.a, 3);
    assertEquals(await estoqueDe(ambiente), 7);
    const remocao = await pedir(
      ambiente,
      "DELETE",
      `/users/${ambiente.a.id}`,
      ambiente.adm,
    );
    assertEquals(remocao.status, 204);
    assertEquals(await estoqueDe(ambiente), 10);
    exigirErro(await pedir(ambiente, "GET", "/orders", ambiente.a), 401);
    const novaA = await cadastrarELogar(ambiente, "Usuario A", EMAIL_A);
    assertEquals(lerLista(await pedir(ambiente, "GET", "/orders", novaA)), []);
  });
});

Deno.test("E02 — o ADM remove o produto Q com reserva ativa: 204, a reserva dá 403 e some da lista", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const { reservaId } = await removerProdutoComReserva(ambiente);
    exigirErro(
      await pedir(ambiente, "GET", `/orders/${reservaId}`, ambiente.a),
      403,
    );
    assertEquals(
      lerLista(await pedir(ambiente, "GET", "/orders", ambiente.a)).filter((
        reserva,
      ) => reserva.id === reservaId),
      [],
    );
  });
});

Deno.test("E03 — logout e novo login não cancelam a reserva", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const criada = await criarReserva(ambiente, ambiente.a, 2);
    const logout = await pedir(
      ambiente,
      "DELETE",
      `/sessions/${ambiente.a.sessaoId}`,
      ambiente.a,
    );
    assertEquals(logout.status, 204);
    const novaSessao = await logar(ambiente.app, EMAIL_A, SENHA_USUARIOS);
    ambiente.relogio.agoraMs += 90_000;
    assertEquals(
      lerLista(await pedir(ambiente, "GET", "/orders", novaSessao)).map((
        reserva,
      ) => reserva.id),
      [criada.id],
    );
  });
});

Deno.test("E04 — o ADM define a quantidade de P em 50 com PUT: estoque 50 e a reserva continua ativa com a mesma quantidade", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const criada = await criarReserva(ambiente, ambiente.a, 2);
    const substituicao = await pedir(
      ambiente,
      "PUT",
      `/products/${ambiente.p}`,
      ambiente.adm,
      {
        nome: "Produto P",
        descricao: "Produto de teste",
        quantidade: 50,
      },
    );
    assertEquals(substituicao.status, 200);
    assertEquals(await estoqueDe(ambiente), 50);
    const lida = lerReserva(
      await pedir(ambiente, "GET", `/orders/${criada.id}`, ambiente.a),
      200,
    );
    assertEquals(lida.quantidade, 2);
  });
});

Deno.test("E05 — duas sessões de A veem a mesma lista de reservas", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    await criarReserva(ambiente, ambiente.a, 1);
    await criarReserva(ambiente, ambiente.a, 2);
    const sessao2 = await logar(ambiente.app, EMAIL_A, SENHA_USUARIOS);
    const lista1 = lerLista(
      await pedir(ambiente, "GET", "/orders", ambiente.a),
    );
    const lista2 = lerLista(await pedir(ambiente, "GET", "/orders", sessao2));
    assertEquals(lista1.length, 2);
    assertEquals(lista1, lista2);
  });
});

Deno.test("E06 — reservar o produto Q removido em E02: 404", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const { q } = await removerProdutoComReserva(ambiente);
    exigirErro(
      await pedir(ambiente, "POST", "/orders", ambiente.a, {
        produtoId: q,
        quantidade: 1,
      }),
      404,
    );
  });
});

Deno.test("E07 — produto S: 10, reserva de 2 → 8; o ADM define 50 → 50 com a reserva ativa; cancelar → 52", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const s = await cadastrarProduto(ambiente, "Produto S", 10);
    const reserva = await criarReserva(ambiente, ambiente.a, 2, s);
    assertEquals(await estoqueDe(ambiente, s), 8);
    await definirEstoque(ambiente, 50, s);
    assertEquals(await estoqueDe(ambiente, s), 50);
    lerReserva(
      await pedir(ambiente, "GET", `/orders/${reserva.id}`, ambiente.a),
      200,
    );
    const cancelamento = await pedir(
      ambiente,
      "DELETE",
      `/orders/${reserva.id}`,
      ambiente.a,
    );
    assertEquals(cancelamento.status, 204);
    assertEquals(await estoqueDe(ambiente, s), 52);
  });
});
