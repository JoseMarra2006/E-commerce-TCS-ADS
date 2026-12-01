export const AVISO_RESERVA_CRIADA = "Reserva criada. Você tem 3 minutos para concluir.";
export const AVISO_QUANTIDADE_ATUALIZADA = "Quantidade atualizada.";
export const AVISO_RESERVA_CANCELADA = "Reserva cancelada.";

export type CodigoAvisoReserva = "criada" | "quantidade_atualizada" | "cancelada";

const TEXTOS_AVISO_RESERVA: Record<CodigoAvisoReserva, string> = {
  criada: AVISO_RESERVA_CRIADA,
  quantidade_atualizada: AVISO_QUANTIDADE_ATUALIZADA,
  cancelada: AVISO_RESERVA_CANCELADA,
};

export const AVISOS_DA_LISTA_DE_RESERVAS: readonly CodigoAvisoReserva[] = ["cancelada"];
export const AVISOS_DO_DETALHE_DE_RESERVA: readonly CodigoAvisoReserva[] = [
  "criada",
  "quantidade_atualizada",
];

export interface EstadoAvisoReserva {
  avisoReserva: CodigoAvisoReserva;
}

export function criarEstadoAvisoReserva(codigo: CodigoAvisoReserva): EstadoAvisoReserva {
  return { avisoReserva: codigo };
}

export function textoAvisoReserva(codigo: CodigoAvisoReserva): string {
  return TEXTOS_AVISO_RESERVA[codigo];
}

function ehCodigoAvisoReserva(valor: string): valor is CodigoAvisoReserva {
  return Object.hasOwn(TEXTOS_AVISO_RESERVA, valor);
}

function lerCodigo(estado: unknown): CodigoAvisoReserva | null {
  if (typeof estado !== "object" || estado === null || Array.isArray(estado)) {
    return null;
  }
  if (!("avisoReserva" in estado) || typeof estado.avisoReserva !== "string") {
    return null;
  }
  return ehCodigoAvisoReserva(estado.avisoReserva) ? estado.avisoReserva : null;
}

export function temAvisoReserva(estado: unknown): boolean {
  return lerCodigo(estado) !== null;
}

export function lerAvisoReserva(
  estado: unknown,
  permitidos: readonly CodigoAvisoReserva[],
): string | null {
  const codigo = lerCodigo(estado);
  return codigo !== null && permitidos.includes(codigo) ? TEXTOS_AVISO_RESERVA[codigo] : null;
}
