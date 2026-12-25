// node tests/rightclick.mjs : 오른쪽 클릭으로 단축키를 지정하는 기능을 실제 마우스와 키 신호로 시험한다.
process.env.KS_TEST ||= '.test-rightclick'; process.env.KS_PORT ||= '9396';
import { copyFileSync, mkdirSync, writeFileSync } from 'node:fs';
const { S, connect, sleep, start, stop } = await import('./lib.mjs');

const V = `${S}/vault`, own = `${V}/.obsidian/plugins/keyspace`, root = new URL('..', import.meta.url).pathname.slice(1);
mkdirSync(own, { recursive: true });
for (const f of ['main.js', 'manifest.json', 'styles.css']) copyFileSync(root + f, `${own}/${f}`);
writeFileSync(`${own}/data.json`, '{}');
for (const [f, t] of [['hotkeys', '{}'], ['workspace', '{}'], ['community-plugins', '[]']]) writeFileSync(`${V}/.obsidian/${f}.json`, t);
writeFileSync(`${V}/a.md`, '본문'); writeFileSync(`${V}/b.canvas`, '{"nodes":[],"edges":[]}');

let c, n = 0; const failed = [], CA = 3;
const ok = (name, got, want) => { n++; const good = JSON.stringify(got) === JSON.stringify(want); if (!good) failed.push(name); console.log(good ? '통과' : '실패', name, good ? '' : `→ ${JSON.stringify(got)} (기대 ${JSON.stringify(want)})`); };
const mouse = async (find, button = 'left') => {
  let at; for (let i = 0; i < 40 && !at; i++) { at = await c.run(`(()=>{const e=${find};if(!e)return null;const r=e.getBoundingClientRect();return r.width?[r.left+r.width/2,r.top+r.height/2]:null})()`); if (!at) await sleep(50); }
  if (!at) throw Error(`안 보임: ${find}`);
  const [x, y] = at; await c.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  for (const type of ['mousePressed', 'mouseReleased']) await c.send('Input.dispatchMouseEvent', { type, x, y, button, clickCount: 1 });
  await sleep(150);
};
const item = (text) => `[...document.querySelectorAll('.menu-item')].find(e=>e.textContent.includes('${text}'))`;
const menu = () => c.run(`[...document.querySelectorAll('.menu .menu-item')].map(e=>e.textContent).filter(t=>t.includes('단축키'))`);
const last = () => c.run(`(()=>{const r=P().settings.rules.at(-1);return r&&[r.space,r.command,r.key.mods,r.key.key]})()`);
const chip = () => c.run(`document.querySelector('.modal .keyspace-wait')?.textContent`);
const okButton = `[...document.querySelectorAll('.modal button')].find(e=>e.textContent.includes('확정'))`;
const hold = async (type, key, modifiers) => { await c.send('Input.dispatchKeyEvent', { type, key, code: `${key}Left`, windowsVirtualKeyCode: { Control: 17, Shift: 16, Alt: 18 }[key], modifiers }); await sleep(60); return chip(); };
const enter = async () => { await c.key('Enter', 0, { vk: 13 }); await sleep(120); await skip(); };
// 교체 뒤에 이어서 뜨는 창을 건너뛴다
const skip = async () => { for (let i = 0; i < 9 && await c.run(`[...document.querySelectorAll('.modal button')].some(e=>e.textContent==='건너뛰기')`); i++) { await c.key('Escape', 0, { vk: 27 }); await sleep(120); } };
const esc = async () => { await c.key('Escape', 0, { vk: 27 }); await sleep(120); };

setTimeout(() => { console.log('실패 75초 안에 끝나지 않음'); stop(); process.exit(2); }, 75000).unref();
try {
  await start(); c = await connect(); await c.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await c.run(`(async()=>{window.sleep=ms=>new Promise(r=>setTimeout(r,ms));window.P=()=>app.plugins.plugins.keyspace;await app.plugins.setEnable(true);await app.plugins.loadManifests();await app.plugins.enablePlugin('keyspace');
    for(let i=0;i<20;i++){([...document.querySelectorAll('.mod-trust-folder button')].at(-1))?.click();document.querySelectorAll('.modal-close-button').forEach(b=>b.click());await sleep(100)}app.setting.close();
    window.l1=app.workspace.getLeaf(false);await l1.openFile(app.vault.getAbstractFileByPath('a.md'),{state:{mode:'preview'}});window.l2=app.workspace.getLeaf('split');await l2.openFile(app.vault.getAbstractFileByPath('b.canvas'));app.workspace.leftSplit.expand();
    window.N=0;l1.view.addAction('star','시험 단추',()=>{N++});await sleep(500)})()`);

  // 캔버스 단추: 캔버스 공간에 저절로 들어간다
  const zoom = `l2.view.containerEl.querySelectorAll('.canvas-control-item')[1]`, scale = () => c.run('Math.round(l2.view.canvas.tZoom*100)/100');
  await mouse(zoom, 'right'); ok('캔버스 단추를 오른쪽 클릭하면 메뉴가 나온다', await menu(), ['단축키 지정…']); await c.shot(`${S}/menu.png`);
  await mouse(item('단축키 지정')); await c.shot(`${S}/assign.png`);
  ok('공간이 저절로 골라진다', await c.run(`document.querySelector('.modal select').value`), 'canvas');
  ok('처음에는 확정할 수 없다', [await chip(), await c.run(`${okButton}.disabled`)], ['키를 누르세요…', true]);
  ok('Ctrl, Shift를 누르는 동안 보인다', [await hold('rawKeyDown', 'Control', 2), await hold('rawKeyDown', 'Shift', 10)], ['Ctrl + …', 'Ctrl + Shift + …']); await c.shot(`${S}/held.png`);
  ok('떼면 사라진다', [await hold('keyUp', 'Shift', 2), await hold('keyUp', 'Control', 0)], ['Ctrl + …', '키를 누르세요…']);
  await hold('rawKeyDown', 'Control', 2); await c.key('b', 2); ok('누른 키는 손을 떼도 남는다', await hold('keyUp', 'Control', 0), 'Ctrl + B');
  ok('확정 전에는 등록되지 않는다', await c.run('P().settings.rules.length'), 0);
  await c.key('z', CA); ok('다시 누르면 바뀐다', await chip(), 'Ctrl + Alt + Z'); await c.shot(`${S}/chosen.png`); await mouse(okButton); const name = await c.run(`${zoom}.getAttribute('aria-label')`);
  ok('누른 키가 지정된다', await last(), ['canvas', `button:${name}`, 'Alt,Ctrl', 'Z']);
  await mouse(`l2.view.containerEl.querySelector('.canvas-wrapper')`); const z = await scale(); await c.key('z', CA); await sleep(250);
  ok('단축키로 단추가 눌린다', (await scale()) !== z, true);
  await mouse(zoom, 'right'); ok('이미 있으면 바꾸기와 지우기가 나온다', await menu(), ['단축키 바꾸기… (Ctrl + Alt + Z)', '단축키 지우기']);
  await mouse(item('단축키 바꾸기')); ok('바꾸기는 지금 키를 보여 준다', await chip(), 'Ctrl + Alt + Z'); await c.key('x', CA); await enter(); ok('바꾸고 Enter로 확정', [await last(), await c.run('P().settings.rules.length')], [['canvas', `button:${name}`, 'Alt,Ctrl', 'X'], 1]);
  await mouse(zoom, 'right'); await mouse(item('단축키 지우기')); ok('지우기', await c.run('P().settings.rules.length'), 0);

  // 플러그인이 만든 단추: 명령이 없어도 된다
  const star = `l1.view.containerEl.querySelector('.view-action[aria-label="시험 단추"]')`;
  await mouse(star, 'right'); await mouse(item('단축키 지정')); await c.key('q'); await enter(); ok('글자 키도 지정된다', await last(), ['note', 'button:시험 단추', '', 'Q']);
  await mouse(`l1.view.containerEl.querySelector('.markdown-preview-view')`); await c.key('q'); ok('노트에서 단추가 눌린다', await c.run('N'), 1);
  await mouse(`l2.view.containerEl.querySelector('.canvas-wrapper')`); await c.key('q'); ok('캔버스에서는 안 눌린다', await c.run('N'), 1);
  await c.run(`${star}.remove()`); await mouse(`l1.view.containerEl.querySelector('.markdown-preview-view')`); await c.key('q'); ok('단추가 없으면 아무 일도 없다', await c.run('N'), 1);

  // 리본: 화면 밖의 단추는 어디서나
  await mouse(`document.querySelectorAll('.side-dock-ribbon-action')[0]`, 'right'); ok('리본을 오른쪽 클릭해도 실행되지 않는다', await c.run(`!!document.querySelector('.prompt')`), false); await mouse(item('단축키 지정')); await c.key('r', CA); await enter(); ok('리본 단추는 어디서나에 들어간다', (await last())[0], 'any');
  await mouse(`l2.view.containerEl.querySelector('.canvas-wrapper')`); await c.key('r', CA); await sleep(200); ok('리본 단추가 눌린다', await c.run(`!!document.querySelector('.prompt')`), true); await esc();

  // 명령 팔레트
  await c.run(`app.commands.executeCommandById('command-palette:open')`); await sleep(300); await c.send('Input.insertText', { text: '캔버스' }); await sleep(200);
  const want = await c.run(`app.internalPlugins.plugins['command-palette'].instance.modal.chooser.values[0].item.id`);
  await mouse(`document.querySelector('.prompt .suggestion-item')`, 'right'); ok('명령 팔레트에서 오른쪽 클릭', await menu(), ['단축키 지정…']); ok('명령은 실행되지 않고 팔레트가 남는다', await c.run(`document.querySelector('.prompt input')?.value`), '캔버스'); await c.shot(`${S}/palette.png`);
  await mouse(item('단축키 지정')); ok('팔레트는 닫힌다', await c.run(`!!document.querySelector('.prompt')`), false);
  await c.run(`(()=>{const s=document.querySelector('.modal select');s.value='file-explorer';s.dispatchEvent(new Event('change'))})()`); await c.key('p', CA); await enter();
  ok('공간을 바꿔 지정한다', await last(), ['file-explorer', want, 'Alt,Ctrl', 'P']);

  // 방해하지 않기
  await mouse(`[...l1.view.containerEl.querySelectorAll('.view-action')].find(e=>e.isShown())`, 'right'); await mouse(item('단축키 지정')); const count = await c.run('P().settings.rules.length'); await c.key('q'); ok('같은 키를 먼저 쓰는 것을 미리 알려 준다', await c.run(`document.querySelector('.modal').textContent.includes('같은 공간의 ‘단추: 시험 단추’에서 이미')`), true); await c.shot(`${S}/same.png`); await esc();
  ok('키를 골랐어도 Esc는 취소', [await c.run('P().settings.rules.length'), await c.run(`!!document.querySelector('.modal')`)], [count, false]);
  await mouse(`document.querySelector('.nav-file-title')`, 'right'); ok('파일의 원래 메뉴에는 끼어들지 않는다', [await menu(), await c.run(`document.querySelectorAll('.menu-item').length>3`)], [[], true]); await esc();
  await c.run(`app.plugins.disablePlugin('keyspace')`); await sleep(150); await mouse(zoom, 'right'); ok('끄면 메뉴에 나오지 않는다', await menu(), []);
  await mouse(`document.querySelectorAll('.side-dock-ribbon-action')[0]`, 'right'); await sleep(200); ok('끄면 리본도 원래대로', await c.run(`!!document.querySelector('.prompt')`), true);
} catch (err) { failed.push('멈춤'); console.error(err); try { await c?.shot(`${S}/stuck.png`); } catch { /* 창이 닫힘 */ } } finally { try { c?.close(); stop(); } catch { /* 이미 꺼짐 */ } }
console.log(`\n${n - failed.length}/${n} 통과`, failed.join(' / '));
process.exit(failed.length ? 1 : 0);
