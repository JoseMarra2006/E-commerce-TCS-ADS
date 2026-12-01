import { assert, assertEquals } from "@std/assert";

const PADRAO_LINHA_CASO = /^\|\s*([A-Z][0-9]{2})\s*\|/gm;
const PADRAO_NOME_TESTE = /Deno\.test\(\s*["'`]([A-Z][0-9]{2}) — /g;

function extrair(texto: string, padrao: RegExp): string[] {
  return Array.from(
    texto.matchAll(padrao),
    (correspondencia) => correspondencia[1],
  );
}

function duplicados(lista: string[]): string[] {
  return lista.filter((item, indice) => lista.indexOf(item) !== indice);
}

Deno.test("cobertura dos 57 casos: cada caso do documento tem exatamente um teste e nenhum teste fala de caso inexistente", async () => {
  const documento = await Deno.readTextFile(
    new URL("../../../protocolo/conformidade-reservas.md", import.meta.url),
  );
  const casos = extrair(documento, PADRAO_LINHA_CASO);
  assertEquals(duplicados(casos), [], "caso repetido no documento");
  assertEquals(casos.length, 57);

  const pasta = new URL("./", import.meta.url);
  const testes: string[] = [];
  for await (const entrada of Deno.readDir(pasta)) {
    if (entrada.isFile && entrada.name.endsWith(".test.ts")) {
      const fonte = await Deno.readTextFile(new URL(entrada.name, pasta));
      testes.push(...extrair(fonte, PADRAO_NOME_TESTE));
    }
  }

  assertEquals(duplicados(testes), [], "caso com mais de um teste");
  assertEquals(
    casos.filter((caso) => !testes.includes(caso)),
    [],
    "caso sem teste",
  );
  assertEquals(
    testes.filter((teste) => !casos.includes(teste)),
    [],
    "teste sem caso",
  );
  assertEquals([...testes].sort(), [...casos].sort());
  assert(testes.length === 57);
});
