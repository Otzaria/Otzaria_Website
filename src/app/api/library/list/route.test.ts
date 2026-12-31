import { describe, it, expect, vi, beforeEach } from "vitest";

const { bookFindMock, aggregateMock, pageFindMock } = vi.hoisted(() => ({
  bookFindMock: vi.fn(),
  aggregateMock: vi.fn(),
  pageFindMock: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ default: vi.fn().mockResolvedValue(undefined) }));
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
vi.mock("@/app/api/auth/[...nextauth]/route", () => ({ authOptions: {} }));
vi.mock("@/models/Book", () => ({ default: { find: bookFindMock } }));
vi.mock("@/models/Page", () => ({ default: { aggregate: aggregateMock, find: pageFindMock } }));

import { getServerSession } from "next-auth";
import { GET } from "./route";

const sessionMock = getServerSession as unknown as ReturnType<typeof vi.fn>;

const rawBooks = [
  {
    _id: "b1",
    name: "ספר א",
    slug: "sefer-a",
    totalPages: 10,
    category: "הלכה",
    updatedAt: "2026-01-01T00:00:00.000Z",
    editingInfo: { title: "הנחיות", sections: [] },
    ownerId: null,
    originalOwnerId: { _id: "u9", name: "ראובן" },
  },
];

function chain(result: unknown) {
  const q = {
    select: vi.fn(() => q),
    populate: vi.fn(() => q),
    sort: vi.fn(() => q),
    lean: vi.fn(async () => result),
  };
  return q;
}

describe("GET /api/library/list", () => {
  beforeEach(() => {
    sessionMock.mockReset();
    bookFindMock.mockReset();
    aggregateMock.mockReset();
    pageFindMock.mockReset();
    sessionMock.mockResolvedValue({ user: { id: "u1", role: "user" } });
    aggregateMock.mockResolvedValue([{ _id: "b1", completed: 4, inProgress: 1 }]);
  });

  it("returns the full rows without ?view (admin pages rely on it)", async () => {
    const q = chain(rawBooks);
    bookFindMock.mockReturnValue(q);
    const res = await GET(new Request("http://x/api/library/list"));
    const { books } = await res.json();
    expect(books[0]).toMatchObject({
      id: "b1",
      path: "sefer-a",
      completedPages: 4,
      inProgressPages: 1,
      availablePages: 5,
      editingInfo: { title: "הנחיות", sections: [] },
      lastUpdated: "2026-01-01T00:00:00.000Z",
      originalOwnerId: "u9",
      originalOwnerName: "ראובן",
      ownerName: null,
    });
    expect(q.populate).toHaveBeenCalledWith("originalOwnerId", "name");
  });

  it("?view=catalog keeps the catalog fields and drops editingInfo/owner names", async () => {
    const q = chain(rawBooks);
    bookFindMock.mockReturnValue(q);
    const res = await GET(new Request("http://x/api/library/list?view=catalog"));
    const { books } = await res.json();
    expect(books[0]).toEqual({
      id: "b1",
      name: "ספר א",
      path: "sefer-a",
      thumbnail: "/uploads/books/sefer-a/page.1.jpg",
      totalPages: 10,
      completedPages: 4,
      inProgressPages: 1,
      availablePages: 5,
      category: "הלכה",
      status: "in-progress",
      isHidden: false,
      ownerId: null,
      isPrivate: false,
    });
    expect(q.select).toHaveBeenCalledWith(expect.not.stringContaining("editingInfo"));
    expect(q.populate).not.toHaveBeenCalledWith("originalOwnerId", "name");
  });

  it("counts visible pages and uses the stored image path of the first visible page", async () => {
    bookFindMock.mockReturnValue(chain([{
      ...rawBooks[0],
      hiddenPageRanges: [{ from: 1, to: 2 }, { from: 5, to: 5 }],
    }]));
    pageFindMock.mockReturnValue(chain([{ book: 'b1', imagePath: '/uploads/books/sefer-a/page-3.png' }]));
    const { books } = await (await GET(new Request("http://x/api/library/list?view=catalog"))).json();
    expect(books[0]).toMatchObject({ totalPages: 7, availablePages: 2, thumbnail: '/uploads/books/sefer-a/page-3.png' });
    expect(books[0]).not.toHaveProperty('hiddenPageRanges');
    expect(pageFindMock).toHaveBeenCalledWith({ $or: [{ book: 'b1', pageNumber: 3 }] });
    expect(aggregateMock.mock.calls[0][0][0].$match.$nor).toEqual([
      { book: 'b1', pageNumber: { $gte: 1, $lte: 2 } },
      { book: 'b1', pageNumber: { $gte: 5, $lte: 5 } },
    ]);
  });

  it("non-admins still never get hidden books", async () => {
    bookFindMock.mockReturnValue(chain([]));
    await GET(new Request("http://x/api/library/list?view=catalog"));
    expect(bookFindMock).toHaveBeenCalledWith({ isHidden: { $ne: true } });
  });
});
