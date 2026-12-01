import type { OperacoesReservas } from "../api/operacoes-reservas.ts";
import type { RespostaReserva } from "../tipos/protocolo.ts";
import { validarQuantidadeReserva } from "../validacao/validacao-reserva.ts";
import { AVISO_QUANTIDADE_ATUALIZADA, criarEstadoAvisoReserva } from "./aviso-reserva.ts";
import type { EstadoAvisoReserva } from "./aviso-reserva.ts";
import { CAMINHO_LISTA_RESERVAS } from "./caminhos-reservas.ts";
import {
  atualizarContagem,
  expirada,
  iniciarContagem,
  restanteSegundos,
} from "./contagem-reserva.ts";
import type { ContagemReserva } from "./contagem-reserva.ts";
import { interpretarIdRota } from "./id-rota.ts";
import { acaoEstoqueAposReserva, traduzirResultadoReserva } from "./resultado-reserva.ts";
import type { AcaoEstoqueAposReserva, FalhaReserva, ResultadoReserva } from "./resultado-reserva.ts";

export const ATRASO_CONFERENCIA_EXPIRACAO_MS = 2500;
export const LIMITE_ALERTA_SEGUNDOS = 30;
export const ROTULO_TEMPO_RESTANTE = "Tempo restante para o pagamento";
export const MENSAGEM_ID_RESERVA_INVALIDO = "Identificador de reserva inválido.";
export const MENSAGEM_RESERVA_NAO_DISPONIVEL = "Esta reserva não está mais disponível.";
export const TITULO_RESERVA_EXPIRADA = "Reserva expirada";
export const TEXTO_RESERVA_EXPIRADA =
  "O prazo de 3 minutos terminou e as unidades voltaram ao estoque.";
export const TEXTO_CONFERINDO_EXPIRACAO = "Conferindo a reserva com o servidor...";
export const TEXTO_PRAZO_NAO_RENOVA = "Alterar a quantidade não renova o prazo da reserva.";
export const MENSAGEM_ESTOQUE_INSUFICIENTE_AO_ATUALIZAR = "Estoque insuficiente para essa quantidade.";
export const MENSAGEM_FORA_PROTOCOLO_RESERVA = "Resposta do servidor fora do protocolo.";
export const TITULO_DIALOGO_CANCELAMENTO = "Cancelar esta reserva?";
export const TEXTO_DIALOGO_CANCELAMENTO = "O estoque será devolvido.";
export const ROTULO_CONFIRMAR_CANCELAMENTO = "Cancelar reserva";
export const ROTULO_CANCELANDO = "Cancelando...";
export const ROTULO_MANTER_RESERVA = "Manter reserva";

export type DestinoDetalheReserva = { tipo: "invalido" } | { tipo: "carregar"; id: number };

export interface EdicaoQuantidade {
  texto: string;
  enviando: boolean;
  erro: string | null;
}

export type FaseCancelamento = "ociosa" | "confirmando" | "cancelando";

export type FaseConferencia = "agendada" | "conferindo" | "concluida";

export type EstadoDetalheReserva =
  | { fase: "carregando"; id: number; agora: number }
  | {
    fase: "ativa";
    id: number;
    agora: number;
    reserva: RespostaReserva;
    contagem: ContagemReserva;
    edicao: EdicaoQuantidade;
    cancelamento: FaseCancelamento;
    erroCancelamento: string | null;
    aviso: string | null;
    mostrarAvisoNavegacao: boolean;
  }
  | {
    fase: "expirada";
    id: number;
    agora: number;
    reserva: RespostaReserva;
    contagem: ContagemReserva;
    conferencia: FaseConferencia;
    agendadaEm: number;
  }
  | { fase: "indisponivel"; id: number; agora: number }
  | { fase: "erro"; id: number; agora: number; mensagem: string };

export type AcaoDetalheReserva =
  | { tipo: "iniciar"; id: number; agora: number }
  | { tipo: "recebido"; id: number; reserva: RespostaReserva; agora: number }
  | { tipo: "falhou"; id: number; falha: FalhaReserva }
  | { tipo: "tique"; agora: number }
  | { tipo: "editar"; id: number; texto: string }
  | { tipo: "iniciar_atualizacao"; id: number }
  | { tipo: "atualizada"; id: number; reserva: RespostaReserva; agora: number }
  | { tipo: "falha_atualizacao"; id: number; falha: FalhaReserva }
  | { tipo: "abrir_cancelamento"; id: number }
  | { tipo: "fechar_cancelamento"; id: number }
  | { tipo: "iniciar_cancelamento"; id: number }
  | { tipo: "falha_cancelamento"; id: number; falha: FalhaReserva }
  | { tipo: "iniciar_conferencia"; id: number };

type EstadoAtiva = Extract<EstadoDetalheReserva, { fase: "ativa" }>;
type EstadoExpirada = Extract<EstadoDetalheReserva, { fase: "expirada" }>;

export function decidirDestinoDetalheReserva(
  parametro: string | undefined,
): DestinoDetalheReserva {
  const id = interpretarIdRota(parametro);
  return id === null ? { tipo: "invalido" } : { tipo: "carregar", id };
}

export function criarEstadoDetalheReserva(id: number, agora = 0): EstadoDetalheReserva {
  return { fase: "carregando", id, agora };
}

function edicaoDe(reserva: RespostaReserva): EdicaoQuantidade {
  return { texto: String(reserva.quantidade), enviando: false, erro: null };
}

function ativar(
  id: number,
  reserva: RespostaReserva,
  agora: number,
  aviso: string | null,
  mostrarAvisoNavegacao: boolean,
): EstadoDetalheReserva {
  const contagem = iniciarContagem(reserva, agora);
  if (expirada(contagem, agora)) {
    return {
      fase: "expirada",
      id,
      agora,
      reserva,
      contagem,
      conferencia: "concluida",
      agendadaEm: agora,
    };
  }
  return {
    fase: "ativa",
    id,
    agora,
    reserva,
    contagem,
    edicao: edicaoDe(reserva),
    cancelamento: "ociosa",
    erroCancelamento: null,
    aviso,
    mostrarAvisoNavegacao,
  };
}

function expirar(estado: EstadoAtiva, contagem: ContagemReserva, agora: number): EstadoExpirada {
  return {
    fase: "expirada",
    id: estado.id,
    agora,
    reserva: estado.reserva,
    contagem,
    conferencia: "agendada",
    agendadaEm: agora,
  };
}

function aoTique(estado: EstadoDetalheReserva, agora: number): EstadoDetalheReserva {
  const instante = Math.max(agora, estado.agora);
  if (estado.fase === "ativa") {
    const contagem = atualizarContagem(estado.contagem, instante);
    return expirada(contagem, instante)
      ? expirar(estado, contagem, instante)
      : { ...estado, contagem, agora: instante };
  }
  if (estado.fase === "expirada") {
    return { ...estado, contagem: atualizarContagem(estado.contagem, instante), agora: instante };
  }
  return { ...estado, agora: instante };
}

function aoReceber(
  estado: EstadoDetalheReserva,
  reserva: RespostaReserva,
  agora: number,
): EstadoDetalheReserva {
  if (estado.fase !== "carregando" && !(estado.fase === "expirada" && estado.conferencia === "conferindo")) {
    return estado;
  }
  if (reserva.id !== estado.id) {
    return estado.fase === "carregando"
      ? { fase: "erro", id: estado.id, agora, mensagem: MENSAGEM_FORA_PROTOCOLO_RESERVA }
      : { ...estado, conferencia: "concluida" };
  }
  return ativar(estado.id, reserva, agora, null, estado.fase === "carregando");
}

function aoFalhar(estado: EstadoDetalheReserva, falha: FalhaReserva): EstadoDetalheReserva {
  if (falha.codigo === "sessao_encerrada") {
    return estado;
  }
  if (estado.fase === "expirada") {
    return estado.conferencia === "conferindo" ? { ...estado, conferencia: "concluida" } : estado;
  }
  if (estado.fase !== "carregando") {
    return estado;
  }
  if (falha.codigo === "reserva_indisponivel") {
    return { fase: "indisponivel", id: estado.id, agora: estado.agora };
  }
  return { fase: "erro", id: estado.id, agora: estado.agora, mensagem: falha.mensagem };
}

function aoAtualizar(
  estado: EstadoDetalheReserva,
  reserva: RespostaReserva,
  agora: number,
): EstadoDetalheReserva {
  if (estado.fase !== "ativa" && estado.fase !== "expirada") {
    return estado;
  }
  if (reserva.id !== estado.id) {
    return estado.fase === "ativa"
      ? { ...estado, edicao: { ...estado.edicao, enviando: false, erro: MENSAGEM_FORA_PROTOCOLO_RESERVA } }
      : estado;
  }
  return ativar(estado.id, reserva, agora, AVISO_QUANTIDADE_ATUALIZADA, false);
}

function aoFalharAtualizacao(estado: EstadoDetalheReserva, falha: FalhaReserva): EstadoDetalheReserva {
  if (estado.fase !== "ativa" || !estado.edicao.enviando) {
    return estado;
  }
  if (falha.codigo === "reserva_indisponivel") {
    return { fase: "indisponivel", id: estado.id, agora: estado.agora };
  }
  const erro = falha.codigo === "sessao_encerrada"
    ? null
    : falha.codigo === "estoque_insuficiente"
    ? MENSAGEM_ESTOQUE_INSUFICIENTE_AO_ATUALIZAR
    : falha.mensagem;
  return { ...estado, edicao: { ...estado.edicao, enviando: false, erro } };
}

function aoFalharCancelamento(estado: EstadoDetalheReserva, falha: FalhaReserva): EstadoDetalheReserva {
  if (estado.fase !== "ativa" || estado.cancelamento !== "cancelando") {
    return estado;
  }
  if (falha.codigo === "reserva_indisponivel") {
    return { fase: "indisponivel", id: estado.id, agora: estado.agora };
  }
  if (falha.codigo === "sessao_encerrada") {
    return { ...estado, cancelamento: "ociosa", erroCancelamento: null };
  }
  return { ...estado, cancelamento: "confirmando", erroCancelamento: falha.mensagem };
}

const SEM_AVISOS = { aviso: null, mostrarAvisoNavegacao: false };

function aoEditar(estado: EstadoDetalheReserva, texto: string): EstadoDetalheReserva {
  if (estado.fase !== "ativa" || estado.edicao.enviando) {
    return estado;
  }
  return { ...estado, edicao: { ...estado.edicao, texto, erro: null }, ...SEM_AVISOS };
}

function aoIniciarAtualizacao(estado: EstadoDetalheReserva): EstadoDetalheReserva {
  if (estado.fase !== "ativa" || estado.edicao.enviando || estado.cancelamento !== "ociosa") {
    return estado;
  }
  return { ...estado, edicao: { ...estado.edicao, enviando: true, erro: null }, ...SEM_AVISOS };
}

function aoCancelamento(
  estado: EstadoDetalheReserva,
  de: FaseCancelamento,
  para: FaseCancelamento,
): EstadoDetalheReserva {
  if (estado.fase !== "ativa" || estado.cancelamento !== de) {
    return estado;
  }
  if (de === "ociosa" && estado.edicao.enviando) {
    return estado;
  }
  const avisos = para === "confirmando" && de === "ociosa" ? SEM_AVISOS : {};
  return {
    ...estado,
    ...avisos,
    cancelamento: para,
    erroCancelamento: para === "cancelando" ? null : estado.erroCancelamento,
  };
}

export function reduzirDetalheReserva(
  estado: EstadoDetalheReserva,
  acao: AcaoDetalheReserva,
): EstadoDetalheReserva {
  if (acao.tipo === "iniciar") {
    return criarEstadoDetalheReserva(acao.id, acao.agora);
  }
  if (acao.tipo === "tique") {
    return aoTique(estado, acao.agora);
  }
  if (acao.id !== estado.id) {
    return estado;
  }
  switch (acao.tipo) {
    case "recebido":
      return aoReceber(estado, acao.reserva, acao.agora);
    case "falhou":
      return aoFalhar(estado, acao.falha);
    case "editar":
      return aoEditar(estado, acao.texto);
    case "iniciar_atualizacao":
      return aoIniciarAtualizacao(estado);
    case "atualizada":
      return aoAtualizar(estado, acao.reserva, acao.agora);
    case "falha_atualizacao":
      return aoFalharAtualizacao(estado, acao.falha);
    case "abrir_cancelamento":
      return aoCancelamento(estado, "ociosa", "confirmando");
    case "fechar_cancelamento":
      return aoCancelamento(estado, "confirmando", "ociosa");
    case "iniciar_cancelamento":
      return aoCancelamento(estado, "confirmando", "cancelando");
    case "falha_cancelamento":
      return aoFalharCancelamento(estado, acao.falha);
    case "iniciar_conferencia":
      return estado.fase === "expirada" && estado.conferencia === "agendada"
        ? { ...estado, conferencia: "conferindo" }
        : estado;
  }
}

export function avisoDoDetalhe(
  estado: EstadoDetalheReserva,
  avisoNavegacao: string | null,
): string | null {
  if (estado.fase !== "ativa") {
    return null;
  }
  if (estado.aviso !== null) {
    return estado.aviso;
  }
  return estado.mostrarAvisoNavegacao ? avisoNavegacao : null;
}

export function restanteDoDetalhe(estado: EstadoDetalheReserva): number {
  return estado.fase === "ativa" ? restanteSegundos(estado.contagem, estado.agora) : 0;
}

export function conferenciaPendente(estado: EstadoDetalheReserva): boolean {
  return estado.fase === "expirada" && estado.conferencia === "agendada";
}

export type ClasseTempoRestante = "normal" | "alerta" | "esgotado";

export function classeTempoRestante(segundos: number): ClasseTempoRestante {
  if (segundos <= 0) {
    return "esgotado";
  }
  return segundos <= LIMITE_ALERTA_SEGUNDOS ? "alerta" : "normal";
}

function unidade(valor: number, singular: string, plural: string): string {
  return `${String(valor)} ${valor === 1 ? singular : plural}`;
}

export function descreverTempoRestante(segundos: number): string {
  const total = Number.isFinite(segundos) && segundos > 0 ? Math.floor(segundos) : 0;
  if (total === 0) {
    return `${ROTULO_TEMPO_RESTANTE}: tempo esgotado`;
  }
  const minutos = Math.floor(total / 60);
  const resto = total % 60;
  const partes: string[] = [];
  if (minutos > 0) {
    partes.push(unidade(minutos, "minuto", "minutos"));
  }
  if (resto > 0) {
    partes.push(unidade(resto, "segundo", "segundos"));
  }
  return `${ROTULO_TEMPO_RESTANTE}: ${partes.join(" e ")}`;
}

export function erroQuantidadeEdicao(texto: string): string | undefined {
  const resultado = validarQuantidadeReserva(texto);
  return resultado.ok ? undefined : resultado.mensagem;
}

export function podeSalvarQuantidade(estado: EstadoDetalheReserva): boolean {
  return estado.fase === "ativa" && !estado.edicao.enviando && estado.cancelamento === "ociosa" &&
    erroQuantidadeEdicao(estado.edicao.texto) === undefined;
}

export function podeCancelarReserva(estado: EstadoDetalheReserva): boolean {
  return estado.fase === "ativa" && !estado.edicao.enviando && estado.cancelamento === "ociosa";
}

export type ResultadoEnvioDetalhe<T> =
  | { tipo: "ignorado" }
  | { tipo: "invalido"; mensagem: string }
  | { tipo: "concluido"; resultado: ResultadoReserva<T>; acaoEstoque: AcaoEstoqueAposReserva };

export interface DependenciasAtualizacao {
  atualizarQuantidadeReserva: OperacoesReservas["atualizarQuantidadeReserva"];
  token: string;
  id: number;
  trava: { current: boolean };
  aoIniciar?: () => void;
}

export interface DependenciasCancelamento {
  cancelarReserva: OperacoesReservas["cancelarReserva"];
  token: string;
  id: number;
  trava: { current: boolean };
  aoIniciar?: () => void;
}

export async function enviarAtualizacaoReserva(
  dependencias: DependenciasAtualizacao,
  texto: string,
): Promise<ResultadoEnvioDetalhe<RespostaReserva>> {
  if (dependencias.trava.current) {
    return { tipo: "ignorado" };
  }
  const validacao = validarQuantidadeReserva(texto);
  if (!validacao.ok) {
    return { tipo: "invalido", mensagem: validacao.mensagem };
  }
  dependencias.trava.current = true;
  dependencias.aoIniciar?.();
  try {
    const resultado = traduzirResultadoReserva(
      "atualizar",
      await dependencias.atualizarQuantidadeReserva(dependencias.id, dependencias.token, validacao.valor),
    );
    return { tipo: "concluido", resultado, acaoEstoque: acaoEstoqueAposReserva("atualizar", resultado) };
  } finally {
    dependencias.trava.current = false;
  }
}

export async function enviarCancelamentoReserva(
  dependencias: DependenciasCancelamento,
): Promise<ResultadoEnvioDetalhe<true>> {
  if (dependencias.trava.current) {
    return { tipo: "ignorado" };
  }
  dependencias.trava.current = true;
  dependencias.aoIniciar?.();
  try {
    const resultado = traduzirResultadoReserva(
      "cancelar",
      await dependencias.cancelarReserva(dependencias.id, dependencias.token),
    );
    return { tipo: "concluido", resultado, acaoEstoque: acaoEstoqueAposReserva("cancelar", resultado) };
  } finally {
    dependencias.trava.current = false;
  }
}

export function destinoAposCancelamento(
  resultado: ResultadoReserva<true>,
): { para: string; estado: EstadoAvisoReserva } | null {
  return resultado.ok
    ? { para: CAMINHO_LISTA_RESERVAS, estado: criarEstadoAvisoReserva("cancelada") }
    : null;
}
