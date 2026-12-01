import { createContext } from "react";
import type { OperacoesReservas } from "../api/operacoes-reservas.ts";

export const ContextoOperacoesReservas = createContext<OperacoesReservas | null>(null);
