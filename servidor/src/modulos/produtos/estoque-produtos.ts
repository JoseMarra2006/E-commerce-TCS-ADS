import type { ConexaoBanco } from "../../banco/conexao.ts";
import { calcularLimiteAtividade } from "../reservas/tempo-reservas.ts";

export const SQL_RESERVADO_ATIVO =
  "(SELECT COALESCE(SUM(reservas.quantidade), 0) FROM reservas WHERE reservas.produto_id = produtos.id AND reservas.expira_em > :limite)";

export const SQL_COLUNAS_PRODUTO_DISPONIVEL =
  `produtos.id AS id, produtos.nome AS nome, produtos.descricao AS descricao, produtos.quantidade - ${SQL_RESERVADO_ATIVO} AS quantidade, produtos.criado_em AS criado_em, produtos.atualizado_em AS atualizado_em`;

function lerInteiro(valor: unknown): number {
  if (typeof valor !== "number" || !Number.isInteger(valor)) {
    throw new Error("Registro de estoque inválido no banco de dados.");
  }
  return valor;
}

export function obterEstoqueDisponivel(
  conexao: ConexaoBanco,
  produtoId: number,
  agoraMs: number,
): number | undefined {
  const linha = conexao
    .prepare(
      `SELECT produtos.quantidade - ${SQL_RESERVADO_ATIVO} AS disponivel FROM produtos WHERE produtos.id = :id;`,
    )
    .get({ id: produtoId, limite: calcularLimiteAtividade(agoraMs) });

  return linha === undefined ? undefined : lerInteiro(linha.disponivel);
}
