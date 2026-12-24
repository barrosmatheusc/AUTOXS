// O leitor precisa saber quando a foto não é do fato noticiado.
const MARCA = '(imagem ilustrativa)';
const ehIlustrativa = legenda => /\(\s*imagem ilustrativa\s*\)\s*$/i.test(String(legenda || ''));
const legendaDoTitulo = (titulo, ilustrativa) => ilustrativa && !ehIlustrativa(titulo) ? `${String(titulo).trim()} ${MARCA}` : titulo;

module.exports = { ehIlustrativa, legendaDoTitulo };
