using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;

internal static class ExplorerWindow
{
    private const uint ASFW_ANY = 0xffffffff;
    private const int SW_RESTORE = 9;
    private static readonly IntPtr HWND_TOPMOST = new IntPtr(-1), HWND_NOTOPMOST = new IntPtr(-2);

    // Called on a background STA. Explorer usually delegates to an existing process,
    // so the Process returned by Start does not identify the opened window.
    public static void Open(string path)
    {
        object shell = null;
        try
        {
            try { shell = Activator.CreateInstance(Type.GetTypeFromProgID("Shell.Application")); }
            catch (Exception) { } // Native window discovery works without Shell automation.
            string target = path.TrimEnd('\\');
            var before = Handles();
            IntPtr existing = FindFolder(shell, target, before, null);
            if (existing != IntPtr.Zero)
            {
                Activate(existing);
                return;
            }

            before = Handles();
            AllowSetForegroundWindow(ASFW_ANY);
            using (Process.Start(new ProcessStartInfo("explorer.exe", "\"" + path + "\"") { UseShellExecute = true })) { }
            var timer = Stopwatch.StartNew();
            while (true)
            {
                Thread.Sleep(80);
                var current = Handles();
                var unknown = new HashSet<IntPtr>(current);
                unknown.ExceptWith(before);
                IntPtr match = FindFolder(shell, target, current, unknown);
                if (match != IntPtr.Zero)
                {
                    Activate(match);
                    return;
                }
                // Give Shell time to publish LocationURL. Never pick a known different
                // folder, or guess between several newly created Explorer windows.
                if (timer.ElapsedMilliseconds >= 1440)
                {
                    if (unknown.Count == 1) foreach (IntPtr hwnd in unknown) Activate(hwnd);
                    return;
                }
            }
        }
        finally { Release(shell); }
    }

    private static HashSet<IntPtr> Handles()
    {
        var result = new HashSet<IntPtr>();
        IntPtr hwnd = IntPtr.Zero;
        while ((hwnd = FindWindowEx(IntPtr.Zero, hwnd, "CabinetWClass", null)) != IntPtr.Zero && result.Add(hwnd)) { }
        return result;
    }

    private static IntPtr FindFolder(dynamic shell, string target, HashSet<IntPtr> current, HashSet<IntPtr> unknown)
    {
        if (shell == null) return IntPtr.Zero;
        dynamic windows = null;
        try
        {
            windows = shell.Windows();
            int count = windows.Count;
            for (int i = 0; i < count; i++)
            {
                dynamic window = null;
                try
                {
                    window = windows.Item(i);
                    var hwnd = new IntPtr((long)window.HWND);
                    if (!current.Contains(hwnd) || !IsWindowVisible(hwnd)) continue;
                    Uri location;
                    if (!Uri.TryCreate((string)window.LocationURL, UriKind.Absolute, out location) || !location.IsFile) continue;
                    if (unknown != null) unknown.Remove(hwnd);
                    if (String.Equals(Path.GetFullPath(location.LocalPath).TrimEnd('\\'), target, StringComparison.OrdinalIgnoreCase))
                        return hwnd;
                }
                catch (Exception) { } // A tab can be closed or navigating during enumeration.
                finally { Release((object)window); }
            }
        }
        catch (Exception) { } // Explorer may be restarting.
        finally { Release((object)windows); }
        return IntPtr.Zero;
    }

    private static void Release(object value)
    {
        if (value != null && Marshal.IsComObject(value)) Marshal.ReleaseComObject(value);
    }

    private static void Activate(IntPtr hwnd)
    {
        if (!IsWindowVisible(hwnd)) return;
        ShowWindow(hwnd, SW_RESTORE);
        BringWindowToTop(hwnd);
        if (SetForegroundWindow(hwnd)) return;
        const uint flags = 0x0001 | 0x0002 | 0x0010; // NOSIZE | NOMOVE | NOACTIVATE
        if (SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, flags))
        {
            try { SetForegroundWindow(hwnd); }
            finally { SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, flags); }
        }
    }

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern IntPtr FindWindowEx(IntPtr parent, IntPtr after, string className, string title);
    [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool AllowSetForegroundWindow(uint processId);
    [DllImport("user32.dll")] private static extern bool ShowWindow(IntPtr hwnd, int command);
    [DllImport("user32.dll")] private static extern bool BringWindowToTop(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool SetForegroundWindow(IntPtr hwnd);
    [DllImport("user32.dll")] private static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
}
