import "./auxiliares/vigia-arquivos-reais.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import {
  abrirConexao,
  type ConexaoBanco,
  fecharConexao,
} from "../src/banco/conexao.ts";
import {
  consultarEstoque,
  type LeituraEstoque,
} from "../src/estoque/consulta-estoque.ts";
import { LeitorEstoqueSomenteLeitura } from "../src/estoque/leitor-estoque.ts";
import { abrirConexaoSomenteLeitura } from "../src/logados/consulta-usuarios-logados.ts";
import { obterEstoqueDisponivel } from "../src/modulos/produtos/estoque-produtos.ts";
import { atualizarProduto } from "../src/modulos/produtos/repositorio-produtos.ts";
import {
  cancelarReserva,
  criarReserva,
} from "../src/modulos/reservas/repositorio-reservas.ts";
import { DURACAO_RESERVA_SEGUNDOS } from "../src/modulos/reservas/tempo-reservas.ts";
import {
  comBancoReservas,
  inserirProduto,
  inserirUsuario,
  INSTANTE_BASE_MS,
} from "./auxiliares/ambiente-reservas.ts";

function conferirInvariante(leitura: LeituraEstoque): void {
  for (const linha of leitura.produtos) {
    assertEquals(linha.disponivel, linha.total - linha.reservado, linha.nome);
    assert(linha.disponivel >= 0, linha.nome);
  }
  assertEquals(
    leitura.totais.disponivel,
    leitura.totais.estoqueTotal - leitura.totais.unidadesReservadas,
  );
}

function reservar(
  conexao: ConexaoBanco,
  usuarioId: number,
  produtoId: number,
  quantidade: number,
  agoraMs = INSTANTE_BASE_MS,
): number {
  const resultado = criarReserva(
    conexao,
    { usuarioId, produtoId, quantidade },
    agoraMs,
  );
  assertEquals(resultado.tipo, "criada");
  return resultado.tipo === "criada" ? resultado.reserva.id : 0;
}

function comLeitura(
  caminho: string,
  fn: (conexao: ConexaoBanco) => void,
): void {
  const conexao = abrirConexaoSomenteLeitura(caminho);
  try {
    fn(conexao);
  } finally {
    fecharConexao(conexao);
  }
}

Deno.test("A1: cada linha e os totais obedecem disponível = total − reservado, com contagem de reservas ativas", () => {
  comBancoReservas((conexao, caminho) => {
    const ana = inserirUsuario(conexao, "Ana");
    const bia = inserirUsuario(conexao, "Bia");
    const camarote = inserirProduto(conexao, 10, "Camarote");
    const pista = inserirProduto(conexao, 5, "Pista");
    const vazio = inserirProduto(conexao, 0, "Esgotado");
    reservar(conexao, ana, camarote, 2);
    reservar(conexao, bia, camarote, 3);
    reservar(conexao, ana, pista, 5);

    comLeitura(caminho, (leitura) => {
      const resultado = consultarEstoque(leitura, INSTANTE_BASE_MS + 500);
      conferirInvariante(resultado);
      assertEquals(resultado.produtos, [
        {
          id: camarote,
          nome: "Camarote",
          total: 10,
          reservado: 5,
          disponivel: 5,
          reservas: 2,
        },
        {
          id: pista,
          nome: "Pista",
          total: 5,
          reservado: 5,
          disponivel: 0,
          reservas: 1,
        },
        {
          id: vazio,
          nome: "Esgotado",
          total: 0,
          reservado: 0,
          disponivel: 0,
          reservas: 0,
        },
      ]);
      assertEquals(resultado.totais, {
        produtos: 3,
        estoqueTotal: 15,
        unidadesReservadas: 10,
        disponivel: 5,
        reservasAtivas: 3,
      });
    });
  });
});

Deno.test("A2: reserva expirada pelo relógio deixa de contar, sem nenhuma escrita", () => {
  comBancoReservas((conexao, caminho) => {
    const ana = inserirUsuario(conexao, "Ana");
    const produto = inserirProduto(conexao, 10);
    reservar(conexao, ana, produto, 4);
    reservar(conexao, ana, produto, 1, INSTANTE_BASE_MS + 60_000);
    const expiraPrimeira = INSTANTE_BASE_MS +
      DURACAO_RESERVA_SEGUNDOS * 1000;

    comLeitura(caminho, (leitura) => {
      const antes = consultarEstoque(leitura, expiraPrimeira - 1);
      assertEquals(antes.produtos[0].reservado, 5);
      assertEquals(antes.totais.reservasAtivas, 2);
      const depois = consultarEstoque(leitura, expiraPrimeira);
      assertEquals(depois.produtos[0].reservado, 1);
      assertEquals(depois.produtos[0].disponivel, 9);
      assertEquals(depois.totais.reservasAtivas, 1);
      const tudoExpirado = consultarEstoque(leitura, expiraPrimeira + 60_000);
      assertEquals(tudoExpirado.produtos[0], {
        id: produto,
        nome: "Camarote Sexta",
        total: 10,
        reservado: 0,
        disponivel: 10,
        reservas: 0,
      });
      conferirInvariante(tudoExpirado);
    });
    const linhas = conexao.prepare("SELECT COUNT(*) AS n FROM reservas;")
      .get() as { n: number };
    assertEquals(linhas.n, 2);
  });
});

Deno.test("A3: o limite de exibição corta as linhas por id, mas os totais cobrem todos os produtos", () => {
  comBancoReservas((conexao, caminho) => {
    const ana = inserirUsuario(conexao, "Ana");
    const ids: number[] = [];
    for (let indice = 0; indice < 12; indice++) {
      ids.push(inserirProduto(conexao, 3, `Produto ${indice}`));
    }
    reservar(conexao, ana, ids[0], 1);
    reservar(conexao, ana, ids[11], 2);

    comLeitura(caminho, (leitura) => {
      const resultado = consultarEstoque(leitura, INSTANTE_BASE_MS, 5);
      assertEquals(
        resultado.produtos.map((linha) => linha.id),
        ids.slice(0, 5),
      );
      assertEquals(resultado.totais, {
        produtos: 12,
        estoqueTotal: 36,
        unidadesReservadas: 3,
        disponivel: 33,
        reservasAtivas: 2,
      });
      conferirInvariante(resultado);
    });
  });
});

Deno.test("A4: produto sem reservas, escrita do ADM no total e cancelamento refletem na leitura", () => {
  comBancoReservas((conexao, caminho) => {
    const ana = inserirUsuario(conexao, "Ana");
    const produto = inserirProduto(conexao, 10);
    comLeitura(caminho, (leitura) => {
      assertEquals(
        consultarEstoque(leitura, INSTANTE_BASE_MS).produtos[0].reservado,
        0,
      );
      const reserva = reservar(conexao, ana, produto, 2);
      atualizarProduto(conexao, produto, { quantidade: 50 }, INSTANTE_BASE_MS);
      const depoisAdm = consultarEstoque(leitura, INSTANTE_BASE_MS);
      assertEquals(depoisAdm.produtos[0].total, 52);
      assertEquals(depoisAdm.produtos[0].reservado, 2);
      assertEquals(depoisAdm.produtos[0].disponivel, 50);
      assertEquals(
        cancelarReserva(conexao, reserva, ana, INSTANTE_BASE_MS).tipo,
        "cancelada",
      );
      const depoisCancelar = consultarEstoque(leitura, INSTANTE_BASE_MS);
      assertEquals(depoisCancelar.produtos[0].disponivel, 52);
      conferirInvariante(depoisCancelar);
    });
  });
});

Deno.test("A5: reservado bate com a regra de estoque do produto em dados aleatórios", () => {
  comBancoReservas((conexao, caminho) => {
    const usuarios = [
      inserirUsuario(conexao, "Ana"),
      inserirUsuario(conexao, "Bia"),
    ];
    const produtos = Array.from(
      { length: 8 },
      (_, indice) => inserirProduto(conexao, 20 + indice, `P${indice}`),
    );
    let semente = 7;
    const sortear = (limite: number) => {
      semente = (semente * 1103515245 + 12345) % 2147483648;
      return semente % limite;
    };
    for (let passo = 0; passo < 120; passo++) {
      const agora = INSTANTE_BASE_MS + sortear(400) * 1000;
      criarReserva(conexao, {
        usuarioId: usuarios[sortear(2)],
        produtoId: produtos[sortear(8)],
        quantidade: 1 + sortear(3),
      }, agora);
    }
    comLeitura(caminho, (leitura) => {
      for (const deslocamento of [0, 100_000, 250_000, 600_000]) {
        const agora = INSTANTE_BASE_MS + deslocamento;
        const resultado = consultarEstoque(leitura, agora);
        conferirInvariante(resultado);
        for (const linha of resultado.produtos) {
          assertEquals(
            linha.disponivel,
            obterEstoqueDisponivel(conexao, linha.id, agora),
          );
        }
      }
    });
  });
});

Deno.test("A6: as duas consultas usam o mesmo instantâneo, mesmo com escrita entre elas", () => {
  comBancoReservas((conexao, caminho) => {
    const ana = inserirUsuario(conexao, "Ana");
    const produto = inserirProduto(conexao, 10);
    reservar(conexao, ana, produto, 1);
    const leitura = abrirConexaoSomenteLeitura(caminho);
    const escrita = abrirConexao(caminho);
    let escreveu = false;
    const intermediaria = {
      exec: (sql: string) => leitura.exec(sql),
      prepare: (sql: string) => {
        const comando = leitura.prepare(sql);
        return {
          all: (parametros: Record<string, number>) => {
            const linhas = comando.all(parametros);
            reservar(escrita, ana, produto, 4);
            escreveu = true;
            return linhas;
          },
          get: (parametros: Record<string, number>) => comando.get(parametros),
        };
      },
    } as unknown as ConexaoBanco;
    try {
      const resultado = consultarEstoque(intermediaria, INSTANTE_BASE_MS);
      assert(escreveu);
      assertEquals(resultado.produtos[0].reservado, 1);
      assertEquals(resultado.totais.unidadesReservadas, 1);
      assertEquals(resultado.totais.reservasAtivas, 1);
      assertEquals(
        consultarEstoque(leitura, INSTANTE_BASE_MS).totais.unidadesReservadas,
        5,
      );
    } finally {
      fecharConexao(escrita);
      fecharConexao(leitura);
    }
  });
});

Deno.test("A7: a leitura usa conexão somente leitura, que recusa escrita, e o leitor reabre depois de falhar", () => {
  comBancoReservas((conexao, caminho) => {
    inserirProduto(conexao, 3);
    let aberturas = 0;
    let falhar = true;
    const leitor = new LeitorEstoqueSomenteLeitura({
      caminhoBanco: caminho,
      abrirConexao: (caminhoBanco) => {
        aberturas++;
        const aberta = abrirConexaoSomenteLeitura(caminhoBanco);
        assertThrows(() => aberta.exec("DELETE FROM produtos;"));
        return aberta;
      },
      consultar: (aberta, agoraMs) => {
        if (falhar) {
          falhar = false;
          throw new Error("falha simulada");
        }
        return consultarEstoque(aberta, agoraMs);
      },
    });
    assertThrows(() => leitor.ler(INSTANTE_BASE_MS));
    assertEquals(leitor.estaAberto(), false);
    assertEquals(leitor.ler(INSTANTE_BASE_MS).totais.produtos, 1);
    assertEquals(aberturas, 2);
    leitor.fechar();
    assertEquals(leitor.estaAberto(), false);
    assertThrows(() => leitor.ler(INSTANTE_BASE_MS));
  });
});
