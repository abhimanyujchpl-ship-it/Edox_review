using System.Text.Json;
using System.Text.Json.Serialization;

namespace EdoxBrowserAutomationAgent;

internal sealed class AgentConfig
{
    [JsonPropertyName("agent_id")]
    public string AgentId { get; set; } = string.Empty;

    [JsonPropertyName("api_base_url")]
    public string ApiBaseUrl { get; set; } = "http://127.0.0.1:8016/api";

    [JsonPropertyName("agent_token")]
    public string AgentToken { get; set; } = string.Empty;

    [JsonPropertyName("pairing_code")]
    public string PairingCode { get; set; } = string.Empty;

    [JsonPropertyName("browser_channel")]
    public string BrowserChannel { get; set; } = "msedge";

    [JsonPropertyName("configured_at")]
    public string? ConfiguredAt { get; set; }

    [JsonPropertyName("updated_at")]
    public string? UpdatedAt { get; set; }
}

internal static class AgentConfigStore
{
    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = null,
        WriteIndented = true,
    };

    public static string RootDir
    {
        get
        {
            var localAppData = Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData);
            if (string.IsNullOrWhiteSpace(localAppData))
            {
                localAppData = Path.GetTempPath();
            }
            return Path.Combine(localAppData, "Edox", "BrowserAutomationAgent");
        }
    }

    public static string RuntimeDir => Path.Combine(RootDir, "runtime");
    public static string StatePath => Path.Combine(RootDir, "agent_state.json");

    public static AgentConfig Load()
    {
        try
        {
            if (!File.Exists(StatePath))
            {
                return Normalize(new AgentConfig());
            }

            var json = File.ReadAllText(StatePath);
            var config = JsonSerializer.Deserialize<AgentConfig>(json, JsonOptions);
            return Normalize(config ?? new AgentConfig());
        }
        catch
        {
            return Normalize(new AgentConfig());
        }
    }

    public static void Save(AgentConfig config)
    {
        Directory.CreateDirectory(RootDir);
        var normalized = Normalize(config);
        var now = DateTimeOffset.Now.ToString("O");
        normalized.ConfiguredAt = string.IsNullOrWhiteSpace(normalized.ConfiguredAt) ? now : normalized.ConfiguredAt;
        normalized.UpdatedAt = now;
        File.WriteAllText(StatePath, JsonSerializer.Serialize(normalized, JsonOptions));
    }

    public static AgentConfig Normalize(AgentConfig config)
    {
        config.AgentId = NormalizeAgentId(config.AgentId);
        config.ApiBaseUrl = NormalizeApiBase(config.ApiBaseUrl);
        config.AgentToken = (config.AgentToken ?? string.Empty).Trim();
        if (string.Equals(config.AgentToken, "change-me-agent-token", StringComparison.OrdinalIgnoreCase))
        {
            config.AgentToken = string.Empty;
        }
        config.PairingCode = (config.PairingCode ?? string.Empty).Trim();
        config.BrowserChannel = string.IsNullOrWhiteSpace(config.BrowserChannel) ? "msedge" : config.BrowserChannel.Trim();
        return config;
    }

    public static string NormalizeAgentId(string? value)
    {
        var raw = (value ?? string.Empty).Trim();
        if (!string.IsNullOrWhiteSpace(raw))
        {
            return raw;
        }

        var suffix = Guid.NewGuid().ToString("N")[..8];
        var machine = Environment.MachineName.Trim();
        if (string.IsNullOrWhiteSpace(machine))
        {
            machine = "windows";
        }
        return $"{machine}-browser-agent-{suffix}";
    }

    public static string NormalizeApiBase(string? value)
    {
        var raw = (value ?? string.Empty).Trim();
        if (string.IsNullOrWhiteSpace(raw))
        {
            raw = "http://127.0.0.1:8016/api";
        }
        return raw.TrimEnd('/');
    }
}
