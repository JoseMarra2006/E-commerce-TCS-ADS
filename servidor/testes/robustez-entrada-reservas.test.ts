import "./auxiliares/vigia-arquivos-reais.ts";
import { assert, assertEquals, assertNotEquals } from "@std/assert";
import { verificarRespostaErro } from "./auxiliares/conformidade.ts";
import {
  type AmbienteRotasReservas,
  comAmbienteRotasReservas,
  criarProdutoPeloAdm,
  INICIO_MS,
  MSG_ID_RESERVA,
  MSG_SEM_PERMISSAO,
  PRODUTOS,
  reservar,
  RESERVAS,
  verificarCorpoReserva,
} from "./auxiliares/ambiente-rotas-reservas.ts";
import { verificarCors } from "./auxiliares/conformidade.ts";

interface Resultado {
  status: number;
  texto: string;
}

async function enviarBruto(
  ambiente: AmbienteRotasReservas,
  metodo: string,
  caminho: string,
  token: string | undefined,
  corpo?: string,
  cabecalhosExtras: Record<string, string> = {
    "Content-Type": "application/json",
  },
): Promise<Resultado> {
  const cabecalhos: Record<string, string> = { ...cabecalhosExtras };
  if (token !== undefined) {
    cabecalhos["Authorization"] = `Bearer ${token}`;
  }
  const resposta = await ambiente.app.request(caminho, {
    method: metodo,
    headers: cabecalhos,
    body: corpo,
  });
  verificarCors(resposta);
  return { status: resposta.status, texto: await resposta.text() };
}

function aninhar(profundidade: number): string {
  return '{"a":'.repeat(profundidade) + "1" + "}".repeat(profundidade);
}

Deno.test("corpos malformados em POST /orders têm o mesmo status de POST /products e nunca 500", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const casos: [string, string][] = [
      ["vazio", ""],
      ["espaços", "   "],
      ["JSON quebrado", '{"produtoId": 1,'],
      ["array", "[]"],
      ["null", "null"],
      ["texto puro", "reservar"],
      ["texto JSON", '"reservar"'],
      ["número", "42"],
      ["aninhado 200 níveis", aninhar(200)],
      ["aninhado 100.000 níveis", aninhar(100_000)],
      ["inválido de 2 MB", "{" + "x".repeat(2 * 1024 * 1024)],
    ];
    for (const [nome, corpo] of casos) {
      const reserva = await enviarBruto(
        ambiente,
        "POST",
        RESERVAS,
        ambiente.ana.token,
        corpo,
      );
      const produto = await enviarBruto(
        ambiente,
        "POST",
        PRODUTOS,
        ambiente.adm.token,
        corpo,
      );
      assertEquals(reserva.status, produto.status, nome);
      assertEquals(reserva.status, 400, nome);
    }
  });
});

Deno.test("formatos equivalentes válidos e inválidos dão o mesmo resultado em /orders e em /products", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const estoque = await criarProdutoPeloAdm(ambiente, 1000, "Estoque farto");
    const id = estoque.id;
    const produtoValido = '"nome": "Boné", "descricao": "", "quantidade": 1';
    const reservaValida = `"produtoId": ${id}, "quantidade": 1`;
    const grande = "y".repeat(2 * 1024 * 1024);
    const casos: [string, string, string, number][] = [
      [
        "campo desconhecido aninhado fundo",
        `{${reservaValida}, "x": ${aninhar(200)}}`,
        `{${produtoValido}, "x": ${aninhar(200)}}`,
        201,
      ],
      [
        "campo desconhecido de 2 MB",
        `{${reservaValida}, "x": "${grande}"}`,
        `{${produtoValido}, "x": "${grande}"}`,
        201,
      ],
      [
        "chave repetida, a última válida",
        `{"produtoId": "x", ${reservaValida}}`,
        `{"nome": 5, ${produtoValido}}`,
        201,
      ],
      [
        "chave repetida, a última inválida",
        `{${reservaValida}, "quantidade": "1"}`,
        `{${produtoValido}, "quantidade": "1"}`,
        400,
      ],
      [
        "escapes unicode nas chaves",
        `{"\\u0070rodutoId": ${id}, "\\u0071uantidade": 1}`,
        `{"\\u006eome": "Bon\\u00e9", "descricao": "", "\\u0071uantidade": 1}`,
        201,
      ],
      ["BOM no início", `﻿{${reservaValida}}`, `﻿{${produtoValido}}`, 400],
    ];
    for (const [nome, corpoReserva, corpoProduto, esperado] of casos) {
      const reserva = await enviarBruto(
        ambiente,
        "POST",
        RESERVAS,
        ambiente.ana.token,
        corpoReserva,
      );
      const produto = await enviarBruto(
        ambiente,
        "POST",
        PRODUTOS,
        ambiente.adm.token,
        corpoProduto,
      );
      assertEquals(
        [reserva.status, produto.status],
        [esperado, esperado],
        nome,
      );
    }
    for (
      const tipo of [
        undefined,
        "text/plain",
        "application/x-www-form-urlencoded",
        "application/json; charset=utf-8",
      ]
    ) {
      const cabecalhos: Record<string, string> = tipo === undefined
        ? {}
        : { "Content-Type": tipo };
      const reserva = await enviarBruto(
        ambiente,
        "POST",
        RESERVAS,
        ambiente.ana.token,
        `{${reservaValida}}`,
        cabecalhos,
      );
      const produto = await enviarBruto(
        ambiente,
        "POST",
        PRODUTOS,
        ambiente.adm.token,
        `{${produtoValido}}`,
        cabecalhos,
      );
      assertEquals(
        [reserva.status, produto.status],
        [201, 201],
        `Content-Type ${tipo}`,
      );
    }
  });
});

Deno.test("valores extremos de produtoId e quantidade dão 400 (ou o resultado previsto pelo critério de 1.0 e 1e3), nunca 500", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const id = ambiente.produto.id;
    const casos: [string, string, number][] = [
      [
        "produtoId 9007199254740993",
        `{"produtoId": 9007199254740993, "quantidade": 1}`,
        400,
      ],
      ["produtoId 1e400", `{"produtoId": 1e400, "quantidade": 1}`, 400],
      ["produtoId -1e400", `{"produtoId": -1e400, "quantidade": 1}`, 400],
      ['produtoId "1"', `{"produtoId": "1", "quantidade": 1}`, 400],
      ["produtoId true", `{"produtoId": true, "quantidade": 1}`, 400],
      ["produtoId []", `{"produtoId": [], "quantidade": 1}`, 400],
      ["produtoId {}", `{"produtoId": {}, "quantidade": 1}`, 400],
      ["produtoId 0.5", `{"produtoId": 0.5, "quantidade": 1}`, 400],
      ['produtoId "NaN"', `{"produtoId": "NaN", "quantidade": 1}`, 400],
      [
        'produtoId "Infinity"',
        `{"produtoId": "Infinity", "quantidade": 1}`,
        400,
      ],
      [
        "quantidade 9007199254740993",
        `{"produtoId": ${id}, "quantidade": 9007199254740993}`,
        400,
      ],
      ["quantidade 1e400", `{"produtoId": ${id}, "quantidade": 1e400}`, 400],
      ["quantidade -1e400", `{"produtoId": ${id}, "quantidade": -1e400}`, 400],
      ['quantidade "1"', `{"produtoId": ${id}, "quantidade": "1"}`, 400],
      ["quantidade true", `{"produtoId": ${id}, "quantidade": true}`, 400],
      ["quantidade []", `{"produtoId": ${id}, "quantidade": []}`, 400],
      ["quantidade {}", `{"produtoId": ${id}, "quantidade": {}}`, 400],
      ["quantidade 0.5", `{"produtoId": ${id}, "quantidade": 0.5}`, 400],
      ['quantidade "NaN"', `{"produtoId": ${id}, "quantidade": "NaN"}`, 400],
      ["produtoId 1e3 inexistente", `{"produtoId": 1e3, "quantidade": 1}`, 404],
      [
        "quantidade 1e3 acima do estoque",
        `{"produtoId": ${id}, "quantidade": 1e3}`,
        409,
      ],
      ["1.0 nos dois campos", `{"produtoId": ${id}.0, "quantidade": 1.0}`, 201],
    ];
    for (const [nome, corpo, esperado] of casos) {
      const resposta = await enviarBruto(
        ambiente,
        "POST",
        RESERVAS,
        ambiente.ana.token,
        corpo,
      );
      assertEquals(resposta.status, esperado, nome);
    }
    const criada = await reservar(ambiente, ambiente.ana, id, 1);
    for (
      const valor of [
        "9007199254740993",
        "1e400",
        '"2"',
        "0.5",
        "[]",
        "{}",
        "true",
        "null",
      ]
    ) {
      for (const metodo of ["PUT", "PATCH"]) {
        const resposta = await enviarBruto(
          ambiente,
          metodo,
          `${RESERVAS}/${criada.id}`,
          ambiente.ana.token,
          `{"quantidade": ${valor}}`,
        );
        assertEquals(resposta.status, 400, `${metodo} ${valor}`);
      }
    }
  });
});

Deno.test("ids de URL hostis em /orders/{id} recebem a mesma classificação que em /products/{id}, nunca 500", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const ids = [
      "abc",
      "1.5",
      "0",
      "-1",
      "01",
      "1e3",
      "%D9%A3",
      "%00",
      "9".repeat(400),
      "%2e%2e",
      "999999",
      "%20",
      "1%2F2",
    ];
    for (const id of ids) {
      for (const metodo of ["GET", "PUT", "PATCH", "DELETE"]) {
        const corpoReserva = metodo === "PUT" || metodo === "PATCH"
          ? '{"quantidade": 1}'
          : undefined;
        const corpoProduto = metodo === "PUT"
          ? '{"nome": "Boné", "descricao": "", "quantidade": 1}'
          : metodo === "PATCH"
          ? '{"quantidade": 1}'
          : undefined;
        const reserva = await enviarBruto(
          ambiente,
          metodo,
          `${RESERVAS}/${id}`,
          ambiente.ana.token,
          corpoReserva,
        );
        const produto = await enviarBruto(
          ambiente,
          metodo,
          `${PRODUTOS}/${id}`,
          ambiente.adm.token,
          corpoProduto,
        );
        const contexto = `${metodo} ${id}`;
        assertNotEquals(reserva.status, 500, contexto);
        const mensagemProduto = produto.texto.length > 0
          ? JSON.parse(produto.texto).mensagem
          : undefined;
        if (produto.status === 400) {
          assertEquals(reserva.status, 400, contexto);
          assertEquals(
            JSON.parse(reserva.texto).mensagem,
            MSG_ID_RESERVA,
            contexto,
          );
        } else if (
          produto.status < 300 || mensagemProduto === "Produto não encontrado."
        ) {
          assertEquals(reserva.status, 403, contexto);
          assertEquals(
            JSON.parse(reserva.texto).mensagem,
            MSG_SEM_PERMISSAO,
            contexto,
          );
        } else {
          assertEquals([reserva.status, reserva.texto], [
            produto.status,
            produto.texto,
          ], contexto);
        }
      }
    }
  });
});

Deno.test("HEAD, OPTIONS com cabeçalhos estranhos, barra final e barra dupla seguem o padrão das outras rotas", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const cabeca = await enviarBruto(
      ambiente,
      "HEAD",
      RESERVAS,
      ambiente.ana.token,
    );
    assertEquals([cabeca.status, cabeca.texto], [200, ""]);
    const cabecaSemToken = await enviarBruto(
      ambiente,
      "HEAD",
      RESERVAS,
      undefined,
    );
    assertEquals(cabecaSemToken.status, 401);
    const cabecaProduto = await enviarBruto(
      ambiente,
      "HEAD",
      PRODUTOS,
      undefined,
    );
    assertEquals(cabecaSemToken.status, cabecaProduto.status);

    for (const caminho of [RESERVAS, `${RESERVAS}/1`, `${RESERVAS}/abc/`]) {
      const opcoes = await enviarBruto(
        ambiente,
        "OPTIONS",
        caminho,
        undefined,
        undefined,
        {
          Origin: "https://site-estranho.invalid",
          "Access-Control-Request-Method": "DELETE",
          "Access-Control-Request-Headers": "X-Qualquer, Authorization",
          "X-Cabecalho-Estranho": "áéí",
        },
      );
      assertEquals([opcoes.status, opcoes.texto], [204, ""], caminho);
    }

    for (const sufixo of ["/", "//1", "//", "/1//"]) {
      const reserva = await enviarBruto(
        ambiente,
        "GET",
        `${RESERVAS}${sufixo}`,
        ambiente.ana.token,
      );
      const produto = await enviarBruto(
        ambiente,
        "GET",
        `${PRODUTOS}${sufixo}`,
        ambiente.ana.token,
      );
      assertNotEquals(reserva.status, 500, sufixo);
      const classe = (status: number) =>
        status === 404 ? "rota" : status === 400 ? "id" : "ok";
      assertEquals(classe(reserva.status), classe(produto.status), sufixo);
    }
  });
});

Deno.test("cabeçalhos de autenticação ruins dão 401 com a mesma mensagem de /products e CORS", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const sessaoEncerrada = await enviarBruto(
      ambiente,
      "DELETE",
      `/api/v1/sessions/${ambiente.bia.sessaoId}`,
      ambiente.bia.token,
    );
    assertEquals(sessaoEncerrada.status, 204);
    const remocao = await enviarBruto(
      ambiente,
      "DELETE",
      `/api/v1/users/${ambiente.ana.id}`,
      ambiente.adm.token,
    );
    assertEquals(remocao.status, 204);
    const cabecalhos: string[] = [
      "",
      "Bearer",
      "Bearer ",
      "Bearer  abc",
      "Bearer abc def",
      "bearer abc",
      "Basic YWRtOmFkbWluMTIz",
      "Token abc",
      "Bearer abc.def.ghi",
      `Bearer ${ambiente.bia.token}`,
      `Bearer ${ambiente.ana.token}`,
      `Bearer ${ambiente.adm.token} extra`,
    ];
    for (const valor of cabecalhos) {
      const pedir = async (caminho: string) => {
        const resposta = await ambiente.app.request(caminho, {
          headers: { Authorization: valor },
        });
        verificarCors(resposta);
        return { status: resposta.status, corpo: await resposta.json() };
      };
      const reserva = await pedir(RESERVAS);
      const produto = await pedir(PRODUTOS);
      assertEquals(reserva.status, 401, JSON.stringify(valor));
      assertEquals(reserva, produto, JSON.stringify(valor));
    }
  });
});

Deno.test("nenhuma resposta de /orders vaza e-mail, senha ou id de usuário, e os campos são exatamente os do protocolo", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const textos: string[] = [];
    const registrar = async (
      metodo: string,
      caminho: string,
      token: string,
      corpo?: unknown,
    ) => {
      const resposta = await enviarBruto(
        ambiente,
        metodo,
        caminho,
        token,
        corpo === undefined ? undefined : JSON.stringify(corpo),
      );
      textos.push(resposta.texto);
      return resposta;
    };
    const daAna = await reservar(
      ambiente,
      ambiente.ana,
      ambiente.produto.id,
      9,
    );
    await registrar("GET", RESERVAS, ambiente.ana.token);
    await registrar("GET", `${RESERVAS}/${daAna.id}`, ambiente.ana.token);
    await registrar("GET", `${RESERVAS}/${daAna.id}`, ambiente.bia.token);
    await registrar("POST", RESERVAS, ambiente.bia.token, {
      produtoId: ambiente.produto.id,
      quantidade: 5,
    });
    await registrar("PATCH", `${RESERVAS}/${daAna.id}`, ambiente.ana.token, {
      quantidade: 11,
    });
    await registrar("PUT", `${RESERVAS}/${daAna.id}`, ambiente.adm.token, {
      quantidade: 1,
    });
    await registrar("DELETE", `${RESERVAS}/${daAna.id}`, ambiente.bia.token);
    const reservaBia = await registrar("POST", RESERVAS, ambiente.bia.token, {
      produtoId: ambiente.produto.id,
      quantidade: 1,
    });
    assertEquals(reservaBia.status, 201);

    for (const texto of textos) {
      for (
        const proibido of [
          "ana@exemplo.com",
          "bia@exemplo.com",
          "adm@teste.com",
          "senha",
          "usuario",
          "email",
          "admin",
        ]
      ) {
        assertEquals(
          texto.includes(proibido),
          false,
          `${proibido} em ${texto}`,
        );
      }
    }
    for (const texto of textos.filter((item) => item.startsWith('{"id"'))) {
      verificarCorpoReserva(JSON.parse(texto));
    }
    const lista = JSON.parse(textos[0]);
    assert(Array.isArray(lista));
    for (const item of lista) {
      verificarCorpoReserva(item);
    }
  });
});

Deno.test("o 403 é idêntico para reserva de outro, inexistente, expirada e cancelada; o ADM tem o mesmo acesso de qualquer usuário", async () => {
  await comAmbienteRotasReservas(async (ambiente) => {
    const daBia = await reservar(
      ambiente,
      ambiente.bia,
      ambiente.produto.id,
      1,
    );
    const cancelada = await reservar(
      ambiente,
      ambiente.ana,
      ambiente.produto.id,
      1,
    );
    const apagar = await enviarBruto(
      ambiente,
      "DELETE",
      `${RESERVAS}/${cancelada.id}`,
      ambiente.ana.token,
    );
    assertEquals(apagar.status, 204);
    const expirada = await reservar(
      ambiente,
      ambiente.ana,
      ambiente.produto.id,
      1,
    );
    ambiente.relogio.agoraMs = INICIO_MS + 180_000;
    const daBiaAtiva = await reservar(
      ambiente,
      ambiente.bia,
      ambiente.produto.id,
      1,
    );

    const respostas: Resultado[] = [];
    for (
      const id of [daBiaAtiva.id, 999999, expirada.id, cancelada.id, daBia.id]
    ) {
      respostas.push(
        await enviarBruto(
          ambiente,
          "GET",
          `${RESERVAS}/${id}`,
          ambiente.ana.token,
        ),
      );
    }
    for (const resposta of respostas) {
      assertEquals(resposta, respostas[0]);
    }
    await verificarRespostaErro(
      await ambiente.app.request(`${RESERVAS}/${daBiaAtiva.id}`, {
        headers: { Authorization: `Bearer ${ambiente.adm.token}` },
      }),
      403,
      MSG_SEM_PERMISSAO,
    );
    const daAdm = await reservar(
      ambiente,
      ambiente.adm,
      ambiente.produto.id,
      1,
    );
    const listaAdm = JSON.parse(
      (await enviarBruto(ambiente, "GET", RESERVAS, ambiente.adm.token)).texto,
    );
    assertEquals(listaAdm.map((item: { id: number }) => item.id), [daAdm.id]);
    const fonte = await Deno.readTextFile(
      new URL("../src/modulos/reservas/rotas-reservas.ts", import.meta.url),
    );
    for (
      const termo of ["exigirAdministrador", "papel", "administrador", "admin"]
    ) {
      assertEquals(fonte.includes(termo), false, termo);
    }
  });
});
