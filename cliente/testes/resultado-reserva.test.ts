import { describe, expect, it } from "vitest";
import type { ResultadoOperacao } from "../src/api/operacoes.ts";
import {
  acaoEstoqueAposReserva,
  MENSAGEM_ESTOQUE_INSUFICIENTE,
  MENSAGEM_PRODUTO_DA_RESERVA_NAO_ENCONTRADO,
  MENSAGEM_RESERVA_INDISPONIVEL,
  type OperacaoReserva,
  traduzirResultadoReserva,
} from "../src/paginas/resultado-reserva.ts";

type Falha = Extract<ResultadoOperacao<true>, { ok: false }>;

function http(status: number, mensagem = "mensagem do servidor"): Falha {
  return { ok: false, tipo: "http", status, mensagem };
}

const OPERACOES: OperacaoReserva[] = ["criar", "listar", "consultar", "atualizar", "cancelar"];
const COM_ID: OperacaoReserva[] = ["consultar", "atualizar", "cancelar"];

describe("traduzirResultadoReserva", () => {
  it("sucesso passa os dados adiante", () => {
    for (const operacao of OPERACOES) {
      expect(traduzirResultadoReserva(operacao, { ok: true, dados: 7 })).toEqual({ ok: true, dados: 7 });
    }
  });

  it("entrada inválida mantém a mensagem local, sem status", () => {
    const resultado = traduzirResultadoReserva("criar", {
      ok: false,
      tipo: "entrada_invalida",
      status: null,
      mensagem: "O identificador informado é inválido.",
    });
    expect(resultado).toEqual({
      ok: false,
      codigo: "entrada_invalida",
      status: null,
      mensagem: "O identificador informado é inválido.",
    });
  });

  it("400 mostra a mensagem que o cliente HTTP já escolheu (do servidor ou a fixa)", () => {
    for (const operacao of OPERACOES) {
      expect(traduzirResultadoReserva(operacao, http(400, "O campo quantidade é obrigatório."))).toEqual({
        ok: false,
        codigo: "dados_recusados",
        status: 400,
        mensagem: "O campo quantidade é obrigatório.",
      });
    }
  });

  it("401 vira sessão encerrada com o aviso central", () => {
    for (const operacao of OPERACOES) {
      expect(traduzirResultadoReserva(operacao, http(401))).toEqual({
        ok: false,
        codigo: "sessao_encerrada",
        status: 401,
        mensagem: "Sua sessão foi encerrada. Faça login novamente.",
      });
    }
  });

  it("403 e 404 nas rotas com id viram o mesmo resultado, qualquer que seja a mensagem", () => {
    for (const operacao of COM_ID) {
      for (const falha of [http(403, "Reserva expirada."), http(403, "De outro usuário."), http(403, "")]) {
        expect(traduzirResultadoReserva(operacao, falha)).toEqual({
          ok: false,
          codigo: "reserva_indisponivel",
          status: 403,
          mensagem: MENSAGEM_RESERVA_INDISPONIVEL,
        });
      }
      expect(traduzirResultadoReserva(operacao, http(404))).toEqual({
        ok: false,
        codigo: "reserva_indisponivel",
        status: 404,
        mensagem: MENSAGEM_RESERVA_INDISPONIVEL,
      });
    }
  });

  it("404 na criação é produto não encontrado", () => {
    expect(traduzirResultadoReserva("criar", http(404))).toEqual({
      ok: false,
      codigo: "produto_nao_encontrado",
      status: 404,
      mensagem: MENSAGEM_PRODUTO_DA_RESERVA_NAO_ENCONTRADO,
    });
  });

  it("409 na criação e na atualização é estoque insuficiente", () => {
    for (const operacao of ["criar", "atualizar"] as const) {
      expect(traduzirResultadoReserva(operacao, http(409))).toEqual({
        ok: false,
        codigo: "estoque_insuficiente",
        status: 409,
        mensagem: MENSAGEM_ESTOQUE_INSUFICIENTE,
      });
    }
  });

  it("códigos fora do contrato de cada operação viram falha genérica com a mensagem recebida", () => {
    const casos: Array<[OperacaoReserva, number]> = [
      ["criar", 403],
      ["listar", 403],
      ["listar", 404],
      ["listar", 409],
      ["consultar", 409],
      ["cancelar", 409],
      ["criar", 405],
      ["atualizar", 500],
      ["cancelar", 503],
    ];
    for (const [operacao, status] of casos) {
      expect(traduzirResultadoReserva(operacao, http(status, "texto"))).toEqual({
        ok: false,
        codigo: "falha",
        status,
        mensagem: "texto",
      });
    }
  });

  it("rede, intermediário, conexão e resposta fora do protocolo viram falha genérica", () => {
    const falhas: Falha[] = [
      { ok: false, tipo: "rede", status: null, mensagem: "rede" },
      { ok: false, tipo: "intermediario", status: null, mensagem: "intermediario" },
      { ok: false, tipo: "conexao", status: null, mensagem: "conexao" },
      { ok: false, tipo: "fora_protocolo", status: 201, mensagem: "Resposta do servidor fora do protocolo." },
    ];
    for (const falha of falhas) {
      expect(traduzirResultadoReserva("criar", falha)).toEqual({
        ok: false,
        codigo: "falha",
        status: falha.status,
        mensagem: falha.mensagem,
      });
    }
  });

  it("as mensagens fixas estão em português", () => {
    expect(MENSAGEM_RESERVA_INDISPONIVEL).toBe(
      "Esta reserva não está mais disponível. Ela pode ter expirado, sido cancelada ou não ser sua.",
    );
    expect(MENSAGEM_PRODUTO_DA_RESERVA_NAO_ENCONTRADO).toBe(
      "O produto não foi encontrado. Ele pode ter sido excluído.",
    );
    expect(MENSAGEM_ESTOQUE_INSUFICIENTE).toBe(
      "Estoque insuficiente para a quantidade pedida. Confira o estoque atualizado e tente novamente.",
    );
  });
});

describe("acaoEstoqueAposReserva", () => {
  it("sucesso de criar, atualizar e cancelar pede para recarregar os produtos", () => {
    for (const operacao of ["criar", "atualizar", "cancelar"] as const) {
      expect(acaoEstoqueAposReserva(operacao, { ok: true, dados: true })).toBe("recarregar_produtos");
    }
  });

  it("leituras nunca pedem recarga", () => {
    for (const operacao of ["listar", "consultar"] as const) {
      expect(acaoEstoqueAposReserva(operacao, { ok: true, dados: true })).toBe("nenhuma");
      expect(acaoEstoqueAposReserva(operacao, traduzirResultadoReserva(operacao, http(403)))).toBe("nenhuma");
    }
  });

  it("estoque insuficiente e reserva indisponível também pedem recarga, porque o estoque mostrado ficou velho", () => {
    expect(acaoEstoqueAposReserva("criar", traduzirResultadoReserva("criar", http(409)))).toBe("recarregar_produtos");
    expect(acaoEstoqueAposReserva("atualizar", traduzirResultadoReserva("atualizar", http(409)))).toBe("recarregar_produtos");
    expect(acaoEstoqueAposReserva("cancelar", traduzirResultadoReserva("cancelar", http(403)))).toBe("recarregar_produtos");
  });

  it("outras falhas não pedem recarga", () => {
    for (const status of [400, 401, 404, 500]) {
      expect(acaoEstoqueAposReserva("criar", traduzirResultadoReserva("criar", http(status))), String(status)).toBe("nenhuma");
    }
  });
});
