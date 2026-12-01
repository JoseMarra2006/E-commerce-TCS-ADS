import type { RespostaReserva } from "../tipos/protocolo.ts";
import {
  atualizarContagem,
  type ContagemReserva,
  formatarRestante,
  iniciarContagem,
  restanteSegundos,
} from "./contagem-reserva.ts";
import { formatarQuantidade } from "./formatacao-produto.ts";

export interface ReservaAcompanhada {
  reserva: RespostaReserva;
  contagem: ContagemReserva;
}

export interface ItemReserva {
  id: number;
  produtoId: number;
  nomeProduto: string;
  descricaoProduto: string;
  quantidade: number;
  quantidadeTexto: string;
  criadaEm: string;
  expiraEm: string;
  restanteSegundos: number;
  restanteTexto: string;
  expirada: boolean;
}

export interface TotaisReservas {
  reservasAtivas: number;
  unidadesReservadas: number;
}

function instanteCriacao(criadaEm: string): number {
  const instante = Date.parse(criadaEm);
  return Number.isFinite(instante) ? instante : Number.NEGATIVE_INFINITY;
}

function compararMaisRecentesPrimeiro(a: RespostaReserva, b: RespostaReserva): number {
  const instanteA = instanteCriacao(a.criadaEm);
  const instanteB = instanteCriacao(b.criadaEm);
  if (instanteA !== instanteB) {
    return instanteA > instanteB ? -1 : 1;
  }
  return b.id - a.id;
}

export function acompanharReservas(
  reservas: readonly RespostaReserva[],
  agoraMonotonicoMs: number,
): ReservaAcompanhada[] {
  return [...reservas]
    .sort(compararMaisRecentesPrimeiro)
    .map((reserva) => ({ reserva, contagem: iniciarContagem(reserva, agoraMonotonicoMs) }));
}

export function atualizarReservasAcompanhadas(
  acompanhadas: readonly ReservaAcompanhada[],
  agoraMonotonicoMs: number,
): ReservaAcompanhada[] {
  return acompanhadas.map((item) => ({
    reserva: item.reserva,
    contagem: atualizarContagem(item.contagem, agoraMonotonicoMs),
  }));
}

export function montarItemReserva(
  acompanhada: ReservaAcompanhada,
  agoraMonotonicoMs: number,
): ItemReserva {
  const { reserva, contagem } = acompanhada;
  const restante = restanteSegundos(contagem, agoraMonotonicoMs);
  return {
    id: reserva.id,
    produtoId: reserva.produto.id,
    nomeProduto: reserva.produto.nome,
    descricaoProduto: reserva.produto.descricao,
    quantidade: reserva.quantidade,
    quantidadeTexto: formatarQuantidade(reserva.quantidade),
    criadaEm: reserva.criadaEm,
    expiraEm: reserva.expiraEm,
    restanteSegundos: restante,
    restanteTexto: formatarRestante(restante),
    expirada: restante === 0,
  };
}

export function montarItensReservas(
  acompanhadas: readonly ReservaAcompanhada[],
  agoraMonotonicoMs: number,
): ItemReserva[] {
  return acompanhadas.map((item) => montarItemReserva(item, agoraMonotonicoMs));
}

export function itensAtivos(itens: readonly ItemReserva[]): ItemReserva[] {
  return itens.filter((item) => !item.expirada);
}

export function calcularTotaisReservas(itens: readonly ItemReserva[]): TotaisReservas {
  const ativos = itensAtivos(itens);
  return {
    reservasAtivas: ativos.length,
    unidadesReservadas: ativos.reduce((soma, item) => soma + item.quantidade, 0),
  };
}

export function textoContadorReservas(totais: TotaisReservas): string {
  if (totais.reservasAtivas === 0) {
    return "Nenhuma reserva ativa";
  }
  const reservas = totais.reservasAtivas === 1
    ? "1 reserva ativa"
    : `${totais.reservasAtivas} reservas ativas`;
  const unidades = totais.unidadesReservadas === 1
    ? "1 unidade"
    : `${formatarQuantidade(totais.unidadesReservadas)} unidades`;
  return `${reservas}, ${unidades}`;
}
