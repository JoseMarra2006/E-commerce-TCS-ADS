import { describe, expect, it } from "vitest";
import {
  acompanharReservas,
  atualizarReservasAcompanhadas,
  calcularTotaisReservas,
  itensAtivos,
  montarItemReserva,
  montarItensReservas,
  textoContadorReservas,
} from "../src/paginas/lista-reservas.ts";
import type { RespostaReserva } from "../src/tipos/protocolo.ts";

const INICIO = 1000;

function reserva(
  id: number,
  criadaEm: string,
  tempoRestanteSegundos: number,
  quantidade = 1,
): RespostaReserva {
  return {
    id,
    produto: { id: 10 + id, nome: `Produto ${id}`, descricao: `Descrição ${id}` },
    quantidade,
    criadaEm,
    expiraEm: "2026-11-25T18:33:00Z",
    tempoRestanteSegundos,
  };
}

describe("acompanharReservas e ordenação", () => {
  it("mais recentes primeiro por criadaEm, desempate por id decrescente", () => {
    const reservas = [
      reserva(1, "2026-11-25T18:30:00Z", 30),
      reserva(2, "2026-11-25T18:32:00Z", 150),
      reserva(3, "2026-11-25T18:31:00Z", 90),
      reserva(4, "2026-11-25T18:32:00Z", 150),
    ];
    const ordem = acompanharReservas(reservas, INICIO).map((item) => item.reserva.id);
    expect(ordem).toEqual([4, 2, 3, 1]);
  });

  it("criadaEm ilegível fica por último, ainda desempatado por id", () => {
    const reservas = [
      reserva(5, "ontem", 10),
      reserva(6, "2026-11-25T18:30:00Z", 10),
      reserva(7, "", 10),
    ];
    expect(acompanharReservas(reservas, INICIO).map((item) => item.reserva.id)).toEqual([6, 7, 5]);
  });

  it("não altera a lista recebida e é estável para a mesma entrada", () => {
    const reservas = [reserva(1, "2026-11-25T18:30:00Z", 30), reserva(2, "2026-11-25T18:31:00Z", 30)];
    const copia = JSON.stringify(reservas);
    const primeira = acompanharReservas(reservas, INICIO).map((item) => item.reserva.id);
    const segunda = acompanharReservas(reservas, INICIO).map((item) => item.reserva.id);
    expect(primeira).toEqual(segunda);
    expect(JSON.stringify(reservas)).toBe(copia);
  });
});

describe("montarItemReserva", () => {
  it("monta o item com produto, quantidade formatada e tempo restante", () => {
    const [acompanhada] = acompanharReservas([reserva(3, "2026-11-25T18:30:00Z", 180, 1500)], INICIO);
    if (acompanhada === undefined) {
      throw new Error("A lista acompanhada deveria ter um item.");
    }
    expect(montarItemReserva(acompanhada, INICIO)).toEqual({
      id: 3,
      produtoId: 13,
      nomeProduto: "Produto 3",
      descricaoProduto: "Descrição 3",
      quantidade: 1500,
      quantidadeTexto: "1.500",
      criadaEm: "2026-11-25T18:30:00Z",
      expiraEm: "2026-11-25T18:33:00Z",
      restanteSegundos: 180,
      restanteTexto: "03:00",
      expirada: false,
    });
  });

  it("a reserva que chega a zero localmente é marcada como expirada, sem sair da lista", () => {
    const acompanhadas = acompanharReservas(
      [reserva(1, "2026-11-25T18:30:00Z", 5), reserva(2, "2026-11-25T18:31:00Z", 120)],
      INICIO,
    );
    const depois = montarItensReservas(acompanhadas, INICIO + 6000);
    expect(depois.map((item) => [item.id, item.restanteTexto, item.expirada])).toEqual([
      [2, "01:54", false],
      [1, "00:00", true],
    ]);
    expect(itensAtivos(depois).map((item) => item.id)).toEqual([2]);
  });

  it("com o relógio atualizado, voltar no tempo não devolve segundos", () => {
    let acompanhadas = acompanharReservas([reserva(1, "2026-11-25T18:30:00Z", 60)], INICIO);
    acompanhadas = atualizarReservasAcompanhadas(acompanhadas, INICIO + 30000);
    expect(montarItensReservas(acompanhadas, INICIO + 1000)[0]?.restanteSegundos).toBe(30);
  });
});

describe("totais", () => {
  it("conta só as ativas, com reservas e unidades", () => {
    const acompanhadas = acompanharReservas(
      [
        reserva(1, "2026-11-25T18:30:00Z", 5, 4),
        reserva(2, "2026-11-25T18:31:00Z", 120, 2),
        reserva(3, "2026-11-25T18:32:00Z", 120, 1),
      ],
      INICIO,
    );
    expect(calcularTotaisReservas(montarItensReservas(acompanhadas, INICIO))).toEqual({
      reservasAtivas: 3,
      unidadesReservadas: 7,
    });
    expect(calcularTotaisReservas(montarItensReservas(acompanhadas, INICIO + 10000))).toEqual({
      reservasAtivas: 2,
      unidadesReservadas: 3,
    });
  });

  it("lista vazia", () => {
    expect(calcularTotaisReservas([])).toEqual({ reservasAtivas: 0, unidadesReservadas: 0 });
  });

  it("texto do contador", () => {
    expect(textoContadorReservas({ reservasAtivas: 0, unidadesReservadas: 0 })).toBe("Nenhuma reserva ativa");
    expect(textoContadorReservas({ reservasAtivas: 1, unidadesReservadas: 1 })).toBe("1 reserva ativa, 1 unidade");
    expect(textoContadorReservas({ reservasAtivas: 2, unidadesReservadas: 1500 })).toBe(
      "2 reservas ativas, 1.500 unidades",
    );
  });
});
