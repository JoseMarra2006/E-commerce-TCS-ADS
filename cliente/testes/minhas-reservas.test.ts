import { describe, expect, it } from "vitest";
import {
  ATRASO_RECARGA_APOS_EXPIRACAO_MS,
  criarEstadoMinhasReservas,
  INTERVALO_TIQUE_MS,
  itensMinhasReservas,
  recargaAgendada,
  reduzirMinhasReservas,
  TEXTO_SEM_RESERVAS,
  textoSituacaoMinhasReservas,
} from "../src/paginas/minhas-reservas.ts";
import type { EstadoMinhasReservas } from "../src/paginas/minhas-reservas.ts";
import type { RespostaReserva } from "../src/tipos/protocolo.ts";

const T0 = 10000;

function reserva(id: number, tempoRestanteSegundos: number, quantidade = 1): RespostaReserva {
  return {
    id,
    produto: { id: 100 + id, nome: `Produto ${id}`, descricao: "" },
    quantidade,
    criadaEm: `2026-11-25T18:3${id}:00Z`,
    expiraEm: "2026-11-25T18:39:00Z",
    tempoRestanteSegundos,
  };
}

function carregado(reservas: RespostaReserva[], agora = T0): EstadoMinhasReservas {
  return reduzirMinhasReservas(criarEstadoMinhasReservas(0), { tipo: "recebido", reservas, agora });
}

function tique(estado: EstadoMinhasReservas, agora: number): EstadoMinhasReservas {
  return reduzirMinhasReservas(estado, { tipo: "tique", agora });
}

describe("constantes", () => {
  it("um tique por segundo e recarga pelo menos 2 s depois da expiração local", () => {
    expect(INTERVALO_TIQUE_MS).toBe(1000);
    expect(ATRASO_RECARGA_APOS_EXPIRACAO_MS).toBeGreaterThanOrEqual(2000);
    expect(TEXTO_SEM_RESERVAS).toBe("Você não tem reservas ativas.");
  });
});

describe("carregamento", () => {
  it("carregando, depois a lista com contagens iniciadas pelos valores recebidos", () => {
    const inicial = criarEstadoMinhasReservas(0);
    expect(textoSituacaoMinhasReservas(inicial)).toBe("Carregando suas reservas...");
    expect(itensMinhasReservas(inicial)).toEqual([]);
    const estado = carregado([reserva(1, 180, 2), reserva(2, 45)]);
    expect(itensMinhasReservas(estado).map((item) => [item.id, item.restanteTexto])).toEqual([
      [2, "00:45"],
      [1, "03:00"],
    ]);
    expect(textoSituacaoMinhasReservas(estado)).toBe("2 reservas ativas, 3 unidades");
  });

  it("lista vazia", () => {
    const estado = carregado([]);
    expect(itensMinhasReservas(estado)).toEqual([]);
    expect(textoSituacaoMinhasReservas(estado)).toBe("Nenhuma reserva ativa");
  });

  it("erro e tentar de novo", () => {
    const erro = reduzirMinhasReservas(criarEstadoMinhasReservas(0), { tipo: "falhou", mensagem: "Falhou." });
    expect(erro).toEqual({ fase: "erro", agora: 0, mensagem: "Falhou." });
    expect(textoSituacaoMinhasReservas(erro)).toBe("");
    expect(reduzirMinhasReservas(erro, { tipo: "recarregar" }).fase).toBe("carregando");
  });

  it("atualizar com dados mantém a tabela e marca recarregando", () => {
    const estado = reduzirMinhasReservas(carregado([reserva(1, 60)]), { tipo: "recarregar" });
    expect(estado.fase === "sucesso" && estado.recarregando).toBe(true);
    expect(itensMinhasReservas(estado)).toHaveLength(1);
    expect(textoSituacaoMinhasReservas(estado)).toBe("Atualizando suas reservas...");
  });
});

describe("tique e expiração local", () => {
  it("a contagem anda a cada tique", () => {
    const estado = tique(carregado([reserva(1, 60)]), T0 + 5000);
    expect(itensMinhasReservas(estado)[0]?.restanteTexto).toBe("00:55");
  });

  it("relógio voltando não devolve segundos", () => {
    let estado = tique(carregado([reserva(1, 60)]), T0 + 10000);
    estado = tique(estado, T0 + 1000);
    expect(itensMinhasReservas(estado)[0]?.restanteSegundos).toBe(50);
  });

  it("ao zerar, marca Expirada e agenda a recarga uma única vez por rodada", () => {
    let estado = carregado([reserva(1, 3), reserva(2, 120)]);
    estado = tique(estado, T0 + 2000);
    expect(recargaAgendada(estado)).toBeNull();
    estado = tique(estado, T0 + 3000);
    expect(itensMinhasReservas(estado).find((item) => item.id === 1)?.expirada).toBe(true);
    expect(recargaAgendada(estado)).toBe(T0 + 3000);
    const depois = tique(tique(estado, T0 + 4000), T0 + 5000);
    expect(recargaAgendada(depois)).toBe(T0 + 3000);
  });

  it("enquanto recarrega não agenda outra; a resposta abre uma nova rodada", () => {
    let estado = tique(carregado([reserva(1, 1)]), T0 + 1000);
    expect(recargaAgendada(estado)).toBe(T0 + 1000);
    estado = reduzirMinhasReservas(estado, { tipo: "recarregar" });
    estado = reduzirMinhasReservas(estado, { tipo: "recebido", reservas: [], agora: T0 + 3600 });
    expect(recargaAgendada(estado)).toBeNull();
    expect(itensMinhasReservas(estado)).toEqual([]);
  });

  it("se o servidor ainda devolver a reserva, a contagem reinicia pelo valor dele", () => {
    let estado = tique(carregado([reserva(1, 1)]), T0 + 1000);
    estado = reduzirMinhasReservas(estado, { tipo: "recebido", reservas: [reserva(1, 1)], agora: T0 + 3600 });
    expect(itensMinhasReservas(estado)[0]).toMatchObject({ restanteTexto: "00:01", expirada: false });
    expect(recargaAgendada(estado)).toBeNull();
  });

  it("recarga em andamento não é agendada por expiração", () => {
    let estado = reduzirMinhasReservas(carregado([reserva(1, 1)]), { tipo: "recarregar" });
    estado = tique(estado, T0 + 2000);
    expect(recargaAgendada(estado)).toBeNull();
  });

  it("tique em carregando ou erro só avança o instante", () => {
    expect(tique(criarEstadoMinhasReservas(0), 500)).toEqual({ fase: "carregando", agora: 500 });
  });

  it("o contador ignora as expiradas", () => {
    const estado = tique(carregado([reserva(1, 1, 4), reserva(2, 90, 2)]), T0 + 1500);
    expect(textoSituacaoMinhasReservas(estado)).toBe("1 reserva ativa, 2 unidades");
  });
});
