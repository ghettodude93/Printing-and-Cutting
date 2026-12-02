using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Text;
using System.Threading;
using System.Windows.Forms;

internal static class Launcher
{
    private static string Runtime(string variable, string local, string name)
    {
        string configured = Environment.GetEnvironmentVariable(variable);
        if (!String.IsNullOrWhiteSpace(configured))
        {
            if (File.Exists(configured) && Path.IsPathRooted(configured)) return configured;
            throw new InvalidOperationException(variable + " must name an absolute executable path.");
        }
        if (File.Exists(local)) return local;
        foreach (string directory in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'))
        {
            if (String.IsNullOrWhiteSpace(directory) || !Path.IsPathRooted(directory)) continue;
            string path = Path.Combine(directory, name);
            if (File.Exists(path) && path.IndexOf("\\WindowsApps\\", StringComparison.OrdinalIgnoreCase) < 0) return path;
        }
        throw new InvalidOperationException("Install " + name + " or set " + variable + " to its absolute path.");
    }

    [STAThread]
    private static int Main(string[] args)
    {
        bool smoke = Array.IndexOf(args, "--smoke-test") >= 0;
        try
        {
            string root = Environment.GetEnvironmentVariable("CARD_STUDIO_ROOT");
            string deployedRoot = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "Card-Studio.root.txt");
            if (String.IsNullOrWhiteSpace(root) && File.Exists(deployedRoot)) root = File.ReadAllText(deployedRoot).Trim();
            if (String.IsNullOrWhiteSpace(root)) root = AppDomain.CurrentDomain.BaseDirectory;
            root = Path.GetFullPath(root);
            string entry = Path.Combine(root, "studio", "windows-start.mjs");
            if (!File.Exists(entry)) throw new FileNotFoundException(
                "Place Card-Studio.exe in the updated Card Studio checkout or set CARD_STUDIO_ROOT to that directory.");
            string adjacentNode = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "node.exe");
            string node = Runtime("CARD_STUDIO_NODE", File.Exists(adjacentNode) ? adjacentNode :
                Path.Combine(root, "runtime", "node.exe"), "node.exe");
            string python = Runtime("CARDFORGE_PYTHON", Path.Combine(root, ".venv", "Scripts", "python.exe"), "python.exe");
            string library = Environment.GetEnvironmentVariable("CARD_STUDIO_LIBRARY");
            if (String.IsNullOrWhiteSpace(library)) library = Path.Combine(root, "library");
            library = Path.GetFullPath(library);
            string lockKey;
            using (var sha = System.Security.Cryptography.SHA256.Create())
                lockKey = BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(
                    library.TrimEnd('\\', '/').ToUpperInvariant()))).Replace("-", "");
            using (var guard = new Mutex(false, "Local\\CardStudio-" + lockKey))
            {
                bool owns;
                try { owns = guard.WaitOne(0); }
                catch (AbandonedMutexException) { owns = true; }
                if (!owns) throw new InvalidOperationException("Card Studio is already running for this library. Open it from the notification area.");
                return Start(node, python, entry, root, library, smoke);
            }
        }
        catch (Exception error)
        {
            string message = error.Message;
            if (smoke)
            {
                string log = Environment.GetEnvironmentVariable("CARD_STUDIO_SMOKE_LOG");
                if (!String.IsNullOrWhiteSpace(log) && Path.IsPathRooted(log)) File.WriteAllText(log, message);
            }
            else MessageBox.Show(message, "Card Studio", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    private static int Start(string node, string python, string entry, string root, string library, bool smoke)
    {
        var info = new ProcessStartInfo(node, "\"" + entry + "\"") {
            UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true,
            RedirectStandardOutput = true, RedirectStandardError = true, WorkingDirectory = root
        };
        info.EnvironmentVariables["CARDFORGE_PYTHON"] = python;
        info.EnvironmentVariables["CARD_STUDIO_LIBRARY"] = library;
        string helper = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "PortraitUsb.exe");
        if (String.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("CARD_STUDIO_PORTRAIT_HELPER")) && File.Exists(helper))
            info.EnvironmentVariables["CARD_STUDIO_PORTRAIT_HELPER"] = helper;
        using (var process = new Process { StartInfo = info })
        using (var ready = new ManualResetEventSlim())
        {
            string address = null, problem = null;
            process.OutputDataReceived += (sender, result) => {
                const string prefix = "CARD_STUDIO_URL=";
                if (result.Data == null) ready.Set();
                else if (result.Data.StartsWith(prefix, StringComparison.Ordinal))
                {
                    address = result.Data.Substring(prefix.Length);
                    ready.Set();
                }
            };
            process.ErrorDataReceived += (sender, result) => {
                if (result.Data != null && result.Data.StartsWith("Card Studio startup failed", StringComparison.Ordinal))
                    problem = result.Data;
            };
            if (!process.Start()) throw new InvalidOperationException("Node.js could not be started.");
            process.BeginOutputReadLine();
            process.BeginErrorReadLine();
            try
            {
                Uri url;
                if (!ready.Wait(TimeSpan.FromSeconds(40)) || !Uri.TryCreate(address, UriKind.Absolute, out url)
                    || url.Scheme != "http" || url.Host != "127.0.0.1" || url.AbsolutePath != "/" || url.Port < 1)
                {
                    if (process.HasExited) process.WaitForExit();
                    throw new InvalidOperationException(problem ?? "Card Studio did not start. Verify Node.js 22.13+, Python and all requirements.");
                }
                if (!smoke) RunTray(address, process);
                else
                {
                    using (var client = new System.Net.WebClient())
                    {
                        client.Proxy = null;
                        string response = client.DownloadString(address + "/api/bootstrap");
                        if (!response.Contains("print_download_links")) throw new InvalidOperationException("The Card Studio server failed its startup check.");
                    }
                }
            }
            finally
            {
                if (!process.HasExited)
                {
                    try { process.StandardInput.WriteLine("stop"); process.StandardInput.Close(); }
                    catch (IOException) { }
                    if (!process.WaitForExit(15000)) process.Kill();
                }
                process.WaitForExit();
            }
            return process.ExitCode;
        }
    }

    private static void RunTray(string url, Process process)
    {
        using (var menu = new ContextMenuStrip())
        using (var tray = new NotifyIcon { Text = "Card Studio", Icon = SystemIcons.Application, ContextMenuStrip = menu })
        using (var watch = new System.Windows.Forms.Timer { Interval = 1000 })
        {
            Action open = () => Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            menu.Items.Add("Open Card Studio", null, (sender, args) => open());
            menu.Items.Add("Stop Card Studio", null, (sender, args) => Application.ExitThread());
            tray.DoubleClick += (sender, args) => open();
            watch.Tick += (sender, args) => { if (process.HasExited) Application.ExitThread(); };
            tray.Visible = true;
            watch.Start();
            open();
            Application.Run();
            tray.Visible = false;
        }
    }
}
