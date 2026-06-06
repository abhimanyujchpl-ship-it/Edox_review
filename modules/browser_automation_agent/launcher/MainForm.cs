using System.Drawing;
using System.Text;

namespace EdoxBrowserAutomationAgent;

internal sealed class MainForm : Form
{
    private readonly AgentService _service;
    private readonly Label _statusValue = new();
    private readonly Label _agentValue = new();
    private readonly Label _jobsValue = new();
    private readonly Label _errorsValue = new();
    private readonly Label _lastEventValue = new();
    private readonly Label _messageValue = new();
    private readonly TextBox _apiBaseBox = new();
    private readonly TextBox _agentIdBox = new();
    private readonly TextBox _tokenBox = new();
    private readonly TextBox _pairingBox = new();
    private readonly Button _startButton = new();
    private readonly Button _stopButton = new();
    private readonly Button _saveButton = new();
    private readonly RichTextBox _logs = new();
    private readonly NotifyIcon _trayIcon = new();
    private int _renderedLogCount;
    private bool _exitRequested;

    public MainForm(AgentService service)
    {
        _service = service;
        _service.StateChanged += HandleStateChanged;

        Text = "Edox Browser Automation Agent";
        StartPosition = FormStartPosition.CenterScreen;
        MinimumSize = new Size(900, 620);
        Size = new Size(1040, 760);
        BackColor = Color.FromArgb(238, 244, 248);

        FormClosing += OnFormClosing;
        Resize += OnResize;
        Shown += OnShown;

        var root = new TableLayoutPanel
        {
            Dock = DockStyle.Fill,
            Padding = new Padding(18),
            RowCount = 5,
            ColumnCount = 1,
            BackColor = BackColor,
        };
        root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        root.RowStyles.Add(new RowStyle(SizeType.AutoSize));
        root.RowStyles.Add(new RowStyle(SizeType.Percent, 100));
        Controls.Add(root);

        root.Controls.Add(BuildHeader(), 0, 0);
        root.Controls.Add(BuildSettingsPanel(), 0, 1);
        root.Controls.Add(BuildMetricRow(), 0, 2);
        root.Controls.Add(BuildMessagePanel(), 0, 3);
        root.Controls.Add(BuildLogsPanel(), 0, 4);

        _trayIcon.Text = "Edox Browser Automation Agent";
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

        LoadConfigToFields();
        RefreshView();
    }

    private Control BuildHeader()
    {
        var panel = CardPanel();
        panel.Padding = new Padding(22, 18, 22, 18);
        panel.Height = 112;

        var title = new Label
        {
            Text = "Edox Browser Automation Agent",
            Font = new Font("Segoe UI Semibold", 22, FontStyle.Bold),
            ForeColor = Color.FromArgb(15, 23, 42),
            AutoSize = true,
            Location = new Point(18, 18),
        };
        panel.Controls.Add(title);

        var subtitle = new Label
        {
            Text = "Local browser automation worker for GST, TRACES, and Income Tax portals",
            Font = new Font("Segoe UI", 10),
            ForeColor = Color.FromArgb(71, 85, 105),
            AutoSize = true,
            Location = new Point(20, 60),
        };
        panel.Controls.Add(subtitle);

        var statusBadge = new Panel
        {
            Size = new Size(170, 42),
            BackColor = Color.FromArgb(220, 252, 231),
            Location = new Point(810, 28),
            Anchor = AnchorStyles.Top | AnchorStyles.Right,
        };
        statusBadge.Paint += (_, e) =>
        {
            using var pen = new Pen(Color.FromArgb(187, 247, 208));
            e.Graphics.DrawRectangle(pen, 0, 0, statusBadge.Width - 1, statusBadge.Height - 1);
        };
        panel.Controls.Add(statusBadge);

        _statusValue.Text = "STOPPED";
        _statusValue.Font = new Font("Segoe UI Semibold", 12, FontStyle.Bold);
        _statusValue.ForeColor = Color.FromArgb(15, 23, 42);
        _statusValue.AutoSize = false;
        _statusValue.Dock = DockStyle.Fill;
        _statusValue.TextAlign = ContentAlignment.MiddleCenter;
        statusBadge.Controls.Add(_statusValue);

        return panel;
    }

    private Control BuildSettingsPanel()
    {
        var panel = CardPanel();
        panel.Height = 164;
        panel.Padding = new Padding(18, 14, 18, 14);
        panel.Margin = new Padding(0, 14, 0, 0);

        AddField(panel, "API Base URL", _apiBaseBox, 18, 32, 500);
        AddField(panel, "Agent ID", _agentIdBox, 540, 32, 415);
        AddField(panel, "Agent Token", _tokenBox, 18, 92, 500);
        AddField(panel, "Pairing Code", _pairingBox, 540, 92, 180);

        _saveButton.Text = "Save";
        _saveButton.Size = new Size(90, 34);
        _saveButton.Location = new Point(730, 91);
        _saveButton.Click += (_, _) => SaveSettingsOnly();
        panel.Controls.Add(_saveButton);

        _startButton.Text = "Start";
        _startButton.Size = new Size(90, 34);
        _startButton.Location = new Point(820, 91);
        _startButton.Click += (_, _) => StartAgent();
        panel.Controls.Add(_startButton);

        _stopButton.Text = "Stop";
        _stopButton.Size = new Size(90, 34);
        _stopButton.Location = new Point(910, 91);
        _stopButton.Click += (_, _) => _service.Stop();
        panel.Controls.Add(_stopButton);

        return panel;
    }

    private static void AddField(Control parent, string labelText, TextBox textBox, int x, int y, int width)
    {
        var label = new Label
        {
            Text = labelText,
            Font = new Font("Segoe UI", 9),
            ForeColor = Color.FromArgb(71, 85, 105),
            AutoSize = true,
            Location = new Point(x, y - 22),
        };
        parent.Controls.Add(label);

        textBox.Font = new Font("Segoe UI", 10);
        textBox.Location = new Point(x, y);
        textBox.Size = new Size(width, 28);
        parent.Controls.Add(textBox);
    }

    private Control BuildMetricRow()
    {
        var row = new TableLayoutPanel
        {
            Dock = DockStyle.Top,
            Height = 104,
            ColumnCount = 4,
            Margin = new Padding(0, 14, 0, 14),
        };
        for (var i = 0; i < 4; i++)
        {
            row.ColumnStyles.Add(new ColumnStyle(SizeType.Percent, 25));
        }

        row.Controls.Add(BuildMetricCard("Agent ID", _agentValue), 0, 0);
        row.Controls.Add(BuildMetricCard("Jobs Seen", _jobsValue), 1, 0);
        row.Controls.Add(BuildMetricCard("Errors", _errorsValue), 2, 0);
        row.Controls.Add(BuildMetricCard("Last Event", _lastEventValue), 3, 0);
        return row;
    }

    private Control BuildMessagePanel()
    {
        var panel = CardPanel();
        panel.Height = 92;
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
        _messageValue.Size = new Size(950, 38);
        _messageValue.Anchor = AnchorStyles.Top | AnchorStyles.Left | AnchorStyles.Right;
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
        _logs.Size = new Size(970, 350);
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
        valueLabel.Font = new Font("Segoe UI Semibold", 15, FontStyle.Bold);
        valueLabel.ForeColor = Color.FromArgb(15, 23, 42);
        valueLabel.AutoSize = false;
        valueLabel.Location = new Point(14, 44);
        valueLabel.Size = new Size(210, 34);
        valueLabel.AutoEllipsis = true;
        panel.Controls.Add(valueLabel);

        return panel;
    }

    private ContextMenuStrip BuildTrayMenu()
    {
        var menu = new ContextMenuStrip();
        menu.Items.Add("Show", null, (_, _) => ShowFromTray());
        menu.Items.Add("Start", null, (_, _) => StartAgent());
        menu.Items.Add("Stop", null, (_, _) => _service.Stop());
        menu.Items.Add("-");
        menu.Items.Add("Exit", null, (_, _) =>
        {
            _exitRequested = true;
            _trayIcon.Visible = false;
            _service.Stop();
            Close();
        });
        return menu;
    }

    private static Panel CardPanel()
    {
        return new Panel
        {
            BackColor = Color.White,
            Margin = new Padding(0),
            BorderStyle = BorderStyle.FixedSingle,
            Dock = DockStyle.Top,
        };
    }

    private void LoadConfigToFields()
    {
        var config = _service.Config;
        _apiBaseBox.Text = config.ApiBaseUrl;
        _agentIdBox.Text = config.AgentId;
        _tokenBox.Text = config.AgentToken;
        _pairingBox.Text = config.PairingCode;
    }

    private AgentConfig ReadConfigFromFields()
    {
        return new AgentConfig
        {
            AgentId = _agentIdBox.Text,
            ApiBaseUrl = _apiBaseBox.Text,
            AgentToken = _tokenBox.Text,
            PairingCode = _pairingBox.Text,
            ConfiguredAt = _service.Config.ConfiguredAt,
        };
    }

    private void SaveSettingsOnly()
    {
        _service.SaveConfig(ReadConfigFromFields());
    }

    private void StartAgent()
    {
        _service.Start(ReadConfigFromFields());
    }

    private bool ShouldAutoStart()
    {
        var apiBase = (_apiBaseBox.Text ?? string.Empty).Trim().ToLowerInvariant();
        var token = (_tokenBox.Text ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(token) && (apiBase.Contains("127.0.0.1") || apiBase.Contains("localhost")))
        {
            _messageValue.Text = "Enter the Edox backend /api URL, then click Start. Localhost only works on the backend machine.";
            return false;
        }
        return true;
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
        _agentValue.Text = state.AgentId ?? "-";
        _jobsValue.Text = $"{state.JobsSeen:N0}";
        _errorsValue.Text = $"{state.Errors:N0}";
        _lastEventValue.Text = state.LastEventAt ?? "-";
        _messageValue.Text = state.Message ?? "-";
        if (!string.IsNullOrWhiteSpace(state.PairCode) && !string.Equals(_pairingBox.Text, state.PairCode, StringComparison.OrdinalIgnoreCase))
        {
            _pairingBox.Text = state.PairCode;
        }
        _stopButton.Enabled = state.IsRunning;
        _startButton.Enabled = !state.IsRunning;
        _saveButton.Enabled = !state.IsRunning;
        _apiBaseBox.Enabled = !state.IsRunning;
        _agentIdBox.Enabled = !state.IsRunning;
        _tokenBox.Enabled = !state.IsRunning;
        _pairingBox.Enabled = !state.IsRunning;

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
        WindowState = FormWindowState.Normal;
        ShowInTaskbar = true;
        Activate();
        if (ShouldAutoStart())
        {
            BeginInvoke(new Action(StartAgent));
        }
    }

    private void OnFormClosing(object? sender, FormClosingEventArgs e)
    {
        if (!_exitRequested && e.CloseReason == CloseReason.UserClosing)
        {
            e.Cancel = true;
            HideToTray();
        }
    }

    private void HideToTray()
    {
        Hide();
        ShowInTaskbar = false;
        _trayIcon.ShowBalloonTip(1500, "Edox Browser Automation Agent", "Agent is still running in the system tray.", ToolTipIcon.Info);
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
