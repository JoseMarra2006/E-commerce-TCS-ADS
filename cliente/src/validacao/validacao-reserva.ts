import type { DadosReserva } from "../tipos/protocolo.ts";

export const QUANTIDADE_RESERVA_MINIMA = 1;
export const QUANTIDADE_RESERVA_MAXIMA = 1000000;

export const MENSAGEM_QUANTIDADE_RESERVA_VAZIA = "Informe a quantidade.";
export const MENSAGEM_QUANTIDADE_RESERVA_FORMATO =
  "Digite apenas números inteiros, sem sinais, pontos, vírgulas ou letras.";
export const MENSAGEM_QUANTIDADE_RESERVA_FAIXA = "A quantidade deve estar entre 1 e 1.000.000.";
export const MENSAGEM_PRODUTO_RESERVA_INVALIDO = "O produto informado é inválido.";

const PADRAO_DIGITOS_ASCII = /^[0-9]+$/;
const DIGITOS_QUANTIDADE_MAXIMA = String(QUANTIDADE_RESERVA_MAXIMA).length;

export type ResultadoQuantidadeReserva = { ok: true; valor: number } | { ok: false; mensagem: string };

export interface ErrosReserva {
  produtoId?: string;
  quantidade?: string;
}

export type ResultadoDadosReserva =
  | { ok: true; dados: DadosReserva }
  | { ok: false; erros: ErrosReserva };

export function ehProdutoIdReservaValido(valor: unknown): valor is number {
  return typeof valor === "number" && Number.isSafeInteger(valor) && valor >= 1;
}

export function ehQuantidadeReservaValida(valor: unknown): valor is number {
  return typeof valor === "number" && Number.isSafeInteger(valor) &&
    valor >= QUANTIDADE_RESERVA_MINIMA && valor <= QUANTIDADE_RESERVA_MAXIMA;
}

export function validarQuantidadeReserva(texto: string): ResultadoQuantidadeReserva {
  const aparado = texto.trim();
  if (aparado === "") {
    return { ok: false, mensagem: MENSAGEM_QUANTIDADE_RESERVA_VAZIA };
  }
  if (!PADRAO_DIGITOS_ASCII.test(aparado)) {
    return { ok: false, mensagem: MENSAGEM_QUANTIDADE_RESERVA_FORMATO };
  }
  const semZerosAEsquerda = aparado.replace(/^0+/, "");
  if (semZerosAEsquerda === "" || semZerosAEsquerda.length > DIGITOS_QUANTIDADE_MAXIMA) {
    return { ok: false, mensagem: MENSAGEM_QUANTIDADE_RESERVA_FAIXA };
  }
  const numero = Number(semZerosAEsquerda);
  if (!ehQuantidadeReservaValida(numero)) {
    return { ok: false, mensagem: MENSAGEM_QUANTIDADE_RESERVA_FAIXA };
  }
  return { ok: true, valor: numero };
}

export function validarDadosReserva(produtoId: unknown, quantidadeTexto: string): ResultadoDadosReserva {
  const quantidade = validarQuantidadeReserva(quantidadeTexto);
  const produtoValido = ehProdutoIdReservaValido(produtoId);
  if (produtoValido && quantidade.ok) {
    return { ok: true, dados: { produtoId, quantidade: quantidade.valor } };
  }
  const erros: ErrosReserva = {};
  if (!produtoValido) {
    erros.produtoId = MENSAGEM_PRODUTO_RESERVA_INVALIDO;
  }
  if (!quantidade.ok) {
    erros.quantidade = quantidade.mensagem;
  }
  return { ok: false, erros };
}
