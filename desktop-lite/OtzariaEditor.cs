// עורך הספרים של אוצריא — מפעיל זעיר ל-Windows.
// פותח את מרכז העבודה המקומי של האתר בחלון אפליקציה של Edge (או Chrome), עם פרופיל נפרד
// וקבוע. כל העבודה בלי רשת (Service Worker, טיוטות, סנכרון) ממומשת באתר עצמו.
using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;
using Microsoft.Win32;

[assembly: AssemblyTitle("עורך הספרים של אוצריא")]
[assembly: AssemblyProduct("Otzaria Book Editor Lite")]
[assembly: AssemblyVersion("1.0.0.0")]

static class OtzariaEditor
{
    const string Url = "https://otzaria.org/library/books/offline-workspace";
    const string Title = "עורך הספרים של אוצריא";

    [STAThread]
    static void Main()
    {
        string browser = FindBrowser("msedge.exe") ?? FindBrowser("chrome.exe");
        if (browser == null)
        {
            Show("לא נמצא Edge או Chrome במחשב. יש להתקין אחד מהם ולהפעיל שוב.");
            return;
        }

        string profile = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
            "OtzariaBookEditorLite");
        string args = "--app=" + Url +
            " --user-data-dir=\"" + profile + "\"" +
            " --no-first-run --no-default-browser-check";

        try
        {
            Process.Start(new ProcessStartInfo(browser, args) { UseShellExecute = false });
        }
        catch (Exception error)
        {
            Show("פתיחת הדפדפן נכשלה:\n" + error.Message);
        }
    }

    static string FindBrowser(string exe)
    {
        const string key = @"SOFTWARE\Microsoft\Windows\CurrentVersion\App Paths\";
        foreach (RegistryKey root in new[] { Registry.CurrentUser, Registry.LocalMachine })
        {
            using (RegistryKey entry = root.OpenSubKey(key + exe))
            {
                if (entry == null) continue;
                string path = entry.GetValue("") as string;
                if (path == null) continue;
                path = path.Trim('"');
                if (File.Exists(path)) return path;
            }
        }
        return null;
    }

    static void Show(string message)
    {
        MessageBox.Show(message, Title, MessageBoxButtons.OK, MessageBoxIcon.Warning,
            MessageBoxDefaultButton.Button1, MessageBoxOptions.RtlReading | MessageBoxOptions.RightAlign);
    }
}
