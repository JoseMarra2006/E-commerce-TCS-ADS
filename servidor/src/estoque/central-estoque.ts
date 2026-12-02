import {
  agendarNoSistema,
  type AgendarTarefa,
  type CancelarTarefa,
} from "../modulos/reservas/limpeza-reservas.ts";
import { type Relogio, relogioDoSistema } from "../utilitarios/relogio.ts";
import {
  type LeituraEstoque,
  LIMITE_EXIBICAO_ESTOQUE,
  type LinhaEstoque,
  type TotaisEstoque,
} from "./consulta-estoque.ts";
import {
  classificarRespostaReserva,
  type ContadoresReservas,
  criarContadoresZerados,
} from "./contadores-reservas.ts";
import {
  compararInstantaneos,
  LIMITE_MOVIMENTACOES,
  type Movimentacao,
  RegistroMovimentacoes,
} from "./movimentacoes-estoque.ts";

export type EstadoEstoque = "parado" | "disponivel" | "indisponivel";

export interface InstantaneoEstoque {
  sequencia: number;
  estado: EstadoEstoque;
  atualizadoEm: string | null;
  totais: TotaisEstoque;
  produtos: LinhaEstoque[];
  limiteExibicao: number;
}

export interface LoteMovimentacoes {
  itens: Movimentacao[];
  completo: boolean;
  agrupadas: boolean;
}

export type EventoEstoqueAoVivo =
  | { tipo: "estoque"; instantaneo: InstantaneoEstoque }
  | { tipo: "movimentacoes"; lote: LoteMovimentacoes }
  | { tipo: "concorrencia"; contadores: ContadoresReservas };

export type OuvinteEstoque = (evento: EventoEstoqueAoVivo) => void;

export type LeitorEstoque = (agoraMs: number) => LeituraEstoque;

export interface OpcoesCentralEstoque {
  relogio?: Relogio;
  cronometro?: () => number;
  agendar?: AgendarTarefa;
  atrasoDebounceMs?: number;
  esperaMaximaMs?: number;
  intervaloMinimoMs?: number;
  intervaloExpiracaoMs?: number;
  intervaloContadoresMs?: number;
  limiteExibicao?: number;
  limiteMovimentacoes?: number;
}

export interface EstatisticasCentralEstoque {
  leituras: number;
  sinaisIgnorados: number;
  ouvintes: number;
  temporizadoresAtivos: number;
}

export const ATRASO_DEBOUNCE_ESTOQUE_MS = 100;
export const ESPERA_MAXIMA_ESTOQUE_MS = 250;
export const INTERVALO_MINIMO_ESTOQUE_MS = 100;
export const INTERVALO_EXPIRACAO_ESTOQUE_MS = 1000;
export const INTERVALO_CONTADORES_MS = 250;

export function criarTotaisZerados(): TotaisEstoque {
  return {
    produtos: 0,
    estoqueTotal: 0,
    unidadesReservadas: 0,
    disponivel: 0,
    reservasAtivas: 0,
  };
}

function copiarInstantaneo(
  instantaneo: InstantaneoEstoque,
): InstantaneoEstoque {
  return {
    ...instantaneo,
    totais: { ...instantaneo.totais },
    produtos: instantaneo.produtos.map((linha) => ({ ...linha })),
  };
}

function assinar(
  estado: EstadoEstoque,
  totais: TotaisEstoque,
  produtos: LinhaEstoque[],
): string {
  return JSON.stringify({ estado, totais, produtos });
}

export class CentralEstoqueAoVivo {
  private readonly relogio: Relogio;
  private readonly cronometro: () => number;
  private readonly agendar: AgendarTarefa;
  private readonly atrasoDebounceMs: number;
  private readonly esperaMaximaMs: number;
  private readonly intervaloMinimoMs: number;
  private readonly intervaloExpiracaoMs: number;
  private readonly intervaloContadoresMs: number;
  private readonly limiteExibicao: number;
  private readonly ouvintes = new Set<OuvinteEstoque>();
  private readonly movimentacoes: RegistroMovimentacoes;
  private leitor: LeitorEstoque | null = null;
  private instantaneo: InstantaneoEstoque;
  private assinatura: string;
  private linhasBase: LinhaEstoque[] | null = null;
  private contadores = criarContadoresZerados();
  private cancelarDebounce: CancelarTarefa | null = null;
  private cancelarLeituraAdiada: CancelarTarefa | null = null;
  private cancelarExpiracao: CancelarTarefa | null = null;
  private cancelarContadores: CancelarTarefa | null = null;
  private primeiroSinalPendenteEm: number | null = null;
  private sinaisPendentes = 0;
  private ultimaLeituraEm = Number.NEGATIVE_INFINITY;
  private ultimoEnvioContadoresEm = Number.NEGATIVE_INFINITY;
  private totalLeituras = 0;
  private totalSinaisIgnorados = 0;

  constructor(opcoes: OpcoesCentralEstoque = {}) {
    this.relogio = opcoes.relogio ?? relogioDoSistema;
    this.cronometro = opcoes.cronometro ?? (() => performance.now());
    this.agendar = opcoes.agendar ?? agendarNoSistema;
    this.atrasoDebounceMs = opcoes.atrasoDebounceMs ??
      ATRASO_DEBOUNCE_ESTOQUE_MS;
    this.esperaMaximaMs = opcoes.esperaMaximaMs ?? ESPERA_MAXIMA_ESTOQUE_MS;
    this.intervaloMinimoMs = opcoes.intervaloMinimoMs ??
      INTERVALO_MINIMO_ESTOQUE_MS;
    this.intervaloExpiracaoMs = opcoes.intervaloExpiracaoMs ??
      INTERVALO_EXPIRACAO_ESTOQUE_MS;
    this.intervaloContadoresMs = opcoes.intervaloContadoresMs ??
      INTERVALO_CONTADORES_MS;
    this.limiteExibicao = opcoes.limiteExibicao ?? LIMITE_EXIBICAO_ESTOQUE;
    this.movimentacoes = new RegistroMovimentacoes(
      opcoes.limiteMovimentacoes ?? LIMITE_MOVIMENTACOES,
    );
    this.instantaneo = this.criarInstantaneoParado(0);
    this.assinatura = assinar("parado", this.instantaneo.totais, []);
  }

  inscrever(ouvinte: OuvinteEstoque): () => void {
    if (this.ouvintes.size === 0 && this.leitor !== null) {
      this.ler();
    }
    this.ouvintes.add(ouvinte);
    this.agendarExpiracao();

    let cancelada = false;
    return () => {
      if (cancelada) {
        return;
      }
      cancelada = true;
      this.ouvintes.delete(ouvinte);
      if (this.ouvintes.size === 0) {
        this.cancelarTemporizadores();
        this.sinaisPendentes = 0;
      }
    };
  }

  obterInstantaneo(): InstantaneoEstoque {
    return copiarInstantaneo(this.instantaneo);
  }

  obterMovimentacoes(): Movimentacao[] {
    return this.movimentacoes.listar();
  }

  obterContadores(): ContadoresReservas {
    return { ...this.contadores };
  }

  obterEstatisticas(): EstatisticasCentralEstoque {
    return {
      leituras: this.totalLeituras,
      sinaisIgnorados: this.totalSinaisIgnorados,
      ouvintes: this.ouvintes.size,
      temporizadoresAtivos: [
        this.cancelarDebounce,
        this.cancelarLeituraAdiada,
        this.cancelarExpiracao,
        this.cancelarContadores,
      ].filter((cancelar) => cancelar !== null).length,
    };
  }

  ativar(leitor: LeitorEstoque): void {
    this.cancelarTemporizadores();
    this.leitor = leitor;
    this.linhasBase = null;
    this.sinaisPendentes = 0;
    this.ultimaLeituraEm = Number.NEGATIVE_INFINITY;
    this.movimentacoes.limpar();
    this.contadores = criarContadoresZerados();
    this.notificar({
      tipo: "movimentacoes",
      lote: { itens: [], completo: true, agrupadas: false },
    });
    this.emitirContadores();
    if (this.ouvintes.size > 0) {
      this.ler();
      this.agendarExpiracao();
    }
  }

  desativar(): void {
    const tinhaContadoresPendentes = this.cancelarContadores !== null;
    this.cancelarTemporizadores();
    this.leitor = null;
    this.linhasBase = null;
    this.sinaisPendentes = 0;
    if (tinhaContadoresPendentes) {
      this.emitirContadores();
    }
    this.aplicar(this.criarInstantaneoParado(this.instantaneo.sequencia));
  }

  sinalizar(): void {
    if (this.leitor === null || this.ouvintes.size === 0) {
      this.totalSinaisIgnorados++;
      return;
    }

    const agora = this.cronometro();
    this.sinaisPendentes++;
    if (this.primeiroSinalPendenteEm === null) {
      this.primeiroSinalPendenteEm = agora;
    }

    this.cancelar(this.cancelarDebounce);
    const restante = this.primeiroSinalPendenteEm + this.esperaMaximaMs -
      agora;
    const atraso = Math.max(0, Math.min(this.atrasoDebounceMs, restante));
    this.cancelarDebounce = this.agendar(() => {
      this.cancelarDebounce = null;
      this.primeiroSinalPendenteEm = null;
      this.lerQuandoPossivel();
    }, atraso);
  }

  contabilizar(metodo: string, endereco: string, status: number): void {
    const chave = classificarRespostaReserva(metodo, endereco, status);
    if (chave === null) {
      return;
    }
    this.contadores[chave]++;
    if (this.ouvintes.size === 0 || this.cancelarContadores !== null) {
      return;
    }

    const espera = this.ultimoEnvioContadoresEm + this.intervaloContadoresMs -
      this.cronometro();
    if (espera <= 0) {
      this.emitirContadores();
      return;
    }
    this.cancelarContadores = this.agendar(() => {
      this.cancelarContadores = null;
      this.emitirContadores();
    }, espera);
  }

  zerarContadores(): void {
    this.cancelar(this.cancelarContadores);
    this.cancelarContadores = null;
    this.contadores = criarContadoresZerados();
    this.emitirContadores();
  }

  private emitirContadores(): void {
    this.ultimoEnvioContadoresEm = this.cronometro();
    this.notificar({
      tipo: "concorrencia",
      contadores: this.obterContadores(),
    });
  }

  private lerQuandoPossivel(): void {
    if (this.leitor === null || this.ouvintes.size === 0) {
      return;
    }
    if (this.cancelarLeituraAdiada !== null) {
      return;
    }

    const espera = this.ultimaLeituraEm + this.intervaloMinimoMs -
      this.cronometro();
    if (espera <= 0) {
      this.ler();
      this.agendarExpiracao();
      return;
    }

    this.cancelarLeituraAdiada = this.agendar(() => {
      this.cancelarLeituraAdiada = null;
      this.lerQuandoPossivel();
    }, espera);
  }

  private ler(): void {
    const leitor = this.leitor;
    if (leitor === null) {
      return;
    }

    this.ultimaLeituraEm = this.cronometro();
    this.totalLeituras++;
    const agrupadas = this.sinaisPendentes > 1;
    this.sinaisPendentes = 0;
    const agoraMs = this.relogio();

    let leitura: LeituraEstoque | null;
    try {
      leitura = leitor(agoraMs);
    } catch {
      leitura = null;
    }

    const base = {
      sequencia: this.instantaneo.sequencia,
      atualizadoEm: new Date(agoraMs).toISOString(),
      limiteExibicao: this.limiteExibicao,
    };
    const novo: InstantaneoEstoque = leitura === null
      ? {
        ...base,
        estado: "indisponivel",
        totais: criarTotaisZerados(),
        produtos: [],
      }
      : {
        ...base,
        estado: "disponivel",
        totais: leitura.totais,
        produtos: leitura.produtos,
      };
    this.aplicar(novo, agrupadas);
  }

  private aplicar(novo: InstantaneoEstoque, agrupadas = false): void {
    const assinatura = assinar(novo.estado, novo.totais, novo.produtos);
    if (assinatura === this.assinatura) {
      return;
    }

    const anteriores = this.linhasBase;
    this.assinatura = assinatura;
    this.instantaneo = {
      ...novo,
      sequencia: this.instantaneo.sequencia + 1,
    };
    this.linhasBase = novo.estado === "disponivel" ? novo.produtos : null;

    this.notificar({
      tipo: "estoque",
      instantaneo: copiarInstantaneo(this.instantaneo),
    });

    if (anteriores === null || novo.estado !== "disponivel") {
      return;
    }
    const mudancas = compararInstantaneos(anteriores, novo.produtos);
    if (mudancas.length === 0) {
      return;
    }
    const itens = this.movimentacoes.adicionar(
      mudancas,
      novo.atualizadoEm ?? new Date(this.relogio()).toISOString(),
      agrupadas,
    );
    this.notificar({
      tipo: "movimentacoes",
      lote: { itens, completo: false, agrupadas },
    });
  }

  private agendarExpiracao(): void {
    if (
      this.cancelarExpiracao !== null || this.leitor === null ||
      this.ouvintes.size === 0 || this.instantaneo.totais.reservasAtivas === 0
    ) {
      return;
    }
    this.cancelarExpiracao = this.agendar(() => {
      this.cancelarExpiracao = null;
      this.lerQuandoPossivel();
      this.agendarExpiracao();
    }, this.intervaloExpiracaoMs);
  }

  private criarInstantaneoParado(sequencia: number): InstantaneoEstoque {
    return {
      sequencia,
      estado: "parado",
      atualizadoEm: null,
      totais: criarTotaisZerados(),
      produtos: [],
      limiteExibicao: this.limiteExibicao,
    };
  }

  private notificar(evento: EventoEstoqueAoVivo): void {
    for (const ouvinte of [...this.ouvintes]) {
      try {
        ouvinte(evento);
      } catch {
        continue;
      }
    }
  }

  private cancelar(cancelar: CancelarTarefa | null): void {
    if (cancelar === null) {
      return;
    }
    try {
      cancelar();
    } catch {
      return;
    }
  }

  private cancelarTemporizadores(): void {
    this.cancelar(this.cancelarDebounce);
    this.cancelar(this.cancelarLeituraAdiada);
    this.cancelar(this.cancelarExpiracao);
    this.cancelar(this.cancelarContadores);
    this.cancelarDebounce = null;
    this.cancelarLeituraAdiada = null;
    this.cancelarExpiracao = null;
    this.cancelarContadores = null;
    this.primeiroSinalPendenteEm = null;
  }
}
