import { describe, expect, it } from "vitest";
import { criarClienteHttp } from "../src/api/cliente-http.ts";
import { criarOperacoesReservas } from "../src/api/operacoes-reservas.ts";
import type { OperacoesReservas } from "../src/api/operacoes-reservas.ts";
import type { ResultadoOperacao } from "../src/api/operacoes.ts";
import { envolverOperacoesReservasComTratamento401 } from "../src/contextos/tratamento-401.ts";
import { traduzirResultadoReserva } from "../src/paginas/resultado-reserva.ts";
import type { OperacaoReserva } from "../src/paginas/resultado-reserva.ts";
import type { ErroRede, ResultadoEnvio } from "../src/tipos/intermediario.ts";
import {
  criarIntermediarioFalso,
  respostaJson,
  resultadoErroRede,
  resultadoResposta,
} from "./auxiliares-api.ts";

const conexao = { ip: "10.20.50.123", porta: 20000 };
const reserva = {
  id: 5,
  produto: { id: 1, nome: "Ingresso pista", descricao: "Show de sábado" },
  quantidade: 2,
  criadaEm: "2026-11-25T18:30:00Z",
  expiraEm: "2026-11-25T18:33:00Z",
  tempoRestanteSegundos: 180,
};
const CORPO_RESERVA = JSON.stringify(reserva);
const MENSAGEM_FORA_PROTOCOLO = "Resposta do servidor fora do protocolo.";

function montar(resultado: ResultadoEnvio | (() => Response)) {
  const falso = criarIntermediarioFalso(() =>
    typeof resultado === "function" ? resultado() : respostaJson(resultado)
  );
  const cliente = criarClienteHttp({
    obterConexao: () => conexao,
    buscar: falso.buscar,
    baseIntermediario: "http://127.0.0.1:4180",
  });
  return { operacoes: criarOperacoesReservas(cliente), falso };
}

function com(status: number, corpo: string) {
  return montar(resultadoResposta(status, corpo));
}

type Chamada = (operacoes: OperacoesReservas) => Promise<ResultadoOperacao<unknown>>;

const chamadas: Record<keyof OperacoesReservas, Chamada> = {
  criarReserva: (o) => o.criarReserva("jwt", { produtoId: 1, quantidade: 2 }),
  listarReservas: (o) => o.listarReservas("jwt"),
  obterReserva: (o) => o.obterReserva(5, "jwt"),
  atualizarQuantidadeReserva: (o) => o.atualizarQuantidadeReserva(5, "jwt", 3),
  cancelarReserva: (o) => o.cancelarReserva(5, "jwt"),
};

const operacaoDe: Record<keyof OperacoesReservas, OperacaoReserva> = {
  criarReserva: "criar",
  listarReservas: "listar",
  obterReserva: "consultar",
  atualizarQuantidadeReserva: "atualizar",
  cancelarReserva: "cancelar",
};

const NOMES = Object.keys(chamadas) as Array<keyof OperacoesReservas>;

describe("montagem das requisições de reservas", () => {
  const esperadas: Record<keyof OperacoesReservas, { metodo: string; caminho: string; corpo: string | null }> = {
    criarReserva: { metodo: "POST", caminho: "/api/v1/orders", corpo: '{"produtoId":1,"quantidade":2}' },
    listarReservas: { metodo: "GET", caminho: "/api/v1/orders", corpo: null },
    obterReserva: { metodo: "GET", caminho: "/api/v1/orders/5", corpo: null },
    atualizarQuantidadeReserva: { metodo: "PUT", caminho: "/api/v1/orders/5", corpo: '{"quantidade":3}' },
    cancelarReserva: { metodo: "DELETE", caminho: "/api/v1/orders/5", corpo: null },
  };

  it("cobre as cinco operações", () => {
    expect(Object.keys(esperadas).sort()).toEqual([...NOMES].sort());
    expect(Object.keys(criarOperacoesReservas(criarClienteHttp({ obterConexao: () => null }))).sort())
      .toEqual([...NOMES].sort());
  });

  for (const nome of NOMES) {
    it(`${nome}: pedido ao intermediário com IP, porta, método, caminho, token e corpo exatos`, async () => {
      const { operacoes, falso } = com(500, "");
      await chamadas[nome](operacoes);
      expect(falso.pedidosEnviados()).toEqual([{
        ip: conexao.ip,
        porta: conexao.porta,
        metodo: esperadas[nome].metodo,
        caminho: esperadas[nome].caminho,
        token: "jwt",
        corpo: esperadas[nome].corpo,
      }]);
      const envio = falso.chamadas.at(-1);
      expect(envio?.url).toBe("http://127.0.0.1:4180/intermediario/enviar");
      expect(envio?.metodo).toBe("POST");
      expect(envio?.cabecalhos["x-token-intermediario"]).toBe("token-intermediario-1");
    });
  }

  it("só envia produtoId e quantidade, como números JSON sem casa decimal", async () => {
    const { operacoes, falso } = com(500, "");
    const dados = { produtoId: 1, quantidade: 2, usuarioId: 9, preco: "9,90" };
    await operacoes.criarReserva("jwt", dados);
    await operacoes.atualizarQuantidadeReserva(5, "jwt", 1000000);
    const corpos = falso.pedidosEnviados().map((pedido) => (pedido as { corpo: string }).corpo);
    expect(corpos).toEqual(['{"produtoId":1,"quantidade":2}', '{"quantidade":1000000}']);
  });
});

describe("nada é enviado quando a entrada é inválida", () => {
  const invalidas: Array<[string, Chamada, string]> = [
    ["produtoId 0", (o) => o.criarReserva("jwt", { produtoId: 0, quantidade: 1 }), "O identificador informado é inválido."],
    ["produtoId 1.5", (o) => o.criarReserva("jwt", { produtoId: 1.5, quantidade: 1 }), "O identificador informado é inválido."],
    ["produtoId NaN", (o) => o.criarReserva("jwt", { produtoId: Number.NaN, quantidade: 1 }), "O identificador informado é inválido."],
    ["quantidade 0", (o) => o.criarReserva("jwt", { produtoId: 1, quantidade: 0 }), "A quantidade deve estar entre 1 e 1.000.000."],
    ["quantidade 1.5", (o) => o.criarReserva("jwt", { produtoId: 1, quantidade: 1.5 }), "A quantidade deve estar entre 1 e 1.000.000."],
    ["quantidade 1000001", (o) => o.criarReserva("jwt", { produtoId: 1, quantidade: 1000001 }), "A quantidade deve estar entre 1 e 1.000.000."],
    ["obter id 0", (o) => o.obterReserva(0, "jwt"), "O identificador informado é inválido."],
    ["obter id -1", (o) => o.obterReserva(-1, "jwt"), "O identificador informado é inválido."],
    ["obter id grande", (o) => o.obterReserva(Number.MAX_SAFE_INTEGER + 1, "jwt"), "O identificador informado é inválido."],
    ["atualizar id 1.5", (o) => o.atualizarQuantidadeReserva(1.5, "jwt", 2), "O identificador informado é inválido."],
    ["atualizar quantidade 0", (o) => o.atualizarQuantidadeReserva(5, "jwt", 0), "A quantidade deve estar entre 1 e 1.000.000."],
    ["atualizar quantidade -2", (o) => o.atualizarQuantidadeReserva(5, "jwt", -2), "A quantidade deve estar entre 1 e 1.000.000."],
    ["cancelar id NaN", (o) => o.cancelarReserva(Number.NaN, "jwt"), "O identificador informado é inválido."],
  ];

  for (const [descricao, chamar, mensagem] of invalidas) {
    it(descricao, async () => {
      const { operacoes, falso } = com(201, CORPO_RESERVA);
      expect(await chamar(operacoes)).toEqual({ ok: false, tipo: "entrada_invalida", status: null, mensagem });
      expect(falso.chamadas).toEqual([]);
    });
  }
});

describe("respostas de sucesso", () => {
  it("criar com 201 devolve a reserva validada, sem campos extras", async () => {
    const { operacoes } = com(201, JSON.stringify({ ...reserva, dono: 9 }));
    expect(await operacoes.criarReserva("jwt", { produtoId: 1, quantidade: 2 })).toEqual({ ok: true, dados: reserva });
  });

  it("criar com 200 também é sucesso (qualquer 2xx)", async () => {
    const { operacoes } = com(200, CORPO_RESERVA);
    expect(await operacoes.criarReserva("jwt", { produtoId: 1, quantidade: 2 })).toEqual({ ok: true, dados: reserva });
  });

  it("listar com 200 devolve o array, vazio ou não", async () => {
    expect(await com(200, "[]").operacoes.listarReservas("jwt")).toEqual({ ok: true, dados: [] });
    expect(await com(200, `[${CORPO_RESERVA}]`).operacoes.listarReservas("jwt")).toEqual({ ok: true, dados: [reserva] });
  });

  it("obter e atualizar com 200 devolvem a reserva", async () => {
    const { operacoes } = com(200, CORPO_RESERVA);
    expect(await operacoes.obterReserva(5, "jwt")).toEqual({ ok: true, dados: reserva });
    expect(await operacoes.atualizarQuantidadeReserva(5, "jwt", 2)).toEqual({ ok: true, dados: reserva });
  });

  it("cancelar com 204 sem corpo é sucesso, e um corpo eventual é ignorado", async () => {
    expect(await com(204, "").operacoes.cancelarReserva(5, "jwt")).toEqual({ ok: true, dados: true });
    expect(await com(200, '{"x":1}').operacoes.cancelarReserva(5, "jwt")).toEqual({ ok: true, dados: true });
  });
});

describe("respostas fora do protocolo", () => {
  const casos: Array<[string, number, string, Chamada]> = [
    ["201 sem corpo", 201, "", chamadas.criarReserva],
    ["201 com JSON quebrado", 201, '{"id":', chamadas.criarReserva],
    ["201 com array", 201, `[${CORPO_RESERVA}]`, chamadas.criarReserva],
    ["201 com null", 201, "null", chamadas.criarReserva],
    ["201 com texto", 201, '"ok"', chamadas.criarReserva],
    ["201 sem tempoRestanteSegundos", 201, JSON.stringify({ ...reserva, tempoRestanteSegundos: undefined }), chamadas.criarReserva],
    ["lista com objeto no lugar do array", 200, CORPO_RESERVA, chamadas.listarReservas],
    ["lista com item inválido", 200, `[${CORPO_RESERVA},{"id":6}]`, chamadas.listarReservas],
    ["obter com quantidade em texto", 200, JSON.stringify({ ...reserva, quantidade: "2" }), chamadas.obterReserva],
    ["atualizar sem corpo", 200, "", chamadas.atualizarQuantidadeReserva],
  ];

  for (const [descricao, status, corpo, chamar] of casos) {
    it(descricao, async () => {
      const { operacoes } = com(status, corpo);
      expect(await chamar(operacoes)).toEqual({
        ok: false,
        tipo: "fora_protocolo",
        status,
        mensagem: MENSAGEM_FORA_PROTOCOLO,
      });
    });
  }
});

describe("erros HTTP, de rede e do intermediário, por operação", () => {
  const erros: Array<[number, string, string]> = [
    [400, '{"mensagem":"O campo quantidade deve estar entre 1 e 1.000.000."}', "O campo quantidade deve estar entre 1 e 1.000.000."],
    [400, "", "Os dados enviados foram recusados pelo servidor."],
    [401, '{"mensagem":"Token inválido."}', "Token inválido."],
    [403, '{"mensagem":"Sem permissão para acessar esta reserva."}', "Sem permissão para acessar esta reserva."],
    [404, '{"mensagem":"Produto não encontrado."}', "Produto não encontrado."],
    [405, "<html>", "O servidor não aceita esta operação nesta rota."],
    [409, '{"mensagem":"Estoque insuficiente."}', "Estoque insuficiente."],
    [500, "{", "Erro interno no servidor."],
    [503, "", "O servidor respondeu com um erro inesperado (código 503)."],
  ];

  for (const nome of NOMES) {
    for (const [status, corpo, mensagem] of erros) {
      it(`${nome}: ${status} vira falha http com a mensagem exibível`, async () => {
        const { operacoes } = com(status, corpo);
        expect(await chamadas[nome](operacoes)).toEqual({ ok: false, tipo: "http", status, mensagem });
      });
    }

    const redes: Array<[ErroRede, string]> = [
      ["conexao_recusada", "Não foi possível conectar ao servidor. Verifique o IP, a porta e se o servidor está em execução."],
      ["tempo_esgotado", "O servidor não respondeu a tempo. Verifique a conexão e tente novamente."],
      ["falha_rede", "Falha de rede ao comunicar com o servidor."],
    ];
    for (const [erro, mensagem] of redes) {
      it(`${nome}: erro de rede ${erro}`, async () => {
        const { operacoes } = montar(resultadoErroRede(erro));
        expect(await chamadas[nome](operacoes)).toEqual({ ok: false, tipo: "rede", status: null, mensagem });
      });
    }

    it(`${nome}: intermediário fora do ar`, async () => {
      const { operacoes } = montar(() => {
        throw new TypeError("Failed to fetch");
      });
      const resultado = await chamadas[nome](operacoes);
      expect(resultado.ok).toBe(false);
      if (!resultado.ok) {
        expect(resultado.tipo).toBe("intermediario");
      }
    });
  }

  it("sem conexão configurada, nada é enviado", async () => {
    const falso = criarIntermediarioFalso(() => respostaJson(resultadoResposta(201, CORPO_RESERVA)));
    const operacoes = criarOperacoesReservas(criarClienteHttp({ obterConexao: () => null, buscar: falso.buscar }));
    for (const nome of NOMES) {
      const resultado = await chamadas[nome](operacoes);
      expect(resultado.ok ? null : resultado.tipo).toBe("conexao");
    }
    expect(falso.chamadas).toEqual([]);
  });
});

describe("403 nas rotas com id: o mesmo resultado para inexistente, expirada, cancelada e alheia", () => {
  const corpos = [
    '{"mensagem":"Sem permissão para acessar esta reserva."}',
    '{"mensagem":"Reserva expirada."}',
    '{"mensagem":"Reserva cancelada."}',
    '{"mensagem":"Esta reserva pertence a outro usuário."}',
    "",
  ];

  for (const nome of ["obterReserva", "atualizarQuantidadeReserva", "cancelarReserva"] as const) {
    it(nome, async () => {
      const traduzidos = [];
      for (const corpo of corpos) {
        const { operacoes } = com(403, corpo);
        traduzidos.push(traduzirResultadoReserva(operacaoDe[nome], await chamadas[nome](operacoes)));
      }
      expect(new Set(traduzidos.map((t) => JSON.stringify(t))).size).toBe(1);
      expect(traduzidos[0]).toMatchObject({ ok: false, codigo: "reserva_indisponivel", status: 403 });
    });
  }
});

describe("tratamento central do 401", () => {
  it("cada operação de reserva com 401 chama aoNaoAutorizado uma vez e repassa o resultado", async () => {
    for (const nome of NOMES) {
      let chamadasAoNaoAutorizado = 0;
      const { operacoes } = com(401, '{"mensagem":"Token inválido."}');
      const envolvidas = envolverOperacoesReservasComTratamento401(operacoes, () => {
        chamadasAoNaoAutorizado += 1;
      });
      expect(await chamadas[nome](envolvidas)).toEqual({ ok: false, tipo: "http", status: 401, mensagem: "Token inválido." });
      expect(chamadasAoNaoAutorizado, nome).toBe(1);
    }
  });

  it("o envoltório cobre exatamente as cinco operações", () => {
    const { operacoes } = com(200, "[]");
    expect(Object.keys(envolverOperacoesReservasComTratamento401(operacoes, () => {})).sort())
      .toEqual([...NOMES].sort());
  });

  it("outros status, rede, entrada inválida e sucesso não chamam aoNaoAutorizado", async () => {
    const montagens = [
      com(403, ""),
      com(404, ""),
      com(409, ""),
      com(500, ""),
      montar(resultadoErroRede("tempo_esgotado")),
      com(200, CORPO_RESERVA),
    ];
    for (const { operacoes } of montagens) {
      let contador = 0;
      const envolvidas = envolverOperacoesReservasComTratamento401(operacoes, () => {
        contador += 1;
      });
      for (const nome of NOMES) {
        await chamadas[nome](envolvidas);
      }
      await envolvidas.obterReserva(0, "jwt");
      expect(contador).toBe(0);
    }
  });
});
