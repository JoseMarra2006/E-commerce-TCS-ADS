import "./auxiliares/vigia-arquivos-reais.ts";
import { assert, assertEquals } from "@std/assert";
import {
  atualizarProduto,
  buscarProdutoPorId,
  criarProduto,
  listarProdutos,
} from "../src/modulos/produtos/repositorio-produtos.ts";
import {
  cancelarReserva,
  criarReserva,
} from "../src/modulos/reservas/repositorio-reservas.ts";
import {
  comBancoReservas,
  inserirProduto,
  inserirUsuario,
  instantaneoTabelas,
  INSTANTE_BASE_MS,
  lerTotalGravado,
} from "./auxiliares/ambiente-reservas.ts";

const EXPIRA_MS = INSTANTE_BASE_MS + 180_000;

Deno.test("leituras de produto devolvem o total menos as reservas ativas", () => {
  comBancoReservas((conexao) => {
    const ana = inserirUsuario(conexao, "Ana");
    const p1 = inserirProduto(conexao, 10, "Pista");
    const p2 = inserirProduto(conexao, 4, "Camarote");
    criarReserva(
      conexao,
      { usuarioId: ana, produtoId: p1, quantidade: 3 },
      INSTANTE_BASE_MS,
    );
    criarReserva(
      conexao,
      { usuarioId: ana, produtoId: p1, quantidade: 2 },
      INSTANTE_BASE_MS,
    );
    criarReserva(
      conexao,
      { usuarioId: ana, produtoId: p2, quantidade: 4 },
      INSTANTE_BASE_MS,
    );

    assertEquals(
      buscarProdutoPorId(conexao, p1, INSTANTE_BASE_MS)?.quantidade,
      5,
    );
    assertEquals(
      buscarProdutoPorId(conexao, p2, INSTANTE_BASE_MS)?.quantidade,
      0,
    );
    assertEquals(
      listarProdutos(conexao, INSTANTE_BASE_MS).map((
        produto,
      ) => [produto.id, produto.quantidade]),
      [[p1, 5], [p2, 0]],
    );
    assertEquals(lerTotalGravado(conexao, p1), 10);
    assertEquals(lerTotalGravado(conexao, p2), 4);
  });
});

Deno.test("a expiração devolve o estoque sem nenhuma escrita no banco", () => {
  comBancoReservas((conexao) => {
    const ana = inserirUsuario(conexao, "Ana");
    const produto = inserirProduto(conexao, 10);
    criarReserva(
      conexao,
      { usuarioId: ana, produtoId: produto, quantidade: 6 },
      INSTANTE_BASE_MS,
    );
    const antes = instantaneoTabelas(conexao);
    const mudancasAntes = conexao.prepare("SELECT total_changes() AS total;")
      .get();

    assertEquals(
      buscarProdutoPorId(conexao, produto, EXPIRA_MS - 1)?.quantidade,
      4,
    );
    assertEquals(
      buscarProdutoPorId(conexao, produto, EXPIRA_MS)?.quantidade,
      10,
    );
    assertEquals(listarProdutos(conexao, EXPIRA_MS + 60_000)[0].quantidade, 10);

    assertEquals(instantaneoTabelas(conexao), antes);
    assertEquals(
      conexao.prepare("SELECT total_changes() AS total;").get(),
      mudancasAntes,
    );
  });
});

Deno.test("exemplo do protocolo: 10 com reserva de 2 dá 8; ADM define 50; cancelar leva a 52", () => {
  comBancoReservas((conexao) => {
    const ana = inserirUsuario(conexao, "Ana");
    const produto = inserirProduto(conexao, 10);
    const resultado = criarReserva(
      conexao,
      { usuarioId: ana, produtoId: produto, quantidade: 2 },
      INSTANTE_BASE_MS,
    );
    assert(resultado.tipo === "criada");
    assertEquals(
      buscarProdutoPorId(conexao, produto, INSTANTE_BASE_MS)?.quantidade,
      8,
    );

    const definido = atualizarProduto(
      conexao,
      produto,
      { quantidade: 50 },
      INSTANTE_BASE_MS,
    );
    assertEquals(definido?.quantidade, 50);
    assertEquals(lerTotalGravado(conexao, produto), 52);
    assertEquals(
      buscarProdutoPorId(conexao, produto, INSTANTE_BASE_MS)?.quantidade,
      50,
    );

    assertEquals(
      cancelarReserva(conexao, resultado.reserva.id, ana, INSTANTE_BASE_MS),
      { tipo: "cancelada" },
    );
    assertEquals(
      buscarProdutoPorId(conexao, produto, INSTANTE_BASE_MS)?.quantidade,
      52,
    );
  });
});

Deno.test("o mesmo exemplo com expiração em vez de cancelamento também leva a 52", () => {
  comBancoReservas((conexao) => {
    const ana = inserirUsuario(conexao, "Ana");
    const produto = inserirProduto(conexao, 10);
    criarReserva(
      conexao,
      { usuarioId: ana, produtoId: produto, quantidade: 2 },
      INSTANTE_BASE_MS,
    );
    atualizarProduto(
      conexao,
      produto,
      { quantidade: 50 },
      INSTANTE_BASE_MS + 1000,
    );
    assertEquals(
      buscarProdutoPorId(conexao, produto, EXPIRA_MS)?.quantidade,
      52,
    );
  });
});

Deno.test("o disponível pode passar de 1.000.000 quando uma reserva volta ao estoque", () => {
  comBancoReservas((conexao) => {
    const ana = inserirUsuario(conexao, "Ana");
    const produto = inserirProduto(conexao, 1000000);
    const resultado = criarReserva(
      conexao,
      { usuarioId: ana, produtoId: produto, quantidade: 5 },
      INSTANTE_BASE_MS,
    );
    assert(resultado.tipo === "criada");
    atualizarProduto(
      conexao,
      produto,
      { quantidade: 1000000 },
      INSTANTE_BASE_MS,
    );
    assertEquals(lerTotalGravado(conexao, produto), 1000005);
    cancelarReserva(conexao, resultado.reserva.id, ana, INSTANTE_BASE_MS);
    assertEquals(
      buscarProdutoPorId(conexao, produto, INSTANTE_BASE_MS)?.quantidade,
      1000005,
    );
  });
});

Deno.test("PUT e PATCH do ADM com reserva ativa gravam total = desejado + ativas; sem quantidade o total não muda", () => {
  comBancoReservas((conexao) => {
    const ana = inserirUsuario(conexao, "Ana");
    const produto = inserirProduto(conexao, 10);
    criarReserva(
      conexao,
      { usuarioId: ana, produtoId: produto, quantidade: 3 },
      INSTANTE_BASE_MS,
    );

    const substituido = atualizarProduto(
      conexao,
      produto,
      { nome: "Pista Premium", descricao: "", quantidade: 0 },
      INSTANTE_BASE_MS,
    );
    assertEquals(substituido?.quantidade, 0);
    assertEquals(substituido?.nome, "Pista Premium");
    assertEquals(lerTotalGravado(conexao, produto), 3);

    const soNome = atualizarProduto(
      conexao,
      produto,
      { nome: "Pista" },
      INSTANTE_BASE_MS,
    );
    assertEquals(soNome?.quantidade, 0);
    assertEquals(lerTotalGravado(conexao, produto), 3);

    const parcial = atualizarProduto(
      conexao,
      produto,
      { quantidade: 7 },
      INSTANTE_BASE_MS,
    );
    assertEquals(parcial?.quantidade, 7);
    assertEquals(lerTotalGravado(conexao, produto), 10);
  });
});

Deno.test("a escrita do ADM ignora reservas já expiradas ao calcular o total", () => {
  comBancoReservas((conexao) => {
    const ana = inserirUsuario(conexao, "Ana");
    const produto = inserirProduto(conexao, 10);
    criarReserva(
      conexao,
      { usuarioId: ana, produtoId: produto, quantidade: 4 },
      INSTANTE_BASE_MS,
    );
    atualizarProduto(conexao, produto, { quantidade: 20 }, EXPIRA_MS);
    assertEquals(lerTotalGravado(conexao, produto), 20);
    assertEquals(
      buscarProdutoPorId(conexao, produto, EXPIRA_MS)?.quantidade,
      20,
    );
  });
});

Deno.test("sem reservas, criar, ler, listar e atualizar produto se comportam como antes", () => {
  comBancoReservas((conexao) => {
    const criado = criarProduto(conexao, {
      nome: "Boné",
      descricao: "Azul",
      quantidade: 15,
    });
    assertEquals(criado.quantidade, 15);
    assertEquals(lerTotalGravado(conexao, criado.id), 15);
    assertEquals(buscarProdutoPorId(conexao, criado.id)?.quantidade, 15);
    assertEquals(listarProdutos(conexao).map((produto) => produto.quantidade), [
      15,
    ]);
    assertEquals(
      atualizarProduto(conexao, criado.id, { quantidade: 4 })?.quantidade,
      4,
    );
    assertEquals(lerTotalGravado(conexao, criado.id), 4);
    assertEquals(atualizarProduto(conexao, 999, { quantidade: 4 }), undefined);
  });
});

Deno.test("o relógio injetado define criado_em e atualizado_em do produto", () => {
  comBancoReservas((conexao) => {
    const criado = criarProduto(
      conexao,
      { nome: "Boné", descricao: "", quantidade: 1 },
      INSTANTE_BASE_MS,
    );
    assertEquals(criado.criadoEm, "2026-11-25T18:30:00.000Z");
    assertEquals(criado.atualizadoEm, "2026-11-25T18:30:00.000Z");
    const atualizado = atualizarProduto(
      conexao,
      criado.id,
      { nome: "Chapéu" },
      INSTANTE_BASE_MS + 1500,
    );
    assertEquals(atualizado?.criadoEm, "2026-11-25T18:30:00.000Z");
    assertEquals(atualizado?.atualizadoEm, "2026-11-25T18:30:01.500Z");
  });
});
