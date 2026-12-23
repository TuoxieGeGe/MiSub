// Managed users are deliberately isolated from legacy MiSub profiles.
// D1 is mandatory: eventually-consistent KV cannot guarantee revocation.
import yaml from 'js-yaml';
import { authMiddleware } from './auth-middleware.js';
import { base64EncodeUtf8 } from './utils.js';
import { generateBuiltinClashConfig } from './subscription/builtin-clash-generator.js';
import { resolveSafeDnsConfig } from './subscription/safe-dns.js';
import { singleGroupForClashMi, wantsClashMiSingleGroup } from './subscription/clashmi-single.js';

const SELECT = '🚀 节点选择';
const MARKER = '00000000-0000-4000-8000-000000000000';
const LEASE_SECONDS = 30;
const schemas = new WeakMap();
const SCHEMA = [
    'CREATE TABLE IF NOT EXISTS tx_managed_agents (id TEXT PRIMARY KEY, name TEXT NOT NULL, token_hash TEXT NOT NULL UNIQUE, last_seen INTEGER NOT NULL DEFAULT 0)',
    'CREATE TABLE IF NOT EXISTS tx_managed_nodes (id TEXT PRIMARY KEY, agent_id TEXT NOT NULL REFERENCES tx_managed_agents(id) ON DELETE CASCADE, name TEXT NOT NULL, links TEXT NOT NULL, protocol TEXT NOT NULL, present INTEGER NOT NULL DEFAULT 1)',
    'CREATE TABLE IF NOT EXISTS tx_managed_users (id TEXT PRIMARY KEY, name TEXT NOT NULL, token TEXT NOT NULL UNIQUE, credential TEXT NOT NULL UNIQUE, enabled INTEGER NOT NULL DEFAULT 1, created INTEGER NOT NULL)',
    'CREATE TABLE IF NOT EXISTS tx_managed_bindings (user_id TEXT NOT NULL REFERENCES tx_managed_users(id) ON DELETE CASCADE, node_id TEXT NOT NULL REFERENCES tx_managed_nodes(id) ON DELETE CASCADE, PRIMARY KEY(user_id,node_id))',
    'CREATE INDEX IF NOT EXISTS tx_managed_node_agent_idx ON tx_managed_nodes(agent_id)',
];
const HEADERS = { 'Cache-Control': 'private, no-store, max-age=0', 'CDN-Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'Referrer-Policy': 'no-referrer' };
const resp = (data, status=200) => new Response(JSON.stringify(data), {status,headers:{...HEADERS,'Content-Type':'application/json; charset=utf-8'}});
const fail = (status,message) => resp({error:message},status);
const token = () => Array.from(crypto.getRandomValues(new Uint8Array(32)),n=>n.toString(16).padStart(2,'0')).join('');
const hash = async (s) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(s))),n=>n.toString(16).padStart(2,'0')).join('');
const now = () => Math.floor(Date.now()/1000);
const idPattern = /^[a-zA-Z0-9_-]{1,80}$/;
const validName = (s) => typeof s==='string' && s.trim().length>0 && s.length<=100 && !/[\x00-\x1f\x7f]/.test(s);
async function ensure(db) {
    if (!schemas.has(db)) {
        const result = db.batch(SCHEMA.map(sql=>db.prepare(sql)));
        schemas.set(db,result);
        result.catch(()=>schemas.delete(db));
    }
    await schemas.get(db);
    return typeof db.withSession==='function' ? db.withSession('first-primary') : db;
}
async function body(request) {
    const reader=request.body?.getReader();
    const chunks=[]; let size=0;
    if (!reader) throw new Error('请求缺少 JSON');
    try {
        for (;;) {
            const {value,done}=await reader.read(); if(done) break;
            size+=value.byteLength;
            if(size>128*1024) {await reader.cancel();throw new Error('请求体过大');}
            chunks.push(value);
        }
    } finally {reader.releaseLock();}
    const bytes=new Uint8Array(size); let offset=0;
    for (const chunk of chunks) {bytes.set(chunk,offset);offset+=chunk.byteLength;}
    return JSON.parse(new TextDecoder().decode(bytes));
}
const all=async (db,sql,...args)=>(await db.prepare(sql).bind(...args).all()).results||[];
const first=(db,sql,...args)=>db.prepare(sql).bind(...args).first();
const stmt=(db,sql,...args)=>db.prepare(sql).bind(...args);

function cleanNode(raw,agentId) {
    if (!idPattern.test(raw?.id||'') || !validName(raw.name) || !Array.isArray(raw.links) || raw.links.length<1 || raw.links.length>2) throw new Error('无效节点');
    const urls=raw.links.map(value=>{
        if (typeof value!=='string' || value.length>2048) throw new Error('无效节点链接');
        const url=new URL(value);
        if (!['vless:','hysteria2:'].includes(url.protocol) || !url.hostname || !url.port || url.username!==MARKER || url.password) throw new Error('节点链接必须使用占位凭据');
        if (url.protocol==='vless:' && (url.searchParams.get('security')!=='reality'||!url.searchParams.get('pbk'))) throw new Error('仅支持 VLESS Reality');
        return url.toString();
    });
    const protocol=new URL(urls[0]).protocol.slice(0,-1);
    if(!urls.every(link=>new URL(link).protocol===protocol+':'))throw new Error('节点协议不一致');
    return {id:agentId+':'+raw.id,name:raw.name.trim(),links:urls,protocol};
}
export function linkForUser(template,credential) {
    const url=new URL(template);
    if(url.username!==MARKER || url.password) throw new Error('非托管节点模板');
    url.username=credential;
    return url.toString();
}
export function renderManagedClash(links,userAgent='',params=new URLSearchParams()) {
    const cfg=yaml.load(generateBuiltinClashConfig(links.join('\n'),{isMeta:true,ruleLevel:'base',userAgent,skipCertVerify:false}));
    if (!Array.isArray(cfg?.proxies)||!cfg.proxies.length) throw new Error('无有效托管节点');
    cfg.mode='rule';
    cfg.dns=resolveSafeDnsConfig('',{proxyGroup:SELECT});
    cfg.ipv6=cfg.proxies.some(p=>typeof p.server==='string'&&p.server.includes(':'));
    cfg.dns.ipv6=cfg.ipv6;
    cfg['proxy-groups']=[{name:SELECT,type:'select',proxies:cfg.proxies.map(p=>p.name)}];
    delete cfg['proxy-providers']; delete cfg['rule-providers'];
    cfg.rules=[
        'GEOSITE,private,DIRECT','DOMAIN-SUFFIX,local,DIRECT','DOMAIN-SUFFIX,localhost,DIRECT',
        'IP-CIDR,127.0.0.0/8,DIRECT,no-resolve','IP-CIDR,10.0.0.0/8,DIRECT,no-resolve',
        'IP-CIDR,172.16.0.0/12,DIRECT,no-resolve','IP-CIDR,192.168.0.0/16,DIRECT,no-resolve',
        'IP-CIDR,100.64.0.0/10,DIRECT,no-resolve','IP-CIDR,169.254.0.0/16,DIRECT,no-resolve',
        'IP-CIDR6,::1/128,DIRECT,no-resolve','IP-CIDR6,fc00::/7,DIRECT,no-resolve','IP-CIDR6,fe80::/10,DIRECT,no-resolve',
        'DOMAIN-SUFFIX,cn,DIRECT','GEOSITE,CN,DIRECT','GEOIP,CN,DIRECT','MATCH,'+SELECT];
    // Never send these per-user credentials to a third-party converter.
    const rendered=yaml.dump(cfg,{lineWidth:-1,noRefs:true});
    return wantsClashMiSingleGroup(userAgent,params)?singleGroupForClashMi(rendered):rendered;
}

async function handleAgent(request,db,path) {
    const bearer=request.headers.get('Authorization')?.match(/^Bearer ([a-f0-9]{64})$/)?.[1];
    if(!bearer) return fail(401,'代理认证失败');
    const agent=await first(db,'SELECT id FROM tx_managed_agents WHERE token_hash=?',await hash(bearer));
    if(!agent)return fail(401,'代理认证失败');
    if(path==='/managed/agent/inventory' && request.method==='POST') {
        const payload=await body(request);
        if(!Array.isArray(payload.nodes)||payload.nodes.length>64)return fail(400,'节点清单不合法');
        const nodes=payload.nodes.map(n=>cleanNode(n,agent.id));
        if(new Set(nodes.map(n=>n.id)).size!==nodes.length)return fail(400,'节点 ID 重复');
        const ops=[stmt(db,'UPDATE tx_managed_nodes SET present=0 WHERE agent_id=?',agent.id)];
        for(const n of nodes)ops.push(stmt(db,'INSERT INTO tx_managed_nodes(id,agent_id,name,links,protocol,present) VALUES(?,?,?,?,?,1) ON CONFLICT(id) DO UPDATE SET name=excluded.name,links=excluded.links,protocol=excluded.protocol,present=1 WHERE agent_id=excluded.agent_id',n.id,agent.id,n.name,JSON.stringify(n.links),n.protocol));
        ops.push(stmt(db,'UPDATE tx_managed_agents SET last_seen=? WHERE id=?',now(),agent.id));
        await db.batch(ops);
        return resp({ok:true});
    }
    if(path==='/managed/agent/snapshot'&&request.method==='GET') {
        const rows=await all(db,'SELECT n.id AS node_id,u.id AS user_id,u.credential FROM tx_managed_nodes n JOIN tx_managed_bindings b ON b.node_id=n.id JOIN tx_managed_users u ON u.id=b.user_id WHERE n.agent_id=? AND n.present=1 AND u.enabled=1 ORDER BY n.id,u.id',agent.id);
        return resp({agentId:agent.id,leaseSeconds:LEASE_SECONDS,users:rows.map(r=>({node:r.node_id.slice(agent.id.length+1),id:r.user_id,credential:r.credential}))});
    }
    return fail(405,'不支持的代理操作');
}
async function handleSubscription(request,db,path) {
    if(request.method!=='GET')return fail(405,'仅允许 GET');
    const key=path.slice('/managed/sub/'.length);
    if(!/^[a-f0-9]{64}$/.test(key))return fail(404,'订阅不存在');
    // Single query on primary: revoked/deleted users cannot get cached raw links.
    const rows=await all(db,'SELECT u.credential,n.links FROM tx_managed_users u JOIN tx_managed_bindings b ON b.user_id=u.id JOIN tx_managed_nodes n ON n.id=b.node_id WHERE u.token=? AND u.enabled=1 AND n.present=1 ORDER BY n.name,n.id',key);
    if(!rows.length)return fail(404,'订阅已停用或无可用节点');
    const links=rows.flatMap(r=>JSON.parse(r.links).map(link=>linkForUser(link,r.credential)));
    const params=new URL(request.url).searchParams;
    const ua=request.headers.get('User-Agent')||'';
    const format=params.get('format')||(/shadowrocket|v2rayn|nekobox/i.test(ua)?'base64':'clash');
    if(format==='base64'||format==='raw') {
        const raw=links.join('\n');
        const output=format==='raw'?raw:base64EncodeUtf8(raw);
        return new Response(output,{headers:{...HEADERS,'Content-Type':'text/plain; charset=utf-8'}});
    }
    if(format!=='clash'&&format!=='mihomo')return fail(400,'目前支持 Clash/Mihomo、raw、base64');
    return new Response(renderManagedClash(links,ua,params),{headers:{...HEADERS,'Content-Type':'text/yaml; charset=utf-8'}});
}
export async function handleManagedRequest(request,env,path,authorize=authMiddleware) {
    // Never read or initialize private tables for unauthenticated admin requests.
    const isAgent=path.startsWith('/managed/agent/');
    const isSub=path.startsWith('/managed/sub/');
    if(!isAgent&&!isSub&&!(await authorize(request,env)))return fail(401,'请登录');
    if(!env.TXDEV_MANAGED_DB)return fail(503,'托管用户功能需要 Cloudflare D1 绑定 TXDEV_MANAGED_DB，不使用 KV');
    try {
        const db=await ensure(env.TXDEV_MANAGED_DB);
        if(isAgent)return await handleAgent(request,db,path);
        if(isSub)return await handleSubscription(request,db,path);
        if(path==='/managed'&&request.method==='GET') {
            const agents=await all(db,'SELECT id,name,last_seen FROM tx_managed_agents ORDER BY name');
            const nodes=await all(db,'SELECT id,agent_id,name,protocol,present FROM tx_managed_nodes ORDER BY name');
            const users=await all(db,'SELECT id,name,token,enabled,created FROM tx_managed_users ORDER BY created DESC');
            const bindings=await all(db,'SELECT user_id,node_id FROM tx_managed_bindings');
            return resp({agents,nodes,users,bindings});
        }
        if(path==='/managed/agents'&&request.method==='POST') {
            const p=await body(request);
            if(!validName(p.name))return fail(400,'请输入服务器名称');
            const id=crypto.randomUUID(),secret=token();
            await stmt(db,'INSERT INTO tx_managed_agents(id,name,token_hash) VALUES(?,?,?)',id,p.name.trim(),await hash(secret)).run();
            return resp({id,secret},201);
        }
        const removeAgent=path.match(/^\/managed\/agents\/([a-zA-Z0-9_-]{1,80})$/);
        if(removeAgent&&request.method==='DELETE') {
            const id=removeAgent[1];
            await db.batch([stmt(db,'DELETE FROM tx_managed_bindings WHERE node_id IN (SELECT id FROM tx_managed_nodes WHERE agent_id=?)',id),stmt(db,'DELETE FROM tx_managed_nodes WHERE agent_id=?',id),stmt(db,'DELETE FROM tx_managed_agents WHERE id=?',id)]);
            return resp({ok:true,revokeWithinSeconds:LEASE_SECONDS});
        }
        if(path==='/managed/users'&&request.method==='POST') {
            const p=await body(request);
            if(!validName(p.name)||!Array.isArray(p.nodes)||!p.nodes.length||p.nodes.length>64)return fail(400,'请输入用户名称并选择节点');
            const ids=[...new Set(p.nodes)];
            if(!ids.every(x=>typeof x==='string'&&x.length<=200))return fail(400,'节点无效');
            const existing=await all(db,'SELECT id FROM tx_managed_nodes WHERE present=1 AND id IN ('+ids.map(()=>'?').join(',')+')',...ids);
            if(existing.length!==ids.length)return fail(400,'部分节点不可用');
            const id=crypto.randomUUID(),subToken=token(),credential=crypto.randomUUID();
            await db.batch([stmt(db,'INSERT INTO tx_managed_users(id,name,token,credential,created) VALUES(?,?,?,?,?)',id,p.name.trim(),subToken,credential,now()),...ids.map(n=>stmt(db,'INSERT INTO tx_managed_bindings(user_id,node_id) VALUES(?,?)',id,n))]);
            return resp({id,token:subToken},201);
        }
        const match=path.match(/^\/managed\/users\/([a-zA-Z0-9_-]{1,80})$/);
        if(match&&request.method==='DELETE') {
            await db.batch([stmt(db,'DELETE FROM tx_managed_bindings WHERE user_id=?',match[1]),stmt(db,'DELETE FROM tx_managed_users WHERE id=?',match[1])]);
            return resp({ok:true,revokeWithinSeconds:LEASE_SECONDS});
        }
        if(match&&request.method==='PUT') {
            const p=await body(request);
            if(typeof p.enabled!=='boolean')return fail(400,'enabled 必须为布尔值');
            await stmt(db,'UPDATE tx_managed_users SET enabled=? WHERE id=?',p.enabled?1:0,match[1]).run();
            return resp({ok:true,revokeWithinSeconds:LEASE_SECONDS});
        }
        return fail(404,'未找到托管接口');
    } catch(error) {
        // Do not place user/agent credentials or URLs in logs.
        if(error instanceof SyntaxError || ['请求体过大','请求缺少 JSON','无效节点','无效节点链接','节点链接必须使用占位凭据','仅支持 VLESS Reality','节点协议不一致'].includes(error.message))return fail(400,'请求内容不合法');
        return fail(503,'托管接口暂时不可用，请检查 D1 与节点状态');
    }
}
