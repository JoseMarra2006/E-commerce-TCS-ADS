import type { Operacoes, ResultadoOperacao } from "../api/operacoes.ts";
import type { OperacoesReservas } from "../api/operacoes-reservas.ts";
import type { AvisoSessao } from "./contexto-sessao.ts";

export const AVISO_SESSAO_ENCERRADA: AvisoSessao = {
  tipo: "aviso",
  texto: "Sua sessão foi encerrada. Faça login novamente.",
};

function criarTratador401(aoNaoAutorizado: () => void) {
  return async function tratar<T>(
    execucao: Promise<ResultadoOperacao<T>>,
  ): Promise<ResultadoOperacao<T>> {
    const resultado = await execucao;
    if (!resultado.ok && resultado.tipo === "http" && resultado.status === 401) {
      aoNaoAutorizado();
    }
    return resultado;
  };
}

export function envolverOperacoesComTratamento401(
  operacoes: Operacoes,
  aoNaoAutorizado: () => void,
): Operacoes {
  const tratar = criarTratador401(aoNaoAutorizado);

  return {
    ...operacoes,
    lerCadastro: (idUsuario, token) => tratar(operacoes.lerCadastro(idUsuario, token)),
    atualizarCadastro: (idUsuario, token, alteracoes) =>
      tratar(operacoes.atualizarCadastro(idUsuario, token, alteracoes)),
    excluirCadastro: (idUsuario, token) => tratar(operacoes.excluirCadastro(idUsuario, token)),
    listarUsuarios: (token) => tratar(operacoes.listarUsuarios(token)),
    listarProdutos: (token) => tratar(operacoes.listarProdutos(token)),
    lerProduto: (idProduto, token) => tratar(operacoes.lerProduto(idProduto, token)),
    criarProduto: (token, dados) => tratar(operacoes.criarProduto(token, dados)),
    atualizarProduto: (idProduto, token, dados) =>
      tratar(operacoes.atualizarProduto(idProduto, token, dados)),
    excluirProduto: (idProduto, token) => tratar(operacoes.excluirProduto(idProduto, token)),
  };
}

export function envolverOperacoesReservasComTratamento401(
  operacoes: OperacoesReservas,
  aoNaoAutorizado: () => void,
): OperacoesReservas {
  const tratar = criarTratador401(aoNaoAutorizado);
  return {
    criarReserva: (token, dados) => tratar(operacoes.criarReserva(token, dados)),
    listarReservas: (token) => tratar(operacoes.listarReservas(token)),
    obterReserva: (idReserva, token) => tratar(operacoes.obterReserva(idReserva, token)),
    atualizarQuantidadeReserva: (idReserva, token, quantidade) =>
      tratar(operacoes.atualizarQuantidadeReserva(idReserva, token, quantidade)),
    cancelarReserva: (idReserva, token) => tratar(operacoes.cancelarReserva(idReserva, token)),
  };
}
