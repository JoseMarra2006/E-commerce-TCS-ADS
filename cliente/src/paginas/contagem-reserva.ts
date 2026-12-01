export const TEMPO_MAXIMO_RESERVA_SEGUNDOS = 180;

export type RelogioMonotonico = () => number;

export const relogioMonotonico: RelogioMonotonico = () => performance.now();

export interface ContagemReserva {
  segundosRecebidos: number;
  recebidaEmMs: number;
  maiorInstanteMs: number;
}

function limitarSegundosRecebidos(segundos: number): number {
  if (!Number.isFinite(segundos) || segundos <= 0) {
    return 0;
  }
  return Math.min(Math.floor(segundos), TEMPO_MAXIMO_RESERVA_SEGUNDOS);
}

function instanteValido(agoraMs: number, alternativa: number): number {
  return Number.isFinite(agoraMs) ? agoraMs : alternativa;
}

export function iniciarContagem(
  resposta: { tempoRestanteSegundos: number },
  agoraMonotonicoMs: number,
): ContagemReserva {
  const recebidaEmMs = instanteValido(agoraMonotonicoMs, 0);
  return {
    segundosRecebidos: limitarSegundosRecebidos(resposta.tempoRestanteSegundos),
    recebidaEmMs,
    maiorInstanteMs: recebidaEmMs,
  };
}

export function atualizarContagem(
  contagem: ContagemReserva,
  agoraMonotonicoMs: number,
): ContagemReserva {
  const agora = instanteValido(agoraMonotonicoMs, contagem.maiorInstanteMs);
  return agora > contagem.maiorInstanteMs ? { ...contagem, maiorInstanteMs: agora } : contagem;
}

export function restanteSegundos(contagem: ContagemReserva, agoraMonotonicoMs: number): number {
  const agora = Math.max(
    instanteValido(agoraMonotonicoMs, contagem.maiorInstanteMs),
    contagem.maiorInstanteMs,
  );
  const decorridoMs = Math.max(0, agora - contagem.recebidaEmMs);
  const restanteMs = contagem.segundosRecebidos * 1000 - decorridoMs;
  return restanteMs <= 0 ? 0 : Math.floor(restanteMs / 1000);
}

export function expirada(contagem: ContagemReserva, agoraMonotonicoMs: number): boolean {
  return restanteSegundos(contagem, agoraMonotonicoMs) === 0;
}

function doisDigitos(valor: number): string {
  return String(valor).padStart(2, "0");
}

export function formatarRestante(segundos: number): string {
  const total = Number.isFinite(segundos) && segundos > 0 ? Math.floor(segundos) : 0;
  return `${doisDigitos(Math.floor(total / 60))}:${doisDigitos(total % 60)}`;
}
