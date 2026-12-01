import { describe, expect, it } from "vitest";
import {
  ehProdutoIdReservaValido,
  ehQuantidadeReservaValida,
  MENSAGEM_PRODUTO_RESERVA_INVALIDO,
  MENSAGEM_QUANTIDADE_RESERVA_FAIXA,
  MENSAGEM_QUANTIDADE_RESERVA_FORMATO,
  MENSAGEM_QUANTIDADE_RESERVA_VAZIA,
  validarDadosReserva,
  validarQuantidadeReserva,
} from "../src/validacao/validacao-reserva.ts";

describe("validarQuantidadeReserva", () => {
  const aceitos: Array<[string, number]> = [
    ["1", 1],
    ["2", 2],
    [" 3 ", 3],
    ["\t7\n", 7],
    ["01", 1],
    ["0005", 5],
    ["999999", 999999],
    ["1000000", 1000000],
    ["0001000000", 1000000],
  ];

  for (const [texto, valor] of aceitos) {
    it(`aceita ${JSON.stringify(texto)} como ${valor}`, () => {
      expect(validarQuantidadeReserva(texto)).toEqual({ ok: true, valor });
    });
  }

  const recusados: Array<[string, string]> = [
    ["", MENSAGEM_QUANTIDADE_RESERVA_VAZIA],
    ["   ", MENSAGEM_QUANTIDADE_RESERVA_VAZIA],
    ["abc", MENSAGEM_QUANTIDADE_RESERVA_FORMATO],
    ["1,5", MENSAGEM_QUANTIDADE_RESERVA_FORMATO],
    ["1.5", MENSAGEM_QUANTIDADE_RESERVA_FORMATO],
    ["1.0", MENSAGEM_QUANTIDADE_RESERVA_FORMATO],
    ["1e3", MENSAGEM_QUANTIDADE_RESERVA_FORMATO],
    ["+3", MENSAGEM_QUANTIDADE_RESERVA_FORMATO],
    ["-1", MENSAGEM_QUANTIDADE_RESERVA_FORMATO],
    ["٣", MENSAGEM_QUANTIDADE_RESERVA_FORMATO],
    ["３", MENSAGEM_QUANTIDADE_RESERVA_FORMATO],
    ["1 000", MENSAGEM_QUANTIDADE_RESERVA_FORMATO],
    ["0x10", MENSAGEM_QUANTIDADE_RESERVA_FORMATO],
    ["Infinity", MENSAGEM_QUANTIDADE_RESERVA_FORMATO],
    ["0", MENSAGEM_QUANTIDADE_RESERVA_FAIXA],
    ["000", MENSAGEM_QUANTIDADE_RESERVA_FAIXA],
    ["1000001", MENSAGEM_QUANTIDADE_RESERVA_FAIXA],
    ["9999999", MENSAGEM_QUANTIDADE_RESERVA_FAIXA],
    ["9".repeat(400), MENSAGEM_QUANTIDADE_RESERVA_FAIXA],
  ];

  for (const [texto, mensagem] of recusados) {
    it(`recusa ${JSON.stringify(texto.length > 20 ? `${texto.slice(0, 10)}...` : texto)}`, () => {
      expect(validarQuantidadeReserva(texto)).toEqual({ ok: false, mensagem });
    });
  }

  it("as mensagens são fixas e em português", () => {
    expect(MENSAGEM_QUANTIDADE_RESERVA_VAZIA).toBe("Informe a quantidade.");
    expect(MENSAGEM_QUANTIDADE_RESERVA_FORMATO).toBe(
      "Digite apenas números inteiros, sem sinais, pontos, vírgulas ou letras.",
    );
    expect(MENSAGEM_QUANTIDADE_RESERVA_FAIXA).toBe("A quantidade deve estar entre 1 e 1.000.000.");
    expect(MENSAGEM_PRODUTO_RESERVA_INVALIDO).toBe("O produto informado é inválido.");
  });

  it("o valor aceito vira JSON sem casa decimal nem expoente", () => {
    for (const [texto] of aceitos) {
      const resultado = validarQuantidadeReserva(texto);
      expect(resultado.ok).toBe(true);
      if (resultado.ok) {
        expect(JSON.stringify({ quantidade: resultado.valor })).toMatch(/^\{"quantidade":[1-9][0-9]*\}$/);
      }
    }
  });
});

describe("validações numéricas", () => {
  it("produtoId: só inteiro seguro maior ou igual a 1", () => {
    for (const valido of [1, 2, 1000, Number.MAX_SAFE_INTEGER]) {
      expect(ehProdutoIdReservaValido(valido), String(valido)).toBe(true);
    }
    for (
      const invalido of [0, -0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1, "1", null, undefined, true]
    ) {
      expect(ehProdutoIdReservaValido(invalido), String(invalido)).toBe(false);
    }
  });

  it("quantidade: só inteiro de 1 a 1.000.000", () => {
    for (const valida of [1, 500, 1000000]) {
      expect(ehQuantidadeReservaValida(valida)).toBe(true);
    }
    for (const invalida of [0, -1, 1.5, 1000001, Number.NaN, "2", null]) {
      expect(ehQuantidadeReservaValida(invalida), String(invalida)).toBe(false);
    }
  });
});

describe("validarDadosReserva", () => {
  it("devolve os dados prontos para enviar", () => {
    expect(validarDadosReserva(7, " 02 ")).toEqual({ ok: true, dados: { produtoId: 7, quantidade: 2 } });
  });

  it("aponta os dois erros ao mesmo tempo", () => {
    expect(validarDadosReserva(0, "abc")).toEqual({
      ok: false,
      erros: {
        produtoId: MENSAGEM_PRODUTO_RESERVA_INVALIDO,
        quantidade: MENSAGEM_QUANTIDADE_RESERVA_FORMATO,
      },
    });
  });

  it("aponta só o campo errado", () => {
    expect(validarDadosReserva("7", "1")).toEqual({
      ok: false,
      erros: { produtoId: MENSAGEM_PRODUTO_RESERVA_INVALIDO },
    });
    expect(validarDadosReserva(7, "0")).toEqual({
      ok: false,
      erros: { quantidade: MENSAGEM_QUANTIDADE_RESERVA_FAIXA },
    });
  });
});
