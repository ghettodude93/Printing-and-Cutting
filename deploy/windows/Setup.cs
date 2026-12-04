using System;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.IO.Compression;
using System.Net;
using System.Reflection;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Windows.Forms;

internal static class Setup
{
    private static bool smoke;
    private static string installRoot;

    [STAThread]
    private static int Main(string[] args)
    {
        smoke=Array.IndexOf(args,"--smoke-install")>=0;
        try
        {
            AppContext.SetSwitch("Switch.System.IO.UseLegacyPathHandling",false);
            AppContext.SetSwitch("Switch.System.IO.BlockLongPaths",false);
            if(!Environment.Is64BitOperatingSystem)throw new InvalidOperationException("Card Studio requires Windows x64.");
            ServicePointManager.SecurityProtocol=SecurityProtocolType.Tls12;
            installRoot=smoke?TestPath("CARD_STUDIO_SETUP_TEST_ROOT"):
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"CardStudio");
            string legacy=smoke?Environment.GetEnvironmentVariable("CARD_STUDIO_SETUP_TEST_LEGACY"):
                Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.UserProfile),"CardStudio-Phase2","CardStudio-App");
            string previous=PreviousApp();
            if(previous==null&&Directory.Exists(legacy)&&File.Exists(Path.Combine(legacy,"studio","windows-start.mjs")))
                previous=legacy;
            string previousLibrary=previous==null?null:LibraryOf(previous);
            string selectedLibrary=null;
            if(!smoke&&previousLibrary==null&&Directory.Exists(Path.GetDirectoryName(legacy))&&
                MessageBox.Show("Do you have a Card Studio library in another folder? Choose Yes to locate it or No to start a new library.",
                    "Card Studio Setup",MessageBoxButtons.YesNo,MessageBoxIcon.Question)==DialogResult.Yes)
            {
                using(var folder=new FolderBrowserDialog{Description="Select your Card Studio application or library folder.",ShowNewFolderButton=false})
                {
                    if(folder.ShowDialog()!=DialogResult.OK)return 0;
                    if(File.Exists(Path.Combine(folder.SelectedPath,"studio","windows-start.mjs")))
                    {
                        previous=folder.SelectedPath;
                        previousLibrary=LibraryOf(previous);
                    }
                    else previousLibrary=selectedLibrary=folder.SelectedPath;
                    if(!File.Exists(Path.Combine(previousLibrary,"studio.sqlite")))
                        throw new IOException("This folder does not contain a Card Studio library.");
                }
            }
            bool upgrade=false;
            if(previousLibrary!=null&&Directory.Exists(previousLibrary))
            {
                DialogResult choice=smoke?DialogResult.Yes:MessageBox.Show(
                    "Use your existing Card Studio library?\n\nYes  •  Back up and reuse the existing library\nNo  •  Start with a separate empty library\nCancel  •  Exit setup",
                    "Card Studio Setup",MessageBoxButtons.YesNoCancel,MessageBoxIcon.Question);
                if(choice==DialogResult.Cancel)return 0;
                upgrade=choice==DialogResult.Yes;
            }
            string app=null;
            if(smoke)
            {
                app=Install(previous,selectedLibrary,upgrade,Console.WriteLine);
                return Launch(app,true);
            }
            using(var window=new Form{Text="Card Studio Setup",ClientSize=new Size(470,130),
                FormBorderStyle=FormBorderStyle.FixedDialog,StartPosition=FormStartPosition.CenterScreen,
                MaximizeBox=false,MinimizeBox=false,ControlBox=false})
            using(var note=new Label {Left=22,Top=22,Width=420,Height=38,Text="Preparing Card Studio…"})
            using(var progress=new ProgressBar {Left=22,Top=76,Width=420,Height=14,Style=ProgressBarStyle.Marquee})
            {
                Exception failure=null;
                window.Controls.Add(note);window.Controls.Add(progress);
                window.Shown+=async(sender,eventArgs)=>{
                    try{
                        app=await Task.Run(()=>Install(previous,selectedLibrary,upgrade,message=>window.BeginInvoke((Action)(()=>note.Text=message))));
                    }catch(Exception error){failure=error;}
                    window.Close();
                };
                Application.Run(window);
                if(failure!=null)throw failure;
            }
            return Launch(app,false);
        }
        catch(Exception error)
        {
            if(smoke)
            {
                string log=Environment.GetEnvironmentVariable("CARD_STUDIO_SETUP_LOG");
                if(!String.IsNullOrWhiteSpace(log))File.WriteAllText(log,error.ToString());
            }
            else MessageBox.Show(error.Message,"Card Studio Setup",MessageBoxButtons.OK,MessageBoxIcon.Error);
            return 1;
        }
    }

    private static string TestPath(string name)
    {
        string path=Environment.GetEnvironmentVariable(name);
        if(String.IsNullOrWhiteSpace(path)||!Path.IsPathRooted(path))throw new InvalidOperationException(name+" must name a disposable absolute path.");
        return Path.GetFullPath(path);
    }

    private static string PreviousApp()
    {
        string pointer=Path.Combine(installRoot,"current.txt");
        if(!File.Exists(pointer))return null;
        string app=File.ReadAllText(pointer).Trim();
        string versions=Path.Combine(installRoot,"versions")+Path.DirectorySeparatorChar;
        return Path.GetFullPath(app).StartsWith(versions,StringComparison.OrdinalIgnoreCase)&&
            File.Exists(Path.Combine(app,"Card-Studio.exe"))?app:null;
    }

    private static string LibraryOf(string app)
    {
        var pointer=Path.Combine(app,"Card-Studio.library.txt");
        if(File.Exists(pointer))
        {
            string value=File.ReadAllText(pointer).Trim();
            if(Path.IsPathRooted(value))return Path.GetFullPath(value);
        }
        return Path.Combine(app,"library");
    }

    private static string Install(string previous,string selectedLibrary,bool upgrade,Action<string> report)
    {
        Directory.CreateDirectory(installRoot);
        using(var installLock=new FileStream(Path.Combine(installRoot,"setup.lock"),FileMode.OpenOrCreate,FileAccess.Write,FileShare.None))
        {
            string versions=Path.Combine(installRoot,"versions");
            Directory.CreateDirectory(versions);
            string app=Path.Combine(versions,BuildInfo.Revision.Substring(0,12)+(upgrade?"-upgrade":"-clean"));
            if(Directory.Exists(app))
            {
                // Repeated installation of the same revision keeps its existing binding.
                if(upgrade&&!String.Equals(LibraryOf(app),selectedLibrary??LibraryOf(previous),StringComparison.OrdinalIgnoreCase))
                    throw new InvalidOperationException("This version is already installed for a different library.");
                SetCurrent(app,previous);
                return app;
            }
            string temporary=Path.Combine(installRoot,".setup-"+Guid.NewGuid().ToString("N").Substring(0,12));
            Directory.CreateDirectory(temporary);
            try
            {
                string source=Path.Combine(temporary,"source.zip");
                string staged=Path.Combine(temporary,"app");
                report("Downloading Card Studio from the authorized GitHub fork…");
                using(var download=new WebClient())
                {
                    download.Headers["User-Agent"]="CardStudio-Setup";
                    download.DownloadFile(BuildInfo.SourceUrl,source);
                }
                using(var input=File.OpenRead(source))
                using(var sha=SHA256.Create())
                    if(!String.Equals(BitConverter.ToString(sha.ComputeHash(input)).Replace("-",""),BuildInfo.SourceHash,StringComparison.OrdinalIgnoreCase))
                        throw new IOException("The downloaded Card Studio files did not match the published checksum. Setup stopped before changing your installation.");
                report("Installing Card Studio and its private runtimes…");
                Directory.CreateDirectory(staged);
                using(var input=File.OpenRead(source))Extract(input,staged,BuildInfo.SourcePrefix);
                using(var input=Assembly.GetExecutingAssembly().GetManifestResourceStream("CardStudio.Runtime.zip"))
                    Extract(input,staged,"");
                string library=upgrade?(selectedLibrary??LibraryOf(previous)):Path.Combine(app,"library");
                if(upgrade)
                {
                    report("Backing up your existing library…");
                    Backup(library);
                    if(previous!=null)
                    {
                        string legacyPointer=Path.Combine(previous,"Card-Studio.legacy.txt");
                        string legacy=File.Exists(legacyPointer)?File.ReadAllText(legacyPointer).Trim():previous;
                        File.WriteAllText(Path.Combine(staged,"Card-Studio.legacy.txt"),legacy);
                    }
                }
                File.WriteAllText(Path.Combine(staged,"Card-Studio.library.txt"),library);
                Directory.Move(staged,app);
                SetCurrent(app,previous);
                return app;
            }
            finally
            {
                // The temporary directory name is generated locally under the installation root.
                if(Directory.Exists(temporary)&&Path.GetFullPath(temporary).StartsWith(
                    Path.GetFullPath(installRoot).TrimEnd('\\','/')+Path.DirectorySeparatorChar,StringComparison.OrdinalIgnoreCase)&&
                    (File.GetAttributes(temporary)&FileAttributes.ReparsePoint)==0)
                    Directory.Delete(FileSystemPath(temporary),true);
            }
        }
    }

    private static void Extract(Stream input,string target,string prefix)
    {
        string boundary=Path.GetFullPath(target)+Path.DirectorySeparatorChar;
        using(var archive=new ZipArchive(input,ZipArchiveMode.Read))
        {
            foreach(var entry in archive.Entries)
            {
                if(!entry.FullName.StartsWith(prefix,StringComparison.Ordinal))throw new IOException("Unexpected archive layout.");
                string relative=entry.FullName.Substring(prefix.Length);
                if(relative.Length==0||entry.Name.Length==0)continue;
                string destination=Path.GetFullPath(Path.Combine(target,relative.Replace('/',Path.DirectorySeparatorChar)));
                if(!destination.StartsWith(boundary,StringComparison.OrdinalIgnoreCase)||relative.Contains(":"))
                    throw new IOException("An archive entry resolved outside the installation.");
                Directory.CreateDirectory(FileSystemPath(Path.GetDirectoryName(destination)));
                entry.ExtractToFile(FileSystemPath(destination),false);
            }
        }
    }

    private static string FileSystemPath(string path)
    {
        if(path.StartsWith(@"\\?\",StringComparison.Ordinal))return path;
        return path.StartsWith(@"\\",StringComparison.Ordinal)?@"\\?\UNC\"+path.Substring(2):@"\\?\"+path;
    }

    private static void Backup(string library)
    {
        string root=library.TrimEnd('\\','/');
        string database=Path.Combine(root,"studio.sqlite");
        string backup=Path.Combine(installRoot,"backups",DateTime.Now.ToString("yyyyMMdd-HHmmss")+"-"+Guid.NewGuid().ToString("N").Substring(0,8));
        string key;
        using(var sha=SHA256.Create())key=BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(root.ToUpperInvariant()))).Replace("-","");
        using(var guard=new Mutex(false,"Local\\CardStudio-"+key))
        {
            bool owns;
            try{owns=guard.WaitOne(0);}catch(AbandonedMutexException){owns=true;}
            if(!owns)throw new IOException("Close the existing Card Studio using its notification-area icon, then run Setup again.");
            FileStream db=null;
            try
            {
                try{if(File.Exists(FileSystemPath(database)))db=File.Open(FileSystemPath(database),FileMode.Open,FileAccess.Read,FileShare.None);}
                catch(IOException){throw new IOException("The existing library is in use. Stop the existing Card Studio using its notification-area icon, then run Setup again.");}
                CopyTree(root,backup,database,db);
                File.WriteAllText(Path.Combine(backup,"Card-Studio.backup-source.txt"),root);
            }
            finally{if(db!=null)db.Dispose();}
        }
    }

    private static void CopyTree(string source,string target,string database,Stream openDatabase)
    {
        if((File.GetAttributes(FileSystemPath(source))&FileAttributes.ReparsePoint)!=0)throw new IOException("A library folder is linked elsewhere. Back it up before upgrading.");
        Directory.CreateDirectory(FileSystemPath(target));
        foreach(string file in Directory.GetFiles(FileSystemPath(source)))
        {
            if((File.GetAttributes(file)&FileAttributes.ReparsePoint)!=0)throw new IOException("A library file is linked elsewhere. Back it up before upgrading.");
            string destination=FileSystemPath(Path.Combine(target,Path.GetFileName(file)));
            if(openDatabase!=null&&String.Equals(file,FileSystemPath(database),StringComparison.OrdinalIgnoreCase))
            {
                using(var output=File.Create(destination))openDatabase.CopyTo(output);
            }
            else File.Copy(file,destination);
        }
        foreach(string directory in Directory.GetDirectories(FileSystemPath(source)))
            CopyTree(directory,Path.Combine(target,Path.GetFileName(directory)),database,openDatabase);
    }

    private static void SetCurrent(string app,string previous)
    {
        string programs=smoke?Path.Combine(installRoot,"test-shortcuts"):
            Environment.GetFolderPath(Environment.SpecialFolder.Programs);
        string shortcuts=Path.Combine(programs,"Card Studio");
        Directory.CreateDirectory(shortcuts);
        Shortcut(Path.Combine(shortcuts,"Card Studio.lnk"),Path.Combine(app,"Card-Studio.exe"));
        if(previous!=null&&!String.Equals(app,previous,StringComparison.OrdinalIgnoreCase))
        {
            string old=Path.Combine(previous,"Card-Studio.exe");
            if(!File.Exists(old))old=Path.Combine(previous,"output","windows","Card-Studio.exe");
            if(File.Exists(old))Shortcut(Path.Combine(shortcuts,"Previous Card Studio.lnk"),old);
        }
        string pointer=Path.Combine(installRoot,"current.txt"),next=pointer+".next";
        File.WriteAllText(next,app);
        if(File.Exists(pointer))File.Replace(next,pointer,null);else File.Move(next,pointer);
    }

    private static void Shortcut(string name,string target)
    {
        var type=Type.GetTypeFromProgID("WScript.Shell");
        object shell=Activator.CreateInstance(type);
        object shortcut=type.InvokeMember("CreateShortcut",BindingFlags.InvokeMethod,null,shell,new object[]{name});
        var dispatch=shortcut.GetType();
        dispatch.InvokeMember("TargetPath",BindingFlags.SetProperty,null,shortcut,new object[]{target});
        dispatch.InvokeMember("WorkingDirectory",BindingFlags.SetProperty,null,shortcut,new object[]{Path.GetDirectoryName(target)});
        dispatch.InvokeMember("Save",BindingFlags.InvokeMethod,null,shortcut,null);
    }

    private static int Launch(string app,bool test)
    {
        var info=new ProcessStartInfo(Path.Combine(app,"Card-Studio.exe"),test?"--smoke-test":"")
            {UseShellExecute=false,CreateNoWindow=true,WorkingDirectory=app};
        foreach(string variable in new[]{"CARD_STUDIO_ROOT","CARD_STUDIO_NODE","CARDFORGE_PYTHON","CARD_STUDIO_LIBRARY",
            "CARD_STUDIO_PORTRAIT_HELPER","CARD_STUDIO_LEGACY_ROOT","PYTHONHOME","PYTHONPATH"})
            info.EnvironmentVariables.Remove(variable);
        if(test)
        {
            info.EnvironmentVariables["PATH"]=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),"System32");
            info.EnvironmentVariables["PORT"]="0";
            info.EnvironmentVariables["CARD_STUDIO_SMOKE_LOG"]=Environment.GetEnvironmentVariable("CARD_STUDIO_SETUP_LOG")??Path.Combine(installRoot,"smoke.log");
        }
        using(var process=Process.Start(info))
        {
            if(!test)return 0;
            if(!process.WaitForExit(70000))throw new IOException("Installed Card Studio did not finish its startup test.");
            return process.ExitCode;
        }
    }
}
