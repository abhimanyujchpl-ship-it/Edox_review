using System.Drawing;
using System.Text;

namespace TallyCollector;

internal sealed class MainForm : Form
{
    private readonly CollectorService _service;
    private readonly Label _statusValue = new();
    private readonly Label _messageValue = new();
    private readonly Label _jobValue = new();
    private readonly Label _runValue = new();
    private readonly Label _processedValue = new();
    private readonly Label _failedValue = new();
    private readonly Label _heartbeatValue = new();
    private readonly RichTextBox _logs = new();
    private readonly NotifyIcon _trayIcon = new();
    private int _renderedLogCount;

    public MainForm(CollectorService service)
    {
        _service = service;
        _service.StateChanged += HandleStateChanged;

        Text = "Tally Collector V2";
        StartPosition = FormStartPosition.CenterScreen;
        MinimumSize = new Size(860, 560);
        Size = new Size(980, 680);
        BackColor = Color.FromArgb(237, 247, 255);

        FormClosing += OnFormClosing;
        Resize += OnResize;
        Shown += OnShown;

        var root = new TableLayoutPanel
        {
            Dock = DockStyle.Fill,
            Padding = new Padding(18),
            RowCount = 4,
            ColumnCount = 1,
            BackColor = BackColor,
        };
        root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        root.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        Controls.Add(root);

        root.Controls.Add(BuildHeader(), 0, 0);
        root.Controls.Add(BuildMetricRow(), 0, 1);
        root.Controls.Add(BuildMessagePanel(), 0, 2);
        root.Controls.Add(BuildLogsPanel(), 0, 3);

        _trayIcon.Text = "Tally Collector V2";
        _trayIcon.Icon = SystemIcons.Application;
        _trayIcon.Visible = true;
        _trayIcon.DoubleClick += (_, _) => ShowFromTray();
        _trayIcon.MouseClick += (_, e) =>
        {
            if (e.Button == MouseButtons.Left)
            {
                ShowFromTray();
            }
        };
        _trayIcon.ContextMenuStrip = BuildTrayMenu();

        RefreshView();
    }

    private Control BuildHeader()
    {
        var panel = CardPanel();
        panel.Padding = new Padding(22, 18, 22, 18);
        panel.Height = 112;

        var title = new Label
        {
            Text = "Tally Collector V2",
            Font = new Font("Segoe UI Semibold", 22, FontStyle.Bold),
            ForeColor = Color.FromArgb(15, 23, 42),
            AutoSize = true,
            Location = new Point(18, 18),
        };
        panel.Controls.Add(title);

        var subtitle = new Label
        {
            Text = "Local sync agent for pulling Tally masters and vouchers into the backend",
            Font = new Font("Segoe UI", 10),
            ForeColor = Color.FromArgb(71, 85, 105),
            AutoSize = true,
            Location = new Point(20, 60),
        };
        panel.Controls.Add(subtitle);

        var statusBadge = new Panel
        {
            Size = new Size(160, 42),
            BackColor = Color.FromArgb(219, 234, 254),
            Location = new Point(770, 28),
            Anchor = AnchorStyles.Top | AnchorStyles.Right,
        };
        statusBadge.Paint += (_, e) =>
        {
            using var pen = new Pen(Color.FromArgb(191, 219, 254));
            e.Graphics.DrawRectangle(pen, 0, 0, statusBadge.Width - 1, statusBadge.Height - 1);
        };
        panel.Controls.Add(statusBadge);

        _statusValue.Text = "IDLE";
        _statusValue.Font = new Font("Segoe UI Semibold", 12, FontStyle.Bold);
        _statusValue.ForeColor = Color.FromArgb(15, 23, 42);
        _statusValue.AutoSize = false;
        _statusValue.Dock = DockStyle.Fill;
        _statusValue.TextAlign = ContentAlignment.MiddleCenter;
        statusBadge.Controls.Add(_statusValue);

        return panel;
    }

    private Control BuildMetricRow()
    {
        var row = new TableLayoutPanel
        {
            Dock = DockStyle.Top,
            Height = 110,
            ColumnCount = 5,
            Margin = new Padding(0, 14, 0, 14),
        };
        for (var i = 0; i < 5; i++)
        {
            row.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 20));
        }

        row.Controls.Add(BuildMetricCard("Job ID", _jobValue), 0, 0);
        row.Controls.Add(BuildMetricCard("Run ID", _runValue), 1, 0);
        row.Controls.Add(BuildMetricCard("Processed", _processedValue), 2, 0);
        row.Controls.Add(BuildMetricCard("Failed", _failedValue), 3, 0);
        row.Controls.Add(BuildMetricCard("Heartbeat", _heartbeatValue), 4, 0);
        return row;
    }

    private Control BuildMessagePanel()
    {
        var panel = CardPanel();
        panel.Height = 96;
        panel.Padding = new Padding(18, 14, 18, 14);

        var label = new Label
        {
            Text = "Current Activity",
            Font = new Font("Segoe UI Semibold", 11, FontStyle.Bold),
            ForeColor = Color.FromArgb(15, 23, 42),
            AutoSize = true,
            Location = new Point(16, 10),
        };
        panel.Controls.Add(label);

        _messageValue.Font = new Font("Segoe UI", 11);
        _messageValue.ForeColor = Color.FromArgb(30, 41, 59);
        _messageValue.AutoSize = false;
        _messageValue.Location = new Point(18, 36);
        _messageValue.Size = new Size(900, 38);
        panel.Controls.Add(_messageValue);

        return panel;
    }

    private Control BuildLogsPanel()
    {
        var panel = CardPanel();
        panel.Padding = new Padding(18, 14, 18, 18);
        panel.Dock = DockStyle.Fill;

        var label = new Label
        {
            Text = "Live Logs",
            Font = new Font("Segoe UI Semibold", 11, FontStyle.Bold),
            ForeColor = Color.FromArgb(15, 23, 42),
            AutoSize = true,
            Location = new Point(16, 12),
        };
        panel.Controls.Add(label);

        _logs.ReadOnly = true;
        _logs.BorderStyle = BorderStyle.FixedSingle;
        _logs.BackColor = Color.FromArgb(248, 250, 252);
        _logs.ForeColor = Color.FromArgb(15, 23, 42);
        _logs.Font = new Font("Consolas", 10);
        _logs.Location = new Point(18, 40);
        _logs.Anchor = AnchorStyles.Top | AnchorStyles.Bottom | AnchorStyles.Left | AnchorStyles.Right;
        _logs.Size = new Size(910, 420);
        panel.Controls.Add(_logs);

        panel.Resize += (_, _) =>
        {
            _logs.Size = new Size(panel.ClientSize.Width - 36, panel.ClientSize.Height - 58);
        };

        return panel;
    }

    private Control BuildMetricCard(string title, Label valueLabel)
    {
        var panel = CardPanel();
        panel.Margin = new Padding(0, 0, 12, 0);
        panel.Padding = new Padding(14);
        panel.Dock = DockStyle.Fill;

        var titleLabel = new Label
        {
            Text = title,
            Font = new Font("Segoe UI", 10),
            ForeColor = Color.FromArgb(100, 116, 139),
            AutoSize = true,
            Location = new Point(14, 14),
        };
        panel.Controls.Add(titleLabel);

        valueLabel.Text = "-";
        valueLabel.Font = new Font("Segoe UI Semibold", 18, FontStyle.Bold);
        valueLabel.ForeColor = Color.FromArgb(15, 23, 42);
        valueLabel.AutoSize = true;
        valueLabel.Location = new Point(14, 44);
        panel.Controls.Add(valueLabel);

        return panel;
    }

    private ContextMenuStrip BuildTrayMenu()
    {
        var menu = new ContextMenuStrip();
        menu.Items.Add("Show Progress", null, (_, _) => ShowFromTray());
        menu.Items.Add("Hide To Tray", null, (_, _) => HideToTray());
        menu.Items.Add("-");
        menu.Items.Add("Exit", null, (_, _) =>
        {
            _trayIcon.Visible = false;
            _service.Stop();
            Close();
        });
        return menu;
    }

    private Panel CardPanel()
    {
        return new Panel
        {
            BackColor = Color.White,
            Margin = new Padding(0),
            BorderStyle = BorderStyle.FixedSingle,
            Dock = DockStyle.Top,
        };
    }

    private void HandleStateChanged()
    {
        if (IsDisposed)
        {
            return;
        }

        if (InvokeRequired)
        {
            BeginInvoke(RefreshView);
            return;
        }

        RefreshView();
    }

    private void RefreshView()
    {
        var state = _service.State;
        _statusValue.Text = (state.Status ?? "-").ToUpperInvariant();
        _messageValue.Text = state.Message ?? "-";
        _jobValue.Text = state.JobId?.ToString() ?? "-";
        _runValue.Text = state.RunId?.ToString() ?? "-";
        _processedValue.Text = $"{state.Processed:N0}";
        _failedValue.Text = $"{state.Failed:N0}";
        _heartbeatValue.Text = state.LastHeartbeat ?? "-";

        var lines = _service.GetLogs();
        if (lines.Count < _renderedLogCount)
        {
            _logs.Clear();
            _renderedLogCount = 0;
        }

        if (lines.Count > _renderedLogCount)
        {
            var builder = new StringBuilder();
            for (var i = _renderedLogCount; i < lines.Count; i++)
            {
                if (builder.Length > 0)
                {
                    builder.AppendLine();
                }
                builder.Append(lines[i]);
            }

            if (builder.Length > 0)
            {
                if (_logs.TextLength > 0)
                {
                    _logs.AppendText(Environment.NewLine);
                }
                _logs.AppendText(builder.ToString());
                _logs.SelectionStart = _logs.TextLength;
                _logs.ScrollToCaret();
            }

            _renderedLogCount = lines.Count;
        }
    }

    private void OnResize(object? sender, EventArgs e)
    {
        if (WindowState == FormWindowState.Minimized)
        {
            HideToTray();
        }
    }

    private void OnShown(object? sender, EventArgs e)
    {
        // Ensure first launch opens foreground window instead of appearing only in tray.
        WindowState = FormWindowState.Normal;
        ShowInTaskbar = true;
        Activate();
    }

    private void OnFormClosing(object? sender, FormClosingEventArgs e)
    {
        if (e.CloseReason == CloseReason.UserClosing)
        {
            e.Cancel = true;
            HideToTray();
        }
    }

    private void HideToTray()
    {
        Hide();
        ShowInTaskbar = false;
        _trayIcon.ShowBalloonTip(1500, "Tally Collector V2", "Collector is still running in the system tray.", ToolTipIcon.Info);
    }

    public void ShowFromTray()
    {
        Show();
        ShowInTaskbar = true;
        WindowState = FormWindowState.Normal;
        Activate();
    }

    protected override void Dispose(bool disposing)
    {
        if (disposing)
        {
            _trayIcon.Visible = false;
            _trayIcon.Dispose();
            _service.StateChanged -= HandleStateChanged;
        }
        base.Dispose(disposing);
    }
}
