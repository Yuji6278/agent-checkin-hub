using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Runtime.InteropServices;
using System.Windows.Forms;
using Microsoft.Win32;

internal static class TrayStyle
{
    public static bool IsDark()
    {
        try
        {
            object value = Registry.GetValue(
                @"HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Themes\Personalize",
                "AppsUseLightTheme", 1);
            return Object.Equals(value, 0);
        }
        catch (System.Security.SecurityException) { return false; }
        catch (UnauthorizedAccessException) { return false; }
        catch (System.IO.IOException) { return false; }
    }

    [DllImport("dwmapi.dll")]
    private static extern int DwmSetWindowAttribute(IntPtr hwnd, int attribute, ref int value, int size);

    public static void RoundWindow(IntPtr hwnd)
    {
        int round = 2;
        try { DwmSetWindowAttribute(hwnd, 33, ref round, sizeof(int)); }
        catch (DllNotFoundException) { }
        catch (EntryPointNotFoundException) { }
    }

    public static GraphicsPath Rounded(Rectangle r, int radius)
    {
        int d = 2 * radius;
        var path = new GraphicsPath();
        path.AddArc(r.Left, r.Top, d, d, 180, 90);
        path.AddArc(r.Right - d, r.Top, d, d, 270, 90);
        path.AddArc(r.Right - d, r.Bottom - d, d, d, 0, 90);
        path.AddArc(r.Left, r.Bottom - d, d, d, 90, 90);
        path.CloseFigure();
        return path;
    }
}

internal sealed class TrayColors : ProfessionalColorTable
{
    public readonly bool Dark = TrayStyle.IsDark();
    public Color Text { get { return Dark ? Color.WhiteSmoke : Color.FromArgb(32, 38, 52); } }
    public Color Muted { get { return Dark ? Color.FromArgb(174, 188, 215) : Color.FromArgb(82, 98, 132); } }
    public Color Danger { get { return Dark ? Color.FromArgb(85, 40, 48) : Color.FromArgb(255, 231, 234); } }
    public override Color ToolStripDropDownBackground { get { return Dark ? Color.FromArgb(29, 34, 45) : Color.White; } }
    public override Color MenuItemSelected { get { return Dark ? Color.FromArgb(51, 61, 85) : Color.FromArgb(235, 239, 255); } }
    public override Color MenuBorder { get { return Dark ? Color.FromArgb(62, 70, 86) : Color.FromArgb(222, 227, 238); } }
}

internal sealed class TrayRenderer : ToolStripProfessionalRenderer
{
    private readonly TrayColors colors;
    private readonly ToolStripItem exit;

    public TrayRenderer(TrayColors colors, ToolStripItem exit) : base(colors)
    {
        this.colors = colors;
        this.exit = exit;
        RoundedEdges = false;
    }

    protected override void OnRenderMenuItemBackground(ToolStripItemRenderEventArgs e)
    {
        if (!e.Item.Enabled || !e.Item.Selected) return;
        int inset = Math.Max(2, e.Item.Height / 8);
        var rect = new Rectangle(inset, 1, e.Item.Width - 2 * inset, e.Item.Height - 2);
        var previous = e.Graphics.SmoothingMode;
        e.Graphics.SmoothingMode = SmoothingMode.AntiAlias;
        using (var path = TrayStyle.Rounded(rect, inset + 1))
        using (var brush = new SolidBrush(e.Item == exit ? colors.Danger : colors.MenuItemSelected))
            e.Graphics.FillPath(brush, path);
        e.Graphics.SmoothingMode = previous;
    }

    protected override void OnRenderItemText(ToolStripItemTextRenderEventArgs e)
    {
        Color color = e.Item.Enabled ? colors.Text : colors.Muted;
        if (e.Item == exit && exit.Selected) color = colors.Dark ? Color.LightPink : Color.Firebrick;
        TextRenderer.DrawText(e.Graphics, e.Text, e.TextFont, e.TextRectangle, color, e.TextFormat);
    }

    protected override void OnRenderSeparator(ToolStripSeparatorRenderEventArgs e)
    {
        int y = e.Item.Height / 2, inset = e.Item.Font.Height;
        using (var pen = new Pen(colors.MenuBorder))
            e.Graphics.DrawLine(pen, inset, y, e.Item.Width - inset, y);
    }
}
