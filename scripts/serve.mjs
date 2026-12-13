import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {extname, resolve, sep} from 'node:path';
import {fileURLToPath} from 'node:url';

const root = resolve(fileURLToPath(new URL('../', import.meta.url)));
const types = {'.html':'text/html','.js':'text/javascript','.css':'text/css',
  '.json':'application/json','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp',
  '.woff2':'font/woff2'};
createServer(async (req,res)=>{
  try {
    const path = new URL(req.url,'http://localhost').pathname;
    const relative = decodeURIComponent(path.replace(/^\/(?:wuwa-favorites\/)?/,''));
    const file = resolve(root,relative || 'index.html');
    if (!file.startsWith(root+sep)) throw new Error('Bad path');
    const data = await readFile(file);
    res.writeHead(200,{'Content-Type':(types[extname(file)] ?? 'application/octet-stream')});
    res.end(data);
  } catch {
    res.writeHead(404);
    res.end('Not found');
  }
}).listen(Number(process.argv[2] ?? 8765),'127.0.0.1',()=>console.log('http://127.0.0.1:'+ (process.argv[2] ?? 8765) +'/wuwa-favorites/'));
