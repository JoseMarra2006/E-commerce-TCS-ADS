import { useEffect, useReducer, useState } from "react";
import { useLocation, useNavigate } from "react-router";
import { Alerta } from "../componentes/Alerta.tsx";
import { Botao } from "../componentes/Botao.tsx";
import { CartaoIngresso } from "../componentes/CartaoIngresso.tsx";
import { LinkTexto } from "../componentes/LinkTexto.tsx";
import { useOperacoesReservas } from "../contextos/use-operacoes-reservas.ts";
import { useSessao } from "../contextos/use-sessao.ts";
import { AVISOS_DA_LISTA_DE_RESERVAS, lerAvisoReserva, temAvisoReserva } from "./aviso-reserva.ts";
import { CAMINHO_LISTA_PRODUTOS } from "./caminhos-produtos.ts";
import { relogioMonotonico } from "./contagem-reserva.ts";
import {
  ATRASO_RECARGA_APOS_EXPIRACAO_MS,
  criarEstadoMinhasReservas,
  INTERVALO_TIQUE_MS,
  itensMinhasReservas,
  recargaAgendada,
  reduzirMinhasReservas,
  TEXTO_SEM_RESERVAS,
  textoSituacaoMinhasReservas,
} from "./minhas-reservas.ts";
import { TabelaReservas } from "./TabelaReservas.tsx";
import { useTituloPagina } from "./use-titulo-pagina.ts";
import estilosLista from "./PaginaProdutos.module.css";
import estilos from "./PaginaReservas.module.css";

export function PaginaMinhasReservas() {
  useTituloPagina("Minhas reservas");
  const { sessao } = useSessao();
  const operacoesReservas = useOperacoesReservas();
  const navegar = useNavigate();
  const localizacao = useLocation();
  const [aviso] = useState(() => lerAvisoReserva(localizacao.state, AVISOS_DA_LISTA_DE_RESERVAS));
  const temAvisoNoHistorico = temAvisoReserva(localizacao.state);
  const [estado, despachar] = useReducer(reduzirMinhasReservas, 0, criarEstadoMinhasReservas);
  const [tentativa, setTentativa] = useState(0);
  const token = sessao?.token;
  const agendadaEm = recargaAgendada(estado);

  useEffect(() => {
    if (temAvisoNoHistorico) {
      navegar(localizacao.pathname, { replace: true });
    }
  }, [temAvisoNoHistorico, navegar, localizacao.pathname]);

  useEffect(() => {
    if (token === undefined) {
      return undefined;
    }
    let ativa = true;

    void operacoesReservas.listarReservas(token).then((resultado) => {
      if (!ativa) {
        return;
      }
      despachar(
        resultado.ok
          ? { tipo: "recebido", reservas: resultado.dados, agora: relogioMonotonico() }
          : { tipo: "falhou", mensagem: resultado.mensagem },
      );
    });

    return () => {
      ativa = false;
    };
  }, [token, operacoesReservas, tentativa]);

  useEffect(() => {
    const intervalo = setInterval(() => {
      despachar({ tipo: "tique", agora: relogioMonotonico() });
    }, INTERVALO_TIQUE_MS);
    return () => {
      clearInterval(intervalo);
    };
  }, []);

  useEffect(() => {
    if (agendadaEm === null) {
      return undefined;
    }
    const temporizador = setTimeout(() => {
      despachar({ tipo: "recarregar" });
      setTentativa((atual) => atual + 1);
    }, ATRASO_RECARGA_APOS_EXPIRACAO_MS);
    return () => {
      clearTimeout(temporizador);
    };
  }, [agendadaEm]);

  if (sessao === null) {
    return null;
  }

  function recarregar() {
    despachar({ tipo: "recarregar" });
    setTentativa((atual) => atual + 1);
  }

  const itens = itensMinhasReservas(estado);
  const comDados = estado.fase === "sucesso";
  const recarregando = estado.fase === "sucesso" && estado.recarregando;

  return (
    <CartaoIngresso
      rotulo="Reservas"
      titulo="Minhas reservas"
      descricao="Reservas ativas com o tempo restante para o pagamento."
      largura="larga"
    >
      {aviso !== null && <Alerta tipo="sucesso" mensagem={aviso} />}

      <p role="status" className={estilos.situacao}>{textoSituacaoMinhasReservas(estado)}</p>

      {estado.fase === "erro" && (
        <>
          <Alerta tipo="erro" mensagem={estado.mensagem} />
          <div className={estilosLista.acoes}>
            <Botao aoClicar={recarregar}>Tentar de novo</Botao>
          </div>
        </>
      )}

      {comDados && itens.length === 0 && (
        <p className={estilos.vazio}>
          {TEXTO_SEM_RESERVAS}
          <LinkTexto para={CAMINHO_LISTA_PRODUTOS}>Ver produtos</LinkTexto>
        </p>
      )}

      {comDados && itens.length > 0 && <TabelaReservas itens={itens} recarregando={recarregando} />}

      {comDados && (
        <div className={estilosLista.acoes}>
          <Botao
            variante="secundaria"
            carregando={recarregando}
            textoCarregando="Atualizando..."
            aoClicar={recarregar}
          >
            Atualizar
          </Botao>
        </div>
      )}
    </CartaoIngresso>
  );
}
