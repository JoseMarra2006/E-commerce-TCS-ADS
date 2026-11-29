import { assertEquals } from "@std/assert";
import { fecharConexao } from "../../src/banco/conexao.ts";
import type { ConexaoBanco } from "../../src/banco/conexao.ts";
import { abrirConexaoSomenteLeitura } from "../../src/logados/consulta-usuarios-logados.ts";
import {
  EMAIL_ADM_PADRAO,
  SENHA_ADM_PADRAO,
} from "../../src/modulos/usuarios/adm-padrao.ts";
import {
  iniciarServidorDeTeste,
  requisitar,
  type ServidorDeTeste,
} from "./servidor-teste.ts";

export interface ContaCorrida {
  id: number;
  token: string;
}

export interface AmbienteCorrida {
  servidor: ServidorDeTeste;
  adm: ContaCorrida;
  clientes: ContaCorrida[];
}

export interface RespostaLidaCorrida {
  status: number;
  corpo: unknown;
}

let sequenciaEmail = 0;

export async function enviarCorrida(
  servidor: ServidorDeTeste,
  metodo: string,
  caminho: string,
  token?: string,
  corpo?: unknown,
): Promise<RespostaLidaCorrida> {
  const resposta = await requisitar(servidor, metodo, caminho, {
    token,
    corpo,
  });
  const texto = await resposta.text();
  return {
    status: resposta.status,
    corpo: texto.length === 0 ? null : JSON.parse(texto),
  };
}

export async function logarCorrida(
  servidor: ServidorDeTeste,
  email: string,
  senha: string,
): Promise<ContaCorrida> {
  const resposta = await enviarCorrida(
    servidor,
    "POST",
    "/api/v1/sessions",
    undefined,
    {
      email,
      senha,
    },
  );
  assertEquals(resposta.status, 201);
  const corpo = resposta.corpo as { token: string; usuario: { id: number } };
  return { id: corpo.usuario.id, token: corpo.token };
}

export async function criarClienteCorrida(
  servidor: ServidorDeTeste,
): Promise<ContaCorrida> {
  sequenciaEmail++;
  const email = `c${sequenciaEmail}@exemplo.com`;
  const cadastro = await enviarCorrida(
    servidor,
    "POST",
    "/api/v1/users",
    undefined,
    {
      nome: `Cliente ${sequenciaEmail}`,
      email,
      senha: "senha123",
    },
  );
  assertEquals(cadastro.status, 201);
  return logarCorrida(servidor, email, "senha123");
}

export async function comAmbienteCorrida(
  quantidadeClientes: number,
  teste: (ambiente: AmbienteCorrida) => Promise<void>,
): Promise<void> {
  const servidor = await iniciarServidorDeTeste();
  try {
    const adm = await logarCorrida(
      servidor,
      EMAIL_ADM_PADRAO,
      SENHA_ADM_PADRAO,
    );
    const clientes = await Promise.all(
      Array.from(
        { length: quantidadeClientes },
        () => criarClienteCorrida(servidor),
      ),
    );
    await teste({ servidor, adm, clientes });
  } finally {
    await servidor.encerrar();
  }
}

export async function criarProdutoCorrida(
  ambiente: AmbienteCorrida,
  quantidade: number,
): Promise<number> {
  const resposta = await enviarCorrida(
    ambiente.servidor,
    "POST",
    "/api/v1/products",
    ambiente.adm.token,
    { nome: "Último ingresso", descricao: "Disputa", quantidade },
  );
  assertEquals(resposta.status, 201);
  return (resposta.corpo as { id: number }).id;
}

export async function disponivelCorrida(
  ambiente: AmbienteCorrida,
  produtoId: number,
): Promise<number> {
  const resposta = await enviarCorrida(
    ambiente.servidor,
    "GET",
    `/api/v1/products/${produtoId}`,
    ambiente.adm.token,
  );
  assertEquals(resposta.status, 200);
  return (resposta.corpo as { quantidade: number }).quantidade;
}

export function contarStatus(
  respostas: RespostaLidaCorrida[],
): Record<number, number> {
  const contagem: Record<number, number> = {};
  for (const resposta of respostas) {
    contagem[resposta.status] = (contagem[resposta.status] ?? 0) + 1;
  }
  return contagem;
}

export function comLeituraDireta<T>(
  ambiente: AmbienteCorrida,
  ler: (conexao: ConexaoBanco) => T,
): T {
  const conexao = abrirConexaoSomenteLeitura(ambiente.servidor.caminhoBanco);
  try {
    return ler(conexao);
  } finally {
    fecharConexao(conexao);
  }
}

export interface EstoqueGravado {
  id: number;
  total: number;
  reservadoAtivo: number;
}

export function lerEstoquesGravados(
  ambiente: AmbienteCorrida,
): EstoqueGravado[] {
  const limite = Math.floor(Date.now() / 1000);
  return comLeituraDireta(ambiente, (conexao) =>
    (conexao
      .prepare(
        "SELECT produtos.id AS id, produtos.quantidade AS total, (SELECT COALESCE(SUM(reservas.quantidade), 0) FROM reservas WHERE reservas.produto_id = produtos.id AND reservas.expira_em > ?) AS reservadoAtivo FROM produtos ORDER BY produtos.id;",
      )
      .all(limite) as unknown as EstoqueGravado[]).map((linha) => ({
        ...linha,
      })));
}
