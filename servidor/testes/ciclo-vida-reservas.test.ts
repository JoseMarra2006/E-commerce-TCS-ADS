import "./auxiliares/vigia-arquivos-reais.ts";
import { assert, assertEquals } from "@std/assert";
import { abrirConexao, fecharConexao } from "../src/banco/conexao.ts";
import {
  EMAIL_ADM_PADRAO,
  SENHA_ADM_PADRAO,
} from "../src/modulos/usuarios/adm-padrao.ts";
import {
  type AmbienteLogados,
  API,
  cadastrar,
  comAmbienteLogados,
  conferirSemFalhas,
  logar,
} from "./auxiliares/ambiente-logados.ts";

interface Reserva {
  id: number;
  quantidade: number;
  expiraEm: string;
  criadaEm: string;
  tempoRestanteSegundos: number;
}

async function lerJson(
  resposta: Response,
): Promise<{ status: number; corpo: unknown }> {
  const texto = await resposta.text();
  return {
    status: resposta.status,
    corpo: texto.length > 0 ? JSON.parse(texto) : null,
  };
}

async function prepararReservas(ambiente: AmbienteLogados) {
  await cadastrar(ambiente, "Ana Souza", "ana@exemplo.com");
  const adm = await logar(ambiente, EMAIL_ADM_PADRAO, SENHA_ADM_PADRAO);
  const ana = await logar(ambiente, "ana@exemplo.com");
  const criarProduto = await lerJson(
    await ambiente.api("POST", `${API}/products`, {
      token: adm.token,
      corpo: { nome: "Camarote", descricao: "", quantidade: 10 },
    }),
  );
  const produto = (criarProduto.corpo as { id: number }).id;
  const reservas: Reserva[] = [];
  for (const quantidade of [2, 3]) {
    const criada = await lerJson(
      await ambiente.api("POST", `${API}/orders`, {
        token: ana.token,
        corpo: { produtoId: produto, quantidade },
      }),
    );
    assertEquals(criada.status, 201);
    reservas.push(criada.corpo as Reserva);
  }
  return { adm, ana, produto, reservas };
}

async function conferirDepoisDoReinicio(
  ambiente: AmbienteLogados,
  preparo: Awaited<ReturnType<typeof prepararReservas>>,
): Promise<void> {
  const lista = await lerJson(
    await ambiente.api("GET", `${API}/orders`, { token: preparo.ana.token }),
  );
  assertEquals(lista.status, 200);
  const depois = lista.corpo as Reserva[];
  assertEquals(
    depois.map((reserva) => reserva.id),
    preparo.reservas.map((reserva) => reserva.id),
  );
  for (const [indice, reserva] of depois.entries()) {
    const antes = preparo.reservas[indice];
    assertEquals(reserva.expiraEm, antes.expiraEm);
    assertEquals(reserva.criadaEm, antes.criadaEm);
    assertEquals(reserva.quantidade, antes.quantidade);
    assert(reserva.tempoRestanteSegundos <= antes.tempoRestanteSegundos);
  }
  const produto = await lerJson(
    await ambiente.api("GET", `${API}/products/${preparo.produto}`, {
      token: preparo.adm.token,
    }),
  );
  assertEquals((produto.corpo as { quantidade: number }).quantidade, 5);
}

Deno.test("B1: parar e iniciar na mesma porta mantém reservas, prazo, estoque e as sessões antigas", async () => {
  await comAmbienteLogados(async (ambiente) => {
    const preparo = await prepararReservas(ambiente);
    const porta = ambiente.controlador.obterEstado().porta;
    assert(porta !== null);
    assert((await ambiente.controlador.parar()).ok);
    const resultado = await ambiente.controlador.iniciar(porta);
    assert(resultado.ok, resultado.mensagem);
    await conferirDepoisDoReinicio(ambiente, preparo);
    conferirSemFalhas(ambiente.registros);
  });
});

Deno.test("B1: parar e iniciar em outra porta mantém reservas, prazo, estoque e as sessões antigas", async () => {
  await comAmbienteLogados(async (ambiente) => {
    const preparo = await prepararReservas(ambiente);
    const portaAntiga = ambiente.controlador.obterEstado().porta;
    assert((await ambiente.controlador.parar()).ok);
    await ambiente.iniciar();
    assert(ambiente.controlador.obterEstado().porta !== portaAntiga);
    await conferirDepoisDoReinicio(ambiente, preparo);
    conferirSemFalhas(ambiente.registros);
  });
});

Deno.test("B2: reservas que expiraram com o servidor parado não aparecem, não descontam estoque e são apagadas na inicialização", async () => {
  await comAmbienteLogados(async (ambiente) => {
    const preparo = await prepararReservas(ambiente);
    assert((await ambiente.controlador.parar()).ok);
    const conexao = abrirConexao(ambiente.caminhoBanco);
    try {
      const agoraS = Math.floor(Date.now() / 1000);
      conexao
        .prepare(
          "UPDATE reservas SET criada_em = ?, expira_em = ? WHERE id = ?;",
        )
        .run(agoraS - 600, agoraS - 420, preparo.reservas[0].id);
    } finally {
      fecharConexao(conexao);
    }
    const inicioRegistros = ambiente.registros.length;
    await ambiente.iniciar();

    const lista = await lerJson(
      await ambiente.api("GET", `${API}/orders`, { token: preparo.ana.token }),
    );
    assertEquals(
      (lista.corpo as Reserva[]).map((reserva) => reserva.id),
      [preparo.reservas[1].id],
    );
    const produto = await lerJson(
      await ambiente.api("GET", `${API}/products/${preparo.produto}`, {
        token: preparo.adm.token,
      }),
    );
    assertEquals((produto.corpo as { quantidade: number }).quantidade, 7);

    const limite = Date.now() + 2000;
    let restantes = -1;
    while (Date.now() < limite) {
      const leitura = abrirConexao(ambiente.caminhoBanco);
      try {
        restantes =
          (leitura.prepare("SELECT COUNT(*) AS total FROM reservas;").get() as {
            total: number;
          }).total;
      } finally {
        fecharConexao(leitura);
      }
      if (restantes === 1) {
        break;
      }
      await new Promise((resolve) => setTimeout(resolve, 20));
    }
    assertEquals(restantes, 1);
    assert(
      ambiente.registros.slice(inicioRegistros).some((registro) =>
        registro.tipo === "sistema" &&
        registro.mensagem ===
          "Limpeza de reservas expiradas: 1 reserva removida."
      ),
    );
    conferirSemFalhas(ambiente.registros);
  });
});

Deno.test("B3: parar e iniciar duas vezes e iniciar numa porta ocupada não vazam recursos nem corrompem o banco", async () => {
  await comAmbienteLogados(async (ambiente) => {
    const preparo = await prepararReservas(ambiente);
    for (let rodada = 0; rodada < 2; rodada++) {
      assert((await ambiente.controlador.parar()).ok);
      await ambiente.iniciar();
    }
    assert((await ambiente.controlador.parar()).ok);
    const ocupante = Deno.listen({ hostname: "0.0.0.0", port: 0 });
    try {
      const resultado = await ambiente.controlador.iniciar(
        (ocupante.addr as Deno.NetAddr).port,
      );
      assertEquals(resultado.ok, false);
      assertEquals(ambiente.controlador.obterEstado().status, "erro");
    } finally {
      ocupante.close();
    }
    await ambiente.iniciar();
    await conferirDepoisDoReinicio(ambiente, preparo);
    assert((await ambiente.controlador.parar()).ok);

    const conexao = abrirConexao(ambiente.caminhoBanco);
    try {
      assertEquals(
        conexao.prepare("PRAGMA integrity_check;").all().map((linha) => ({
          ...linha,
        })),
        [{ integrity_check: "ok" }],
      );
      assertEquals(
        conexao.prepare("PRAGMA foreign_key_check;").all().length,
        0,
      );
    } finally {
      fecharConexao(conexao);
    }
  });
});
