import {
  CAMINHO_PRODUTOS,
  CAMINHO_RESERVAS,
  CAMINHO_USUARIOS,
} from "../utilitarios/caminhos-api.ts";
import { extrairCaminho, extrairSegmentoDoId } from "./caminho-requisicao.ts";

function ehEscritaDeItemComSucesso(metodo: string, status: number): boolean {
  if (metodo === "DELETE") {
    return status === 204;
  }
  return (metodo === "PUT" || metodo === "PATCH") && status === 200;
}

export function exigeAtualizacaoDeEstoque(
  metodo: string,
  endereco: string,
  status: number,
): boolean {
  const caminho = extrairCaminho(endereco);
  if (caminho === null) {
    return false;
  }

  const metodoNormalizado = metodo.toUpperCase();

  if (caminho === CAMINHO_RESERVAS || caminho === CAMINHO_PRODUTOS) {
    return metodoNormalizado === "POST" && status === 201;
  }

  if (
    extrairSegmentoDoId(caminho, CAMINHO_RESERVAS) !== null ||
    extrairSegmentoDoId(caminho, CAMINHO_PRODUTOS) !== null
  ) {
    return ehEscritaDeItemComSucesso(metodoNormalizado, status);
  }

  if (extrairSegmentoDoId(caminho, CAMINHO_USUARIOS) !== null) {
    return metodoNormalizado === "DELETE" && status === 204;
  }

  return false;
}
