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
    private readonly Font menuFont = new Font("Microsoft YaHei UI", 10f);
    private readonly ToolStripMenuItem status = new ToolStripMenuItem(Name + " · 启动中") { Enabled = false };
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
        menu.Font = menuFont;
        menu.ShowImageMargin = false;
        menu.Items.Add(status);
        menu.Items.Add(new ToolStripSeparator());
        menu.Items.Add("打开管理控制台", null, delegate { Send("open_ui"); });
        menu.Items.Add("立即全部签到", null, delegate { Send("checkin_all"); });
        menu.Items.Add("打开运行数据目录", null, delegate { OpenDirectory(data); });
        menu.Items.Add(new ToolStripSeparator());
        var exit = menu.Items.Add("退出 Agent Checkin Hub", null, delegate { ExitThread(); });
        int gap = Math.Max(4, menuFont.Height / 3);
        menu.Padding = new Padding(1, gap, 1, gap);
        foreach (ToolStripItem item in menu.Items)
            if (item is ToolStripMenuItem) item.Padding = new Padding(gap * 2, gap, gap * 2, gap);
        menu.Opening += delegate {
            var colors = new TrayColors();
            menu.BackColor = colors.ToolStripDropDownBackground;
            menu.Renderer = new TrayRenderer(colors, exit);
            TrayStyle.RoundWindow(menu.Handle);
        };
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
        status.Text = tray.Text = Name + " · 核心已退出";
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
                status.Text = Name + (message.hasAnomaly ? " · 存在异常" : " · 运行正常");
                string text = message.summaryText ?? Name;
                tray.Text = text.Length <= 63 ? text : text.Substring(0, 62) + "…";
                break;
            case "open_dir":
                OpenDirectory(message.path);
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
                status.Text = tray.Text = Name + " · 核心异常";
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

    private void OpenDirectory(string path)
    {
        // Shell automation and even Directory.Exists can block on a network path.
        var worker = new Thread(() => {
            try
            {
                if (!Directory.Exists(path))
                    Post(() => ShowError("目录不存在或无法访问。"));
                else ExplorerWindow.Open(Path.GetFullPath(path));
            }
            catch (Exception) { Post(() => ShowError("无法打开资源管理器，请检查系统设置。")); }
        }) { IsBackground = true };
        worker.SetApartmentState(ApartmentState.STA);
        worker.Start();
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
            menuFont.Dispose();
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
        using (var fill = new LinearGradientBrush(new Point(8, 6), new Point(56, 58),
            Color.FromArgb(91, 115, 245), Color.FromArgb(59, 79, 216)))
        using (var tile = TrayStyle.Rounded(new Rectangle(4, 4, 56, 56), 15))
        using (var layers = new Pen(Color.FromArgb(209, 197, 210, 255), 3.6f))
        using (var check = new Pen(Color.White, 5.2f))
        {
            g.SmoothingMode = SmoothingMode.AntiAlias;
            fill.WrapMode = WrapMode.TileFlipXY;
            g.FillPath(fill, tile);
            layers.StartCap = layers.EndCap = check.StartCap = check.EndCap = LineCap.Round;
            layers.LineJoin = check.LineJoin = LineJoin.Round;
            g.DrawLines(layers, new[] { new PointF(16, 26.5f), new PointF(32, 17), new PointF(43, 23.2f) });
            g.DrawLines(layers, new[] { new PointF(16, 37.5f), new PointF(32, 47), new PointF(48, 37.5f) });
            g.DrawLines(check, new[] { new PointF(20.5f, 31), new PointF(29.2f, 39.5f), new PointF(46, 21.5f) });
            if (warning)
            {
                g.FillEllipse(Brushes.White, 42, 0, 22, 22);
                using (var red = new SolidBrush(Color.FromArgb(225, 47, 67)))
                    g.FillEllipse(red, 45, 3, 16, 16);
            }
            IntPtr handle = image.GetHicon();
            try { return (Icon)Icon.FromHandle(handle).Clone(); }
            finally { DestroyIcon(handle); }
        }
    }

    [DllImport("user32.dll")]
    private static extern bool DestroyIcon(IntPtr handle);
}
