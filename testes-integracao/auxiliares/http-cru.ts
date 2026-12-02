export interface RespostaCrua {
  versao: string;
  status: number;
  interinas: number[];
  cabecalhos: Headers;
  corpo: string;
}

export interface OpcoesEnvioCru {
  atrasoEntrePartesMs?: number;
  limiteMs?: number;
}

const codificador = new TextEncoder();
const decodificador = new TextDecoder();
const SEPARADOR_CABECALHOS = codificador.encode("\r\n\r\n");
const LIMITE_PADRAO_MS = 5000;

export function texto(conteudo: string): Uint8Array {
  return codificador.encode(conteudo);
}

export function bytesDe(conteudo: string): number {
  return codificador.encode(conteudo).length;
}

export function separarEmPedacos(
  conteudo: string,
  tamanho: number,
): Uint8Array[] {
  const bytes = codificador.encode(conteudo);
  const partes: Uint8Array[] = [];
  for (let inicio = 0; inicio < bytes.length; inicio += tamanho) {
    partes.push(bytes.slice(inicio, inicio + tamanho));
  }
  return partes;
}

function concatenar(partes: Uint8Array[]): Uint8Array {
  const total = partes.reduce((soma, parte) => soma + parte.length, 0);
  const resultado = new Uint8Array(total);
  let posicao = 0;
  for (const parte of partes) {
    resultado.set(parte, posicao);
    posicao += parte.length;
  }
  return resultado;
}

function procurar(dados: Uint8Array, alvo: Uint8Array, inicio: number): number {
  for (let i = inicio; i <= dados.length - alvo.length; i++) {
    let igual = true;
    for (let j = 0; j < alvo.length; j++) {
      if (dados[i + j] !== alvo[j]) {
        igual = false;
        break;
      }
    }
    if (igual) {
      return i;
    }
  }
  return -1;
}

function decodificarPedacos(dados: Uint8Array): Uint8Array {
  const partes: Uint8Array[] = [];
  let posicao = 0;
  const fimDeLinha = codificador.encode("\r\n");
  while (posicao < dados.length) {
    const fim = procurar(dados, fimDeLinha, posicao);
    if (fim === -1) {
      throw new Error("Resposta em pedaços mal formada.");
    }
    const tamanho = parseInt(
      decodificador.decode(dados.subarray(posicao, fim)).split(";")[0],
      16,
    );
    if (Number.isNaN(tamanho)) {
      throw new Error("Tamanho de pedaço inválido na resposta.");
    }
    if (tamanho === 0) {
      break;
    }
    partes.push(dados.subarray(fim + 2, fim + 2 + tamanho));
    posicao = fim + 2 + tamanho + 2;
  }
  return concatenar(partes);
}

function interpretar(dados: Uint8Array): RespostaCrua {
  const interinas: number[] = [];
  let inicio = 0;
  while (true) {
    const fim = procurar(dados, SEPARADOR_CABECALHOS, inicio);
    if (fim === -1) {
      throw new Error(
        `Resposta sem fim de cabeçalhos: ${decodificador.decode(dados)}`,
      );
    }
    const linhas = decodificador.decode(dados.subarray(inicio, fim)).split(
      "\r\n",
    );
    const [versao, codigo] = linhas[0].split(" ");
    const status = Number(codigo);
    const cabecalhos = new Headers();
    for (const linha of linhas.slice(1)) {
      const separador = linha.indexOf(":");
      cabecalhos.append(
        linha.slice(0, separador).trim(),
        linha.slice(separador + 1).trim(),
      );
    }
    const restante = dados.subarray(fim + SEPARADOR_CABECALHOS.length);
    if (status >= 100 && status < 200) {
      interinas.push(status);
      inicio = fim + SEPARADOR_CABECALHOS.length;
      continue;
    }
    let corpo = restante;
    if (
      (cabecalhos.get("Transfer-Encoding") ?? "").toLowerCase() === "chunked"
    ) {
      corpo = decodificarPedacos(restante);
    } else if (cabecalhos.has("Content-Length")) {
      corpo = restante.subarray(0, Number(cabecalhos.get("Content-Length")));
    }
    return {
      versao,
      status,
      interinas,
      cabecalhos,
      corpo: decodificador.decode(corpo),
    };
  }
}

function aguardar(ms: number): Promise<void> {
  return new Promise((resolver) => setTimeout(resolver, ms));
}

export async function enviarCru(
  porta: number,
  partes: (string | Uint8Array)[],
  opcoes: OpcoesEnvioCru = {},
): Promise<RespostaCrua> {
  const conexao = await Deno.connect({ hostname: "127.0.0.1", port: porta });
  let pendurada = false;
  const temporizador = setTimeout(() => {
    pendurada = true;
    try {
      conexao.close();
    } catch {
      return;
    }
  }, opcoes.limiteMs ?? LIMITE_PADRAO_MS);
  const recebido: Uint8Array[] = [];
  try {
    for (const parte of partes) {
      await conexao.write(typeof parte === "string" ? texto(parte) : parte);
      if (opcoes.atrasoEntrePartesMs !== undefined) {
        await aguardar(opcoes.atrasoEntrePartesMs);
      }
    }
    const memoria = new Uint8Array(16384);
    while (true) {
      const lidos = await conexao.read(memoria);
      if (lidos === null) {
        break;
      }
      recebido.push(memoria.slice(0, lidos));
    }
  } catch (erro) {
    if (!pendurada) {
      throw erro;
    }
  } finally {
    clearTimeout(temporizador);
    if (!pendurada) {
      conexao.close();
    }
  }
  if (pendurada) {
    throw new Error(
      `A conexão ficou pendurada por mais de ${
        opcoes.limiteMs ?? LIMITE_PADRAO_MS
      } ms.`,
    );
  }
  return interpretar(concatenar(recebido));
}

export function montarRequisicao(
  linhaInicial: string,
  cabecalhos: string[],
  corpo = "",
): string {
  return `${linhaInicial}\r\n${cabecalhos.join("\r\n")}\r\n\r\n${corpo}`;
}
