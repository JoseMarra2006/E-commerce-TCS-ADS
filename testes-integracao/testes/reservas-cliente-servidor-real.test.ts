import { assert, assertEquals, assertMatch } from "@std/assert";
import type { ResultadoOperacao } from "../../cliente/src/api/operacoes.ts";
import {
  formatarRestante,
  iniciarContagem,
  restanteSegundos,
} from "../../cliente/src/paginas/contagem-reserva.ts";
import type { RespostaReserva } from "../../cliente/src/tipos/protocolo.ts";
import type { ClienteSse } from "../../servidor/testes/auxiliares/cliente-sse-teste.ts";
import {
  type AmbienteLogados,
  comAmbienteLogados,
  esperarIgualAoBanco,
  esperarLista,
  eventosLogados,
  ultimoLogados,
} from "../../servidor/testes/auxiliares/ambiente-logados.ts";
import {
  type ClienteDeTeste,
  criarClienteDeTeste,
  exigirSucesso,
  iniciarIntermediario,
} from "../auxiliares/ambiente.ts";
import {
  cadastrarEEntrar,
  entrarComoAdm,
  exigirFalhaHttp,
} from "../auxiliares/alvos-cliente.ts";

const FORMATO_INSTANTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

interface Jornada extends ClienteDeTeste {
  ambiente: AmbienteLogados;
  sse: ClienteSse;
}

async function comJornada(
  corpo: (jornada: Jornada) => Promise<void>,
): Promise<void> {
  await comAmbienteLogados(async (ambiente) => {
    const sse = await ambiente.conectar();
    const porta = ambiente.controlador.obterEstado().porta;
    assert(porta !== null);
    const intermediario = await iniciarIntermediario();
    try {
      const cliente = criarClienteDeTeste(intermediario.porta, () => ({
        ip: "127.0.0.1",
        porta,
      }));
      await corpo({ ...cliente, ambiente, sse });
    } finally {
      await intermediario.encerrar();
    }
  });
}

async function esperarLogados(
  sse: ClienteSse,
  ids: number[],
  descricao: string,
): Promise<void> {
  const esperado = [...ids].sort((a, b) => a - b);
  await esperarLista(
    sse,
    (instantaneo) =>
      instantaneo.estado === "disponivel" &&
      JSON.stringify(instantaneo.usuarios.map((usuario) => usuario.id)) ===
        JSON.stringify(esperado),
    descricao,
    3000,
  );
}

function conferirReserva(
  reserva: RespostaReserva,
  esperado: { produtoId: number; nome: string; quantidade: number },
): void {
  assertEquals(Object.keys(reserva).sort(), [
    "criadaEm",
    "expiraEm",
    "id",
    "produto",
    "quantidade",
    "tempoRestanteSegundos",
  ]);
  assertEquals(reserva.produto.id, esperado.produtoId);
  assertEquals(reserva.produto.nome, esperado.nome);
  assertEquals(reserva.quantidade, esperado.quantidade);
  assertMatch(reserva.criadaEm, FORMATO_INSTANTE);
  assertEquals(
    Date.parse(reserva.expiraEm) - Date.parse(reserva.criadaEm),
    180_000,
  );
  assert(
    reserva.tempoRestanteSegundos >= 1 &&
      reserva.tempoRestanteSegundos <= 180,
  );
}

function exigirIndisponivel<T>(resultado: ResultadoOperacao<T>): void {
  exigirFalhaHttp(resultado, 403);
}

Deno.test("servidor real: jornada do usuário comum com reservas, estoque a cada passo e lista de logados pelo SSE", async () => {
  await comJornada(async ({ operacoes, reservas, sse, ambiente }) => {
    const adm = await entrarComoAdm(operacoes);
    const ana = await cadastrarEEntrar(operacoes, "ana.r");
    await esperarLogados(sse, [adm.usuario.id, ana.usuario.id], "ADM e Ana");
    const produto = exigirSucesso(
      await operacoes.criarProduto(adm.token, {
        nome: "Show Relâmpago",
        descricao: "Pista",
        quantidade: 10,
      }),
    );
    const estoque = async () => {
      const lista = exigirSucesso(await operacoes.listarProdutos(ana.token));
      return lista.find((item) => item.id === produto.id)?.quantidade;
    };
    const esperado = { produtoId: produto.id, nome: "Show Relâmpago" };
    const eventosAntes = eventosLogados(sse).length;

    const criada = exigirSucesso(
      await reservas.criarReserva(ana.token, {
        produtoId: produto.id,
        quantidade: 2,
      }),
    );
    conferirReserva(criada, { ...esperado, quantidade: 2 });
    assertEquals(criada.tempoRestanteSegundos, 180);
    assertEquals(
      formatarRestante(restanteSegundos(iniciarContagem(criada, 0), 0)),
      "03:00",
    );
    assertEquals(await estoque(), 8);

    const lista = exigirSucesso(await reservas.listarReservas(ana.token));
    assertEquals(lista.map((item) => item.id), [criada.id]);
    const obtida = exigirSucesso(
      await reservas.obterReserva(criada.id, ana.token),
    );
    conferirReserva(obtida, { ...esperado, quantidade: 2 });
    assertEquals(obtida.criadaEm, criada.criadaEm);
    assert(obtida.tempoRestanteSegundos <= criada.tempoRestanteSegundos);

    const maior = exigirSucesso(
      await reservas.atualizarQuantidadeReserva(criada.id, ana.token, 5),
    );
    assertEquals(maior.quantidade, 5);
    assertEquals([maior.criadaEm, maior.expiraEm], [
      criada.criadaEm,
      criada.expiraEm,
    ]);
    assertEquals(await estoque(), 5);
    const menor = exigirSucesso(
      await reservas.atualizarQuantidadeReserva(criada.id, ana.token, 1),
    );
    assertEquals(menor.quantidade, 1);
    assertEquals(await estoque(), 9);
    exigirFalhaHttp(
      await reservas.atualizarQuantidadeReserva(criada.id, ana.token, 100),
      409,
    );
    assertEquals(await estoque(), 9);
    assertEquals(
      exigirSucesso(await reservas.obterReserva(criada.id, ana.token))
        .quantidade,
      1,
    );

    assertEquals(
      exigirSucesso(await reservas.cancelarReserva(criada.id, ana.token)),
      true,
    );
    assertEquals(await estoque(), 10);
    exigirIndisponivel(await reservas.obterReserva(criada.id, ana.token));
    exigirIndisponivel(await reservas.cancelarReserva(criada.id, ana.token));
    assertEquals(exigirSucesso(await reservas.listarReservas(ana.token)), []);

    assertEquals(eventosLogados(sse).length, eventosAntes);
    await esperarIgualAoBanco(ambiente.caminhoBanco, sse, "fim da jornada");
    assertEquals(ultimoLogados(sse).usuarios.map((usuario) => usuario.id), [
      adm.usuario.id,
      ana.usuario.id,
    ]);
  });
});

Deno.test("servidor real: regra 19 (10 → 8 → ADM define 50 → cancelar → 52) e o ADM reserva com as mesmas regras", async () => {
  await comJornada(async ({ operacoes, reservas }) => {
    const adm = await entrarComoAdm(operacoes);
    const ana = await cadastrarEEntrar(operacoes, "ana.s");
    const dados = { nome: "Produto S", descricao: "Exemplo", quantidade: 10 };
    const produto = exigirSucesso(
      await operacoes.criarProduto(adm.token, dados),
    );
    const estoque = async () =>
      exigirSucesso(await operacoes.lerProduto(produto.id, ana.token))
        .quantidade;

    const daAna = exigirSucesso(
      await reservas.criarReserva(ana.token, {
        produtoId: produto.id,
        quantidade: 2,
      }),
    );
    assertEquals(await estoque(), 8);
    exigirSucesso(
      await operacoes.atualizarProduto(produto.id, adm.token, {
        ...dados,
        quantidade: 50,
      }),
    );
    assertEquals(await estoque(), 50);
    assertEquals(
      exigirSucesso(await reservas.obterReserva(daAna.id, ana.token))
        .quantidade,
      2,
    );

    const doAdm = exigirSucesso(
      await reservas.criarReserva(adm.token, {
        produtoId: produto.id,
        quantidade: 3,
      }),
    );
    assertEquals(await estoque(), 47);
    exigirIndisponivel(await reservas.obterReserva(doAdm.id, ana.token));
    exigirIndisponivel(await reservas.obterReserva(daAna.id, adm.token));
    exigirIndisponivel(
      await reservas.atualizarQuantidadeReserva(doAdm.id, ana.token, 1),
    );
    exigirIndisponivel(await reservas.cancelarReserva(daAna.id, adm.token));
    assertEquals(
      exigirSucesso(await reservas.listarReservas(adm.token)).map((r) => r.id),
      [doAdm.id],
    );
    assertEquals(
      exigirSucesso(await reservas.listarReservas(ana.token)).map((r) => r.id),
      [daAna.id],
    );

    exigirSucesso(await reservas.cancelarReserva(doAdm.id, adm.token));
    assertEquals(await estoque(), 50);
    exigirSucesso(await reservas.cancelarReserva(daAna.id, ana.token));
    assertEquals(await estoque(), 52);
    exigirFalhaHttp(
      await reservas.criarReserva(ana.token, {
        produtoId: 999999,
        quantidade: 1,
      }),
      404,
    );
  });
});

Deno.test("servidor real: logout não cancela reserva; remover usuário com reserva ativa devolve o estoque e o tira da lista de logados", async () => {
  await comJornada(async ({ operacoes, reservas, sse, ambiente }) => {
    const adm = await entrarComoAdm(operacoes);
    const ana = await cadastrarEEntrar(operacoes, "ana.t");
    const bruno = await cadastrarEEntrar(operacoes, "bruno.t");
    await esperarLogados(
      sse,
      [adm.usuario.id, ana.usuario.id, bruno.usuario.id],
      "três logados",
    );
    const produto = exigirSucesso(
      await operacoes.criarProduto(adm.token, {
        nome: "Último Lote",
        descricao: "",
        quantidade: 10,
      }),
    );
    const estoque = async () =>
      exigirSucesso(await operacoes.lerProduto(produto.id, adm.token))
        .quantidade;
    const daAna = exigirSucesso(
      await reservas.criarReserva(ana.token, {
        produtoId: produto.id,
        quantidade: 1,
      }),
    );
    exigirSucesso(
      await reservas.criarReserva(bruno.token, {
        produtoId: produto.id,
        quantidade: 3,
      }),
    );
    assertEquals(await estoque(), 6);

    exigirSucesso(await operacoes.sair(ana.sessao.id, ana.token));
    await esperarLogados(
      sse,
      [adm.usuario.id, bruno.usuario.id],
      "Ana saiu",
    );
    const anaDeNovo = exigirSucesso(
      await operacoes.entrar({ email: ana.email, senha: "SenhaCliente1" }),
    );
    assertEquals(
      exigirSucesso(await reservas.listarReservas(anaDeNovo.token)).map((r) =>
        r.id
      ),
      [daAna.id],
    );

    exigirSucesso(await operacoes.excluirCadastro(bruno.usuario.id, adm.token));
    assertEquals(await estoque(), 9);
    exigirFalhaHttp(await reservas.listarReservas(bruno.token), 401);
    await esperarLogados(
      sse,
      [adm.usuario.id, ana.usuario.id],
      "Bruno removido",
    );
    await esperarIgualAoBanco(ambiente.caminhoBanco, sse, "após remoção");
  });
});
