const ORIGEM_BASE = "http://origem.invalid";

export function extrairCaminho(endereco: string): string | null {
  let caminho: string;
  try {
    caminho = new URL(endereco, ORIGEM_BASE).pathname;
  } catch {
    return null;
  }

  return caminho.length > 1 && caminho.endsWith("/")
    ? caminho.slice(0, -1)
    : caminho;
}

export function extrairSegmentoDoId(
  caminho: string,
  colecao: string,
): string | null {
  const inicio = `${colecao}/`;
  if (!caminho.startsWith(inicio)) {
    return null;
  }

  const segmento = caminho.slice(inicio.length);
  return segmento.length > 0 && !segmento.includes("/") ? segmento : null;
}
