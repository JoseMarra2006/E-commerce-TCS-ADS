import { describe, expect, it } from "vitest";
import { AVISO_QUANTIDADE_ATUALIZADA, AVISO_RESERVA_CRIADA } from "../src/paginas/aviso-reserva.ts";
import {
  avisoDoDetalhe,
  criarEstadoDetalheReserva,
  reduzirDetalheReserva,
} from "../src/paginas/detalhe-reserva.ts";
import type { AcaoDetalheReserva, EstadoDetalheReserva } from "../src/paginas/detalhe-reserva.ts";
import type { RespostaReserva } from "../src/tipos/protocolo.ts";

const ID = 4;
const T0 = 1000;

function reserva(tempo = 180, quantidade = 2): RespostaReserva {
  return {
    id: ID,
    produto: { id: 1, nome: "Pista", descricao: "" },
    quantidade,
    criadaEm: "2026-11-25T18:30:00Z",
    expiraEm: "2026-11-25T18:33:00Z",
    tempoRestanteSegundos: tempo,
  };
}

function aplicar(estado: EstadoDetalheReserva, ...acoes: AcaoDetalheReserva[]): EstadoDetalheReserva {
  return acoes.reduce(reduzirDetalheReserva, estado);
}

function carregada(tempo = 180): EstadoDetalheReserva {
  return aplicar(criarEstadoDetalheReserva(ID, T0), { tipo: "recebido", id: ID, reserva: reserva(tempo), agora: T0 });
}

describe("aviso Reserva criada no detalhe", () => {
  it("aparece ao carregar a reserva que acabou de ser criada", () => {
    expect(avisoDoDetalhe(carregada(), AVISO_RESERVA_CRIADA)).toBe(AVISO_RESERVA_CRIADA);
  });

  it("não aparece sem aviso na navegação nem antes de carregar", () => {
    expect(avisoDoDetalhe(carregada(), null)).toBeNull();
    expect(avisoDoDetalhe(criarEstadoDetalheReserva(ID, T0), AVISO_RESERVA_CRIADA)).toBeNull();
  });

  const acoes: Array<[string, AcaoDetalheReserva]> = [
    ["digitar a quantidade", { tipo: "editar", id: ID, texto: "3" }],
    ["salvar a quantidade", { tipo: "iniciar_atualizacao", id: ID }],
    ["tentar cancelar", { tipo: "abrir_cancelamento", id: ID }],
  ];

  for (const [descricao, acao] of acoes) {
    it(`some ao ${descricao}`, () => {
      expect(avisoDoDetalhe(aplicar(carregada(), acao), AVISO_RESERVA_CRIADA)).toBeNull();
    });
  }

  it("não volta ao fechar o diálogo de cancelamento", () => {
    const estado = aplicar(carregada(), { tipo: "abrir_cancelamento", id: ID }, { tipo: "fechar_cancelamento", id: ID });
    expect(avisoDoDetalhe(estado, AVISO_RESERVA_CRIADA)).toBeNull();
  });

  it("some quando a reserva expira ou fica indisponível", () => {
    expect(avisoDoDetalhe(aplicar(carregada(1), { tipo: "tique", agora: T0 + 1000 }), AVISO_RESERVA_CRIADA)).toBeNull();
    const indisponivel = aplicar(
      carregada(),
      { tipo: "iniciar_atualizacao", id: ID },
      {
        tipo: "falha_atualizacao",
        id: ID,
        falha: { ok: false, codigo: "reserva_indisponivel", status: 403, mensagem: "x" },
      },
    );
    expect(avisoDoDetalhe(indisponivel, AVISO_RESERVA_CRIADA)).toBeNull();
  });

  it("não reaparece quando a conferência da expiração devolve a reserva ainda ativa", () => {
    const estado = aplicar(
      carregada(1),
      { tipo: "tique", agora: T0 + 1000 },
      { tipo: "iniciar_conferencia", id: ID },
      { tipo: "recebido", id: ID, reserva: reserva(1), agora: T0 + 3500 },
    );
    expect(estado.fase).toBe("ativa");
    expect(avisoDoDetalhe(estado, AVISO_RESERVA_CRIADA)).toBeNull();
  });
});

describe("aviso Quantidade atualizada", () => {
  function atualizada(): EstadoDetalheReserva {
    return aplicar(
      carregada(),
      { tipo: "iniciar_atualizacao", id: ID },
      { tipo: "atualizada", id: ID, reserva: reserva(170, 3), agora: T0 + 10000 },
    );
  }

  it("aparece na própria atualização e substitui o Reserva criada", () => {
    expect(avisoDoDetalhe(atualizada(), AVISO_RESERVA_CRIADA)).toBe(AVISO_QUANTIDADE_ATUALIZADA);
  });

  it("some na próxima ação, sem trazer de volta o Reserva criada", () => {
    for (const acao of [
      { tipo: "editar", id: ID, texto: "4" },
      { tipo: "iniciar_atualizacao", id: ID },
      { tipo: "abrir_cancelamento", id: ID },
    ] as const) {
      expect(avisoDoDetalhe(aplicar(atualizada(), acao), AVISO_RESERVA_CRIADA), acao.tipo).toBeNull();
    }
  });

  it("uma nova atualização mostra o aviso de novo", () => {
    const estado = aplicar(
      atualizada(),
      { tipo: "iniciar_atualizacao", id: ID },
      { tipo: "atualizada", id: ID, reserva: reserva(160, 4), agora: T0 + 20000 },
    );
    expect(avisoDoDetalhe(estado, AVISO_RESERVA_CRIADA)).toBe(AVISO_QUANTIDADE_ATUALIZADA);
  });

  it("some quando a reserva expira", () => {
    const estado = aplicar(atualizada(), { tipo: "tique", agora: T0 + 10000 + 170000 });
    expect(estado.fase).toBe("expirada");
    expect(avisoDoDetalhe(estado, AVISO_RESERVA_CRIADA)).toBeNull();
  });
});
