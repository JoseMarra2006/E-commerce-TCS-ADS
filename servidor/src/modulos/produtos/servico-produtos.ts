import type { ConexaoBanco } from "../../banco/conexao.ts";
import {
  atualizarProduto,
  buscarProdutoPorId,
  criarProduto,
  excluirProduto as excluirProdutoDoBanco,
  listarProdutos,
} from "./repositorio-produtos.ts";
import type {
  AlteracoesProduto,
  DadosNovoProduto,
  ProdutoRegistro,
} from "./tipos-produtos.ts";

export function listarTodosProdutos(
  conexao: ConexaoBanco,
  agoraMs?: number,
): ProdutoRegistro[] {
  return listarProdutos(conexao, agoraMs);
}

export function obterProduto(
  conexao: ConexaoBanco,
  id: number,
  agoraMs?: number,
): ProdutoRegistro | undefined {
  return buscarProdutoPorId(conexao, id, agoraMs);
}

export function cadastrarProduto(
  conexao: ConexaoBanco,
  dados: DadosNovoProduto,
  agoraMs?: number,
): ProdutoRegistro {
  return criarProduto(conexao, dados, agoraMs);
}

export function substituirProduto(
  conexao: ConexaoBanco,
  id: number,
  dados: DadosNovoProduto,
  agoraMs?: number,
): ProdutoRegistro | undefined {
  return atualizarProduto(conexao, id, dados, agoraMs);
}

export function atualizarDadosProduto(
  conexao: ConexaoBanco,
  id: number,
  alteracoes: AlteracoesProduto,
  agoraMs?: number,
): ProdutoRegistro | undefined {
  return atualizarProduto(conexao, id, alteracoes, agoraMs);
}

export function excluirProduto(conexao: ConexaoBanco, id: number): boolean {
  return excluirProdutoDoBanco(conexao, id);
}
