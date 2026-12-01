import { useMemo } from "react";
import type { ReactNode } from "react";
import { criarClienteHttp } from "../api/cliente-http.ts";
import { ContextoOperacoes } from "./contexto-operacoes.ts";
import { ContextoOperacoesReservas } from "./contexto-operacoes-reservas.ts";
import { montarOperacoesDaAplicacao } from "./montar-operacoes.ts";
import { useConexao } from "./use-conexao.ts";
import { useRegistros } from "./use-registros.ts";
import { useSessao } from "./use-sessao.ts";

interface PropriedadesProvedorOperacoes {
  children: ReactNode;
}

export function ProvedorOperacoes({ children }: PropriedadesProvedorOperacoes) {
  const { obterConexaoAtual } = useConexao();
  const { encerrarSessaoLocal } = useSessao();
  const { adicionarRegistro } = useRegistros();

  const { operacoes, operacoesReservas } = useMemo(() => {
    const cliente = criarClienteHttp({
      obterConexao: obterConexaoAtual,
      aoRegistrar: adicionarRegistro,
    });
    return montarOperacoesDaAplicacao(cliente, encerrarSessaoLocal);
  }, [obterConexaoAtual, adicionarRegistro, encerrarSessaoLocal]);

  return (
    <ContextoOperacoes value={operacoes}>
      <ContextoOperacoesReservas value={operacoesReservas}>{children}</ContextoOperacoesReservas>
    </ContextoOperacoes>
  );
}
