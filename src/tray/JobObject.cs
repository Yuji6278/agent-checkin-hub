using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using System.Text;
using Microsoft.Win32.SafeHandles;

internal sealed class JobObject : IDisposable
{
    private readonly SafeFileHandle job;

    // x64 Windows ABI. The build targets x64 exclusively.
    [StructLayout(LayoutKind.Explicit, Size = 144)]
    private struct ExtendedLimits
    {
        [FieldOffset(16)] public uint LimitFlags;
    }

    [StructLayout(LayoutKind.Explicit, Size = 112)]
    private struct StartupInfoEx
    {
        [FieldOffset(0)] public int Size;
        [FieldOffset(60)] public int Flags;
        [FieldOffset(80)] public IntPtr Input;
        [FieldOffset(88)] public IntPtr Output;
        [FieldOffset(96)] public IntPtr Error;
        [FieldOffset(104)] public IntPtr Attributes;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct ProcessInfo
    {
        public IntPtr Process, Thread;
        public int ProcessId, ThreadId;
    }

    public JobObject()
    {
        job = CreateJobObject(IntPtr.Zero, null);
        if (job.IsInvalid) throw new Win32Exception();
        const uint KillOnJobClose = 0x2000;
        var limits = new ExtendedLimits { LimitFlags = KillOnJobClose };
        if (!SetInformationJobObject(job, 9, ref limits, Marshal.SizeOf(limits)))
        {
            var error = new Win32Exception();
            job.Dispose();
            throw error;
        }
    }

    public SafeFileHandle Launch(string node, string command, string directory, IntPtr[] pipes)
    {
        // Attach the job atomically at process creation. Only the three child pipe
        // ends may be inherited; inheriting the job itself would prevent cleanup.
        const int HandleList = 0x20002, JobList = 0x2000D;
        const int UseStdHandles = 0x100, ExtendedStartup = 0x80000, NoWindow = 0x8000000;
        IntPtr size = IntPtr.Zero;
        InitializeProcThreadAttributeList(IntPtr.Zero, 2, 0, ref size);
        IntPtr attributes = Marshal.AllocHGlobal(size);
        IntPtr values = Marshal.AllocHGlobal(4 * IntPtr.Size);
        bool initialized = false;
        try
        {
            initialized = InitializeProcThreadAttributeList(attributes, 2, 0, ref size);
            if (!initialized) throw new Win32Exception();
            Marshal.Copy(pipes, 0, values, 3);
            IntPtr jobValue = IntPtr.Add(values, 3 * IntPtr.Size);
            Marshal.WriteIntPtr(jobValue, job.DangerousGetHandle());
            if (!UpdateProcThreadAttribute(attributes, 0, HandleList, values, new IntPtr(3 * IntPtr.Size), IntPtr.Zero, IntPtr.Zero) ||
                !UpdateProcThreadAttribute(attributes, 0, JobList, jobValue, new IntPtr(IntPtr.Size), IntPtr.Zero, IntPtr.Zero))
                throw new Win32Exception();

            var startup = new StartupInfoEx {
                Size = Marshal.SizeOf(typeof(StartupInfoEx)), Flags = UseStdHandles,
                Input = pipes[0], Output = pipes[1], Error = pipes[2], Attributes = attributes
            };
            ProcessInfo info;
            if (!CreateProcess(node, new StringBuilder(command), IntPtr.Zero, IntPtr.Zero, true,
                    ExtendedStartup | NoWindow, IntPtr.Zero, directory, ref startup, out info))
                throw new Win32Exception();
            CloseHandle(info.Thread);
            return new SafeFileHandle(info.Process, true);
        }
        finally
        {
            if (initialized) DeleteProcThreadAttributeList(attributes);
            Marshal.FreeHGlobal(values);
            Marshal.FreeHGlobal(attributes);
            GC.KeepAlive(job);
        }
    }

    public void Dispose() { job.Dispose(); }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern SafeFileHandle CreateJobObject(IntPtr security, string name);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool SetInformationJobObject(SafeFileHandle job, int kind, ref ExtendedLimits limits, int length);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool InitializeProcThreadAttributeList(IntPtr list, int count, int flags, ref IntPtr size);
    [DllImport("kernel32.dll", SetLastError = true)]
    private static extern bool UpdateProcThreadAttribute(IntPtr list, int flags, int attribute,
        IntPtr value, IntPtr size, IntPtr previous, IntPtr returned);
    [DllImport("kernel32.dll")]
    private static extern void DeleteProcThreadAttributeList(IntPtr list);
    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, SetLastError = true)]
    private static extern bool CreateProcess(string path, StringBuilder command, IntPtr processSecurity,
        IntPtr threadSecurity, bool inherit, int flags, IntPtr environment, string directory,
        ref StartupInfoEx startup, out ProcessInfo process);
    [DllImport("kernel32.dll")]
    private static extern bool CloseHandle(IntPtr handle);
}
