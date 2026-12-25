// 시험용 옵시디언: 실제 보관함과 다른 프로필과 포트를 쓰고 창은 화면 밖에 둔다.
import {spawn} from 'node:child_process';import {copyFileSync,writeFileSync,mkdirSync,readFileSync} from 'node:fs';
import {homedir} from 'node:os';import {execFileSync} from 'node:child_process';
const HOME=homedir().replaceAll('\\','/');
// 시험을 나눠 동시에 돌릴 때는 폴더와 포트를 다르게 준다
export const S=new URL('../'+(process.env.KS_TEST||'.test'),import.meta.url).pathname.slice(1);export const PORT=+(process.env.KS_PORT||9392);
export const sleep=ms=>new Promise(r=>setTimeout(r,ms));
export async function start(){mkdirSync(S+'/profile',{recursive:true});mkdirSync(S+'/vault/.obsidian/plugins/keyspace',{recursive:true});const id='ce59ce59ce59ce59';
 writeFileSync(S+'/profile/obsidian.json',JSON.stringify({vaults:{[id]:{path:(S+'/vault').replaceAll('/','\\'),ts:1,open:true}},updateDisabled:true}));
 writeFileSync(S+`/profile/${id}.json`,JSON.stringify({x:-4000,y:100,width:1400,height:900,isMaximized:false,devTools:false,zoom:0}));
 copyFileSync(HOME+'/AppData/Roaming/obsidian/obsidian-1.15.1.asar',S+'/profile/obsidian-1.15.1.asar');
 const p=spawn(HOME+'/AppData/Local/Programs/Obsidian/Obsidian.exe',[`--user-data-dir=${S}/profile`,`--remote-debugging-port=${PORT}`,'--remote-allow-origins=*','--disable-backgrounding-occluded-windows','--disable-renderer-backgrounding','--disable-features=CalculateNativeWinOcclusion'],{detached:true,stdio:'ignore'});p.unref();writeFileSync(S+'/pid',String(p.pid));
 for(let i=0;i<60;i++){await sleep(500);try{const c=await connect();if(await c.run('!!window.app?.workspace?.layoutReady')){c.close();return p.pid}c.close()}catch{}}throw Error('안 뜸')}
export async function connect(match){const l=await(await fetch(`http://127.0.0.1:${PORT}/json`)).json();const t=l.find(x=>x.type==='page'&&(match?match(x):x.url.startsWith('app://')&&!x.url.includes('starter')));if(!t)throw Error('창 없음');
 const ws=new WebSocket(t.webSocketDebuggerUrl);await new Promise((a,b)=>{ws.onopen=a;ws.onerror=b});let n=0;const w=new Map();ws.onmessage=m=>{const d=JSON.parse(m.data);if(d.id){const x=w.get(d.id);w.delete(d.id);d.error?x[1](Error(d.error.message)):x[0](d.result)}};
 const send=(method,params={})=>new Promise((a,b)=>{w.set(++n,[a,b]);ws.send(JSON.stringify({id:n,method,params}))});
 const run=async e=>{const r=await send('Runtime.evaluate',{expression:e,awaitPromise:true,returnByValue:true});if(r.exceptionDetails)throw Error(r.exceptionDetails.exception?.description??r.exceptionDetails.text);return r.result.value};
 const key=async(k,mod=0,o={})=>{const code=/^[a-z]$/i.test(k)?'Key'+k.toUpperCase():k,vk=o.vk??k.toUpperCase().charCodeAt(0);const b={key:o.key??k,code,windowsVirtualKeyCode:vk,modifiers:mod};await send('Input.dispatchKeyEvent',{type:o.text?'keyDown':'rawKeyDown',text:o.text,...b});await send('Input.dispatchKeyEvent',{type:'keyUp',...b});await sleep(120)};
 const shot=async f=>writeFileSync(f,Buffer.from((await send('Page.captureScreenshot',{format:'png'})).data,'base64'));
 return{send,run,key,shot,close:()=>ws.close()}}
export const stop=()=>execFileSync('taskkill',['/PID',readFileSync(S+'/pid','utf8'),'/T','/F'],{stdio:'ignore'});
if(process.argv[2]==='stop')stop(),process.exit(0);
if(process.argv[2]==='start')console.log(await start()),process.exit(0);
