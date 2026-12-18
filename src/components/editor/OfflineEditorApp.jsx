/* eslint-disable react/jsx-no-undef */
/* global Button, DialogProvider, DictaEditorCore, useEffect, useRef, useState */

// סוגי הקבצים בחלונות "פתח" ו"שמור בשם" של הדפדפן (האפשרות "כל הקבצים" נשארת)
const OFFLINE_FILE_PICKER_TYPES = [
  {
    description: 'קובצי טקסט',
    accept: {
      'text/plain': ['.txt'],
      'text/html': ['.html', '.htm'],
    },
  },
];

// File System Access API: קיים בכרום ובאדג' (גם כשהקובץ נפתח מהמחשב, file://), ולא בפיירפוקס ובספארי.
// בלעדיו העורך מתנהג כמו קודם: פתיחה דרך <input type=file> ושמירה כהורדה לתיקיית ההורדות.
const SUPPORTS_FILE_PICKERS =
  typeof window !== 'undefined' &&
  typeof window.showOpenFilePicker === 'function' &&
  typeof window.showSaveFilePicker === 'function';

const isPickerAbort = (error) => error?.name === 'AbortError';

export default function OfflineEditorApp() {
  const [localContent, setLocalContent] = useState('');
  const [fileName, setFileName] = useState('קובץ_אופליין_חדש.txt');
  const [hasUnsavedChanges, setHasUnsavedChanges] = useState(false);
  const [lastSavedAt, setLastSavedAt] = useState(null);
  const fileInputRef = useRef(null);
  // התוכן העדכני של העורך. localContent מתעדכן רק בטעינה/שמירה, ולכן הורדה ממנו
  // החזירה קובץ ריק (או את הגרסה שנפתחה) בלי העריכות של המשתמש.
  const latestContentRef = useRef('');
  // הקובץ במחשב שהשמירה כותבת אליו: זה שנפתח ב"פתח קובץ" או שנבחר ב"שמור בשם"
  const fileHandleRef = useRef(null);
  const pickersAvailableRef = useRef(SUPPORTS_FILE_PICKERS);
  const savingRef = useRef(false);
  const handleLatestContent = (content) => {
    latestContentRef.current = content;
  };

  // אזהרה בסגירת הלשונית, ברענון או ביציאה מהדף כשיש שינויים שלא נשמרו.
  // הדפדפן מציג הודעה כללית משלו ("לצאת מהאתר?"), ואי אפשר לקבוע את הנוסח שלה.
  useEffect(() => {
    if (!hasUnsavedChanges) return undefined;
    const warnBeforeUnload = (event) => {
      event.preventDefault();
      event.returnValue = '';
    };
    window.addEventListener('beforeunload', warnBeforeUnload);
    return () => window.removeEventListener('beforeunload', warnBeforeUnload);
  }, [hasUnsavedChanges]);

  // נשאל רק אחרי שנבחר קובץ: חלון בחירת הקבצים חייב להיפתח מיד בלחיצה,
  // וחלון confirm לפניו עלול לגרום לדפדפן לחסום אותו (פג תוקף מחוות המשתמש).
  const confirmDiscardChanges = () =>
    !hasUnsavedChanges || window.confirm('יש שינויים שלא נשמרו. לפתוח את הקובץ החדש ולאבד אותם?');

  const loadFile = (name, text, handle) => {
    fileHandleRef.current = handle;
    latestContentRef.current = text;
    setFileName(name);
    setLocalContent(text);
    setHasUnsavedChanges(false);
    setLastSavedAt(null);
  };

  const handleFileUpload = (event) => {
    const file = event.target.files[0];
    // איפוס, כדי שבחירה חוזרת של אותו קובץ תטען אותו שוב
    event.target.value = '';
    if (!file || !confirmDiscardChanges()) return;

    const reader = new FileReader();
    reader.onload = (loadEvent) => loadFile(file.name, loadEvent.target.result, null);
    reader.readAsText(file);
  };

  const handleOpenClick = async () => {
    if (!pickersAvailableRef.current) {
      fileInputRef.current?.click();
      return;
    }
    let handle;
    try {
      [handle] = await window.showOpenFilePicker({ types: OFFLINE_FILE_PICKER_TYPES, multiple: false });
    } catch (error) {
      if (isPickerAbort(error)) return;
      // הדפדפן לא אפשר את החלון: עוברים לדרך הרגילה מעכשיו
      console.warn('showOpenFilePicker', error);
      pickersAvailableRef.current = false;
      fileInputRef.current?.click();
      return;
    }
    if (!confirmDiscardChanges()) return;
    try {
      const file = await handle.getFile();
      loadFile(file.name, await file.text(), handle);
    } catch (error) {
      window.alert(`לא ניתן לקרוא את הקובץ: ${error?.message || error}`);
    }
  };

  const downloadFile = (text) => {
    const blob = new Blob([text], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    URL.revokeObjectURL(url);
  };

  const markSaved = (text) => {
    latestContentRef.current = text;
    setLocalContent(text);
    setHasUnsavedChanges(false);
    setLastSavedAt(new Date());
  };

  // משמש את "שמור קובץ", את "שמור בשם" ואת Ctrl+S (כפתור "שמירה" שבסרגל העורך מוסתר כאן).
  // יש קובץ פתוח: כותבים אליו ישירות. קובץ חדש או "שמור בשם": חלון בחירת מיקום ושם.
  // דפדפן בלי File System Access API: הורדה לתיקיית ההורדות, כמו קודם.
  const handleSaveToLocalFile = async (currentContent, { saveAs = false } = {}) => {
    if (savingRef.current) return;
    if (!pickersAvailableRef.current) {
      downloadFile(currentContent);
      markSaved(currentContent);
      return;
    }
    savingRef.current = true;
    try {
      let handle = saveAs ? null : fileHandleRef.current;
      if (!handle) {
        try {
          handle = await window.showSaveFilePicker({ suggestedName: fileName, types: OFFLINE_FILE_PICKER_TYPES });
        } catch (error) {
          if (isPickerAbort(error)) return;
          console.warn('showSaveFilePicker', error);
          pickersAvailableRef.current = false;
          downloadFile(currentContent);
          markSaved(currentContent);
          return;
        }
      }
      try {
        const writable = await handle.createWritable();
        await writable.write(currentContent);
        await writable.close();
      } catch (error) {
        // למשל המשתמש סירב להרשאת הכתיבה, או שהקובץ נמחק/ננעל: לא מאבדים את העבודה
        const reason = error?.name === 'NotAllowedError' ? 'לא ניתנה הרשאה לכתוב לקובץ.' : error?.message || String(error);
        if (window.confirm(`השמירה לקובץ "${handle.name}" נכשלה: ${reason}\n\nלהוריד עותק לתיקיית ההורדות במקום?`)) {
          downloadFile(currentContent);
          markSaved(currentContent);
        }
        return;
      }
      fileHandleRef.current = handle;
      setFileName(handle.name);
      markSaved(currentContent);
    } finally {
      savingRef.current = false;
    }
  };

  const headerStart = (
    <>
      <input
        type="file"
        accept=".txt,.html"
        style={{ display: 'none' }}
        ref={fileInputRef}
        onChange={handleFileUpload}
      />
      <Button
        icon="folder_open"
        variant="ghost"
        size="sm"
        onClick={handleOpenClick}
        label="פתח קובץ"
      />
      <Button
        icon={SUPPORTS_FILE_PICKERS ? 'save' : 'download'}
        variant="primary"
        size="sm"
        onClick={() => handleSaveToLocalFile(latestContentRef.current)}
        label={hasUnsavedChanges ? 'שמור קובץ *' : 'שמור קובץ'}
        title={SUPPORTS_FILE_PICKERS
          ? 'שמירת השינויים בקובץ שנפתח. בקובץ חדש נפתח חלון לבחירת מיקום'
          : 'הורדת הקובץ לתיקיית ההורדות'}
      />
      {SUPPORTS_FILE_PICKERS && (
        <Button
          icon="content_copy"
          variant="ghost"
          size="sm"
          onClick={() => handleSaveToLocalFile(latestContentRef.current, { saveAs: true })}
          label="שמור בשם"
          title="שמירה בשם אחר או במקום אחר"
        />
      )}
      <div className="w-px h-8 bg-surface-variant mx-2"></div>
    </>
  );

  const savedTime = lastSavedAt
    ? lastSavedAt.toLocaleTimeString('he-IL', { hour: '2-digit', minute: '2-digit' })
    : null;
  const headerEnd = (
    // הכיתוב "מצב עבודה אופליין" רק במסך רחב: במסך 14" הוא שבר את הכותרת המכווצת לשתי שורות
    <div className="text-sm text-on-surface-variant font-medium whitespace-nowrap">
      <span className="hidden 2xl:inline">מצב עבודה אופליין{savedTime && ' · '}</span>
      {savedTime && `נשמר ב־${savedTime}`}
    </div>
  );

  return (
    <LoadingProvider><DialogProvider>
      <DictaEditorCore
        initialContent={localContent}
        title={fileName}
        canEdit={true}
        isCompleted={false}
        onSave={handleSaveToLocalFile}
        showSaveButton={false}
        onLatestContent={handleLatestContent}
        hasUnsavedChangesOuter={hasUnsavedChanges}
        setHasUnsavedChanges={setHasUnsavedChanges}
        headerStartElement={headerStart}
        headerEndElement={headerEnd}
        singleLineHeader={true}
      />
    </DialogProvider></LoadingProvider>
  );
}
