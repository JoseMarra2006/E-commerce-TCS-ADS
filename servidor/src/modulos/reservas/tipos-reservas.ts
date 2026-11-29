export const QUANTIDADE_MINIMA_RESERVA = 1;

export const QUANTIDADE_MAXIMA_RESERVA = 1000000;

export interface ProdutoDaReservaRegistro {
  id: number;
  nome: string;
  descricao: string;
}

export interface ReservaRegistro {
  id: number;
  usuarioId: number;
  produto: ProdutoDaReservaRegistro;
  quantidade: number;
  criadaEmSegundos: number;
  expiraEmSegundos: number;
  criadaEm: string;
  expiraEm: string;
  tempoRestanteSegundos: number;
}

export interface DadosNovaReserva {
  usuarioId: number;
  produtoId: number;
  quantidade: number;
}

export interface DadosAtualizacaoReserva {
  reservaId: number;
  usuarioId: number;
  quantidade: number;
}

export type ResultadoCriacaoReserva =
  | { tipo: "criada"; reserva: ReservaRegistro }
  | { tipo: "produto_inexistente" }
  | { tipo: "estoque_insuficiente" };

export type ResultadoAtualizacaoReserva =
  | { tipo: "atualizada"; reserva: ReservaRegistro }
  | { tipo: "nao_encontrada" }
  | { tipo: "estoque_insuficiente" };

export type ResultadoCancelamentoReserva =
  | { tipo: "cancelada" }
  | { tipo: "nao_encontrada" };
