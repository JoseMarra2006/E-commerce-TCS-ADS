import type { ConexaoBanco } from "../banco/conexao.ts";
import { SQL_RESERVADO_ATIVO } from "../modulos/produtos/estoque-produtos.ts";
import { calcularLimiteAtividade } from "../modulos/reservas/tempo-reservas.ts";

export const LIMITE_EXIBICAO_ESTOQUE = 500;

export interface LinhaEstoque {
  id: number;
  nome: string;
  total: number;
  reservado: number;
  disponivel: number;
  reservas: number;
}

export interface TotaisEstoque {
  produtos: number;
  estoqueTotal: number;
  unidadesReservadas: number;
  disponivel: number;
  reservasAtivas: number;
}

export interface LeituraEstoque {
  produtos: LinhaEstoque[];
  totais: TotaisEstoque;
}

const TRECHO_SOMA = "COALESCE(SUM(reservas.quantidade), 0)";

function derivarContagemAtiva(): string {
  if (!SQL_RESERVADO_ATIVO.includes(TRECHO_SOMA)) {
    throw new Error("Consulta de reservas ativas em formato inesperado.");
  }
  return SQL_RESERVADO_ATIVO.replace(TRECHO_SOMA, "COUNT(*)");
}

const SQL_CONTAGEM_ATIVA = derivarContagemAtiva();

const SQL_LINHAS =
  `SELECT produtos.id AS id, produtos.nome AS nome, produtos.quantidade AS total, ${SQL_RESERVADO_ATIVO} AS reservado, ${SQL_CONTAGEM_ATIVA} AS reservas FROM produtos`;

const SQL_PRODUTOS_EXIBIDOS =
  `${SQL_LINHAS} ORDER BY produtos.id ASC LIMIT :limiteExibicao;`;

const SQL_TOTAIS =
  `SELECT COUNT(*) AS produtos, COALESCE(SUM(linhas.total), 0) AS total, COALESCE(SUM(linhas.reservado), 0) AS reservado, COALESCE(SUM(linhas.reservas), 0) AS reservas FROM (${SQL_LINHAS}) AS linhas;`;

function lerInteiro(valor: unknown): number {
  if (typeof valor !== "number" || !Number.isInteger(valor)) {
    throw new Error("Registro de estoque inválido no banco de dados.");
  }
  return valor;
}

function converterLinha(linha: Record<string, unknown>): LinhaEstoque {
  if (typeof linha.nome !== "string") {
    throw new Error("Registro de estoque inválido no banco de dados.");
  }
  const total = lerInteiro(linha.total);
  const reservado = lerInteiro(linha.reservado);
  return {
    id: lerInteiro(linha.id),
    nome: linha.nome,
    total,
    reservado,
    disponivel: total - reservado,
    reservas: lerInteiro(linha.reservas),
  };
}

function converterTotais(linha: Record<string, unknown> | undefined) {
  if (linha === undefined) {
    throw new Error("Totais de estoque indisponíveis no banco de dados.");
  }
  const estoqueTotal = lerInteiro(linha.total);
  const unidadesReservadas = lerInteiro(linha.reservado);
  return {
    produtos: lerInteiro(linha.produtos),
    estoqueTotal,
    unidadesReservadas,
    disponivel: estoqueTotal - unidadesReservadas,
    reservasAtivas: lerInteiro(linha.reservas),
  };
}

export function consultarEstoque(
  conexao: ConexaoBanco,
  agoraMs: number,
  limiteExibicao: number = LIMITE_EXIBICAO_ESTOQUE,
): LeituraEstoque {
  const limite = calcularLimiteAtividade(agoraMs);
  conexao.exec("BEGIN;");
  try {
    const produtos = conexao
      .prepare(SQL_PRODUTOS_EXIBIDOS)
      .all({ limite, limiteExibicao })
      .map((linha) => converterLinha(linha));
    const totais = converterTotais(
      conexao.prepare(SQL_TOTAIS).get({ limite }),
    );
    conexao.exec("COMMIT;");
    return { produtos, totais };
  } catch (erro) {
    try {
      conexao.exec("ROLLBACK;");
    } catch {
      throw erro;
    }
    throw erro;
  }
}
