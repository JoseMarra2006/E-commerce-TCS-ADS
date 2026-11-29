import { lerCampoInteiro, lerCorpoJson } from "../../utilitarios/ler-json.ts";
import { interpretarIdInteiroPositivo } from "../../utilitarios/validar-id.ts";
import type { ResultadoValidacao } from "../usuarios/validacao-usuarios.ts";
import {
  QUANTIDADE_MAXIMA_RESERVA,
  QUANTIDADE_MINIMA_RESERVA,
} from "./tipos-reservas.ts";

export interface CorpoCriacaoReserva {
  produtoId: number;
  quantidade: number;
}

export interface CorpoAtualizacaoReserva {
  quantidade: number;
}

export const MENSAGEM_ID_RESERVA =
  "O id da reserva na URL deve ser um número inteiro positivo.";
export const MENSAGEM_PRODUTO_ID_MINIMO =
  "O campo produtoId deve ser um número inteiro maior ou igual a 1.";
export const MENSAGEM_PRODUTO_ID_GRANDE =
  "O campo produtoId é grande demais para identificar um produto.";
export const MENSAGEM_QUANTIDADE_RESERVA =
  "O campo quantidade deve estar entre 1 e 1.000.000.";

export function validarIdReserva(texto: string): ResultadoValidacao<number> {
  const id = interpretarIdInteiroPositivo(texto);

  if (id === undefined) {
    return { ok: false, mensagem: MENSAGEM_ID_RESERVA };
  }

  return { ok: true, dados: id };
}

export function validarProdutoIdReserva(
  dados: Record<string, unknown>,
): ResultadoValidacao<number> {
  const leitura = lerCampoInteiro(dados, "produtoId", true);
  if (!leitura.ok) {
    return leitura;
  }
  if (!leitura.presente) {
    return { ok: false, mensagem: "O campo produtoId é obrigatório." };
  }
  if (leitura.valor < 1) {
    return { ok: false, mensagem: MENSAGEM_PRODUTO_ID_MINIMO };
  }
  if (!Number.isSafeInteger(leitura.valor)) {
    return { ok: false, mensagem: MENSAGEM_PRODUTO_ID_GRANDE };
  }
  return { ok: true, dados: leitura.valor };
}

export function validarQuantidadeReserva(
  dados: Record<string, unknown>,
): ResultadoValidacao<number> {
  const leitura = lerCampoInteiro(dados, "quantidade", true);
  if (!leitura.ok) {
    return leitura;
  }
  if (!leitura.presente) {
    return { ok: false, mensagem: "O campo quantidade é obrigatório." };
  }
  if (
    leitura.valor < QUANTIDADE_MINIMA_RESERVA ||
    leitura.valor > QUANTIDADE_MAXIMA_RESERVA
  ) {
    return { ok: false, mensagem: MENSAGEM_QUANTIDADE_RESERVA };
  }
  return { ok: true, dados: leitura.valor };
}

export function validarCorpoCriacaoReserva(
  texto: string | null,
): ResultadoValidacao<CorpoCriacaoReserva> {
  const corpo = lerCorpoJson(texto ?? "");
  if (!corpo.ok) {
    return corpo;
  }

  const produtoId = validarProdutoIdReserva(corpo.dados);
  if (!produtoId.ok) {
    return produtoId;
  }

  const quantidade = validarQuantidadeReserva(corpo.dados);
  if (!quantidade.ok) {
    return quantidade;
  }

  return {
    ok: true,
    dados: { produtoId: produtoId.dados, quantidade: quantidade.dados },
  };
}

export function validarCorpoAtualizacaoReserva(
  texto: string | null,
): ResultadoValidacao<CorpoAtualizacaoReserva> {
  const corpo = lerCorpoJson(texto ?? "");
  if (!corpo.ok) {
    return corpo;
  }

  const quantidade = validarQuantidadeReserva(corpo.dados);
  if (!quantidade.ok) {
    return quantidade;
  }

  return { ok: true, dados: { quantidade: quantidade.dados } };
}
