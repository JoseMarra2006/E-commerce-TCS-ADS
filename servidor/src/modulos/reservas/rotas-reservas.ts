import type { Context, Hono } from "@hono/hono";
import { createMiddleware } from "@hono/hono/factory";
import type {
  AmbienteAplicacao,
  AmbienteAutenticado,
} from "../../aplicacao.ts";
import {
  exigirAutenticacao,
  MENSAGEM_TOKEN_INVALIDO,
} from "../../intermediarios/autenticacao.ts";
import { registrarMetodosNaoPermitidos } from "../../intermediarios/metodo-nao-permitido.ts";
import {
  CAMINHO_RESERVA,
  CAMINHO_RESERVAS,
  montarCaminhoReserva,
} from "../../utilitarios/caminhos-api.ts";
import { criarRespostaErro } from "../../utilitarios/respostas-erro.ts";
import {
  criarRespostaJson,
  criarRespostaSemConteudo,
} from "../../utilitarios/respostas-sucesso.ts";
import { paraRespostaReserva } from "./respostas-reservas.ts";
import {
  alterarQuantidadeReserva,
  cadastrarReserva,
  cancelarReservaDoUsuario,
  listarReservasDoUsuario,
  obterReservaDoUsuario,
} from "./servico-reservas.ts";
import {
  validarCorpoAtualizacaoReserva,
  validarCorpoCriacaoReserva,
  validarIdReserva,
} from "./validacao-reservas.ts";

export const MENSAGEM_SEM_PERMISSAO_RESERVA =
  "Sem permissão para acessar esta reserva.";
export const MENSAGEM_PRODUTO_NAO_ENCONTRADO = "Produto não encontrado.";
export const MENSAGEM_ESTOQUE_INSUFICIENTE = "Estoque insuficiente.";

type AmbienteReserva = {
  Variables: AmbienteAutenticado["Variables"] & {
    idReserva: number;
    agoraMs: number;
  };
};

const prepararRequisicaoReserva = createMiddleware<AmbienteReserva>(
  async (c, next) => {
    c.set("agoraMs", c.get("relogio")());
    await next();
  },
);

const exigirIdReservaValido = createMiddleware<AmbienteReserva>(
  async (c, next) => {
    const validacao = validarIdReserva(c.req.param("id") ?? "");
    if (!validacao.ok) {
      return criarRespostaErro(400, validacao.mensagem);
    }
    c.set("idReserva", validacao.dados);
    await next();
  },
);

function semPermissao(): Response {
  return criarRespostaErro(403, MENSAGEM_SEM_PERMISSAO_RESERVA);
}

function listar(c: Context<AmbienteReserva>): Response {
  const reservas = listarReservasDoUsuario(
    c.get("conexao"),
    c.get("usuarioAutenticado").id,
    c.get("agoraMs"),
  );
  return criarRespostaJson(200, reservas.map(paraRespostaReserva));
}

async function criar(c: Context<AmbienteReserva>): Promise<Response> {
  const validacao = validarCorpoCriacaoReserva(await c.req.text());
  if (!validacao.ok) {
    return criarRespostaErro(400, validacao.mensagem);
  }

  const resultado = cadastrarReserva(
    c.get("conexao"),
    { usuarioId: c.get("usuarioAutenticado").id, ...validacao.dados },
    c.get("agoraMs"),
  );

  if (resultado.tipo === "produto_inexistente") {
    return criarRespostaErro(404, MENSAGEM_PRODUTO_NAO_ENCONTRADO);
  }
  if (resultado.tipo === "estoque_insuficiente") {
    return criarRespostaErro(409, MENSAGEM_ESTOQUE_INSUFICIENTE);
  }
  if (resultado.tipo === "usuario_removido") {
    return criarRespostaErro(401, MENSAGEM_TOKEN_INVALIDO);
  }

  return criarRespostaJson(201, paraRespostaReserva(resultado.reserva), {
    Location: montarCaminhoReserva(resultado.reserva.id),
  });
}

function ler(c: Context<AmbienteReserva>): Response {
  const reserva = obterReservaDoUsuario(
    c.get("conexao"),
    c.get("idReserva"),
    c.get("usuarioAutenticado").id,
    c.get("agoraMs"),
  );
  if (reserva === undefined) {
    return semPermissao();
  }
  return criarRespostaJson(200, paraRespostaReserva(reserva));
}

async function atualizar(c: Context<AmbienteReserva>): Promise<Response> {
  const conexao = c.get("conexao");
  const reservaId = c.get("idReserva");
  const usuarioId = c.get("usuarioAutenticado").id;
  const agoraMs = c.get("agoraMs");

  if (
    obterReservaDoUsuario(conexao, reservaId, usuarioId, agoraMs) === undefined
  ) {
    return semPermissao();
  }

  const validacao = validarCorpoAtualizacaoReserva(await c.req.text());
  if (!validacao.ok) {
    return criarRespostaErro(400, validacao.mensagem);
  }

  const resultado = alterarQuantidadeReserva(
    conexao,
    { reservaId, usuarioId, quantidade: validacao.dados.quantidade },
    agoraMs,
  );

  if (resultado.tipo === "nao_encontrada") {
    return semPermissao();
  }
  if (resultado.tipo === "estoque_insuficiente") {
    return criarRespostaErro(409, MENSAGEM_ESTOQUE_INSUFICIENTE);
  }

  return criarRespostaJson(200, paraRespostaReserva(resultado.reserva));
}

function cancelar(c: Context<AmbienteReserva>): Response {
  const resultado = cancelarReservaDoUsuario(
    c.get("conexao"),
    c.get("idReserva"),
    c.get("usuarioAutenticado").id,
    c.get("agoraMs"),
  );
  if (resultado.tipo === "nao_encontrada") {
    return semPermissao();
  }
  return criarRespostaSemConteudo();
}

export function registrarRotasReservas(app: Hono<AmbienteAplicacao>): void {
  app.get(
    CAMINHO_RESERVAS,
    exigirAutenticacao,
    prepararRequisicaoReserva,
    listar,
  );
  app.post(
    CAMINHO_RESERVAS,
    exigirAutenticacao,
    prepararRequisicaoReserva,
    criar,
  );
  registrarMetodosNaoPermitidos(app, CAMINHO_RESERVAS, ["GET", "POST"]);

  const cadeiaPorId = [
    exigirAutenticacao,
    exigirIdReservaValido,
    prepararRequisicaoReserva,
  ] as const;

  app.get(CAMINHO_RESERVA, ...cadeiaPorId, ler);
  app.put(CAMINHO_RESERVA, ...cadeiaPorId, atualizar);
  app.patch(CAMINHO_RESERVA, ...cadeiaPorId, atualizar);
  app.delete(CAMINHO_RESERVA, ...cadeiaPorId, cancelar);
  registrarMetodosNaoPermitidos(app, CAMINHO_RESERVA, [
    "GET",
    "PUT",
    "PATCH",
    "DELETE",
  ]);
}
