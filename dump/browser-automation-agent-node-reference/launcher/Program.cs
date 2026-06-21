using System.Diagnostics;

namespace EdoxBrowserAutomationAgent;

internal static class Program
{
    private const string InstanceMutexName = @"Local\EdoxBrowserAutomationAgent";
    private const string ShowWindowEventName = @"Local\EdoxBrowserAutomationAgent_Show";

    [STAThread]
    private static int Main(string[] args)
    {
        if (args.Any(arg => string.Equals(arg, "--self-test", StringComparison.OrdinalIgnoreCase)))
        {
            using var selfTestService = new AgentService();
            return selfTestService.SelfTest();
        }

        using var singleInstance = new Mutex(initiallyOwned: true, name: InstanceMutexName, createdNew: out var createdNew);
        if (!createdNew)
        {
            var choice = MessageBox.Show(
                "Edox Browser Automation Agent is already running.\n\nYes: close the existing agent and open this one.\nNo: show the existing agent window.\nCancel: do nothing.",
                "Edox Browser Automation Agent",
                MessageBoxButtons.YesNoCancel,
                MessageBoxIcon.Question
            );

            if (choice == DialogResult.Cancel)
            {
                return 0;
            }

            if (choice == DialogResult.No)
            {
                TryShowRunningInstance();
                return 0;
            }

            CloseExistingAgents();
            if (!singleInstance.WaitOne(TimeSpan.FromSeconds(10)))
            {
                MessageBox.Show(
                    "Could not close the existing browser automation agent. Open Task Manager and end EdoxBrowserAutomationAgent, then try again.",
                    "Edox Browser Automation Agent",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Warning
                );
                return 1;
            }
        }

        ApplicationConfiguration.Initialize();
        using var service = new AgentService();
        using var showWindowEvent = new EventWaitHandle(false, EventResetMode.AutoReset, ShowWindowEventName);
        using var mainForm = new MainForm(service);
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
        return 0;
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

    private static void CloseExistingAgents()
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
                if (!process.ProcessName.StartsWith("EdoxBrowserAutomationAgent", StringComparison.OrdinalIgnoreCase))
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
