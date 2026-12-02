import { type ConexaoBanco, fecharConexao } from "../banco/conexao.ts";
import { abrirConexaoSomenteLeitura } from "../logados/consulta-usuarios-logados.ts";
import { consultarEstoque, type LeituraEstoque } from "./consulta-estoque.ts";

export interface OpcoesLeitorEstoque {
  caminhoBanco: string;
  abrirConexao?: (caminhoBanco: string) => ConexaoBanco;
  consultar?: (conexao: ConexaoBanco, agoraMs: number) => LeituraEstoque;
}

export class LeitorEstoqueSomenteLeitura {
  private readonly caminhoBanco: string;
  private readonly abrirConexao: (caminhoBanco: string) => ConexaoBanco;
  private readonly consultar: (
    conexao: ConexaoBanco,
    agoraMs: number,
  ) => LeituraEstoque;
  private conexao: ConexaoBanco | null = null;
  private fechado = false;

  constructor(opcoes: OpcoesLeitorEstoque) {
    this.caminhoBanco = opcoes.caminhoBanco;
    this.abrirConexao = opcoes.abrirConexao ?? abrirConexaoSomenteLeitura;
    this.consultar = opcoes.consultar ??
      ((conexao, agoraMs) => consultarEstoque(conexao, agoraMs));
  }

  ler(agoraMs: number): LeituraEstoque {
    if (this.fechado) {
      throw new Error("O leitor de estoque foi fechado.");
    }
    try {
      if (this.conexao === null) {
        this.conexao = this.abrirConexao(this.caminhoBanco);
      }
      return this.consultar(this.conexao, agoraMs);
    } catch (erro) {
      this.fecharConexaoAtual();
      throw erro;
    }
  }

  fechar(): void {
    this.fechado = true;
    this.fecharConexaoAtual();
  }

  estaAberto(): boolean {
    return this.conexao !== null;
  }

  private fecharConexaoAtual(): void {
    if (this.conexao !== null) {
      fecharConexao(this.conexao);
      this.conexao = null;
    }
  }
}
