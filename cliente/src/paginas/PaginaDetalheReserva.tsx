import { useEffect, useReducer, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useLocation, useNavigate, useParams } from "react-router";
import { Alerta } from "../componentes/Alerta.tsx";
import { Botao } from "../componentes/Botao.tsx";
import { CampoTexto } from "../componentes/CampoTexto.tsx";
import { CartaoIngresso } from "../componentes/CartaoIngresso.tsx";
import { DialogoConfirmacao } from "../componentes/DialogoConfirmacao.tsx";
import { juntarClasses } from "../componentes/juntar-classes.ts";
import { LinkTexto } from "../componentes/LinkTexto.tsx";
import { useEstoque } from "../contextos/use-estoque.ts";
import { useOperacoesReservas } from "../contextos/use-operacoes-reservas.ts";
import { useSessao } from "../contextos/use-sessao.ts";
import type { RespostaReserva } from "../tipos/protocolo.ts";
import { AVISOS_DO_DETALHE_DE_RESERVA, lerAvisoReserva, temAvisoReserva } from "./aviso-reserva.ts";
import { CAMINHO_LISTA_RESERVAS } from "./caminhos-reservas.ts";
import { formatarRestante, relogioMonotonico } from "./contagem-reserva.ts";
import {
  ATRASO_CONFERENCIA_EXPIRACAO_MS,
  avisoDoDetalhe,
  classeTempoRestante,
  conferenciaPendente,
  criarEstadoDetalheReserva,
  decidirDestinoDetalheReserva,
  descreverTempoRestante,
  destinoAposCancelamento,
  enviarAtualizacaoReserva,
  enviarCancelamentoReserva,
  erroQuantidadeEdicao,
  MENSAGEM_ID_RESERVA_INVALIDO,
  MENSAGEM_RESERVA_NAO_DISPONIVEL,
  podeCancelarReserva,
  podeSalvarQuantidade,
  reduzirDetalheReserva,
  restanteDoDetalhe,
  ROTULO_CANCELANDO,
  ROTULO_CONFIRMAR_CANCELAMENTO,
  ROTULO_MANTER_RESERVA,
  ROTULO_TEMPO_RESTANTE,
  TEXTO_CONFERINDO_EXPIRACAO,
  TEXTO_DIALOGO_CANCELAMENTO,
  TEXTO_PRAZO_NAO_RENOVA,
  TEXTO_RESERVA_EXPIRADA,
  TITULO_DIALOGO_CANCELAMENTO,
  TITULO_RESERVA_EXPIRADA,
} from "./detalhe-reserva.ts";
import type { ClasseTempoRestante } from "./detalhe-reserva.ts";
import { formatarQuantidade, TEXTO_SEM_DESCRICAO } from "./formatacao-produto.ts";
import { formatarInstanteReserva } from "./formatacao-reserva.ts";
import { INTERVALO_TIQUE_MS } from "./minhas-reservas.ts";
import { traduzirResultadoReserva } from "./resultado-reserva.ts";
import { useMontado } from "./use-montado.ts";
import { useTituloPagina } from "./use-titulo-pagina.ts";
import estilosDetalhe from "./PaginaDetalheProduto.module.css";
import estilos from "./PaginaReservas.module.css";

const ID_SEM_ALVO = 0;

const CLASSES_TEMPO: Record<ClasseTempoRestante, string | undefined> = {
  normal: undefined,
  alerta: estilos.tempoAlerta,
  esgotado: estilos.tempoEsgotado,
};

const CLASSES_PAINEL: Record<ClasseTempoRestante, string | undefined> = {
  normal: undefined,
  alerta: estilos.painelAlerta,
  esgotado: estilos.painelEsgotado,
};

function itensReserva(reserva: RespostaReserva) {
  const descricaoVazia = reserva.produto.descricao.trim() === "";
  return [
    { rotulo: "Produto", valor: reserva.produto.nome, largo: false, vazio: false },
    { rotulo: "Quantidade", valor: formatarQuantidade(reserva.quantidade), largo: false, vazio: false },
    {
      rotulo: "Descrição",
      valor: descricaoVazia ? TEXTO_SEM_DESCRICAO : reserva.produto.descricao,
      largo: true,
      vazio: descricaoVazia,
    },
    { rotulo: "Criada em", valor: formatarInstanteReserva(reserva.criadaEm), largo: false, vazio: false },
    { rotulo: "Expira em", valor: formatarInstanteReserva(reserva.expiraEm), largo: false, vazio: false },
  ];
}

export function PaginaDetalheReserva() {
  useTituloPagina("Detalhes da reserva");
  const { id: parametro } = useParams();
  const { sessao } = useSessao();
  const operacoesReservas = useOperacoesReservas();
  const { sinalizar } = useEstoque();
  const navegar = useNavigate();
  const localizacao = useLocation();
  const montado = useMontado();
  const [tentativa, setTentativa] = useState(0);

  const destino = decidirDestinoDetalheReserva(parametro);
  const idAlvo = destino.tipo === "carregar" ? destino.id : ID_SEM_ALVO;
  const [estado, despachar] = useReducer(reduzirDetalheReserva, idAlvo, criarEstadoDetalheReserva);
  const [aviso] = useState(() => ({
    id: idAlvo,
    texto: lerAvisoReserva(localizacao.state, AVISOS_DO_DETALHE_DE_RESERVA),
  }));
  const temAvisoNoHistorico = temAvisoReserva(localizacao.state);
  const token = sessao?.token;
  const idAtual = useRef(idAlvo);
  const travaAtualizacao = useRef(false);
  const travaCancelamento = useRef(false);
  const pendente = conferenciaPendente(estado);

  if (idAlvo !== ID_SEM_ALVO && estado.id !== idAlvo) {
    despachar({ tipo: "iniciar", id: idAlvo, agora: relogioMonotonico() });
  }

  useEffect(() => {
    idAtual.current = idAlvo;
  }, [idAlvo]);

  useEffect(() => {
    if (temAvisoNoHistorico) {
      navegar(localizacao.pathname, { replace: true });
    }
  }, [temAvisoNoHistorico, navegar, localizacao.pathname]);

  useEffect(() => {
    if (idAlvo === ID_SEM_ALVO || token === undefined) {
      return undefined;
    }
    let ativa = true;

    void operacoesReservas.obterReserva(idAlvo, token).then((resultado) => {
      if (!ativa) {
        return;
      }
      const traduzido = traduzirResultadoReserva("consultar", resultado);
      despachar(
        traduzido.ok
          ? { tipo: "recebido", id: idAlvo, reserva: traduzido.dados, agora: relogioMonotonico() }
          : { tipo: "falhou", id: idAlvo, falha: traduzido },
      );
    });

    return () => {
      ativa = false;
    };
  }, [idAlvo, token, operacoesReservas, tentativa]);

  useEffect(() => {
    const intervalo = setInterval(() => {
      despachar({ tipo: "tique", agora: relogioMonotonico() });
    }, INTERVALO_TIQUE_MS);
    return () => {
      clearInterval(intervalo);
    };
  }, []);

  useEffect(() => {
    if (!pendente || token === undefined) {
      return undefined;
    }
    const id = idAlvo;
    const temporizador = setTimeout(() => {
      despachar({ tipo: "iniciar_conferencia", id });
      void operacoesReservas.obterReserva(id, token).then((resultado) => {
        if (!montado.current || idAtual.current !== id) {
          return;
        }
        const traduzido = traduzirResultadoReserva("consultar", resultado);
        despachar(
          traduzido.ok
            ? { tipo: "recebido", id, reserva: traduzido.dados, agora: relogioMonotonico() }
            : { tipo: "falhou", id, falha: traduzido },
        );
      });
    }, ATRASO_CONFERENCIA_EXPIRACAO_MS);
    return () => {
      clearTimeout(temporizador);
    };
  }, [pendente, idAlvo, token, operacoesReservas, montado]);

  if (sessao === null) {
    return null;
  }

  const tokenSessao = sessao.token;

  async function salvarQuantidade(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (estado.fase !== "ativa") {
      return;
    }
    const id = idAlvo;
    const resultado = await enviarAtualizacaoReserva(
      {
        atualizarQuantidadeReserva: operacoesReservas.atualizarQuantidadeReserva,
        token: tokenSessao,
        id,
        trava: travaAtualizacao,
        aoIniciar: () => despachar({ tipo: "iniciar_atualizacao", id }),
      },
      estado.edicao.texto,
    );
    if (resultado.tipo !== "concluido") {
      return;
    }
    sinalizar(resultado.acaoEstoque);
    if (!montado.current || idAtual.current !== id) {
      return;
    }
    despachar(
      resultado.resultado.ok
        ? { tipo: "atualizada", id, reserva: resultado.resultado.dados, agora: relogioMonotonico() }
        : { tipo: "falha_atualizacao", id, falha: resultado.resultado },
    );
  }

  async function confirmarCancelamento() {
    if (estado.fase !== "ativa" || estado.cancelamento !== "confirmando") {
      return;
    }
    const id = idAlvo;
    const resultado = await enviarCancelamentoReserva({
      cancelarReserva: operacoesReservas.cancelarReserva,
      token: tokenSessao,
      id,
      trava: travaCancelamento,
      aoIniciar: () => despachar({ tipo: "iniciar_cancelamento", id }),
    });
    if (resultado.tipo !== "concluido") {
      return;
    }
    sinalizar(resultado.acaoEstoque);
    if (!montado.current || idAtual.current !== id) {
      return;
    }
    const destinoCancelamento = destinoAposCancelamento(resultado.resultado);
    if (destinoCancelamento !== null) {
      navegar(destinoCancelamento.para, { replace: true, state: destinoCancelamento.estado });
      return;
    }
    if (!resultado.resultado.ok) {
      despachar({ tipo: "falha_cancelamento", id, falha: resultado.resultado });
    }
  }

  function tentarNovamente() {
    despachar({ tipo: "iniciar", id: idAlvo, agora: relogioMonotonico() });
    setTentativa((atual) => atual + 1);
  }

  const voltar = <LinkTexto para={CAMINHO_LISTA_RESERVAS}>Voltar para minhas reservas</LinkTexto>;

  function painelTempo(segundos: number) {
    const classe = classeTempoRestante(segundos);
    return (
      <div className={juntarClasses(estilos.painelTempo, CLASSES_PAINEL[classe])}>
        <span className={estilos.rotuloTempo} aria-hidden="true">{ROTULO_TEMPO_RESTANTE}</span>
        <span
          role="timer"
          aria-label={descreverTempoRestante(segundos)}
          className={juntarClasses(estilos.tempo, CLASSES_TEMPO[classe])}
        >
          {formatarRestante(segundos)}
        </span>
      </div>
    );
  }

  function dadosReserva(reserva: RespostaReserva) {
    return (
      <dl className={estilosDetalhe.dados}>
        {itensReserva(reserva).map((item) => (
          <div
            key={item.rotulo}
            className={juntarClasses(estilosDetalhe.item, item.largo ? estilosDetalhe.itemLargo : undefined)}
          >
            <dt className={estilosDetalhe.rotulo}>{item.rotulo}</dt>
            <dd
              className={juntarClasses(
                estilosDetalhe.valor,
                item.largo && !item.vazio ? estilosDetalhe.multilinha : undefined,
                item.vazio ? estilosDetalhe.vazio : undefined,
              )}
            >
              {item.valor}
            </dd>
          </div>
        ))}
      </dl>
    );
  }

  function conteudo() {
    if (destino.tipo === "invalido") {
      return (
        <>
          <Alerta tipo="erro" mensagem={MENSAGEM_ID_RESERVA_INVALIDO} />
          <div className={estilosDetalhe.acoes}>{voltar}</div>
        </>
      );
    }
    const visivel = estado.id === idAlvo ? estado : criarEstadoDetalheReserva(idAlvo);

    if (visivel.fase === "carregando") {
      return (
        <>
          <p role="status" className={estilos.situacao}>Carregando dados da reserva...</p>
          <div className={estilosDetalhe.acoes}>{voltar}</div>
        </>
      );
    }
    if (visivel.fase === "indisponivel") {
      return (
        <>
          <div role="alert" className={estilosDetalhe.naoEncontrado}>
            <h2 className={estilosDetalhe.tituloNaoEncontrado}>{MENSAGEM_RESERVA_NAO_DISPONIVEL}</h2>
          </div>
          <div className={estilosDetalhe.acoes}>{voltar}</div>
        </>
      );
    }
    if (visivel.fase === "erro") {
      return (
        <>
          <Alerta tipo="erro" mensagem={visivel.mensagem} />
          <div className={estilosDetalhe.acoes}>
            <Botao variante="secundaria" aoClicar={tentarNovamente}>Tentar novamente</Botao>
            {voltar}
          </div>
        </>
      );
    }
    if (visivel.fase === "expirada") {
      return (
        <>
          <div role="alert" className={estilos.faixa}>
            <h2 className={estilos.tituloFaixa}>{TITULO_RESERVA_EXPIRADA}</h2>
            <p>{TEXTO_RESERVA_EXPIRADA}</p>
            {visivel.conferencia === "concluida" && <p>{MENSAGEM_RESERVA_NAO_DISPONIVEL}</p>}
          </div>
          {painelTempo(0)}
          {visivel.conferencia !== "concluida" && (
            <p className={estilos.situacao}>{TEXTO_CONFERINDO_EXPIRACAO}</p>
          )}
          {dadosReserva(visivel.reserva)}
          <div className={estilosDetalhe.acoes}>{voltar}</div>
        </>
      );
    }

    const segundos = restanteDoDetalhe(visivel);
    const textoAviso = avisoDoDetalhe(visivel, aviso.id === idAlvo ? aviso.texto : null);
    const erroCampo = erroQuantidadeEdicao(visivel.edicao.texto);

    return (
      <>
        {textoAviso !== null && <Alerta tipo="sucesso" mensagem={textoAviso} />}
        {painelTempo(segundos)}
        {dadosReserva(visivel.reserva)}

        {visivel.edicao.erro !== null && <Alerta tipo="erro" mensagem={visivel.edicao.erro} />}

        <form
          className={estilos.formulario}
          noValidate
          aria-busy={visivel.edicao.enviando ? true : undefined}
          onSubmit={(evento) => void salvarQuantidade(evento)}
        >
          <CampoTexto
            rotulo="Alterar quantidade"
            valor={visivel.edicao.texto}
            aoAlterar={(texto) => despachar({ tipo: "editar", id: idAlvo, texto })}
            inputMode="numeric"
            autoComplete="off"
            somenteLeitura={visivel.edicao.enviando}
            ajuda={TEXTO_PRAZO_NAO_RENOVA}
            erro={erroCampo}
          />
          <div className={estilos.botoes}>
            <Botao
              tipo="submit"
              carregando={visivel.edicao.enviando}
              textoCarregando="Salvando..."
              desabilitado={!podeSalvarQuantidade(visivel)}
            >
              Salvar
            </Botao>
          </div>
        </form>

        <div className={estilosDetalhe.acoes}>
          <Botao
            variante="perigo"
            desabilitado={!podeCancelarReserva(visivel)}
            aoClicar={() => despachar({ tipo: "abrir_cancelamento", id: idAlvo })}
          >
            Cancelar reserva
          </Botao>
          {voltar}
        </div>

        <DialogoConfirmacao
          aberto={visivel.cancelamento !== "ociosa"}
          titulo={TITULO_DIALOGO_CANCELAMENTO}
          descricao={TEXTO_DIALOGO_CANCELAMENTO}
          textoConfirmar={ROTULO_CONFIRMAR_CANCELAMENTO}
          textoConfirmando={ROTULO_CANCELANDO}
          textoCancelar={ROTULO_MANTER_RESERVA}
          variante="perigo"
          carregando={visivel.cancelamento === "cancelando"}
          erro={visivel.erroCancelamento ?? undefined}
          aoConfirmar={() => void confirmarCancelamento()}
          aoCancelar={() => despachar({ tipo: "fechar_cancelamento", id: idAlvo })}
        />
      </>
    );
  }

  return (
    <CartaoIngresso
      rotulo="Reserva"
      titulo="Detalhes da reserva"
      descricao="Produto, quantidade e tempo restante da sua reserva."
      largura="media"
    >
      {conteudo()}
    </CartaoIngresso>
  );
}
