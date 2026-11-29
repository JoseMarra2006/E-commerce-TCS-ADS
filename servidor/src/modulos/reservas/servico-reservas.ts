import type { ConexaoBanco } from "../../banco/conexao.ts";
import { classificarErroBanco } from "../../banco/erros.ts";
import { buscarUsuarioPorId } from "../usuarios/repositorio-usuarios.ts";
import {
  atualizarQuantidadeReserva,
  buscarReservaDoUsuario,
  cancelarReserva,
  criarReserva,
  listarReservasAtivasDoUsuario,
} from "./repositorio-reservas.ts";
import type {
  DadosAtualizacaoReserva,
  DadosNovaReserva,
  ReservaRegistro,
  ResultadoAtualizacaoReserva,
  ResultadoCancelamentoReserva,
  ResultadoCriacaoReserva,
} from "./tipos-reservas.ts";

export type ResultadoCadastroReserva =
  | ResultadoCriacaoReserva
  | { tipo: "usuario_removido" };

export function listarReservasDoUsuario(
  conexao: ConexaoBanco,
  usuarioId: number,
  agoraMs: number,
): ReservaRegistro[] {
  return listarReservasAtivasDoUsuario(conexao, usuarioId, agoraMs);
}

export function obterReservaDoUsuario(
  conexao: ConexaoBanco,
  reservaId: number,
  usuarioId: number,
  agoraMs: number,
): ReservaRegistro | undefined {
  return buscarReservaDoUsuario(conexao, reservaId, usuarioId, agoraMs);
}

export function cadastrarReserva(
  conexao: ConexaoBanco,
  dados: DadosNovaReserva,
  agoraMs: number,
): ResultadoCadastroReserva {
  try {
    return criarReserva(conexao, dados, agoraMs);
  } catch (erro) {
    if (
      classificarErroBanco(erro).tipo === "chave_estrangeira" &&
      buscarUsuarioPorId(conexao, dados.usuarioId) === null
    ) {
      return { tipo: "usuario_removido" };
    }
    throw erro;
  }
}

export function alterarQuantidadeReserva(
  conexao: ConexaoBanco,
  dados: DadosAtualizacaoReserva,
  agoraMs: number,
): ResultadoAtualizacaoReserva {
  return atualizarQuantidadeReserva(conexao, dados, agoraMs);
}

export function cancelarReservaDoUsuario(
  conexao: ConexaoBanco,
  reservaId: number,
  usuarioId: number,
  agoraMs: number,
): ResultadoCancelamentoReserva {
  return cancelarReserva(conexao, reservaId, usuarioId, agoraMs);
}
