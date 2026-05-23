using System.Diagnostics;
using System.Text;

namespace TallyCollector;

internal static class Program
{
    private const string InstanceMutexName = @"Local\EdoxTallyCollectorV2";
    private const string ShowWindowEventName = @"Local\EdoxTallyCollectorV2_Show";

    [STAThread]
    private static void Main()
    {
        using var singleInstance = new Mutex(initiallyOwned: true, name: InstanceMutexName, createdNew: out var createdNew);
        if (!createdNew)
        {
            var choice = MessageBox.Show(
                "Tally Collector V2 is already running.\n\nYes: close the existing collector and open this one.\nNo: show the existing collector window.\nCancel: do nothing.",
                "Tally Collector V2",
                MessageBoxButtons.YesNoCancel,
                MessageBoxIcon.Question
            );

            if (choice == DialogResult.Cancel)
            {
                return;
            }

            if (choice == DialogResult.No)
            {
                if (!TryShowRunningInstance())
                {
                    MessageBox.Show(
                        "Collector is running, but its window could not be restored. Try Yes next time to close the hidden instance and open a fresh one.",
                        "Tally Collector V2",
                        MessageBoxButtons.OK,
                        MessageBoxIcon.Information
                    );
                }
                return;
            }

            CloseExistingCollectors();
            if (!singleInstance.WaitOne(TimeSpan.FromSeconds(10)))
            {
                MessageBox.Show(
                    "Could not close the existing Collector V2 instance. Open Task Manager and end TallyCollectorV2, then try again.",
                    "Tally Collector V2",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning
                );
                return;
            }
        }

        ApplicationConfiguration.Initialize();
        Encoding.RegisterProvider(CodePagesEncodingProvider.Instance);

        using var service = new CollectorService();
        service.Start();

        using var showWindowEvent = new EventWaitHandle(false, EventResetMode.AutoReset, ShowWindowEventName);
        var mainForm = new MainForm(service);
        _ = Task.Run(() =>
        {
            while (!mainForm.IsDisposed)
            {
                showWindowEvent.WaitOne();
                if (mainForm.IsDisposed)
                {
                    return;
                }
                try
                {
                    mainForm.BeginInvoke(new Action(mainForm.ShowFromTray));
                }
                catch
                {
                    return;
                }
            }
        });

        Application.Run(mainForm);
        GC.KeepAlive(singleInstance);
        GC.KeepAlive(showWindowEvent);
    }

    private static bool TryShowRunningInstance()
    {
        try
        {
            using var showWindowEvent = EventWaitHandle.OpenExisting(ShowWindowEventName);
            showWindowEvent.Set();
            return true;
        }
        catch
        {
            return false;
        }
    }

    private static void CloseExistingCollectors()
    {
        var currentId = Environment.ProcessId;
        foreach (var process in Process.GetProcesses())
        {
            try
            {
                if (process.Id == currentId)
                {
                    continue;
                }
                if (!process.ProcessName.StartsWith("TallyCollectorV2", StringComparison.OrdinalIgnoreCase))
                {
                    continue;
                }

                if (!process.CloseMainWindow() || !process.WaitForExit(3000))
                {
                    process.Kill(entireProcessTree: true);
                    process.WaitForExit(5000);
                }
            }
            catch
            {
                // Ignore processes that exit or deny access while enumerating.
            }
            finally
            {
                process.Dispose();
            }
        }
    }
}
