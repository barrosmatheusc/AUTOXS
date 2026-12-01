const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { chromium } = require('playwright');
const { medirCores, ehArteDaSputnik, lerPixelsDaImagem, conferirArteDaSputnik } = require('../arte-sputnik');
const { processarLote } = require('../autoxs');

let browser;
before(async () => { browser = await chromium.launch({ channel:'msedge', headless:true }); });
after(async () => { await browser?.close(); });

const BRANCO = [255, 255, 255];
const LARANJA = [243, 146, 30];
const PRETO = [17, 17, 17];

// Monta os pixels RGBA de uma imagem a partir da proporção de cada cor.
function pixelsDe(partes, total = 64 * 36) {
  const dados = [];
  for (const [cor, proporcao] of partes) {
    for (let i = 0; i < Math.round(total * proporcao); i++) dados.push(cor[0], cor[1], cor[2], 255);
  }
  while (dados.length < total * 4) dados.push(90, 110, 130, 255);
  return dados.slice(0, total * 4);
}

// A arte real medida no site: 65% de branco, 17% do laranja da Sputnik.
const arte = () => pixelsDe([[BRANCO, 0.65], [LARANJA, 0.17], [PRETO, 0.05]]);
// Uma foto de redação varia cor a cor e não tem áreas brancas nem laranja.
const foto = () => {
  const dados = [];
  for (let i = 0; i < 64 * 36; i++) dados.push(40 + (i * 7) % 150, 60 + (i * 13) % 140, 70 + (i * 29) % 120, 255);
  return dados;
};

const svg = corpo => `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="360">${corpo}</svg>`;
const SVG_ARTE = svg('<rect width="640" height="360" fill="#ffffff"/>'
  + '<polygon points="640,160 640,360 180,360" fill="#f3921e"/>'
  + '<text x="60" y="260" font-family="Arial" font-size="96" font-weight="bold" fill="#111">DESTAQUES</text>');
const SVG_FOTO = svg(Array.from({ length: 36 }, (_, linha) => Array.from({ length: 64 }, (_, coluna) =>
  `<rect x="${coluna * 10}" y="${linha * 10}" width="10" height="10" fill="rgb(${40 + (coluna * 3) % 150},${60 + (linha * 5) % 140},${70 + (coluna * linha) % 120})"/>`).join('')).join(''));

async function paginaComImagens() {
  const contexto = await browser.newContext();
  await contexto.route('https://cms.test/news/1/edit', rota => rota.fulfill({ contentType:'text/html; charset=utf-8',
    body:'<input id="inp_author" value="Por Sputnik Brasil">' }));
  for (const [nome, corpo] of [['arte', SVG_ARTE], ['foto', SVG_FOTO]]) {
    await contexto.route(`https://banco.test/${nome}.svg`, rota => rota.fulfill({ contentType:'image/svg+xml',
      headers:{ 'Access-Control-Allow-Origin':'*' }, body:corpo }));
  }
  const aba = await contexto.newPage();
  await aba.goto('https://cms.test/news/1/edit');
  return { contexto, aba };
}

test('a arte da agência é reconhecida pelas cores; uma foto não é', () => {
  const medidaArte = medirCores(arte());
  assert.ok(medidaArte.branco >= 0.6, `branco medido: ${medidaArte.branco}`);
  assert.ok(medidaArte.laranja >= 0.15, `laranja medido: ${medidaArte.laranja}`);
  assert.equal(ehArteDaSputnik('Por Sputnik Brasil', medidaArte), true);

  const medidaFoto = medirCores(foto());
  assert.equal(medidaFoto.branco, 0);
  assert.equal(medidaFoto.laranja, 0);
  assert.equal(ehArteDaSputnik('Por Sputnik Brasil', medidaFoto), false);
});

test('a trava vale só para a Sputnik e não age sem medição', () => {
  assert.equal(ehArteDaSputnik('Da Redação', medirCores(arte())), false);
  assert.equal(ehArteDaSputnik('Por Sputnik Brasil', null), false);
  assert.equal(medirCores([]), null);
});

test('lê a imagem servida pelo banco e aponta a arte da Sputnik', async () => {
  const { contexto, aba } = await paginaComImagens();
  try {
    const pixels = await lerPixelsDaImagem(aba, 'https://banco.test/arte.svg');
    assert.ok(Array.isArray(pixels) && pixels.length === 64 * 36 * 4, 'a leitura precisa devolver os pixels da imagem');
    const conferencia = await conferirArteDaSputnik(aba, { autor:'Por Sputnik Brasil', fonte:'https://banco.test/arte.svg' });
    assert.equal(conferencia.revisar, true);
    assert.match(conferencia.mensagem, /arte padrão da Sputnik/);
  } finally { await contexto.close(); }
});

test('uma foto de verdade no mesmo lugar não trava a matéria', async () => {
  const { contexto, aba } = await paginaComImagens();
  try {
    const conferencia = await conferirArteDaSputnik(aba, { autor:'Por Sputnik Brasil', fonte:'https://banco.test/foto.svg' });
    assert.equal(conferencia.revisar, false);
    // Imagem que não carrega não vira pendência: sem medição, nada muda.
    const semImagem = await conferirArteDaSputnik(aba, { autor:'Por Sputnik Brasil', fonte:'https://banco.test/ausente.svg' });
    assert.equal(semImagem.revisar, false);
  } finally { await contexto.close(); }
});

test('o lote deixa a matéria aberta quando a foto é a arte da Sputnik', async () => {
  const materias = [
    { titulo:'Com a arte', data:'01/01/2026 10:00', url:'https://cms.test/news/1/edit' },
    { titulo:'Com foto', data:'01/01/2026 10:00', url:'https://cms.test/news/2/edit' }
  ];
  const estados = {
    'Com a arte': { temChapeu:true, temImagem:true,
      conferenciaFoto:{ revisar:true, mensagem:'A imagem de destaque é a arte padrão da Sputnik, não uma foto da matéria.' } },
    'Com foto': { temChapeu:true, temImagem:true, conferenciaFoto:{ revisar:false } }
  };
  const eventos = [];
  const resumo = await processarLote(materias, {
    abrir: async materia => ({ titulo:materia.titulo, close: async () => eventos.push(`fechar:${materia.titulo}`) }),
    ler: async aba => estados[aba.titulo],
    enviar: async aba => { eventos.push(`enviar:${aba.titulo}`); return true; },
    pesquisar: async () => {},
    log: () => {}
  });
  assert.deepEqual(eventos.filter(evento => evento.startsWith('enviar:')), ['enviar:Com foto']);
  assert.deepEqual(eventos.filter(evento => evento.startsWith('fechar:')), ['fechar:Com foto']);
  assert.equal(resumo.enviadas, 1);
  assert.equal(resumo.pendentes, 1);
});
