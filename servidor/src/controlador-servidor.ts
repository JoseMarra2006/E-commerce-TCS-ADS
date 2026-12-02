import {
  EVENTO_ESTOQUE_ALTERADO,
  EVENTO_SESSOES_ALTERADAS,
  GerenciadorPool,
} from "./pool/gerenciador-pool.ts";
import { CentralEstoqueAoVivo } from "./estoque/central-estoque.ts";
import {
  LeitorEstoqueSomenteLeitura,
  type OpcoesLeitorEstoque,
} from "./estoque/leitor-estoque.ts";
import {
  criarInstantaneoIndisponivel,
  type InstantaneoLogados,
  MonitorUsuariosLogados,
  type OpcoesMonitorUsuariosLogados,
} from "./logados/monitor-usuarios-logados.ts";
import { iniciarRecepcao, type Recepcao } from "./recepcao.ts";
import { obterEnderecosAcesso } from "./utilitarios/rede.ts";
import type { EstadoServidor, Registro, StatusServidor } from "./estado.ts";
import {
  abrirConexao,
  fecharConexao,
  garantirPastaDoBanco,
  obterCaminhoBanco,
} from "./banco/conexao.ts";
import { executarMigracoes } from "./banco/migracoes.ts";
import { garantirAdmPadrao } from "./modulos/usuarios/adm-padrao.ts";
import {
  AgendadorLimpezaReservas,
  type OpcoesAgendadorLimpeza,
} from "./modulos/reservas/limpeza-reservas.ts";
import {
  carregarOuGerarSegredoJwt,
  obterCaminhoSegredoJwt,
} from "./utilitarios/segredo-jwt.ts";
import type { ResultadoSegredoJwt } from "./utilitarios/segredo-jwt.ts";

const LIMITE_REGISTROS = 500;

export const EVENTO_LOGADOS = "logados";

export interface ResultadoOperacao {
  ok: boolean;
  mensagem: string;
}

export interface OpcoesControladorServidor {
  caminhoBanco?: string;
  caminhoSegredoJwt?: string;
  criarMonitorLogados?: (
    opcoes: OpcoesMonitorUsuariosLogados,
  ) => MonitorUsuariosLogados;
  criarAgendadorLimpeza?: (
    opcoes: OpcoesAgendadorLimpeza,
  ) => AgendadorLimpezaReservas;
  centralEstoque?: CentralEstoqueAoVivo;
  criarLeitorEstoque?: (
    opcoes: OpcoesLeitorEstoque,
  ) => LeitorEstoqueSomenteLeitura;
}

export class ControladorServidor extends EventTarget {
  private status: StatusServidor = "parada";
  private porta: number | null = null;
  private mensagemErro: string | null = null;
  private enderecos: string[] = [];
  private pool: GerenciadorPool | null = null;
  private recepcao: Recepcao | null = null;
  private monitorLogados: MonitorUsuariosLogados | null = null;
  private ouvinteSessoesAlteradas: (() => void) | null = null;
  private agendadorLimpeza: AgendadorLimpezaReservas | null = null;
  private leitorEstoque: LeitorEstoqueSomenteLeitura | null = null;
  private ouvinteEstoqueAlterado: (() => void) | null = null;
  private readonly centralEstoque: CentralEstoqueAoVivo;
  private readonly criarLeitorEstoque: (
    opcoes: OpcoesLeitorEstoque,
  ) => LeitorEstoqueSomenteLeitura;
  private readonly criarAgendadorLimpeza: (
    opcoes: OpcoesAgendadorLimpeza,
  ) => AgendadorLimpezaReservas;
  private readonly criarMonitorLogados: (
    opcoes: OpcoesMonitorUsuariosLogados,
  ) => MonitorUsuariosLogados;
  private readonly registros: Registro[] = [];
  private readonly caminhoBanco: string;
  private readonly caminhoSegredoJwt: string;

  constructor(opcoes: OpcoesControladorServidor = {}) {
    super();
    this.caminhoBanco = opcoes.caminhoBanco ?? obterCaminhoBanco();
    this.caminhoSegredoJwt = opcoes.caminhoSegredoJwt ??
      obterCaminhoSegredoJwt();
    this.criarMonitorLogados = opcoes.criarMonitorLogados ??
      ((opcoesMonitor) => new MonitorUsuariosLogados(opcoesMonitor));
    this.criarAgendadorLimpeza = opcoes.criarAgendadorLimpeza ??
      ((opcoesAgendador) => new AgendadorLimpezaReservas(opcoesAgendador));
    this.centralEstoque = opcoes.centralEstoque ?? new CentralEstoqueAoVivo();
    this.criarLeitorEstoque = opcoes.criarLeitorEstoque ??
      ((opcoesLeitor) => new LeitorEstoqueSomenteLeitura(opcoesLeitor));
  }

  async iniciar(porta: number): Promise<ResultadoOperacao> {
    if (this.status !== "parada" && this.status !== "erro") {
      return {
        ok: false,
        mensagem: "O servidor já está em execução ou em transição.",
      };
    }

    this.mensagemErro = null;
    this.definirStatus("iniciando");

    try {
      garantirPastaDoBanco(this.caminhoBanco);
      const conexao = abrirConexao(this.caminhoBanco);
      try {
        executarMigracoes(conexao);
        await garantirAdmPadrao(
          conexao,
          (nivel, mensagem) => this.registrarSistema(nivel, mensagem),
        );
      } finally {
        fecharConexao(conexao);
      }
    } catch (erro: unknown) {
      const mensagemOriginal = erro instanceof Error
        ? erro.message
        : String(erro);
      const mensagem =
        `Não foi possível preparar o banco de dados: ${mensagemOriginal}.`;
      this.mensagemErro = mensagem;
      this.definirStatus("erro");
      return { ok: false, mensagem };
    }

    this.registrarSistema("info", "Banco de dados preparado.");

    let resultadoSegredo: ResultadoSegredoJwt;
    try {
      resultadoSegredo = carregarOuGerarSegredoJwt(this.caminhoSegredoJwt);
    } catch (erro: unknown) {
      const mensagemOriginal = erro instanceof Error
        ? erro.message
        : String(erro);
      const mensagem =
        `Não foi possível carregar o segredo do JWT: ${mensagemOriginal}.`;
      this.mensagemErro = mensagem;
      this.definirStatus("erro");
      return { ok: false, mensagem };
    }

    this.registrarSituacaoSegredo(resultadoSegredo.situacao);

    const pool = new GerenciadorPool();
    this.pool = pool;
    pool.addEventListener("estado", () => this.emitirEstado());
    pool.addEventListener("sistema", (evento) => {
      const detalhe = (evento as CustomEvent<
        { nivel: "info" | "erro"; mensagem: string }
      >).detail;
      this.registrarSistema(detalhe.nivel, detalhe.mensagem);
    });

    try {
      await pool.iniciar(this.caminhoBanco, resultadoSegredo.segredo);
    } catch (erro: unknown) {
      this.pool = null;
      const mensagem = erro instanceof Error
        ? erro.message
        : "As threads de processamento não puderam ser iniciadas. Tente iniciar o servidor novamente.";
      this.mensagemErro = mensagem;
      this.definirStatus("erro");
      return { ok: false, mensagem };
    }

    this.iniciarMonitorLogados(pool);
    this.iniciarEstoqueAoVivo(pool);
    this.iniciarLimpezaReservas(pool);

    try {
      this.recepcao = iniciarRecepcao({
        porta,
        gerenciadorPool: pool,
        registrar: (registro) => this.adicionarRegistro(registro),
      });
    } catch (erro: unknown) {
      this.pararLimpezaReservas();
      this.pararEstoqueAoVivo(pool);
      this.pararMonitorLogados(pool);
      await pool.encerrar();
      this.pool = null;
      const mensagem = this.mensagemDeErroRecepcao(erro, porta);
      this.mensagemErro = mensagem;
      this.definirStatus("erro");
      return { ok: false, mensagem };
    }

    this.porta = porta;
    this.enderecos = obterEnderecosAcesso(porta);
    this.definirStatus("em_execucao");

    const quantidadeThreads = pool.obterEstadoThreads().length;
    const mensagemSucesso =
      `Servidor iniciado na porta ${porta} com ${quantidadeThreads} threads.`;
    this.registrarSistema("info", mensagemSucesso);

    return { ok: true, mensagem: mensagemSucesso };
  }

  async parar(): Promise<ResultadoOperacao> {
    if (this.status !== "em_execucao") {
      return { ok: false, mensagem: "O servidor não está em execução." };
    }

    this.definirStatus("parando");

    if (this.recepcao) {
      await this.recepcao.encerrar();
      this.recepcao = null;
    }

    this.pararLimpezaReservas();

    if (this.pool) {
      this.pararEstoqueAoVivo(this.pool);
      this.pararMonitorLogados(this.pool);
      await this.pool.encerrar();
      this.pool = null;
    }

    this.porta = null;
    this.enderecos = [];
    this.definirStatus("parada");
    this.registrarSistema("info", "Servidor parado.");

    return { ok: true, mensagem: "Servidor parado." };
  }

  obterEstado(): EstadoServidor {
    return {
      status: this.status,
      porta: this.porta,
      mensagemErro: this.mensagemErro,
      enderecos: [...this.enderecos],
      threads: this.pool ? this.pool.obterEstadoThreads() : [],
    };
  }

  obterUsuariosLogados(): InstantaneoLogados {
    if (this.monitorLogados === null) {
      return criarInstantaneoIndisponivel();
    }

    try {
      return this.monitorLogados.obterInstantaneo();
    } catch {
      return criarInstantaneoIndisponivel();
    }
  }

  obterCentralEstoque(): CentralEstoqueAoVivo {
    return this.centralEstoque;
  }

  obterRegistros(): Registro[] {
    return [...this.registros];
  }

  async substituirThread(numero: number): Promise<void> {
    if (this.pool) {
      await this.pool.substituirThread(numero);
    }
  }

  private iniciarMonitorLogados(pool: GerenciadorPool): void {
    try {
      const monitor = this.criarMonitorLogados({
        caminhoBanco: this.caminhoBanco,
        registrar: (nivel, mensagem) => this.registrarSistema(nivel, mensagem),
        aoMudar: (instantaneo) => this.emitirLogados(instantaneo),
      });
      this.monitorLogados = monitor;

      const ouvinte = () => {
        try {
          monitor.solicitarAtualizacao();
        } catch {
          return;
        }
      };
      this.ouvinteSessoesAlteradas = ouvinte;
      pool.addEventListener(EVENTO_SESSOES_ALTERADAS, ouvinte);

      monitor.iniciar();
    } catch {
      this.registrarSistema(
        "erro",
        "Não foi possível iniciar o monitor de usuários logados. O servidor continua atendendo normalmente.",
      );
    }
  }

  private iniciarLimpezaReservas(pool: GerenciadorPool): void {
    try {
      const agendador = this.criarAgendadorLimpeza({
        limpar: async (agoraMs) => {
          const removidas = await pool.limparReservasExpiradas(agoraMs);
          if (removidas !== null && removidas > 0) {
            this.sinalizarEstoqueSemFalhar();
          }
          return removidas;
        },
        registrar: (nivel, mensagem) => this.registrarSistema(nivel, mensagem),
      });
      this.agendadorLimpeza = agendador;
      agendador.iniciar();
    } catch {
      this.agendadorLimpeza = null;
      this.registrarSistema(
        "erro",
        "Não foi possível iniciar a limpeza de reservas expiradas. O servidor continua atendendo normalmente.",
      );
    }
  }

  private iniciarEstoqueAoVivo(pool: GerenciadorPool): void {
    try {
      const leitor = this.criarLeitorEstoque({
        caminhoBanco: this.caminhoBanco,
      });
      this.leitorEstoque = leitor;
      const ouvinte = () => this.sinalizarEstoqueSemFalhar();
      this.ouvinteEstoqueAlterado = ouvinte;
      pool.addEventListener(EVENTO_ESTOQUE_ALTERADO, ouvinte);
      this.centralEstoque.ativar((agoraMs) => leitor.ler(agoraMs));
    } catch {
      this.registrarSistema(
        "erro",
        "Não foi possível iniciar o acompanhamento do estoque ao vivo. O servidor continua atendendo normalmente.",
      );
    }
  }

  private contabilizarSemFalhar(
    metodo: string,
    caminho: string,
    status: number,
  ): void {
    try {
      this.centralEstoque.contabilizar(metodo, caminho, status);
    } catch {
      return;
    }
  }

  private sinalizarEstoqueSemFalhar(): void {
    try {
      this.centralEstoque.sinalizar();
    } catch {
      return;
    }
  }

  private pararEstoqueAoVivo(pool: GerenciadorPool): void {
    if (this.ouvinteEstoqueAlterado !== null) {
      pool.removeEventListener(
        EVENTO_ESTOQUE_ALTERADO,
        this.ouvinteEstoqueAlterado,
      );
      this.ouvinteEstoqueAlterado = null;
    }
    try {
      this.centralEstoque.desativar();
    } catch {
      this.registrarSistema(
        "erro",
        "Não foi possível parar o acompanhamento do estoque ao vivo.",
      );
    }
    const leitor = this.leitorEstoque;
    this.leitorEstoque = null;
    if (leitor !== null) {
      leitor.fechar();
    }
  }

  private pararLimpezaReservas(): void {
    const agendador = this.agendadorLimpeza;
    this.agendadorLimpeza = null;
    if (agendador === null) {
      return;
    }
    try {
      agendador.parar();
    } catch {
      return;
    }
  }

  private pararMonitorLogados(pool: GerenciadorPool): void {
    if (this.ouvinteSessoesAlteradas !== null) {
      pool.removeEventListener(
        EVENTO_SESSOES_ALTERADAS,
        this.ouvinteSessoesAlteradas,
      );
      this.ouvinteSessoesAlteradas = null;
    }

    const monitor = this.monitorLogados;
    this.monitorLogados = null;
    if (monitor !== null) {
      try {
        monitor.parar();
      } catch {
        this.registrarSistema(
          "erro",
          "Não foi possível parar o monitor de usuários logados.",
        );
      }
    }

    this.emitirLogados(criarInstantaneoIndisponivel());
  }

  private emitirLogados(instantaneo: InstantaneoLogados): void {
    this.dispatchEvent(
      new CustomEvent<InstantaneoLogados>(EVENTO_LOGADOS, {
        detail: instantaneo,
      }),
    );
  }

  private definirStatus(status: StatusServidor): void {
    this.status = status;
    this.emitirEstado();
  }

  private emitirEstado(): void {
    this.dispatchEvent(
      new CustomEvent<EstadoServidor>("estado", { detail: this.obterEstado() }),
    );
  }

  private adicionarRegistro(registro: Registro): void {
    if (registro.tipo === "requisicao") {
      this.contabilizarSemFalhar(
        registro.metodo,
        registro.caminho,
        registro.status,
      );
    }
    this.registros.push(registro);

    if (this.registros.length > LIMITE_REGISTROS) {
      this.registros.shift();
    }

    this.dispatchEvent(
      new CustomEvent<Registro>("registro", { detail: registro }),
    );
  }

  private registrarSistema(nivel: "info" | "erro", mensagem: string): void {
    this.adicionarRegistro({
      tipo: "sistema",
      horario: new Date().toISOString(),
      nivel,
      mensagem,
    });
  }

  private registrarSituacaoSegredo(
    situacao: ResultadoSegredoJwt["situacao"],
  ): void {
    if (situacao === "carregado") {
      this.registrarSistema("info", "Segredo do JWT carregado.");
    } else if (situacao === "gerado") {
      this.registrarSistema("info", "Segredo do JWT gerado.");
    } else {
      this.registrarSistema(
        "erro",
        "O segredo do JWT estava inválido e foi substituído. As sessões anteriores deixaram de ser válidas.",
      );
    }
  }

  private mensagemDeErroRecepcao(erro: unknown, porta: number): string {
    if (erro instanceof Deno.errors.AddrInUse) {
      return `A porta ${porta} já está em uso por outro programa. Escolha outra porta.`;
    }

    if (erro instanceof Deno.errors.PermissionDenied) {
      return `Sem permissão para usar a porta ${porta}. Escolha uma porta acima de 1024.`;
    }

    if (erro instanceof Error) {
      return `Não foi possível iniciar o servidor: ${erro.message}.`;
    }

    return "Não foi possível iniciar o servidor: erro desconhecido.";
  }
}
