# 托管用户（预览版）

为已有 Cloudflare Pages/Workers MiSub 增加独立的「托管用户」管理页面。
仅托管入口使用独立用户名凭据与订阅令牌，默认不改变任何旧 MiSub 数据和订阅。
Clash/Mihomo 输出只有一个可见策略组「🚀 节点选择」，LAN 与大陆规则直连；
Clash Mi 沿用 inline provider 和隐藏 GLOBAL 的兼容方式。通用订阅支持 Base64。
不使用第三方订阅转换服务处理托管用户凭据。

## Cloudflare
在项目绑定一个专用 D1 数据库，变量名 **TXDEV_MANAGED_DB**，不要改动原有 MISUB_DB / KV 绑定。
Pages 项目选择 Settings → Bindings → Add → D1 database；Workers 项目选择 Settings/Bindings。
原有数据库不需要迁移，托管表会自动初始化。预览和生产环境分别绑定数据库。
部署本分支并登录后台，打开「托管用户」。每台入口 VPS 生成一个令牌。
参见 [VPS 接入命令](https://github.com/TuoxieGeGe/SingBox-txdev/blob/managed-agent-txdev/MISUB-MANAGED.md)。
先接入一台测试机器，再创建独立测试用户，将其配置导入客户端测试。
删除用户后订阅返回 404，入口通常约 5 秒更新；若失联，约 30 秒后关闭。
为清除正在使用旧凭据的会话，同一托管进程的其他用户会短暂重连。
现有原始节点链接不能自动撤销；只发新的托管订阅。
需确认新端口可达、Cloudflare 请求与 D1 配额充足（5 秒轮询约每台 17,280 请求/天），
并保证 VPS 到 MiSub HTTPS 稳定。不要配置 CDN 强制缓存 /api/managed/*。
