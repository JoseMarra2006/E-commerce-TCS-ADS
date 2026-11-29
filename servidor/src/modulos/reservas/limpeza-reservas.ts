import type { ConexaoBanco } from "../../banco/conexao.ts";
import { type Relogio, relogioDoSistema } from "../../utilitarios/relogio.ts";
import { removerReservasExpiradas } from "./repositorio-reservas.ts";

export const INTERVALO_LIMPEZA_RESERVAS_MS = 60_000;

export const MENSAGEM_FALHA_LIMPEZA =
  "Não foi possível limpar as reservas expiradas. Nova tentativa no próximo ciclo.";

export type RegistradorLimpeza = (
  nivel: "info" | "erro",
  mensagem: string,
) => void;

export type ExecutorLimpeza = (agoraMs: number) => Promise<number | null>;

export type CancelarTarefa = () => void;

export type AgendarTarefa = (
  tarefa: () => void,
  atrasoMs: number,
) => CancelarTarefa;

export interface OpcoesAgendadorLimpeza {
  limpar: ExecutorLimpeza;
  relogio?: Relogio;
  intervaloMs?: number;
  agendar?: AgendarTarefa;
  registrar?: RegistradorLimpeza;
}

export const agendarNoSistema: AgendarTarefa = (tarefa, atrasoMs) => {
  const identificador = setTimeout(tarefa, atrasoMs);
  return () => clearTimeout(identificador);
};

export function executarLimpezaReservas(
  conexao: ConexaoBanco,
  agoraMs: number,
): number | null {
  try {
    return removerReservasExpiradas(conexao, agoraMs);
  } catch {
    return null;
  }
}

export function descreverRemocao(removidas: number): string {
  return removidas === 1
    ? "Limpeza de reservas expiradas: 1 reserva removida."
    : `Limpeza de reservas expiradas: ${removidas} reservas removidas.`;
}

export class AgendadorLimpezaReservas {
  private readonly limpar: ExecutorLimpeza;
  private readonly relogio: Relogio;
  private readonly intervaloMs: number;
  private readonly agendar: AgendarTarefa;
  private readonly registrar: RegistradorLimpeza;
  private cancelarProximo: CancelarTarefa | null = null;
  private cicloAtual: Promise<void> = Promise.resolve();
  private estado: "novo" | "ativo" | "parado" = "novo";

  constructor(opcoes: OpcoesAgendadorLimpeza) {
    this.limpar = opcoes.limpar;
    this.relogio = opcoes.relogio ?? relogioDoSistema;
    this.intervaloMs = opcoes.intervaloMs ?? INTERVALO_LIMPEZA_RESERVAS_MS;
    this.agendar = opcoes.agendar ?? agendarNoSistema;
    this.registrar = opcoes.registrar ?? (() => {});
  }

  iniciar(): void {
    if (this.estado !== "novo") {
      return;
    }
    this.estado = "ativo";
    this.dispararCiclo();
  }

  parar(): void {
    this.estado = "parado";
    const cancelar = this.cancelarProximo;
    this.cancelarProximo = null;
    if (cancelar !== null) {
      try {
        cancelar();
      } catch {
        return;
      }
    }
  }

  estaAtivo(): boolean {
    return this.estado === "ativo";
  }

  temCicloAgendado(): boolean {
    return this.cancelarProximo !== null;
  }

  aguardarCiclo(): Promise<void> {
    return this.cicloAtual;
  }

  private dispararCiclo(): void {
    this.cancelarProximo = null;
    this.cicloAtual = this.executarCiclo();
  }

  private async executarCiclo(): Promise<void> {
    let removidas: number | null;
    try {
      removidas = await this.limpar(this.relogio());
    } catch {
      removidas = null;
    }

    if (this.estado !== "ativo") {
      return;
    }

    this.registrarResultado(removidas);

    try {
      this.cancelarProximo = this.agendar(
        () => this.dispararCiclo(),
        this.intervaloMs,
      );
    } catch {
      this.cancelarProximo = null;
    }
  }

  private registrarResultado(removidas: number | null): void {
    try {
      if (removidas === null) {
        this.registrar("erro", MENSAGEM_FALHA_LIMPEZA);
      } else if (removidas > 0) {
        this.registrar("info", descreverRemocao(removidas));
      }
    } catch {
      return;
    }
  }
}
