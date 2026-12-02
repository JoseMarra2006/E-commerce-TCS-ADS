import { assert, assertEquals } from "@std/assert";
import type { ResultadoOperacao } from "../../cliente/src/api/operacoes.ts";
import {
  formatarRestante,
  iniciarContagem,
  restanteSegundos,
} from "../../cliente/src/paginas/contagem-reserva.ts";
import type { RespostaReserva } from "../../cliente/src/tipos/protocolo.ts";
import {
  type ClienteDeTeste,
  criarClienteDeTeste,
  exigirFalha,
  exigirSucesso,
  iniciarIntermediario,
  type OpcoesIntermediario,
} from "../auxiliares/ambiente.ts";
import {
  CORPO_QUEBRADO_RESERVA_ATUALIZADA,
  EMAIL_ADM_COLEGA,
  iniciarServidorColega,
  LOCATION_DIFERENTE_COLEGA,
  MENSAGENS_COLEGA_RESERVAS_DIFERENTES,
  type ModoColega,
  MODOS_COLEGA,
  type OpcoesColega,
  SENHA_ADM_COLEGA,
  type ServidorColega,
} from "../colega-simulado/servidor-colega.ts";

const MENSAGEM_FORA_PROTOCOLO = "Resposta do servidor fora do protocolo.";
const MENSAGEM_ERRO_INTERNO = "Erro interno no servidor.";
const MENSAGEM_SEM_PERMISSAO =
  "Você não tem permissão para realizar esta operação.";
const MENSAGEM_GRANDE_DEMAIS =
  "A resposta do servidor é grande demais para ser processada.";
const MENSAGEM_TEMPO_ESGOTADO =
  "O servidor não respondeu a tempo. Verifique a conexão e tente novamente.";
const MENSAGEM_CONEXAO_RECUSADA =
  "Não foi possível conectar ao servidor. Verifique o IP, a porta e se o servidor está em execução.";
const INSTANTE_INICIAL = Date.UTC(2026, 11, 2, 12, 0, 0, 400);
const ID_INEXISTENTE = 999;
const CAMPOS_RESERVA = [
  "criadaEm",
  "expiraEm",
  "id",
  "produto",
  "quantidade",
  "tempoRestanteSegundos",
];

type Desfecho = "ok" | `${string} ${number | null}`;

interface Esperado {
  colega: string;
  criar: Desfecho;
  listar: Desfecho;
  obter: Desfecho;
  atualizar: Desfecho;
  cancelar: Desfecho;
  inexistente: Desfecho;
  semEstoque: Desfecho;
  produtoInexistente: Desfecho;
  estoque: [number, number, number];
  location: "protocolo" | "ausente" | "diferente";
  mensagens?: Partial<Record<Exclude<keyof Esperado, "mensagens">, string>>;
}

const HONESTO: Omit<Esperado, "colega" | "location"> = {
  criar: "ok",
  listar: "ok",
  obter: "ok",
  atualizar: "ok",
  cancelar: "ok",
  inexistente: "http 403",
  semEstoque: "http 409",
  produtoInexistente: "http 404",
  estoque: [8, 7, 10],
};

const TABELA: Record<ModoColega, Esperado> = {
  correto: {
    colega: "segue o protocolo 1.6.0 em /orders (sem CORS)",
    ...HONESTO,
    location: "protocolo",
  },
  divergente: {
    colega:
      "200 na criação, id e produto.id em texto, campos extras, ordem trocada, 2.0 nos inteiros, 200 com corpo no cancelamento e 404 no lugar de 403",
    ...HONESTO,
    inexistente: "http 404",
    location: "ausente",
  },
  quebrado: {
    colega:
      "criação em text/plain, lista sem produto, leitura com quantidade em texto, atualização com JSON inválido, cancelamento com 500 em HTML e erros em HTML",
    criar: "fora_protocolo 201",
    listar: "fora_protocolo 200",
    obter: "fora_protocolo 200",
    atualizar: "fora_protocolo 200",
    cancelar: "http 500",
    inexistente: "http 403",
    semEstoque: "http 409",
    produtoInexistente: "http 404",
    estoque: [8, 7, 7],
    location: "ausente",
    mensagens: {
      criar: MENSAGEM_FORA_PROTOCOLO,
      listar: MENSAGEM_FORA_PROTOCOLO,
      obter: MENSAGEM_FORA_PROTOCOLO,
      atualizar: MENSAGEM_FORA_PROTOCOLO,
      cancelar: MENSAGEM_ERRO_INTERNO,
      inexistente: MENSAGEM_SEM_PERMISSAO,
      semEstoque:
        "Os dados informados entram em conflito com um cadastro existente.",
      produtoInexistente: "Recurso não encontrado no servidor.",
    },
  },
  lento: {
    colega: "responde certo depois de um atraso (aqui, 150 ms)",
    ...HONESTO,
    location: "protocolo",
  },
  enorme: {
    colega: "a leitura de uma reserva traz descrição de 3 MB",
    ...HONESTO,
    obter: "rede null",
    location: "protocolo",
    mensagens: { obter: MENSAGEM_GRANDE_DEMAIS },
  },
  sem_location: {
    colega: "201 sem o cabeçalho Location",
    ...HONESTO,
    location: "ausente",
  },
  location_diferente: {
    colega: "201 com Location absoluto de outra rota",
    ...HONESTO,
    location: "diferente",
  },
  sem_admin: {
    colega:
      "usuários sem o campo admin; /orders igual ao correto, porque reservas não dependem de papel",
    ...HONESTO,
    location: "protocolo",
  },
  mensagens_diferentes: {
    colega: "erros de /orders com mensagens próprias",
    ...HONESTO,
    location: "protocolo",
    mensagens: {
      inexistente: MENSAGENS_COLEGA_RESERVAS_DIFERENTES[403],
      semEstoque: MENSAGENS_COLEGA_RESERVAS_DIFERENTES[409],
      produtoInexistente: MENSAGENS_COLEGA_RESERVAS_DIFERENTES[404],
    },
  },
};

interface ContextoColega extends ClienteDeTeste {
  colega: ServidorColega;
  relogio: { agora: number };
}

async function comColega(
  modo: ModoColega,
  corpo: (contexto: ContextoColega) => Promise<void>,
  opcoesColega: OpcoesColega = {},
  opcoesIntermediario: OpcoesIntermediario = {},
): Promise<void> {
  const relogio = { agora: INSTANTE_INICIAL };
  const colega = await iniciarServidorColega(modo, undefined, {
    relogio: () => relogio.agora,
    ...opcoesColega,
  });
  const intermediario = await iniciarIntermediario(opcoesIntermediario);
  const cliente = criarClienteDeTeste(intermediario.porta, () => ({
    ip: "127.0.0.1",
    porta: colega.porta,
  }));
  try {
    await corpo({ ...cliente, colega, relogio });
  } finally {
    await intermediario.encerrar();
    await colega.encerrar();
  }
}

function desfecho<T>(resultado: ResultadoOperacao<T>): Desfecho {
  return resultado.ok ? "ok" : `${resultado.tipo} ${resultado.status}`;
}

function ehReservaIndisponivel<T>(resultado: ResultadoOperacao<T>): boolean {
  return !resultado.ok && resultado.tipo === "http" &&
    (resultado.status === 403 || resultado.status === 404);
}

function conferirFormato(reserva: RespostaReserva): void {
  assertEquals(Object.keys(reserva).sort(), CAMPOS_RESERVA);
  assertEquals(Object.keys(reserva.produto).sort(), [
    "descricao",
    "id",
    "nome",
  ]);
  assertEquals(typeof reserva.id, "number");
  assertEquals(typeof reserva.produto.id, "number");
  assert(Number.isSafeInteger(reserva.quantidade));
}

async function entrarNoColega(
  contexto: ContextoColega,
): Promise<string> {
  const sessao = await contexto.operacoes.entrar({
    email: EMAIL_ADM_COLEGA,
    senha: SENHA_ADM_COLEGA,
  });
  if (sessao.ok) {
    return sessao.dados.token;
  }
  const token = contexto.colega.obterToken(EMAIL_ADM_COLEGA);
  assert(token !== null);
  return token;
}

async function locationDireto(
  porta: number,
  token: string,
  produtoId: number,
): Promise<{ location: string | null; cors: string | null }> {
  const resposta = await fetch(`http://127.0.0.1:${porta}/api/v1/orders`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ produtoId, quantidade: 1 }),
  });
  await resposta.body?.cancel();
  return {
    location: resposta.headers.get("Location"),
    cors: resposta.headers.get("Access-Control-Allow-Origin"),
  };
}

async function percorrer(
  modo: ModoColega,
  contexto: ContextoColega,
): Promise<void> {
  const esperado = TABELA[modo];
  const { operacoes, reservas, colega } = contexto;
  const token = await entrarNoColega(contexto);
  const produto = exigirSucesso(
    await operacoes.criarProduto(token, {
      nome: "Show do Colega",
      descricao: "Pista",
      quantidade: 10,
    }),
  );
  const estoque = async () =>
    exigirSucesso(await operacoes.lerProduto(produto.id, token)).quantidade;
  const obtidos: Record<string, ResultadoOperacao<unknown>> = {};

  const criada = await reservas.criarReserva(token, {
    produtoId: produto.id,
    quantidade: 2,
  });
  obtidos.criar = criada;
  const guardada = colega.listarReservasGuardadas().at(-1);
  assert(guardada !== undefined);
  const id = criada.ok ? criada.dados.id : guardada.id;
  assertEquals(id, guardada.id);
  assertEquals(await estoque(), esperado.estoque[0]);

  obtidos.listar = await reservas.listarReservas(token);
  obtidos.obter = await reservas.obterReserva(id, token);
  obtidos.atualizar = await reservas.atualizarQuantidadeReserva(id, token, 3);
  assertEquals(await estoque(), esperado.estoque[1]);
  obtidos.cancelar = await reservas.cancelarReserva(id, token);
  assertEquals(await estoque(), esperado.estoque[2]);
  obtidos.inexistente = await reservas.obterReserva(ID_INEXISTENTE, token);
  obtidos.semEstoque = await reservas.criarReserva(token, {
    produtoId: produto.id,
    quantidade: 11,
  });
  obtidos.produtoInexistente = await reservas.criarReserva(token, {
    produtoId: ID_INEXISTENTE,
    quantidade: 1,
  });

  for (
    const chave of [
      "criar",
      "listar",
      "obter",
      "atualizar",
      "cancelar",
      "inexistente",
      "semEstoque",
      "produtoInexistente",
    ] as const
  ) {
    const resultado = obtidos[chave];
    assertEquals(
      desfecho(resultado),
      esperado[chave],
      `${modo}: ${chave}`,
    );
    const mensagem = esperado.mensagens?.[chave];
    if (!resultado.ok) {
      assert(resultado.mensagem.trim().length > 0);
      if (mensagem !== undefined) {
        assertEquals(resultado.mensagem, mensagem, `${modo}: ${chave}`);
      }
    }
  }
  assertEquals(ehReservaIndisponivel(obtidos.inexistente), true);

  if (criada.ok) {
    conferirFormato(criada.dados);
    assertEquals(criada.dados.produto, {
      id: produto.id,
      nome: "Show do Colega",
      descricao: "Pista",
    });
    assertEquals(criada.dados.quantidade, 2);
    assertEquals(criada.dados.criadaEm, "2026-12-02T12:00:00Z");
    assertEquals(criada.dados.expiraEm, "2026-12-02T12:03:00Z");
    assertEquals(criada.dados.tempoRestanteSegundos, 180);
    assertEquals(
      formatarRestante(
        restanteSegundos(iniciarContagem(criada.dados, 0), 1000),
      ),
      "02:59",
    );
  }
  const lista = obtidos.listar;
  if (lista.ok && Array.isArray(lista.dados)) {
    assertEquals(lista.dados.length, 1);
  }
  const atualizada = obtidos.atualizar;
  if (atualizada.ok && criada.ok) {
    assertEquals(atualizada.dados, { ...criada.dados, quantidade: 3 });
  }

  const direto = await locationDireto(colega.porta, token, produto.id);
  assertEquals(direto.cors, null);
  const ultima = colega.listarReservasGuardadas().at(-1);
  assert(ultima !== undefined);
  const location = {
    protocolo: `/api/v1/orders/${ultima.id}`,
    ausente: null,
    diferente: LOCATION_DIFERENTE_COLEGA,
  }[esperado.location];
  assertEquals(direto.location, location);
}

for (const modo of MODOS_COLEGA) {
  Deno.test(
    `reservas no colega ${modo} (${
      TABELA[modo].colega
    }): o cliente segue a tabela esperada sem exceção`,
    async () => {
      await comColega(
        modo,
        (contexto) => percorrer(modo, contexto),
        modo === "lento" ? { atrasoMs: 150 } : {},
      );
    },
  );
}

Deno.test("reservas no colega correto: expiração pelo relógio do colega, contagem do cliente e reserva de outro usuário", async () => {
  await comColega("correto", async (contexto) => {
    const { operacoes, reservas, relogio, pedidos } = contexto;
    const admToken = await entrarNoColega(contexto);
    const produto = exigirSucesso(
      await operacoes.criarProduto(admToken, {
        nome: "Expira Logo",
        descricao: "",
        quantidade: 5,
      }),
    );
    exigirSucesso(
      await operacoes.cadastrar({
        nome: "Bia Colega",
        email: "bia@colega.com",
        senha: "SenhaBia123",
      }),
    );
    const bia = exigirSucesso(
      await operacoes.entrar({ email: "bia@colega.com", senha: "SenhaBia123" }),
    );
    const criada = exigirSucesso(
      await reservas.criarReserva(bia.token, {
        produtoId: produto.id,
        quantidade: 4,
      }),
    );
    assertEquals(
      ehReservaIndisponivel(await reservas.obterReserva(criada.id, admToken)),
      true,
    );
    assertEquals(exigirSucesso(await reservas.listarReservas(admToken)), []);

    relogio.agora += 30_200;
    const consultada = exigirSucesso(
      await reservas.obterReserva(criada.id, bia.token),
    );
    assertEquals(consultada.tempoRestanteSegundos, 150);
    assertEquals(consultada.criadaEm, criada.criadaEm);
    const contagem = iniciarContagem(consultada, 0);
    assertEquals(formatarRestante(restanteSegundos(contagem, 0)), "02:30");
    assertEquals(
      formatarRestante(restanteSegundos(contagem, 150_000)),
      "00:00",
    );

    exigirSucesso(await operacoes.sair(bia.id, bia.token));
    const bia2 = exigirSucesso(
      await operacoes.entrar({ email: "bia@colega.com", senha: "SenhaBia123" }),
    );
    assertEquals(
      exigirSucesso(await reservas.listarReservas(bia2.token)).map((r) => r.id),
      [criada.id],
    );

    relogio.agora = Date.UTC(2026, 11, 2, 12, 2, 59, 999);
    assertEquals(
      exigirSucesso(await reservas.obterReserva(criada.id, bia2.token))
        .tempoRestanteSegundos,
      1,
    );
    relogio.agora = Date.UTC(2026, 11, 2, 12, 3, 0, 0);
    const expirada = await reservas.obterReserva(criada.id, bia2.token);
    assertEquals(desfecho(expirada), "http 403");
    assertEquals(ehReservaIndisponivel(expirada), true);
    assertEquals(exigirSucesso(await reservas.listarReservas(bia2.token)), []);
    assertEquals(
      exigirSucesso(await operacoes.lerProduto(produto.id, admToken))
        .quantidade,
      5,
    );

    const antes = pedidos.length;
    exigirFalha(
      await reservas.criarReserva(bia2.token, {
        produtoId: produto.id,
        quantidade: 0,
      }),
      "entrada_invalida",
      null,
    );
    exigirFalha(
      await reservas.obterReserva(0, bia2.token),
      "entrada_invalida",
      null,
    );
    assertEquals(pedidos.length, antes);
  });
});

Deno.test("reservas no colega divergente: 2.0, id em texto e 404 no lugar de 403 chegam ao cliente como dados válidos e reserva indisponível", async () => {
  await comColega("divergente", async (contexto) => {
    const { operacoes, reservas, registros } = contexto;
    const token = await entrarNoColega(contexto);
    const produto = exigirSucesso(
      await operacoes.criarProduto(token, {
        nome: "Divergente",
        descricao: "x",
        quantidade: 3,
      }),
    );
    const criada = exigirSucesso(
      await reservas.criarReserva(token, {
        produtoId: produto.id,
        quantidade: 2,
      }),
    );
    const direto = await fetch(
      `http://127.0.0.1:${contexto.colega.porta}/api/v1/orders/${criada.id}`,
      { headers: { Authorization: `Bearer ${token}` } },
    );
    const bruto = await direto.text();
    assert(bruto.includes('"quantidade":2.0'), bruto);
    assert(bruto.includes('"tempoRestanteSegundos":180.0'), bruto);
    assert(bruto.includes(`"id":"${criada.id}"`), bruto);
    assertEquals(registros.at(-1)?.status, 200);
    conferirFormato(criada);
    assertEquals(criada.quantidade, 2);
    const cancelada = await reservas.cancelarReserva(criada.id, token);
    assertEquals(cancelada, { ok: true, dados: true });
    assertEquals(registros.at(-1)?.status, 200);
    const depois = await reservas.obterReserva(criada.id, token);
    assertEquals(desfecho(depois), "http 404");
    assertEquals(ehReservaIndisponivel(depois), true);
    assertEquals(
      ehReservaIndisponivel(
        await reservas.atualizarQuantidadeReserva(criada.id, token, 1),
      ),
      true,
    );
  });
});

Deno.test("reservas no colega quebrado: o estado do colega mudou, mas o cliente só vê falhas tipadas", async () => {
  await comColega("quebrado", async (contexto) => {
    const { operacoes, reservas, colega, registros } = contexto;
    const token = await entrarNoColega(contexto);
    const produto = exigirSucesso(
      await operacoes.criarProduto(token, {
        nome: "Quebrado",
        descricao: "",
        quantidade: 4,
      }),
    );
    exigirFalha(
      await reservas.criarReserva(token, {
        produtoId: produto.id,
        quantidade: 1,
      }),
      "fora_protocolo",
      201,
    );
    assertEquals(colega.listarReservasGuardadas().length, 1);
    exigirFalha(
      await reservas.atualizarQuantidadeReserva(1, token, 2),
      "fora_protocolo",
      200,
    );
    assertEquals(
      registros.at(-1)?.corpoRecebido,
      CORPO_QUEBRADO_RESERVA_ATUALIZADA,
    );
    assertEquals(colega.listarReservasGuardadas()[0].quantidade, 2);
    exigirFalha(await reservas.cancelarReserva(1, token), "http", 500);
    assertEquals(colega.listarReservasGuardadas().length, 1);
  });
});

Deno.test("reservas no colega lento além do tempo limite e com o colega desligado: falhas de rede, sem travar", async () => {
  await comColega(
    "lento",
    async (contexto) => {
      const { reservas } = contexto;
      const resultados: ResultadoOperacao<unknown>[] = [
        await reservas.listarReservas("token-qualquer"),
        await reservas.criarReserva("token-qualquer", {
          produtoId: 1,
          quantidade: 1,
        }),
        await reservas.cancelarReserva(1, "token-qualquer"),
      ];
      for (const resultado of resultados) {
        assertEquals(
          exigirFalha(resultado, "rede", null),
          MENSAGEM_TEMPO_ESGOTADO,
        );
      }
    },
    { atrasoMs: 1200 },
    { opcoesEncaminhamento: { tempoLimiteMs: 250 } },
  );

  const colega = await iniciarServidorColega("correto");
  const porta = colega.porta;
  await colega.encerrar();
  const intermediario = await iniciarIntermediario();
  try {
    const { reservas } = criarClienteDeTeste(intermediario.porta, () => ({
      ip: "127.0.0.1",
      porta,
    }));
    assertEquals(
      exigirFalha(await reservas.listarReservas("token"), "rede", null),
      MENSAGEM_CONEXAO_RECUSADA,
    );
  } finally {
    await intermediario.encerrar();
  }
});
