import { createElement } from "react";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { MemoryRouter, matchRoutes } from "react-router";
import { describe, expect, it } from "vitest";
import type { OperacoesReservas } from "../src/api/operacoes-reservas.ts";
import type { Operacoes } from "../src/api/operacoes.ts";
import { ContextoConexao } from "../src/contextos/contexto-conexao.ts";
import { ContextoOperacoes } from "../src/contextos/contexto-operacoes.ts";
import { ContextoOperacoesReservas } from "../src/contextos/contexto-operacoes-reservas.ts";
import { ContextoRegistros } from "../src/contextos/contexto-registros.ts";
import { ContextoSessao } from "../src/contextos/contexto-sessao.ts";
import type { SessaoAtiva } from "../src/contextos/contexto-sessao.ts";
import { ContextoTema } from "../src/contextos/contexto-tema.ts";
import { acompanharReservas, montarItensReservas } from "../src/paginas/lista-reservas.ts";
import { montarLinhasProdutos } from "../src/paginas/lista-produtos.ts";
import { TabelaProdutos } from "../src/paginas/TabelaProdutos.tsx";
import { TabelaReservas } from "../src/paginas/TabelaReservas.tsx";
import { decidirAcesso } from "../src/rotas/destinos.ts";
import { ConfiguracaoRotas } from "../src/rotas/ConfiguracaoRotas.tsx";
import type { RespostaReserva } from "../src/tipos/protocolo.ts";

const conexao = { ip: "10.20.50.123", porta: 20000 };
const administrador = { id: 1, nome: "Admin Teste", email: "adm@teste.com", admin: true };
const comum = { id: 5, nome: "Ana Lima", email: "ana@exemplo.com", admin: false };
const HOSTIL = "<img src=x onerror=alert(1)>";

function sessaoDe(usuario: SessaoAtiva["usuario"]): SessaoAtiva {
  return { token: "jwt-teste", idSessao: "sessao-teste", usuario };
}

function semAcao(): void {
  return;
}

function renderizar(caminho: string, sessao: SessaoAtiva | null) {
  const chamadas: string[] = [];
  const pendente = <T>(nome: string): Promise<T> => {
    chamadas.push(nome);
    return new Promise<T>(() => {});
  };
  const operacoes: Operacoes = {
    cadastrar: () => pendente("cadastrar"),
    entrar: () => pendente("entrar"),
    lerCadastro: () => pendente("lerCadastro"),
    atualizarCadastro: () => pendente("atualizarCadastro"),
    excluirCadastro: () => pendente("excluirCadastro"),
    sair: () => pendente("sair"),
    listarUsuarios: () => pendente("listarUsuarios"),
    listarProdutos: () => pendente("listarProdutos"),
    lerProduto: () => pendente("lerProduto"),
    criarProduto: () => pendente("criarProduto"),
    atualizarProduto: () => pendente("atualizarProduto"),
    excluirProduto: () => pendente("excluirProduto"),
    verificarServidor: () => pendente("verificarServidor"),
  };
  const operacoesReservas: OperacoesReservas = {
    criarReserva: () => pendente("criarReserva"),
    listarReservas: () => pendente("listarReservas"),
    obterReserva: () => pendente("obterReserva"),
    atualizarQuantidadeReserva: () => pendente("atualizarQuantidadeReserva"),
    cancelarReserva: () => pendente("cancelarReserva"),
  };
  const arvore: ReactNode = createElement(
    ContextoTema,
    { value: { tema: "claro", alternar: semAcao } },
    createElement(
      ContextoConexao,
      {
        value: {
          conexao,
          definirConexao: semAcao,
          limparConexao: semAcao,
          obterConexaoAtual: () => conexao,
        },
      },
      createElement(
        ContextoSessao,
        {
          value: {
            sessao,
            avisoSessao: null,
            iniciarSessao: semAcao,
            atualizarUsuario: semAcao,
            encerrarSessaoLocal: semAcao,
            consumirAvisoSessao: () => null,
          },
        },
        createElement(
          ContextoOperacoes,
          { value: operacoes },
          createElement(
            ContextoOperacoesReservas,
            { value: operacoesReservas },
            createElement(
              ContextoRegistros,
              { value: { registros: [], adicionarRegistro: semAcao, limparRegistros: semAcao } },
              createElement(MemoryRouter, { initialEntries: [caminho] }, createElement(ConfiguracaoRotas)),
            ),
          ),
        ),
      ),
    ),
  );
  return { html: renderToStaticMarkup(arvore), chamadas };
}

function navegacao(html: string): string {
  return /<nav aria-label="Navegação principal"[^>]*>.*?<\/nav>/s.exec(html)?.[0] ?? "";
}

function contar(texto: string, trecho: string): number {
  return texto.split(trecho).length - 1;
}

describe("menu: Minhas reservas para qualquer usuário logado", () => {
  it("comum e ADM veem o link, entre Produtos e Usuários", () => {
    expect(navegacao(renderizar("/perfil", sessaoDe(comum)).html)).toMatch(
      /href="\/produtos"[^>]*>Produtos<\/a>.*href="\/reservas"[^>]*>Minhas reservas<\/a>/s,
    );
    expect(navegacao(renderizar("/perfil", sessaoDe(administrador)).html)).toMatch(
      /Produtos<\/a>.*href="\/reservas"[^>]*>Minhas reservas<\/a>.*Usuários<\/a>/s,
    );
  });

  it("marca Minhas reservas na lista e no detalhe, e Produtos no formulário de reserva", () => {
    for (const caminho of ["/reservas", "/reservas/5"]) {
      const nav = navegacao(renderizar(caminho, sessaoDe(comum)).html);
      expect(nav, caminho).toMatch(/<a aria-current="page"[^>]*href="\/reservas"/);
      expect(contar(nav, 'aria-current="page"'), caminho).toBe(1);
    }
    expect(navegacao(renderizar("/produtos/3/reservar", sessaoDe(comum)).html)).toMatch(
      /<a aria-current="page"[^>]*href="\/produtos"/,
    );
  });
});

describe("primeiro quadro das telas novas, sem requisição antes dos efeitos", () => {
  it("Minhas reservas: h1 e carregando em role status", () => {
    for (const usuario of [comum, administrador]) {
      const { html, chamadas } = renderizar("/reservas", sessaoDe(usuario));
      expect(html).toMatch(/<h1[^>]*>Minhas reservas<\/h1>/);
      expect(html).toMatch(/<p role="status"[^>]*>Carregando suas reservas\.\.\.<\/p>/);
      expect(html).not.toContain("<table");
      expect(chamadas).toEqual([]);
    }
  });

  it("detalhe: carregando e link de volta; ADM e comum iguais", () => {
    const comoComum = renderizar("/reservas/5", sessaoDe(comum));
    expect(comoComum.html).toMatch(/<h1[^>]*>Detalhes da reserva<\/h1>/);
    expect(comoComum.html).toContain("Carregando dados da reserva...");
    expect(comoComum.html).toMatch(/href="\/reservas"[^>]*>Voltar para minhas reservas<\/a>/);
    expect(comoComum.chamadas).toEqual([]);
    const principal = (html: string) => /<main.*<\/main>/s.exec(html)?.[0];
    expect(principal(renderizar("/reservas/5", sessaoDe(administrador)).html)).toBe(principal(comoComum.html));
  });

  it("detalhe com id inválido: mensagem, link e nenhuma requisição", () => {
    for (const caminho of ["/reservas/abc", "/reservas/0", "/reservas/1.5", "/reservas/-3"]) {
      const { html, chamadas } = renderizar(caminho, sessaoDe(comum));
      expect(html, caminho).toContain("Identificador de reserva inválido.");
      expect(html, caminho).not.toContain("Carregando dados da reserva");
      expect(chamadas, caminho).toEqual([]);
    }
  });

  it("reservar produto: h1, carregando e id inválido sem requisição", () => {
    const { html, chamadas } = renderizar("/produtos/3/reservar", sessaoDe(comum));
    expect(html).toMatch(/<h1[^>]*>Reservar produto<\/h1>/);
    expect(html).toContain("Carregando dados do produto...");
    expect(chamadas).toEqual([]);
    const invalido = renderizar("/produtos/abc/reservar", sessaoDe(comum));
    expect(invalido.html).toContain("Identificador de produto inválido.");
    expect(invalido.chamadas).toEqual([]);
  });

  it("sem sessão nenhuma tela de reserva é renderizada", () => {
    for (const caminho of ["/reservas", "/reservas/5", "/produtos/3/reservar"]) {
      const { html, chamadas } = renderizar(caminho, null);
      expect(html, caminho).not.toContain("<h1");
      expect(chamadas, caminho).toEqual([]);
    }
  });
});

describe("rotas e requisitos", () => {
  const rotas = [
    { path: "/produtos/:id" },
    { path: "/produtos/:id/editar" },
    { path: "/produtos/:id/reservar" },
    { path: "/produtos/novo" },
    { path: "/reservas" },
    { path: "/reservas/:id" },
  ];

  it("cada caminho casa com a rota certa", () => {
    const casada = (caminho: string) => matchRoutes(rotas, caminho)?.at(-1)?.route.path;
    expect(casada("/produtos/7/reservar")).toBe("/produtos/:id/reservar");
    expect(casada("/produtos/7/editar")).toBe("/produtos/:id/editar");
    expect(casada("/reservas")).toBe("/reservas");
    expect(casada("/reservas/12")).toBe("/reservas/:id");
  });

  it("requisito sessao: comum e ADM entram, sem sessão vai ao login", () => {
    expect(decidirAcesso("sessao", true, true, false)).toEqual({ permitido: true });
    expect(decidirAcesso("sessao", true, true, true)).toEqual({ permitido: true });
    expect(decidirAcesso("sessao", true, false)).toEqual({ permitido: false, destino: "/login" });
  });
});

function reserva(id: number, nome: string, tempo: number, quantidade = 1): RespostaReserva {
  return {
    id,
    produto: { id: 100 + id, nome, descricao: "" },
    quantidade,
    criadaEm: `2026-11-25T18:3${id}:00Z`,
    expiraEm: "2026-11-25T18:39:00Z",
    tempoRestanteSegundos: tempo,
  };
}

describe("TabelaReservas", () => {
  const acompanhadas = acompanharReservas(
    [reserva(1, HOSTIL, 180, 2), reserva(2, "Camarote", 20), reserva(3, "Pista", 1)],
    0,
  );
  const html = renderToStaticMarkup(
    createElement(
      MemoryRouter,
      null,
      createElement(TabelaReservas, { itens: montarItensReservas(acompanhadas, 1000), recarregando: false }),
    ),
  );

  it("colunas, contagem em role timer com rótulo legível e sem aria-live", () => {
    expect(contar(html, '<th scope="col"')).toBe(4);
    expect(html).toContain('role="timer"');
    expect(html).toContain('aria-label="Tempo restante para o pagamento: 2 minutos e 59 segundos"');
    expect(html).toContain(">02:59</span>");
    expect(html).toContain(">00:19</span>");
    expect(html).not.toContain("aria-live");
  });

  it("a expirada mostra Expirada e não tem ações", () => {
    expect(contar(html, ">Expirada</span>")).toBe(1);
    expect(contar(html, ">Ver detalhes</a>")).toBe(2);
    expect(html).not.toContain('href="/reservas/3"');
    expect(html).toContain('href="/reservas/1"');
  });

  it("textos hostis saem escapados", () => {
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
    expect(html).not.toContain("<img");
  });
});

describe("TabelaProdutos com Reservar", () => {
  const linhas = montarLinhasProdutos([
    { id: 3, nome: "Pista", descricao: "", quantidade: 10 },
    { id: 4, nome: "Camarote", descricao: "", quantidade: 0 },
  ]);

  function tabela(mostrarReservar: boolean): string {
    return renderToStaticMarkup(
      createElement(MemoryRouter, null, createElement(TabelaProdutos, { linhas, recarregando: false, mostrarReservar })),
    );
  }

  it("Reservar por produto com estoque, Esgotado desabilitado no produto zerado", () => {
    const html = tabela(true);
    expect(html).toMatch(/href="\/produtos\/3\/reservar"[^>]*>Reservar<\/a>/);
    expect(html).toContain('aria-label="Reservar Pista"');
    expect(html).not.toContain('href="/produtos/4/reservar"');
    expect(html).toMatch(/aria-disabled="true"[^>]*>Esgotado<\/span>/);
  });

  it("sem a propriedade, a tabela continua como antes", () => {
    expect(tabela(false)).not.toContain("Reservar");
  });
});
