import "./auxiliares/vigia-arquivos-reais.ts";
import { assertEquals } from "@std/assert";
import {
  EMAIL_ADM_PADRAO,
  SENHA_ADM_PADRAO,
} from "../src/modulos/usuarios/adm-padrao.ts";
import {
  verificarRespostaErro,
  verificarRespostaProduto,
  verificarRespostaSessao,
  verificarRespostaVazia,
} from "./auxiliares/conformidade.ts";
import {
  iniciarServidorDeTeste,
  requisitar,
  type ServidorDeTeste,
} from "./auxiliares/servidor-teste.ts";
import {
  MSG_SEM_PERMISSAO,
  verificarRespostaReserva,
} from "./auxiliares/ambiente-rotas-reservas.ts";

async function logar(
  servidor: ServidorDeTeste,
  email: string,
  senha: string,
): Promise<string> {
  return (await verificarRespostaSessao(
    await requisitar(servidor, "POST", "/api/v1/sessions", {
      corpo: { email, senha },
    }),
  )).corpo.token;
}

async function cadastrarELogar(
  servidor: ServidorDeTeste,
  nome: string,
  email: string,
): Promise<string> {
  const cadastro = await requisitar(servidor, "POST", "/api/v1/users", {
    corpo: { nome, email, senha: "senha123" },
  });
  assertEquals(cadastro.status, 201);
  await cadastro.body?.cancel();
  return logar(servidor, email, "senha123");
}

async function disponivel(
  servidor: ServidorDeTeste,
  token: string,
  id: number,
): Promise<number> {
  return (await verificarRespostaProduto(
    await requisitar(servidor, "GET", `/api/v1/products/${id}`, { token }),
    200,
  )).corpo.quantidade;
}

Deno.test("fumaça com o servidor real: reservar, consultar, atualizar e cancelar pelo pool de threads", async () => {
  const servidor = await iniciarServidorDeTeste();
  try {
    const adm = await logar(servidor, EMAIL_ADM_PADRAO, SENHA_ADM_PADRAO);
    const produto = (await verificarRespostaProduto(
      await requisitar(servidor, "POST", "/api/v1/products", {
        token: adm,
        corpo: {
          nome: "Camarote Sexta",
          descricao: "Camarote",
          quantidade: 10,
        },
      }),
      201,
    )).corpo;
    const usuarioA = await cadastrarELogar(
      servidor,
      "Ana Souza",
      "ana@exemplo.com",
    );
    const usuarioB = await cadastrarELogar(
      servidor,
      "Bia Lima",
      "bia@exemplo.com",
    );

    const respostaCriacao = await requisitar(
      servidor,
      "POST",
      "/api/v1/orders",
      {
        token: usuarioA,
        corpo: { produtoId: produto.id, quantidade: 2 },
      },
    );
    const location = respostaCriacao.headers.get("Location");
    const criada = await verificarRespostaReserva(respostaCriacao, 201);
    assertEquals(location, `/api/v1/orders/${criada.id}`);
    assertEquals(await disponivel(servidor, usuarioA, produto.id), 8);

    await verificarRespostaReserva(
      await requisitar(servidor, "GET", `/api/v1/orders/${criada.id}`, {
        token: usuarioA,
      }),
      200,
    );
    await verificarRespostaErro(
      await requisitar(servidor, "GET", `/api/v1/orders/${criada.id}`, {
        token: usuarioB,
      }),
      403,
      MSG_SEM_PERMISSAO,
    );

    const atualizada = await verificarRespostaReserva(
      await requisitar(servidor, "PUT", `/api/v1/orders/${criada.id}`, {
        token: usuarioA,
        corpo: { quantidade: 3 },
      }),
      200,
    );
    assertEquals(atualizada.quantidade, 3);
    assertEquals(atualizada.expiraEm, criada.expiraEm);
    assertEquals(await disponivel(servidor, usuarioA, produto.id), 7);

    await verificarRespostaVazia(
      await requisitar(servidor, "DELETE", `/api/v1/orders/${criada.id}`, {
        token: usuarioA,
      }),
    );
    assertEquals(await disponivel(servidor, usuarioA, produto.id), 10);
    await verificarRespostaErro(
      await requisitar(servidor, "GET", `/api/v1/orders/${criada.id}`, {
        token: usuarioA,
      }),
      403,
      MSG_SEM_PERMISSAO,
    );

    const opcoes = await requisitar(servidor, "OPTIONS", "/api/v1/orders/1");
    assertEquals(opcoes.status, 204);
    await opcoes.body?.cancel();

    const registros = servidor.registros
      .map((registro) => JSON.stringify(registro))
      .filter((texto) => texto.includes("/api/v1/orders"));
    assertEquals(registros.length >= 7, true);
  } finally {
    await servidor.encerrar();
  }
});
