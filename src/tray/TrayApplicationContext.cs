using System;
using System.Collections.Generic;
using System.ComponentModel;
using System.Diagnostics;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.IO;
using System.Runtime.InteropServices;
using System.Threading;
using System.Windows.Forms;
using Microsoft.Win32;

internal sealed class TrayApplicationContext : ApplicationContext
{
    private const string Name = "Agent Checkin Hub";
    private readonly Control dispatcher = new Control();
    private readonly CoreHost core = new CoreHost();
    private readonly Icon normal = DrawIcon(false), anomaly = DrawIcon(true);
    private readonly NotifyIcon tray = new NotifyIcon();
    private readonly ContextMenuStrip menu = new ContextMenuStrip();
    private readonly Queue<CoreMessage> pending = new Queue<CoreMessage>();
    private RegisteredWaitHandle wakeHandler;
    private ToastForm current;
    private bool locked, stopped, closing, reportedError;

    public void Start(string deploy, string data, EventWaitHandle wake)
    {
        dispatcher.CreateControl();
        SystemEvents.SessionSwitch += SessionChanged;
        core.Start(deploy, data, Application.ExecutablePath,
            message => Post(() => Receive(message)), () => Post(CoreStopped));
        wakeHandler = ThreadPool.RegisterWaitForSingleObject(wake,
            delegate { Post(() => Send("open_ui")); }, null, Timeout.Infinite, false);
        menu.Items.Add("打开管理控制台", null, delegate { Send("open_ui"); });
        menu.Items.Add("立即全部签到", null, delegate { Send("checkin_all"); });
        menu.Items.Add("打开运行数据目录", null, delegate {
            Launch(new ProcessStartInfo(Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.Windows),
                "explorer.exe"), "\"" + data + "\"") { UseShellExecute = false });
        });
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("退出 Agent Checkin Hub", null, delegate { ExitThread(); });
        tray.ContextMenuStrip = menu;
        tray.MouseClick += delegate(object sender, MouseEventArgs e) {
            if (e.Button == MouseButtons.Left) Send("open_ui");
        };
        tray.Icon = normal;
        tray.Text = Name;
        tray.Visible = true;
    }

    private void Post(Action action)
    {
        try { dispatcher.BeginInvoke(action); }
        catch (InvalidOperationException) { } // Message loop already closed.
    }

    private void Send(string type)
    {
        if (stopped) ShowError("核心已退出，请重新启动 Agent Checkin Hub。");
        else core.Send(type);
    }

    private void CoreStopped()
    {
        stopped = true;
        tray.Icon = anomaly;
        tray.Text = Name + " · 核心已退出";
        if (!reportedError) ShowError("核心意外退出，请重新启动 Agent Checkin Hub。");
    }

    private void Receive(CoreMessage message)
    {
        switch (message.type)
        {
            case "ready":
            case "state":
                reportedError = false;
                tray.Icon = message.hasAnomaly ? anomaly : normal;
                string text = message.summaryText ?? Name;
                tray.Text = text.Length <= 63 ? text : text.Substring(0, 62) + "…";
                break;
            case "open_url":
                OpenBrowser(message.url);
                break;
            case "toast":
                pending.Enqueue(message);
                ShowNext();
                break;
            case "error":
                reportedError = true;
                tray.Icon = anomaly;
                ShowError(message.message);
                break;
        }
    }

    private void Launch(ProcessStartInfo info)
    {
        try { using (Process.Start(info)) { } }
        catch (Win32Exception) { ShowError("无法打开浏览器或资源管理器，请检查系统设置。"); }
    }

    private void OpenBrowser(string url)
    {
        Uri target;
        if (Uri.TryCreate(url, UriKind.Absolute, out target) && target.Scheme == "http"
            && target.Host == "127.0.0.1" && target.UserInfo.Length == 0)
            Launch(new ProcessStartInfo(target.AbsoluteUri) { UseShellExecute = true });
        else ShowError("管理控制台地址无效。");
    }

    private void ShowError(string message)
    {
        pending.Enqueue(new CoreMessage { level = "error", title = Name, lines = new[] { message } });
        ShowNext();
    }

    private void SessionChanged(object sender, SessionSwitchEventArgs args)
    {
        Post(delegate {
            if (args.Reason == SessionSwitchReason.SessionLock)
            {
                locked = true;
                if (current != null) current.Hide();
            }
            else if (args.Reason == SessionSwitchReason.SessionUnlock)
            {
                locked = false;
                if (current != null) current.Show();
                else ShowNext();
            }
        });
    }

    private void ShowNext()
    {
        if (locked || closing || current != null || pending.Count == 0) return;
        current = new ToastForm(pending.Dequeue(), OpenBrowser);
        current.FormClosed += delegate {
            current = null;
            Post(ShowNext);
        };
        current.Show();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing && !closing)
        {
            closing = true;
            SystemEvents.SessionSwitch -= SessionChanged;
            if (wakeHandler != null) wakeHandler.Unregister(null);
            dispatcher.Dispose();
            tray.Dispose();
            menu.Dispose();
            normal.Dispose();
            anomaly.Dispose();
            if (current != null) current.Dispose();
            core.Dispose();
        }
        base.Dispose(disposing);
    }

    private static Icon DrawIcon(bool warning)
    {
        using (var image = new Bitmap(64, 64))
        using (var g = Graphics.FromImage(image))
        using (var fill = new LinearGradientBrush(new Rectangle(0, 0, 64, 64),
            Color.FromArgb(28, 136, 233), Color.FromArgb(0, 181, 122), 70f))
        using (var check = new Pen(Color.White, 7) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round })
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            g.FillEllipse(fill, 2, 2, 60, 60);
            g.DrawLines(check, new[] { new Point(16, 33), new Point(27, 44), new Point(47, 23) });
            if (warning)
            {
                g.FillEllipse(Brushes.White, 35, 0, 29, 29);
                g.FillEllipse(Brushes.Red, 38, 3, 23, 23);
            }
            IntPtr handle = image.GetHicon();
            try { return (Icon)Icon.FromHandle(handle).Clone(); }
            finally { DestroyIcon(handle); }
        }
    }

    [DllImport("user32.dll")]
    private static extern bool DestroyIcon(IntPtr handle);
}
