export const DURACAO_RESERVA_SEGUNDOS = 180;

const MILISSEGUNDOS_POR_SEGUNDO = 1000;

export function truncarParaSegundo(agoraMs: number): number {
  return Math.floor(agoraMs / MILISSEGUNDOS_POR_SEGUNDO);
}

export function calcularExpiraEm(criadaEmSegundos: number): number {
  return criadaEmSegundos + DURACAO_RESERVA_SEGUNDOS;
}

export function reservaEstaAtiva(
  expiraEmSegundos: number,
  agoraMs: number,
): boolean {
  return agoraMs < expiraEmSegundos * MILISSEGUNDOS_POR_SEGUNDO;
}

export function calcularLimiteAtividade(agoraMs: number): number {
  return truncarParaSegundo(agoraMs);
}

export function calcularTempoRestanteSegundos(
  expiraEmSegundos: number,
  agoraMs: number,
): number {
  const restanteMs = expiraEmSegundos * MILISSEGUNDOS_POR_SEGUNDO - agoraMs;
  const restante = Math.ceil(restanteMs / MILISSEGUNDOS_POR_SEGUNDO);
  return Math.min(DURACAO_RESERVA_SEGUNDOS, Math.max(0, restante));
}

export function formatarInstanteUtc(segundos: number): string {
  const data = new Date(segundos * MILISSEGUNDOS_POR_SEGUNDO);
  const ano = data.getUTCFullYear();
  if (!Number.isInteger(segundos) || ano < 0 || ano > 9999) {
    throw new Error("Instante fora do intervalo aceito para reservas.");
  }
  return data.toISOString().replace(/\.\d{3}Z$/, "Z");
}
