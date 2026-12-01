import { describe, expect, it } from "vitest";
import { lerListaReservas, lerRespostaReserva } from "../src/api/validar-respostas.ts";

function reservaValida(): Record<string, unknown> {
  return {
    id: 5,
    produto: { id: 3, nome: "Ingresso pista", descricao: "Show de sábado" },
    quantidade: 2,
    criadaEm: "2026-11-25T18:30:00Z",
    expiraEm: "2026-11-25T18:33:00Z",
    tempoRestanteSegundos: 180,
  };
}

const esperada = {
  id: 5,
  produto: { id: 3, nome: "Ingresso pista", descricao: "Show de sábado" },
  quantidade: 2,
  criadaEm: "2026-11-25T18:30:00Z",
  expiraEm: "2026-11-25T18:33:00Z",
  tempoRestanteSegundos: 180,
};

function sem(campo: string): Record<string, unknown> {
  const copia = reservaValida();
  delete copia[campo];
  return copia;
}

function comCampo(campo: string, valor: unknown): Record<string, unknown> {
  return { ...reservaValida(), [campo]: valor };
}

function comProduto(campo: string, valor: unknown): Record<string, unknown> {
  const produto: Record<string, unknown> = {
    id: 3,
    nome: "Ingresso pista",
    descricao: "Show de sábado",
    [campo]: valor,
  };
  if (valor === undefined) {
    delete produto[campo];
  }
  return { ...reservaValida(), produto };
}

describe("lerRespostaReserva", () => {
  it("aceita a resposta do protocolo e devolve só os campos conhecidos", () => {
    expect(lerRespostaReserva(reservaValida())).toEqual(esperada);
  });

  it("ignora campos extras na reserva e no produto", () => {
    const resposta = {
      ...reservaValida(),
      usuarioId: 9,
      status: "ativa",
      produto: { id: 3, nome: "Ingresso pista", descricao: "Show de sábado", quantidade: 8 },
    };
    expect(lerRespostaReserva(resposta)).toEqual(esperada);
  });

  it("aceita descrição vazia e o id em texto só de dígitos, como nas outras respostas", () => {
    expect(lerRespostaReserva(comProduto("descricao", ""))?.produto.descricao).toBe("");
    expect(lerRespostaReserva(comCampo("id", "5"))?.id).toBe(5);
  });

  it("aceita tempoRestanteSegundos fora de 1 a 180, que a contagem limita depois", () => {
    for (const valor of [0, -3, 181, 100000]) {
      expect(lerRespostaReserva(comCampo("tempoRestanteSegundos", valor))?.tempoRestanteSegundos).toBe(valor);
    }
  });

  for (const campo of ["id", "produto", "quantidade", "criadaEm", "expiraEm", "tempoRestanteSegundos"]) {
    it(`recusa a resposta sem ${campo}`, () => {
      expect(lerRespostaReserva(sem(campo))).toBeNull();
    });
  }

  for (const campo of ["id", "nome", "descricao"]) {
    it(`recusa produto sem ${campo}`, () => {
      expect(lerRespostaReserva(comProduto(campo, undefined))).toBeNull();
    });
  }

  const tiposErrados: Array<[string, unknown]> = [
    ["id", 0],
    ["id", -1],
    ["id", 1.5],
    ["id", "abc"],
    ["id", null],
    ["produto", "Ingresso"],
    ["produto", [3]],
    ["produto", null],
    ["quantidade", 0],
    ["quantidade", 1.5],
    ["quantidade", "2"],
    ["quantidade", null],
    ["criadaEm", 1764095400],
    ["criadaEm", null],
    ["expiraEm", 1764095580],
    ["expiraEm", null],
    ["tempoRestanteSegundos", "180"],
    ["tempoRestanteSegundos", 1.5],
    ["tempoRestanteSegundos", null],
    ["tempoRestanteSegundos", Number.POSITIVE_INFINITY],
  ];

  for (const [campo, valor] of tiposErrados) {
    it(`recusa ${campo} = ${JSON.stringify(valor) ?? String(valor)}`, () => {
      expect(lerRespostaReserva(comCampo(campo, valor))).toBeNull();
    });
  }

  const produtosErrados: Array<[string, unknown]> = [
    ["id", 0],
    ["id", "x"],
    ["id", null],
    ["nome", 5],
    ["nome", null],
    ["descricao", 5],
    ["descricao", null],
  ];

  for (const [campo, valor] of produtosErrados) {
    it(`recusa produto.${campo} = ${JSON.stringify(valor)}`, () => {
      expect(lerRespostaReserva(comProduto(campo, valor))).toBeNull();
    });
  }

  it("recusa o que não é objeto JSON", () => {
    for (const valor of [null, undefined, "reserva", 5, true, [reservaValida()]]) {
      expect(lerRespostaReserva(valor)).toBeNull();
    }
  });
});

describe("lerListaReservas", () => {
  it("aceita lista vazia e mantém a ordem recebida", () => {
    expect(lerListaReservas([])).toEqual([]);
    const outra = { ...reservaValida(), id: 2 };
    expect(lerListaReservas([reservaValida(), outra])?.map((r) => r.id)).toEqual([5, 2]);
  });

  it("um item inválido invalida a lista inteira", () => {
    expect(lerListaReservas([reservaValida(), sem("quantidade")])).toBeNull();
    expect(lerListaReservas([reservaValida(), null])).toBeNull();
  });

  it("recusa o que não é array", () => {
    for (const valor of [reservaValida(), null, undefined, "[]", 0]) {
      expect(lerListaReservas(valor)).toBeNull();
    }
  });
});
