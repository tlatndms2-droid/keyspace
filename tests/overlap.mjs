// node tests/overlap.mjs : 키가 겹치는 모든 조합과, 키를 넣는 모든 길에서 겹침을 알리는지 시험한다.
process.env.KS_TEST ||= '.test-overlap'; process.env.KS_PORT ||= '9397';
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

  const warn = () => c.run(`[...document.querySelectorAll('.modal .keyspace-overlap')].map(e=>[e.className.match(/mod-(\\w+)/)[1],e.textContent.match(/‘(.+?)’/)[1]])`);
  const okText = () => c.run(`${okButton}?.textContent`);
  const rules = () => c.run(`P().settings.rules.map(r=>r.space+' '+r.command+' '+r.key.mods+' '+r.key.key+(r.on?'':' 꺼짐'))`);
  const reset = () => c.run(`(()=>{const s=P().settings;s.rules.length=0;s.base={};document.querySelectorAll('.notice').forEach(n=>n.remove())})()`);
  const ribbon = (name) => `[...document.querySelectorAll('.side-dock-ribbon-action')].find(e=>e.getAttribute('aria-label').includes('${name}'))`;
  const ask = async (el, word = '단축키 지정') => { await mouse(el, 'right'); await mouse(item(word)); };

  // 1. 공간 8 x 8 전부: 어떤 겹침인지와, 확정 없이는 같은 공간에 둘이 들어가지 않는지
  const pairs = await c.run(`(()=>{const p=P(),s=p.allSpaces(),key={mods:'Alt,Ctrl',key:'F9'},out={};let twice=0;
    for(const a of s)for(const b of s){p.settings.rules.length=0;p.assign({space:a.id,command:'app:reload',key});out[a.id+'>'+b.id]=p.overlaps({space:b.id,command:'app:go-back',key})[0]?.kind||'-';
      const done=p.assign({space:b.id,command:'app:go-back',key});if(done===(a===b))twice++;}
    p.settings.rules.length=0;return[out,twice]})()`);
  const parent = { edit: 'note', read: 'note', card: 'canvas' }, up = (x) => (x === 'any' ? [] : parent[x] ? [parent[x], 'any'] : ['any']);
  const expected = Object.fromEntries(Object.keys(pairs[0]).map((k) => { const [a, b] = k.split('>'); return [k, a === b ? 'same' : up(b).includes(a) ? 'apart' : up(a).includes(b) ? 'under' : '-']; }));
  ok(`공간 조합 ${Object.keys(expected).length}가지의 겹침 판단`, pairs[0], expected); ok('같은 공간이면 확정 없이 들어가지 않는다', pairs[1], 0);

  // 2. 옵시디언 단축키 전부
  ok('옵시디언 단축키는 모두 알린다', await c.run(`P().baseHotkeys().filter(h=>!P().overlaps({space:'any',command:'t',key:h.key}).some(o=>o.name===P().commandName(h.command))).map(h=>h.id)`), []);

  // 3. 사용자가 겪은 그대로: 여는 단추 둘에 Ctrl+W
  await ask(ribbon('명령어 팔레트')); await c.key('w', 2); ok('옵시디언의 탭 닫기와 겹침', [await warn(), await okText()], [[['over', '현재 탭 닫기']], '확정']); await c.shot(`${S}/obsidian.png`); await enter();
  await ask(ribbon('새 베이스')); await c.key('w', 2); ok('리본 단추끼리 겹침', [(await warn())[0], await okText()], [['same', '명령어 팔레트: 명령어 팔레트 열기'], '옮겨서 확정']); await c.shot(`${S}/same.png`);
  await esc(); ok('취소하면 먼저 것이 남는다', await rules(), ['any command-palette:open Ctrl W']);
  await ask(ribbon('새 베이스')); await c.key('w', 2); await mouse(okButton); await skip(); ok('옮기면 하나만 남는다', await rules(), ['any bases:new-file Ctrl W']);
  await mouse(ribbon('명령어 팔레트'), 'right'); ok('빠진 단추는 다시 지정으로', await menu(), ['단축키 지정…']); await esc();

  // 4. 리본 단추 전부를 차례로 같은 키에: 매번 알리고 하나만 남는다
  const names = await c.run(`[...document.querySelectorAll('.side-dock-ribbon-action')].filter(e=>e.isShown()).map(e=>e.getAttribute('aria-label'))`), told = [];
  await reset(); for (const name of names) { await ask(ribbon(name)); await c.key('w', 2); told.push((await warn()).some(([k]) => k === 'same')); await enter(); }
  ok(`리본 단추 ${names.length}개 모두에서 알린다`, told, names.map((_, i) => i > 0)); ok('마지막 하나만 남는다', (await rules()).length, 1);

  // 5. 단추와 팔레트의 명령, 공간 바꾸기, 바꾸기
  await reset(); await c.run(`P().assign({space:'canvas',command:'app:go-back',key:{mods:'Alt,Ctrl',key:'J'}})`);
  await ask(`l2.view.containerEl.querySelectorAll('.canvas-control-item')[1]`); await c.key('j', CA); ok('단추와 명령의 겹침', (await warn()).map((x) => x[0]), ['same']);
  const choose = (v) => c.run(`(()=>{const s=document.querySelector('.modal select');s.value='${v}';s.dispatchEvent(new Event('change'))})()`);
  await choose('any'); ok('공간을 넓히면 안내가 바뀐다', [(await warn()).map((x) => x[0]), await okText()], [['under'], '확정']); await c.shot(`${S}/under.png`);
  await choose('card'); ok('좁히면 또 바뀐다', (await warn()).map((x) => x[0]), ['apart']); await choose('pdf'); ok('관계없는 공간이면 사라진다', await warn(), []); await esc();
  await c.key('c', 0); await ask(ribbon('명령어 팔레트')); await c.key('c', 2); ok('복사 같은 기본 키', await warn(), [['over', '복사']]); await c.key('k', CA); ok('다시 누르면 안내도 바뀐다', await warn(), []); await enter();
  await ask(ribbon('새 베이스')); await c.key('l', CA); await enter(); await ask(ribbon('새 베이스'), '단축키 바꾸기'); ok('바꾸기에서 자기 키는 겹침이 아니다', await warn(), []); await c.key('k', CA); ok('바꾸기에서 겹침', (await warn())[0], ['same', '명령어 팔레트: 명령어 팔레트 열기']); await enter();
  ok('바꾸면 옮겨진다', (await rules()).filter((x) => x.startsWith('any')), ['any bases:new-file Alt,Ctrl K']);
  await c.run(`app.commands.executeCommandById('command-palette:open')`); await sleep(300); await mouse(`document.querySelector('.prompt .suggestion-item')`, 'right'); await mouse(item('단축키 지정')); await choose('any'); await c.key('k', CA); ok('팔레트의 명령과 단추의 겹침', (await warn())[0], ['same', '베이스: 새 베이스 생성하기']); await esc();

  // 6. 설정 화면의 모든 길: ⊕, 키 바꾸기, 다시 켜기, 옵시디언 단축키 바꾸기
  await reset(); await c.run(`(()=>{for(const [command,key] of [['app:go-back','J'],['app:go-forward','M']])P().assign({space:'pdf',command,key:{mods:'Alt,Ctrl',key}});
    window.T=app.setting.pluginTabs.find(t=>t.id==='keyspace');window.B=document.body.createDiv({attr:{style:'position:fixed;inset:40px 120px;z-index:5;background:var(--background-primary);overflow:auto'}});B.append(T.containerEl);T.space='pdf';T.display();T.containerEl.show()})()`);
  const row = (id) => `[...B.querySelectorAll('.mod-hotkeys .setting-item')].find(r=>r.querySelector('.setting-item-name').textContent===P().commandName('${id}'))`;
  const add = async (id, ...key) => { await c.run(`${row(id)}.scrollIntoView({block:'center'})`); await mouse(`${row(id)}.querySelector('.setting-add-hotkey-button')`); await c.key(...key); await sleep(100); };
  const chipMenu = async (id, text) => { await c.run(`${row(id)}.scrollIntoView({block:'center'})`); await mouse(`${row(id)}.querySelector('.setting-hotkey')`, 'right'); await mouse(item(text)); };
  await add('app:reload', 'j', CA); ok('⊕에서 같은 공간 겹침', [(await warn()).map((x) => x[0]), await okText()], [['same'], '옮겨서 확정']); await c.shot(`${S}/settings.png`); await esc(); ok('⊕ 취소', (await rules()).length, 2);
  await add('app:reload', 'j', CA); await mouse(okButton); await skip(); ok('⊕에서 옮기기', [(await rules()).sort(), await c.run(`${row('app:reload')}.querySelector('.ks-mine')?.textContent`)], [['pdf app:go-forward Alt,Ctrl M', 'pdf app:reload Alt,Ctrl J'], 'Ctrl + Alt + J']);
  await add('app:go-back', 'w', 2); ok('⊕: 옵시디언 단축키라도 공간을 정했으면 바로 들어간다', [await c.run(`!!document.querySelector('.modal')`), (await rules()).at(-1)], [false, 'pdf app:go-back Ctrl W']); await c.run('void P().settings.rules.pop();T.draw()');
  await add('app:go-back', 'y', CA); ok('안 겹치면 ⊕에서 바로 들어간다', (await rules()).at(-1), 'pdf app:go-back Alt,Ctrl Y');
  await chipMenu('app:go-forward', '키 바꾸기'); await c.key('j', CA); await sleep(100); ok('키 바꾸기에서 겹침', (await warn()).map((x) => x[0]), ['same']); await esc(); ok('키 바꾸기 취소', (await rules())[0], 'pdf app:go-forward Alt,Ctrl M');
  await chipMenu('app:go-forward', '잠시 끄기'); await add('app:reload', 'm', CA); ok('꺼 둔 키와는 겹치지 않는다', await c.run(`!!document.querySelector('.modal')`), false);
  await chipMenu('app:go-forward', '다시 켜기'); ok('다시 켤 때 겹침', (await warn()).map((x) => x[0]), ['same']); await esc(); ok('취소하면 꺼진 채로', (await rules()).includes('pdf app:go-forward Alt,Ctrl M 꺼짐'), true);
  await c.run(`P().assign({space:'any',command:'app:go-back',key:{mods:'Alt,Ctrl',key:'U'}});T.space='any';T.draw()`);
  await chipMenu('workspace:close', '키 바꾸기'); await c.key('u', CA); await sleep(100); ok('옵시디언 단축키를 바꿀 때 겹침', (await warn()).map((x) => x[0]), ['same']); await esc(); ok('취소하면 옵시디언 키도 그대로', await c.run('P().settings.base'), {});
  await chipMenu('workspace:close', '키 바꾸기'); await c.key('u', CA); await sleep(100); await enter(); ok('확정하면 끄고 옮긴다', [await c.run('P().settings.base'), (await rules()).filter((x) => x.startsWith('any'))], [{ 'workspace:close|Ctrl+W': { on: false } }, ['any workspace:close Alt,Ctrl U']]);

  // 6-1. 교체하면 키를 내준 쪽의 창이 이어서 뜬다
  const asked = () => c.run(`(()=>{const m=document.querySelector('.modal');return m&&m.querySelector('.modal-title').textContent==='새 단축키 정하기'?[m.querySelector('.setting-item-name').textContent,m.querySelector('select').value,m.querySelector('.keyspace-wait').textContent]:null})()`);
  const press = async () => { await c.key('Enter', 0, { vk: 13 }); await sleep(150); };
  await reset(); await c.run(`B.hide()`);
  await ask(`document.querySelector('.nav-buttons-container .clickable-icon[aria-label="새 폴더"]')`); await c.key('f', 2); ok('공간을 정하면 겹침이 아니라 옅은 안내만', [await warn(), await okText(), await c.run(`document.querySelector('.keyspace-overlaps').textContent`)], [[['apart', '현재 파일 내 검색']], '확정', '다른 공간에서는 Ctrl + F 키가 그대로 ‘현재 파일 내 검색’입니다.']); await c.shot(`${S}/apart.png`); await mouse(okButton);
  ok('이어서 묻지도 않는다', [await asked(), await rules()], [null, ['file-explorer button:새 폴더 Ctrl F']]);
  await reset(); await ask(ribbon('명령어 팔레트')); await c.key('f', 2); ok('어디서나에 넣으면 경고한다', await warn(), [['over', '현재 파일 내 검색']]); await mouse(okButton); ok('그때는 이어서 묻는다', await asked(), ['현재 파일 내 검색', 'any', '키를 누르세요…']); await c.shot(`${S}/next.png`);
  await c.key('g', CA); await press(); ok('새 키가 들어가고 끝난다', [await rules(), await asked()], [['any command-palette:open Ctrl F', 'any editor:open-search Alt,Ctrl G'], null]);
  ok('노트 전용 편집 명령은 노트에 넣을 때 경고한다', await c.run(`['note','edit','read','canvas','file-explorer'].map(space=>P().overlaps({space,command:'t',key:{mods:'Ctrl',key:'B'}}).map(o=>o.kind).join())`), ['over', 'over', 'apart', 'apart', 'apart']);
  ok('파일 목록의 F2', await c.run(`P().overlaps({space:'file-explorer',command:'menu:이름 변경',key:{mods:'',key:'F2'}}).map(o=>o.kind)`), ['apart']);
  await reset(); await ask(ribbon('명령어 팔레트')); await c.key('k', CA); await press(); ok('겹치지 않으면 이어서 뜨지 않는다', await asked(), null);
  await ask(ribbon('새 베이스')); await c.key('k', CA); await press(); ok('단추끼리 교체', await asked(), ['명령어 팔레트: 명령어 팔레트 열기', 'any', '키를 누르세요…']);
  await c.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Enter', code: 'Enter', windowsVirtualKeyCode: 13, autoRepeat: true }); await sleep(60); ok('누르고 있던 Enter는 새 키가 되지 않는다', await chip(), '키를 누르세요…');
  await c.key('w', 2); await press(); ok('그 창에서 또 교체하면 또 이어진다', await asked(), ['현재 탭 닫기', 'any', '키를 누르세요…']); await esc();
  ok('건너뛰면 끝난다', [await rules(), await asked()], [['any bases:new-file Alt,Ctrl K', 'any command-palette:open Ctrl W'], null]);
  await mouse(`l2.view.containerEl.querySelector('.canvas-wrapper')`); await c.key('w', 2); await sleep(250); ok('옮긴 단추가 새 키로 눌린다', await c.run(`document.querySelector('.prompt input')?.placeholder.includes('명령')`), true); await esc();
  await ask(ribbon('명령어 팔레트'), '단축키 바꾸기'); await press(); ok('바꾸지 않고 확정하면 묻지 않는다', await asked(), null);
  await ask(ribbon('새 베이스'), '단축키 바꾸기'); await c.key('w', 2); await press(); ok('이미 가려져 있던 것은 묻지 않는다', (await asked())[0], '명령어 팔레트: 명령어 팔레트 열기'); await esc(); ok('하나만 묻는다', await asked(), null);
  await reset(); await ask(ribbon('명령어 팔레트')); await c.key('c', 2); await press(); ok('복사 같은 기본 키는 이어서 묻지 않는다', await asked(), null);
  await reset(); await c.run(`(()=>{const p=P(),key={mods:'Alt,Ctrl',key:'J'};p.assign({space:'any',command:'app:reload',key});p.assign({space:'canvas',command:'app:go-back',key});B.show();T.space='card';T.draw()})()`);
  await add('app:go-forward', 'j', CA); ok('설정 ⊕: 더 넓은 공간과 같은 키는 바로 들어간다', [await c.run(`!!document.querySelector('.modal')`), (await rules()).length], [false, 3]);
  await add('app:reload', 'j', CA); await mouse(okButton); ok('설정 ⊕: 같은 공간이면 이어서 묻는다', (await asked())?.slice(0, 2), [await c.run(`P().commandName('app:go-forward')`), 'card']);
  await c.key('b', CA); await press(); ok('설정 화면에도 바로 보인다', await c.run(`${row('app:go-forward')}.querySelector('.ks-mine')?.textContent`), 'Ctrl + Alt + B');

  // 7. 예전에 이미 겹쳐 넣은 설정
  await c.run(`(()=>{const s=P().settings;s.base={};s.rules.length=0;for(const command of ['app:go-back','app:reload'])s.rules.push({space:'any',command,key:{mods:'Ctrl',key:'W'},on:true});T.draw()})()`);
  ok('이미 겹친 키는 둘 다 빨갛게', await c.run(`B.querySelectorAll('.ks-clash').length`), 2); await c.run('B.remove()');
} catch (err) { failed.push('멈춤'); console.error(err); try { await c?.shot(`${S}/stuck.png`); } catch { /* 창이 닫힘 */ } } finally { try { c?.close(); stop(); } catch { /* 이미 꺼짐 */ } }
console.log(`\n${n - failed.length}/${n} 통과`, failed.join(' / '));
process.exit(failed.length ? 1 : 0);
