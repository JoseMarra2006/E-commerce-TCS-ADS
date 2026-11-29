import "./auxiliares/vigia-arquivos-reais.ts";
import { assert, assertEquals } from "@std/assert";
import { abrirConexao, fecharConexao } from "../src/banco/conexao.ts";
import { executarMigracoes } from "../src/banco/migracoes.ts";
import type { InstantaneoLogados } from "../src/logados/monitor-usuarios-logados.ts";
import {
  AgendadorLimpezaReservas,
  type OpcoesAgendadorLimpeza,
} from "../src/modulos/reservas/limpeza-reservas.ts";
import {
  EMAIL_ADM_PADRAO,
  SENHA_ADM_PADRAO,
} from "../src/modulos/usuarios/adm-padrao.ts";
import {
  type AmbienteLogados,
  API,
  cadastrar,
  comAmbienteLogados,
  conferirSemFalhas,
  esperarIgualAoBanco,
  eventosLogados,
  logar,
  sair,
} from "./auxiliares/ambiente-logados.ts";

type Esperado = [number, "administrador" | "comum", number][];

function resumir(instantaneo: InstantaneoLogados): Esperado {
  return instantaneo.usuarios.map((usuario) => [
    usuario.id,
    usuario.tipo,
    usuario.sessoes,
  ]);
}

async function conferirPasso(
  ambiente: AmbienteLogados,
  cliente: Awaited<ReturnType<AmbienteLogados["conectar"]>>,
  esperado: Esperado,
  descricao: string,
): Promise<void> {
  const ultimo = await esperarIgualAoBanco(
    ambiente.caminhoBanco,
    cliente,
    descricao,
  );
  assertEquals(resumir(ultimo), esperado, descricao);
}

async function json(
  resposta: Response,
): Promise<{ status: number; corpo: unknown }> {
  const texto = await resposta.text();
  return {
    status: resposta.status,
    corpo: texto.length > 0 ? JSON.parse(texto) : null,
  };
}

async function criarProduto(
  ambiente: AmbienteLogados,
  token: string,
  quantidade: number,
): Promise<number> {
  const resposta = await json(
    await ambiente.api("POST", `${API}/products`, {
      token,
      corpo: { nome: "Camarote", descricao: "", quantidade },
    }),
  );
  assertEquals(resposta.status, 201);
  return (resposta.corpo as { id: number }).id;
}

async function reservar(
  ambiente: AmbienteLogados,
  token: string,
  produtoId: number,
  quantidade: number,
): Promise<number> {
  const resposta = await json(
    await ambiente.api("POST", `${API}/orders`, {
      token,
      corpo: { produtoId, quantidade },
    }),
  );
  assertEquals(resposta.status, 201);
  return (resposta.corpo as { id: number }).id;
}

async function disponivel(
  ambiente: AmbienteLogados,
  token: string,
  id: number,
): Promise<number> {
  const resposta = await json(
    await ambiente.api("GET", `${API}/products/${id}`, { token }),
  );
  return (resposta.corpo as { quantidade: number }).quantidade;
}

function esperarMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

Deno.test("A1 e A3: a lista de logados do SSE acompanha cada passo com reservas no meio, e remover o usuário com reservas o tira da lista e cancela as reservas", async () => {
  await comAmbienteLogados(async (ambiente) => {
    const idAna = await cadastrar(ambiente, "Ana Souza", "ana@exemplo.com");
    const idBia = await cadastrar(ambiente, "Bia Lima", "bia@exemplo.com");
    const idCaio = await cadastrar(ambiente, "Caio Reis", "caio@exemplo.com");
    const cliente = await ambiente.conectar();
    await conferirPasso(ambiente, cliente, [], "início");

    const adm = await logar(ambiente, EMAIL_ADM_PADRAO, SENHA_ADM_PADRAO);
    const idAdm = adm.usuario.id;
    await conferirPasso(
      ambiente,
      cliente,
      [[idAdm, "administrador", 1]],
      "login do ADM",
    );
    const produto = await criarProduto(ambiente, adm.token, 10);

    const ana1 = await logar(ambiente, "ana@exemplo.com");
    const ana2 = await logar(ambiente, "ana@exemplo.com");
    const bia = await logar(ambiente, "bia@exemplo.com");
    await conferirPasso(ambiente, cliente, [
      [idAdm, "administrador", 1],
      [idAna, "comum", 2],
      [idBia, "comum", 1],
    ], "Ana com duas sessões e Bia");

    const reservaAna = await reservar(ambiente, ana1.token, produto, 2);
    const reservaBia = await reservar(ambiente, bia.token, produto, 3);
    const patch = await json(
      await ambiente.api("PATCH", `${API}/orders/${reservaAna}`, {
        token: ana2.token,
        corpo: { quantidade: 4 },
      }),
    );
    assertEquals(patch.status, 200);
    const cancelamento = await json(
      await ambiente.api("DELETE", `${API}/orders/${reservaBia}`, {
        token: bia.token,
      }),
    );
    assertEquals(cancelamento.status, 204);
    const daBia = await reservar(ambiente, bia.token, produto, 1);
    await conferirPasso(ambiente, cliente, [
      [idAdm, "administrador", 1],
      [idAna, "comum", 2],
      [idBia, "comum", 1],
    ], "reservas não mudam a lista");

    await sair(ambiente, ana1);
    await conferirPasso(ambiente, cliente, [
      [idAdm, "administrador", 1],
      [idAna, "comum", 1],
      [idBia, "comum", 1],
    ], "logout de uma sessão da Ana");

    assertEquals(await disponivel(ambiente, adm.token, produto), 5);
    const remocao = await json(
      await ambiente.api("DELETE", `${API}/users/${idBia}`, {
        token: adm.token,
      }),
    );
    assertEquals(remocao.status, 204);
    assertEquals(await disponivel(ambiente, adm.token, produto), 6);
    const reservaApagada = await json(
      await ambiente.api("GET", `${API}/orders/${daBia}`, { token: adm.token }),
    );
    assertEquals(reservaApagada.status, 403);
    await conferirPasso(ambiente, cliente, [
      [idAdm, "administrador", 1],
      [idAna, "comum", 1],
    ], "Bia removida com reservas ativas");

    await logar(ambiente, "caio@exemplo.com");
    await conferirPasso(ambiente, cliente, [
      [idAdm, "administrador", 1],
      [idAna, "comum", 1],
      [idCaio, "comum", 1],
    ], "login do Caio");

    const lista = await json(
      await ambiente.api("GET", `${API}/orders`, { token: ana2.token }),
    );
    assertEquals((lista.corpo as { id: number }[]).map((item) => item.id), [
      reservaAna,
    ]);
    conferirSemFalhas(ambiente.registros);
  });
});

Deno.test("A2: criar, atualizar, cancelar, expirar e limpar reservas não gera evento de logados", async () => {
  const criados: AgendadorLimpezaReservas[] = [];
  await comAmbienteLogados(async (ambiente) => {
    await cadastrar(ambiente, "Ana Souza", "ana@exemplo.com");
    const adm = await logar(ambiente, EMAIL_ADM_PADRAO, SENHA_ADM_PADRAO);
    const ana = await logar(ambiente, "ana@exemplo.com");
    const produto = await criarProduto(ambiente, adm.token, 50);
    const cliente = await ambiente.conectar();
    await esperarIgualAoBanco(ambiente.caminhoBanco, cliente, "estado inicial");
    await esperarMs(700);
    const antes = eventosLogados(cliente).length;

    const ids: number[] = [];
    for (let indice = 0; indice < 6; indice++) {
      ids.push(await reservar(ambiente, ana.token, produto, 1));
    }
    await Promise.all(
      ids.slice(0, 3).map(async (id) => {
        const resposta = await ambiente.api("PUT", `${API}/orders/${id}`, {
          token: ana.token,
          corpo: { quantidade: 2 },
        });
        await resposta.body?.cancel();
      }),
    );
    await Promise.all(
      ids.slice(3).map(async (id) => {
        const resposta = await ambiente.api("DELETE", `${API}/orders/${id}`, {
          token: ana.token,
        });
        await resposta.body?.cancel();
      }),
    );

    const conexao = abrirConexao(ambiente.caminhoBanco);
    try {
      const agoraS = Math.floor(Date.now() / 1000);
      conexao
        .prepare(
          "UPDATE reservas SET criada_em = ?, expira_em = ? WHERE id = ?;",
        )
        .run(agoraS - 400, agoraS - 220, ids[0]);
    } finally {
      fecharConexao(conexao);
    }
    const limpeza = criados[criados.length - 1];
    await limpeza.aguardarCiclo();
    await esperarMs(120);
    await limpeza.aguardarCiclo();
    await esperarMs(700);

    assertEquals(eventosLogados(cliente).length, antes);
    assert(
      ambiente.registros.some((registro) =>
        registro.tipo === "sistema" &&
        registro.mensagem ===
          "Limpeza de reservas expiradas: 1 reserva removida."
      ),
    );
    conferirSemFalhas(ambiente.registros);
  }, {
    opcoesControlador: {
      criarAgendadorLimpeza: (opcoes: OpcoesAgendadorLimpeza) => {
        const agendador = new AgendadorLimpezaReservas({
          ...opcoes,
          intervaloMs: 50,
        });
        criados.push(agendador);
        return agendador;
      },
    },
  });
});

Deno.test("A4: com 100 operações de reserva simultâneas e logins e logouts em laço, a lista final bate com o banco e nada dá 500", async () => {
  await comAmbienteLogados(async (ambiente) => {
    const emails = ["ana@exemplo.com", "bia@exemplo.com", "caio@exemplo.com"];
    for (const [indice, email] of emails.entries()) {
      await cadastrar(ambiente, `Pessoa ${indice}`, email);
    }
    const adm = await logar(ambiente, EMAIL_ADM_PADRAO, SENHA_ADM_PADRAO);
    const fixo = await logar(ambiente, "ana@exemplo.com");
    const produto = await criarProduto(ambiente, adm.token, 60);
    const cliente = await ambiente.conectar();

    const reservas = Promise.all(
      Array.from({ length: 100 }, async (_, indice) => {
        const resposta = await ambiente.api("POST", `${API}/orders`, {
          token: indice % 2 === 0 ? fixo.token : adm.token,
          corpo: { produtoId: produto, quantidade: 1 },
        });
        await resposta.body?.cancel();
        return resposta.status;
      }),
    );
    const lacos = Promise.all(emails.map(async (email) => {
      for (let volta = 0; volta < 2; volta++) {
        const sessao = await logar(ambiente, email);
        await sair(ambiente, sessao);
      }
      await logar(ambiente, email);
    }));
    const [status] = await Promise.all([reservas, lacos]);

    assertEquals(status.filter((codigo) => codigo === 201).length, 60);
    assertEquals(status.filter((codigo) => codigo === 409).length, 40);
    const ultimo = await esperarIgualAoBanco(
      ambiente.caminhoBanco,
      cliente,
      "fim da carga",
      2000,
    );
    assertEquals(ultimo.usuarios.map((usuario) => usuario.sessoes), [
      1,
      2,
      1,
      1,
    ]);
    conferirSemFalhas(ambiente.registros);
  });
});

Deno.test("C1 e C2: /orders aparece no log como as demais, sem senha, token completo nem Authorization, e caminhos hostis ficam como texto", async () => {
  await comAmbienteLogados(async (ambiente) => {
    const senha = "SenhaReconhecivel123";
    const resposta = await ambiente.api("POST", `${API}/users`, {
      corpo: { nome: "Ana Souza", email: "ana@exemplo.com", senha },
    });
    assertEquals(resposta.status, 201);
    await resposta.body?.cancel();
    const adm = await logar(ambiente, EMAIL_ADM_PADRAO, SENHA_ADM_PADRAO);
    const ana = await logar(ambiente, "ana@exemplo.com", senha);
    const produto = await criarProduto(ambiente, adm.token, 5);
    const reserva = await reservar(ambiente, ana.token, produto, 2);
    for (
      const [metodo, caminho, corpo] of [
        ["GET", `${API}/orders`, undefined],
        ["GET", `${API}/orders/${reserva}`, undefined],
        ["PATCH", `${API}/orders/${reserva}`, { quantidade: 3 }],
        ["DELETE", `${API}/orders/${reserva}`, undefined],
        ["GET", `${API}/orders/<img src=x onerror=alert(1)>`, undefined],
      ] as const
    ) {
      const resposta = await ambiente.api(metodo, caminho, {
        token: ana.token,
        corpo,
      });
      await resposta.body?.cancel();
    }

    const requisicoes = ambiente.registros.flatMap((registro) =>
      registro.tipo === "requisicao" &&
        registro.caminho.startsWith(`${API}/orders`)
        ? [[registro.metodo, registro.caminho, registro.status]]
        : []
    );
    assertEquals(requisicoes, [
      ["POST", `${API}/orders`, 201],
      ["GET", `${API}/orders`, 200],
      ["GET", `${API}/orders/${reserva}`, 200],
      ["PATCH", `${API}/orders/${reserva}`, 200],
      ["DELETE", `${API}/orders/${reserva}`, 204],
      ["GET", `${API}/orders/%3Cimg%20src=x%20onerror=alert(1)%3E`, 400],
    ]);
    const registroPost = ambiente.registros.find((registro) =>
      registro.tipo === "requisicao" && registro.metodo === "POST" &&
      registro.caminho === `${API}/orders`
    );
    assert(registroPost?.tipo === "requisicao");
    assertEquals(JSON.parse(registroPost.corpoRecebido ?? "null"), {
      produtoId: produto,
      quantidade: 2,
    });
    assert(registroPost.thread !== null && registroPost.duracaoMs >= 0);

    const cliente = await ambiente.conectar();
    const pagina = await (await fetch(`${ambiente.origemPainel}/`)).text();
    const tudo = [JSON.stringify(ambiente.registros), cliente.bruto(), pagina]
      .join("\n");
    for (
      const proibido of [
        senha,
        ana.token,
        adm.token,
        "Bearer",
        "Authorization",
        SENHA_ADM_PADRAO,
      ]
    ) {
      assertEquals(tudo.includes(proibido), false, proibido);
    }
    assert(tudo.includes(`${ana.token.slice(0, 8)}...`));

    for (
      const arquivo of [
        "painel.js",
        "logados-cartao.js",
        "logados-visao.js",
        "index.html",
      ]
    ) {
      const fonte = await Deno.readTextFile(
        new URL(`../src/painel/publico/${arquivo}`, import.meta.url),
      );
      for (
        const termo of [
          "innerHTML",
          "outerHTML",
          "insertAdjacentHTML",
          "document.write",
        ]
      ) {
        assertEquals(fonte.includes(termo), false, `${termo} em ${arquivo}`);
      }
    }
    const fontePainel = await Deno.readTextFile(
      new URL("../src/painel/publico/painel.js", import.meta.url),
    );
    assert(fontePainel.includes("sumario.textContent"));
    assert(fontePainel.includes("preRecebido.textContent"));
  });
});

Deno.test("C3: a linha da limpeza aparece legível uma vez por limpeza que apagou algo e nada é registrado sem expiradas", async () => {
  const criados: AgendadorLimpezaReservas[] = [];
  await comAmbienteLogados(async (ambiente) => {
    const atual = criados[criados.length - 1];
    await atual.aguardarCiclo();
    for (let ciclo = 0; ciclo < 4; ciclo++) {
      await esperarMs(80);
      await atual.aguardarCiclo();
    }
    const linhas = ambiente.registros.filter((registro) =>
      registro.tipo === "sistema" &&
      registro.mensagem.startsWith("Limpeza de reservas expiradas")
    );
    assertEquals(
      linhas.map((registro) =>
        registro.tipo === "sistema" && registro.mensagem
      ),
      [
        "Limpeza de reservas expiradas: 3 reservas removidas.",
      ],
    );
    assertEquals(
      ambiente.registros.filter((registro) =>
        registro.tipo === "sistema" &&
        registro.mensagem.startsWith("Não foi possível limpar")
      ),
      [],
    );
    const cliente = await ambiente.conectar();
    assert(
      cliente.bruto().includes(
        "Limpeza de reservas expiradas: 3 reservas removidas.",
      ),
    );
  }, {
    prepararBanco: (caminho) => {
      const conexao = abrirConexao(caminho);
      try {
        executarMigracoes(conexao);
        conexao.exec(
          "INSERT INTO usuarios (nome, email, senha_hash, senha_salt, criado_em, atualizado_em) VALUES ('Ana', 'ana@exemplo.com', 'h', 's', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');",
        );
        conexao.exec(
          "INSERT INTO produtos (nome, descricao, quantidade, criado_em, atualizado_em) VALUES ('Pista', '', 10, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');",
        );
        const agoraS = Math.floor(Date.now() / 1000);
        const inserir = conexao.prepare(
          "INSERT INTO reservas (usuario_id, produto_id, quantidade, criada_em, expira_em) VALUES (1, 1, 1, ?, ?);",
        );
        for (const atraso of [500, 300, 181]) {
          inserir.run(agoraS - atraso, agoraS - atraso + 180);
        }
        inserir.run(agoraS, agoraS + 180);
      } finally {
        fecharConexao(conexao);
      }
    },
    opcoesControlador: {
      criarAgendadorLimpeza: (opcoes: OpcoesAgendadorLimpeza) => {
        const agendador = new AgendadorLimpezaReservas({
          ...opcoes,
          intervaloMs: 50,
        });
        criados.push(agendador);
        return agendador;
      },
    },
  });
});
