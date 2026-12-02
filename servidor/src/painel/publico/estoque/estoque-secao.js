import {
  decidirExibicaoEstoque,
  detectarVariacoes,
  formatarHora,
  formatarNumero,
  interpretarEventoContadores,
  interpretarEventoEstoque,
  interpretarEventoMovimentacoes,
  mesclarMovimentacoes,
  montarResumo,
  TEXTO_AGRUPADAS,
  TEXTO_AO_VIVO,
  TEXTO_RECONECTANDO,
  textoSeta,
} from "./estoque-visao.js";

export const DURACAO_DESTAQUE_MS = 2000;

function agendarPadrao(tarefa, atrasoMs) {
  const identificador = setTimeout(tarefa, atrasoMs);
  return () => clearTimeout(identificador);
}

function criarLinha(documento, linha) {
  const elemento = documento.createElement("tr");
  const celulas = {};
  for (const chave of ["id", "nome", "total", "reservado", "disponivel"]) {
    const celula = documento.createElement("td");
    if (chave !== "nome") {
      celula.classList.add("coluna-numero");
    }
    celulas[chave] = celula;
  }
  const textoDisponivel = documento.createElement("span");
  const selo = documento.createElement("span");
  selo.classList.add("selo-esgotado");
  selo.textContent = "Esgotado";
  const seta = documento.createElement("span");
  seta.classList.add("seta-variacao");
  celulas.disponivel.append(textoDisponivel, selo, seta);
  const celulaReservas = documento.createElement("td");
  celulaReservas.classList.add("coluna-numero");
  elemento.append(
    celulas.id,
    celulas.nome,
    celulas.total,
    celulas.reservado,
    celulas.disponivel,
    celulaReservas,
  );
  const registro = {
    elemento,
    celulas,
    textoDisponivel,
    selo,
    seta,
    celulaReservas,
    cancelarDestaque: null,
  };
  atualizarLinha(registro, linha);
  return registro;
}

function definirTexto(elemento, texto) {
  if (elemento.textContent !== texto) {
    elemento.textContent = texto;
  }
}

function atualizarLinha(registro, linha) {
  definirTexto(registro.celulas.id, String(linha.id));
  definirTexto(registro.celulas.nome, linha.nome);
  definirTexto(registro.celulas.total, formatarNumero(linha.total));
  definirTexto(registro.celulas.reservado, formatarNumero(linha.reservado));
  definirTexto(registro.textoDisponivel, formatarNumero(linha.disponivel));
  definirTexto(registro.celulaReservas, formatarNumero(linha.reservas));
  registro.selo.hidden = linha.disponivel !== 0;
}

export function criarSecaoEstoque(documento, elementos, opcoes = {}) {
  const agendar = opcoes.agendar ?? agendarPadrao;
  const linhas = new Map();
  let instantaneo = null;
  let movimentacoes = [];
  let conexaoAtiva = false;
  let houveAgrupamento = false;
  let aceitarQualquerSequencia = true;

  function renderizarIndicador() {
    definirTexto(
      elementos.indicador,
      conexaoAtiva ? TEXTO_AO_VIVO : TEXTO_RECONECTANDO,
    );
    elementos.indicador.dataset.conexao = conexaoAtiva
      ? "ao-vivo"
      : "reconectando";
  }

  function renderizarResumo() {
    const resumo = montarResumo(instantaneo);
    definirTexto(elementos.resumo.produtos, resumo.produtos);
    definirTexto(elementos.resumo.reservasAtivas, resumo.reservasAtivas);
    definirTexto(
      elementos.resumo.unidadesReservadas,
      resumo.unidadesReservadas,
    );
    definirTexto(elementos.resumo.atualizadoEm, resumo.atualizadoEm);
  }

  function destacar(registro, direcao) {
    if (registro.cancelarDestaque !== null) {
      registro.cancelarDestaque();
    }
    registro.elemento.classList.add("linha-alterada");
    definirTexto(registro.seta, textoSeta(direcao));
    registro.cancelarDestaque = agendar(() => {
      registro.cancelarDestaque = null;
      registro.elemento.classList.remove("linha-alterada");
      definirTexto(registro.seta, "");
    }, DURACAO_DESTAQUE_MS);
  }

  function removerLinha(id) {
    const registro = linhas.get(id);
    if (registro === undefined) {
      return;
    }
    if (registro.cancelarDestaque !== null) {
      registro.cancelarDestaque();
    }
    registro.elemento.remove();
    linhas.delete(id);
  }

  function renderizarTabela(variacoes) {
    const exibicao = decidirExibicaoEstoque(
      instantaneo,
      elementos.filtro.value,
      elementos.somenteDisponiveis.checked,
    );
    definirTexto(elementos.mensagem, exibicao.mensagem ?? "");
    elementos.mensagem.hidden = exibicao.mensagem === null;
    definirTexto(elementos.aviso, exibicao.corte ?? "");
    elementos.aviso.hidden = exibicao.corte === null;
    elementos.areaTabela.hidden = exibicao.linhas.length === 0;

    const visiveis = new Set(exibicao.linhas.map((linha) => linha.id));
    for (const id of [...linhas.keys()]) {
      if (!visiveis.has(id)) {
        removerLinha(id);
      }
    }

    exibicao.linhas.forEach((linha, indice) => {
      let registro = linhas.get(linha.id);
      if (registro === undefined) {
        registro = criarLinha(documento, linha);
        linhas.set(linha.id, registro);
      } else {
        atualizarLinha(registro, linha);
      }
      const naPosicao = elementos.corpo.children[indice] ?? null;
      if (naPosicao !== registro.elemento) {
        elementos.corpo.insertBefore(registro.elemento, naPosicao);
      }
      const direcao = variacoes.get(linha.id);
      if (direcao !== undefined) {
        destacar(registro, direcao);
      }
    });
  }

  function renderizarContadores(contadores) {
    for (const [chave, elemento] of elementos.contadores) {
      const valor = contadores[chave] ?? 0;
      definirTexto(elemento, formatarNumero(valor));
      if (chave === "respostas5xx") {
        const alerta = valor > 0;
        elemento.classList.toggle("contador-alerta", alerta);
        elementos.alerta5xx.hidden = !alerta;
      }
    }
  }

  function renderizarMovimentacoes() {
    elementos.listaMovimentacoes.replaceChildren(
      ...movimentacoes.map((item) => {
        const elemento = documento.createElement("li");
        elemento.classList.add(`movimentacao-${item.direcao}`);
        const hora = documento.createElement("time");
        hora.dateTime = item.horario;
        hora.textContent = formatarHora(item.horario);
        const texto = documento.createElement("span");
        texto.textContent = item.texto;
        elemento.append(hora, texto);
        return elemento;
      }),
    );
    elementos.semMovimentacoes.hidden = movimentacoes.length > 0;
    definirTexto(elementos.avisoAgrupadas, TEXTO_AGRUPADAS);
    elementos.avisoAgrupadas.hidden = !houveAgrupamento;
  }

  function executarSemFalhar(funcao) {
    try {
      return funcao();
    } catch {
      return false;
    }
  }

  elementos.filtro.addEventListener("input", () => {
    executarSemFalhar(() => renderizarTabela(new Map()));
  });
  elementos.somenteDisponiveis.addEventListener("change", () => {
    executarSemFalhar(() => renderizarTabela(new Map()));
  });

  executarSemFalhar(() => {
    renderizarIndicador();
    renderizarResumo();
    renderizarTabela(new Map());
    renderizarMovimentacoes();
  });

  return {
    receberEstoque(texto) {
      return executarSemFalhar(() => {
        const novo = interpretarEventoEstoque(texto);
        if (novo === null) {
          return false;
        }
        if (
          !aceitarQualquerSequencia && instantaneo !== null &&
          novo.sequencia <= instantaneo.sequencia
        ) {
          return false;
        }
        aceitarQualquerSequencia = false;
        const anteriores = instantaneo?.estado === "disponivel"
          ? instantaneo.produtos
          : [];
        const variacoes = detectarVariacoes(anteriores, novo.produtos);
        instantaneo = novo;
        renderizarResumo();
        renderizarTabela(variacoes);
        return true;
      });
    },
    receberMovimentacoes(texto) {
      return executarSemFalhar(() => {
        const lote = interpretarEventoMovimentacoes(texto);
        if (lote === null) {
          return false;
        }
        if (lote.completo) {
          houveAgrupamento = false;
        }
        if (lote.agrupadas || lote.itens.some((item) => item.agrupada)) {
          houveAgrupamento = true;
        }
        movimentacoes = mesclarMovimentacoes(movimentacoes, lote);
        renderizarMovimentacoes();
        return true;
      });
    },
    receberContadores(texto) {
      return executarSemFalhar(() => {
        const contadores = interpretarEventoContadores(texto);
        if (contadores === null) {
          return false;
        }
        renderizarContadores(contadores);
        return true;
      });
    },
    definirConexao(ativa) {
      executarSemFalhar(() => {
        conexaoAtiva = ativa === true;
        if (!conexaoAtiva) {
          aceitarQualquerSequencia = true;
        }
        renderizarIndicador();
      });
    },
    limparMovimentacoes() {
      executarSemFalhar(() => {
        movimentacoes = [];
        houveAgrupamento = false;
        renderizarMovimentacoes();
      });
    },
  };
}
