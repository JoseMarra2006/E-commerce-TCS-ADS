import { assert, assertEquals } from "@std/assert";
import { criarAplicacao } from "../../src/aplicacao.ts";
import { abrirConexao, fecharConexao } from "../../src/banco/conexao.ts";
import type { ConexaoBanco } from "../../src/banco/conexao.ts";
import { executarMigracoes } from "../../src/banco/migracoes.ts";
import {
  EMAIL_ADM_PADRAO,
  garantirAdmPadrao,
  SENHA_ADM_PADRAO,
} from "../../src/modulos/usuarios/adm-padrao.ts";
import {
  criarCaminhoBancoTemporario,
  removerBancoTemporario,
} from "./banco-temporario.ts";
import {
  type CorpoProduto,
  verificarCors,
  verificarRespostaProduto,
  verificarRespostaSessao,
} from "./conformidade.ts";
import { INSTANTE_BASE_MS } from "./ambiente-reservas.ts";
import { SEGREDO_TESTE } from "./segredo-temporario.ts";

export type Aplicacao = ReturnType<typeof criarAplicacao>;

export const API = "/api/v1";
export const RESERVAS = `${API}/orders`;
export const PRODUTOS = `${API}/products`;
export const INICIO_MS = INSTANTE_BASE_MS + 400;
export const MSG_SEM_PERMISSAO = "Sem permissão para acessar esta reserva.";
export const MSG_TOKEN_AUSENTE =
  "Token de acesso ausente. Faça login para continuar.";
export const MSG_TOKEN_INVALIDO =
  "Token de acesso inválido ou sessão encerrada. Faça login novamente.";
export const MSG_ID_RESERVA =
  "O id da reserva na URL deve ser um número inteiro positivo.";
export const MSG_PRODUTO_NAO_ENCONTRADO = "Produto não encontrado.";
export const MSG_ESTOQUE = "Estoque insuficiente.";
export const MSG_METODO = "Método não permitido nesta rota.";
export const IDS_INVALIDOS = ["abc", "0", "-1", "1.5", "12345678901234567890"];

const TIPO_JSON = "application/json; charset=utf-8";
const PADRAO_INSTANTE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

export interface RelogioControlado {
  agoraMs: number;
  chamadas: number;
}

export interface Conta {
  id: number;
  token: string;
  sessaoId: string;
}

export interface CorpoReserva {
  id: number;
  produto: { id: number; nome: string; descricao: string };
  quantidade: number;
  criadaEm: string;
  expiraEm: string;
  tempoRestanteSegundos: number;
}

export interface AmbienteRotasReservas {
  app: Aplicacao;
  conexao: ConexaoBanco;
  relogio: RelogioControlado;
  adm: Conta;
  ana: Conta;
  bia: Conta;
  produto: CorpoProduto;
}

export interface OpcoesEnvio {
  token?: string;
  corpo?: unknown;
}

export async function enviar(
  app: Aplicacao,
  metodo: string,
  caminho: string,
  opcoes: OpcoesEnvio = {},
): Promise<Response> {
  const cabecalhos: Record<string, string> = {};
  if (opcoes.token !== undefined) {
    cabecalhos["Authorization"] = `Bearer ${opcoes.token}`;
  }
  let corpo: string | undefined;
  if (opcoes.corpo !== undefined) {
    cabecalhos["Content-Type"] = "application/json";
    corpo = typeof opcoes.corpo === "string"
      ? opcoes.corpo
      : JSON.stringify(opcoes.corpo);
  }
  const resposta = await app.request(caminho, {
    method: metodo,
    headers: cabecalhos,
    body: corpo,
  });
  verificarCors(resposta);
  return resposta;
}

function ehObjeto(valor: unknown): valor is Record<string, unknown> {
  return typeof valor === "object" && valor !== null && !Array.isArray(valor);
}

function ehInteiro(valor: unknown): valor is number {
  return typeof valor === "number" && Number.isInteger(valor);
}

export function verificarCorpoReserva(corpo: unknown): CorpoReserva {
  assert(ehObjeto(corpo), "a reserva deve ser um objeto");
  assertEquals(Object.keys(corpo), [
    "id",
    "produto",
    "quantidade",
    "criadaEm",
    "expiraEm",
    "tempoRestanteSegundos",
  ]);
  const {
    id,
    produto,
    quantidade,
    criadaEm,
    expiraEm,
    tempoRestanteSegundos,
  } = corpo;
  assert(ehInteiro(id) && id > 0, "id deve ser inteiro positivo");
  assert(ehObjeto(produto), "produto deve ser um objeto");
  assertEquals(Object.keys(produto), ["id", "nome", "descricao"]);
  assert(ehInteiro(produto.id) && produto.id > 0, "produto.id inválido");
  assert(typeof produto.nome === "string", "produto.nome deve ser texto");
  assert(typeof produto.descricao === "string", "produto.descricao inválida");
  assert(
    ehInteiro(quantidade) && quantidade >= 1 && quantidade <= 1000000,
    "quantidade deve ser inteiro de 1 a 1.000.000",
  );
  assert(
    typeof criadaEm === "string" && PADRAO_INSTANTE.test(criadaEm),
    "criadaEm fora do formato",
  );
  assert(
    typeof expiraEm === "string" && PADRAO_INSTANTE.test(expiraEm),
    "expiraEm fora do formato",
  );
  assertEquals(Date.parse(expiraEm) - Date.parse(criadaEm), 180_000);
  assert(
    ehInteiro(tempoRestanteSegundos) && tempoRestanteSegundos >= 1 &&
      tempoRestanteSegundos <= 180,
    "tempoRestanteSegundos deve ser de 1 a 180",
  );
  return {
    id,
    produto: {
      id: produto.id,
      nome: produto.nome,
      descricao: produto.descricao,
    },
    quantidade,
    criadaEm,
    expiraEm,
    tempoRestanteSegundos,
  };
}

export async function verificarRespostaReserva(
  resposta: Response,
  status: number,
): Promise<CorpoReserva> {
  assertEquals(resposta.status, status);
  assertEquals(resposta.headers.get("Content-Type"), TIPO_JSON);
  return verificarCorpoReserva(JSON.parse(await resposta.text()));
}

export async function verificarRespostaListaReservas(
  resposta: Response,
): Promise<CorpoReserva[]> {
  assertEquals(resposta.status, 200);
  assertEquals(resposta.headers.get("Content-Type"), TIPO_JSON);
  const corpo: unknown = JSON.parse(await resposta.text());
  assert(Array.isArray(corpo), "a lista deve ser um array");
  const reservas = corpo.map(verificarCorpoReserva);
  for (let indice = 1; indice < reservas.length; indice++) {
    assert(reservas[indice - 1].id < reservas[indice].id, "ids crescentes");
  }
  return reservas;
}

export async function logar(
  app: Aplicacao,
  email: string,
  senha: string,
): Promise<Conta> {
  const lida = await verificarRespostaSessao(
    await enviar(app, "POST", `${API}/sessions`, { corpo: { email, senha } }),
  );
  return {
    id: lida.corpo.usuario.id,
    token: lida.corpo.token,
    sessaoId: lida.corpo.id,
  };
}

async function cadastrarELogar(
  app: Aplicacao,
  nome: string,
  email: string,
): Promise<Conta> {
  const cadastro = await enviar(app, "POST", `${API}/users`, {
    corpo: { nome, email, senha: "senha123" },
  });
  assertEquals(cadastro.status, 201);
  await cadastro.body?.cancel();
  return logar(app, email, "senha123");
}

export async function criarProdutoPeloAdm(
  ambiente: { app: Aplicacao; adm: Conta },
  quantidade: number,
  nome = "Camarote Sexta",
): Promise<CorpoProduto> {
  return (await verificarRespostaProduto(
    await enviar(ambiente.app, "POST", PRODUTOS, {
      token: ambiente.adm.token,
      corpo: { nome, descricao: "Camarote com 4 lugares", quantidade },
    }),
    201,
  )).corpo;
}

export async function lerDisponivel(
  ambiente: { app: Aplicacao; ana: Conta },
  produtoId: number,
): Promise<number> {
  return (await verificarRespostaProduto(
    await enviar(ambiente.app, "GET", `${PRODUTOS}/${produtoId}`, {
      token: ambiente.ana.token,
    }),
    200,
  )).corpo.quantidade;
}

export async function reservar(
  ambiente: { app: Aplicacao },
  conta: Conta,
  produtoId: number,
  quantidade: number,
): Promise<CorpoReserva> {
  return verificarRespostaReserva(
    await enviar(ambiente.app, "POST", RESERVAS, {
      token: conta.token,
      corpo: { produtoId, quantidade },
    }),
    201,
  );
}

export async function comAmbienteRotasReservas(
  teste: (ambiente: AmbienteRotasReservas) => Promise<void>,
): Promise<void> {
  const caminho = criarCaminhoBancoTemporario();
  const conexao = abrirConexao(caminho);
  try {
    executarMigracoes(conexao);
    await garantirAdmPadrao(conexao, () => {});
    const relogio: RelogioControlado = { agoraMs: INICIO_MS, chamadas: 0 };
    const app = criarAplicacao({
      conexao,
      segredoJwt: SEGREDO_TESTE,
      relogio: () => {
        relogio.chamadas++;
        return relogio.agoraMs;
      },
    });
    const adm = await logar(app, EMAIL_ADM_PADRAO, SENHA_ADM_PADRAO);
    const ana = await cadastrarELogar(app, "Ana Souza", "ana@exemplo.com");
    const bia = await cadastrarELogar(app, "Bia Lima", "bia@exemplo.com");
    const produto = await criarProdutoPeloAdm({ app, adm }, 10);
    await teste({ app, conexao, relogio, adm, ana, bia, produto });
  } finally {
    fecharConexao(conexao);
    removerBancoTemporario(caminho);
  }
}
