import type { Hono } from "@hono/hono";
import { streamSSE } from "@hono/hono/streaming";
import type {
  InstantaneoEstoque,
  LoteMovimentacoes,
  OuvinteEstoque,
} from "../estoque/central-estoque.ts";
import type { ContadoresReservas } from "../estoque/contadores-reservas.ts";
import type { Movimentacao } from "../estoque/movimentacoes-estoque.ts";

export const EVENTO_SSE_ESTOQUE = "estoque";
export const EVENTO_SSE_MOVIMENTACOES = "movimentacoes";
export const EVENTO_SSE_CONCORRENCIA = "concorrencia";
export const CAMINHO_EVENTOS_ESTOQUE = "/eventos-estoque";

const INTERVALO_PING_MS = 15000;
const LIMITE_FILA_CLIENTE = 1000;

export interface FonteEstoqueAoVivo {
  obterInstantaneo: () => InstantaneoEstoque;
  obterMovimentacoes: () => Movimentacao[];
  obterContadores: () => ContadoresReservas;
  inscrever: (ouvinte: OuvinteEstoque) => () => void;
  zerarContadores: () => void;
}

export interface OpcoesRotasEstoque {
  fonte: FonteEstoqueAoVivo;
  sinalEncerramento: AbortSignal;
  diretorioPublico: URL;
}

function escaparSeparadores(texto: string): string {
  return texto.replaceAll(" ", "\\u2028").replaceAll(
    " ",
    "\\u2029",
  );
}

export function serializarInstantaneoEstoque(
  instantaneo: InstantaneoEstoque,
): string {
  return escaparSeparadores(JSON.stringify({
    sequencia: instantaneo.sequencia,
    estado: instantaneo.estado,
    atualizadoEm: instantaneo.atualizadoEm,
    totais: {
      produtos: instantaneo.totais.produtos,
      estoqueTotal: instantaneo.totais.estoqueTotal,
      unidadesReservadas: instantaneo.totais.unidadesReservadas,
      disponivel: instantaneo.totais.disponivel,
      reservasAtivas: instantaneo.totais.reservasAtivas,
    },
    produtos: instantaneo.produtos.map((linha) => ({
      id: linha.id,
      nome: linha.nome,
      total: linha.total,
      reservado: linha.reservado,
      disponivel: linha.disponivel,
      reservas: linha.reservas,
    })),
    limiteExibicao: instantaneo.limiteExibicao,
  }));
}

export function serializarLoteMovimentacoes(lote: LoteMovimentacoes): string {
  return escaparSeparadores(JSON.stringify({
    completo: lote.completo,
    agrupadas: lote.agrupadas,
    itens: lote.itens.map((item) => ({
      id: item.id,
      horario: item.horario,
      produtoId: item.produtoId,
      texto: item.texto,
      direcao: item.direcao,
      agrupada: item.agrupada,
    })),
  }));
}

export function serializarContadores(contadores: ContadoresReservas): string {
  return JSON.stringify({
    reservasAceitas: contadores.reservasAceitas,
    reservasRecusadasEstoque: contadores.reservasRecusadasEstoque,
    atualizacoesAceitas: contadores.atualizacoesAceitas,
    atualizacoesRecusadasEstoque: contadores.atualizacoesRecusadasEstoque,
    cancelamentos: contadores.cancelamentos,
    recusasPropriedade: contadores.recusasPropriedade,
    outros4xx: contadores.outros4xx,
    respostas5xx: contadores.respostas5xx,
  });
}

function serializarEvento(
  evento: Parameters<OuvinteEstoque>[0],
): { evento: string; dados: string } {
  if (evento.tipo === "estoque") {
    return {
      evento: EVENTO_SSE_ESTOQUE,
      dados: serializarInstantaneoEstoque(evento.instantaneo),
    };
  }
  if (evento.tipo === "movimentacoes") {
    return {
      evento: EVENTO_SSE_MOVIMENTACOES,
      dados: serializarLoteMovimentacoes(evento.lote),
    };
  }
  return {
    evento: EVENTO_SSE_CONCORRENCIA,
    dados: serializarContadores(evento.contadores),
  };
}

function montarEventosIniciais(
  fonte: FonteEstoqueAoVivo,
): { evento: string; dados: string }[] {
  return [
    serializarEvento({
      tipo: "estoque",
      instantaneo: fonte.obterInstantaneo(),
    }),
    serializarEvento({
      tipo: "movimentacoes",
      lote: {
        itens: fonte.obterMovimentacoes(),
        completo: true,
        agrupadas: false,
      },
    }),
    serializarEvento({
      tipo: "concorrencia",
      contadores: fonte.obterContadores(),
    }),
  ];
}

export async function registrarRotasEstoque(
  app: Hono,
  opcoes: OpcoesRotasEstoque,
): Promise<void> {
  const diretorio = new URL("./estoque/", opcoes.diretorioPublico);
  const conteudoVisao = await Deno.readTextFile(
    new URL("./estoque-visao.js", diretorio),
  );
  const conteudoSecao = await Deno.readTextFile(
    new URL("./estoque-secao.js", diretorio),
  );

  app.get("/estoque/estoque-visao.js", () => {
    return new Response(conteudoVisao, {
      headers: { "Content-Type": "text/javascript; charset=utf-8" },
    });
  });

  app.get("/estoque/estoque-secao.js", () => {
    return new Response(conteudoSecao, {
      headers: { "Content-Type": "text/javascript; charset=utf-8" },
    });
  });

  app.post("/acoes/zerar-contadores", (c) => {
    try {
      opcoes.fonte.zerarContadores();
      return c.json({ ok: true, mensagem: "Contadores zerados." });
    } catch {
      return c.json({
        ok: false,
        mensagem: "Não foi possível zerar os contadores.",
      });
    }
  });

  app.get(CAMINHO_EVENTOS_ESTOQUE, (c) => {
    if (opcoes.sinalEncerramento.aborted) {
      return c.text("Servidor encerrando.", 503);
    }

    return streamSSE(c, async (stream) => {
      let ativo = true;
      let resolvedorEspera: (() => void) | null = null;
      const fila: { evento: string; dados: string }[] = [];

      const acordar = () => {
        if (resolvedorEspera) {
          const resolver = resolvedorEspera;
          resolvedorEspera = null;
          resolver();
        }
      };

      let finalizarConexao = () => {};

      const enfileirar = (item: { evento: string; dados: string }) => {
        if (!ativo) {
          return;
        }
        if (fila.length >= LIMITE_FILA_CLIENTE) {
          fila.length = 0;
          finalizarConexao();
          stream.abort();
          return;
        }
        fila.push(item);
        acordar();
      };

      let cancelarInscricao: () => void = () => {};
      try {
        cancelarInscricao = opcoes.fonte.inscrever((evento) => {
          try {
            enfileirar(serializarEvento(evento));
          } catch {
            return;
          }
        });
      } catch {
        cancelarInscricao = () => {};
      }

      const temporizadorPing = setInterval(() => {
        enfileirar({ evento: "ping", dados: "" });
      }, INTERVALO_PING_MS);

      finalizarConexao = () => {
        if (!ativo) {
          return;
        }
        ativo = false;
        try {
          cancelarInscricao();
        } catch {
          cancelarInscricao = () => {};
        }
        clearInterval(temporizadorPing);
        opcoes.sinalEncerramento.removeEventListener(
          "abort",
          finalizarConexao,
        );
        acordar();
      };

      opcoes.sinalEncerramento.addEventListener("abort", finalizarConexao);
      stream.onAbort(finalizarConexao);

      let iniciais: { evento: string; dados: string }[] = [];
      try {
        iniciais = montarEventosIniciais(opcoes.fonte);
      } catch {
        iniciais = [];
      }
      for (const item of iniciais) {
        await stream.writeSSE({ event: item.evento, data: item.dados });
      }

      while (ativo) {
        if (fila.length === 0) {
          await new Promise<void>((resolve) => {
            resolvedorEspera = resolve;
          });
        }

        if (!ativo) {
          break;
        }

        while (fila.length > 0 && ativo) {
          const item = fila.shift();
          if (!item) {
            break;
          }
          await stream.writeSSE({ event: item.evento, data: item.dados });
        }
      }
    });
  });
}
