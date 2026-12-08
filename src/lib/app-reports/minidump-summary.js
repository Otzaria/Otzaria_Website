// תקציר של minidump של Windows לשירות הבדיקה, בלי זיכרון התהליך עצמו.
// כתובות מוגשות כמודול+היסט. מהזיכרון נשלפת רק הודעת FATAL קבועה של ה-VM של Dart.
// ה-dump מגיע מהמשתמש: כל לולאה חסומה, כדי שקובץ מעוצב לא יתקע את השרת.

const THREAD_LIST = 3;
const MODULE_LIST = 4;
const MEMORY_LIST = 5;
const EXCEPTION = 6;
const MEMORY_INFO_LIST = 16;
const TEB_LAST_ERROR = 0x68n;
const CONTEXT_RSP = 0x98;
const MAX_FRAMES = 60;
const MAX_MODULES = 4096;
const MAX_STACK_SCAN = 256 * 1024;
const NOISE = new Set(['ntdll.dll', 'kernelbase.dll', 'kernel32.dll']);

// רק הודעה עם מספר בפועל: מחרוזת קבועה של ה-VM יכולה להופיע בזיכרון גם בלי שהשגיאה קרתה.
// הטקסט שבסוגריים אחריה הוא FormatMessage של errno ולא של שגיאת Windows, ולכן לא נלקח.
const VM_MESSAGE = /Could not start thread [A-Za-z]{1,40}: \d{1,6}/g;

function reader(buffer) {
  const view = new DataView(buffer.buffer, buffer.byteOffset, buffer.byteLength);
  const u16 = (o) => view.getUint16(o, true);
  const u32 = (o) => view.getUint32(o, true);
  const u64 = (o) => view.getBigUint64(o, true);
  return { u16, u32, u64, length: buffer.byteLength };
}

// מספר הרשומות שבאמת נכנסות בקובץ, כדי שמונה מזויף לא יריץ לולאה ארוכה.
const fit = (r, start, size, count) => (size > 0 && start < r.length ? Math.min(count, Math.floor((r.length - start) / size)) : 0);

function modulesOf(r, buffer, rva) {
  const out = [];
  const count = Math.min(fit(r, rva + 4, 108, r.u32(rva)), MAX_MODULES);
  for (let i = 0; i < count; i++) {
    const o = rva + 4 + i * 108;
    const base = r.u64(o);
    const nameRva = r.u32(o + 20);
    const nameLen = r.u32(nameRva);
    const name = buffer.subarray(nameRva + 4, nameRva + 4 + nameLen).toString('utf16le').split(/[\\/]/).pop();
    const cvSize = r.u32(o + 76);
    const cvRva = r.u32(o + 80);
    let pdb = null;
    if (cvSize > 24 && buffer.subarray(cvRva, cvRva + 4).toString('latin1') === 'RSDS') {
      const hex = (v, n) => v.toString(16).toUpperCase().padStart(n, '0');
      const tail = buffer.subarray(cvRva + 12, cvRva + 20).toString('hex').toUpperCase();
      const id = hex(r.u32(cvRva + 4), 8) + hex(r.u16(cvRva + 8), 4) + hex(r.u16(cvRva + 10), 4) + tail + r.u32(cvRva + 20).toString(16).toUpperCase();
      const file = buffer.subarray(cvRva + 24, cvRva + cvSize).toString('utf8').split('\0')[0].split(/[\\/]/).pop();
      pdb = { name: file, id };
    }
    out.push({ base, end: base + BigInt(r.u32(o + 8)), name, pdb });
  }
  return out;
}

function memoryAt(r, streams, address, length) {
  const s = streams.get(MEMORY_LIST);
  if (!s) return null;
  const count = fit(r, s.rva + 4, 16, r.u32(s.rva));
  for (let i = 0; i < count; i++) {
    const e = s.rva + 4 + i * 16;
    const start = r.u64(e);
    const size = BigInt(r.u32(e + 8));
    if (start <= address && address + BigInt(length) <= start + size) return r.u32(e + 12) + Number(address - start);
  }
  return null;
}

function committedMb(r, streams) {
  const s = streams.get(MEMORY_INFO_LIST);
  if (!s) return null;
  const header = r.u32(s.rva);
  const entry = r.u32(s.rva + 4);
  if (header < 16 || entry < 48) return null;
  const count = fit(r, s.rva + header, entry, Number(r.u64(s.rva + 8)));
  const totals = {};
  for (let i = 0; i < count; i++) {
    const o = s.rva + header + i * entry;
    if (r.u32(o + 32) !== 0x1000) continue; // MEM_COMMIT
    const kind = { 0x20000: 'private', 0x40000: 'mapped', 0x1000000: 'image' }[r.u32(o + 40)] || 'other';
    totals[kind] = (totals[kind] || 0n) + r.u64(o + 24);
  }
  return Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, Math.round(Number(v) / 1048576)]));
}

/**
 * מה שה-dump מראה על הקריסה, או null אם אינו minidump קריא.
 * @param {Buffer} buffer
 */
export function summarizeMinidump(buffer) {
  try {
    if (!buffer || buffer.subarray(0, 4).toString('latin1') !== 'MDMP') return null;
    const r = reader(buffer);
    const streams = new Map();
    const dir = r.u32(12);
    for (let i = 0; i < r.u32(8); i++) {
      const o = dir + i * 12;
      if (!streams.has(r.u32(o))) streams.set(r.u32(o), { size: r.u32(o + 4), rva: r.u32(o + 8) });
    }
    const ex = streams.get(EXCEPTION);
    const tl = streams.get(THREAD_LIST);
    if (!ex || !tl) return null;
    const modules = (streams.has(MODULE_LIST) ? modulesOf(r, buffer, streams.get(MODULE_LIST).rva) : [])
      .sort((a, b) => (a.base < b.base ? -1 : a.base > b.base ? 1 : 0));
    const where = (a) => {
      let lo = 0;
      let hi = modules.length - 1;
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        if (a < modules[mid].base) hi = mid - 1;
        else if (a >= modules[mid].end) lo = mid + 1;
        else return modules[mid];
      }
      return null;
    };
    const used = new Set();
    const at = (a) => {
      const m = where(a);
      if (!m) return null;
      used.add(m);
      return { module: m.name, rva: Number(a - m.base) };
    };

    const tid = r.u32(ex.rva);
    const paramCount = Math.min(r.u32(ex.rva + 32), 15);
    const contextRva = r.u32(ex.rva + 8 + 152 + 4);
    const summary = {
      code: r.u32(ex.rva + 8),
      address: at(r.u64(ex.rva + 24)),
      params: Array.from({ length: paramCount }, (_, i) => '0x' + r.u64(ex.rva + 40 + i * 8).toString(16)),
      lastError: null,
      threadCount: r.u32(tl.rva),
      committedMb: committedMb(r, streams),
      vmMessages: [],
      frames: [],
      modules: [],
    };

    const threads = fit(r, tl.rva + 4, 48, summary.threadCount);
    for (let i = 0; i < threads; i++) {
      const o = tl.rva + 4 + i * 48;
      if (r.u32(o) !== tid) continue;
      const teb = r.u64(o + 16);
      const errorAt = memoryAt(r, streams, teb + TEB_LAST_ERROR, 4);
      if (errorAt !== null) summary.lastError = r.u32(errorAt);
      const start = r.u64(o + 24);
      const size = r.u32(o + 32);
      const stackRva = r.u32(o + 36);
      const rsp = contextRva + CONTEXT_RSP + 8 <= r.length ? r.u64(contextRva + CONTEXT_RSP) : start;
      let offset = rsp >= start && rsp < start + BigInt(size) ? Number(rsp - start) : 0;
      offset -= offset % 8;
      const end = Math.min(size, offset + MAX_STACK_SCAN);
      for (let p = offset; p + 8 <= end && summary.frames.length < MAX_FRAMES; p += 8) {
        const m = where(r.u64(stackRva + p));
        if (m && !NOISE.has(m.name.toLowerCase())) summary.frames.push(at(r.u64(stackRva + p)));
      }
      break;
    }

    const seen = new Set();
    for (const match of buffer.toString('latin1').matchAll(VM_MESSAGE)) {
      seen.add(match[0]);
      if (seen.size >= 5) break;
    }
    summary.vmMessages = [...seen];
    summary.modules = [...used].filter((m) => m.pdb).map((m) => ({ name: m.name, pdb: m.pdb.name, id: m.pdb.id }));
    return summary;
  } catch (error) {
    if (error instanceof RangeError) return null;
    throw error;
  }
}
