export const MCP_PROTOCOL_VERSION='2025-03-26';
export const MCP_TOOLS=[
 {name:'vaultelf_file',description:'Classify a synthetic document, file it to Box folder by category, remember in Pinecone. Duplicates are not filed twice.',inputSchema:{type:'object',properties:{text:{type:'string',maxLength:8000}},required:['text'],additionalProperties:false},annotations:{readOnlyHint:false,destructiveHint:false,openWorldHint:false}},
 {name:'vaultelf_classify',description:'Classify only: category, Box folder, amount, date, hash. No filing.',inputSchema:{type:'object',properties:{text:{type:'string',maxLength:8000}},required:['text'],additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}},
 {name:'vaultelf_search',description:'Semantic search over filed vault records.',inputSchema:{type:'object',properties:{query:{type:'string',maxLength:500}},required:['query'],additionalProperties:false},annotations:{readOnlyHint:true,destructiveHint:false,openWorldHint:false}},
];
const err=(id,code,message)=>({jsonrpc:'2.0',id:id??null,error:{code,message}});
const ok=(id,result)=>({jsonrpc:'2.0',id,result});
export async function handleMcpMessage(m,run){
 if(!m||m.jsonrpc!=='2.0'||typeof m.method!=='string') return err(m?.id,-32600,'Invalid Request');
 if(m.method.startsWith('notifications/')) return null;
 switch(m.method){
  case 'initialize': return ok(m.id,{protocolVersion:m.params?.protocolVersion||MCP_PROTOCOL_VERSION,capabilities:{tools:{listChanged:false}},serverInfo:{name:'vaultelf',version:'0.1.0'},instructions:'VaultElf MCP: file evidence to Box, remember in Pinecone, duplicates refused.'});
  case 'ping': return ok(m.id,{});
  case 'tools/list': return ok(m.id,{tools:MCP_TOOLS});
  case 'tools/call':{
    const tool=MCP_TOOLS.find(t=>t.name===m.params?.name);
    if(!tool) return err(m.id,-32602,`Unknown tool: ${m.params?.name}`);
    const out=await run(tool.name,m.params?.arguments||{});
    return ok(m.id,{content:[{type:'text',text:JSON.stringify(out,null,2)}],structuredContent:out,isError:!!out.error});
  }
  default: return err(m.id,-32601,`Method not found: ${m.method}`);
 }
}
