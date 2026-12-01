import "../auxiliares/vigia-arquivos-reais.ts";
import { assertEquals } from "@std/assert";
import {
  type AmbienteConformidade,
  comAmbienteConformidade,
  criarReserva,
  definirEstoque,
  exigirCors,
  exigirErro,
  ID_INEXISTENTE,
  pedir,
  type Resultado,
} from "./auxiliar-conformidade.ts";

Deno.test("M01 — OPTIONS em /orders e /orders/{R}, sem token e sem corpo: 204 com os três cabeçalhos CORS", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const criada = await criarReserva(ambiente, ambiente.a, 1);
    for (const caminho of ["/orders", `/orders/${criada.id}`]) {
      const resultado = await pedir(ambiente, "OPTIONS", caminho);
      assertEquals(resultado.status, 204, caminho);
      assertEquals(resultado.texto, "", caminho);
      exigirCors(resultado, caminho);
    }
  });
});

Deno.test("M02 — os casos C11 (401), R02 (403) e C05 (409) trazem os cabeçalhos CORS", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const naoAutorizado = await pedir(ambiente, "POST", "/orders", undefined, {
      produtoId: ambiente.p,
      quantidade: 1,
    });
    exigirErro(naoAutorizado, 401);
    exigirCors(naoAutorizado, "401");
    const criada = await criarReserva(ambiente, ambiente.a, 2);
    const proibido = await pedir(
      ambiente,
      "GET",
      `/orders/${criada.id}`,
      ambiente.b,
    );
    exigirErro(proibido, 403);
    exigirCors(proibido, "403");
    await definirEstoque(ambiente, 3);
    const conflito = await pedir(ambiente, "POST", "/orders", ambiente.a, {
      produtoId: ambiente.p,
      quantidade: 4,
    });
    exigirErro(conflito, 409);
    exigirCors(conflito, "409");
  });
});

Deno.test("M03 — DELETE /orders e POST /orders/{R} com o token de A: 405 com ErroResponse e CORS", async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const criada = await criarReserva(ambiente, ambiente.a, 1);
    const semId = await pedir(ambiente, "DELETE", "/orders", ambiente.a);
    exigirErro(semId, 405);
    exigirCors(semId, "DELETE /orders");
    assertEquals(semId.cabecalhos.get("Allow"), "GET, HEAD, POST, OPTIONS");
    const comId = await pedir(
      ambiente,
      "POST",
      `/orders/${criada.id}`,
      ambiente.a,
      { quantidade: 1 },
    );
    exigirErro(comId, 405);
    exigirCors(comId, "POST /orders/{R}");
    assertEquals(
      comId.cabecalhos.get("Allow"),
      "GET, HEAD, PUT, PATCH, DELETE, OPTIONS",
    );
  });
});

async function errosDosGrupos(
  ambiente: AmbienteConformidade,
): Promise<[string, Resultado, number][]> {
  const erros: [string, Resultado, number][] = [];
  const registrar = async (
    caso: string,
    esperado: number,
    metodo: string,
    caminho: string,
    conta?: string,
    corpo?: unknown,
  ) => {
    erros.push([
      caso,
      await pedir(ambiente, metodo, caminho, conta, corpo),
      esperado,
    ]);
  };
  const { a, b, adm, p } = ambiente;
  await definirEstoque(ambiente, 3);
  await registrar("C05", 409, "POST", "/orders", a.token, {
    produtoId: p,
    quantidade: 4,
  });
  await definirEstoque(ambiente, 10);
  await registrar("C07", 404, "POST", "/orders", a.token, {
    produtoId: ID_INEXISTENTE,
    quantidade: 1,
  });
  await registrar("C08", 400, "POST", "/orders", a.token, {
    produtoId: "7",
    quantidade: 1,
  });
  await registrar("C09", 400, "POST", "/orders", a.token, {
    produtoId: p,
    quantidade: 1000001,
  });
  await registrar("C10", 400, "POST", "/orders", a.token, '{"produtoId": 1,');
  await registrar("C11", 401, "POST", "/orders", undefined, {
    produtoId: p,
    quantidade: 1,
  });
  await registrar("C11", 401, "POST", "/orders", "token-inventado", {
    produtoId: p,
    quantidade: 1,
  });
  await registrar("C12", 400, "POST", "/orders", a.token, {
    produtoId: ID_INEXISTENTE,
    quantidade: 0,
  });
  const criada = await criarReserva(ambiente, a, 2);
  await registrar("R02", 403, "GET", `/orders/${criada.id}`, b.token);
  await registrar("R03", 403, "GET", `/orders/${criada.id}`, adm.token);
  await registrar("R04", 403, "GET", `/orders/${ID_INEXISTENTE}`, a.token);
  await registrar("R05", 400, "GET", "/orders/abc", a.token);
  await registrar("R06", 401, "GET", `/orders/${criada.id}`);
  await registrar("U05", 409, "PATCH", `/orders/${criada.id}`, a.token, {
    quantidade: 11,
  });
  await registrar("U06", 400, "PUT", `/orders/${criada.id}`, a.token, {});
  await registrar("U08", 403, "PUT", `/orders/${criada.id}`, b.token, {
    quantidade: 0,
  });
  await registrar("U09", 403, "PUT", `/orders/${ID_INEXISTENTE}`, a.token, {
    quantidade: 1,
  });
  await registrar("D04", 403, "DELETE", `/orders/${criada.id}`, b.token);
  await registrar("D05", 400, "DELETE", "/orders/abc", a.token);
  await registrar("D05", 401, "DELETE", `/orders/${criada.id}`);
  ambiente.relogio.agoraMs += 180_000;
  await registrar("X02", 403, "GET", `/orders/${criada.id}`, a.token);
  await registrar("X02", 403, "DELETE", `/orders/${criada.id}`, a.token);
  await registrar("E06", 404, "POST", "/orders", a.token, {
    produtoId: ID_INEXISTENTE,
    quantidade: 1,
  });
  await registrar("M03", 405, "DELETE", "/orders", a.token);
  await registrar("M03", 405, "POST", `/orders/${criada.id}`, a.token, {
    quantidade: 1,
  });
  return erros;
}

Deno.test('M04 — todo erro dos grupos anteriores tem o corpo {"mensagem": "texto"}', async () => {
  await comAmbienteConformidade(async (ambiente) => {
    const erros = await errosDosGrupos(ambiente);
    assertEquals(erros.length, 25);
    for (const [caso, resultado, esperado] of erros) {
      exigirErro(resultado, esperado, caso);
      exigirCors(resultado, caso);
    }
  });
});
