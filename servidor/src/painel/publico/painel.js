import { criarCartaoLogados } from "./logados-cartao.js";
import { criarSecaoEstoque } from "./estoque/estoque-secao.js";

const token = document.querySelector('meta[name="token-painel"]').content;

const elementoAvisoConexao = document.getElementById("aviso-conexao");
const elementoSeloStatus = document.getElementById("selo-status");
const elementoCampoPorta = document.getElementById("campo-porta");
const elementoMensagemValidacaoPorta = document.getElementById(
  "mensagem-validacao-porta",
);
const elementoMensagemAcao = document.getElementById("mensagem-acao");
const elementoBotaoIniciar = document.getElementById("botao-iniciar");
const elementoBotaoParar = document.getElementById("botao-parar");
const elementoTextoStatus = document.getElementById("texto-status");
const elementoTextoPorta = document.getElementById("texto-porta");
const elementoTextoErro = document.getElementById("texto-erro");
const elementoListaEnderecos = document.getElementById("lista-enderecos");
const elementoGradeThreads = document.getElementById("grade-threads");
const elementoListaMensagens = document.getElementById("lista-mensagens");
const elementoBotaoLimpar = document.getElementById("botao-limpar");
const elementoBotaoEncerrar = document.getElementById("botao-encerrar");

const cartaoLogados = criarCartaoLogados(document, {
  contador: document.getElementById("contador-logados"),
  mensagem: document.getElementById("mensagem-logados"),
  aviso: document.getElementById("aviso-logados"),
  areaTabela: document.getElementById("area-tabela-logados"),
  corpo: document.getElementById("corpo-logados"),
});

const elementoMensagemContadores = document.getElementById(
  "mensagem-contadores",
);
const elementoBotaoZerarContadores = document.getElementById(
  "botao-zerar-contadores",
);
const elementoBotaoLimparMovimentacoes = document.getElementById(
  "botao-limpar-movimentacoes",
);

const secaoEstoque = criarSecaoEstoque(document, {
  indicador: document.getElementById("indicador-estoque"),
  mensagem: document.getElementById("mensagem-estoque"),
  aviso: document.getElementById("aviso-corte-estoque"),
  areaTabela: document.getElementById("area-tabela-estoque"),
  corpo: document.getElementById("corpo-estoque"),
  filtro: document.getElementById("filtro-estoque"),
  somenteDisponiveis: document.getElementById("filtro-disponivel"),
  resumo: {
    produtos: document.getElementById("resumo-produtos"),
    reservasAtivas: document.getElementById("resumo-reservas-ativas"),
    unidadesReservadas: document.getElementById("resumo-unidades-reservadas"),
    atualizadoEm: document.getElementById("resumo-atualizado-em"),
  },
  contadores: new Map(
    Array.from(
      document.querySelectorAll("[data-contador]"),
      (elemento) => [elemento.dataset.contador, elemento],
    ),
  ),
  alerta5xx: document.getElementById("alerta-5xx"),
  listaMovimentacoes: document.getElementById("lista-movimentacoes"),
  semMovimentacoes: document.getElementById("sem-movimentacoes"),
  avisoAgrupadas: document.getElementById("aviso-agrupadas"),
});

const ROTULOS_STATUS = {
  parada: "Parada",
  iniciando: "Iniciando",
  em_execucao: "Em execução",
  parando: "Parando",
  erro: "Erro",
};

const LIMITE_MENSAGENS_EXIBIDAS = 500;

let estadoAtual = null;

function validarPorta(texto) {
  const textoLimpo = texto.trim();

  if (textoLimpo.length === 0) {
    return { ok: false, mensagem: "Informe a porta." };
  }

  if (!/^[0-9]+$/.test(textoLimpo)) {
    return { ok: false, mensagem: "A porta deve conter apenas números." };
  }

  const porta = Number(textoLimpo);

  if (porta < 1 || porta > 65535) {
    return { ok: false, mensagem: "A porta deve estar entre 1 e 65535." };
  }

  return { ok: true, porta };
}

function formatarHorario(horarioIso) {
  const data = new Date(horarioIso);
  const doisDigitos = (valor) => String(valor).padStart(2, "0");
  return `${doisDigitos(data.getHours())}:${doisDigitos(data.getMinutes())}:${
    doisDigitos(data.getSeconds())
  }`;
}

function classeStatusHttp(status) {
  if (status >= 200 && status < 300) {
    return "registro-status-2xx";
  }
  if (status >= 400 && status < 500) {
    return "registro-status-4xx";
  }
  if (status >= 500) {
    return "registro-status-5xx";
  }
  return "";
}

function estaRoladoParaBaixo() {
  const distancia = elementoListaMensagens.scrollHeight -
    elementoListaMensagens.scrollTop -
    elementoListaMensagens.clientHeight;
  return distancia < 24;
}

function adicionarElementoRegistro(elemento) {
  const deveRolar = estaRoladoParaBaixo();

  elementoListaMensagens.appendChild(elemento);

  while (elementoListaMensagens.children.length > LIMITE_MENSAGENS_EXIBIDAS) {
    elementoListaMensagens.removeChild(elementoListaMensagens.firstChild);
  }

  if (deveRolar) {
    elementoListaMensagens.scrollTop = elementoListaMensagens.scrollHeight;
  }
}

function renderizarRegistroRequisicao(registro) {
  const detalhes = document.createElement("details");
  detalhes.className = "registro " + classeStatusHttp(registro.status);

  const sumario = document.createElement("summary");
  const threadTexto = registro.thread === null
    ? "-"
    : `Thread ${registro.thread}`;
  sumario.textContent = `${
    formatarHorario(registro.horario)
  } | ${threadTexto} | ${registro.metodo} ${registro.caminho} | ${registro.status} | ${
    Math.round(registro.duracaoMs)
  } ms | ${registro.ipOrigem}`;
  detalhes.appendChild(sumario);

  const tituloRecebido = document.createElement("p");
  tituloRecebido.textContent = "Recebido";
  detalhes.appendChild(tituloRecebido);

  const preRecebido = document.createElement("pre");
  preRecebido.textContent = registro.corpoRecebido ?? "(sem corpo)";
  detalhes.appendChild(preRecebido);

  const tituloEnviado = document.createElement("p");
  tituloEnviado.textContent = "Enviado";
  detalhes.appendChild(tituloEnviado);

  const preEnviado = document.createElement("pre");
  preEnviado.textContent = registro.corpoEnviado ?? "(sem corpo)";
  detalhes.appendChild(preEnviado);

  adicionarElementoRegistro(detalhes);
}

function renderizarRegistroSistema(registro) {
  const linha = document.createElement("div");
  linha.className = "registro registro-sistema" +
    (registro.nivel === "erro" ? " registro-sistema-erro" : "");
  linha.textContent = `${
    formatarHorario(registro.horario)
  } | ${registro.mensagem}`;
  adicionarElementoRegistro(linha);
}

function renderizarRegistro(registro) {
  if (registro.tipo === "requisicao") {
    renderizarRegistroRequisicao(registro);
    return;
  }
  renderizarRegistroSistema(registro);
}

function limparElemento(elemento) {
  while (elemento.firstChild) {
    elemento.removeChild(elemento.firstChild);
  }
}

function renderizarEnderecos(enderecos) {
  limparElemento(elementoListaEnderecos);

  for (const endereco of enderecos) {
    const item = document.createElement("li");

    const textoEndereco = document.createElement("span");
    textoEndereco.textContent = endereco;
    item.appendChild(textoEndereco);

    const botaoCopiar = document.createElement("button");
    botaoCopiar.type = "button";
    botaoCopiar.textContent = "Copiar";
    botaoCopiar.addEventListener("click", () => {
      navigator.clipboard.writeText(endereco).then(() => {
        const textoOriginal = botaoCopiar.textContent;
        botaoCopiar.textContent = "Copiado!";
        setTimeout(() => {
          botaoCopiar.textContent = textoOriginal;
        }, 2000);
      }).catch(() => {
        botaoCopiar.textContent = "Não foi possível copiar.";
      });
    });
    item.appendChild(botaoCopiar);

    elementoListaEnderecos.appendChild(item);
  }
}

function renderizarThreads(threads) {
  limparElemento(elementoGradeThreads);

  for (const thread of threads) {
    const caixa = document.createElement("div");
    caixa.className = "caixa-thread";

    const titulo = document.createElement("strong");
    titulo.textContent = `Thread ${thread.numero}`;
    caixa.appendChild(titulo);

    const linhaAndamento = document.createElement("p");
    linhaAndamento.textContent = `${thread.emAndamento} em andamento`;
    caixa.appendChild(linhaAndamento);

    const linhaStatus = document.createElement("p");
    linhaStatus.textContent = thread.pronta ? "Pronta" : "Reiniciando";
    caixa.appendChild(linhaStatus);

    elementoGradeThreads.appendChild(caixa);
  }
}

function atualizarControles(estado) {
  const podeIniciar = estado.status === "parada" || estado.status === "erro";
  const podeParar = estado.status === "em_execucao";

  elementoBotaoIniciar.disabled = !podeIniciar;
  elementoBotaoParar.disabled = !podeParar;
  elementoCampoPorta.disabled = !podeIniciar;
}

function renderizarEstado(estado) {
  estadoAtual = estado;

  elementoSeloStatus.dataset.status = estado.status;
  elementoSeloStatus.textContent = ROTULOS_STATUS[estado.status] ??
    estado.status;
  elementoTextoStatus.textContent = ROTULOS_STATUS[estado.status] ??
    estado.status;
  elementoTextoPorta.textContent = estado.porta === null
    ? "-"
    : String(estado.porta);

  if (estado.mensagemErro) {
    elementoTextoErro.hidden = false;
    elementoTextoErro.textContent = estado.mensagemErro;
  } else {
    elementoTextoErro.hidden = true;
    elementoTextoErro.textContent = "";
  }

  renderizarEnderecos(estado.enderecos);
  renderizarThreads(estado.threads);
  atualizarControles(estado);
}

async function enviarAcao(caminho, corpo) {
  const resposta = await fetch(caminho, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Token-Painel": token,
    },
    body: JSON.stringify(corpo ?? {}),
  });
  return await resposta.json();
}

elementoBotaoIniciar.addEventListener("click", async () => {
  const valorDigitado = elementoCampoPorta.value;
  const validacao = validarPorta(valorDigitado);

  if (!validacao.ok) {
    elementoMensagemValidacaoPorta.textContent = validacao.mensagem;
    return;
  }

  elementoMensagemValidacaoPorta.textContent = "";
  elementoBotaoIniciar.disabled = true;

  try {
    const resultado = await enviarAcao("/acoes/iniciar", {
      porta: valorDigitado,
    });
    elementoMensagemAcao.textContent = resultado.mensagem ?? "";
  } catch {
    elementoMensagemAcao.textContent =
      "Não foi possível comunicar com o painel.";
  } finally {
    if (estadoAtual) {
      atualizarControles(estadoAtual);
    }
  }
});

elementoBotaoParar.addEventListener("click", async () => {
  elementoBotaoParar.disabled = true;

  try {
    const resultado = await enviarAcao("/acoes/parar");
    elementoMensagemAcao.textContent = resultado.mensagem ?? "";
  } catch {
    elementoMensagemAcao.textContent =
      "Não foi possível comunicar com o painel.";
  } finally {
    if (estadoAtual) {
      atualizarControles(estadoAtual);
    }
  }
});

elementoBotaoEncerrar.addEventListener("click", async () => {
  const confirmado = confirm("Deseja encerrar o servidor?");
  if (!confirmado) {
    return;
  }

  try {
    const resultado = await enviarAcao("/acoes/encerrar");
    elementoMensagemAcao.textContent = resultado.mensagem ?? "";
  } catch {
    elementoMensagemAcao.textContent =
      "Não foi possível comunicar com o painel.";
  }

  elementoBotaoIniciar.disabled = true;
  elementoBotaoParar.disabled = true;
  elementoBotaoEncerrar.disabled = true;
  elementoCampoPorta.disabled = true;
});

elementoBotaoLimpar.addEventListener("click", () => {
  limparElemento(elementoListaMensagens);
});

elementoBotaoLimparMovimentacoes.addEventListener("click", () => {
  secaoEstoque.limparMovimentacoes();
});

elementoBotaoZerarContadores.addEventListener("click", async () => {
  elementoBotaoZerarContadores.disabled = true;
  try {
    const resultado = await enviarAcao("/acoes/zerar-contadores");
    elementoMensagemContadores.textContent = resultado.mensagem ?? "";
  } catch {
    elementoMensagemContadores.textContent =
      "Não foi possível comunicar com o painel.";
  } finally {
    elementoBotaoZerarContadores.disabled = false;
  }
});

function conectarEstoque() {
  const origem = new EventSource("/eventos-estoque");

  origem.addEventListener("open", () => {
    secaoEstoque.definirConexao(true);
  });

  origem.addEventListener("estoque", (evento) => {
    secaoEstoque.definirConexao(true);
    secaoEstoque.receberEstoque(evento.data);
  });

  origem.addEventListener("movimentacoes", (evento) => {
    secaoEstoque.receberMovimentacoes(evento.data);
  });

  origem.addEventListener("concorrencia", (evento) => {
    secaoEstoque.receberContadores(evento.data);
  });

  origem.addEventListener("ping", () => {
    secaoEstoque.definirConexao(true);
  });

  origem.addEventListener("error", () => {
    secaoEstoque.definirConexao(false);
  });
}

function conectarEventos() {
  const origem = new EventSource("/eventos");

  origem.addEventListener("estado", (evento) => {
    elementoAvisoConexao.hidden = true;
    cartaoLogados.definirConexao(true);
    const estado = JSON.parse(evento.data);
    cartaoLogados.definirStatusServidor(estado?.status);
    renderizarEstado(estado);
  });

  origem.addEventListener("logados", (evento) => {
    elementoAvisoConexao.hidden = true;
    cartaoLogados.receberEvento(evento.data);
  });

  origem.addEventListener("registro", (evento) => {
    elementoAvisoConexao.hidden = true;
    renderizarRegistro(JSON.parse(evento.data));
  });

  origem.addEventListener("ping", () => {
    elementoAvisoConexao.hidden = true;
    cartaoLogados.definirConexao(true);
  });

  origem.addEventListener("error", () => {
    elementoAvisoConexao.hidden = false;
    cartaoLogados.definirConexao(false);
  });
}

conectarEventos();
conectarEstoque();
