import { assertEquals, assertThrows } from "@std/assert";
import {
  calcularExpiraEm,
  calcularLimiteAtividade,
  calcularTempoRestanteSegundos,
  DURACAO_RESERVA_SEGUNDOS,
  formatarInstanteUtc,
  reservaEstaAtiva,
  truncarParaSegundo,
} from "../src/modulos/reservas/tempo-reservas.ts";

const BASE_MS = Date.UTC(2026, 10, 25, 18, 30, 0, 0);
const BASE_S = BASE_MS / 1000;

Deno.test("duração da reserva é de 180 segundos fixos", () => {
  assertEquals(DURACAO_RESERVA_SEGUNDOS, 180);
});

Deno.test("truncarParaSegundo descarta os milissegundos sem arredondar para cima", () => {
  assertEquals(truncarParaSegundo(BASE_MS), BASE_S);
  assertEquals(truncarParaSegundo(BASE_MS + 1), BASE_S);
  assertEquals(truncarParaSegundo(BASE_MS + 500), BASE_S);
  assertEquals(truncarParaSegundo(BASE_MS + 999), BASE_S);
  assertEquals(truncarParaSegundo(BASE_MS + 1000), BASE_S + 1);
});

Deno.test("calcularExpiraEm soma exatamente 180 segundos", () => {
  assertEquals(calcularExpiraEm(BASE_S), BASE_S + 180);
});

Deno.test("reservaEstaAtiva: ativa até um milissegundo antes de expiraEm e expirada no próprio instante", () => {
  const expira = calcularExpiraEm(BASE_S);
  assertEquals(reservaEstaAtiva(expira, BASE_MS), true);
  assertEquals(reservaEstaAtiva(expira, expira * 1000 - 1), true);
  assertEquals(reservaEstaAtiva(expira, expira * 1000), false);
  assertEquals(reservaEstaAtiva(expira, expira * 1000 + 1), false);
});

Deno.test("calcularLimiteAtividade concorda com reservaEstaAtiva em toda a fronteira", () => {
  const expira = calcularExpiraEm(BASE_S);
  for (let deslocamento = -2000; deslocamento <= 2000; deslocamento += 1) {
    const agora = expira * 1000 + deslocamento;
    assertEquals(
      expira > calcularLimiteAtividade(agora),
      reservaEstaAtiva(expira, agora),
      `deslocamento ${deslocamento}`,
    );
  }
});

Deno.test("tempoRestanteSegundos é 180 na criação em qualquer milissegundo do segundo", () => {
  for (let milissegundo = 0; milissegundo < 1000; milissegundo++) {
    const agora = BASE_MS + milissegundo;
    const expira = calcularExpiraEm(truncarParaSegundo(agora));
    assertEquals(calcularTempoRestanteSegundos(expira, agora), 180);
  }
});

Deno.test("tempoRestanteSegundos é 1 no último instante e fica entre 1 e 180 enquanto ativa", () => {
  const expira = calcularExpiraEm(BASE_S);
  assertEquals(calcularTempoRestanteSegundos(expira, expira * 1000 - 1), 1);
  assertEquals(calcularTempoRestanteSegundos(expira, expira * 1000 - 1000), 1);
  assertEquals(calcularTempoRestanteSegundos(expira, expira * 1000 - 1001), 2);
  for (let agora = BASE_MS; agora < expira * 1000; agora += 7) {
    const restante = calcularTempoRestanteSegundos(expira, agora);
    if (restante < 1 || restante > 180) {
      throw new Error(`restante ${restante} fora de 1 a 180 em ${agora}`);
    }
  }
});

Deno.test("tempoRestanteSegundos nunca passa de 180 e vale 0 depois de expirar", () => {
  const expira = calcularExpiraEm(BASE_S);
  assertEquals(calcularTempoRestanteSegundos(expira, BASE_MS - 5000), 180);
  assertEquals(calcularTempoRestanteSegundos(expira, expira * 1000), 0);
  assertEquals(calcularTempoRestanteSegundos(expira, expira * 1000 + 9000), 0);
});

Deno.test("formatarInstanteUtc usa AAAA-MM-DDTHH:MM:SSZ, sem frações, em UTC", () => {
  const padrao = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
  assertEquals(formatarInstanteUtc(BASE_S), "2026-11-25T18:30:00Z");
  assertEquals(formatarInstanteUtc(BASE_S + 180), "2026-11-25T18:33:00Z");
  assertEquals(formatarInstanteUtc(0), "1970-01-01T00:00:00Z");
  assertEquals(padrao.test(formatarInstanteUtc(BASE_S + 7)), true);
});

Deno.test("formatarInstanteUtc atravessa a virada de dia e de ano", () => {
  const virada = Date.UTC(2026, 11, 31, 23, 58, 30) / 1000;
  assertEquals(formatarInstanteUtc(virada), "2026-12-31T23:58:30Z");
  assertEquals(
    formatarInstanteUtc(calcularExpiraEm(virada)),
    "2027-01-01T00:01:30Z",
  );
  const viradaDia = Date.UTC(2026, 1, 28, 23, 59, 0) / 1000;
  assertEquals(
    formatarInstanteUtc(calcularExpiraEm(viradaDia)),
    "2026-03-01T00:02:00Z",
  );
});

Deno.test("formatarInstanteUtc recusa instante não inteiro ou fora de 0000 a 9999", () => {
  assertThrows(() => formatarInstanteUtc(1.5));
  assertThrows(() => formatarInstanteUtc(Number.NaN));
  assertThrows(() => formatarInstanteUtc(Date.UTC(10000, 0, 1) / 1000));
});

Deno.test("as funções dependem só do relógio injetado, não do relógio real", () => {
  const passado = Date.UTC(2001, 0, 1, 0, 0, 0, 250);
  const criada = truncarParaSegundo(passado);
  const expira = calcularExpiraEm(criada);
  assertEquals(formatarInstanteUtc(criada), "2001-01-01T00:00:00Z");
  assertEquals(reservaEstaAtiva(expira, passado + 90_000), true);
  assertEquals(calcularTempoRestanteSegundos(expira, passado + 90_000), 90);
  assertEquals(reservaEstaAtiva(expira, Date.now()), false);
});
