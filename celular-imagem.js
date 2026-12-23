// Miniaturas para o celular, feitas do próprio arquivo da imagem. Uma captura da
// tela sairia errada: só parte do banco de imagens cabe na janela do site, e o
// painel de sugestões cobre algumas fotos.
const ESPERA = 8000;
const LIMITE = 20 * 1024 * 1024;

const urlDaImagem = imagem => imagem.evaluate(i => i.currentSrc || i.src || '', null, { timeout:3000 }).catch(() => '');

// O navegador do computador já carregou a foto: aproveita o mesmo arquivo.
async function lerCarregada(cdp, url) {
  await cdp.send('Page.enable');
  const { frameTree } = await cdp.send('Page.getFrameTree');
  const { content, base64Encoded } = await cdp.send('Page.getResourceContent', { frameId:frameTree.frame.id, url });
  return Buffer.from(content, base64Encoded ? 'base64' : 'utf8');
}

async function baixar(aba, url) {
  const resposta = await aba.context().request.get(url, { timeout:ESPERA, headers:{ referer:aba.url() } });
  try {
    if (!resposta.ok()) throw new Error(`HTTP ${resposta.status()}`);
    return await resposta.body();
  } finally { await resposta.dispose(); }
}

// Reduz no navegador, que já entende JPG, PNG, WEBP e AVIF.
const reduzir = (aba, bytes, largura) => aba.evaluate(async ({ base64, largura }) => {
  const dados = Uint8Array.from(atob(base64), c => c.charCodeAt(0));
  const foto = await createImageBitmap(new Blob([dados]));
  const escala = Math.min(1, largura / foto.width);
  const tela = new OffscreenCanvas(Math.max(1, Math.round(foto.width * escala)), Math.max(1, Math.round(foto.height * escala)));
  const desenho = tela.getContext('2d');
  // Fundo branco para PNG transparente não sair preto no JPG.
  desenho.fillStyle = '#fff'; desenho.fillRect(0, 0, tela.width, tela.height);
  desenho.imageSmoothingQuality = 'high';
  desenho.drawImage(foto, 0, 0, tela.width, tela.height);
  foto.close();
  const pronta = new Uint8Array(await (await tela.convertToBlob({ type:'image/jpeg', quality:.8 })).arrayBuffer());
  let texto = '';
  for (let i = 0; i < pronta.length; i += 8192) texto += String.fromCharCode(...pronta.subarray(i, i + 8192));
  return btoa(texto);
}, { base64:bytes.toString('base64'), largura });

// Devolve as miniaturas em base64, na ordem das urls; '' quando não foi possível.
async function criarMiniaturas(aba, urls, largura) {
  const prontas = urls.map(() => '');
  const cdp = await aba.context().newCDPSession(aba).catch(() => null);
  let proxima = 0;
  async function trabalhar() {
    while (proxima < urls.length) {
      const i = proxima++;
      if (!/^https?:/i.test(urls[i])) continue;
      for (const ler of [() => cdp && lerCarregada(cdp, urls[i]), () => baixar(aba, urls[i])]) {
        try {
          const bytes = await ler();
          if (!bytes?.length || bytes.length > LIMITE) continue;
          prontas[i] = await reduzir(aba, bytes, largura);
          break;
        } catch { /* tenta a próxima forma de ler */ }
      }
    }
  }
  try { await Promise.all(Array.from({ length:6 }, trabalhar)); }
  finally { await cdp?.detach().catch(() => {}); }
  return prontas;
}

module.exports = { criarMiniaturas, urlDaImagem };
