import { useContext } from "react";
import { ContextoEstoque } from "./contexto-estoque.ts";
import type { ValorContextoEstoque } from "./contexto-estoque.ts";

export function useEstoque(): ValorContextoEstoque {
  return useContext(ContextoEstoque);
}
