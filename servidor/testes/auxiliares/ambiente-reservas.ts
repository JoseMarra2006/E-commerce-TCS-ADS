import { abrirConexao, fecharConexao } from "../../src/banco/conexao.ts";
import type { ConexaoBanco } from "../../src/banco/conexao.ts";
import { executarMigracoes } from "../../src/banco/migracoes.ts";
import { criarProduto } from "../../src/modulos/produtos/repositorio-produtos.ts";
import {
  criarCaminhoBancoTemporario,
  removerBancoTemporario,
} from "./banco-temporario.ts";

export const INSTANTE_BASE_MS = Date.UTC(2026, 10, 25, 18, 30, 0, 0);

export function comBancoReservas(
  fn: (conexao: ConexaoBanco, caminho: string) => void,
): void {
  const caminho = criarCaminhoBancoTemporario();
  try {
    const conexao = abrirConexao(caminho);
    try {
      executarMigracoes(conexao);
      fn(conexao, caminho);
    } finally {
      fecharConexao(conexao);
    }
  } finally {
    removerBancoTemporario(caminho);
  }
}

export function inserirUsuario(conexao: ConexaoBanco, nome: string): number {
  const linha = conexao
    .prepare(
      "INSERT INTO usuarios (nome, email, senha_hash, senha_salt, papel, criado_em, atualizado_em) VALUES (?, ?, 'h', 's', 'comum', '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z') RETURNING id;",
    )
    .get(nome, `${nome.toLowerCase()}@exemplo.com`) as { id: number };
  return linha.id;
}

export function inserirProduto(
  conexao: ConexaoBanco,
  quantidade: number,
  nome = "Camarote Sexta",
  agoraMs = INSTANTE_BASE_MS,
): number {
  return criarProduto(conexao, {
    nome,
    descricao: "Camarote com 4 lugares",
    quantidade,
  }, agoraMs).id;
}

export function lerTotalGravado(
  conexao: ConexaoBanco,
  produtoId: number,
): number {
  const linha = conexao
    .prepare("SELECT quantidade FROM produtos WHERE id = ?;")
    .get(produtoId) as { quantidade: number };
  return linha.quantidade;
}

export function contarReservas(conexao: ConexaoBanco): number {
  const linha = conexao.prepare("SELECT COUNT(*) AS total FROM reservas;")
    .get() as { total: number };
  return linha.total;
}

export function instantaneoTabelas(
  conexao: ConexaoBanco,
): Record<string, unknown[]> {
  const ler = (sql: string) =>
    conexao.prepare(sql).all().map((linha) => ({ ...linha }));
  return {
    produtos: ler("SELECT * FROM produtos ORDER BY id;"),
    reservas: ler("SELECT * FROM reservas ORDER BY id;"),
  };
}
