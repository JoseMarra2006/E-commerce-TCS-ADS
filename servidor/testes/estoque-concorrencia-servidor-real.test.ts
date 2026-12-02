import "./auxiliares/vigia-arquivos-reais.ts";
import { assert, assertEquals } from "@std/assert";
import { fecharConexao } from "../src/banco/conexao.ts";
import {
  consultarEstoque,
  type LinhaEstoque,
} from "../src/estoque/consulta-estoque.ts";
import { abrirConexaoSomenteLeitura } from "../src/logados/consulta-usuarios-logados.ts";
import {
  EMAIL_ADM_PADRAO,
  SENHA_ADM_PADRAO,
} from "../src/modulos/usuarios/adm-padrao.ts";
import {
  type AmbienteLogados,
  comAmbienteLogados,
} from "./auxiliares/ambiente-logados.ts";
import {
  conectarEstoque,
  esperarMs,
  ultimoEstoque,
  ultimosContadores,
} from "./auxiliares/ambiente-estoque.ts";
import type { ClienteSse } from "./auxiliares/cliente-sse-teste.ts";

const API = "/api/v1";

interface Conta {
  token: string;
}

interface RespostaMedida {
  status: number;
  corpo: Record<string, unknown>;
  duracaoMs: number;
}

async function enviar(
  ambiente: AmbienteLogados,
  metodo: string,
  caminho: string,
  token?: string,
  corpo?: unknown,
): Promise<RespostaMedida> {
  const inicio = performance.now();
  const resposta = await ambiente.api(metodo, caminho, { token, corpo });
  const texto = await resposta.text();
  return {
    status: resposta.status,
    corpo: texto.length === 0 ? {} : JSON.parse(texto),
    duracaoMs: performance.now() - inicio,
  };
}

async function logar(
  ambiente: AmbienteLogados,
  email: string,
  senha: string,
): Promise<Conta> {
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
  return { token: String(resposta.corpo.token) };
}

async function criarClientes(
  ambiente: AmbienteLogados,
  quantidade: number,
  prefixo: string,
): Promise<Conta[]> {
  return await Promise.all(
    Array.from({ length: quantidade }, async (_, indice) => {
      const email = `${prefixo}${indice}@exemplo.com`;
      const cadastro = await enviar(
        ambiente,
        "POST",
        `${API}/users`,
        undefined,
        {
          nome: `Cliente ${indice}`,
          email,
          senha: "senha123",
        },
      );
      assertEquals(cadastro.status, 201);
      return logar(ambiente, email, "senha123");
    }),
  );
}

async function criarProduto(
  ambiente: AmbienteLogados,
  adm: Conta,
  nome: string,
  quantidade: number,
): Promise<number> {
  const resposta = await enviar(
    ambiente,
    "POST",
    `${API}/products`,
    adm.token,
    {
      nome,
      descricao: "",
      quantidade,
    },
  );
  assertEquals(resposta.status, 201);
  return Number(resposta.corpo.id);
}

function lerBancoAgora(caminhoBanco: string): LinhaEstoque[] {
  const conexao = abrirConexaoSomenteLeitura(caminhoBanco);
  try {
    return consultarEstoque(conexao, Date.now()).produtos;
  } finally {
    fecharConexao(conexao);
  }
}

async function esperarConvergencia(
  ambiente: AmbienteLogados,
  clientes: ClienteSse[],
): Promise<LinhaEstoque[]> {
  const banco = lerBancoAgora(ambiente.caminhoBanco);
  for (const cliente of clientes) {
    await cliente.esperar(
      () =>
        JSON.stringify(ultimoEstoque(cliente).produtos) ===
          JSON.stringify(banco),
      "último evento igual ao banco",
      5000,
    );
  }
  await esperarMs(400);
  const depois = lerBancoAgora(ambiente.caminhoBanco);
  assertEquals(depois, banco, "servidor ocioso");
  for (const cliente of clientes) {
    assertEquals(ultimoEstoque(cliente).produtos, banco);
  }
  return banco;
}

async function conferirApi(
  ambiente: AmbienteLogados,
  token: string,
  banco: LinhaEstoque[],
): Promise<void> {
  const lista = await enviar(ambiente, "GET", `${API}/products`, token);
  assertEquals(lista.status, 200);
  const produtos = lista.corpo as unknown as {
    id: number;
    quantidade: number;
  }[];
  assertEquals(
    produtos.map((produto) => [produto.id, produto.quantidade]),
    banco.map((linha) => [linha.id, linha.disponivel]),
  );
}

function contar(respostas: RespostaMedida[]): Record<number, number> {
  const contagem: Record<number, number> = {};
  for (const resposta of respostas) {
    contagem[resposta.status] = (contagem[resposta.status] ?? 0) + 1;
  }
  return contagem;
}

function percentil(valores: number[], fracao: number): number {
  const ordenados = [...valores].sort((a, b) => a - b);
  return ordenados[
    Math.min(ordenados.length - 1, Math.floor(fracao * ordenados.length))
  ];
}

function semErrosDeSistema(ambiente: AmbienteLogados): void {
  assertEquals(
    ambiente.registros.filter((registro) =>
      (registro.tipo === "requisicao" && registro.status >= 500) ||
      (registro.tipo === "sistema" && registro.nivel === "erro")
    ),
    [],
  );
}

Deno.test("E1: 200 POST simultâneos pelo último item: 1 × 201, 199 × 409, e o painel bate com o banco e com a API", async () => {
  await comAmbienteLogados(async (ambiente) => {
    const adm = await logar(ambiente, EMAIL_ADM_PADRAO, SENHA_ADM_PADRAO);
    const clientes = await criarClientes(ambiente, 10, "e1-");
    const produto = await criarProduto(ambiente, adm, "Último ingresso", 1);
    const sse = await conectarEstoque(ambiente.origemPainel);

    const respostas = await Promise.all(
      Array.from(
        { length: 200 },
        (_, indice) =>
          enviar(
            ambiente,
            "POST",
            `${API}/orders`,
            clientes[indice % 10].token,
            {
              produtoId: produto,
              quantidade: 1,
            },
          ),
      ),
    );
    assertEquals(contar(respostas), { 201: 1, 409: 199 });

    const banco = await esperarConvergencia(ambiente, [sse]);
    assertEquals(
      banco.map((linha) => [linha.total, linha.reservado, linha.disponivel]),
      [[1, 1, 0]],
    );
    await conferirApi(ambiente, adm.token, banco);
    await sse.esperar(
      () => ultimosContadores(sse).reservasRecusadasEstoque === 199,
      "contadores",
      3000,
    );
    const contadores = ultimosContadores(sse);
    assertEquals(contadores.reservasAceitas, 1);
    assertEquals(contadores.reservasRecusadasEstoque, 199);
    assertEquals(contadores.respostas5xx, 0);
    assertEquals(ultimoEstoque(sse).totais.reservasAtivas, 1);
    semErrosDeSistema(ambiente);
  });
});

Deno.test("E2: 300 reservas, atualizações e cancelamentos intercalados: painel, banco, API e contadores coincidem", async () => {
  await comAmbienteLogados(async (ambiente) => {
    const adm = await logar(ambiente, EMAIL_ADM_PADRAO, SENHA_ADM_PADRAO);
    const clientes = await criarClientes(ambiente, 10, "e2-");
    const produtos = [
      await criarProduto(ambiente, adm, "Pista", 100000),
      await criarProduto(ambiente, adm, "Camarote", 100000),
      await criarProduto(ambiente, adm, "Disputado", 40),
    ];
    const sse = await conectarEstoque(ambiente.origemPainel);

    const preparacao = await Promise.all(
      Array.from(
        { length: 100 },
        (_, indice) =>
          enviar(
            ambiente,
            "POST",
            `${API}/orders`,
            clientes[indice % 10].token,
            {
              produtoId: produtos[indice % 2],
              quantidade: 1 + (indice % 3),
            },
          ),
      ),
    );
    assertEquals(contar(preparacao), { 201: 100 });
    const reservas = preparacao.map((resposta, indice) => ({
      id: Number(resposta.corpo.id),
      dono: clientes[indice % 10],
    }));

    const operacoes: Promise<RespostaMedida>[] = [];
    for (let indice = 0; indice < 300; indice++) {
      const tipo = indice % 3;
      const reserva = reservas[Math.floor(indice / 3)];
      if (tipo === 0) {
        operacoes.push(
          enviar(
            ambiente,
            "POST",
            `${API}/orders`,
            clientes[indice % 10].token,
            {
              produtoId: produtos[indice % 6 === 0 ? 2 : indice % 2],
              quantidade: 1 + (indice % 4),
            },
          ),
        );
      } else if (tipo === 1) {
        operacoes.push(
          enviar(
            ambiente,
            "PATCH",
            `${API}/orders/${reserva.id}`,
            reserva.dono.token,
            {
              quantidade: 1 + (indice % 5),
            },
          ),
        );
      } else {
        operacoes.push(
          enviar(
            ambiente,
            "DELETE",
            `${API}/orders/${reserva.id}`,
            reserva.dono.token,
          ),
        );
      }
    }
    const respostas = await Promise.all(operacoes);
    const contagem = contar(respostas);
    assertEquals(contagem[500] ?? 0, 0);
    const postsAceitos = respostas.filter((r, i) =>
      i % 3 === 0 && r.status === 201
    ).length;
    const postsRecusados =
      respostas.filter((r, i) => i % 3 === 0 && r.status === 409).length;
    const patchesAceitos =
      respostas.filter((r, i) => i % 3 === 1 && r.status === 200).length;
    const patchesRecusados =
      respostas.filter((r, i) => i % 3 === 1 && r.status === 409).length;
    const cancelamentos =
      respostas.filter((r, i) => i % 3 === 2 && r.status === 204).length;
    const recusas403 = respostas.filter((r) => r.status === 403).length;
    assertEquals(postsAceitos + postsRecusados, 100);
    assertEquals(patchesAceitos + patchesRecusados + recusas403, 100);
    assertEquals(
      cancelamentos +
        respostas.filter((r, i) => i % 3 === 2 && r.status === 403).length,
      100,
    );

    const banco = await esperarConvergencia(ambiente, [sse]);
    for (const linha of banco) {
      assertEquals(linha.disponivel, linha.total - linha.reservado);
      assert(linha.disponivel >= 0);
    }
    await conferirApi(ambiente, adm.token, banco);

    await sse.esperar(
      () =>
        ultimosContadores(sse).cancelamentos === cancelamentos &&
        ultimosContadores(sse).reservasAceitas === 100 + postsAceitos,
      "contadores finais",
      3000,
    );
    assertEquals(ultimosContadores(sse), {
      reservasAceitas: 100 + postsAceitos,
      reservasRecusadasEstoque: postsRecusados,
      atualizacoesAceitas: patchesAceitos,
      atualizacoesRecusadasEstoque: patchesRecusados,
      cancelamentos,
      recusasPropriedade: recusas403,
      outros4xx: 0,
      respostas5xx: 0,
    });
    semErrosDeSistema(ambiente);
  });
});

async function rodadaDeReservas(
  ambiente: AmbienteLogados,
  clientes: Conta[],
  produto: number,
): Promise<RespostaMedida[]> {
  return await Promise.all(
    Array.from(
      { length: 500 },
      (_, indice) =>
        enviar(
          ambiente,
          "POST",
          `${API}/orders`,
          clientes[indice % clientes.length].token,
          {
            produtoId: produto,
            quantidade: 1,
          },
        ),
    ),
  );
}

Deno.test("J: 500 reservas simultâneas com 0 e com 3 clientes SSE: sem 500, sem tempo esgotado e sem degradação grosseira", async () => {
  await comAmbienteLogados(async (ambiente) => {
    const adm = await logar(ambiente, EMAIL_ADM_PADRAO, SENHA_ADM_PADRAO);
    const clientes = await criarClientes(ambiente, 10, "j-");
    const produto = await criarProduto(ambiente, adm, "Abundante", 1000000);

    const semPainel = await rodadaDeReservas(ambiente, clientes, produto);
    assertEquals(contar(semPainel), { 201: 500 });

    const sse = await Promise.all([
      conectarEstoque(ambiente.origemPainel),
      conectarEstoque(ambiente.origemPainel),
      conectarEstoque(ambiente.origemPainel),
    ]);
    const comPainel = await rodadaDeReservas(ambiente, clientes, produto);
    assertEquals(contar(comPainel), { 201: 500 });

    const banco = await esperarConvergencia(ambiente, sse);
    assertEquals(banco[0].reservado, 1000);
    for (const cliente of sse) {
      const estoque = cliente.eventos.filter((e) => e.evento === "estoque");
      assert(estoque.length <= 60, `eventos de estoque: ${estoque.length}`);
    }
    const p95Sem = percentil(semPainel.map((r) => r.duracaoMs), 0.95);
    const p95Com = percentil(comPainel.map((r) => r.duracaoMs), 0.95);
    assert(
      p95Com <= p95Sem * 3 + 500,
      `p95 sem painel ${p95Sem.toFixed(0)} ms, com 3 clientes ${
        p95Com.toFixed(0)
      } ms`,
    );
    semErrosDeSistema(ambiente);
  });
});
