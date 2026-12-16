import session from 'express-session';
import {createHash, createHmac, randomUUID, timingSafeEqual} from 'node:crypto';

export const ADMIN_SESSION_DAYS = 30;
export const ADMIN_SESSION_COOKIE = 'll_admin_session';
const DOMAIN = 'admin-tracker.internal';
const TABLE = 'shopify_survey_emails';
const TTL = ADMIN_SESSION_DAYS * 86400_000;
const TOUCH_INTERVAL = 15 * 60_000;
const digest = value => createHash('sha256').update(value).digest('hex');
const unavailable = () => Object.assign(new Error('Admin sign-in storage is temporarily unavailable. Please try again.'), {status:503});

// Store only hashed session identifiers and minimal authentication data in the
// existing service-role-only internal ledger. These rows never enter email queues.
export class AdminSessionStore extends session.Store {
  constructor({db, getEnv = () => process.env, now = Date.now}) {
    super(); this.db = db; this.getEnv = getEnv; this.now = now;
  }
  version() {
    const env = this.getEnv();
    return env.SESSION_SECRET && env.ADMIN_PASSWORD
      ? createHmac('sha256', env.SESSION_SECRET).update('admin-session-v1\0' + env.ADMIN_PASSWORD).digest('hex') : null;
  }
  async read(key) {
    if (!this.db) throw unavailable();
    const {data,error} = await this.db.from(TABLE).select('id,message')
      .eq('shopify_shop_domain',DOMAIN).eq('shopify_order_id','session:' + key).maybeSingle();
    if (error) throw unavailable();
    return data;
  }
  valid(message) {
    return message?.kind === 'admin_session' && !message.revoked &&
      Date.parse(message.expiresAt) > this.now() && message.session?.isAdmin === true &&
      !!this.version() && message.session.authVersion === this.version();
  }
  get(sid, callback) {
    this.read(digest(sid)).then(row => callback(null, this.valid(row?.message) ? structuredClone(row.message.session) : null), callback);
  }
  async write(sid, value, {touch = false, revoke = false} = {}) {
    const key = digest(sid);
    for (let attempt = 0; attempt < 5; attempt++) {
      const row = await this.read(key);
      if (revoke && !row) return;
      if (touch && (!this.valid(row?.message) || this.now() - Date.parse(row.message.touchedAt) < TOUCH_INTERVAL)) return;
      // A delayed response must never resurrect a logged-out/expired session.
      if (!revoke && row && !this.valid(row.message)) return;
      if (!revoke && !touch && (!value?.isAdmin || value.authVersion !== this.version())) throw unavailable();
      const expiresAt = new Date(this.now() + TTL).toISOString();
      const message = revoke ? {kind:'admin_session',revoked:true,expiresAt:new Date(this.now()).toISOString()}
        : {kind:'admin_session',revoked:false,expiresAt,touchedAt:new Date(this.now()).toISOString(),
          session:{cookie:{...value.cookie,expires:expiresAt,originalMaxAge:TTL},isAdmin:true,authVersion:value.authVersion}};
      if (!row) {
        if (touch) return;
        const {error} = await this.db.from(TABLE).insert({id:randomUUID(),shopify_shop_domain:DOMAIN,
          shopify_order_id:'session:' + key, first_webhook_id:'admin-session:' + key,
          order_reference:'Internal admin session',customer_email:null,test_order:true,status:'sent',message});
        if (error?.code === '23505') continue;
        if (error) throw unavailable();
        return;
      }
      const {data,error} = await this.db.from(TABLE).update({message}).eq('id',row.id)
        .eq('message',JSON.stringify(row.message)).select('id').maybeSingle();
      if (error) throw unavailable();
      if (data) return;
    }
    throw unavailable();
  }
  set(sid, value, callback) { this.write(sid,value).then(() => callback?.(), error => callback?.(error)); }
  touch(sid, value, callback) { this.write(sid,value,{touch:true}).then(() => callback?.(), error => callback?.(error)); }
  destroy(sid, callback) { this.write(sid,null,{revoke:true}).then(() => callback?.(), error => callback?.(error)); }
}

export function adminSessionOptions({db, getEnv = () => process.env, now = Date.now}) {
  const env = getEnv();
  if (!env.SESSION_SECRET) throw Error('SESSION_SECRET must be configured');
  return {name:ADMIN_SESSION_COOKIE, secret:env.SESSION_SECRET, store:new AdminSessionStore({db,getEnv,now}),
    resave:false, saveUninitialized:false, rolling:true,
    cookie:{secure:env.NODE_ENV === 'production',httpOnly:true,sameSite:'lax',maxAge:TTL}};
}

export function createAdminAuthRouter({Router, getEnv = () => process.env, store}) {
  const router = Router();
  router.use('/api/admin', (_req,res,next) => {res.set('Cache-Control','no-store');next();});
  router.post('/api/admin/login', (req,res,next) => {
    const expected = getEnv().ADMIN_PASSWORD;
    if (!expected) return res.status(503).json({error:'Admin not configured'});
    const candidate = typeof req.body?.password === 'string' ? req.body.password : '';
    if (candidate.length > 4096 || !timingSafeEqual(Buffer.from(digest(candidate)),Buffer.from(digest(expected))))
      return res.status(401).json({error:'Invalid password'});
    req.session.regenerate(error => {
      if (error) return next(unavailable());
      req.session.isAdmin = true;
      req.session.authVersion = store.version();
      req.session.save(error => error ? next(unavailable()) : res.json({success:true}));
    });
  });
  router.post('/api/admin/logout', (req,res,next) => {
    req.session.destroy(error => {
      if (error) return next(unavailable());
      res.clearCookie(ADMIN_SESSION_COOKIE,{path:'/',httpOnly:true,sameSite:'lax',secure:getEnv().NODE_ENV === 'production'});
      res.json({success:true});
    });
  });
  router.get('/api/admin/check', (req,res) => res.json({authenticated:!!req.session?.isAdmin}));
  return router;
}
