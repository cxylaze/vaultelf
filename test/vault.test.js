import test from 'node:test'; import assert from 'node:assert/strict';
import { classifyDocument, makeVaultRecord } from '../vault.js';
import { handleMcpMessage } from '../mcp.js';
import { createBoxVault } from '../box.js';
test('classifies receipt/warranty/bounty',()=>{
 assert.equal(classifyDocument('Receipt Total Rp45.000 2026-12-26').folder,'Receipts');
 assert.equal(classifyDocument('Warranty coverage until 2027-01-01').folder,'Warranties');
 assert.equal(classifyDocument('Bug bounty team reply acknowledged triage').folder,'Bounty Evidence');
});
test('duplicate not filed twice + secrets redacted',()=>{
 const a=makeVaultRecord({text:'Receipt Total $10 api_key=supersecretvalue'},[]);
 const b=makeVaultRecord({text:'Receipt Total $10 api_key=supersecretvalue'},[a]);
 assert.equal(b.status,'Duplicate — already filed'); assert.ok(!JSON.stringify(b).includes('supersecretvalue'));
});
test('box gateway discovery + upload',async()=>{
 const calls=[];
 const fetchImpl=async(url,init={})=>{calls.push(url);
  if(String(url).includes('gateway/list')) return {ok:true,json:async()=>({connections:[{provider:'box',gateway_base_url:'https://api.box.com'}]})};
  if(String(url).includes('/folders/0/items')) return {ok:true,text:async()=>JSON.stringify({entries:[]})};
  if(String(url).endsWith('/2.0/folders')) return {ok:true,text:async()=>JSON.stringify({id:'f'+calls.length})};
  if(String(url).includes('upload.box.com')) return {ok:true,json:async()=>({entries:[{id:'123'}]})};
  return {ok:true,text:async()=>JSON.stringify({name:'cxylaze'})};};
 const box=createBoxVault({fetchImpl});
 const out=await box.fileRecord({id:'VAULT-1',title:'Receipt',folder:'Receipts'},'hello');
 assert.equal(out.filed,true); assert.equal(out.fileId,'123');
});
test('mcp tools',async()=>{
 const list=await handleMcpMessage({jsonrpc:'2.0',id:1,method:'tools/list'},async()=>({}));
 assert.equal(list.result.tools.length,3);
 const call=await handleMcpMessage({jsonrpc:'2.0',id:2,method:'tools/call',params:{name:'vaultelf_classify',arguments:{text:'Receipt $5'}}},async(n,a)=>classifyDocument(a.text));
 assert.equal(call.result.structuredContent.folder,'Receipts');
});
