import "./auxiliares/vigia-arquivos-reais.ts";
import { assert, assertEquals } from "@std/assert";
import {
  CentralEstoqueAoVivo,
  type EventoEstoqueAoVivo,
  type InstantaneoEstoque,
  type LoteMovimentacoes,
} from "../src/estoque/central-estoque.ts";
import type {
  LeituraEstoque,
  LinhaEstoque,
} from "../src/estoque/consulta-estoque.ts";
import type { ContadoresReservas } from "../src/estoque/contadores-reservas.ts";

interface Tarefa {
  quando: number;
  ordem: number;
  executar: () => void;
  cancelada: boolean;
}

class TempoFalso {
  agora = 0;
  private ordem = 0;
  readonly tarefas: Tarefa[] = [];

  agendar = (executar: () => void, atrasoMs: number): () => void => {
    const tarefa: Tarefa = {
      quando: this.agora + Math.max(0, atrasoMs),
      ordem: this.ordem++,
      executar,
      cancelada: false,
    };
    this.tarefas.push(tarefa);
    return () => {
      tarefa.cancelada = true;
    };
  };

  pendentes(): number {
    return this.tarefas.filter((tarefa) => !tarefa.cancelada).length;
  }

  avancar(ms: number): void {
    const fim = this.agora + ms;
    while (true) {
      const proxima = this.tarefas
        .filter((tarefa) => !tarefa.cancelada && tarefa.quando <= fim)
        .sort((a, b) => a.quando - b.quando || a.ordem - b.ordem)[0];
      if (proxima === undefined) {
        break;
      }
      proxima.cancelada = true;
      this.agora = proxima.quando;
      proxima.executar();
    }
    this.agora = fim;
  }
}

function linha(id: number, total: number, reservado: number): LinhaEstoque {
  return {
    id,
    nome: `Produto ${id}`,
    total,
    reservado,
    disponivel: total - reservado,
    reservas: reservado > 0 ? 1 : 0,
  };
}

function leituraDe(linhas: LinhaEstoque[]): LeituraEstoque {
  const estoqueTotal = linhas.reduce((soma, item) => soma + item.total, 0);
  const unidadesReservadas = linhas.reduce(
    (soma, item) => soma + item.reservado,
    0,
  );
  return {
    produtos: linhas,
    totais: {
      produtos: linhas.length,
      estoqueTotal,
      unidadesReservadas,
      disponivel: estoqueTotal - unidadesReservadas,
      reservasAtivas: linhas.reduce((soma, item) => soma + item.reservas, 0),
    },
  };
}

interface Cenario {
  tempo: TempoFalso;
  central: CentralEstoqueAoVivo;
  banco: { linhas: LinhaEstoque[]; falhar: boolean };
  leituras: () => number;
  agoras: number[];
}

function criarCenario(linhas: LinhaEstoque[] = [linha(1, 10, 0)]): Cenario {
  const tempo = new TempoFalso();
  const banco = { linhas, falhar: false };
  let leituras = 0;
  const agoras: number[] = [];
  const central = new CentralEstoqueAoVivo({
    cronometro: () => tempo.agora,
    relogio: () => 1_700_000_000_000 + tempo.agora,
    agendar: tempo.agendar,
  });
  central.ativar((agoraMs) => {
    leituras++;
    agoras.push(agoraMs);
    if (banco.falhar) {
      throw new Error("falha simulada");
    }
    return leituraDe(banco.linhas.map((item) => ({ ...item })));
  });
  return { tempo, central, banco, leituras: () => leituras, agoras };
}

function coletar(central: CentralEstoqueAoVivo) {
  const eventos: EventoEstoqueAoVivo[] = [];
  const cancelar = central.inscrever((evento) => eventos.push(evento));
  const estoques = () =>
    eventos.flatMap((evento) =>
      evento.tipo === "estoque" ? [evento.instantaneo] : []
    );
  const lotes = () =>
    eventos.flatMap((evento) =>
      evento.tipo === "movimentacoes" ? [evento.lote] : []
    );
  const contadores = () =>
    eventos.flatMap((evento) =>
      evento.tipo === "concorrencia" ? [evento.contadores] : []
    );
  return { eventos, cancelar, estoques, lotes, contadores };
}

function ultimo<T>(lista: T[]): T {
  const item = lista.at(-1);
  if (item === undefined) {
    throw new Error("lista vazia");
  }
  return item;
}

Deno.test("C0: sem cliente SSE conectado, sinais são ignorados sem nenhuma consulta e sem temporizador", () => {
  const { tempo, central, leituras } = criarCenario();
  for (let indice = 0; indice < 50; indice++) {
    central.sinalizar();
  }
  central.contabilizar("POST", "/api/v1/orders", 201);
  tempo.avancar(10_000);
  assertEquals(leituras(), 0);
  assertEquals(tempo.pendentes(), 0);
  assertEquals(central.obterEstatisticas().sinaisIgnorados, 50);
  assertEquals(central.obterContadores().reservasAceitas, 1);
});

Deno.test("C1: o primeiro cliente provoca uma leitura imediata e recebe o estado atual por obterInstantaneo", () => {
  const { central, leituras } = criarCenario([linha(1, 10, 3)]);
  const cliente = coletar(central);
  assertEquals(leituras(), 1);
  assertEquals(cliente.estoques(), []);
  const atual = central.obterInstantaneo();
  assertEquals(atual.estado, "disponivel");
  assertEquals(atual.produtos, [linha(1, 10, 3)]);
  assertEquals(atual.sequencia, 1);
  cliente.cancelar();
});

Deno.test("C2: debounce de 100 ms depois do último sinal", () => {
  const { tempo, central, banco, leituras } = criarCenario();
  const cliente = coletar(central);
  banco.linhas = [linha(1, 10, 1)];
  central.sinalizar();
  tempo.avancar(60);
  central.sinalizar();
  tempo.avancar(99);
  assertEquals(leituras(), 1);
  tempo.avancar(1);
  assertEquals(leituras(), 2);
  assertEquals(ultimo(cliente.estoques()).produtos[0].reservado, 1);
  cliente.cancelar();
});

Deno.test("C3: sob rajada contínua, uma leitura a cada no máximo 250 ms, e o último estado sempre chega", () => {
  const { tempo, central, banco } = criarCenario();
  const cliente = coletar(central);
  const momentos: number[] = [];
  central.inscrever((evento) => {
    if (evento.tipo === "estoque") {
      momentos.push(tempo.agora);
    }
  });
  for (let passo = 1; passo <= 100; passo++) {
    banco.linhas = [linha(1, 1000, passo)];
    central.sinalizar();
    tempo.avancar(20);
  }
  tempo.avancar(500);
  assert(momentos.length >= 7, `eventos: ${momentos.length}`);
  assert(momentos.length <= 10, `eventos: ${momentos.length}`);
  for (let indice = 1; indice < momentos.length; indice++) {
    assert(momentos[indice] - momentos[indice - 1] <= 260, String(momentos));
    assert(momentos[indice] - momentos[indice - 1] >= 100, String(momentos));
  }
  assertEquals(ultimo(cliente.estoques()).produtos[0].reservado, 100);
  assert(cliente.lotes().some((lote) => lote.agrupadas));
  cliente.cancelar();
});

Deno.test("C4: só emite quando o instantâneo muda, com sequência estritamente crescente", () => {
  const { tempo, central, banco, leituras } = criarCenario();
  const cliente = coletar(central);
  for (let passo = 0; passo < 5; passo++) {
    central.sinalizar();
    tempo.avancar(150);
  }
  assertEquals(leituras(), 6);
  assertEquals(cliente.estoques(), []);
  banco.linhas = [linha(1, 10, 2)];
  central.sinalizar();
  tempo.avancar(150);
  banco.linhas = [linha(1, 10, 2), linha(2, 4, 0)];
  central.sinalizar();
  tempo.avancar(150);
  const sequencias = cliente.estoques().map((item) => item.sequencia);
  assertEquals(sequencias.length, 2);
  assert(sequencias[0] < sequencias[1]);
  assertEquals(sequencias[0], central.obterInstantaneo().sequencia - 1);
  cliente.cancelar();
});

Deno.test("C5: com reservas ativas e cliente conectado, relê a cada 1 s; sem reservas ou sem cliente, para", () => {
  const { tempo, central, banco, leituras } = criarCenario([linha(1, 10, 2)]);
  const cliente = coletar(central);
  assertEquals(leituras(), 1);
  tempo.avancar(3000);
  assertEquals(leituras(), 4);
  banco.linhas = [linha(1, 10, 0)];
  tempo.avancar(1000);
  assertEquals(leituras(), 5);
  assertEquals(ultimo(cliente.estoques()).totais.reservasAtivas, 0);
  tempo.avancar(5000);
  assertEquals(leituras(), 5);
  banco.linhas = [linha(1, 10, 1)];
  central.sinalizar();
  tempo.avancar(100);
  assertEquals(leituras(), 6);
  tempo.avancar(2000);
  assertEquals(leituras(), 8);
  cliente.cancelar();
  assertEquals(tempo.pendentes(), 0);
  tempo.avancar(5000);
  assertEquals(leituras(), 8);
});

Deno.test("C6: o relógio passado ao leitor é o relógio do sistema injetado", () => {
  const { tempo, central, agoras } = criarCenario([linha(1, 10, 2)]);
  const cliente = coletar(central);
  tempo.avancar(1000);
  assertEquals(agoras, [1_700_000_000_000, 1_700_000_001_000]);
  cliente.cancelar();
});

Deno.test("C7: reconexão recebe o estado atual mesmo depois de um período sem clientes", () => {
  const { tempo, central, banco, leituras } = criarCenario([linha(1, 10, 0)]);
  const primeiro = coletar(central);
  primeiro.cancelar();
  banco.linhas = [linha(1, 10, 7)];
  central.sinalizar();
  tempo.avancar(1000);
  assertEquals(leituras(), 1);
  const segundo = coletar(central);
  assertEquals(leituras(), 2);
  assertEquals(central.obterInstantaneo().produtos[0].reservado, 7);
  segundo.cancelar();
});

Deno.test("C8: no máximo 10 eventos de estoque por segundo com sinais e expiração juntos", () => {
  const { tempo, central, banco } = criarCenario([linha(1, 100000, 1)]);
  const cliente = coletar(central);
  for (let passo = 2; passo <= 500; passo++) {
    banco.linhas = [linha(1, 100000, passo)];
    central.sinalizar();
    tempo.avancar(4);
  }
  tempo.avancar(1000);
  const quantidade = cliente.estoques().length;
  assert(quantidade <= 2 * 10 + 1, `eventos: ${quantidade}`);
  assertEquals(ultimo(cliente.estoques()).produtos[0].reservado, 500);
  cliente.cancelar();
});

Deno.test("C9: falha na leitura vira indisponível e a próxima leitura boa volta a disponível", () => {
  const { tempo, central, banco } = criarCenario([linha(1, 10, 0)]);
  const cliente = coletar(central);
  banco.falhar = true;
  central.sinalizar();
  tempo.avancar(100);
  assertEquals(ultimo(cliente.estoques()).estado, "indisponivel");
  banco.falhar = false;
  banco.linhas = [linha(1, 10, 1)];
  central.sinalizar();
  tempo.avancar(100);
  const atual = ultimo(cliente.estoques());
  assertEquals(atual.estado, "disponivel");
  assertEquals(
    cliente.lotes().filter((lote) => !lote.completo).length,
    0,
    "sem movimentação inventada depois de indisponível",
  );
  cliente.cancelar();
});

Deno.test("C10: desativar emite parado com tabela vazia e cancela tudo; ativar de novo zera contadores e movimentações", () => {
  const { tempo, central, banco } = criarCenario([linha(1, 10, 2)]);
  const cliente = coletar(central);
  banco.linhas = [linha(1, 10, 3)];
  central.sinalizar();
  central.contabilizar("POST", "/api/v1/orders", 201);
  tempo.avancar(100);
  assertEquals(central.obterMovimentacoes().length, 1);
  central.desativar();
  const parado: InstantaneoEstoque = ultimo(cliente.estoques());
  assertEquals(parado.estado, "parado");
  assertEquals(parado.produtos, []);
  assertEquals(parado.totais.reservasAtivas, 0);
  assertEquals(tempo.pendentes(), 0);
  assertEquals(central.obterContadores().reservasAceitas, 1);
  central.sinalizar();
  tempo.avancar(5000);
  assertEquals(ultimo(cliente.estoques()).estado, "parado");

  central.ativar(() => leituraDe([linha(1, 10, 3)]));
  const reinicio: LoteMovimentacoes = ultimo(cliente.lotes());
  assertEquals(reinicio, { itens: [], completo: true, agrupadas: false });
  assertEquals(central.obterMovimentacoes(), []);
  const zerados: ContadoresReservas = ultimo(cliente.contadores());
  assertEquals(zerados.reservasAceitas, 0);
  assertEquals(ultimo(cliente.estoques()).estado, "disponivel");
  cliente.cancelar();
  central.desativar();
  assertEquals(tempo.pendentes(), 0);
});

Deno.test("C11: contadores são enviados no máximo a cada 250 ms e o valor final sempre chega", () => {
  const { tempo, central } = criarCenario();
  const cliente = coletar(central);
  tempo.avancar(1000);
  for (let indice = 0; indice < 100; indice++) {
    central.contabilizar("POST", "/api/v1/orders", indice < 1 ? 201 : 409);
    tempo.avancar(5);
  }
  tempo.avancar(300);
  const enviados = cliente.contadores();
  assert(enviados.length <= 4, `envios: ${enviados.length}`);
  assertEquals(ultimo(enviados).reservasAceitas, 1);
  assertEquals(ultimo(enviados).reservasRecusadasEstoque, 99);
  central.zerarContadores();
  assertEquals(ultimo(cliente.contadores()).reservasRecusadasEstoque, 0);
  assertEquals(central.obterContadores().reservasRecusadasEstoque, 0);
  cliente.cancelar();
});

Deno.test("C12: ouvinte que lança exceção não impede os outros", () => {
  const { tempo, central, banco } = criarCenario();
  const quebrado = central.inscrever(() => {
    throw new Error("ouvinte quebrado");
  });
  const cliente = coletar(central);
  banco.linhas = [linha(1, 10, 4)];
  central.sinalizar();
  tempo.avancar(100);
  assertEquals(ultimo(cliente.estoques()).produtos[0].reservado, 4);
  quebrado();
  quebrado();
  cliente.cancelar();
  assertEquals(central.obterEstatisticas().ouvintes, 0);
});
