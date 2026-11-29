import type { ConexaoBanco } from "../../banco/conexao.ts";
import { executarTransacao } from "../../banco/transacao.ts";
import { obterEstoqueDisponivel } from "../produtos/estoque-produtos.ts";
import {
  calcularExpiraEm,
  calcularLimiteAtividade,
  calcularTempoRestanteSegundos,
  formatarInstanteUtc,
  truncarParaSegundo,
} from "./tempo-reservas.ts";
import type {
  DadosAtualizacaoReserva,
  DadosNovaReserva,
  ReservaRegistro,
  ResultadoAtualizacaoReserva,
  ResultadoCancelamentoReserva,
  ResultadoCriacaoReserva,
} from "./tipos-reservas.ts";

const SQL_SELECAO_RESERVA =
  "SELECT reservas.id AS id, reservas.usuario_id AS usuario_id, reservas.quantidade AS quantidade, reservas.criada_em AS criada_em, reservas.expira_em AS expira_em, produtos.id AS produto_id, produtos.nome AS produto_nome, produtos.descricao AS produto_descricao FROM reservas INNER JOIN produtos ON produtos.id = reservas.produto_id";

function ehInteiro(valor: unknown): valor is number {
  return typeof valor === "number" && Number.isInteger(valor);
}

function converterLinhaReserva(
  linha: Record<string, unknown>,
  agoraMs: number,
): ReservaRegistro {
  const {
    id,
    usuario_id,
    quantidade,
    criada_em,
    expira_em,
    produto_id,
    produto_nome,
    produto_descricao,
  } = linha;

  if (
    !ehInteiro(id) ||
    !ehInteiro(usuario_id) ||
    !ehInteiro(quantidade) ||
    !ehInteiro(criada_em) ||
    !ehInteiro(expira_em) ||
    !ehInteiro(produto_id) ||
    typeof produto_nome !== "string" ||
    typeof produto_descricao !== "string"
  ) {
    throw new Error("Registro de reserva inválido no banco de dados.");
  }

  return {
    id,
    usuarioId: usuario_id,
    produto: {
      id: produto_id,
      nome: produto_nome,
      descricao: produto_descricao,
    },
    quantidade,
    criadaEmSegundos: criada_em,
    expiraEmSegundos: expira_em,
    criadaEm: formatarInstanteUtc(criada_em),
    expiraEm: formatarInstanteUtc(expira_em),
    tempoRestanteSegundos: calcularTempoRestanteSegundos(expira_em, agoraMs),
  };
}

function lerReservaAtivaDoUsuario(
  conexao: ConexaoBanco,
  reservaId: number,
  usuarioId: number,
  agoraMs: number,
): ReservaRegistro | undefined {
  const linha = conexao
    .prepare(
      `${SQL_SELECAO_RESERVA} WHERE reservas.id = :reservaId AND reservas.usuario_id = :usuarioId AND reservas.expira_em > :limite;`,
    )
    .get({
      reservaId,
      usuarioId,
      limite: calcularLimiteAtividade(agoraMs),
    });

  return linha === undefined
    ? undefined
    : converterLinhaReserva(linha, agoraMs);
}

function exigirReservaGravada(
  reserva: ReservaRegistro | undefined,
): ReservaRegistro {
  if (reserva === undefined) {
    throw new Error("A reserva gravada não pôde ser lida de volta.");
  }
  return reserva;
}

function removerExpiradasDoProduto(
  conexao: ConexaoBanco,
  produtoId: number,
  agoraMs: number,
): void {
  conexao
    .prepare(
      "DELETE FROM reservas WHERE produto_id = :produtoId AND expira_em <= :limite;",
    )
    .run({ produtoId, limite: calcularLimiteAtividade(agoraMs) });
}

export function criarReserva(
  conexao: ConexaoBanco,
  dados: DadosNovaReserva,
  agoraMs: number,
): ResultadoCriacaoReserva {
  return executarTransacao(conexao, (): ResultadoCriacaoReserva => {
    const disponivel = obterEstoqueDisponivel(
      conexao,
      dados.produtoId,
      agoraMs,
    );
    if (disponivel === undefined) {
      return { tipo: "produto_inexistente" };
    }
    if (disponivel < dados.quantidade) {
      return { tipo: "estoque_insuficiente" };
    }

    removerExpiradasDoProduto(conexao, dados.produtoId, agoraMs);

    const criadaEm = truncarParaSegundo(agoraMs);
    const linha = conexao
      .prepare(
        "INSERT INTO reservas (usuario_id, produto_id, quantidade, criada_em, expira_em) VALUES (:usuarioId, :produtoId, :quantidade, :criadaEm, :expiraEm) RETURNING id;",
      )
      .get({
        usuarioId: dados.usuarioId,
        produtoId: dados.produtoId,
        quantidade: dados.quantidade,
        criadaEm,
        expiraEm: calcularExpiraEm(criadaEm),
      });

    if (linha === undefined || !ehInteiro(linha.id)) {
      throw new Error("Registro de reserva inválido no banco de dados.");
    }

    const reserva = lerReservaAtivaDoUsuario(
      conexao,
      linha.id,
      dados.usuarioId,
      agoraMs,
    );
    return { tipo: "criada", reserva: exigirReservaGravada(reserva) };
  });
}

export function buscarReservaDoUsuario(
  conexao: ConexaoBanco,
  reservaId: number,
  usuarioId: number,
  agoraMs: number,
): ReservaRegistro | undefined {
  return lerReservaAtivaDoUsuario(conexao, reservaId, usuarioId, agoraMs);
}

export function listarReservasAtivasDoUsuario(
  conexao: ConexaoBanco,
  usuarioId: number,
  agoraMs: number,
): ReservaRegistro[] {
  return conexao
    .prepare(
      `${SQL_SELECAO_RESERVA} WHERE reservas.usuario_id = :usuarioId AND reservas.expira_em > :limite ORDER BY reservas.id ASC;`,
    )
    .all({ usuarioId, limite: calcularLimiteAtividade(agoraMs) })
    .map((linha) => converterLinhaReserva(linha, agoraMs));
}

export function atualizarQuantidadeReserva(
  conexao: ConexaoBanco,
  dados: DadosAtualizacaoReserva,
  agoraMs: number,
): ResultadoAtualizacaoReserva {
  return executarTransacao(conexao, (): ResultadoAtualizacaoReserva => {
    const atual = lerReservaAtivaDoUsuario(
      conexao,
      dados.reservaId,
      dados.usuarioId,
      agoraMs,
    );
    if (atual === undefined) {
      return { tipo: "nao_encontrada" };
    }

    const diferenca = dados.quantidade - atual.quantidade;
    if (diferenca === 0) {
      return { tipo: "atualizada", reserva: atual };
    }

    if (diferenca > 0) {
      const disponivel = obterEstoqueDisponivel(
        conexao,
        atual.produto.id,
        agoraMs,
      );
      if (disponivel === undefined || disponivel < diferenca) {
        return { tipo: "estoque_insuficiente" };
      }
    }

    conexao
      .prepare("UPDATE reservas SET quantidade = :quantidade WHERE id = :id;")
      .run({ quantidade: dados.quantidade, id: atual.id });

    const reserva = lerReservaAtivaDoUsuario(
      conexao,
      atual.id,
      dados.usuarioId,
      agoraMs,
    );
    return { tipo: "atualizada", reserva: exigirReservaGravada(reserva) };
  });
}

export function cancelarReserva(
  conexao: ConexaoBanco,
  reservaId: number,
  usuarioId: number,
  agoraMs: number,
): ResultadoCancelamentoReserva {
  const resultado = conexao
    .prepare(
      "DELETE FROM reservas WHERE id = :reservaId AND usuario_id = :usuarioId AND expira_em > :limite;",
    )
    .run({ reservaId, usuarioId, limite: calcularLimiteAtividade(agoraMs) });

  return Number(resultado.changes) > 0
    ? { tipo: "cancelada" }
    : { tipo: "nao_encontrada" };
}

export function removerReservasExpiradas(
  conexao: ConexaoBanco,
  agoraMs: number,
): number {
  const resultado = conexao
    .prepare("DELETE FROM reservas WHERE expira_em <= :limite;")
    .run({ limite: calcularLimiteAtividade(agoraMs) });
  return Number(resultado.changes);
}

export function removerReservasDoUsuario(
  conexao: ConexaoBanco,
  usuarioId: number,
): number {
  const resultado = conexao
    .prepare("DELETE FROM reservas WHERE usuario_id = :usuarioId;")
    .run({ usuarioId });
  return Number(resultado.changes);
}

export function removerReservasDoProduto(
  conexao: ConexaoBanco,
  produtoId: number,
): number {
  const resultado = conexao
    .prepare("DELETE FROM reservas WHERE produto_id = :produtoId;")
    .run({ produtoId });
  return Number(resultado.changes);
}

export { obterEstoqueDisponivel };
