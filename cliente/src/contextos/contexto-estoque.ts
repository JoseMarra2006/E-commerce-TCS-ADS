import { createContext } from "react";
import type { AcaoEstoqueAposReserva } from "../paginas/resultado-reserva.ts";

export interface ValorContextoEstoque {
  versao: number;
  sinalizar: (acao: AcaoEstoqueAposReserva) => void;
}

function ignorarSinal(): void {
  return;
}

export const VALOR_PADRAO_ESTOQUE: ValorContextoEstoque = { versao: 0, sinalizar: ignorarSinal };

export const ContextoEstoque = createContext<ValorContextoEstoque>(VALOR_PADRAO_ESTOQUE);
