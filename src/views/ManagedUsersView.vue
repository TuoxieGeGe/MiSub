<script setup>
import {computed,defineAsyncComponent,onMounted,ref} from 'vue';
import {api} from '../lib/http.js';
const QRCodeModal=defineAsyncComponent(()=>import('../components/modals/QRCodeModal.vue'));
const showQRCode=ref(false),qrUrl=ref(''),qrTitle=ref('');
const agents=ref([]),nodes=ref([]),users=ref([]),bindings=ref([]);
const agentName=ref(''),userName=ref(''),selected=ref([]),busy=ref(false),notice=ref(''),error=ref(''),newToken=ref('');
const eligible=computed(()=>nodes.value.filter(n=>n.present));
const base='/api/managed';
async function load(){
    busy.value=true;error.value='';
    try{const data=await api.get(base);agents.value=data.agents;nodes.value=data.nodes;users.value=data.users;bindings.value=data.bindings;}
    catch(e){error.value=e.message;}finally{busy.value=false;}
}
async function action(fn){
    busy.value=true;error.value='';notice.value='';
    try{await fn();await load();}catch(e){error.value=e.message;}finally{busy.value=false;}
}
function createAgent(){return action(async()=>{const result=await api.post(base+'/agents',{name:agentName.value.trim()});newToken.value=result.secret;agentName.value='';notice.value='已生成代理令牌，只在此显示一次。';});}
function createUser(){return action(async()=>{await api.post(base+'/users',{name:userName.value.trim(),nodes:selected.value});userName.value='';selected.value=[];notice.value='用户已创建；等待节点完成同步后测试连接。';});}
function setUser(u){return action(async()=>{await api.put(base+'/users/'+u.id,{enabled:!u.enabled});notice.value=u.enabled?'订阅已停用；等待节点更新或最长租约到期。':'用户已启用。';});}
function deleteUser(u){if(!confirm('删除 '+u.name+'？其托管订阅立即不可取，节点随后撤销凭据。'))return;return action(async()=>{await api.del(base+'/users/'+u.id);notice.value='用户已删除，旧订阅已失效；节点通常5秒同步，失联时最长30秒关闭。';});}
function deleteAgent(a){if(!confirm('撤销 '+a.name+'？该代理所有托管入口会失效。'))return;return action(async()=>{await api.del(base+'/agents/'+a.id);notice.value='代理令牌已撤销。';});}
const subscription=(u,format)=>location.origin+base+'/sub/'+u.token+'?format='+format;
function openQR(u,format){qrUrl.value=subscription(u,format);qrTitle.value=u.name+' · '+(format==='clash'?'Clash 订阅':'通用订阅');showQRCode.value=true;}
async function copy(text){try{await navigator.clipboard.writeText(text);notice.value='已复制';}catch{error.value='复制失败，请手动复制。';}}
const count=(u)=>bindings.value.filter(b=>b.user_id===u.id).length;
onMounted(load);
</script>

<template>
  <div class="space-y-5 p-4 sm:p-6">
    <header class="flex flex-wrap items-center justify-between gap-3">
      <div><h1 class="text-2xl font-bold">托管用户</h1><p class="text-sm opacity-70">独立凭据 · 独立订阅 · 取消后由节点执行撤销</p></div>
      <button class="rounded-lg border px-4 py-2" :disabled="busy" @click="load">刷新</button>
    </header>
    <div class="rounded-xl border border-amber-400/50 p-4 text-sm">本页不分发原始节点 UUID。需在各入口 VPS 安装 SingBox-txdev 托管代理，原有 MiSub 订阅不变。节点一般5秒同步；代理失联最长30秒关闭托管入口。曾经发出的原始链接不会被本功能撤销。</div>
    <p v-if="error" class="rounded-lg bg-red-500/10 p-3 text-red-600" role="alert">{{ error }}</p>
    <p v-if="notice" class="rounded-lg bg-green-500/10 p-3 text-green-600" role="status">{{ notice }}</p>
    <section class="space-y-3 rounded-xl border border-gray-300/40 p-4">
      <h2 class="text-lg font-semibold">1. 接入服务器</h2>
      <form class="flex flex-wrap gap-2" @submit.prevent="createAgent"><input v-model="agentName" maxlength="100" class="min-w-40 flex-1 rounded-lg border bg-transparent p-2" placeholder="例如 香港 V6VPS" required/><button :disabled="busy" class="rounded-lg bg-indigo-600 px-4 py-2 text-white">生成代理令牌</button></form>
      <div v-if="newToken" class="rounded-lg bg-amber-500/10 p-3 text-sm"><p>请仅在该 VPS 的 SSH 中粘贴此令牌，不要公开分享。服务器接入后可关闭此栏。</p><code class="break-all select-all">{{newToken}}</code><div class="mt-2 flex gap-3"><button @click="copy(newToken)">复制令牌</button><button @click="newToken=''">隐藏</button></div></div>
      <p class="text-sm opacity-70">VPS 上运行托管代理配置脚本，填写本网站 HTTPS 地址及令牌，选择要托管的本机入口和未占用的新端口。</p>
      <div v-for="a in agents" :key="a.id" class="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
        <div>{{a.name}} <span class="text-xs opacity-60">{{a.last_seen ? new Date(a.last_seen*1000).toLocaleString() : '尚未接入'}}</span></div>
        <button :disabled="busy" class="text-red-600" @click="deleteAgent(a)">撤销代理</button>
      </div>
    </section>
    <section class="space-y-3 rounded-xl border border-gray-300/40 p-4">
      <h2 class="text-lg font-semibold">2. 新建用户并分配托管节点</h2>
      <form class="space-y-3" @submit.prevent="createUser">
        <input v-model="userName" maxlength="100" class="w-full rounded-lg border bg-transparent p-2" placeholder="用户名称" required/>
        <p v-if="!eligible.length" class="text-sm opacity-70">暂无已接入的节点，请先完成 VPS 托管代理配置。</p>
        <label v-for="n in eligible" :key="n.id" class="flex cursor-pointer items-center gap-3 rounded-lg border p-2"><input v-model="selected" type="checkbox" :value="n.id"/><span>{{n.name}} <small class="opacity-60">{{n.protocol}}</small></span></label>
        <button :disabled="busy||!selected.length" class="rounded-lg bg-indigo-600 px-4 py-2 text-white disabled:opacity-50">创建用户</button>
      </form>
    </section>
    <section class="space-y-3 rounded-xl border border-gray-300/40 p-4">
      <h2 class="text-lg font-semibold">3. 用户管理</h2>
      <p v-if="!users.length" class="text-sm opacity-70">还没有托管用户。</p>
      <div v-for="u in users" :key="u.id" class="space-y-2 rounded-lg border p-3">
        <div class="flex flex-wrap items-center justify-between gap-2"><strong>{{u.name}} · {{u.enabled?'启用':'停用'}} · {{count(u)}} 个入口</strong><div class="flex flex-wrap items-center gap-x-3 gap-y-2"><span v-if="u.enabled" class="inline-flex items-center gap-2"><button class="text-indigo-600" @click="copy(subscription(u,'clash'))">复制 Clash 订阅</button><button class="rounded border border-indigo-500/40 px-2 py-1 text-sm text-indigo-600" @click="openQR(u,'clash')">二维码</button></span><span v-if="u.enabled" class="inline-flex items-center gap-2"><button class="text-indigo-600" @click="copy(subscription(u,'base64'))">复制通用订阅</button><button class="rounded border border-indigo-500/40 px-2 py-1 text-sm text-indigo-600" @click="openQR(u,'base64')">二维码</button></span><button :disabled="busy" @click="setUser(u)">{{u.enabled?'停用':'启用'}}</button><button :disabled="busy" class="text-red-600" @click="deleteUser(u)">删除用户</button></div></div>
      </div>
    </section>
    <QRCodeModal v-if="showQRCode" v-model:show="showQRCode" :url="qrUrl" :title="qrTitle" />
  </div>
</template>
