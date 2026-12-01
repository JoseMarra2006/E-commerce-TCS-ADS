import { useCallback, useMemo, useState } from "react";
import type { ReactNode } from "react";
import type { AcaoEstoqueAposReserva } from "../paginas/resultado-reserva.ts";
import { ContextoEstoque } from "./contexto-estoque.ts";
import { proximaVersaoEstoque } from "./estoque-produtos.ts";

interface PropriedadesProvedorEstoque {
  children: ReactNode;
}

export function ProvedorEstoque({ children }: PropriedadesProvedorEstoque) {
  const [versao, setVersao] = useState(0);

  const sinalizar = useCallback((acao: AcaoEstoqueAposReserva) => {
    setVersao((atual) => proximaVersaoEstoque(atual, acao));
  }, []);

  const valor = useMemo(() => ({ versao, sinalizar }), [versao, sinalizar]);

  return <ContextoEstoque value={valor}>{children}</ContextoEstoque>;
}
