import "./auxiliares/vigia-arquivos-reais.ts";
import { assert, assertEquals } from "@std/assert";
import {
  type AmbienteCorrida,
  comAmbienteCorrida,
  comLeituraDireta,
  contarStatus,
  criarClienteCorrida,
  criarProdutoCorrida,
  disponivelCorrida,
  enviarCorrida,
  lerEstoquesGravados,
  type RespostaLidaCorrida,
} from "./auxiliares/ambiente-corrida.ts";

const REPETICOES = 5;
const RESERVAS = "/api/v1/orders";

function reservarEmParalelo(
  ambiente: AmbienteCorrida,
  produtoId: number,
  total: number,
  quantidade: number,
): Promise<RespostaLidaCorrida[]> {
  return Promise.all(
    Array.from({ length: total }, (_, indice) =>
      enviarCorrida(
        ambiente.servidor,
        "POST",
        RESERVAS,
        ambiente.clientes[indice % ambiente.clientes.length].token,
        { produtoId, quantidade },
      )),
  );
}

function linhasDoProduto(ambiente: AmbienteCorrida, produtoId: number): number {
  return comLeituraDireta(ambiente, (conexao) =>
    (conexao
      .prepare("SELECT COUNT(*) AS total FROM reservas WHERE produto_id = ?;")
      .get(produtoId) as { total: number }).total);
}

async function disputarUltimas(
  ambiente: AmbienteCorrida,
  estoque: number,
  pedidos: number,
): Promise<void> {
  for (let rodada = 0; rodada < REPETICOES; rodada++) {
    const produto = await criarProdutoCorrida(ambiente, estoque);
    const respostas = await reservarEmParalelo(ambiente, produto, pedidos, 1);
    assertEquals(
      contarStatus(respostas),
      { 201: estoque, 409: pedidos - estoque },
      `rodada ${rodada}`,
    );
    for (const resposta of respostas) {
      if (resposta.status === 409) {
        assertEquals(resposta.corpo, { mensagem: "Estoque insuficiente." });
      }
    }
    assertEquals(await disponivelCorrida(ambiente, produto), 0);
    assertEquals(linhasDoProduto(ambiente, produto), estoque);
  }
}

Deno.test("K01: estoque 1 e 20 reservas simultâneas: exatamente um 201 e dezenove 409 (5 rodadas)", async () => {
  await comAmbienteCorrida(4, (ambiente) => disputarUltimas(ambiente, 1, 20));
});

Deno.test("K01b: estoque 1 e 200 reservas simultâneas: exatamente um 201 (5 rodadas)", async () => {
  await comAmbienteCorrida(4, (ambiente) => disputarUltimas(ambiente, 1, 200));
});

Deno.test("K02: estoque 10 e 30 reservas simultâneas: exatamente dez 201 (5 rodadas)", async () => {
  await comAmbienteCorrida(4, (ambiente) => disputarUltimas(ambiente, 10, 30));
});

Deno.test("K02 com 100: estoque 10 e 100 reservas simultâneas: exatamente dez 201 (5 rodadas)", async () => {
  await comAmbienteCorrida(4, (ambiente) => disputarUltimas(ambiente, 10, 100));
});

Deno.test("K02b: estoque 10 e 8 reservas simultâneas de 3: três aceitas, soma 9, disponível 1 (5 rodadas)", async () => {
  await comAmbienteCorrida(4, async (ambiente) => {
    for (let rodada = 0; rodada < REPETICOES; rodada++) {
      const produto = await criarProdutoCorrida(ambiente, 10);
      const respostas = await reservarEmParalelo(ambiente, produto, 8, 3);
      const aceitas = respostas.filter((resposta) => resposta.status === 201);
      const soma = aceitas.reduce(
        (total, resposta) =>
          total + (resposta.corpo as { quantidade: number }).quantidade,
        0,
      );
      assertEquals(
        contarStatus(respostas),
        { 201: 3, 409: 5 },
        `rodada ${rodada}`,
      );
      assert(soma <= 10);
      assertEquals(soma, 9);
      assertEquals(await disponivelCorrida(ambiente, produto), 10 - soma);
    }
  });
});

Deno.test("K03: 5 cancelamentos simultâneos da mesma reserva: um 204, quatro 403 e o estoque volta uma única vez (5 rodadas)", async () => {
  await comAmbienteCorrida(1, async (ambiente) => {
    const dono = ambiente.clientes[0];
    for (let rodada = 0; rodada < REPETICOES; rodada++) {
      const produto = await criarProdutoCorrida(ambiente, 10);
      const criada = await enviarCorrida(
        ambiente.servidor,
        "POST",
        RESERVAS,
        dono.token,
        {
          produtoId: produto,
          quantidade: 2,
        },
      );
      assertEquals(criada.status, 201);
      const id = (criada.corpo as { id: number }).id;
      assertEquals(await disponivelCorrida(ambiente, produto), 8);
      const respostas = await Promise.all(
        Array.from(
          { length: 5 },
          () =>
            enviarCorrida(
              ambiente.servidor,
              "DELETE",
              `${RESERVAS}/${id}`,
              dono.token,
            ),
        ),
      );
      assertEquals(
        contarStatus(respostas),
        { 204: 1, 403: 4 },
        `rodada ${rodada}`,
      );
      assertEquals(await disponivelCorrida(ambiente, produto), 10);
    }
  });
});

Deno.test("K03b: 10 aumentos simultâneos da mesma reserva respeitam o estoque e o valor final é um dos enviados (5 rodadas)", async () => {
  await comAmbienteCorrida(1, async (ambiente) => {
    const dono = ambiente.clientes[0];
    for (let rodada = 0; rodada < REPETICOES; rodada++) {
      const produto = await criarProdutoCorrida(ambiente, 10);
      const criada = await enviarCorrida(
        ambiente.servidor,
        "POST",
        RESERVAS,
        dono.token,
        {
          produtoId: produto,
          quantidade: 1,
        },
      );
      const id = (criada.corpo as { id: number }).id;
      const valores = Array.from({ length: 10 }, (_, indice) => indice + 2);
      const respostas = await Promise.all(
        valores.map((quantidade) =>
          enviarCorrida(
            ambiente.servidor,
            "PATCH",
            `${RESERVAS}/${id}`,
            dono.token,
            {
              quantidade,
            },
          )
        ),
      );
      const aceitos = valores.filter((_, indice) =>
        respostas[indice].status === 200
      );
      for (const resposta of respostas) {
        assert(
          [200, 409].includes(resposta.status),
          `status ${resposta.status}`,
        );
      }
      assertEquals(respostas[valores.indexOf(11)].status, 409);
      const final = await enviarCorrida(
        ambiente.servidor,
        "GET",
        `${RESERVAS}/${id}`,
        dono.token,
      );
      const quantidadeFinal =
        (final.corpo as { quantidade: number }).quantidade;
      assert(
        aceitos.includes(quantidadeFinal),
        `final ${quantidadeFinal} não foi aceito`,
      );
      const disponivel = await disponivelCorrida(ambiente, produto);
      assertEquals(disponivel, 10 - quantidadeFinal);
      assert(disponivel >= 0);
    }
  });
});

function criarGerador(semente: number): () => number {
  let estado = semente >>> 0;
  return () => {
    estado = (estado * 1664525 + 1013904223) >>> 0;
    return estado / 4294967296;
  };
}

Deno.test("K04: mistura concorrente de reservas e escritas do ADM mantém o estoque coerente e nunca dá 500", async () => {
  await comAmbienteCorrida(4, async (ambiente) => {
    const gerar = criarGerador(424242);
    const produtos = [
      await criarProdutoCorrida(ambiente, 5),
      await criarProdutoCorrida(ambiente, 12),
      await criarProdutoCorrida(ambiente, 3),
    ];
    const reservas: { id: number; dono: number }[] = [];
    const status: number[] = [];
    const inicio = Date.now();
    while (Date.now() - inicio < 3000) {
      const lote: Promise<void>[] = [];
      for (let indice = 0; indice < 24; indice++) {
        const sorteio = gerar();
        const clienteIndice = Math.floor(gerar() * ambiente.clientes.length);
        const cliente = ambiente.clientes[clienteIndice];
        const produto = produtos[Math.floor(gerar() * produtos.length)];
        const alvo = reservas.length > 0
          ? reservas[Math.floor(gerar() * reservas.length)]
          : undefined;
        const quantidade = 1 + Math.floor(gerar() * 3);
        let promessa: Promise<RespostaLidaCorrida>;
        if (sorteio < 0.45 || alvo === undefined) {
          promessa = enviarCorrida(
            ambiente.servidor,
            "POST",
            RESERVAS,
            cliente.token,
            {
              produtoId: produto,
              quantidade,
            },
          );
        } else if (sorteio < 0.7) {
          promessa = enviarCorrida(
            ambiente.servidor,
            gerar() < 0.5 ? "PUT" : "PATCH",
            `${RESERVAS}/${alvo.id}`,
            ambiente.clientes[alvo.dono].token,
            { quantidade },
          );
        } else if (sorteio < 0.88) {
          promessa = enviarCorrida(
            ambiente.servidor,
            "DELETE",
            `${RESERVAS}/${alvo.id}`,
            ambiente.clientes[alvo.dono].token,
          );
        } else {
          promessa = enviarCorrida(
            ambiente.servidor,
            "PATCH",
            `/api/v1/products/${produto}`,
            ambiente.adm.token,
            { quantidade: Math.floor(gerar() * 6) },
          );
        }
        lote.push(promessa.then((resposta) => {
          status.push(resposta.status);
          if (resposta.status === 201) {
            reservas.push({
              id: (resposta.corpo as { id: number }).id,
              dono: clienteIndice,
            });
          }
        }));
      }
      await Promise.all(lote);
    }

    assert(status.length > 0);
    const permitidos = [200, 201, 204, 403, 409];
    for (const codigo of status) {
      assert(permitidos.includes(codigo), `status inesperado ${codigo}`);
    }
    const contagem = contarStatus(
      status.map((codigo) => ({ status: codigo, corpo: null })),
    );
    assert(
      (contagem[201] ?? 0) > 0 && (contagem[409] ?? 0) > 0,
      JSON.stringify(contagem),
    );

    const gravados = lerEstoquesGravados(ambiente);
    const pelaApi = await enviarCorrida(
      ambiente.servidor,
      "GET",
      "/api/v1/products",
      ambiente.adm.token,
    );
    const lista = pelaApi.corpo as { id: number; quantidade: number }[];
    for (const estoque of gravados) {
      assert(estoque.reservadoAtivo <= estoque.total, JSON.stringify(estoque));
      const disponivel = estoque.total - estoque.reservadoAtivo;
      assert(disponivel >= 0);
      assertEquals(
        lista.find((produto) => produto.id === estoque.id)?.quantidade,
        disponivel,
      );
    }
  });
});

Deno.test("K05: 50 reservas enquanto o ADM remove o usuário: só 201 ou 401 e nenhuma reserva sobra (5 rodadas)", async () => {
  await comAmbienteCorrida(0, async (ambiente) => {
    const produto = await criarProdutoCorrida(ambiente, 1000);
    for (let rodada = 0; rodada < REPETICOES; rodada++) {
      const alvo = await criarClienteCorrida(ambiente.servidor);
      const pedidos = Array.from(
        { length: 50 },
        () =>
          enviarCorrida(ambiente.servidor, "POST", RESERVAS, alvo.token, {
            produtoId: produto,
            quantidade: 1,
          }),
      );
      const remocao = enviarCorrida(
        ambiente.servidor,
        "DELETE",
        `/api/v1/users/${alvo.id}`,
        ambiente.adm.token,
      );
      const [respostaRemocao, ...respostas] = await Promise.all([
        remocao,
        ...pedidos,
      ]);
      assertEquals(respostaRemocao.status, 204);
      for (const resposta of respostas) {
        assert(
          [201, 401].includes(resposta.status),
          `status ${resposta.status}`,
        );
      }
      assertEquals(
        comLeituraDireta(ambiente, (conexao) =>
          (conexao
            .prepare(
              "SELECT COUNT(*) AS total FROM reservas WHERE usuario_id = ?;",
            )
            .get(alvo.id) as { total: number }).total),
        0,
        `rodada ${rodada}`,
      );
      assertEquals(await disponivelCorrida(ambiente, produto), 1000);
    }
  });
});

Deno.test("K05 com produto: 50 reservas enquanto o ADM remove o produto: só 201 ou 404 e nenhuma reserva sobra (5 rodadas)", async () => {
  await comAmbienteCorrida(2, async (ambiente) => {
    for (let rodada = 0; rodada < REPETICOES; rodada++) {
      const produto = await criarProdutoCorrida(ambiente, 1000);
      const pedidos = Array.from({ length: 50 }, (_, indice) =>
        enviarCorrida(
          ambiente.servidor,
          "POST",
          RESERVAS,
          ambiente.clientes[indice % 2].token,
          { produtoId: produto, quantidade: 1 },
        ));
      const remocao = enviarCorrida(
        ambiente.servidor,
        "DELETE",
        `/api/v1/products/${produto}`,
        ambiente.adm.token,
      );
      const [respostaRemocao, ...respostas] = await Promise.all([
        remocao,
        ...pedidos,
      ]);
      assertEquals(respostaRemocao.status, 204);
      for (const resposta of respostas) {
        assert(
          [201, 404].includes(resposta.status),
          `status ${resposta.status}`,
        );
      }
      assertEquals(linhasDoProduto(ambiente, produto), 0, `rodada ${rodada}`);
      for (const cliente of ambiente.clientes) {
        const lista = await enviarCorrida(
          ambiente.servidor,
          "GET",
          RESERVAS,
          cliente.token,
        );
        assertEquals(lista.corpo, []);
      }
    }
  });
});
