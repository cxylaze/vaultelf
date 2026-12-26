// Box connector via Sprites gateway: key stays off the Sprite.
// Discovery mirrors the Pinecone connector pattern.
const DISCOVERY_URL = 'http://sprite.internal/v1/gateway/list';
function trimSlash(v=''){return String(v).replace(/\/+$/,'');}
function findBox(payload){
  const c=[...(payload?.connections||[]),...(payload?.connectors||[]),...(Array.isArray(payload)?payload:[])];
  return c.find(x=>[x.provider,x.provider_id,x.id,x.name,x.display_name].filter(Boolean).join(' ').toLowerCase().includes('box'));
}
export function createBoxVault(options={}){
  const fetchImpl=options.fetchImpl||globalThis.fetch;
  const env=options.env||process.env;
  let base=trimSlash(options.gatewayBaseUrl||env.BOX_GATEWAY_BASE_URL||'');
  let rootFolderId=null; const folderCache=new Map();
  async function discover(){
    if(base) return base;
    const r=await fetchImpl(options.discoveryUrl||env.BOX_CONNECTOR_DISCOVERY_URL||DISCOVERY_URL,{signal:AbortSignal.timeout(3000),headers:{accept:'application/json'}});
    if(!r.ok) throw new Error(`box_discovery_${r.status}`);
    const conn=findBox(await r.json());
    base=trimSlash(conn?.gateway_base_url||conn?.gatewayBaseUrl||conn?.gateway_url||conn?.url||'');
    if(!base) throw new Error('box_connector_not_assigned');
    return base;
  }
  async function api(path,init={}){
    const b=await discover();
    const r=await fetchImpl(`${b}${path}`,{...init,signal:init.signal||AbortSignal.timeout(25000),headers:{'content-type':'application/json',...(init.headers||{})}});
    const text=await r.text(); let body={}; try{body=text?JSON.parse(text):{};}catch{body={raw:text.slice(0,300)};}
    if(!r.ok){const e=new Error(`box_gateway_${r.status}`);e.status=r.status;e.body=body;throw e;}
    return body;
  }
  async function ensureFolder(name,parentId='0'){
    const key=`${parentId}/${name}`;
    if(folderCache.has(key)) return folderCache.get(key);
    const list=await api(`/2.0/folders/${parentId}/items?fields=id,name,type&limit=1000`);
    let folder=(list.entries||[]).find(e=>e.type==='folder'&&e.name===name);
    if(!folder) folder=await api('/2.0/folders',{method:'POST',body:JSON.stringify({name,parent:{id:parentId}})});
    folderCache.set(key,folder.id); return folder.id;
  }
  async function status(){
    try{ const me=await api('/2.0/users/me'); return {connected:true,user:me.name||me.login||'Box user'}; }
    catch(e){ return {connected:false,error:e.message}; }
  }
  async function fileRecord(record, text){
    const root=rootFolderId||(rootFolderId=await ensureFolder('VaultElf'));
    const folderId=await ensureFolder(record.folder,root);
    const filename=`${record.id}-${record.title.replace(/[^\w\- ]+/g,'').trim().slice(0,60)||'document'}.txt`;
    const form=new FormData();
    form.append('attributes',JSON.stringify({name:filename,parent:{id:folderId}}));
    form.append('file',new Blob([text],{type:'text/plain'}),filename);
    const b=await discover();
    const uploadBase=b.replace(/api\.box\.com/,'upload.box.com');
    const r=await fetchImpl(`${uploadBase}/upload/files/content`,{method:'POST',body:form,signal:AbortSignal.timeout(30000)});
    const body=await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(`box_upload_${r.status}`);
    const entry=(body.entries||[])[0]||{};
    return {filed:true,fileId:entry.id||null,filename,folder:record.folder,boxUrl:entry.id?`https://app.box.com/file/${entry.id}`:null};
  }
  return {status,fileRecord,discover};
}
