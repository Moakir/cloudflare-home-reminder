// 家务提醒系统 - Cloudflare Worker

// ==================== 速率限制 ====================

const rateLimitMap = new Map();
const RATE_LIMIT_WINDOW = 60000;
const MAX_REQUESTS = 30;

function checkRateLimit(ip) {
  const now = Date.now();
  const record = rateLimitMap.get(ip);
  if (!record || now - record.start > RATE_LIMIT_WINDOW) {
    rateLimitMap.set(ip, { start: now, count: 1 });
    return true;
  }
  if (record.count >= MAX_REQUESTS) return false;
  record.count++;
  return true;
}

// ==================== 工具函数 ====================

const TIMEZONE_OFFSET = 8; // UTC+8 北京时间

const getNow = () => {
  const d = new Date();
  d.setHours(d.getHours() + TIMEZONE_OFFSET);
  return d;
};

const getToday = () => getNow().toISOString().split('T')[0];

const getCurrentTime = () => {
  const d = getNow();
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

const getConfig = (env, key, defaultVal = '') => env[key] || defaultVal;

// Cron 匹配（检查日/月/周几，不检查时分）
function matchCron(cron, date) {
  if (!cron) return false;
  const parts = cron.split(' ');
  if (parts.length !== 5) return false;
  const [, , dayOfMonth, month, dayOfWeek] = parts;
  const now = new Date(date + 'T12:00:00');
  const curDay = now.getDay();
  const curDate = now.getDate();
  const curMonth = now.getMonth() + 1;

  if (month !== '*' && parseInt(month) !== curMonth) return false;
  if (dayOfMonth !== '*') {
    if (!dayOfMonth.split(',').map(Number).includes(curDate)) return false;
  }
  if (dayOfWeek !== '*') {
    const weeks = dayOfWeek.split(',').map(Number);
    const normalized = curDay === 0 ? 7 : curDay;
    if (!weeks.includes(curDay) && !weeks.includes(normalized)) return false;
  }
  return true;
}

// ==================== 数据库操作 ====================

const getSetting = async (db, key) => {
  const row = await db.prepare('SELECT value FROM settings WHERE key = ?').bind(key).first();
  return row?.value || '';
};

const setSetting = async (db, key, value) => {
  await db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').bind(key, value).run();
};

const sendWebhook = async (url, content) => {
  const resp = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ msgtype: 'text', text: { content } })
  });
  return resp.json();
};

// ==================== 定时任务 ====================

// 生成今日任务
async function generateDailyTasks(db) {
  const today = getToday();
  if (await getSetting(db, 'last_generate_date') === today) return 0;

  // 检查表是否存在
  const tableCheck = await db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='task_templates'").first();
  if (!tableCheck) {
    console.log('[generateDailyTasks] task_templates 表不存在');
    return 0;
  }

  const result = await db.prepare(
    'SELECT * FROM task_templates WHERE active = 1 AND cron IS NOT NULL'
  ).all();
  
  const templates = result.results || [];
  console.log(`[generateDailyTasks] 找到 ${templates.length} 个模板`);

  let count = 0;
  for (const tpl of templates) {
    if (matchCron(tpl.cron, today)) {
      await db.prepare('INSERT INTO task_instances (template_id, task_date) VALUES (?, ?)').bind(tpl.id, today).run();
      count++;
      console.log(`[generateDailyTasks] 生成任务: ${tpl.name}`);
    }
  }
  await setSetting(db, 'last_generate_date', today);
  console.log(`[generateDailyTasks] 总共生成 ${count} 个任务`);
  return count;
}

// 发送任务提醒
async function sendReminders(db, env) {
  const today = getToday();
  const now = getCurrentTime();
  const reminderTime = getConfig(env, 'REMINDER_TIME', '18:00');

  // 当日已发送过则跳过
  if (await getSetting(db, 'last_reminder_date') === today) return 0;
  // 未到提醒时间则跳过
  if (now < reminderTime) return 0;

  const result = await db.prepare(`
    SELECT i.*, t.name, t.assignee, t.estimate_minutes, t.category
    FROM task_instances i JOIN task_templates t ON i.template_id = t.id
    WHERE i.status = 'pending' AND i.reminded_at IS NULL AND i.task_date = ?
    ORDER BY t.category, t.name
  `).bind(today).all();

  const instances = result.results || [];
  if (!instances.length) return 0;

  const baseUrl = getConfig(env, 'BASE_URL', 'https://home-reminder.workers.dev');
  const webhookUrl = getConfig(env, 'WEBHOOK_URL');
  if (!webhookUrl) return 0;

  let msg = `🏠 家务提醒\n\n`;
  instances.forEach((t, i) => {
    msg += `${i + 1}. ${t.name} - ${t.estimate_minutes}分钟 - ${t.assignee}\n   ✅ ${baseUrl}/c/${t.id}\n\n`;
  });

  await sendWebhook(webhookUrl, msg);
  for (const t of instances) {
    await db.prepare('UPDATE task_instances SET reminded_at = ? WHERE id = ?').bind(now, t.id).run();
  }
  await setSetting(db, 'last_reminder_date', today);
  return instances.length;
}

// 发送每日汇总
async function sendDailySummary(db, env) {
  const today = getToday();
  const now = getCurrentTime();
  const summaryTime = getConfig(env, 'SUMMARY_TIME', '22:00');

  // 当日已发送过则跳过
  if (await getSetting(db, 'last_summary_date') === today) return false;
  // 未到汇总时间则跳过
  if (now < summaryTime) return false;

  const stats = await db.prepare(`
    SELECT COUNT(*) as total, SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed
    FROM task_instances WHERE task_date = ?
  `).bind(today).first();

  if (!stats?.total) return false;

  const pendingResult = await db.prepare(`
    SELECT i.*, t.name, t.assignee, t.estimate_minutes
    FROM task_instances i JOIN task_templates t ON i.template_id = t.id
    WHERE i.task_date = ? AND i.status = 'pending' ORDER BY t.name
  `).bind(today).all();

  const pending = pendingResult.results || [];

  const baseUrl = getConfig(env, 'BASE_URL', 'https://home-reminder.workers.dev');
  const webhookUrl = getConfig(env, 'WEBHOOK_URL');
  if (!webhookUrl) return false;

  let msg = `📊 今日汇总 (${today})\n\n已完成 ${stats.completed}/${stats.total}\n未完成 ${stats.total - stats.completed}/${stats.total}\n\n`;
  if (pending.length) {
    msg += `━━━━━━━━\n\n`;
    pending.forEach(t => {
      msg += `❌ ${t.name} - ${t.estimate_minutes}分钟 - ${t.assignee}\n   ✅ ${baseUrl}/c/${t.id}\n\n`;
    });
  } else {
    msg += `🎉 全部完成！`;
  }

  await sendWebhook(webhookUrl, msg);
  await setSetting(db, 'last_summary_date', today);
  return true;
}

// 清理过期数据
async function cleanupOldTasks(db) {
  const lastCleanup = await getSetting(db, 'last_cleanup_date');
  const today = getToday();
  if (lastCleanup) {
    const diff = (new Date(today) - new Date(lastCleanup)) / 86400000;
    if (diff < 7) return 0;
  }
  const result = await db.prepare("DELETE FROM task_instances WHERE task_date < date('now', '-30 days')").run();
  await setSetting(db, 'last_cleanup_date', today);
  return result.meta?.changes || 0;
}

// ==================== 页面渲染 ====================

const PAGE_STYLE = `
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body {
    font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif;
    background: linear-gradient(135deg, #667eea 0%, #764ba2 100%);
    min-height: 100vh;
    display: flex;
    align-items: center;
    justify-content: center;
    padding: 20px;
  }
  .card {
    background: white;
    border-radius: 24px;
    padding: 40px;
    text-align: center;
    max-width: 320px;
    width: 100%;
    box-shadow: 0 20px 60px rgba(0,0,0,0.3);
  }
`;

function renderCompletePage(taskName, duration, assignee, completed, total) {
  const filled = Math.round((completed / total) * 5);
  const bar = '■'.repeat(filled) + '□'.repeat(5 - filled);

  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>已完成</title><style>${PAGE_STYLE}
    .thumb { font-size: 72px; animation: bounce 0.6s ease infinite alternate; }
    @keyframes bounce { from { transform: translateY(0); } to { transform: translateY(-10px); } }
    .title { font-size: 24px; font-weight: 700; color: #1a1a1a; margin: 16px 0 24px; }
    .divider { height: 1px; background: #eee; margin: 16px 0; }
    .task-name { font-size: 20px; font-weight: 600; color: #333; }
    .task-meta { font-size: 14px; color: #666; margin-top: 8px; }
    .progress { margin-top: 24px; }
    .progress-label { font-size: 14px; color: #666; margin-bottom: 8px; }
    .progress-bar { font-size: 24px; letter-spacing: 4px; color: #667eea; }
    .progress-num { font-size: 14px; color: #666; margin-top: 8px; }
  </style></head><body><div class="card">
    <div class="thumb">👍</div>
    <div class="title">太棒了！</div>
    <div class="divider"></div>
    <div class="task-name">${taskName}</div>
    <div class="task-meta">${duration}分钟 · ${assignee}</div>
    <div class="progress">
      <div class="progress-label">今日进度</div>
      <div class="progress-bar">${bar}</div>
      <div class="progress-num">${completed}/${total}</div>
    </div>
  </div></body></html>`;
}

function renderAlreadyPage() {
  return `<!DOCTYPE html><html><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>已完成</title><style>${PAGE_STYLE}
    .emoji { font-size: 48px; }
    .msg { font-size: 18px; color: #666; margin-top: 16px; }
  </style></head><body><div class="card">
    <div class="emoji">✅</div>
    <div class="msg">这个任务已经完成过了</div>
  </div></body></html>`;
}

// ==================== 主入口 ====================

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;
    const db = env.DB;

    const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
    if (!checkRateLimit(ip)) return new Response('请求过于频繁', { status: 429 });

    if (path === '/') {
      return new Response('🏠 家务提醒系统运行中...', {
        headers: { 'Content-Type': 'text/plain; charset=utf-8' }
      });
    }

    if (path.startsWith('/c/')) {
      const id = path.substring(3);
      const instance = await db.prepare(`
        SELECT i.*, t.name, t.assignee, t.estimate_minutes
        FROM task_instances i JOIN task_templates t ON i.template_id = t.id
        WHERE i.id = ?
      `).bind(id).first();

      if (!instance) return new Response('任务不存在', { status: 404 });
      if (instance.status === 'completed') {
        return new Response(renderAlreadyPage(), { headers: { 'Content-Type': 'text/html; charset=utf-8' } });
      }

      await db.prepare('UPDATE task_instances SET status = ?, completed_at = ? WHERE id = ?')
        .bind('completed', getCurrentTime(), instance.id).run();

      const stats = await db.prepare(`
        SELECT COUNT(*) as total, SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed
        FROM task_instances WHERE task_date = ?
      `).bind(getToday()).first();

      return new Response(renderCompletePage(instance.name, instance.estimate_minutes, instance.assignee, stats.completed || 0, stats.total || 0), {
        headers: { 'Content-Type': 'text/html; charset=utf-8' }
      });
    }

    return new Response('Not Found', { status: 404 });
  },

  async scheduled(event, env, ctx) {
    const db = env.DB;
    const today = getToday();
    const now = getCurrentTime();

    console.log(`[定时任务] 触发时间: ${today} ${now}`);
    console.log(`[定时任务] WEBHOOK_URL: ${getConfig(env, 'WEBHOOK_URL') ? '已设置' : '未设置'}`);

    if (!getConfig(env, 'WEBHOOK_URL')) {
      console.log('[定时任务] WEBHOOK_URL 未设置，跳过');
      return;
    }

    try {
      // 检查表是否存在
      const tablesResult = await db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all();
      const tables = tablesResult.results || [];
      console.log(`[定时任务] 数据库表: ${tables.map(t => t.name).join(', ')}`);

      const generated = await generateDailyTasks(db);
      console.log(`[定时任务] 生成任务数: ${generated}`);

      const reminded = await sendReminders(db, env);
      console.log(`[定时任务] 发送提醒数: ${reminded}`);

      const summary = await sendDailySummary(db, env);
      console.log(`[定时任务] 发送汇总: ${summary}`);

      const cleaned = await cleanupOldTasks(db);
      if (cleaned > 0) console.log(`[定时任务] 清理了 ${cleaned} 条过期数据`);

      console.log('[定时任务] 执行完成');
    } catch (e) {
      console.error(`[定时任务] 错误: ${e.message}`);
    }
  }
};
