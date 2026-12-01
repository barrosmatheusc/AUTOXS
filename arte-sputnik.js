// Algumas matérias da Sputnik chegam ao CMS com a arte padrão da agência no
// lugar da foto: fundo branco, faixa laranja na diagonal, a logo e uma palavra
// grande ("DESTAQUES", "AGENDA INTERNACIONAL"). Ela passa pela conferência de
// foto — é uma imagem de verdade, carregada e do tamanho certo —, mas não é uma
// fotografia da matéria, e essa matéria não pode ir sozinha para o site.
//
// A arte se denuncia pelas cores. Medida em 64x36, a arte real tinha 65% de
// pixels brancos e 17% no laranja da Sputnik. Fotos de redação ficam longe
// disso: nas usadas como contraprova, o branco ficou em 0% e o laranja abaixo
// de 0,5%, mesmo em imagens claras ou muito escuras. Os limites abaixo deixam
// folga dos dois lados.
const LARGURA = 64;
const ALTURA = 36;
const BRANCO_MINIMO = 0.40;
const LARANJA_MINIMO = 0.05;

// Recebe os pixels RGBA da imagem reduzida e devolve a proporção de cada cor.
function medirCores(pixels) {
  if (!pixels || pixels.length < 4) return null;
  let branco = 0;
  let laranja = 0;
  let total = 0;
  for (let i = 0; i + 3 < pixels.length; i += 4) {
    const r = pixels[i];
    const g = pixels[i + 1];
    const b = pixels[i + 2];
    total++;
    if (r > 235 && g > 235 && b > 235) { branco++; continue; }
    // Laranja da Sputnik: vermelho alto, verde médio e azul baixo.
    if (r > 200 && g > 110 && g < 190 && b < 90) laranja++;
  }
  return total ? { branco: branco / total, laranja: laranja / total } : null;
}

// A regra vale só para as matérias da agência: uma arte chapada em outra
// editoria pode ser uma peça legítima, e não é disso que esta trava trata.
function ehArteDaSputnik(autor, medida) {
  if (!/sputnik/i.test(String(autor || ''))) return false;
  if (!medida) return false;
  return medida.branco >= BRANCO_MINIMO && medida.laranja >= LARANJA_MINIMO;
}

// Lê a imagem reduzida dentro da própria página. O banco de imagens responde
// com Access-Control-Allow-Origin, então o canvas não fica marcado e os pixels
// podem ser lidos. Qualquer falha devolve null: a conferência não trava a
// matéria por não ter conseguido medir.
async function lerPixelsDaImagem(aba, endereco, espera = 15_000) {
  if (!aba || !endereco) return null;
  try {
    const leitura = aba.evaluate(async ({ endereco, largura, altura }) => {
      const imagem = new Image();
      imagem.crossOrigin = 'anonymous';
      const pronta = new Promise((resolver, rejeitar) => {
        imagem.onload = () => resolver();
        imagem.onerror = () => rejeitar(new Error('A imagem não pôde ser carregada para leitura.'));
      });
      imagem.src = endereco;
      await pronta;
      const tela = document.createElement('canvas');
      tela.width = largura;
      tela.height = altura;
      const pincel = tela.getContext('2d', { willReadFrequently: true });
      if (!pincel) throw new Error('O navegador não forneceu o contexto de leitura.');
      pincel.drawImage(imagem, 0, 0, largura, altura);
      return Array.from(pincel.getImageData(0, 0, largura, altura).data);
    }, { endereco, largura: LARGURA, altura: ALTURA });
    const limite = new Promise(resolver => setTimeout(() => resolver(null), espera));
    return await Promise.race([leitura, limite]);
  } catch { return null; }
}

// Conferência usada pelo Atualizar matérias. Só devolve revisar:true quando a
// medição aconteceu e apontou a arte; sem medição, a matéria segue como antes.
async function conferirArteDaSputnik(aba, { autor, fonte } = {}) {
  if (!/sputnik/i.test(String(autor || '')) || !fonte) return { revisar: false };
  const medida = medirCores(await lerPixelsDaImagem(aba, fonte));
  if (!ehArteDaSputnik(autor, medida)) return { revisar: false, medida };
  return {
    revisar: true,
    medida,
    mensagem: 'A imagem de destaque é a arte padrão da Sputnik, não uma foto da matéria. '
      + 'Troque a imagem antes de enviar; a matéria ficou aberta para conferência manual.'
  };
}

module.exports = { medirCores, ehArteDaSputnik, lerPixelsDaImagem, conferirArteDaSputnik,
  LARGURA, ALTURA, BRANCO_MINIMO, LARANJA_MINIMO };
