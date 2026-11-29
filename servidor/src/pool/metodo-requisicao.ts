const METODOS_RECUSADOS_PELO_FETCH = new Set(["CONNECT", "TRACE", "TRACK"]);

export const METODO_SUBSTITUTO = "METODO-NAO-SUPORTADO";

export function adaptarMetodoParaAplicacao(metodo: string): string {
  return METODOS_RECUSADOS_PELO_FETCH.has(metodo.toUpperCase())
    ? METODO_SUBSTITUTO
    : metodo;
}
