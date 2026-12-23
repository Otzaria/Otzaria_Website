import { beforeEach, describe, expect, it, vi } from 'vitest';
const m = vi.hoisted(() => ({ session: vi.fn(), connect: vi.fn(), cancel: vi.fn(), findById: vi.fn() }));
vi.mock('next-auth', () => ({ getServerSession: m.session }));
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('@/lib/db', () => ({ default: m.connect }));
vi.mock('@/models/OcrJob', () => ({ default: { findById: m.findById } }));
vi.mock('@/lib/ocr/localCancel', () => ({ cancelQueuedTraining: m.cancel }));
vi.mock('@/lib/ocr/modelTraining', () => ({ trainingView: j => ({ id: String(j._id), status: j.status }) }));
import { POST } from './route';
const id = 'c'.repeat(24);
const call = jobId => POST(new Request(`http://localhost/api/admin/model-training/${jobId}/cancel`, { method: 'POST' }), { params: Promise.resolve({ id: jobId }) });
beforeEach(() => {
  vi.resetAllMocks();
  m.session.mockResolvedValue({ user: { role: 'admin_ocr', id: 'b'.repeat(24), name: 'מנהל OCR' } });
  m.findById.mockReturnValue({ lean: async () => ({ _id: id, status: 'cancelled' }) });
});
describe('ביטול אימון שעוד לא התחיל', () => {
  it.each([null, { user: { role: 'user' } }, { user: { role: 'admin_books' } }])('דוחה מי שאינו מנהל OCR לפני גישה לנתונים: %j', async session => {
    m.session.mockResolvedValue(session);
    expect([401, 403]).toContain((await call(id)).status);
    expect(m.connect).not.toHaveBeenCalled(); expect(m.cancel).not.toHaveBeenCalled();
  });
  it('דוחה מזהה לא תקין', async () => {
    expect((await call('x')).status).toBe(400);
    expect(m.cancel).not.toHaveBeenCalled();
  });
  it('מבטל ומחזיר את העבודה המעודכנת, עם שם המבטל', async () => {
    m.cancel.mockResolvedValue({ ok: true });
    const res = await call(id);
    expect(res.status).toBe(200);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(await res.json()).toEqual({ job: { id, status: 'cancelled' } });
    expect(m.cancel).toHaveBeenCalledWith(id, { reason: 'admin', byName: 'מנהל OCR' });
  });
  it('אימון שכבר התחיל בתחנה → 409 עם הסבר בעברית', async () => {
    m.cancel.mockResolvedValue({ ok: false, code: 'already_started' });
    const res = await call(id);
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe('already_started');
    expect(body.error).toMatch(/תחנת האימון/);
  });
  it('אין אימון פעיל → 404', async () => {
    m.cancel.mockResolvedValue({ ok: false, code: 'not_active' });
    expect((await call(id)).status).toBe(404);
  });
});
