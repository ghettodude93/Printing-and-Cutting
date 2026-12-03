// Private Windows USB transports for the Card Studio Portrait 4 protocol engine.
using System;
using System.Collections.Concurrent;
using System.Collections.Generic;
using System.ComponentModel;
using System.Globalization;
using System.IO;
using System.Runtime.InteropServices;
using System.Security.Cryptography;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using Microsoft.Win32.SafeHandles;

internal static class PortraitUsb
{
    private static Guid UsbPrint = new Guid("28d78fad-5a12-11d1-ae5b-0000f803a8c2");
    private static Guid UsbDevice = new Guid("a5dcbf10-6530-11d2-901f-00c04fb951ed");
    private const int Pending = 997, Cancelled = 995, NoMoreItems = 259;
    private static readonly Regex Identity = new Regex(@"^\\\\\?\\usb#vid_0b4d&pid_113f(?:&mi_[0-9a-f]{2})?#",
        RegexOptions.IgnoreCase | RegexOptions.CultureInvariant);

    [StructLayout(LayoutKind.Sequential)]
    private struct InterfaceData { public int Size; public Guid Class; public int Flags; public IntPtr Reserved; }
    [StructLayout(LayoutKind.Sequential)]
    private struct Overlapped { public IntPtr Internal, InternalHigh; public int Offset, OffsetHigh; public IntPtr Event; }

    [DllImport("setupapi.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern IntPtr SetupDiGetClassDevs(ref Guid cls, IntPtr enumerator, IntPtr window, int flags);
    [DllImport("setupapi.dll", SetLastError=true)]
    private static extern bool SetupDiEnumDeviceInterfaces(IntPtr list, IntPtr device, ref Guid cls, int index, ref InterfaceData data);
    [DllImport("setupapi.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern bool SetupDiGetDeviceInterfaceDetail(IntPtr list, ref InterfaceData data, IntPtr detail, int size, out int required, IntPtr dev);
    [DllImport("setupapi.dll", SetLastError=true)]
    private static extern bool SetupDiDestroyDeviceInfoList(IntPtr list);
    [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    private static extern SafeFileHandle CreateFile(string name, uint access, uint share, IntPtr security, uint disposition, uint flags, IntPtr template);
    [DllImport("kernel32.dll", SetLastError=true)]
    private static extern bool ReadFile(SafeFileHandle file, IntPtr buffer, int count, IntPtr unused, IntPtr overlapped);
    [DllImport("kernel32.dll", SetLastError=true)]
    private static extern bool WriteFile(SafeFileHandle file, IntPtr buffer, int count, IntPtr unused, IntPtr overlapped);
    [DllImport("kernel32.dll", SetLastError=true)]
    private static extern bool GetOverlappedResult(SafeFileHandle file, IntPtr overlapped, out int bytes, bool wait);
    [DllImport("kernel32.dll", SetLastError=true)]
    private static extern bool CancelIoEx(SafeFileHandle file, IntPtr overlapped);

    private static Dictionary<string,string> Devices(Guid interfaceClass)
    {
        var found = new Dictionary<string,string>();
        var list = SetupDiGetClassDevs(ref interfaceClass, IntPtr.Zero, IntPtr.Zero, 0x12);
        if (list == new IntPtr(-1)) throw new Win32Exception(Marshal.GetLastWin32Error());
        try
        {
            for (int index=0; ; index++)
            {
                var data = new InterfaceData {Size=Marshal.SizeOf(typeof(InterfaceData))};
                if (!SetupDiEnumDeviceInterfaces(list, IntPtr.Zero, ref interfaceClass, index, ref data))
                {
                    int error = Marshal.GetLastWin32Error();
                    if (error == NoMoreItems) break;
                    throw new Win32Exception(error);
                }
                int required;
                SetupDiGetDeviceInterfaceDetail(list, ref data, IntPtr.Zero, 0, out required, IntPtr.Zero);
                if (required < 8 || required > 65536) continue;
                var detail = Marshal.AllocHGlobal(required);
                try
                {
                    Marshal.WriteInt32(detail, 8); // x64 SP_DEVICE_INTERFACE_DETAIL_DATA_W
                    if (!SetupDiGetDeviceInterfaceDetail(list, ref data, detail, required, out required, IntPtr.Zero))
                        throw new Win32Exception(Marshal.GetLastWin32Error());
                    string name = Marshal.PtrToStringUni(IntPtr.Add(detail, 4));
                    if (name == null || !Identity.IsMatch(name)) continue;
                    using (var sha = SHA256.Create())
                    {
                        string id = BitConverter.ToString(sha.ComputeHash(Encoding.UTF8.GetBytes(name.ToLowerInvariant())))
                            .Replace("-", "").ToLowerInvariant().Substring(0,32);
                        found[id] = name;
                    }
                }
                finally { Marshal.FreeHGlobal(detail); }
            }
        }
        finally { SetupDiDestroyDeviceInfoList(list); }
        return found;
    }

    private sealed class Session : IDisposable
    {
        private readonly SafeFileHandle input, output;
        private readonly BlockingCollection<byte[]> incoming = new BlockingCollection<byte[]>(128);
        private readonly ManualResetEvent readPosted = new ManualResetEvent(false);
        private readonly Thread reader;
        private volatile bool stopping;
        private volatile Exception readFailure;

        public Session(string name, bool pipes)
        {
            input = Open(pipes ? name+"\\PIPE01" : name, pipes ? 0x80000000u : 0xc0000000u);
            try { output = pipes ? Open(name+"\\PIPE00",0x40000000u) : input; }
            catch { input.Dispose(); throw; }
            reader = new Thread(ReadLoop) {IsBackground=true};
            reader.Start();
        }

        private static SafeFileHandle Open(string name, uint access)
        {
            var handle = CreateFile(name,access,0,IntPtr.Zero,3,0x40000000u,IntPtr.Zero);
            if (handle.IsInvalid)
            {
                var error = Marshal.GetLastWin32Error();
                handle.Dispose();
                throw new IOException(error == 5 || error == 32
                    ? "Close Silhouette Studio and check exclusive Portrait 4 USB access (Win32 " + error + ")."
                    : "Unable to open the Portrait 4 USB interface (Win32 " + error + ").");
            }
            return handle;
        }

        // Every pending request owns its buffer and OVERLAPPED until the kernel
        // confirms completion, including after a cancellation request.
        private byte[] Transfer(byte[] payload)
        {
            bool read = payload == null;
            var device = read ? input : output;
            int length = read ? 64 : payload.Length;
            using (var done = new ManualResetEvent(false))
            {
                IntPtr data = Marshal.AllocHGlobal(length);
                IntPtr operation = Marshal.AllocHGlobal(Marshal.SizeOf(typeof(Overlapped)));
                try
                {
                    Marshal.StructureToPtr(new Overlapped {Event=done.SafeWaitHandle.DangerousGetHandle()}, operation, false);
                    if (!read) Marshal.Copy(payload, 0, data, length);
                    bool immediate = read ? ReadFile(device,data,length,IntPtr.Zero,operation) : WriteFile(device,data,length,IntPtr.Zero,operation);
                    int error = immediate ? 0 : Marshal.GetLastWin32Error();
                    if (read) readPosted.Set();
                    if (!immediate && error != Pending) throw new Win32Exception(error);
                    if (!immediate && !done.WaitOne(read ? Timeout.Infinite : 3500))
                    {
                        CancelIoEx(device, operation);
                        if (!done.WaitOne(1500)) Environment.Exit(3);
                        throw new IOException("USB write timed out. Some commands may have reached the cutter.");
                    }
                    int transferred;
                    if (!GetOverlappedResult(device,operation,out transferred,false)) throw new Win32Exception(Marshal.GetLastWin32Error());
                    if (transferred<=0 || transferred>length || (!read && transferred!=length))
                        throw new IOException("USB transfer was interrupted or incomplete.");
                    if (!read) return null;
                    var bytes = new byte[transferred];
                    Marshal.Copy(data,bytes,0,transferred);
                    return bytes;
                }
                finally { Marshal.FreeHGlobal(operation); Marshal.FreeHGlobal(data); }
            }
        }

        private void ReadLoop()
        {
            try
            {
                while (!stopping)
                    if (!incoming.TryAdd(Transfer(null))) throw new IOException("USB response queue overflow.");
            }
            catch (Win32Exception error) { if (!stopping || error.NativeErrorCode != Cancelled) readFailure=error; }
            catch (Exception error) { readFailure=error; }
            finally { readPosted.Set(); incoming.CompleteAdding(); }
        }

        public void Write(byte[] bytes)
        {
            if (!readPosted.WaitOne(1000) || readFailure != null)
                throw new IOException("The USB input reader did not start or disconnected.",readFailure);
            Transfer(bytes);
        }

        public byte[] Read(int timeout)
        {
            byte[] bytes;
            if (incoming.TryTake(out bytes,timeout)) return bytes;
            if (readFailure != null) throw new IOException("Portrait 4 USB read failed: "+readFailure.Message,readFailure);
            return null;
        }

        public void Dispose()
        {
            stopping=true;
            // A read can enter the kernel after a cancellation from another
            // thread. Retry cancellation until the reader exits or the OS reaps the helper.
            for (int i=0; i<20 && reader.IsAlive; i++)
            {
                CancelIoEx(input,IntPtr.Zero);
                reader.Join(100);
            }
            if (reader.IsAlive) Environment.Exit(4);
            if (input != output) output.Dispose();
            input.Dispose();
            readPosted.Dispose();
            incoming.Dispose();
        }
    }

    private static void Reply(string line) { Console.WriteLine(line); Console.Out.Flush(); }
    private static bool AllowedPipeProbe(byte[] bytes)
    {
        return (bytes.Length==2 && bytes[0]==27 && bytes[1]==5) ||
            (bytes.Length==3 && bytes[0]==70 && bytes[1]==71 && bytes[2]==3);
    }
    private static bool Allowed(byte[] bytes)
    {
        if (bytes.Length==2 && bytes[0]==27 && (bytes[1]==4 || bytes[1]==5 || bytes[1]==21)) return true;
        if (bytes.Length==0 || bytes.Length>1024 || bytes[bytes.Length-1]!=3) return false;
        foreach (var value in bytes) if (value!=3 && (value<32 || value>126)) return false;
        var commands = Encoding.ASCII.GetString(bytes,0,bytes.Length-1).Split((char)3);
        if (commands.Length==1 && Regex.IsMatch(commands[0],@"\ATF(?:[1-9]|10),1\z")) return true;
        foreach (string command in commands)
        {
            if (Regex.IsMatch(command,@"\A(?:FG|TG11|FN0|TB50,0|\\0,0|Z6096,4318|FX(?:[1-9]|1[0-9]|20),1|TJ[03]|!(?:[1-9]|10),1|FC(?:0|18),1,1|FE0,1|FF1,[01],1|TB99|TB52,2|TB51,(?:200|400)|TB53,10|TB55,1|TB123,(?:(?:4952,3682|5304,3564),118,-482|(?:5188,3918|5540,3800),0,-600))\z"))
                continue;
            if (!Regex.IsMatch(command,@"\A[MD][0-9]{1,4},[0-9]{1,4}\z")) return false;
            var point = command.Substring(1).Split(',');
            if (Int32.Parse(point[0],CultureInfo.InvariantCulture)>5540 ||
                Int32.Parse(point[1],CultureInfo.InvariantCulture)>3918) return false;
        }
        return true;
    }

    private static int Main(string[] args)
    {
        try
        {
            if (args.Length==1 && args[0]=="self-test")
            {
                if (!Identity.IsMatch(@"\\?\usb#vid_0b4d&pid_113f#example") ||
                    Identity.IsMatch(@"\\?\usb#vid_0b4d&pid_113fa#example") ||
                    !Allowed(Encoding.ASCII.GetBytes("FG\x03")) || Allowed(Encoding.ASCII.GetBytes("FY1\x03")) ||
                    !Allowed(new byte[]{27,21}) || !Allowed(Encoding.ASCII.GetBytes("TF5,1\x03")) ||
                    Allowed(Encoding.ASCII.GetBytes("TF11,1\x03")) || Allowed(Encoding.ASCII.GetBytes("TF5,2\x03")) ||
                    Allowed(Encoding.ASCII.GetBytes("TF5,1\x03M1,1\x03")) ||
                    !Allowed(Encoding.ASCII.GetBytes("TB123,4952,3682,118,-482\x03")) ||
                    !Allowed(Encoding.ASCII.GetBytes("TB123,5188,3918,0,-600\x03")) ||
                    !AllowedPipeProbe(new byte[]{27,5}) || !AllowedPipeProbe(Encoding.ASCII.GetBytes("FG\x03")) ||
                    AllowedPipeProbe(Encoding.ASCII.GetBytes("TG0\x03")) || AllowedPipeProbe(new byte[]{27,4}) ||
                    AllowedPipeProbe(Encoding.ASCII.GetBytes("FG\x03M0,0\x03")) ||
                    Allowed(Encoding.ASCII.GetBytes("D5541,3918\x03")) || Allowed(Encoding.ASCII.GetBytes("FX21,1\x03")))
                    throw new IOException("USB helper fixture failed.");
                Reply("OK"); return 0;
            }
            bool pipes = (args.Length==1 && args[0]=="list-popout") || (args.Length==2 && args[0]=="probe-popout");
            var devices = Devices(pipes ? UsbDevice : UsbPrint);
            if (args.Length==1 && (args[0]=="list" || pipes))
            {
                var ids = new List<string>(devices.Keys);
                ids.Sort(StringComparer.Ordinal);
                Reply("OK " + String.Join(" ",ids)); return 0;
            }
            string name;
            if (args.Length!=2 || (args[0]!="session" && !pipes) || !devices.TryGetValue(args[1],out name))
                throw new IOException("The selected Portrait 4 USB interface is disconnected.");
            using (var link = new Session(name,pipes))
            {
                Reply("OK");
                string line;
                while ((line=Console.ReadLine())!=null)
                {
                    if (line=="Q") return 0;
                    if (line.Length>1400) throw new IOException("USB helper request too large.");
                    if (line.StartsWith("W ",StringComparison.Ordinal))
                    {
                        byte[] bytes=Convert.FromBase64String(line.Substring(2));
                        if (!(pipes ? AllowedPipeProbe(bytes) : Allowed(bytes))) throw new IOException("Unexpected Portrait 4 command.");
                        link.Write(bytes);
                        Reply("OK"); continue;
                    }
                    int ms;
                    if (!line.StartsWith("R ",StringComparison.Ordinal) || !Int32.TryParse(line.Substring(2),
                        NumberStyles.None,CultureInfo.InvariantCulture,out ms) || ms<1 || ms>1000)
                        throw new IOException("Unexpected USB helper request.");
                    var packet=link.Read(ms);
                    Reply(packet==null ? "WAIT" : "DATA "+Convert.ToBase64String(packet));
                }
            }
            return 0;
        }
        catch (Exception error)
        {
            Reply("ERR "+Convert.ToBase64String(Encoding.UTF8.GetBytes(error.Message)));
            return 1;
        }
    }
}
