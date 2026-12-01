import { describe, expect, it } from "vitest";
import type { ResultadoOperacao } from "../src/api/operacoes.ts";
import {
  ATRASO_CONFERENCIA_EXPIRACAO_MS,
  classeTempoRestante,
  conferenciaPendente,
  criarEstadoDetalheReserva,
  decidirDestinoDetalheReserva,
  descreverTempoRestante,
  destinoAposCancelamento,
  enviarAtualizacaoReserva,
  enviarCancelamentoReserva,
  erroQuantidadeEdicao,
  MENSAGEM_ESTOQUE_INSUFICIENTE_AO_ATUALIZAR,
  MENSAGEM_FORA_PROTOCOLO_RESERVA,
  podeCancelarReserva,
  podeSalvarQuantidade,
  reduzirDetalheReserva,
  restanteDoDetalhe,
  TEXTO_DIALOGO_CANCELAMENTO,
  TEXTO_PRAZO_NAO_RENOVA,
  TITULO_DIALOGO_CANCELAMENTO,
} from "../src/paginas/detalhe-reserva.ts";
import type { AcaoDetalheReserva, EstadoDetalheReserva } from "../src/paginas/detalhe-reserva.ts";
import type { FalhaReserva } from "../src/paginas/resultado-reserva.ts";
import type { RespostaReserva } from "../src/tipos/protocolo.ts";

const ID = 7;
const T0 = 50000;

function reserva(tempoRestanteSegundos = 180, quantidade = 2, id = ID): RespostaReserva {
  return {
    id,
    produto: { id: 3, nome: "Pista", descricao: "Show" },
    quantidade,
    criadaEm: "2026-11-25T18:30:00Z",
    expiraEm: "2026-11-25T18:33:00Z",
    tempoRestanteSegundos,
  };
}

function falha(codigo: FalhaReserva["codigo"], mensagem = "mensagem", status: number | null = 403): FalhaReserva {
  return { ok: false, codigo, status, mensagem };
}

function aplicar(estado: EstadoDetalheReserva, ...acoes: AcaoDetalheReserva[]): EstadoDetalheReserva {
  return acoes.reduce(reduzirDetalheReserva, estado);
}

function ativa(tempo = 180, quantidade = 2): EstadoDetalheReserva {
  return aplicar(criarEstadoDetalheReserva(ID, T0), {
    tipo: "recebido",
    id: ID,
    reserva: reserva(tempo, quantidade),
    agora: T0,
  });
}

function fase(estado: EstadoDetalheReserva): string {
  return estado.fase;
}

describe("destino pela URL", () => {
  it("id válido carrega; inválido não chama o servidor", () => {
    expect(decidirDestinoDetalheReserva("7")).toEqual({ tipo: "carregar", id: 7 });
    expect(decidirDestinoDetalheReserva("007")).toEqual({ tipo: "carregar", id: 7 });
    for (const invalido of [undefined, "", "0", "-1", "abc", "1.5", "9007199254740992"]) {
      expect(decidirDestinoDetalheReserva(invalido)).toEqual({ tipo: "invalido" });
    }
  });
});

describe("carregamento", () => {
  it("resposta ativa: contagem iniciada pelo valor do servidor", () => {
    const estado = ativa(150);
    expect(fase(estado)).toBe("ativa");
    expect(restanteDoDetalhe(estado)).toBe(150);
    expect(estado.fase === "ativa" && estado.edicao).toEqual({ texto: "2", enviando: false, erro: null });
  });

  it("403 ou 404 (reserva indisponível): estado indisponível", () => {
    for (const status of [403, 404]) {
      const estado = aplicar(criarEstadoDetalheReserva(ID, T0), {
        tipo: "falhou",
        id: ID,
        falha: falha("reserva_indisponivel", "x", status),
      });
      expect(fase(estado)).toBe("indisponivel");
    }
  });

  it("outras falhas: erro com a mensagem; sessão encerrada não muda nada", () => {
    const erro = aplicar(criarEstadoDetalheReserva(ID, T0), { tipo: "falhou", id: ID, falha: falha("falha", "Sem rede.", null) });
    expect(erro).toEqual({ fase: "erro", id: ID, agora: T0, mensagem: "Sem rede." });
    const inicial = criarEstadoDetalheReserva(ID, T0);
    expect(aplicar(inicial, { tipo: "falhou", id: ID, falha: falha("sessao_encerrada") })).toBe(inicial);
  });

  it("resposta com outro id é fora do protocolo", () => {
    const estado = aplicar(criarEstadoDetalheReserva(ID, T0), {
      tipo: "recebido",
      id: ID,
      reserva: reserva(180, 2, 99),
      agora: T0,
    });
    expect(estado).toMatchObject({ fase: "erro", mensagem: MENSAGEM_FORA_PROTOCOLO_RESERVA });
  });

  it("ações de outro id são ignoradas", () => {
    const estado = ativa();
    expect(aplicar(estado, { tipo: "editar", id: 99, texto: "5" })).toBe(estado);
  });

  it("iniciar volta a carregando", () => {
    expect(aplicar(ativa(), { tipo: "iniciar", id: 8, agora: 1 })).toEqual({ fase: "carregando", id: 8, agora: 1 });
  });
});

describe("tique, expiração e conferência", () => {
  it("o tique avança a contagem", () => {
    expect(restanteDoDetalhe(aplicar(ativa(180), { tipo: "tique", agora: T0 + 10000 }))).toBe(170);
  });

  it("ao zerar passa a expirada, agenda uma conferência e restante fica 0", () => {
    const estado = aplicar(ativa(3), { tipo: "tique", agora: T0 + 3000 });
    expect(estado).toMatchObject({ fase: "expirada", conferencia: "agendada", agendadaEm: T0 + 3000 });
    expect(restanteDoDetalhe(estado)).toBe(0);
    expect(conferenciaPendente(estado)).toBe(true);
    expect(ATRASO_CONFERENCIA_EXPIRACAO_MS).toBeGreaterThanOrEqual(2000);
  });

  it("tiques depois de expirar não reagendam", () => {
    const expirada = aplicar(ativa(1), { tipo: "tique", agora: T0 + 1000 });
    const depois = aplicar(expirada, { tipo: "tique", agora: T0 + 5000 });
    expect(depois).toMatchObject({ fase: "expirada", conferencia: "agendada", agendadaEm: T0 + 1000 });
  });

  it("conferência com 403/404 confirma a expiração, sem nova conferência", () => {
    const estado = aplicar(
      ativa(1),
      { tipo: "tique", agora: T0 + 1000 },
      { tipo: "iniciar_conferencia", id: ID },
      { tipo: "falhou", id: ID, falha: falha("reserva_indisponivel") },
    );
    expect(estado).toMatchObject({ fase: "expirada", conferencia: "concluida" });
    expect(conferenciaPendente(estado)).toBe(false);
  });

  it("conferência que ainda vem ativa reinicia a contagem pelo valor recebido", () => {
    const estado = aplicar(
      ativa(1),
      { tipo: "tique", agora: T0 + 1000 },
      { tipo: "iniciar_conferencia", id: ID },
      { tipo: "recebido", id: ID, reserva: reserva(1), agora: T0 + 3500 },
    );
    expect(fase(estado)).toBe("ativa");
    expect(restanteDoDetalhe(estado)).toBe(1);
  });

  it("conferência com falha de rede encerra a conferência, mantendo a expiração", () => {
    const estado = aplicar(
      ativa(1),
      { tipo: "tique", agora: T0 + 1000 },
      { tipo: "iniciar_conferencia", id: ID },
      { tipo: "falhou", id: ID, falha: falha("falha", "rede", null) },
    );
    expect(estado).toMatchObject({ fase: "expirada", conferencia: "concluida" });
  });

  it("iniciar_conferencia só vale uma vez, e recebido fora da conferência é ignorado", () => {
    const agendada = aplicar(ativa(1), { tipo: "tique", agora: T0 + 1000 });
    const conferindo = aplicar(agendada, { tipo: "iniciar_conferencia", id: ID });
    expect(aplicar(conferindo, { tipo: "iniciar_conferencia", id: ID })).toBe(conferindo);
    expect(aplicar(agendada, { tipo: "recebido", id: ID, reserva: reserva(), agora: T0 })).toBe(agendada);
  });

  it("resposta já sem tempo nasce expirada e não pede conferência", () => {
    const estado = aplicar(criarEstadoDetalheReserva(ID, T0), { tipo: "recebido", id: ID, reserva: reserva(0), agora: T0 });
    expect(estado).toMatchObject({ fase: "expirada", conferencia: "concluida" });
  });
});

describe("atualizar quantidade", () => {
  it("editar, enviar e receber: novos dados, contagem reiniciada pelo servidor e aviso", () => {
    let estado = aplicar(ativa(180), { tipo: "tique", agora: T0 + 60000 });
    expect(restanteDoDetalhe(estado)).toBe(120);
    estado = aplicar(estado, { tipo: "editar", id: ID, texto: "5" }, { tipo: "iniciar_atualizacao", id: ID });
    expect(estado.fase === "ativa" && estado.edicao.enviando).toBe(true);
    expect(podeSalvarQuantidade(estado)).toBe(false);
    expect(podeCancelarReserva(estado)).toBe(false);
    estado = aplicar(estado, { tipo: "atualizada", id: ID, reserva: reserva(119, 5), agora: T0 + 60500 });
    expect(estado).toMatchObject({
      fase: "ativa",
      reserva: { quantidade: 5 },
      edicao: { texto: "5", enviando: false, erro: null },
      aviso: "Quantidade atualizada.",
    });
    expect(restanteDoDetalhe(estado)).toBe(119);
  });

  it("409: mantém a reserva e mostra a mensagem fixa", () => {
    const estado = aplicar(
      ativa(),
      { tipo: "editar", id: ID, texto: "50" },
      { tipo: "iniciar_atualizacao", id: ID },
      { tipo: "falha_atualizacao", id: ID, falha: falha("estoque_insuficiente", "x", 409) },
    );
    expect(estado).toMatchObject({
      fase: "ativa",
      reserva: { quantidade: 2 },
      edicao: { texto: "50", enviando: false, erro: MENSAGEM_ESTOQUE_INSUFICIENTE_AO_ATUALIZAR },
    });
    expect(MENSAGEM_ESTOQUE_INSUFICIENTE_AO_ATUALIZAR).toBe("Estoque insuficiente para essa quantidade.");
  });

  it("403 durante a atualização: indisponível", () => {
    const estado = aplicar(
      ativa(),
      { tipo: "iniciar_atualizacao", id: ID },
      { tipo: "falha_atualizacao", id: ID, falha: falha("reserva_indisponivel") },
    );
    expect(fase(estado)).toBe("indisponivel");
  });

  it("outras falhas mostram a mensagem; sessão encerrada só libera o botão", () => {
    const comFalha = aplicar(
      ativa(),
      { tipo: "iniciar_atualizacao", id: ID },
      { tipo: "falha_atualizacao", id: ID, falha: falha("falha", "Erro interno no servidor.", 500) },
    );
    expect(comFalha.fase === "ativa" && comFalha.edicao.erro).toBe("Erro interno no servidor.");
    const sessao = aplicar(
      ativa(),
      { tipo: "iniciar_atualizacao", id: ID },
      { tipo: "falha_atualizacao", id: ID, falha: falha("sessao_encerrada", "x", 401) },
    );
    expect(sessao.fase === "ativa" && sessao.edicao).toEqual({ texto: "2", enviando: false, erro: null });
  });

  it("quantidade inválida desabilita o Salvar", () => {
    for (const texto of ["", "0", "1,5", "abc", "1000001"]) {
      const estado = aplicar(ativa(), { tipo: "editar", id: ID, texto });
      expect(erroQuantidadeEdicao(texto), texto).toBeDefined();
      expect(podeSalvarQuantidade(estado), texto).toBe(false);
    }
    expect(podeSalvarQuantidade(aplicar(ativa(), { tipo: "editar", id: ID, texto: "3" }))).toBe(true);
  });

  it("resposta de atualização chegando depois de expirar localmente, ainda ativa, volta a ativa", () => {
    const estado = aplicar(
      ativa(2),
      { tipo: "iniciar_atualizacao", id: ID },
      { tipo: "tique", agora: T0 + 2000 },
      { tipo: "atualizada", id: ID, reserva: reserva(1, 3), agora: T0 + 2100 },
    );
    expect(estado).toMatchObject({ fase: "ativa", reserva: { quantidade: 3 } });
  });

  it("resposta de atualização com outro id não troca os dados", () => {
    const estado = aplicar(
      ativa(),
      { tipo: "iniciar_atualizacao", id: ID },
      { tipo: "atualizada", id: ID, reserva: reserva(100, 9, 99), agora: T0 },
    );
    expect(estado).toMatchObject({
      fase: "ativa",
      reserva: { quantidade: 2 },
      edicao: { enviando: false, erro: MENSAGEM_FORA_PROTOCOLO_RESERVA },
    });
  });

  it("texto fixo sobre o prazo", () => {
    expect(TEXTO_PRAZO_NAO_RENOVA).toBe("Alterar a quantidade não renova o prazo da reserva.");
  });
});

describe("cancelar", () => {
  it("abrir, fechar, abrir e confirmar", () => {
    let estado = aplicar(ativa(), { tipo: "abrir_cancelamento", id: ID });
    expect(estado.fase === "ativa" && estado.cancelamento).toBe("confirmando");
    expect(podeSalvarQuantidade(estado)).toBe(false);
    estado = aplicar(estado, { tipo: "fechar_cancelamento", id: ID });
    expect(estado.fase === "ativa" && estado.cancelamento).toBe("ociosa");
    estado = aplicar(estado, { tipo: "abrir_cancelamento", id: ID }, { tipo: "iniciar_cancelamento", id: ID });
    expect(estado.fase === "ativa" && estado.cancelamento).toBe("cancelando");
    expect(aplicar(estado, { tipo: "fechar_cancelamento", id: ID })).toBe(estado);
  });

  it("não abre durante uma atualização", () => {
    const estado = aplicar(ativa(), { tipo: "iniciar_atualizacao", id: ID });
    expect(aplicar(estado, { tipo: "abrir_cancelamento", id: ID })).toBe(estado);
  });

  it("403 durante o cancelamento: indisponível", () => {
    const estado = aplicar(
      ativa(),
      { tipo: "abrir_cancelamento", id: ID },
      { tipo: "iniciar_cancelamento", id: ID },
      { tipo: "falha_cancelamento", id: ID, falha: falha("reserva_indisponivel") },
    );
    expect(fase(estado)).toBe("indisponivel");
  });

  it("falha genérica volta ao diálogo com o erro", () => {
    const estado = aplicar(
      ativa(),
      { tipo: "abrir_cancelamento", id: ID },
      { tipo: "iniciar_cancelamento", id: ID },
      { tipo: "falha_cancelamento", id: ID, falha: falha("falha", "Sem rede.", null) },
    );
    expect(estado).toMatchObject({ fase: "ativa", cancelamento: "confirmando", erroCancelamento: "Sem rede." });
  });

  it("sucesso leva à lista com o aviso cancelada", () => {
    expect(destinoAposCancelamento({ ok: true, dados: true })).toEqual({
      para: "/reservas",
      estado: { avisoReserva: "cancelada" },
    });
    expect(destinoAposCancelamento(falha("reserva_indisponivel"))).toBeNull();
  });

  it("textos do diálogo", () => {
    expect(`${TITULO_DIALOGO_CANCELAMENTO} ${TEXTO_DIALOGO_CANCELAMENTO}`).toBe(
      "Cancelar esta reserva? O estoque será devolvido.",
    );
  });

  it("ações somem na expiração", () => {
    const estado = aplicar(ativa(1), { tipo: "abrir_cancelamento", id: ID }, { tipo: "tique", agora: T0 + 1000 });
    expect(fase(estado)).toBe("expirada");
    expect(podeCancelarReserva(estado)).toBe(false);
    expect(podeSalvarQuantidade(estado)).toBe(false);
  });
});

describe("envios com trava", () => {
  function atualizarCom(resposta: ResultadoOperacao<RespostaReserva>) {
    const chamadas: Array<[number, string, number]> = [];
    const trava = { current: false };
    return {
      chamadas,
      trava,
      deps: {
        atualizarQuantidadeReserva: (id: number, token: string, quantidade: number) => {
          chamadas.push([id, token, quantidade]);
          return Promise.resolve(resposta);
        },
        token: "jwt",
        id: ID,
        trava,
      },
    };
  }

  it("atualização válida envia o número e pede recarga dos produtos", async () => {
    const a = atualizarCom({ ok: true, dados: reserva(100, 4) });
    const resultado = await enviarAtualizacaoReserva(a.deps, " 4 ");
    expect(a.chamadas).toEqual([[ID, "jwt", 4]]);
    expect(resultado).toEqual({
      tipo: "concluido",
      resultado: { ok: true, dados: reserva(100, 4) },
      acaoEstoque: "recarregar_produtos",
    });
    expect(a.trava.current).toBe(false);
  });

  it("atualização inválida ou travada não envia", async () => {
    const a = atualizarCom({ ok: true, dados: reserva() });
    expect((await enviarAtualizacaoReserva(a.deps, "0")).tipo).toBe("invalido");
    a.trava.current = true;
    expect(await enviarAtualizacaoReserva(a.deps, "2")).toEqual({ tipo: "ignorado" });
    expect(a.chamadas).toEqual([]);
  });

  it("409 na atualização também pede recarga dos produtos", async () => {
    const a = atualizarCom({ ok: false, tipo: "http", status: 409, mensagem: "x" });
    const resultado = await enviarAtualizacaoReserva(a.deps, "9");
    expect(resultado.tipo === "concluido" && resultado.acaoEstoque).toBe("recarregar_produtos");
  });

  it("cancelamento: 204 e 403 pedem recarga; travado é ignorado", async () => {
    const trava = { current: false };
    const deps = (resposta: ResultadoOperacao<true>) => ({
      cancelarReserva: () => Promise.resolve(resposta),
      token: "jwt",
      id: ID,
      trava,
    });
    const ok = await enviarCancelamentoReserva(deps({ ok: true, dados: true }));
    expect(ok).toEqual({ tipo: "concluido", resultado: { ok: true, dados: true }, acaoEstoque: "recarregar_produtos" });
    const proibido = await enviarCancelamentoReserva(deps({ ok: false, tipo: "http", status: 403, mensagem: "x" }));
    expect(proibido.tipo === "concluido" && proibido.acaoEstoque).toBe("recarregar_produtos");
    const rede = await enviarCancelamentoReserva(deps({ ok: false, tipo: "rede", status: null, mensagem: "x" }));
    expect(rede.tipo === "concluido" && rede.acaoEstoque).toBe("nenhuma");
    trava.current = true;
    expect(await enviarCancelamentoReserva(deps({ ok: true, dados: true }))).toEqual({ tipo: "ignorado" });
  });
});

describe("apresentação do tempo", () => {
  it("classe: normal acima de 30 s, alerta de 30 a 1, esgotado em 0", () => {
    expect(classeTempoRestante(180)).toBe("normal");
    expect(classeTempoRestante(31)).toBe("normal");
    expect(classeTempoRestante(30)).toBe("alerta");
    expect(classeTempoRestante(1)).toBe("alerta");
    expect(classeTempoRestante(0)).toBe("esgotado");
  });

  it("descrição legível para leitores de tela", () => {
    expect(descreverTempoRestante(180)).toBe("Tempo restante para o pagamento: 3 minutos");
    expect(descreverTempoRestante(61)).toBe("Tempo restante para o pagamento: 1 minuto e 1 segundo");
    expect(descreverTempoRestante(59)).toBe("Tempo restante para o pagamento: 59 segundos");
    expect(descreverTempoRestante(0)).toBe("Tempo restante para o pagamento: tempo esgotado");
  });
});
