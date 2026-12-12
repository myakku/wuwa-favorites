import {readFileSync, writeFileSync, existsSync, mkdtempSync, rmSync} from 'node:fs';
import {spawn} from 'node:child_process';
import {createHash} from 'node:crypto';
import {join, resolve, sep} from 'node:path';
import {fileURLToPath, pathToFileURL} from 'node:url';
import '../assets/catalog.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const browser = process.env.WEBP_BROWSER || 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
const quality = 0.95;
const catalog = globalThis.WUWA_CATALOG;
const paths = [...new Set(catalog.characters.flatMap(character => [character,...(character.appearances ?? [])])
  .flatMap(character => [character.art,...(character.icons ?? []),...(character.outfits ?? []).map(outfit => outfit.art)])
  .filter(Boolean))];
const originals = paths.filter(path => /^assets\/(splash|portraits|outfits)\/.+\.png$/i.test(path));
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const hashes = new Map(paths.map(path => [path,hash(readFileSync(resolve(root,path)))]));
const conversions = new Map();

async function openBrowser(temporary) {
  const profile=join(temporary,'profile');
  const page=join(temporary,'encode.html');
  writeFileSync(page,'<!doctype html><meta charset="utf-8">');
  const processHandle=spawn(browser,[
    '--headless=new','--disable-gpu','--allow-file-access-from-files','--disable-background-networking',
    '--user-data-dir='+profile,'--remote-debugging-port=0',pathToFileURL(page).href
  ],{windowsHide:true,stdio:'ignore'});
  let socket;
  try {
    let tabs;
    for (let i=0;i<100;i++) {
      try {
        const port=readFileSync(join(profile,'DevToolsActivePort'),'utf8').split(/\r?\n/)[0];
        tabs=await fetch('http://127.0.0.1:'+port+'/json').then(response=>response.json());
        if (tabs.some(tab=>tab.type==='page' && tab.url.startsWith('file:'))) break;
      } catch {}
      await new Promise(resolve=>setTimeout(resolve,150));
    }
    const tab=tabs?.find(tab=>tab.type==='page' && tab.url.startsWith('file:'));
    if (!tab) throw Error('Browser did not open the conversion page');
    socket=new WebSocket(tab.webSocketDebuggerUrl);
    await new Promise((done,fail)=>{
      socket.addEventListener('open',done,{once:true});
      socket.addEventListener('error',fail,{once:true});
    });
    let id=0;
    const pending=new Map();
    socket.addEventListener('message',event=>{
      const message=JSON.parse(event.data);
      if (!message.id) return;
      const request=pending.get(message.id);
      if (request) {pending.delete(message.id);request(message);}
    });
    return {
      async evaluate(expression) {
        const message=await new Promise((done,fail)=>{
          const requestId=++id;
          const timer=setTimeout(()=>{pending.delete(requestId);fail(Error('Browser conversion timed out'));},120000);
          pending.set(requestId,data=>{clearTimeout(timer);done(data);});
          socket.send(JSON.stringify({id:requestId,method:'Runtime.evaluate',params:{expression,awaitPromise:true,returnByValue:true}}));
        });
        if (message.error || message.result?.exceptionDetails)
          throw Error(message.result?.exceptionDetails?.exception?.description ?? JSON.stringify(message.error ?? message.result.exceptionDetails));
        return message.result.result.value;
      },
      async close(){
        socket.close();
        if (processHandle.exitCode === null) {
          const exited = new Promise(resolve=>processHandle.once('exit',resolve));
          processHandle.kill();
          await Promise.race([exited,new Promise(resolve=>setTimeout(resolve,3000))]);
        }
      }
    };
  } catch(error) {
    socket?.close();
    processHandle.kill();
    throw error;
  }
}

async function encode(path, session) {
  const imageUrl = pathToFileURL(resolve(root,path)).href;
  const {data,report}=await session.evaluate(`
(async()=>{
  const image = new Image();
  image.src = ${JSON.stringify(imageUrl)};
  await image.decode();
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(image,0,0);
  const source = ctx.getImageData(0,0,canvas.width,canvas.height).data;
  const encoded = canvas.toDataURL('image/webp',${quality});
  if (!encoded.startsWith('data:image/webp;base64,')) throw Error('WebP encoder unavailable');
  const result = new Image();
  result.src = encoded;
  await result.decode();
  if (result.naturalWidth !== canvas.width || result.naturalHeight !== canvas.height)
    throw Error('Dimensions differ');
  ctx.clearRect(0,0,canvas.width,canvas.height);
  ctx.drawImage(result,0,0);
  const decoded = ctx.getImageData(0,0,canvas.width,canvas.height).data;
  let transparent = 0;
  let partial = 0;
  for (let i=3;i<source.length;i+=4) {
    if (source[i] !== decoded[i]) throw Error('Alpha changed at pixel '+((i-3)/4));
    if (source[i] === 0) transparent++;
    else if (source[i] < 255) partial++;
  }
  const report = {width:canvas.width,height:canvas.height,transparent,partial};
  return {data:encoded.split(',')[1],report};
})()`);
  const bytes = Buffer.from(data,'base64');
  if (bytes.toString('ascii',0,4) !== 'RIFF' || bytes.toString('ascii',8,12) !== 'WEBP')
    throw Error('Invalid WebP: '+path);
  return {bytes,report};
}

if (!originals.length) {
  console.log('No active PNG artwork to convert. Existing WebP files and PNG originals are untouched.');
} else {
  const temporary = mkdtempSync(join(root,'.webp-art-'));
  let session;
  try {
    session=await openBrowser(temporary);
    for (const path of originals) {
      const target = path.replace(/\.png$/i,'.webp');
      if (existsSync(resolve(root,target))) throw Error('Destination already exists: '+target);
      const {bytes,report} = await encode(path,session);
      const source = readFileSync(resolve(root,path));
      if (bytes.length >= source.length) throw Error('WebP is not smaller: '+path);
      conversions.set(path,{target,bytes,report});
      console.log(path,source.length,'→',bytes.length,JSON.stringify(report));
    }
    for (const [path,originalHash] of hashes) {
      if (hash(readFileSync(resolve(root,path))) !== originalHash) throw Error('Source changed: '+path);
    }
    for (const {target,bytes} of conversions.values()) writeFileSync(resolve(root,target),bytes,{flag:'wx'});
    const localPath = path => conversions.get(path)?.target ?? path;
    for (const character of catalog.characters.flatMap(c=>[c,...(c.appearances ?? [])])) {
      if (character.art) character.art=localPath(character.art);
      if (character.icons) character.icons=character.icons.map(localPath);
      for (const outfit of character.outfits ?? []) outfit.art=localPath(outfit.art);
    }
    const sourcePath=resolve(root,'assets/sources.json');
    const sources=JSON.parse(readFileSync(sourcePath,'utf8'));
    for (const character of Object.values(sources.characters)) {
      for (const item of [character.art,character.icon]) {
        if (!conversions.has(item?.local)) continue;
        item.originalLocal=item.local;
        item.local=localPath(item.local);
      }
    }
    for (const outfit of sources.outfits.assets) {
      if (!conversions.has(outfit.art)) continue;
      outfit.originalLocal=outfit.art;
      outfit.art=localPath(outfit.art);
    }
    sources.webpConversion ??= {quality:95,assets:{}};
    for (const [path,{target,bytes,report}] of conversions) {
      sources.webpConversion.assets[target]={
        original:path,originalSha256:hashes.get(path),originalBytes:readFileSync(resolve(root,path)).length,
        webpBytes:bytes.length,alphaPreserved:true,...report
      };
    }
    writeFileSync(resolve(root,'assets/catalog.js'),'globalThis.WUWA_CATALOG = '+JSON.stringify(catalog,null,2)+';\n');
    writeFileSync(sourcePath,JSON.stringify(sources,null,2)+'\n');
    console.log('Converted '+conversions.size+' PNGs at WebP quality 95; originals and existing WebPs unchanged.');
  } finally {
    await session?.close();
    const parent = resolve(root)+sep;
    if (!resolve(temporary).startsWith(parent+'.webp-art-')) throw Error('Unexpected temporary path');
    rmSync(temporary,{recursive:true,force:true,maxRetries:12,retryDelay:250});
  }
}
