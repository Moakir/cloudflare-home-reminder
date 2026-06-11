-- 家务提醒系统数据库结构

-- 任务模板表
CREATE TABLE IF NOT EXISTS task_templates (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('daily', 'environment', 'deep')),
  assignee TEXT NOT NULL,
  cron TEXT,
  estimate_minutes INTEGER DEFAULT 15,
  active INTEGER DEFAULT 1,
  created_at TEXT DEFAULT (datetime('now'))
);

-- 任务实例表
CREATE TABLE IF NOT EXISTS task_instances (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  template_id INTEGER,
  task_date TEXT NOT NULL,
  status TEXT DEFAULT 'pending' CHECK (status IN ('pending', 'completed')),
  reminded_at TEXT,
  completed_at TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (template_id) REFERENCES task_templates(id)
);

-- 索引
CREATE INDEX IF NOT EXISTS idx_instances_date ON task_instances(task_date);
CREATE INDEX IF NOT EXISTS idx_instances_status ON task_instances(status);
CREATE INDEX IF NOT EXISTS idx_templates_active ON task_templates(active);

-- 配置表
CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT
);

-- 系统状态（自动维护）
INSERT OR IGNORE INTO settings (key, value) VALUES ('last_generate_date', '');
INSERT OR IGNORE INTO settings (key, value) VALUES ('last_reminder_date', '');
INSERT OR IGNORE INTO settings (key, value) VALUES ('last_cleanup_date', '');
INSERT OR IGNORE INTO settings (key, value) VALUES ('last_summary_date', '');

-- 预置任务 - 日常维持类（示例，请根据实际情况修改）
INSERT OR IGNORE INTO task_templates (name, category, assignee, cron, estimate_minutes) VALUES
  ('洗碗/收拾餐桌', 'daily', '用户A', '0 18 * * *', 15),
  ('台面杂物归位', 'daily', '用户B', '0 20 * * *', 5),
  ('客厅台面归位', 'daily', '用户A', '0 21 * * *', 5);

-- 预置任务 - 环境维护类
INSERT OR IGNORE INTO task_templates (name, category, assignee, cron, estimate_minutes) VALUES
  ('扫地', 'environment', '用户A', '0 19 * * 3', 15),
  ('拖地', 'environment', '用户A', '0 18 * * 0', 20),
  ('刷马桶', 'environment', '用户A', '0 19 * * 5', 10),
  ('擦卫生间台面', 'environment', '用户A', '0 19 * * 5', 10),
  ('擦厨房灶台', 'environment', '用户A', '0 18 * * 0', 10),
  ('整理客厅桌面', 'environment', '用户B', '0 19 * * 5', 10),
  ('洗衣服+晾晒', 'environment', '用户B', '0 19 * * 3', 20),
  ('收衣服', 'environment', '用户B', '0 19 * * 5', 10),
  ('厨房整理', 'environment', '用户B', '0 18 * * 0', 15);

-- 预置任务 - 低频深度清洁
INSERT OR IGNORE INTO task_templates (name, category, assignee, cron, estimate_minutes) VALUES
  ('擦镜子', 'deep', '用户B', '0 10 10 * *', 10),
  ('擦冰箱外部', 'deep', '用户A', '0 10 20 * *', 15),
  ('地毯粘毛', 'deep', '用户B', '0 16 15 * *', 10),
  ('冰箱内部整理', 'deep', '用户B', '0 14 1 1,4,7,10 *', 30),
  ('踢脚线', 'deep', '用户A', '0 10 1 6,12 *', 25),
  ('窗户', 'deep', '用户A', '0 9 15 6,12 *', 40);
