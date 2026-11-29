import "./auxiliares/vigia-arquivos-reais.ts";
import { assertEquals } from "@std/assert";
import {
  verificarRespostaErro,
  verificarRespostaVazia,
} from "./auxiliares/conformidade.ts";
import {
  type AmbienteRotasReservas,
  comAmbienteRotasReservas,
  type Conta,
  criarProdutoPeloAdm,
  enviar,
  INICIO_MS,
  logar,
  MSG_SEM_PERMISSAO,
  MSG_TOKEN_INVALIDO,
  PRODUTOS,
  reservar,
  RESERVAS,
  verificarRespostaListaReservas,
  verificarRespostaReserva,
} from "./auxiliares/ambiente-rotas-reservas.ts";

async function disponivelPeloAdm(
  ambiente: AmbienteRotasReservas,
  produtoId: number,
): Promise<number> {
  const resposta = await enviar(
    ambiente.app,
    "GET",
    `${PRODUTOS}/${produtoId}`,
    {
      token: ambiente.adm.token,
    },
  );
  assertEquals(resposta.status, 200);
  return (await resposta.json()).quantidade;
}

async function idsDasReservas(
  ambiente: AmbienteRotasReservas,
  conta: Conta,
): Promise<number[]> {
  return (await verificarRespostaListaReservas(
    await enviar(ambiente.app, "GET", RESERVAS, { token: conta.token }),
  )).map((reserva) => reserva.id);
}

function linhasDoUsuario(ambiente: AmbienteRotasReservas, id: number): number {
  return (ambiente.conexao
    .prepare("SELECT COUNT(*) AS total FROM reservas WHERE usuario_id = ?;")
    .get(id) as { total: number }).total;
}

async function cenarioDoisProdutos(ambiente: AmbienteRotasReservas) {
  const segundo = await criarProdutoPeloAdm(ambiente, 6, "Pista");
  const a1 = await reservar(ambiente, ambiente.ana, ambiente.produto.id, 3);
  const a2 = await reservar(ambiente, ambiente.ana, segundo.id, 2);
  const b1 = await reservar(ambiente, ambiente.bia, ambiente.produto.id, 1);
  assertEquals(await disponivelPeloAdm(ambiente, ambiente.produto.id), 6);
  assertEquals(await disponivelPeloAdm(ambiente, segundo.id), 4);
  return { segundo, a1, a2, b1 };
}

async function conferirRemocaoDaAna(
  ambiente: AmbienteRotasReservas,
  cenario: Awaited<ReturnType<typeof cenarioDoisProdutos>>,
): Promise<void> {
  assertEquals(linhasDoUsuario(ambiente, ambiente.ana.id), 0);
  assertEquals(await disponivelPeloAdm(ambiente, ambiente.produto.id), 9);
  assertEquals(await disponivelPeloAdm(ambiente, cenario.segundo.id), 6);
  await verificarRespostaErro(
    await enviar(ambiente.app, "GET", RESERVAS, { token: ambiente.ana.token }),
    401,
    MSG_TOKEN_INVALIDO,
  );
  assertEquals(await idsDasReservas(ambiente, ambiente.bia), [cenario.b1.id]);
  for (const reserva of [cenario.a1, cenario.a2]) {
    await verificarRespostaErro(
      await enviar(ambiente.app, "GET", `${RESERVAS}/${reserva.id}`, {
        token: ambiente.adm.token,
      }),
      403,
      MSG_SEM_PERMISSAO,
    );
  }
}

Deno.test("o usuário que remove a própria conta tem todas as reservas canceladas antes do 204", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const cenario = await cenarioDoisProdutos(ambiente);
    await verificarRespostaVazia(
      await enviar(ambiente.app, "DELETE", `/api/v1/users/${ambiente.ana.id}`, {
        token: ambiente.ana.token,
      }),
    );
    await conferirRemocaoDaAna(ambiente, cenario);
  });
});

Deno.test("o ADM que remove um usuário cancela todas as reservas dele antes do 204", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const cenario = await cenarioDoisProdutos(ambiente);
    await verificarRespostaVazia(
      await enviar(ambiente.app, "DELETE", `/api/v1/users/${ambiente.ana.id}`, {
        token: ambiente.adm.token,
      }),
    );
    await conferirRemocaoDaAna(ambiente, cenario);
  });
});

Deno.test("o ADM remove um produto com reservas de duas pessoas: 204 e as reservas somem; as de outros produtos ficam", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const cenario = await cenarioDoisProdutos(ambiente);
    await verificarRespostaVazia(
      await enviar(
        ambiente.app,
        "DELETE",
        `${PRODUTOS}/${ambiente.produto.id}`,
        {
          token: ambiente.adm.token,
        },
      ),
    );
    assertEquals(await idsDasReservas(ambiente, ambiente.ana), [cenario.a2.id]);
    assertEquals(await idsDasReservas(ambiente, ambiente.bia), []);
    for (
      const [conta, reserva] of [
        [ambiente.ana, cenario.a1],
        [ambiente.bia, cenario.b1],
      ] as const
    ) {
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
            token: conta.token,
            corpo,
          }),
          403,
          MSG_SEM_PERMISSAO,
        );
      }
    }
    await verificarRespostaReserva(
      await enviar(ambiente.app, "GET", `${RESERVAS}/${cenario.a2.id}`, {
        token: ambiente.ana.token,
      }),
      200,
    );
    assertEquals(await disponivelPeloAdm(ambiente, cenario.segundo.id), 4);
    assertEquals(
      (ambiente.conexao
        .prepare("SELECT COUNT(*) AS total FROM reservas WHERE produto_id = ?;")
        .get(ambiente.produto.id) as { total: number }).total,
      0,
    );
  });
});

Deno.test("remover produto e usuário sem reservas continua igual a antes", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const livre = await criarProdutoPeloAdm(ambiente, 3, "Livre");
    await verificarRespostaVazia(
      await enviar(ambiente.app, "DELETE", `${PRODUTOS}/${livre.id}`, {
        token: ambiente.adm.token,
      }),
    );
    await verificarRespostaErro(
      await enviar(ambiente.app, "GET", `${PRODUTOS}/${livre.id}`, {
        token: ambiente.adm.token,
      }),
      404,
      "Produto não encontrado.",
    );
    await verificarRespostaVazia(
      await enviar(ambiente.app, "DELETE", `/api/v1/users/${ambiente.bia.id}`, {
        token: ambiente.adm.token,
      }),
    );
    await verificarRespostaErro(
      await enviar(ambiente.app, "GET", `/api/v1/users/${ambiente.bia.id}`, {
        token: ambiente.adm.token,
      }),
      404,
    );
    assertEquals(await disponivelPeloAdm(ambiente, ambiente.produto.id), 10);
  });
});

Deno.test("logout e expiração de token não cancelam reservas (regra 23(d))", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const reserva = await reservar(
      ambiente,
      ambiente.ana,
      ambiente.produto.id,
      4,
    );
    const logout = await enviar(
      ambiente.app,
      "DELETE",
      `/api/v1/sessions/${ambiente.ana.sessaoId}`,
      { token: ambiente.ana.token },
    );
    assertEquals(logout.status, 204);
    assertEquals(await disponivelPeloAdm(ambiente, ambiente.produto.id), 6);
    ambiente.relogio.agoraMs = INICIO_MS + 120_000;
    const novo = await logar(ambiente.app, "ana@exemplo.com", "senha123");
    assertEquals(
      (await verificarRespostaReserva(
        await enviar(ambiente.app, "GET", `${RESERVAS}/${reserva.id}`, {
          token: novo.token,
        }),
        200,
      )).quantidade,
      4,
    );
    assertEquals(await disponivelPeloAdm(ambiente, ambiente.produto.id), 6);
  });
});
