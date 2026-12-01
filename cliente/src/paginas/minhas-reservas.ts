import type { RespostaReserva } from "../tipos/protocolo.ts";
import {
  acompanharReservas,
  atualizarReservasAcompanhadas,
  calcularTotaisReservas,
  montarItensReservas,
  textoContadorReservas,
} from "./lista-reservas.ts";
import type { ItemReserva, ReservaAcompanhada } from "./lista-reservas.ts";

export const INTERVALO_TIQUE_MS = 1000;
export const ATRASO_RECARGA_APOS_EXPIRACAO_MS = 2500;
export const TEXTO_SEM_RESERVAS = "Você não tem reservas ativas.";
export const ROTULO_EXPIRADA = "Expirada";

export type EstadoMinhasReservas =
  | { fase: "carregando"; agora: number }
  | {
    fase: "sucesso";
    agora: number;
    acompanhadas: ReservaAcompanhada[];
    recarregando: boolean;
    recargaAgendadaEm: number | null;
  }
  | { fase: "erro"; agora: number; mensagem: string };

export type AcaoMinhasReservas =
  | { tipo: "recarregar" }
  | { tipo: "recebido"; reservas: readonly RespostaReserva[]; agora: number }
  | { tipo: "falhou"; mensagem: string }
  | { tipo: "tique"; agora: number };

export function criarEstadoMinhasReservas(agora: number): EstadoMinhasReservas {
  return { fase: "carregando", agora };
}

function temExpirada(acompanhadas: readonly ReservaAcompanhada[], agora: number): boolean {
  return montarItensReservas(acompanhadas, agora).some((item) => item.expirada);
}

function avancar(
  estado: Extract<EstadoMinhasReservas, { fase: "sucesso" }>,
  agora: number,
): EstadoMinhasReservas {
  const acompanhadas = atualizarReservasAcompanhadas(estado.acompanhadas, agora);
  const instante = Math.max(agora, estado.agora);
  const agendar = estado.recargaAgendadaEm === null && !estado.recarregando &&
    temExpirada(acompanhadas, instante);
  return {
    ...estado,
    agora: instante,
    acompanhadas,
    recargaAgendadaEm: agendar ? instante : estado.recargaAgendadaEm,
  };
}

export function reduzirMinhasReservas(
  estado: EstadoMinhasReservas,
  acao: AcaoMinhasReservas,
): EstadoMinhasReservas {
  switch (acao.tipo) {
    case "recarregar":
      if (estado.fase === "sucesso") {
        return { ...estado, recarregando: true };
      }
      return { fase: "carregando", agora: estado.agora };
    case "recebido":
      return {
        fase: "sucesso",
        agora: acao.agora,
        acompanhadas: acompanharReservas(acao.reservas, acao.agora),
        recarregando: false,
        recargaAgendadaEm: null,
      };
    case "falhou":
      return { fase: "erro", agora: estado.agora, mensagem: acao.mensagem };
    case "tique":
      if (estado.fase === "sucesso") {
        return avancar(estado, acao.agora);
      }
      return { ...estado, agora: Math.max(acao.agora, estado.agora) };
  }
}

export function itensMinhasReservas(estado: EstadoMinhasReservas): ItemReserva[] {
  return estado.fase === "sucesso" ? montarItensReservas(estado.acompanhadas, estado.agora) : [];
}

export function textoSituacaoMinhasReservas(estado: EstadoMinhasReservas): string {
  switch (estado.fase) {
    case "carregando":
      return "Carregando suas reservas...";
    case "erro":
      return "";
    case "sucesso":
      return estado.recarregando
        ? "Atualizando suas reservas..."
        : textoContadorReservas(calcularTotaisReservas(itensMinhasReservas(estado)));
  }
}

export function recargaAgendada(estado: EstadoMinhasReservas): number | null {
  return estado.fase === "sucesso" ? estado.recargaAgendadaEm : null;
}
