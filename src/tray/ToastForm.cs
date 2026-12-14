using System;
using System.Drawing;
using System.Windows.Forms;

internal sealed class ToastForm : Form
{
    private readonly Timer timer = new Timer();
    private readonly Color accent, border;
    private readonly int stripe;
    private readonly Font heading, body, caption;

    protected override bool ShowWithoutActivation { get { return true; } }
    protected override CreateParams CreateParams
    {
        get
        {
            var parameters = base.CreateParams;
            const int NoActivate = 0x08000000, ToolWindow = 0x80;
            parameters.ExStyle |= NoActivate | ToolWindow;
            return parameters;
        }
    }

    public ToastForm(CoreMessage message, Action<string> open)
    {
        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        AutoScaleMode = AutoScaleMode.None;
        TopMost = true;
        DoubleBuffered = true;
        bool error = message.level == "error";
        bool dark = TrayStyle.IsDark();
        if (dark)
        {
            BackColor = error ? Color.FromArgb(42, 21, 25) : Color.FromArgb(24, 30, 40);
            accent = error ? Color.FromArgb(255, 140, 151) : Color.FromArgb(119, 219, 183);
            border = error ? Color.FromArgb(224, 82, 99) : Color.FromArgb(59, 73, 94);
        }
        else
        {
            BackColor = error ? Color.FromArgb(255, 244, 245) : Color.White;
            accent = error ? Color.FromArgb(172, 24, 42) : Color.FromArgb(3, 160, 110);
            border = error ? Color.Crimson : Color.FromArgb(208, 222, 220);
        }
        Rectangle area = Screen.PrimaryScreen.WorkingArea;
        Location = area.Location;
        float scale;
        using (var graphics = CreateGraphics()) scale = graphics.DpiX / 96f;
        Func<int, int> px = value => (int)Math.Round(value * scale);
        heading = new Font("Microsoft YaHei UI", px(17), FontStyle.Bold, GraphicsUnit.Pixel);
        body = new Font("Microsoft YaHei UI", px(14), FontStyle.Regular, GraphicsUnit.Pixel);
        caption = new Font("Microsoft YaHei UI", px(12), FontStyle.Regular, GraphicsUnit.Pixel);
        stripe = px(error ? 6 : 4);
        int margin = px(16);
        int width = Math.Min(px(384), area.Width - 2 * margin);
        int left = px(22);
        int textWidth = width - left - margin;
        var title = new Label {
            Text = message.title, Font = heading, UseMnemonic = false, AutoEllipsis = true,
            Bounds = new Rectangle(left, px(14), textWidth - px(30), px(28)),
            ForeColor = error ? accent : dark ? Color.WhiteSmoke : Color.FromArgb(20, 51, 60)
        };
        string lines = String.Join(Environment.NewLine, message.lines ?? new string[0]);
        int height = TextRenderer.MeasureText(lines, body, new Size(textWidth, Int32.MaxValue),
            TextFormatFlags.WordBreak | TextFormatFlags.NoPrefix).Height + px(6);
        height = Math.Min(Math.Max(px(24), height), Math.Max(px(24), area.Height - px(128)));
        var summary = new Label {
            Text = lines, Font = body, UseMnemonic = false, AutoEllipsis = true,
            Bounds = new Rectangle(left, px(48), textWidth, height),
            ForeColor = dark ? (error ? Color.FromArgb(255, 210, 217) : Color.FromArgb(207, 217, 232))
                : error ? Color.FromArgb(115, 30, 42) : Color.FromArgb(62, 85, 94)
        };
        var close = new Label {
            Text = "×", AccessibleName = "关闭", Font = heading, Cursor = Cursors.Hand,
            ForeColor = error ? accent : dark ? Color.LightSteelBlue : Color.SlateGray, TextAlign = ContentAlignment.MiddleCenter,
            Bounds = new Rectangle(width - px(40), px(6), px(34), px(34))
        };
        close.MouseClick += delegate(object sender, MouseEventArgs e) {
            if (e.Button == MouseButtons.Left) Close();
        };
        Controls.AddRange(new Control[] { title, summary, close });
        int bottom = summary.Bottom;
        if (open != null && !String.IsNullOrEmpty(message.detailUrl))
        {
            var hint = new Label {
                Text = "点击查看详情", Font = caption,
                ForeColor = error ? accent : dark ? Color.LightSteelBlue : Color.FromArgb(76, 96, 145),
                Bounds = new Rectangle(left, bottom + px(6), textWidth, px(20))
            };
            Controls.Add(hint);
            bottom = hint.Bottom;
            Cursor = Cursors.Hand;
            MouseEventHandler details = delegate(object sender, MouseEventArgs e) {
                if (e.Button != MouseButtons.Left) return;
                open(message.detailUrl);
                Close();
            };
            MouseClick += details;
            hint.MouseClick += details;
            title.MouseClick += details;
            summary.MouseClick += details;
        }
        ClientSize = new Size(width, bottom + px(14));
        Location = new Point(area.Left + margin, area.Bottom - Height - margin);
        int seconds = message.durationSeconds > 0 ? message.durationSeconds : (error ? 45 : 12);
        timer.Interval = Math.Min(seconds, Int32.MaxValue / 1000) * 1000;
        timer.Tick += delegate { Close(); };
        VisibleChanged += delegate { timer.Enabled = Visible; };
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        TrayStyle.RoundWindow(Handle);
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        base.OnPaint(e);
        using (var pen = new Pen(border))
        using (var brush = new SolidBrush(accent))
        {
            e.Graphics.DrawRectangle(pen, 0, 0, Width - 1, Height - 1);
            e.Graphics.FillRectangle(brush, 0, 0, stripe, Height);
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            timer.Dispose();
            heading.Dispose();
            body.Dispose();
            caption.Dispose();
        }
        base.Dispose(disposing);
    }
}
