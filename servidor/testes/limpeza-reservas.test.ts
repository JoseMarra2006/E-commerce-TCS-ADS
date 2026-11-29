import "./auxiliares/vigia-arquivos-reais.ts";
import { assert, assertEquals } from "@std/assert";
import { abrirConexao, fecharConexao } from "../src/banco/conexao.ts";
import { listarProdutos } from "../src/modulos/produtos/repositorio-produtos.ts";
import {
  AgendadorLimpezaReservas,
  descreverRemocao,
  executarLimpezaReservas,
  INTERVALO_LIMPEZA_RESERVAS_MS,
  MENSAGEM_FALHA_LIMPEZA,
} from "../src/modulos/reservas/limpeza-reservas.ts";
import {
  criarReserva,
  listarReservasAtivasDoUsuario,
} from "../src/modulos/reservas/repositorio-reservas.ts";
import {
  comBancoReservas,
  contarReservas,
  inserirProduto,
  inserirUsuario,
  INSTANTE_BASE_MS,
} from "./auxiliares/ambiente-reservas.ts";

interface TarefaFalsa {
  tarefa: () => void;
  atrasoMs: number;
  cancelada: boolean;
}

function criarAgendadorFalso() {
  const tarefas: TarefaFalsa[] = [];
  return {
    tarefas,
    agendar: (tarefa: () => void, atrasoMs: number) => {
      const item: TarefaFalsa = { tarefa, atrasoMs, cancelada: false };
      tarefas.push(item);
      return () => {
        item.cancelada = true;
      };
    },
    pendentes: () => tarefas.filter((item) => !item.cancelada),
  };
}

const EXPIRA_MS = INSTANTE_BASE_MS + 180_000;

Deno.test("o intervalo padrão da limpeza é de 60 segundos", () => {
  assertEquals(INTERVALO_LIMPEZA_RESERVAS_MS, 60_000);
});

Deno.test("executarLimpezaReservas apaga só as expiradas, com a fronteira exata, e não muda o disponível", () => {
  comBancoReservas((conexao) => {
    const ana = inserirUsuario(conexao, "Ana");
    const produto = inserirProduto(conexao, 10);
    criarReserva(
      conexao,
      { usuarioId: ana, produtoId: produto, quantidade: 2 },
      INSTANTE_BASE_MS,
    );
    criarReserva(
      conexao,
      { usuarioId: ana, produtoId: produto, quantidade: 3 },
      INSTANTE_BASE_MS + 1000,
    );

    assertEquals(executarLimpezaReservas(conexao, EXPIRA_MS - 1), 0);
    assertEquals(contarReservas(conexao), 2);

    const antes = listarProdutos(conexao, EXPIRA_MS);
    assertEquals(executarLimpezaReservas(conexao, EXPIRA_MS), 1);
    assertEquals(contarReservas(conexao), 1);
    assertEquals(listarProdutos(conexao, EXPIRA_MS), antes);
    assertEquals(antes[0].quantidade, 7);

    assertEquals(executarLimpezaReservas(conexao, EXPIRA_MS + 999), 0);
    assertEquals(executarLimpezaReservas(conexao, EXPIRA_MS + 1000), 1);
    assertEquals(contarReservas(conexao), 0);
  });
});

Deno.test("executarLimpezaReservas devolve null, sem lançar, quando outra conexão segura o lock de escrita", () => {
  comBancoReservas((conexao, caminho) => {
    const ana = inserirUsuario(conexao, "Ana");
    const produto = inserirProduto(conexao, 10);
    criarReserva(
      conexao,
      { usuarioId: ana, produtoId: produto, quantidade: 2 },
      INSTANTE_BASE_MS,
    );
    const outra = abrirConexao(caminho);
    try {
      outra.exec("PRAGMA busy_timeout = 0;");
      conexao.exec("BEGIN IMMEDIATE;");
      assertEquals(executarLimpezaReservas(outra, EXPIRA_MS), null);
      conexao.exec("COMMIT;");
      assertEquals(executarLimpezaReservas(outra, EXPIRA_MS), 1);
    } finally {
      fecharConexao(outra);
    }
  });
});

Deno.test("o agendador roda uma vez ao iniciar e depois a cada ciclo, com o relógio injetado", async () => {
  const instantes: number[] = [];
  const agendador = criarAgendadorFalso();
  let agora = 1000;
  const limpeza = new AgendadorLimpezaReservas({
    limpar: (agoraMs) => {
      instantes.push(agoraMs);
      return Promise.resolve(0);
    },
    relogio: () => agora,
    agendar: agendador.agendar,
  });
  limpeza.iniciar();
  await limpeza.aguardarCiclo();
  assertEquals(instantes, [1000]);
  assertEquals(agendador.pendentes().length, 1);
  assertEquals(agendador.tarefas[0].atrasoMs, 60_000);

  agora = 61_000;
  agendador.tarefas[0].tarefa();
  await limpeza.aguardarCiclo();
  agora = 121_000;
  agendador.tarefas[1].tarefa();
  await limpeza.aguardarCiclo();
  assertEquals(instantes, [1000, 61_000, 121_000]);
  assertEquals(agendador.tarefas.length, 3);
  assertEquals(agendador.pendentes().length, 3);
  limpeza.parar();
});

Deno.test("o agendador registra só quando apagou algo ou quando falhou, e continua depois de falhas", async () => {
  const registros: [string, string][] = [];
  const agendador = criarAgendadorFalso();
  const resultados: (number | null | "lancar")[] = [0, 3, null, "lancar", 1];
  const limpeza = new AgendadorLimpezaReservas({
    limpar: () => {
      const proximo = resultados.shift();
      if (proximo === "lancar") {
        return Promise.reject(new Error("falha simulada"));
      }
      return Promise.resolve(proximo === undefined ? 0 : proximo);
    },
    agendar: agendador.agendar,
    registrar: (nivel, mensagem) => registros.push([nivel, mensagem]),
  });
  limpeza.iniciar();
  await limpeza.aguardarCiclo();
  for (let indice = 0; indice < 4; indice++) {
    agendador.tarefas[indice].tarefa();
    await limpeza.aguardarCiclo();
  }
  assertEquals(registros, [
    ["info", "Limpeza de reservas expiradas: 3 reservas removidas."],
    ["erro", MENSAGEM_FALHA_LIMPEZA],
    ["erro", MENSAGEM_FALHA_LIMPEZA],
    ["info", "Limpeza de reservas expiradas: 1 reserva removida."],
  ]);
  assert(limpeza.temCicloAgendado());
  limpeza.parar();
  assertEquals(
    descreverRemocao(2),
    "Limpeza de reservas expiradas: 2 reservas removidas.",
  );
});

Deno.test("parar cancela o próximo ciclo, é idempotente e ignora um ciclo em andamento", async () => {
  const agendador = criarAgendadorFalso();
  let liberar: (valor: number) => void = () => {};
  const registros: string[] = [];
  const limpeza = new AgendadorLimpezaReservas({
    limpar: () => new Promise<number>((resolve) => (liberar = resolve)),
    agendar: agendador.agendar,
    registrar: (_nivel, mensagem) => registros.push(mensagem),
  });
  limpeza.iniciar();
  limpeza.parar();
  limpeza.parar();
  liberar(5);
  await limpeza.aguardarCiclo();
  assertEquals(agendador.tarefas.length, 0);
  assertEquals(registros, []);
  assertEquals(limpeza.estaAtivo(), false);
  limpeza.iniciar();
  assertEquals(limpeza.estaAtivo(), false);

  const outra = new AgendadorLimpezaReservas({
    limpar: () => Promise.resolve(0),
    agendar: agendador.agendar,
  });
  outra.iniciar();
  await outra.aguardarCiclo();
  assertEquals(agendador.pendentes().length, 1);
  outra.parar();
  assertEquals(agendador.pendentes().length, 0);
  assertEquals(outra.temCicloAgendado(), false);
});

Deno.test("com o agendador real, iniciar e parar não deixam temporizadores pendentes", async () => {
  const limpeza = new AgendadorLimpezaReservas({
    limpar: () => Promise.resolve(0),
  });
  limpeza.iniciar();
  await limpeza.aguardarCiclo();
  assert(limpeza.temCicloAgendado());
  limpeza.parar();
  assertEquals(limpeza.temCicloAgendado(), false);
});

Deno.test("a limpeza não muda nenhuma leitura de reservas nem de produtos", () => {
  comBancoReservas((conexao) => {
    const ana = inserirUsuario(conexao, "Ana");
    const produto = inserirProduto(conexao, 10);
    criarReserva(
      conexao,
      { usuarioId: ana, produtoId: produto, quantidade: 2 },
      INSTANTE_BASE_MS,
    );
    criarReserva(
      conexao,
      { usuarioId: ana, produtoId: produto, quantidade: 3 },
      INSTANTE_BASE_MS + 60_000,
    );
    const agora = EXPIRA_MS + 10;
    const ler = () => ({
      produtos: listarProdutos(conexao, agora),
      reservas: listarReservasAtivasDoUsuario(conexao, ana, agora),
    });
    const antes = ler();
    assertEquals(executarLimpezaReservas(conexao, agora), 1);
    assertEquals(ler(), antes);
  });
});
