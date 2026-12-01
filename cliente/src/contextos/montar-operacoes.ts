import type { ClienteHttp } from "../api/cliente-http.ts";
import { criarOperacoesReservas } from "../api/operacoes-reservas.ts";
import type { OperacoesReservas } from "../api/operacoes-reservas.ts";
import { criarOperacoes } from "../api/operacoes.ts";
import type { Operacoes } from "../api/operacoes.ts";
import type { AvisoSessao } from "./contexto-sessao.ts";
import {
  AVISO_SESSAO_ENCERRADA,
  envolverOperacoesComTratamento401,
  envolverOperacoesReservasComTratamento401,
} from "./tratamento-401.ts";

export interface OperacoesDaAplicacao {
  operacoes: Operacoes;
  operacoesReservas: OperacoesReservas;
}

export function montarOperacoesDaAplicacao(
  cliente: ClienteHttp,
  encerrarSessaoLocal: (aviso: AvisoSessao) => void,
): OperacoesDaAplicacao {
  const aoNaoAutorizado = () => encerrarSessaoLocal(AVISO_SESSAO_ENCERRADA);
  return {
    operacoes: envolverOperacoesComTratamento401(criarOperacoes(cliente), aoNaoAutorizado),
    operacoesReservas: envolverOperacoesReservasComTratamento401(
      criarOperacoesReservas(cliente),
      aoNaoAutorizado,
    ),
  };
}
