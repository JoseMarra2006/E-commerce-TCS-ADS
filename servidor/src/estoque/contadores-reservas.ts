import {
  extrairCaminho,
  extrairSegmentoDoId,
} from "../pool/caminho-requisicao.ts";
import { CAMINHO_RESERVAS } from "../utilitarios/caminhos-api.ts";

export interface ContadoresReservas {
  reservasAceitas: number;
  reservasRecusadasEstoque: number;
  atualizacoesAceitas: number;
  atualizacoesRecusadasEstoque: number;
  cancelamentos: number;
  recusasPropriedade: number;
  outros4xx: number;
  respostas5xx: number;
}

export type ChaveContador = keyof ContadoresReservas;

export function criarContadoresZerados(): ContadoresReservas {
  return {
    reservasAceitas: 0,
    reservasRecusadasEstoque: 0,
    atualizacoesAceitas: 0,
    atualizacoesRecusadasEstoque: 0,
    cancelamentos: 0,
    recusasPropriedade: 0,
    outros4xx: 0,
    respostas5xx: 0,
  };
}

function classificarColecao(
  metodo: string,
  status: number,
): ChaveContador | null {
  if (metodo === "POST" && status === 201) {
    return "reservasAceitas";
  }
  if (metodo === "POST" && status === 409) {
    return "reservasRecusadasEstoque";
  }
  return null;
}

function classificarItem(metodo: string, status: number): ChaveContador | null {
  const atualizacao = metodo === "PUT" || metodo === "PATCH";
  if (atualizacao && status === 200) {
    return "atualizacoesAceitas";
  }
  if (atualizacao && status === 409) {
    return "atualizacoesRecusadasEstoque";
  }
  if (metodo === "DELETE" && status === 204) {
    return "cancelamentos";
  }
  return null;
}

export function classificarRespostaReserva(
  metodo: string,
  endereco: string,
  status: number,
): ChaveContador | null {
  const caminho = extrairCaminho(endereco);
  if (caminho === null) {
    return null;
  }

  const ehColecao = caminho === CAMINHO_RESERVAS;
  const ehItem = extrairSegmentoDoId(caminho, CAMINHO_RESERVAS) !== null;
  if (!ehColecao && !ehItem) {
    return null;
  }

  if (status >= 500 && status <= 599) {
    return "respostas5xx";
  }

  const metodoNormalizado = metodo.toUpperCase();
  const especifica = ehColecao
    ? classificarColecao(metodoNormalizado, status)
    : classificarItem(metodoNormalizado, status);
  if (especifica !== null) {
    return especifica;
  }

  if (status === 403) {
    return "recusasPropriedade";
  }
  if (status >= 400 && status <= 499) {
    return "outros4xx";
  }
  return null;
}
