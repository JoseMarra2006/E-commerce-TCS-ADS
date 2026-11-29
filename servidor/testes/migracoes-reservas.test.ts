import "./auxiliares/vigia-arquivos-reais.ts";
import { assert, assertEquals, assertThrows } from "@std/assert";
import { abrirConexao, fecharConexao } from "../src/banco/conexao.ts";
import type { ConexaoBanco } from "../src/banco/conexao.ts";
import { executarMigracoes } from "../src/banco/migracoes.ts";
import { garantirAdmPadrao } from "../src/modulos/usuarios/adm-padrao.ts";
import {
  criarCaminhoBancoTemporario,
  removerBancoTemporario,
} from "./auxiliares/banco-temporario.ts";

const DATA_FIXA = "2026-01-01T00:00:00.000Z";

const DDL_EP2 = `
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

CREATE TABLE IF NOT EXISTS produtos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  nome TEXT NOT NULL,
  descricao TEXT NOT NULL,
  quantidade INTEGER NOT NULL CHECK (
    typeof(quantidade) = 'integer' AND quantidade BETWEEN 0 AND 1000000
  ),
  criado_em TEXT NOT NULL,
  atualizado_em TEXT NOT NULL
);
`;

function comBanco(fn: (conexao: ConexaoBanco) => void | Promise<void>) {
  return async () => {
    const caminho = criarCaminhoBancoTemporario();
    try {
      const conexao = abrirConexao(caminho);
      try {
        await fn(conexao);
      } finally {
        fecharConexao(conexao);
      }
    } finally {
      removerBancoTemporario(caminho);
    }
  };
}

function ler(conexao: ConexaoBanco, sql: string): Record<string, unknown>[] {
  return conexao.prepare(sql).all().map((linha) => ({ ...linha }));
}

function lerDados(conexao: ConexaoBanco) {
  return {
    usuarios: ler(conexao, "SELECT * FROM usuarios ORDER BY id;"),
    sessoes: ler(conexao, "SELECT * FROM sessoes ORDER BY id;"),
    produtos: ler(conexao, "SELECT * FROM produtos ORDER BY id;"),
  };
}

function lerEsquema(conexao: ConexaoBanco) {
  return ler(
    conexao,
    "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_autoindex%' ORDER BY name;",
  );
}

function sqlDe(conexao: ConexaoBanco, nome: string): string {
  const linha = conexao
    .prepare("SELECT sql FROM sqlite_master WHERE name = ?;")
    .get(nome) as { sql: string } | undefined;
  assert(linha !== undefined, `objeto ${nome} não existe`);
  return linha.sql.replace(/\s+/g, " ");
}

function inserirProdutoDireto(
  conexao: ConexaoBanco,
  quantidade: unknown,
  id?: number,
): void {
  conexao
    .prepare(
      "INSERT INTO produtos (id, nome, descricao, quantidade, criado_em, atualizado_em) VALUES (?, 'Produto', 'Descrição', ?, ?, ?);",
    )
    .run(id ?? null, quantidade as number, DATA_FIXA, DATA_FIXA);
}

function inserirReservaDireta(
  conexao: ConexaoBanco,
  valores: {
    usuarioId?: number;
    produtoId?: number;
    quantidade?: unknown;
    criadaEm?: unknown;
    expiraEm?: unknown;
  },
): void {
  conexao
    .prepare(
      "INSERT INTO reservas (usuario_id, produto_id, quantidade, criada_em, expira_em) VALUES (?, ?, ?, ?, ?);",
    )
    .run(
      valores.usuarioId ?? 1,
      valores.produtoId ?? 1,
      (valores.quantidade ?? 1) as number,
      (valores.criadaEm ?? 1000) as number,
      (valores.expiraEm ?? 1180) as number,
    );
}

function popularEsquemaEp2(conexao: ConexaoBanco): void {
  conexao.exec(DDL_EP2);
  const usuario = conexao.prepare(
    "INSERT INTO usuarios (nome, email, senha_hash, senha_salt, papel, criado_em, atualizado_em) VALUES (?, ?, 'hash', 'sal', ?, ?, ?);",
  );
  usuario.run("Admin", "adm@teste.com", "administrador", DATA_FIXA, DATA_FIXA);
  usuario.run("Ana", "ana@exemplo.com", "comum", DATA_FIXA, DATA_FIXA);
  usuario.run("Bruno", "BRUNO@exemplo.com", "comum", DATA_FIXA, DATA_FIXA);
  conexao
    .prepare(
      "INSERT INTO sessoes (id, usuario_id, criado_em) VALUES ('sessao-a', 2, ?), ('sessao-b', 2, ?), ('sessao-c', 1, ?);",
    )
    .run(DATA_FIXA, DATA_FIXA, DATA_FIXA);
  inserirProdutoDireto(conexao, 10);
  inserirProdutoDireto(conexao, 1000000);
  inserirProdutoDireto(conexao, 0);
  inserirProdutoDireto(conexao, 7);
  conexao.prepare("DELETE FROM produtos WHERE id = 4;").run();
  conexao
    .prepare(
      "UPDATE produtos SET nome = 'Ingresso ✨', descricao = '' WHERE id = 3;",
    )
    .run();
}

Deno.test(
  "banco novo: chega ao esquema final com reservas, índices e CHECK de produtos sem teto",
  comBanco((conexao) => {
    executarMigracoes(conexao);
    const nomes = lerEsquema(conexao).map((linha) => linha.name);
    assertEquals(nomes, [
      "idx_reservas_produto_expira",
      "idx_reservas_usuario_id",
      "idx_sessoes_usuario_id",
      "produtos",
      "reservas",
      "sessoes",
      "sqlite_sequence",
      "usuarios",
    ]);
    const sqlProdutos = sqlDe(conexao, "produtos");
    assert(
      sqlProdutos.includes(
        "typeof(quantidade) = 'integer' AND quantidade >= 0",
      ),
    );
    assert(!sqlProdutos.includes("1000000"));
    const sqlReservas = sqlDe(conexao, "reservas");
    assert(sqlReservas.includes("REFERENCES usuarios(id) ON DELETE CASCADE"));
    assert(sqlReservas.includes("REFERENCES produtos(id) ON DELETE CASCADE"));
    assert(sqlReservas.includes("AUTOINCREMENT"));
    assertEquals(
      sqlDe(conexao, "idx_reservas_produto_expira"),
      "CREATE INDEX idx_reservas_produto_expira ON reservas(produto_id, expira_em)",
    );
    assertEquals(
      sqlDe(conexao, "idx_reservas_usuario_id"),
      "CREATE INDEX idx_reservas_usuario_id ON reservas(usuario_id)",
    );
    const colunas = ler(conexao, "PRAGMA table_info(reservas);").map((
      coluna,
    ) => [coluna.name, coluna.type, coluna.notnull, coluna.pk]);
    assertEquals(colunas, [
      ["id", "INTEGER", 0, 1],
      ["usuario_id", "INTEGER", 1, 0],
      ["produto_id", "INTEGER", 1, 0],
      ["quantidade", "INTEGER", 1, 0],
      ["criada_em", "INTEGER", 1, 0],
      ["expira_em", "INTEGER", 1, 0],
    ]);
  }),
);

Deno.test(
  "banco da EP-2 com dados migra sem perder nem alterar nada e ganha reservas e o CHECK relaxado",
  comBanco((conexao) => {
    popularEsquemaEp2(conexao);
    const antes = lerDados(conexao);
    assertEquals(antes.produtos.length, 3);
    const sequenciaAntes = ler(
      conexao,
      "SELECT seq FROM sqlite_sequence WHERE name = 'produtos';",
    );
    assertEquals(sequenciaAntes, [{ seq: 4 }]);
    assertThrows(() => inserirProdutoDireto(conexao, 1000001));

    executarMigracoes(conexao);

    assertEquals(lerDados(conexao), antes);
    assert(!sqlDe(conexao, "produtos").includes("1000000"));
    assert(lerEsquema(conexao).some((linha) => linha.name === "reservas"));
    assertEquals(
      ler(conexao, "SELECT seq FROM sqlite_sequence WHERE name = 'produtos';"),
      sequenciaAntes,
    );
    assertEquals(
      ler(conexao, "PRAGMA foreign_keys;"),
      [{ foreign_keys: 1 }],
    );
    assertEquals(ler(conexao, "PRAGMA foreign_key_check;"), []);
    assertEquals(ler(conexao, "PRAGMA integrity_check;"), [{
      integrity_check: "ok",
    }]);

    inserirProdutoDireto(conexao, 1000001);
    const novo = ler(
      conexao,
      "SELECT id, quantidade FROM produtos ORDER BY id DESC LIMIT 1;",
    );
    assertEquals(novo, [{ id: 5, quantidade: 1000001 }]);
  }),
);

Deno.test(
  "a migração da EP-2 preserva as sessões em cascata e o ADM padrão continua único",
  comBanco(async (conexao) => {
    popularEsquemaEp2(conexao);
    executarMigracoes(conexao);
    await garantirAdmPadrao(conexao, () => {});
    assertEquals(
      ler(
        conexao,
        "SELECT COUNT(*) AS total FROM usuarios WHERE email = 'adm@teste.com' COLLATE NOCASE;",
      ),
      [{ total: 1 }],
    );
    conexao.prepare("DELETE FROM usuarios WHERE id = 2;").run();
    assertEquals(
      ler(conexao, "SELECT id FROM sessoes ORDER BY id;"),
      [{ id: "sessao-c" }],
    );
  }),
);

Deno.test(
  "rodar a migração de novo não altera esquema nem dados, no banco novo e no da EP-2",
  comBanco((conexao) => {
    popularEsquemaEp2(conexao);
    executarMigracoes(conexao);
    inserirReservaDireta(conexao, {
      usuarioId: 2,
      produtoId: 1,
      quantidade: 3,
    });
    const esquema = lerEsquema(conexao);
    const dados = {
      ...lerDados(conexao),
      reservas: ler(conexao, "SELECT * FROM reservas;"),
    };
    const sequencias = ler(
      conexao,
      "SELECT * FROM sqlite_sequence ORDER BY name;",
    );

    executarMigracoes(conexao);
    executarMigracoes(conexao);

    assertEquals(lerEsquema(conexao), esquema);
    assertEquals(
      {
        ...lerDados(conexao),
        reservas: ler(conexao, "SELECT * FROM reservas;"),
      },
      dados,
    );
    assertEquals(
      ler(conexao, "SELECT * FROM sqlite_sequence ORDER BY name;"),
      sequencias,
    );
  }),
);

Deno.test(
  "banco novo migrado duas vezes fica idêntico",
  comBanco((conexao) => {
    executarMigracoes(conexao);
    const esquema = lerEsquema(conexao);
    executarMigracoes(conexao);
    assertEquals(lerEsquema(conexao), esquema);
  }),
);

Deno.test(
  "a migração sem produtos reconstrói a tabela e o primeiro id continua sendo 1",
  comBanco((conexao) => {
    conexao.exec(DDL_EP2);
    executarMigracoes(conexao);
    assert(!sqlDe(conexao, "produtos").includes("1000000"));
    inserirProdutoDireto(conexao, 2);
    assertEquals(ler(conexao, "SELECT id FROM produtos;"), [{ id: 1 }]);
  }),
);

Deno.test(
  "o produto pode ter total acima de 1.000.000, mas nunca negativo nem não inteiro",
  comBanco((conexao) => {
    executarMigracoes(conexao);
    inserirProdutoDireto(conexao, 1000002);
    inserirProdutoDireto(conexao, 5000000);
    for (const valor of [-1, 1.5, "10abc", "abc"]) {
      assertThrows(
        () => inserirProdutoDireto(conexao, valor),
        Error,
        "CHECK constraint failed",
      );
    }
  }),
);

Deno.test(
  "o CHECK de reservas recusa quantidade 0, 1.000.001, não inteira, texto e prazo inválido",
  comBanco((conexao) => {
    executarMigracoes(conexao);
    conexao.exec(
      `INSERT INTO usuarios (nome, email, senha_hash, senha_salt, criado_em, atualizado_em) VALUES ('Ana', 'ana@exemplo.com', 'h', 's', '${DATA_FIXA}', '${DATA_FIXA}');`,
    );
    inserirProdutoDireto(conexao, 10);
    for (const quantidade of [0, -1, 1000001, 1.5, "2x"]) {
      assertThrows(
        () => inserirReservaDireta(conexao, { quantidade }),
        Error,
        "CHECK constraint failed",
        `quantidade ${JSON.stringify(quantidade)}`,
      );
    }
    for (
      const prazo of [
        { criadaEm: 1000, expiraEm: 1000 },
        { criadaEm: 1000, expiraEm: 999 },
        { criadaEm: 1000.5, expiraEm: 1180 },
        { criadaEm: 1000, expiraEm: "1180x" },
      ]
    ) {
      assertThrows(
        () => inserirReservaDireta(conexao, prazo),
        Error,
        "CHECK constraint failed",
      );
    }
    inserirReservaDireta(conexao, { quantidade: 1 });
    inserirReservaDireta(conexao, { quantidade: 1000000 });
    assertEquals(ler(conexao, "SELECT COUNT(*) AS total FROM reservas;"), [{
      total: 2,
    }]);
  }),
);

Deno.test(
  "chaves estrangeiras de reservas: recusa usuário ou produto inexistente e apaga em cascata",
  comBanco((conexao) => {
    executarMigracoes(conexao);
    conexao.exec(
      `INSERT INTO usuarios (nome, email, senha_hash, senha_salt, criado_em, atualizado_em) VALUES ('Ana', 'ana@exemplo.com', 'h', 's', '${DATA_FIXA}', '${DATA_FIXA}'), ('Bia', 'bia@exemplo.com', 'h', 's', '${DATA_FIXA}', '${DATA_FIXA}');`,
    );
    inserirProdutoDireto(conexao, 10);
    inserirProdutoDireto(conexao, 10);
    assertThrows(
      () => inserirReservaDireta(conexao, { usuarioId: 99 }),
      Error,
      "FOREIGN KEY constraint failed",
    );
    assertThrows(
      () => inserirReservaDireta(conexao, { produtoId: 99 }),
      Error,
      "FOREIGN KEY constraint failed",
    );
    inserirReservaDireta(conexao, { usuarioId: 1, produtoId: 1 });
    inserirReservaDireta(conexao, { usuarioId: 2, produtoId: 1 });
    inserirReservaDireta(conexao, { usuarioId: 2, produtoId: 2 });
    conexao.prepare("DELETE FROM usuarios WHERE id = 2;").run();
    assertEquals(ler(conexao, "SELECT usuario_id, produto_id FROM reservas;"), [
      {
        usuario_id: 1,
        produto_id: 1,
      },
    ]);
    conexao.prepare("DELETE FROM produtos WHERE id = 1;").run();
    assertEquals(ler(conexao, "SELECT COUNT(*) AS total FROM reservas;"), [{
      total: 0,
    }]);
  }),
);

Deno.test(
  "a reconstrução de produtos mantém as reservas existentes ligadas ao produto",
  comBanco((conexao) => {
    conexao.exec(DDL_EP2);
    conexao.exec(
      `INSERT INTO usuarios (nome, email, senha_hash, senha_salt, criado_em, atualizado_em) VALUES ('Ana', 'ana@exemplo.com', 'h', 's', '${DATA_FIXA}', '${DATA_FIXA}');`,
    );
    inserirProdutoDireto(conexao, 10);
    conexao.exec(`
CREATE TABLE reservas (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  usuario_id INTEGER NOT NULL REFERENCES usuarios(id) ON DELETE CASCADE,
  produto_id INTEGER NOT NULL REFERENCES produtos(id) ON DELETE CASCADE,
  quantidade INTEGER NOT NULL,
  criada_em INTEGER NOT NULL,
  expira_em INTEGER NOT NULL
);`);
    inserirReservaDireta(conexao, { quantidade: 2 });
    executarMigracoes(conexao);
    assertEquals(ler(conexao, "SELECT produto_id, quantidade FROM reservas;"), [
      {
        produto_id: 1,
        quantidade: 2,
      },
    ]);
    assert(sqlDe(conexao, "reservas").includes("REFERENCES produtos(id)"));
    conexao.prepare("DELETE FROM produtos WHERE id = 1;").run();
    assertEquals(ler(conexao, "SELECT COUNT(*) AS total FROM reservas;"), [{
      total: 0,
    }]);
  }),
);
