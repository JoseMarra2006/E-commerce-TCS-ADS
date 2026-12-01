import { useEffect, useReducer, useRef, useState } from "react";
import type { FormEvent } from "react";
import { useNavigate, useParams } from "react-router";
import { obterMensagemPadraoStatus } from "../api/cliente-http.ts";
import { Alerta } from "../componentes/Alerta.tsx";
import { Botao } from "../componentes/Botao.tsx";
import { CampoTexto } from "../componentes/CampoTexto.tsx";
import { CartaoIngresso } from "../componentes/CartaoIngresso.tsx";
import { juntarClasses } from "../componentes/juntar-classes.ts";
import { LinkTexto } from "../componentes/LinkTexto.tsx";
import { SeloEsgotado } from "../componentes/SeloEsgotado.tsx";
import { useEstoque } from "../contextos/use-estoque.ts";
import { useOperacoes } from "../contextos/use-operacoes.ts";
import { useOperacoesReservas } from "../contextos/use-operacoes-reservas.ts";
import { useSessao } from "../contextos/use-sessao.ts";
import { CAMINHO_LISTA_PRODUTOS } from "./caminhos-produtos.ts";
import {
  criarEstadoDetalheProduto,
  decidirDestinoDetalheProduto,
  MENSAGEM_ID_PRODUTO_INVALIDO,
  reduzirDetalheProduto,
  TITULO_PRODUTO_NAO_ENCONTRADO,
} from "./detalhe-produto.ts";
import { ROTULO_ESGOTADO } from "./formatacao-produto.ts";
import {
  criarEstadoFormularioReserva,
  decidirAposCriacao,
  enviarCriacaoReserva,
  erroQuantidadeReserva,
  montarResumoProdutoReserva,
  podeEnviarReserva,
  produtoEsgotado,
  reduzirFormularioReserva,
  TEXTO_DURACAO_RESERVA,
} from "./formulario-reserva.ts";
import { useMontado } from "./use-montado.ts";
import { useTituloPagina } from "./use-titulo-pagina.ts";
import estilosDetalhe from "./PaginaDetalheProduto.module.css";
import estilos from "./PaginaReservas.module.css";

const ID_SEM_ALVO = 0;

export function PaginaReservarProduto() {
  useTituloPagina("Reservar produto");
  const { id: parametro } = useParams();
  const { sessao } = useSessao();
  const operacoes = useOperacoes();
  const operacoesReservas = useOperacoesReservas();
  const { versao, sinalizar } = useEstoque();
  const navegar = useNavigate();
  const montado = useMontado();
  const [tentativa, setTentativa] = useState(0);

  const destino = decidirDestinoDetalheProduto(parametro);
  const idAlvo = destino.tipo === "carregar" ? destino.id : ID_SEM_ALVO;
  const [produto, despacharProduto] = useReducer(
    reduzirDetalheProduto,
    idAlvo,
    criarEstadoDetalheProduto,
  );
  const [formulario, despacharFormulario] = useReducer(
    reduzirFormularioReserva,
    undefined,
    criarEstadoFormularioReserva,
  );
  const token = sessao?.token;
  const trava = useRef(false);
  const idAtual = useRef(idAlvo);

  if (idAlvo !== ID_SEM_ALVO && produto.id !== idAlvo) {
    despacharProduto({ tipo: "iniciar", id: idAlvo });
  }

  useEffect(() => {
    idAtual.current = idAlvo;
  }, [idAlvo]);

  useEffect(() => {
    if (idAlvo === ID_SEM_ALVO || token === undefined) {
      return undefined;
    }
    let ativa = true;

    void operacoes.lerProduto(idAlvo, token).then((resultado) => {
      if (!ativa) {
        return;
      }
      despacharProduto(
        resultado.ok
          ? { tipo: "recebido", id: idAlvo, produto: resultado.dados }
          : {
            tipo: "falhou",
            id: idAlvo,
            falha: resultado,
            mensagemPadrao404: obterMensagemPadraoStatus(404),
          },
      );
    });

    return () => {
      ativa = false;
    };
  }, [idAlvo, token, operacoes, tentativa, versao]);

  if (sessao === null) {
    return null;
  }

  const tokenSessao = sessao.token;

  async function enviar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    const id = idAlvo;
    const resultado = await enviarCriacaoReserva(
      {
        criarReserva: operacoesReservas.criarReserva,
        token: tokenSessao,
        produtoId: id,
        trava,
        aoIniciar: () => despacharFormulario({ tipo: "iniciar_envio" }),
      },
      formulario.quantidade,
    );
    if (resultado.tipo !== "concluido") {
      return;
    }
    const decisao = decidirAposCriacao(resultado.resultado);
    sinalizar(decisao.acaoEstoque);
    if (!montado.current || idAtual.current !== id) {
      return;
    }
    if (decisao.tipo === "ir_para_detalhe") {
      navegar(decisao.caminho, { state: decisao.estado });
      return;
    }
    if (decisao.tipo === "mostrar_falha") {
      despacharFormulario({ tipo: "falha", mensagem: decisao.mensagem });
      return;
    }
    despacharFormulario({ tipo: "fim" });
  }

  function tentarNovamente() {
    despacharProduto({ tipo: "iniciar", id: idAlvo });
    setTentativa((atual) => atual + 1);
  }

  const voltar = (
    <LinkTexto para={CAMINHO_LISTA_PRODUTOS}>Voltar para a lista de produtos</LinkTexto>
  );

  function conteudo() {
    if (destino.tipo === "invalido") {
      return (
        <>
          <Alerta tipo="erro" mensagem={MENSAGEM_ID_PRODUTO_INVALIDO} />
          <div className={estilosDetalhe.acoes}>{voltar}</div>
        </>
      );
    }
    const visivel = produto.id === idAlvo ? produto : criarEstadoDetalheProduto(idAlvo);

    if (visivel.fase === "carregando") {
      return (
        <>
          <p role="status" className={estilos.situacao}>Carregando dados do produto...</p>
          <div className={estilosDetalhe.acoes}>{voltar}</div>
        </>
      );
    }
    if (visivel.fase === "nao_encontrado") {
      return (
        <>
          <div role="alert" className={estilosDetalhe.naoEncontrado}>
            <h2 className={estilosDetalhe.tituloNaoEncontrado}>{TITULO_PRODUTO_NAO_ENCONTRADO}</h2>
            <p>{visivel.explicacao}</p>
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

    const esgotado = produtoEsgotado(visivel.produto);
    const erroCampo = erroQuantidadeReserva(formulario.quantidade);

    return (
      <>
        <dl className={estilosDetalhe.dados}>
          {montarResumoProdutoReserva(visivel.produto).map((item) => (
            <div
              key={item.rotulo}
              className={juntarClasses(
                estilosDetalhe.item,
                item.multilinha || item.vazio ? estilosDetalhe.itemLargo : undefined,
              )}
            >
              <dt className={estilosDetalhe.rotulo}>{item.rotulo}</dt>
              <dd
                className={juntarClasses(
                  estilosDetalhe.valor,
                  item.multilinha ? estilosDetalhe.multilinha : undefined,
                  item.vazio ? estilosDetalhe.vazio : undefined,
                )}
              >
                {item.esgotado
                  ? (
                    <span className={estilosDetalhe.quantidade}>
                      {item.valor}
                      <SeloEsgotado />
                    </span>
                  )
                  : item.valor}
              </dd>
            </div>
          ))}
        </dl>

        {formulario.falha !== null && <Alerta tipo="erro" mensagem={formulario.falha} />}

        <form
          className={estilos.formulario}
          noValidate
          aria-busy={formulario.enviando ? true : undefined}
          onSubmit={(evento) => void enviar(evento)}
        >
          <CampoTexto
            rotulo="Quantidade"
            valor={formulario.quantidade}
            aoAlterar={(valor) => despacharFormulario({ tipo: "alterar", valor })}
            inputMode="numeric"
            autoComplete="off"
            somenteLeitura={formulario.enviando}
            desabilitado={esgotado}
            ajuda="Número inteiro de 1 a 1.000.000."
            erro={esgotado ? undefined : erroCampo}
          />
          <p className={estilos.nota}>{TEXTO_DURACAO_RESERVA}</p>
          <div className={estilos.botoes}>
            <Botao
              tipo="submit"
              carregando={formulario.enviando}
              textoCarregando="Reservando..."
              desabilitado={!podeEnviarReserva(formulario, esgotado)}
            >
              {esgotado ? ROTULO_ESGOTADO : "Reservar"}
            </Botao>
            {voltar}
          </div>
        </form>
      </>
    );
  }

  return (
    <CartaoIngresso
      rotulo="Reserva"
      titulo="Reservar produto"
      descricao="Escolha a quantidade. O estoque fica separado para você enquanto a reserva estiver ativa."
      largura="media"
    >
      {conteudo()}
    </CartaoIngresso>
  );
}
