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
} from "../auxiliares/banco-temporario.ts";
import {
  type Aplicacao,
  type Conta,
  type CorpoReserva,
  enviar,
  INICIO_MS,
  logar,
  type RelogioControlado,
  verificarCorpoReserva,
} from "../auxiliares/ambiente-rotas-reservas.ts";
import { SEGREDO_TESTE } from "../auxiliares/segredo-temporario.ts";

export const CABECALHOS_CORS_ESPERADOS: [string, string][] = [
  ["Access-Control-Allow-Origin", "*"],
  ["Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS"],
  ["Access-Control-Allow-Headers", "Content-Type, Authorization"],
];

export const EMAIL_A = "usuario.a@teste.com";
export const EMAIL_B = "usuario.b@teste.com";
export const SENHA_USUARIOS = "senha123";
export const ID_INEXISTENTE = 999999;

export interface AmbienteConformidade {
  app: Aplicacao;
  conexao: ConexaoBanco;
  relogio: RelogioControlado;
  adm: Conta;
  a: Conta;
  b: Conta;
  p: number;
}

export interface Resultado {
  status: number;
  cabecalhos: Headers;
  texto: string;
  corpo: unknown;
}

export async function pedir(
  ambiente: AmbienteConformidade,
  metodo: string,
  caminho: string,
  conta?: Conta | string,
  corpo?: unknown,
): Promise<Resultado> {
  const token = typeof conta === "string" ? conta : conta?.token;
  const resposta = await enviar(ambiente.app, metodo, `/api/v1${caminho}`, {
    token,
    corpo,
  });
  const texto = await resposta.text();
  return {
    status: resposta.status,
    cabecalhos: resposta.headers,
    texto,
    corpo: texto.length > 0 ? JSON.parse(texto) : null,
  };
}

export function exigirErro(
  resultado: Resultado,
  status: number,
  contexto = "",
): void {
  assertEquals(resultado.status, status, contexto);
  assertEquals(
    resultado.cabecalhos.get("Content-Type"),
    "application/json; charset=utf-8",
    contexto,
  );
  const corpo = resultado.corpo;
  assert(
    typeof corpo === "object" && corpo !== null && !Array.isArray(corpo),
    contexto,
  );
  assertEquals(Object.keys(corpo), ["mensagem"], contexto);
  const mensagem = (corpo as { mensagem: unknown }).mensagem;
  assert(typeof mensagem === "string" && mensagem.length > 0, contexto);
}

export function exigirCors(resultado: Resultado, contexto = ""): void {
  for (const [nome, valor] of CABECALHOS_CORS_ESPERADOS) {
    assertEquals(resultado.cabecalhos.get(nome), valor, `${contexto} ${nome}`);
  }
}

export function lerReserva(resultado: Resultado, status: number): CorpoReserva {
  assertEquals(resultado.status, status);
  return verificarCorpoReserva(resultado.corpo);
}

export function lerLista(resultado: Resultado): CorpoReserva[] {
  assertEquals(resultado.status, 200);
  assert(Array.isArray(resultado.corpo), "a lista deve ser um array");
  return resultado.corpo.map(verificarCorpoReserva);
}

export async function estoqueDe(
  ambiente: AmbienteConformidade,
  produtoId = ambiente.p,
): Promise<number> {
  const resultado = await pedir(
    ambiente,
    "GET",
    `/products/${produtoId}`,
    ambiente.adm,
  );
  assertEquals(resultado.status, 200);
  return (resultado.corpo as { quantidade: number }).quantidade;
}

export async function definirEstoque(
  ambiente: AmbienteConformidade,
  quantidade: number,
  produtoId = ambiente.p,
): Promise<void> {
  const resultado = await pedir(
    ambiente,
    "PATCH",
    `/products/${produtoId}`,
    ambiente.adm,
    {
      quantidade,
    },
  );
  assertEquals(resultado.status, 200);
}

export async function criarReserva(
  ambiente: AmbienteConformidade,
  conta: Conta,
  quantidade: number,
  produtoId = ambiente.p,
): Promise<CorpoReserva> {
  return lerReserva(
    await pedir(ambiente, "POST", "/orders", conta, { produtoId, quantidade }),
    201,
  );
}

export async function cadastrarProduto(
  ambiente: AmbienteConformidade,
  nome: string,
  quantidade: number,
): Promise<number> {
  const resultado = await pedir(ambiente, "POST", "/products", ambiente.adm, {
    nome,
    descricao: "Produto de teste",
    quantidade,
  });
  assertEquals(resultado.status, 201);
  return (resultado.corpo as { id: number }).id;
}

export async function cadastrarELogar(
  ambiente: { app: Aplicacao },
  nome: string,
  email: string,
): Promise<Conta> {
  const cadastro = await enviar(ambiente.app, "POST", "/api/v1/users", {
    corpo: { nome, email, senha: SENHA_USUARIOS },
  });
  assertEquals(cadastro.status, 201);
  await cadastro.body?.cancel();
  return logar(ambiente.app, email, SENHA_USUARIOS);
}

export function avancar(
  ambiente: AmbienteConformidade,
  milissegundos: number,
): void {
  ambiente.relogio.agoraMs += milissegundos;
}

export async function comAmbienteConformidade(
  teste: (ambiente: AmbienteConformidade) => Promise<void>,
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
    const produto = await enviar(app, "POST", "/api/v1/products", {
      token: adm.token,
      corpo: {
        nome: "Produto P",
        descricao: "Produto de teste",
        quantidade: 10,
      },
    });
    assertEquals(produto.status, 201);
    const p = (await produto.json()).id;
    const a = await cadastrarELogar({ app }, "Usuario A", EMAIL_A);
    const b = await cadastrarELogar({ app }, "Usuario B", EMAIL_B);
    await teste({ app, conexao, relogio, adm, a, b, p });
  } finally {
    fecharConexao(conexao);
    removerBancoTemporario(caminho);
  }
}
