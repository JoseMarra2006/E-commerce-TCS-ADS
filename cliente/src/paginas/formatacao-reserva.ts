function doisDigitos(valor: number): string {
  return String(valor).padStart(2, "0");
}

export function formatarInstanteReserva(texto: string): string {
  const instante = Date.parse(texto);
  if (!Number.isFinite(instante)) {
    return texto;
  }
  const data = new Date(instante);
  const dia = `${doisDigitos(data.getDate())}/${doisDigitos(data.getMonth() + 1)}/${
    String(data.getFullYear())
  }`;
  const hora = `${doisDigitos(data.getHours())}:${doisDigitos(data.getMinutes())}:${
    doisDigitos(data.getSeconds())
  }`;
  return `${dia} às ${hora}`;
}
