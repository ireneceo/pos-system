/** GHL 인증 시험 프레임 — 규격 샘플(선승인·매입)·GHL 메일 샘플(정산)과 글자까지 같은가 (설계 .claude/fable-design-20261227-ghl-uat.md §7-2). */
const ecr = require('../utils/ghlEcr');
const hex = (b) => ecr.bufToHex(b);
const tagsOf = (b) => ecr.parseFrame(b).tagOrder;

describe('GHL UAT 프레임', () => {
  test('정산 = GHL 메일 샘플', () => {
    expect(hex(ecr.settlementRequest())).toBe('02000C010B01A30000006A0E03');
  });
  test('선승인 E4 = 규격 샘플(ACK 표시 0x10)과 CRC 까지 같다', () => {
    const f = ecr.buildFrame({ command: ecr.CMD.preauth, ackIndicator: 0x10, tags: [[ecr.TAG.amount, ecr.encodeAmount('10.00')], [ecr.TAG.ecrInvoice, 'ECR-202502060955']] });
    expect(hex(f)).toBe('02000C010B01E410001EC0010006000000001000C01300104543522D323032353032303630393535D8FA03');
    expect(tagsOf(ecr.preauthRequest({ amount: '1.00', ecrInvoiceNo: 'PH1A1' }))).toEqual(['C001', 'C013']);
  });
  test('매입 E5(승인번호) = 규격 샘플(ACK 없음)', () => {
    expect(hex(ecr.completionRequest({ amount: '1.00', approvalCode: '176084' }))).toBe('02000C010B01E5000014C0010006000000000100C00A0006313736303834E50103');
  });
  test('매입 E5(D017) = 금액 + 참조번호 두 칸뿐', () => {
    const f = ecr.parseFrame(ecr.completionRequest({ amount: '1.00', txnRef: 'MAH0000101442000008', approvalCode: 'X' }));
    expect(f.tagOrder).toEqual(['C001', 'D017']);
    expect(f.tags.D017.toString()).toBe('MAH0000101442000008');
    expect(() => ecr.completionRequest({ amount: '1.00' })).toThrow();
  });
  test('D007 은 달라고 할 때만', () => {
    const base = { amount: '1.00', ecrInvoiceNo: 'PH1A1' };
    expect(tagsOf(ecr.saleRequest(base))).toEqual(['C001', 'C013']);
    expect(hex(ecr.parseFrame(ecr.saleRequest({ ...base, accountType: 'saving' })).tags.D007)).toBe('10');
    expect(hex(ecr.parseFrame(ecr.saleRequest({ ...base, accountType: 'current' })).tags.D007)).toBe('20');
    expect(() => ecr.saleRequest({ ...base, accountType: 'x' })).toThrow();
  });
});
