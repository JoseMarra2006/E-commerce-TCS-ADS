import "../auxiliares/vigia-arquivos-reais.ts";
import { assert, assertEquals } from "@std/assert";
import {
  EMAIL_ADM_PADRAO,
  SENHA_ADM_PADRAO,
} from "../../src/modulos/usuarios/adm-padrao.ts";
import {
  cadastrarProduto,
  comAmbienteConformidade,
  criarReserva,
  exigirErro,
  pedir,
} from "./auxiliar-conformidade.ts";

Deno.test("G01 — login do ADM, GET /users, CRUD de produto sem 409 e DELETE /sessions inexistente com 403", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const login = await pedir(ambiente, "POST", "/sessions", undefined, {
      email: EMAIL_ADM_PADRAO,
      senha: SENHA_ADM_PADRAO,
    });
    assertEquals(login.status, 201);
    assertEquals(
      login.cabecalhos.get("Location"),
      `/api/v1/sessions/${(login.corpo as { id: string }).id}`,
    );

    assertEquals(
      (await pedir(ambiente, "GET", "/users", ambiente.adm)).status,
      200,
    );
    exigirErro(await pedir(ambiente, "GET", "/users", ambiente.a), 403);

    const criado = await pedir(ambiente, "POST", "/products", ambiente.adm, {
      nome: "Produto G",
      descricao: "Regressão",
      quantidade: 4,
    });
    assertEquals(criado.status, 201);
    const id = (criado.corpo as { id: number }).id;
    assertEquals(criado.cabecalhos.get("Location"), `/api/v1/products/${id}`);
    const passos: [string, unknown, number][] = [
      ["GET", undefined, 200],
      [
        "PUT",
        { nome: "Produto G", descricao: "Regressão", quantidade: 4 },
        200,
      ],
      ["PATCH", { quantidade: 6 }, 200],
      ["DELETE", undefined, 204],
    ];
    for (const [metodo, corpo, esperado] of passos) {
      const resultado = await pedir(
        ambiente,
        metodo,
        `/products/${id}`,
        ambiente.adm,
        corpo,
      );
      assertEquals(resultado.status, esperado, metodo);
      assert(resultado.status !== 409);
    }

    exigirErro(
      await pedir(ambiente, "DELETE", "/sessions/nao-existe", ambiente.a),
      403,
    );
    exigirErro(
      await pedir(ambiente, "DELETE", "/sessions/nao-existe", ambiente.adm),
      403,
    );
  });
});

Deno.test("G02 — GET /products: array por id crescente, cada produto só com id, nome, descricao e quantidade", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    await cadastrarProduto(ambiente, "Produto Q", 3);
    await cadastrarProduto(ambiente, "Produto S", 7);
    await criarReserva(ambiente, ambiente.a, 2);
    const resultado = await pedir(ambiente, "GET", "/products", ambiente.a);
    assertEquals(resultado.status, 200);
    assert(Array.isArray(resultado.corpo));
    const produtos = resultado.corpo as Record<string, unknown>[];
    assertEquals(produtos.length, 3);
    for (const produto of produtos) {
      assertEquals(Object.keys(produto), [
        "id",
        "nome",
        "descricao",
        "quantidade",
      ]);
    }
    const ids = produtos.map((produto) => produto.id as number);
    assertEquals(ids, [...ids].sort((x, y) => x - y));
    assertEquals(produtos[0].quantidade, 8);
  });
});
