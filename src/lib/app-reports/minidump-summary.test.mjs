import { test } from 'node:test';
import assert from 'node:assert/strict';
import { summarizeMinidump } from './minidump-summary.js';

// minidump מינימלי באותו מבנה של Windows: מודולים, threads, חריגה, זיכרון ו-memory info.
function dump({ lastError = 1455, extraMemory = '', stackWords = [], withTeb = true } = {}) {
  const parts = [];
  let size = 32 + 6 * 12; // header + directory
  const add = (buf) => { const rva = size; parts.push(buf); size += buf.length; return rva; };
  const u32 = (v) => { const b = Buffer.alloc(4); b.writeUInt32LE(v); return b; };
  const u64 = (v) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(v)); return b; };

  const flutterBase = 0x7ff800000000n;
  const userBase = 0x7ff900000000n;
  const nameRva = (name) => add(Buffer.concat([u32(name.length * 2), Buffer.from(name, 'utf16le')]));
  const cv = (pdb) => {
    const guid = Buffer.from('3DBEB41BA546954495B92D87B986E47D', 'hex');
    return add(Buffer.concat([Buffer.from('RSDS', 'latin1'), guid, u32(1), Buffer.from(pdb + '\0', 'utf8')]));
  };
  const flutterName = nameRva('C:\\app\\flutter_windows.dll');
  const flutterCv = cv('flutter_windows.dll.pdb');
  const ntName = nameRva('C:\\Windows\\System32\\ntdll.dll');
  const moduleEntry = (base, size, name, cvRva, cvSize) => {
    const b = Buffer.alloc(108);
    b.writeBigUInt64LE(base, 0); b.writeUInt32LE(size, 8); b.writeUInt32LE(name, 20);
    b.writeUInt32LE(cvSize, 76); b.writeUInt32LE(cvRva, 80);
    return b;
  };
  const moduleList = add(Buffer.concat([u32(2),
    moduleEntry(flutterBase, 0x2000000, flutterName, flutterCv, 24 + 'flutter_windows.dll.pdb'.length + 1),
    moduleEntry(userBase, 0x100000, ntName, 0, 0)]));

  const stackStart = 0x1000000n;
  const stackBytes = Buffer.concat([u64(0x1234), u64(userBase + 0x50n), ...stackWords.map(u64), u64(flutterBase + 0x873c4cn), Buffer.alloc(64)]);
  const stackRva = add(stackBytes);
  const teb = 0x2000000n;
  const tebBytes = Buffer.alloc(0x100); tebBytes.writeUInt32LE(lastError, 0x68);
  const tebRva = add(tebBytes);
  const context = Buffer.alloc(0x4d0); context.writeBigUInt64LE(stackStart, 0x98);
  const contextRva = add(context);
  const thread = Buffer.alloc(48);
  thread.writeUInt32LE(77, 0); thread.writeBigUInt64LE(teb, 16);
  thread.writeBigUInt64LE(stackStart, 24); thread.writeUInt32LE(stackBytes.length, 32); thread.writeUInt32LE(stackRva, 36);
  const other = Buffer.alloc(48); other.writeUInt32LE(78, 0);
  const threadList = add(Buffer.concat([u32(2), thread, other]));

  const exception = Buffer.alloc(168);
  exception.writeUInt32LE(77, 0); exception.writeUInt32LE(0xc0000409, 8);
  exception.writeBigUInt64LE(flutterBase + 0xfb4829n, 24); exception.writeUInt32LE(1, 32); exception.writeBigUInt64LE(7n, 40);
  exception.writeUInt32LE(context.length, 160); exception.writeUInt32LE(contextRva, 164);
  const exceptionRva = add(exception);

  const memRange = (start, len, rva) => Buffer.concat([u64(start), u32(len), u32(rva)]);
  const memoryList = add(withTeb ? Buffer.concat([u32(1), memRange(teb, tebBytes.length, tebRva)]) : u32(0));
  const info = (size, state, type) => { const b = Buffer.alloc(48); b.writeBigUInt64LE(BigInt(size), 24); b.writeUInt32LE(state, 32); b.writeUInt32LE(type, 40); return b; };
  const memoryInfo = add(Buffer.concat([u32(16), u32(48), u64(3),
    info(300 * 1048576, 0x1000, 0x20000), info(2 * 1048576, 0x1000, 0x1000000), info(900 * 1048576, 0x2000, 0x20000)]));
  add(Buffer.from('\0\0junk Could not start thread DartWorker: 22 (The device does not recognize the command.)\0' + extraMemory, 'latin1'));

  const header = Buffer.alloc(32);
  header.write('MDMP', 0, 'latin1'); header.writeUInt32LE(6, 8); header.writeUInt32LE(32, 12);
  const dir = Buffer.concat([[3, threadList], [4, moduleList], [5, memoryList], [6, exceptionRva], [16, memoryInfo], [7, 0]]
    .map(([kind, rva]) => Buffer.concat([u32(kind), u32(0), u32(rva)])));
  return Buffer.concat([header, dir, ...parts]);
}

test('תקציר: חריגה, GetLastError, הודעת ה-VM, commit ופריימים כמודול+היסט', () => {
  const s = summarizeMinidump(dump());
  assert.equal(s.code, 0xc0000409);
  assert.deepEqual(s.address, { module: 'flutter_windows.dll', rva: 0xfb4829 });
  assert.deepEqual(s.params, ['0x7']);
  assert.equal(s.lastError, 1455);
  assert.equal(s.threadCount, 2);
  assert.deepEqual(s.committedMb, { private: 300, image: 2 });
  assert.deepEqual(s.vmMessages, ['Could not start thread DartWorker: 22']);
  // ntdll הוא רעש בסריקה; כתובת שאינה במודול לא נכללת
  assert.deepEqual(s.frames, [{ module: 'flutter_windows.dll', rva: 0x873c4c }]);
  assert.deepEqual(s.modules, [{ name: 'flutter_windows.dll', pdb: 'flutter_windows.dll.pdb', id: '1BB4BE3D46A5449595B92D87B986E47D1' }]);
});

test('תקציר: אין טקסט חופשי מהזיכרון מעבר להודעות הקבועות', () => {
  const s = summarizeMinidump(dump({ extraMemory: 'password=hunter2 user@example.com Out of memory. Could not start thread X' }));
  const json = JSON.stringify(s);
  assert.equal(json.includes('hunter2'), false);
  assert.equal(json.includes('example.com'), false);
  // מחרוזת קבועה בלי מספר אינה ראיה ולא נלקחת
  assert.deepEqual(s.vmMessages, ['Could not start thread DartWorker: 22']);
});

test('תקציר: קובץ שאינו minidump, או קטוע, מחזיר null', () => {
  assert.equal(summarizeMinidump(Buffer.from('not a dump')), null);
  assert.equal(summarizeMinidump(null), null);
  assert.equal(summarizeMinidump(dump().subarray(0, 120)), null);
});

test('תקציר: dump בלי ה-TEB בזיכרון משאיר lastError ריק', () => {
  const s = summarizeMinidump(dump({ withTeb: false }));
  assert.equal(s.lastError, null);
  assert.equal(s.code, 0xc0000409);
});

test('תקציר: מונים מזויפים לא מריצים לולאה ארוכה', () => {
  const d = dump();
  const dir = 32;
  const rvaOf = (kind) => { for (let i = 0; i < 6; i++) if (d.readUInt32LE(dir + i * 12) === kind) return d.readUInt32LE(dir + i * 12 + 8); return -1; };
  // memory info: גודל רשומה 0 ומונה עצום
  const info = rvaOf(16);
  d.writeUInt32LE(0, info + 4);
  d.writeBigUInt64LE(1n << 60n, info + 8);
  // מונים עצומים של מודולים, threads וזיכרון
  d.writeUInt32LE(0xffffffff, rvaOf(4));
  d.writeUInt32LE(0xffffffff, rvaOf(3));
  d.writeUInt32LE(0xffffffff, rvaOf(5));
  const t0 = Date.now();
  const s = summarizeMinidump(d);
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(s?.committedMb ?? null, null);
});
