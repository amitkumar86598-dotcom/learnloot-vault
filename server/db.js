const path = require("path");
const fs = require("fs");
const initSqlJs = require("sql.js");

const dbPath = path.join(__dirname, "..", "data.sqlite");
let SQL = null;
let db = null;

function save() {
  if (!db) return;
  try { fs.writeFileSync(dbPath, Buffer.from(db.export())); } catch (e) { console.error("[db] save failed", e.message); }
}
const saveSoon = (() => { let t = null; return () => { if (t) clearTimeout(t); t = setTimeout(save, 300); }; })();

function run(sql, params = []) {
  const stmt = db.prepare(sql);
  try {
    if (params.length) stmt.bind(params);
    stmt.step();
    const info = { lastInsertRowid: db.exec("SELECT last_insert_rowid() AS id")[0]?.values?.[0]?.[0], changes: db.getRowsModified() };
    return info;
  } finally { stmt.free(); }
}
function get(sql, params = []) {
  const stmt = db.prepare(sql);
  try {
    if (params.length) stmt.bind(params);
    if (!stmt.step()) return undefined;
    return stmt.getAsObject();
  } finally { stmt.free(); }
}
function all(sql, params = []) {
  const stmt = db.prepare(sql);
  const rows = [];
  try {
    if (params.length) stmt.bind(params);
    while (stmt.step()) rows.push(stmt.getAsObject());
    return rows;
  } finally { stmt.free(); }
}
function exec(sql) { db.exec(sql); saveSoon(); }
function transaction(fn) {
  return (...args) => {
    db.exec("BEGIN");
    try { const r = fn(...args); db.exec("COMMIT"); saveSoon(); return r; }
    catch (e) { try { db.exec("ROLLBACK"); } catch {} throw e; }
  };
}
const api = {
  prepare(sql) {
    return {
      get(...p) { return get(sql, p); },
      all(...p) { return all(sql, p); },
      run(...p) { const r = run(sql, p); saveSoon(); return r; },
    };
  },
  exec: (sql) => { db.exec(sql); },
  transaction,
  pragma: () => {},
  save,
};
const SCHEMA = `
CREATE TABLE IF NOT EXISTS admins (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  email TEXT UNIQUE NOT NULL,
  password_hash TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS products (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  description TEXT DEFAULT '',
  price_inr INTEGER NOT NULL,
  mrp_inr INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  emoji TEXT DEFAULT '📚',
  grad TEXT DEFAULT 'linear-gradient(135deg,#4cc9f0,#4361ee)',
  tag TEXT DEFAULT '',
  hours TEXT DEFAULT '',
  lessons TEXT DEFAULT '',
  download_url TEXT NOT NULL DEFAULT '',
  active INTEGER NOT NULL DEFAULT 1,
  sort_order INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS orders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ref TEXT UNIQUE NOT NULL,
  user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
  email TEXT NOT NULL,
  name TEXT NOT NULL,
  total_inr INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'INR',
  status TEXT NOT NULL DEFAULT 'created',
  cashfree_order_id TEXT,
  cashfree_payment_id TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
  paid_at TEXT
);
CREATE TABLE IF NOT EXISTS order_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id INTEGER NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  product_id INTEGER NOT NULL REFERENCES products(id),
  price_inr INTEGER NOT NULL,
  download_url TEXT NOT NULL DEFAULT ''
);
CREATE TABLE IF NOT EXISTS downloads (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_item_id INTEGER NOT NULL REFERENCES order_items(id) ON DELETE CASCADE,
  token TEXT UNIQUE NOT NULL,
  expires_at TEXT,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
CREATE INDEX IF NOT EXISTS idx_orders_ref ON orders(ref);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_products_active ON products(active, sort_order);
`;
function SEED() {
  const countRow = api.prepare("SELECT COUNT(*) AS c FROM products").get();
  if (!countRow || countRow.c === 0) {
  const ins = api.prepare(`
    INSERT INTO products (name, slug, description, price_inr, mrp_inr, currency, emoji, grad, tag, hours, lessons, download_url, sort_order)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);
  const seed = [
    { name: "Mobile Photography Course — DSLR-Quality Photos from Your Phone", slug: "mobile-photography", description: "Complete phone camera settings, lighting techniques and professional editing tricks. 22 video lessons + free presets pack.", price_inr: 49, mrp_inr: 499, currency: "INR", emoji: "📱", grad: "linear-gradient(135deg,#4cc9f0,#4361ee)", tag: "BESTSELLER", hours: "6 hours", lessons: "22 lessons", download_url: "https://example.com/downloads/mobile-photography.zip", sort_order: 1 },
    { name: "Reels Editing Mastery — Create Viral Reels with CapCut", slug: "reels-editing-mastery", description: "Trending reels editing with CapCut, VN and InShot — captions, transitions and hooks. 30 ready templates included free.", price_inr: 99, mrp_inr: 999, currency: "INR", emoji: "🎬", grad: "linear-gradient(135deg,#ff5d8f,#ff8500)", tag: "TRENDING", hours: "8 hours", lessons: "35 lessons", download_url: "https://example.com/downloads/reels-editing.zip", sort_order: 2 },
    { name: "Python Programming — Zero to Hero Complete Course", slug: "python-complete", description: "From Python basics to building real projects. 120+ coding exercises, certificate and interview questions included.", price_inr: 299, mrp_inr: 2999, currency: "INR", emoji: "💻", grad: "linear-gradient(135deg,#9b5de5,#f15bb5)", tag: "FULL COURSE", hours: "32 hours", lessons: "140 lessons", download_url: "https://example.com/downloads/python-complete.zip", sort_order: 3 },
    { name: "Full-Stack Web Development — HTML, CSS, JS, React", slug: "full-stack-web", description: "Build websites from A to Z. Live projects, how to build a portfolio, and ways to earn — all included.", price_inr: 499, mrp_inr: 4999, currency: "INR", emoji: "🌐", grad: "linear-gradient(135deg,#00bbf9,#00f5d4)", tag: "SKILL", hours: "45 hours", lessons: "210 lessons", download_url: "https://example.com/downloads/full-stack.zip", sort_order: 4 },
    { name: "Digital Marketing Pro — Ads, SEO and Instagram Growth", slug: "digital-marketing-pro", description: "Run Facebook/Instagram ads, learn SEO basics and the complete system to earn from social media. Live ad campaign practical included.", price_inr: 799, mrp_inr: 7999, currency: "INR", emoji: "🎯", grad: "linear-gradient(135deg,#fee440,#f15bb5)", tag: "PREMIUM", hours: "28 hours", lessons: "95 lessons", download_url: "https://example.com/downloads/digital-marketing.zip", sort_order: 5 },
    { name: "All-in-One Mega Pack — 6 Courses + 2000+ Notes + Templates", slug: "mega-pack", description: "All courses above, 2000+ pages of notes, resume templates and lifetime updates. Buy once, own forever.", price_inr: 999, mrp_inr: 14999, currency: "INR", emoji: "👑", grad: "linear-gradient(135deg,#ffb703,#fb5607)", tag: "MEGA PACK", hours: "150+ hours", lessons: "600+ lessons", download_url: "https://example.com/downloads/mega-pack.zip", sort_order: 6 },
    { name: "Canva Design Starter Pack — Social Posts, Thumbnails & Posters", slug: "canva-starter", description: "100+ ready Canva templates for Instagram posts, YouTube thumbnails and posters. Just change text and download.", price_inr: 166, mrp_inr: 1577, currency: "USD", emoji: "🎨", grad: "linear-gradient(135deg,#7209b7,#f72585)", tag: "STARTER", hours: "2 hours", lessons: "18 templates", download_url: "https://example.com/downloads/canva-starter.zip", sort_order: 7 },
    { name: "Instagram Growth Blueprint — Reels, Hooks & Content System", slug: "instagram-growth-blueprint", description: "A complete system to grow an Instagram account: reel hooks, captions, posting plan and content calendar.", price_inr: 415, mrp_inr: 4073, currency: "USD", emoji: "📸", grad: "linear-gradient(135deg,#118ab2,#06d6a0)", tag: "POPULAR", hours: "4 hours", lessons: "42 lessons", download_url: "https://example.com/downloads/insta-blueprint.zip", sort_order: 8 },
    { name: "Python Basics Crash Course — Variables to Functions", slug: "python-basics-crash", description: "Fast-track Python fundamentals with coding exercises and mini-projects. Perfect first step for beginners.", price_inr: 830, mrp_inr: 8223, currency: "USD", emoji: "🖥️", grad: "linear-gradient(135deg,#4361ee,#4cc9f0)", tag: "CODING", hours: "6 hours", lessons: "55 lessons", download_url: "https://example.com/downloads/python-basics.zip", sort_order: 9 },
    { name: "CapCut Editing Pro — Viral Shorts Editing System", slug: "capcut-editing-pro", description: "Master CapCut editing: auto captions, smooth transitions, trending effects and sound design for viral shorts.", price_inr: 1245, mrp_inr: 12373, currency: "USD", emoji: "🎬", grad: "linear-gradient(135deg,#ff8500,#ff5d8f)", tag: "CREATOR", hours: "9 hours", lessons: "68 lessons", download_url: "https://example.com/downloads/capcut-pro.zip", sort_order: 10 },
    { name: "Freelancing Starter Kit — Profile, Pricing & First Clients", slug: "freelancing-kit", description: "How to start freelancing: profile setup, pricing strategy, proposal templates and getting your first clients.", price_inr: 2075, mrp_inr: 20673, currency: "USD", emoji: "💼", grad: "linear-gradient(135deg,#073b4c,#118ab2)", tag: "BUSINESS", hours: "7 hours", lessons: "50 lessons", download_url: "https://example.com/downloads/freelancing-kit.zip", sort_order: 11 },
    { name: "Ultimate Creator Bundle — Editing + Growth + Freelancing", slug: "ultimate-creator-bundle", description: "All global packs together: Canva templates, Instagram growth, CapCut mastery and freelancing kit with lifetime updates.", price_inr: 2490, mrp_inr: 24823, currency: "USD", emoji: "🏆", grad: "linear-gradient(135deg,#ffd166,#ef476f)", tag: "ULTIMATE", hours: "22 hours", lessons: "230 lessons", download_url: "https://example.com/downloads/ultimate-bundle.zip", sort_order: 12 },
  ];
  const tx = api.transaction((rows) => { rows.forEach((r) => ins.run(r.name, r.slug, r.description, r.price_inr, r.mrp_inr, r.currency, r.emoji, r.grad, r.tag, r.hours, r.lessons, r.download_url, r.sort_order)); });
  tx(seed);
  console.log("Seeded 12 products");
  }
}

async function initDb() {
  SQL = await initSqlJs();
  const exists = fs.existsSync(dbPath);
  db = exists ? new SQL.Database(fs.readFileSync(dbPath)) : new SQL.Database();
  db.exec("PRAGMA foreign_keys = ON;");
  db.exec(SCHEMA);
  save();
  SEED();
  console.log('[db] ready at ' + dbPath);
}
module.exports = { api, initDb };


