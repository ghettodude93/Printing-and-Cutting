using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Pipes;
using System.Security.AccessControl;
using System.Security.Principal;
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
            string embedded = Path.Combine(root, "runtime", "python", "python.exe");
            string python = Runtime("CARDFORGE_PYTHON", File.Exists(embedded)?embedded:Path.Combine(root, ".venv", "Scripts", "python.exe"), "python.exe");
            string library = Environment.GetEnvironmentVariable("CARD_STUDIO_LIBRARY");
            string libraryFile = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "Card-Studio.library.txt");
            if (String.IsNullOrWhiteSpace(library) && File.Exists(libraryFile)) library = File.ReadAllText(libraryFile).Trim();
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
                string pipe = "CardStudio-" + lockKey;
                if (!owns)
                {
                    Activate(pipe, smoke);
                    return 0;
                }
                if (Array.IndexOf(args,"--activation-test")>=0) throw new InvalidOperationException("No existing instance was available.");
                return Start(node, python, entry, root, library, pipe, smoke, Array.IndexOf(args,"--activation-host-test")>=0);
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

    private static void Activate(string pipe, bool test)
    {
        using (var client = new NamedPipeClientStream(".", pipe, PipeDirection.InOut, PipeOptions.Asynchronous))
        {
            try { client.Connect(30000); }
            catch (TimeoutException) { throw new InvalidOperationException("Card Studio is already running. Open it from the notification area while its interface finishes starting."); }
            client.WriteByte(test? (byte)2 : (byte)1);
            var ack=new byte[1];
            var read=client.ReadAsync(ack,0,1);
            if(!read.Wait(5000)||read.Result!=1||ack[0]!=1)throw new InvalidOperationException("Card Studio did not acknowledge the reopen request.");
        }
    }

    private static NamedPipeServerStream ActivationPipe(string name)
    {
        var security = new PipeSecurity();
        security.SetAccessRuleProtection(true,false);
        security.AddAccessRule(new PipeAccessRule(WindowsIdentity.GetCurrent().User,PipeAccessRights.FullControl,AccessControlType.Allow));
        return new NamedPipeServerStream(name,PipeDirection.InOut,1,PipeTransmissionMode.Byte,
            PipeOptions.Asynchronous,16,16,security);
    }

    private static int Start(string node, string python, string entry, string root, string library, string pipe, bool smoke, bool activationTest)
    {
        var info = new ProcessStartInfo(node, "\"" + entry + "\"") {
            UseShellExecute = false, CreateNoWindow = true, RedirectStandardInput = true,
            RedirectStandardOutput = true, RedirectStandardError = true, WorkingDirectory = root
        };
        info.EnvironmentVariables["CARDFORGE_PYTHON"] = python;
        info.EnvironmentVariables["CARD_STUDIO_LIBRARY"] = library;
        string legacy=Path.Combine(AppDomain.CurrentDomain.BaseDirectory,"Card-Studio.legacy.txt");
        if(File.Exists(legacy))
        {
            string previous=File.ReadAllText(legacy).Trim();
            info.EnvironmentVariables["CARD_STUDIO_LEGACY_ROOT"]=previous;
            string pack=Path.Combine(previous,"vendor","Full-Magic-Pack");
            if(Directory.Exists(pack)&&String.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("CARDSTUDIO_MSE_PACK")))
                info.EnvironmentVariables["CARDSTUDIO_MSE_PACK"]=pack;
        }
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
                if (activationTest)
                {
                    using(var endpoint=ActivationPipe(pipe))
                    {
                        var connected=endpoint.WaitForConnectionAsync();
                        if(!connected.Wait(20000)||endpoint.ReadByte()!=2)throw new InvalidOperationException("Instance activation test timed out.");
                        endpoint.WriteByte(1);
                    }
                }
                else if (!smoke) RunTray(address, process, pipe);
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

    private static void RunTray(string url, Process process, string pipe)
    {
        using (var menu = new ContextMenuStrip())
        using (var tray = new NotifyIcon { Text = "Card Studio", Icon = SystemIcons.Application, ContextMenuStrip = menu })
        using (var watch = new System.Windows.Forms.Timer { Interval = 1000 })
        using (var activation = new Control())
        using (var cancellation = new CancellationTokenSource())
        {
            Action open = () => Process.Start(new ProcessStartInfo(url) { UseShellExecute = true });
            menu.Items.Add("Open Card Studio", null, (sender, args) => open());
            menu.Items.Add("Stop Card Studio", null, (sender, args) => Application.ExitThread());
            tray.DoubleClick += (sender, args) => open();
            watch.Tick += (sender, args) => { if (process.HasExited) Application.ExitThread(); };
            tray.Visible = true;
            watch.Start();
            IntPtr handle=activation.Handle;
            Thread listener=new Thread(()=>{
                while(!cancellation.IsCancellationRequested)
                {
                    try{
                        using(var endpoint=ActivationPipe(pipe)){
                            endpoint.WaitForConnectionAsync(cancellation.Token).GetAwaiter().GetResult();
                            var buffer=new byte[1];
                            var read=endpoint.ReadAsync(buffer,0,1,cancellation.Token);
                            if(!read.Wait(2500)||read.Result!=1)continue;
                            if(buffer[0]==1)activation.BeginInvoke(open);
                            if(buffer[0]==1||buffer[0]==2)endpoint.WriteByte(1);
                        }
                    }catch(OperationCanceledException){return;}
                    catch(AggregateException){if(cancellation.IsCancellationRequested)return;}
                    catch(IOException){if(cancellation.IsCancellationRequested)return;Thread.Sleep(100);}
                    catch(InvalidOperationException){if(cancellation.IsCancellationRequested)return;}
                }
            });
            listener.IsBackground=true;
            listener.Start();
            open();
            Application.Run();
            cancellation.Cancel();
            listener.Join(3000);
            tray.Visible = false;
        }
    }
}
