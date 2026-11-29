import type { ConexaoBanco } from "./conexao.ts";
import { executarTransacao } from "./transacao.ts";

const SQL_TABELAS_BASE = `
CREATE TABLE IF NOT EXISTS usuarios (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  senha_hash TEXT NOT NULL,
  senha_salt TEXT NOT NULL,
  papel TEXT NOT NULL DEFAULT 'comum' CHECK (papel IN ('comum', 'administrador')),
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessoes (
  id TEXT PRIMARY KEY,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  criado_em TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessoes_usuario_id ON sessoes(usuario_id);
`;

function montarSqlTabelaProdutos(nomeTabela: string): string {
  return `
CREATE TABLE IF NOT EXISTS ${nomeTabela} (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  descricao TEXT NOT NULL,
  quantidade INTEGER NOT NULL CHECK (
    typeof(quantidade) = 'integer' AND quantidade >= 0
  ),
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL
);
`;
}

const SQL_TABELA_RESERVAS = `
CREATE TABLE IF NOT EXISTS reservas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  produto_id INTEGER NOT NULL REFERENCES produtos(id) ON DELETE CASCADE,
  quantidade INTEGER NOT NULL CHECK (
    typeof(quantidade) = 'integer' AND quantidade BETWEEN 1 AND 1000000
  ),
  criada_em INTEGER NOT NULL CHECK (typeof(criada_em) = 'integer'),
  expira_em INTEGER NOT NULL CHECK (
    typeof(expira_em) = 'integer' AND expira_em > criada_em
  )
);

CREATE INDEX IF NOT EXISTS idx_reservas_usuario_id ON reservas(usuario_id);

CREATE INDEX IF NOT EXISTS idx_reservas_produto_expira ON reservas(produto_id, expira_em);
`;

const TABELA_PRODUTOS_RECONSTRUIDA = "produtos_reconstruida";

const TRECHO_TETO_ANTIGO = "quantidade between 0 and 1000000";

function normalizarSql(sql: string): string {
  return sql.replace(/\s+/g, " ").toLowerCase();
}

function produtosTemTetoAntigo(conexao: ConexaoBanco): boolean {
  const linha = conexao
    .prepare(
      "SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'produtos';",
    )
    .get() as { sql: unknown } | undefined;
  return typeof linha?.sql === "string" &&
    normalizarSql(linha.sql).includes(TRECHO_TETO_ANTIGO);
}

function lerSequenciaProdutos(conexao: ConexaoBanco): number | null {
  const linha = conexao
    .prepare("SELECT seq FROM sqlite_sequence WHERE name = 'produtos';")
    .get() as { seq: unknown } | undefined;
  return typeof linha?.seq === "number" ? linha.seq : null;
}

function restaurarSequenciaProdutos(
  conexao: ConexaoBanco,
  sequenciaAnterior: number | null,
): void {
  if (sequenciaAnterior === null) {
    return;
  }
  const resultado = conexao
    .prepare(
      "UPDATE sqlite_sequence SET seq = MAX(seq, ?) WHERE name = 'produtos';",
    )
    .run(sequenciaAnterior);
  if (Number(resultado.changes) === 0) {
    conexao
      .prepare(
        "INSERT INTO sqlite_sequence (name, seq) VALUES ('produtos', ?);",
      )
      .run(sequenciaAnterior);
  }
}

function chavesEstrangeirasAtivas(conexao: ConexaoBanco): boolean {
  const linha = conexao.prepare("PRAGMA foreign_keys;").get() as
    | { foreign_keys: unknown }
    | undefined;
  return linha?.foreign_keys === 1;
}

function copiarProdutosParaTabelaNova(conexao: ConexaoBanco): void {
  const sequenciaAnterior = lerSequenciaProdutos(conexao);
  conexao.exec(montarSqlTabelaProdutos(TABELA_PRODUTOS_RECONSTRUIDA));
  conexao.exec(
    `INSERT INTO ${TABELA_PRODUTOS_RECONSTRUIDA} (id, nome, descricao, quantidade, criado_em, atualizado_em) SELECT id, nome, descricao, quantidade, criado_em, atualizado_em FROM produtos ORDER BY id;`,
  );
  conexao.exec("DROP TABLE produtos;");
  conexao.exec(
    `ALTER TABLE ${TABELA_PRODUTOS_RECONSTRUIDA} RENAME TO produtos;`,
  );
  restaurarSequenciaProdutos(conexao, sequenciaAnterior);
  if (conexao.prepare("PRAGMA foreign_key_check;").all().length > 0) {
    throw new Error(
      "A reconstrução da tabela de produtos violou chaves estrangeiras.",
    );
  }
}

function reconstruirProdutosSeNecessario(conexao: ConexaoBanco): void {
  if (!produtosTemTetoAntigo(conexao)) {
    return;
  }
  const chavesAtivas = chavesEstrangeirasAtivas(conexao);
  conexao.exec("PRAGMA foreign_keys = OFF;");
  try {
    executarTransacao(conexao, () => {
      if (produtosTemTetoAntigo(conexao)) {
        copiarProdutosParaTabelaNova(conexao);
      }
    });
  } finally {
    conexao.exec(`PRAGMA foreign_keys = ${chavesAtivas ? "ON" : "OFF"};`);
  }
}

export function executarMigracoes(conexao: ConexaoBanco): void {
  conexao.exec(SQL_TABELAS_BASE);
  conexao.exec(montarSqlTabelaProdutos("produtos"));
  reconstruirProdutosSeNecessario(conexao);
  conexao.exec(SQL_TABELA_RESERVAS);
}
