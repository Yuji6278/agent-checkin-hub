using System;
using System.IO;
using System.Security.Cryptography;
using System.Security.Principal;
using System.Text;
using System.Threading;
using System.Windows.Forms;

internal static class Program
{
    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Length > 0 && (args[0] == "--pick-file" || args[0] == "--pick-folder"))
        {
            Application.EnableVisualStyles();
            return PickPath(args);
        }

        int dpapi = Array.IndexOf(args, "--dpapi");
        if (dpapi >= 0)
            return Transform(dpapi + 1 < args.Length ? args[dpapi + 1] : "");

        Application.EnableVisualStyles();
        Application.SetCompatibleTextRenderingDefault(false);
        try
        {
            if (args.Length == 2 && args[0] == "--demo-toast")
            {
                bool error = args[1] == "error";
                if (!error && args[1] != "ok") return 2;
                using (var form = new ToastForm(new CoreMessage {
                    level = args[1], title = error ? "签到出现异常" : "每日签到完成",
                    lines = error ? new[] { "签到完成 3/4 · 保活异常 1", "示例账号登录已过期，请重新登录。" }
                                  : new[] { "签到完成 4/4 · 全部账号登录正常" }
                }, null))
                    Application.Run(form);
                return 0;
            }

            string name = @"Global\AgentCheckin.Hub." + WindowsIdentity.GetCurrent().User.Value;
            bool first;
            using (var wake = new EventWaitHandle(false, EventResetMode.AutoReset, name + ".Open"))
            using (var mutex = new Mutex(false, name, out first))
            {
                if (!first)
                {
                    wake.Set();
                    return 0;
                }
                string deploy = AppDomain.CurrentDomain.BaseDirectory;
                if (!File.Exists(Path.Combine(deploy, "src/core/main.mjs")) &&
                    new DirectoryInfo(deploy).Name.Equals("dist", StringComparison.OrdinalIgnoreCase))
                    deploy = Directory.GetParent(Path.GetFullPath(Path.Combine(deploy, "."))).FullName;
                string data = File.Exists(Path.Combine(deploy, "portable.flag"))
                    ? Path.Combine(deploy, "data")
                    : Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AgentCheckin");
                int index = Array.IndexOf(args, "--data-dir");
                if (index >= 0)
                {
                    if (index + 1 >= args.Length || String.IsNullOrWhiteSpace(args[index + 1]))
                        throw new ArgumentException("请指定 --data-dir 目录。");
                    data = Path.GetFullPath(args[index + 1]);
                }
                using (var tray = new TrayApplicationContext())
                {
                    tray.Start(deploy, data, wake);
                    Application.Run(tray);
                }
            }
            return 0;
        }
        catch (Exception ex)
        {
            MessageBox.Show(ex.Message, "Agent Checkin Hub", MessageBoxButtons.OK, MessageBoxIcon.Error);
            return 1;
        }
    }

    private static int PickPath(string[] args)
    {
        string title = "", filter = "", initial = "", selected = "";
        for (int i = 1; i < args.Length; i += 2)
        {
            if (i + 1 >= args.Length) return 2;
            switch (args[i])
            {
                case "--title": title = args[i + 1]; break;
                case "--filter": filter = args[i + 1]; break;
                case "--initial": initial = args[i + 1]; break;
                default: return 2;
            }
        }
        try
        {
            bool file = File.Exists(initial);
            string directory = file ? Path.GetDirectoryName(Path.GetFullPath(initial))
                : Directory.Exists(initial) ? Path.GetFullPath(initial) : "";
            using (var owner = new Form {
                TopMost = true, ShowInTaskbar = false, Opacity = 0, FormBorderStyle = FormBorderStyle.None,
                StartPosition = FormStartPosition.CenterScreen, Size = new System.Drawing.Size(1, 1)
            })
            {
                owner.Show();
                if (args[0] == "--pick-file")
                {
                    using (var dialog = new OpenFileDialog {
                        Title = title, Filter = filter, InitialDirectory = directory,
                        FileName = file ? Path.GetFileName(initial) : "", RestoreDirectory = true
                    })
                        if (dialog.ShowDialog(owner) == DialogResult.OK) selected = dialog.FileName;
                }
                else
                {
                    using (var dialog = new FolderBrowserDialog { Description = title, SelectedPath = directory })
                        if (dialog.ShowDialog(owner) == DialogResult.OK) selected = dialog.SelectedPath;
                }
            }
            byte[] bytes = Encoding.UTF8.GetBytes(selected.Length == 0 ? "" : Path.GetFullPath(selected));
            using (var output = Console.OpenStandardOutput()) output.Write(bytes, 0, bytes.Length);
            return 0;
        }
        catch (Exception ex)
        {
            Console.Error.WriteLine("Picker failed: " + ex.GetType().Name);
            return 1;
        }
    }

    private static int Transform(string operation)
    {
        var utf8 = new UTF8Encoding(false, true);
        try
        {
            if (operation != "protect" && operation != "unprotect")
                throw new ArgumentException();
            var entropy = utf8.GetBytes("agent-checkin-hub:vault:v1");
            using (var input = new MemoryStream())
            {
                Console.OpenStandardInput().CopyTo(input);
                byte[] bytes = input.ToArray();
                byte[] result;
                if (operation == "protect")
                {
                    byte[] cipher = ProtectedData.Protect(bytes, entropy, DataProtectionScope.CurrentUser);
                    result = utf8.GetBytes(Convert.ToBase64String(cipher));
                }
                else
                {
                    byte[] cipher = Convert.FromBase64String(utf8.GetString(bytes).Trim());
                    result = ProtectedData.Unprotect(cipher, entropy, DataProtectionScope.CurrentUser);
                }
                using (var output = Console.OpenStandardOutput())
                    output.Write(result, 0, result.Length);
            }
            return 0;
        }
        catch (Exception ex)
        {
            byte[] error = utf8.GetBytes("DPAPI failed: " + ex.GetType().Name + "\n");
            using (var stderr = Console.OpenStandardError())
                stderr.Write(error, 0, error.Length);
            return 1;
        }
    }
}
