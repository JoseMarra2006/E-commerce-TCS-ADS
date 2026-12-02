import { assertEquals } from "@std/assert";
import {
  type ClienteSse,
  type EventoSse,
  lerFluxoSse,
} from "./cliente-sse-teste.ts";

export interface LinhaEventoEstoque {
  id: number;
  nome: string;
  total: number;
  reservado: number;
  disponivel: number;
  reservas: number;
}

export interface EventoEstoque {
  sequencia: number;
  estado: "parado" | "disponivel" | "indisponivel";
  atualizadoEm: string | null;
  totais: {
    produtos: number;
    estoqueTotal: number;
    unidadesReservadas: number;
    disponivel: number;
    reservasAtivas: number;
  };
  produtos: LinhaEventoEstoque[];
  limiteExibicao: number;
}

export interface EventoMovimentacoes {
  completo: boolean;
  agrupadas: boolean;
  itens: {
    id: number;
    horario: string;
    produtoId: number;
    texto: string;
    direcao: string;
    agrupada: boolean;
  }[];
}

export type EventoContadores = Record<string, number>;

export async function conectarEstoque(
  origemPainel: string,
): Promise<ClienteSse> {
  const resposta = await fetch(`${origemPainel}/eventos-estoque`);
  assertEquals(resposta.status, 200);
  assertEquals(
    resposta.headers.get("Content-Type")?.startsWith("text/event-stream"),
    true,
  );
  const cliente = lerFluxoSse(resposta);
  await cliente.esperar(
    (eventos) => eventos.some((e) => e.evento === "concorrencia"),
    "eventos iniciais do estoque",
    3000,
  );
  return cliente;
}

export function eventosDe(cliente: ClienteSse, nome: string): EventoSse[] {
  return cliente.eventos.filter((evento) => evento.evento === nome);
}

export function estoques(cliente: ClienteSse): EventoEstoque[] {
  return eventosDe(cliente, "estoque").map((evento) =>
    JSON.parse(evento.dados) as EventoEstoque
  );
}

export function ultimoEstoque(cliente: ClienteSse): EventoEstoque {
  const lista = estoques(cliente);
  const ultimo = lista.at(-1);
  if (ultimo === undefined) {
    throw new Error("Nenhum evento de estoque recebido.");
  }
  return ultimo;
}

export function lotes(cliente: ClienteSse): EventoMovimentacoes[] {
  return eventosDe(cliente, "movimentacoes").map((evento) =>
    JSON.parse(evento.dados) as EventoMovimentacoes
  );
}

export function textosMovimentacoes(cliente: ClienteSse): string[] {
  return lotes(cliente).flatMap((lote) => lote.itens.map((item) => item.texto));
}

export function ultimosContadores(cliente: ClienteSse): EventoContadores {
  const ultimo = eventosDe(cliente, "concorrencia").at(-1);
  if (ultimo === undefined) {
    throw new Error("Nenhum evento de contadores recebido.");
  }
  return JSON.parse(ultimo.dados) as EventoContadores;
}

export function linhaDe(
  evento: EventoEstoque,
  produtoId: number,
): [number, number, number] | null {
  const linha = evento.produtos.find((item) => item.id === produtoId);
  return linha === undefined
    ? null
    : [linha.total, linha.reservado, linha.disponivel];
}

export async function esperarLinha(
  cliente: ClienteSse,
  produtoId: number,
  esperado: [number, number, number] | null,
  descricao: string,
  limiteMs = 3000,
): Promise<EventoEstoque> {
  await cliente.esperar(
    () => {
      const ultimo = estoques(cliente).at(-1);
      return ultimo !== undefined &&
        JSON.stringify(linhaDe(ultimo, produtoId)) ===
          JSON.stringify(esperado);
    },
    descricao,
    limiteMs,
  );
  return ultimoEstoque(cliente);
}

export function esperarMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
