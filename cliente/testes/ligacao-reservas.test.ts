import { describe, expect, it } from "vitest";
import { criarClienteHttp } from "../src/api/cliente-http.ts";
import type { OperacoesReservas } from "../src/api/operacoes-reservas.ts";
import { VALOR_PADRAO_ESTOQUE } from "../src/contextos/contexto-estoque.ts";
import type { AvisoSessao } from "../src/contextos/contexto-sessao.ts";
import { estoqueMudou, proximaVersaoEstoque } from "../src/contextos/estoque-produtos.ts";
import { montarOperacoesDaAplicacao } from "../src/contextos/montar-operacoes.ts";
import { AVISO_SESSAO_ENCERRADA } from "../src/contextos/tratamento-401.ts";
import {
  AVISO_QUANTIDADE_ATUALIZADA,
  AVISO_RESERVA_CANCELADA,
  AVISO_RESERVA_CRIADA,
  AVISOS_DA_LISTA_DE_RESERVAS,
  AVISOS_DO_DETALHE_DE_RESERVA,
  criarEstadoAvisoReserva,
  lerAvisoReserva,
  temAvisoReserva,
  textoAvisoReserva,
} from "../src/paginas/aviso-reserva.ts";
import {
  CAMINHO_LISTA_RESERVAS,
  caminhoDetalheReserva,
  caminhoReservarProduto,
} from "../src/paginas/caminhos-reservas.ts";
import { formatarInstanteReserva } from "../src/paginas/formatacao-reserva.ts";
import { criarIntermediarioFalso, respostaJson, resultadoResposta } from "./auxiliares-api.ts";

const conexao = { ip: "10.20.50.123", porta: 20000 };

function montarCom(status: number, corpo: string) {
  const avisos: AvisoSessao[] = [];
  const falso = criarIntermediarioFalso(() => respostaJson(resultadoResposta(status, corpo)));
  const cliente = criarClienteHttp({ obterConexao: () => conexao, buscar: falso.buscar });
  const montadas = montarOperacoesDaAplicacao(cliente, (aviso) => avisos.push(aviso));
  return { ...montadas, avisos };
}

const chamadas: Record<keyof OperacoesReservas, (o: OperacoesReservas) => Promise<unknown>> = {
  criarReserva: (o) => o.criarReserva("jwt", { produtoId: 1, quantidade: 1 }),
  listarReservas: (o) => o.listarReservas("jwt"),
  obterReserva: (o) => o.obterReserva(5, "jwt"),
  atualizarQuantidadeReserva: (o) => o.atualizarQuantidadeReserva(5, "jwt", 2),
  cancelarReserva: (o) => o.cancelarReserva(5, "jwt"),
};

describe("ligação das operações de reservas na aplicação", () => {
  for (const nome of Object.keys(chamadas) as Array<keyof OperacoesReservas>) {
    it(`${nome}: 401 encerra a sessão local com o aviso central`, async () => {
      const { operacoesReservas, avisos } = montarCom(401, '{"mensagem":"Token inválido."}');
      await chamadas[nome](operacoesReservas);
      expect(avisos).toEqual([AVISO_SESSAO_ENCERRADA]);
    });
  }

  it("as operações antigas continuam com o mesmo tratamento", async () => {
    const { operacoes, avisos } = montarCom(401, "");
    await operacoes.listarProdutos("jwt");
    expect(avisos).toEqual([AVISO_SESSAO_ENCERRADA]);
  });

  it("403, 409 e sucesso não encerram a sessão", async () => {
    for (const [status, corpo] of [[403, ""], [409, ""], [200, "[]"]] as const) {
      const { operacoesReservas, avisos } = montarCom(status, corpo);
      for (const chamar of Object.values(chamadas)) {
        await chamar(operacoesReservas);
      }
      expect(avisos, String(status)).toEqual([]);
    }
  });
});

describe("versão do estoque", () => {
  it("só avança com recarregar_produtos", () => {
    expect(proximaVersaoEstoque(0, "recarregar_produtos")).toBe(1);
    expect(proximaVersaoEstoque(7, "recarregar_produtos")).toBe(8);
    expect(proximaVersaoEstoque(7, "nenhuma")).toBe(7);
  });

  it("estoqueMudou compara a versão vista com a atual", () => {
    expect(estoqueMudou(0, 0)).toBe(false);
    expect(estoqueMudou(0, 1)).toBe(true);
  });

  it("o valor padrão, sem provedor, tem versão 0 e ignora sinais", () => {
    expect(VALOR_PADRAO_ESTOQUE.versao).toBe(0);
    expect(() => VALOR_PADRAO_ESTOQUE.sinalizar("recarregar_produtos")).not.toThrow();
  });
});

describe("avisos de reserva", () => {
  it("textos fixos por código", () => {
    expect(textoAvisoReserva("criada")).toBe("Reserva criada. Você tem 3 minutos para concluir.");
    expect(textoAvisoReserva("quantidade_atualizada")).toBe("Quantidade atualizada.");
    expect(textoAvisoReserva("cancelada")).toBe("Reserva cancelada.");
    expect([AVISO_RESERVA_CRIADA, AVISO_QUANTIDADE_ATUALIZADA, AVISO_RESERVA_CANCELADA]).toEqual([
      "Reserva criada. Você tem 3 minutos para concluir.",
      "Quantidade atualizada.",
      "Reserva cancelada.",
    ]);
  });

  it("cada página aceita só os seus códigos", () => {
    expect(lerAvisoReserva(criarEstadoAvisoReserva("cancelada"), AVISOS_DA_LISTA_DE_RESERVAS)).toBe(
      AVISO_RESERVA_CANCELADA,
    );
    expect(lerAvisoReserva(criarEstadoAvisoReserva("criada"), AVISOS_DA_LISTA_DE_RESERVAS)).toBeNull();
    expect(lerAvisoReserva(criarEstadoAvisoReserva("criada"), AVISOS_DO_DETALHE_DE_RESERVA)).toBe(
      AVISO_RESERVA_CRIADA,
    );
    expect(lerAvisoReserva(criarEstadoAvisoReserva("cancelada"), AVISOS_DO_DETALHE_DE_RESERVA)).toBeNull();
  });

  it("estado desconhecido ou com texto livre não vira aviso, então nada de fora aparece", () => {
    for (const estado of [null, undefined, "criada", [], {}, { avisoReserva: "<b>x</b>" }, { avisoReserva: 1 }]) {
      expect(lerAvisoReserva(estado, AVISOS_DO_DETALHE_DE_RESERVA)).toBeNull();
      expect(temAvisoReserva(estado)).toBe(false);
    }
  });

  it("temAvisoReserva reconhece qualquer código válido, para a página limpar o histórico", () => {
    expect(temAvisoReserva(criarEstadoAvisoReserva("criada"))).toBe(true);
    expect(temAvisoReserva({ avisoReserva: "cancelada", outro: 1 })).toBe(true);
  });
});

describe("caminhos e formatação", () => {
  it("caminhos das telas de reserva", () => {
    expect(CAMINHO_LISTA_RESERVAS).toBe("/reservas");
    expect(caminhoDetalheReserva(12)).toBe("/reservas/12");
    expect(caminhoReservarProduto(7)).toBe("/produtos/7/reservar");
  });

  it("instante legível em dd/mm/aaaa às hh:mm:ss; texto ilegível volta como veio", () => {
    expect(formatarInstanteReserva("2026-11-25T18:30:00Z")).toMatch(
      /^\d{2}\/\d{2}\/\d{4} às \d{2}:\d{2}:\d{2}$/,
    );
    expect(formatarInstanteReserva("ontem")).toBe("ontem");
    expect(formatarInstanteReserva("")).toBe("");
  });
});
