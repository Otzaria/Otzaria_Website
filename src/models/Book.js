import mongoose from 'mongoose';

const BookSchema = new mongoose.Schema({
  name: { type: String, required: true },
  slug: { type: String, index: true, unique: true },
  totalPages: { type: Number, default: 0 },
  completedPages: { type: Number, default: 0 }, 
  category: { type: String },
  author: { type: String },
  description: { type: String },
  editingInfo: { type: Object },
  // שאלות בסיום עמוד: { mode: 'base'|'base+custom'|'custom', items: string[] } — lib/finishQuestions.js
  finishQuestions: { type: Object, default: null },
  examplePage: { type: Number, default: null },
  folderPath: { type: String },
  isHidden: { type: Boolean, default: false },
  
  ownerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  originalOwnerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  isPrivate: { type: Boolean, default: false },
  // ה-PDF המקורי שהועלה, שמור פרטית לאימון מודל (src/lib/bookSourcePdf.js). חסר בספרים ישנים ובמיזוג.
  sourcePdf: {
    type: new mongoose.Schema({ sha256: String, bytes: Number, pages: Number, storedAt: Date }, { _id: false }),
    default: undefined,
  },
}, { timestamps: true });

BookSchema.index({ isHidden: 1 });
BookSchema.index({ category: 1 });
BookSchema.index({ name: 'text', description: 'text' });
BookSchema.index({ ownerId: 1 });

export default mongoose.models.Book || mongoose.model('Book', BookSchema);