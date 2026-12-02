import { assert, assertEquals, assertNotEquals } from "@std/assert";
import type { ConexaoServidor } from "../../cliente/src/api/cliente-http.ts";
import {
  criarClienteDeTeste,
  exigirSucesso,
  iniciarIntermediario,
  iniciarServidorReal,
} from "../auxiliares/ambiente.ts";
import { entrarComoAdm, exigirFalhaHttp } from "../auxiliares/alvos-cliente.ts";
import {
  iniciarServidorColega,
  type RecebidoColega,
} from "../colega-simulado/servidor-colega.ts";

Deno.test("dois servidores ao mesmo tempo: o mesmo cliente alterna entre o real e o colega com sessões, tokens e reservas independentes", async () => {
  const real = await iniciarServidorReal();
  const recebidosColega: RecebidoColega[] = [];
  const colega = await iniciarServidorColega("correto", undefined, {
    aoReceber: (recebido) => recebidosColega.push(recebido),
  });
  const intermediario = await iniciarIntermediario();
  const conexaoReal: ConexaoServidor = { ip: "127.0.0.1", porta: real.porta };
  const conexaoColega: ConexaoServidor = {
    ip: "127.0.0.1",
    porta: colega.porta,
  };
  let conexao = conexaoReal;
  const { operacoes, reservas, pedidos } = criarClienteDeTeste(
    intermediario.porta,
    () => conexao,
  );
  try {
    const admReal = await entrarComoAdm(operacoes);
    const produtoReal = exigirSucesso(
      await operacoes.criarProduto(admReal.token, {
        nome: "Produto do Real",
        descricao: "real",
        quantidade: 10,
      }),
    );

    conexao = conexaoColega;
    const admColega = await entrarComoAdm(operacoes);
    assertNotEquals(admColega.token, admReal.token);
    assertNotEquals(admColega.usuario.id, admReal.usuario.id);
    const produtoColega = exigirSucesso(
      await operacoes.criarProduto(admColega.token, {
        nome: "Produto do Colega",
        descricao: "colega",
        quantidade: 5,
      }),
    );
    assertEquals(produtoColega.id, produtoReal.id);

    conexao = conexaoReal;
    const reservaReal = exigirSucesso(
      await reservas.criarReserva(admReal.token, {
        produtoId: produtoReal.id,
        quantidade: 2,
      }),
    );
    conexao = conexaoColega;
    const reservaColega = exigirSucesso(
      await reservas.criarReserva(admColega.token, {
        produtoId: produtoColega.id,
        quantidade: 1,
      }),
    );
    assertEquals(reservaColega.id, reservaReal.id);
    assertEquals(reservaColega.produto.nome, "Produto do Colega");

    conexao = conexaoReal;
    assertEquals(
      exigirSucesso(await reservas.listarReservas(admReal.token)).map((r) => [
        r.id,
        r.produto.nome,
        r.quantidade,
      ]),
      [[reservaReal.id, "Produto do Real", 2]],
    );
    assertEquals(
      exigirSucesso(await operacoes.lerProduto(produtoReal.id, admReal.token))
        .quantidade,
      8,
    );

    conexao = conexaoColega;
    assertEquals(
      exigirSucesso(await reservas.listarReservas(admColega.token)).map((r) => [
        r.id,
        r.produto.nome,
        r.quantidade,
      ]),
      [[reservaColega.id, "Produto do Colega", 1]],
    );
    exigirSucesso(
      await reservas.atualizarQuantidadeReserva(
        reservaColega.id,
        admColega.token,
        4,
      ),
    );
    exigirSucesso(
      await reservas.cancelarReserva(reservaColega.id, admColega.token),
    );
    assertEquals(
      exigirSucesso(
        await operacoes.lerProduto(produtoColega.id, admColega.token),
      ).quantidade,
      5,
    );
    exigirFalhaHttp(
      await reservas.obterReserva(reservaColega.id, admColega.token),
      403,
    );

    conexao = conexaoReal;
    const aindaAtiva = exigirSucesso(
      await reservas.obterReserva(reservaReal.id, admReal.token),
    );
    assertEquals(aindaAtiva.quantidade, 2);
    assertEquals(aindaAtiva.produto.nome, "Produto do Real");
    assertEquals(
      exigirSucesso(await operacoes.lerProduto(produtoReal.id, admReal.token))
        .quantidade,
      8,
    );
    exigirSucesso(
      await reservas.cancelarReserva(reservaReal.id, admReal.token),
    );
    assertEquals(
      exigirSucesso(await operacoes.lerProduto(produtoReal.id, admReal.token))
        .quantidade,
      10,
    );

    assert(pedidos.length >= 16);
    for (const pedido of pedidos) {
      const permitidos = pedido.porta === real.porta
        ? [null, admReal.token]
        : [null, admColega.token];
      assert(
        pedido.porta === real.porta || pedido.porta === colega.porta,
        `porta inesperada ${pedido.porta}`,
      );
      assert(
        permitidos.includes(pedido.token),
        `token trocado em ${pedido.metodo} ${pedido.caminho} para a porta ${pedido.porta}`,
      );
    }
    const autorizacoesNoColega = new Set(
      recebidosColega.map((recebido) => recebido.autorizacao),
    );
    assertEquals(
      [...autorizacoesNoColega].sort(),
      [`Bearer ${admColega.token}`, null].sort(),
    );
    assertEquals(
      recebidosColega.length,
      pedidos.filter((pedido) => pedido.porta === colega.porta).length,
    );
  } finally {
    await intermediario.encerrar();
    await colega.encerrar();
    await real.encerrar();
  }
});
