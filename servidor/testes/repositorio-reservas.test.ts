import "./auxiliares/vigia-arquivos-reais.ts";
import { assert, assertEquals } from "@std/assert";
import type { ConexaoBanco } from "../src/banco/conexao.ts";
import {
  atualizarProduto,
  buscarProdutoPorId,
  excluirProduto,
} from "../src/modulos/produtos/repositorio-produtos.ts";
import {
  atualizarQuantidadeReserva,
  buscarReservaDoUsuario,
  cancelarReserva,
  criarReserva,
  listarReservasAtivasDoUsuario,
  obterEstoqueDisponivel,
  removerReservasExpiradas,
} from "../src/modulos/reservas/repositorio-reservas.ts";
import type { ReservaRegistro } from "../src/modulos/reservas/tipos-reservas.ts";
import {
  comBancoReservas,
  contarReservas,
  inserirProduto,
  inserirUsuario,
  INSTANTE_BASE_MS,
  lerTotalGravado,
} from "./auxiliares/ambiente-reservas.ts";

const EXPIRA_MS = INSTANTE_BASE_MS + 180_000;

function reservar(
  conexao: ConexaoBanco,
  usuarioId: number,
  produtoId: number,
  quantidade: number,
  agoraMs = INSTANTE_BASE_MS,
): ReservaRegistro {
  const resultado = criarReserva(
    conexao,
    { usuarioId, produtoId, quantidade },
    agoraMs,
  );
  assert(
    resultado.tipo === "criada",
    `esperava criada, veio ${resultado.tipo}`,
  );
  return resultado.reserva;
}

function disponivel(
  conexao: ConexaoBanco,
  produtoId: number,
  agoraMs = INSTANTE_BASE_MS,
): number | undefined {
  return obterEstoqueDisponivel(conexao, produtoId, agoraMs);
}

Deno.test("criarReserva devolve o formato de domínio completo e desconta o estoque", () => {
  comBancoReservas((conexao) => {
    const ana = inserirUsuario(conexao, "Ana");
    const produto = inserirProduto(conexao, 10);
    const resultado = criarReserva(
      conexao,
      { usuarioId: ana, produtoId: produto, quantidade: 2 },
      INSTANTE_BASE_MS + 750,
    );
    assertEquals(resultado, {
      tipo: "criada",
      reserva: {
        id: 1,
        usuarioId: ana,
        produto: {
          id: produto,
          nome: "Camarote Sexta",
          descricao: "Camarote com 4 lugares",
        },
        quantidade: 2,
        criadaEmSegundos: INSTANTE_BASE_MS / 1000,
        expiraEmSegundos: INSTANTE_BASE_MS / 1000 + 180,
        criadaEm: "2026-11-25T18:30:00Z",
        expiraEm: "2026-11-25T18:33:00Z",
        tempoRestanteSegundos: 180,
      },
    });
    assertEquals(disponivel(conexao, produto), 8);
    assertEquals(lerTotalGravado(conexao, produto), 10);
  });
});

Deno.test("criarReserva com produto inexistente não grava nada", () => {
  comBancoReservas((conexao) => {
    const ana = inserirUsuario(conexao, "Ana");
    assertEquals(
      criarReserva(
        conexao,
        { usuarioId: ana, produtoId: 99, quantidade: 1 },
        INSTANTE_BASE_MS,
      ),
      { tipo: "produto_inexistente" },
    );
    assertEquals(contarReservas(conexao), 0);
  });
});

Deno.test("criarReserva com estoque insuficiente não grava nada, inclusive com estoque 0", () => {
  comBancoReservas((conexao) => {
    const ana = inserirUsuario(conexao, "Ana");
    const pouco = inserirProduto(conexao, 3);
    const zerado = inserirProduto(conexao, 0);
    assertEquals(
      criarReserva(
        conexao,
        { usuarioId: ana, produtoId: pouco, quantidade: 4 },
        INSTANTE_BASE_MS,
      ),
      { tipo: "estoque_insuficiente" },
    );
    assertEquals(
      criarReserva(
        conexao,
        { usuarioId: ana, produtoId: zerado, quantidade: 1 },
        INSTANTE_BASE_MS,
      ),
      { tipo: "estoque_insuficiente" },
    );
    assertEquals(contarReservas(conexao), 0);
    assertEquals(disponivel(conexao, pouco), 3);
    assertEquals(disponivel(conexao, zerado), 0);
  });
});

Deno.test("criarReserva aceita exatamente o disponível e o seguinte já é insuficiente", () => {
  comBancoReservas((conexao) => {
    const ana = inserirUsuario(conexao, "Ana");
    const bia = inserirUsuario(conexao, "Bia");
    const produto = inserirProduto(conexao, 5);
    reservar(conexao, ana, produto, 2);
    reservar(conexao, bia, produto, 3);
    assertEquals(disponivel(conexao, produto), 0);
    assertEquals(
      criarReserva(
        conexao,
        { usuarioId: ana, produtoId: produto, quantidade: 1 },
        INSTANTE_BASE_MS,
      ),
      { tipo: "estoque_insuficiente" },
    );
  });
});

Deno.test("cada criarReserva é independente, mesmo para o mesmo produto e usuário", () => {
  comBancoReservas((conexao) => {
    const ana = inserirUsuario(conexao, "Ana");
    const produto = inserirProduto(conexao, 10);
    const primeira = reservar(conexao, ana, produto, 1);
    const segunda = reservar(conexao, ana, produto, 1, INSTANTE_BASE_MS + 4000);
    assert(segunda.id > primeira.id);
    assertEquals(segunda.criadaEm, "2026-11-25T18:30:04Z");
    assertEquals(disponivel(conexao, produto, INSTANTE_BASE_MS + 4000), 8);
  });
});

Deno.test("buscarReservaDoUsuario: dono vê; outro usuário, inexistente e expirada dão undefined", () => {
  comBancoReservas((conexao) => {
    const ana = inserirUsuario(conexao, "Ana");
    const bia = inserirUsuario(conexao, "Bia");
    const produto = inserirProduto(conexao, 10);
    const reserva = reservar(conexao, ana, produto, 2);

    const lida = buscarReservaDoUsuario(
      conexao,
      reserva.id,
      ana,
      INSTANTE_BASE_MS + 30_500,
    );
    assertEquals(lida?.quantidade, 2);
    assertEquals(lida?.tempoRestanteSegundos, 150);
    assertEquals(lida?.criadaEm, reserva.criadaEm);
    assertEquals(lida?.expiraEm, reserva.expiraEm);

    assertEquals(
      buscarReservaDoUsuario(conexao, reserva.id, bia, INSTANTE_BASE_MS),
      undefined,
    );
    assertEquals(
      buscarReservaDoUsuario(conexao, 999, ana, INSTANTE_BASE_MS),
      undefined,
    );
    assertEquals(
      buscarReservaDoUsuario(conexao, reserva.id, ana, EXPIRA_MS - 1)
        ?.tempoRestanteSegundos,
      1,
    );
    assertEquals(
      buscarReservaDoUsuario(conexao, reserva.id, ana, EXPIRA_MS),
      undefined,
    );
  });
});

Deno.test("listarReservasAtivasDoUsuario: só do dono, só ativas, em ordem de id, vazia quando não há", () => {
  comBancoReservas((conexao) => {
    const ana = inserirUsuario(conexao, "Ana");
    const bia = inserirUsuario(conexao, "Bia");
    const p1 = inserirProduto(conexao, 10, "Pista");
    const p2 = inserirProduto(conexao, 10, "Camarote");
    const antiga = reservar(conexao, ana, p1, 1);
    reservar(conexao, bia, p1, 1, INSTANTE_BASE_MS + 10_000);
    const b = reservar(conexao, ana, p2, 2, INSTANTE_BASE_MS + 60_000);
    const c = reservar(conexao, ana, p1, 3, INSTANTE_BASE_MS + 90_000);

    assertEquals(
      listarReservasAtivasDoUsuario(conexao, ana, INSTANTE_BASE_MS + 90_000)
        .map((reserva) => reserva.id),
      [antiga.id, b.id, c.id],
    );
    assertEquals(
      listarReservasAtivasDoUsuario(conexao, ana, EXPIRA_MS).map((reserva) =>
        reserva.id
      ),
      [b.id, c.id],
    );
    assertEquals(
      listarReservasAtivasDoUsuario(conexao, bia, INSTANTE_BASE_MS + 10_000)
        .map((reserva) => reserva.usuarioId),
      [bia],
    );
    assertEquals(
      listarReservasAtivasDoUsuario(conexao, ana, INSTANTE_BASE_MS + 999_000),
      [],
    );
    assertEquals(
      listarReservasAtivasDoUsuario(conexao, 999, INSTANTE_BASE_MS),
      [],
    );
  });
});

Deno.test("atualizarQuantidadeReserva reduz e devolve a diferença ao estoque, sem renovar o prazo", () => {
  comBancoReservas((conexao) => {
    const ana = inserirUsuario(conexao, "Ana");
    const produto = inserirProduto(conexao, 10);
    const reserva = reservar(conexao, ana, produto, 5);
    const resultado = atualizarQuantidadeReserva(
      conexao,
      { reservaId: reserva.id, usuarioId: ana, quantidade: 2 },
      INSTANTE_BASE_MS + 60_000,
    );
    assert(resultado.tipo === "atualizada");
    assertEquals(resultado.reserva.quantidade, 2);
    assertEquals(resultado.reserva.criadaEm, reserva.criadaEm);
    assertEquals(resultado.reserva.expiraEm, reserva.expiraEm);
    assertEquals(resultado.reserva.tempoRestanteSegundos, 120);
    assertEquals(disponivel(conexao, produto, INSTANTE_BASE_MS + 60_000), 8);
  });
});

Deno.test("atualizarQuantidadeReserva aumenta com estoque e recusa sem estoque, sem mudar nada", () => {
  comBancoReservas((conexao) => {
    const ana = inserirUsuario(conexao, "Ana");
    const produto = inserirProduto(conexao, 10);
    const reserva = reservar(conexao, ana, produto, 2);
    const aumento = atualizarQuantidadeReserva(
      conexao,
      { reservaId: reserva.id, usuarioId: ana, quantidade: 3 },
      INSTANTE_BASE_MS,
    );
    assert(aumento.tipo === "atualizada");
    assertEquals(disponivel(conexao, produto), 7);

    const aoLimite = atualizarQuantidadeReserva(
      conexao,
      { reservaId: reserva.id, usuarioId: ana, quantidade: 10 },
      INSTANTE_BASE_MS,
    );
    assert(aoLimite.tipo === "atualizada");
    assertEquals(disponivel(conexao, produto), 0);

    assertEquals(
      atualizarQuantidadeReserva(
        conexao,
        { reservaId: reserva.id, usuarioId: ana, quantidade: 11 },
        INSTANTE_BASE_MS,
      ),
      { tipo: "estoque_insuficiente" },
    );
    assertEquals(
      buscarReservaDoUsuario(conexao, reserva.id, ana, INSTANTE_BASE_MS)
        ?.quantidade,
      10,
    );
    assertEquals(disponivel(conexao, produto), 0);
  });
});

Deno.test("atualizarQuantidadeReserva com a mesma quantidade é sucesso sem mudança", () => {
  comBancoReservas((conexao) => {
    const ana = inserirUsuario(conexao, "Ana");
    const produto = inserirProduto(conexao, 2);
    const reserva = reservar(conexao, ana, produto, 2);
    const resultado = atualizarQuantidadeReserva(
      conexao,
      { reservaId: reserva.id, usuarioId: ana, quantidade: 2 },
      INSTANTE_BASE_MS + 1000,
    );
    assert(resultado.tipo === "atualizada");
    assertEquals(resultado.reserva.quantidade, 2);
    assertEquals(resultado.reserva.tempoRestanteSegundos, 179);
    assertEquals(disponivel(conexao, produto), 0);
  });
});

Deno.test("atualizarQuantidadeReserva de outra pessoa, inexistente ou expirada dá nao_encontrada", () => {
  comBancoReservas((conexao) => {
    const ana = inserirUsuario(conexao, "Ana");
    const bia = inserirUsuario(conexao, "Bia");
    const produto = inserirProduto(conexao, 10);
    const reserva = reservar(conexao, ana, produto, 2);
    for (
      const [reservaId, usuarioId, agora] of [
        [reserva.id, bia, INSTANTE_BASE_MS],
        [999, ana, INSTANTE_BASE_MS],
        [reserva.id, ana, EXPIRA_MS],
      ]
    ) {
      assertEquals(
        atualizarQuantidadeReserva(
          conexao,
          { reservaId, usuarioId, quantidade: 1 },
          agora,
        ),
        { tipo: "nao_encontrada" },
      );
    }
    assertEquals(
      buscarReservaDoUsuario(conexao, reserva.id, ana, INSTANTE_BASE_MS)
        ?.quantidade,
      2,
    );
  });
});

Deno.test("cancelarReserva devolve o estoque; repetir, outro usuário ou expirada dão nao_encontrada", () => {
  comBancoReservas((conexao) => {
    const ana = inserirUsuario(conexao, "Ana");
    const bia = inserirUsuario(conexao, "Bia");
    const produto = inserirProduto(conexao, 10);
    const reserva = reservar(conexao, ana, produto, 4);
    const daBia = reservar(conexao, bia, produto, 1);

    assertEquals(
      cancelarReserva(conexao, daBia.id, ana, INSTANTE_BASE_MS),
      { tipo: "nao_encontrada" },
    );
    assertEquals(disponivel(conexao, produto), 5);
    assertEquals(
      cancelarReserva(conexao, reserva.id, ana, INSTANTE_BASE_MS),
      { tipo: "cancelada" },
    );
    assertEquals(disponivel(conexao, produto), 9);
    assertEquals(
      cancelarReserva(conexao, reserva.id, ana, INSTANTE_BASE_MS),
      { tipo: "nao_encontrada" },
    );
    assertEquals(
      cancelarReserva(conexao, daBia.id, bia, EXPIRA_MS),
      { tipo: "nao_encontrada" },
    );
    assertEquals(disponivel(conexao, produto, EXPIRA_MS), 10);
  });
});

Deno.test("removerReservasExpiradas apaga só as expiradas e não muda o disponível", () => {
  comBancoReservas((conexao) => {
    const ana = inserirUsuario(conexao, "Ana");
    const produto = inserirProduto(conexao, 10);
    reservar(conexao, ana, produto, 1);
    const recente = reservar(
      conexao,
      ana,
      produto,
      2,
      INSTANTE_BASE_MS + 100_000,
    );
    const agora = EXPIRA_MS + 5;
    const antes = disponivel(conexao, produto, agora);
    assertEquals(removerReservasExpiradas(conexao, agora), 1);
    assertEquals(contarReservas(conexao), 1);
    assertEquals(disponivel(conexao, produto, agora), antes);
    assertEquals(antes, 8);
    assertEquals(
      buscarReservaDoUsuario(conexao, recente.id, ana, agora)?.quantidade,
      2,
    );
    assertEquals(removerReservasExpiradas(conexao, agora), 0);
  });
});

Deno.test("excluir o usuário e o produto apaga as reservas pela cascata e devolve o estoque", () => {
  comBancoReservas((conexao) => {
    const ana = inserirUsuario(conexao, "Ana");
    const bia = inserirUsuario(conexao, "Bia");
    const p1 = inserirProduto(conexao, 10);
    const p2 = inserirProduto(conexao, 10);
    reservar(conexao, ana, p1, 3);
    reservar(conexao, ana, p2, 4);
    reservar(conexao, bia, p1, 2);
    reservar(conexao, bia, p2, 1);

    conexao.prepare("DELETE FROM usuarios WHERE id = ?;").run(ana);
    assertEquals(contarReservas(conexao), 2);
    assertEquals(disponivel(conexao, p1), 8);
    assertEquals(disponivel(conexao, p2), 9);

    assert(excluirProduto(conexao, p1));
    assertEquals(contarReservas(conexao), 1);
    assertEquals(disponivel(conexao, p1), undefined);
    assertEquals(disponivel(conexao, p2), 9);
    assertEquals(
      listarReservasAtivasDoUsuario(conexao, bia, INSTANTE_BASE_MS).map((
        reserva,
      ) => reserva.produto.id),
      [p2],
    );
    assertEquals(
      listarReservasAtivasDoUsuario(conexao, ana, INSTANTE_BASE_MS),
      [],
    );
  });
});

Deno.test("excluir o produto ou o usuário apaga as reservas em cascata", () => {
  comBancoReservas((conexao) => {
    const ana = inserirUsuario(conexao, "Ana");
    const bia = inserirUsuario(conexao, "Bia");
    const p1 = inserirProduto(conexao, 10);
    const p2 = inserirProduto(conexao, 10);
    reservar(conexao, ana, p1, 3);
    reservar(conexao, bia, p2, 2);
    assert(excluirProduto(conexao, p1));
    assertEquals(
      listarReservasAtivasDoUsuario(conexao, ana, INSTANTE_BASE_MS),
      [],
    );
    conexao.prepare("DELETE FROM usuarios WHERE id = ?;").run(bia);
    assertEquals(contarReservas(conexao), 0);
    assertEquals(disponivel(conexao, p2), 10);
  });
});

Deno.test("a reserva mostra os dados atuais do produto depois que o ADM o renomeia", () => {
  comBancoReservas((conexao) => {
    const ana = inserirUsuario(conexao, "Ana");
    const produto = inserirProduto(conexao, 10);
    const reserva = reservar(conexao, ana, produto, 1);
    atualizarProduto(
      conexao,
      produto,
      { nome: "Camarote Sábado", descricao: "Novo texto" },
      INSTANTE_BASE_MS,
    );
    assertEquals(
      buscarReservaDoUsuario(conexao, reserva.id, ana, INSTANTE_BASE_MS)
        ?.produto,
      { id: produto, nome: "Camarote Sábado", descricao: "Novo texto" },
    );
    assertEquals(
      listarReservasAtivasDoUsuario(conexao, ana, INSTANTE_BASE_MS)[0].produto
        .nome,
      "Camarote Sábado",
    );
    assertEquals(
      buscarProdutoPorId(conexao, produto, INSTANTE_BASE_MS)?.quantidade,
      9,
    );
  });
});

Deno.test("criarReserva limpa as reservas expiradas do mesmo produto, sem mexer em outros", () => {
  comBancoReservas((conexao) => {
    const ana = inserirUsuario(conexao, "Ana");
    const p1 = inserirProduto(conexao, 10);
    const p2 = inserirProduto(conexao, 10);
    reservar(conexao, ana, p1, 1);
    reservar(conexao, ana, p2, 1);
    reservar(conexao, ana, p1, 1, EXPIRA_MS + 1);
    const restantes = conexao
      .prepare("SELECT produto_id FROM reservas ORDER BY id;")
      .all()
      .map((linha) => linha.produto_id);
    assertEquals(restantes, [p2, p1]);
  });
});
