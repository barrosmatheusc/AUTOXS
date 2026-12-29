// Cardápio (capa) dos sites: troca matérias de lugar e coloca matéria nova num
// campo. Usa a própria tela do CMS, com o mesmo botão de salvar da redação.
const { randomUUID } = require('node:crypto');

const ORIGEM = 'https://redacao.tribunaweb.com.br';
const dois = n => String(n).padStart(2, '0');
const faixa = (inicio, fim, nome, chave) => Array.from({ length:fim - inicio + 1 }, (_, i) =>
  ({ nome:`${nome}${inicio + i}`, chave:chave(i + 1) }));

// Nomes combinados com a redação para cada campo da tela.
const SITES = {
  sertao:{ nome:'Sertão', numero:3, campos:[
    { nome:'manchete', chave:'manchete' },
    ...faixa(1, 5, 'slide ', n => 'slide' + dois(n)),
    ...faixa(1, 3, 'destaque ', n => 'destaque' + dois(n)),
    ...faixa(4, 7, 'destaque ', n => 'mini1_' + dois(n)),
    ...faixa(8, 11, 'destaque ', n => 'mini2_' + dois(n)) ] },
  agreste:{ nome:'Agreste', numero:1, campos:[
    ...faixa(1, 3, 'slide ', n => 'slide' + n),
    ...faixa(1, 3, 'a', n => 'homea' + dois(n)),
    ...faixa(1, 2, 'b', n => 'homeb' + dois(n)),
    ...faixa(1, 4, 'c', n => 'homec' + dois(n)),
    ...faixa(1, 3, 'd', n => 'homed' + dois(n)) ] }
};

const igualar = texto => String(texto || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function criarCardapio({ criarAba, garantirLogin, origem = ORIGEM, espera = 60000 }) {
  let corrente = Promise.resolve();
  const planos = new Map();

  const doSite = site => {
    if (!Object.hasOwn(SITES, site)) throw new Error('Escolha Sertão ou Agreste.');
    return SITES[site];
  };
  const doCampo = (site, nome) => {
    const campo = doSite(site).campos.find(c => c.nome === nome);
    if (!campo) throw new Error(`Não existe ${nome} no ${SITES[site].nome}.`);
    return campo;
  };

  async function abrir(aba, site) {
    const caminho = '/home-cards/' + doSite(site).numero;
    for (let tentativa = 0; tentativa < 2; tentativa++) {
      await aba.goto(origem + caminho, { waitUntil:'load', timeout:espera });
      if (new URL(aba.url()).pathname === caminho) break;
      if (tentativa || !await garantirLogin(aba)) throw new Error('O site pediu login e não consegui entrar. Confira no computador.');
    }
    await aba.locator('[data-cardapio]').first().waitFor({ state:'attached', timeout:15000 })
      .catch(() => { throw new Error('O Cardápio não abriu como esperado.'); });
  }

  // Cada pedido usa a própria aba, um por vez: o Cardápio nunca fica com
  // alteração pela metade nem guarda uma tela velha.
  function usar(site, tarefa) {
    doSite(site);
    const vez = corrente.then(async () => {
      const aba = await criarAba();
      try { await abrir(aba, site); return await tarefa(aba); }
      finally { await aba.close().catch(() => {}); }
    });
    corrente = vez.catch(() => {});
    return vez;
  }

  async function lerCampos(aba, site) {
    const lidos = await aba.evaluate(() => Object.fromEntries([...document.querySelectorAll('[data-cardapio]')].map(bloco => {
      const partes = {};
      for (const nome of ['hat', 'title', 'subtitle']) {
        const parte = bloco.querySelector(`[data-cardapio-box="${nome}"]`);
        if (parte) partes[nome] = parte.textContent.trim();
      }
      return [bloco.getAttribute('data-cardapio'), { materia:bloco.getAttribute('data-cardapio-id') || '', partes }];
    })));
    return SITES[site].campos.filter(c => lidos[c.chave]).map(c => ({ ...c, ...lidos[c.chave] }));
  }

  async function consultar(aba, termo, pagina) {
    const resposta = await aba.evaluate(async ({ query, page }) => {
      const url = new URL(document.querySelector('#cardapio').getAttribute('data-url-ajax'), location.href);
      url.search = new URLSearchParams({ model:'News', id:'', query, ...(page > 1 ? { page } : {}) });
      const r = await fetch(url, { headers:{ 'X-Requested-With':'XMLHttpRequest', Accept:'application/json' } });
      return r.ok ? r.json() : null;
    }, { query:termo, page:pagina });
    if (!resposta) throw new Error('A busca do Cardápio falhou. Tente de novo.');
    return { itens:(resposta.items || (Array.isArray(resposta) ? resposta : [])).filter(i => /^Post-\d+$/.test(i?.key || '')),
      proxima:Number(resposta.nextPage) || 0 };
  }
  const pesquisar = async (aba, termo) => (await consultar(aba, termo)).itens;

  // O título da capa pode ter sido encurtado à mão: tenta também um pedaço dele.
  async function acharItem(aba, materia, titulo) {
    const palavras = String(titulo).split(/\s+/);
    for (const termo of new Set([titulo, palavras.slice(0, 4).join(' '), palavras.slice(-4).join(' ')])) {
      const item = termo && (await pesquisar(aba, termo)).find(i => i.key === materia);
      if (item) return item;
    }
    return null;
  }

  // O que vai escrito no campo de destino. Leva o texto que está na capa e só
  // busca na matéria a parte que o campo de origem não mostra.
  async function partesPara(aba, destino, fonte) {
    const nomes = Object.keys(destino.partes);
    const faltam = nomes.filter(nome => !(nome in fonte.partes));
    const item = faltam.length ? await acharItem(aba, fonte.materia, fonte.partes.title || '') : null;
    if (faltam.length && !item) throw new Error(`Não achei o chapéu e o subtítulo de "${fonte.partes.title}" na busca do Cardápio. Faça essa troca pelo site.`);
    return Object.fromEntries(nomes.map(nome => [nome, nome in fonte.partes ? fonte.partes[nome] : String(item[nome] || '')]));
  }

  function guardar(plano) {
    const id = randomUUID();
    planos.set(id, plano);
    if (planos.size > 20) planos.delete(planos.keys().next().value);
    return id;
  }
  const mostrar = (plano, id) => ({ plano:id, site:plano.site, nomeSite:SITES[plano.site].nome, aviso:plano.aviso || '',
    mudancas:plano.mudancas.map(m => ({ campo:m.nome, antes:m.antes.partes.title || '(vazio)', depois:m.depois.partes.title || '(vazio)' })) });

  async function planejarTroca(aba, site, campos, de, para, aviso) {
    const a = campos.find(c => c.nome === de), b = campos.find(c => c.nome === para);
    if (!a || !b) throw new Error(`Não achei ${a ? para : de} no Cardápio.`);
    if (a === b) throw new Error('Os dois campos são o mesmo.');
    if (!a.materia || !b.materia) throw new Error('Um dos campos está vazio. Coloque uma matéria nele.');
    const mudanca = async (destino, fonte) => ({ nome:destino.nome, chave:destino.chave,
      antes:{ materia:destino.materia, partes:destino.partes }, depois:{ materia:fonte.materia, partes:await partesPara(aba, destino, fonte) } });
    const plano = { site, aviso, mudancas:[await mudanca(a, b), await mudanca(b, a)] };
    return mostrar(plano, guardar(plano));
  }

  function planejar({ site, de, para, titulo, materia }) {
    doCampo(site, para);
    if (de) doCampo(site, de);
    else if (!String(titulo || '').trim()) throw new Error('Escolha a matéria.');
    return usar(site, async aba => {
      const campos = await lerCampos(aba, site);
      if (de) return planejarTroca(aba, site, campos, de, para);
      const achadas = await pesquisar(aba, String(titulo).trim());
      const iguais = achadas.filter(i => materia ? i.key === materia : igualar(i.title) === igualar(titulo));
      const item = iguais.length === 1 ? iguais[0] : !materia && achadas.length === 1 ? achadas[0] : null;
      if (!item && (materia || !achadas.length)) throw new Error('Não achei essa matéria no Cardápio. Tente outras palavras do título.');
      if (!item) return { opcoes:achadas.map(resumir), site, para };
      const destino = campos.find(c => c.nome === para);
      if (!destino) throw new Error(`Não achei ${para} no Cardápio.`);
      if (destino.materia === item.key) throw new Error(`Essa matéria já está em ${para}.`);
      const repetida = campos.find(c => c.materia === item.key);
      if (repetida && destino.materia) return planejarTroca(aba, site, campos, repetida.nome, para,
        `Ela já está em ${repetida.nome}; para não repetir no Cardápio, as duas trocam de lugar.`);
      const partes = Object.fromEntries(Object.keys(destino.partes).map(nome => [nome, String(item[nome] || '')]));
      const plano = { site, mudancas:[{ nome:destino.nome, chave:destino.chave,
        antes:{ materia:destino.materia, partes:destino.partes }, depois:{ materia:item.key, partes } }] };
      return mostrar(plano, guardar(plano));
    });
  }
  const resumir = i => ({ materia:i.key, titulo:String(i.title || ''), data:String(i.publish_date || '').slice(0, 16),
    imagem:/^https:\/\//.test(i.image?.small || '') ? i.image.small : '' });

  // Só salva o que foi mostrado, e só se a capa ainda for a mesma.
  async function salvar(id) {
    const plano = planos.get(id);
    if (!plano) throw new Error('Monte a troca outra vez.');
    planos.delete(id);
    return usar(plano.site, async aba => {
      const conferir = async lado => {
        const campos = await lerCampos(aba, plano.site);
        return plano.mudancas.every(m => campos.find(c => c.chave === m.chave)?.materia === m[lado].materia);
      };
      if (!await conferir('antes')) throw new Error('O Cardápio mudou depois que você conferiu. Nada foi salvo; monte a troca outra vez.');
      await aba.evaluate(mudancas => {
        for (const { chave, depois } of mudancas) {
          const bloco = document.querySelector(`[data-cardapio="${chave}"]`);
          bloco.setAttribute('data-cardapio-id', depois.materia);
          for (const [nome, texto] of Object.entries(depois.partes)) bloco.querySelector(`[data-cardapio-box="${nome}"]`).textContent = texto;
          bloco.classList.add('js-item-atualizado', 'js-item-editado');
        }
      }, plano.mudancas);
      const caminho = `/home-cards/${SITES[plano.site].numero}/save`;
      const [resposta] = await Promise.all([
        aba.waitForResponse(r => r.request().method() === 'POST' && new URL(r.url()).pathname === caminho, { timeout:espera }).catch(() => null),
        aba.evaluate(() => document.querySelector('#cardapio_lateral .salvar').click()) ]);
      const corpo = resposta && await resposta.json().catch(() => null);
      // O que vale é a capa lida de novo, não só a resposta.
      await abrir(aba, plano.site);
      if (!await conferir('depois')) throw new Error(corpo?.status ? 'O site disse que salvou, mas o Cardápio não mudou. Confira no site.'
        : 'O site não confirmou a troca. Confira o Cardápio antes de tentar de novo.');
      const inverso = { site:plano.site, mudancas:plano.mudancas.map(m => ({ ...m, antes:m.depois, depois:m.antes })) };
      const vazio = inverso.mudancas.some(m => !m.depois.materia);
      return { resultado:`Cardápio do ${SITES[plano.site].nome} salvo: ${plano.mudancas.map(m => m.nome).join(' e ')}.`,
        desfazer:vazio ? '' : guardar(inverso) };
    });
  }

  return {
    ler:site => usar(site, async aba => ({ site, nomeSite:SITES[site].nome,
      campos:(await lerCampos(aba, site)).map(c => ({ nome:c.nome, titulo:c.partes.title || '' })) })),
    buscar:({ site, termo }) => {
      if (!String(termo || '').trim()) throw new Error('Escreva uma palavra do título.');
      return usar(site, async aba => ({ opcoes:(await pesquisar(aba, String(termo).trim())).map(resumir) }));
    },
    // A lista do lado do Cardápio, igual para todos os sites. Sem termo, as últimas.
    ultimas:({ termo, pagina } = {}) => usar('agreste', async aba => {
      const { itens, proxima } = await consultar(aba, String(termo || '').trim(), Math.max(1, Math.floor(Number(pagina)) || 1));
      return { materias:itens.map(resumir), proxima };
    }),
    planejar,
    salvar
  };
}

module.exports = { criarCardapio, SITES };
