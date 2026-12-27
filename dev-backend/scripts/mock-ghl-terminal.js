#!/usr/bin/env node
/**
 * 목 GHL 단말기 — 실단말기 없이 ECR 연동을 개발·검증한다 (Fable 설계 GHL ECR §4 Phase 1).
 *
 * GHL Postman 캡처와 같은 모양: `POST http://<host>:33898` 본문 = 프레임 전체 hex 문자열, 응답도 hex 문자열.
 * (실단말기의 응답 형식은 GHL 회신으로 확정 — 그때 여기와 브릿지 transport 를 맞춘다.)
 *
 * 실행:  node scripts/mock-ghl-terminal.js [--port 33898] [--scenario approve]
 * 시나리오 바꾸기:  curl -X POST http://localhost:33898/__scenario -d decline
 *   approve | approve-tng(손님 TnG QR) | decline(51) | cancel(C7) | unsupported(C1) | timeout(응답 없음) | pending(EA → 다음 E3 승인) | notfound(Reprint C3)
 *   debit-needs-account(D007 없는 판매는 D5, 있으면 MyDebit 승인) | settle-empty(정산 CB)
 *   bank-timeout(B0 — 카드는 읽었고 은행 무응답, 운영 tx29 꼴) | busy(HTTP 400 «BUSY», 운영 tx30 꼴) | void-notfound(Void C3)
 * 코드에서 쓰기:  const { respond } = require('./mock-ghl-terminal'); respond(requestHex, 'approve') → 응답 hex | null(=타임아웃)
 */
const ecr = require('../utils/ghlEcr');

const ADDR_T = Buffer.from([0x0b, 0x01]);
const ADDR_E = Buffer.from([0x0c, 0x01]);
const ledger = new Map(); // ECR 송장 → 마지막 결과(Reprint·Check Status 용)
const auths = new Map(); // 선승인 참조번호 → 금액·승인번호
let invoiceSeq = 1000;

function responseFrame(command, status, tags) {
  // 응답은 요청과 같은 빌더를 쓰되 Source/Dest 를 뒤집고 6번째 바이트에 Status 를 싣는다
  return ecr.buildFrame({ command, tags, ackIndicator: parseInt(status, 16), source: ADDR_T, dest: ADDR_E });
}

function approvedTags(amountBuf, ecrInvoice, card = { code: '04', brand: 'VISA', pan: '411111******1111' }) {
  invoiceSeq += 1;
  return [
    [ecr.TAG.amount, amountBuf], [ecr.TAG.maskedPan, card.pan], [ecr.TAG.terminalId, '10000831'],
    [ecr.TAG.merchantId, '000000026620037'], [ecr.TAG.terminalInvoice, Buffer.from(String(invoiceSeq).padStart(6, '0'), 'hex')],
    [ecr.TAG.batchNo, '000142'], [ecr.TAG.approvalCode, 'A' + String(invoiceSeq).slice(-5)], [ecr.TAG.rrn, '0012' + String(invoiceSeq).padStart(8, '0')],
    [ecr.TAG.cardType, card.code], [ecr.TAG.productBrand, card.brand], [ecr.TAG.entryModeText, 'Wave'],
    [ecr.TAG.ecrInvoice, ecrInvoice], [ecr.TAG.txnRef, 'MOCK' + invoiceSeq],
  ];
}

/** @returns {string|null} 응답 hex, null = 응답 안 함(타임아웃 시뮬레이션) */
function respond(requestHex, scenario = 'approve') {
  const req = ecr.parseFrame(requestHex);
  const amount = req.tags[ecr.TAG.amount] || Buffer.alloc(6);
  const inv = req.tags[ecr.TAG.ecrInvoice] ? req.tags[ecr.TAG.ecrInvoice].toString('latin1') : '';
  const hex = (b) => ecr.bufToHex(b);

  switch (req.command) {
    case ecr.CMD.echo:
      return hex(responseFrame(ecr.CMD.echo, '00', []));
    case ecr.CMD.sale: {
      // 단말기 화면 QR 판매(C01A Product ID, 규격 §9.9) — 화면에 DuitNow QR 을 띄우고 EA(보류)로 답한다.
      //   손님이 스캔하면 다음 Check Status 가 승인. 승인 태그에는 일부러 카드종류·브랜드를 싣지 않는다
      //   (서버가 응답 문자열이 아니라 «보낸 판매가 DuitNow 였다» 로 수단을 정하는지 확인하려고).
      if (req.tags[ecr.TAG.productId]) {
        const tags = approvedTags(amount, inv).filter(([t]) => ![ecr.TAG.cardType, ecr.TAG.productBrand, ecr.TAG.maskedPan, ecr.TAG.entryModeText].includes(t));
        ledger.set(inv, { status: '00', tags });
        return hex(responseFrame(ecr.CMD.sale, 'EA', [[ecr.TAG.amount, amount], [ecr.TAG.ecrInvoice, inv]]));
      }
      if (scenario === 'debit-needs-account') {
        if (!req.tags[ecr.TAG.accountType]) return hex(responseFrame(ecr.CMD.sale, 'D5', [[ecr.TAG.ecrInvoice, inv]]));
        const tags = approvedTags(amount, inv, { code: '09', brand: 'MYDEBIT', pan: '533349******7182' });
        ledger.set(inv, { status: '00', tags });
        return hex(responseFrame(ecr.CMD.sale, '00', tags));
      }
      if (scenario === 'timeout') { ledger.set(inv, { status: '00', tags: approvedTags(amount, inv) }); return null; }
      if (scenario === 'decline') return hex(responseFrame(ecr.CMD.sale, '51', [[ecr.TAG.amount, amount], [ecr.TAG.ecrInvoice, inv]]));
      if (scenario === 'cancel') return hex(responseFrame(ecr.CMD.sale, 'C7', [[ecr.TAG.ecrInvoice, inv]]));
      if (scenario === 'unsupported') return hex(responseFrame(ecr.CMD.sale, 'C1', [[ecr.TAG.ecrInvoice, inv]]));
      if (scenario === 'pending') { ledger.set(inv, { status: '00', tags: approvedTags(amount, inv) }); return hex(responseFrame(ecr.CMD.sale, 'EA', [[ecr.TAG.amount, amount], [ecr.TAG.ecrInvoice, inv]])); }
      if (scenario === 'notfound') return null; // 단말기는 아무것도 안 했다 — 이어지는 Reprint 가 C3
      if (scenario === 'bank-timeout') {
        // 카드를 읽고 은행에 보냈는데 답이 없음 — 카드 태그는 오지만 승인번호(C00A)는 없다(운영 tx29)
        const tags = approvedTags(amount, inv).filter(([t]) => t !== ecr.TAG.approvalCode && t !== ecr.TAG.rrn);
        return hex(responseFrame(ecr.CMD.sale, 'B0', tags));
      }
      if (scenario === 'approve-tng') {
        // 손님이 TnG 앱 QR 을 보여 줌(규격 §9.4 seamless 응답 모양: D002 "19" · D018 TNGWALLET · D01A Scan)
        const tags = approvedTags(amount, inv, { code: '19', brand: 'TNGWALLET', pan: '' }).filter(([t]) => t !== ecr.TAG.maskedPan && t !== ecr.TAG.entryModeText);
        tags.push([ecr.TAG.entryModeText, 'Scan']);
        ledger.set(inv, { status: '00', tags });
        return hex(responseFrame(ecr.CMD.sale, '00', tags));
      }
      const tags = approvedTags(amount, inv);
      ledger.set(inv, { status: '00', tags });
      return hex(responseFrame(ecr.CMD.sale, '00', tags));
    }
    case ecr.CMD.reprint: {
      const last = ledger.get(inv);
      if (!last || scenario === 'notfound') return hex(responseFrame(ecr.CMD.reprint, 'C3', [[ecr.TAG.ecrInvoice, inv]]));
      return hex(responseFrame(ecr.CMD.reprint, last.status, last.tags));
    }
    case ecr.CMD.checkStatus: {
      const last = ledger.get(inv);
      if (!last) return hex(responseFrame(ecr.CMD.checkStatus, 'C3', []));
      return hex(responseFrame(ecr.CMD.checkStatus, '00', [...last.tags, [ecr.TAG.originalResponseCode, '00']]));
    }
    case ecr.CMD.void: {
      const last = ledger.get(inv);
      if (!last || scenario === 'void-notfound') return hex(responseFrame(ecr.CMD.void, 'C3', []));
      if (last.voided) return hex(responseFrame(ecr.CMD.void, 'C5', []));
      last.voided = true;
      return hex(responseFrame(ecr.CMD.void, '00', last.tags));
    }
    // ── GHL 인증 시험(2026-12-27) — 실단말기 응답은 매장 시험으로 확인한다. 여기 모양은 규격 «판매와 같은 꼴» 을 따른 것 ──
    case ecr.CMD.inquiry: {
      const last = ledger.get(inv);
      return hex(last ? responseFrame(ecr.CMD.inquiry, '00', last.tags) : responseFrame(ecr.CMD.inquiry, 'C3', []));
    }
    case ecr.CMD.preauth: {
      const tags = approvedTags(amount, inv);
      const ref = tags.find(([t]) => t === ecr.TAG.txnRef)[1];
      auths.set(ref, { amount: ecr.bufToHex(amount), code: tags.find(([t]) => t === ecr.TAG.approvalCode)[1] });
      return hex(responseFrame(ecr.CMD.preauth, '00', tags));
    }
    case ecr.CMD.completion: {
      const ref = req.tags[ecr.TAG.txnRef] && req.tags[ecr.TAG.txnRef].toString('latin1');
      const code = req.tags[ecr.TAG.approvalCode] && req.tags[ecr.TAG.approvalCode].toString('latin1');
      const auth = ref ? auths.get(ref) : [...auths.values()].find((a) => a.code === code);
      if (!auth || auth.amount !== ecr.bufToHex(amount)) return hex(responseFrame(ecr.CMD.completion, 'C3', []));
      return hex(responseFrame(ecr.CMD.completion, '00', approvedTags(amount, '').filter(([t]) => t !== ecr.TAG.ecrInvoice)));
    }
    case ecr.CMD.settlement: {
      if (scenario === 'settle-empty') return hex(responseFrame(ecr.CMD.settlement, 'CB', []));
      const host = (name, cnt, amt) => [['D00A', name], [ecr.TAG.saleAmount, ecr.encodeAmount(amt)], [ecr.TAG.saleCount, cnt], [ecr.TAG.refundAmount, ecr.encodeAmount('0')], [ecr.TAG.refundCount, '0']];
      return hex(responseFrame(ecr.CMD.settlement, '00', [[ecr.TAG.terminalId, '10000831'], [ecr.TAG.merchantId, '000000026620037'],
        [ecr.TAG.batchNo, '000142'], ['D000', '2'], ...host('Mastercard', '1', '1.00'), ...host('MyDebit', '1', '1.00')]));
    }
    default:
      return hex(responseFrame(req.command, 'D3', []));
  }
}

/** 단말기가 명령을 받기 전에 HTTP 로 거절한 원본(운영 tx30 꼴) — 앱 0.3.4 가 raw_hex 로 올리는 모양. */
const BUSY_HTTP_TEXT = 'HTTP/1.1 400 Bad Request\r\nContent-Type: application/json\r\nConnection: close\r\nContent-Length: 4\r\n\r\nBUSY';
const BUSY_RAW_HEX = Buffer.from(BUSY_HTTP_TEXT, 'latin1').toString('hex').toUpperCase();

module.exports = { respond, responseFrame, _ledger: ledger, BUSY_RAW_HEX };

if (require.main === module) {
  const http = require('http');
  const arg = (k, d) => { const i = process.argv.indexOf(k); return i > 0 ? process.argv[i + 1] : d; };
  const port = Number(arg('--port', 33898));
  let scenario = arg('--scenario', 'approve');
  http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 100000) req.destroy(); });
    req.on('end', () => {
      if (req.url === '/__scenario') { scenario = body.trim() || 'approve'; res.end(scenario); return; }
      if (scenario === 'busy') { res.writeHead(400, { 'Content-Type': 'application/json' }); res.end('BUSY'); return; }
      try {
        const out = respond(body.trim(), scenario);
        console.log(`[mock-ghl] ${scenario} ← ${body.trim().slice(0, 40)}… → ${out ? out.slice(0, 40) + '…' : '(no response)'}`);
        if (out === null) return; // 응답하지 않고 매달아 둔다 — 브릿지 타임아웃을 본다
        res.writeHead(200, { 'Content-Type': 'text/plain' }); res.end(out);
      } catch (e) {
        res.writeHead(400, { 'Content-Type': 'text/plain' }); res.end(String(e.message));
      }
    });
  }).listen(port, () => console.log(`[mock-ghl] listening :${port} scenario=${scenario}`));
}
