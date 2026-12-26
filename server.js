import { createServer } from 'node:http';
import { appendFile, mkdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyDocument, makeVaultRecord, recordText, redactSecrets } from './vault.js';
import { createBoxVault } from './box.js';
import { createPineconeMemory } from './pinecone.js';
import { clientKey, createRateLimiter } from './guard.js';
import { handleMcpMessage } from './mcp.js';

const root=dirname(fileURLToPath(import.meta.url));
const dataDir=process.env.VAULTELF_DATA_DIR||join(root,'data');
const recordFile=join(dataDir,'records.jsonl');
const port=Number(process.env.PORT||8080);
await mkdir(dataDir,{recursive:true});
const box=createBoxVault(); const pinecone=createPineconeMemory();
const ipLimiter=createRateLimiter({limit:30,windowMs:3600000});
const globalLimiter=createRateLimiter({limit:500,windowMs:86400000});
let records=[];
if(existsSync(recordFile)){for(const line of (await readFile(recordFile,'utf8')).split('\n').filter(Boolean)){try{records.push(JSON.parse(line));}catch{}}}
const seeds=[
 {text:'Receipt\nCoffee shop\nTotal Rp45.000\n2026-12-26\nPaid cash'},
 {text:'Warranty card\nLaptop serial number SN-123\nCoverage until 2027-12-26'},
 {text:'Bug bounty team reply\nAcknowledged. Security team will contact you. Please wait.\nSeverity: Low'},
];
if(records.length===0){for(const s of seeds){const r=makeVaultRecord(s,records);records.push(r);await appendFile(recordFile,JSON.stringify(r)+'\n');}}

function sendJson(res,status,body){res.writeHead(status,{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'});res.end(JSON.stringify(body,null,2));}
async function readJson(req){let raw='';for await(const c of req){raw+=c;if(raw.length>65536)throw Object.assign(new Error('body too large'),{status:413});}return raw?JSON.parse(raw):{};}
async function connectors(){const [b,p]=await Promise.allSettled([box.status(),pinecone.status()]);return{box:b.status==='fulfilled'?b.value:{connected:false,error:b.reason.message},pinecone:p.status==='fulfilled'?p.value:{connected:false,error:p.reason.message}};}
async function fileDocument(text){
  const record=makeVaultRecord({text},records);
  if(record.duplicateOf) return {...record,box:{filed:false,reason:'duplicate'},memory:{upserted:false}};
  records.push(record); await appendFile(recordFile,JSON.stringify(record)+'\n');
  let boxResult; try{boxResult=await box.fileRecord(record,`${recordText(record)}\n\n${redactSecrets(text).slice(0,8000)}`);}catch(e){boxResult={filed:false,error:e.message};}
  let memory; try{const r=await pinecone.rememberReceipts([{...record,project:record.category,surface:record.folder,observed:record.title,teamReply:'',status:record.status,severity:'Low',reasons:[record.summary]}]);memory={upserted:r.upserted>0};}catch(e){memory={upserted:false,error:e.message};}
  return {...record,box:boxResult,memory};
}
async function searchVault(query){
  const q=query.toLowerCase();
  const local=records.filter(r=>JSON.stringify(r).toLowerCase().includes(q)).slice(0,10);
  let semantic=[]; try{semantic=await pinecone.searchSimilar({project:query,title:query,surface:'',observed:query,teamReply:'',severity:'Low'},5);}catch{}
  return {query,local,semantic};
}
const server=createServer(async(req,res)=>{
 try{
  const url=new URL(req.url,`http://${req.headers.host||'localhost'}`);
  if(req.method==='GET'&&url.pathname==='/'){const html=await readFile(join(root,'public','index.html'),'utf8');res.writeHead(200,{'content-type':'text/html; charset=utf-8','cache-control':'no-store','content-security-policy':"default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'"});res.end(html);return;}
  if(req.method==='GET'&&url.pathname==='/healthz'){sendJson(res,200,{ok:true,app:'VaultElf',records:records.length,connectors:await connectors()});return;}
  if(req.method==='GET'&&url.pathname==='/api/records'){sendJson(res,200,{records:[...records].reverse().slice(0,100),connectors:await connectors()});return;}
  if(req.method==='GET'&&url.pathname==='/mcp'){sendJson(res,200,{name:'vaultelf',transport:'streamable-http',protocol:'MCP JSON-RPC 2.0',endpoint:'POST /mcp',tools:['vaultelf_file','vaultelf_classify','vaultelf_search']});return;}
  if(req.method==='POST'&&['/api/file','/api/classify','/api/search','/mcp'].includes(url.pathname)){
    if(!ipLimiter.check(clientKey(req)).allowed||!globalLimiter.check('global').allowed){sendJson(res,429,{error:'rate limited'});return;}
    const input=await readJson(req);
    if(url.pathname==='/mcp'){
      const run=async(name,args)=>{
        if(name==='vaultelf_file') return fileDocument(String(args.text||''));
        if(name==='vaultelf_classify') return classifyDocument(String(args.text||''));
        return searchVault(String(args.query||''));
      };
      const msgs=Array.isArray(input)?input:[input]; const replies=[];
      for(const m of msgs){const r=await handleMcpMessage(m,run); if(r)replies.push(r);}
      if(!replies.length){res.writeHead(202);res.end();return;}
      sendJson(res,200,Array.isArray(input)?replies:replies[0]); return;
    }
    if(url.pathname==='/api/search'){sendJson(res,200,await searchVault(String(input.query||'')));return;}
    const text=String(input.text||'');
    if(!text.trim()||text.length>8000){sendJson(res,400,{error:'text required, max 8000 chars'});return;}
    if(url.pathname==='/api/classify'){sendJson(res,200,{document:classifyDocument(text)});return;}
    const record=await fileDocument(text);
    sendJson(res,record.duplicateOf?409:201,{record,connectors:await connectors()}); return;
  }
  sendJson(res,404,{error:'not found'});
 }catch(e){sendJson(res,e.status||400,{error:e.message});}
});
server.listen(port,'0.0.0.0',()=>console.log(`VaultElf listening on http://0.0.0.0:${port}`));
