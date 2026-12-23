/** @vitest-environment node */
import {beforeAll,afterAll,describe,it,expect} from 'vitest';
import { Miniflare } from 'miniflare';
import yaml from 'js-yaml';
import {handleManagedRequest,renderManagedClash,linkForUser} from '../../functions/modules/managed-users.js';

const MARKER='00000000-0000-4000-8000-000000000000';
const realLink='vless://'+MARKER+'@192.0.2.1:20001?encryption=none&flow=xtls-rprx-vision&security=reality&sni=example.com&fp=chrome&pbk=AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA&sid=12345678&type=tcp#HK-Test';
const hyLink='hysteria2://'+MARKER+'@192.0.2.1:20002?sni=example.com&insecure=1#HK-HY2';
let mf,env;
const auth=async()=>true;
const denied=async()=>false;
const call=(path,method='GET',payload,secret,authorize=auth)=>handleManagedRequest(new Request('https://example.test/api'+path,{method,headers:secret?{Authorization:'Bearer '+secret}:{},body:payload?JSON.stringify(payload):undefined}),env,path,authorize);
beforeAll(async()=>{
    mf=new Miniflare({modules:true,script:"export default {fetch(){return new Response('ok')}}",d1Databases:{DB:'managed-test'}});
    env={TXDEV_MANAGED_DB:await mf.getD1Database('DB')};
});
afterAll(async()=>{await mf?.dispose();});
describe('managed credentials',()=>{
    it('only one custom Clash group, no DNS reference to deleted group; Clash Mi gets inline provider',()=>{
        const c='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
        const links=[linkForUser(realLink,c),linkForUser(hyLink,c)];
        const plain=yaml.load(renderManagedClash(links));
        expect(plain['proxy-groups']).toEqual([{name:'🚀 节点选择',type:'select',proxies:plain.proxies.map(p=>p.name)}]);
        expect(plain.proxies[0].uuid).toBe(c);
        expect(plain.proxies[1].password).toBe(c);
        expect(JSON.stringify(plain.dns)).not.toContain('🌐 DNS 出口');
        const mobile=yaml.load(renderManagedClash(links,'Clash Mi/1.0'));
        expect(mobile.proxies).toBeUndefined();
        expect(mobile['proxy-groups'].filter(g=>!g.hidden)).toHaveLength(1);
        expect(mobile['proxy-providers'].MiSub.payload).toHaveLength(2);
    });
    it('requires admin and a scoped agent secret; deleting users revokes URL and snapshot',async()=>{
        expect((await call('/managed','GET',undefined,undefined,denied)).status).toBe(401);
        const {id,secret}=await (await call('/managed/agents','POST',{name:'Test node'})).json();
        expect((await call('/managed/agent/inventory','POST',{nodes:[]},'0'.repeat(64))).status).toBe(401);
        expect((await call('/managed/agent/inventory','POST',{nodes:[{id:'vless',name:'Bad',links:[linkForUser(realLink,'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa')]}]},secret)).status).toBe(400);
        const inventory={nodes:[{id:'vless',name:'HK',links:[realLink]},{id:'hy',name:'HY',links:[hyLink]}]};
        expect((await call('/managed/agent/inventory','POST',inventory,secret)).status).toBe(200);
        const u1=await (await call('/managed/users','POST',{name:'A',nodes:[id+':vless',id+':hy']})).json();
        const u2=await (await call('/managed/users','POST',{name:'B',nodes:[id+':vless']})).json();
        const sub1=await call('/managed/sub/'+u1.token);
        expect(sub1.status).toBe(200);
        expect(sub1.headers.get('Cache-Control')).toContain('no-store');
        const cfg1=yaml.load(await sub1.text());
        const cfg2=yaml.load(await (await call('/managed/sub/'+u2.token)).text());
        const cp1=cfg1.proxies.find(x=>x.type==='vless').uuid;
        const cp2=cfg2.proxies[0].uuid;
        expect(cp1).not.toBe(cp2);
        expect(cp1).not.toBe(MARKER);
        const snap=await (await call('/managed/agent/snapshot','GET',undefined,secret)).json();
        expect(snap.users.filter(x=>x.credential===cp1)).toHaveLength(2);
        expect(snap.leaseSeconds).toBe(30);
        const other=await (await call('/managed/agents','POST',{name:'Other'})).json();
        expect((await (await call('/managed/agent/snapshot','GET',undefined,other.secret)).json()).users).toEqual([]);
        expect((await call('/managed/users/'+u1.id,'PUT',{enabled:false})).status).toBe(200);
        expect((await call('/managed/sub/'+u1.token)).status).toBe(404);
        expect((await (await call('/managed/agent/snapshot','GET',undefined,secret)).json()).users).toHaveLength(1);
        expect((await call('/managed/users/'+u1.id,'DELETE')).status).toBe(200);
        expect((await call('/managed/sub/'+u1.token)).status).toBe(404);
        expect((await call('/managed/sub/'+u2.token)).status).toBe(200);
        expect((await call('/managed/agents/'+id,'DELETE')).status).toBe(200);
        expect((await call('/managed/agent/snapshot','GET',undefined,secret)).status).toBe(401);
        expect((await call('/managed/sub/'+u2.token)).status).toBe(404);
    });
});
