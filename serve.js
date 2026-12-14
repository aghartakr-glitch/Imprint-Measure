// Imprint (Measure Tool) 로컬 서버
// - index.html 제공
// - /api/page?url=...  : 책 링크 페이지를 대신 가져오는 프록시 (브라우저 CORS 회피)
// 실행: node serve.js  (또는 run-windows.bat)  →  http://localhost:8765
const http = require('http'), fs = require('fs'), path = require('path');
const PORT = process.env.PORT || 8765;
let memKey = '';
function getKey() {
  if (memKey) return memKey;
  if (process.env.ANTHROPIC_API_KEY) return process.env.ANTHROPIC_API_KEY.trim();
  try { return fs.readFileSync(path.join(__dirname, 'anthropic-key.txt'), 'utf8').trim(); } catch (e) { return ''; }
}

function refFont(id) {
  const list = [];
  if (id === 'myungjo') for (const root of ['C:/Program Files/Adobe', '/Applications']) {
    let apps = []; try { apps = fs.readdirSync(root).filter(n => n.startsWith('Adobe InDesign')).sort().reverse(); } catch (e) {}
    for (const a of apps) list.push(path.join(root, a, root === '/Applications' ? '' : 'Resources/Required/Fonts', 'AdobeMyungjoStd-Medium.otf'));
  }
  if (id === 'notoserif') list.push('C:/Windows/Fonts/NotoSerifCJKkr-Regular.otf', path.join(process.env.LOCALAPPDATA || '', 'Microsoft/Windows/Fonts/NotoSerifCJKkr-Regular.otf'));
  if (id === 'notosans') for (const dir of ['C:/Windows/Fonts', path.join(process.env.LOCALAPPDATA || '', 'Microsoft/Windows/Fonts')]) list.push(path.join(dir, 'NotoSansCJKkr-Regular.otf'), path.join(dir, 'NotoSansKR-Regular.otf'), path.join(dir, 'NotoSansKR-Regular.ttf'));
  return list.find(p => fs.existsSync(p));
}

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://localhost');
  if (u.pathname === '/api/page') {
    try {
      const target = new URL(u.searchParams.get('url') || '');
      if (!/^https?:$/.test(target.protocol)) throw new Error('http(s) 링크만 가능합니다');
      const r = await fetch(target, {
        redirect: 'follow',
        signal: AbortSignal.timeout(15000),
        headers: { 'user-agent': 'Mozilla/5.0 (Imprint Measure Tool)', 'accept-language': 'ko,en;q=0.8' },
      });
      const buf = Buffer.from(await r.arrayBuffer());
      let html = buf.toString('utf8');
      const cs = (r.headers.get('content-type') || '').match(/charset=([\w-]+)/i) || html.slice(0, 2000).match(/charset=["']?([\w-]+)/i);
      if (cs && !/utf-?8/i.test(cs[1])) { try { html = new TextDecoder(cs[1]).decode(buf); } catch (e) {} }
      res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ url: r.url, status: r.status, html: html.slice(0, 3000000) }));
    } catch (e) {
      res.writeHead(502, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: String(e.message || e) }));
    }
    return;
  }
  // ---- AI 보조 (선택). API 키는 이 서버에만 있고 브라우저로 나가지 않습니다. ----
  // 키 설정: 환경변수 ANTHROPIC_API_KEY 또는 이 폴더의 anthropic-key.txt (키 한 줄)
  if (u.pathname === '/api/ai/status') {
    res.writeHead(200, { 'content-type': 'application/json; charset=utf-8' });
    const k = getKey();
    res.end(JSON.stringify({ hasKey: !!k, hint: k ? '…' + k.slice(-4) : '', saved: fs.existsSync(path.join(__dirname, 'anthropic-key.txt')) }));
    return;
  }
  // 화면의 입력칸에서 키 등록/삭제 (이 PC 안에서만: 다른 사이트에서 오는 요청은 거부)
  if (u.pathname === '/api/ai/key' && req.method === 'POST') {
    const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
    try {
      const okHost = /^(localhost|127\.0\.0\.1)(:\d+)?$/.test(req.headers.host || '');
      const org = req.headers.origin;
      if (!okHost || (org && !/^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(org))) return send(403, { error: '허용되지 않은 요청' });
      const chunks = []; for await (const c of req) { chunks.push(c); if (chunks.length > 50) break; }
      const b = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const file = path.join(__dirname, 'anthropic-key.txt');
      if (b.clear) { memKey = ''; try { fs.unlinkSync(file); } catch (e) {} return send(200, { ok: true, cleared: true }); }
      const k = String(b.key || '').trim();
      if (!/^sk-ant-[\w-]{20,}$/.test(k)) return send(400, { error: 'API 키 형식이 아닙니다 (sk-ant-… 로 시작)' });
      memKey = k;
      if (b.save) fs.writeFileSync(file, k + '\n', { mode: 0o600 });
      send(200, { ok: true, saved: !!b.save, hint: '…' + k.slice(-4) });
    } catch (e) { send(400, { error: String(e.message || e) }); }
    return;
  }
  if (u.pathname === '/api/ai' && req.method === 'POST') {
    const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(obj)); };
    try {
      const key = getKey();
      if (!key) return send(400, { error: 'API 키가 없습니다. 환경변수 ANTHROPIC_API_KEY를 설정하거나 anthropic-key.txt 파일에 키를 한 줄로 넣고 서버를 다시 켜세요.' });
      const chunks = []; let size = 0;
      for await (const c of req) { size += c.length; if (size > 8e6) return send(413, { error: '이미지가 너무 큽니다' }); chunks.push(c); }
      const b = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const model = ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5'].includes(b.model) ? b.model : 'claude-haiku-5-5';
      // 이미지는 선택: 없으면 글만 보낸다 (책 링크 페이지 글로 장르 등을 채울 때)
      const m = b.image ? /^data:(image\/(?:jpeg|png|webp));base64,(.+)$/.exec(b.image) : null;
      if (b.image && !m) return send(400, { error: '이미지 형식 오류' });
      const body = {
        model, max_tokens: 2500,
        output_config: { effort: 'low' },
        messages: [{ role: 'user', content: [
          ...(m ? [{ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } }] : []),
          { type: 'text', text: String(b.prompt || '').slice(0, 14000) },
        ] }],
      };
      const r = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST', signal: AbortSignal.timeout(120000),
        headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      const j = await r.json();
      if (!r.ok) return send(502, { error: (j.error && j.error.message) || ('API 오류 ' + r.status) });
      if (j.stop_reason === 'refusal') return send(502, { error: 'AI가 이 요청을 거절했습니다.' });
      const text = (j.content || []).filter(x => x.type === 'text').map(x => x.text).join('\n');
      send(200, { model, text, usage: j.usage || {} });
    } catch (e) { send(502, { error: String(e.message || e) }); }
    return;
  }
  // 겹쳐 맞추기용 비교 글꼴: 이 PC에 설치된 정해진 파일만 내보낸다
  if (u.pathname === '/api/font') {
    const file = refFont(u.searchParams.get('id'));
    if (!file) { res.writeHead(404, { 'content-type': 'text/plain' }); res.end('no font'); return; }
    res.writeHead(200, { 'content-type': 'font/otf' }); res.end(fs.readFileSync(file)); return;
  }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
  res.end(fs.readFileSync(path.join(__dirname, 'index.html')));
}).listen(PORT, '127.0.0.1', () => console.log('Imprint (Measure Tool): http://localhost:' + PORT));
