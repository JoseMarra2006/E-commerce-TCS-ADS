import { caminhoDetalheProduto } from "./caminhos-produtos.ts";

export const CAMINHO_LISTA_RESERVAS = "/reservas";

export function caminhoDetalheReserva(id: number): string {
  return `${CAMINHO_LISTA_RESERVAS}/${String(id)}`;
}

export function caminhoReservarProduto(idProduto: number): string {
  return `${caminhoDetalheProduto(idProduto)}/reservar`;
}
