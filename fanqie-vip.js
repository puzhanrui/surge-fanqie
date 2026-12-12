/*
 * 番茄小说 VIP 解锁 · 网络层 (Surge 5)
 *
 * 能力边界(技术事实, 先说清楚再写代码):
 *   能改: 服务端下发的 vip/member 标识、会员权益开关、付费墙字段、购买引导弹窗数据
 *   不能改: 付费章节正文本身 —— 正文由服务端按账号权益下发, 客户端拿不到就是拿不到,
 *          改成 is_lock:0 只会得到一个空白章节, 不会凭空出现文字
 *
 * 所以本脚本负责「UI 与本地校验层全开」, 真正的正文解锁见 fanqie-vip-frida.js / Tweak.x
 */

const DEBUG = true;   // 第一次跑建议开, 用通知把改动的字段打出来

const SET_TRUE = [
  /^is_?vip$/i, /^is_?vip_?(user|status|valid|flag)$/i, /^vip_?(status|flag|state|valid)$/i,
  /^is_?svip$/i, /^svip_?(status|valid)$/i,
  /^is_?member$/i, /^member_?(status|valid)$/i,
  /^has_?vip$/i, /^has_?member$/i, /^vip_?user$/i,
  /^is_?vip_?forever$/i, /^forever_?vip$/i,
];
const SET_NUM = [
  [/^vip_?(level|grade)$/i, 9],
  [/^svip_?(level|grade)$/i, 9],
  [/^vip_?(type|kind)$/i, 1],
  [/^vip_?(expire|expired|end|endtime|end_time|expire_time|expiry)$/i, 4102444800], // 2100-01-01
  [/^member_?(level|grade)$/i, 9],
];
const SET_FALSE = [/^is_?lock(ed)?$/i, /^lock(ed)?$/i, /^need_?pay$/i, /^need_?purchase$/i, /^need_?buy$/i, /^is_?paywall$/i, /^show_?pay(wall)?$/i, /^is_?trial$/i];
const SET_STR = [/^pay_?status$/i, /^vip_?pay_?status$/i];

const DROP = [
  /^pay(wall|_info|_channel|_list|_product|_item|_config|_guide|_popup)/i,
  /^charge(_|$)/i, /^price(_|$)/i, /^product_?(list|info|id|price)/i, /^goods(_|$)/i,
  /^order(_|$)/i, /^iap(_|$)/i, /^purchase_?info$/i, /^coin_?pay/i,
  /^vip_?price/i, /^vip_?product/i, /^vip_?package/i, /^vip_?goods/i,
  /^upsell/i, /^guide_?pay/i, /^discount_?info/i, /^coupon_?list$/i,
];

const changed = new Set();

function setTrue(o, k) { if (o[k] !== true) { o[k] = true; if (DEBUG) changed.add('true:' + k); } }
function setFalse(o, k) { if (o[k] !== false) { o[k] = false; if (DEBUG) changed.add('false:' + k); } }

function fixPrivileges(v) {
  if (!Array.isArray(v)) return v;
  for (const it of v) {
    if (!it || typeof it !== 'object') continue;
    for (const k of ['is_open', 'enabled', 'valid', 'is_valid', 'is_granted', 'granted']) if (k in it) it[k] = true;
    for (const k of ['status', 'state', 'level']) if (k in it && typeof it[k] === 'number') it[k] = 1;
    if ('expire_time' in it) it.expire_time = 4102444800;
  }
  return v;
}

function walk(node, depth) {
  if (depth > 12 || node === null || typeof node !== 'object') return node;
  if (Array.isArray(node)) { for (let i = 0; i < node.length; i++) node[i] = walk(node[i], depth + 1); return node; }
  for (const k of Object.keys(node)) {
    const v = node[k];
    if (typeof v === 'boolean' || typeof v === 'number' || typeof v === 'string') {
      if (DROP.some(re => re.test(k))) { delete node[k]; if (DEBUG) changed.add('drop:' + k); continue; }
      if (SET_TRUE.some(re => re.test(k))) {
        if (typeof v === 'boolean') setTrue(node, k);
        else if (typeof v === 'number') node[k] = 1;
        else node[k] = '1';
        continue;
      }
      if (SET_FALSE.some(re => re.test(k))) {
        if (typeof v === 'boolean') setFalse(node, k);
        else if (typeof v === 'number') node[k] = 0;
        else node[k] = '0';
        continue;
      }
      let done = false;
      for (const [re, val] of SET_NUM) if (re.test(k)) { node[k] = val; if (DEBUG) changed.add('num:' + k); done = true; break; }
      if (done) continue;
      if (SET_STR.some(re => re.test(k))) { node[k] = '1'; continue; }
    } else if (k === 'vip_privilege' || k === 'privilege_list' || k === 'privileges' || k === 'vip_privileges') {
      node[k] = fixPrivileges(v);
    } else {
      node[k] = walk(v, depth + 1);
    }
  }
  return node;
}

(function main() {
  const raw = ($response && $response.body) || '';
  if (!raw) { $done({}); return; }
  const ct = (($response && $response.headers) || {})['Content-Type'] || (($response && $response.headers) || {})['content-type'] || '';
  if (/protobuf|octet-stream/i.test(ct)) { $done({}); return; }

  let j;
  try { j = JSON.parse(raw); } catch (e) { $done({}); return; }
  if (!/[vV][iI][pP]|member|pay|lock|charge|price|privilege/.test(raw)) { $done({}); return; }

  const out = walk(j, 0);
  const body = JSON.stringify(out);
  if (body.length < 2) { $done({}); return; }

  if (DEBUG && changed.size) {
    try { $notification.post('番茄VIP改写', (($request.url || '').split('?')[0]).slice(-60), Array.from(changed).slice(0, 12).join(', ')); } catch (e) {}
  }
  $done({ body });
})();
