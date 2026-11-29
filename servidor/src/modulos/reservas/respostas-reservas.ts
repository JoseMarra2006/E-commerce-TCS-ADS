import type { ReservaRegistro } from "./tipos-reservas.ts";

export type RespostaReserva = {
  id: number;
  produto: { id: number; nome: string; descricao: string };
  quantidade: number;
  criadaEm: string;
  expiraEm: string;
  tempoRestanteSegundos: number;
};

export function paraRespostaReserva(reserva: ReservaRegistro): RespostaReserva {
  return {
    id: reserva.id,
    produto: {
      id: reserva.produto.id,
      nome: reserva.produto.nome,
      descricao: reserva.produto.descricao,
    },
    quantidade: reserva.quantidade,
    criadaEm: reserva.criadaEm,
    expiraEm: reserva.expiraEm,
    tempoRestanteSegundos: reserva.tempoRestanteSegundos,
  };
}
