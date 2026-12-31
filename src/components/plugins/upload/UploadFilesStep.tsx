'use client'

import FileDropZone from '@/components/plugins/form/FileDropZone'
import FormNote from '@/components/plugins/form/FormNote'
import { IconPreview, ScreenshotPreviews, SelectedFile } from '@/components/plugins/form/FilePreviews'
import UploadStep from './UploadStep'
import { UPLOAD_FIELD_IDS, type UploadPluginForm } from './useUploadPluginForm'

/** שלב 1 — הקבצים: קובץ התוסף (ממנו נלקחים שאר הפרטים), תמונת התוסף וצילומי המסך */
export default function UploadFilesStep({ form, step }: { form: UploadPluginForm; step: number }) {
  const { fieldErrors } = form
  return (
    <UploadStep id="upload-step-files" step={step} title="קבצים">
      {/* קובץ התוסף והתמונה זה לצד זה מ-md; בנייד — זה מתחת לזה.
          ההסברים בשתיהן באותו אורך (שתי שורות), כדי שכפתורי הבחירה יהיו באותו גובה */}
      <div className="grid gap-6 md:grid-cols-2">
        <FileDropZone
          id={UPLOAD_FIELD_IDS.pluginFile}
          icon="folder_zip"
          label={<>קובץ תוסף (<bdi dir="ltr">.otzplugin</bdi>)</>}
          required
          inputRequired={!form.pluginFile}
          accept=".otzplugin"
          onChange={form.handlePluginFile}
          onDropFiles={form.dropPluginFile}
          error={fieldErrors.pluginFile}
          hint={
            <>
              <p>פרטי התוסף ימולאו ממנו אוטומטית.</p>
              <p>ניתן גם לגרור את הקובץ לכאן.</p>
            </>
          }
        >
          {form.pluginFile && <SelectedFile>נבחר: {form.pluginFile.name}</SelectedFile>}
        </FileDropZone>

        <FileDropZone
          id={UPLOAD_FIELD_IDS.imageFile}
          icon="image"
          label="תמונת תוסף (אופציונלי)"
          accept="image/*"
          onChange={form.handleImageFile}
          onDropFiles={form.dropImageFile}
          error={fieldErrors.imageFile}
          hint={
            <>
              <p>תמונה ברורה שמתאימה לתוסף.</p>
              <p>ניתן גם לגרור תמונה לכאן.</p>
            </>
          }
        >
          {form.imagePreview && <IconPreview src={form.imagePreview} alt="תצוגה מקדימה" />}
        </FileDropZone>
      </div>

      <FormNote icon="lightbulb">
        כדי להגביר את סיכויי הקבלה מומלץ לצרף תמונת תוסף איכותית, ברורה ומתאימה לתוכן התוסף. העלאה ללא תמונה או עם תמונה לא מתאימה עלולה להוביל לדחיית התוסף.
      </FormNote>

      <FileDropZone
        id={UPLOAD_FIELD_IDS.screenshots}
        icon="photo_library"
        label="צילומי מסך"
        required
        inputRequired={form.screenshotFiles.length === 0}
        accept="image/*"
        multiple
        onChange={form.handleScreenshotFiles}
        onDropFiles={form.dropScreenshotFiles}
        error={fieldErrors.screenshots}
        hint={<p>חובה לצרף לפחות צילום מסך אחד של התוסף. ניתן גם לגרור מספר תמונות לכאן יחד.</p>}
      >
        {form.screenshotPreviews.length > 0 && <ScreenshotPreviews srcs={form.screenshotPreviews} />}
      </FileDropZone>
    </UploadStep>
  )
}
