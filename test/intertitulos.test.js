const test = require('node:test');
const assert = require('node:assert');
const { identificarMateria, negritarIntertitulos } = require('../identificar-materia');
const { textoParaHtml } = require('../texto-para-html');

// Trecho da matéria do Sebrae colada no Adicionar (14/12/2026).
const REDACAO = [
  'Santana do Ipanema foi o único município contemplado nos 11 eixos avaliados.',
  '',
  'Confira os municípios contemplados no Reconhecimento Cidade Empreendedora 2026',
  '',
  '**Classificação geral**',
  '',
  '1º lugar – Santana do Ipanema; 2º lugar – São Miguel dos Campos; 3º lugar – Coruripe',
  '',
  'Gestão e Política',
  '',
  'Coruripe, Delmiro Gouveia, Limoeiro de Anadia, Maceió e São Miguel dos Campos.',
  '',
  'Lideranças Locais e Governança',
  '',
  'Coruripe, Penedo, Santana do Ipanema e São Miguel dos Campos.',
  '',
  'Identidade, Vocações e Mercado',
  '',
  'Carneiros, Coruripe, Delmiro Gouveia e São Miguel dos Campos.'
].join('\n');

test('intertítulos sem negrito ganham negrito; o que já tem não dobra', () => {
  const saida = negritarIntertitulos(REDACAO);
  assert.match(saida, /^\*\*Gestão e Política\*\*$/m);
  assert.match(saida, /^\*\*Lideranças Locais e Governança\*\*$/m);
  assert.match(saida, /^\*\*Identidade, Vocações e Mercado\*\*$/m);
  assert.match(saida, /^\*\*Classificação geral\*\*$/m);
  assert.doesNotMatch(saida, /\*\*\*\*/);
});

test('frases e parágrafos comuns continuam sem negrito', () => {
  const saida = negritarIntertitulos(REDACAO);
  assert.match(saida, /^Confira os municípios contemplados no Reconhecimento Cidade Empreendedora 2026$/m);
  assert.match(saida, /^1º lugar – Santana/m);
  assert.match(saida, /^Coruripe, Penedo, Santana do Ipanema e São Miguel dos Campos\.$/m);
  assert.match(saida, /^Santana do Ipanema foi o único/m);
});

test('primeira e última linha nunca viram intertítulo', () => {
  const saida = negritarIntertitulos('Maceió\n\nTexto da matéria com ponto final.\n\nCom a palavra final');
  assert.equal(saida, 'Maceió\n\nTexto da matéria com ponto final.\n\nCom a palavra final');
});

test('Adicionar leva o intertítulo em negrito até o HTML do site', () => {
  const colado = 'Título: Prêmio Cidade Empreendedora\n\n' + REDACAO;
  const { redacao } = identificarMateria(colado).campos;
  const html = textoParaHtml(redacao);
  assert.match(html, /<p><strong>Gestão e Política<\/strong><\/p>/);
  assert.match(html, /<p><strong>Classificação geral<\/strong><\/p>/);
});
