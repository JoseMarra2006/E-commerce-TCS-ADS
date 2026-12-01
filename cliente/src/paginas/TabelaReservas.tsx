import { useId } from "react";
import { juntarClasses } from "../componentes/juntar-classes.ts";
import { LinkTexto } from "../componentes/LinkTexto.tsx";
import { caminhoDetalheReserva } from "./caminhos-reservas.ts";
import { classeTempoRestante, descreverTempoRestante } from "./detalhe-reserva.ts";
import type { ItemReserva } from "./lista-reservas.ts";
import { ROTULO_EXPIRADA } from "./minhas-reservas.ts";
import estilosTabela from "./PaginaProdutos.module.css";
import estilos from "./PaginaReservas.module.css";

interface PropriedadesTabelaReservas {
  itens: readonly ItemReserva[];
  recarregando: boolean;
}

export function TabelaReservas({ itens, recarregando }: PropriedadesTabelaReservas) {
  const idLegenda = useId();

  return (
    <div className={estilosTabela.rolagem} role="region" aria-labelledby={idLegenda} tabIndex={0}>
      <table
        className={juntarClasses(estilosTabela.tabela, estilos.tabelaReservas)}
        aria-busy={recarregando ? true : undefined}
      >
        <caption id={idLegenda} className={estilosTabela.legenda}>Reservas ativas</caption>
        <thead>
          <tr>
            <th scope="col">Produto</th>
            <th scope="col" className={estilosTabela.numero}>Tempo restante</th>
            <th scope="col" className={estilosTabela.numero}>Quantidade</th>
            <th scope="col">Ações</th>
          </tr>
        </thead>
        <tbody>
          {itens.map((item) => (
            <tr key={item.id}>
              <td className={estilosTabela.celulaTexto}>{item.nomeProduto}</td>
              <td className={estilosTabela.numero}>
                {item.expirada
                  ? <span className={estilos.expirada}>{ROTULO_EXPIRADA}</span>
                  : (
                    <span
                      role="timer"
                      aria-label={descreverTempoRestante(item.restanteSegundos)}
                      className={juntarClasses(
                        estilos.tempoLinha,
                        classeTempoRestante(item.restanteSegundos) === "alerta"
                          ? estilos.tempoLinhaAlerta
                          : undefined,
                      )}
                    >
                      {item.restanteTexto}
                    </span>
                  )}
              </td>
              <td className={estilosTabela.numero}>{item.quantidadeTexto}</td>
              <td>
                {!item.expirada && (
                  <LinkTexto
                    para={caminhoDetalheReserva(item.id)}
                    rotuloAcessivel={`Ver detalhes da reserva de ${item.nomeProduto}`}
                  >
                    Ver detalhes
                  </LinkTexto>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
