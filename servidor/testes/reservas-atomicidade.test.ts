import "./auxiliares/vigia-arquivos-reais.ts";
import { assertEquals, assertThrows } from "@std/assert";
import { abrirConexao, fecharConexao } from "../src/banco/conexao.ts";
import { classificarErroBanco } from "../src/banco/erros.ts";
import {
  atualizarQuantidadeReserva,
  criarReserva,
  obterEstoqueDisponivel,
} from "../src/modulos/reservas/repositorio-reservas.ts";
import {
  comBancoReservas,
  contarReservas,
  inserirProduto,
  inserirUsuario,
  INSTANTE_BASE_MS,
} from "./auxiliares/ambiente-reservas.ts";

Deno.test("duas conexões disputam o último item em sequência: a primeira confirma e a segunda vê 0", () => {
  comBancoReservas((conexaoA, caminho) => {
    const ana = inserirUsuario(conexaoA, "Ana");
    const bia = inserirUsuario(conexaoA, "Bia");
    const produto = inserirProduto(conexaoA, 1);
    const conexaoB = abrirConexao(caminho);
    try {
      assertEquals(
        obterEstoqueDisponivel(conexaoB, produto, INSTANTE_BASE_MS),
        1,
      );
      const primeira = criarReserva(
        conexaoA,
        { usuarioId: ana, produtoId: produto, quantidade: 1 },
        INSTANTE_BASE_MS,
      );
      assertEquals(primeira.tipo, "criada");
      assertEquals(
        obterEstoqueDisponivel(conexaoB, produto, INSTANTE_BASE_MS),
        0,
      );
      assertEquals(
        criarReserva(
          conexaoB,
          { usuarioId: bia, produtoId: produto, quantidade: 1 },
          INSTANTE_BASE_MS,
        ),
        { tipo: "estoque_insuficiente" },
      );
      assertEquals(contarReservas(conexaoA), 1);
    } finally {
      fecharConexao(conexaoB);
    }
  });
});

Deno.test("enquanto uma conexão segura a escrita, a reserva da outra é recusada como ocupada e não grava nada", () => {
  comBancoReservas((conexaoA, caminho) => {
    const ana = inserirUsuario(conexaoA, "Ana");
    const bia = inserirUsuario(conexaoA, "Bia");
    const produto = inserirProduto(conexaoA, 1);
    const conexaoB = abrirConexao(caminho);
    try {
      conexaoB.exec("PRAGMA busy_timeout = 0;");
      conexaoA.exec("BEGIN IMMEDIATE;");
      conexaoA
        .prepare(
          "INSERT INTO reservas (usuario_id, produto_id, quantidade, criada_em, expira_em) VALUES (?, ?, 1, ?, ?);",
        )
        .run(
          ana,
          produto,
          INSTANTE_BASE_MS / 1000,
          INSTANTE_BASE_MS / 1000 + 180,
        );

      const erro = assertThrows(() =>
        criarReserva(
          conexaoB,
          { usuarioId: bia, produtoId: produto, quantidade: 1 },
          INSTANTE_BASE_MS,
        )
      );
      assertEquals(classificarErroBanco(erro).tipo, "ocupado");

      conexaoA.exec("COMMIT;");
      assertEquals(
        criarReserva(
          conexaoB,
          { usuarioId: bia, produtoId: produto, quantidade: 1 },
          INSTANTE_BASE_MS,
        ),
        { tipo: "estoque_insuficiente" },
      );
      assertEquals(contarReservas(conexaoA), 1);
      assertEquals(
        obterEstoqueDisponivel(conexaoB, produto, INSTANTE_BASE_MS),
        0,
      );
    } finally {
      fecharConexao(conexaoB);
    }
  });
});

Deno.test("aumentos alternados por duas conexões nunca passam do estoque", () => {
  comBancoReservas((conexaoA, caminho) => {
    const ana = inserirUsuario(conexaoA, "Ana");
    const bia = inserirUsuario(conexaoA, "Bia");
    const produto = inserirProduto(conexaoA, 6);
    const conexaoB = abrirConexao(caminho);
    try {
      const daAna = criarReserva(
        conexaoA,
        { usuarioId: ana, produtoId: produto, quantidade: 1 },
        INSTANTE_BASE_MS,
      );
      const daBia = criarReserva(
        conexaoB,
        { usuarioId: bia, produtoId: produto, quantidade: 1 },
        INSTANTE_BASE_MS,
      );
      if (daAna.tipo !== "criada" || daBia.tipo !== "criada") {
        throw new Error("as reservas iniciais deveriam ter sido criadas");
      }
      const resultados: string[] = [];
      for (let quantidade = 2; quantidade <= 5; quantidade++) {
        resultados.push(
          atualizarQuantidadeReserva(
            conexaoA,
            { reservaId: daAna.reserva.id, usuarioId: ana, quantidade },
            INSTANTE_BASE_MS,
          ).tipo,
        );
        resultados.push(
          atualizarQuantidadeReserva(
            conexaoB,
            { reservaId: daBia.reserva.id, usuarioId: bia, quantidade },
            INSTANTE_BASE_MS,
          ).tipo,
        );
      }
      assertEquals(resultados, [
        "atualizada",
        "atualizada",
        "atualizada",
        "atualizada",
        "estoque_insuficiente",
        "estoque_insuficiente",
        "estoque_insuficiente",
        "estoque_insuficiente",
      ]);
      assertEquals(
        obterEstoqueDisponivel(conexaoA, produto, INSTANTE_BASE_MS),
        0,
      );
    } finally {
      fecharConexao(conexaoB);
    }
  });
});
