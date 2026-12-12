/*
 * 番茄小说 去广告 · HTTP 响应清洗脚本 (Surge 5)
 * 目标版本: com.dragon.read v7.2.9
 * 用法: 在 sgmodule 里以 http-response + requires-body=1 挂载
 *
 * 逻辑:
 *   1. 非 JSON 响应(protobuf/二进制)直接放行, 交给 REJECT 规则兜底
 *   2. 递归删除广告字段(key 命中黑名单)
 *   3. 数组里判定为广告卡片的对象整条剔除
 *   4. DEBUG=true 时把疑似广告字段名打到 Surge 脚本日志, 便于按版本微调
 */

const DEBUG = false;          // 想要日志就改 true
const LOG_HOST = true;        // 记录命中的 host, 用于确认 MITM 是否生效

// ── 字段名黑名单: 命中即整键删除(支持正则) ─────────────────────────
const KEY_BLACKLIST = [
  /^ad$/i,
  /^ads$/i,
  /^ad[s]?_(info|data|list|item|items|unit|slot|slot_id|group|config|switch|strategy|params|extra|log|track|url|type|id|style|show|time|count|limit|source|request|resp)$/i,
  /^adinfo$/i, /^adinfo[s]?$/i, /^ad_info[s]?$/i, /^ad_data$/i, /^ad_list$/i,
  /^advert(isement|ising)?/i,
  /^pangle/i, /^gromore/i, /^pangolin/i, /^toutiao_?ad/i,
  /^(insert|chapter|feed|splash|reward|banner|native|interstitial|draw|flow|patch|incentive)_?ad/i,
  /^(commercial|commerce|sponsor|promotion)/i,
  /^promo(_|$)/i,
  /^(adx|adn|adm|adsmgr|admanager)/i,
  // 通配: ad_xxx / xxx_ad / xxx_ad_yyy / ad-xxx
  /^ad[_-]/i,
  /[_-]ads?$/i,
  /[_-]ads?[_-]/i,
];

// ── 广告卡片特征: 数组元素判定命中即整条删除 ───────────────────────
const AD_ITEM_FLAGS = ['is_ad', 'isAd', 'ad_flag', 'is_advert', 'is_advertisement'];
const AD_ITEM_TYPE_STR = /^(ad|ads|adv|advert(isement|ising)?|ad[_-]?(item|card|unit|slot)|pangle|gromore|pangolin|commercial|promotion|sponsor|.*[_-]ads?)$/i;
// 数值型广告类型(7.2.9 若有具体枚举值, 填进这里; 目前留空, 靠字符串/flag 判定)
const AD_ITEM_TYPE_NUM = new Set([]);

function isAdKey(k) {
  return KEY_BLACKLIST.some(re => re.test(k));
}

// 疑似广告字段名(用于 DEBUG 打日志), 排除 read/load/header 这类误伤词
const SAFE_WORDS = /^(read|load|download|upload|header|thread|spread|shadow|badge|grade|upgrade|shade|ladder|radar|adaptive|already|instead|lead|load_more|breadcrumb)/i;
function looksLikeAdKey(k) {
  if (SAFE_WORDS.test(k)) return false;
  return /(^|[_\-.])ad([_\-.A-Z0-9]|$)|advert|pangle|gromore|pangolin|sponsor|commercial|promo/i.test(k);
}

function isAdItem(it) {
  if (!it || typeof it !== 'object' || Array.isArray(it)) return false;
  for (const f of AD_ITEM_FLAGS) {
    if (it[f] === true || it[f] === 1) return true;
  }
  const t = it.type ?? it.item_type ?? it.cell_type ?? it.card_type ?? it.template_type;
  if (typeof t === 'string' && AD_ITEM_TYPE_STR.test(t)) return true;
  if (typeof t === 'number' && AD_ITEM_TYPE_NUM.has(t)) return true;
  // 有 ad_id / ad_type 且没有正文内容, 基本就是广告位
  if ((it.ad_id !== undefined || it.adId !== undefined) &&
      it.content === undefined && it.title === undefined && it.book_id === undefined) return true;
  return false;
}

const seenKeys = new Set();

function scrub(node, path) {
  if (Array.isArray(node)) {
    const out = [];
    for (let i = 0; i < node.length; i++) {
      const it = node[i];
      if (isAdItem(it)) {
        if (DEBUG) console.log('[fanqie] drop ad item @ ' + path + '[' + i + ']');
        continue;
      }
      out.push(scrub(it, path + '[' + i + ']'));
    }
    return out;
  }
  if (node && typeof node === 'object') {
    for (const k of Object.keys(node)) {
      if (isAdKey(k)) {
        if (DEBUG && !seenKeys.has(k)) { seenKeys.add(k); console.log('[fanqie] del key ' + k + ' @ ' + path); }
        delete node[k];
        continue;
      }
      node[k] = scrub(node[k], path + '.' + k);
    }
    return node;
  }
  return node;
}

function scanKeys(node, path) {
  if (Array.isArray(node)) { node.forEach((v, i) => scanKeys(v, path + '[' + i + ']')); return; }
  if (node && typeof node === 'object') {
    for (const k of Object.keys(node)) {
      if (looksLikeAdKey(k) && !seenKeys.has(k)) { seenKeys.add(k); console.log('[fanqie] suspect key: ' + k + ' @ ' + path); }
      scanKeys(node[k], path + '.' + k);
    }
  }
}

(function main() {
  const url = ($request && $request.url) || '';
  if (LOG_HOST && DEBUG) console.log('[fanqie] hit ' + url);

  let raw = ($response && $response.body) || '';
  if (!raw) { $done({}); return; }

  const ct = (($response && $response.headers) ? ($response.headers['Content-Type'] || $response.headers['content-type'] || '') : '');
  if (/protobuf|octet-stream|image\//i.test(ct)) { $done({}); return; }

  let json;
  try {
    json = JSON.parse(raw);
  } catch (e) {
    $done({}); return;
  }

  if (DEBUG) scanKeys(json, '$');
  const cleaned = scrub(json, '$');
  const body = JSON.stringify(cleaned);
  if (body.length < 2) { $done({}); return; }
  $done({ body });
})();
