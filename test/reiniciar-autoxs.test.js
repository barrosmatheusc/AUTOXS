const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { reiniciarAutoXS } = require('../reiniciar-autoxs');

function falso({ travarPowershell = false } = {}) {
  const passos = [];
  const iniciar = (programa, argumentos, opcoes) => {
    passos.push([programa, argumentos.at(-1), opcoes]);
    const processo = new EventEmitter(); processo.unref = () => {};
    if (!(travarPowershell && programa === 'powershell.exe')) setImmediate(() => processo.emit('close', 0));
    return processo;
  };
  return { passos, iniciar, sair:() => passos.push(['sair']) };
}
const base = { pasta:'C:\\Auto XS', perfis:['C:\\Auto XS\\perfil-playwright', 'C:\\Auto XS\\perfil-atualizacao-discreta'], limiteFechar:50, limiteForcar:50 };

test('fecha, confere os navegadores do AutoXS, abre de novo e só então sai', async () => {
  const f = falso(); let fechou = false;
  await reiniciarAutoXS({ ...base, ...f, encerrar:async () => { fechou = true; assert.equal(f.passos.length, 0); } });
  assert.ok(fechou);
  assert.deepEqual(f.passos.map(p => p[0]), ['powershell.exe', 'cmd.exe', 'sair']);
  assert.equal(f.passos[0][2].env.AUTOXS_PERFIS, base.perfis.join('|'));
  assert.ok(!f.passos[0][1].includes('Auto XS'), 'o caminho não entra no texto do comando');
  assert.match(f.passos[1][1], /start "AutoXS" \/normal cmd\.exe \/d \/c ""C:\\Auto XS[\\/]AUTOXS\.bat"""$/);
  assert.equal(f.passos[1][2].detached, true);
});

test('navegador travado ou com erro não impede de abrir de novo', async () => {
  for (const encerrar of [() => new Promise(() => {}), async () => { throw new Error('falhou'); }]) {
    const f = falso({ travarPowershell:true });
    await reiniciarAutoXS({ ...base, ...f, encerrar });
    assert.deepEqual(f.passos.map(p => p[0]), ['powershell.exe', 'cmd.exe', 'sair']);
  }
});
