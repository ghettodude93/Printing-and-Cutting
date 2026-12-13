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
    private enum PopOutOrder { Forward, Reverse, TopRowSpeed2, ReverseDepth4, ReverseDepth4Force21, ReverseDepth4Force23, ReverseDepth4Force25, ReverseDepth4Force28, ReverseDepth5Force15, ReverseDepth5Force12, ReverseDepth5Force10, ReverseDepth5Force12Bridge3, ReverseDepth5Force12LeftBridge4, ReverseDepth5Force12LeftTopBridge4, ReverseDepth5Force12FinalThreeBridge4, ReverseDepth5Force12FinalThreeBridge5, ReverseDepth5Force12FinalThreeBridge55, ReverseDepth5Force12FinalThreeBridge6, ReverseDepth5Force12FinalThreeBridge7, ReverseDepth5Force12CardTwoLeft8 }
    private sealed class PopOutBench
    {
        // The original specimen and the seven fixed wide-sheet prefixes are the only approved contours.
        private const string SpecimenHash="aeb23851855c6a1f33f136dda301c72ceec659f5993a0d3f39235422eeb31674";
        private static readonly int[] PacketLengths={122,119,126,128,7};
        private static readonly int[] WideLengths={501,1002,1503,2003,2503,3003,3503};
        private static readonly string[] ReverseWideHashes={
            "b335709cacd0e61df2516e3ddc6382c62151c6ed3f1a7bd006fb1121eb8b67a4",
            "c75b81738d816a4ef00c5911528b84e926d3b3ac8e389e0ee726350d35280fa8",
            "01a34329aed54e05722d7d2452e358f7d1b4e6983b8c4d2b1a04358c78cc201a",
            "5fb2330f1437f4c7d2753d925e8ea8f6a6d29204a19b55285d701bbdb034165c",
            "c4d719671c7db311f8e7f60fe3005d707659b9301b049869dc8ded7618a0db81",
            "9c559b47593fafc318dfe124ccd26e43daf0a50dc6d7f01c9e20ac427676f2c0",
            "fe1189139acc5f9059049d6f559a9cf0051ca4f177c94e6cbdc1baf418dbf96c"
        };
        private const int Bridge3Length=3486;
        private static readonly int[] FinalThreeBridge6Lengths={508,1016,1524,2022,2520,3018,3516};
        private static readonly string[] CardTwoLeft8Hashes={
            "6ed51c1253f0313ebef43718ec296532ac3030c944cead20b734d3b78845d74e",
            "7c6892b71c7afff87e120961b3b07144523b0824a51680e4e9276a671b0ccb6c",
            "fc69672c2a825cfba5cd84af10d3320c7203bc7c8150de8abe7ad611b68a2287",
            "3b1d1e91f22aa092440d2617bea52ac696a97fa5a193306a135e89958af34183",
            "ad5603a6d920a0e0e519c6a3b70d65edcc3eb7d12a2b40dcde6995afbbf92b26",
            "f9a183a25de0b5dec963355fc8e229a6a8c1dd84c31993a37b0dc98245613803",
            "943c65270968e467449c7672aaf1cfcdbfde4c2e777da48e1d620fff6dd3b09f"
        };
        private static readonly string[] FinalThreeBridge7Hashes={
            "6ed51c1253f0313ebef43718ec296532ac3030c944cead20b734d3b78845d74e",
            "d998f7ca576df74404107e6ee77c4077a5b46086e90bbad4f5ba73884cd5b0e8",
            "3df90348ead4f42410a7aa6fbb20306ec51ac9c389fe16a588b11972f4eb9d7f",
            "9c86d89f8dbc9d5765c7ba62cc51b127b08d299336155e41b23cb297b1006707",
            "dd7317b3135ac61a5f455b767b32521a935d7888bd04f9d3049683cfd1a94eae",
            "f0d1c4e9b9a1662337cc36d9f6e5704344750751c141f07ddef2aeb470904793",
            "c3dcfde0e36dd21b47c5a2dab93aeb1ae0afe23bbdfac4743c030fcf558c385d"
        };
        private static readonly string[] FinalThreeBridge6Hashes={
            "8d299b90ae40dcb01c9b80c7cf257dabcf614a453122fd2aa0e53000b955b986",
            "f142f692281d1925d3f6631302d377e69ba6bf1520d22aaa18e0bd9aac818407",
            "e634956dc3bf39fd13f0f6e832efee2800c1208ce23a998fb4e234b82df782fa",
            "91fb3b3c977049fb35e957badae3eabe4d4ac33e8f8bf10af028c9cb9fa92a17",
            "8408b0756e9917b30f369cc1981058191c7cac6be4aa9f9f1b337abfcd046155",
            "a7889b53ce19e6fe38a56420742accbc8681974215bda6aaccc6258fa1e26e99",
            "38cd68ae28384025a8ffba5966f73b5caf72b2dd558e84e3cdac619fac4f043e"
        };
        private static readonly string[] FinalThreeBridge55Hashes={
            "2f4f8395449709310f0c369d02efcdbf5881ad4032e6e291166784e0b8af55ec",
            "1258d7c8dc5b81fdefa64fd9187afee38212958206a58258d58dd64c79c7695c",
            "311ca8bbe52c90e2d6bef402782c574d70c591cb1acb342b8ed345e72ecb3f20",
            "d1bbef9976c1cce1b06c4dd66050525fda7dcea6785a7e1f5f9f4fe7cc979070",
            "fad6f635a9ad4893f5cd85c9e3eb9b35917afe4d6056c43e33249e40c8e315be",
            "a9385afa83920ecb5b7a131a979b76fb9f36e9c9e4842d1a774beb86dff94d1f",
            "92d8ee91367903141e88c69217d6baf55185a01ded5c60472b26be6ae5b77715"
        };
        private static readonly string[] FinalThreeBridge5Hashes={
            "ba3a35f6d04c4a9786fa73a00eca05dcc907e8dacfb6e61de032e2128cf9e299",
            "702cd7bc88094734c56fc402d48c33d13fd8ccac173e21d5a2f28d8558be3cd0",
            "8063e42e3db3eb16b962840852d15b885bce92dac68cf728ea2ba40289c2313d",
            "1368a95e259d592303822653b1f0f033daf1bb9d2fc1aecb2bdadfe5fe2b62bc",
            "b7d700d701c88a32dcab1f71f039bede692e3662fd3ce8b0a5819ebeb225ef4c",
            "94c4b75f9893a9fa1c52d94f7df136c07d3364a90bb2902defa938c3e96699c7",
            "10d7beb89c85314c4e2033ff4da3e9bed6a85f6f469f65d7900e261091a171fe"
        };
        private const string FinalThreeBridge4Hash="0e06c6e7e710c8397a12c028fcc48445c128ce90c27278a1b168e127239cb306";
        private static readonly string[] LeftTopBridge4Hashes={
            "9e823b6c4fc8d3a4ee21d1c3fa548b7032771ab21d07c8e4ee7f5b734738ceb1",
            "ecdbbe9ca1b06a1cdd5247974e9bda3aac010675af888cc4148b44f1a781dedf",
            "900eeff6aefc61b2b4b6ca868b6472beeb426eba494a250c8335bfca17042872",
            "ff8ecdec52076ff22c05df1757c6cdfd355ad9fdd35af360db81ef073ec81f3a",
            "b92a68c49e7cbb7be5c84619e54d9c3347d3d69340a4ae5f4220b2af20606f39",
            "2a823e3e0a83b39777a9cf39812bcb71c12e4c302fc07e444edae97490127162",
            "092ec98372fc10b916a7547cbfcff347e0dcc7e1b1fff24848fa31be878a6561"
        };
        private const string LeftBridge4Hash="e7857085f17e7fe3bf4dd60282eeae3517bf5b5ff78906d567a9110e6e4c4d49";
        private const string Bridge3Hash="97170c42163bb0e8ba916a4ab1b3a50d9fb3fffb403b3488007f6222f0157d29";
        private const string TopRowSpeed2Hash="99ff4b3318f13a247003955767198f003f2ff09524447e0e150b1507272271a2";
        private static readonly string[] WideHashes={
            "b335709cacd0e61df2516e3ddc6382c62151c6ed3f1a7bd006fb1121eb8b67a4",
            "6e9ab82023b7e2bf3c0c911b6aca73485fe0de40c0616541e59b7078fbdf810d",
            "8fca2012b36692abe9bba7909fdf89af5f0a18d45e8c1b56de1ce97ea62b3f0e",
            "d9b5256979238122b40c6fe965f5b86122201f3ca53e1973f00328705a08355e",
            "d7d732596f490a976502b2afc4dde02c87c85b000ee60d12eddb3bae893d841e",
            "0b0f8b4979bf13756ddde347923a2d0579a01fbadd8c96cb4ffdd29f59f6a933",
            "f1ee215b94cc3fe7fc20c9572ee9f5bc6e60c24925b9a8cb0b4a38b7b26adbd1"
        };
        private static readonly string[] Steps={
            "TG0|FN0|TB50,0|TR0,1", "TB99|TB52,2|TB51,400|TB53,10|TB55,1|APS|TB123,4770,3683,118,118", "TB99",
            "\\0,0|Z4771,3683|FX20,TJ0", "!3|FC0|FE0,0|FF1,0,0|FF1,1,0|FX20,TJ3", "!3|FC18|TF5,1", null,
            "TB0", "L0", "\\0,0|M0,0|TR0,0|FN0|TB50,0"
        };
        private readonly bool cutting,wide;
        private readonly PopOutOrder order;
        private readonly StringBuilder response=new StringBuilder();
        private byte[] contour;
        private int stage,packet,offset;
        private bool firmwareRequested,firmware,waiting,ready,sawMotion,postScanReady,toolPending,autoBlade;
        private string registration;

        private readonly bool speed4Trial;
        public PopOutBench(bool cutting,bool wide=false,PopOutOrder order=PopOutOrder.Forward,bool speed4Trial=false)
        {
            this.speed4Trial=speed4Trial;
            this.cutting=cutting; this.wide=wide; this.order=order;
        }

        private static bool ReverseDrawing(PopOutOrder value)
        {
            return value==PopOutOrder.Reverse || value==PopOutOrder.ReverseDepth4 || value==PopOutOrder.ReverseDepth4Force21 || value==PopOutOrder.ReverseDepth4Force23 || value==PopOutOrder.ReverseDepth4Force25 || value==PopOutOrder.ReverseDepth4Force28 || value==PopOutOrder.ReverseDepth5Force15 || value==PopOutOrder.ReverseDepth5Force12 || value==PopOutOrder.ReverseDepth5Force10;
        }

        private string Step(int index)
        {
            if (wide && index==1) return "TB99|TB52,2|TB51,200|TB53,10|TB55,1|APS|TB123,4888,3918,118,118";
            string force=order==PopOutOrder.ReverseDepth5Force10 ? "FX10" : (order==PopOutOrder.ReverseDepth5Force12 || order==PopOutOrder.ReverseDepth5Force12Bridge3 || order==PopOutOrder.ReverseDepth5Force12LeftBridge4 || order==PopOutOrder.ReverseDepth5Force12LeftTopBridge4 || order==PopOutOrder.ReverseDepth5Force12FinalThreeBridge4 || order==PopOutOrder.ReverseDepth5Force12FinalThreeBridge5 || order==PopOutOrder.ReverseDepth5Force12FinalThreeBridge55 || order==PopOutOrder.ReverseDepth5Force12FinalThreeBridge6 || order==PopOutOrder.ReverseDepth5Force12FinalThreeBridge7 || order==PopOutOrder.ReverseDepth5Force12CardTwoLeft8) ? "FX12" : order==PopOutOrder.ReverseDepth5Force15 ? "FX15" : order==PopOutOrder.ReverseDepth4Force28 ? "FX28" : order==PopOutOrder.ReverseDepth4Force25 ? "FX25" : order==PopOutOrder.ReverseDepth4Force23 ? "FX23" : order==PopOutOrder.ReverseDepth4Force21 ? "FX21" : "FX20";
            if (wide && index==3) return "\\0,0|Z4888,3918|"+force+",TJ0";
            if (speed4Trial && (index==4 || index==5)) return ("!4"+Steps[index].Substring(2)).Replace("FX20",force);
            if (index==4 && force!="FX20") return Steps[index].Replace("FX20",force);
            if (order==PopOutOrder.TopRowSpeed2 && (index==4 || index==5)) return "!2"+Steps[index].Substring(2);
            if ((order==PopOutOrder.ReverseDepth4 || order==PopOutOrder.ReverseDepth4Force21 || order==PopOutOrder.ReverseDepth4Force23 || order==PopOutOrder.ReverseDepth4Force25 || order==PopOutOrder.ReverseDepth4Force28) && index==5) return Steps[index].Replace("TF5,1","TF4,1");
            return Steps[index];
        }

        private static bool EqualBytes(byte[] actual,byte[] expected,int start=0)
        {
            if (expected.Length-start<actual.Length) return false;
            for (int i=0;i<actual.Length;i++) if (actual[i]!=expected[start+i]) return false;
            return true;
        }

        public void Prepare(byte[] bytes)
        {
            int prefix=wide ? Array.IndexOf(WideLengths,bytes.Length) : -1;
            bool cardTwoLeft8=order==PopOutOrder.ReverseDepth5Force12CardTwoLeft8;
            bool finalThreeBridge7=order==PopOutOrder.ReverseDepth5Force12FinalThreeBridge7;
            bool finalThreeBridge6=order==PopOutOrder.ReverseDepth5Force12FinalThreeBridge6;
            int bridge6Prefix=Array.IndexOf(FinalThreeBridge6Lengths,bytes.Length);
            bool finalThreeBridge55=order==PopOutOrder.ReverseDepth5Force12FinalThreeBridge55;
            bool finalThreeBridge5=order==PopOutOrder.ReverseDepth5Force12FinalThreeBridge5;
            bool finalThreeBridge4=order==PopOutOrder.ReverseDepth5Force12FinalThreeBridge4;
            bool leftTopBridge4=order==PopOutOrder.ReverseDepth5Force12LeftTopBridge4;
            int leftTopPrefix=bytes.Length%498==0 ? bytes.Length/498-1 : -1;
            bool leftBridge4=order==PopOutOrder.ReverseDepth5Force12LeftBridge4;
            bool bridge3=order==PopOutOrder.ReverseDepth5Force12Bridge3;
            if (!cutting || firmwareRequested || contour!=null ||
                (finalThreeBridge6 || finalThreeBridge7 || cardTwoLeft8 ? !wide || bridge6Prefix<0 : leftTopBridge4 || finalThreeBridge5 || finalThreeBridge55 ? !wide || leftTopPrefix<0 || leftTopPrefix>=LeftTopBridge4Hashes.Length : bridge3 || leftBridge4 || finalThreeBridge4 ? !wide || bytes.Length!=Bridge3Length : wide ? prefix<0 : bytes.Length!=502) ||
                ((order==PopOutOrder.TopRowSpeed2 || order==PopOutOrder.ReverseDepth4 || order==PopOutOrder.ReverseDepth4Force21 || order==PopOutOrder.ReverseDepth4Force23 || order==PopOutOrder.ReverseDepth4Force25 || order==PopOutOrder.ReverseDepth4Force28 || order==PopOutOrder.ReverseDepth5Force15 || order==PopOutOrder.ReverseDepth5Force12 || order==PopOutOrder.ReverseDepth5Force10) && prefix!=WideLengths.Length-1))
                throw new IOException("Invalid supervised Pop Out specimen submission.");
            using (var sha=SHA256.Create())
            {
                string digest=BitConverter.ToString(sha.ComputeHash(bytes)).Replace("-","").ToLowerInvariant();
                string approved=cardTwoLeft8 ? CardTwoLeft8Hashes[bridge6Prefix] : finalThreeBridge7 ? FinalThreeBridge7Hashes[bridge6Prefix] : finalThreeBridge6 ? FinalThreeBridge6Hashes[bridge6Prefix] : finalThreeBridge55 ? FinalThreeBridge55Hashes[leftTopPrefix] : finalThreeBridge5 ? FinalThreeBridge5Hashes[leftTopPrefix] : finalThreeBridge4 ? FinalThreeBridge4Hash : leftTopBridge4 ? LeftTopBridge4Hashes[leftTopPrefix] : leftBridge4 ? LeftBridge4Hash : bridge3 ? Bridge3Hash : order==PopOutOrder.TopRowSpeed2 ? TopRowSpeed2Hash :
                    ReverseDrawing(order) ? ReverseWideHashes[prefix] : wide ? WideHashes[prefix] : SpecimenHash;
                if (digest!=approved)
                    throw new IOException("The contour does not match the approved Pop Out specimen.");
            }
            if (wide) { contour=bytes; return; }
            int end=0;
            foreach (int length in PacketLengths)
            {
                end+=length;
                if (bytes[end-1]!=3) throw new IOException("Invalid Pop Out specimen framing.");
            }
            int feed=1614, carriage=2429, start=0, moves=0;
            for (int i=0;i<bytes.Length;i++)
            {
                if (bytes[i]!=3) continue;
                int count=i-start;
                if (count<3) throw new IOException("Invalid Pop Out record.");
                if (bytes[start]==77 && ++moves!=1) throw new IOException("Expected exactly one specimen contour.");
                if (bytes[start]==66 && bytes[start+1]==69)
                {
                    int width=bytes[start+2]==49 ? 2 : bytes[start+2]==50 ? 3 : 0;
                    if (width==0 || count<=3 || (count-3)%width!=0) throw new IOException("Invalid relative draw record.");
                    for (int j=start+3;j<i;j+=width)
                    {
                        if (bytes[j]<32 || bytes[j+1]<32 || (width==3 && bytes[j+2]<32))
                            throw new IOException("Invalid relative draw digit.");
                        if (width==2) { feed+=bytes[j]-144; carriage+=bytes[j+1]-144; }
                        else
                        {
                            int packed=(bytes[j]-32)+(bytes[j+1]-32)*224+(bytes[j+2]-32)*224*224;
                            feed+=packed%3352-1676; carriage+=packed/3352-1676;
                        }
                        if (feed<1614 || feed>3374 || carriage<1219 || carriage>2479)
                            throw new IOException("The draw exceeds the fixed specimen bounds.");
                    }
                }
                start=i+1;
            }
            if (moves!=1 || feed!=1614 || carriage!=2429 || start!=bytes.Length)
                throw new IOException("The specimen contour is incomplete.");
            contour=bytes;
        }

        public bool Permit(byte[] bytes)
        {
            if (bytes.Length==2 && bytes[0]==27 && bytes[1]==21)
            {
                if (!cutting || stage!=3 || !postScanReady || !ready || waiting || toolPending || autoBlade || response.Length!=0) return false;
                toolPending=true; return true;
            }
            if (toolPending) return false;
            if (AllowedPipeProbe(bytes))
            {
                if (bytes.Length==3)
                {
                    if (firmwareRequested || (cutting && contour==null)) return false;
                    firmwareRequested=true; return true;
                }
                if (!firmware || waiting || (response.Length!=0 && stage!=3)) return false;
                ready=false; waiting=true; return true;
            }
            if (!firmware || waiting || response.Length!=0 || stage>=Steps.Length) return false;
            if (stage==6)
            {
                if ((packet==0 && !ready) || bytes.Length==0 || bytes.Length>128 || bytes[bytes.Length-1]!=3 ||
                    (!wide && bytes.Length!=PacketLengths[packet]) || !EqualBytes(bytes,contour,offset)) return false;
                offset+=bytes.Length;
                packet++;
                if (offset==contour.Length) { stage++; ready=false; }
                return true;
            }
            var expected=Framed(Step(stage));
            if (bytes.Length!=expected.Length || !EqualBytes(bytes,expected)) return false;
            if ((stage==0 || stage>=7) && !ready) return false;
            if (stage==3 && (!cutting || registration!="    0" || !ready || !postScanReady || !autoBlade)) return false;
            if (stage==7 && !sawMotion) return false;
            if (stage==5 || stage>=7) ready=false;
            stage++; return true;
        }

        public void Observe(byte[] bytes)
        {
            foreach (byte value in bytes)
            {
                if (value!=3)
                {
                    if (value<32 || value>126 || response.Length>=64) throw new IOException("Invalid supervised Pop Out response framing.");
                    response.Append((char)value); continue;
                }
                string record=response.ToString(); response.Clear();
                if (toolPending)
                {
                    if (record!=" 2, 0") throw new IOException("The cutter did not report an AutoBlade in the first carriage.");
                    toolPending=false; autoBlade=true; continue;
                }
                if (!firmware && firmwareRequested && record.TrimEnd(' ')=="Portrait 4 V1.05") { firmware=true; continue; }
                if (record=="0" || record=="1" || record=="2")
                {
                    if (!waiting && stage==0 && firmwareRequested) continue;
                    if (!waiting) throw new IOException("Unsolicited Pop Out motion status.");
                    waiting=false; ready=record=="0";
                    if (stage==3 && registration=="    0" && ready) postScanReady=true;
                    if (record=="2" && stage>0) throw new IOException("The supervised sheet was unloaded unexpectedly.");
                    if (stage==7 && record=="1") sawMotion=true;
                    continue;
                }
                if (stage==3 && registration==null && (record=="    0" || record=="    1")) { registration=record; continue; }
                throw new IOException("Unrecognized supervised Pop Out cutter response.");
            }
        }

        private static byte[] Framed(string value) { return Encoding.ASCII.GetBytes(value.Replace('|',(char)3)+(char)3); }

        private static void Check(bool value)
        {
            if (!value) throw new IOException("Supervised Pop Out gate self-test failed.");
        }

        public static void SelfTest(byte[] drawing,bool wide=false,PopOutOrder order=PopOutOrder.Forward,bool speed4Trial=false)
        {
            var gate=new PopOutBench(true,wide,order,speed4Trial);
            var query=new byte[]{27,5};
            Check(!gate.Permit(Framed("FG")));
            var invalid=(byte[])drawing.Clone(); invalid[30]^=1;
            bool rejected=false;
            try { gate.Prepare(invalid); } catch(IOException) { rejected=true; }
            Check(rejected);
            if (wide && (drawing.Length==WideLengths[WideLengths.Length-1] || drawing.Length==Bridge3Length))
            {
                foreach (PopOutOrder other in Enum.GetValues(typeof(PopOutOrder)))
                {
                    if (other==order || (ReverseDrawing(order) && ReverseDrawing(other))) continue;
                    rejected=false;
                    try { new PopOutBench(true,true,other).Prepare(drawing); } catch(IOException) { rejected=true; }
                    Check(rejected);
                }
            }
            gate.Prepare(drawing);
            Check(gate.Permit(Framed("FG")));
            gate.Observe(Framed("2|Portrait 4 V1.05    "));
            Check(gate.Permit(query)); gate.Observe(Framed("0"));
            if (wide)
            {
                Check(gate.Permit(Framed(Steps[0])));
                Check(!gate.Permit(Framed(Steps[1])));
                for (int i=1;i<3;i++) Check(gate.Permit(Framed(gate.Step(i))));
            }
            else for (int i=0;i<3;i++) Check(gate.Permit(Framed(gate.Step(i))));
            Check(!gate.Permit(Framed(gate.Step(3))));
            Check(gate.Permit(query)); gate.Observe(Framed("1"));
            gate.Observe(Encoding.ASCII.GetBytes("  "));
            Check(gate.Permit(query)); gate.Observe(Framed("  0|0"));
            Check(!gate.Permit(Framed(gate.Step(3))));
            Check(gate.Permit(new byte[]{27,21})); gate.Observe(Framed(" 2, 0"));
            if (wide) Check(!gate.Permit(Framed(Steps[3])));
            for (int i=3;i<6;i++)
            {
                if (i==5) Check(!gate.Permit(Framed(gate.Step(i).Contains("TF4,1") ? gate.Step(i).Replace("TF4,1","TF5,1") : gate.Step(i).Replace("TF5,1","TF4,1"))));
                if (i==3 || i==4) Check(!gate.Permit(Framed(gate.Step(i).Contains("FX10") ? gate.Step(i).Replace("FX10","FX12") : gate.Step(i).Contains("FX12") ? gate.Step(i).Replace("FX12","FX15") : gate.Step(i).Contains("FX15") ? gate.Step(i).Replace("FX15","FX20") : gate.Step(i).Contains("FX28") ? gate.Step(i).Replace("FX28","FX25") : gate.Step(i).Contains("FX25") ? gate.Step(i).Replace("FX25","FX23") : gate.Step(i).Contains("FX23") ? gate.Step(i).Replace("FX23","FX21") : gate.Step(i).Contains("FX21") ? gate.Step(i).Replace("FX21","FX20") : gate.Step(i).Replace("FX20","FX21"))));
                if (i==4 || i==5)
                {
                    string wrong=speed4Trial ? "!3"+gate.Step(i).Substring(2) : "!4"+gate.Step(i).Substring(2);
                    Check(!gate.Permit(Framed(wrong)));
                }
                Check(gate.Permit(Framed(gate.Step(i))));
            }
            Check(gate.Permit(query)); gate.Observe(Framed("0"));
            int start=0;
            while(start<drawing.Length)
            {
                int length=wide ? Math.Min(128,drawing.Length-start) : PacketLengths[gate.packet];
                while(wide && drawing[start+length-1]!=3) length--;
                var block=new byte[length]; Array.Copy(drawing,start,block,0,length); start+=length;
                var malformed=(byte[])block.Clone(); malformed[length-1]=0;
                Check(!gate.Permit(malformed)); Check(gate.Permit(block));
            }
            Check(gate.Permit(query)); gate.Observe(Framed("0"));
            Check(!gate.Permit(Framed(Steps[7])));
            Check(gate.Permit(query)); gate.Observe(Framed("1"));
            for (int i=7;i<10;i++)
            {
                Check(gate.Permit(query)); gate.Observe(Framed("0"));
                Check(gate.Permit(Framed(Steps[i])));
            }
            Check(!gate.Permit(Framed(Steps[0])));

            gate=new PopOutBench(false,wide,order,speed4Trial);
            Check(gate.Permit(Framed("FG"))); gate.Observe(Framed("Portrait 4 V1.05"));
            Check(gate.Permit(query)); gate.Observe(Framed("0"));
            for (int i=0;i<3;i++) Check(gate.Permit(Framed(gate.Step(i))));
            Check(gate.Permit(query)); gate.Observe(Framed("    0|0"));
            Check(!gate.Permit(Framed(gate.Step(3))));
        }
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
            if (args.Length==1 && (args[0]=="self-test-popout" || args[0]=="self-test-popout-wide" ||
                args[0]=="self-test-popout-wide-reverse-depth5-force12-card-two-left8-speed4" || args[0]=="self-test-popout-wide-reverse-depth5-force12-card-two-left8" || args[0]=="self-test-popout-wide-reverse-depth5-force12-final-three-bridge7" || args[0]=="self-test-popout-wide-reverse-depth5-force12-final-three-bridge6" || args[0]=="self-test-popout-wide-reverse-depth5-force12-final-three-bridge55" || args[0]=="self-test-popout-wide-reverse-depth5-force12-final-three-bridge5" || args[0]=="self-test-popout-wide-reverse-depth5-force12-final-three-bridge4" || args[0]=="self-test-popout-wide-reverse-depth5-force12-left-top-bridge4" || args[0]=="self-test-popout-wide-reverse-depth5-force12-left-bridge4" || args[0]=="self-test-popout-wide-reverse-depth5-force12-bridge3" || args[0]=="self-test-popout-wide-reverse-depth5-force10" || args[0]=="self-test-popout-wide-reverse-depth5-force12" || args[0]=="self-test-popout-wide-reverse-depth5-force15" || args[0]=="self-test-popout-wide-reverse-depth4-force28" || args[0]=="self-test-popout-wide-reverse-depth4-force25" || args[0]=="self-test-popout-wide-reverse-depth4-force23" || args[0]=="self-test-popout-wide-reverse-depth4-force21" || args[0]=="self-test-popout-wide-reverse-depth4" || args[0]=="self-test-popout-wide-reverse" || args[0]=="self-test-popout-wide-top-row-speed2"))
            {
                bool speed4Test=args[0]=="self-test-popout-wide-reverse-depth5-force12-card-two-left8-speed4";
                var orderTest=(speed4Test || args[0]=="self-test-popout-wide-reverse-depth5-force12-card-two-left8") ? PopOutOrder.ReverseDepth5Force12CardTwoLeft8 :
                    args[0]=="self-test-popout-wide-reverse-depth5-force12-final-three-bridge7" ? PopOutOrder.ReverseDepth5Force12FinalThreeBridge7 :
                    args[0]=="self-test-popout-wide-reverse-depth5-force12-final-three-bridge6" ? PopOutOrder.ReverseDepth5Force12FinalThreeBridge6 :
                    args[0]=="self-test-popout-wide-reverse-depth5-force12-final-three-bridge55" ? PopOutOrder.ReverseDepth5Force12FinalThreeBridge55 :
                    args[0]=="self-test-popout-wide-reverse-depth5-force12-final-three-bridge5" ? PopOutOrder.ReverseDepth5Force12FinalThreeBridge5 :
                    args[0]=="self-test-popout-wide-reverse-depth5-force12-final-three-bridge4" ? PopOutOrder.ReverseDepth5Force12FinalThreeBridge4 :
                    args[0]=="self-test-popout-wide-reverse-depth5-force12-left-top-bridge4" ? PopOutOrder.ReverseDepth5Force12LeftTopBridge4 :
                    args[0]=="self-test-popout-wide-reverse-depth5-force12-left-bridge4" ? PopOutOrder.ReverseDepth5Force12LeftBridge4 :
                    args[0]=="self-test-popout-wide-reverse-depth5-force12-bridge3" ? PopOutOrder.ReverseDepth5Force12Bridge3 :
                    args[0]=="self-test-popout-wide-reverse-depth5-force10" ? PopOutOrder.ReverseDepth5Force10 :
                    args[0]=="self-test-popout-wide-reverse-depth5-force12" ? PopOutOrder.ReverseDepth5Force12 :
                    args[0]=="self-test-popout-wide-reverse-depth5-force15" ? PopOutOrder.ReverseDepth5Force15 :
                    args[0]=="self-test-popout-wide-reverse-depth4-force28" ? PopOutOrder.ReverseDepth4Force28 :
                    args[0]=="self-test-popout-wide-reverse-depth4-force25" ? PopOutOrder.ReverseDepth4Force25 :
                    args[0]=="self-test-popout-wide-reverse-depth4-force23" ? PopOutOrder.ReverseDepth4Force23 :
                    args[0]=="self-test-popout-wide-reverse-depth4-force21" ? PopOutOrder.ReverseDepth4Force21 :
                    args[0]=="self-test-popout-wide-reverse-depth4" ? PopOutOrder.ReverseDepth4 :
                    args[0]=="self-test-popout-wide-top-row-speed2" ? PopOutOrder.TopRowSpeed2 :
                    args[0]=="self-test-popout-wide-reverse" ? PopOutOrder.Reverse : PopOutOrder.Forward;
                bool wideTest=args[0]!="self-test-popout";
                var input=Console.ReadLine();
                if (input==null || input.Length>(wideTest ? 4700 : 700)) throw new IOException("Supply the fixed Pop Out state-test specimen.");
                PopOutBench.SelfTest(Convert.FromBase64String(input),wideTest,orderTest,speed4Test);
                Reply("OK"); return 0;
            }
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
            bool reverse = args.Length==2 && (args[0]=="bench-popout-wide-reverse-scan" || args[0]=="bench-popout-wide-reverse-cut");
            bool speed2 = args.Length==2 && (args[0]=="bench-popout-wide-top-row-speed2-scan" || args[0]=="bench-popout-wide-top-row-speed2-cut");
            bool depth4 = args.Length==2 && (args[0]=="bench-popout-wide-reverse-depth4-scan" || args[0]=="bench-popout-wide-reverse-depth4-cut");
            bool force21 = args.Length==2 && (args[0]=="bench-popout-wide-reverse-depth4-force21-scan" || args[0]=="bench-popout-wide-reverse-depth4-force21-cut");
            bool force23 = args.Length==2 && (args[0]=="bench-popout-wide-reverse-depth4-force23-scan" || args[0]=="bench-popout-wide-reverse-depth4-force23-cut");
            bool force25 = args.Length==2 && (args[0]=="bench-popout-wide-reverse-depth4-force25-scan" || args[0]=="bench-popout-wide-reverse-depth4-force25-cut");
            bool force28 = args.Length==2 && (args[0]=="bench-popout-wide-reverse-depth4-force28-scan" || args[0]=="bench-popout-wide-reverse-depth4-force28-cut");
            bool force15 = args.Length==2 && (args[0]=="bench-popout-wide-reverse-depth5-force15-scan" || args[0]=="bench-popout-wide-reverse-depth5-force15-cut");
            bool force12 = args.Length==2 && (args[0]=="bench-popout-wide-reverse-depth5-force12-scan" || args[0]=="bench-popout-wide-reverse-depth5-force12-cut");
            bool force10 = args.Length==2 && (args[0]=="bench-popout-wide-reverse-depth5-force10-scan" || args[0]=="bench-popout-wide-reverse-depth5-force10-cut");
            bool bridge3 = args.Length==2 && (args[0]=="bench-popout-wide-reverse-depth5-force12-bridge3-scan" || args[0]=="bench-popout-wide-reverse-depth5-force12-bridge3-cut");
            bool leftBridge4 = args.Length==2 && (args[0]=="bench-popout-wide-reverse-depth5-force12-left-bridge4-scan" || args[0]=="bench-popout-wide-reverse-depth5-force12-left-bridge4-cut");
            bool leftTopBridge4 = args.Length==2 && (args[0]=="bench-popout-wide-reverse-depth5-force12-left-top-bridge4-scan" || args[0]=="bench-popout-wide-reverse-depth5-force12-left-top-bridge4-cut");
            bool finalThreeBridge4 = args.Length==2 && (args[0]=="bench-popout-wide-reverse-depth5-force12-final-three-bridge4-scan" || args[0]=="bench-popout-wide-reverse-depth5-force12-final-three-bridge4-cut");
            bool finalThreeBridge5 = args.Length==2 && (args[0]=="bench-popout-wide-reverse-depth5-force12-final-three-bridge5-scan" || args[0]=="bench-popout-wide-reverse-depth5-force12-final-three-bridge5-cut");
            bool finalThreeBridge55 = args.Length==2 && (args[0]=="bench-popout-wide-reverse-depth5-force12-final-three-bridge55-scan" || args[0]=="bench-popout-wide-reverse-depth5-force12-final-three-bridge55-cut");
            bool finalThreeBridge6 = args.Length==2 && (args[0]=="bench-popout-wide-reverse-depth5-force12-final-three-bridge6-scan" || args[0]=="bench-popout-wide-reverse-depth5-force12-final-three-bridge6-cut");
            bool finalThreeBridge7 = args.Length==2 && (args[0]=="bench-popout-wide-reverse-depth5-force12-final-three-bridge7-scan" || args[0]=="bench-popout-wide-reverse-depth5-force12-final-three-bridge7-cut");
            bool cardTwoLeft8 = args.Length==2 && (args[0]=="bench-popout-wide-reverse-depth5-force12-card-two-left8-scan" || args[0]=="bench-popout-wide-reverse-depth5-force12-card-two-left8-cut");
            bool speed4Trial = args.Length==2 && (args[0]=="bench-popout-wide-reverse-depth5-force12-card-two-left8-speed4-scan" || args[0]=="bench-popout-wide-reverse-depth5-force12-card-two-left8-speed4-cut");
            var order= (cardTwoLeft8 || speed4Trial) ? PopOutOrder.ReverseDepth5Force12CardTwoLeft8 : finalThreeBridge7 ? PopOutOrder.ReverseDepth5Force12FinalThreeBridge7 : finalThreeBridge6 ? PopOutOrder.ReverseDepth5Force12FinalThreeBridge6 : finalThreeBridge55 ? PopOutOrder.ReverseDepth5Force12FinalThreeBridge55 : finalThreeBridge5 ? PopOutOrder.ReverseDepth5Force12FinalThreeBridge5 : finalThreeBridge4 ? PopOutOrder.ReverseDepth5Force12FinalThreeBridge4 : leftTopBridge4 ? PopOutOrder.ReverseDepth5Force12LeftTopBridge4 : leftBridge4 ? PopOutOrder.ReverseDepth5Force12LeftBridge4 : bridge3 ? PopOutOrder.ReverseDepth5Force12Bridge3 : force10 ? PopOutOrder.ReverseDepth5Force10 : force12 ? PopOutOrder.ReverseDepth5Force12 : force15 ? PopOutOrder.ReverseDepth5Force15 : force28 ? PopOutOrder.ReverseDepth4Force28 : force25 ? PopOutOrder.ReverseDepth4Force25 : force23 ? PopOutOrder.ReverseDepth4Force23 : force21 ? PopOutOrder.ReverseDepth4Force21 : depth4 ? PopOutOrder.ReverseDepth4 : speed2 ? PopOutOrder.TopRowSpeed2 : reverse ? PopOutOrder.Reverse : PopOutOrder.Forward;
            bool wide = order!=PopOutOrder.Forward || (args.Length==2 && (args[0]=="bench-popout-wide-scan" || args[0]=="bench-popout-wide-cut"));
            bool bench = wide || (args.Length==2 && (args[0]=="bench-popout-scan" || args[0]=="bench-popout-cut"));
            if (bench && Environment.GetEnvironmentVariable("CARD_STUDIO_POPOUT_BENCH_CHILD")!=args[1]+":"+args[0])
                throw new IOException("A supervised local Card Studio session is required.");
            var gate=bench ? new PopOutBench(args[0].EndsWith("-cut",StringComparison.Ordinal),wide,order,speed4Trial) : null;
            bool pipes = bench || (args.Length==1 && args[0]=="list-popout") || (args.Length==2 && args[0]=="probe-popout");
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
                    if (line.Length>(wide && line.StartsWith("P ",StringComparison.Ordinal) ? 4700 : 1400))
                        throw new IOException("USB helper request too large.");
                    if (gate!=null && line.StartsWith("P ",StringComparison.Ordinal))
                    {
                        gate.Prepare(Convert.FromBase64String(line.Substring(2)));
                        Reply("OK"); continue;
                    }
                    if (line.StartsWith("W ",StringComparison.Ordinal))
                    {
                        byte[] bytes=Convert.FromBase64String(line.Substring(2));
                        if (!(gate!=null ? gate.Permit(bytes) : pipes ? AllowedPipeProbe(bytes) : Allowed(bytes)))
                            throw new IOException("Unexpected or out-of-sequence Portrait 4 command.");
                        link.Write(bytes);
                        Reply("OK"); continue;
                    }
                    int ms;
                    if (!line.StartsWith("R ",StringComparison.Ordinal) || !Int32.TryParse(line.Substring(2),
                        NumberStyles.None,CultureInfo.InvariantCulture,out ms) || ms<1 || ms>1000)
                        throw new IOException("Unexpected USB helper request.");
                    var packet=link.Read(ms);
                    if (gate!=null && packet!=null) gate.Observe(packet);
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
