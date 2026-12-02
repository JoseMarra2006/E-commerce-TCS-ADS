import "./auxiliares/vigia-arquivos-reais.ts";
import { assert, assertEquals } from "@std/assert";
import { abrirConexao, fecharConexao } from "../src/banco/conexao.ts";
import { executarMigracoes } from "../src/banco/migracoes.ts";
import type { Registro } from "../src/estado.ts";
import { ehMensagemDaThread } from "../src/pool/mensagens.ts";
import {
  EVENTO_ESTOQUE_ALTERADO,
  EVENTO_SESSOES_ALTERADAS,
  GerenciadorPool,
} from "../src/pool/gerenciador-pool.ts";
import { exigeAtualizacaoDeEstoque } from "../src/pool/sinal-estoque.ts";
import { exigeAtualizacaoDeLogados } from "../src/pool/sinal-logados.ts";
import { iniciarRecepcao } from "../src/recepcao.ts";
import {
  EMAIL_ADM_PADRAO,
  garantirAdmPadrao,
  SENHA_ADM_PADRAO,
} from "../src/modulos/usuarios/adm-padrao.ts";
import {
  criarCaminhoBancoTemporario,
  removerBancoTemporario,
} from "./auxiliares/banco-temporario.ts";
import { SEGREDO_TESTE } from "./auxiliares/segredo-temporario.ts";

const API = "/api/v1";
const URL_TRABALHADOR_FALHO = new URL(
  "./auxiliares/trabalhador-sinal-estoque-falho-teste.ts",
  import.meta.url,
).href;

interface Ambiente {
  origem: string;
  registros: Registro[];
  sinais: () => number;
  sinaisLogados: () => number;
}

interface Resposta {
  status: number;
  texto: string;
  cabecalhos: [string, string][];
}

function obterPortaLivre(): number {
  const listener = Deno.listen({ port: 0 });
  const porta = (listener.addr as Deno.NetAddr).port;
  listener.close();
  return porta;
}

async function comServidor(
  teste: (ambiente: Ambiente) => Promise<void>,
  urlTrabalhador?: string,
): Promise<void> {
  const caminhoBanco = criarCaminhoBancoTemporario();
  const conexao = abrirConexao(caminhoBanco);
  try {
    executarMigracoes(conexao);
    await garantirAdmPadrao(conexao, () => {});
  } finally {
    fecharConexao(conexao);
  }
  const pool = new GerenciadorPool({ urlTrabalhador });
  let sinais = 0;
  let sinaisLogados = 0;
  pool.addEventListener(EVENTO_ESTOQUE_ALTERADO, () => sinais++);
  pool.addEventListener(EVENTO_SESSOES_ALTERADAS, () => sinaisLogados++);
  const errosSistema: string[] = [];
  pool.addEventListener("sistema", (evento) => {
    const detalhe = (evento as CustomEvent<
      { nivel: "info" | "erro"; mensagem: string }
    >).detail;
    if (detalhe.nivel === "erro") {
      errosSistema.push(detalhe.mensagem);
    }
  });
  await pool.iniciar(caminhoBanco, SEGREDO_TESTE);
  const porta = obterPortaLivre();
  const registros: Registro[] = [];
  const recepcao = iniciarRecepcao({
    porta,
    gerenciadorPool: pool,
    registrar: (registro) => registros.push(registro),
  });
  try {
    await teste({
      origem: `http://127.0.0.1:${porta}`,
      registros,
      sinais: () => sinais,
      sinaisLogados: () => sinaisLogados,
    });
    assertEquals(
      registros.filter((r) => r.tipo === "requisicao" && r.status === 500),
      [],
    );
    assertEquals(errosSistema, []);
  } finally {
    await recepcao.encerrar();
    await pool.encerrar();
    removerBancoTemporario(caminhoBanco);
  }
}

async function enviar(
  ambiente: Ambiente,
  metodo: string,
  caminho: string,
  token?: string,
  corpo?: unknown,
): Promise<Resposta> {
  const cabecalhos: Record<string, string> = {};
  if (token !== undefined) {
    cabecalhos["Authorization"] = `Bearer ${token}`;
  }
  if (corpo !== undefined) {
    cabecalhos["Content-Type"] = "application/json";
  }
  const resposta = await fetch(`${ambiente.origem}${caminho}`, {
    method: metodo,
    headers: cabecalhos,
    body: corpo === undefined ? undefined : JSON.stringify(corpo),
  });
  const cabecalhosLidos = Array.from(resposta.headers).filter(([nome]) =>
    nome !== "date"
  );
  return {
    status: resposta.status,
    texto: await resposta.text(),
    cabecalhos: cabecalhosLidos,
  };
}

async function medir(
  ambiente: Ambiente,
  esperadoSinais: number,
  statusEsperado: number,
  metodo: string,
  caminho: string,
  token?: string,
  corpo?: unknown,
): Promise<Resposta> {
  const antes = ambiente.sinais();
  const resposta = await enviar(ambiente, metodo, caminho, token, corpo);
  assertEquals(resposta.status, statusEsperado, `${metodo} ${caminho}`);
  assertEquals(
    ambiente.sinais() - antes,
    esperadoSinais,
    `sinal de ${metodo} ${caminho} já recebido quando a resposta chega`,
  );
  return resposta;
}

async function logar(
  ambiente: Ambiente,
  email: string,
  senha: string,
): Promise<{ token: string; id: number }> {
  const resposta = await enviar(
    ambiente,
    "POST",
    `${API}/sessions`,
    undefined,
    {
      email,
      senha,
    },
  );
  assertEquals(resposta.status, 201);
  const corpo = JSON.parse(resposta.texto);
  return { token: corpo.token, id: corpo.usuario.id };
}

async function cadastrarELogar(
  ambiente: Ambiente,
  email: string,
): Promise<{ token: string; id: number }> {
  const cadastro = await enviar(ambiente, "POST", `${API}/users`, undefined, {
    nome: "Cliente",
    email,
    senha: "senha123",
  });
  assertEquals(cadastro.status, 201);
  return logar(ambiente, email, "senha123");
}

function idDe(resposta: Resposta): number {
  return JSON.parse(resposta.texto).id;
}

Deno.test("B1: tabela da função de sinal de estoque, sem interseção com o sinal de logados", () => {
  const positivos: [string, string, number][] = [
    ["POST", "/api/v1/orders", 201],
    ["POST", "/api/v1/orders/?x=1", 201],
    ["PUT", "/api/v1/orders/3", 200],
    ["PATCH", "/api/v1/orders/3/", 200],
    ["DELETE", "/api/v1/orders/3", 204],
    ["POST", "/api/v1/products", 201],
    ["PUT", "/api/v1/products/2", 200],
    ["patch", "/api/v1/products/2", 200],
    ["DELETE", "/api/v1/products/2", 204],
    ["DELETE", "/api/v1/users/9", 204],
  ];
  const negativos: [string, string, number][] = [
    ["GET", "/api/v1/orders", 200],
    ["GET", "/api/v1/orders/3", 200],
    ["GET", "/api/v1/products", 200],
    ["GET", "/api/v1/products/2", 200],
    ["HEAD", "/api/v1/products", 200],
    ["OPTIONS", "/api/v1/orders", 204],
    ["POST", "/api/v1/orders", 400],
    ["POST", "/api/v1/orders", 401],
    ["POST", "/api/v1/orders", 404],
    ["POST", "/api/v1/orders", 409],
    ["PUT", "/api/v1/orders/3", 403],
    ["PATCH", "/api/v1/orders/3", 409],
    ["DELETE", "/api/v1/orders/3", 403],
    ["DELETE", "/api/v1/orders", 405],
    ["POST", "/api/v1/products", 403],
    ["PUT", "/api/v1/products/2", 404],
    ["DELETE", "/api/v1/products/2", 404],
    ["DELETE", "/api/v1/users/9", 403],
    ["PUT", "/api/v1/users/9", 200],
    ["POST", "/api/v1/users", 201],
    ["POST", "/api/v1/sessions", 201],
    ["DELETE", "/api/v1/sessions/abc", 204],
    ["POST", "/api/v1/orders/3", 201],
    ["DELETE", "/api/v1/orders/3/x", 204],
    ["POST", "http://[invalido", 201],
  ];
  for (const [metodo, caminho, status] of positivos) {
    assertEquals(
      exigeAtualizacaoDeEstoque(metodo, caminho, status),
      true,
      `${metodo} ${caminho}`,
    );
  }
  for (const [metodo, caminho, status] of negativos) {
    assertEquals(
      exigeAtualizacaoDeEstoque(metodo, caminho, status),
      false,
      `${metodo} ${caminho} ${status}`,
    );
  }
  assertEquals(exigeAtualizacaoDeLogados("POST", "/api/v1/orders", 201), false);
});

Deno.test('B2: a mensagem do sinal é exatamente { tipo: "estoque_alterado" }, sem payload', () => {
  assertEquals(ehMensagemDaThread({ tipo: "estoque_alterado" }), true);
  for (
    const invalida of [
      { tipo: "estoque_alterado", produtoId: 1 },
      { tipo: "estoque_alterado", usuario: "ana@exemplo.com" },
      { tipo: "Estoque_Alterado" },
      { tipo: "estoque-alterado" },
    ]
  ) {
    assertEquals(ehMensagemDaThread(invalida), false, JSON.stringify(invalida));
  }
});

Deno.test("B3: cada escrita bem-sucedida de estoque envia um sinal antes da resposta; leituras e falhas não enviam", async () => {
  await comServidor(async (ambiente) => {
    const adm = await logar(ambiente, EMAIL_ADM_PADRAO, SENHA_ADM_PADRAO);
    const ana = await cadastrarELogar(ambiente, "ana@exemplo.com");
    const bia = await cadastrarELogar(ambiente, "bia@exemplo.com");
    assertEquals(ambiente.sinais(), 0);

    const produto = idDe(
      await medir(ambiente, 1, 201, "POST", `${API}/products`, adm.token, {
        nome: "Ingresso",
        descricao: "",
        quantidade: 5,
      }),
    );
    await medir(
      ambiente,
      1,
      200,
      "PUT",
      `${API}/products/${produto}`,
      adm.token,
      {
        nome: "Ingresso VIP",
        descricao: "",
        quantidade: 6,
      },
    );
    await medir(
      ambiente,
      1,
      200,
      "PATCH",
      `${API}/products/${produto}`,
      adm.token,
      {
        quantidade: 5,
      },
    );
    const reserva = idDe(
      await medir(ambiente, 1, 201, "POST", `${API}/orders`, ana.token, {
        produtoId: produto,
        quantidade: 2,
      }),
    );
    await medir(
      ambiente,
      1,
      200,
      "PUT",
      `${API}/orders/${reserva}`,
      ana.token,
      {
        quantidade: 3,
      },
    );
    await medir(
      ambiente,
      1,
      200,
      "PATCH",
      `${API}/orders/${reserva}/`,
      ana.token,
      {
        quantidade: 1,
      },
    );

    await medir(ambiente, 0, 200, "GET", `${API}/products`, ana.token);
    await medir(
      ambiente,
      0,
      200,
      "GET",
      `${API}/products/${produto}`,
      ana.token,
    );
    await medir(ambiente, 0, 200, "GET", `${API}/orders`, ana.token);
    await medir(ambiente, 0, 200, "GET", `${API}/orders/${reserva}`, ana.token);
    await medir(ambiente, 0, 204, "OPTIONS", `${API}/orders`);
    await medir(ambiente, 0, 400, "POST", `${API}/orders`, ana.token, {
      produtoId: produto,
    });
    await medir(ambiente, 0, 401, "POST", `${API}/orders`, undefined, {
      produtoId: produto,
      quantidade: 1,
    });
    await medir(ambiente, 0, 404, "POST", `${API}/orders`, ana.token, {
      produtoId: 999,
      quantidade: 1,
    });
    await medir(ambiente, 0, 409, "POST", `${API}/orders`, ana.token, {
      produtoId: produto,
      quantidade: 99,
    });
    await medir(
      ambiente,
      0,
      409,
      "PATCH",
      `${API}/orders/${reserva}`,
      ana.token,
      {
        quantidade: 99,
      },
    );
    await medir(
      ambiente,
      0,
      403,
      "PUT",
      `${API}/orders/${reserva}`,
      bia.token,
      {
        quantidade: 1,
      },
    );
    await medir(
      ambiente,
      0,
      403,
      "DELETE",
      `${API}/orders/${reserva}`,
      bia.token,
    );
    await medir(ambiente, 0, 405, "DELETE", `${API}/orders`, ana.token);
    await medir(ambiente, 0, 403, "POST", `${API}/products`, ana.token, {
      nome: "X",
      descricao: "",
      quantidade: 1,
    });
    await medir(ambiente, 0, 400, "POST", `${API}/products`, adm.token, {
      nome: "X",
    });
    await medir(ambiente, 0, 404, "PATCH", `${API}/products/999`, adm.token, {
      quantidade: 1,
    });
    await medir(
      ambiente,
      0,
      403,
      "DELETE",
      `${API}/users/${bia.id}`,
      ana.token,
    );

    await medir(
      ambiente,
      1,
      204,
      "DELETE",
      `${API}/orders/${reserva}`,
      ana.token,
    );
    await medir(
      ambiente,
      0,
      403,
      "DELETE",
      `${API}/orders/${reserva}`,
      ana.token,
    );

    await medir(ambiente, 1, 201, "POST", `${API}/orders`, bia.token, {
      produtoId: produto,
      quantidade: 1,
    });
    await medir(
      ambiente,
      1,
      204,
      "DELETE",
      `${API}/users/${bia.id}`,
      adm.token,
    );
    await medir(
      ambiente,
      1,
      204,
      "DELETE",
      `${API}/products/${produto}`,
      adm.token,
    );
    await medir(
      ambiente,
      0,
      404,
      "DELETE",
      `${API}/products/${produto}`,
      adm.token,
    );

    await new Promise((resolve) => setTimeout(resolve, 100));
    assertEquals(ambiente.sinais(), 10);
    assertEquals(ambiente.sinaisLogados(), 4);
  });
});

Deno.test("B4: com o envio do sinal de estoque falhando, status, corpo e cabeçalhos das respostas não mudam", async () => {
  const roteiro = async (ambiente: Ambiente): Promise<Resposta[]> => {
    const adm = await logar(ambiente, EMAIL_ADM_PADRAO, SENHA_ADM_PADRAO);
    const ana = await cadastrarELogar(ambiente, "ana@exemplo.com");
    const respostas: Resposta[] = [];
    const registrar = async (promessa: Promise<Resposta>) => {
      const resposta = await promessa;
      respostas.push(resposta);
      return resposta;
    };
    const produto = idDe(
      await registrar(enviar(ambiente, "POST", `${API}/products`, adm.token, {
        nome: "Ingresso",
        descricao: "",
        quantidade: 3,
      })),
    );
    const reserva = await registrar(
      enviar(ambiente, "POST", `${API}/orders`, ana.token, {
        produtoId: produto,
        quantidade: 2,
      }),
    );
    const idReserva = idDe(reserva);
    await registrar(
      enviar(ambiente, "PATCH", `${API}/orders/${idReserva}`, ana.token, {
        quantidade: 3,
      }),
    );
    await registrar(
      enviar(ambiente, "DELETE", `${API}/orders/${idReserva}`, ana.token),
    );
    await registrar(
      enviar(ambiente, "GET", `${API}/products/${produto}`, ana.token),
    );
    await registrar(
      enviar(ambiente, "DELETE", `${API}/products/${produto}`, adm.token),
    );
    return respostas.map((resposta) => ({
      status: resposta.status,
      texto: resposta.texto.replace(
        /"(criadaEm|expiraEm)":"[^"]*"/g,
        '"$1":"-"',
      )
        .replace(/"tempoRestanteSegundos":\d+/g, '"tempoRestanteSegundos":0'),
      cabecalhos: resposta.cabecalhos,
    }));
  };

  let normais: Resposta[] = [];
  await comServidor(async (ambiente) => {
    normais = await roteiro(ambiente);
    assertEquals(ambiente.sinais(), 5);
  });
  let comFalha: Resposta[] = [];
  await comServidor(async (ambiente) => {
    comFalha = await roteiro(ambiente);
    assertEquals(ambiente.sinais(), 0);
    assertEquals(ambiente.sinaisLogados(), 2);
  }, URL_TRABALHADOR_FALHO);
  assert(normais.length === 6);
  assertEquals(comFalha, normais);
});
