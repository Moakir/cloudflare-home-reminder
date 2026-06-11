# 家务提醒系统

基于 Cloudflare Workers 和 D1 数据库的消息驱动家务提醒系统，通过企业微信 Webhook 推送任务提醒。

## 功能特性

- ✅ 消息即界面，点击即操作
- ✅ 定时任务提醒（可配置时间）
- ✅ 每日汇总（未完成任务）
- ✅ 完成任务后显示结果页（👍动画）
- ✅ 速率限制保护
- ✅ 自动清理过期数据

## 部署要求

- Cloudflare 账号

## 快速开始

### 1. 克隆仓库

```bash
git clone https://github.com/yourusername/cloudflare-notify-app.git
cd cloudflare-notify-app
```

### 2. 安装依赖

```bash
npm install -g wrangler
```

### 3. 登录 Cloudflare

```bash
wrangler login
```

### 4. 创建 D1 数据库

```bash
wrangler d1 create home-reminder
```

### 5. 配置项目

编辑 `wrangler.toml` 文件，将上一步创建的数据库 ID 填入对应位置。

### 6. 初始化数据库

```bash
wrangler d1 execute home-reminder --file=schema.sql --remote
```

### 7. 设置 Webhook

```bash
wrangler secret put WEBHOOK_URL
```

按提示输入企业微信 Webhook 地址。

### 8. 部署项目

```bash
wrangler deploy
```

## 环境变量

| 变量 | 说明 | 默认值 |
|------|------|--------|
| `WEBHOOK_URL` | 企业微信 Webhook | - |
| `BASE_URL` | Worker 域名 | `https://home-reminder.workers.dev` |
| `REMINDER_TIME` | 任务提醒时间 | `18:00` |
| `SUMMARY_TIME` | 汇总时间 | `22:00` |

## 定时任务

Cron 配置：`*/15 * * * *`（每 15 分钟触发一次）

支持配置为 `*/5`（5分钟）或 `*/1`（1分钟）。

## 消息格式

### 任务提醒

```
🏠 家务提醒

1. 扫地 - 15分钟 - 用户A
   ✅ https://xxx.workers.dev/c/1

2. 拖地 - 20分钟 - 用户A
   ✅ https://xxx.workers.dev/c/2
```

### 今日汇总

```
📊 今日汇总 (2026-06-10)

已完成 3/5
未完成 2/5

━━━━━━━━

❌ 擦桌子 - 5分钟 - 用户A
   ✅ https://xxx.workers.dev/c/4
```

## 文件结构

```
CloudFlare-NotifyApp/
├── index.js      # 全部逻辑
├── wrangler.toml # 配置
├── schema.sql    # 数据库
└── README.md     # 本文件
```

## 注意事项

1. **安全性**：使用自增 ID 而非 token，链接更短；速率限制每分钟最多 30 次请求
2. **消息类型**：仅支持 text 类型，其他类型在微信端显示"暂不支持此消息类型"
3. **数据清理**：自动清理 30 天前的数据

## 许可证

GNU General Public License v3.0
