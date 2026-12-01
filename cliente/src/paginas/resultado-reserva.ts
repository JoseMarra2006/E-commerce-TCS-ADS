import type { ResultadoOperacao } from "../api/operacoes.ts";
import { AVISO_SESSAO_ENCERRADA } from "../contextos/tratamento-401.ts";

export type OperacaoReserva = "criar" | "listar" | "consultar" | "atualizar" | "cancelar";

export type CodigoFalhaReserva =
  | "entrada_invalida"
  | "sessao_encerrada"
  | "dados_recusados"
  | "reserva_indisponivel"
  | "produto_nao_encontrado"
  | "estoque_insuficiente"
  | "falha";

export interface FalhaReserva {
  ok: false;
  codigo: CodigoFalhaReserva;
  status: number | null;
  mensagem: string;
}

export type ResultadoReserva<T> = { ok: true; dados: T } | FalhaReserva;

export type AcaoEstoqueAposReserva = "recarregar_produtos" | "nenhuma";

export const MENSAGEM_RESERVA_INDISPONIVEL =
  "Esta reserva não está mais disponível. Ela pode ter expirado, sido cancelada ou não ser sua.";
export const MENSAGEM_PRODUTO_DA_RESERVA_NAO_ENCONTRADO =
  "O produto não foi encontrado. Ele pode ter sido excluído.";
export const MENSAGEM_ESTOQUE_INSUFICIENTE =
  "Estoque insuficiente para a quantidade pedida. Confira o estoque atualizado e tente novamente.";

const OPERACOES_COM_ID: readonly OperacaoReserva[] = ["consultar", "atualizar", "cancelar"];
const OPERACOES_QUE_RESERVAM: readonly OperacaoReserva[] = ["criar", "atualizar"];
const OPERACOES_QUE_MUDAM_ESTOQUE: readonly OperacaoReserva[] = ["criar", "atualizar", "cancelar"];

function falha(codigo: CodigoFalhaReserva, status: number | null, mensagem: string): FalhaReserva {
  return { ok: false, codigo, status, mensagem };
}

export function traduzirResultadoReserva<T>(
  operacao: OperacaoReserva,
  resultado: ResultadoOperacao<T>,
): ResultadoReserva<T> {
  if (resultado.ok) {
    return { ok: true, dados: resultado.dados };
  }
  if (resultado.tipo === "entrada_invalida") {
    return falha("entrada_invalida", null, resultado.mensagem);
  }
  if (resultado.tipo !== "http") {
    return falha("falha", resultado.status, resultado.mensagem);
  }
  const status = resultado.status;
  if (status === 401) {
    return falha("sessao_encerrada", status, AVISO_SESSAO_ENCERRADA.texto);
  }
  if (status === 400) {
    return falha("dados_recusados", status, resultado.mensagem);
  }
  if ((status === 403 || status === 404) && OPERACOES_COM_ID.includes(operacao)) {
    return falha("reserva_indisponivel", status, MENSAGEM_RESERVA_INDISPONIVEL);
  }
  if (status === 404 && operacao === "criar") {
    return falha("produto_nao_encontrado", status, MENSAGEM_PRODUTO_DA_RESERVA_NAO_ENCONTRADO);
  }
  if (status === 409 && OPERACOES_QUE_RESERVAM.includes(operacao)) {
    return falha("estoque_insuficiente", status, MENSAGEM_ESTOQUE_INSUFICIENTE);
  }
  return falha("falha", status, resultado.mensagem);
}

export function acaoEstoqueAposReserva<T>(
  operacao: OperacaoReserva,
  resultado: ResultadoReserva<T>,
): AcaoEstoqueAposReserva {
  if (!OPERACOES_QUE_MUDAM_ESTOQUE.includes(operacao)) {
    return "nenhuma";
  }
  if (resultado.ok) {
    return "recarregar_produtos";
  }
  return resultado.codigo === "estoque_insuficiente" || resultado.codigo === "reserva_indisponivel"
    ? "recarregar_produtos"
    : "nenhuma";
}
