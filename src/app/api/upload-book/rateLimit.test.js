import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('next-auth', () => ({ getServerSession: vi.fn() }));
vi.mock('@/app/api/auth/[...nextauth]/route', () => ({ authOptions: {} }));
vi.mock('@/lib/db', () => ({ default: vi.fn().mockResolvedValue(undefined) }));
vi.mock('@/models/Upload', () => ({ default: {} }));
vi.mock('@/models/Book', () => ({ default: {} }));
vi.mock('@/models/Page', () => ({ default: {} }));
vi.mock('@/lib/emailService', () => ({ sendUploadNotification: vi.fn() }));
vi.mock('@/lib/uploadHelpers', () => ({ isLastPageUpload: vi.fn() }));
vi.mock('@/lib/gridfs-service', () => ({ saveFileToGridFS: vi.fn() }));
vi.mock('@/lib/book-notifications/request', () => ({ queueBookNotification: vi.fn() }));
vi.mock('@/lib/pdfConverter', () => ({ convertPdfToImages: vi.fn() }));
vi.mock('@/lib/cacheTags', () => ({ CACHE_TAGS: {}, revalidateNow: vi.fn() }));
vi.mock('@/lib/rate-limit', () => ({ checkRateLimit: vi.fn() }));

import { getServerSession } from 'next-auth';
import { checkRateLimit } from '@/lib/rate-limit';
import { ALL_ADMIN_ROLES } from '@/lib/roles';
import { POST as uploadContribution } from './route';
import { POST as uploadLibraryBook } from '../admin/books/upload/route';

// Missing file: a 400 response proves the request reached input validation.
function request() {
    return {
        ip: '192.0.2.1',
        formData: vi.fn().mockResolvedValue(new Map([['bookName', 'ספר לבדיקה']])),
    };
}

beforeEach(() => {
    vi.clearAllMocks();
    // Simulate an exhausted bucket, including other users sharing the same IP.
    checkRateLimit.mockReturnValue(false);
});

describe('contribution upload rate limit', () => {
    it.each(ALL_ADMIN_ROLES)('exempts %s without consuming upload quota', async (role) => {
        getServerSession.mockResolvedValue({ user: { role } });

        const response = await uploadContribution(request());

        expect(response.status).toBe(400);
        expect((await response.json()).error).toBe('חובה להעלות קובץ');
        expect(checkRateLimit).not.toHaveBeenCalled();
    });

    it('recognizes an admin role in the roles array', async () => {
        getServerSession.mockResolvedValue({ user: { role: 'user', roles: ['admin'] } });

        expect((await uploadContribution(request())).status).toBe(400);
        expect(checkRateLimit).not.toHaveBeenCalled();
    });

    it.each(['user', 'developer', 'private_ocr'])('keeps the limit for %s', async (role) => {
        getServerSession.mockResolvedValue({ user: { role } });
        const req = request();

        const response = await uploadContribution(req);

        expect(response.status).toBe(429);
        expect((await response.json()).error).toContain('יותר מדי העלאות');
        expect(checkRateLimit).toHaveBeenCalledWith('192.0.2.1', 'user_upload', 20, 'hour');
        expect(req.formData).not.toHaveBeenCalled();
    });

    it('allows regular users while quota remains', async () => {
        getServerSession.mockResolvedValue({ user: { role: 'user' } });
        checkRateLimit.mockReturnValue(true);

        expect((await uploadContribution(request())).status).toBe(400);
    });

    it('requires authentication before checking quota', async () => {
        getServerSession.mockResolvedValue(null);

        expect((await uploadContribution(request())).status).toBe(401);
        expect(checkRateLimit).not.toHaveBeenCalled();
    });
});

describe('library book upload', () => {
    it.each(['admin', 'admin_books', 'admin_books_only'])('exempts authorized %s', async (role) => {
        getServerSession.mockResolvedValue({ user: { role } });

        const response = await uploadLibraryBook(request());

        expect(response.status).toBe(400);
        expect((await response.json()).error).toBe('חובה להעלות קובץ PDF תקין');
        expect(checkRateLimit).not.toHaveBeenCalled();
    });

    it.each(['user', 'admin_plugins', 'admin_ocr'])('still rejects unauthorized %s', async (role) => {
        getServerSession.mockResolvedValue({ user: { role } });
        const req = request();

        expect((await uploadLibraryBook(req)).status).toBe(403);
        expect(req.formData).not.toHaveBeenCalled();
    });

    it('still rejects unauthenticated requests', async () => {
        getServerSession.mockResolvedValue(null);

        expect((await uploadLibraryBook(request())).status).toBe(401);
    });
});
