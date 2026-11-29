import "./auxiliares/vigia-arquivos-reais.ts";
import { assert, assertEquals } from "@std/assert";
import {
  adaptarMetodoParaAplicacao,
  METODO_SUBSTITUTO,
} from "../src/pool/metodo-requisicao.ts";
import { iniciarServidorDeTeste } from "./auxiliares/servidor-teste.ts";

interface RespostaCrua {
  linhaStatus: string;
  cabecalhos: string;
  corpo: string;
}

async function enviarCru(
  porta: number,
  linhaPedido: string,
): Promise<RespostaCrua> {
  const conexao = await Deno.connect({ hostname: "127.0.0.1", port: porta });
  try {
    await conexao.write(
      new TextEncoder().encode(
        `${linhaPedido}\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n`,
      ),
    );
    const partes: Uint8Array[] = [];
    const buffer = new Uint8Array(4096);
    while (true) {
      const lidos = await conexao.read(buffer);
      if (lidos === null) {
        break;
      }
      partes.push(buffer.slice(0, lidos));
    }
    const total = partes.reduce((soma, parte) => soma + parte.length, 0);
    const junto = new Uint8Array(total);
    let posicao = 0;
    for (const parte of partes) {
      junto.set(parte, posicao);
      posicao += parte.length;
    }
    const texto = new TextDecoder().decode(junto);
    const separador = texto.indexOf("\r\n\r\n");
    const cabecalhos = texto.slice(0, separador);
    return {
      linhaStatus: cabecalhos.split("\r\n")[0],
      cabecalhos: cabecalhos.toLowerCase(),
      corpo: texto.slice(separador + 4),
    };
  } finally {
    conexao.close();
  }
}

Deno.test("adaptarMetodoParaAplicacao troca só os métodos que o fetch recusa", () => {
  for (
    const metodo of ["TRACE", "TRACK", "CONNECT", "trace", "Track", "connect"]
  ) {
    assertEquals(adaptarMetodoParaAplicacao(metodo), METODO_SUBSTITUTO, metodo);
  }
  for (
    const metodo of [
      "GET",
      "HEAD",
      "POST",
      "PUT",
      "PATCH",
      "DELETE",
      "OPTIONS",
      "FOO",
      "PROPFIND",
    ]
  ) {
    assertEquals(adaptarMetodoParaAplicacao(metodo), metodo, metodo);
  }
  new Request("http://exemplo.invalid/", { method: METODO_SUBSTITUTO });
});

Deno.test("TRACE, TRACK e CONNECT no servidor real dão 405 em rota existente e 404 fora dela, com CORS, nunca 500", async () => {
  const servidor = await iniciarServidorDeTeste();
  try {
    const porta = Number(new URL(servidor.origem).port);
    const casos: [string, string, string][] = [
      ["TRACE /api/v1/orders HTTP/1.1", "405", "get, head, post, options"],
      [
        "TRACK /api/v1/orders/1 HTTP/1.1",
        "405",
        "get, head, put, patch, delete, options",
      ],
      ["trace /api/v1/orders HTTP/1.1", "405", "get, head, post, options"],
      ["TRACE /api/v1/products HTTP/1.1", "405", "get, head, post, options"],
      [
        "TRACE /api/v1/users/1 HTTP/1.1",
        "405",
        "get, head, put, patch, delete, options",
      ],
      ["TRACE /api/v1/sessions HTTP/1.1", "405", "post, options"],
      ["TRACE /api/v1/inexistente HTTP/1.1", "404", ""],
      ["CONNECT 127.0.0.1:80 HTTP/1.1", "404", ""],
    ];
    for (const [linha, status, allow] of casos) {
      const resposta = await enviarCru(porta, linha);
      assert(
        resposta.linhaStatus.includes(` ${status} `),
        `${linha}: ${resposta.linhaStatus}`,
      );
      assert(
        resposta.cabecalhos.includes("access-control-allow-origin: *"),
        linha,
      );
      if (allow.length > 0) {
        assert(
          resposta.cabecalhos.includes(`allow: ${allow}`),
          `${linha}: ${resposta.cabecalhos}`,
        );
      }
      const corpo = JSON.parse(resposta.corpo);
      assertEquals(Object.keys(corpo), ["mensagem"]);
    }
    const registros = servidor.registros.filter((registro) =>
      registro.tipo === "requisicao"
    );
    assertEquals(registros.filter((registro) => registro.status >= 500), []);
    assert(registros.some((registro) => registro.metodo === "TRACE"));
    assertEquals(
      servidor.registros.filter((registro) =>
        registro.tipo === "sistema" && registro.nivel === "erro"
      ),
      [],
    );
  } finally {
    await servidor.encerrar();
  }
});
