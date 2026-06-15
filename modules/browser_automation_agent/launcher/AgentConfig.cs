using System.Text.Json;
using System.Text.Json.Serialization;
using System.Reflection;

namespace EdoxBrowserAutomationAgent;

internal sealed class AgentConfig
{
    [JsonPropertyName("agent_id")]
    public string AgentId { get; set; } = string.Empty;

    [JsonPropertyName("api_base_url")]
    public string ApiBaseUrl { get; set; } = AgentConfigStore.DefaultApiBaseUrl;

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
    private const string LocalDevelopmentApiBaseUrl = "http://127.0.0.1:8016/api";

    private static readonly JsonSerializerOptions JsonOptions = new()
    {
        PropertyNamingPolicy = null,
        WriteIndented = true,
    };

    public static string DefaultApiBaseUrl => NormalizeApiBase(GetDefaultApiBaseUrlRaw());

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
        config.AgentToken = (config.AgentToken ?? string.Empty).Trim();
        if (string.Equals(config.AgentToken, "change-me-agent-token", StringComparison.OrdinalIgnoreCase))
        {
            config.AgentToken = string.Empty;
        }
        config.ApiBaseUrl = NormalizeApiBase(config.ApiBaseUrl);
        if (ShouldReplaceWithPackagedDefault(config.ApiBaseUrl, config.AgentToken))
        {
            config.ApiBaseUrl = DefaultApiBaseUrl;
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
            raw = GetDefaultApiBaseUrlRaw();
        }
        return raw.TrimEnd('/');
    }

    public static bool IsLocalhostApiBase(string? value)
    {
        if (!Uri.TryCreate((value ?? string.Empty).Trim(), UriKind.Absolute, out var uri))
        {
            return false;
        }

        return string.Equals(uri.Host, "127.0.0.1", StringComparison.OrdinalIgnoreCase)
            || string.Equals(uri.Host, "localhost", StringComparison.OrdinalIgnoreCase)
            || string.Equals(uri.Host, "::1", StringComparison.OrdinalIgnoreCase);
    }

    public static bool BlocksPairingStart(AgentConfig config)
    {
        var normalized = Normalize(config);
        return string.IsNullOrWhiteSpace(normalized.AgentToken) && IsLocalhostApiBase(normalized.ApiBaseUrl);
    }

    public static string GetPairingSetupMessage()
    {
        if (!IsLocalhostApiBase(DefaultApiBaseUrl))
        {
            return $"Set API Base URL to {DefaultApiBaseUrl}, then click Start.";
        }

        return "Set API Base URL to the Edox backend /api address, not this user's localhost or the frontend URL.";
    }

    private static bool ShouldReplaceWithPackagedDefault(string apiBaseUrl, string agentToken)
    {
        if (IsLocalhostApiBase(DefaultApiBaseUrl))
        {
            return false;
        }
        if (string.IsNullOrWhiteSpace(agentToken) && IsLocalhostApiBase(apiBaseUrl))
        {
            return true;
        }

        return IsLikelyMistypedPrivateLanApiBase(apiBaseUrl, DefaultApiBaseUrl);
    }

    private static bool IsLikelyMistypedPrivateLanApiBase(string value, string defaultValue)
    {
        if (!Uri.TryCreate((value ?? string.Empty).Trim(), UriKind.Absolute, out var uri)
            || !Uri.TryCreate((defaultValue ?? string.Empty).Trim(), UriKind.Absolute, out var defaultUri))
        {
            return false;
        }

        return uri.Host.StartsWith("198.168.", StringComparison.OrdinalIgnoreCase)
            && defaultUri.Host.StartsWith("192.168.", StringComparison.OrdinalIgnoreCase)
            && uri.Port == defaultUri.Port;
    }

    private static string GetDefaultApiBaseUrlRaw()
    {
        var fromEnv = (Environment.GetEnvironmentVariable("EDOX_AGENT_DEFAULT_API_BASE") ?? string.Empty).Trim();
        if (!string.IsNullOrWhiteSpace(fromEnv))
        {
            return fromEnv;
        }

        var metadata = Assembly
            .GetExecutingAssembly()
            .GetCustomAttributes<AssemblyMetadataAttribute>()
            .FirstOrDefault(attribute => string.Equals(attribute.Key, "BrowserAgentDefaultApiBaseUrl", StringComparison.OrdinalIgnoreCase))
            ?.Value;

        if (!string.IsNullOrWhiteSpace(metadata))
        {
            return metadata.Trim();
        }

        return LocalDevelopmentApiBaseUrl;
    }
}
