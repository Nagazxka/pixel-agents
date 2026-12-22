using System;
using System.Diagnostics;
using System.IO;
using System.Reflection;
using System.Windows.Forms;

// Standalone offline asset. No server, extensions, board access or installer.
internal static class Tour {
    [STAThread]
    static int Main(string[] args) {
        try {
            var chrome = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ProgramFiles), @"Google\Chrome\Application\chrome.exe");
            if (!File.Exists(chrome)) throw new FileNotFoundException("Chrome est requis pour la visite.");
            string root = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "Solistern", "Orbite");
            Directory.CreateDirectory(root);
            string file = Path.Combine(root, "visite.html");
            using (var source = Assembly.GetExecutingAssembly().GetManifestResourceStream("tour.html"))
            using (var dest = File.Create(file)) source.CopyTo(dest);
            if (args.Length == 1 && args[0] == "--verify") return 0;
            Process.Start(new ProcessStartInfo(chrome, "--start-maximized --app=\"" + new Uri(file).AbsoluteUri + "\"") { UseShellExecute = false });
            return 0;
        } catch (Exception ex) {
            if (args.Length == 0) MessageBox.Show(ex.Message, "Solistern Demo");
            return 1;
        }
    }
}
