/**
 * 서버에 등록된 /api 쓰기 라우트(POST·PUT·PATCH·DELETE) 전부를 뽑는다 — 서버를 띄우지 않고.
 *   server.js 의 app.use('/api…', 라우터…) 줄을 읽어 라우터 파일을 require 하고, express 라우터 스택을 훑는다.
 *   쓰는 곳: tests/manager-route-map.test.js (브랜드 매니저 쓰기 경로 표가 빠짐없는지 — 2026-12-15).
 *
 * @returns {{method:string, path:string}[]}  path 는 express 경로 문법 그대로(:id 포함) · 중복 제거
 */
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');
const WRITE = new Set(['post', 'put', 'patch', 'delete']);

function joinPath(a, b) {
  const s = (a + '/' + b).replace(/\/+/g, '/');
  return s.length > 1 ? s.replace(/\/$/, '') : s;
}

// express 4 layer.regexp 로 마운트된 하위 라우터의 앞머리를 되살린다(router.use('/x', sub)).
function layerPrefix(layer) {
  if (layer.path !== undefined && typeof layer.path === 'string') return layer.path;
  const src = layer.regexp && layer.regexp.source;
  if (!src || src === '^\\/?(?=\\/|$)' || layer.regexp.fast_slash) return '';
  let p = src
    .replace('^\\/', '/')
    .replace('\\/?(?=\\/|$)', '')
    .replace(/\\\//g, '/');
  // 이름 붙은 파라미터를 :param 으로
  let i = 0;
  p = p.replace(/\(\?:\(\[\^\\\/]\+\?\)\)/g, () => ':' + ((layer.keys && layer.keys[i++] && layer.keys[i - 1].name) || 'p'));
  return p.replace(/\$$/, '');
}

function walk(stack, prefix, out) {
  for (const layer of stack || []) {
    if (layer.route) {
      const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      for (const m of Object.keys(layer.route.methods)) {
        if (!WRITE.has(m)) continue;
        for (const rp of paths) {
          if (typeof rp !== 'string') continue;
          out.push({ method: m.toUpperCase(), path: joinPath(prefix, rp) });
        }
      }
    } else if (layer.name === 'router' && layer.handle && layer.handle.stack) {
      walk(layer.handle.stack, joinPath(prefix, layerPrefix(layer)), out);
    }
  }
}

function parseServerMounts() {
  const src = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .split('\n').map(l => l.replace(/\s\/\/.*$/, '')).join('\n');
  const vars = {};
  for (const m of src.matchAll(/const\s+([A-Za-z_$][\w$]*)\s*=\s*require\(\s*'(\.\/routes\/[^']+)'\s*\)(\.[\w$]+)?\s*;/g)) {
    vars[m[1]] = { file: m[2], prop: m[3] ? m[3].slice(1) : null };
  }
  const mounts = [];
  for (const m of src.matchAll(/app\.use\(\s*'(\/api[^']*)'\s*,([^;]*?)\)\s*;/g)) {
    const prefix = m[1];
    const args = m[2];
    for (const r of args.matchAll(/require\(\s*'(\.\/routes\/[^']+)'\s*\)(\.[\w$]+)?/g)) {
      mounts.push({ prefix, file: r[1], prop: r[2] ? r[2].slice(1) : null });
    }
    for (const r of args.matchAll(/(?<![.'"\w])([A-Za-z_$][\w$]*)(\.[\w$]+)?/g)) {
      const v = vars[r[1]];
      if (!v) continue;
      mounts.push({ prefix, file: v.file, prop: r[2] ? r[2].slice(1) : v.prop });
    }
  }
  return mounts;
}

function listApiWriteRoutes() {
  const out = [];
  for (const mt of parseServerMounts()) {
    let mod = require(path.join(ROOT, mt.file));
    if (mt.prop) mod = mod[mt.prop];
    if (!mod || !mod.stack) continue;
    walk(mod.stack, mt.prefix, out);
  }
  // server.js 에 직접 단 쓰기 라우트(app.post('/api/…'))
  const serverSrc = fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8');
  for (const m of serverSrc.matchAll(/^\s*app\.(post|put|patch|delete)\(\s*'(\/api[^']*)'/gm)) {
    out.push({ method: m[1].toUpperCase(), path: m[2] });
  }
  const seen = new Set();
  return out.filter(r => {
    const k = r.method + ' ' + r.path;
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

module.exports = { listApiWriteRoutes, parseServerMounts };
