// node tests/windows.mjs : 샌드박스 보관함에서 설정 창, 선택 창, 새 창, 한글 조합을 시험한다.
// 옵시디언이 창을 새로 띄우므로 잠깐 화면이 바뀔 수 있다.
process.env.KS_TEST = '.test-sandbox'; process.env.KS_PORT = '9393';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
const { S, connect, sleep, start, stop } = await import('./lib.mjs');
const { unpackSandbox } = await import('./sandbox.mjs');

const V = `${S}/vault`, own = `${V}/.obsidian/plugins/keyspace`, root = new URL('..', import.meta.url).pathname.slice(1);
const mine = '{\n  "t:plain": [\n    {\n      "modifiers": [\n        "Alt",\n        "Mod"\n      ],\n      "key": "L"\n    }\n  ]\n}';
unpackSandbox(V); mkdirSync(own, { recursive: true });
for (const f of ['main.js', 'manifest.json', 'styles.css']) copyFileSync(root + f, `${own}/${f}`);
writeFileSync(`${own}/data.json`, '{}'); writeFileSync(`${V}/.obsidian/hotkeys.json`, mine);
writeFileSync(`${V}/.obsidian/workspace.json`, '{}'); writeFileSync(`${V}/.obsidian/community-plugins.json`, '[]');
writeFileSync(`${V}/시험.canvas`, '{"nodes":[{"id":"n","type":"text","text":"카드","x":0,"y":0,"width":200,"height":100}],"edges":[]}');

let c, w, n = 0; const failed = [], CA = 3;
const ok = (name, got, want) => { n++; const good = JSON.stringify(got) === JSON.stringify(want); if (!good) failed.push(name); console.log(good ? '통과' : '실패', name, good ? '' : `→ ${JSON.stringify(got)} (기대 ${JSON.stringify(want)})`); };
const until = async (test, what) => { for (let i = 0; i < 60; i++) { try { const v = await test(); if (v) return v; } catch { /* 아직 */ } await sleep(100); } throw Error(`기다려도 안 됨: ${what}`); };
/** 화면에 보이는 요소를 실제 마우스 신호로 누른다 */
const press = async (at, find) => {
  const [x, y] = await until(() => at.run(`(()=>{const e=${find};if(!e)return null;e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return r.width?[r.left+r.width/2,r.top+r.height/2]:null})()`), find);
  await at.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
  for (const type of ['mousePressed', 'mouseReleased']) await at.send('Input.dispatchMouseEvent', { type, x, y, button: 'left', clickCount: 1 });
  await sleep(120);
};
const button = (text, last) => `[...document.querySelectorAll('.keyspace button')].filter(b=>b.textContent.includes('${text}')).at(${last ? -1 : 0})`;
const rules = () => c.run('P().settings.rules');
const pages = async () => (await (await fetch(`http://127.0.0.1:${process.env.KS_PORT}/json`)).json()).filter((t) => t.type === 'page');

try {
  await start(); c = await connect(); const mainId = (await pages())[0].id;
  await c.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await c.run(`(async()=>{window.L=[];window.sleep=ms=>new Promise(r=>setTimeout(r,ms));window.P=()=>app.plugins.plugins.keyspace;await app.plugins.setEnable(true);
    for(const[id,t]of[['canvas','canvas'],['mark','bookmarks']])app.commands.addCommand({id:'t:'+id,name:'시험 '+id,checkCallback:k=>{const v=app.workspace.activeLeaf?.view;const good=v?.getViewType()===t;if(good&&!k)L.push(id+(v.containerEl.win===window?'':' 새 창'));return good}});
    app.commands.addCommand({id:'t:note',name:'시험 note',editorCallback:(e,v)=>{L.push('note'+(v.containerEl.win===window?'':' 새 창'))}});
    for(let i=0;i<15;i++){document.querySelectorAll('.modal-close-button').forEach(b=>b.click());await sleep(100)}
    app.commands.addCommand({id:'t:plain',name:'시험 plain',callback:()=>{L.push('plain')}});
    window.l1=app.workspace.getLeaf(false);await l1.openFile(app.vault.getAbstractFileByPath('Start here.md'),{state:{mode:'source'}});
    window.mark=app.workspace.getLeavesOfType('bookmarks')[0]||app.workspace.getLeftLeaf(false);await mark.setViewState({type:'bookmarks'});
    await app.plugins.loadManifests();await app.plugins.enablePluginAndSave('keyspace');await sleep(300);document.querySelectorAll('.modal-close-button').forEach(b=>b.click())})()`);
  ok('샌드박스에서 켜진다', await c.run('P()?.attached'), true);

  // 실제 설정 창
  await c.run('app.setting.open()');
  const other = await until(async () => (await pages()).find((t) => t.id !== mainId), '설정 창');
  w = await connect((t) => t.id === other.id); await w.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await press(w, `[...document.querySelectorAll('.vertical-tab-nav-item')].find(x=>x.textContent.trim()==='Keyspace')`);
  ok('설정 창에서 메뉴를 누르면 열린다', await w.run(`!!document.querySelector('.keyspace .ks-tree')`), true);
  await w.shot(`${S}/settings.png`);
  await press(w, button('새로 추가')); await press(w, button('(지정 안 함)'));
  const pickerIn = await until(async () => (await w.run(`!!document.querySelector('.prompt')`)) ? 'settings' : (await c.run(`!!document.querySelector('.prompt')`)) ? 'main' : '', '명령 고르기 창');
  ok('명령 고르기가 설정 창 안에 뜬다', pickerIn, 'settings');
  const at = pickerIn === 'main' ? c : w;
  await at.send('Input.insertText', { text: '시험 canvas' }); await sleep(250); await at.shot(`${S}/picker.png`); await at.key('Enter', 0, { vk: 13, text: '\r' }); await sleep(200);
  ok('명령을 고르면 들어간다', (await rules())[0]?.command, 't:canvas');
  await press(w, button('(키 없음)')); await w.key('j', CA); await sleep(100);
  ok('설정 창에서 키를 받는다', (await rules())[0]?.key, { mods: 'Alt,Ctrl', key: 'J' });
  await press(w, button('(키 없음)') + `||${button('Ctrl+Alt+J')}`); await w.key('Escape', 0, { vk: 27 }); await sleep(100);
  ok('Esc는 키 받기만 취소한다', [(await rules())[0]?.key.key, await w.run(`!!document.querySelector('.keyspace .is-on')&&[...document.querySelectorAll('.keyspace button')].some(b=>b.textContent==='키를 누르세요…')`), (await pages()).length], ['J', false, 2]);
  await press(w, button('다른 화면 추가')); await until(() => w.run(`!!document.querySelector('.prompt')`), '화면 고르기 창'); await w.shot(`${S}/views.png`); await w.send('Input.insertText', { text: await c.run('mark.view.getDisplayText()') }); await sleep(200); await w.key('Enter', 0, { vk: 13, text: '\r' }); await sleep(200);
  ok('다른 화면을 추가한다', await c.run('P().settings.views.map(v=>v.id)'), ['bookmarks']);
  await w.shot(`${S}/added.png`);
  await press(w, button('화면 빼기')); ok('한 번 누르면 아직 남는다', await c.run('P().settings.views.length'), 1);
  await press(w, button('화면 빼기')); ok('두 번 누르면 빠진다', await c.run('P().settings.views.length'), 0);
  w.close(); w = null; await c.run('app.setting.close()'); await until(async () => (await pages()).length === 1, '설정 창 닫힘');

  // 새 창
  await c.run(`(async()=>{P().settings.rules=[['canvas','t:canvas'],['edit','t:note']].map(([space,command])=>({space,command,on:true,key:{mods:'Alt,Ctrl',key:'J'}}));window.l2=app.workspace.openPopoutLeaf({x:-3000,y:100,size:{width:900,height:700}});await l2.openFile(app.vault.getAbstractFileByPath('시험.canvas'));await sleep(500)})()`);
  const pop = await until(async () => (await pages()).find((t) => t.id !== mainId), '새 창');
  w = await connect((t) => t.id === pop.id); await w.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await press(w, `document.querySelector('.canvas-wrapper')`); await w.key('j', CA);
  ok('새 창의 캔버스', await c.run('L.splice(0)'), ['canvas 새 창']);
  await w.key('l', CA); ok('새 창에서도 원래 단축키', await c.run('L.splice(0)'), ['plain']);
  await press(c, `l1.view.containerEl.querySelector('.cm-content')`); await c.key('j', CA);
  ok('본 창으로 돌아오면 노트', await c.run('L.splice(0)'), ['note']);
  await press(w, `document.querySelector('.canvas-wrapper')`); await w.key('j', CA); ok('다시 새 창', await c.run('L.splice(0)'), ['canvas 새 창']);
  w.close(); w = null; await c.run('l2.detach()'); await sleep(300);
  await press(c, `l1.view.containerEl.querySelector('.cm-content')`); await c.key('j', CA); ok('새 창을 닫은 뒤에도 작동', await c.run('L.splice(0)'), ['note']);

  // 한글 조합: 입력기가 보내는 순서(229 키 신호 + 조합 글자)를 그대로 보낸다
  await c.run(`(()=>{P().settings.rules=[{space:'any',command:'t:note',on:true,key:{mods:'',key:'H'}},{space:'edit',command:'t:note',on:true,key:{mods:'Alt,Ctrl',key:'J'}}];l1.view.editor.setValue('');l1.view.editor.focus()})()`);
  for (const [code, text] of [['KeyG', 'ㅎ'], ['KeyK', '하'], ['KeyS', '한']]) { await c.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Process', code, windowsVirtualKeyCode: 229 }); await c.send('Input.imeSetComposition', { text, selectionStart: text.length, selectionEnd: text.length }); }
  await c.key('Process', 0, { vk: 229 }); await c.send('Input.insertText', { text: '한' }); await sleep(100);
  ok('한글이 그대로 써진다', [await c.run('l1.view.editor.getValue()'), await c.run('L.splice(0)')], ['한', []]);
  await c.key('j', CA, { key: 'ㅓ' }); ok('한글 상태의 Ctrl+Alt+J', await c.run('L.splice(0)'), ['note']);

  await c.run(`app.plugins.disablePluginAndSave('keyspace')`); await sleep(150);
  ok('단축키 설정 파일이 그대로다', readFileSync(`${V}/.obsidian/hotkeys.json`, 'utf8') === mine, true);
} catch (err) { failed.push('멈춤'); console.error(err); try { await (w || c)?.shot(`${S}/stuck.png`); } catch { /* 창이 닫힘 */ } } finally { try { w?.close(); c?.close(); stop(); } catch { /* 이미 꺼짐 */ } }
console.log(`\n${n - failed.length}/${n} 통과`, failed.join(' / '));
process.exit(failed.length ? 1 : 0);
