using System.Drawing;
using System.Net.Http;
using System.Text.Json;
using System.Text.Json.Serialization;

namespace TallyCollector;

internal sealed class CollectorRuntimeConfig
{
    [JsonPropertyName("backend_base_url")]
    public string? BackendBaseUrl { get; set; }

    [JsonPropertyName("tally_host")]
    public string? TallyHost { get; set; }

    [JsonPropertyName("tally_port")]
    public int? TallyPort { get; set; }
}

internal static class CollectorConfigStore
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        WriteIndented = true,
        PropertyNameCaseInsensitive = true,
    };

    public static string ConfigPath { get; } = Path.Combine(
        Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
        "Edox",
        "TallyCollectorV2",
        "collector_config.json");

    public static CollectorRuntimeConfig? Load(Action<string>? log = null)
    {
        try
        {
            if (!File.Exists(ConfigPath))
            {
                return null;
            }

            var json = File.ReadAllText(ConfigPath);
            var config = JsonSerializer.Deserialize<CollectorRuntimeConfig>(json, JsonOptions);
            if (config is null)
            {
                return null;
            }

            config.BackendBaseUrl = NormalizeBackendBaseUrl(config.BackendBaseUrl);
            config.TallyHost = NormalizeTallyHost(config.TallyHost);
            config.TallyPort = NormalizeTallyPort(config.TallyPort);
            return config;
        }
        catch (Exception ex)
        {
            log?.Invoke($"Failed to load collector config: {ex.Message}");
            return null;
        }
    }

    public static void Save(CollectorRuntimeConfig config, Action<string>? log = null)
    {
        try
        {
            var normalized = new CollectorRuntimeConfig
            {
                BackendBaseUrl = NormalizeBackendBaseUrl(config.BackendBaseUrl),
                TallyHost = NormalizeTallyHost(config.TallyHost) ?? "localhost",
                TallyPort = NormalizeTallyPort(config.TallyPort) ?? 9000,
            };

            Directory.CreateDirectory(Path.GetDirectoryName(ConfigPath)!);
            File.WriteAllText(ConfigPath, JsonSerializer.Serialize(normalized, JsonOptions));
            log?.Invoke($"Saved collector config to {ConfigPath}");
        }
        catch (Exception ex)
        {
            log?.Invoke($"Failed to save collector config: {ex.Message}");
        }
    }

    public static string? NormalizeBackendBaseUrl(string? value)
    {
        var raw = (value ?? string.Empty).Trim().TrimEnd('/');
        if (string.IsNullOrWhiteSpace(raw) || !Uri.TryCreate(raw, UriKind.Absolute, out var uri))
        {
            return null;
        }
        if (uri.Scheme != Uri.UriSchemeHttp && uri.Scheme != Uri.UriSchemeHttps)
        {
            return null;
        }

        var path = uri.AbsolutePath.TrimEnd('/');
        if (path.EndsWith("/api/sync/collector/bootstrap", StringComparison.OrdinalIgnoreCase))
        {
            path = path[..^"/sync/collector/bootstrap".Length];
        }
        else if (path.EndsWith("/sync/collector/bootstrap", StringComparison.OrdinalIgnoreCase))
        {
            path = path[..^"/sync/collector/bootstrap".Length];
        }
        if (string.IsNullOrWhiteSpace(path) || path == "/")
        {
            path = "/api";
        }
        else if (!path.EndsWith("/api", StringComparison.OrdinalIgnoreCase))
        {
            path = $"{path}/api";
        }

        var builder = new UriBuilder(uri)
        {
            Path = path.TrimStart('/'),
            Query = string.Empty,
            Fragment = string.Empty
        };
        return builder.Uri.ToString().TrimEnd('/');
    }

    public static string? NormalizeTallyHost(string? value)
    {
        var raw = (value ?? string.Empty).Trim();
        return string.IsNullOrWhiteSpace(raw) ? null : raw;
    }

    public static int? NormalizeTallyPort(int? value)
    {
        if (!value.HasValue)
        {
            return null;
        }
        return value.Value is > 0 and <= 65535 ? value.Value : null;
    }

    public static bool IsLoopbackBackendBaseUrl(string? value)
    {
        var normalized = NormalizeBackendBaseUrl(value);
        return !string.IsNullOrWhiteSpace(normalized)
            && Uri.TryCreate(normalized, UriKind.Absolute, out var uri)
            && uri.IsLoopback;
    }

    public static bool CanReachBackendBootstrap(string? value, out string detail)
    {
        detail = string.Empty;
        var normalized = NormalizeBackendBaseUrl(value);
        if (string.IsNullOrWhiteSpace(normalized))
        {
            detail = "invalid backend URL";
            return false;
        }

        try
        {
            using var client = new HttpClient { Timeout = TimeSpan.FromSeconds(5) };
            using var response = client.GetAsync($"{normalized.TrimEnd('/')}/sync/collector/bootstrap")
                .GetAwaiter()
                .GetResult();
            if (response.IsSuccessStatusCode)
            {
                return true;
            }

            detail = $"{(int)response.StatusCode} {response.ReasonPhrase}".Trim();
            return false;
        }
        catch (Exception ex)
        {
            detail = ex.InnerException?.Message ?? ex.Message;
            return false;
        }
    }
}

internal static class CollectorSetupDialog
{
    public static CollectorRuntimeConfig? Prompt(CollectorRuntimeConfig initial, bool firstRun)
    {
        CollectorRuntimeConfig? result = null;

        void ShowDialog()
        {
            using var form = new Form
            {
                Text = firstRun ? "Tally Collector V2 - First Run Setup" : "Tally Collector V2 - Settings",
                StartPosition = FormStartPosition.CenterScreen,
                Width = 620,
                Height = 365,
                FormBorderStyle = FormBorderStyle.FixedDialog,
                MaximizeBox = false,
                MinimizeBox = false,
            };

            var heading = new Label
            {
                Left = 18,
                Top = 18,
                Width = 560,
                Height = 28,
                Font = new Font("Segoe UI Semibold", 12, FontStyle.Bold),
                Text = firstRun ? "Connect this collector to Edox" : "Collector connection settings",
            };

            var intro = new Label
            {
                Left = 18,
                Top = 52,
                Width = 560,
                Height = 44,
                Text = "Enter the backend API URL from the system where Edox backend is running. For LAN staging, use the backend system IP.",
            };

            var backendLabel = new Label { Left = 18, Top = 108, Width = 160, Text = "Backend API URL" };
            var backendBox = new TextBox
            {
                Left = 180,
                Top = 104,
                Width = 390,
                Text = initial.BackendBaseUrl ?? "http://SERVER-IP:8116/api",
            };

            var tallyHostLabel = new Label { Left = 18, Top = 148, Width = 160, Text = "Tally host" };
            var tallyHostBox = new TextBox
            {
                Left = 180,
                Top = 144,
                Width = 160,
                Text = initial.TallyHost ?? "localhost",
            };

            var tallyPortLabel = new Label { Left = 360, Top = 148, Width = 80, Text = "Tally port" };
            var tallyPortBox = new TextBox
            {
                Left = 440,
                Top = 144,
                Width = 130,
                Text = Convert.ToString(initial.TallyPort ?? 9000),
            };

            var errorLabel = new Label
            {
                Left = 18,
                Top = 184,
                Width = 552,
                Height = 78,
                ForeColor = Color.FromArgb(185, 28, 28),
                Text = string.Empty,
            };

            var ok = new Button
            {
                Text = "Save",
                Left = 392,
                Width = 82,
                Top = 282,
                DialogResult = DialogResult.None,
            };
            var cancel = new Button
            {
                Text = firstRun ? "Skip" : "Cancel",
                Left = 488,
                Width = 82,
                Top = 282,
                DialogResult = DialogResult.Cancel,
            };

            ok.Click += (_, _) =>
            {
                var normalizedBackend = CollectorConfigStore.NormalizeBackendBaseUrl(backendBox.Text);
                if (string.IsNullOrWhiteSpace(normalizedBackend))
                {
                    errorLabel.Text = "Enter a valid backend URL, for example http://192.168.10.42:8116/api.";
                    return;
                }

                if (!int.TryParse(tallyPortBox.Text.Trim(), out var tallyPort)
                    || CollectorConfigStore.NormalizeTallyPort(tallyPort) is null)
                {
                    errorLabel.Text = "Enter a valid Tally port between 1 and 65535.";
                    return;
                }

                if (!CollectorConfigStore.CanReachBackendBootstrap(normalizedBackend, out var probeDetail))
                {
                    var loopbackHint = CollectorConfigStore.IsLoopbackBackendBaseUrl(normalizedBackend)
                        ? " On a user system, 127.0.0.1/localhost points to that user system. Use the backend system IP, for example http://BACKEND-IP:8116/api."
                        : string.Empty;
                    var detail = string.IsNullOrWhiteSpace(probeDetail) ? string.Empty : $" ({probeDetail})";
                    errorLabel.Text = $"Cannot reach backend at {normalizedBackend}.{loopbackHint}{detail}";
                    return;
                }

                var tallyHost = CollectorConfigStore.NormalizeTallyHost(tallyHostBox.Text) ?? "localhost";
                result = new CollectorRuntimeConfig
                {
                    BackendBaseUrl = normalizedBackend,
                    TallyHost = tallyHost,
                    TallyPort = tallyPort,
                };
                form.DialogResult = DialogResult.OK;
                form.Close();
            };

            form.Controls.AddRange(new Control[]
            {
                heading,
                intro,
                backendLabel,
                backendBox,
                tallyHostLabel,
                tallyHostBox,
                tallyPortLabel,
                tallyPortBox,
                errorLabel,
                ok,
                cancel,
            });
            form.AcceptButton = ok;
            form.CancelButton = cancel;

            form.ShowDialog();
        }

        if (Thread.CurrentThread.GetApartmentState() == ApartmentState.STA)
        {
            ShowDialog();
        }
        else
        {
            var thread = new Thread(ShowDialog);
            thread.SetApartmentState(ApartmentState.STA);
            thread.Start();
            thread.Join();
        }

        return result;
    }
}
