using System;
using System.Diagnostics;
using System.IO;
using System.IO.Pipes;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Security.Principal;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;

[assembly: AssemblyTitle("@NAME@ link helper")]
[assembly: AssemblyProduct("@NAME@")]
[assembly: AssemblyVersion("@VERSION@.0")]

static class Link
{
    const string Origin = "chrome-extension://@ID@/";
    const int MaxMessage = 16384;
    const uint BreakawayFromJob = 0x01000000;

    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct StartupInfo
    {
        public int Size;
        public string Reserved, Desktop, Title;
        public int X, Y, XSize, YSize, XChars, YChars, Fill, Flags;
        public short Show, Reserved2;
        public IntPtr Reserved3, Input, Output, Error;
    }

    [StructLayout(LayoutKind.Sequential)]
    struct ProcessInfo
    {
        public IntPtr Process, Thread;
        public int ProcessId, ThreadId;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    static extern bool CreateProcess(string file, StringBuilder command, IntPtr processRights, IntPtr threadRights, bool inherit, uint flags, IntPtr environment, string folder, ref StartupInfo startup, out ProcessInfo info);

    [DllImport("kernel32.dll")]
    static extern bool CloseHandle(IntPtr handle);

    static int Main(string[] args)
    {
        if (args.Length < 1 || args[0] != Origin) return 2;
        byte[] message = Read(Console.OpenStandardInput());
        if (message == null) return 3;
        string answer = Send(message, 1000);
        if (answer == null && Start())
        {
            Stopwatch clock = Stopwatch.StartNew();
            while (answer == null && clock.Elapsed.TotalSeconds < 25)
            {
                Thread.Sleep(250);
                answer = Send(message, 250);
            }
        }
        Reply(answer == "ok" ? "ok" : answer == "refused" ? "refused" : "closed");
        return 0;
    }

    static byte[] Read(Stream input)
    {
        byte[] size = Fill(input, 4);
        if (size == null) return null;
        uint length = BitConverter.ToUInt32(size, 0);
        if (length < 2 || length > MaxMessage) return null;
        byte[] message = Fill(input, (int)length);
        return message == null || Array.IndexOf(message, (byte)10) >= 0 ? null : message;
    }

    static byte[] Fill(Stream input, int length)
    {
        byte[] data = new byte[length];
        for (int at = 0; at < length; )
        {
            int count = input.Read(data, at, length - at);
            if (count <= 0) return null;
            at += count;
        }
        return data;
    }

    static string Send(byte[] message, int wait)
    {
        try
        {
            string file = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.ApplicationData), "@PROFILE@", "browser-link.txt");
            Match place = Regex.Match(File.ReadAllText(file), "\\A(@SLUG@-[0-9a-f]{32}) ([0-9a-f]{64})\\z");
            if (!place.Success) return null;
            using (NamedPipeClientStream pipe = new NamedPipeClientStream(".", place.Groups[1].Value, PipeDirection.InOut, PipeOptions.Asynchronous, TokenImpersonationLevel.Identification))
            {
                pipe.Connect(wait);
                byte[] head = Encoding.ASCII.GetBytes(place.Groups[2].Value + " ");
                byte[] all = new byte[head.Length + message.Length + 1];
                head.CopyTo(all, 0);
                message.CopyTo(all, head.Length);
                all[all.Length - 1] = 10;
                pipe.Write(all, 0, all.Length);
                byte[] answer = new byte[16];
                IAsyncResult reading = pipe.BeginRead(answer, 0, answer.Length, null, null);
                if (!reading.AsyncWaitHandle.WaitOne(5000)) return null;
                return Encoding.ASCII.GetString(answer, 0, pipe.EndRead(reading)).Trim();
            }
        }
        catch (Exception)
        {
            return null;
        }
    }

    static bool Start()
    {
        string folder = Path.GetFullPath(Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "..", ".."));
        string app = Path.Combine(folder, "@NAME@.exe");
        if (!File.Exists(app)) return false;
        foreach (uint flags in new uint[] { BreakawayFromJob, 0 })
        {
            StartupInfo startup = new StartupInfo();
            startup.Size = Marshal.SizeOf(startup);
            ProcessInfo info;
            if (!CreateProcess(app, new StringBuilder("\"" + app + "\""), IntPtr.Zero, IntPtr.Zero, false, flags, IntPtr.Zero, folder, ref startup, out info)) continue;
            CloseHandle(info.Thread);
            CloseHandle(info.Process);
            return true;
        }
        return false;
    }

    static void Reply(string status)
    {
        byte[] text = Encoding.ASCII.GetBytes("{\"status\":\"" + status + "\"}");
        using (Stream output = Console.OpenStandardOutput())
        {
            output.Write(BitConverter.GetBytes(text.Length), 0, 4);
            output.Write(text, 0, text.Length);
        }
    }
}
