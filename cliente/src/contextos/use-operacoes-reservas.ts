import { useContext } from "react";
import type { OperacoesReservas } from "../api/operacoes-reservas.ts";
import { ContextoOperacoesReservas } from "./contexto-operacoes-reservas.ts";

export function useOperacoesReservas(): OperacoesReservas {
  const valor = useContext(ContextoOperacoesReservas);
  if (valor === null) {
    throw new Error("useOperacoesReservas deve ser usado dentro de ProvedorOperacoes.");
  }
  return valor;
}
