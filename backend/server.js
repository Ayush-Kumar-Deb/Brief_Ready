require('dotenv').config();
const express = require('express');
const cors = require('cors');
const jwt = require('jsonwebtoken');
const { Pool } = require('pg');

const pool = new Pool({ connectionString: process.env.DATABASE_URL, ssl: process.env.DATABASE_URL && !/localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL) ? { rejectUnauthorized: false } : false });
if (process.env.NODE_ENV === 'production' && !process.env.JWT_SECRET) { console.error('JWT_SECRET is not set'); process.exit(1); }
if (!process.env.DATABASE_URL) { console.error('DATABASE_URL is not set'); process.exit(1); }
const SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
const app = express();
app.use(cors());
app.use(express.json({ limit: '12mb' }));

const q = (sql, p) => pool.query(sql, p);
const wrap = fn => (req, res) => fn(req, res).catch(e => { console.error(e); res.status(500).json({ error: 'Server error' }); });
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });
const CHECKPOINTS = ['Deal confirmed','Processing','50%','75%','Check for changes','Project Delivered','Project Received'];

// ---------- auth ----------
function auth(req, res, next) {
  const t = (req.headers.authorization || '').replace('Bearer ', '');
  try { req.userId = jwt.verify(t, SECRET).id; next(); } catch { bad(res, 'Please log in', 401); }
}
const publicUser = u => u && ({ id: u.id, name: u.name, username: u.username, role: u.role, headline: u.headline, about: u.about, organization: u.organization, skills: u.skills, portfolio: u.portfolio, created_at: u.created_at });
const me = async id => (await q('select * from users where id=$1', [id])).rows[0];
async function notify(c, to, type, key, data) {
  await (c || pool).query('insert into notifications(recipient_id,type,group_key,items) values($1,$2,$3,$4)', [to, type, key, JSON.stringify([{ ...data, created: Date.now() }])]);
}
async function tx(fn) {
  const c = await pool.connect();
  try { await c.query('begin'); const r = await fn(c); await c.query('commit'); return r; }
  catch (e) { await c.query('rollback'); throw e; } finally { c.release(); }
}

app.get('/api/health', wrap(async (_, res) => { await q('select 1'); res.json({ ok: true }); }));

app.post('/api/auth/signup', wrap(async (req, res) => {
  const { name, email, password, confirm, role } = req.body || {};
  if (!name || !email || !password) return bad(res, 'Name, email and password are required');
  if (password.length < 8) return bad(res, 'Password must be at least 8 characters');
  if (confirm !== undefined && confirm !== password) return bad(res, 'Passwords do not match');
  if (!['client', 'freelancer'].includes(role)) return bad(res, 'Role must be client or freelancer');
  const e = email.trim().toLowerCase();
  if ((await q('select 1 from users where lower(email)=$1', [e])).rowCount) return bad(res, 'An account with this email already exists. Please log in.', 409);
  const username = name.toLowerCase().replace(/[^a-z0-9]+/g, '.').replace(/^\.|\.$/g, '') + Math.floor(Math.random() * 900 + 100);
  const u = (await q('insert into users(name,email,password,role,username) values($1,$2,$3,$4,$5) returning *', [name.trim(), e, password, role, username])).rows[0];
  res.json({ token: jwt.sign({ id: u.id }, SECRET, { expiresIn: '7d' }), user: { ...publicUser(u), email: u.email, phone: u.phone } });
}));

app.post('/api/auth/login', wrap(async (req, res) => {
  const { email, password } = req.body || {};
  const u = (await q('select * from users where lower(email)=$1 and password=$2', [(email || '').trim().toLowerCase(), password || ''])).rows[0];
  if (!u) return bad(res, 'Email or password is incorrect.', 401);
  res.json({ token: jwt.sign({ id: u.id }, SECRET, { expiresIn: '7d' }), user: { ...publicUser(u), email: u.email, phone: u.phone } });
}));

app.get('/api/me', auth, wrap(async (req, res) => { const u = await me(req.userId); res.json({ ...publicUser(u), email: u.email, phone: u.phone }); }));

app.patch('/api/me', auth, wrap(async (req, res) => {
  const b = req.body || {}; const username = (b.username || '').trim().replace(/^@/, '');
  if (!username) return bad(res, 'Username required');
  if ((await q('select 1 from users where lower(username)=lower($1) and id<>$2', [username, req.userId])).rowCount) return bad(res, 'That username is already taken.', 409);
  const skills = Array.isArray(b.skills) ? b.skills : String(b.skills || '').split(',').map(x => x.trim()).filter(Boolean);
  const u = (await q('update users set name=$1,username=$2,headline=$3,about=$4,phone=$5,organization=$6,skills=$7,portfolio=$8 where id=$9 returning *',
    [(b.name || '').trim(), username, b.headline || '', b.about || '', b.phone || '', b.organization || '', skills, b.portfolio || '', req.userId])).rows[0];
  res.json({ ...publicUser(u), email: u.email, phone: u.phone });
}));

app.get('/api/users/:id', auth, wrap(async (req, res) => {
  const u = await me(req.params.id); if (!u) return bad(res, 'Not found', 404);
  const reviews = (await q('select r.rating,r.text,r.created_at,f.name as from_name from project_reviews r join users f on f.id=r.from_id where r.to_id=$1 order by r.created_at desc', [u.id])).rows;
  const done = (await q('select count(*)::int n from deals where (client_id=$1 or freelancer_id=$1) and stage=6', [u.id])).rows[0].n;
  const fol = (await q('select (select count(*)::int from follows where followed_id=$1) followers,(select count(*)::int from follows where follower_id=$1) following,exists(select 1 from follows where follower_id=$2 and followed_id=$1) i_follow', [u.id, req.userId])).rows[0];
  res.json({ ...publicUser(u), reviews, completed_projects: done, ...fol });
}));

app.post('/api/users/:id/follow', auth, wrap(async (req, res) => {
  if (req.params.id === req.userId) return bad(res, "You can't follow yourself");
  const ex = await q('delete from follows where follower_id=$1 and followed_id=$2', [req.userId, req.params.id]);
  if (!ex.rowCount) { await q('insert into follows values($1,$2)', [req.userId, req.params.id]); const fu = await me(req.userId); await notify(null, req.params.id, 'follow', 'follow:' + req.userId, { actorId: fu.id, actorName: fu.name, text: 'started following you' }); }
  res.json({ following: !ex.rowCount });
}));

// ---------- posts ----------
async function shapePosts(rows, uid) {
  if (!rows.length) return [];
  const ids = rows.map(r => r.id);
  const comments = (await q('select c.*,u.name from post_comments c join users u on u.id=c.user_id where post_id=any($1) order by c.created_at', [ids])).rows;
  const media = (await q('select * from post_media where post_id=any($1)', [ids])).rows;
  const deals = (await q('select post_id,freelancer_id,id from deals where post_id=any($1) and not rejected', [ids])).rows;
  const offers = (await q('select o.*,u.name from offers o join users u on u.id=o.freelancer_id where post_id=any($1) and status in (\'open\',\'selected\',\'held\') order by o.created_at', [ids])).rows;
  return rows.map(p => {
    const mine = p.user_id === uid;
    const deal = deals.find(d => d.post_id === p.id);
    const po = offers.filter(o => o.post_id === p.id);
    return {
      id: p.id, userId: p.user_id, authorName: p.author_name, title: p.title, description: p.description, deadline: p.deadline, tags: p.tags, visibility: p.visibility, created: p.created_at,
      media: media.filter(m => m.post_id === p.id).map(m => ({ name: m.name, type: m.mime, data: m.url })),
      comments: comments.filter(c => c.post_id === p.id).map(c => ({ id: c.id, userId: c.user_id, name: c.name, text: c.text, status: c.status, created: c.created_at })),
      locked: !!deal, selectedFreelancerId: deal ? deal.freelancer_id : null, dealId: mine || (deal && deal.freelancer_id === uid) ? (deal && deal.id) : null,
      // privacy: client sees all open offers; a freelancer only sees their own
      offers: po.filter(o => o.status === 'open' && (mine || o.freelancer_id === uid)).map(o => ({ userId: o.freelancer_id, name: o.name, amount: Number(o.amount), deadline: o.deadline, message: o.message, created: o.created_at })),
    };
  });
}
const POSTSQL = 'select p.*,u.name as author_name from posts p join users u on u.id=p.user_id';

app.get('/api/posts', auth, wrap(async (req, res) => res.json(await shapePosts((await q(POSTSQL + ' order by p.created_at desc')).rows, req.userId))));
app.get('/api/posts/:id', auth, wrap(async (req, res) => {
  const r = (await q(POSTSQL + ' where p.id=$1', [req.params.id])).rows; if (!r.length) return bad(res, 'Not found', 404);
  res.json((await shapePosts(r, req.userId))[0]);
}));

app.post('/api/posts', auth, wrap(async (req, res) => {
  const u = await me(req.userId); if (u.role !== 'client') return bad(res, 'Only clients can post projects', 403);
  const { title, description, deadline, tags, media } = req.body || {};
  if (!title || !description) return bad(res, 'Title and description are required');
  const tg = Array.isArray(tags) ? tags : String(tags || '').split(',').map(x => x.trim()).filter(Boolean);
  const id = await tx(async c => {
    const p = (await c.query('insert into posts(user_id,title,description,deadline,tags) values($1,$2,$3,$4,$5) returning id', [req.userId, title.trim(), description.trim(), deadline || '', tg])).rows[0].id;
    for (const m of (media || [])) await c.query('insert into post_media(post_id,name,mime,url) values($1,$2,$3,$4)', [p, m.name, m.type, m.data]);
    return p;
  });
  res.json({ id });
}));

app.patch('/api/posts/:id', auth, wrap(async (req, res) => {
  const { title, description, deadline, tags } = req.body || {};
  const tg = Array.isArray(tags) ? tags : String(tags || '').split(',').map(x => x.trim()).filter(Boolean);
  const r = await q('update posts set title=coalesce($1,title),description=coalesce($2,description),deadline=coalesce($3,deadline),tags=$4,updated_at=now() where id=$5 and user_id=$6',
    [title || null, description || null, deadline ?? null, tg, req.params.id, req.userId]);
  if (!r.rowCount) return bad(res, 'Only the client who posted this can edit it', 403);
  res.json({ ok: true });
}));

app.delete('/api/posts/:id', auth, wrap(async (req, res) => {
  if (await q('select 1 from deals where post_id=$1 and not rejected', [req.params.id]).then(r => r.rowCount)) return bad(res, 'This project has an active deal and cannot be deleted');
  const r = await q('delete from posts where id=$1 and user_id=$2', [req.params.id, req.userId]);
  if (!r.rowCount) return bad(res, 'Only the client who posted this can delete it', 403);
  res.json({ ok: true });
}));

app.post('/api/posts/:id/comments', auth, wrap(async (req, res) => {
  const { text, status } = req.body || {}; const st = status || 'Comment';
  if (!text || !text.trim()) return bad(res, 'Write something first');
  if (!['Comment', 'Confirmed', 'Unclear', 'Missing'].includes(st)) return bad(res, 'Bad status');
  const u = await me(req.userId);
  if (st !== 'Comment' && u.role !== 'freelancer') return bad(res, 'Only freelancers can add a review label', 403);
  const p = (await q('select * from posts where id=$1', [req.params.id])).rows[0]; if (!p) return bad(res, 'Not found', 404);
  if (st !== 'Comment' && (await q('select 1 from deals where post_id=$1 and not rejected', [p.id])).rowCount) return bad(res, 'This project already has a selected freelancer', 409);
  const c = (await q('insert into post_comments(post_id,user_id,status,text) values($1,$2,$3,$4) returning *', [p.id, req.userId, st, text.trim()])).rows[0];
  if (p.user_id !== req.userId) await notify(null, p.user_id, 'project_activity', 'comment:' + p.id, { actorId: u.id, actorName: u.name, postId: p.id, projectTitle: p.title, text: st === 'Comment' ? 'commented on your project' : 'reviewed your project as ' + st });
  res.json({ id: c.id });
}));

// ---------- offers & deals ----------
app.post('/api/posts/:id/offers', auth, wrap(async (req, res) => {
  const u = await me(req.userId); if (u.role !== 'freelancer') return bad(res, 'Only freelancers can send offers', 403);
  const p = (await q('select * from posts where id=$1', [req.params.id])).rows[0]; if (!p) return bad(res, 'Not found', 404);
  if ((await q('select 1 from deals where post_id=$1 and not rejected', [p.id])).rowCount) return bad(res, 'This project already has a confirmed freelancer selection and is no longer accepting offers.', 409);
  const { amount, deadline, message } = req.body || {};
  if (!(Number(amount) >= 0) || amount === '' || amount == null) return bad(res, 'Enter a valid amount');
  const ex = (await q('select status from offers where post_id=$1 and freelancer_id=$2', [p.id, req.userId])).rows[0];
  if (ex) return bad(res, 'You have already submitted an offer for this project.', 409);
  await q('insert into offers(post_id,freelancer_id,amount,deadline,message) values($1,$2,$3,$4,$5)', [p.id, req.userId, Number(amount), deadline || '', message || '']);
  await notify(null, p.user_id, 'offers', 'offers:' + p.id, { actorId: u.id, actorName: u.name, postId: p.id, projectTitle: p.title, text: 'sent you a private offer' });
  res.json({ ok: true });
}));

app.delete('/api/posts/:id/offers/:freelancerId', auth, wrap(async (req, res) => {
  const p = (await q('select * from posts where id=$1 and user_id=$2', [req.params.id, req.userId])).rows[0]; if (!p) return bad(res, 'Only the post owner can do this', 403);
  const r = await q("update offers set status='rejected' where post_id=$1 and freelancer_id=$2 and status='open'", [p.id, req.params.freelancerId]);
  if (r.rowCount) await notify(null, req.params.freelancerId, 'project_activity', 'offer-rejected:' + p.id, { actorId: req.userId, postId: p.id, projectTitle: p.title, text: 'Your offer was not selected by the client' });
  res.json({ ok: true });
}));

app.post('/api/posts/:id/select/:freelancerId', auth, wrap(async (req, res) => {
  const out = await tx(async c => {
    const p = (await c.query('select * from posts where id=$1 and user_id=$2 for update', [req.params.id, req.userId])).rows[0]; if (!p) return { code: 403, error: 'Only the post owner can do this' };
    if ((await c.query('select 1 from deals where post_id=$1 and not rejected', [p.id])).rowCount) return { code: 409, error: 'A freelancer has already been selected for this project.' };
    const o = (await c.query("select * from offers where post_id=$1 and freelancer_id=$2 and status='open'", [p.id, req.params.freelancerId])).rows[0]; if (!o) return { code: 404, error: 'Offer not found' };
    await c.query("update offers set status='selected' where id=$1", [o.id]);
    await c.query("update offers set status='held' where post_id=$1 and id<>$2 and status='open'", [p.id, o.id]);
    const d = (await c.query('insert into deals(post_id,client_id,freelancer_id,offer_id,offer_amount,offer_deadline,offer_message) values($1,$2,$3,$4,$5,$6,$7) returning id', [p.id, req.userId, o.freelancer_id, o.id, o.amount, o.deadline, o.message])).rows[0].id;
    const cl = (await c.query('select name from users where id=$1', [req.userId])).rows[0];
    await c.query('insert into deal_history(deal_id,event,by_name) values($1,$2,$3)', [d, 'Client confirmed the selected offer', cl.name]);
    await notify(c, o.freelancer_id, 'deal_confirmation', 'deal:' + d, { actorId: req.userId, actorName: cl.name, dealId: d, postId: p.id, projectTitle: p.title, text: 'Your offer was selected. Please confirm the deal.' });
    return { dealId: d };
  });
  if (out.error) return bad(res, out.error, out.code);
  res.json(out);
}));

const dealShape = async (d) => {
  const hist = (await q('select event,stage,by_name as by,at from deal_history where deal_id=$1 order by at,id', [d.id])).rows;
  const rev = (await q('select from_id,to_id,rating,text,created_at from project_reviews where deal_id=$1', [d.id])).rows;
  return { id: d.id, postId: d.post_id, projectTitle: d.title, clientId: d.client_id, clientName: d.client_name, freelancerId: d.freelancer_id, freelancerName: d.freelancer_name,
    offer: { amount: Number(d.offer_amount), deadline: d.offer_deadline, message: d.offer_message }, clientConfirmed: d.client_confirmed, freelancerConfirmed: d.freelancer_confirmed,
    startedAt: d.started_at, receivedAt: d.received_at, stage: d.stage, stageName: d.stage >= 0 ? CHECKPOINTS[d.stage] : 'Waiting for confirmation', rejected: d.rejected, created: d.created_at, history: hist, reviews: rev };
};
const DEALSQL = 'select d.*,p.title,c.name client_name,f.name freelancer_name from deals d join posts p on p.id=d.post_id join users c on c.id=d.client_id join users f on f.id=d.freelancer_id';

app.get('/api/deals', auth, wrap(async (req, res) => {
  const rows = (await q(DEALSQL + ' where (d.client_id=$1 or d.freelancer_id=$1) order by d.created_at desc', [req.userId])).rows;
  const out = []; for (const r of rows) out.push(await dealShape(r)); res.json(out);
}));
const getMyDeal = async (id, uid) => (await q(DEALSQL + ' where d.id=$1 and (d.client_id=$2 or d.freelancer_id=$2)', [id, uid])).rows[0];

app.post('/api/deals/:id/confirm', auth, wrap(async (req, res) => {
  const d = await getMyDeal(req.params.id, req.userId);
  if (!d || d.freelancer_id !== req.userId || d.freelancer_confirmed || d.rejected) return bad(res, 'Not allowed', 403);
  await tx(async c => {
    await c.query('update deals set freelancer_confirmed=true,stage=0,started_at=now() where id=$1', [d.id]);
    await c.query('insert into deal_history(deal_id,event,by_name) values($1,$2,$3)', [d.id, 'Freelancer confirmed the deal', d.freelancer_name]);
    await c.query('insert into deal_history(deal_id,stage,by_name) values($1,0,$2)', [d.id, 'System']);
    await notify(c, d.client_id, 'project_activity', 'deal-confirmed:' + d.id, { actorId: d.freelancer_id, actorName: d.freelancer_name, dealId: d.id, postId: d.post_id, projectTitle: d.title, text: 'confirmed the deal. The project has started.' });
  });
  res.json({ ok: true });
}));

app.post('/api/deals/:id/decline', auth, wrap(async (req, res) => {
  const d = await getMyDeal(req.params.id, req.userId);
  if (!d || d.freelancer_id !== req.userId || d.freelancer_confirmed || d.rejected) return bad(res, 'Not allowed', 403);
  await tx(async c => {
    await c.query('update deals set rejected=true,rejected_at=now() where id=$1', [d.id]);
    await c.query("update offers set status='rejected' where id=$1", [d.offer_id]);
    await c.query("update offers set status='open' where post_id=$1 and status='held'", [d.post_id]);
    await c.query('insert into deal_history(deal_id,event,by_name) values($1,$2,$3)', [d.id, 'Freelancer declined the deal', d.freelancer_name]);
    await notify(c, d.client_id, 'offers', 'offers:' + d.post_id, { actorId: d.freelancer_id, actorName: d.freelancer_name, postId: d.post_id, projectTitle: d.title, text: 'The freelancer declined the selected deal. Other offers are available to review.' });
  });
  res.json({ ok: true });
}));

app.post('/api/deals/:id/checkpoint', auth, wrap(async (req, res) => {
  const d = await getMyDeal(req.params.id, req.userId);
  if (!d || d.freelancer_id !== req.userId || !d.freelancer_confirmed || d.rejected) return bad(res, 'Only the freelancer on this deal can update checkpoints', 403);
  const next = Number(req.body.next), cur = d.stage;
  if (cur >= 5 || next > 5 || next < 0) return bad(res, 'Invalid checkpoint');
  if (!((next === cur + 1) || (cur === 4 && next === 1))) return bad(res, 'Checkpoints must go one step at a time');
  await tx(async c => {
    await c.query('update deals set stage=$1 where id=$2', [next, d.id]);
    await c.query('insert into deal_history(deal_id,stage,by_name) values($1,$2,$3)', [d.id, next, d.freelancer_name]);
    await notify(c, d.client_id, 'project_activity', 'stage:' + d.id, { actorId: d.freelancer_id, actorName: d.freelancer_name, dealId: d.id, projectTitle: d.title, text: 'updated the checkpoint to ' + CHECKPOINTS[next] });
  });
  res.json({ stage: next });
}));

app.post('/api/deals/:id/received', auth, wrap(async (req, res) => {
  const d = await getMyDeal(req.params.id, req.userId);
  if (!d || d.client_id !== req.userId || d.stage !== 5 || d.rejected) return bad(res, 'The project must be delivered first, and only the client can confirm', 403);
  await tx(async c => {
    await c.query('update deals set stage=6,received_at=now() where id=$1', [d.id]);
    await c.query('insert into deal_history(deal_id,stage,by_name) values($1,6,$2)', [d.id, d.client_name]);
    await notify(c, d.freelancer_id, 'project_activity', 'project-received:' + d.id, { actorId: d.client_id, actorName: d.client_name, dealId: d.id, projectTitle: d.title, text: 'confirmed receipt of the delivered project' });
  });
  res.json({ ok: true });
}));

app.post('/api/deals/:id/review', auth, wrap(async (req, res) => {
  const d = await getMyDeal(req.params.id, req.userId);
  if (!d || d.stage !== 6) return bad(res, 'Reviews open after the project is completed', 403);
  const rating = Number(req.body.rating), text = (req.body.text || '').trim();
  if (!(rating >= 1 && rating <= 5) || text.length < 5) return bad(res, 'Give a rating (1-5) and a short review');
  const to = req.userId === d.client_id ? d.freelancer_id : d.client_id;
  try { await q('insert into project_reviews(deal_id,from_id,to_id,rating,text) values($1,$2,$3,$4,$5)', [d.id, req.userId, to, rating, text]); }
  catch (e) { if (e.code === '23505') return bad(res, 'You already reviewed this project', 409); throw e; }
  await notify(null, to, 'review', 'review:' + d.id, { actorId: req.userId, dealId: d.id, projectTitle: d.title, text: 'left you a project review' });
  res.json({ ok: true });
}));

// ---------- notifications ----------
app.get('/api/notifications', auth, wrap(async (req, res) => res.json((await q('select id,type,group_key,is_read,items,latest_at from notifications where recipient_id=$1 order by latest_at desc limit 100', [req.userId])).rows)));
app.post('/api/notifications/read', auth, wrap(async (req, res) => { await q('update notifications set is_read=true where recipient_id=$1', [req.userId]); res.json({ ok: true }); }));

// ---------- messaging ----------
app.post('/api/message-requests', auth, wrap(async (req, res) => {
  const { toId, postId, message } = req.body || {};
  if (!toId || toId === req.userId || !(message || '').trim()) return bad(res, 'Pick a person and write a message');
  if (!(await me(toId))) return bad(res, 'User not found', 404);
  if ((await q("select 1 from message_requests where from_id=$1 and to_id=$2 and status='pending'", [req.userId, toId])).rowCount) return bad(res, 'You already have a pending request to this person', 409);
  const r = (await q('insert into message_requests(from_id,to_id,post_id,message) values($1,$2,$3,$4) returning id', [req.userId, toId, postId || null, message.trim()])).rows[0];
  const u = await me(req.userId);
  await notify(null, toId, 'message_request', 'message-request:' + r.id, { actorId: u.id, actorName: u.name, requestId: r.id, text: 'wants to message you' });
  res.json({ id: r.id });
}));
app.get('/api/message-requests', auth, wrap(async (req, res) => res.json((await q("select r.id,r.from_id,u.name from_name,r.message,r.created_at from message_requests r join users u on u.id=r.from_id where r.to_id=$1 and r.status='pending' order by r.created_at desc", [req.userId])).rows)));
app.post('/api/message-requests/:id/accept', auth, wrap(async (req, res) => {
  const out = await tx(async c => {
    const r = (await c.query("select * from message_requests where id=$1 and to_id=$2 and status='pending' for update", [req.params.id, req.userId])).rows[0]; if (!r) return null;
    const cv = (await c.query('insert into conversations default values returning id')).rows[0].id;
    await c.query('insert into conversation_participants values($1,$2),($1,$3)', [cv, r.from_id, r.to_id]);
    await c.query('insert into messages(conversation_id,from_id,text) values($1,$2,$3)', [cv, r.from_id, r.message]);
    await c.query("update message_requests set status='accepted',conversation_id=$1 where id=$2", [cv, r.id]);
    return cv;
  });
  if (!out) return bad(res, 'Request not found', 404);
  res.json({ conversationId: out });
}));
app.post('/api/message-requests/:id/decline', auth, wrap(async (req, res) => {
  const r = await q("update message_requests set status='declined' where id=$1 and to_id=$2 and status='pending'", [req.params.id, req.userId]);
  if (!r.rowCount) return bad(res, 'Request not found', 404); res.json({ ok: true });
}));
app.get('/api/conversations', auth, wrap(async (req, res) => {
  const rows = (await q(`select c.id,o.id other_id,o.name other_name,
    (select text from messages m where m.conversation_id=c.id order by m.created_at desc,m.id desc limit 1) last_message
    from conversations c join conversation_participants me on me.conversation_id=c.id and me.user_id=$1
    join conversation_participants op on op.conversation_id=c.id and op.user_id<>$1 join users o on o.id=op.user_id`, [req.userId])).rows;
  res.json(rows);
}));
const inConv = async (cid, uid) => (await q('select 1 from conversation_participants where conversation_id=$1 and user_id=$2', [cid, uid])).rowCount;
app.get('/api/conversations/:id/messages', auth, wrap(async (req, res) => {
  if (!(await inConv(req.params.id, req.userId))) return bad(res, 'Not allowed', 403);
  res.json((await q('select id,from_id,text,created_at from messages where conversation_id=$1 order by created_at,id', [req.params.id])).rows);
}));
app.post('/api/conversations/:id/messages', auth, wrap(async (req, res) => {
  if (!(await inConv(req.params.id, req.userId))) return bad(res, 'Not allowed', 403);
  const t = (req.body.text || '').trim(); if (!t) return bad(res, 'Write a message');
  await q('insert into messages(conversation_id,from_id,text) values($1,$2,$3)', [req.params.id, req.userId, t]); res.json({ ok: true });
}));


// ---------- sync: everything the frontend needs in one call ----------
const ms = d => (d ? new Date(d).getTime() : 0);
app.get('/api/sync', auth, wrap(async (req, res) => {
  const uid = req.userId;
  const meRow = await me(uid); if (!meRow) return bad(res, 'Please log in', 401);
  const urows = (await q('select * from users order by created_at')).rows;
  const follows = (await q('select follower_id,followed_id from follows')).rows;
  const prs = (await q('select r.*,f.name from_name from project_reviews r join users f on f.id=r.from_id order by r.created_at')).rows;
  const users = urows.map(u => ({
    ...publicUser(u), ...(u.id === uid ? { email: u.email, phone: u.phone } : {}), created: ms(u.created_at),
    followers: follows.filter(f => f.followed_id === u.id).map(f => f.follower_id),
    following: follows.filter(f => f.follower_id === u.id).map(f => f.followed_id),
    reviews: prs.filter(r => r.to_id === u.id).map(r => ({ dealId: r.deal_id, fromId: r.from_id, fromName: r.from_name, rating: r.rating, text: r.text, created: ms(r.created_at) })),
  }));
  const posts = (await shapePosts((await q(POSTSQL + ' order by p.created_at asc')).rows, uid)).map(p => ({
    ...p, created: ms(p.created),
    comments: p.comments.map(c => ({ ...c, created: ms(c.created) })),
    offers: p.offers.map(o => ({ ...o, created: ms(o.created) })),
  }));
  const drows = (await q(DEALSQL + ' where (d.client_id=$1 or d.freelancer_id=$1) order by d.created_at asc', [uid])).rows;
  const deals = [];
  for (const r of drows) {
    const d = await dealShape(r);
    const reviews = {};
    for (const rv of d.reviews) reviews[rv.from_id === d.clientId ? 'client' : 'freelancer'] = { dealId: d.id, fromId: rv.from_id, rating: rv.rating, text: rv.text, created: ms(rv.created_at) };
    deals.push({ ...d, offer: { ...d.offer, userId: d.freelancerId, name: d.freelancerName }, otherOffers: [], reviews,
      created: ms(d.created), startedAt: ms(d.startedAt), receivedAt: ms(d.receivedAt), history: d.history.map(h => ({ ...h, at: ms(h.at), stage: h.stage === null ? undefined : h.stage, event: h.event || undefined })) });
  }
  const nrows = (await q('select * from notifications where recipient_id=$1 order by latest_at asc', [uid])).rows;
  const groups = new Map();
  for (const n of nrows) {
    const g = groups.get(n.group_key);
    if (g) { g.count += 1; g.latest = ms(n.latest_at); g.read = g.read && n.is_read; g.items.push(...n.items); }
    else groups.set(n.group_key, { id: n.id, recipientId: uid, type: n.type, groupKey: n.group_key, count: 1, created: ms(n.created_at), latest: ms(n.latest_at), read: n.is_read, items: [...n.items] });
  }
  const mreq = (await q('select * from message_requests where from_id=$1 or to_id=$1 order by created_at', [uid])).rows
    .map(r => ({ id: r.id, fromId: r.from_id, toId: r.to_id, postId: r.post_id || '', message: r.message, status: r.status, conversationId: r.conversation_id, created: ms(r.created_at) }));
  const convs = [];
  for (const c of (await q('select c.* from conversations c join conversation_participants p on p.conversation_id=c.id where p.user_id=$1 order by c.created_at', [uid])).rows) {
    const parts = (await q('select user_id from conversation_participants where conversation_id=$1', [c.id])).rows.map(r => r.user_id);
    const msgs = (await q('select from_id,text,created_at from messages where conversation_id=$1 order by created_at,id', [c.id])).rows.map(m => ({ fromId: m.from_id, text: m.text, created: ms(m.created_at) }));
    convs.push({ id: c.id, participants: parts, messages: msgs, created: ms(c.created_at) });
  }
  res.json({ me: uid, users, posts, deals, notifications: [...groups.values()], messageRequests: mreq, conversations: convs });
}));

// ---------- dev only: wipe everything (the old "Reset demo") ----------
if (process.env.ALLOW_RESET === 'true') app.post('/api/dev/reset', wrap(async (_, res) => { await q('truncate users cascade'); res.json({ ok: true }); }));

const port = process.env.PORT || 3000;
if (require.main === module) app.listen(port, () => console.log('BriefReady API running on port ' + port));
module.exports = app;
