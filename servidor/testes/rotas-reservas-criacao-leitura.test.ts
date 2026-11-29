import "./auxiliares/vigia-arquivos-reais.ts";
import { assert, assertEquals } from "@std/assert";
import { buscarUsuarioPorId } from "../src/modulos/usuarios/repositorio-usuarios.ts";
import { cadastrarReserva } from "../src/modulos/reservas/servico-reservas.ts";
import { exigeAtualizacaoDeLogados } from "../src/pool/sinal-logados.ts";
import { verificarRespostaErro } from "./auxiliares/conformidade.ts";
import {
  comAmbienteRotasReservas,
  criarProdutoPeloAdm,
  enviar,
  IDS_INVALIDOS,
  INICIO_MS,
  lerDisponivel,
  logar,
  MSG_ESTOQUE,
  MSG_ID_RESERVA,
  MSG_PRODUTO_NAO_ENCONTRADO,
  MSG_SEM_PERMISSAO,
  MSG_TOKEN_AUSENTE,
  MSG_TOKEN_INVALIDO,
  PRODUTOS,
  reservar,
  RESERVAS,
  verificarRespostaListaReservas,
  verificarRespostaReserva,
} from "./auxiliares/ambiente-rotas-reservas.ts";

Deno.test("POST /orders cria a reserva com 201, Location exato e desconta o estoque na hora", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const resposta = await enviar(ambiente.app, "POST", RESERVAS, {
      token: ambiente.ana.token,
      corpo: { produtoId: ambiente.produto.id, quantidade: 2 },
    });
    const location = resposta.headers.get("Location");
    const reserva = await verificarRespostaReserva(resposta, 201);
    assertEquals(location, `/api/v1/orders/${reserva.id}`);
    assertEquals(reserva.produto, {
      id: ambiente.produto.id,
      nome: "Camarote Sexta",
      descricao: "Camarote com 4 lugares",
    });
    assertEquals(reserva.quantidade, 2);
    assertEquals(reserva.criadaEm, "2026-11-25T18:30:00Z");
    assertEquals(reserva.expiraEm, "2026-11-25T18:33:00Z");
    assertEquals(reserva.tempoRestanteSegundos, 180);
    assertEquals(await lerDisponivel(ambiente, ambiente.produto.id), 8);
  });
});

Deno.test("POST /orders: 401 vem antes do 400 do corpo e não reserva nada", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    await verificarRespostaErro(
      await enviar(ambiente.app, "POST", RESERVAS, { corpo: "{" }),
      401,
      MSG_TOKEN_AUSENTE,
    );
    await verificarRespostaErro(
      await enviar(ambiente.app, "POST", RESERVAS, {
        token: "invalido",
        corpo: { produtoId: ambiente.produto.id, quantidade: 1 },
      }),
      401,
      MSG_TOKEN_INVALIDO,
    );
    assertEquals(await lerDisponivel(ambiente, ambiente.produto.id), 10);
  });
});

Deno.test("POST /orders: corpo inválido dá 400, inclusive com produto inexistente (400 antes do 404)", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const id = ambiente.produto.id;
    const casos: [unknown, string][] = [
      ["", "O corpo da requisição é obrigatório."],
      ["{", "O corpo da requisição não é um JSON válido."],
      ["[]", "O corpo da requisição deve ser um objeto JSON."],
      [{ quantidade: 1 }, "O campo produtoId é obrigatório."],
      [
        { produtoId: null, quantidade: 1 },
        "O campo produtoId não pode ser nulo.",
      ],
      [
        { produtoId: String(id), quantidade: 1 },
        "O campo produtoId deve ser um número inteiro.",
      ],
      [
        { produtoId: 0, quantidade: 1 },
        "O campo produtoId deve ser um número inteiro maior ou igual a 1.",
      ],
      [{ produtoId: id }, "O campo quantidade é obrigatório."],
      [
        { produtoId: id, quantidade: 0 },
        "O campo quantidade deve estar entre 1 e 1.000.000.",
      ],
      [
        { produtoId: id, quantidade: 1000001 },
        "O campo quantidade deve estar entre 1 e 1.000.000.",
      ],
      [
        { produtoId: id, quantidade: 1.5 },
        "O campo quantidade deve ser um número inteiro.",
      ],
      [
        { produtoId: id, quantidade: "2" },
        "O campo quantidade deve ser um número inteiro.",
      ],
      [
        { produtoId: 999999, quantidade: 0 },
        "O campo quantidade deve estar entre 1 e 1.000.000.",
      ],
    ];
    for (const [corpo, mensagem] of casos) {
      await verificarRespostaErro(
        await enviar(ambiente.app, "POST", RESERVAS, {
          token: ambiente.ana.token,
          corpo,
        }),
        400,
        mensagem,
      );
    }
    assertEquals(await lerDisponivel(ambiente, id), 10);
    assertEquals(
      await verificarRespostaListaReservas(
        await enviar(ambiente.app, "GET", RESERVAS, {
          token: ambiente.ana.token,
        }),
      ),
      [],
    );
  });
});

Deno.test("POST /orders: produto inexistente dá 404 e estoque insuficiente (inclusive 0) dá 409, sem reservar", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    await verificarRespostaErro(
      await enviar(ambiente.app, "POST", RESERVAS, {
        token: ambiente.ana.token,
        corpo: { produtoId: 999999, quantidade: 1 },
      }),
      404,
      MSG_PRODUTO_NAO_ENCONTRADO,
    );
    await verificarRespostaErro(
      await enviar(ambiente.app, "POST", RESERVAS, {
        token: ambiente.ana.token,
        corpo: { produtoId: ambiente.produto.id, quantidade: 11 },
      }),
      409,
      MSG_ESTOQUE,
    );
    const zerado = await criarProdutoPeloAdm(ambiente, 0, "Esgotado");
    await verificarRespostaErro(
      await enviar(ambiente.app, "POST", RESERVAS, {
        token: ambiente.ana.token,
        corpo: { produtoId: zerado.id, quantidade: 1 },
      }),
      409,
      MSG_ESTOQUE,
    );
    assertEquals(await lerDisponivel(ambiente, ambiente.produto.id), 10);
    assertEquals(
      ambiente.conexao.prepare("SELECT COUNT(*) AS total FROM reservas;").get(),
      { total: 0 },
    );
  });
});

Deno.test("POST /orders aceita exatamente o disponível; o próximo recebe 409", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    await reservar(ambiente, ambiente.ana, ambiente.produto.id, 6);
    await reservar(ambiente, ambiente.bia, ambiente.produto.id, 4);
    assertEquals(await lerDisponivel(ambiente, ambiente.produto.id), 0);
    await verificarRespostaErro(
      await enviar(ambiente.app, "POST", RESERVAS, {
        token: ambiente.adm.token,
        corpo: { produtoId: ambiente.produto.id, quantidade: 1 },
      }),
      409,
      MSG_ESTOQUE,
    );
  });
});

Deno.test("POST /orders ignora campos desconhecidos (usuarioId, id, admin) e aceita 1.0 como inteiro", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const reserva = await verificarRespostaReserva(
      await enviar(ambiente.app, "POST", RESERVAS, {
        token: ambiente.ana.token,
        corpo:
          `{"produtoId": ${ambiente.produto.id}.0, "quantidade": 2.0, "usuarioId": ${ambiente.bia.id}, "id": 77, "admin": true}`,
      }),
      201,
    );
    assertEquals(reserva.quantidade, 2);
    assert(reserva.id !== 77);
    await verificarRespostaReserva(
      await enviar(ambiente.app, "GET", `${RESERVAS}/${reserva.id}`, {
        token: ambiente.ana.token,
      }),
      200,
    );
    await verificarRespostaErro(
      await enviar(ambiente.app, "GET", `${RESERVAS}/${reserva.id}`, {
        token: ambiente.bia.token,
      }),
      403,
      MSG_SEM_PERMISSAO,
    );
  });
});

Deno.test("qualquer usuário logado reserva, inclusive o ADM", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const daAdm = await reservar(
      ambiente,
      ambiente.adm,
      ambiente.produto.id,
      1,
    );
    assertEquals(daAdm.quantidade, 1);
    assertEquals(await lerDisponivel(ambiente, ambiente.produto.id), 9);
  });
});

Deno.test("GET /orders: 401 sem token; [] sem reservas; só as ativas do dono em ordem de id; ADM só vê as próprias", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    await verificarRespostaErro(
      await enviar(ambiente.app, "GET", RESERVAS),
      401,
      MSG_TOKEN_AUSENTE,
    );
    assertEquals(
      await verificarRespostaListaReservas(
        await enviar(ambiente.app, "GET", RESERVAS, {
          token: ambiente.ana.token,
        }),
      ),
      [],
    );
    const outro = await criarProdutoPeloAdm(ambiente, 5, "Pista");
    const a1 = await reservar(ambiente, ambiente.ana, ambiente.produto.id, 1);
    await reservar(ambiente, ambiente.bia, ambiente.produto.id, 1);
    const a2 = await reservar(ambiente, ambiente.ana, outro.id, 2);
    ambiente.relogio.agoraMs = INICIO_MS + 60_000;
    const a3 = await reservar(ambiente, ambiente.ana, ambiente.produto.id, 1);
    await reservar(ambiente, ambiente.adm, outro.id, 1);

    const daAna = await verificarRespostaListaReservas(
      await enviar(ambiente.app, "GET", RESERVAS, {
        token: ambiente.ana.token,
      }),
    );
    assertEquals(daAna.map((reserva) => reserva.id), [a1.id, a2.id, a3.id]);
    assertEquals(daAna.map((reserva) => reserva.tempoRestanteSegundos), [
      120,
      120,
      180,
    ]);

    const doAdm = await verificarRespostaListaReservas(
      await enviar(ambiente.app, "GET", RESERVAS, {
        token: ambiente.adm.token,
      }),
    );
    assertEquals(doAdm.length, 1);
    assertEquals(doAdm[0].produto.id, outro.id);

    ambiente.relogio.agoraMs = INICIO_MS + 180_000;
    const depois = await verificarRespostaListaReservas(
      await enviar(ambiente.app, "GET", RESERVAS, {
        token: ambiente.ana.token,
      }),
    );
    assertEquals(depois.map((reserva) => reserva.id), [a3.id]);
  });
});

Deno.test("GET /orders/{id}: 401 antes do 400 do id; id inválido dá 400 com a mensagem das reservas", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    await verificarRespostaErro(
      await enviar(ambiente.app, "GET", `${RESERVAS}/abc`),
      401,
      MSG_TOKEN_AUSENTE,
    );
    for (const id of IDS_INVALIDOS) {
      await verificarRespostaErro(
        await enviar(ambiente.app, "GET", `${RESERVAS}/${id}`, {
          token: ambiente.ana.token,
        }),
        400,
        MSG_ID_RESERVA,
      );
      const produto = await enviar(ambiente.app, "GET", `${PRODUTOS}/${id}`, {
        token: ambiente.ana.token,
      });
      assertEquals(produto.status, 400, `produto ${id}`);
      await produto.body?.cancel();
    }
  });
});

Deno.test("GET /orders/{id}: 403 para outro usuário, ADM, inexistente, expirada e cancelada; nunca 404", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const reserva = await reservar(
      ambiente,
      ambiente.ana,
      ambiente.produto.id,
      2,
    );
    const cancelada = await reservar(
      ambiente,
      ambiente.ana,
      ambiente.produto.id,
      1,
    );
    const apagar = await enviar(
      ambiente.app,
      "DELETE",
      `${RESERVAS}/${cancelada.id}`,
      {
        token: ambiente.ana.token,
      },
    );
    assertEquals(apagar.status, 204);
    const casos: [string, number][] = [
      [ambiente.bia.token, reserva.id],
      [ambiente.adm.token, reserva.id],
      [ambiente.ana.token, 999999],
      [ambiente.adm.token, 999999],
      [ambiente.ana.token, cancelada.id],
    ];
    for (const [token, id] of casos) {
      await verificarRespostaErro(
        await enviar(ambiente.app, "GET", `${RESERVAS}/${id}`, { token }),
        403,
        MSG_SEM_PERMISSAO,
      );
    }
    ambiente.relogio.agoraMs = INICIO_MS + 179_000;
    assertEquals(
      (await verificarRespostaReserva(
        await enviar(ambiente.app, "GET", `${RESERVAS}/${reserva.id}`, {
          token: ambiente.ana.token,
        }),
        200,
      )).tempoRestanteSegundos,
      1,
    );
    ambiente.relogio.agoraMs = INICIO_MS + 180_000;
    await verificarRespostaErro(
      await enviar(ambiente.app, "GET", `${RESERVAS}/${reserva.id}`, {
        token: ambiente.ana.token,
      }),
      403,
      MSG_SEM_PERMISSAO,
    );
  });
});

Deno.test("GET /orders/{id} não altera nada: duas leituras iguais, com tempo restante menor depois", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const criada = await reservar(
      ambiente,
      ambiente.ana,
      ambiente.produto.id,
      3,
    );
    const ler = async () =>
      verificarRespostaReserva(
        await enviar(ambiente.app, "GET", `${RESERVAS}/${criada.id}`, {
          token: ambiente.ana.token,
        }),
        200,
      );
    const primeira = await ler();
    const segunda = await ler();
    assertEquals(primeira, segunda);
    assertEquals(primeira, criada);
    ambiente.relogio.agoraMs = INICIO_MS + 30_000;
    const depois = await ler();
    assertEquals(depois.tempoRestanteSegundos, 150);
    assertEquals({ ...depois, tempoRestanteSegundos: 180 }, criada);
    assertEquals(await lerDisponivel(ambiente, ambiente.produto.id), 7);
  });
});

Deno.test("logout e novo login mantêm as reservas; duas sessões do mesmo usuário enxergam a mesma reserva", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const reserva = await reservar(
      ambiente,
      ambiente.ana,
      ambiente.produto.id,
      2,
    );
    const segundaSessao = await logar(
      ambiente.app,
      "ana@exemplo.com",
      "senha123",
    );
    await verificarRespostaReserva(
      await enviar(ambiente.app, "GET", `${RESERVAS}/${reserva.id}`, {
        token: segundaSessao.token,
      }),
      200,
    );
    const logout = await enviar(
      ambiente.app,
      "DELETE",
      `/api/v1/sessions/${ambiente.ana.sessaoId}`,
      { token: ambiente.ana.token },
    );
    assertEquals(logout.status, 204);
    await verificarRespostaErro(
      await enviar(ambiente.app, "GET", RESERVAS, {
        token: ambiente.ana.token,
      }),
      401,
      MSG_TOKEN_INVALIDO,
    );
    const novoLogin = await logar(ambiente.app, "ana@exemplo.com", "senha123");
    const lista = await verificarRespostaListaReservas(
      await enviar(ambiente.app, "GET", RESERVAS, { token: novoLogin.token }),
    );
    assertEquals(lista.map((item) => item.id), [reserva.id]);
    assertEquals(
      await lerDisponivel(
        { app: ambiente.app, ana: novoLogin },
        ambiente.produto.id,
      ),
      8,
    );
  });
});

Deno.test("a reserva mostra o nome atual do produto e fica inacessível (403) quando o produto é removido", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const reserva = await reservar(
      ambiente,
      ambiente.ana,
      ambiente.produto.id,
      2,
    );
    const renomear = await enviar(
      ambiente.app,
      "PATCH",
      `${PRODUTOS}/${ambiente.produto.id}`,
      {
        token: ambiente.adm.token,
        corpo: { nome: "Camarote Sábado", descricao: "Atualizado" },
      },
    );
    assertEquals(renomear.status, 200);
    await renomear.body?.cancel();
    const lida = await verificarRespostaReserva(
      await enviar(ambiente.app, "GET", `${RESERVAS}/${reserva.id}`, {
        token: ambiente.ana.token,
      }),
      200,
    );
    assertEquals(lida.produto.nome, "Camarote Sábado");
    assertEquals(lida.produto.descricao, "Atualizado");

    const remover = await enviar(
      ambiente.app,
      "DELETE",
      `${PRODUTOS}/${ambiente.produto.id}`,
      {
        token: ambiente.adm.token,
      },
    );
    assertEquals(remover.status, 204);
    await verificarRespostaErro(
      await enviar(ambiente.app, "GET", `${RESERVAS}/${reserva.id}`, {
        token: ambiente.ana.token,
      }),
      403,
      MSG_SEM_PERMISSAO,
    );
    assertEquals(
      ambiente.conexao.prepare("SELECT COUNT(*) AS total FROM reservas;").get(),
      { total: 0 },
    );
  });
});

Deno.test("cada requisição de /orders lê o relógio uma única vez", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const medir = async (metodo: string, caminho: string, corpo?: unknown) => {
      const antes = ambiente.relogio.chamadas;
      const resposta = await enviar(ambiente.app, metodo, caminho, {
        token: ambiente.ana.token,
        corpo,
      });
      await resposta.body?.cancel();
      return ambiente.relogio.chamadas - antes;
    };
    const criada = await reservar(
      ambiente,
      ambiente.ana,
      ambiente.produto.id,
      1,
    );
    assertEquals(await medir("GET", RESERVAS), 1);
    assertEquals(
      await medir("POST", RESERVAS, {
        produtoId: ambiente.produto.id,
        quantidade: 1,
      }),
      1,
    );
    assertEquals(await medir("GET", `${RESERVAS}/${criada.id}`), 1);
    assertEquals(
      await medir("PUT", `${RESERVAS}/${criada.id}`, { quantidade: 2 }),
      1,
    );
    assertEquals(
      await medir("PATCH", `${RESERVAS}/${criada.id}`, { quantidade: 3 }),
      1,
    );
    assertEquals(await medir("DELETE", `${RESERVAS}/${criada.id}`), 1);
    assertEquals(await medir("GET", `${PRODUTOS}/${ambiente.produto.id}`), 1);
  });
});

Deno.test("se o usuário sumir durante a criação, o serviço devolve usuario_removido (a rota responde 401)", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const resultado = cadastrarReserva(
      ambiente.conexao,
      { usuarioId: 999999, produtoId: ambiente.produto.id, quantidade: 1 },
      INICIO_MS,
    );
    assertEquals(resultado, { tipo: "usuario_removido" });
    assertEquals(buscarUsuarioPorId(ambiente.conexao, 999999), null);
    assertEquals(await lerDisponivel(ambiente, ambiente.produto.id), 10);
  });
});

Deno.test("reservas não disparam o sinal de sessões alteradas", () => {
  for (
    const [metodo, endereco, status] of [
      ["GET", "/api/v1/orders", 200],
      ["POST", "/api/v1/orders", 201],
      ["GET", "/api/v1/orders/1", 200],
      ["PUT", "/api/v1/orders/1", 200],
      ["PATCH", "/api/v1/orders/1/", 200],
      ["DELETE", "/api/v1/orders/1", 204],
    ] as const
  ) {
    assertEquals(exigeAtualizacaoDeLogados(metodo, endereco, status), false);
  }
});
