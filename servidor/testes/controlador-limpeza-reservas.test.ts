import "./auxiliares/vigia-arquivos-reais.ts";
import { assert, assertEquals } from "@std/assert";
import { abrirConexao, fecharConexao } from "../src/banco/conexao.ts";
import { executarMigracoes } from "../src/banco/migracoes.ts";
import { ControladorServidor } from "../src/controlador-servidor.ts";
import type { Registro } from "../src/estado.ts";
import {
  AgendadorLimpezaReservas,
  type OpcoesAgendadorLimpeza,
} from "../src/modulos/reservas/limpeza-reservas.ts";
import { GerenciadorPool } from "../src/pool/gerenciador-pool.ts";
import {
  criarCaminhoBancoTemporario,
  removerBancoTemporario,
} from "./auxiliares/banco-temporario.ts";
import {
  criarCaminhoSegredoTemporario,
  removerSegredoTemporario,
  SEGREDO_TESTE,
} from "./auxiliares/segredo-temporario.ts";

function obterPortaLivre(): number {
  const ouvinte = Deno.listen({ port: 0 });
  const porta = (ouvinte.addr as Deno.NetAddr).port;
  ouvinte.close();
  return porta;
}

function inserirDados(caminho: string, expiraEmSegundos: number[]): void {
  const conexao = abrirConexao(caminho);
  try {
    executarMigracoes(conexao);
    conexao.exec(
      "INSERT INTO usuarios (nome, email, senha_hash, senha_salt, criado_em, atualizado_em) VALUES ('Ana', 'ana@exemplo.com', 'h', 's', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');",
    );
    conexao.exec(
      "INSERT INTO produtos (nome, descricao, quantidade, criado_em, atualizado_em) VALUES ('Pista', '', 100, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z');",
    );
    const inserir = conexao.prepare(
      "INSERT INTO reservas (usuario_id, produto_id, quantidade, criada_em, expira_em) VALUES (1, 1, 1, ?, ?);",
    );
    for (const expira of expiraEmSegundos) {
      inserir.run(expira - 180, expira);
    }
  } finally {
    fecharConexao(conexao);
  }
}

function lerExpiracoes(caminho: string): number[] {
  const conexao = abrirConexao(caminho);
  try {
    return (conexao.prepare("SELECT expira_em FROM reservas ORDER BY id;")
      .all() as { expira_em: number }[]).map((linha) => linha.expira_em);
  } finally {
    fecharConexao(conexao);
  }
}

Deno.test("o pool executa a limpeza em uma única thread e devolve quantas reservas apagou", async () => {
  const caminho = criarCaminhoBancoTemporario();
  const agoraS = Math.floor(Date.now() / 1000);
  inserirDados(caminho, [agoraS - 10, agoraS, agoraS + 100]);
  const pool = new GerenciadorPool();
  try {
    await pool.iniciar(caminho, SEGREDO_TESTE);
    assertEquals(await pool.limparReservasExpiradas(agoraS * 1000), 2);
    assertEquals(lerExpiracoes(caminho), [agoraS + 100]);
    assertEquals(await pool.limparReservasExpiradas(agoraS * 1000), 0);
    assertEquals(
      pool.obterEstadoThreads().every((thread) => thread.emAndamento === 0),
      true,
    );
  } finally {
    await pool.encerrar();
    removerBancoTemporario(caminho);
  }
  assertEquals(await pool.limparReservasExpiradas(Date.now()), null);
});

Deno.test("o controlador limpa as expiradas na inicialização e para e recria a limpeza a cada início, sem vazar", async () => {
  const caminhoBanco = criarCaminhoBancoTemporario();
  const caminhoSegredoJwt = criarCaminhoSegredoTemporario();
  const criados: AgendadorLimpezaReservas[] = [];
  const instantesPorCiclo: number[] = [];
  const controlador = new ControladorServidor({
    caminhoBanco,
    caminhoSegredoJwt,
    criarAgendadorLimpeza: (opcoes: OpcoesAgendadorLimpeza) => {
      const agendador = new AgendadorLimpezaReservas({
        ...opcoes,
        limpar: async (agoraMs) => {
          instantesPorCiclo.push(agoraMs);
          return await opcoes.limpar(agoraMs);
        },
      });
      criados.push(agendador);
      return agendador;
    },
  });
  const registros: Registro[] = [];
  controlador.addEventListener("registro", (evento) => {
    registros.push((evento as CustomEvent<Registro>).detail);
  });

  try {
    const agoraS = Math.floor(Date.now() / 1000);
    inserirDados(caminhoBanco, [agoraS - 5, agoraS - 1, agoraS + 3600]);

    for (let rodada = 1; rodada <= 2; rodada++) {
      const resultado = await controlador.iniciar(obterPortaLivre());
      assert(resultado.ok, resultado.mensagem);
      assertEquals(criados.length, rodada);
      const atual = criados[rodada - 1];
      await atual.aguardarCiclo();
      assertEquals(atual.estaAtivo(), true);
      assertEquals(atual.temCicloAgendado(), true);
      assertEquals(lerExpiracoes(caminhoBanco), [agoraS + 3600]);

      const parada = await controlador.parar();
      assert(parada.ok);
      assertEquals(atual.estaAtivo(), false);
      assertEquals(atual.temCicloAgendado(), false);
    }

    assertEquals(instantesPorCiclo.length, 2);
    const mensagens = registros
      .filter((registro) => registro.tipo === "sistema")
      .map((registro) => JSON.stringify(registro));
    assertEquals(
      mensagens.filter((texto) =>
        texto.includes("Limpeza de reservas expiradas: 2 reservas removidas.")
      ).length,
      1,
    );
    assertEquals(
      mensagens.some((texto) => texto.includes("Não foi possível limpar")),
      false,
    );
  } finally {
    await controlador.parar();
    removerBancoTemporario(caminhoBanco);
    removerSegredoTemporario(caminhoSegredoJwt);
  }
});

Deno.test("o controlador com o agendador padrão inicia e para duas vezes sem deixar temporizadores", async () => {
  const caminhoBanco = criarCaminhoBancoTemporario();
  const caminhoSegredoJwt = criarCaminhoSegredoTemporario();
  const controlador = new ControladorServidor({
    caminhoBanco,
    caminhoSegredoJwt,
  });
  try {
    for (let rodada = 0; rodada < 2; rodada++) {
      const resultado = await controlador.iniciar(obterPortaLivre());
      assert(resultado.ok, resultado.mensagem);
      assert((await controlador.parar()).ok);
    }
  } finally {
    await controlador.parar();
    removerBancoTemporario(caminhoBanco);
    removerSegredoTemporario(caminhoSegredoJwt);
  }
});

Deno.test("se a recepção não consegue a porta, a limpeza criada é parada", async () => {
  const caminhoBanco = criarCaminhoBancoTemporario();
  const caminhoSegredoJwt = criarCaminhoSegredoTemporario();
  const criados: AgendadorLimpezaReservas[] = [];
  const ocupante = Deno.listen({ port: 0, hostname: "0.0.0.0" });
  const porta = (ocupante.addr as Deno.NetAddr).port;
  const controlador = new ControladorServidor({
    caminhoBanco,
    caminhoSegredoJwt,
    criarAgendadorLimpeza: (opcoes) => {
      const agendador = new AgendadorLimpezaReservas(opcoes);
      criados.push(agendador);
      return agendador;
    },
  });
  try {
    const resultado = await controlador.iniciar(porta);
    assertEquals(resultado.ok, false);
    assertEquals(criados.length, 1);
    await criados[0].aguardarCiclo();
    assertEquals(criados[0].estaAtivo(), false);
    assertEquals(criados[0].temCicloAgendado(), false);
  } finally {
    ocupante.close();
    await controlador.parar();
    removerBancoTemporario(caminhoBanco);
    removerSegredoTemporario(caminhoSegredoJwt);
  }
});
