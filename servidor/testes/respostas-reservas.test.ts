import { assertEquals } from "@std/assert";
import { paraRespostaReserva } from "../src/modulos/reservas/respostas-reservas.ts";
import type { ReservaRegistro } from "../src/modulos/reservas/tipos-reservas.ts";
import { verificarCorpoReserva } from "./auxiliares/ambiente-rotas-reservas.ts";

const REGISTRO: ReservaRegistro = {
  id: 12,
  usuarioId: 4,
  produto: {
    id: 7,
    nome: "Camarote Sexta",
    descricao: "Camarote com 4 lugares",
  },
  quantidade: 2,
  criadaEmSegundos: 1795631400,
  expiraEmSegundos: 1795631580,
  criadaEm: "2026-11-25T18:30:00Z",
  expiraEm: "2026-11-25T18:33:00Z",
  tempoRestanteSegundos: 180,
};

Deno.test("OrderResponse tem exatamente os campos do protocolo, na ordem do exemplo", () => {
  const resposta = paraRespostaReserva(REGISTRO);
  assertEquals(
    JSON.stringify(resposta),
    '{"id":12,"produto":{"id":7,"nome":"Camarote Sexta","descricao":"Camarote com 4 lugares"},"quantidade":2,"criadaEm":"2026-11-25T18:30:00Z","expiraEm":"2026-11-25T18:33:00Z","tempoRestanteSegundos":180}',
  );
  verificarCorpoReserva(JSON.parse(JSON.stringify(resposta)));
});

Deno.test("OrderResponse nunca expõe usuarioId nem os instantes em segundos", () => {
  const texto = JSON.stringify(paraRespostaReserva(REGISTRO));
  for (const chave of ["usuarioId", "criadaEmSegundos", "expiraEmSegundos"]) {
    assertEquals(texto.includes(chave), false, chave);
  }
});

Deno.test("OrderResponse aceita tempoRestanteSegundos de 1 a 180 e repassa os dados do produto", () => {
  for (const tempoRestanteSegundos of [1, 90, 180]) {
    const corpo = verificarCorpoReserva(
      JSON.parse(
        JSON.stringify(
          paraRespostaReserva({ ...REGISTRO, tempoRestanteSegundos }),
        ),
      ),
    );
    assertEquals(corpo.tempoRestanteSegundos, tempoRestanteSegundos);
    assertEquals(corpo.produto, REGISTRO.produto);
  }
});
