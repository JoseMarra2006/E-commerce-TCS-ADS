import type { DadosReserva, RespostaReserva } from "../tipos/protocolo.ts";
import {
  ehProdutoIdReservaValido,
  ehQuantidadeReservaValida,
  MENSAGEM_QUANTIDADE_RESERVA_FAIXA,
} from "../validacao/validacao-reserva.ts";
import type { ClienteHttp } from "./cliente-http.ts";
import {
  caminhoComId,
  extrairConfirmacao,
  extrairDados,
  falhaIdInvalido,
  MENSAGEM_ID_INVALIDO,
} from "./operacoes.ts";
import type { ResultadoOperacao } from "./operacoes.ts";
import { lerListaReservas, lerRespostaReserva } from "./validar-respostas.ts";

export const CAMINHO_RESERVAS = "/api/v1/orders";

export interface OperacoesReservas {
  criarReserva: (token: string, dados: DadosReserva) => Promise<ResultadoOperacao<RespostaReserva>>;
  listarReservas: (token: string) => Promise<ResultadoOperacao<RespostaReserva[]>>;
  obterReserva: (idReserva: number, token: string) => Promise<ResultadoOperacao<RespostaReserva>>;
  atualizarQuantidadeReserva: (
    idReserva: number,
    token: string,
    quantidade: number,
  ) => Promise<ResultadoOperacao<RespostaReserva>>;
  cancelarReserva: (idReserva: number, token: string) => Promise<ResultadoOperacao<true>>;
}

function falhaEntrada<T>(mensagem: string): ResultadoOperacao<T> {
  return { ok: false, tipo: "entrada_invalida", status: null, mensagem };
}

export function criarOperacoesReservas(cliente: ClienteHttp): OperacoesReservas {
  return {
    criarReserva: async (token, dados) => {
      if (!ehProdutoIdReservaValido(dados.produtoId)) {
        return falhaEntrada(MENSAGEM_ID_INVALIDO);
      }
      if (!ehQuantidadeReservaValida(dados.quantidade)) {
        return falhaEntrada(MENSAGEM_QUANTIDADE_RESERVA_FAIXA);
      }
      return extrairDados(
        await cliente.enviar({
          metodo: "POST",
          caminho: CAMINHO_RESERVAS,
          token,
          corpo: { produtoId: dados.produtoId, quantidade: dados.quantidade },
        }),
        lerRespostaReserva,
      );
    },

    listarReservas: async (token) =>
      extrairDados(
        await cliente.enviar({ metodo: "GET", caminho: CAMINHO_RESERVAS, token }),
        lerListaReservas,
      ),

    obterReserva: async (idReserva, token) => {
      const caminho = caminhoComId(CAMINHO_RESERVAS, idReserva);
      if (caminho === null) {
        return falhaIdInvalido();
      }
      return extrairDados(await cliente.enviar({ metodo: "GET", caminho, token }), lerRespostaReserva);
    },

    atualizarQuantidadeReserva: async (idReserva, token, quantidade) => {
      const caminho = caminhoComId(CAMINHO_RESERVAS, idReserva);
      if (caminho === null) {
        return falhaIdInvalido();
      }
      if (!ehQuantidadeReservaValida(quantidade)) {
        return falhaEntrada(MENSAGEM_QUANTIDADE_RESERVA_FAIXA);
      }
      return extrairDados(
        await cliente.enviar({ metodo: "PUT", caminho, token, corpo: { quantidade } }),
        lerRespostaReserva,
      );
    },

    cancelarReserva: async (idReserva, token) => {
      const caminho = caminhoComId(CAMINHO_RESERVAS, idReserva);
      if (caminho === null) {
        return falhaIdInvalido();
      }
      return extrairConfirmacao(await cliente.enviar({ metodo: "DELETE", caminho, token }));
    },
  };
}
