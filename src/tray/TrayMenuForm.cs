using System;
using System.Collections.Generic;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Text;
using System.Runtime.InteropServices;
using System.Windows.Forms;

internal sealed class TrayMenuForm : Form
{
    internal sealed class MenuEntry
    {
        public string Key;
        public string Label;
        public bool Danger;
        public bool SeparatorBefore;
        public Action Click;
        public Rectangle Bounds;
    }

    private readonly List<MenuEntry> entries = new List<MenuEntry>();
    private readonly string statusLabel;
    private readonly bool hasAnomaly;
    private readonly bool dark;
    private readonly float scale;
    private readonly Font titleFont, badgeFont, itemFont;
    private Rectangle headerRect;
    private readonly List<int> separatorYs = new List<int>();
    private int hovered = -1;
    private bool dismissed;

    protected override CreateParams CreateParams
    {
        get
        {
            var cp = base.CreateParams;
            const int WS_EX_TOOLWINDOW = 0x80;
            const int CS_DROPSHADOW = 0x20000;
            cp.ExStyle |= WS_EX_TOOLWINDOW;
            cp.ClassStyle |= CS_DROPSHADOW;
            return cp;
        }
    }

    public TrayMenuForm(string statusLabel, bool hasAnomaly, IEnumerable<MenuEntry> items)
    {
        this.statusLabel = statusLabel;
        this.hasAnomaly = hasAnomaly;
        this.dark = TrayStyle.IsDark();
        entries.AddRange(items);

        FormBorderStyle = FormBorderStyle.None;
        ShowInTaskbar = false;
        StartPosition = FormStartPosition.Manual;
        AutoScaleMode = AutoScaleMode.None;
        TopMost = true;
        DoubleBuffered = true;
        KeyPreview = true;
        Cursor = Cursors.Arrow;

        using (var g = CreateGraphics()) scale = g.DpiX / 96f;
        titleFont = new Font("Microsoft YaHei UI", Px(12), FontStyle.Bold, GraphicsUnit.Pixel);
        badgeFont = new Font("Microsoft YaHei UI", Px(11), FontStyle.Regular, GraphicsUnit.Pixel);
        itemFont = new Font("Microsoft YaHei UI", Px(13), FontStyle.Regular, GraphicsUnit.Pixel);
        BackColor = dark ? Color.FromArgb(32, 37, 49) : Color.FromArgb(252, 253, 255);

        LayoutMenu();
        PositionNearCursor();

        MouseMove += OnMove;
        MouseLeave += delegate { SetHovered(-1); };
        MouseUp += OnClickItem;
        Deactivate += delegate { Dismiss(); };
        KeyDown += OnKey;
    }

    private int Px(float v) { return (int)Math.Round(v * scale); }

    private void LayoutMenu()
    {
        int width = Px(234);
        int pad = Px(8);
        int innerW = width - 2 * pad;
        int y = pad;

        headerRect = new Rectangle(pad, y, innerW, Px(32));
        y = headerRect.Bottom + Px(5);
        separatorYs.Add(y);
        y += Px(6);

        int itemH = Px(34);
        foreach (var entry in entries)
        {
            if (entry.SeparatorBefore)
            {
                y += Px(4);
                separatorYs.Add(y);
                y += Px(6);
            }
            entry.Bounds = new Rectangle(pad, y, innerW, itemH);
            y += itemH + Px(2);
        }
        ClientSize = new Size(width, y - Px(2) + pad);
    }

    private void PositionNearCursor()
    {
        Point cursor = Cursor.Position;
        Rectangle area = Screen.FromPoint(cursor).WorkingArea;
        int margin = Px(8);
        int x = cursor.X - Width / 2;
        if (x + Width > area.Right - margin) x = area.Right - Width - margin;
        if (x < area.Left + margin) x = area.Left + margin;
        int y = cursor.Y - Height - Px(10);
        if (y < area.Top + margin) y = Math.Min(cursor.Y + Px(10), area.Bottom - Height - margin);
        if (y + Height > area.Bottom - margin) y = area.Bottom - Height - margin;
        Location = new Point(x, y);
    }

    protected override void OnHandleCreated(EventArgs e)
    {
        base.OnHandleCreated(e);
        TrayStyle.RoundWindow(Handle);
    }

    protected override void OnShown(EventArgs e)
    {
        base.OnShown(e);
        SetForegroundWindow(Handle);
        Activate();
    }

    private void SetHovered(int index)
    {
        if (hovered == index) return;
        hovered = index;
        Cursor = hovered >= 0 ? Cursors.Hand : Cursors.Arrow;
        Invalidate();
    }

    private void OnMove(object sender, MouseEventArgs e)
    {
        for (int i = 0; i < entries.Count; i++)
        {
            if (entries[i].Bounds.Contains(e.Location)) { SetHovered(i); return; }
        }
        SetHovered(-1);
    }

    private void OnClickItem(object sender, MouseEventArgs e)
    {
        if (e.Button != MouseButtons.Left) return;
        for (int i = 0; i < entries.Count; i++)
        {
            if (entries[i].Bounds.Contains(e.Location))
            {
                Trigger(i);
                return;
            }
        }
    }

    private void OnKey(object sender, KeyEventArgs e)
    {
        if (e.KeyCode == Keys.Escape) { Dismiss(); return; }
        if (e.KeyCode == Keys.Down) { SetHovered((hovered + 1) % entries.Count); e.Handled = true; }
        else if (e.KeyCode == Keys.Up) { SetHovered(hovered <= 0 ? entries.Count - 1 : hovered - 1); e.Handled = true; }
        else if (e.KeyCode == Keys.Enter && hovered >= 0) { Trigger(hovered); e.Handled = true; }
    }

    private void Trigger(int index)
    {
        var action = entries[index].Click;
        Dismiss();
        if (action != null) action();
    }

    private void Dismiss()
    {
        if (dismissed) return;
        dismissed = true;
        Close();
    }

    protected override void OnPaint(PaintEventArgs e)
    {
        var g = e.Graphics;
        g.SmoothingMode = SmoothingMode.AntiAlias;
        g.TextRenderingHint = TextRenderingHint.ClearTypeGridFit;

        Color borderColor = dark ? Color.FromArgb(56, 65, 84) : Color.FromArgb(219, 226, 238);
        Color sepColor = dark ? Color.FromArgb(49, 57, 74) : Color.FromArgb(230, 235, 244);
        Color textColor = dark ? Color.FromArgb(236, 241, 250) : Color.FromArgb(27, 35, 54);
        Color mutedColor = dark ? Color.FromArgb(156, 170, 196) : Color.FromArgb(100, 114, 140);
        Color hoverBg = dark ? Color.FromArgb(49, 59, 82) : Color.FromArgb(236, 241, 255);
        Color dangerBg = dark ? Color.FromArgb(78, 36, 44) : Color.FromArgb(253, 236, 238);
        Color dangerFg = dark ? Color.FromArgb(255, 145, 158) : Color.FromArgb(198, 40, 57);
        Color dotColor = hasAnomaly
            ? (dark ? Color.FromArgb(248, 113, 113) : Color.FromArgb(225, 29, 72))
            : (dark ? Color.FromArgb(52, 211, 153) : Color.FromArgb(16, 185, 129));
        Color badgeBg = hasAnomaly
            ? (dark ? Color.FromArgb(68, 33, 40) : Color.FromArgb(254, 226, 226))
            : (dark ? Color.FromArgb(24, 58, 52) : Color.FromArgb(220, 252, 231));
        Color badgeFg = hasAnomaly
            ? (dark ? Color.FromArgb(252, 165, 165) : Color.FromArgb(185, 28, 28))
            : (dark ? Color.FromArgb(110, 231, 183) : Color.FromArgb(6, 122, 85));

        using (var borderPen = new Pen(borderColor))
            g.DrawRectangle(borderPen, 0, 0, Width - 1, Height - 1);

        // Header: status dot + title + compact status badge
        int dotSize = Px(7);
        int dotX = headerRect.Left + Px(10);
        int dotY = headerRect.Top + (headerRect.Height - dotSize) / 2;
        using (var dotBrush = new SolidBrush(dotColor))
            g.FillEllipse(dotBrush, dotX, dotY, dotSize, dotSize);

        Size badgeSize = TextRenderer.MeasureText(statusLabel, badgeFont);
        int pillW = badgeSize.Width + Px(8);
        int pillH = Px(20);
        var pillRect = new Rectangle(headerRect.Right - pillW - Px(6), headerRect.Top + (headerRect.Height - pillH) / 2, pillW, pillH);
        using (var pillPath = TrayStyle.Rounded(pillRect, Px(10)))
        using (var pillBrush = new SolidBrush(badgeBg))
            g.FillPath(pillBrush, pillPath);
        TextRenderer.DrawText(g, statusLabel, badgeFont, pillRect, badgeFg,
            TextFormatFlags.HorizontalCenter | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPadding);

        var titleRect = new Rectangle(dotX + dotSize + Px(8), headerRect.Top, pillRect.Left - (dotX + dotSize + Px(12)), headerRect.Height);
        TextRenderer.DrawText(g, "Agent Checkin", titleFont, titleRect, mutedColor,
            TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.EndEllipsis | TextFormatFlags.NoPrefix);

        // Separators
        using (var sepPen = new Pen(sepColor))
        {
            int inset = Px(14);
            foreach (int sy in separatorYs)
                g.DrawLine(sepPen, inset, sy, Width - inset, sy);
        }

        // Items
        for (int i = 0; i < entries.Count; i++)
        {
            var entry = entries[i];
            bool active = (i == hovered);
            if (active)
            {
                using (var path = TrayStyle.Rounded(entry.Bounds, Px(7)))
                using (var bg = new SolidBrush(entry.Danger ? dangerBg : hoverBg))
                    g.FillPath(bg, path);
            }
            Color fg = active && entry.Danger ? dangerFg : textColor;
            Color iconColor = active && entry.Danger ? dangerFg : (active ? textColor : mutedColor);
            int iconSize = Px(15);
            int iconX = entry.Bounds.Left + Px(12);
            int iconY = entry.Bounds.Top + (entry.Bounds.Height - iconSize) / 2;
            DrawGlyph(g, entry.Key, new RectangleF(iconX, iconY, iconSize, iconSize), iconColor);

            var textRect = new Rectangle(iconX + iconSize + Px(10), entry.Bounds.Top,
                entry.Bounds.Right - (iconX + iconSize + Px(18)), entry.Bounds.Height);
            TextRenderer.DrawText(g, entry.Label, itemFont, textRect, fg,
                TextFormatFlags.Left | TextFormatFlags.VerticalCenter | TextFormatFlags.NoPrefix);
        }
    }

    private void DrawGlyph(Graphics g, string key, RectangleF r, Color color)
    {
        float stroke = Math.Max(1.35f, 1.5f * scale);
        using (var pen = new Pen(color, stroke) { StartCap = LineCap.Round, EndCap = LineCap.Round, LineJoin = LineJoin.Round })
        {
            float x = r.X, y = r.Y, w = r.Width, h = r.Height;
            if (key == "console")
            {
                using (var box = TrayStyle.Rounded(Rectangle.Round(new RectangleF(x + 1, y + 1.5f, w - 2, h - 3)), Math.Max(2, Px(2.5f))))
                    g.DrawPath(pen, box);
                g.DrawLine(pen, x + 2, y + h * 0.38f, x + w - 2, y + h * 0.38f);
            }
            else if (key == "checkin")
            {
                g.DrawPolygon(pen, new[] {
                    new PointF(x + w * 0.25f, y + h * 0.16f),
                    new PointF(x + w * 0.84f, y + h * 0.50f),
                    new PointF(x + w * 0.25f, y + h * 0.84f)
                });
            }
            else if (key == "folder")
            {
                g.DrawLines(pen, new[] {
                    new PointF(x + 1, y + h * 0.24f),
                    new PointF(x + w * 0.40f, y + h * 0.24f),
                    new PointF(x + w * 0.52f, y + h * 0.36f),
                    new PointF(x + w - 1, y + h * 0.36f),
                    new PointF(x + w - 1, y + h * 0.82f),
                    new PointF(x + 1, y + h * 0.82f),
                    new PointF(x + 1, y + h * 0.24f)
                });
            }
            else if (key == "exit")
            {
                g.DrawArc(pen, x + w * 0.16f, y + h * 0.20f, w * 0.68f, h * 0.68f, -52, 284);
                g.DrawLine(pen, x + w * 0.50f, y + h * 0.10f, x + w * 0.50f, y + h * 0.48f);
            }
        }
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            titleFont.Dispose();
            badgeFont.Dispose();
            itemFont.Dispose();
        }
        base.Dispose(disposing);
    }

    [DllImport("user32.dll")]
    private static extern bool SetForegroundWindow(IntPtr hWnd);
}
