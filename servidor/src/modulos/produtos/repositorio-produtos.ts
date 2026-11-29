import type { ConexaoBanco } from "../../banco/conexao.ts";
import { relogioDoSistema } from "../../utilitarios/relogio.ts";
import { calcularLimiteAtividade } from "../reservas/tempo-reservas.ts";
import {
  SQL_COLUNAS_PRODUTO_DISPONIVEL,
  SQL_RESERVADO_ATIVO,
} from "./estoque-produtos.ts";
import type {
  AlteracoesProduto,
  DadosNovoProduto,
  ProdutoRegistro,
} from "./tipos-produtos.ts";

function converterLinhaProduto(
  linha: Record<string, unknown>,
): ProdutoRegistro {
  const { id, nome, descricao, quantidade, criado_em, atualizado_em } = linha;

  if (
    typeof id !== "number" ||
    !Number.isInteger(id) ||
    typeof nome !== "string" ||
    typeof descricao !== "string" ||
    typeof quantidade !== "number" ||
    !Number.isInteger(quantidade) ||
    typeof criado_em !== "string" ||
    typeof atualizado_em !== "string"
  ) {
    throw new Error("Registro de produto inválido no banco de dados.");
  }

  return {
    id,
    nome,
    descricao,
    quantidade,
    criadoEm: criado_em,
    atualizadoEm: atualizado_em,
  };
}

export function criarProduto(
  conexao: ConexaoBanco,
  dados: DadosNovoProduto,
  agoraMs: number = relogioDoSistema(),
): ProdutoRegistro {
  const agora = new Date(agoraMs).toISOString();
  const linha = conexao
    .prepare(
      `INSERT INTO produtos (nome, descricao, quantidade, criado_em, atualizado_em) VALUES (:nome, :descricao, :quantidade, :agora, :agora) RETURNING ${SQL_COLUNAS_PRODUTO_DISPONIVEL};`,
    )
    .get({
      nome: dados.nome,
      descricao: dados.descricao,
      quantidade: dados.quantidade,
      agora,
      limite: calcularLimiteAtividade(agoraMs),
    });

  if (linha === undefined) {
    throw new Error("Registro de produto inválido no banco de dados.");
  }

  return converterLinhaProduto(linha);
}

export function buscarProdutoPorId(
  conexao: ConexaoBanco,
  id: number,
  agoraMs: number = relogioDoSistema(),
): ProdutoRegistro | undefined {
  const linha = conexao
    .prepare(
      `SELECT ${SQL_COLUNAS_PRODUTO_DISPONIVEL} FROM produtos WHERE produtos.id = :id;`,
    )
    .get({ id, limite: calcularLimiteAtividade(agoraMs) });

  return linha === undefined ? undefined : converterLinhaProduto(linha);
}

export function listarProdutos(
  conexao: ConexaoBanco,
  agoraMs: number = relogioDoSistema(),
): ProdutoRegistro[] {
  return conexao
    .prepare(
      `SELECT ${SQL_COLUNAS_PRODUTO_DISPONIVEL} FROM produtos ORDER BY produtos.id ASC;`,
    )
    .all({ limite: calcularLimiteAtividade(agoraMs) })
    .map((linha) => converterLinhaProduto(linha));
}

export function atualizarProduto(
  conexao: ConexaoBanco,
  id: number,
  alteracoes: AlteracoesProduto,
  agoraMs: number = relogioDoSistema(),
): ProdutoRegistro | undefined {
  const atribuicoes: string[] = [];
  const valores: Record<string, string | number> = {
    id,
    limite: calcularLimiteAtividade(agoraMs),
    atualizado_em: new Date(agoraMs).toISOString(),
  };

  if (alteracoes.nome !== undefined) {
    atribuicoes.push("nome = :nome");
    valores.nome = alteracoes.nome;
  }

  if (alteracoes.descricao !== undefined) {
    atribuicoes.push("descricao = :descricao");
    valores.descricao = alteracoes.descricao;
  }

  if (alteracoes.quantidade !== undefined) {
    atribuicoes.push(`quantidade = :quantidade + ${SQL_RESERVADO_ATIVO}`);
    valores.quantidade = alteracoes.quantidade;
  }

  atribuicoes.push("atualizado_em = :atualizado_em");

  const linha = conexao
    .prepare(
      `UPDATE produtos SET ${
        atribuicoes.join(", ")
      } WHERE produtos.id = :id RETURNING ${SQL_COLUNAS_PRODUTO_DISPONIVEL};`,
    )
    .get(valores);

  return linha === undefined ? undefined : converterLinhaProduto(linha);
}

export function excluirProduto(conexao: ConexaoBanco, id: number): boolean {
  const resultado = conexao.prepare("DELETE FROM produtos WHERE id = ?;").run(
    id,
  );
  return Number(resultado.changes) > 0;
}
