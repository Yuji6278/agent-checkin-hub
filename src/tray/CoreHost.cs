using System;
using System.Collections.Concurrent;
using System.IO;
using System.IO.Pipes;
using System.Runtime.InteropServices;
using System.Text;
using System.Threading;
using System.Web.Script.Serialization;
using Microsoft.Win32.SafeHandles;

internal sealed class CoreMessage
{
    public string type { get; set; }
    public bool hasAnomaly { get; set; }
    public string summaryText { get; set; }
    public string level { get; set; }
    public string title { get; set; }
    public string[] lines { get; set; }
    public string detailUrl { get; set; }
    public int durationSeconds { get; set; }
    public string path = null; // Populated by JavaScriptSerializer.
    public string url { get; set; }
    public string message { get; set; }
}

internal sealed class CoreHost : IDisposable
{
    private readonly JobObject job = new JobObject();
    private readonly BlockingCollection<string> commands = new BlockingCollection<string>();
    private SafeFileHandle process;
    private AnonymousPipeServerStream input, output, error;

    private static string FindNode(string deploy)
    {
        string bundled = Path.Combine(deploy, @"runtime\node\node.exe");
        if (File.Exists(bundled)) return bundled;
        string configured = Environment.GetEnvironmentVariable("AGENT_CHECKIN_NODE");
        if (File.Exists(configured)) return Path.GetFullPath(configured);
        foreach (string entry in (Environment.GetEnvironmentVariable("PATH") ?? "").Split(';'))
        {
            string dir = entry.Trim().Trim('"');
            if (dir.Length == 0 || dir.IndexOfAny(Path.GetInvalidPathChars()) >= 0) continue;
            string path = Path.Combine(dir, "node.exe");
            if (File.Exists(path)) return Path.GetFullPath(path);
        }
        throw new FileNotFoundException("未找到 node.exe，请设置 AGENT_CHECKIN_NODE。");
    }

    private static string Quote(string path)
    {
        var result = new StringBuilder("\"");
        int slashes = 0;
        foreach (char ch in path)
        {
            if (ch == '\\') { slashes++; continue; }
            if (ch == '"') result.Append('\\', slashes * 2 + 1).Append(ch);
            else result.Append('\\', slashes).Append(ch);
            slashes = 0;
        }
        result.Append('\\', slashes * 2).Append('"');
        return result.ToString();
    }

    public void Start(string deploy, string data, string exe, Action<CoreMessage> receive, Action stopped)
    {
        string node = FindNode(deploy);
        if (!File.Exists(Path.Combine(deploy, "src/core/main.mjs")))
            throw new FileNotFoundException("部署目录缺少 src/core/main.mjs。");
        Directory.CreateDirectory(data);
        string command = Quote(node) + " src/core/main.mjs --tray-ipc --deploy-dir " + Quote(deploy)
            + " --data-dir " + Quote(data) + " --tray-exe " + Quote(exe);
        input = new AnonymousPipeServerStream(PipeDirection.Out, HandleInheritability.Inheritable);
        output = new AnonymousPipeServerStream(PipeDirection.In, HandleInheritability.Inheritable);
        error = new AnonymousPipeServerStream(PipeDirection.In, HandleInheritability.Inheritable);
        process = job.Launch(node, command, deploy, new[] {
            input.ClientSafePipeHandle.DangerousGetHandle(),
            output.ClientSafePipeHandle.DangerousGetHandle(),
            error.ClientSafePipeHandle.DangerousGetHandle()
        });
        input.DisposeLocalCopyOfClientHandle();
        output.DisposeLocalCopyOfClientHandle();
        error.DisposeLocalCopyOfClientHandle();

        Pump(delegate { error.CopyTo(Stream.Null); });
        Pump(delegate {
            var writer = new StreamWriter(input, new UTF8Encoding(false)) { AutoFlush = true, NewLine = "\n" };
            foreach (string commandType in commands.GetConsumingEnumerable())
                writer.WriteLine("{\"type\":\"" + commandType + "\"}");
        });
        Pump(delegate {
            try
            {
                var json = new JavaScriptSerializer();
                var reader = new StreamReader(output, Encoding.UTF8);
                string line;
                while ((line = reader.ReadLine()) != null)
                {
                    CoreMessage message;
                    try { message = json.Deserialize<CoreMessage>(line); }
                    catch (ArgumentException) { continue; }
                    catch (InvalidOperationException) { continue; }
                    catch (FormatException) { continue; }
                    catch (OverflowException) { continue; }
                    if (message != null) receive(message);
                }
            }
            finally { stopped(); }
        });
    }

    private static void Pump(Action run)
    {
        ThreadPool.QueueUserWorkItem(delegate {
            try { run(); }
            catch (IOException) { }
            catch (InvalidOperationException) { }
        });
    }

    public void Send(string type) { commands.Add(type); }

    public void Dispose()
    {
        if (process != null && !process.IsClosed)
        {
            Send("shutdown");
            WaitForSingleObject(process, 3000);
            process.Dispose();
        }
        commands.CompleteAdding();
        job.Dispose();
        if (input != null) input.Dispose();
        if (output != null) output.Dispose();
        if (error != null) error.Dispose();
    }

    [DllImport("kernel32.dll")]
    private static extern uint WaitForSingleObject(SafeFileHandle handle, uint milliseconds);
}
