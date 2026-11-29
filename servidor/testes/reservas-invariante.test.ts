import "./auxiliares/vigia-arquivos-reais.ts";
import { assertEquals } from "@std/assert";
import type { ConexaoBanco } from "../src/banco/conexao.ts";
import {
  atualizarProduto,
  listarProdutos,
} from "../src/modulos/produtos/repositorio-produtos.ts";
import {
  atualizarQuantidadeReserva,
  cancelarReserva,
  criarReserva,
  listarReservasAtivasDoUsuario,
  removerReservasExpiradas,
} from "../src/modulos/reservas/repositorio-reservas.ts";
import { reservaEstaAtiva } from "../src/modulos/reservas/tempo-reservas.ts";
import {
  comBancoReservas,
  inserirProduto,
  inserirUsuario,
  INSTANTE_BASE_MS,
} from "./auxiliares/ambiente-reservas.ts";

const TOTAL_OPERACOES = 500;

interface ReservaModelo {
  id: number;
  usuarioId: number;
  produtoId: number;
  quantidade: number;
  expiraEmSegundos: number;
}

interface Modelo {
  totais: Map<number, number>;
  reservas: Map<number, ReservaModelo>;
}

function criarGerador(semente: number): () => number {
  let estado = semente >>> 0;
  return () => {
    estado = (estado + 0x6d2b79f5) >>> 0;
    let valor = estado;
    valor = Math.imul(valor ^ (valor >>> 15), valor | 1);
    valor ^= valor + Math.imul(valor ^ (valor >>> 7), valor | 61);
    return ((valor ^ (valor >>> 14)) >>> 0) / 4294967296;
  };
}

function inteiroEntre(gerar: () => number, minimo: number, maximo: number) {
  return minimo + Math.floor(gerar() * (maximo - minimo + 1));
}

function escolher<T>(gerar: () => number, itens: T[]): T {
  return itens[Math.floor(gerar() * itens.length)];
}

function reservadoAtivoModelo(
  modelo: Modelo,
  produtoId: number,
  agoraMs: number,
): number {
  let soma = 0;
  for (const reserva of modelo.reservas.values()) {
    if (
      reserva.produtoId === produtoId &&
      reservaEstaAtiva(reserva.expiraEmSegundos, agoraMs)
    ) {
      soma += reserva.quantidade;
    }
  }
  return soma;
}

function disponivelModelo(
  modelo: Modelo,
  produtoId: number,
  agoraMs: number,
): number {
  return (modelo.totais.get(produtoId) ?? 0) -
    reservadoAtivoModelo(modelo, produtoId, agoraMs);
}

function conferirInvariantes(
  conexao: ConexaoBanco,
  modelo: Modelo,
  agoraMs: number,
  passo: number,
): void {
  const linhasTotais = conexao
    .prepare("SELECT id, quantidade FROM produtos ORDER BY id;")
    .all() as { id: number; quantidade: number }[];
  const reservasGravadas = conexao
    .prepare("SELECT produto_id, quantidade, expira_em FROM reservas;")
    .all() as { produto_id: number; quantidade: number; expira_em: number }[];
  const disponiveis = new Map(
    listarProdutos(conexao, agoraMs).map((produto) => [
      produto.id,
      produto.quantidade,
    ]),
  );

  for (const { id, quantidade: total } of linhasTotais) {
    const ativas = reservasGravadas
      .filter((reserva) =>
        reserva.produto_id === id &&
        reservaEstaAtiva(reserva.expira_em, agoraMs)
      )
      .reduce((soma, reserva) => soma + reserva.quantidade, 0);
    const disponivel = disponiveis.get(id);
    const contexto = `passo ${passo}, produto ${id}`;
    if (disponivel === undefined || disponivel < 0) {
      throw new Error(`disponível negativo ou ausente no ${contexto}`);
    }
    if (ativas > total) {
      throw new Error(`reservas ativas acima do total no ${contexto}`);
    }
    assertEquals(disponivel, total - ativas, contexto);
    assertEquals(total, modelo.totais.get(id), contexto);
    assertEquals(disponivel, disponivelModelo(modelo, id, agoraMs), contexto);
  }
}

function executarSequencia(semente: number): Record<string, number> {
  const contagem: Record<string, number> = {};
  const contar = (chave: string) => {
    contagem[chave] = (contagem[chave] ?? 0) + 1;
  };

  comBancoReservas((conexao) => {
    const gerar = criarGerador(semente);
    const usuarios = ["Ana", "Bia", "Caio", "Davi"].map((nome) =>
      inserirUsuario(conexao, nome)
    );
    const modelo: Modelo = { totais: new Map(), reservas: new Map() };
    const produtos = [5, 1, 12].map((total, indice) => {
      const id = inserirProduto(conexao, total, `Produto ${indice}`);
      modelo.totais.set(id, total);
      return id;
    });
    let agoraMs = INSTANTE_BASE_MS;

    for (let passo = 1; passo <= TOTAL_OPERACOES; passo++) {
      const sorteio = gerar();
      const ativas = [...modelo.reservas.values()].filter((reserva) =>
        reservaEstaAtiva(reserva.expiraEmSegundos, agoraMs)
      );

      if (sorteio < 0.35) {
        const usuarioId = escolher(gerar, usuarios);
        const produtoId = escolher(gerar, produtos);
        const quantidade = inteiroEntre(gerar, 1, 4);
        const esperado = disponivelModelo(modelo, produtoId, agoraMs) >=
            quantidade
          ? "criada"
          : "estoque_insuficiente";
        const resultado = criarReserva(
          conexao,
          { usuarioId, produtoId, quantidade },
          agoraMs,
        );
        assertEquals(resultado.tipo, esperado, `passo ${passo}`);
        if (resultado.tipo === "criada") {
          modelo.reservas.set(resultado.reserva.id, {
            id: resultado.reserva.id,
            usuarioId,
            produtoId,
            quantidade,
            expiraEmSegundos: resultado.reserva.expiraEmSegundos,
          });
        }
        contar(`criar:${resultado.tipo}`);
      } else if (sorteio < 0.55) {
        const alvo = ativas.length > 0 && gerar() < 0.85
          ? escolher(gerar, ativas)
          : escolher(gerar, [...modelo.reservas.values()]);
        const usuarioId = gerar() < 0.9 && alvo !== undefined
          ? alvo.usuarioId
          : escolher(gerar, usuarios);
        const quantidade = inteiroEntre(gerar, 1, 6);
        const reservaId = alvo?.id ?? 999;
        const valida = alvo !== undefined && alvo.usuarioId === usuarioId &&
          reservaEstaAtiva(alvo.expiraEmSegundos, agoraMs);
        let esperado = "nao_encontrada";
        if (valida) {
          const diferenca = quantidade - alvo.quantidade;
          esperado = diferenca <= 0 ||
              disponivelModelo(modelo, alvo.produtoId, agoraMs) >= diferenca
            ? "atualizada"
            : "estoque_insuficiente";
        }
        const resultado = atualizarQuantidadeReserva(
          conexao,
          { reservaId, usuarioId, quantidade },
          agoraMs,
        );
        assertEquals(resultado.tipo, esperado, `passo ${passo}`);
        if (resultado.tipo === "atualizada" && alvo !== undefined) {
          alvo.quantidade = quantidade;
        }
        contar(`atualizar:${resultado.tipo}`);
      } else if (sorteio < 0.7) {
        const alvo = ativas.length > 0 && gerar() < 0.8
          ? escolher(gerar, ativas)
          : escolher(gerar, [...modelo.reservas.values()]);
        const usuarioId = gerar() < 0.9 && alvo !== undefined
          ? alvo.usuarioId
          : escolher(gerar, usuarios);
        const valida = alvo !== undefined && alvo.usuarioId === usuarioId &&
          reservaEstaAtiva(alvo.expiraEmSegundos, agoraMs);
        const resultado = cancelarReserva(
          conexao,
          alvo?.id ?? 999,
          usuarioId,
          agoraMs,
        );
        assertEquals(
          resultado.tipo,
          valida ? "cancelada" : "nao_encontrada",
          `passo ${passo}`,
        );
        if (resultado.tipo === "cancelada" && alvo !== undefined) {
          modelo.reservas.delete(alvo.id);
        }
        contar(`cancelar:${resultado.tipo}`);
      } else if (sorteio < 0.85) {
        agoraMs += inteiroEntre(gerar, 0, 70_000);
        contar("avancar_relogio");
      } else if (sorteio < 0.95) {
        const produtoId = escolher(gerar, produtos);
        const desejado = inteiroEntre(gerar, 0, 8);
        const produto = atualizarProduto(
          conexao,
          produtoId,
          { quantidade: desejado },
          agoraMs,
        );
        assertEquals(produto?.quantidade, desejado, `passo ${passo}`);
        modelo.totais.set(
          produtoId,
          desejado + reservadoAtivoModelo(modelo, produtoId, agoraMs),
        );
        contar("adm_definir");
      } else {
        const removidas = removerReservasExpiradas(conexao, agoraMs);
        for (const reserva of [...modelo.reservas.values()]) {
          if (!reservaEstaAtiva(reserva.expiraEmSegundos, agoraMs)) {
            modelo.reservas.delete(reserva.id);
          }
        }
        contar("limpar");
        contagem.removidas = (contagem.removidas ?? 0) + removidas;
      }

      for (const reserva of [...modelo.reservas.values()]) {
        if (
          !reservaEstaAtiva(reserva.expiraEmSegundos, agoraMs) &&
          !conexao.prepare("SELECT 1 FROM reservas WHERE id = ?;").get(
            reserva.id,
          )
        ) {
          modelo.reservas.delete(reserva.id);
        }
      }

      conferirInvariantes(conexao, modelo, agoraMs, passo);
    }

    for (const usuarioId of usuarios) {
      const esperadas = [...modelo.reservas.values()]
        .filter((reserva) =>
          reserva.usuarioId === usuarioId &&
          reservaEstaAtiva(reserva.expiraEmSegundos, agoraMs)
        )
        .map((reserva) => reserva.id)
        .sort((a, b) => a - b);
      assertEquals(
        listarReservasAtivasDoUsuario(conexao, usuarioId, agoraMs).map((
          reserva,
        ) => reserva.id),
        esperadas,
      );
    }
  });

  return contagem;
}

function exigirCobertura(contagem: Record<string, number>): void {
  for (
    const chave of [
      "criar:criada",
      "criar:estoque_insuficiente",
      "atualizar:atualizada",
      "atualizar:estoque_insuficiente",
      "atualizar:nao_encontrada",
      "cancelar:cancelada",
      "cancelar:nao_encontrada",
      "avancar_relogio",
      "adm_definir",
    ]
  ) {
    if ((contagem[chave] ?? 0) === 0) {
      throw new Error(
        `a sequência não exercitou ${chave}: ${JSON.stringify(contagem)}`,
      );
    }
  }
}

Deno.test("invariante do estoque em 500 operações aleatórias (semente 20261125)", () => {
  exigirCobertura(executarSequencia(20261125));
});

Deno.test("invariante do estoque em 500 operações aleatórias (semente 7)", () => {
  exigirCobertura(executarSequencia(7));
});
