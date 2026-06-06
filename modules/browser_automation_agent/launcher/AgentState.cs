namespace EdoxBrowserAutomationAgent;

internal sealed class AgentState
{
    public string Status { get; set; } = "Stopped";
    public string Message { get; set; } = "Agent is not running.";
    public string ApiBaseUrl { get; set; } = string.Empty;
    public string AgentId { get; set; } = $"{Environment.MachineName}-browser-agent";
    public string PairCode { get; set; } = string.Empty;
    public string LastEventAt { get; set; } = "-";
    public int JobsSeen { get; set; }
    public int Errors { get; set; }
    public bool IsRunning { get; set; }
}
