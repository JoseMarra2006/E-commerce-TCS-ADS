import "./auxiliares/vigia-arquivos-reais.ts";
import { assert, assertEquals } from "@std/assert";
import { abrirConexao, fecharConexao } from "../src/banco/conexao.ts";
import { CentralEstoqueAoVivo } from "../src/estoque/central-estoque.ts";
import { consultarEstoque } from "../src/estoque/consulta-estoque.ts";
import { LeitorEstoqueSomenteLeitura } from "../src/estoque/leitor-estoque.ts";
import { abrirConexaoSomenteLeitura } from "../src/logados/consulta-usuarios-logados.ts";
import {
  AgendadorLimpezaReservas,
  type OpcoesAgendadorLimpeza,
} from "../src/modulos/reservas/limpeza-reservas.ts";
import {
  EMAIL_ADM_PADRAO,
  SENHA_ADM_PADRAO,
} from "../src/modulos/usuarios/adm-padrao.ts";
import {
  interpretarEventoEstoque,
  interpretarEventoMovimentacoes,
} from "../src/painel/publico/estoque/estoque-visao.js";
import {
  type AmbienteLogados,
  comAmbienteLogados,
  eventosLogados,
} from "./auxiliares/ambiente-logados.ts";
import {
  conectarEstoque,
  esperarLinha,
  esperarMs,
  estoques,
  lotes,
  textosMovimentacoes,
  ultimoEstoque,
  ultimosContadores,
} from "./auxiliares/ambiente-estoque.ts";
import type { ClienteSse } from "./auxiliares/cliente-sse-teste.ts";

const API = "/api/v1";

interface Conta {
  id: number;
  token: string;
}

async function lerJson(resposta: Response): Promise<Record<string, unknown>> {
  const texto = await resposta.text();
  return texto.length === 0 ? {} : JSON.parse(texto);
}

async function logar(
  ambiente: AmbienteLogados,
  email: string,
  senha: string,
): Promise<Conta> {
  const resposta = await ambiente.api("POST", `${API}/sessions`, {
    corpo: { email, senha },
  });
  assertEquals(resposta.status, 201);
  const corpo = await lerJson(resposta);
  const usuario = corpo.usuario as { id: number };
  return { id: usuario.id, token: String(corpo.token) };
}

async function cadastrarELogar(
  ambiente: AmbienteLogados,
  email: string,
): Promise<Conta> {
  const resposta = await ambiente.api("POST", `${API}/users`, {
    corpo: { nome: "Cliente Teste", email, senha: "senha123" },
  });
  assertEquals(resposta.status, 201);
  await resposta.body?.cancel();
  return logar(ambiente, email, "senha123");
}

async function chamar(
  ambiente: AmbienteLogados,
  status: number,
  metodo: string,
  caminho: string,
  token?: string,
  corpo?: unknown,
): Promise<Record<string, unknown>> {
  const resposta = await ambiente.api(metodo, caminho, { token, corpo });
  assertEquals(resposta.status, status, `${metodo} ${caminho}`);
  return lerJson(resposta);
}

async function disponivelPelaApi(
  ambiente: AmbienteLogados,
  token: string,
  produtoId: number,
): Promise<number> {
  const corpo = await chamar(
    ambiente,
    200,
    "GET",
    `${API}/products/${produtoId}`,
    token,
  );
  return Number(corpo.quantidade);
}

function contarReservasGravadas(caminhoBanco: string): number {
  const conexao = abrirConexaoSomenteLeitura(caminhoBanco);
  try {
    const linha = conexao.prepare("SELECT COUNT(*) AS n FROM reservas;")
      .get() as { n: number };
    return linha.n;
  } finally {
    fecharConexao(conexao);
  }
}

interface Controles {
  central: CentralEstoqueAoVivo;
  avancarRelogio: (ms: number) => void;
  dispararLimpeza: () => Promise<void>;
  leituras: () => number;
}

function criarControles() {
  let deslocamento = 0;
  const relogio = () => Date.now() + deslocamento;
  const central = new CentralEstoqueAoVivo({ relogio });
  let leituras = 0;
  const tarefasLimpeza: (() => void)[] = [];
  const agendadores: AgendadorLimpezaReservas[] = [];
  const controles: Controles = {
    central,
    avancarRelogio: (ms) => {
      deslocamento += ms;
    },
    dispararLimpeza: async () => {
      const tarefa = tarefasLimpeza.pop();
      assert(tarefa !== undefined, "há um ciclo de limpeza agendado");
      tarefa();
      await agendadores.at(-1)?.aguardarCiclo();
    },
    leituras: () => leituras,
  };
  const opcoesControlador = {
    centralEstoque: central,
    criarLeitorEstoque: (opcoes: { caminhoBanco: string }) =>
      new LeitorEstoqueSomenteLeitura({
        caminhoBanco: opcoes.caminhoBanco,
        consultar: (conexao, agoraMs) => {
          leituras++;
          return consultarEstoque(conexao, agoraMs);
        },
      }),
    criarAgendadorLimpeza: (opcoes: OpcoesAgendadorLimpeza) => {
      const agendador = new AgendadorLimpezaReservas({
        ...opcoes,
        relogio,
        agendar: (tarefa) => {
          tarefasLimpeza.push(tarefa);
          return () => {
            const indice = tarefasLimpeza.indexOf(tarefa);
            if (indice !== -1) {
              tarefasLimpeza.splice(indice, 1);
            }
          };
        },
      });
      agendadores.push(agendador);
      return agendador;
    },
  };
  return { controles, opcoesControlador };
}

Deno.test("D1: passo a passo pelo SSE real: cadastro, reserva, atualização, cancelamento, expiração e limpeza", async () => {
  const { controles, opcoesControlador } = criarControles();
  await comAmbienteLogados(async (ambiente) => {
    const adm = await logar(ambiente, EMAIL_ADM_PADRAO, SENHA_ADM_PADRAO);
    const ana = await cadastrarELogar(ambiente, "ana@exemplo.com");
    const logadosSse = await ambiente.conectar();
    await esperarMs(400);
    const logadosAntes = eventosLogados(logadosSse).length;

    const cliente = await conectarEstoque(ambiente.origemPainel);
    assertEquals(ultimoEstoque(cliente).estado, "disponivel");
    assertEquals(ultimoEstoque(cliente).produtos, []);

    const produto = Number(
      (await chamar(ambiente, 201, "POST", `${API}/products`, adm.token, {
        nome: "Show",
        descricao: "",
        quantidade: 5,
      })).id,
    );
    await esperarLinha(cliente, produto, [5, 0, 5], "produto criado");

    const reserva = Number(
      (await chamar(ambiente, 201, "POST", `${API}/orders`, ana.token, {
        produtoId: produto,
        quantidade: 2,
      })).id,
    );
    await esperarLinha(cliente, produto, [5, 2, 3], "reserva de 2");
    assertEquals(ultimoEstoque(cliente).totais.reservasAtivas, 1);

    await chamar(ambiente, 200, "PUT", `${API}/orders/${reserva}`, ana.token, {
      quantidade: 3,
    });
    await esperarLinha(cliente, produto, [5, 3, 2], "atualização para 3");

    await chamar(
      ambiente,
      204,
      "DELETE",
      `${API}/orders/${reserva}`,
      ana.token,
    );
    await esperarLinha(cliente, produto, [5, 0, 5], "cancelamento");

    await chamar(ambiente, 201, "POST", `${API}/orders`, ana.token, {
      produtoId: produto,
      quantidade: 4,
    });
    await esperarLinha(cliente, produto, [5, 4, 1], "nova reserva de 4");

    controles.avancarRelogio(181_000);
    await esperarLinha(
      cliente,
      produto,
      [5, 0, 5],
      "expiração pelo relógio",
      2500,
    );
    assertEquals(contarReservasGravadas(ambiente.caminhoBanco), 1);

    const leiturasAntes = controles.leituras();
    await controles.dispararLimpeza();
    assertEquals(contarReservasGravadas(ambiente.caminhoBanco), 0);
    await esperarMs(300);
    assert(controles.leituras() > leiturasAntes, "a limpeza provoca releitura");
    assertEquals(ultimoEstoque(cliente).produtos[0].disponivel, 5);
    assertEquals(await disponivelPelaApi(ambiente, ana.token, produto), 5);

    assertEquals(textosMovimentacoes(cliente), [
      "Produto Show: cadastrado com estoque total 5, disponível 5",
      "Produto Show: reservado 0 → 2, disponível 5 → 3",
      "Produto Show: reservado 2 → 3, disponível 3 → 2",
      "Produto Show: reservado 3 → 0, disponível 2 → 5",
      "Produto Show: reservado 0 → 4, disponível 5 → 1",
      "Produto Show: reservado 4 → 0, disponível 1 → 5",
    ]);
    const sequencias = estoques(cliente).map((evento) => evento.sequencia);
    for (let indice = 1; indice < sequencias.length; indice++) {
      assert(sequencias[indice] > sequencias[indice - 1]);
    }
    await cliente.esperar(
      () => ultimosContadores(cliente).cancelamentos === 1,
      "contadores",
    );
    assertEquals(ultimosContadores(cliente).reservasAceitas, 2);
    assertEquals(ultimosContadores(cliente).atualizacoesAceitas, 1);

    assertEquals(eventosLogados(logadosSse).length, logadosAntes);
    for (const evento of logadosSse.eventos) {
      assert(evento.evento !== "estoque" && evento.evento !== "movimentacoes");
    }
  }, { opcoesControlador });
});

Deno.test("D2: sem cliente SSE de estoque, escritas não provocam nenhuma consulta na thread principal", async () => {
  const { controles, opcoesControlador } = criarControles();
  await comAmbienteLogados(async (ambiente) => {
    const adm = await logar(ambiente, EMAIL_ADM_PADRAO, SENHA_ADM_PADRAO);
    const produto = Number(
      (await chamar(ambiente, 201, "POST", `${API}/products`, adm.token, {
        nome: "Sem plateia",
        descricao: "",
        quantidade: 9,
      })).id,
    );
    for (let indice = 0; indice < 5; indice++) {
      await chamar(ambiente, 201, "POST", `${API}/orders`, adm.token, {
        produtoId: produto,
        quantidade: 1,
      });
    }
    await esperarMs(1500);
    assertEquals(controles.leituras(), 0);
    assert(controles.central.obterEstatisticas().sinaisIgnorados >= 6);
    assertEquals(controles.central.obterEstatisticas().temporizadoresAtivos, 0);
    assertEquals(controles.central.obterContadores().reservasAceitas, 5);

    const cliente = await conectarEstoque(ambiente.origemPainel);
    assertEquals(controles.leituras(), 1);
    assertEquals(ultimoEstoque(cliente).produtos[0].reservado, 5);
    assertEquals(ultimosContadores(cliente).reservasAceitas, 5);
    await cliente.fechar();
    await esperarMs(100);
    assertEquals(controles.central.obterEstatisticas().ouvintes, 0);
    assertEquals(controles.central.obterEstatisticas().temporizadoresAtivos, 0);
  }, { opcoesControlador });
});

Deno.test("G1: o fluxo SSE do estoque não traz e-mail, id de usuário, token, senha nem corpo de requisição", async () => {
  await comAmbienteLogados(async (ambiente) => {
    const adm = await logar(ambiente, EMAIL_ADM_PADRAO, SENHA_ADM_PADRAO);
    const ana = await cadastrarELogar(ambiente, "ana.secreta@exemplo.com");
    const cliente = await conectarEstoque(ambiente.origemPainel);
    const produto = Number(
      (await chamar(ambiente, 201, "POST", `${API}/products`, adm.token, {
        nome: "Produto público",
        descricao: "descricao-confidencial-xyz",
        quantidade: 4,
      })).id,
    );
    const reserva = Number(
      (await chamar(ambiente, 201, "POST", `${API}/orders`, ana.token, {
        produtoId: produto,
        quantidade: 1,
      })).id,
    );
    await chamar(ambiente, 409, "POST", `${API}/orders`, ana.token, {
      produtoId: produto,
      quantidade: 50,
    });
    await chamar(
      ambiente,
      204,
      "DELETE",
      `${API}/orders/${reserva}`,
      ana.token,
    );
    await esperarLinha(cliente, produto, [4, 0, 4], "cancelado");
    await esperarMs(300);
    const bruto = cliente.bruto();
    for (
      const proibido of [
        "ana.secreta@exemplo.com",
        EMAIL_ADM_PADRAO,
        SENHA_ADM_PADRAO,
        "senha123",
        ana.token.slice(0, 12),
        adm.token.slice(0, 12),
        "Bearer",
        "descricao-confidencial-xyz",
        "usuario",
        "email",
        "token",
        "senha",
        '"quantidade"',
      ]
    ) {
      assertEquals(bruto.includes(proibido), false, proibido);
    }
    for (const evento of cliente.eventos) {
      if (evento.evento !== "estoque") {
        continue;
      }
      const dados = JSON.parse(evento.dados);
      assertEquals(Object.keys(dados), [
        "sequencia",
        "estado",
        "atualizadoEm",
        "totais",
        "produtos",
        "limiteExibicao",
      ]);
      for (const linha of dados.produtos) {
        assertEquals(Object.keys(linha), [
          "id",
          "nome",
          "total",
          "reservado",
          "disponivel",
          "reservas",
        ]);
      }
    }
  });
});

Deno.test("G2: nomes hostis de produto chegam como texto exato no estoque e nas movimentações", async () => {
  const hostis = [
    "<img src=x onerror=alert(1)>",
    "Aspas \" e ' e ` e \\ barra",
    "Separadores   e   e quebra\nde linha",
    "Emoji 🎟️🚀 e acentos Çãõé",
    "x".repeat(5000),
  ];
  await comAmbienteLogados(async (ambiente) => {
    const cliente = await conectarEstoque(ambiente.origemPainel);
    const conexao = abrirConexao(ambiente.caminhoBanco);
    try {
      const inserir = conexao.prepare(
        "INSERT INTO produtos (nome, descricao, quantidade, criado_em, atualizado_em) VALUES (?, '', 3, 't', 't');",
      );
      for (const nome of hostis) {
        inserir.run(nome);
      }
    } finally {
      fecharConexao(conexao);
    }
    controladorSinalizar(ambiente);
    await cliente.esperar(
      () => ultimoEstoque(cliente).produtos.length === hostis.length,
      "produtos hostis",
    );
    const bruto = cliente.bruto();
    assertEquals(bruto.includes(" "), false);
    assertEquals(bruto.includes(" "), false);
    assertEquals(bruto.includes('<img src=x onerror=alert(1)>"'), true);
    const ultimo = cliente.eventos.filter((e) => e.evento === "estoque").at(-1);
    const interpretado = interpretarEventoEstoque(ultimo?.dados);
    assert(interpretado !== null);
    assertEquals(interpretado.produtos.map((linha) => linha.nome), hostis);
    const lote = lotes(cliente).at(-1);
    assert(lote !== undefined);
    const movimentacoes = interpretarEventoMovimentacoes(
      cliente.eventos.filter((e) => e.evento === "movimentacoes").at(-1)?.dados,
    );
    assert(movimentacoes !== null);
    assertEquals(
      movimentacoes.itens.map((item) => item.texto),
      hostis.map((nome) =>
        `Produto ${nome}: cadastrado com estoque total 3, disponível 3`
      ),
    );
  });
});

async function statusComHost(porta: number, host: string): Promise<string> {
  const conexao = await Deno.connect({ hostname: "127.0.0.1", port: porta });
  try {
    await conexao.write(
      new TextEncoder().encode(
        `GET /eventos-estoque HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`,
      ),
    );
    const buffer = new Uint8Array(4096);
    const lidos = await conexao.read(buffer);
    const texto = new TextDecoder().decode(buffer.subarray(0, lidos ?? 0));
    return texto.split("\r\n")[0];
  } finally {
    conexao.close();
  }
}

function controladorSinalizar(ambiente: AmbienteLogados): void {
  ambiente.controlador.obterCentralEstoque().sinalizar();
}

Deno.test("G3: o SSE do estoque exige o Host do painel e zerar contadores exige token e origem", async () => {
  await comAmbienteLogados(async (ambiente) => {
    const porta = new URL(ambiente.origemPainel).port;
    assertEquals(
      await statusComHost(Number(porta), "exemplo-malicioso.com"),
      "HTTP/1.1 403 Forbidden",
    );
    assertEquals(
      await statusComHost(Number(porta), `127.0.0.1:${porta}`),
      "HTTP/1.1 200 OK",
    );

    const central = ambiente.controlador.obterCentralEstoque();
    central.contabilizar("POST", "/api/v1/orders", 201);
    const tentativas: [Record<string, string>, number][] = [
      [{}, 403],
      [{ "X-Token-Painel": "token-de-teste" }, 403],
      [
        { Origin: `http://127.0.0.1:${porta}`, "X-Token-Painel": "errado" },
        403,
      ],
      [{ Origin: "http://evil.test", "X-Token-Painel": "token-de-teste" }, 403],
    ];
    for (const [cabecalhos, status] of tentativas) {
      const resposta = await fetch(
        `${ambiente.origemPainel}/acoes/zerar-contadores`,
        { method: "POST", headers: cabecalhos },
      );
      assertEquals(resposta.status, status, JSON.stringify(cabecalhos));
      await resposta.body?.cancel();
      assertEquals(central.obterContadores().reservasAceitas, 1);
    }
    const aceita = await fetch(
      `${ambiente.origemPainel}/acoes/zerar-contadores`,
      {
        method: "POST",
        headers: {
          Origin: `http://127.0.0.1:${porta}`,
          "X-Token-Painel": "token-de-teste",
        },
      },
    );
    assertEquals(aceita.status, 200);
    assertEquals(await aceita.json(), {
      ok: true,
      mensagem: "Contadores zerados.",
    });
    assertEquals(central.obterContadores().reservasAceitas, 0);

    const semCors = await fetch(`${ambiente.origemPainel}/eventos-estoque`, {
      headers: { Origin: "http://evil.test" },
    });
    assertEquals(semCors.headers.get("Access-Control-Allow-Origin"), null);
    assertEquals(
      semCors.headers.get("Content-Security-Policy")?.includes(
        "script-src 'self'",
      ),
      true,
    );
    await semCors.body?.cancel();
  });
});

async function esperarEstado(
  cliente: ClienteSse,
  estado: string,
  descricao: string,
): Promise<void> {
  await cliente.esperar(
    () => ultimoEstoque(cliente).estado === estado,
    descricao,
    5000,
  );
}

Deno.test("H1: parar e iniciar na mesma porta e em outra: a seção mostra parado e volta sozinha, sem vazar temporizadores", async () => {
  await comAmbienteLogados(async (ambiente) => {
    const adm = await logar(ambiente, EMAIL_ADM_PADRAO, SENHA_ADM_PADRAO);
    const produto = Number(
      (await chamar(ambiente, 201, "POST", `${API}/products`, adm.token, {
        nome: "Ciclo",
        descricao: "",
        quantidade: 7,
      })).id,
    );
    await chamar(ambiente, 201, "POST", `${API}/orders`, adm.token, {
      produtoId: produto,
      quantidade: 2,
    });
    const cliente = await conectarEstoque(ambiente.origemPainel);
    await esperarLinha(cliente, produto, [7, 2, 5], "estado inicial");
    const central = ambiente.controlador.obterCentralEstoque();
    central.contabilizar("POST", "/api/v1/orders", 201);

    const portaAnterior = ambiente.controlador.obterEstado().porta;
    assert(portaAnterior !== null);
    assertEquals((await ambiente.controlador.parar()).ok, true);
    await esperarEstado(cliente, "parado", "parado");
    assertEquals(ultimoEstoque(cliente).produtos, []);
    assertEquals(ultimoEstoque(cliente).totais.reservasAtivas, 0);
    assertEquals(central.obterEstatisticas().temporizadoresAtivos, 0);

    assertEquals((await ambiente.controlador.iniciar(portaAnterior)).ok, true);
    await esperarLinha(cliente, produto, [7, 2, 5], "volta na mesma porta");
    assertEquals(ultimosContadores(cliente).reservasAceitas, 0);
    assertEquals(lotes(cliente).at(-1)?.completo, true);

    assertEquals((await ambiente.controlador.parar()).ok, true);
    await esperarEstado(cliente, "parado", "parado de novo");
    await ambiente.iniciar();
    await esperarLinha(cliente, produto, [7, 2, 5], "volta em outra porta");

    const segundo = await conectarEstoque(ambiente.origemPainel);
    assertEquals(
      JSON.stringify(ultimoEstoque(segundo).produtos),
      JSON.stringify(ultimoEstoque(cliente).produtos),
    );
    await segundo.fechar();
    await cliente.fechar();
    await esperarMs(100);
    assertEquals(central.obterEstatisticas().ouvintes, 0);
    assertEquals(central.obterEstatisticas().temporizadoresAtivos, 0);
  });
});

Deno.test("H2: com a API parada desde o início, a seção recebe parado e passa a disponível ao iniciar pelo painel", async () => {
  await comAmbienteLogados(async (ambiente) => {
    const cliente = await conectarEstoque(ambiente.origemPainel);
    assertEquals(ultimoEstoque(cliente).estado, "parado");
    await ambiente.iniciar();
    await esperarEstado(cliente, "disponivel", "disponível");
    assertEquals(ultimoEstoque(cliente).produtos, []);
  }, { iniciarAutomaticamente: false });
});
