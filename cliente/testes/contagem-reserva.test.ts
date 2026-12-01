import { describe, expect, it } from "vitest";
import {
  atualizarContagem,
  expirada,
  formatarRestante,
  iniciarContagem,
  relogioMonotonico,
  restanteSegundos,
  TEMPO_MAXIMO_RESERVA_SEGUNDOS,
} from "../src/paginas/contagem-reserva.ts";

const INICIO = 5000;

function contagemDe(segundos: number, inicio = INICIO) {
  return iniciarContagem({ tempoRestanteSegundos: segundos }, inicio);
}

describe("formatarRestante", () => {
  const casos: Array<[number, string]> = [
    [180, "03:00"],
    [179, "02:59"],
    [60, "01:00"],
    [59, "00:59"],
    [7, "00:07"],
    [1, "00:01"],
    [0, "00:00"],
    [-5, "00:00"],
    [7.9, "00:07"],
    [Number.NaN, "00:00"],
    [Number.POSITIVE_INFINITY, "00:00"],
    [6000, "100:00"],
  ];
  for (const [segundos, texto] of casos) {
    it(`${segundos} → ${texto}`, () => {
      expect(formatarRestante(segundos)).toBe(texto);
    });
  }
});

describe("contagem regressiva", () => {
  it("180 recebidos mostram 03:00 no instante do recebimento", () => {
    const contagem = contagemDe(180);
    expect(restanteSegundos(contagem, INICIO)).toBe(180);
    expect(formatarRestante(restanteSegundos(contagem, INICIO))).toBe("03:00");
    expect(expirada(contagem, INICIO)).toBe(false);
  });

  it("nunca mostra mais do que o servidor concederia: qualquer fração decorrida já desconta o segundo", () => {
    const contagem = contagemDe(180);
    expect(restanteSegundos(contagem, INICIO + 1)).toBe(179);
    expect(restanteSegundos(contagem, INICIO + 999)).toBe(179);
    expect(restanteSegundos(contagem, INICIO + 1000)).toBe(179);
    expect(restanteSegundos(contagem, INICIO + 1001)).toBe(178);
    expect(restanteSegundos(contagem, INICIO + 173000)).toBe(7);
    expect(formatarRestante(restanteSegundos(contagem, INICIO + 173000))).toBe("00:07");
  });

  it("1 recebido mostra 00:01 e expira ao passar o segundo", () => {
    const contagem = contagemDe(1);
    expect(formatarRestante(restanteSegundos(contagem, INICIO))).toBe("00:01");
    expect(expirada(contagem, INICIO)).toBe(false);
    expect(restanteSegundos(contagem, INICIO + 1)).toBe(0);
    expect(expirada(contagem, INICIO + 1)).toBe(true);
  });

  it("passado o tempo, fica em 00:00 e expirada, sem valor negativo", () => {
    const contagem = contagemDe(180);
    for (const decorrido of [180000, 180001, 500000, 10 ** 12]) {
      expect(restanteSegundos(contagem, INICIO + decorrido)).toBe(0);
      expect(formatarRestante(restanteSegundos(contagem, INICIO + decorrido))).toBe("00:00");
      expect(expirada(contagem, INICIO + decorrido)).toBe(true);
    }
  });

  it("relógio que anda para trás nunca aumenta o restante já mostrado", () => {
    let contagem = contagemDe(180);
    contagem = atualizarContagem(contagem, INICIO + 10000);
    expect(restanteSegundos(contagem, INICIO + 10000)).toBe(170);
    contagem = atualizarContagem(contagem, INICIO + 2000);
    expect(restanteSegundos(contagem, INICIO + 2000)).toBe(170);
    expect(restanteSegundos(contagem, INICIO - 50000)).toBe(170);
    contagem = atualizarContagem(contagem, INICIO + 20000);
    expect(restanteSegundos(contagem, INICIO + 20000)).toBe(160);
  });

  it("sem atualizar, um relógio antes do recebimento nunca passa do valor recebido", () => {
    const contagem = contagemDe(60);
    expect(restanteSegundos(contagem, INICIO - 100000)).toBe(60);
  });

  it("atualizarContagem devolve o mesmo objeto quando o relógio não avança", () => {
    const contagem = contagemDe(60);
    expect(atualizarContagem(contagem, INICIO)).toBe(contagem);
    expect(atualizarContagem(contagem, INICIO - 1)).toBe(contagem);
    expect(atualizarContagem(contagem, Number.NaN)).toBe(contagem);
  });

  it("valores estranhos do servidor: zero, negativo ou não finito nasce expirada; acima de 180 é limitado a 180", () => {
    for (const valor of [0, -1, -180, Number.NaN, Number.POSITIVE_INFINITY]) {
      const contagem = contagemDe(valor);
      expect(restanteSegundos(contagem, INICIO), String(valor)).toBe(0);
      expect(expirada(contagem, INICIO)).toBe(true);
    }
    for (const valor of [181, 600, 10 ** 9]) {
      const contagem = contagemDe(valor);
      expect(contagem.segundosRecebidos).toBe(TEMPO_MAXIMO_RESERVA_SEGUNDOS);
      expect(restanteSegundos(contagem, INICIO)).toBe(180);
    }
  });

  it("não usa criadaEm nem expiraEm: só o tempo restante recebido e o relógio local", () => {
    const resposta = {
      tempoRestanteSegundos: 90,
      criadaEm: "1999-01-01T00:00:00Z",
      expiraEm: "1999-01-01T00:03:00Z",
    };
    const contagem = iniciarContagem(resposta, INICIO);
    expect(restanteSegundos(contagem, INICIO)).toBe(90);
    expect(restanteSegundos(contagem, INICIO + 30000)).toBe(60);
  });

  it("instante inicial inválido não quebra a contagem", () => {
    const contagem = iniciarContagem({ tempoRestanteSegundos: 10 }, Number.NaN);
    expect(restanteSegundos(contagem, 0)).toBe(10);
    expect(restanteSegundos(contagem, 10000)).toBe(0);
  });

  it("o relógio padrão é monotônico (performance.now)", () => {
    const primeiro = relogioMonotonico();
    const segundo = relogioMonotonico();
    expect(Number.isFinite(primeiro)).toBe(true);
    expect(segundo).toBeGreaterThanOrEqual(primeiro);
  });
});
