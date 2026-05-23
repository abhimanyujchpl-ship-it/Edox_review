namespace TallyCollector;

internal sealed class CollectorState
{
    public string Status { get; set; } = "idle";
    public string Message { get; set; } = "Starting collector...";
    public int? JobId { get; set; }
    public int? RunId { get; set; }
    public int Processed { get; set; }
    public int Failed { get; set; }
    public string? LastError { get; set; }
    public string? LastHeartbeat { get; set; }
}
