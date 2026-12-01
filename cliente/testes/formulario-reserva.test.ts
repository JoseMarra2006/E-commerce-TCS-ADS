import { describe, expect, it } from "vitest";
import type { ResultadoOperacao } from "../src/api/operacoes.ts";
import {
  criarEstadoFormularioReserva,
  decidirAposCriacao,
  enviarCriacaoReserva,
  erroQuantidadeReserva,
  MENSAGEM_ESTOQUE_INSUFICIENTE_AO_RESERVAR,
  MENSAGEM_PRODUTO_NAO_EXISTE,
  montarResumoProdutoReserva,
  podeEnviarReserva,
  produtoEsgotado,
  reduzirFormularioReserva,
  TEXTO_DURACAO_RESERVA,
} from "../src/paginas/formulario-reserva.ts";
import type { FalhaReserva } from "../src/paginas/resultado-reserva.ts";
import type { DadosReserva, RespostaReserva } from "../src/tipos/protocolo.ts";

const reserva: RespostaReserva = {
  id: 9,
  produto: { id: 3, nome: "Pista", descricao: "" },
  quantidade: 2,
  criadaEm: "2026-11-25T18:30:00Z",
  expiraEm: "2026-11-25T18:33:00Z",
  tempoRestanteSegundos: 180,
};

function falha(codigo: FalhaReserva["codigo"], mensagem = "mensagem", status: number | null = 400): FalhaReserva {
  return { ok: false, codigo, status, mensagem };
}

describe("estado do formulário de reserva", () => {
  it("começa com 1, sem erro e sem envio", () => {
    const estado = criarEstadoFormularioReserva();
    expect(estado).toEqual({ quantidade: "1", enviando: false, falha: null });
    expect(erroQuantidadeReserva(estado.quantidade)).toBeUndefined();
    expect(podeEnviarReserva(estado, false)).toBe(true);
  });

  it("valor inválido mostra o erro e desabilita o envio", () => {
    const casos: Array<[string, string]> = [
      ["", "Informe a quantidade."],
      ["1,5", "Digite apenas números inteiros, sem sinais, pontos, vírgulas ou letras."],
      ["0", "A quantidade deve estar entre 1 e 1.000.000."],
    ];
    for (const [valor, mensagem] of casos) {
      const estado = reduzirFormularioReserva(criarEstadoFormularioReserva(), { tipo: "alterar", valor });
      expect(erroQuantidadeReserva(estado.quantidade)).toBe(mensagem);
      expect(podeEnviarReserva(estado, false)).toBe(false);
    }
  });

  it("produto esgotado desabilita o envio mesmo com valor válido", () => {
    expect(podeEnviarReserva(criarEstadoFormularioReserva(), true)).toBe(false);
  });

  it("enviando desabilita, ignora digitação e um segundo início", () => {
    const enviando = reduzirFormularioReserva(criarEstadoFormularioReserva(), { tipo: "iniciar_envio" });
    expect(enviando.enviando).toBe(true);
    expect(podeEnviarReserva(enviando, false)).toBe(false);
    expect(reduzirFormularioReserva(enviando, { tipo: "alterar", valor: "5" })).toBe(enviando);
    expect(reduzirFormularioReserva(enviando, { tipo: "iniciar_envio" })).toBe(enviando);
  });

  it("falha mantém o que foi digitado e mostra a mensagem; digitar apaga a falha", () => {
    let estado = reduzirFormularioReserva(criarEstadoFormularioReserva(), { tipo: "alterar", valor: "4" });
    estado = reduzirFormularioReserva(estado, { tipo: "iniciar_envio" });
    estado = reduzirFormularioReserva(estado, { tipo: "falha", mensagem: "Erro." });
    expect(estado).toEqual({ quantidade: "4", enviando: false, falha: "Erro." });
    expect(reduzirFormularioReserva(estado, { tipo: "alterar", valor: "3" }).falha).toBeNull();
    expect(reduzirFormularioReserva(estado, { tipo: "fim" }).enviando).toBe(false);
  });

  it("texto fixo dos 3 minutos", () => {
    expect(TEXTO_DURACAO_RESERVA).toContain("3 minutos");
  });
});

describe("decidirAposCriacao", () => {
  it("201: vai ao detalhe da reserva criada com o aviso e pede recarga dos produtos", () => {
    expect(decidirAposCriacao({ ok: true, dados: reserva })).toEqual({
      tipo: "ir_para_detalhe",
      caminho: "/reservas/9",
      estado: { avisoReserva: "criada" },
      acaoEstoque: "recarregar_produtos",
    });
  });

  it("estoque insuficiente: mensagem fixa e recarga", () => {
    expect(decidirAposCriacao(falha("estoque_insuficiente", "x", 409))).toEqual({
      tipo: "mostrar_falha",
      mensagem: MENSAGEM_ESTOQUE_INSUFICIENTE_AO_RESERVAR,
      acaoEstoque: "recarregar_produtos",
    });
    expect(MENSAGEM_ESTOQUE_INSUFICIENTE_AO_RESERVAR).toBe(
      "Estoque insuficiente. A lista de produtos foi atualizada.",
    );
  });

  it("produto não encontrado: mensagem fixa e recarga", () => {
    expect(decidirAposCriacao(falha("produto_nao_encontrado", "x", 404))).toEqual({
      tipo: "mostrar_falha",
      mensagem: MENSAGEM_PRODUTO_NAO_EXISTE,
      acaoEstoque: "recarregar_produtos",
    });
    expect(MENSAGEM_PRODUTO_NAO_EXISTE).toBe("Este produto não existe mais.");
  });

  it("dados recusados, falha genérica e entrada inválida mostram a mensagem sem recarga", () => {
    for (const codigo of ["dados_recusados", "falha", "entrada_invalida"] as const) {
      expect(decidirAposCriacao(falha(codigo, `texto ${codigo}`))).toEqual({
        tipo: "mostrar_falha",
        mensagem: `texto ${codigo}`,
        acaoEstoque: "nenhuma",
      });
    }
  });

  it("sessão encerrada fica com o fluxo central, sem mensagem local", () => {
    expect(decidirAposCriacao(falha("sessao_encerrada", "x", 401))).toEqual({
      tipo: "sessao_encerrada",
      acaoEstoque: "nenhuma",
    });
  });
});

describe("enviarCriacaoReserva", () => {
  function dependencias(resposta: ResultadoOperacao<RespostaReserva>) {
    const enviados: DadosReserva[] = [];
    let iniciados = 0;
    const trava = { current: false };
    return {
      enviados,
      iniciados: () => iniciados,
      trava,
      deps: {
        criarReserva: (_token: string, dados: DadosReserva) => {
          enviados.push(dados);
          return Promise.resolve(resposta);
        },
        token: "jwt",
        produtoId: 3,
        trava,
        aoIniciar: () => {
          iniciados += 1;
        },
      },
    };
  }

  it("válido: envia número inteiro e traduz o resultado", async () => {
    const d = dependencias({ ok: true, dados: reserva });
    const resultado = await enviarCriacaoReserva(d.deps, " 02 ");
    expect(d.enviados).toEqual([{ produtoId: 3, quantidade: 2 }]);
    expect(d.iniciados()).toBe(1);
    expect(d.trava.current).toBe(false);
    expect(resultado).toEqual({ tipo: "concluido", resultado: { ok: true, dados: reserva } });
  });

  it("inválido: nada é enviado", async () => {
    const d = dependencias({ ok: true, dados: reserva });
    expect(await enviarCriacaoReserva(d.deps, "1.5")).toEqual({
      tipo: "invalido",
      mensagem: "Digite apenas números inteiros, sem sinais, pontos, vírgulas ou letras.",
    });
    expect(await enviarCriacaoReserva({ ...d.deps, produtoId: 0 }, "1")).toEqual({
      tipo: "invalido",
      mensagem: "O produto informado é inválido.",
    });
    expect(d.enviados).toEqual([]);
    expect(d.iniciados()).toBe(0);
  });

  it("travado: o segundo envio é ignorado", async () => {
    const d = dependencias({ ok: true, dados: reserva });
    d.trava.current = true;
    expect(await enviarCriacaoReserva(d.deps, "1")).toEqual({ tipo: "ignorado" });
    expect(d.enviados).toEqual([]);
  });

  it("409 vira estoque insuficiente", async () => {
    const d = dependencias({ ok: false, tipo: "http", status: 409, mensagem: "Estoque insuficiente." });
    const resultado = await enviarCriacaoReserva(d.deps, "1");
    expect(resultado.tipo === "concluido" && !resultado.resultado.ok && resultado.resultado.codigo).toBe(
      "estoque_insuficiente",
    );
    expect(d.trava.current).toBe(false);
  });
});

describe("resumo do produto no formulário", () => {
  it("produto, estoque disponível formatado e descrição", () => {
    const itens = montarResumoProdutoReserva({ id: 3, nome: "Pista", descricao: "Show", quantidade: 1500 });
    expect(itens.map((item) => [item.rotulo, item.valor, item.esgotado])).toEqual([
      ["Produto", "Pista", false],
      ["Estoque disponível", "1.500", false],
      ["Descrição", "Show", false],
    ]);
  });

  it("estoque 0 marca esgotado; descrição vazia vira Sem descrição", () => {
    const produto = { id: 3, nome: "Pista", descricao: " ", quantidade: 0 };
    expect(produtoEsgotado(produto)).toBe(true);
    const itens = montarResumoProdutoReserva(produto);
    expect(itens[1]?.esgotado).toBe(true);
    expect(itens[2]).toMatchObject({ valor: "Sem descrição", vazio: true });
  });
});
