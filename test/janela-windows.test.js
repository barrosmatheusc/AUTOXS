const { test } = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { PassThrough } = require('node:stream');
const { escolherPastaWindows, escolherDestinoWindows } = require('../janela-windows');

function windows({ saida = '', erro = '', codigo = 0 } = {}) {
  const chamadas = [];
  return { chamadas, plataforma:'win32', iniciar:(programa, argumentos, opcoes) => {
    chamadas.push({ programa, comando:argumentos.at(-1), opcoes });
    const processo = Object.assign(new EventEmitter(), { stdout:new PassThrough(), stderr:new PassThrough() });
    processo.stdout.end(saida); processo.stderr.end(erro);
    setTimeout(() => processo.emit('close', codigo), 10);
    return processo;
  } };
}

test('janela de pasta abre visível, por cima e preserva acentos', async () => {
  const w = windows({ saida:'D:\\Vídeos da Redação' });
  assert.equal(await escolherPastaWindows(w), 'D:\\Vídeos da Redação');
  const [{ programa, comando, opcoes }] = w.chamadas;
  assert.equal(programa, 'powershell.exe');
  assert.equal(opcoes.windowsHide, false);
  assert.match(comando, /TopMost=\$true/);
  assert.match(comando, /ShowDialog\(\$dona\)/);
  assert.match(comando, /UTF8Encoding/);
});

test('cancelar devolve vazio e falha do Windows vira mensagem', async () => {
  assert.equal(await escolherPastaWindows(windows()), null);
  await assert.rejects(escolherPastaWindows(windows({ erro:'Acesso negado\r\nlinha 2', codigo:1 })), /^Error: Acesso negado$/);
  await assert.rejects(escolherPastaWindows({ plataforma:'linux' }), /somente no Windows/);
});

test('nome do arquivo exportado não entra no comando', async () => {
  const w = windows({ saida:'C:\\dados.json' });
  assert.equal(await escolherDestinoWindows("a';b.json", w), 'C:\\dados.json');
  assert.equal(w.chamadas[0].opcoes.env.AUTOXS_JANELA, "a';b.json");
  assert.ok(!w.chamadas[0].comando.includes("a';b"));
});
