import type { OperacoesReservas } from "../api/operacoes-reservas.ts";
import type { RespostaProduto, RespostaReserva } from "../tipos/protocolo.ts";
import { validarDadosReserva, validarQuantidadeReserva } from "../validacao/validacao-reserva.ts";
import { criarEstadoAvisoReserva } from "./aviso-reserva.ts";
import type { EstadoAvisoReserva } from "./aviso-reserva.ts";
import { caminhoDetalheReserva } from "./caminhos-reservas.ts";
import { formatarQuantidade, TEXTO_SEM_DESCRICAO } from "./formatacao-produto.ts";
import { acaoEstoqueAposReserva, traduzirResultadoReserva } from "./resultado-reserva.ts";
import type { AcaoEstoqueAposReserva, ResultadoReserva } from "./resultado-reserva.ts";

export const QUANTIDADE_INICIAL_RESERVA = "1";
export const TEXTO_DURACAO_RESERVA =
  "A reserva segura as unidades por 3 minutos. Depois disso, elas voltam ao estoque.";
export const MENSAGEM_ESTOQUE_INSUFICIENTE_AO_RESERVAR =
  "Estoque insuficiente. A lista de produtos foi atualizada.";
export const MENSAGEM_PRODUTO_NAO_EXISTE = "Este produto não existe mais.";

export interface EstadoFormularioReserva {
  quantidade: string;
  enviando: boolean;
  falha: string | null;
}

export type AcaoFormularioReserva =
  | { tipo: "alterar"; valor: string }
  | { tipo: "iniciar_envio" }
  | { tipo: "falha"; mensagem: string }
  | { tipo: "fim" };

export type DecisaoAposCriacao =
  | {
    tipo: "ir_para_detalhe";
    caminho: string;
    estado: EstadoAvisoReserva;
    acaoEstoque: AcaoEstoqueAposReserva;
  }
  | { tipo: "mostrar_falha"; mensagem: string; acaoEstoque: AcaoEstoqueAposReserva }
  | { tipo: "sessao_encerrada"; acaoEstoque: AcaoEstoqueAposReserva };

export type ResultadoEnvioReserva =
  | { tipo: "ignorado" }
  | { tipo: "invalido"; mensagem: string }
  | { tipo: "concluido"; resultado: ResultadoReserva<RespostaReserva> };

export interface DependenciasEnvioReserva {
  criarReserva: OperacoesReservas["criarReserva"];
  token: string;
  produtoId: number;
  trava: { current: boolean };
  aoIniciar?: () => void;
}

export function criarEstadoFormularioReserva(): EstadoFormularioReserva {
  return { quantidade: QUANTIDADE_INICIAL_RESERVA, enviando: false, falha: null };
}

export function reduzirFormularioReserva(
  estado: EstadoFormularioReserva,
  acao: AcaoFormularioReserva,
): EstadoFormularioReserva {
  switch (acao.tipo) {
    case "alterar":
      return estado.enviando ? estado : { ...estado, quantidade: acao.valor, falha: null };
    case "iniciar_envio":
      return estado.enviando ? estado : { ...estado, enviando: true, falha: null };
    case "falha":
      return { ...estado, enviando: false, falha: acao.mensagem };
    case "fim":
      return { ...estado, enviando: false };
  }
}

export function erroQuantidadeReserva(quantidade: string): string | undefined {
  const resultado = validarQuantidadeReserva(quantidade);
  return resultado.ok ? undefined : resultado.mensagem;
}

export function podeEnviarReserva(estado: EstadoFormularioReserva, esgotado: boolean): boolean {
  return !esgotado && !estado.enviando && erroQuantidadeReserva(estado.quantidade) === undefined;
}

export function decidirAposCriacao(
  resultado: ResultadoReserva<RespostaReserva>,
): DecisaoAposCriacao {
  const acaoEstoque = acaoEstoqueAposReserva("criar", resultado);
  if (resultado.ok) {
    return {
      tipo: "ir_para_detalhe",
      caminho: caminhoDetalheReserva(resultado.dados.id),
      estado: criarEstadoAvisoReserva("criada"),
      acaoEstoque,
    };
  }
  switch (resultado.codigo) {
    case "sessao_encerrada":
      return { tipo: "sessao_encerrada", acaoEstoque };
    case "estoque_insuficiente":
      return { tipo: "mostrar_falha", mensagem: MENSAGEM_ESTOQUE_INSUFICIENTE_AO_RESERVAR, acaoEstoque };
    case "produto_nao_encontrado":
      return {
        tipo: "mostrar_falha",
        mensagem: MENSAGEM_PRODUTO_NAO_EXISTE,
        acaoEstoque: "recarregar_produtos",
      };
    default:
      return { tipo: "mostrar_falha", mensagem: resultado.mensagem, acaoEstoque };
  }
}

export async function enviarCriacaoReserva(
  dependencias: DependenciasEnvioReserva,
  quantidadeTexto: string,
): Promise<ResultadoEnvioReserva> {
  if (dependencias.trava.current) {
    return { tipo: "ignorado" };
  }
  const validacao = validarDadosReserva(dependencias.produtoId, quantidadeTexto);
  if (!validacao.ok) {
    return {
      tipo: "invalido",
      mensagem: validacao.erros.quantidade ?? validacao.erros.produtoId ?? "",
    };
  }
  dependencias.trava.current = true;
  dependencias.aoIniciar?.();
  try {
    const resultado = await dependencias.criarReserva(dependencias.token, validacao.dados);
    return { tipo: "concluido", resultado: traduzirResultadoReserva("criar", resultado) };
  } finally {
    dependencias.trava.current = false;
  }
}

export interface ItemResumoProdutoReserva {
  rotulo: string;
  valor: string;
  multilinha: boolean;
  vazio: boolean;
  esgotado: boolean;
}

export function produtoEsgotado(produto: RespostaProduto): boolean {
  return produto.quantidade === 0;
}

export function montarResumoProdutoReserva(produto: RespostaProduto): ItemResumoProdutoReserva[] {
  const descricaoVazia = produto.descricao.trim() === "";
  return [
    { rotulo: "Produto", valor: produto.nome, multilinha: false, vazio: false, esgotado: false },
    {
      rotulo: "Estoque disponível",
      valor: formatarQuantidade(produto.quantidade),
      multilinha: false,
      vazio: false,
      esgotado: produtoEsgotado(produto),
    },
    {
      rotulo: "Descrição",
      valor: descricaoVazia ? TEXTO_SEM_DESCRICAO : produto.descricao,
      multilinha: !descricaoVazia,
      vazio: descricaoVazia,
      esgotado: false,
    },
  ];
}
