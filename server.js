#!/usr/bin/env node
/**
 * 照片投票站 —— 单进程后端
 * 启动：npm install && npm start
 * 环境变量：PORT / DAILY_QUOTA / ADMIN_TOKEN
 */
const express = require('express');
const multer = require('multer');
const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');

const ROOT = __dirname;
const PORT = Number(process.env.PORT || 3000);
const DAILY_QUOTA = Number(process.env.DAILY_QUOTA || 3);
const ADMIN_TOKEN = process.env.ADMIN_TOKEN || '';

const DATA_DIR = path.join(ROOT, 'data');
const PUBLIC_DIR = path.join(ROOT, 'public');
const UPLOAD_DIR = path.join(PUBLIC_DIR, 'uploads');
const DB_FILE = path.join(DATA_DIR, 'players.json');
const VOTE_FILE = path.join(DATA_DIR, 'votes.json');

for (const d of [DATA_DIR, UPLOAD_DIR]) fs.mkdirSync(d, { recursive: true });

const load = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const save = (f, v) => fs.writeFileSync(f, JSON.stringify(v, null, 2));

let players = load(DB_FILE, []);
let voteLog = load(VOTE_FILE, {});

const pad2 = n => String(n).padStart(2, '0');
const todayKey = () => { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; };
const ipOf = req => (req.ip || req.socket.remoteAddress || 'unknown');
const unlinkQuiet = p => { try { fs.unlink(p, () => {}); } catch {} };
const localPhoto = p => path.join(PUBLIC_DIR, String(p || '').replace(/^\//, ''));

function quotaOf(ip) {
  const rec = voteLog[ip];
  const used = (!rec || rec.date !== todayKey()) ? 0 : rec.count;
  return { limit: DAILY_QUOTA, used, left: Math.max(0, DAILY_QUOTA - used) };
}

const rankList = () => [...players]
  .sort((a, b) => (b.votes - a.votes) || ((a.seq || 0) - (b.seq || 0)))
  .map((p, i) => ({
    id: p.id, seq: p.seq, name: p.name, motto: p.motto || '',
    photo: p.photo, votes: p.votes, rank: i + 1
  }));

const app = express();
app.set('trust proxy', 1);   // 走隧道/反向代理时用 X-Forwarded-For 解析真实 IP
app.use(express.json({ limit: '1mb' }));

const storage = multer.diskStorage({
  destination: (req, file, cb) => cb(null, UPLOAD_DIR),
  filename: (req, file, cb) => {
    const ext = ((path.extname(file.originalname || '') || '.jpg').toLowerCase().replace(/[^.a-z0-9]/g, '')) || '.jpg';
    cb(null, `${Date.now()}-${crypto.randomBytes(4).toString('hex')}${ext}`);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 10 * 1024 * 1024 },
  fileFilter: (req, file, cb) => cb(null, /^image\//i.test(file.mimetype || ''))
});

app.use(express.static(PUBLIC_DIR, { maxAge: 0, extensions: ['html'] }));

/* ---------- 读取全部状态 ---------- */
app.get('/api/state', (req, res) => {
  res.json({ players: rankList(), quota: quotaOf(ipOf(req)), daily: DAILY_QUOTA, updatedAt: Date.now() });
});

/* ---------- 报名（上传照片） ---------- */
app.post('/api/players', upload.single('photo'), (req, res) => {
  const name = String(req.body.name || '').replace(/\s+/g, ' ').trim().slice(0, 20);
  const motto = String(req.body.motto || '').replace(/\s+/g, ' ').trim().slice(0, 40);

  if (!req.file) return res.status(400).json({ error: '要选一张照片' });
  if (!name) { unlinkQuiet(req.file.path); return res.status(400).json({ error: '名字不能空着' }); }

  const seq = players.reduce((m, p) => Math.max(m, p.seq || 0), 0) + 1;
  const player = {
    id: crypto.randomBytes(6).toString('hex'),
    seq, name, motto,
    photo: '/uploads/' + req.file.filename,
    votes: 0,
    createdAt: Date.now()
  };
  players.push(player);
  save(DB_FILE, players);

  const view = rankList().find(p => p.id === player.id);
  res.json({ ok: true, player: view, quota: quotaOf(ipOf(req)) });
});

/* ---------- 投票 ---------- */
app.post('/api/vote/:id', (req, res) => {
  const player = players.find(p => p.id === req.params.id);
  if (!player) return res.status(404).json({ error: '没有这个选手' });

  const ip = ipOf(req);
  const key = todayKey();
  const rec = voteLog[ip];
  if (!rec || rec.date !== key) voteLog[ip] = { date: key, count: 0, last: 0 };

  if (voteLog[ip].count >= DAILY_QUOTA) {
    return res.status(429).json({ error: '今天的票投完了，明天再来', quota: quotaOf(ip) });
  }

  voteLog[ip].count += 1;
  voteLog[ip].last = Date.now();
  player.votes += 1;

  save(VOTE_FILE, voteLog);
  save(DB_FILE, players);
  res.json({ ok: true, votes: player.votes, quota: quotaOf(ip) });
});

/* ---------- 管理接口 ---------- */
function guardAdmin(req, res) {
  if (!ADMIN_TOKEN) { res.status(403).json({ error: '没设置 ADMIN_TOKEN，管理接口关着' }); return false; }
  const t = req.query.token || req.headers['x-admin-token'];
  if (t !== ADMIN_TOKEN) { res.status(403).json({ error: 'token 不对' }); return false; }
  return true;
}

app.post('/api/admin/reset', (req, res) => {
  if (!guardAdmin(req, res)) return;
  players.forEach(p => unlinkQuiet(localPhoto(p.photo)));
  players = [];
  voteLog = {};
  save(DB_FILE, players);
  save(VOTE_FILE, voteLog);
  res.json({ ok: true });
});

app.delete('/api/admin/players/:id', (req, res) => {
  if (!guardAdmin(req, res)) return;
  const i = players.findIndex(p => p.id === req.params.id);
  if (i < 0) return res.status(404).json({ error: '没有这个选手' });
  const [p] = players.splice(i, 1);
  unlinkQuiet(localPhoto(p.photo));
  save(DB_FILE, players);
  res.json({ ok: true });
});

app.use((req, res) => res.status(404).json({ error: 'not found' }));

app.listen(PORT, '0.0.0.0', () => {
  console.log('\n照片投票站已启动');
  console.log(`  本机   http://localhost:${PORT}`);
  const nets = os.networkInterfaces();
  for (const k of Object.keys(nets)) {
    for (const n of nets[k] || []) {
      if (n.family === 'IPv4' && !n.internal) console.log(`  局域网 http://${n.address}:${PORT}`);
    }
  }
  console.log(`  每人每天 ${DAILY_QUOTA} 票\n`);
});
